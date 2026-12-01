import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB, resetDb, seedAccount, TEST_ENV } from "./helpers";
import { completeOAuth } from "../src/worker/services/account";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
async function login(username: string, password: string): Promise<H> {
  const r = await call("/api/auth/login", {}, "POST", { username, password, client: "app" });
  return { Authorization: `Bearer ${r.body.token}` };
}

/** Fake Meta Instagram Login: the code decides which Instagram account "logs in". No real request leaves the test. */
const realFetch = globalThis.fetch;
function stubMeta() {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://api.instagram.com/oauth/access_token")) {
      const code = new URLSearchParams(String(init?.body)).get("code")!; // e.g. "ig:17841400000000111:new_shop"
      const [, id] = code.split(":");
      return new Response(JSON.stringify({ access_token: `short_${code}`, user_id: id, permissions: "instagram_business_basic" }));
    }
    if (url.startsWith("https://graph.instagram.com/access_token")) {
      const short = new URL(url).searchParams.get("access_token")!;
      return new Response(JSON.stringify({ access_token: short.replace("short_", "long_"), expires_in: 5_184_000 }));
    }
    if (url.includes("/me?")) {
      const token = (init?.headers as Record<string, string>)?.Authorization?.replace("Bearer ", "") ?? "";
      const [, id, name] = token.replace("long_", "").split(":");
      return new Response(JSON.stringify({ id: `app_${id}`, user_id: id, username: name, account_type: "BUSINESS" }));
    }
    if (url.includes("/me/subscribed_apps")) return new Response(JSON.stringify({ success: true }));
    if (url.includes("graph.instagram.com") || url.includes("api.instagram.com")) throw new Error(`unexpected Meta call ${url}`);
    return realFetch(input as any, init);
  });
}
afterEach(() => vi.unstubAllGlobals());

let OWNER: H;
let tA = 0;
let tB = 0;
const tenant = (id: number) => DB.prepare("SELECT ig_bound_id, ig_bound_username, ig_change_allowed, ig_change_request FROM tenants WHERE id = ?").bind(id).first<any>();
const activeIg = async (id: number) =>
  (await DB.prepare("SELECT ig_user_id FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 AND status = 'active'").bind(id).all<any>()).results.map((r) => r.ig_user_id);

beforeEach(async () => {
  await resetDb();
  await seedAccount();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).body.id;
  tB = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).body.id;
  await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  stubMeta();
});

describe("one Instagram account per subscription", () => {
  it("first connect binds; reconnecting the same account is fine; another account is refused and asks the owner", async () => {
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000111:first_shop", tA)).ok).toBe(true);
    expect(await tenant(tA)).toMatchObject({ ig_bound_id: "17841400000000111", ig_bound_username: "first_shop", ig_change_allowed: 0 });

    // disconnect + reconnect the same account: allowed
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000111:first_shop", tA)).ok).toBe(true);

    // a second account: refused, the first one stays connected
    const r = await completeOAuth(TEST_ENV, "ig:17841400000000222:second_shop", tA);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/^account_locked: /);
    expect(r.error).toContain("@first_shop");
    expect(await activeIg(tA)).toEqual(["17841400000000111"]);
    const req = JSON.parse((await tenant(tA)).ig_change_request);
    expect(req).toMatchObject({ ig_user_id: "17841400000000222", username: "second_shop" });

    // the owner is told (bell), the customer's request shows in the customer list
    const n = await DB.prepare("SELECT tenant_id, title FROM app_notifications WHERE title LIKE '%تغيير حساب إنستقرام%'").all<any>();
    expect(n.results.map((x) => x.tenant_id)).toEqual([1]);
    const list = (await call("/api/owner/tenants", OWNER)).body.find((t: any) => t.id === tA);
    expect(list).toMatchObject({ ig_bound_username: "first_shop", ig_change_allowed: false, ig_change_request: { username: "second_shop" } });
  });

  it("owner approval lets the switch through once, then it locks on the new account", async () => {
    await completeOAuth(TEST_ENV, "ig:17841400000000111:first_shop", tA);
    await completeOAuth(TEST_ENV, "ig:17841400000000222:second_shop", tA);
    expect((await call(`/api/owner/tenants/${tA}/ig-change`, OWNER, "POST", { allow: true })).status).toBe(200);
    expect(await tenant(tA)).toMatchObject({ ig_change_allowed: 1, ig_change_request: null });
    // the customer is told, in their own bell only
    const told = await DB.prepare("SELECT tenant_id FROM app_notifications WHERE title LIKE '%تمت الموافقة على تغيير%'").all<any>();
    expect(told.results.map((x) => x.tenant_id)).toEqual([tA]);

    expect((await completeOAuth(TEST_ENV, "ig:17841400000000222:second_shop", tA)).ok).toBe(true);
    expect(await activeIg(tA)).toEqual(["17841400000000222"]);
    expect(await tenant(tA)).toMatchObject({ ig_bound_id: "17841400000000222", ig_change_allowed: 0 });
    // the pass is used up: a third account is refused again
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000333:third_shop", tA)).error).toMatch(/^account_locked/);
  });

  it("refusing clears the request; one customer's lock or approval never touches another", async () => {
    await completeOAuth(TEST_ENV, "ig:17841400000000111:first_shop", tA);
    await completeOAuth(TEST_ENV, "ig:17841400000000444:b_shop", tB);
    await completeOAuth(TEST_ENV, "ig:17841400000000222:second_shop", tA);
    await call(`/api/owner/tenants/${tA}/ig-change`, OWNER, "POST", { allow: false });
    expect(await tenant(tA)).toMatchObject({ ig_change_allowed: 0, ig_change_request: null });
    await call(`/api/owner/tenants/${tA}/ig-change`, OWNER, "POST", { allow: true });
    expect((await tenant(tB)).ig_change_allowed).toBe(0);
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000555:b_other", tB)).error).toMatch(/^account_locked/);
    // and nobody can take another customer's account, approval or not
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000444:b_shop", tA)).error).toMatch(/^account_owned_by_other_customer/);
  });

  it("only the owner can approve; the owner's own workspace is never locked", async () => {
    const A = await login("shop_a", "another-strong-password");
    expect((await call(`/api/owner/tenants/${tA}/ig-change`, A, "POST", { allow: true })).status).toBe(403);
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000666:owner_two", 1)).ok).toBe(true);
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000777:owner_three", 1)).ok).toBe(true);
  });
});
