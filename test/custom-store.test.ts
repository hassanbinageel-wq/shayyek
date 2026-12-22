import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb } from "./helpers";
import { setSetting } from "../src/worker/lib/db";
import { orderStatusReply } from "../src/worker/services/orderstatus";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
async function login(u: string, p: string): Promise<H> {
  return { Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).body.token}` };
}
const hook = (key: string, body: unknown) => call("/webhooks/store", { Authorization: `Bearer ${key}` }, "POST", body);
let n = 0;
const ev = (event: string, order?: Record<string, unknown>) => ({ event, event_id: `e${++n}`, occurred_at: "2026-12-22T10:00:00Z", ...(order ? { order } : {}) });
const order = (o: Record<string, unknown> = {}) => ({ id: "9001", number: "100245", status: "in_progress", total: 174, currency: "SAR", coupon: "save10", created_at: "2026-12-22T09:00:00Z", items: [{ product_id: "p1", name: "فستان", quantity: 2, price: 87 }], ...o });

let OWNER: H, A: H, B: H, tA = 0, tB = 0;
beforeEach(async () => {
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).body.id;
  tB = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).body.id;
  await DB.prepare("UPDATE plans SET limits = json_set(limits, '$.store', json('true')) WHERE id = 'max'").run();
  for (const t of [tA, tB]) await call(`/api/owner/tenants/${t}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  A = await login("shop_a", "another-strong-password");
  B = await login("shop_b", "another-strong-password");
});

describe("«متجر خاص»: a store of their own sends its orders", () => {
  it("gives a key once, keeps only its hash, and receives orders with it", async () => {
    const r = await call("/api/stores/custom", A, "POST", { name: "متجري" });
    expect(r.status).toBe(200);
    const key: string = r.body.key;
    expect(key).toMatch(/^shk_/);
    const row = await DB.prepare("SELECT api_key_hash, api_key_hint FROM stores WHERE tenant_id = ? AND platform = 'custom'").bind(tA).first<any>();
    expect(row.api_key_hash).not.toContain(key.slice(4, 20));
    expect(row.api_key_hint).toBe(key.slice(-4));
    const view = (await call("/api/stores/custom", A)).body;
    expect(view.store).toMatchObject({ name: "متجري", status: "active", api_key_hint: key.slice(-4) });
    expect(JSON.stringify(view)).not.toContain(key);

    expect((await hook(key, ev("ping"))).body).toEqual({ ok: true, result: "pong" });
    expect((await hook(key, ev("order.created", order()))).body).toEqual({ ok: true, result: "order" });
    const o = await DB.prepare("SELECT reference, status, total, coupon, items FROM store_orders WHERE order_id = '9001'").first<any>();
    expect(o).toMatchObject({ reference: "100245", status: "in_progress", total: 174, coupon: "SAVE10" });
    expect(JSON.parse(o.items)).toEqual([{ product_id: "p1", name: "فستان", qty: 2, amount: 174 }]);

    // a status update carries only the status: the rest is kept
    const up = ev("order.updated", { id: "9001", status: "shipped" });
    expect((await hook(key, up)).body.result).toBe("order");
    expect(await DB.prepare("SELECT status, total, reference FROM store_orders WHERE order_id = '9001'").first<any>()).toMatchObject({ status: "shipped", total: 174, reference: "100245" });
    // the same event again (a retry): nothing changes
    expect((await hook(key, up)).body.result).toBe("duplicate");
    // deleted
    expect((await hook(key, ev("order.deleted", { id: "9001" }))).body.result).toBe("deleted");
    expect((await DB.prepare("SELECT deleted FROM store_orders WHERE order_id = '9001'").first<any>()).deleted).toBe(1);
  });

  it("refuses a wrong key, bad data and personal data fields stay out", async () => {
    const key = (await call("/api/stores/custom", A, "POST", {})).body.key;
    expect((await hook("shk_wrong", ev("ping"))).status).toBe(401);
    expect((await call("/webhooks/store", {}, "POST", ev("ping"))).status).toBe(401);
    expect((await hook(key, "{not json")).status).toBe(400);
    const bad = await hook(key, ev("order.created", order({ status: "sent_somewhere" })));
    expect(bad.status).toBe(422);
    expect(bad.body.detail).toContain("order.status");
    expect((await DB.prepare("SELECT last_error FROM stores WHERE tenant_id = ? AND platform = 'custom'").bind(tA).first<any>()).last_error).toContain("order.status");
    expect((await hook(key, ev("order.created"))).status).toBe(422); // an order event without an order
    // fields Shayyek does not take (a name, a phone) are dropped, never stored
    await hook(key, ev("order.created", order({ id: "9002", customer: { name: "سارة", phone: "0500000000" } })));
    const row = await DB.prepare("SELECT * FROM store_orders WHERE order_id = '9002'").first<any>();
    expect(JSON.stringify(row)).not.toMatch(/سارة|0500000000/);
  });

  it("keeps each customer's store to itself", async () => {
    const keyA = (await call("/api/stores/custom", A, "POST", {})).body.key;
    const keyB = (await call("/api/stores/custom", B, "POST", {})).body.key;
    await hook(keyA, ev("order.created", order({ id: "1", number: "555111" })));
    await hook(keyB, ev("order.created", order({ id: "1", number: "777222", status: "delivered" })));
    const rows = await DB.prepare("SELECT s.tenant_id, o.reference FROM store_orders o JOIN stores s ON s.id = o.store_id ORDER BY s.tenant_id").all<any>();
    expect(rows.results).toEqual([{ tenant_id: tA, reference: "555111" }, { tenant_id: tB, reference: "777222" }]);
    // order tracking: each customer finds only their own order
    for (const t of [tA, tB]) await setSetting(DB, t, "order_status_reply", true);
    expect(await orderStatusReply(DB, tA, "x", "555111")).toContain("قيد التنفيذ");
    expect(await orderStatusReply(DB, tA, "x", "777222")).toBeNull();
    expect(await orderStatusReply(DB, tB, "y", "777222")).toContain("تم التوصيل");
    // B's key cannot touch A's order (same order id): it goes to B's own store
    await hook(keyB, ev("order.updated", { id: "1", status: "canceled" }));
    expect(await orderStatusReply(DB, tA, "z", "555111")).toContain("قيد التنفيذ");
  });

  it("a new key replaces the old one; disconnecting stops it; staff cannot take a key", async () => {
    const first = (await call("/api/stores/custom", A, "POST", {})).body.key;
    const second = (await call("/api/stores/custom", A, "POST", {})).body.key;
    expect((await hook(first, ev("ping"))).status).toBe(401);
    expect((await hook(second, ev("ping"))).status).toBe(200);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM stores WHERE tenant_id = ? AND platform = 'custom'").bind(tA).first<any>()).n).toBe(1);
    expect((await call("/api/stores/custom", A, "DELETE")).body.ok).toBe(true);
    expect((await hook(second, ev("ping"))).status).toBe(401);
    expect((await call("/api/stores/custom", A)).body.store).toBeNull();
    // staff
    const made = await call("/api/staff", A, "POST", { username: "a_staff", display_name: "موظف", password: "staff-strong-password-1", perms: ["store"] });
    const S = await login("a_staff", "staff-strong-password-1");
    expect((await call("/api/stores/custom", S, "POST", {})).status).toBe(403);
  });
  it("receives its products, so they show where products are picked (link, stock)", async () => {
    const key = (await call("/api/stores/custom", A, "POST", {})).body.key;
    const prod = (o: Record<string, unknown> = {}) => ({ id: "p1", name: "فستان أخضر", url: "https://my-store.example/p/1", image_url: "https://my-store.example/i/1.jpg", price: 174, currency: "SAR", quantity: 5, ...o });
    const pv = (event: string, product?: Record<string, unknown>) => ({ event, event_id: `e${++n}`, ...(product ? { product } : {}) });
    expect((await hook(key, pv("product.created", prod()))).body.result).toBe("product");
    let items = (await call("/api/store/products", A)).body.items;
    expect(items).toEqual([{ product_id: "p1", name: "فستان أخضر", url: "https://my-store.example/p/1", image_url: "https://my-store.example/i/1.jpg", price: 174, currency: "SAR" }]);
    expect((await call("/api/store/products", B)).body.items).toEqual([]); // not another customer's
    // stock out, then a price change that says nothing about stock keeps it out
    await hook(key, pv("product.updated", { id: "p1", in_stock: false }));
    await hook(key, pv("product.updated", { id: "p1", price: 150 }));
    expect(await DB.prepare("SELECT stock_status, price, name FROM store_products WHERE product_id = 'p1'").first<any>()).toMatchObject({ stock_status: "out", price: 150, name: "فستان أخضر" });
    // a link must be https
    expect((await hook(key, pv("product.updated", { id: "p2", url: "http://insecure.example" }))).status).toBe(422);
    expect((await hook(key, pv("product.updated"))).status).toBe(422); // no product
    await hook(key, pv("product.deleted", { id: "p1" }));
    items = (await call("/api/store/products", A)).body.items;
    expect(items).toEqual([]);
  });
  it("takes the whole catalogue at once, logs every message, and keeps its name and site", async () => {
    const key = (await call("/api/stores/custom", A, "POST", {})).body.key;
    const products = Array.from({ length: 3 }, (_, i) => ({ id: `s${i}`, name: `منتج ${i}`, url: `https://my-store.example/p/${i}`, price: 10 + i, quantity: i }));
    expect((await hook(key, { event: "products.sync", event_id: "sync-1", products })).body.result).toBe("products");
    expect((await call("/api/store/products", A)).body.items.map((x: any) => x.product_id).sort()).toEqual(["s0", "s1", "s2"]);
    expect((await DB.prepare("SELECT stock_status FROM store_products WHERE product_id = 's0'").first<any>()).stock_status).toBe("out");
    expect((await hook(key, { event: "products.sync", event_id: "sync-2", products: [] })).status).toBe(422);
    await hook(key, ev("order.created", order({ status: "teleported" })));
    // the log shows only what was refused (newest first), with the reason, for this customer only
    const log = (await call("/api/stores/custom/log", A)).body.items;
    expect(log.map((x: any) => x.event)).toEqual(["order.created", "products.sync"]);
    expect(log[0]).toMatchObject({ ref: "100245" });
    expect(log[0].detail).toContain("order.status");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM store_hook_log WHERE ok = 1").first<any>()).n).toBe(1); // kept, not shown
    expect((await call("/api/stores/custom/log", B)).body.items).toEqual([]);
    // name and site
    expect((await call("/api/stores/custom", A, "PUT", { name: "دن ستور", domain: "https://Done-Store.sa/shop" })).status).toBe(200);
    expect((await call("/api/stores/custom", A)).body.store).toMatchObject({ name: "دن ستور", domain: "done-store.sa" });
    expect((await call("/api/stores/custom", A, "PUT", { domain: "not a site" })).status).toBe(422);
    // a logo: a small image made on the device, or removed; never a link or a script
    const logo = "data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA";
    expect((await call("/api/stores/custom", A, "PUT", { logo })).status).toBe(200);
    expect((await call("/api/stores/custom", A)).body.store).toMatchObject({ avatar_url: logo, name: "دن ستور" });
    expect((await call("/api/stores/custom", A, "PUT", { logo: "https://evil.example/x.svg" })).status).toBe(422);
    expect((await call("/api/stores/custom", A, "PUT", { logo: "data:image/svg+xml;base64,PHN2Zz4=" })).status).toBe(422);
    expect((await call("/api/stores/custom", A, "PUT", { logo: null })).status).toBe(200);
    expect((await call("/api/stores/custom", A)).body.store.avatar_url).toBeNull();
    expect((await call("/api/stores/custom", B, "PUT", { name: "x" })).status).toBe(404); // B has no custom store
  });

  it("keeps only the latest 50 log lines", async () => {
    const key = (await call("/api/stores/custom", A, "POST", {})).body.key;
    for (let i = 0; i < 55; i++) await hook(key, ev("ping"));
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM store_hook_log").first<any>()).n).toBe(50);
  });
});
