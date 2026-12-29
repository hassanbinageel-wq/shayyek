import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { facebookAuthorizeUrl } from "../src/worker/services/facebook";
import { pageInsights, sendFbPost, validateFbPost, type FbPostRow } from "../src/worker/services/fbposts";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, text: await r.text() };
}
const j = (r: { text: string }) => JSON.parse(r.text);
async function login(u: string, p: string): Promise<H> {
  return { Authorization: `Bearer ${j(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).token}` };
}
async function connectPage(tenantId: number, pageId: string, scopes: string | null) {
  const s = await encryptSecret(`PAGE_${pageId}`, TEST_ENV.TOKEN_ENC_KEY, `fb-page:${pageId}`);
  await DB.prepare("INSERT INTO facebook_pages (tenant_id, page_id, name, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at, scopes) VALUES (?, ?, 'p', ?, ?, 'active', 'subscribed', 0, 0, ?)")
    .bind(tenantId, pageId, s.ciphertext, s.iv, scopes)
    .run();
}
let sent: Array<{ url: string; body: any; method: string }> = [];
const graph = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input).split("/v26.0/")[1] ?? String(input);
  sent.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, method: init?.method ?? "GET" });
  if (url.includes("/photos")) return new Response(JSON.stringify({ id: `ph${sent.length}` }));
  if (url.includes("/feed")) return new Response(JSON.stringify({ id: "P1_999" }));
  if (url.includes("/insights")) return new Response(JSON.stringify({ data: [{ name: "page_media_view", period: "day", values: [{ value: 5, end_time: "2026-12-10T08:00:00+0000" }, { value: 7, end_time: "2026-12-11T08:00:00+0000" }] }] }));
  if (url.includes("fields=followers_count")) return new Response(JSON.stringify({ followers_count: 321 }));
  return new Response(JSON.stringify({ success: true }));
}) as typeof fetch;
const row = (p: Partial<FbPostRow>): FbPostRow => ({ id: 1, tenant_id: 1, page_id: "P1", message: "hello", link: null, media: "[]", publish_at: null, status: "draft", fb_post_id: null, error: null, created_at: 0, updated_at: 0, ...p });

let OWNER: H, A: H, tA = 0;
beforeEach(async () => {
  sent = [];
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  await call(`/api/owner/tenants/${tA}/facebook`, OWNER, "POST", { allowed: true });
  A = await login("shop_a", "another-strong-password");
});

describe("Facebook extras: permissions asked only where open", () => {
  it("the login asks pages_manage_posts and read_insights only with extra", () => {
    const env = { ...TEST_ENV, FACEBOOK_APP_ID: "1" } as any;
    expect(new URL(facebookAuthorizeUrl(env, "s")).searchParams.get("scope")).not.toContain("pages_manage_posts");
    expect(new URL(facebookAuthorizeUrl(env, "s", true)).searchParams.get("scope")).toContain("pages_manage_posts,read_insights");
  });

  it("customers get «قريبًا» until the owner opens the extras, and need the permission granted", async () => {
    await connectPage(tA, "PA", "pages_show_list");
    const r = await call("/api/facebook/compose", A);
    expect(r.status).toBe(403);
    await call("/api/owner/settings", OWNER, "PUT", { facebook_extras_customers: true });
    const r2 = await call("/api/facebook/compose", A);
    expect(j(r2).error.code).toBe("scope_missing");
    expect(j(await call("/api/facebook", A)).extras).toEqual({ open: true, posts: false, insights: false });
  });

  it("the owner can open the extras for one customer only", async () => {
    await connectPage(tA, "PA", "pages_manage_posts,read_insights");
    expect((await call("/api/facebook/compose", A)).status).toBe(403);
    await call(`/api/owner/tenants/${tA}/facebook-extras`, OWNER, "POST", { allowed: true });
    expect((await call("/api/facebook/compose", A)).status).toBe(200);
    expect(j(await call("/api/facebook", A)).extras).toEqual({ open: true, posts: true, insights: true });
    expect(j(await call("/api/owner/tenants", OWNER)).find((t: any) => t.id === tA).facebook_extras_access).toBe(1);
  });
});

describe("Facebook posts", () => {
  it("validates text / images / link and Meta's 10 minutes to 75 days", () => {
    const now = Date.now();
    expect(validateFbPost({ message: null, link: null, publish_at: null }, 0, now)).toMatch(/اكتب/);
    expect(validateFbPost({ message: "x", link: "https://a.b", publish_at: null }, 1, now)).toMatch(/صور أو رابط/);
    expect(validateFbPost({ message: "x", link: null, publish_at: now + 5 * 60_000 }, 0, now)).toMatch(/10 دقائق/);
    expect(validateFbPost({ message: "x", link: null, publish_at: now + 80 * 86_400_000 }, 0, now)).toMatch(/75 يوم/);
    expect(validateFbPost({ message: "x", link: null, publish_at: now + 3_600_000 }, 2, now)).toBeNull();
  });

  it("a scheduled post: temporary unpublished photos, then the feed post with Meta's schedule", async () => {
    await connectPage(1, "P1", "pages_manage_posts");
    const at = Date.now() + 2 * 3_600_000;
    const r = await sendFbPost({ ...TEST_ENV, DB } as any, row({ media: JSON.stringify(["t1-fbp1-aaaaaaaa.jpg", "t1-fbp1-bbbbbbbb.jpg"]), publish_at: at }), graph);
    expect(r).toEqual({ ok: true, status: "scheduled", fb_post_id: "P1_999" });
    expect(sent.map((x) => x.url.split("?")[0])).toEqual(["P1/photos", "P1/photos", "P1/feed"]);
    expect(sent[0].body).toMatchObject({ published: false, temporary: true });
    expect(sent[0].body.url).toContain("/m/t1-fbp1-aaaaaaaa.jpg?e=");
    expect(sent[2].body).toMatchObject({ message: "hello", published: false, scheduled_publish_time: Math.floor(at / 1000), unpublished_content_type: "SCHEDULED", attached_media: [{ media_fbid: "ph1" }, { media_fbid: "ph2" }] });
  });

  it("the owner composes, sends now, and deletes", async () => {
    await connectPage(1, "P1", "pages_manage_posts,read_insights");
    const id = j(await call("/api/facebook/compose", OWNER, "POST", { message: "مرحبا" })).id;
    expect((await call(`/api/facebook/compose/${id}/send`, OWNER, "POST", { publish_at: Date.now() + 60_000 })).status).toBe(422);
    const list = j(await call("/api/facebook/compose", OWNER)).items;
    expect(list[0]).toMatchObject({ id, status: "draft", message: "مرحبا" });
    // tenant A cannot touch the owner's post
    await connectPage(tA, "PA", "pages_manage_posts");
    await call("/api/owner/settings", OWNER, "PUT", { facebook_extras_customers: true });
    expect((await call(`/api/facebook/compose/${id}`, A, "DELETE")).status).toBe(404);
    expect(j(await call("/api/facebook/compose", A)).items).toHaveLength(0);
  });
});

describe("Editing a Facebook post", () => {
  it("changes the text of the caller's own published or scheduled post on Facebook, never a draft or another customer's", async () => {
    await connectPage(1, "P1", "pages_manage_posts");
    await connectPage(tA, "PA", "pages_manage_posts");
    await call("/api/owner/settings", OWNER, "PUT", { facebook_extras_customers: true });
    const add = async (tenant: number, page: string, status: string, fb: string | null) =>
      (await DB.prepare("INSERT INTO fb_posts (tenant_id, page_id, message, status, fb_post_id, created_at, updated_at) VALUES (?, ?, 'قديم', ?, ?, 0, 0) RETURNING id").bind(tenant, page, status, fb).first<{ id: number }>())!.id;
    const [pub, sch, draft, other] = [await add(tA, "PA", "published", "PA_1"), await add(tA, "PA", "scheduled", "PA_2"), await add(tA, "PA", "draft", null), await add(1, "P1", "published", "P1_1")];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", (i: RequestInfo | URL, init?: RequestInit) => (String(i).includes("graph.facebook.com") ? graph(i, init) : real(i as any, init)));
    try {
      const edit = async (id: number, message: string) => (await call(`/api/facebook/compose/${id}`, A, "PUT", { message })).status;
      expect([await edit(pub, "جديد"), await edit(sch, "جديد ٢")]).toEqual([200, 200]);
      expect(sent).toEqual([{ url: "PA_1", body: { message: "جديد" }, method: "POST" }, { url: "PA_2", body: { message: "جديد ٢" }, method: "POST" }]);
      expect([await edit(draft, "x"), await edit(other, "x"), await edit(pub, "  ")]).toEqual([404, 404, 422]);
      expect(sent).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
    const text = async (id: number) => (await DB.prepare("SELECT message FROM fb_posts WHERE id = ?").bind(id).first<{ message: string }>())!.message;
    expect([await text(pub), await text(sch), await text(other)]).toEqual(["جديد", "جديد ٢", "قديم"]);
  });
});

describe("Page insights", () => {
  it("adds up the daily values and reads the followers", async () => {
    await connectPage(1, "P1", "read_insights");
    const r = await pageInsights({ ...TEST_ENV, DB } as any, "P1", Date.now() - 7 * 86_400_000, Date.now(), graph);
    expect(r).toMatchObject({ ok: true, followers: 321, totals: { page_media_view: 12 } });
    const q = new URLSearchParams(sent.find((x) => x.url.includes("/insights"))!.url.split("?")[1]);
    expect(q.get("period")).toBe("day");
    expect(q.get("metric")).toContain("page_media_view");
  });
});
