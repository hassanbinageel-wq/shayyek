import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { handleMessage, messagesOf, type FbMessage } from "../src/worker/services/messenger";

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

/** Fake Graph API: profile lookups and sends; nothing leaves the test. */
let sent: Array<{ url: string; body: any }> = [];
let n = 0;
const graph = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input).split("/v26.0/")[1];
  if (!init?.method) return new Response(JSON.stringify({ first_name: "نورة", last_name: "س", profile_pic: "https://pic.example/n.jpg" }));
  sent.push({ url, body: JSON.parse(String(init.body)) });
  return new Response(JSON.stringify({ recipient_id: "x", message_id: `out_${++n}` }));
}) as typeof fetch;

const realFetch = globalThis.fetch;
afterEach(() => vi.unstubAllGlobals());
/** The API's own Graph calls go to the same fake. */
const stubGlobalGraph = () => vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => (String(input).includes("graph.facebook.com") ? graph(input, init) : realFetch(input as any, init)));

async function connectPage(tenantId: number, pageId: string) {
  const s = await encryptSecret(`PAGE_${pageId}`, TEST_ENV.TOKEN_ENC_KEY, `fb-page:${pageId}`);
  await DB.prepare("INSERT INTO facebook_pages (tenant_id, page_id, name, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at) VALUES (?, ?, 'p', ?, ?, 'active', 'subscribed', 0, 0)").bind(tenantId, pageId, s.ciphertext, s.iv).run();
}
let k = 0;
const msg = (pageId: string, text: string, psid = "u1", extra: Partial<FbMessage> = {}): FbMessage => ({ pageId, psid, mid: `m_${++k}`, text, echo: false, appId: null, at: Date.now(), ...extra });

let OWNER: H, A: H, B: H, tA = 0, tB = 0;
beforeEach(async () => {
  sent = [];
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  tB = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).id;
  await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  A = await login("shop_a", "another-strong-password");
  B = await login("shop_b", "another-strong-password");
});

describe("Messenger webhook parsing", () => {
  it("messages and echoes; read receipts and the page itself are skipped", () => {
    const body = {
      object: "page",
      entry: [{ id: "P", messaging: [
        { sender: { id: "u1" }, recipient: { id: "P" }, timestamp: 5, message: { mid: "a", text: "هلا" } },
        { sender: { id: "P" }, recipient: { id: "u1" }, timestamp: 6, message: { mid: "b", text: "أهلين", is_echo: true, app_id: 42 } },
        { sender: { id: "u1" }, recipient: { id: "P" }, timestamp: 7, read: { watermark: 1 } },
        { sender: { id: "u1" }, recipient: { id: "P" }, timestamp: 8, message: { mid: "c", attachments: [{ type: "image" }] } },
      ] }],
    };
    const out = messagesOf(body);
    expect(out.map((m) => [m.psid, m.mid, m.echo, m.text])).toEqual([["u1", "a", false, "هلا"], ["u1", "b", true, "أهلين"], ["u1", "c", false, "📎 مرفق"]]);
  });
});

describe("Messenger automatic replies and inbox", () => {
  it("keyword reply first, welcome once for a new person, 24h per-person limit, retries handled once; all in the inbox", async () => {
    await connectPage(1, "P1");
    expect((await call("/api/facebook/rules", OWNER, "POST", { kind: "welcome", name: "ترحيب", dm_text: "أهلين! كيف نخدمك؟" })).status).toBe(200);
    expect((await call("/api/facebook/rules", OWNER, "POST", { kind: "welcome", name: "ترحيب 2", dm_text: "x" })).status).toBe(409);
    expect((await call("/api/facebook/rules", OWNER, "POST", { kind: "message", name: "الدوام", keywords: ["الدوام"], dm_text: "من 9 الصبح لين 11 الليل" })).status).toBe(200);

    expect((await handleMessage(TEST_ENV, msg("P1", "السلام عليكم"), graph)).reason).toBe("welcome");
    expect((await handleMessage(TEST_ENV, msg("P1", "شكرا"), graph)).reason).toBe("no_rule_match"); // welcomed already
    expect((await handleMessage(TEST_ENV, msg("P1", "متى الدوام؟"), graph)).reason).toBe("keyword");
    expect((await handleMessage(TEST_ENV, msg("P1", "الدوام بكرة؟"), graph)).reason).toBe("person_cooldown");
    // someone new asking straight away gets the keyword answer (not the welcome)
    expect((await handleMessage(TEST_ENV, msg("P1", "الدوام", "u2"), graph)).reason).toBe("keyword");
    const retry = msg("P1", "الدوام", "u3");
    expect((await handleMessage(TEST_ENV, retry, graph)).status).toBe("replied");
    expect((await handleMessage(TEST_ENV, retry, graph)).reason).toBe("duplicate");
    expect(sent.map((s) => s.body.message.text)).toEqual(["أهلين! كيف نخدمك؟", "من 9 الصبح لين 11 الليل", "من 9 الصبح لين 11 الليل", "من 9 الصبح لين 11 الليل"]);
    expect(sent[0]).toEqual({ url: "P1/messages", body: { recipient: { id: "u1" }, messaging_type: "RESPONSE", message: { text: "أهلين! كيف نخدمك؟" } } });
    // our own send echoed back by Meta is not stored twice
    expect((await handleMessage(TEST_ENV, msg("P1", "أهلين! كيف نخدمك؟", "u1", { echo: true, appId: TEST_ENV.FACEBOOK_APP_ID, mid: "out_1" }), graph)).reason).toBe("duplicate");
    // a reply written from Facebook itself is kept as "app"
    expect((await handleMessage(TEST_ENV, msg("P1", "رد من الجوال", "u1", { echo: true, appId: "999" }), graph)).reason).toBe("echo");

    const list = j(await call("/api/inbox", OWNER));
    const u1 = list.find((r: any) => r.platform === "facebook" && r.username === "نورة س");
    expect(u1).toBeTruthy();
    expect(u1.window_open).toBe(true);
    expect(j(await call("/api/inbox?platform=instagram", OWNER)).some((r: any) => r.platform === "facebook")).toBe(false);
    expect(j(await call("/api/inbox-unread", OWNER)).unread).toBeGreaterThan(0);
    const t = j(await call(`/api/fb-inbox/${u1.id}`, OWNER));
    expect(t.messages.map((m: any) => [m.direction, m.source])).toEqual([["in", "user"], ["out", "bot"], ["in", "user"], ["in", "user"], ["out", "bot"], ["in", "user"], ["out", "app"]]);
    // manual reply inside the 24 hours
    stubGlobalGraph();
    expect((await call(`/api/fb-inbox/${u1.id}/send`, OWNER, "POST", { text: "تمام أرسلت لك" })).status).toBe(200);
    expect(sent.at(-1)!.body.recipient).toEqual({ id: "u1" });
    expect(j(await call(`/api/fb-inbox/${u1.id}`, OWNER)).messages.at(-1)).toMatchObject({ direction: "out", source: "manual", text: "تمام أرسلت لك" });
    expect((await call(`/api/fb-inbox/${u1.id}/label`, OWNER, "PUT", { label: "order" })).status).toBe(200);
    expect(j(await call("/api/inbox?label=order", OWNER)).map((r: any) => r.id)).toContain(u1.id);
  });

  it("after 24 hours a manual reply is refused; plan, owner's switch and quota still apply to automatic replies", async () => {
    await connectPage(tA, "PA");
    await DB.prepare("INSERT INTO facebook_rules (tenant_id, name, kind, keywords, dm_text, created_at, updated_at) VALUES (?, 'w', 'welcome', '[]', 'أهلين', 0, 0)").bind(tA).run();
    // closed to customers: kept in the inbox, no automatic reply
    expect((await handleMessage(TEST_ENV, msg("PA", "هلا"), graph)).reason).toBe("not_open");
    expect(sent).toHaveLength(0);
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
    // the welcome then goes to someone new; monthly messages used up stops the next one
    expect((await handleMessage(TEST_ENV, msg("PA", "هلا", "u5"), graph)).reason).toBe("welcome");
    await DB.prepare("UPDATE usage_counters SET messages = 1000000 WHERE tenant_id = ?").bind(tA).run();
    expect((await handleMessage(TEST_ENV, msg("PA", "هلا", "u6"), graph)).reason).toBe("quota");
    const p = await DB.prepare("SELECT id FROM fb_participants WHERE tenant_id = ? AND psid = 'u1'").bind(tA).first<{ id: number }>();
    await DB.prepare("UPDATE fb_participants SET last_user_message_at = ? WHERE id = ?").bind(Date.now() - 25 * 3600_000, p!.id).run();
    expect(j(await call(`/api/fb-inbox/${p!.id}/send`, A, "POST", { text: "هلا" }))).toMatchObject({ error: { code: "window_closed" } });
  });

  it("the Meta review account gets WhatsApp but not replies after 24 hours; those open only by the owner's switch, up to 7 days with the HUMAN_AGENT tag", async () => {
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
    await connectPage(tA, "PA");
    await connectPage(tB, "PB");
    await handleMessage(TEST_ENV, msg("PA", "هلا"), graph);
    await handleMessage(TEST_ENV, msg("PB", "هلا"), graph);
    stubGlobalGraph();
    const id = async (t: number) => (await DB.prepare("SELECT id FROM fb_participants WHERE tenant_id = ?").bind(t).first<{ id: number }>())!.id;
    const age = (h: number) => DB.prepare("UPDATE fb_participants SET last_user_message_at = ?").bind(Date.now() - h * 3600_000).run();
    const [pa, pb] = [await id(tA), await id(tB)];
    const send = async (h: H, p: number) => (await call(`/api/fb-inbox/${p}/send`, h, "POST", { text: "معليش على التأخير" })).status;
    sent = [];
    await age(30);
    expect(await send(A, pa)).toBe(409);
    expect((await call(`/api/owner/tenants/${tA}/facebook-extras`, OWNER, "POST", { allowed: true })).status).toBe(200);
    expect(j(await call(`/api/fb-inbox/${pa}`, A))).toMatchObject({ window_open: false, agent_open: false });
    expect(j(await call("/api/inbox", A))[0]).toMatchObject({ platform: "facebook", window_open: false, agent_open: false });
    expect(await send(A, pa)).toBe(409);
    expect(await send(B, pb)).toBe(409);
    expect(sent).toHaveLength(0);
    expect((await call("/api/owner/settings", OWNER, "PUT", { human_agent: true })).status).toBe(200);
    expect(j(await call(`/api/fb-inbox/${pa}`, A))).toMatchObject({ window_open: false, agent_open: true });
    expect(j(await call("/api/inbox", A))[0]).toMatchObject({ platform: "facebook", window_open: false, agent_open: true });
    expect(await send(A, pa)).toBe(200);
    expect(sent.at(-1)!.body).toMatchObject({ messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT", message: { text: "معليش على التأخير" } });
    expect(j(await call("/api/whatsapp", A))).toMatchObject({ open: true, manual: true });
    // WhatsApp early: the review account only
    expect(j(await call("/api/whatsapp", B))).toMatchObject({ open: false, manual: false });
    expect((await call("/api/whatsapp/manual", B, "POST", {})).status).toBe(403);
    // inside 24 hours: a normal reply; after 7 days: closed
    await age(2);
    expect(await send(A, pa)).toBe(200);
    expect(sent.at(-1)!.body).toMatchObject({ messaging_type: "RESPONSE" });
    expect(sent.at(-1)!.body.tag).toBeUndefined();
    await age(7 * 24 + 1);
    expect(await send(A, pa)).toBe(409);
    expect(sent).toHaveLength(2);
  });

  it("tenant isolation: another customer cannot list, open, label or answer a Messenger conversation", async () => {
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: true });
    await connectPage(tA, "PA");
    await connectPage(tB, "PB");
    await handleMessage(TEST_ENV, msg("PA", "سر عند أ"), graph);
    const pa = await DB.prepare("SELECT id FROM fb_participants WHERE tenant_id = ?").bind(tA).first<{ id: number }>();
    expect(j(await call("/api/inbox", A)).map((r: any) => r.id)).toEqual([pa!.id]);
    expect(j(await call("/api/inbox", B))).toEqual([]);
    expect(j(await call("/api/inbox-unread", B)).unread).toBe(0);
    expect((await call(`/api/fb-inbox/${pa!.id}`, B)).status).toBe(404);
    expect((await call(`/api/fb-inbox/${pa!.id}/label`, B, "PUT", { label: "order" })).status).toBe(404);
    expect((await call(`/api/fb-inbox/${pa!.id}/send`, B, "POST", { text: "x" })).status).toBe(404);
    expect(j(await call(`/api/fb-inbox/${pa!.id}`, A)).messages[0].text).toBe("سر عند أ");
    expect(sent).toHaveLength(0);
  });
});

describe("Messenger «القائمة التلقائية»", () => {
  const menu = (trigger = "daily", style = "buttons") => ({
    enabled: true, trigger, pause_hours: 12, keywords: [],
    root: { key: "root0001", label: "", text: "أهلين، اختر:", link: null, style, children: [
      { key: "opt00001", label: "الأسعار", text: "أسعارنا تبدأ من 50", link: { title: "المتجر", url: "https://shop.example" }, style: "buttons", children: [] },
      { key: "opt00002", label: "الدوام", text: "9 الصبح – 11 الليل", link: null, style: "buttons", children: [] },
    ] },
  });
  it("sent once a day as buttons; a tap gets that option; separate from the Instagram menu; isolated per customer", async () => {
    await connectPage(1, "P1");
    expect((await call("/api/dm-menu?platform=facebook", OWNER, "PUT", menu())).status).toBe(200);
    // the Instagram menu is untouched
    expect(j(await call("/api/dm-menu", OWNER)).menu.enabled).toBe(false);
    expect((await handleMessage(TEST_ENV, msg("P1", "هلا"), graph)).reason).toBe("menu_sent");
    expect(sent[0].body.message.attachment.payload).toMatchObject({ template_type: "button", text: "أهلين، اختر:", buttons: [{ type: "postback", title: "الأسعار", payload: "hsn:menu:opt00001" }, { type: "postback", title: "الدوام", payload: "hsn:menu:opt00002" }] });
    expect((await handleMessage(TEST_ENV, msg("P1", "طيب"), graph)).reason).toBe("no_rule_match"); // daily: not again today
    // tap (postback) → the option, with its link as a button
    const r = await handleMessage(TEST_ENV, msg("P1", "الأسعار", "u1", { payload: "hsn:menu:opt00001" }), graph);
    expect(r.reason).toBe("menu_option");
    expect(sent[1].body.message.attachment.payload.buttons).toEqual([{ type: "web_url", url: "https://shop.example", title: "المتجر" }]);
    expect(j(await call("/api/dm-menu?platform=facebook", OWNER)).taps).toEqual({ opt00001: 1 });
    expect(j(await call("/api/dm-menu", OWNER)).taps).toEqual({});
    // a customer without Facebook access cannot read or write it
    expect((await call("/api/dm-menu?platform=facebook", A)).status).toBe(403);
  });
  it("quick-reply style, and a keyword rule or the welcome comes first", async () => {
    await connectPage(1, "P1");
    await call("/api/dm-menu?platform=facebook", OWNER, "PUT", menu("every", "quick"));
    await call("/api/facebook/rules", OWNER, "POST", { kind: "message", name: "الدوام", keywords: ["الدوام"], dm_text: "من 9" });
    expect((await handleMessage(TEST_ENV, msg("P1", "متى الدوام"), graph)).reason).toBe("keyword");
    expect((await handleMessage(TEST_ENV, msg("P1", "هلا"), graph)).reason).toBe("menu_sent");
    expect(sent[1].body.message.quick_replies.map((q: any) => q.title)).toEqual(["الأسعار", "الدوام"]);
    const t = await handleMessage(TEST_ENV, msg("P1", "الدوام", "u1", { payload: "hsn:menu:opt00002" }), graph);
    expect(t.reason).toBe("menu_option");
    expect(sent[2].body.message).toEqual({ text: "9 الصبح – 11 الليل" });
  });
});

describe("Facebook simulator (dry run)", () => {
  it("answers like the live rules, sends nothing and stores nothing; closed to other customers", async () => {
    await connectPage(1, "P1");
    await call("/api/facebook/rules", OWNER, "POST", { kind: "comment", name: "السعر", keywords: ["السعر"], dm_text: "50 ريال", dm_url: "https://shop.example", public_reply_text: "أرسلنا لك" });
    await call("/api/facebook/rules", OWNER, "POST", { kind: "welcome", name: "ترحيب", dm_text: "أهلين" });
    const c = j(await call("/api/facebook/simulate", OWNER, "POST", { event: "comment", text: "بكم السعر" }));
    expect(c).toMatchObject({ status: "replied", keyword: "السعر", replies: [{ channel: "dm", text: "50 ريال", buttons: [{ url: "https://shop.example" }] }, { channel: "public", text: "أرسلنا لك" }] });
    expect(j(await call("/api/facebook/simulate", OWNER, "POST", { event: "comment", text: "حلو" })).reason).toBe("no_rule_match");
    expect(j(await call("/api/facebook/simulate", OWNER, "POST", { event: "message", text: "هلا", first_time: true })).reason).toBe("welcome");
    expect(j(await call("/api/facebook/simulate", OWNER, "POST", { event: "message", text: "هلا" })).reason).toBe("no_rule_match");
    // «القائمة التلقائية» tab: menu only — off until the Messenger menu is on
    expect(j(await call("/api/facebook/simulate", OWNER, "POST", { event: "message", text: "السعر", mode: "menu" })).reason).toBe("menu_off");
    await call("/api/dm-menu?platform=facebook", OWNER, "PUT", { enabled: true, trigger: "keywords", keywords: ["قائمة"], pause_hours: 12, root: { key: "root0001", label: "", text: "اختر:", link: null, style: "buttons", children: [{ key: "opt00001", label: "الأسعار", text: "50", link: null, style: "buttons", children: [] }] } });
    const mm = j(await call("/api/facebook/simulate", OWNER, "POST", { event: "message", text: "هلا", mode: "menu" }));
    expect(mm).toMatchObject({ reason: "menu_sent", replies: [{ text: "اختر:", buttons: [{ title: "الأسعار" }] }] });
    // the automations tab does not answer with the menu
    expect(j(await call("/api/facebook/simulate", OWNER, "POST", { event: "message", text: "قائمة", mode: "rules" })).reason).toBe("no_rule_match");
    const counts = await DB.prepare("SELECT (SELECT COUNT(*) FROM facebook_replies) AS r, (SELECT COUNT(*) FROM fb_messages) AS m, (SELECT COUNT(*) FROM usage_counters WHERE messages > 0) AS u").first<any>();
    expect(counts).toEqual({ r: 0, m: 0, u: 0 });
    expect(sent).toHaveLength(0);
    expect((await call("/api/facebook/simulate", A, "POST", { event: "comment", text: "السعر" })).status).toBe(403);
  });
});
