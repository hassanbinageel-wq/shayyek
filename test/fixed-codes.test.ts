import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount } from "./helpers";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
async function login(username: string): Promise<H> {
  const r = await call("/api/auth/login", {}, "POST", { username, password: username === "admin" ? "a-very-strong-password" : "another-strong-password", client: "app" });
  return { Authorization: `Bearer ${r.body.token}` };
}
const DAY = 86_400_000;
let OWNER: H, A: H, B: H, tA = 0, tB = 0;
const sub = (id: number) => DB.prepare("SELECT plan_id, plan_expires_at FROM tenants WHERE id = ?").bind(id).first<any>();

beforeEach(async () => {
  await resetDb();
  await seedAccount();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin");
  tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).body.id;
  tB = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).body.id;
  A = await login("shop_a");
  B = await login("shop_b");
});

describe("fixed activation codes (no payment)", () => {
  it("the same «كود الخصم» box recognises it; «فعّل الحين» activates the plan once per customer; owner told", async () => {
    expect((await call("/api/owner/fixed-codes", OWNER, "POST", { code: "ramadan", plan_ids: ["basic"], days: 7, max_uses: 5 })).status).toBe(200);
    const chk = await call("/api/public/coupon?code=RAMADAN");
    expect(chk.body).toMatchObject({ code: "RAMADAN", percent: 100, plans: ["basic"], kind: "activation" });

    const r = await call("/api/subscription/activate", A, "POST", { code: "ramadan", plan_id: "basic" });
    expect(r.status).toBe(200);
    const s = await sub(tA);
    expect(s.plan_id).toBe("basic");
    expect(Math.round((s.plan_expires_at - Date.now()) / DAY)).toBe(7);
    // once per customer
    const again = await call("/api/subscription/activate", A, "POST", { code: "RAMADAN", plan_id: "basic" });
    expect(again.status).toBe(422);
    expect(again.body.error.code).toBe("used");
    // a plan the code does not cover
    expect((await call("/api/subscription/activate", B, "POST", { code: "RAMADAN", plan_id: "max" })).body.error.code).toBe("wrong_plan");
    // the owner's bell, and who used it
    const n = await DB.prepare("SELECT tenant_id, title FROM app_notifications WHERE title LIKE '%تفعيل بكود%'").all<any>();
    expect(n.results.map((x) => x.tenant_id)).toEqual([1]);
    const list = (await call("/api/owner/fixed-codes", OWNER)).body;
    expect(list[0]).toMatchObject({ code: "RAMADAN", uses: 1, used_by: [{ tenant_id: tA, plan_id: "basic" }] });
  });

  it("stops at the use limit, after the end date, or when paused; days add after a running subscription", async () => {
    await call("/api/owner/fixed-codes", OWNER, "POST", { code: "ONE", plan_ids: ["basic"], max_uses: 1 });
    expect((await call("/api/subscription/activate", A, "POST", { code: "ONE", plan_id: "basic" })).status).toBe(200);
    expect((await call("/api/subscription/activate", B, "POST", { code: "ONE", plan_id: "basic" })).body.error.code).toBe("used_up");
    expect((await call("/api/public/coupon?code=ONE")).status).toBe(404);
    expect((await sub(tB)).plan_id).not.toBe("basic");

    // plan's normal period when no days are set; added after the current expiry
    const before = (await sub(tA)).plan_expires_at;
    await call("/api/owner/fixed-codes", OWNER, "POST", { code: "MORE", plan_ids: ["basic"] });
    expect((await call("/api/subscription/activate", A, "POST", { code: "MORE", plan_id: "basic" })).status).toBe(200);
    expect(Math.round(((await sub(tA)).plan_expires_at - before) / DAY)).toBe(30);

    await call("/api/owner/fixed-codes", OWNER, "POST", { code: "OLD", plan_ids: ["basic"], expires_at: Date.now() - 1000 });
    expect((await call("/api/subscription/activate", B, "POST", { code: "OLD", plan_id: "basic" })).status).toBe(422);
    await call("/api/owner/fixed-codes", OWNER, "POST", { code: "PAUSED", plan_ids: ["basic"] });
    const id = (await call("/api/owner/fixed-codes", OWNER)).body.find((c: any) => c.code === "PAUSED").id;
    await call(`/api/owner/fixed-codes/${id}`, OWNER, "PUT", { active: false });
    expect((await call("/api/subscription/activate", B, "POST", { code: "PAUSED", plan_id: "basic" })).status).toBe(422);
  });

  it("only the owner makes codes; names never clash with discount codes; one-person HSN codes work in the same box", async () => {
    expect((await call("/api/owner/fixed-codes", A, "POST", { code: "MINE", plan_ids: ["max"] })).status).toBe(403);
    await call("/api/owner/coupons", OWNER, "POST", { code: "SALE", percent: 20 });
    expect((await call("/api/owner/fixed-codes", OWNER, "POST", { code: "SALE", plan_ids: ["basic"] })).status).toBe(409);
    expect((await call("/api/owner/fixed-codes", OWNER, "POST", { code: "HSNFREE", plan_ids: ["basic"] })).status).toBe(422);
    expect((await call("/api/public/coupon?code=SALE")).body).toMatchObject({ percent: 20, kind: "discount" });

    const hsn = (await call("/api/owner/codes", OWNER, "POST", { plan_id: "pro", days: 10, count: 1 })).body.codes[0];
    expect((await call(`/api/public/coupon?code=${encodeURIComponent(hsn)}`)).body).toMatchObject({ kind: "activation", plans: ["pro"] });
    expect((await call("/api/subscription/activate", B, "POST", { code: hsn, plan_id: "basic" })).body.error.code).toBe("wrong_plan");
    expect((await call("/api/subscription/activate", B, "POST", { code: hsn, plan_id: "pro" })).status).toBe(200);
    expect((await sub(tB)).plan_id).toBe("pro");
    expect((await call("/api/subscription/activate", A, "POST", { code: hsn, plan_id: "pro" })).status).toBe(422);
    // new codes have no prefix; codes handed out before with «HSN-» still work, typed either way
    expect(hsn).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const older = (await call("/api/owner/codes", OWNER, "POST", { plan_id: "pro", days: 5, count: 1 })).body.codes[0];
    expect((await call("/api/subscription/activate", A, "POST", { code: `HSN-${older}`, plan_id: "pro" })).status).toBe(200);
    // a fixed code may not look like a one-person code
    expect((await call("/api/owner/fixed-codes", OWNER, "POST", { code: "ABCD-EFGH-JKLM", plan_ids: ["basic"] })).status).toBe(422);
  });
});

describe("old subscription notices leave the bell", () => {
  it("the «ended» notice replaces the reminders; renewing clears them", async () => {
    const { notifyEndedSubscriptions, remindExpiringSubscriptions } = await import("../src/worker/services/notify");
    const { TEST_ENV } = await import("./helpers");
    const now = Date.now();
    await DB.prepare("UPDATE tenants SET plan_id = 'basic', plan_expires_at = ? WHERE id = ?").bind(now + DAY, tA).run();
    await remindExpiringSubscriptions(TEST_ENV, now);
    await DB.prepare("UPDATE tenants SET plan_expires_at = ? WHERE id = ?").bind(now - 1000, tA).run();
    await notifyEndedSubscriptions(TEST_ENV, now);
    let bell = (await DB.prepare("SELECT title FROM app_notifications WHERE tenant_id = ? AND kind = 'expiry'").bind(tA).all<any>()).results;
    expect(bell.map((b) => b.title)).toEqual(["⛔ انتهى اشتراكك — جدّد اشتراكك وترجع ردودك تشتغل على طول."]);
    await DB.prepare("UPDATE tenants SET plan_expires_at = ? WHERE id = ?").bind(now + 30 * DAY, tA).run();
    await notifyEndedSubscriptions(TEST_ENV, now + 60_000);
    bell = (await DB.prepare("SELECT title FROM app_notifications WHERE tenant_id = ? AND kind = 'expiry'").bind(tA).all<any>()).results;
    expect(bell).toHaveLength(0);
  });
});
