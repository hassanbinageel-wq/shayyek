import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";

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

async function connectPage(tenantId: number, pageId: string) {
  const s = await encryptSecret(`PAGE_${pageId}`, TEST_ENV.TOKEN_ENC_KEY, `fb-page:${pageId}`);
  await DB.prepare("INSERT INTO facebook_pages (tenant_id, page_id, name, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', 'subscribed', 0, 0)")
    .bind(tenantId, pageId, `Page ${pageId}`, s.ciphertext, s.iv)
    .run();
}
async function seed(tenantId: number, pageId: string, n: number, now: number) {
  for (let i = 0; i < n; i++) {
    const payload = JSON.stringify({ field: "feed", value: { item: "comment", verb: "add", post_id: `${pageId}_1`, comment_id: `1_c${i}`, from: { id: `u${i}` } } });
    await DB.prepare("INSERT INTO facebook_events (page_id, kind, payload, received_at) VALUES (?, 'feed', ?, ?)").bind(pageId, payload, now - 1000).run();
    await DB.prepare("INSERT INTO facebook_replies (tenant_id, page_id, rule_id, comment_id, from_id, public_status, dm_status, created_at) VALUES (?, ?, NULL, ?, ?, 'sent', 'sent', ?)")
      .bind(tenantId, pageId, `${pageId}1_c${i}`, `u${i}`, now - 1000).run();
    const p = await DB.prepare("INSERT INTO fb_participants (tenant_id, page_id, psid, created_at, welcomed_at) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(tenantId, pageId, `ps${i}`, now - 1000, now - 900).first<{ id: number }>();
    await DB.prepare("INSERT INTO fb_messages (participant_id, direction, source, text, created_at) VALUES (?, 'in', 'user', 'hi', ?)").bind(p!.id, now - 800).run();
    await DB.prepare("INSERT INTO fb_messages (participant_id, direction, source, text, created_at) VALUES (?, 'out', 'bot', 'welcome', ?)").bind(p!.id, now - 700).run();
  }
}

let OWNER: H, A: H, B: H, C: H, tA = 0, tB = 0, tC = 0;
beforeEach(async () => {
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  tB = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).id;
  tC = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ج", username: "shop_c", password: "another-strong-password" })).id;
  for (const t of [tA, tB]) await call(`/api/owner/tenants/${t}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  await call(`/api/owner/tenants/${tC}/plan`, OWNER, "POST", { plan_id: "basic", days: 30 });
  await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
  A = await login("shop_a", "another-strong-password");
  B = await login("shop_b", "another-strong-password");
  C = await login("shop_c", "another-strong-password");
});

describe("Facebook in «التحليلات»", () => {
  it("counts only the tenant's own Page: comments, automatic replies and Messenger", async () => {
    const now = Date.now();
    await connectPage(tA, "PA");
    await connectPage(tB, "PB");
    await seed(tA, "PA", 2, now);
    await seed(tB, "PB", 5, now);
    const q = `/api/facebook/analytics?from=${now - 86_400_000}&to=${now}`;
    const a = j(await call(q, A));
    expect(a.comments).toEqual({ total: 2, people: 2 });
    expect(a.automation.dm).toBe(2);
    expect(a.automation.pub).toBe(2);
    expect(a.messenger).toMatchObject({ received: 2, people: 2, new_people: 2, welcomed: 2, bot: 2, manual: 0 });
    expect(a.series.reduce((s: number, d: any) => s + d.comments, 0)).toBe(2);
    expect(j(await call(q, B)).comments.total).toBe(5);
  });

  it("is closed without the Facebook feature and rejects a bad period", async () => {
    const now = Date.now();
    expect((await call(`/api/facebook/analytics?from=${now - 1000}&to=${now}`, C)).status).toBe(403);
    expect((await call(`/api/facebook/analytics?from=${now}&to=${now - 1000}`, A)).status).toBe(422);
  });
});

describe("the sidebar's connected platforms", () => {
  it("/api/account names the connected Facebook Page, or null", async () => {
    expect(j(await call("/api/account", A)).facebook).toBeNull();
    await connectPage(tA, "PA");
    expect(j(await call("/api/account", A)).facebook).toMatchObject({ name: "Page PA", connected: true });
    expect(j(await call("/api/account", B)).facebook).toBeNull();
  });
});
