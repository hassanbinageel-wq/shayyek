import { connectBackQuery, readConnectBack } from "../src/shared/connectback";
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
    // and nobody can take another customer's account, approval or not: told which account it was, never who holds it
    const held = await completeOAuth(TEST_ENV, "ig:17841400000000444:b_shop", tA);
    expect(held.error).toMatch(/^account_owned_by_other_customer: حساب @b_shop مربوط/);
    expect(held.error).not.toContain("متجر ب");
    expect(held.username).toBe("b_shop");
  });

  it("the way back names the account; a made-up link cannot put its own words on the page", () => {
    expect(connectBackQuery(false, "owned", "b_shop")).toBe("status=error&why=owned&account=b_shop");
    expect(connectBackQuery(false, "owned", "x&status=ok")).toBe("status=error&why=owned");
    expect(connectBackQuery(true, "owned", "b_shop")).toBe("status=ok");
    expect(readConnectBack("sa.shayyek.app://oauth-done?status=error&why=owned&account=b.shop_1")).toEqual({ status: "error", why: "owned", account: "b.shop_1" });
    expect(readConnectBack("#/connection?status=error&why=call%20me&account=%D8%A7%D8%AA%D8%B5%D9%84%20050")).toEqual({ status: "error", why: null, account: null });
    expect(readConnectBack("#/connection")).toEqual({ status: null, why: null, account: null });
  });

  it("only the owner can approve; the owner's own workspace is never locked", async () => {
    const A = await login("shop_a", "another-strong-password");
    expect((await call(`/api/owner/tenants/${tA}/ig-change`, A, "POST", { allow: true })).status).toBe(403);
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000666:owner_two", 1)).ok).toBe(true);
    expect((await completeOAuth(TEST_ENV, "ig:17841400000000777:owner_three", 1)).ok).toBe(true);
  });

  it("an account its customer disconnected can be connected by another one, and neither sees the other's data", async () => {
    const IG = "17841400000000444";
    await completeOAuth(TEST_ENV, `ig:${IG}:shop`, tB);
    const old = (await DB.prepare("SELECT id FROM instagram_accounts WHERE ig_user_id = ?").bind(IG).first<any>()).id;
    await DB.prepare("INSERT INTO participants (account_id, igsid, created_at, updated_at) VALUES (?, 'p1', 0, 0)").bind(old).run();
    const events = async (t: number) => (await DB.prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE account_ig_id IN (SELECT ig_user_id FROM instagram_accounts WHERE tenant_id = ?)").bind(t).first<any>()).n;
    const now = Date.now();
    await DB.prepare("INSERT INTO webhook_events (dedup_key, event_type, account_ig_id, payload, status, event_time, received_at) VALUES ('k1', 'comment', ?, '{}', 'processed', 1, ?)").bind(IG, now).run();

    // connected at B: refused, and the owner hears once who holds it
    for (let i = 0; i < 2; i++) expect((await completeOAuth(TEST_ENV, `ig:${IG}:shop`, tA)).error).toMatch(/^account_owned_by_other_customer/);
    const told = (await DB.prepare("SELECT tenant_id, body FROM app_notifications WHERE title LIKE '%حاول يربط%'").all<any>()).results;
    expect(told.map((x) => x.tenant_id)).toEqual([1]);
    expect(told[0].body).toContain("متجر ب");
    // needs a new sign-in is still B's
    await DB.prepare("UPDATE instagram_accounts SET status = 'needs_reauth' WHERE id = ?").bind(old).run();
    expect((await completeOAuth(TEST_ENV, `ig:${IG}:shop`, tA)).ok).toBe(false);

    const { disconnectAccount } = await import("../src/worker/services/account");
    await disconnectAccount(TEST_ENV, old, { purge: false, actor: "shop_b" });
    expect((await completeOAuth(TEST_ENV, `ig:${IG}:shop`, tA)).ok).toBe(true);
    expect(await activeIg(tA)).toEqual([IG]);
    expect(await activeIg(tB)).toEqual([]);
    expect([await events(tA), await events(tB)]).toEqual([0, 1]);
    expect((await DB.prepare("SELECT account_id FROM participants WHERE igsid = 'p1'").first<any>()).account_id).toBe(old);
    // B cannot take it back while A has it
    expect((await completeOAuth(TEST_ENV, `ig:${IG}:shop`, tB)).error).toMatch(/^account_owned_by_other_customer/);

    // Meta's data deletion request for the account also clears the history left with its former customer
    const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const payload = b64(new TextEncoder().encode(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: IG })));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(TEST_ENV.INSTAGRAM_APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))));
    expect((await SELF.fetch(new Request(BASE + "/meta/data-deletion", { method: "POST", body: new URLSearchParams({ signed_request: `${sig}.${payload}` }) }))).status).toBe(200);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM participants WHERE igsid = 'p1'").first<any>()).n).toBe(0);
    expect(await activeIg(tA)).toEqual([]);
  });
});
