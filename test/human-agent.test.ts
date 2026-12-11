import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB, deliver, messagePayload, MockMeta, resetDb, seedAccount, seedCampaign, TEST_ENV } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
const call = (path: string, init?: RequestInit) => SELF.fetch(new Request(BASE + path, init));
const json = (body: unknown, headers: Record<string, string> = {}, method = "POST"): RequestInit => ({ method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const H = 3_600_000;
const realFetch = globalThis.fetch;

/** Fake Meta Send API: records each message body; nothing leaves the test. */
let sent: any[] = [];
function stubMeta(fail = false) {
  sent = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (/graph\.(instagram|facebook)\.com/.test(url)) {
      if (url.endsWith("/messages")) {
        sent.push(JSON.parse(String(init?.body)));
        return fail
          ? new Response(JSON.stringify({ error: { message: "(#100) Unsupported message tag", code: 100 } }), { status: 400 })
          : new Response(JSON.stringify({ recipient_id: "u", message_id: `m${sent.length}` }), { status: 200 });
      }
      throw new Error(`unexpected Meta call ${url}`);
    }
    return realFetch(input as any, init);
  });
}
afterEach(() => vi.unstubAllGlobals());

let auth: Record<string, string> = {};
let pid = 0;
async function setAge(hours: number) {
  await DB.prepare("UPDATE participants SET last_user_message_at = ?").bind(Date.now() - hours * H).run();
}
const setAgent = (on: boolean) => call("/api/owner/settings", json({ human_agent: on }, auth, "PUT"));

beforeEach(async () => {
  await resetDb();
  const acc = await seedAccount();
  const ig = (await DB.prepare("SELECT ig_user_id FROM instagram_accounts WHERE id = ?").bind(acc).first<any>()).ig_user_id;
  const e = await encryptSecret("IGAA_fake_token", TEST_ENV.TOKEN_ENC_KEY, `ig-token:${ig}`);
  await DB.prepare("UPDATE instagram_accounts SET token_ciphertext = ?, token_iv = ? WHERE id = ?").bind(e.ciphertext, e.iv, acc).run();
  await seedCampaign({ type: "story_reply", match_all: true, keywords: [] });
  await deliver(messagePayload({ text: "طلبي ما وصل", storyReply: { id: "st1" } }), new MockMeta());
  await call("/api/auth/setup", json({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }));
  const t = ((await (await call("/api/auth/login", json({ username: "admin", password: "a-very-strong-password", client: "app" }))).json()) as any).token;
  auth = { Authorization: `Bearer ${t}` };
  pid = (await DB.prepare("SELECT id FROM participants").first<any>()).id;
  await DB.prepare("DELETE FROM app_settings WHERE key LIKE '%human_agent%'").run();
});

describe("Human Agent: manual replies after the 24-hour window", () => {
  it("off (default): after 24h the reply is refused and nothing is sent", async () => {
    stubMeta();
    await setAge(30);
    const r = await call(`/api/inbox/${pid}/send`, json({ text: "معليش على التأخير" }, auth));
    expect(r.status).toBe(409);
    expect(sent).toHaveLength(0);
    const thread = (await (await call(`/api/inbox/${pid}`, { headers: auth })).json()) as any;
    expect(thread).toMatchObject({ window_open: false, agent_open: false });
  });

  it("inside 24h: a normal reply, without the tag", async () => {
    stubMeta();
    await setAgent(true);
    await setAge(2);
    const r = await call(`/api/inbox/${pid}/send`, json({ text: "هلا" }, auth));
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].tag).toBeUndefined();
    expect(sent[0].messaging_type).toBeUndefined();
  });

  it("on, 24h–7 days: sent with the HUMAN_AGENT tag, shown as a manual reply, audited", async () => {
    stubMeta();
    await setAgent(true);
    await setAge(30);
    const thread = (await (await call(`/api/inbox/${pid}`, { headers: auth })).json()) as any;
    expect(thread).toMatchObject({ window_open: false, agent_open: true });
    const list = (await (await call("/api/inbox", { headers: auth })).json()) as any[];
    expect(list[0]).toMatchObject({ window_open: false, agent_open: true });
    const r = await call(`/api/inbox/${pid}/send`, json({ text: "معليش على التأخير، طلبك يوصل بكرة" }, auth));
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT", message: { text: "معليش على التأخير، طلبك يوصل بكرة" } });
    const m = await DB.prepare("SELECT source FROM messages WHERE direction = 'out' ORDER BY id DESC LIMIT 1").first<any>();
    expect(m.source).toBe("manual");
    const a = await DB.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'inbox.sent_human_agent'").first<any>();
    expect(a.n).toBe(1);
  });

  it("on, after 7 days: closed", async () => {
    stubMeta();
    await setAgent(true);
    await setAge(7 * 24 + 1);
    const r = await call(`/api/inbox/${pid}/send`, json({ text: "رد" }, auth));
    expect(r.status).toBe(409);
    expect(sent).toHaveLength(0);
  });

  it("Meta refuses the tag (feature not approved): a clear message", async () => {
    stubMeta(true);
    await setAgent(true);
    await setAge(30);
    const r = await call(`/api/inbox/${pid}/send`, json({ text: "رد" }, auth));
    expect(r.status).toBe(502);
    expect(((await r.json()) as any).error.message).toContain("تعذّر إرسال الرد");
  });

  it("only the owner can turn it on", async () => {
    const t = await call("/api/owner/tenants", json({ name: "متجر", username: "shop_x", password: "another-strong-password" }, auth));
    expect(t.status).toBe(200);
    const tok = ((await (await call("/api/auth/login", json({ username: "shop_x", password: "another-strong-password", client: "app" }))).json()) as any).token;
    const r = await call("/api/owner/settings", json({ human_agent: true }, { Authorization: `Bearer ${tok}` }, "PUT"));
    expect(r.status).toBe(403);
  });
});
