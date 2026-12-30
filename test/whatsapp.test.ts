import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { WA_STARTERS } from "../src/shared/watemplate";
import { completeSignup, disconnectWhatsapp, createTemplate, templateProblem, handleWaMessage, listTemplates, manualConnect, templateVars, waMessagesOf, WaConnectError, type WaIncoming } from "../src/worker/services/whatsapp";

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

/** Fake Graph API: records every request; nothing leaves the test. */
let sent: Array<{ url: string; body: any; method: string }> = [];
const graph = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input).split("/v26.0/")[1] ?? String(input);
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  sent.push({ url, body, method: init?.method ?? "GET" });
  if (url.startsWith("oauth/access_token")) return new Response(JSON.stringify({ access_token: "BIZ_TOKEN", token_type: "bearer" }));
  if (url.includes("?fields=display_phone_number")) return new Response(JSON.stringify({ display_phone_number: "+966 50 000 0000", verified_name: "متجر أ" }));
  if (url.endsWith("/messages")) return new Response(JSON.stringify({ messaging_product: "whatsapp", messages: [{ id: `wamid.out${sent.length}` }] }));
  return new Response(JSON.stringify({ success: true }));
}) as typeof fetch;

async function connect(tenantId: number, pnid: string) {
  const s = await encryptSecret(`TOKEN_${pnid}`, TEST_ENV.TOKEN_ENC_KEY, `wa-phone:${pnid}`);
  await DB.prepare("INSERT INTO whatsapp_accounts (tenant_id, waba_id, phone_number_id, display_phone, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at) VALUES (?, ?, ?, '+966', ?, ?, 'active', 'subscribed', 0, 0)")
    .bind(tenantId, `W${pnid}`, pnid, s.ciphertext, s.iv)
    .run();
}
let n = 0;
const msg = (pnid: string, text: string, user = "SA.111", extra: Partial<WaIncoming> = {}): WaIncoming => ({ phoneNumberId: pnid, userId: user, waId: "966500000001", name: "أحمد", mid: `wamid.in${++n}`, text, at: Date.now(), ...extra });

let OWNER: H, A: H, B: H, tA = 0, tB = 0;
beforeEach(async () => {
  sent = [];
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  tB = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).id;
  for (const t of [tA, tB]) await call(`/api/owner/tenants/${t}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
  A = await login("shop_a", "another-strong-password");
  B = await login("shop_b", "another-strong-password");
});

describe("WhatsApp webhook payloads", () => {
  it("reads text and button replies, identifying people by their BSUID", () => {
    const body = {
      object: "whatsapp_business_account",
      entry: [{ id: "W1", changes: [{ field: "messages", value: {
        metadata: { phone_number_id: "P1" },
        contacts: [{ profile: { name: "Sheena" }, wa_id: "16505551234", user_id: "US.1349" }],
        messages: [
          { from: "16505551234", from_user_id: "US.1349", id: "wamid.A", timestamp: "1749416383", type: "text", text: { body: "كم السعر" } },
          { from_user_id: "US.1349", id: "wamid.B", timestamp: "1749416390", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "war:7:1", title: "التوصيل" } } },
        ],
      } }] }],
    };
    const out = waMessagesOf(body);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ phoneNumberId: "P1", userId: "US.1349", waId: "16505551234", name: "Sheena", text: "كم السعر", at: 1749416383000 });
    expect(out[1]).toMatchObject({ userId: "US.1349", waId: null, text: "التوصيل", buttonId: "war:7:1" });
    expect(waMessagesOf({ object: "page", entry: [] })).toEqual([]);
  });
});

describe("WhatsApp automatic replies", () => {
  it("welcome first, then a keyword reply with buttons, then a button's reply — sent to the BSUID, once per message", async () => {
    await connect(tA, "PA");
    await call(`/api/owner/tenants/${tA}/whatsapp`, OWNER, "POST", { allowed: true });
    expect(j(await call("/api/whatsapp/rules", A, "POST", { name: "ترحيب", kind: "welcome", reply_text: "أهلًا بك 👋" })).id).toBeGreaterThan(0);
    const kw = j(await call("/api/whatsapp/rules", A, "POST", { name: "السعر", keywords: ["السعر"], reply_text: "السعر 50 ريال", buttons: [{ title: "التوصيل", reply: "التوصيل خلال يومين" }] })).id;

    const env = { ...TEST_ENV, DB } as any;
    const first = msg("PA", "مرحبا");
    expect(await handleWaMessage(env, first, graph)).toEqual({ status: "replied", reason: "welcome" });
    // the phone number when WhatsApp shares it (test numbers deliver only to listed numbers), the BSUID otherwise
    expect(sent.at(-1)!.body).toMatchObject({ messaging_product: "whatsapp", to: "966500000001", type: "text", text: { body: "أهلًا بك 👋" } });
    expect(sent.at(-1)!.body.recipient).toBeUndefined();
    // the same message again (Meta retry): nothing more
    const before = sent.length;
    expect((await handleWaMessage(env, first, graph)).reason).toBe("duplicate");
    expect(sent.length).toBe(before);

    expect(await handleWaMessage(env, msg("PA", "كم السعر؟"), graph)).toEqual({ status: "replied", reason: "keyword" });
    expect(sent.at(-1)!.body).toMatchObject({ type: "interactive", interactive: { type: "button", body: { text: "السعر 50 ريال" }, action: { buttons: [{ type: "reply", reply: { id: `war:${kw}:0`, title: "التوصيل" } }] } } });
    // within 24 hours the same person gets the keyword reply once
    expect((await handleWaMessage(env, msg("PA", "السعر"), graph)).reason).toBe("person_cooldown");

    expect(await handleWaMessage(env, msg("PA", "التوصيل", "SA.111", { buttonId: `war:${kw}:0` }), graph)).toEqual({ status: "replied", reason: "button" });
    expect(sent.at(-1)!.body.text.body).toBe("التوصيل خلال يومين");

    // the conversation shows in the inbox (platform whatsapp), with the bot's replies
    const inbox = j(await call("/api/inbox?platform=whatsapp", A));
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ platform: "whatsapp", username: "أحمد", window_open: true });
    const conv = j(await call(`/api/wa-inbox/${inbox[0].id}`, A));
    expect(conv.messages.filter((m: any) => m.direction === "out")).toHaveLength(3);
  });

  it("stays quiet until WhatsApp is opened for the customer", async () => {
    await connect(tA, "PA");
    await DB.prepare("INSERT INTO whatsapp_rules (tenant_id, name, kind, reply_text, created_at, updated_at) VALUES (?, 'w', 'welcome', 'hi', 0, 0)").bind(tA).run();
    const r = await handleWaMessage({ ...TEST_ENV, DB } as any, msg("PA", "مرحبا"), graph);
    expect(r).toEqual({ status: "recorded", reason: "not_open" });
    expect(sent).toHaveLength(0);
    expect((await call("/api/whatsapp/rules", A)).status).toBe(403);
  });

  it("keeps each customer's numbers, rules and conversations apart", async () => {
    await connect(tA, "PA");
    await connect(tB, "PB");
    for (const t of [tA, tB]) await call(`/api/owner/tenants/${t}/whatsapp`, OWNER, "POST", { allowed: true });
    await call("/api/whatsapp/rules", A, "POST", { name: "ترحيب", kind: "welcome", reply_text: "أهلًا" });
    await handleWaMessage({ ...TEST_ENV, DB } as any, msg("PA", "مرحبا"), graph);
    const aConv = j(await call("/api/inbox?platform=whatsapp", A))[0].id;
    expect(j(await call("/api/inbox?platform=whatsapp", B))).toHaveLength(0);
    expect((await call(`/api/wa-inbox/${aConv}`, B)).status).toBe(404);
    expect((await call(`/api/wa-inbox/${aConv}/send`, B, "POST", { text: "x" })).status).toBe(404);
    expect(j(await call("/api/whatsapp/rules", B)).rules).toHaveLength(0);
    expect(j(await call("/api/whatsapp", A)).account.phone_number_id).toBe("PA");
    expect(j(await call("/api/whatsapp", B)).account.phone_number_id).toBe("PB");
  });

  it("deletes a conversation for its own customer only; the welcome is not repeated and a new message reopens it", async () => {
    for (const [t, pn] of [[tA, "PA"], [tB, "PB"]] as const) {
      await connect(t, pn);
      await call(`/api/owner/tenants/${t}/whatsapp`, OWNER, "POST", { allowed: true });
    }
    await call("/api/whatsapp/rules", A, "POST", { name: "ترحيب", kind: "welcome", reply_text: "أهلًا" });
    const env = { ...TEST_ENV, DB } as any;
    await handleWaMessage(env, msg("PA", "مرحبا"), graph);
    await handleWaMessage(env, msg("PB", "مرحبا"), graph);
    const id = j(await call("/api/inbox?platform=whatsapp", A))[0].id;
    expect((await call(`/api/wa-inbox/${id}`, B, "DELETE")).status).toBe(404);
    expect((await call(`/api/wa-inbox/${id}`, {}, "DELETE")).status).toBe(401);
    expect(j(await call("/api/inbox", A))).toHaveLength(1);
    expect((await call(`/api/wa-inbox/${id}`, A, "DELETE")).status).toBe(200);
    expect(j(await call("/api/inbox", A))).toHaveLength(0);
    expect(j(await call("/api/inbox-unread", A)).unread).toBe(0);
    expect(j(await call("/api/inbox", B))).toHaveLength(1); // the other customer's stays
    const before = sent.length;
    await handleWaMessage(env, msg("PA", "رجعت"), graph);
    expect(sent.length).toBe(before); // welcomed once only
    expect(j(await call(`/api/wa-inbox/${id}`, A)).messages.map((m: any) => m.text)).toEqual(["رجعت"]);
  });

  it("refuses a manual reply after the 24-hour window", async () => {
    await connect(tA, "PA");
    await call(`/api/owner/tenants/${tA}/whatsapp`, OWNER, "POST", { allowed: true });
    await handleWaMessage({ ...TEST_ENV, DB } as any, msg("PA", "مرحبا", "SA.9", { at: Date.now() - 25 * 3600_000 }), graph);
    const id = j(await call("/api/inbox?platform=whatsapp", A))[0].id;
    const r = await call(`/api/wa-inbox/${id}/send`, A, "POST", { text: "أهلًا" });
    expect(r.status).toBe(409);
    expect(j(r).error.code).toBe("window_closed");
  });
});

describe("Embedded Signup", () => {
  it("exchanges the code, subscribes the WABA, registers the number, and keeps one number per customer", async () => {
    const env = { ...TEST_ENV, DB, FACEBOOK_APP_ID: "1", FACEBOOK_APP_SECRET: "s" } as any;
    const r = await completeSignup(env, tA, { code: "CODE_1234567890", waba_id: "W9", phone_number_id: "P9", coexistence: false }, graph);
    expect(r).toMatchObject({ phone_number_id: "P9", display_phone: "+966 50 000 0000", webhook_status: "subscribed" });
    expect(sent.map((x) => `${x.method} ${x.url.split("?")[0]}`)).toEqual(["GET oauth/access_token", "GET P9", "POST W9/subscribed_apps", "POST P9/register"]);
    expect(sent[3].body).toMatchObject({ messaging_product: "whatsapp" });
    expect(String(sent[3].body.pin)).toMatch(/^\d{6}$/);
    const row = await DB.prepare("SELECT tenant_id, token_ciphertext FROM whatsapp_accounts WHERE phone_number_id = 'P9'").first<any>();
    expect(row.tenant_id).toBe(tA);
    expect(row.token_ciphertext).not.toContain("BIZ_TOKEN");
    // the same number for another customer is refused
    await expect(completeSignup(env, tB, { code: "CODE_1234567890", waba_id: "W9", phone_number_id: "P9", coexistence: false }, graph)).rejects.toBeInstanceOf(WaConnectError);
    // a WhatsApp Business app number is already registered: no register call
    sent = [];
    await completeSignup(env, tB, { code: "CODE_1234567890", waba_id: "W8", phone_number_id: "P8", coexistence: true }, graph);
    expect(sent.some((x) => x.url.endsWith("/register"))).toBe(false);
  });

  it("a customer stays on their number even after disconnecting it; the owner's pass allows one switch", async () => {
    const env = { ...TEST_ENV, DB, FACEBOOK_APP_ID: "1", FACEBOOK_APP_SECRET: "s" } as any;
    const signup = (t: number, n: string) => completeSignup(env, t, { code: "CODE_1234567890", waba_id: `W${n}`, phone_number_id: `P${n}`, coexistence: true }, graph);
    await signup(tA, "9");
    await disconnectWhatsapp(env, tA, graph);
    await signup(tA, "9"); // the same one again is fine
    await disconnectWhatsapp(env, tA, graph);
    await expect(signup(tA, "7")).rejects.toMatchObject({ code: "locked" });
    await signup(tB, "8"); // another customer is not affected
    expect((await call(`/api/owner/tenants/${tA}/link-change`, B, "POST", { platform: "whatsapp", allow: true })).status).toBe(403);
    expect((await call(`/api/owner/tenants/${tA}/link-change`, OWNER, "POST", { platform: "whatsapp", allow: true })).status).toBe(200);
    await signup(tA, "7");
    await expect(signup(tA, "6")).rejects.toMatchObject({ code: "locked" });
    expect((await DB.prepare("SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id = ? AND status = 'active'").bind(tA).all<any>()).results).toEqual([{ phone_number_id: "P7" }]);
  });

  it("the signup link is one-time and tied to the customer", async () => {
    await call("/api/owner/settings", OWNER, "PUT", { wa_config_id: "1234567890" });
    await call(`/api/owner/tenants/${tA}/whatsapp`, OWNER, "POST", { allowed: true });
    expect((await call("/api/whatsapp/signup", B, "POST", {})).status).toBe(403); // not opened for B
    const { url } = j(await call("/api/whatsapp/signup", A, "POST", {}));
    const state = new URL(url).searchParams.get("state")!;
    const page = await SELF.fetch(new Request(`${BASE}/wa/signup?state=${state}`));
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Security-Policy")).toContain("https://connect.facebook.net");
    const bad = await call("/wa/signup/complete", {}, "POST", { state: "x".repeat(20), code: "c".repeat(20), waba_id: "1234", phone_number_id: "5678" });
    expect(bad.status).toBe(400);
  });
});

describe("Sending to a person", () => {
  it("Meta's code 190: says the authorization ended and marks the number for reconnecting", async () => {
    await connect(tA, "PX");
    const { sendWhatsapp } = await import("../src/worker/services/whatsapp");
    let calls = 0;
    const f = (async () => (calls++, new Response(JSON.stringify({ error: { message: "Authentication Error", code: 190 } }), { status: 401 }))) as unknown as typeof fetch;
    expect(await sendWhatsapp({ ...TEST_ENV, DB } as any, "PX", "SA.1", { type: "text", text: { body: "x" } }, "T", f, "967700000000")).toMatchObject({ ok: false, expired: true });
    expect(calls).toBe(1);
    expect((await DB.prepare("SELECT webhook_status, status FROM whatsapp_accounts WHERE phone_number_id = 'PX'").first<any>())).toEqual({ webhook_status: "token_expired", status: "active" });
  });

  it("tries the phone number, then the BSUID, and keeps Meta's reason when both fail", async () => {
    const tried: any[] = [];
    const meta = (ok: (b: any) => boolean) => (async (_i: RequestInfo | URL, init?: RequestInit) => {
      const b = JSON.parse(String(init!.body));
      tried.push(b.to ? `to:${b.to}` : `recipient:${b.recipient}`);
      return ok(b)
        ? new Response(JSON.stringify({ messages: [{ id: "wamid.ok" }] }))
        : new Response(JSON.stringify({ error: { message: "(#131030) Recipient phone number not in allowed list", code: 131030, error_data: { details: "Recipient phone number not in allowed list" } } }), { status: 400 });
    }) as typeof fetch;
    const { sendWhatsapp } = await import("../src/worker/services/whatsapp");
    expect(await sendWhatsapp(TEST_ENV as any, "P1", "SA.1", { type: "text", text: { body: "x" } }, "T", meta((b) => !!b.recipient), "967700000000")).toEqual({ ok: true, mid: "wamid.ok" });
    expect(tried).toEqual(["to:967700000000", "recipient:SA.1"]);
    tried.length = 0;
    const r = await sendWhatsapp(TEST_ENV as any, "P1", "SA.1", { type: "text", text: { body: "x" } }, "T", meta(() => false), null);
    expect(tried).toEqual(["recipient:SA.1"]);
    expect(r).toEqual({ ok: false, error: "Recipient phone number not in allowed list (131030)" });
  });
});

describe("Manual connect and message templates", () => {
  const meta = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).split("/v26.0/")[1] ?? String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    sent.push({ url, body, method: init?.method ?? "GET" });
    const auth = String((init?.headers as any)?.Authorization ?? "");
    if (auth.includes("BAD")) return new Response(JSON.stringify({ error: { message: "Invalid OAuth access token" } }), { status: 401 });
    if (url.includes("/phone_numbers")) return new Response(JSON.stringify({ data: [{ id: "141911789004565", display_phone_number: "+1 555-018-2064", verified_name: "Test Number" }] }));
    if (url.includes("/message_templates?fields")) return new Response(JSON.stringify({ data: [{ id: "t1", name: "order_ready", status: "APPROVED", category: "UTILITY", language: "ar", components: [{ type: "BODY", text: "طلبك {{1}} جاهز", example: { body_text: [["أحمد"]] } }], rejected_reason: "NONE" }] }));
    if (url.endsWith("/message_templates")) return new Response(JSON.stringify({ id: "t2", status: "PENDING", category: "MARKETING" }));
    return new Response(JSON.stringify({ success: true }));
  }) as typeof fetch;
  const env = () => ({ ...TEST_ENV, DB } as any);
  const TOK = "EAAtest_token_0123456789abcdef";

  it("checks the token against the WABA, subscribes the app, skips register, and stores the token encrypted", async () => {
    const r = await manualConnect(env(), 1, { waba_id: "124536107417827", phone_number_id: "141911789004565", access_token: TOK }, meta);
    expect(r).toMatchObject({ display_phone: "+1 555-018-2064", webhook_status: "subscribed" });
    expect(sent.map((x) => `${x.method} ${x.url.split("?")[0]}`)).toEqual(["GET 124536107417827/phone_numbers", "POST 124536107417827/subscribed_apps"]);
    const row = await DB.prepare("SELECT tenant_id, token_ciphertext FROM whatsapp_accounts WHERE phone_number_id = '141911789004565'").first<any>();
    expect(row.tenant_id).toBe(1);
    expect(row.token_ciphertext).not.toContain(TOK);
    // a number outside the WABA, a refused token, or a number another customer holds are refused
    await expect(manualConnect(env(), tA, { waba_id: "124536107417827", phone_number_id: "999999", access_token: TOK }, meta)).rejects.toMatchObject({ code: "number_not_in_waba" });
    await expect(manualConnect(env(), tA, { waba_id: "1245", phone_number_id: "777777", access_token: "BAD_token_xxxxxxxxxxxxxx" }, meta)).rejects.toMatchObject({ code: "token" });
    await expect(manualConnect(env(), tA, { waba_id: "124536107417827", phone_number_id: "141911789004565", access_token: TOK }, meta)).rejects.toMatchObject({ code: "owned_by_other_customer" });
  });

  it("manual connect is for the owner only", async () => {
    const body = { waba_id: "124536107417827", phone_number_id: "141911789004565", access_token: TOK };
    expect((await call("/api/whatsapp/manual", A, "POST", body)).status).toBe(403);
    expect((await call("/api/whatsapp/manual", OWNER, "POST", { ...body, access_token: "short" })).status).toBe(422);
  });

  it("templates use the customer's own WABA and need an example per variable", async () => {
    await connect(tA, "PA");
    const list = await listTemplates(env(), tA, meta);
    expect(sent[0].url.startsWith("WPA/message_templates")).toBe(true);
    expect(list[0]).toMatchObject({ name: "order_ready", status: "APPROVED", body: "طلبك {{1}} جاهز", rejected_reason: null, examples: ["أحمد"] });
    // B has no number: nothing reaches Meta, and A's WABA is never used for B
    sent = [];
    await expect(listTemplates(env(), tB, meta)).rejects.toMatchObject({ code: "not_connected" });
    expect(sent).toEqual([]);

    expect(templateVars("مرحبا {{1}} طلبك {{2}} و {{1}}")).toEqual([1, 2]);
    await expect(createTemplate(env(), tA, { name: "x", category: "UTILITY", language: "ar", body: "طلبك {{2}} جاهز" }, meta)).rejects.toMatchObject({ code: "vars" });
    await expect(createTemplate(env(), tA, { name: "x", category: "UTILITY", language: "ar", body: "طلبك {{1}} جاهز" }, meta)).rejects.toMatchObject({ code: "examples" });
    sent = [];
    const r = await createTemplate(env(), tA, { name: "spring_offer", category: "MARKETING", language: "ar", header: "عرض الربيع", body: "هلا {{1}}، خصم 20٪ لك", footer: "شيّك", examples: ["أحمد"] }, meta);
    expect(r).toEqual({ id: "t2", status: "PENDING" });
    expect(sent[0]).toMatchObject({ method: "POST", url: "WPA/message_templates" });
    expect(sent[0].body).toEqual({
      name: "spring_offer", category: "MARKETING", language: "ar",
      components: [{ type: "HEADER", format: "TEXT", text: "عرض الربيع" }, { type: "BODY", text: "هلا {{1}}، خصم 20٪ لك", example: { body_text: [["أحمد"]] } }, { type: "FOOTER", text: "شيّك" }],
    });
  });

  it("checks Meta's text rules before sending, and every ready template passes them", async () => {
    expect(templateProblem({ header: "تحديث طلبك 📦", body: "هلا {{1}} طلبك جاهز" })).toContain("إيموجي");
    expect(templateProblem({ body: "{{1}} طلبك جاهز" })).toContain("لا تبدأ");
    expect(templateProblem({ body: "طلبك رقم {{1}}" })).toContain("لا تبدأ");
    expect(templateProblem({ header: "تحديث طلبك", body: "هلا {{1}} 👋 طلبك جاهز 🌸", footer: "دن ستور" })).toBeNull();
    for (const t of WA_STARTERS) {
      expect(templateProblem(t), t.key).toBeNull();
      expect(templateVars(t.body).length, t.key).toBe(t.examples.length);
      expect(t.name).toMatch(/^[a-z0-9_]+$/);
      expect((t.header.length <= 60 && t.footer.length <= 60 && t.body.length <= 1024), t.key).toBe(true);
    }
    expect(new Set(WA_STARTERS.map((t) => t.name)).size).toBe(WA_STARTERS.length);
    await connect(tA, "PA");
    sent = [];
    await expect(createTemplate(env(), tA, { name: "x", category: "UTILITY", language: "ar", header: "طلبك 📦", body: "هلا" }, meta)).rejects.toMatchObject({ code: "rules" });
    expect(sent).toEqual([]); // nothing reaches Meta
    // Meta's own explanation is shown, not «Invalid parameter»
    const refuse = (async () => new Response(JSON.stringify({ error: { message: "Invalid parameter", error_user_msg: "Header can't have emojis" } }), { status: 400 })) as typeof fetch;
    await expect(createTemplate(env(), tA, { name: "x", category: "UTILITY", language: "ar", body: "هلا يا عميل" }, refuse)).rejects.toThrow("Header can't have emojis");
  });

  it("template routes are closed to a customer WhatsApp isn't opened for", async () => {
    expect((await call("/api/whatsapp/templates", B)).status).toBe(403);
    expect((await call("/api/whatsapp/templates", B, "POST", { name: "a", category: "UTILITY", body: "x" })).status).toBe(403);
    expect((await call("/api/whatsapp/templates/send", B, "POST", { name: "a", language: "ar", to: "966500000000" })).status).toBe(403);
  });
});
