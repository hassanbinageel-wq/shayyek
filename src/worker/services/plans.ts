import { all, first, getSetting, OWNER_TENANT, run } from "../lib/db";
import { sha256Hex } from "../lib/crypto";
import { CODE_ALPHABET, normalizeCode, OWNER_LIMITS, type PlanLimits } from "../../shared/plans";

export interface PlanRow {
  id: string;
  name: string;
  price_label: string | null;
  price_amount: number | null;
  price_before: number | null;
  price_currency: string;
  price_period: string;
  card_price_halalas: number | null;
  description: string | null;
  sort: number;
  limits: PlanLimits;
  active: number;
  /** Subscribed to without paying. */
  free: number;
}

export interface Entitlement {
  owner: boolean;
  /** The subscription is valid now (the owner always is). */
  active: boolean;
  plan: { id: string; name: string } | null;
  limits: PlanLimits;
  expires_at: number | null;
  /** Why it is not active: no_plan | expired | suspended. */
  reason?: string;
  /** Messages bought (or given) for the current cycle, already included in limits.monthly_messages. */
  extra_messages?: number;
}

/** Limits of an expired / missing plan: nothing runs. */
const NONE: PlanLimits = {
  active_campaigns: 0,
  monthly_messages: 0,
  events: [],
  public_reply: false,
  link_tracking: false,
  inbox_manual: false,
  telegram: false,
  recover: false,
  csv_export: false,
  draws_per_month: 0,
  draw_video: false,
  cards: false,
  simulator: false,
  campaign_stats: false,
  undo: false,
  scheduling: false,
  store: false,
  utm: false,
  staff: 0,
  dm_menu: false,
  facebook: false,
};

export function parseLimits(raw: string): PlanLimits {
  try {
    const l = { ...NONE, ...(JSON.parse(raw) as Partial<PlanLimits>) };
    // «عجلة الحظ» came with the draws; a plan saved before it had its own switch keeps it as it was.
    if (typeof l.wheel !== "boolean") l.wheel = l.draws_per_month !== 0;
    return l;
  } catch {
    return { ...NONE };
  }
}

export async function listPlans(db: D1Database): Promise<PlanRow[]> {
  const rows = await all<any>(db, "SELECT * FROM plans ORDER BY sort, id");
  return rows.map((r) => ({ ...r, limits: parseLimits(r.limits) }));
}

export async function getEntitlement(db: D1Database, tenantId: number, now = Date.now()): Promise<Entitlement> {
  const t = await first<{ is_owner: number; status: string; plan_id: string | null; plan_expires_at: number | null; plan_started_at: number | null; created_at: number }>(
    db,
    "SELECT is_owner, status, plan_id, plan_expires_at, plan_started_at, created_at FROM tenants WHERE id = ?",
    tenantId,
  );
  if (!t) return { owner: false, active: false, plan: null, limits: NONE, expires_at: null, reason: "no_plan" };
  if (t.is_owner || tenantId === OWNER_TENANT) return { owner: true, active: true, plan: null, limits: OWNER_LIMITS, expires_at: null };
  const plan = t.plan_id ? await first<{ id: string; name: string; limits: string }>(db, "SELECT id, name, limits FROM plans WHERE id = ?", t.plan_id) : null;
  const base = { owner: false, plan: plan ? { id: plan.id, name: plan.name } : null, expires_at: t.plan_expires_at };
  if (t.status !== "active") return { ...base, active: false, limits: NONE, reason: "suspended" };
  if (!plan) return { ...base, active: false, limits: NONE, reason: "no_plan" };
  if (!t.plan_expires_at || t.plan_expires_at <= now) return { ...base, active: false, limits: NONE, reason: "expired" };
  const limits = parseLimits(plan.limits);
  // Top-up messages of this cycle raise the cycle's limit (used after the plan's own, since one counter counts both).
  if (limits.monthly_messages === null) return { ...base, active: true, limits };
  const extra = await cycleCredits(db, tenantId, cycleOf(t.plan_started_at ?? t.created_at, t.plan_expires_at, now).key);
  return { ...base, active: true, limits: { ...limits, monthly_messages: Math.max(0, limits.monthly_messages + extra) }, extra_messages: extra };
}

/** Messages added to one usage cycle of a customer (top-ups bought or given by the owner). */
export async function cycleCredits(db: D1Database, tenantId: number, cycleKey: string): Promise<number> {
  const r = await first<{ n: number | null }>(db, "SELECT SUM(messages) AS n FROM message_credits WHERE tenant_id = ? AND cycle_key = ?", tenantId, cycleKey);
  return r?.n ?? 0;
}

export const monthKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 7);

/** Length of a usage cycle: the plan's monthly limits renew every 30 days of the subscription. */
export const CYCLE_MS = 30 * 86_400_000;

export interface UsageCycle {
  /** Key of the counter row (usage_counters.month). */
  key: string;
  start: number;
  end: number;
  /** When the counter starts again; null when the subscription ends first (it starts again with the renewal). */
  resets_at: number | null;
}

/**
 * The customer's current usage cycle: 30-day periods counted from the day the subscription started (renewing early
 * keeps the same start, so the counter is not reset early; a new subscription after expiry starts a new cycle).
 */
export async function usageCycle(db: D1Database, tenantId: number, now = Date.now()): Promise<UsageCycle> {
  const t = await first<{ plan_started_at: number | null; plan_expires_at: number | null; created_at: number }>(db, "SELECT plan_started_at, plan_expires_at, created_at FROM tenants WHERE id = ?", tenantId);
  return cycleOf(t?.plan_started_at ?? t?.created_at ?? 0, t?.plan_expires_at ?? null, now);
}
export function cycleOf(anchor: number, expiresAt: number | null, now = Date.now()): UsageCycle {
  const n = Math.max(0, Math.floor((now - anchor) / CYCLE_MS));
  const start = anchor + n * CYCLE_MS;
  const end = start + CYCLE_MS;
  return { key: `c${anchor}-${n}`, start, end, resets_at: expiresAt && end < expiresAt ? end : null };
}

/** Messages sent in the current cycle. */
export async function monthlyMessages(db: D1Database, tenantId: number, now = Date.now()): Promise<number> {
  const cy = await usageCycle(db, tenantId, now);
  return (await first<{ messages: number }>(db, "SELECT messages FROM usage_counters WHERE tenant_id = ? AND month = ?", tenantId, cy.key))?.messages ?? 0;
}

/** One message (DM, private or public reply) accepted by Meta for a customer. */
export async function countMessage(db: D1Database, tenantId: number, now = Date.now()): Promise<void> {
  const cy = await usageCycle(db, tenantId, now);
  await run(
    db,
    "INSERT INTO usage_counters (tenant_id, month, messages) VALUES (?, ?, 1) ON CONFLICT(tenant_id, month) DO UPDATE SET messages = messages + 1",
    tenantId,
    cy.key,
  );
}

/** Draws created in the current cycle. */
export async function drawsThisMonth(db: D1Database, tenantId: number, now = Date.now()): Promise<number> {
  const cy = await usageCycle(db, tenantId, now);
  return (await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM draws WHERE tenant_id = ? AND created_at >= ? AND created_at < ?", tenantId, cy.start, cy.end))?.n ?? 0;
}

/** A new activation code, e.g. 7KQ2-M9XA-TR4D (shown once; only its hash is stored). Old HSN-… codes still work. */
export function newCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const s = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

export const codeHash = (code: string) => sha256Hex(`hsn-code:${normalizeCode(code)}`);

export class RedeemError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/**
 * Redeems a code for a customer: the plan becomes the code's plan, and the time is added after the current
 * expiry when it is still valid (renewing early never loses days). One use per code, enforced atomically.
 */
export async function redeemCode(db: D1Database, tenantId: number, raw: string, now = Date.now()): Promise<{ plan_id: string; expires_at: number }> {
  const norm = normalizeCode(raw);
  if (norm.length !== 12) throw new RedeemError("invalid_code", "الكود غير صحيح — تأكد من كتابته كما وصلك");
  const hash = await codeHash(norm);
  const code = await first<{ id: number; plan_id: string; days: number; used_at: number | null; revoked_at: number | null }>(
    db,
    "SELECT id, plan_id, days, used_at, revoked_at FROM activation_codes WHERE code_hash = ?",
    hash,
  );
  if (!code) throw new RedeemError("invalid_code", "الكود غير صحيح — تأكد من كتابته كما وصلك");
  if (code.revoked_at) throw new RedeemError("revoked", "هذا الكود أُلغي — تواصل مع إدارة الخدمة");
  if (code.used_at) throw new RedeemError("used", "هذا الكود مستخدم مسبقًا");
  // No moving down to a lower plan while the current one is still active.
  const cur = await first<{ sort: number }>(db, "SELECT p.sort FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = ? AND t.plan_expires_at > ?", tenantId, now);
  const next = await first<{ sort: number }>(db, "SELECT sort FROM plans WHERE id = ?", code.plan_id);
  if (cur && next && next.sort < cur.sort) throw new RedeemError("downgrade", "هذا الكود لباقة أقل من باقتك — تقدر تستخدمه بعد ما ينتهي اشتراكك الحالي");
  // Claim it atomically (two simultaneous redemptions cannot both succeed).
  const claimed = await run(
    db,
    `UPDATE activation_codes SET used_at = ?, used_by_tenant = ?,
            used_by_name = (SELECT name FROM tenants WHERE id = ?),
            used_by_username = (SELECT username FROM admin_users WHERE tenant_id = ? ORDER BY id LIMIT 1)
      WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL`,
    now, tenantId, tenantId, tenantId, code.id,
  );
  if (!claimed.meta.changes) throw new RedeemError("used", "هذا الكود مستخدم مسبقًا");
  return extendPlan(db, tenantId, code.plan_id, code.days, now);
}

/** Days a paid period buys (a one-time price has no fixed period, so it cannot be paid by card). */
export const PERIOD_DAYS: Record<string, number> = { month: 30, quarter: 90, year: 365 };

/**
 * Puts a customer on a plan for `days` more days: added after the current expiry when it is still valid
 * (renewing early never loses days), otherwise from now.
 */
export async function extendPlan(db: D1Database, tenantId: number, planId: string, days: number, now = Date.now()): Promise<{ plan_id: string; expires_at: number }> {
  const t = await first<{ plan_id: string | null; plan_expires_at: number | null; plan_started_at: number | null; free: number | null }>(
    db,
    "SELECT t.plan_id, t.plan_expires_at, t.plan_started_at, p.free FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id WHERE t.id = ?",
    tenantId,
  );
  // Leaving the free plan for another one starts a fresh period (free days are not carried over).
  const running = !!t?.plan_expires_at && t.plan_expires_at > now && !(t.free && t.plan_id !== planId);
  const from = running ? t!.plan_expires_at! : now;
  const expires = from + days * 86_400_000;
  const started = running ? (t!.plan_started_at ?? now) : now;
  await run(db, "UPDATE tenants SET plan_id = ?, plan_expires_at = ?, plan_started_at = ?, expiry_notice_at = NULL, updated_at = ? WHERE id = ?", planId, expires, started, now, tenantId);
  // A customer who came from a referral link: their first real subscription rewards both sides.
  const ref = await rewardReferral(db, tenantId, now).catch(() => null);
  return { plan_id: planId, expires_at: ref ? expires + ref.days * 86_400_000 : expires };
}

/**
 * Referral reward: when a customer who signed up through a referral link has their first active paid plan
 * (card, code or the owner), both get the owner's bonus (days and/or messages) on an active plan. Once per
 * referred customer; the free plan does not count. Both are told by the scheduled run (bell + push).
 */
export async function rewardReferral(db: D1Database, tenantId: number, now = Date.now()): Promise<{ referrer: number; days: number } | null> {
  const t = await first<{ referred_by: number | null; referral_rewarded_at: number | null; plan_expires_at: number | null; free: number | null }>(
    db,
    "SELECT t.referred_by, t.referral_rewarded_at, t.plan_expires_at, p.free FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id WHERE t.id = ?",
    tenantId,
  );
  if (!t?.referred_by || t.referral_rewarded_at || !t.plan_expires_at || t.plan_expires_at <= now || t.free) return null;
  const days = Math.max(0, await getSetting<number>(db, OWNER_TENANT, "referral_days", 7));
  const messages = Math.max(0, await getSetting<number>(db, OWNER_TENANT, "referral_messages", 0));
  if (!days && !messages) return null;
  const referrer = await first<{ plan_expires_at: number | null; status: string }>(db, "SELECT plan_expires_at, status FROM tenants WHERE id = ?", t.referred_by);
  const referrerActive = !!referrer && referrer.status === "active" && !!referrer.plan_expires_at && referrer.plan_expires_at > now;
  const claim = await run(
    db,
    "UPDATE tenants SET referral_rewarded_at = ?, referral_reward_days = ?, referral_reward_messages = ?, referral_referrer_rewarded = ? WHERE id = ? AND referral_rewarded_at IS NULL",
    now, days, messages, referrerActive ? 1 : 0, tenantId,
  );
  if (!claim.meta.changes) return null;
  const who = referrerActive ? [t.referred_by, tenantId] : [tenantId];
  if (days) await run(db, `UPDATE tenants SET plan_expires_at = plan_expires_at + ? WHERE id IN (${who.map(() => "?").join(", ")})`, days * 86_400_000, ...who);
  if (messages) {
    for (const id of who) {
      const cy = await usageCycle(db, id, now);
      await run(db, "INSERT INTO message_credits (tenant_id, cycle_key, messages, amount, source, created_by, created_at) VALUES (?, ?, ?, 0, 'referral', 'referral', ?)", id, cy.key, messages, now);
    }
  }
  return { referrer: t.referred_by, days };
}

/** Removes a customer and everything that belongs to it (irreversible). Never the owner. */
export async function deleteTenantData(db: D1Database, tenantId: number): Promise<void> {
  if (tenantId === OWNER_TENANT) throw new Error("owner tenant cannot be deleted");
  const ACC = "(SELECT id FROM instagram_accounts WHERE tenant_id = ?)";
  const IG = "(SELECT ig_user_id FROM instagram_accounts WHERE tenant_id = ?)";
  const DRAWS = "(SELECT id FROM draws WHERE tenant_id = ?)";
  const PART = `(SELECT id FROM participants WHERE account_id IN ${ACC})`;
  const t = tenantId;
  // Draw entries can be millions of rows: removed a slice at a time (after the winners that point at them) before
  // the rest goes in one batch.
  await db.batch([
    db.prepare(`DELETE FROM draw_cards WHERE winner_id IN (SELECT id FROM draw_winners WHERE draw_id IN ${DRAWS})`).bind(t),
    db.prepare(`DELETE FROM draw_winners WHERE draw_id IN ${DRAWS}`).bind(t),
  ]);
  for (;;) {
    const r = await run(db, "DELETE FROM draw_entries WHERE id IN (SELECT e.id FROM draw_entries e JOIN draws d ON d.id = e.draw_id WHERE d.tenant_id = ? LIMIT 20000)", t);
    if (!(r.meta?.changes ?? 0)) break;
  }
  await db.batch([
    // Keep who used each code (name and username) before the customer's rows disappear.
    db
      .prepare(
        `UPDATE activation_codes SET used_by_name = COALESCE(used_by_name, (SELECT name FROM tenants WHERE id = ?)),
                used_by_username = COALESCE(used_by_username, (SELECT username FROM admin_users WHERE tenant_id = ? ORDER BY id LIMIT 1))
          WHERE used_by_tenant = ?`,
      )
      .bind(t, t, t),
    db.prepare(`DELETE FROM draw_cards WHERE winner_id IN (SELECT id FROM draw_winners WHERE draw_id IN ${DRAWS})`).bind(t),
    db.prepare(`DELETE FROM draw_winners WHERE draw_id IN ${DRAWS}`).bind(t),
    db.prepare(`DELETE FROM draw_entries WHERE draw_id IN ${DRAWS}`).bind(t),
    db.prepare("DELETE FROM draws WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM card_designs WHERE tenant_id = ?").bind(t),
    db.prepare(`DELETE FROM action_attempts WHERE job_id IN (SELECT id FROM action_jobs WHERE account_id IN ${ACC})`).bind(t),
    db.prepare(`DELETE FROM action_jobs WHERE account_id IN ${ACC}`).bind(t),
    db.prepare(`DELETE FROM follow_checks WHERE participant_id IN ${PART}`).bind(t),
    db.prepare(`DELETE FROM messages WHERE participant_id IN ${PART}`).bind(t),
    db.prepare(`DELETE FROM conversation_flows WHERE account_id IN ${ACC}`).bind(t),
    db.prepare(`DELETE FROM participants WHERE account_id IN ${ACC}`).bind(t),
    db.prepare(`DELETE FROM webhook_events WHERE account_ig_id IN ${IG}`).bind(t),
    db.prepare(`DELETE FROM media_cache WHERE account_id IN ${ACC}`).bind(t),
    db.prepare("DELETE FROM wheel_codes WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM wheel_spins WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM wheels WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM campaign_keywords WHERE campaign_id IN (SELECT id FROM campaigns WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM campaign_media WHERE campaign_id IN (SELECT id FROM campaigns WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM campaigns WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM templates WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM undo_ops WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM audit_logs WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM usage_counters WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM message_credits WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM offer_events WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM free_blocks WHERE tenant_id = ?").bind(t),
    // The free-plan claim stays with the Instagram account (signing up again does not reset it), owned by nobody.
    db.prepare("UPDATE free_claims SET tenant_id = 0 WHERE tenant_id = ?").bind(t),
    db.prepare("UPDATE free_activations SET tenant_id = 0 WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM app_settings WHERE substr(key, 1, ?) = ?").bind(`t${t}:`.length, `t${t}:`),
    db.prepare("DELETE FROM sessions WHERE user_id IN (SELECT id FROM admin_users WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM push_subscriptions WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM oauth_states WHERE user_id IN (SELECT id FROM admin_users WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM admin_users WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM instagram_accounts WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM store_oauth_states WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM saved_replies WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM restock_waitlist WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM app_notifications WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM owner_message_receipts WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM support_messages WHERE thread_id IN (SELECT id FROM support_threads WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM support_threads WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM stores WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM plan_upgrades WHERE tenant_id = ?").bind(t),
    db.prepare("UPDATE activation_codes SET used_by_tenant = NULL WHERE used_by_tenant = ?").bind(t),
    // WhatsApp and Facebook: conversations, logs, events and the connected number / page.
    db.prepare("DELETE FROM wa_messages WHERE participant_id IN (SELECT id FROM wa_participants WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM wa_participants WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM whatsapp_replies WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM whatsapp_events WHERE phone_number_id IN (SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM whatsapp_rules WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM whatsapp_signup_states WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM whatsapp_accounts WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM fb_posts WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM fb_messages WHERE participant_id IN (SELECT id FROM fb_participants WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM fb_participants WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM facebook_replies WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM facebook_events WHERE page_id IN (SELECT page_id FROM facebook_pages WHERE tenant_id = ?)").bind(t),
    db.prepare("DELETE FROM facebook_rules WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM facebook_pages WHERE tenant_id = ?").bind(t),
    db.prepare("DELETE FROM tenants WHERE id = ?").bind(t),
  ]);
}
