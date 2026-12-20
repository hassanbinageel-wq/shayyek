import { all, first, run } from "../lib/db";
import { randomToken } from "../lib/crypto";

/**
 * «عجلة الحظ»: an Instagram comment automation sends a «لف العجلة» link instead of its content link. The person opens
 * a small page, spins once, and wins one of the prizes the account holder set (a discount code from their store, or
 * «حظ أوفر»). The prize is drawn on the server by weight — the page only shows the result — and each person of a
 * wheel spins once (one row per person, the spin claimed with a conditional update).
 */
export interface Prize {
  label: string;
  code: string; // the store code the person copies and uses at checkout (required for a prize)
  weight: number; // relative chance, 0–100
  color: string;
  lose?: boolean; // «حظ أوفر»: no prize
}

/** A slot with no prize. Wheels saved before `lose` existed: a slot with no code whose name says «حظ». */
export const isLose = (p: Pick<Prize, "label" | "code" | "lose"> | undefined): boolean =>
  !p || (p.lose !== undefined ? p.lose === true : !p.code && /حظ/.test(p.label));
export interface WheelRow {
  id: number;
  tenant_id: number;
  campaign_id: number;
  enabled: number;
  title: string | null;
  message: string | null;
  prizes: string;
  shop_url: string | null;
  created_at: number;
  updated_at: number;
}

export const WHEEL_COLORS = ["#7c3aed", "#f97316", "#c026d3", "#64748b", "#2563eb", "#16a34a", "#e11d48", "#0891b2"];
export const DEFAULT_WHEEL_MESSAGE = "هلا والله 👋 شكرًا على تعليقك! عندك لفة مجانية على عجلة الحظ 🎡";

export function parsePrizes(raw: string | null | undefined): Prize[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Cleans what the account holder typed; returns an error message instead when it cannot be used. */
export function cleanPrizes(input: Array<Partial<Prize>>): Prize[] | string {
  if (!Array.isArray(input) || input.length < 2 || input.length > 8) return "العجلة تحتاج من 2 إلى 8 جوائز";
  const out: Prize[] = [];
  for (const [i, p] of input.entries()) {
    const label = String(p.label ?? "").trim().slice(0, 24);
    if (!label) return `اكتب اسم الجائزة ${i + 1}`;
    const code = String(p.code ?? "").trim().slice(0, 40);
    if (code && !/^[\p{L}\p{N}_\-]+$/u.test(code)) return `كود الجائزة «${label}» فيه رموز غير مسموحة`;
    const weight = Math.round(Number(p.weight ?? 0));
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) return `نسبة «${label}» لازم تكون بين 0 و100`;
    const color = /^#[0-9a-f]{6}$/i.test(String(p.color ?? "")) ? String(p.color) : WHEEL_COLORS[i % WHEEL_COLORS.length];
    const lose = p.lose === true || (p.lose === undefined && !code && /حظ/.test(label));
    if (!lose && !code) return `اكتب كود «${label}» من متجرك — أو حدّدها «حظ أوفر»`;
    out.push({ label, code: lose ? "" : code, weight, color, lose });
  }
  if (!out.some((p) => p.weight > 0)) return "لازم جائزة وحدة على الأقل نسبتها أكبر من صفر";
  return out;
}

/** The prize for a random number r in [0, 1), by weight. */
export function pickPrize(prizes: Prize[], r: number): number {
  const total = prizes.reduce((a, p) => a + Math.max(0, p.weight), 0);
  let x = Math.min(Math.max(r, 0), 0.999999999) * total;
  for (let i = 0; i < prizes.length; i++) {
    x -= Math.max(0, prizes[i].weight);
    if (x < 0) return i;
  }
  return prizes.length - 1;
}

/** A random number in [0, 1) from the platform's secure generator. */
export function secureRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}

export const activeWheel = (db: D1Database, campaignId: number) =>
  first<WheelRow>(db, "SELECT * FROM wheels WHERE campaign_id = ? AND enabled = 1", campaignId);

/** The person's own wheel link (one per person and wheel; the same link if sent again). */
export async function wheelLink(db: D1Database, w: WheelRow, participantId: number, flowId: number | null, base: string, now = Date.now()): Promise<string> {
  await run(
    db,
    "INSERT INTO wheel_spins (wheel_id, tenant_id, participant_id, flow_id, token, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(wheel_id, participant_id) DO NOTHING",
    w.id, w.tenant_id, participantId, flowId, randomToken(18), now,
  );
  const s = await first<{ token: string }>(db, "SELECT token FROM wheel_spins WHERE wheel_id = ? AND participant_id = ?", w.id, participantId);
  return `${base.replace(/\/+$/, "")}/w/${s!.token}`;
}

export interface SpinView {
  wheel: WheelRow;
  prizes: Prize[];
  spin: { id: number; participant_id: number; prize_index: number | null; code: string | null; spun_at: number | null };
}

/** The wheel behind a link (null when the link is unknown or the wheel was turned off). */
export async function spinByToken(db: D1Database, token: string): Promise<SpinView | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const spin = await first<SpinView["spin"] & { wheel_id: number }>(db, "SELECT id, wheel_id, participant_id, prize_index, code, spun_at FROM wheel_spins WHERE token = ?", token);
  if (!spin) return null;
  const wheel = await first<WheelRow>(db, "SELECT * FROM wheels WHERE id = ?", spin.wheel_id);
  if (!wheel) return null;
  return { wheel, prizes: parsePrizes(wheel.prizes), spin };
}

/**
 * Spins once: the first call draws the prize and keeps it; later calls return the same result (fresh: false).
 * Two calls at the same moment cannot both draw: the update only applies while spun_at is empty.
 */
export async function spinOnce(db: D1Database, v: SpinView, r = secureRandom(), now = Date.now()): Promise<{ index: number; prize: Prize; fresh: boolean } | null> {
  if (v.spin.spun_at !== null && v.spin.prize_index !== null) {
    const prize = v.prizes[v.spin.prize_index] ?? { label: "—", code: v.spin.code ?? "", weight: 0, color: "#64748b" };
    return { index: v.spin.prize_index, prize: { ...prize, code: v.spin.code ?? "" }, fresh: false };
  }
  if (!v.wheel.enabled || v.prizes.length < 2) return null;
  const index = pickPrize(v.prizes, r);
  const prize = v.prizes[index];
  const won = await first<{ id: number }>(
    db,
    "UPDATE wheel_spins SET prize_index = ?, prize_label = ?, code = ?, spun_at = ? WHERE id = ? AND spun_at IS NULL RETURNING id",
    index, prize.label, prize.code || null, now, v.spin.id,
  );
  if (!won) {
    const again = await first<{ prize_index: number; code: string | null }>(db, "SELECT prize_index, code FROM wheel_spins WHERE id = ?", v.spin.id);
    const p = v.prizes[again?.prize_index ?? 0];
    return { index: again?.prize_index ?? 0, prize: { ...p, code: again?.code ?? "" }, fresh: false };
  }
  return { index, prize, fresh: true };
}

/** The DM after a win (null for «حظ أوفر»). */
export function prizeMessage(p: Prize): string | null {
  if (isLose(p)) return null;
  if (!p.code) return null;
  return `🎉 مبروك! ربحت: ${p.label}\nكودك: ${p.code}\nاستخدمه في متجرنا 🛍️`;
}

export async function wheelStats(db: D1Database, tenantId: number) {
  const rows = await all<{ id: number; campaign_id: number; campaign_name: string; enabled: number; prizes: string; sent: number; opened: number; spun: number }>(
    db,
    `SELECT w.id, w.campaign_id, c.name AS campaign_name, w.enabled, w.prizes,
            (SELECT COUNT(*) FROM wheel_spins s WHERE s.wheel_id = w.id) AS sent,
            (SELECT COUNT(*) FROM wheel_spins s WHERE s.wheel_id = w.id AND s.opened_at IS NOT NULL) AS opened,
            (SELECT COUNT(*) FROM wheel_spins s WHERE s.wheel_id = w.id AND s.spun_at IS NOT NULL) AS spun
       FROM wheels w JOIN campaigns c ON c.id = w.campaign_id
      WHERE w.tenant_id = ? AND c.deleted_at IS NULL ORDER BY w.id DESC`,
    tenantId,
  );
  // Winners: spins that landed on a prize slot (not «حظ أوفر»).
  const byIndex = await all<{ wheel_id: number; prize_index: number; n: number }>(
    db,
    "SELECT wheel_id, prize_index, COUNT(*) AS n FROM wheel_spins WHERE tenant_id = ? AND spun_at IS NOT NULL AND prize_index IS NOT NULL GROUP BY wheel_id, prize_index",
    tenantId,
  );
  return rows.map((r) => {
    const prizes = parsePrizes(r.prizes);
    const won = byIndex.filter((x) => x.wheel_id === r.id && !isLose(prizes[x.prize_index])).reduce((a, x) => a + x.n, 0);
    return { ...r, won };
  });
}
