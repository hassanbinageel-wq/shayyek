import { all, first, run } from "../lib/db";
import { randomToken } from "../lib/crypto";

/**
 * «عجلة الحظ»: an Instagram comment automation sends a «لف العجلة» link instead of its content link. The person opens
 * a small page, spins once, and wins one of the prizes the account holder set (a discount code from their store, or
 * «حظ أوفر»). The prize is drawn on the server by weight — the page only shows the result — and each person of a
 * wheel spins once (one row per person, the spin claimed with a conditional update).
 */
export interface Prize {
  id: string; // stable across edits (its winners and unique codes are kept under it); '#<index>' for older wheels
  label: string;
  code: string; // the store code the person copies and uses at checkout (required for a prize)
  weight: number; // relative chance, 0–100
  color: string;
  lose?: boolean; // «حظ أوفر»: no prize
  max?: number | null; // at most this many winners (NULL = no cap)
  unique?: boolean; // every winner gets their own code from the list uploaded for it (wheel_codes)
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
  ends_at: number | null;
  link_hours: number | null;
  created_at: number;
  updated_at: number;
}

export const WHEEL_COLORS = ["#7c3aed", "#f97316", "#c026d3", "#64748b", "#2563eb", "#16a34a", "#e11d48", "#0891b2"];
export const DEFAULT_WHEEL_MESSAGE = "هلا والله 👋 شكرًا على تعليقك! عندك لفة مجانية على عجلة الحظ 🎡";

export function parsePrizes(raw: string | null | undefined): Prize[] {
  try {
    const v = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? v.map((p, i) => ({ ...p, id: typeof p?.id === "string" && p.id ? p.id : `#${i}` })) : [];
  } catch {
    return [];
  }
}

const PRIZE_ID = /^(#\d{1,2}|[a-z0-9]{6,16})$/;
const newPrizeId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => b.toString(16).padStart(2, "0")).join("");
export const CODE_RE = /^[\p{L}\p{N}_\-]+$/u;

/** Cleans what the account holder typed; returns an error message instead when it cannot be used. */
export function cleanPrizes(input: Array<Partial<Prize>>): Prize[] | string {
  if (!Array.isArray(input) || input.length < 2 || input.length > 8) return "العجلة تحتاج من 2 إلى 8 جوائز";
  const out: Prize[] = [];
  const ids = new Set<string>();
  for (const [i, p] of input.entries()) {
    const label = String(p.label ?? "").trim().slice(0, 24);
    if (!label) return `اكتب اسم الجائزة ${i + 1}`;
    const code = String(p.code ?? "").trim().slice(0, 40);
    if (code && !CODE_RE.test(code)) return `كود الجائزة «${label}» فيه رموز غير مسموحة`;
    const weight = Math.round(Number(p.weight ?? 0));
    if (!Number.isFinite(weight) || weight < 0 || weight > 100) return `نسبة «${label}» لازم تكون بين 0 و100`;
    const color = /^#[0-9a-f]{6}$/i.test(String(p.color ?? "")) ? String(p.color) : WHEEL_COLORS[i % WHEEL_COLORS.length];
    const lose = p.lose === true || (p.lose === undefined && !code && !p.unique && /حظ/.test(label));
    const unique = !lose && p.unique === true;
    if (!lose && !unique && !code) return `اكتب كود «${label}» من متجرك — أو حدّدها «حظ أوفر»`;
    let max: number | null = null;
    if (!lose && p.max !== undefined && p.max !== null && String(p.max) !== "") {
      max = Math.round(Number(p.max));
      if (!Number.isFinite(max) || max < 1 || max > 1_000_000) return `عدد الفائزين بـ«${label}» لازم يكون رقم من 1 وفوق`;
    }
    let id = typeof p.id === "string" && PRIZE_ID.test(p.id) && !ids.has(p.id) ? p.id : newPrizeId();
    while (ids.has(id)) id = newPrizeId();
    ids.add(id);
    out.push({ id, label, code: lose || unique ? "" : code, weight, color, lose, max, unique });
  }
  if (!out.some((p) => p.weight > 0)) return "لازم جائزة وحدة على الأقل نسبتها أكبر من صفر";
  return out;
}

/** The unique codes pasted for a prize: one per line (or separated by commas/spaces), duplicates and bad ones dropped. */
export function parseCodes(text: string): { codes: string[]; skipped: number } {
  const parts = String(text ?? "").split(/[\s,،;]+/).map((x) => x.trim()).filter(Boolean);
  const seen = new Set<string>();
  let skipped = 0;
  for (const x of parts) {
    if (x.length > 40 || !CODE_RE.test(x) || seen.has(x)) skipped++;
    else seen.add(x);
  }
  return { codes: [...seen], skipped };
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

/** The automation's wheel while it is on and not past its end date (afterwards the automation sends its own message). */
export const activeWheel = (db: D1Database, campaignId: number, now = Date.now()) =>
  first<WheelRow>(db, "SELECT * FROM wheels WHERE campaign_id = ? AND enabled = 1 AND (ends_at IS NULL OR ends_at > ?)", campaignId, now);

/** The person's own wheel link (one per person and wheel; the same link if sent again). */
export async function wheelLink(db: D1Database, w: WheelRow, participantId: number, flowId: number | null, base: string, now = Date.now()): Promise<string> {
  await run(
    db,
    "INSERT INTO wheel_spins (wheel_id, tenant_id, participant_id, flow_id, token, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(wheel_id, participant_id) DO NOTHING",
    w.id, w.tenant_id, participantId, flowId, randomToken(18), now,
  );
  // Sent again (they commented again) before spinning: the link's time limit starts over.
  await run(db, "UPDATE wheel_spins SET created_at = ? WHERE wheel_id = ? AND participant_id = ? AND spun_at IS NULL", now, w.id, participantId);
  const s = await first<{ token: string }>(db, "SELECT token FROM wheel_spins WHERE wheel_id = ? AND participant_id = ?", w.id, participantId);
  return `${base.replace(/\/+$/, "")}/w/${s!.token}`;
}

export interface SpinView {
  wheel: WheelRow;
  prizes: Prize[];
  spin: { id: number; participant_id: number; prize_index: number | null; code: string | null; spun_at: number | null; created_at: number };
}

/** The wheel behind a link (null when the link is unknown or the wheel was turned off). */
export async function spinByToken(db: D1Database, token: string): Promise<SpinView | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const spin = await first<SpinView["spin"] & { wheel_id: number }>(db, "SELECT id, wheel_id, participant_id, prize_index, code, spun_at, created_at FROM wheel_spins WHERE token = ?", token);
  if (!spin) return null;
  const wheel = await first<WheelRow>(db, "SELECT * FROM wheels WHERE id = ?", spin.wheel_id);
  if (!wheel) return null;
  return { wheel, prizes: parsePrizes(wheel.prizes), spin };
}

/** Why a link that was not spun yet cannot spin (null = it can). */
export function spinBlocked(v: SpinView, now = Date.now()): { code: string; message: string } | null {
  if (v.spin.spun_at !== null) return null;
  if (!v.wheel.enabled) return { code: "wheel_off", message: "العجلة متوقفة حاليًا" };
  if (v.wheel.ends_at && now >= v.wheel.ends_at) return { code: "wheel_ended", message: "انتهت العجلة — شكرًا لمشاركتك 🌷" };
  if (v.wheel.link_hours && now - v.spin.created_at > v.wheel.link_hours * 3_600_000) return { code: "link_expired", message: `انتهت صلاحية الرابط (كان لازم تلف خلال ${v.wheel.link_hours} ساعة). علّق مرة ثانية ويوصلك رابط جديد.` };
  return null;
}

export type SpinResult = { index: number; prize: Prize; fresh: boolean } | { blocked: { code: string; message: string } };

/**
 * Spins once: the first call draws the prize and keeps it; later calls return the same result (fresh: false).
 * Two calls at the same moment cannot both draw: the update only applies while spun_at is empty. A prize that
 * reached its winner cap, or whose unique codes ran out, is left out of the draw (each checked inside the same
 * statement that keeps the result, so two winners at once cannot pass the cap or share a code).
 */
export async function spinOnce(db: D1Database, v: SpinView, r = secureRandom(), now = Date.now()): Promise<SpinResult> {
  if (v.spin.spun_at !== null && v.spin.prize_index !== null) {
    const prize = v.prizes[v.spin.prize_index] ?? { id: "", label: "—", code: v.spin.code ?? "", weight: 0, color: "#64748b" };
    return { index: v.spin.prize_index, prize: { ...prize, code: v.spin.code ?? "" }, fresh: false };
  }
  const blocked = spinBlocked(v, now);
  if (blocked) return { blocked };
  if (v.prizes.length < 2) return { blocked: { code: "wheel_off", message: "العجلة متوقفة حاليًا" } };
  const out = new Set<number>();
  for (let attempt = 0; attempt <= v.prizes.length; attempt++) {
    const weights = v.prizes.map((p, i) => (out.has(i) ? { ...p, weight: 0 } : p));
    if (!weights.some((p) => p.weight > 0)) break;
    const index = pickPrize(weights, attempt === 0 ? r : secureRandom());
    const prize = v.prizes[index];
    let code = prize.code || null;
    let codeId: number | null = null;
    if (!isLose(prize) && prize.unique) {
      const c = await first<{ id: number; code: string }>(
        db,
        "UPDATE wheel_codes SET spin_id = ?, used_at = ? WHERE id = (SELECT id FROM wheel_codes WHERE wheel_id = ? AND prize_id = ? AND spin_id IS NULL ORDER BY id LIMIT 1) AND spin_id IS NULL RETURNING id, code",
        v.spin.id, now, v.wheel.id, prize.id,
      );
      if (!c) {
        out.add(index);
        continue;
      }
      code = c.code;
      codeId = c.id;
    }
    const cap = !isLose(prize) && prize.max ? prize.max : null;
    const won = await first<{ id: number }>(
      db,
      `UPDATE wheel_spins SET prize_index = ?, prize_id = ?, prize_label = ?, code = ?, spun_at = ? WHERE id = ? AND spun_at IS NULL
         AND (? IS NULL OR (SELECT COUNT(*) FROM wheel_spins WHERE wheel_id = ? AND prize_id = ? AND spun_at IS NOT NULL) < ?) RETURNING id`,
      index, prize.id, prize.label, code, now, v.spin.id, cap, v.wheel.id, prize.id, cap,
    );
    if (won) return { index, prize: { ...prize, code: code ?? "" }, fresh: true };
    if (codeId) await run(db, "UPDATE wheel_codes SET spin_id = NULL, used_at = NULL WHERE id = ?", codeId);
    const again = await first<{ prize_index: number | null; code: string | null; spun_at: number | null }>(db, "SELECT prize_index, code, spun_at FROM wheel_spins WHERE id = ?", v.spin.id);
    if (again?.spun_at) {
      const p = v.prizes[again.prize_index ?? 0];
      return { index: again.prize_index ?? 0, prize: { ...p, code: again.code ?? "" }, fresh: false };
    }
    out.add(index); // the cap was reached
  }
  return { blocked: { code: "sold_out", message: "خلصت جوائز العجلة — شكرًا لمشاركتك 🌷" } };
}

/** Per prize: how many won it, and its unique codes (total and still free). */
export async function prizeUsage(db: D1Database, wheelId: number): Promise<Record<string, { won: number; codes: number; free: number }>> {
  const won = await all<{ prize_id: string; n: number }>(db, "SELECT prize_id, COUNT(*) AS n FROM wheel_spins WHERE wheel_id = ? AND spun_at IS NOT NULL AND prize_id IS NOT NULL GROUP BY prize_id", wheelId);
  const codes = await all<{ prize_id: string; n: number; free: number }>(db, "SELECT prize_id, COUNT(*) AS n, SUM(CASE WHEN spin_id IS NULL THEN 1 ELSE 0 END) AS free FROM wheel_codes WHERE wheel_id = ? GROUP BY prize_id", wheelId);
  const out: Record<string, { won: number; codes: number; free: number }> = {};
  for (const r of won) out[r.prize_id] = { won: r.n, codes: 0, free: 0 };
  for (const r of codes) out[r.prize_id] = { won: out[r.prize_id]?.won ?? 0, codes: r.n, free: r.free ?? 0 };
  return out;
}

/** The DM after a win (null for «حظ أوفر»). */
export function prizeMessage(p: Prize): string | null {
  if (isLose(p)) return null;
  if (!p.code) return null;
  return `🎉 مبروك! ربحت: ${p.label}\nكودك: ${p.code}\nاستخدمه في متجرنا 🛍️`;
}

export async function wheelStats(db: D1Database, tenantId: number) {
  const rows = await all<{ id: number; campaign_id: number; campaign_name: string; enabled: number; prizes: string; ends_at: number | null; link_hours: number | null; sent: number; opened: number; spun: number }>(
    db,
    `SELECT w.id, w.campaign_id, c.name AS campaign_name, w.enabled, w.prizes, w.ends_at, w.link_hours,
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
