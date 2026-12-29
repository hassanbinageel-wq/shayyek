import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB, resetDb } from "./helpers";
import { signMetaBody } from "../src/worker/lib/crypto";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, redirect: "manual", headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, headers: r.headers, text: await r.text() };
}
const j = (r: { text: string }) => JSON.parse(r.text);
async function login(u: string, p: string): Promise<H> {
  return { Authorization: `Bearer ${j(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).token}` };
}

/** Fake Graph API: the person manages `pages`; nothing leaves the test. */
const realFetch = globalThis.fetch;
let subscribed: string[] = [];
function stubGraph(pages: Array<{ id: string; name: string }>) {
  subscribed = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("graph.facebook.com")) {
      if (url.includes("/oauth/access_token")) return new Response(JSON.stringify({ access_token: url.includes("fb_exchange_token") ? "LONG" : "SHORT" }));
      if (url.includes("/me/accounts")) return new Response(JSON.stringify({ data: pages.map((p) => ({ ...p, access_token: `PAGE_${p.id}`, tasks: ["MANAGE", "MESSAGING"] })) }));
      if (url.includes("/subscribed_apps")) {
        subscribed.push(`${(init?.method ?? "GET").toUpperCase()} ${url.split("/v26.0/")[1].split("/")[0]}`);
        return new Response(JSON.stringify({ success: true }));
      }
      throw new Error(`unexpected Graph call ${url}`);
    }
    return realFetch(input as any, init);
  });
}
afterEach(() => vi.unstubAllGlobals());

let OWNER: H, A: H, B: H, tA = 0, tB = 0;
beforeEach(async () => {
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  tB = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).id;
  // A is on the top plan (Facebook), B on the basic plan.
  await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "basic", days: 30 });
  A = await login("shop_a", "another-strong-password");
  B = await login("shop_b", "another-strong-password");
  await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
});

/** Start the login as `who`, then come back from Facebook with a code. */
async function loginBack(who: H) {
  const url = new URL(j(await call("/api/facebook/connect", who, "POST", {})).url);
  expect(url.origin).toBe("https://www.facebook.com");
  expect(url.searchParams.get("scope")).toContain("pages_messaging");
  return call(`/oauth/facebook/callback?state=${url.searchParams.get("state")}&code=CODE`);
}

describe("Facebook Pages: connection (phase 1)", () => {
  it("hidden from customers until the owner turns it on; the owner always has it", async () => {
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: false });
    expect(j(await call("/api/facebook", A))).toMatchObject({ open: false, allowed: false });
    expect((await call("/api/facebook/connect", A, "POST", {})).status).toBe(403);
    expect(j(await call("/api/facebook", OWNER))).toMatchObject({ open: true, allowed: true });
    expect((await call("/api/facebook/connect", OWNER, "POST", {})).status).toBe(200);
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
    expect(j(await call("/api/facebook", A)).allowed).toBe(true);
  });

  it("only the top plan may connect; the basic plan is told to upgrade", async () => {
    expect(j(await call("/api/facebook", A)).allowed).toBe(true);
    expect(j(await call("/api/facebook", B)).allowed).toBe(false);
    const r = await call("/api/facebook/connect", B, "POST", {});
    expect(r.status).toBe(403);
    expect(j(r).error.message).toContain("فيسبوك");
  });

  it("one page: connected straight away, token kept encrypted, webhooks subscribed", async () => {
    stubGraph([{ id: "111", name: "فنجان هاوس" }]);
    const r = await loginBack(A);
    expect(r.status).toBe(200);
    expect(r.text).toContain("فنجان هاوس");
    const page = j(await call("/api/facebook", A)).page;
    expect(page).toMatchObject({ page_id: "111", name: "فنجان هاوس", status: "active", webhook_status: "subscribed" });
    expect(JSON.stringify(page)).not.toContain("PAGE_111");
    const row = await DB.prepare("SELECT token_ciphertext FROM facebook_pages WHERE page_id = '111'").first<any>();
    expect(row.token_ciphertext).not.toContain("PAGE_111");
    expect(subscribed).toEqual(["POST 111"]);
  });

  it("several pages: the customer picks one; the list never shows tokens; another customer cannot see the choice", async () => {
    stubGraph([{ id: "111", name: "صفحة 1" }, { id: "222", name: "صفحة 2" }]);
    const r = await loginBack(A);
    expect(r.status).toBe(302);
    const pid = decodeURIComponent(r.headers.get("Location")!.split("fb_pick=")[1]);
    const list = await call(`/api/facebook/pending/${pid}`, A);
    expect(j(list).pages.map((p: any) => p.id)).toEqual(["111", "222"]);
    expect(list.text).not.toContain("PAGE_");
    expect((await call(`/api/facebook/pending/${pid}`, B)).status).toBe(404); // tenant isolation
    expect((await call(`/api/facebook/pending/${pid}/choose`, A, "POST", { page_id: "222" })).status).toBe(200);
    expect(j(await call("/api/facebook", A)).page.page_id).toBe("222");
    expect((await call(`/api/facebook/pending/${pid}`, A)).status).toBe(404); // used once
  });

  it("a page belongs to one customer, and a subscription keeps its page (lock)", async () => {
    stubGraph([{ id: "111", name: "صفحة 1" }]);
    await loginBack(A);
    await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
    const other = await loginBack(B);
    expect(other.status).toBe(409);
    expect(other.text).toContain("عميل آخر");
    stubGraph([{ id: "333", name: "صفحة 3" }]);
    const second = await loginBack(A);
    expect(second.status).toBe(409);
    expect(j(await call("/api/facebook", A)).page.page_id).toBe("111");
  });

  it("disconnect: token removed, webhooks unsubscribed, the page can be connected again", async () => {
    stubGraph([{ id: "111", name: "صفحة 1" }]);
    await loginBack(A);
    expect(j(await call("/api/facebook", A, "DELETE")).ok).toBe(true);
    expect(subscribed).toContain("DELETE 111");
    expect(j(await call("/api/facebook", A)).page).toBeNull();
    const row = await DB.prepare("SELECT token_ciphertext, status FROM facebook_pages WHERE page_id = '111'").first<any>();
    expect(row).toMatchObject({ token_ciphertext: null, status: "disconnected" });
    expect((await loginBack(A)).status).toBe(200);
  });

  it("the lock outlives a disconnect: another page needs the owner's pass, once; a page left by one customer moves without its data", async () => {
    stubGraph([{ id: "111", name: "صفحة 1" }]);
    await loginBack(A);
    await DB.prepare("INSERT INTO facebook_events (page_id, kind, payload, received_at) VALUES ('111', 'feed', '{}', 1)").run();
    await call("/api/facebook", A, "DELETE");
    stubGraph([{ id: "333", name: "صفحة 3" }]);
    for (let i = 0; i < 2; i++) {
      const r = await loginBack(A);
      expect(r.status).toBe(409);
      expect(r.text).toContain("موافقة الإدارة");
    }
    const rung = (await DB.prepare("SELECT tenant_id FROM app_notifications WHERE title LIKE '%طلب تغيير صفحة فيسبوك%'").all<any>()).results;
    expect(rung.map((x) => x.tenant_id)).toEqual([1]); // the owner, once
    const row = async () => j(await call("/api/owner/tenants", OWNER)).find((t: any) => t.id === tA);
    expect(await row()).toMatchObject({ fb_bound_name: "صفحة 1", fb_change_allowed: 0, fb_change_request: { id: "333", name: "صفحة 3" } });
    // only the owner gives the pass
    expect((await call(`/api/owner/tenants/${tA}/link-change`, A, "POST", { platform: "facebook", allow: true })).status).toBe(403);
    expect((await call(`/api/owner/tenants/${tA}/link-change`, OWNER, "POST", { platform: "facebook", allow: true })).status).toBe(200);
    expect((await loginBack(A)).status).toBe(200);
    expect(await row()).toMatchObject({ fb_bound_id: "333", fb_change_allowed: 0, fb_change_request: null });
    stubGraph([{ id: "444", name: "صفحة 4" }]);
    expect((await loginBack(A)).status).toBe(409); // used up
    // with a pass while connected, the new page replaces the old one
    await call(`/api/owner/tenants/${tA}/link-change`, OWNER, "POST", { platform: "facebook", allow: true });
    expect((await loginBack(A)).status).toBe(200);
    expect((await DB.prepare("SELECT page_id FROM facebook_pages WHERE tenant_id = ? AND status = 'active'").bind(tA).all<any>()).results).toEqual([{ page_id: "444" }]);
    // the page A left goes to B, without A's events
    await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
    stubGraph([{ id: "111", name: "صفحة 1" }]);
    expect((await loginBack(B)).status).toBe(200);
    const events = async (t: number) => (await DB.prepare("SELECT COUNT(*) AS n FROM facebook_events WHERE page_id IN (SELECT page_id FROM facebook_pages WHERE tenant_id = ?)").bind(t).first<any>()).n;
    expect([await events(tA), await events(tB)]).toEqual([1, 0]);
  });

  it("a state from the Instagram login cannot finish a Facebook login", async () => {
    stubGraph([{ id: "111", name: "صفحة 1" }]);
    const ig = new URL(j(await call("/api/account/connect", A, "POST", {})).url);
    expect((await call(`/oauth/facebook/callback?state=${ig.searchParams.get("state")}&code=CODE`)).status).toBe(400);
  });
});

describe("Facebook Pages: webhooks", () => {
  it("verify challenge; signed with the Meta app secret; only connected pages are stored", async () => {
    const v = await call("/webhooks/facebook?hub.mode=subscribe&hub.verify_token=test_verify_token&hub.challenge=42");
    expect(v.text).toBe("42");
    expect((await call("/webhooks/facebook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=42")).status).toBe(403);
    stubGraph([{ id: "111", name: "صفحة 1" }]);
    await loginBack(A);
    const body = JSON.stringify({ object: "page", entry: [
      { id: "111", time: 1, changes: [{ field: "feed", value: { item: "comment", comment_id: "c1", message: "سعر؟" } }] },
      { id: "111", time: 1, messaging: [{ sender: { id: "u1" }, message: { mid: "m1", text: "هلا" } }] },
      { id: "999", time: 1, changes: [{ field: "feed", value: { item: "comment" } }] },
    ] });
    const post = (sig: string) => SELF.fetch(new Request(BASE + "/webhooks/facebook", { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sig }, body }));
    expect((await post(await signMetaBody(body, "test_app_secret"))).status).toBe(401); // the Instagram secret is not enough
    expect((await post(await signMetaBody(body, "test_fb_secret"))).status).toBe(200);
    const rows = (await DB.prepare("SELECT page_id, kind FROM facebook_events ORDER BY id").all<any>()).results;
    expect(rows).toEqual([{ page_id: "111", kind: "feed" }, { page_id: "111", kind: "messaging" }]);
  });
});
