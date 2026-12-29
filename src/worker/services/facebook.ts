import { bindLink, linkRefusal, retireLink } from "./linklock";
import type { Env } from "../env";
import { all, first, run } from "../lib/db";
import { decryptSecret, encryptSecret, randomToken } from "../lib/crypto";

/**
 * Facebook Pages through Facebook Login for Business (same Meta app as Instagram). Phase 1: connect one page per
 * subscription, keep its page token encrypted, subscribe the app to the page's webhooks, and store incoming events.
 */
export const FB_SCOPES = ["pages_show_list", "pages_manage_metadata", "pages_read_engagement", "pages_read_user_content", "pages_manage_engagement", "pages_messaging"] as const;
/** Asked only where the owner allows it (his own page until Meta approves them): posting and Page insights. */
export const FB_EXTRA_SCOPES = ["pages_manage_posts", "read_insights"] as const;
export const FB_WEBHOOK_FIELDS = ["feed", "messages", "messaging_postbacks"] as const;

type Fetch = typeof fetch;
const graph = (env: Env) => `https://graph.facebook.com/${env.META_API_VERSION || "v26.0"}`;
const pageAad = (pageId: string) => `fb-page:${pageId}`;

export function facebookConfigured(env: Env): boolean {
  return !!env.FACEBOOK_APP_ID && !!env.FACEBOOK_APP_SECRET;
}

export function facebookRedirectUri(env: Env): string {
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/oauth/facebook/callback`;
}

export function facebookAuthorizeUrl(env: Env, state: string, extra = false): string {
  const u = new URL(`https://www.facebook.com/${env.META_API_VERSION || "v26.0"}/dialog/oauth`);
  u.searchParams.set("client_id", env.FACEBOOK_APP_ID!);
  u.searchParams.set("redirect_uri", facebookRedirectUri(env));
  u.searchParams.set("state", state);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", [...FB_SCOPES, ...(extra ? FB_EXTRA_SCOPES : [])].join(","));
  return u.toString();
}

async function getJson(f: Fetch, url: string, init?: RequestInit): Promise<any> {
  const r = await f(url, init);
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j?.error) throw new Error(String(j?.error?.message ?? `HTTP ${r.status}`).slice(0, 200));
  return j;
}

export type FbPageChoice = { id: string; name: string; picture: string | null; can_message: boolean };

/** Code → long-lived user token → the pages the person manages (with their page tokens), kept encrypted for 15 minutes. */
export async function startPagePick(env: Env, code: string, userId: number, tenantId: number, f: Fetch = (i, init) => fetch(i, init)): Promise<{ pendingId: string; pages: FbPageChoice[] }> {
  const base = graph(env);
  const short = await getJson(f, `${base}/oauth/access_token?${new URLSearchParams({ client_id: env.FACEBOOK_APP_ID!, client_secret: env.FACEBOOK_APP_SECRET!, redirect_uri: facebookRedirectUri(env), code })}`);
  const long = await getJson(f, `${base}/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: env.FACEBOOK_APP_ID!, client_secret: env.FACEBOOK_APP_SECRET!, fb_exchange_token: short.access_token })}`);
  const acc = await getJson(f, `${base}/me/accounts?fields=id,name,access_token,tasks,picture{url}&limit=100`, { headers: { Authorization: `Bearer ${long.access_token}` } });
  // The person's app-scoped id: Meta's deauthorize / data-deletion callbacks name the person, not the Page.
  const me = await getJson(f, `${base}/me?fields=id`, { headers: { Authorization: `Bearer ${long.access_token}` } }).catch(() => null);
  const fbUserId = me?.id ? String(me.id) : null;
  // What the person actually granted (they can untick permissions in the dialog).
  const perms = await getJson(f, `${base}/me/permissions`, { headers: { Authorization: `Bearer ${long.access_token}` } }).catch(() => null);
  const scopes = Array.isArray(perms?.data) ? perms.data.filter((x: any) => x?.status === "granted").map((x: any) => String(x.permission)).join(",") : null;
  const pages = (acc.data ?? [])
    .filter((p: any) => p?.id && p?.access_token)
    .map((p: any) => ({ id: String(p.id), name: String(p.name ?? ""), token: String(p.access_token), fb_user_id: fbUserId, scopes, picture: p.picture?.data?.url ?? null, can_message: (p.tasks ?? []).includes("MESSAGING") || (p.tasks ?? []).includes("MANAGE") }));
  const pendingId = randomToken(24);
  const sealed = await encryptSecret(JSON.stringify(pages), env.TOKEN_ENC_KEY, `fb-pending:${pendingId}`);
  const now = Date.now();
  await run(env.DB, "DELETE FROM facebook_oauth_pending WHERE expires_at < ?", now);
  await run(env.DB, "INSERT INTO facebook_oauth_pending (id, user_id, tenant_id, ciphertext, iv, expires_at) VALUES (?, ?, ?, ?, ?, ?)", pendingId, userId, tenantId, sealed.ciphertext, sealed.iv, now + 15 * 60_000);
  return { pendingId, pages: pages.map(({ token: _t, scopes: _s, fb_user_id: _u, ...p }: any) => p) };
}

async function readPending(env: Env, pendingId: string, tenantId: number): Promise<Array<FbPageChoice & { token: string; fb_user_id?: string | null; scopes?: string | null }> | null> {
  const row = await first<{ ciphertext: string; iv: string }>(env.DB, "SELECT ciphertext, iv FROM facebook_oauth_pending WHERE id = ? AND tenant_id = ? AND expires_at > ?", pendingId, tenantId, Date.now());
  if (!row) return null;
  return JSON.parse(await decryptSecret(row.ciphertext, row.iv, env.TOKEN_ENC_KEY, `fb-pending:${pendingId}`));
}

export async function pendingPages(env: Env, pendingId: string, tenantId: number): Promise<FbPageChoice[] | null> {
  const p = await readPending(env, pendingId, tenantId);
  return p ? p.map(({ token: _t, scopes: _s, fb_user_id: _u, ...x }) => x) : null;
}

export class FbConnectError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Connect the chosen page to this subscription (one page per subscription; a page belongs to one customer). */
export async function choosePage(env: Env, pendingId: string, tenantId: number, pageId: string, f: Fetch = (i, init) => fetch(i, init)): Promise<{ page_id: string; name: string; webhook_status: string }> {
  const pages = await readPending(env, pendingId, tenantId);
  if (!pages) throw new FbConnectError("expired", "انتهت مهلة اختيار الصفحة — ابدأ الربط من جديد");
  const page = pages.find((p) => p.id === pageId);
  if (!page) throw new FbConnectError("not_found", "الصفحة غير موجودة في حسابك");
  const other = await first<{ tenant_id: number }>(env.DB, "SELECT tenant_id FROM facebook_pages WHERE page_id = ? AND status != 'disconnected'", pageId);
  if (other && other.tenant_id !== tenantId) throw new FbConnectError("owned_by_other_customer", "هذه الصفحة مربوطة بحساب عميل آخر");
  const mine = await first<{ page_id: string }>(env.DB, "SELECT page_id FROM facebook_pages WHERE tenant_id = ? AND status != 'disconnected' AND page_id != ?", tenantId, pageId);
  const refusal = await linkRefusal(env, tenantId, "facebook", pageId, page.name || null);
  if (refusal) throw new FbConnectError("locked", refusal);
  if (mine) await disconnectPage(env, tenantId, f); // allowed to switch: the new page replaces the old one
  await retireLink(env, tenantId, "facebook", pageId);
  const sealed = await encryptSecret(page.token, env.TOKEN_ENC_KEY, pageAad(pageId));
  // Ask Meta to send this page's comments and messages to us.
  let webhook = "subscribed";
  try {
    await getJson(f, `${graph(env)}/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=${FB_WEBHOOK_FIELDS.join(",")}`, { method: "POST", headers: { Authorization: `Bearer ${page.token}` } });
  } catch {
    webhook = "failed";
  }
  const now = Date.now();
  await run(
    env.DB,
    `INSERT INTO facebook_pages (tenant_id, page_id, name, picture_url, token_ciphertext, token_iv, status, webhook_status, connected_at, updated_at, fb_user_id, scopes)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
     ON CONFLICT(page_id) DO UPDATE SET tenant_id = excluded.tenant_id, name = excluded.name, picture_url = excluded.picture_url, token_ciphertext = excluded.token_ciphertext,
       token_iv = excluded.token_iv, status = 'active', webhook_status = excluded.webhook_status, connected_at = COALESCE(facebook_pages.connected_at, excluded.connected_at), updated_at = excluded.updated_at,
       fb_user_id = COALESCE(excluded.fb_user_id, facebook_pages.fb_user_id), scopes = excluded.scopes`,
    tenantId, pageId, page.name, page.picture, sealed.ciphertext, sealed.iv, webhook, now, now, page.fb_user_id ?? null, page.scopes ?? null,
  );
  await bindLink(env, tenantId, "facebook", pageId, page.name || null);
  await run(env.DB, "DELETE FROM facebook_oauth_pending WHERE id = ?", pendingId);
  return { page_id: pageId, name: page.name, webhook_status: webhook };
}

export async function pageToken(env: Env, pageId: string): Promise<string | null> {
  const row = await first<{ token_ciphertext: string | null; token_iv: string | null }>(env.DB, "SELECT token_ciphertext, token_iv FROM facebook_pages WHERE page_id = ? AND status = 'active'", pageId);
  if (!row?.token_ciphertext || !row.token_iv) return null;
  try {
    return await decryptSecret(row.token_ciphertext, row.token_iv, env.TOKEN_ENC_KEY, pageAad(pageId));
  } catch {
    return null;
  }
}

/** The customer's page (no token), or null. */
export async function tenantPage(db: D1Database, tenantId: number) {
  return first<{ page_id: string; name: string | null; picture_url: string | null; status: string; webhook_status: string; connected_at: number | null; last_webhook_at: number | null }>(
    db,
    "SELECT page_id, name, picture_url, status, webhook_status, connected_at, last_webhook_at FROM facebook_pages WHERE tenant_id = ? AND status != 'disconnected' ORDER BY updated_at DESC LIMIT 1",
    tenantId,
  );
}

export async function disconnectPage(env: Env, tenantId: number, f: Fetch = (i, init) => fetch(i, init)): Promise<boolean> {
  const p = await tenantPage(env.DB, tenantId);
  if (!p) return false;
  const token = await pageToken(env, p.page_id);
  if (token) await f(`${graph(env)}/${encodeURIComponent(p.page_id)}/subscribed_apps`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  await run(env.DB, "UPDATE facebook_pages SET status = 'disconnected', token_ciphertext = NULL, token_iv = NULL, webhook_status = 'unknown', updated_at = ? WHERE page_id = ?", Date.now(), p.page_id);
  return true;
}

/** Page webhook body → stored entries for connected pages only (unknown pages are ignored). */
export async function storeFacebookEvents(db: D1Database, body: any, now = Date.now()): Promise<number> {
  if (body?.object !== "page" || !Array.isArray(body.entry)) return 0;
  const ids = [...new Set(body.entry.map((e: any) => String(e?.id ?? "")).filter(Boolean))] as string[];
  if (!ids.length) return 0;
  const known = new Set((await all<{ page_id: string }>(db, `SELECT page_id FROM facebook_pages WHERE status = 'active' AND page_id IN (${ids.map(() => "?").join(",")})`, ...ids)).map((r) => r.page_id));
  let n = 0;
  for (const e of body.entry) {
    const pid = String(e?.id ?? "");
    if (!known.has(pid)) continue;
    for (const ch of e.changes ?? []) {
      await run(db, "INSERT INTO facebook_events (page_id, kind, payload, received_at) VALUES (?, ?, ?, ?)", pid, ch?.field === "feed" ? "feed" : "other", JSON.stringify(ch).slice(0, 20_000), now);
      n++;
    }
    for (const m of e.messaging ?? []) {
      await run(db, "INSERT INTO facebook_events (page_id, kind, payload, received_at) VALUES (?, 'messaging', ?, ?)", pid, JSON.stringify(m).slice(0, 20_000), now);
      n++;
    }
    await run(db, "UPDATE facebook_pages SET last_webhook_at = ? WHERE page_id = ?", now, pid);
  }
  return n;
}

/**
 * Meta «Deauthorize» / «Data deletion» for Facebook Login: the person (app-scoped id) removed the app. Their Pages are
 * disconnected (token removed, webhooks stop). With `purge`, the Pages' Messenger conversations, stored events and reply
 * log are deleted too. Returns the tenants touched.
 */
export async function forgetFacebookUser(db: D1Database, fbUserId: string, purge: boolean, now = Date.now()): Promise<number[]> {
  const pages = await all<{ page_id: string; tenant_id: number }>(db, "SELECT page_id, tenant_id FROM facebook_pages WHERE fb_user_id = ?", fbUserId);
  for (const p of pages) {
    await run(db, "UPDATE facebook_pages SET status = 'disconnected', token_ciphertext = NULL, token_iv = NULL, webhook_status = 'unknown', updated_at = ? WHERE page_id = ?", now, p.page_id);
    if (purge) {
      await db.batch([
        db.prepare("DELETE FROM fb_messages WHERE participant_id IN (SELECT id FROM fb_participants WHERE page_id = ?)").bind(p.page_id),
        db.prepare("DELETE FROM fb_participants WHERE page_id = ?").bind(p.page_id),
        db.prepare("DELETE FROM facebook_events WHERE page_id = ?").bind(p.page_id),
        db.prepare("DELETE FROM facebook_replies WHERE page_id = ?").bind(p.page_id),
        db.prepare("UPDATE facebook_pages SET name = NULL, picture_url = NULL, fb_user_id = NULL WHERE page_id = ?").bind(p.page_id),
      ]);
    }
  }
  return [...new Set(pages.map((p) => p.tenant_id))];
}
