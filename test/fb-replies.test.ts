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
  return new Response(JSON.stringify(url.endsWith("/messages") ? { recipient_id: `psid_${body.recipient?.comment_id}`, message_id: `mid_${sent.length}` } : { id: "x" }));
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
    const ch = (v: any) => ({ field: "feed", value: { item: "comment", verb: "add", comment_id: "1_c1", post_id: "P_1", from: { id: "u1" }, message: "كم السعر", ...v } });
    expect(commentOf("P", ch({}))?.commentId).toBe("1_c1");
    expect(commentOf("P", ch({ from: { id: "P" } }))).toBeNull(); // the page itself
    expect(commentOf("P", ch({ parent_id: "1_c0" }))).toBeNull(); // a reply inside a thread (parent: a comment on post 1)
    // a top-level comment on a photo post: the parent is the photo, not the post (real ids from a Page webhook)
    expect(commentOf("120374691498022", { field: "feed", value: { item: "comment", verb: "add", comment_id: "177368849131939_1471527241222646", post_id: "120374691498022_177368849131939", parent_id: "29603118025971770_177368855798605", from: { id: "u9" }, message: "اهلا" } })?.commentId).toBe("177368849131939_1471527241222646");
    // a reply to that comment: the parent is the first comment
    expect(commentOf("120374691498022", { field: "feed", value: { item: "comment", verb: "add", comment_id: "177368849131939_2", post_id: "120374691498022_177368849131939", parent_id: "177368849131939_1471527241222646", from: { id: "u9" }, message: "اهلا" } })).toBeNull();
    expect(commentOf("P", ch({ parent_id: "P_1" }))?.commentId).toBe("1_c1"); // parent is the post: top level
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

  it("the private reply opens the person's Messenger conversation in the inbox (no reply window until they write)", async () => {
    await connectPage(1, "P1");
    await call("/api/facebook/rules", OWNER, "POST", rule);
    await replyToComment(TEST_ENV, { ...comment("P1", 1, "بكم السعر؟"), fromName: "Sara Ali" }, graph);
    const list = j(await call("/api/inbox?platform=facebook", OWNER));
    expect(list[0]?.username).toBe("Sara Ali");
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ platform: "facebook", last_direction: "out", window_open: false });
    const t = j(await call(`/api/fb-inbox/${list[0].id}`, OWNER));
    expect(t.messages).toEqual([expect.objectContaining({ direction: "out", source: "bot", text: "هلا! السعر 50 ريال\nhttps://shop.example/p" })]);
    // the same person later writes: one conversation
    const p = await DB.prepare("SELECT psid FROM fb_participants").first<{ psid: string }>();
    expect(p!.psid).toBe("psid_P1_c1");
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

describe("Facebook deauthorize / data deletion callbacks", () => {
  const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  async function signed(userId: string, secret = "test_fb_secret") {
    const payload = b64u(new TextEncoder().encode(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: userId, issued_at: 1 })));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return `${b64u(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))))}.${payload}`;
  }
  const post = async (path: string, sr: string) => {
    const r = await SELF.fetch(new Request(BASE + path, { method: "POST", body: new URLSearchParams({ signed_request: sr }) }));
    return { status: r.status, text: await r.text() };
  };
  it("verified with the Facebook app secret; disconnects only that person's pages; deletion also removes their Messenger data", async () => {
    await connectPage(tA, "PA");
    await connectPage(tB, "PB");
    await DB.prepare("UPDATE facebook_pages SET fb_user_id = 'fbu_a' WHERE page_id = 'PA'").run();
    await DB.prepare("UPDATE facebook_pages SET fb_user_id = 'fbu_b' WHERE page_id = 'PB'").run();
    for (const pg of ["PA", "PB"]) {
      const t = pg === "PA" ? tA : tB;
      const p = await DB.prepare("INSERT INTO fb_participants (tenant_id, page_id, psid, created_at) VALUES (?, ?, 'u1', 0) RETURNING id").bind(t, pg).first<{ id: number }>();
      await DB.prepare("INSERT INTO fb_messages (participant_id, direction, source, text, created_at) VALUES (?, 'in', 'user', 'hi', 0)").bind(p!.id).run();
    }
    // forged (Instagram secret) is refused
    expect((await post("/meta/facebook/deauthorize", await signed("fbu_a", "test_app_secret"))).status).toBe(400);
    expect((await post("/meta/facebook/deauthorize", await signed("fbu_a"))).status).toBe(200);
    const st = await DB.prepare("SELECT page_id, status, token_ciphertext FROM facebook_pages ORDER BY page_id").all<any>();
    expect(st.results.map((r: any) => [r.page_id, r.status, r.token_ciphertext === null])).toEqual([["PA", "disconnected", true], ["PB", "active", false]]);
    const del = j(await post("/meta/facebook/data-deletion", await signed("fbu_a")));
    expect(del.url).toContain("/meta/deletion-status?code=");
    const left = await DB.prepare("SELECT page_id FROM fb_participants ORDER BY page_id").all<any>();
    expect(left.results.map((r: any) => r.page_id)).toEqual(["PB"]);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM fb_messages").first<any>()).n).toBe(1);
  });
});

describe("Facebook automation card: stats and copy", () => {
  it("stats count this automation only; copy is paused; welcome is not copied; other customers get 404", async () => {
    await connectPage(1, "P1");
    const id = j(await call("/api/facebook/rules", OWNER, "POST", rule)).id;
    await replyToComment(TEST_ENV, comment("P1", 1, "السعر"), graph);
    await replyToComment(TEST_ENV, comment("P1", 2, "السعر"), graph); // same person within 24h
    await replyToComment(TEST_ENV, comment("P1", 3, "السعر", "u2"), graph);
    const st = j(await call(`/api/facebook/rules/${id}/stats`, OWNER));
    expect(st.totals).toMatchObject({ triggers: 3, people: 2, reached: 2, dm: 2, pub: 2, failed: 0, cooldown: 1, quota: 0 });
    // per post: comment ids start with the post number
    expect(st.posts).toEqual([expect.objectContaining({ post_id: "P1_P1", matched: 3, people: 2, reached: 2, pub: 2 })]);
    expect(j(await call(`/api/facebook/rules/${id}/stats?days=1`, OWNER)).totals.triggers).toBe(3);
    expect(st.replies).toHaveLength(3);
    const cp = j(await call(`/api/facebook/rules/${id}/duplicate`, OWNER, "POST", {}));
    const rules = j(await call("/api/facebook/rules", OWNER)).rules;
    expect(rules.find((r: any) => r.id === cp.id)).toMatchObject({ name: "السعر (نسخة)", status: "paused", keywords: ["السعر"], dm_text: rule.dm_text });
    const w = j(await call("/api/facebook/rules", OWNER, "POST", { kind: "welcome", name: "ترحيب", dm_text: "أهلين" })).id;
    expect((await call(`/api/facebook/rules/${w}/duplicate`, OWNER, "POST", {})).status).toBe(409);
    await call(`/api/owner/tenants/${tA}/facebook`, OWNER, "POST", { allowed: true });
    expect((await call(`/api/facebook/rules/${id}/stats`, A)).status).toBe(404);
    expect((await call(`/api/facebook/rules/${id}/duplicate`, A, "POST", {})).status).toBe(404);
  });
});
