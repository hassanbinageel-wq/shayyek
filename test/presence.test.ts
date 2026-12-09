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
let OWNER: H, A: H, tA = 0, tB = 0;
const row = async (id: number) => (await call("/api/owner/tenants", OWNER)).body.find((t: any) => t.id === id);
beforeEach(async () => {
  await resetDb();
  await seedAccount();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).body.id;
  tB = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).body.id;
  A = await login("shop_a", "another-strong-password");
  // nobody is online at the start of each test (logging in counts as a visit)
  await DB.prepare("UPDATE sessions SET last_seen_at = last_seen_at - 3600000").run();
});

describe("who is online now", () => {
  it("«here» shows the customer online with the device; «left» takes them off at once; stale goes offline", async () => {
    expect((await row(tA)).online_kind).toBeNull();
    expect((await call("/api/presence", A, "POST", { state: "here" })).status).toBe(200);
    expect((await row(tA)).online_kind).toBe("device");
    expect((await row(tB)).online_kind).toBeNull(); // another customer is not affected
    await call("/api/presence", A, "POST", { state: "left" });
    expect((await row(tA)).online_kind).toBeNull();
    // back in front: online again right away (not limited by the once-a-minute write)
    await call("/api/presence", A, "POST", { state: "here" });
    expect((await row(tA)).online_kind).toBe("device");
    // no word for over 90 s → offline
    await DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_a')").bind(Date.now() - 120_000).run();
    expect((await row(tA)).online_kind).toBeNull();
    // the last device they were seen on stays shown
    expect((await row(tA)).last_seen_kind).toBe("device");
  });

  it("at most one write a minute per session while it stays in front", async () => {
    await call("/api/presence", A, "POST", { state: "here" });
    const seen = async () => (await DB.prepare("SELECT last_seen_at FROM sessions WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_a')").first<any>()).last_seen_at;
    const t1 = await seen();
    await call("/api/presence", A, "POST", { state: "here" });
    expect(await seen()).toBe(t1);
  });

  it("needs a signed-in session", async () => {
    expect((await call("/api/presence", {}, "POST", { state: "here" })).status).toBe(401);
  });
});
