import { z } from "zod";
import { all, first, run } from "../lib/db";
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

const productSchema = z.object({
  id: z.union([text(60), z.number().int()]).transform(String),
  name: z.string().trim().max(200).nullable().optional(),
  url: https.nullable().optional(),
  image_url: https.nullable().optional(),
  price: money,
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).nullable().optional(),
  quantity: z.number().int().min(0).max(100_000_000).nullable().optional(),
  in_stock: z.boolean().nullable().optional(),
  status: z.enum(["active", "hidden"]).nullable().optional(),
});

export const customEventSchema = z.object({
  event: z.enum(["order.created", "order.updated", "order.deleted", "product.created", "product.updated", "product.deleted", "products.sync", "ping"]),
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
  product: productSchema.optional(),
  products: z.array(productSchema).min(1).max(200).optional(),
});
export type CustomEvent = z.infer<typeof customEventSchema>;

export type CustomStoreView = { id: number; name: string | null; domain: string | null; avatar_url: string | null; status: string; last_error: string | null; api_key_hint: string | null; last_event_at: number | null; connected_at: number };

export async function customStoreOf(db: D1Database, tenantId: number): Promise<CustomStoreView | null> {
  return first<CustomStoreView>(db, "SELECT id, name, domain, avatar_url, status, last_error, api_key_hint, last_event_at, connected_at FROM stores WHERE tenant_id = ? AND platform = 'custom' AND status != 'disconnected'", tenantId);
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

export type StockHook = (productId: string, prev: string | null, next: "in" | "out" | null) => Promise<void>;

type Product = z.infer<typeof productSchema>;

async function upsertProduct(db: D1Database, storeId: number, pr: Product, now: number, onStock?: StockHook): Promise<void> {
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
}

/** Applies one event from a custom store. Returns what happened; a repeated order event_id changes nothing. */
export async function applyCustomEvent(db: D1Database, storeId: number, ev: CustomEvent, now = Date.now(), onStock?: StockHook): Promise<"pong" | "duplicate" | "order" | "deleted" | "product" | "products" | "product_deleted" | "no_order" | "no_product"> {
  await run(db, "UPDATE stores SET last_event_at = ?, last_error = NULL WHERE id = ?", now, storeId);
  if (ev.event === "ping") return "pong";
  if (ev.event === "products.sync") {
    // A whole catalogue at once (up to 200 per message): the first connection, or a periodic refresh.
    if (!ev.products?.length) return "no_product";
    for (const pr of ev.products) await upsertProduct(db, storeId, pr, now, onStock);
    return "products";
  }
  if (ev.event.startsWith("product.")) {
    const pr = ev.product;
    if (!pr) return "no_product";
    if (ev.event === "product.deleted") {
      await run(db, "UPDATE store_products SET status = 'deleted', updated_at = ? WHERE store_id = ? AND product_id = ?", now, storeId, pr.id);
      return "product_deleted";
    }
    await upsertProduct(db, storeId, pr, now, onStock);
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

/** What a custom store sent, newest first, for the account holder to see (the latest 50 are kept). */
export async function logHook(db: D1Database, storeId: number, e: { event: string; ref: string | null; ok: boolean; detail: string | null }, now = Date.now()): Promise<void> {
  await run(db, "INSERT INTO store_hook_log (store_id, received_at, event, ref, ok, detail) VALUES (?, ?, ?, ?, ?, ?)", storeId, now, e.event.slice(0, 40), e.ref?.slice(0, 60) ?? null, e.ok ? 1 : 0, e.detail?.slice(0, 200) ?? null);
  await run(db, "DELETE FROM store_hook_log WHERE store_id = ? AND id <= (SELECT id FROM store_hook_log WHERE store_id = ? ORDER BY id DESC LIMIT 1 OFFSET 50)", storeId, storeId);
}

/** The custom store's name, site and logo, as the account holder sets them (shown in store analytics). */
export async function setCustomStoreInfo(db: D1Database, tenantId: number, info: { name?: string | null; domain?: string | null; logo?: string | null }, now = Date.now()): Promise<boolean> {
  const r = await first<{ id: number }>(
    db,
    `UPDATE stores SET name = COALESCE(?, name), domain = CASE WHEN ? THEN ? ELSE domain END, avatar_url = CASE WHEN ? THEN ? ELSE avatar_url END, updated_at = ?
     WHERE tenant_id = ? AND platform = 'custom' AND status != 'disconnected' RETURNING id`,
    info.name ?? null, info.domain !== undefined ? 1 : 0, info.domain ?? null, info.logo !== undefined ? 1 : 0, info.logo ?? null, now, tenantId,
  );
  return !!r;
}

/** Messages the store sent that were refused in the last week (newest first): only these need the holder's eye. */
export async function hookLog(db: D1Database, tenantId: number, now = Date.now()) {
  return all<{ received_at: number; event: string; ref: string | null; ok: number; detail: string | null }>(
    db,
    "SELECT l.received_at, l.event, l.ref, l.ok, l.detail FROM store_hook_log l JOIN stores s ON s.id = l.store_id WHERE s.tenant_id = ? AND s.platform = 'custom' AND l.ok = 0 AND l.received_at > ? ORDER BY l.id DESC LIMIT 10",
    tenantId, now - 7 * 86_400_000,
  );
}
