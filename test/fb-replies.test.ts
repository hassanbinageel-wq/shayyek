import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { commentOf, commentsOf, replyToComment, type FbComment } from "../src/worker/services/fbreplies";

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

/** Fake Graph API: records every send; nothing leaves the test. */
let sent: Array<{ url: string; body: any }> = [];
let failDm = false;
const graph = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const body = JSON.parse(String(init?.body ?? "{}"));
  sent.push({ url: url.split("/v26.0/")[1], body });
  if (failDm && url.endsWith("/messages")) return new Response(JSON.stringify({ error: { message: "blocked" } }), { status: 400 });
  return new Response(JSON.stringify({ id: "x" }));
}) as typeof fetch;

async function connectPage(tenantId: number, pageId: string) {
  const s = await encryptSecret(`PAGE_${pageId}`, TEST_ENV.TOKEN_ENC_KEY, `fb-page:${pageId}`);
  await DB.prepare("INSERT INTO facebook_pages (tenant_id, page_id, name, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at) VALUES (?, ?, 'p', ?, ?, 'active', 'subscribed', 0, 0)")
    .bind(tenantId, pageId, s.ciphertext, s.iv)
    .run();
}
const comment = (pageId: string, n: number, message: string, from = "u1"): FbComment => ({ pageId, commentId: `${pageId}_c${n}`, postId: `${pageId}_p1`, parentId: null, fromId: from, message });
const rule = { name: "السعر", keywords: ["السعر"], dm_text: "هلا! السعر 50 ريال", dm_url: "https://shop.example/p", public_reply_text: "أرسلنا لك التفاصيل في الخاص 👋" };

let OWNER: H, A: H, B: H, tA = 0, tB = 0;
beforeEach(async () => {
  sent = [];
  failDm = false;
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  tB = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).id;
  await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "basic", days: 30 });
  A = await login("shop_a", "another-strong-password");
  B = await login("shop_b", "another-strong-password");
});

describe("which page events are comment triggers", () => {
  it("only new top-level comments by someone else", () => {
    const ch = (v: any) => ({ field: "feed", value: { item: "comment", verb: "add", comment_id: "c1", post_id: "P_1", from: { id: "u1" }, message: "كم السعر", ...v } });
    expect(commentOf("P", ch({}))?.commentId).toBe("c1");
    expect(commentOf("P", ch({ from: { id: "P" } }))).toBeNull(); // the page itself
    expect(commentOf("P", ch({ parent_id: "c0" }))).toBeNull(); // a reply inside a thread
    expect(commentOf("P", ch({ parent_id: "P_1" }))?.commentId).toBe("c1"); // parent is the post: top level
    expect(commentOf("P", ch({ verb: "edited" }))).toBeNull();
    expect(commentOf("P", { field: "feed", value: { item: "photo", verb: "add" } })).toBeNull();
    expect(commentsOf({ object: "page", entry: [{ id: "P", changes: [ch({})] }] })).toHaveLength(1);
    expect(commentsOf({ object: "instagram", entry: [{ id: "P", changes: [ch({})] }] })).toHaveLength(0);
  });
});

describe("automatic replies to Facebook comments", () => {
  it("owner: private reply in Messenger + public reply, counted; a retried webhook and the same person within 24h get nothing", async () => {
    await connectPage(1, "P1");
    expect((await call("/api/facebook/rules", OWNER, "POST", rule)).status).toBe(200);
    expect(await replyToComment(TEST_ENV, comment("P1", 1, "بكم السعر؟"), graph)).toEqual({ status: "replied", reason: "sent" });
    expect(sent.map((s) => s.url)).toEqual(["P1/messages", "P1_c1/comments"]);
    expect(sent[0].body).toEqual({ recipient: { comment_id: "P1_c1" }, message: { text: "هلا! السعر 50 ريال\nhttps://shop.example/p" } });
    expect(sent[1].body).toEqual({ message: rule.public_reply_text });
    // Meta retries the same webhook
    expect((await replyToComment(TEST_ENV, comment("P1", 1, "بكم السعر؟"), graph)).reason).toBe("duplicate");
    // same person comments again
    expect((await replyToComment(TEST_ENV, comment("P1", 2, "السعر لو سمحت"), graph)).reason).toBe("person_cooldown");
    // someone else is answered; a comment without the keyword is not
    expect((await replyToComment(TEST_ENV, comment("P1", 3, "السعر", "u2"), graph)).status).toBe("replied");
    expect((await replyToComment(TEST_ENV, comment("P1", 4, "حلو", "u3"), graph)).reason).toBe("no_rule_match");
    expect(sent).toHaveLength(4);
    const log = j(await call("/api/facebook/rules", OWNER));
    expect(log.replies.map((r: any) => [r.public_status, r.dm_status])).toEqual([["sent", "sent"], ["skipped", "skipped"], ["sent", "sent"]]);
    expect(JSON.stringify(log)).not.toContain("بكم السعر"); // the comment text is not stored
  });

  it("a failed private reply is logged and the public reply still goes", async () => {
    await connectPage(1, "P1");
    await call("/api/facebook/rules", OWNER, "POST", rule);
    failDm = true;
    expect((await replyToComment(TEST_ENV, comment("P1", 1, "السعر"), graph)).status).toBe("replied");
    const r = j(await call("/api/facebook/rules", OWNER)).replies[0];
    expect([r.dm_status, r.public_status]).toEqual(["failed", "sent"]);
    expect(r.error).toContain("blocked");
  });

  it("customers: closed until the owner opens Facebook; plan without Facebook gets nothing; paused automation; monthly limit", async () => {
    await connectPage(tA, "PA");
    // closed to customers: no rules, no replies
    expect((await call("/api/facebook/rules", A)).status).toBe(403);
    await DB.prepare("INSERT INTO facebook_rules (tenant_id, name, keywords, dm_text, created_at, updated_at) VALUES (?, 'r', '[\"السعر\"]', 'هلا', 0, 0)").bind(tA).run();
    expect((await replyToComment(TEST_ENV, comment("PA", 1, "السعر"), graph)).reason).toBe("not_open");
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
    expect((await replyToComment(TEST_ENV, comment("PA", 2, "السعر"), graph)).status).toBe("replied");
    // automation paused by the customer
    await DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, 'false', 0)").bind(`t${tA}:automation_enabled`).run();
    expect((await replyToComment(TEST_ENV, comment("PA", 3, "السعر", "u9"), graph)).reason).toBe("automation_paused");
    await DB.prepare("DELETE FROM app_settings WHERE key = ?").bind(`t${tA}:automation_enabled`).run();
    // monthly messages used up
    await DB.prepare("UPDATE usage_counters SET messages = 1000000 WHERE tenant_id = ?").bind(tA).run();
    expect((await replyToComment(TEST_ENV, comment("PA", 4, "السعر", "u8"), graph)).reason).toBe("quota");
    // a plan without Facebook
    await connectPage(tB, "PB");
    await DB.prepare("INSERT INTO facebook_rules (tenant_id, name, keywords, dm_text, created_at, updated_at) VALUES (?, 'r', '[\"السعر\"]', 'هلا', 0, 0)").bind(tB).run();
    expect((await replyToComment(TEST_ENV, comment("PB", 1, "السعر"), graph)).reason).toBe("plan");
    expect((await call("/api/facebook/rules", B)).status).toBe(403);
    expect(sent).toHaveLength(1);
  });

  it("tenant isolation: a customer never sees, edits or deletes another customer's rules, and rules only answer their own page", async () => {
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
    await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
    await connectPage(tA, "PA");
    await connectPage(tB, "PB");
    const idA = j(await call("/api/facebook/rules", A, "POST", rule)).id;
    expect(j(await call("/api/facebook/rules", B)).rules).toEqual([]);
    expect((await call(`/api/facebook/rules/${idA}`, B, "PUT", { ...rule, name: "x" })).status).toBe(404);
    expect((await call(`/api/facebook/rules/${idA}`, B, "DELETE")).status).toBe(404);
    expect(j(await call("/api/facebook/rules", A)).rules[0].name).toBe("السعر");
    // B's page has no rules: A's rule does not answer comments on B's page
    expect((await replyToComment(TEST_ENV, comment("PB", 1, "السعر"), graph)).reason).toBe("no_rule_match");
    expect((await replyToComment(TEST_ENV, comment("PA", 1, "السعر"), graph)).status).toBe("replied");
    expect(j(await call("/api/facebook/rules", B)).replies).toEqual([]);
    expect(sent.every((s) => s.url.startsWith("PA"))).toBe(true);
  });

  it("a rule limited to chosen posts answers comments on those posts only", async () => {
    await connectPage(1, "111");
    expect((await call("/api/facebook/rules", OWNER, "POST", { ...rule, post_ids: ["111_1"] })).status).toBe(200);
    expect(j(await call("/api/facebook/rules", OWNER)).rules[0].post_ids).toEqual(["111_1"]);
    expect((await replyToComment(TEST_ENV, { ...comment("111", 1, "السعر"), postId: "111_2" }, graph)).reason).toBe("no_rule_match");
    expect((await replyToComment(TEST_ENV, { ...comment("111", 2, "السعر"), postId: "111_1" }, graph)).status).toBe("replied");
    expect((await call("/api/facebook/rules", OWNER, "POST", { ...rule, post_ids: ["not-a-post"] })).status).toBe(422);
  });

  it("validation: a keyword (or all comments) and at least one reply", async () => {
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
    expect((await call("/api/facebook/rules", A, "POST", { name: "r", dm_text: "x" })).status).toBe(422);
    expect((await call("/api/facebook/rules", A, "POST", { name: "r", keywords: ["a"] })).status).toBe(422);
    expect((await call("/api/facebook/rules", A, "POST", { name: "r", match_all: true, dm_text: "x", dm_url: "http://x" })).status).toBe(422);
    expect((await call("/api/facebook/rules", A, "POST", { name: "r", match_all: true, dm_text: "x" })).status).toBe(200);
  });
});

describe("Facebook opened for one chosen customer (e.g. Meta's review account)", () => {
  it("only that customer sees and uses Facebook; the others stay closed; the owner can close it again", async () => {
    await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
    expect((await call(`/api/owner/tenants/${tA}/facebook`, OWNER, "POST", { allowed: true })).status).toBe(200);
    expect((await call(`/api/owner/tenants/${tA}/facebook`, A, "POST", { allowed: true })).status).toBe(403); // owner only
    expect(j(await call("/api/owner/tenants", OWNER)).find((t: any) => t.id === tA).facebook_access).toBe(1);
    expect(j(await call("/api/facebook", A)).open).toBe(true);
    expect(j(await call("/api/facebook", B)).open).toBe(false);
    expect((await call("/api/facebook/rules", A, "POST", rule)).status).toBe(200);
    expect((await call("/api/facebook/rules", B, "POST", rule)).status).toBe(403);
    await connectPage(tA, "PA");
    await connectPage(tB, "PB");
    await DB.prepare("INSERT INTO facebook_rules (tenant_id, name, keywords, dm_text, created_at, updated_at) VALUES (?, 'r', '[\"السعر\"]', 'هلا', 0, 0)").bind(tB).run();
    expect((await replyToComment(TEST_ENV, comment("PA", 1, "السعر"), graph)).status).toBe("replied");
    expect((await replyToComment(TEST_ENV, comment("PB", 1, "السعر"), graph)).reason).toBe("not_open");
    await call(`/api/owner/tenants/${tA}/facebook`, OWNER, "POST", { allowed: false });
    expect(j(await call("/api/facebook", A)).open).toBe(false);
    expect((await replyToComment(TEST_ENV, comment("PA", 2, "السعر", "u7"), graph)).reason).toBe("not_open");
  });
});
