import { parsePerms, parsePlatforms, staffAllowed, staffPlatformAllowed } from "./staff";
import type { StaffPlatform } from "../../shared/staff";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { Env } from "../env";
import { first, run } from "../lib/db";
import { randomToken, sha256Hex, timingSafeEqual } from "../lib/crypto";

export const SESSION_COOKIE = "__Host-hsn_session";
/**
 * Sessions stay signed in until the person signs out; they end only after this long without any use (sliding:
 * every visit starts it again). The service owner's sessions, which reach every customer, end sooner.
 */
export const DEVICE_SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days (sliding)
export const WEB_SESSION_TTL = DEVICE_SESSION_TTL;
export const OWNER_SESSION_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days (sliding)
export const sessionTtl = (isOwner: boolean) => (isOwner ? OWNER_SESSION_TTL : DEVICE_SESSION_TTL);
/** The browser keeps the cookie long; the server decides when the session ends. */
export const WEB_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

export interface SessionInfo {
  id: string;
  user_id: number;
  kind: "web" | "device";
  csrf_token: string | null;
  username: string;
  /** The customer (tenant) this login belongs to; every query is scoped to it. */
  tenant_id: number;
  /** The owner tenant: may manage customers and the follow requirement. */
  is_owner: boolean;
  /** owner = the account holder; staff = a login the holder added, limited to `perms` (src/shared/staff.ts). */
  role: "owner" | "staff";
  perms: string[];
  /** Staff limited to some platforms; null = every platform (and always null for the account holder). */
  platforms: StaffPlatform[] | null;
  display_name: string | null;
}

export type AppEnv = { Bindings: Env; Variables: { session: SessionInfo } };

export async function createSession(
  db: D1Database,
  userId: number,
  kind: "web" | "device",
  label?: string | null,
  isOwner = false,
): Promise<{ token: string; csrf: string | null; expiresAt: number }> {
  const token = randomToken(32);
  const csrf = kind === "web" ? randomToken(24) : null;
  const now = Date.now();
  const expiresAt = now + sessionTtl(isOwner);
  await run(
    db,
    "INSERT INTO sessions (id, user_id, kind, csrf_token, device_label, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    await sha256Hex(token),
    userId,
    kind,
    csrf,
    label ?? null,
    now,
    expiresAt,
    now,
  );
  return { token, csrf, expiresAt };
}

/** Where a session runs: the phone app, or the site on a phone / a computer (from the browser's User-Agent, or `mobile`: the
 * page saw a phone whose browser calls itself a computer, «Request Desktop Site»). */
export const clientOf = (kind: string, ua: string, mobile = false) => (kind === "device" ? "app" : mobile || /Mobi|Android|iPhone|iPad|iPod/i.test(ua) ? "web-mobile" : "web-desktop");

async function lookup(db: D1Database, token: string, kind: "web" | "device", ua = ""): Promise<SessionInfo | null> {
  if (!token || token.length > 128) return null;
  const now = Date.now();
  const s = await first<Omit<SessionInfo, "is_owner" | "perms" | "platforms"> & { expires_at: number; last_seen_at: number; is_owner: number; perms: string; platforms: string | null }>(
    db,
    `SELECT s.id, s.user_id, s.kind, s.csrf_token, s.expires_at, s.last_seen_at, u.username, u.tenant_id, u.role, u.perms, u.platforms, u.display_name, t.is_owner
       FROM sessions s JOIN admin_users u ON u.id = s.user_id JOIN tenants t ON t.id = u.tenant_id
      WHERE s.id = ? AND s.kind = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND t.status = 'active' AND u.disabled_at IS NULL`,
    await sha256Hex(token),
    kind,
    now,
  );
  if (!s) return null;
  if (now - s.last_seen_at > 5 * 60_000) {
    // Sliding expiry: in use means signed in (web and app alike).
    const newExp = Math.max(s.expires_at, now + sessionTtl(!!s.is_owner));
    // Also records the device, so even a page that does not send presence yet shows phone / computer. Presence knows
    // better: a session it recorded as a phone is not turned into a computer by the User-Agent alone.
    await run(db, "UPDATE sessions SET last_seen_at = ?, expires_at = ?, client = CASE WHEN client = 'web-mobile' THEN client ELSE ? END WHERE id = ?", now, newExp, clientOf(kind, ua), s.id);
  }
  return {
    id: s.id,
    user_id: s.user_id,
    kind: s.kind,
    csrf_token: s.csrf_token,
    username: s.username,
    tenant_id: s.tenant_id,
    is_owner: s.is_owner === 1,
    role: s.role === "staff" ? "staff" : "owner",
    perms: s.role === "staff" ? parsePerms(s.perms) : [],
    platforms: s.role === "staff" ? parsePlatforms(s.platforms) : null,
    display_name: s.display_name ?? null,
  };
}

export function allowedAppOrigins(env: Env): string[] {
  return (env.ALLOWED_APP_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function sameOrigin(c: Context<AppEnv>): boolean {
  const origin = c.req.header("Origin");
  if (!origin) return true; // same-origin GET/POST from some browsers omit Origin; CSRF token still required
  const self = new URL(c.req.url).origin;
  const pub = c.env.PUBLIC_BASE_URL ? new URL(c.env.PUBLIC_BASE_URL).origin : self;
  return origin === self || origin === pub;
}

/**
 * Authentication:
 *  - Web (PWA): HttpOnly Secure SameSite=Strict cookie + CSRF header on state-changing requests + Origin check.
 *  - Android app: "Authorization: Bearer <device token>" (not sent automatically by browsers, so no CSRF risk).
 */
export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const auth = c.req.header("Authorization");
  let session: SessionInfo | null = null;
  if (auth?.startsWith("Bearer ")) {
    session = await lookup(c.env.DB, auth.slice(7).trim(), "device", c.req.header("User-Agent") ?? "");
  } else {
    const cookie = getCookie(c, SESSION_COOKIE);
    if (cookie) {
      session = await lookup(c.env.DB, cookie, "web", c.req.header("User-Agent") ?? "");
      if (session && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
        const header = c.req.header("X-CSRF-Token") ?? "";
        if (!sameOrigin(c) || !session.csrf_token || !timingSafeEqual(header, session.csrf_token)) {
          return c.json({ error: { code: "csrf", message: "طلب غير موثوق (CSRF)" } }, 403);
        }
      }
    }
  }
  if (!session) return c.json({ error: { code: "unauthorized", message: "يلزم تسجيل الدخول" } }, 401);
  // Staff reach only the sections the account holder gave them (checked on the server for every request).
  if (session.role === "staff") {
    const path = new URL(c.req.url).pathname.replace(/^\/api/, "");
    if (!staffAllowed(c.req.method, path, session.perms))
      return c.json({ error: { code: "staff_forbidden", message: "ما عندك صلاحية لهذا القسم — اطلبها من صاحب الحساب" } }, 403);
    if (!staffPlatformAllowed(path, session.platforms))
      return c.json({ error: { code: "staff_platform", message: "هذي المنصة غير مفتوحة لك — اطلبها من صاحب الحساب" } }, 403);
  }
  c.set("session", session);
  await next();
};

/** Fixed-window rate limiter stored in D1. Returns true if the request is allowed. */
export async function rateLimit(db: D1Database, key: string, limit: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const row = await first<{ count: number; window_start: number }>(
    db,
    `INSERT INTO rate_limits (key, count, window_start) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start < ? THEN excluded.window_start ELSE rate_limits.window_start END
     RETURNING count, window_start`,
    key,
    now,
    now - windowMs,
    now - windowMs,
  );
  return (row?.count ?? 0) <= limit;
}

export function clientIp(c: Context<AppEnv>): string {
  return c.req.header("CF-Connecting-IP") ?? "unknown";
}
