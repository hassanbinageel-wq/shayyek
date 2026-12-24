import type { Env } from "../env";
import { all, first, OWNER_TENANT } from "../lib/db";
import { INSTAGRAM_SCOPES } from "../meta/client";
import { notify, sendOwnerMessage } from "./notify";

/**
 * «صلاحيات ناقصة»: an Instagram account connected without a permission the automations need (Instagram lets the
 * person switch each one off on its consent screen). 15 minutes after connecting — time to notice and reconnect —
 * the customer gets one message with the fix, and the owner is told it went. Once per connection.
 */
export const SCOPE_ALERT_DELAY_MS = 15 * 60_000;

const SCOPE_NAMES: Record<string, string> = {
  instagram_business_basic: "الوصول للحساب",
  instagram_business_manage_messages: "الرد على الرسائل",
  instagram_business_manage_comments: "الرد على التعليقات",
};

export function missingScopes(raw: string | null): string[] {
  let scopes: string[] = [];
  try {
    scopes = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  return Array.isArray(scopes) && scopes.length ? INSTAGRAM_SCOPES.filter((s) => !scopes.includes(s)) : [];
}

export async function runScopeAlerts(env: Env, now = Date.now()): Promise<number> {
  const rows = await all<{ id: number; tenant_id: number; username: string | null; scopes: string | null }>(
    env.DB,
    `SELECT id, tenant_id, username, scopes FROM instagram_accounts
      WHERE status = 'active' AND is_demo = 0 AND scope_alert_at IS NULL AND tenant_id != ? AND connected_at <= ?
      ORDER BY connected_at LIMIT 20`,
    OWNER_TENANT, now - SCOPE_ALERT_DELAY_MS,
  );
  let sent = 0;
  for (const a of rows) {
    const missing = missingScopes(a.scopes);
    // Nothing missing: marked as checked, so it is not read again until the next connection.
    const claimed = await first<{ id: number }>(env.DB, "UPDATE instagram_accounts SET scope_alert_at = ? WHERE id = ? AND scope_alert_at IS NULL RETURNING id", missing.length ? now : -1, a.id);
    if (!claimed || !missing.length || sent >= 5) continue;
    const who = a.username ? `@${a.username}` : "حسابك";
    const what = missing.map((s) => SCOPE_NAMES[s] ?? s).join(" و");
    await sendOwnerMessage(env, {
      tenantId: a.tenant_id,
      title: `⚠️ ${who} انربط بدون صلاحيات مهمة`,
      body: `حسابك انربط بشيّك بدون صلاحية: ${what}. عشان كذا الأتمتة ما تقدر ترد على عملائك.\n\nالحل يأخذ دقيقة:\n1. ادخل «الربط» واضغط «إعادة الربط».\n2. في صفحة إنستقرام تأكد إن كل الخيارات شغّالة، واضغط «السماح».\n\nأتمتاتك كلها تبقى زي ما هي.`,
      link: "/connection",
      days: 14,
    }, now);
    const name = (await first<{ name: string }>(env.DB, "SELECT name FROM tenants WHERE id = ?", a.tenant_id))?.name ?? "";
    await notify(env, OWNER_TENANT, "system", `📨 أرسلنا لـ ${name}${a.username ? ` (@${a.username})` : ""} تنبيه الصلاحيات الناقصة\nناقص: ${what}`, undefined, { link: "/owner" });
    sent++;
  }
  return sent;
}

/** On a new connection: a customer who was told about missing permissions and now granted them all — the owner hears. */
export async function scopeAlertResolved(env: Env, tenantId: number, prevAlertAt: number | null, scopesNow: string[], username: string | null): Promise<void> {
  if (!prevAlertAt || prevAlertAt < 0 || tenantId === OWNER_TENANT) return;
  if (missingScopes(JSON.stringify(scopesNow)).length) return;
  const name = (await first<{ name: string }>(env.DB, "SELECT name FROM tenants WHERE id = ?", tenantId))?.name ?? "";
  await notify(env, OWNER_TENANT, "system", `✅ ${name}${username ? ` (@${username})` : ""} أعاد الربط وصارت الصلاحيات كاملة`, undefined, { link: "/owner" });
}
