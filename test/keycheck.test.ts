import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount, TEST_ENV } from "./helpers";
import { encryptSecret } from "../src/worker/lib/crypto";
import { checkKeys } from "../src/worker/services/keycheck";

const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
const OTHER_KEY = "ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA"; // another 32-byte key

async function sealToken(acc: number, key: string) {
  const ig = (await DB.prepare("SELECT ig_user_id FROM instagram_accounts WHERE id = ?").bind(acc).first<any>()).ig_user_id;
  const e = await encryptSecret("IGAA_fake_token", key, `ig-token:${ig}`);
  await DB.prepare("UPDATE instagram_accounts SET token_ciphertext = ?, token_iv = ? WHERE id = ?").bind(e.ciphertext, e.iv, acc).run();
}

let acc = 0;
beforeEach(async () => {
  await resetDb();
  acc = await seedAccount();
  await DB.prepare("DELETE FROM app_settings WHERE key LIKE '%key_check_pepper%' OR key LIKE '%vapid_key%'").run();
});

describe("release key check", () => {
  it("passes with the key the data was written with, and records the pepper fingerprint", async () => {
    await sealToken(acc, TEST_ENV.TOKEN_ENC_KEY);
    expect(await checkKeys(TEST_ENV)).toEqual({ ok: true, key: "ok", pepper: "seeded" });
    expect(await checkKeys(TEST_ENV)).toEqual({ ok: true, key: "ok", pepper: "ok" });
    const r = await SELF.fetch(new Request("https://hsn.example.workers.dev/healthz/keys"));
    expect(r.status).toBe(200);
    const body = (await r.json()) as any;
    expect(body.ok).toBe(true);
    expect(JSON.stringify(body)).not.toContain(TEST_ENV.TOKEN_ENC_KEY);
  });

  it("fails when the encryption key changed, and does not record the pepper", async () => {
    await sealToken(acc, OTHER_KEY);
    expect(await checkKeys(TEST_ENV)).toEqual({ ok: false, key: "bad", pepper: "unknown" });
    const r = await SELF.fetch(new Request("https://hsn.example.workers.dev/healthz/keys"));
    expect(r.status).toBe(503);
  });

  it("fails when the pepper changed after it was recorded", async () => {
    await sealToken(acc, TEST_ENV.TOKEN_ENC_KEY);
    await checkKeys(TEST_ENV);
    expect(await checkKeys({ ...TEST_ENV, PASSWORD_PEPPER: "another_pepper" })).toEqual({ ok: false, key: "ok", pepper: "bad" });
  });

  it("the stored fingerprint never breaks the owner's settings page (also the first, bare-text format)", async () => {
    await sealToken(acc, TEST_ENV.TOKEN_ENC_KEY);
    await checkKeys(TEST_ENV);
    const k = (await DB.prepare("SELECT key, value FROM app_settings WHERE key LIKE '%key_check_pepper%'").first<any>());
    expect(() => JSON.parse(k.value)).not.toThrow();
    await DB.prepare("UPDATE app_settings SET value = ? WHERE key = ?").bind(JSON.parse(k.value), k.key).run(); // the old bare format
    expect((await checkKeys(TEST_ENV)).pepper).toBe("ok");
    const SELF2 = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
    const j = (b: unknown) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    await SELF2.fetch(new Request("https://hsn.example.workers.dev/api/auth/setup", j({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" })));
    const t = ((await (await SELF2.fetch(new Request("https://hsn.example.workers.dev/api/auth/login", j({ username: "admin", password: "a-very-strong-password", client: "app" })))).json()) as any).token;
    await DB.prepare("UPDATE app_settings SET value = 'abc' WHERE key = ?").bind(k.key).run(); // even a broken value
    const r = await SELF2.fetch(new Request("https://hsn.example.workers.dev/api/settings", { headers: { Authorization: `Bearer ${t}` } }));
    expect(r.status).toBe(200);
  });

  it("with nothing stored yet there is nothing to compare", async () => {
    await DB.prepare("UPDATE instagram_accounts SET token_ciphertext = NULL, token_iv = NULL").run();
    expect(await checkKeys(TEST_ENV)).toEqual({ ok: true, key: "no_data", pepper: "unknown" });
  });
});
