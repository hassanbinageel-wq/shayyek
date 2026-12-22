import { z } from "zod";
import { first, run } from "../lib/db";
import { randomToken, sha256Hex } from "../lib/crypto";

/**
 * «متجر خاص»: a store the account holder built sends its orders here (POST /webhooks/store) with an API key, and
 * Shayyek treats them like a Salla store's: order tracking by number, store analytics, the monthly value report.
 * One custom store per subscription. The key is shown once; only its hash is kept. No shopper personal data is
 * accepted: no name, phone, email or address — orders keep amounts, status, coupon, products and time.
 */

export const CUSTOM_STATUSES = ["payment_pending", "under_review", "in_progress", "completed", "shipped", "delivering", "delivered", "canceled", "refunded"] as const;
const KEY_PREFIX = "shk_";
const money = z.number().finite().min(0).max(100_000_000).nullable().optional();
const text = (n: number) => z.string().trim().min(1).max(n);

const https = z.string().trim().max(1000).refine((v) => /^https:\/\/[^\s]+$/.test(v), "يبدأ بـ https://");

export const customEventSchema = z.object({
  event: z.enum(["order.created", "order.updated", "order.deleted", "product.created", "product.updated", "product.deleted", "ping"]),
  event_id: text(100),
  occurred_at: z.string().max(40).optional(),
  order: z
    .object({
      id: z.union([text(60), z.number().int()]).transform(String),
      number: z.union([text(60), z.number().int()]).transform(String).nullable().optional(),
      status: z.enum(CUSTOM_STATUSES).nullable().optional(),
      total: money,
      currency: z.string().trim().regex(/^[A-Za-z]{3}$/).nullable().optional(),
      subtotal: money,
      discount: money,
      shipping: money,
      tax: money,
      coupon: z.string().trim().max(60).nullable().optional(),
      created_at: z.string().max(40).nullable().optional(),
      items: z
        .array(z.object({ product_id: z.union([text(60), z.number().int()]).transform(String), name: z.string().max(200).nullable().optional(), quantity: z.number().int().min(1).max(100_000).optional(), price: money }))
        .max(200)
        .optional(),
    })
    .optional(),
  product: z
    .object({
      id: z.union([text(60), z.number().int()]).transform(String),
      name: z.string().trim().max(200).nullable().optional(),
      url: https.nullable().optional(),
      image_url: https.nullable().optional(),
      price: money,
      currency: z.string().trim().regex(/^[A-Za-z]{3}$/).nullable().optional(),
      quantity: z.number().int().min(0).max(100_000_000).nullable().optional(),
      in_stock: z.boolean().nullable().optional(),
      status: z.enum(["active", "hidden"]).nullable().optional(),
    })
    .optional(),
});
export type CustomEvent = z.infer<typeof customEventSchema>;

export type CustomStoreView = { id: number; name: string | null; status: string; api_key_hint: string | null; last_event_at: number | null; connected_at: number };

export async function customStoreOf(db: D1Database, tenantId: number): Promise<CustomStoreView | null> {
  return first<CustomStoreView>(db, "SELECT id, name, status, api_key_hint, last_event_at, connected_at FROM stores WHERE tenant_id = ? AND platform = 'custom' AND status != 'disconnected'", tenantId);
}

/** Connects (or gives a new key to) this subscription's custom store. Returns the key: shown once, never stored. */
export async function issueCustomStoreKey(db: D1Database, tenantId: number, name: string | null, now = Date.now()): Promise<{ key: string; store_id: number }> {
  const key = `${KEY_PREFIX}${randomToken(32)}`;
  const hash = await sha256Hex(key);
  const row = await first<{ id: number }>(
    db,
    `INSERT INTO stores (tenant_id, platform, merchant_id, name, status, api_key_hash, api_key_hint, connected_at, created_at, updated_at)
     VALUES (?, 'custom', ?, ?, 'active', ?, ?, ?, ?, ?)
     ON CONFLICT(platform, merchant_id) DO UPDATE SET name = COALESCE(excluded.name, stores.name), status = 'active', api_key_hash = excluded.api_key_hash,
       api_key_hint = excluded.api_key_hint, last_error = NULL, connected_at = CASE WHEN stores.status = 'disconnected' THEN excluded.connected_at ELSE stores.connected_at END, updated_at = excluded.updated_at
     RETURNING id`,
    tenantId, `t${tenantId}`, name, hash, key.slice(-4), now, now, now,
  );
  return { key, store_id: row!.id };
}

/** Stops the custom store: its key stops working; its orders stay (as with a disconnected Salla store). */
export async function disconnectCustomStore(db: D1Database, tenantId: number, now = Date.now()): Promise<boolean> {
  const r = await first<{ id: number }>(db, "UPDATE stores SET status = 'disconnected', api_key_hash = NULL, updated_at = ? WHERE tenant_id = ? AND platform = 'custom' AND status != 'disconnected' RETURNING id", now, tenantId);
  return !!r;
}

/** The store behind a key, or null (unknown key, disconnected). */
export async function storeForKey(db: D1Database, key: string | null | undefined): Promise<{ id: number; tenant_id: number } | null> {
  if (!key || !key.startsWith(KEY_PREFIX) || key.length > 120) return null;
  return first<{ id: number; tenant_id: number }>(db, "SELECT id, tenant_id FROM stores WHERE api_key_hash = ? AND platform = 'custom' AND status = 'active'", await sha256Hex(key));
}

const ms = (s: string | null | undefined) => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isFinite(t) && t > 0 ? t : null;
};

/** Applies one event from a custom store. Returns what happened; a repeated event_id changes nothing. */
export type StockHook = (productId: string, prev: string | null, next: "in" | "out" | null) => Promise<void>;

export async function applyCustomEvent(db: D1Database, storeId: number, ev: CustomEvent, now = Date.now(), onStock?: StockHook): Promise<"pong" | "duplicate" | "order" | "deleted" | "product" | "product_deleted" | "no_order" | "no_product"> {
  await run(db, "UPDATE stores SET last_event_at = ?, last_error = NULL WHERE id = ?", now, storeId);
  if (ev.event === "ping") return "pong";
  if (ev.event.startsWith("product.")) {
    const pr = ev.product;
    if (!pr) return "no_product";
    if (ev.event === "product.deleted") {
      await run(db, "UPDATE store_products SET status = 'deleted', updated_at = ? WHERE store_id = ? AND product_id = ?", now, storeId, pr.id);
      return "product_deleted";
    }
    // Stock: an explicit in_stock wins; else a quantity (0 = out); neither = unknown (kept as it was).
    const stock = pr.in_stock === true ? "in" : pr.in_stock === false ? "out" : typeof pr.quantity === "number" ? (pr.quantity > 0 ? "in" : "out") : null;
    const before = await first<{ stock_status: string | null }>(db, "SELECT stock_status FROM store_products WHERE store_id = ? AND product_id = ?", storeId, pr.id);
    await run(
      db,
      `INSERT INTO store_products (store_id, product_id, name, url, image_url, price, currency, status, updated_at, stock_status, quantity, stock_changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(store_id, product_id) DO UPDATE SET name = COALESCE(excluded.name, name), url = COALESCE(excluded.url, url), image_url = COALESCE(excluded.image_url, image_url),
         price = COALESCE(excluded.price, price), currency = COALESCE(excluded.currency, currency), status = excluded.status, updated_at = excluded.updated_at,
         stock_status = COALESCE(excluded.stock_status, stock_status), quantity = COALESCE(excluded.quantity, quantity),
         stock_changed_at = CASE WHEN excluded.stock_status IS NOT NULL AND excluded.stock_status IS NOT stock_status THEN excluded.stock_changed_at ELSE stock_changed_at END`,
      storeId, pr.id, pr.name ?? null, pr.url ?? null, pr.image_url ?? null, pr.price ?? null, pr.currency ? pr.currency.toUpperCase() : null,
      pr.status === "hidden" ? "hidden" : "sale", now, stock, pr.quantity ?? null, now,
    );
    if (onStock && stock) await onStock(pr.id, before?.stock_status ?? null, stock);
    return "product";
  }
  if (!ev.order) return "no_order";
  const fresh = await first(db, "INSERT INTO store_events (store_id, event_id, received_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING event_id", storeId, ev.event_id, now);
  if (!fresh) return "duplicate";
  // Old events are only needed against retries: a week is plenty.
  if (Math.random() < 0.02) await run(db, "DELETE FROM store_events WHERE store_id = ? AND received_at < ?", storeId, now - 7 * 86_400_000);
  const o = ev.order;
  if (ev.event === "order.deleted") {
    await run(db, "UPDATE store_orders SET deleted = 1, updated_at = ? WHERE store_id = ? AND order_id = ?", now, storeId, o.id);
    return "deleted";
  }
  const items = (o.items ?? []).map((i) => ({ product_id: i.product_id, name: i.name ?? null, qty: i.quantity ?? 1, amount: (i.price ?? 0) * (i.quantity ?? 1) }));
  // An update may carry only what changed: what it does not carry is kept.
  await run(
    db,
    `INSERT INTO store_orders (store_id, order_id, reference, status, total, currency, coupon, items, ordered_at, updated_at, subtotal, discount, shipping, tax)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(store_id, order_id) DO UPDATE SET reference = COALESCE(excluded.reference, reference), status = COALESCE(excluded.status, status),
       total = COALESCE(excluded.total, total), currency = COALESCE(excluded.currency, currency), coupon = COALESCE(excluded.coupon, coupon),
       items = CASE WHEN excluded.items != '[]' THEN excluded.items ELSE items END, deleted = 0, updated_at = excluded.updated_at,
       subtotal = COALESCE(excluded.subtotal, subtotal), discount = COALESCE(excluded.discount, discount), shipping = COALESCE(excluded.shipping, shipping), tax = COALESCE(excluded.tax, tax)`,
    storeId, o.id, o.number ?? null, o.status ?? null, o.total ?? null, o.currency ? o.currency.toUpperCase() : null, o.coupon ? o.coupon.toUpperCase() : null,
    JSON.stringify(items), ms(o.created_at) ?? ms(ev.occurred_at) ?? now, now, o.subtotal ?? null, o.discount ?? null, o.shipping ?? null, o.tax ?? null,
  );
  return "order";
}
