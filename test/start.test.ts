import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount } from "./helpers";

const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request("https://hsn.example.workers.dev" + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
const login = async (u: string, p: string): Promise<H> => ({ Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).body.token}` });
const PW = "another-strong-password";
const start = async (h: H) => (await call("/api/auth/me", h)).body.start;
const keys = async (h: H) => (await start(h))?.map((c: any) => c.key) ?? null;
const tenant = async (u: string) => (await DB.prepare("SELECT tenant_id AS t FROM admin_users WHERE username = ?").bind(u).first<{ t: number }>())!.t;
let OWNER: H, A: H, B: H;

describe("the start screen after signing up", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
    await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
    OWNER = await login("admin", "a-very-strong-password");
    for (const u of ["shop_a", "shop_b"]) await call("/api/owner/tenants", OWNER, "POST", { name: u, username: u, password: PW });
    await DB.prepare("UPDATE tenants SET plan_id = 'pro', plan_expires_at = ? WHERE id IN (?, ?)").bind(Date.now() + 30 * 86_400_000, await tenant("shop_a"), await tenant("shop_b")).run();
    [A, B] = [await login("shop_a", PW), await login("shop_b", PW)];
  });

  it("offers a new customer Instagram only while the others are closed; never the owner", async () => {
    expect(await keys(A)).toEqual(["instagram"]);
    expect(await start(OWNER)).toBeNull();
  });

  it("skipping is remembered on every device of that customer, and of no other", async () => {
    expect((await call("/api/auth/start/skip", A, "POST", {})).status).toBe(200);
    expect(await start(await login("shop_a", PW))).toBeNull();
    expect(await keys(B)).toEqual(["instagram"]);
    expect((await call("/api/auth/start/skip", {}, "POST", {})).status).toBe(401);
  });

  it("goes away once anything was connected, for that customer only", async () => {
    await DB.prepare("INSERT INTO instagram_accounts (ig_user_id, username, status, tenant_id, created_at, updated_at) VALUES ('ig_new', 'shop', 'disconnected', ?, 1, 1)").bind(await tenant("shop_a")).run();
    expect(await start(A)).toBeNull();
    expect(await keys(B)).toEqual(["instagram"]);
    await DB.prepare("INSERT INTO facebook_pages (tenant_id, page_id, name, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at) VALUES (?, 'pg1', 'p', 'x', 'y', 'active', 'subscribed', 0, 0)").bind(await tenant("shop_b")).run();
    expect(await start(B)).toBeNull();
  });

  it("Facebook joins by itself when the owner opens it for customers", async () => {
    expect((await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true })).status).toBe(200);
    expect(await keys(A)).toEqual(["instagram", "facebook"]);
    expect(await keys(B)).toEqual(["instagram", "facebook"]);
  });

  it("opened for one customer: only that one sees it", async () => {
    await DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, 'true', 1)").bind(`t${await tenant("shop_a")}:facebook_access`).run();
    expect(await keys(A)).toEqual(["instagram", "facebook"]);
    expect(await keys(B)).toEqual(["instagram"]);
  });

  it("a customer without an active plan sees the normal app (the plans come first)", async () => {
    await DB.prepare("UPDATE tenants SET plan_expires_at = 1 WHERE id = ?").bind(await tenant("shop_a")).run();
    expect(await start(A)).toBeNull();
    expect(await keys(B)).toEqual(["instagram"]);
  });

  it("a staff login never sees it and cannot skip it", async () => {
    await DB.prepare("INSERT INTO admin_users (username, password_hash, tenant_id, role, perms, created_at, updated_at) SELECT 'helper', password_hash, tenant_id, 'staff', '[\"inbox\"]', 1, 1 FROM admin_users WHERE username = 'shop_a'").run();
    const S = await login("helper", PW);
    expect(await start(S)).toBeNull();
    expect((await call("/api/auth/start/skip", S, "POST", {})).status).toBe(403);
    expect(await keys(A)).toEqual(["instagram"]);
  });
});
