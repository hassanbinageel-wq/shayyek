import type { Env } from "../env";
import { first } from "../lib/db";

/**
 * Cloudflare Turnstile («تحقق أنك إنسان» without pictures) on sign-up, the sign-up email code, the password reset and
 * — after a few wrong passwords from one connection — the login. Off until both keys are set (nothing breaks before).
 */
export const turnstileOn = (env: Env) => !!env.TURNSTILE_SITE_KEY && !!env.TURNSTILE_SECRET_KEY;

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(env: Env, token: string | null | undefined, ip: string | null | undefined, f: typeof fetch = (i, init) => fetch(i, init)): Promise<boolean> {
  if (!turnstileOn(env)) return true;
  if (!token || token.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY!, response: token });
    if (ip) body.set("remoteip", ip);
    const r = await f(VERIFY_URL, { method: "POST", body });
    const j = (await r.json()) as { success?: boolean };
    return j.success === true;
  } catch {
    // Cloudflare's check itself unreachable: let people in rather than lock everyone out (the rate limits still apply).
    return true;
  }
}

/** Wrong passwords from one connection in the last hour (the login asks for the check from the third one). */
export const LOGIN_CHECK_AFTER = 3;
export async function loginFailures(db: D1Database, ip: string): Promise<number> {
  const r = await first<{ count: number }>(db, "SELECT count FROM rate_limits WHERE key = ? AND window_start > ?", `loginfail:${ip}`, Date.now() - 3_600_000);
  return r?.count ?? 0;
}
