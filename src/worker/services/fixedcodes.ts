import { all, first, run } from "../lib/db";
import { normalizeCode } from "../../shared/plans";
import { codeHash, extendPlan, PERIOD_DAYS, redeemCode, RedeemError } from "./plans";
import { normCode } from "./customers";

export type FixedCode = { id: number; code: string; plan_ids: string; days: number | null; expires_at: number | null; max_uses: number | null; uses: number; active: number; note: string | null; created_at: number };

/** A usable fixed code (active, not expired, uses left) or null. */
export async function findFixedCode(db: D1Database, raw: string, now = Date.now()): Promise<FixedCode | null> {
  const c = await first<FixedCode>(db, "SELECT * FROM fixed_codes WHERE code = ?", normCode(raw));
  if (!c || !c.active || (c.expires_at && c.expires_at < now) || (c.max_uses !== null && c.uses >= c.max_uses)) return null;
  return c;
}

/** What the «كود الخصم» box shows for an activation code (fixed, or a one-person HSN code): the plans it frees. */
export async function activationLookup(db: D1Database, raw: string, now = Date.now()): Promise<{ code: string; plans: string[] } | null> {
  const fixed = await findFixedCode(db, raw, now);
  if (fixed) return { code: fixed.code, plans: JSON.parse(fixed.plan_ids) };
  const norm = normalizeCode(raw);
  if (norm.length !== 12) return null;
  const one = await first<{ plan_id: string }>(db, "SELECT plan_id FROM activation_codes WHERE code_hash = ? AND used_at IS NULL AND revoked_at IS NULL", await codeHash(norm));
  return one ? { code: raw.trim().toUpperCase(), plans: [one.plan_id] } : null;
}

/**
 * Activates `planId` for a customer with an activation code, no payment: a fixed code (once per customer,
 * counted atomically against its limit) or a one-person HSN code. Days are added after a running subscription.
 */
export async function activateWithCode(db: D1Database, tenantId: number, raw: string, planId: string, now = Date.now()): Promise<{ plan_id: string; expires_at: number; code: string; fixed: boolean }> {
  const fixed = await first<FixedCode>(db, "SELECT * FROM fixed_codes WHERE code = ?", normCode(raw));
  if (!fixed) {
    // One-person code: its own plan only.
    const look = await activationLookup(db, raw, now);
    if (look && !look.plans.includes(planId)) throw new RedeemError("wrong_plan", "هذا الكود لباقة ثانية — اضغط «فعّل الحين» على الباقة اللي عليها الكود");
    const r = await redeemCode(db, tenantId, raw, now);
    return { ...r, code: raw.trim().toUpperCase(), fixed: false };
  }
  if (!fixed.active || (fixed.expires_at && fixed.expires_at < now)) throw new RedeemError("expired", "الكود منتهي أو موقوف");
  const plans: string[] = JSON.parse(fixed.plan_ids);
  if (!plans.includes(planId)) throw new RedeemError("wrong_plan", "الكود ما يشمل هذي الباقة");
  const plan = await first<{ id: string; price_period: string; sort: number; active: number }>(db, "SELECT id, price_period, sort, active FROM plans WHERE id = ?", planId);
  if (!plan || !plan.active) throw new RedeemError("wrong_plan", "الباقة غير متاحة");
  // No moving down to a lower plan while the current one is still running (same rule as the other codes).
  const cur = await first<{ sort: number }>(db, "SELECT p.sort FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id = ? AND t.plan_expires_at > ? AND p.free = 0", tenantId, now);
  if (cur && plan.sort < cur.sort) throw new RedeemError("downgrade", "هذا الكود لباقة أقل من باقتك — تقدر تستخدمه بعد ما ينتهي اشتراكك الحالي");
  // Once per customer.
  const mine = await run(db, "INSERT OR IGNORE INTO fixed_code_uses (code_id, tenant_id, plan_id, used_at) VALUES (?, ?, ?, ?)", fixed.id, tenantId, planId, now);
  if (!mine.meta.changes) throw new RedeemError("used", "استخدمت هذا الكود من قبل");
  // One more use, only while uses are left (two people at the last use cannot both get it).
  const counted = await run(db, "UPDATE fixed_codes SET uses = uses + 1 WHERE id = ? AND (max_uses IS NULL OR uses < max_uses)", fixed.id);
  if (!counted.meta.changes) {
    await run(db, "DELETE FROM fixed_code_uses WHERE code_id = ? AND tenant_id = ?", fixed.id, tenantId);
    throw new RedeemError("used_up", "خلص عدد مرات استخدام هذا الكود");
  }
  const days = fixed.days ?? PERIOD_DAYS[plan.price_period] ?? 30;
  const r = await extendPlan(db, tenantId, planId, days, now);
  return { ...r, code: fixed.code, fixed: true };
}

/** The owner's list, with who used each code. */
export async function listFixedCodes(db: D1Database) {
  const codes = await all<FixedCode>(db, "SELECT * FROM fixed_codes ORDER BY id DESC LIMIT 200");
  const uses = await all<{ code_id: number; tenant_id: number; plan_id: string; used_at: number; name: string | null }>(
    db,
    "SELECT u.code_id, u.tenant_id, u.plan_id, u.used_at, t.name FROM fixed_code_uses u LEFT JOIN tenants t ON t.id = u.tenant_id ORDER BY u.used_at DESC LIMIT 2000",
  );
  return codes.map((c) => ({ ...c, plan_ids: JSON.parse(c.plan_ids) as string[], active: !!c.active, used_by: uses.filter((u) => u.code_id === c.id) }));
}
