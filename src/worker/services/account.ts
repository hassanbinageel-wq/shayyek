import { sallaLiveStatus } from "./salla";
import type { Env } from "../env";
import { audit, first, OWNER_TENANT, run } from "../lib/db";
import { checkFreeOnConnect } from "./freeplan";
import { decryptSecret, encryptSecret } from "../lib/crypto";
import { notify } from "./notify";
import { rateLimit } from "./auth";
import { HttpMetaClient, INSTAGRAM_SCOPES, WEBHOOK_FIELDS, sanitize } from "../meta/client";
import { scopeAlertResolved } from "./scopealert";
import { optionalScopes } from "./publish";
import { DemoMetaClient } from "../meta/demo";
import type { AccountRow, EngineContext } from "../engine/context";
import { cancelJobsWhere } from "../engine/jobs";
import { smartPublicReply } from "./ai";

export const DEFAULT_API_VERSION = "v26.0";

export function metaClient(env: Env, onRequest?: () => void): HttpMetaClient {
  return new HttpMetaClient({
    apiVersion: env.META_API_VERSION || DEFAULT_API_VERSION,
    appId: env.INSTAGRAM_APP_ID,
    appSecret: env.INSTAGRAM_APP_SECRET,
    onRequest,
  });
}

export function redirectUri(env: Env): string {
  return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/oauth/instagram/callback`;
}

const aad = (igUserId: string) => `ig-token:${igUserId}`;

export async function getAccessToken(env: Env, db: D1Database, account: AccountRow): Promise<string | null> {
  if (account.is_demo) return "demo-token";
  const row = await first<{ token_ciphertext: string | null; token_iv: string | null }>(
    db,
    "SELECT token_ciphertext, token_iv FROM instagram_accounts WHERE id = ?",
    account.id,
  );
  if (!row?.token_ciphertext || !row.token_iv) return null;
  try {
    return await decryptSecret(row.token_ciphertext, row.token_iv, env.TOKEN_ENC_KEY, aad(account.ig_user_id));
  } catch {
    return null;
  }
}

export async function markNeedsReauth(db: D1Database, account: AccountRow, message: string): Promise<void> {
  if (account.is_demo) return;
  const now = Date.now();
  await run(
    db,
    "UPDATE instagram_accounts SET status = 'needs_reauth', last_error = ?, updated_at = ? WHERE id = ? AND status = 'active'",
    message.slice(0, 300),
    now,
    account.id,
  );
  await cancelJobsWhere(db, "account_id = ? AND kind != 'process_event'", now, account.id);
  await audit(db, account.tenant_id, "system", "account.needs_reauth", String(account.id), { message: message.slice(0, 200) });
}

/** Builds the engine context used by the queue runner. */
export function engineContext(env: Env, onRequest?: () => void): EngineContext {
  const real = metaClient(env, onRequest);
  const demo = new DemoMetaClient(env.DB);
  return {
    db: env.DB,
    now: () => Date.now(),
    meta: (isDemo) => (isDemo ? demo : real),
    getAccessToken: (a) => getAccessToken(env, env.DB, a),
    onAuthError: async (a, m) => {
      await markNeedsReauth(env.DB, a, m);
      if (!a.is_demo) await notify(env, a.tenant_id, "reauth", "🔌 انقطع ربط حساب إنستقرام — الردود التلقائية متوقفة. افتح التطبيق › الربط واضغط «ربط» من جديد.", onRequest);
    },
    publicBaseUrl: env.PUBLIC_BASE_URL,
    notify: (tenantId, kind, text) => notify(env, tenantId, kind, text, onRequest),
    smartReply: (tenantId, input) => smartPublicReply(env, env.DB, tenantId, input),
    liveOrderStatus: sallaLiveStatus(env),
  };
}

export interface ConnectResult {
  ok: boolean;
  error?: string;
  accountId?: number;
  /** Refused because another customer holds it: the username the person signed in with on Instagram. */
  username?: string;
}

/** True when the Instagram account is new, already belongs to this customer, or was disconnected by the customer who had it. */
export async function accountAvailableTo(db: D1Database, igUserId: string, tenantId: number): Promise<boolean> {
  const existing = await first<{ tenant_id: number; status: string }>(db, "SELECT tenant_id, status FROM instagram_accounts WHERE ig_user_id = ?", igUserId);
  return !existing || existing.tenant_id === tenantId || existing.status === "disconnected";
}

/**
 * An account another customer disconnected is free for whoever signs in to it on Instagram. The former customer's row
 * and events keep their history under a retired id («moved:<row>:<id>»), so the new customer starts empty and neither
 * sees the other's data.
 */
async function retireFormerLink(db: D1Database, igUserId: string, tenantId: number, now: number): Promise<void> {
  const old = await first<{ id: number; tenant_id: number }>(db, "SELECT id, tenant_id FROM instagram_accounts WHERE ig_user_id = ? AND tenant_id != ? AND status = 'disconnected'", igUserId, tenantId);
  if (!old) return;
  const retired = `moved:${old.id}:${igUserId}`;
  await db.batch([
    db.prepare("UPDATE webhook_events SET account_ig_id = ? WHERE account_ig_id = ?").bind(retired, igUserId),
    db.prepare("UPDATE instagram_accounts SET ig_user_id = ?, app_scoped_id = NULL, updated_at = ? WHERE id = ? AND status = 'disconnected'").bind(retired, now, old.id),
  ]);
  await audit(db, OWNER_TENANT, "system", "account.moved", igUserId, { from: old.tenant_id, to: tenantId });
}

/** Tells the owner who still holds an account another customer tried to connect (once a day per account). */
async function tellOwnerHeld(env: Env, igUserId: string, username: string | null | undefined, tenantId: number): Promise<void> {
  if (!(await rateLimit(env.DB, `ig_held:${igUserId}`, 1, 86_400_000))) return;
  const who = await first<{ holder: string; asker: string }>(
    env.DB,
    "SELECT h.name AS holder, (SELECT name FROM tenants WHERE id = ?) AS asker FROM instagram_accounts a JOIN tenants h ON h.id = a.tenant_id WHERE a.ig_user_id = ?",
    tenantId,
    igUserId,
  );
  if (!who) return;
  await notify(env, OWNER_TENANT, "system", `🔗 «${who.asker}» حاول يربط ${username ? `@${username}` : "حساب إنستقرام"}\nالحساب مربوط الحين عند «${who.holder}». إذا كان لنفس الشخص: افصله من هناك ثم يعيد الربط.`, undefined, { link: "/owner?tab=customers" });
}

/** Names the account (the one this person just signed in to, never who holds it), so they see which one they were in. */
const heldElsewhere = (username?: string | null): ConnectResult => ({
  ok: false,
  error: `account_owned_by_other_customer: ${username ? `حساب @${username}` : "هذا الحساب"} مربوط الحين بحساب ثاني في شيّك.`,
  username: username ?? undefined,
});

/** Completes Instagram Login: code → short-lived token → long-lived token → profile → encrypted storage → webhook subscription. */
export async function completeOAuth(env: Env, code: string, tenantId: number): Promise<ConnectResult> {
  const meta = metaClient(env);
  const short = await meta.exchangeCode(code, redirectUri(env));
  if (!short.ok) return { ok: false, error: `code_exchange: ${short.error.message}` };
  const long = await meta.exchangeLongLived(short.data.access_token);
  if (!long.ok) return { ok: false, error: `long_lived_exchange: ${long.error.message}` };
  const token = long.data.access_token;
  const me = await meta.getMe(token);
  if (!me.ok) return { ok: false, error: `profile: ${me.error.message}` };
  const igUserId = String(me.data.user_id ?? short.data.user_id ?? "");
  if (!igUserId) return { ok: false, error: "profile: missing user_id" };

  // An Instagram account belongs to one customer at a time: a connected one is never taken over from another tenant.
  if (!(await accountAvailableTo(env.DB, igUserId, tenantId))) {
    await audit(env.DB, tenantId, "system", "account.connect_refused", igUserId, { reason: "owned_by_other_tenant" });
    await tellOwnerHeld(env, igUserId, me.data.username, tenantId);
    return heldElsewhere(me.data.username);
  }

  // One Instagram account per subscription: switching to a different one needs the owner's approval.
  const lock = await first<{ is_owner: number; ig_bound_id: string | null; ig_bound_username: string | null; ig_change_allowed: number; name: string }>(
    env.DB,
    "SELECT is_owner, ig_bound_id, ig_bound_username, ig_change_allowed, name FROM tenants WHERE id = ?",
    tenantId,
  );
  if (lock && !lock.is_owner && lock.ig_bound_id && lock.ig_bound_id !== igUserId && !lock.ig_change_allowed) {
    const at = Date.now();
    await run(
      env.DB,
      "UPDATE tenants SET ig_change_request = ?, updated_at = ? WHERE id = ?",
      JSON.stringify({ ig_user_id: igUserId, username: me.data.username ?? null, at }),
      at,
      tenantId,
    );
    await audit(env.DB, tenantId, "system", "account.connect_refused", igUserId, { reason: "locked_to_other_account", bound: lock.ig_bound_id });
    const nu = me.data.username ? `@${me.data.username}` : "حساب جديد";
    const ou = lock.ig_bound_username ? `@${lock.ig_bound_username}` : "حسابه الحالي";
    await notify(env, OWNER_TENANT, "system", `🔐 طلب تغيير حساب إنستقرام\n${lock.name} يبغى يربط ${nu} بدل ${ou}. وافق أو ارفض من «العملاء».`, undefined, { link: "/owner?tab=customers" });
    return {
      ok: false,
      error: `account_locked: اشتراكك مربوط بحساب ${ou}. تغيير حساب إنستقرام يحتاج موافقة الإدارة — أرسلنا طلبك، وبنبلغك أول ما يتوافق عليه.`,
    };
  }

  const now = Date.now();
  const enc = await encryptSecret(token, env.TOKEN_ENC_KEY, aad(igUserId));
  // Meta normally returns the granted permissions; without them, assume what was requested.
  const scopes = short.data.permissions?.length
    ? short.data.permissions
    : [...INSTAGRAM_SCOPES, ...(await optionalScopes(env.DB, tenantId))];
  const expiresAt = long.data.expires_in ? now + long.data.expires_in * 1000 : null;

  await retireFormerLink(env.DB, igUserId, tenantId, now);
  // One account per customer: a newly connected account replaces the customer's previous (non-demo) one.
  await run(
    env.DB,
    "UPDATE instagram_accounts SET status = 'disconnected', token_ciphertext = NULL, token_iv = NULL, disconnected_at = ?, updated_at = ? WHERE tenant_id = ? AND is_demo = 0 AND ig_user_id != ? AND status != 'disconnected'",
    now,
    now,
    tenantId,
    igUserId,
  );
  // Told before about missing permissions? (each new connection starts the check over)
  const prevAlert = (await first<{ scope_alert_at: number | null }>(env.DB, "SELECT scope_alert_at FROM instagram_accounts WHERE ig_user_id = ? AND tenant_id = ?", igUserId, tenantId))?.scope_alert_at ?? null;
  await run(
    env.DB,
    `INSERT INTO instagram_accounts
       (tenant_id, ig_user_id, app_scoped_id, username, name, profile_picture_url, account_type, is_demo, token_ciphertext, token_iv, token_key_version,
        token_expires_at, token_refreshed_at, scopes, status, api_version, connected_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?, ?, 'active', ?, ?, ?, ?)
     ON CONFLICT(ig_user_id) DO UPDATE SET
       app_scoped_id = excluded.app_scoped_id, username = excluded.username, name = excluded.name,
       profile_picture_url = excluded.profile_picture_url, account_type = excluded.account_type,
       token_ciphertext = excluded.token_ciphertext, token_iv = excluded.token_iv, token_key_version = 1,
       token_expires_at = excluded.token_expires_at, token_refreshed_at = excluded.token_refreshed_at,
       scopes = excluded.scopes, status = 'active', last_error = NULL, api_version = excluded.api_version,
       connected_at = excluded.connected_at, disconnected_at = NULL, scope_alert_at = NULL, updated_at = excluded.updated_at
     WHERE instagram_accounts.tenant_id = excluded.tenant_id`,
    tenantId,
    igUserId,
    me.data.id ?? null,
    me.data.username ?? null,
    me.data.name ?? null,
    me.data.profile_picture_url ?? null,
    me.data.account_type ?? null,
    enc.ciphertext,
    enc.iv,
    expiresAt,
    now,
    JSON.stringify(scopes),
    env.META_API_VERSION || DEFAULT_API_VERSION,
    now,
    now,
    now,
  );
  const acc = await first<AccountRow>(env.DB, "SELECT * FROM instagram_accounts WHERE ig_user_id = ? AND tenant_id = ?", igUserId, tenantId);
  if (!acc) return heldElsewhere(me.data.username);
  // The subscription is now bound to this account; an approval is used up by the switch.
  await run(
    env.DB,
    "UPDATE tenants SET ig_bound_id = ?, ig_bound_username = ?, ig_change_allowed = 0, ig_change_request = NULL WHERE id = ? AND is_owner = 0",
    igUserId,
    me.data.username ?? null,
    tenantId,
  );
  await subscribeWebhooks(env, acc.id, token);
  await scopeAlertResolved(env, tenantId, prevAlert, scopes, me.data.username ?? null).catch((e) => console.error("scope alert", sanitize(String(e))));
  await audit(env.DB, tenantId, "admin", "account.connected", igUserId, { username: me.data.username, scopes });
  await checkFreeOnConnect(env, tenantId, igUserId, me.data.username ?? null, now);
  return { ok: true, accountId: acc.id };
}

export async function subscribeWebhooks(env: Env, accountId: number, token?: string): Promise<{ ok: boolean; error?: string }> {
  const acc = await first<AccountRow>(env.DB, "SELECT * FROM instagram_accounts WHERE id = ?", accountId);
  if (!acc) return { ok: false, error: "no account" };
  const t = token ?? (await getAccessToken(env, env.DB, acc));
  if (!t) return { ok: false, error: "no token" };
  const meta = metaClient(env);
  const r = await meta.subscribeWebhooks(t, WEBHOOK_FIELDS);
  const now = Date.now();
  if (r.ok) {
    await run(env.DB, "UPDATE instagram_accounts SET webhook_status = 'subscribed', webhook_fields = ?, updated_at = ? WHERE id = ?", JSON.stringify(WEBHOOK_FIELDS), now, accountId);
    return { ok: true };
  }
  await run(env.DB, "UPDATE instagram_accounts SET webhook_status = 'failed', last_error = ?, updated_at = ? WHERE id = ?", `webhook subscribe: ${r.error.message}`, now, accountId);
  return { ok: false, error: r.error.message };
}

/**
 * Daily: asks Meta which webhook fields each live account is subscribed to and re-subscribes when any is missing,
 * so comments and messages keep arriving without the customer doing anything. Tells the customer only when
 * the automatic fix fails. An auth error is left to the token refresh / re-connect path.
 */
export async function ensureWebhookSubscriptions(env: Env, slice?: number): Promise<{ checked: number; fixed: number; failed: number }> {
  const rows = await env.DB.prepare(
    `SELECT * FROM instagram_accounts WHERE is_demo = 0 AND status = 'active' AND token_ciphertext IS NOT NULL${slice === undefined ? "" : " AND tenant_id % 60 = ?"}`,
  )
    .bind(...(slice === undefined ? [] : [slice]))
    .all<AccountRow & { webhook_status: string | null }>();
  const meta = metaClient(env);
  const out = { checked: 0, fixed: 0, failed: 0 };
  for (const acc of rows.results ?? []) {
    const token = await getAccessToken(env, env.DB, acc);
    if (!token) continue;
    const subs = await meta.getSubscriptions(token);
    if (!subs.ok) continue;
    out.checked++;
    const fields = subs.data.data?.[0]?.subscribed_fields ?? [];
    if (WEBHOOK_FIELDS.every((f) => fields.includes(f))) {
      if (acc.webhook_status !== "subscribed") await run(env.DB, "UPDATE instagram_accounts SET webhook_status = 'subscribed', updated_at = ? WHERE id = ?", Date.now(), acc.id);
      continue;
    }
    const r = await subscribeWebhooks(env, acc.id, token);
    if (r.ok) {
      out.fixed++;
      await audit(env.DB, acc.tenant_id, "system", "webhook_resubscribed", `instagram_account:${acc.id}`, { missing: WEBHOOK_FIELDS.filter((f) => !fields.includes(f)) }).catch(() => undefined);
    } else {
      out.failed++;
      const who = acc.username ? `@${acc.username}` : "حسابك";
      await notify(env, acc.tenant_id, "reauth", `⚠️ استقبال التعليقات والرسائل متوقف لـ ${who}\nحاولنا نرجّعه تلقائيًا وما نجح — افتح «الربط» وأعد ربط الحساب.`);
    }
  }
  return out;
}

/**
 * Re-reads the connected account's profile (username, name, picture). Instagram profile-picture URLs are signed
 * CDN links that expire, so the stored one is refreshed daily and whenever the app sees it broken.
 */
export async function refreshAccountProfiles(env: Env, tenantId?: number, slice?: number): Promise<number> {
  const rows = await env.DB.prepare(
    `SELECT * FROM instagram_accounts WHERE is_demo = 0 AND status = 'active' AND token_ciphertext IS NOT NULL${tenantId ? " AND tenant_id = ?" : ""}${slice === undefined ? "" : " AND tenant_id % 60 = ?"}`,
  )
    .bind(...(tenantId ? [tenantId] : []), ...(slice === undefined ? [] : [slice]))
    .all<AccountRow>();
  let n = 0;
  for (const acc of rows.results ?? []) {
    const token = await getAccessToken(env, env.DB, acc);
    if (!token) continue;
    const me = await metaClient(env).getMe(token);
    if (!me.ok) continue;
    await run(
      env.DB,
      "UPDATE instagram_accounts SET username = COALESCE(?, username), name = COALESCE(?, name), profile_picture_url = ?, updated_at = ? WHERE id = ?",
      me.data.username ?? null,
      me.data.name ?? null,
      me.data.profile_picture_url ?? null,
      Date.now(),
      acc.id,
    );
    n++;
  }
  return n;
}

/** Refreshes long-lived tokens that expire within 15 days (tokens must be ≥ 24h old to refresh). */
/** `slice` (0–59): only the customers of that minute (the daily work is spread over an hour). */
export async function refreshExpiringTokens(env: Env, slice?: number): Promise<number> {
  const now = Date.now();
  const rows = await env.DB.prepare(
    `SELECT * FROM instagram_accounts WHERE is_demo = 0 AND status = 'active' AND token_ciphertext IS NOT NULL
       AND (token_expires_at IS NULL OR token_expires_at < ?) AND (token_refreshed_at IS NULL OR token_refreshed_at < ?)${slice === undefined ? "" : " AND tenant_id % 60 = ?"}`,
  )
    .bind(now + 15 * 86_400_000, now - 86_400_000, ...(slice === undefined ? [] : [slice]))
    .all<AccountRow>();
  let n = 0;
  for (const acc of rows.results ?? []) {
    if ((await refreshToken(env, acc)).ok) n++;
  }
  return n;
}

export async function refreshToken(env: Env, acc: AccountRow): Promise<{ ok: boolean; error?: string }> {
  const token = await getAccessToken(env, env.DB, acc);
  if (!token) return { ok: false, error: "no token" };
  const r = await metaClient(env).refreshLongLived(token);
  const now = Date.now();
  if (!r.ok) {
    if (r.error.kind === "auth") await markNeedsReauth(env.DB, acc, r.error.message);
    else await run(env.DB, "UPDATE instagram_accounts SET last_error = ?, updated_at = ? WHERE id = ?", `refresh: ${r.error.message}`, now, acc.id);
    return { ok: false, error: r.error.message };
  }
  const enc = await encryptSecret(r.data.access_token, env.TOKEN_ENC_KEY, aad(acc.ig_user_id));
  await run(
    env.DB,
    "UPDATE instagram_accounts SET token_ciphertext = ?, token_iv = ?, token_expires_at = ?, token_refreshed_at = ?, last_error = NULL, updated_at = ? WHERE id = ?",
    enc.ciphertext,
    enc.iv,
    r.data.expires_in ? now + r.data.expires_in * 1000 : null,
    now,
    now,
    acc.id,
  );
  return { ok: true };
}

/**
 * Disconnects the account: stops automation, cancels pending jobs and open flows, deletes the token.
 * With purge=true also removes participants, flows, events and cached media of that account.
 */
export async function disconnectAccount(env: Env, accountId: number, opts: { purge: boolean; actor: string; skipRemote?: boolean }): Promise<void> {
  const acc = await first<AccountRow>(env.DB, "SELECT * FROM instagram_accounts WHERE id = ?", accountId);
  if (!acc) return;
  const now = Date.now();
  if (!opts.skipRemote && !acc.is_demo) {
    const token = await getAccessToken(env, env.DB, acc);
    if (token) await metaClient(env).unsubscribeWebhooks(token).catch(() => undefined);
  }
  const stmts = [
    env.DB.prepare(
      "UPDATE action_jobs SET status = 'cancelled', last_error = 'account disconnected', updated_at = ? WHERE account_id = ? AND status IN ('pending','retry_scheduled')",
    ).bind(now, accountId),
    env.DB.prepare(
      "UPDATE conversation_flows SET state = 'cancelled', state_reason = 'account_disconnected', updated_at = ? WHERE account_id = ? AND state NOT IN ('content_sent','verification_unavailable','expired','failed','cancelled')",
    ).bind(now, accountId),
    env.DB.prepare(
      "UPDATE instagram_accounts SET status = 'disconnected', token_ciphertext = NULL, token_iv = NULL, token_expires_at = NULL, webhook_status = 'not_subscribed', disconnected_at = ?, updated_at = ? WHERE id = ?",
    ).bind(now, now, accountId),
  ];
  if (opts.purge) {
    stmts.push(
      env.DB.prepare("DELETE FROM media_cache WHERE account_id = ?").bind(accountId),
      env.DB.prepare("DELETE FROM conversation_flows WHERE account_id = ?").bind(accountId),
      env.DB.prepare("DELETE FROM messages WHERE account_id = ?").bind(accountId),
      env.DB.prepare("DELETE FROM participants WHERE account_id = ?").bind(accountId),
      env.DB.prepare("UPDATE webhook_events SET text = NULL, sender_username = NULL, payload = '{}' WHERE account_ig_id = ?").bind(acc.ig_user_id),
    );
  }
  await env.DB.batch(stmts);
  await audit(env.DB, acc.tenant_id, opts.actor, "account.disconnected", acc.ig_user_id, { purge: opts.purge });
}
