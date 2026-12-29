import type { Env } from "../env";
import { audit, first, OWNER_TENANT, run } from "../lib/db";
import { notify } from "./notify";

export type LinkPlatform = "facebook" | "whatsapp";
const P = {
  facebook: { col: "fb", one: "صفحة فيسبوك", icon: "🔐", cur: "صفحته الحالية", mine: "صفحتك الحالية", table: "facebook_pages", id: "page_id", events: "facebook_events", people: "fb_participants" },
  whatsapp: { col: "wa", one: "رقم واتساب", icon: "🔐", cur: "رقمه الحالي", mine: "رقمك الحالي", table: "whatsapp_accounts", id: "phone_number_id", events: "whatsapp_events", people: "wa_participants" },
} as const;

/**
 * One Page and one number per subscription: null when this one may be connected (the first, the same one again, the
 * owner's workspace, or with the owner's pass), else the reason to show. A refusal is kept as a request for the owner.
 */
export async function linkRefusal(env: Env, tenantId: number, platform: LinkPlatform, id: string, name: string | null): Promise<string | null> {
  const p = P[platform];
  const t = await first<{ is_owner: number; name: string; bound: string | null; bound_name: string | null; allowed: number; request: string | null }>(
    env.DB,
    `SELECT is_owner, name, ${p.col}_bound_id AS bound, ${p.col}_bound_name AS bound_name, ${p.col}_change_allowed AS allowed, ${p.col}_change_request AS request FROM tenants WHERE id = ?`,
    tenantId,
  );
  if (!t || t.is_owner || !t.bound || t.bound === id || t.allowed) return null;
  const now = Date.now();
  // Asking again for the same one does not ring the owner twice.
  const same = t.request && JSON.parse(t.request).id === id;
  await run(env.DB, `UPDATE tenants SET ${p.col}_change_request = ?, updated_at = ? WHERE id = ?`, JSON.stringify({ id, name, at: now }), now, tenantId);
  await audit(env.DB, tenantId, "system", `${platform}.connect_refused`, id, { reason: "locked_to_other", bound: t.bound });
  if (!same)
    await notify(env, OWNER_TENANT, "system", `${p.icon} طلب تغيير ${p.one}\n${t.name} يبغى يربط ${name ? `«${name}»` : `${p.one} ثاني`} بدل ${t.bound_name ? `«${t.bound_name}»` : p.cur}. وافق أو ارفض من «العملاء».`, undefined, { link: "/owner?tab=customers" });
  return `اشتراكك مربوط بـ${t.bound_name ? `«${t.bound_name}»` : p.mine}. تغيير ${p.one} يحتاج موافقة الإدارة — أرسلنا طلبك، وبنبلغك أول ما يتوافق عليه.`;
}

/** After a connection: the subscription stays on it, and an approval is used up. */
export async function bindLink(env: Env, tenantId: number, platform: LinkPlatform, id: string, name: string | null): Promise<void> {
  const { col } = P[platform];
  // Reconnecting the current one keeps an unused pass.
  await run(
    env.DB,
    `UPDATE tenants SET ${col}_change_allowed = CASE WHEN ${col}_bound_id = ? THEN ${col}_change_allowed ELSE 0 END, ${col}_change_request = NULL, ${col}_bound_id = ?, ${col}_bound_name = COALESCE(?, ${col}_bound_name) WHERE id = ? AND is_owner = 0`,
    id, id, name, tenantId,
  );
}

/**
 * A Page or number its former customer disconnected moves here: their row, events and conversations keep their history
 * under a retired id, so neither side sees the other's data.
 */
export async function retireLink(env: Env, tenantId: number, platform: LinkPlatform, id: string): Promise<void> {
  const p = P[platform];
  const old = await first<{ id: number; tenant_id: number }>(env.DB, `SELECT id, tenant_id FROM ${p.table} WHERE ${p.id} = ? AND tenant_id != ? AND status = 'disconnected'`, id, tenantId);
  if (!old) return;
  const retired = `moved:${old.id}:${id}`;
  await env.DB.batch([
    ...[p.events, p.people].map((t) => env.DB.prepare(`UPDATE ${t} SET ${p.id} = ? WHERE ${p.id} = ?`).bind(retired, id)),
    env.DB.prepare(`UPDATE ${p.table} SET ${p.id} = ? WHERE id = ? AND status = 'disconnected'`).bind(retired, old.id),
  ]);
  await audit(env.DB, OWNER_TENANT, "system", `${platform}.moved`, id, { from: old.tenant_id, to: tenantId });
}
