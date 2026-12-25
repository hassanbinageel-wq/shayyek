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
async function login(u: string, p: string): Promise<H> {
  return { Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).body.token}` };
}
const PW = "another-strong-password";
let OWNER: H, A: H, tA = 0, tB = 0;
beforeEach(async () => {
  await resetDb();
  await seedAccount();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: PW })).body.id;
  tB = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: PW })).body.id;
  A = await login("shop_a", PW);
});

describe("«حذف حسابي»", () => {
  it("the account holder deletes their account and all its data; others are untouched; the owner hears", async () => {
    await call("/api/support", A, "POST", { category: "question", subject: "سؤال", body: "مرحبا" });
    expect((await call("/api/account/delete", A, "POST", { password: "wrong-password", confirm: "حذف حسابي" })).status).toBe(403);
    expect((await call("/api/account/delete", A, "POST", { password: PW, confirm: "احذف" })).status).toBe(422);
    expect((await call("/api/account/delete", A, "POST", { password: PW, confirm: "حذف حسابي" })).status).toBe(200);
    expect(await DB.prepare("SELECT id FROM tenants WHERE id = ?").bind(tA).first()).toBeNull();
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE tenant_id = ?").bind(tA).first<any>()).n).toBe(0);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM support_threads WHERE tenant_id = ?").bind(tA).first<any>()).n).toBe(0);
    expect((await call("/api/auth/me", A)).status).toBe(401); // signed out everywhere
    expect(await DB.prepare("SELECT id FROM tenants WHERE id = ?").bind(tB).first()).not.toBeNull();
    const bell = (await DB.prepare("SELECT title FROM app_notifications WHERE tenant_id = 1 AND title LIKE '%حذف حسابه%'").all<any>()).results;
    expect(bell).toHaveLength(1);
  });

  it("staff and the owner cannot use it", async () => {
    await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
    expect((await call("/api/staff", A, "POST", { username: "sara_staff", display_name: "سارة", password: PW, perms: ["inbox"] })).status).toBe(200);
    const S = await login("sara_staff", PW);
    expect((await call("/api/account/delete", S, "POST", { password: PW, confirm: "حذف حسابي" })).status).toBe(403);
    expect((await call("/api/account/delete", OWNER, "POST", { password: "a-very-strong-password", confirm: "حذف حسابي" })).status).toBe(409);
    expect(await DB.prepare("SELECT id FROM tenants WHERE id = ?").bind(tA).first()).not.toBeNull();
  });

  it("the public deletion page explains how", async () => {
    const r = await SELF.fetch(new Request(`${BASE}/data-deletion`));
    expect(await r.text()).toContain("حذف حسابي");
    const en = await SELF.fetch(new Request(`${BASE}/data-deletion?lang=en`));
    expect(await en.text()).toContain("Delete my account");
  });
});
