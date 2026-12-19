import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { fbDrawsHolder, fetchFbBatch } from "../src/worker/services/fbdraws";
import { eligibilityContext, loadDraw, preview } from "../src/worker/services/draws";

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
  await DB.prepare("INSERT INTO facebook_pages (tenant_id, page_id, name, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at) VALUES (?, ?, 'صفحتي', ?, ?, 'active', 'subscribed', 0, 0)").bind(tenantId, pageId, s.ciphertext, s.iv).run();
}
/** Two pages of comments: a person twice, a reply, and the Page's own comment. */
let calls: string[] = [];
const graph = (async (input: RequestInfo | URL) => {
  const url = String(input);
  calls.push(url);
  const after = new URL(url).searchParams.get("after");
  if (!after) return new Response(JSON.stringify({ data: [
    { id: "c1", message: "أنا", created_time: "2026-12-01T10:00:00+0000", from: { id: "u1", name: "أحمد" } },
    { id: "c2", message: "وأنا", created_time: "2026-12-01T11:00:00+0000", from: { id: "u2", name: "سارة" } },
  ], paging: { cursors: { after: "CUR1" }, next: "https://graph.facebook.com/next" } }));
  return new Response(JSON.stringify({ data: [
    { id: "c3", message: "مرة ثانية", created_time: "2026-12-01T12:00:00+0000", from: { id: "u1", name: "أحمد" } },
    { id: "c4", message: "بالتوفيق", created_time: "2026-12-01T13:00:00+0000", from: { id: "P1", name: "صفحتي" }, parent: { id: "c1" } },
  ], paging: { cursors: { after: "CUR2" } } }));
}) as typeof fetch;

let OWNER: H, A: H, tA = 0;
beforeEach(async () => {
  calls = [];
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  await call(`/api/owner/tenants/${tA}/facebook`, OWNER, "POST", { allowed: true });
  A = await login("shop_a", "another-strong-password");
});

describe("Facebook draws", () => {
  it("fetches every comment page, and «استبعاد حسابك» drops the Page's own comment", async () => {
    await connectPage(1, "P1");
    const holder = await fbDrawsHolder(DB, 1);
    expect(await fbDrawsHolder(DB, 1)).toBe(holder); // one holder per customer
    const now = Date.now();
    const d = await DB.prepare(
      "INSERT INTO draws (tenant_id, campaign_id, platform, name, source_type, media_id, winners_count, exclude_own, created_at, updated_at) VALUES (1, ?, 'facebook', 'سحب', 'media', 'P1_55', 1, 1, ?, ?) RETURNING id",
    ).bind(holder, now, now).first<{ id: number }>();
    const r = await fetchFbBatch({ ...TEST_ENV, DB } as any, d!.id, {}, graph);
    expect(r.fetch_status).toBe("complete");
    expect(r.fetched_count).toBe(4);
    expect(calls[0]).toContain("/P1_55/comments?");
    expect(new URL(calls[0]).searchParams.get("filter")).toBe("stream");
    const ctx = await eligibilityContext(DB, (await loadDraw(DB, d!.id))!);
    expect(ctx.own_ids).toEqual(["P1"]);
    const pv: any = await preview(DB, (await loadDraw(DB, d!.id))!);
    expect(JSON.stringify(pv)).toContain("أحمد");
    // the holder never shows as an automation
    expect(j(await call("/api/campaigns", OWNER)).some((c: any) => c.id === holder)).toBe(false);
  });

  it("is owner-only until opened, and a customer's draw stays theirs", async () => {
    await connectPage(tA, "PA");
    const r = await call("/api/facebook/draws", A, "POST", { name: "x", source_type: "media", media_id: "PA_1", winners_count: 1 });
    expect(r.status).toBe(403);
    // the owner's draw is not reachable by the customer
    await connectPage(1, "P1");
    const holder = await fbDrawsHolder(DB, 1);
    const d = await DB.prepare("INSERT INTO draws (tenant_id, campaign_id, platform, name, source_type, media_id, winners_count, created_at, updated_at) VALUES (1, ?, 'facebook', 's', 'media', 'P1_9', 1, 0, 0) RETURNING id").bind(holder).first<{ id: number }>();
    expect((await call(`/api/draws/${d!.id}`, A)).status).toBe(404);
    expect((await call(`/api/draws/${d!.id}/fetch`, A, "POST", {})).status).toBe(404);
    expect(j(await call("/api/draws", OWNER))[0]).toMatchObject({ platform: "facebook", campaign_name: null });
  });
});
