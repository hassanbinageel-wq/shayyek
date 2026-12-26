import type { Env } from "../env";
import { all, first, getSetting, OWNER_TENANT, setSetting } from "../lib/db";
import { tzOffsetMinutes } from "./analytics";
import { emailLayout, esc, sendEmail } from "./email";
import { valueReportRange } from "./growth";
import { CYCLE_MS, getEntitlement } from "./plans";

/**
 * «كم جابت لك شيّك» by email every 30 days from the day the customer subscribed (the same cycle the message counter
 * uses): that cycle's numbers, the change from the cycle before and the best automation, to the account holder's
 * confirmed email. A few customers per minute (one email each), each
 * once a month; off per customer from the settings or the link in the email.
 */
export const REPORT_SETTING = "monthly_report_email";
const SENT_KEY = "monthly_report_sent";
const PER_RUN = 4;

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

async function hmac(secret: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data)));
  return Array.from(sig.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}
/** The «إيقاف هذا التقرير» link's token: the customer id, signed (works without signing in, only for that switch). */
export async function reportOffToken(env: Env, tenantId: number): Promise<string> {
  return `${tenantId}.${await hmac(`${env.TOKEN_ENC_KEY}|monthly-report`, String(tenantId))}`;
}
export async function reportOffTenant(env: Env, token: string): Promise<number | null> {
  const m = token.match(/^(\d{1,10})\.([0-9a-f]{32})$/);
  if (!m) return null;
  const id = Number(m[1]);
  return (await reportOffToken(env, id)) === token ? id : null;
}

const AR_DAY = (ms: number, off: number) => {
  const d = new Date(ms + off * 60_000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

/**
 * The email for one customer's subscription cycle [from, to) — 30 days from the day they subscribed, the same cycle
 * the message counter uses — compared with the cycle before when there was one. Null when the cycle had nothing.
 */
export async function buildMonthlyReport(env: Env, tenantId: number, from: number, to: number, prevFrom: number | null, now = Date.now()) {
  const tz = (await getSetting<string>(env.DB, tenantId, "timezone", "Asia/Riyadh")) || "Asia/Riyadh";
  const off = tzOffsetMinutes(tz, now);
  const r = await valueReportRange(env.DB, tenantId, off, from, to);
  if (!r.people && !r.replies) return null;
  const prev = prevFrom !== null ? await valueReportRange(env.DB, tenantId, off, prevFrom, from) : null;
  const top = await first<{ name: string; n: number }>(
    env.DB,
    `SELECT c.name, COUNT(DISTINCT f.participant_id) AS n FROM conversation_flows f JOIN campaigns c ON c.id = f.campaign_id
      WHERE c.tenant_id = ? AND f.is_demo = 0 AND f.created_at >= ? AND f.created_at < ? GROUP BY c.id ORDER BY n DESC LIMIT 1`,
    tenantId,
    from,
    to,
  );
  const acc = await first<{ username: string | null }>(env.DB, "SELECT username FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 ORDER BY status = 'active' DESC, id LIMIT 1", tenantId);
  const name = (await first<{ name: string }>(env.DB, "SELECT name FROM tenants WHERE id = ?", tenantId))?.name ?? "";
  const period = `من ${AR_DAY(from, off)} إلى ${AR_DAY(to - 1, off)}`;
  const change = prev && prev.people > 0 ? Math.round(((r.people - prev.people) / prev.people) * 100) : null;
  const saved = r.hours_saved >= 1 ? `${fmt(r.hours_saved)} ساعة` : `${fmt(r.hours_saved * 60)} دقيقة`;
  const tile = (icon: string, value: string, label: string) =>
    `<td style="width:50%;padding:6px"><div style="background:#f6f4fc;border-radius:14px;padding:12px"><div style="font-size:18px">${icon}</div><div style="font-size:22px;font-weight:bold;color:#0f172a">${esc(value)}</div><div style="font-size:12px;color:#64748b">${esc(label)}</div></div></td>`;
  const tiles = [
    tile("⏱️", saved, "وقت وفّرته عليك"),
    tile("💬", fmt(r.replies), "رد أرسلناه (عام وخاص)"),
    tile("🔗", fmt(r.clicked), "ضغطوا رابطك"),
    r.store && r.store.orders ? tile("🛍️", `${fmt(r.store.orders)} طلب`, `من أكواد الأتمتة · ${fmt(r.store.revenue)} ر.س`) : tile("✅", fmt(r.delivered), "وصلهم المحتوى"),
  ];
  const html = [
    `<div style="background:linear-gradient(135deg,#7c3aed,#c026d3 60%,#f97316);background-color:#7c3aed;border-radius:18px;color:#fff;padding:18px;text-align:center;margin:4px 0 8px"><div style="font-size:40px;font-weight:bold">${fmt(r.people)}</div><div style="font-size:15px">شخص ردّت عليهم شيّك بدالك</div></div>`,
    `<table role="presentation" style="width:100%;border-collapse:collapse"><tr>${tiles[0]}${tiles[1]}</tr><tr>${tiles[2]}${tiles[3]}</tr></table>`,
    change !== null && change !== 0
      ? `<p style="margin:10px 0;background:${change > 0 ? "#ecfdf5" : "#fef3c7"};color:${change > 0 ? "#065f46" : "#92400e"};border-radius:12px;padding:10px;text-align:center;font-weight:bold;font-size:14px">${change > 0 ? "📈 أكثر" : "📉 أقل"} من الـ30 يوم اللي قبلها بـ ${Math.abs(change)}%</p>`
      : "",
    top && top.n ? `<p style="margin:10px 0;border:1px solid #ede9fe;border-radius:12px;padding:10px;font-size:14px;color:#334155">🏆 أفضل أتمتة: <b style="color:#6d28d9">«${esc(top.name)}»</b> — ${fmt(top.n)} شخص</p>` : "",
  ].join("");
  const subject = `🎁 آخر 30 يوم: ردّت شيّك على ${fmt(r.people)} شخص${r.hours_saved >= 1 ? ` ووفّرت عليك ${fmt(r.hours_saved)} ساعة` : ""}`;
  const text = [
    `كم جابت لك شيّك في آخر 30 يوم (${period})`,
    `ردّت على ${fmt(r.people)} شخص بدالك، ووفّرت عليك تقريبًا ${saved}.`,
    `${fmt(r.replies)} رد · ${fmt(r.clicked)} ضغطوا رابطك${r.store?.orders ? ` · ${fmt(r.store.orders)} طلب (${fmt(r.store.revenue)} ر.س)` : ""}`,
    change !== null && change !== 0 ? `${change > 0 ? "أكثر" : "أقل"} من الـ30 يوم اللي قبلها بـ ${Math.abs(change)}%` : "",
    top?.n ? `أفضل أتمتة: «${top.name}» — ${fmt(top.n)} شخص` : "",
  ].filter(Boolean);
  return { subject, text, html, title: "كم جابت لك شيّك في آخر 30 يوم 🎁", who: [name, acc?.username ? `@${acc.username}` : "", period].filter(Boolean).join(" · ") };
}

/**
 * Run every minute: when a customer's 30-day cycle ends (the day their messages start again), the report on that
 * cycle — between 09:00 and 22:00 Riyadh time (a cycle ending at night goes out the next morning), within 3 days of
 * its end, a few customers per minute, each cycle once.
 */
export async function runMonthlyReports(env: Env, now = Date.now()): Promise<number> {
  if (!env.RESEND_API_KEY) return 0;
  const hour = new Date(now + 3 * 3_600_000).getUTCHours();
  if (hour < 9 || hour >= 22) return 0;
  // Integer division (D1 binds numbers as REAL, so the bound «now» is cast first).
  const END = `(t.plan_started_at + ((CAST(? AS INTEGER) - t.plan_started_at) / ${CYCLE_MS}) * ${CYCLE_MS})`;
  const rows = await all<{ id: number; email: string; anchor: number; cycle_end: number }>(
    env.DB,
    `SELECT t.id, u.email, t.plan_started_at AS anchor, ${END} AS cycle_end
       FROM tenants t JOIN admin_users u ON u.tenant_id = t.id AND u.role = 'owner' AND u.email_verified_at IS NOT NULL
      WHERE t.status = 'active' AND t.id != ? AND t.is_owner = 0 AND t.plan_started_at IS NOT NULL AND t.plan_started_at <= ?
        AND ? - ${END} < ?
        AND NOT EXISTS (SELECT 1 FROM app_settings s WHERE s.key = 't' || t.id || ':' || ? AND s.value = CAST(${END} AS TEXT))
        AND NOT EXISTS (SELECT 1 FROM app_settings s WHERE s.key = 't' || t.id || ':' || ? AND s.value = 'false')
      GROUP BY t.id ORDER BY t.id LIMIT ?`,
    now,
    OWNER_TENANT,
    now - CYCLE_MS,
    now,
    now,
    3 * 86_400_000,
    SENT_KEY,
    now,
    REPORT_SETTING,
    PER_RUN,
  );
  let sent = 0;
  const base = (env.PUBLIC_BASE_URL || "https://shayyek.sa").replace(/\/$/, "");
  for (const t of rows) {
    // Marked first, so a failure never sends the same report twice.
    await setSetting(env.DB, t.id, SENT_KEY, t.cycle_end);
    // The cycle just ended has to have been part of a running subscription.
    const ent = await getEntitlement(env.DB, t.id, t.cycle_end - 60_000);
    if (!ent.active) continue;
    const from = t.cycle_end - CYCLE_MS;
    const m = await buildMonthlyReport(env, t.id, from, t.cycle_end, from - CYCLE_MS >= t.anchor ? from - CYCLE_MS : null, now).catch(() => null);
    if (!m) continue;
    const offUrl = `${base}/api/public/report-off?t=${encodeURIComponent(await reportOffToken(env, t.id))}`;
    const r = await sendEmail(env, {
      to: t.email,
      subject: m.subject,
      text: `${m.text.join("\n")}\n\nإيقاف هذا التقرير: ${offUrl}`,
      html: emailLayout({ title: m.title, lines: m.who ? [m.who] : [], html: m.html, button: { label: "افتح لوحة التحكم", url: `${base}/#/` }, footer: "وصلك هذا الإيميل لأنه مؤكَّد في حسابك في شيّك.", footerLink: { label: "إيقاف هذا التقرير", url: offUrl } }),
    });
    if (r.ok) sent++;
  }
  return sent;
}
