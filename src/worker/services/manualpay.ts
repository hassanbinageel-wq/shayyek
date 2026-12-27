/**
 * Paying by bank / wallet transfer: an account with a Yemeni number (or one the owner opened it for) sees the
 * owner's banks and wallets, transfers the same SAR price as by card, and uploads the receipt (image or PDF).
 * The owner reviews it: approving activates the plan period (or adds the message pack); rejecting tells the
 * customer why. Nothing of this is shown before sign-up or to other accounts (the server decides).
 */
import { phoneCountry } from "../../shared/phone";
import type { Env } from "../env";
import { all, audit, first, OWNER_TENANT, run } from "../lib/db";
import { hex, randomToken } from "../lib/crypto";
import { notify } from "./notify";
import { discounted, offerDiscount } from "./offers";
import { findCoupon } from "./customers";
import { listPaymentMethods } from "./payments";
import { extendPlan, PERIOD_DAYS } from "./plans";
import { withSchedulingNotice } from "./publish";
import { applyTopup, topupState } from "./topups";
import { planChangeBlock } from "./upgrades";

export type ManualPayMode = "auto" | "on" | "off";
export const MANUAL_MODES: ManualPayMode[] = ["auto", "on", "off"];
export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];
export const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
/** Receipts waiting for review at once, per account. */
export const MAX_PENDING = 3;

export class ManualPayError extends Error {
  constructor(public code: string, message: string, public status = 422) {
    super(message);
  }
}

/** The transfer number as compared for duplicates: letters and digits only (Arabic digits read as Latin). */
export const normTxn = (s: string) =>
  s
    .replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) & 0xf) % 10))
    .replace(/[^0-9A-Za-z]/g, "")
    .toUpperCase();

/** Whether this account sees the transfer methods: the owner's choice for it, else its number's country. */
export async function manualPayAllowed(db: D1Database, tenantId: number): Promise<boolean> {
  const t = await first<{ phone: string | null; manual_pay: string; is_owner: number }>(db, "SELECT phone, manual_pay, is_owner FROM tenants WHERE id = ?", tenantId);
  if (!t || t.is_owner) return false;
  if (t.manual_pay === "on") return true;
  if (t.manual_pay === "off") return false;
  return phoneCountry(t.phone)?.iso === "YE";
}

/** The banks / wallets that have at least one account (an empty one would show an empty box). */
export async function transferMethods(db: D1Database) {
  return (await listPaymentMethods(db)).filter((p) => p.accounts.length > 0);
}

/**
 * What one period of a plan costs by transfer: the same SAR price as by card, less a running offer or a discount
 * coupon typed on the plans page (the bigger of the two; they do not add up), as the card payment charges.
 */
export async function manualPlanQuote(env: Env, tenantId: number, planId: string, now = Date.now(), couponCode?: string | null) {
  const p = await first<{ id: string; name: string; active: number; free: number; card_price_halalas: number | null; price_amount: number | null; price_currency: string; price_period: string }>(
    env.DB,
    "SELECT id, name, active, free, card_price_halalas, price_amount, price_currency, price_period FROM plans WHERE id = ?",
    planId,
  );
  const days = p ? PERIOD_DAYS[p.price_period] : 0;
  const base = p?.card_price_halalas ?? (p?.price_currency === "SAR" && p.price_amount ? Math.round(p.price_amount * 100) : null);
  if (!p || !p.active || p.free || !days || !base || base < 100) throw new ManualPayError("not_payable", "هذي الباقة ما تندفع بالتحويل — تواصل مع الإدارة");
  const off = await offerDiscount(env.DB, tenantId, p.id, now);
  let cp: { id: number; percent: number; code: string } | null = null;
  if (couponCode) {
    const c = await findCoupon(env.DB, couponCode, now);
    if (!c) throw new ManualPayError("invalid_coupon", "كود الخصم غير صحيح أو منتهي — شيله وكمّل بدونه، أو جرّب كود ثاني");
    const plans: string[] | null = c.plan_ids ? JSON.parse(c.plan_ids) : null;
    if (plans && !plans.includes(p.id)) throw new ManualPayError("coupon_plan", "كود الخصم ما يشمل هذي الباقة");
    if (c.percent >= 100) throw new ManualPayError("free_coupon", "هذا الكود مجاني 100% — اطلب من الإدارة «كود تفعيل» بدل كوبون الخصم");
    cp = c;
  }
  const useCoupon = !!cp && cp.percent > (off?.pct ?? 0);
  const pct = useCoupon ? cp!.percent : off?.pct ?? 0;
  return {
    plan_id: p.id, name: p.name, days, amount: pct ? discounted(base, pct) : base,
    offer_id: useCoupon ? null : off?.offer_id ?? null,
    coupon: useCoupon ? { id: cp!.id, pct, code: cp!.code } : null,
    pct,
  };
}

/** A message pack this account may buy now (same rules as by card: an active limited plan, the cycle cap). */
export async function manualPackQuote(env: Env, tenantId: number, packId: number, now = Date.now()) {
  const st = await topupState(env, tenantId, now);
  const pack = st.packs.find((p) => p.id === packId);
  if (!pack) throw new ManualPayError("not_found", "هذي الحزمة غير متاحة لباقتك", 404);
  if (st.capped) throw new ManualPayError("capped", `وصلت الحد (${st.settings.max_per_cycle}) لشحن الرسائل في هذي الدورة`, 409);
  const ent = await first<{ plan_id: string | null }>(env.DB, "SELECT plan_id FROM tenants WHERE id = ?", tenantId);
  return { pack_id: pack.id, messages: pack.messages, amount: Math.round(pack.price * 100), plan_id: ent?.plan_id ?? null, offer_id: st.discount?.offer_id ?? null };
}

export type ReceiptInput = { purpose: "plan" | "topup"; planId?: string; packId?: number; coupon?: string | null; providerId: number; txnRef: string; mime: string; bytes: ArrayBuffer; actor: string };

/** Stores a receipt and opens it for review. Refuses a receipt (file or transfer number) already used. */
export async function submitReceipt(env: Env, tenantId: number, r: ReceiptInput, now = Date.now()): Promise<{ id: number; amount: number }> {
  if (!env.MEDIA) throw new ManualPayError("no_storage", "مساحة حفظ الملفات غير مفعّلة على الخادم", 503);
  if (!(await manualPayAllowed(env.DB, tenantId))) throw new ManualPayError("not_allowed", "الدفع بالتحويل غير متاح لحسابك", 403);
  if (!RECEIPT_TYPES.includes(r.mime)) throw new ManualPayError("type", "ارفع الإيصال صورة (JPG / PNG / WEBP / HEIC) أو PDF");
  if (!r.bytes.byteLength) throw new ManualPayError("empty", "الملف فاضي");
  if (r.bytes.byteLength > RECEIPT_MAX_BYTES) throw new ManualPayError("size", "الإيصال أكبر من 10 ميجا");
  const txn = r.txnRef.trim().slice(0, 60);
  const norm = normTxn(txn);
  if (norm.length < 3) throw new ManualPayError("txn", "اكتب رقم العملية (رقم الحوالة) المكتوب في الإيصال");
  const provider = (await transferMethods(env.DB)).find((p) => p.id === r.providerId);
  if (!provider) throw new ManualPayError("provider", "اختر البنك أو المحفظة اللي حوّلت عليها");
  const pending = await first<{ n: number }>(env.DB, "SELECT COUNT(*) AS n FROM manual_payments WHERE tenant_id = ? AND status = 'pending'", tenantId);
  if ((pending?.n ?? 0) >= MAX_PENDING) throw new ManualPayError("too_many", "عندك إيصالات تنتظر المراجعة — انتظر لين نراجعها", 409);

  let q: { plan_id: string | null; days: number; pack_id: number | null; messages: number | null; amount: number; offer_id: number | null; coupon_id: number | null; coupon_pct: number | null };
  if (r.purpose === "plan") {
    const block = await planChangeBlock(env, tenantId, r.planId ?? "", now);
    if (block) throw new ManualPayError(block.code, block.message, 409);
    const p = await manualPlanQuote(env, tenantId, r.planId ?? "", now, r.coupon);
    q = { plan_id: p.plan_id, days: p.days, pack_id: null, messages: null, amount: p.amount, offer_id: p.offer_id, coupon_id: p.coupon?.id ?? null, coupon_pct: p.coupon?.pct ?? null };
  } else {
    const p = await manualPackQuote(env, tenantId, r.packId ?? 0, now);
    q = { plan_id: p.plan_id, days: 0, pack_id: p.pack_id, messages: p.messages, amount: p.amount, offer_id: p.offer_id, coupon_id: null, coupon_pct: null };
  }

  // The same file, or the same transfer number on the same bank, already used (by anyone) and not rejected.
  const hash = hex(await crypto.subtle.digest("SHA-256", r.bytes));
  const dup = await first(
    env.DB,
    "SELECT 1 FROM manual_payments WHERE status IN ('pending', 'approved') AND (file_hash = ? OR (txn_norm = ? AND provider_id = ?)) LIMIT 1",
    hash, norm, provider.id,
  );
  if (dup) throw new ManualPayError("duplicate", "هذا الإيصال (أو رقم العملية) مرفوع من قبل — إذا هذي حوالة جديدة، ارفع إيصالها هي", 409);

  const ext = r.mime === "application/pdf" ? "pdf" : r.mime.split("/")[1].replace("jpeg", "jpg");
  const key = `receipts/t${tenantId}/${now}-${randomToken(9)}.${ext}`;
  await env.MEDIA.put(key, r.bytes, { httpMetadata: { contentType: r.mime } });
  const row = await first<{ id: number }>(
    env.DB,
    `INSERT INTO manual_payments (tenant_id, purpose, plan_id, days, pack_id, messages, amount, offer_id, coupon_id, coupon_pct, provider_id, provider_name, txn_ref, txn_norm, file_key, file_mime, file_size, file_hash, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    tenantId, r.purpose, q.plan_id, q.days, q.pack_id, q.messages, q.amount, q.offer_id, q.coupon_id, q.coupon_pct, provider.id, provider.name, txn, norm, key, r.mime, r.bytes.byteLength, hash, r.actor, now,
  );
  const id = row!.id;
  const sar = (q.amount / 100).toLocaleString("en-US");
  const what = await describe(env.DB, r.purpose, q.plan_id, q.messages);
  await audit(env.DB, tenantId, r.actor, "manual_pay.submitted", String(id), { purpose: r.purpose, amount: q.amount, provider: provider.name });
  await notify(env, tenantId, "plan", `📨 وصلنا إيصالك (${sar} ر.س — ${what}). نراجعه ونبلغك أول ما يتفعّل.`, undefined, { link: "/subscription" });
  const t = await first<{ name: string }>(env.DB, "SELECT name FROM tenants WHERE id = ?", tenantId);
  await notify(env, OWNER_TENANT, "plan", `🧾 إيصال جديد: «${t?.name ?? tenantId}» حوّل ${sar} ر.س على ${provider.name} — ${what}. راجعه واعتمده.`, undefined, { link: "/owner?tab=receipts" });
  return { id, amount: q.amount };
}

async function describe(db: D1Database, purpose: string, planId: string | null, messages: number | null): Promise<string> {
  if (purpose === "topup") return `${(messages ?? 0).toLocaleString("en-US")} رسالة إضافية`;
  const p = planId ? await first<{ name: string }>(db, "SELECT name FROM plans WHERE id = ?", planId) : null;
  const name = p?.name ?? planId ?? "";
  return /^(ال)?باقة/.test(name) ? `«${name}»` : `باقة «${name}»`;
}

type Row = { id: number; tenant_id: number; purpose: "plan" | "topup"; plan_id: string | null; days: number; pack_id: number | null; messages: number | null; amount: number; status: string; coupon_id: number | null };

/** Owner approves: the plan period starts (or extends) / the messages are added, once. */
export async function approveReceipt(env: Env, id: number, actor: string, now = Date.now()): Promise<void> {
  const m = await first<Row>(env.DB, "SELECT id, tenant_id, purpose, plan_id, days, pack_id, messages, amount, status, coupon_id FROM manual_payments WHERE id = ?", id);
  if (!m) throw new ManualPayError("not_found", "الإيصال غير موجود", 404);
  if (m.status !== "pending") throw new ManualPayError("done", "هذا الإيصال تمت مراجعته من قبل", 409);
  if (m.purpose === "plan") {
    const block = await planChangeBlock(env, m.tenant_id, m.plan_id ?? "", now);
    if (block) throw new ManualPayError(block.code, `ما قدرنا نفعّل: العميل صار على باقة ثانية — ${block.message}. ارفض الإيصال أو غيّر باقته يدويًا.`, 409);
  }
  // Atomic: two presses (or two owners) cannot apply it twice.
  const claimed = await run(env.DB, "UPDATE manual_payments SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'", actor, now, id);
  if (!claimed.meta.changes) throw new ManualPayError("done", "هذا الإيصال تمت مراجعته من قبل", 409);
  const sar = (m.amount / 100).toLocaleString("en-US");
  if (m.purpose === "topup") {
    await applyTopup(env, { tenantId: m.tenant_id, messages: m.messages ?? 0, packId: m.pack_id, amount: m.amount, actor, manualId: m.id }, now);
  } else {
    const r = await withSchedulingNotice(env, m.tenant_id, () => extendPlan(env.DB, m.tenant_id, m.plan_id!, m.days, now));
    // The coupon counts as used once its receipt is approved (as a card payment once paid).
    if (m.coupon_id) await run(env.DB, "UPDATE sub_coupons SET uses = uses + 1 WHERE id = ?", m.coupon_id);
    const plan = await first<{ name: string }>(env.DB, "SELECT name FROM plans WHERE id = ?", m.plan_id);
    await audit(env.DB, m.tenant_id, actor, "subscription.manual_paid", m.plan_id ?? "", { manual: m.id, amount: m.amount, expires_at: r.expires_at });
    await notify(env, m.tenant_id, "plan", `✅ اعتمدنا إيصالك (${sar} ر.س) وتفعّلت باقة «${plan?.name ?? m.plan_id}» ${m.days} يوم. شكرًا لك 💜`, undefined, { link: "/subscription" });
  }
  await audit(env.DB, OWNER_TENANT, actor, "manual_pay.approved", String(id), { tenant: m.tenant_id, amount: m.amount });
}

/** Owner rejects, with the reason the customer sees. */
export async function rejectReceipt(env: Env, id: number, reason: string, actor: string, now = Date.now()): Promise<void> {
  const m = await first<Row>(env.DB, "SELECT id, tenant_id, purpose, plan_id, days, pack_id, messages, amount, status, coupon_id FROM manual_payments WHERE id = ?", id);
  if (!m) throw new ManualPayError("not_found", "الإيصال غير موجود", 404);
  const r = await run(env.DB, "UPDATE manual_payments SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'", reason, actor, now, id);
  if (!r.meta.changes) throw new ManualPayError("done", "هذا الإيصال تمت مراجعته من قبل", 409);
  await audit(env.DB, OWNER_TENANT, actor, "manual_pay.rejected", String(id), { tenant: m.tenant_id });
  await notify(env, m.tenant_id, "plan", `❌ ما قدرنا نعتمد إيصالك (${(m.amount / 100).toLocaleString("en-US")} ر.س): ${reason}`, undefined, { link: "/subscription" });
}

/** The account's own receipts (newest first), as it sees them. */
/** The customer's own receipts (not the ones they removed from their list); up to `limit` (the export takes more). */
export async function ownReceipts(db: D1Database, tenantId: number, limit = 10) {
  return all(
    db,
    `SELECT m.id, m.purpose, m.plan_id, p.name AS plan_name, m.days, m.messages, m.amount, m.coupon_pct, m.provider_name, m.txn_ref, m.status, m.reject_reason, m.created_at, m.reviewed_at
       FROM manual_payments m LEFT JOIN plans p ON p.id = m.plan_id WHERE m.tenant_id = ? AND m.customer_hidden = 0 ORDER BY m.id DESC LIMIT ?`,
    tenantId,
    Math.min(Math.max(1, Math.floor(limit)), 1000),
  );
}

/** The owner's receipts report for a period (by upload date): every receipt with its customer, and the totals. */
export async function receiptsReport(db: D1Database, from: number, to: number) {
  const rows = await all<{ id: number; tenant_name: string | null; username: string | null; phone: string | null; purpose: string; plan_name: string | null; plan_id: string | null; days: number; messages: number | null; amount: number; coupon_pct: number | null; provider_name: string; txn_ref: string; status: string; reject_reason: string | null; created_at: number; reviewed_at: number | null; reviewed_by: string | null }>(
    db,
    `SELECT m.id, t.name AS tenant_name, (SELECT u.username FROM admin_users u WHERE u.tenant_id = m.tenant_id ORDER BY u.id LIMIT 1) AS username, t.phone,
            m.purpose, p.name AS plan_name, m.plan_id, m.days, m.messages, m.amount, m.coupon_pct, m.provider_name, m.txn_ref, m.status, m.reject_reason, m.created_at, m.reviewed_at, m.reviewed_by
       FROM manual_payments m LEFT JOIN tenants t ON t.id = m.tenant_id LEFT JOIN plans p ON p.id = m.plan_id
      WHERE m.created_at >= ? AND m.created_at < ? ORDER BY m.id DESC LIMIT 5000`,
    from,
    to,
  );
  return rows;
}

/** The owner's review list, with the duplicate marks (the same file or transfer number used on another receipt). */
export async function receiptsForOwner(db: D1Database, status: "pending" | "done") {
  return all(
    db,
    `SELECT m.id, m.tenant_id, t.name AS tenant_name, t.phone, (SELECT u.username FROM admin_users u WHERE u.tenant_id = m.tenant_id ORDER BY u.id LIMIT 1) AS username,
            m.purpose, m.plan_id, p.name AS plan_name, m.days, m.messages, m.amount, m.coupon_pct, (SELECT c.code FROM sub_coupons c WHERE c.id = m.coupon_id) AS coupon_code, m.provider_name, m.txn_ref, m.file_mime, m.file_size, m.file_key != '' AS has_file,
            m.status, m.reject_reason, m.reviewed_by, m.reviewed_at, m.created_at,
            (SELECT COUNT(*) FROM manual_payments x WHERE x.id != m.id AND (x.file_hash = m.file_hash OR (x.txn_norm = m.txn_norm AND x.provider_id IS m.provider_id))) AS dup_count
       FROM manual_payments m JOIN tenants t ON t.id = m.tenant_id LEFT JOIN plans p ON p.id = m.plan_id
      WHERE ${status === "pending" ? "m.status = 'pending'" : "m.status != 'pending'"}
      ORDER BY m.id ${status === "pending" ? "ASC" : "DESC"} LIMIT 100`,
  );
}

/** Deletes a customer's receipt files (the rows stay as the payment record, without the file). */
export async function deleteTenantReceiptFiles(env: Env, tenantId: number): Promise<void> {
  const rows = await all<{ id: number; file_key: string }>(env.DB, "SELECT id, file_key FROM manual_payments WHERE tenant_id = ? AND file_key != ''", tenantId);
  if (env.MEDIA && rows.length) await env.MEDIA.delete(rows.map((r) => r.file_key)).catch(() => undefined);
  await run(env.DB, "UPDATE manual_payments SET file_key = '' WHERE tenant_id = ?", tenantId);
}
