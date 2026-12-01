import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB, resetDb, seedAccount, TEST_ENV } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { ensureWebhookSubscriptions } from "../src/worker/services/account";

const realFetch = globalThis.fetch;
type Call = { method: string; url: string };
let calls: Call[] = [];

/** Fake Meta: GET subscribed_apps returns `fields`; POST answers ok or an error. No real request leaves the test. */
function stubMeta(fields: string[], postOk = true) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (url.includes("/me/subscribed_apps")) {
      calls.push({ method, url });
      if (method === "GET") return new Response(JSON.stringify({ data: [{ subscribed_fields: fields }] }), { status: 200 });
      return postOk
        ? new Response(JSON.stringify({ success: true }), { status: 200 })
        : new Response(JSON.stringify({ error: { message: "temporary", code: 2 } }), { status: 500 });
    }
    if (url.includes("graph.instagram.com") || url.includes("graph.facebook.com")) throw new Error(`unexpected Meta call ${url}`);
    return realFetch(input as any, init);
  });
}
afterEach(() => vi.unstubAllGlobals());

async function withToken(id: number) {
  const ig = (await DB.prepare("SELECT ig_user_id FROM instagram_accounts WHERE id = ?").bind(id).first<any>()).ig_user_id;
  const enc = await encryptSecret("IGAA_fake_token", TEST_ENV.TOKEN_ENC_KEY, `ig-token:${ig}`);
  await DB.prepare("UPDATE instagram_accounts SET token_ciphertext = ?, token_iv = ?, webhook_status = 'subscribed' WHERE id = ?").bind(enc.ciphertext, enc.iv, id).run();
}
const notes = async () => (await DB.prepare("SELECT tenant_id, kind, title FROM app_notifications").all<any>()).results;

let acc: number;
beforeEach(async () => {
  await resetDb();
  acc = await seedAccount();
  await withToken(acc);
});

describe("daily webhook subscription check", () => {
  it("all fields present → nothing is changed and no subscribe call", async () => {
    stubMeta(["comments", "messages", "messaging_postbacks", "message_reactions"]);
    expect(await ensureWebhookSubscriptions(TEST_ENV)).toEqual({ checked: 1, fixed: 0, failed: 0 });
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    expect(await notes()).toHaveLength(0);
  });

  it("a missing field → re-subscribes on its own, quietly", async () => {
    stubMeta(["comments"]);
    expect(await ensureWebhookSubscriptions(TEST_ENV)).toEqual({ checked: 1, fixed: 1, failed: 0 });
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    expect(calls[1].url).toContain("messages");
    const row = await DB.prepare("SELECT webhook_status FROM instagram_accounts WHERE id = ?").bind(acc).first<any>();
    expect(row.webhook_status).toBe("subscribed");
    expect(await notes()).toHaveLength(0);
  });

  it("the fix fails → the account's own tenant is told to re-connect", async () => {
    stubMeta([], false);
    expect(await ensureWebhookSubscriptions(TEST_ENV)).toEqual({ checked: 1, fixed: 0, failed: 1 });
    const row = await DB.prepare("SELECT tenant_id, webhook_status FROM instagram_accounts WHERE id = ?").bind(acc).first<any>();
    expect(row.webhook_status).toBe("failed");
    const n = await notes();
    expect(n).toHaveLength(1);
    expect(n[0].tenant_id).toBe(row.tenant_id);
    expect(n[0].title).toContain("استقبال التعليقات والرسائل متوقف");
  });

  it("disconnected and demo accounts are skipped", async () => {
    await DB.prepare("UPDATE instagram_accounts SET status = 'disconnected'").run();
    stubMeta([]);
    expect(await ensureWebhookSubscriptions(TEST_ENV)).toEqual({ checked: 0, fixed: 0, failed: 0 });
    expect(calls).toHaveLength(0);
  });
});
