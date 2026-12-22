import { all, first, getSetting, run } from "../lib/db";
import { ORDER_STATUS_AR, ORDER_STATUS_ICON } from "../../shared/orders";
import { rateLimit } from "./auth";

/**
 * «وين طلبي؟»: a shopper writes in a DM «وين طلبي» or their order number, and the automation answers with the
 * order's status from the connected store (Salla). Only the status is sent — never a name, address, phone or amount —
 * since anyone can type a number. Off until the account holder turns it on (setting "order_status_reply").
 */
export const ORDER_REPLY_SETTING = "order_status_reply";
export const ORDER_TEXTS_SETTING = "order_reply_texts";

/** The replies, as the account holder may reword them. {رقم_الطلب}, {الحالة} and {أيقونة} (one per status) are filled in. */
export interface OrderTexts {
  ask: string;
  found: string;
  missing: string;
}
export const DEFAULT_ORDER_TEXTS: OrderTexts = {
  ask: "أرسل رقم طلبك (مثل 12345678) وأقولك حالته 📦",
  found: "طلبك رقم {رقم_الطلب}: {الحالة} {أيقونة}",
  missing: "ما لقيت طلب بهذا الرقم — تأكد من الرقم، أو اكتب لنا وبنساعدك 🙏",
};

/** The customer's texts over the defaults (an empty one falls back to the default). */
export async function orderTexts(db: D1Database, tenantId: number): Promise<OrderTexts> {
  const t = await getSetting<Partial<OrderTexts> | null>(db, tenantId, ORDER_TEXTS_SETTING, null);
  return {
    ask: t?.ask?.trim() || DEFAULT_ORDER_TEXTS.ask,
    // The first default (a fixed 📦) saved as is: the default with the status's own icon instead.
    found: t?.found?.includes("{الحالة}") && t.found.trim() !== OLD_FOUND ? t.found.trim() : DEFAULT_ORDER_TEXTS.found,
    missing: t?.missing?.trim() || DEFAULT_ORDER_TEXTS.missing,
  };
}
const OLD_FOUND = "طلبك رقم {رقم_الطلب}: {الحالة} 📦";
const fill = (t: string, ref: string, status: string, icon = "") =>
  t.split("{رقم_الطلب}").join(ref).split("{الحالة}").join(status).split("{أيقونة}").join(icon).replace(/[ \t]+$/gm, "").slice(0, 900);
const ORDER_WORD = /(طلب|طلبي|طلبية|الطلب|اوردر|أوردر|order)/i;
const ASK = /(وين|فين|حالة|حاله|متى|متي|وصل|يوصل|تتبع|اتتبع)/;

/** Arabic-Indic and Persian digits to 0-9. */
function latinDigits(s: string): string {
  return s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** What the message asks: an order number, a question without one, or nothing about orders. */
export function orderQuery(text: string | null | undefined): { kind: "number"; ref: string; explicit: boolean } | { kind: "ask" } | null {
  if (!text) return null;
  const t = latinDigits(text).trim();
  if (t.length > 200) return null;
  const aboutOrder = ORDER_WORD.test(t);
  const nums = t.match(/\d{4,12}/g) ?? [];
  // A phone number is not an order number.
  const candidates = nums.filter((n) => !/^(05\d{8}|5\d{8}|9665\d{8}|009665\d{8})$/.test(n));
  // A bare number (optionally with # and spaces) or a number in a message about an order.
  const bare = /^#?\s*\d{4,12}$/.test(t);
  if (candidates.length && (bare || aboutOrder)) return { kind: "number", ref: candidates[0], explicit: aboutOrder };
  if (aboutOrder && ASK.test(t)) return { kind: "ask" };
  return null;
}

/** Reads an order's current status from the store itself (Salla's status slug), or null when it cannot. */
export type LiveOrderStatus = (storeId: number, orderId: string) => Promise<string | null>;

/**
 * The status line for an order of this customer's stores, or null when not found. With `live`, the status is read
 * from the store at that moment (and kept), so a change made in the store shows even if its webhook did not arrive.
 */
export async function findOrderStatus(db: D1Database, tenantId: number, ref: string, live?: LiveOrderStatus): Promise<{ ref: string; status: string; icon: string } | null> {
  const stores = await all<{ id: number }>(db, "SELECT id FROM stores WHERE tenant_id = ? AND platform IN ('salla','custom') AND status != 'disconnected'", tenantId);
  for (const s of stores) {
    const o = await first<{ reference: string | null; order_id: string; status: string | null }>(
      db,
      "SELECT reference, order_id, status FROM store_orders WHERE store_id = ? AND deleted = 0 AND (reference = ? OR order_id = ?) ORDER BY ordered_at DESC LIMIT 1",
      s.id, ref, ref,
    );
    if (o) {
      let status = o.status;
      const now = live ? await live(s.id, o.order_id).catch(() => null) : null;
      if (now && now !== status) {
        status = now;
        await run(db, "UPDATE store_orders SET status = ?, updated_at = ? WHERE store_id = ? AND order_id = ?", now, Date.now(), s.id, o.order_id);
      }
      return { ref: o.reference ?? o.order_id, status: ORDER_STATUS_AR[status ?? ""] ?? "قيد المتابعة", icon: ORDER_STATUS_ICON[status ?? ""] ?? "📦" };
    }
  }
  return null;
}

/**
 * The reply to send for this message, or null (feature off, no store, not about an order, too many lookups).
 * `person` keys the lookup limit (10 an hour per person), so numbers cannot be tried one after another.
 */
export async function orderStatusReply(db: D1Database, tenantId: number, person: string, text: string | null | undefined, live?: LiveOrderStatus): Promise<string | null> {
  const q = orderQuery(text);
  if (!q) return null;
  if (!(await getSetting(db, tenantId, ORDER_REPLY_SETTING, false))) return null;
  if (!(await first(db, "SELECT 1 FROM stores WHERE tenant_id = ? AND platform IN ('salla','custom') AND status != 'disconnected'", tenantId))) return null;
  const texts = await orderTexts(db, tenantId);
  if (q.kind === "ask") return texts.ask;
  if (!(await rateLimit(db, `order:${tenantId}:${person}`, 10, 3_600_000))) return null;
  const o = await findOrderStatus(db, tenantId, q.ref, live);
  if (o) return fill(texts.found, o.ref, o.status, o.icon);
  // A bare number that is not an order may be anything else: stay quiet. Asked about an order: say so.
  return q.explicit ? fill(texts.missing, q.ref, "") : null;
}
