import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { completeSignup, handleWaMessage, waMessagesOf, WaConnectError, type WaIncoming } from "../src/worker/services/whatsapp";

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
    expect(sent.at(-1)!.body).toMatchObject({ messaging_product: "whatsapp", recipient: "SA.111", type: "text", text: { body: "أهلًا بك 👋" } });
    expect(sent.at(-1)!.body.to).toBeUndefined();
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
