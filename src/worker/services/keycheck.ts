import type { Env } from "../env";
import { all, first, OWNER_TENANT, run, settingKey } from "../lib/db";
import { decryptSecret, sha256Hex } from "../lib/crypto";
import { VAPID_AAD, VAPID_SETTING } from "./push";

/**
 * Checks, without revealing them, that the Worker runs with the same TOKEN_ENC_KEY and PASSWORD_PEPPER that
 * the stored data was written with. The release checks a new version with this before it goes live.
 * key: decrypts stored secrets (Instagram tokens, the push key). pepper: compares a fingerprint that is recorded
 * the first time the key is confirmed good, so a later version with another pepper is caught.
 */
export type KeyCheck = { ok: boolean; key: "ok" | "bad" | "no_data"; pepper: "ok" | "bad" | "seeded" | "unknown" };

const PEPPER_SETTING = "key_check_pepper";

async function keyState(env: Env): Promise<KeyCheck["key"]> {
  const rows = await all<{ ig_user_id: string; token_ciphertext: string; token_iv: string }>(
    env.DB,
    "SELECT ig_user_id, token_ciphertext, token_iv FROM instagram_accounts WHERE is_demo = 0 AND token_ciphertext IS NOT NULL AND token_iv IS NOT NULL ORDER BY updated_at DESC LIMIT 3",
  );
  const sealed: { c: string; iv: string; aad: string }[] = rows.map((r) => ({ c: r.token_ciphertext, iv: r.token_iv, aad: `ig-token:${r.ig_user_id}` }));
  const vapid = await first<{ value: string }>(env.DB, "SELECT value FROM app_settings WHERE key = ?", settingKey(OWNER_TENANT, VAPID_SETTING));
  if (vapid) {
    const v = JSON.parse(vapid.value) as { ciphertext: string; iv: string };
    sealed.push({ c: v.ciphertext, iv: v.iv, aad: VAPID_AAD });
  }
  if (!sealed.length) return "no_data";
  for (const s of sealed) {
    try {
      await decryptSecret(s.c, s.iv, env.TOKEN_ENC_KEY, s.aad);
      return "ok";
    } catch {
      // try the next one
    }
  }
  return "bad";
}

export async function checkKeys(env: Env): Promise<KeyCheck> {
  const key = await keyState(env);
  const print = await sha256Hex(`pepper-check:${env.PASSWORD_PEPPER ?? ""}`);
  const k = settingKey(OWNER_TENANT, PEPPER_SETTING);
  const stored = await first<{ value: string }>(env.DB, "SELECT value FROM app_settings WHERE key = ?", k);
  let pepper: KeyCheck["pepper"];
  if (stored) {
    // Stored as JSON like every other setting (the first version stored the bare text: accept and rewrite it).
    pepper = stored.value === JSON.stringify(print) || stored.value === print ? "ok" : "bad";
    if (pepper === "ok" && stored.value === print) await run(env.DB, "UPDATE app_settings SET value = ? WHERE key = ?", JSON.stringify(print), k);
  } else if (key === "ok") {
    await run(env.DB, "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING", k, JSON.stringify(print), Date.now());
    pepper = "seeded";
  } else pepper = "unknown";
  return { ok: key !== "bad" && pepper !== "bad", key, pepper };
}
