import { cachedRead, MANY } from "../lib/readcache";
import type { Env } from "../env";
import { first, getSetting, OWNER_TENANT, setSetting } from "../lib/db";
import type { CfUsage } from "./cfusage";

/** Cloudflare free plan daily limits (reset at 00:00 UTC). */
export const FREE_LIMITS = { requests: 100_000, writes: 100_000 } as const;

/**
 * Approximate rows written per stored row, including index maintenance and the later status updates of the
 * same row (D1 counts every written row and index entry). Deliberately on the high side.
 */
const WRITE_COST = { event: 6, job: 10, attempt: 2, flow: 20, follow_check: 4, message: 6, click: 2, insight: 3, publish: 4 } as const;

export interface UsageEstimate {
  day_start: number;
  reset_at: number;
  requests: { used: number; limit: number; pct: number };
  writes: { used: number; limit: number; pct: number };
  counts: Record<string, number>;
}

/**
 * Today's usage estimated from what the system stored today (Cloudflare does not expose live quota counters to
 * the Worker itself). Good enough to warn well before a limit; the exact figures are in the Cloudflare dashboard.
 */
export async function estimateUsage(db: D1Database, now = Date.now()): Promise<UsageEstimate> {
  // Counting a busy day reads a row for every event: once in ten minutes is enough.
  return cachedRead(db, `usage:${Math.floor(now / 86_400_000)}`, 10 * 60_000, () => countUsage(db, now), (u) => u.counts.events + u.counts.jobs > MANY, now);
}

async function countUsage(db: D1Database, now: number): Promise<UsageEstimate> {
  const dayStart = Math.floor(now / 86_400_000) * 86_400_000;
  const n = async (sql: string) => (await first<{ n: number }>(db, sql, dayStart))?.n ?? 0;
  const [events, jobs, attempts, flows, followChecks, messages, clicks, insights, publishRows] = await Promise.all([
    n("SELECT COUNT(*) AS n FROM webhook_events WHERE received_at >= ?"),
    n("SELECT (SELECT COUNT(*) FROM action_jobs WHERE account_id IS NULL AND created_at >= ?1) + (SELECT COUNT(*) FROM action_jobs WHERE account_id IN (SELECT id FROM instagram_accounts) AND created_at >= ?1) AS n"),
    n("SELECT COUNT(*) AS n FROM action_attempts WHERE started_at >= ?"),
    n("SELECT COUNT(*) AS n FROM conversation_flows WHERE created_at >= ?"),
    n("SELECT COUNT(*) AS n FROM follow_checks WHERE checked_at >= ?"),
    n("SELECT COUNT(*) AS n FROM messages WHERE created_at >= ?"),
    n("SELECT COALESCE(SUM(link_clicks), 0) AS n FROM conversation_flows WHERE link_last_click_at >= ?"),
    n("SELECT (SELECT COUNT(*) FROM media_insights WHERE captured_at >= ?1) + (SELECT COUNT(*) FROM account_insights WHERE captured_at >= ?1) AS n"),
    n("SELECT (SELECT COUNT(*) FROM publish_log WHERE at >= ?1) + (SELECT COUNT(*) FROM scheduled_media WHERE created_at >= ?1) AS n"),
  ]);
  const minutes = Math.floor((now - dayStart) / 60_000);
  // Requests: each webhook delivery, each link tap, each cron run, plus a margin for the app itself.
  const requests = Math.round((events + clicks + minutes) * 1.1);
  const writes = Math.round(
    events * WRITE_COST.event +
      jobs * WRITE_COST.job +
      attempts * WRITE_COST.attempt +
      flows * WRITE_COST.flow +
      followChecks * WRITE_COST.follow_check +
      messages * WRITE_COST.message +
      clicks * WRITE_COST.click +
      insights * WRITE_COST.insight +
      publishRows * WRITE_COST.publish,
  );
  const pct = (u: number, l: number) => Math.min(100, Math.round((u / l) * 1000) / 10);
  return {
    day_start: dayStart,
    reset_at: dayStart + 86_400_000,
    requests: { used: requests, limit: FREE_LIMITS.requests, pct: pct(requests, FREE_LIMITS.requests) },
    writes: { used: writes, limit: FREE_LIMITS.writes, pct: pct(writes, FREE_LIMITS.writes) },
    counts: { events, jobs, attempts, flows, follow_checks: followChecks, messages, clicks, insights, publish: publishRows },
  };
}

/** Workers Paid ($5/month): included per billing cycle (more is billed, nothing stops). */
export const PAID_LIMITS = {
  requests: 10_000_000,
  d1RowsRead: 25_000_000_000,
  d1RowsWritten: 50_000_000,
  d1Bytes: 5 * 1024 ** 3, // included storage (a database can grow to 10 GB)
} as const;

/** Which Cloudflare plan the owner is on: Workers Paid once its start day is set in «الاستهلاك». */
export type CfPlan = { paid: boolean; cycleStart: number | null; cycleEnd: number | null; source: "auto" | "none" };

/**
 * Cloudflare's own record of the Workers Paid subscription (needs «Billing: Read» on the analytics token), read at
 * most once a day: the plan and the current billing period. null when it cannot be read.
 */
export async function cfSubscription(env: Env, now = Date.now(), force = false, f: typeof fetch = (i, init) => fetch(i, init)): Promise<{ paid: boolean; start: number | null; end: number | null; checked_at: number } | null> {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID) return null;
  const cached = await getSetting<{ paid: boolean; start: number | null; end: number | null; checked_at: number } | null>(env.DB, OWNER_TENANT, "cf_subscription", null);
  // Re-read daily, and as soon as the billing period has ended (the renewal moves it).
  if (!force && cached && now - cached.checked_at < 86_400_000 && !(cached.end && now >= cached.end)) return cached;
  try {
    const r = await f(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/subscriptions`, { headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` } });
    const j = (await r.json()) as { success?: boolean; result?: any[] };
    if (!j.success) return cached ?? null;
    const w = (j.result ?? []).find((s) => s?.rate_plan?.id === "workers_paid" && !/cancel/i.test(String(s?.state ?? "")));
    const t = (v: unknown) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);
    const out = { paid: !!w, start: w ? t(w.current_period_start) : null, end: w ? t(w.current_period_end) : null, checked_at: now };
    await setSetting(env.DB, OWNER_TENANT, "cf_subscription", out, now);
    return out;
  } catch {
    return cached ?? null;
  }
}

/** Which Cloudflare plan the service is on, as Cloudflare itself reports it (none when it cannot be read). */
export async function cfPlan(db: D1Database, now = Date.now(), env?: Env, force = false): Promise<CfPlan> {
  const sub = env ? await cfSubscription(env, now, force) : await getSetting<{ paid: boolean; start: number | null; end: number | null } | null>(db, OWNER_TENANT, "cf_subscription", null);
  if (!sub) return { paid: false, cycleStart: null, cycleEnd: null, source: "none" };
  return sub.paid ? { paid: true, cycleStart: sub.start, cycleEnd: sub.end, source: "auto" } : { paid: false, cycleStart: null, cycleEnd: null, source: "auto" };
}

/** Free-plan limits of the other Cloudflare resources the service uses. */
export const FREE_STORAGE = {
  d1Bytes: 500 * 1024 * 1024, // D1 Free: 500 MB per database
  r2Bytes: 10 * 1024 ** 3, // R2: 10 GB-month free
  r2ClassA: 1_000_000, // uploads / writes per month
  r2ClassB: 10_000_000, // reads per month
  d1RowsRead: 5_000_000, // per day
} as const;

export interface Meter {
  key: string;
  label: string;
  used: number;
  limit: number;
  pct: number;
  unit: "count" | "bytes";
  period: "day" | "month" | "now";
  estimate: boolean;
  note: string;
}

/**
 * Everything the owner should watch on the free plan, as meters. Storage figures are exact (D1 reports its size;
 * every R2 file is uploaded and deleted by this system and recorded); request / write / R2-read figures are
 * estimates — the exact numbers are in the Cloudflare dashboard.
 */
export async function platformUsage(db: D1Database, r2Enabled: boolean, now = Date.now(), cf: CfUsage | null = null, paid = false): Promise<{ meters: Meter[]; generated_at: number; exact: boolean; cf_errors: string[]; paid: boolean }> {
  const daily = await estimateUsage(db, now);
  const size = (await db.prepare("SELECT 1").run()).meta.size_after ?? 0;
  const monthStart = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);
  const r2 = await first<{ bytes: number; files: number; uploads: number }>(
    db,
    `SELECT COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN size END), 0) AS bytes, COALESCE(SUM(deleted_at IS NULL), 0) AS files,
            COALESCE(SUM(created_at >= ?), 0) AS uploads FROM scheduled_media`,
    monthStart,
  );
  const pct = (u: number, l: number) => Math.min(100, Math.round((u / l) * 1000) / 10);
  const m = (x: Omit<Meter, "pct">): Meter => ({ ...x, pct: pct(x.used, x.limit) });
  const has = (v: number | undefined): v is number => typeof v === "number";
  const meters: Meter[] = paid ? [
    has(cf?.requests_month)
      ? m({ key: "requests", label: "طلبات الخادم هذا الشهر", used: cf!.requests_month, limit: PAID_LIMITS.requests, unit: "count", period: "month", estimate: false, note: "المشمول في الباقة 10 ملايين طلب لكل شهر اشتراك. الزيادة تنحسب 0.30$ لكل مليون، والخدمة ما تتوقف." })
      : m({ key: "requests", label: "طلبات الخادم اليوم", used: daily.requests.used, limit: Math.round(PAID_LIMITS.requests / 30), unit: "count", period: "day", estimate: true, note: "تقدير اليوم مقابل حصة يوم من الباقة (10 ملايين ÷ 30). للرقم الشهري الدقيق اربط توكن الإحصاءات." }),
    has(cf?.d1_rows_read_month)
      ? m({ key: "reads", label: "قراءات قاعدة البيانات هذا الشهر", used: cf!.d1_rows_read_month, limit: PAID_LIMITS.d1RowsRead, unit: "count", period: "month", estimate: false, note: "المشمول 25 مليار صف لكل شهر اشتراك. الزيادة تنحسب 0.001$ لكل مليون، والخدمة ما تتوقف." })
      : null,
    has(cf?.d1_rows_written_month)
      ? m({ key: "writes", label: "عمليات الكتابة في قاعدة البيانات هذا الشهر", used: cf!.d1_rows_written_month, limit: PAID_LIMITS.d1RowsWritten, unit: "count", period: "month", estimate: false, note: "المشمول 50 مليون صف لكل شهر اشتراك. الزيادة تنحسب 1$ لكل مليون، والخدمة ما تتوقف." })
      : m({ key: "writes", label: "عمليات الكتابة في قاعدة البيانات اليوم", used: daily.writes.used, limit: Math.round(PAID_LIMITS.d1RowsWritten / 30), unit: "count", period: "day", estimate: true, note: "تقدير اليوم مقابل حصة يوم من الباقة (50 مليون ÷ 30)." }),
    m({ key: "d1_size", label: "حجم قاعدة البيانات", used: has(cf?.d1_size_bytes) ? cf!.d1_size_bytes : size, limit: PAID_LIMITS.d1Bytes, unit: "bytes", period: "now", estimate: false, note: "المشمول 5 جيجا (قاعدة البيانات تقدر توصل 10 جيجا). ينظف تلقائيًا حسب مدة الاحتفاظ في الإعدادات." }),
  ].filter((x): x is Meter => !!x) : [
    m({ key: "requests", label: "طلبات الخادم اليوم", used: has(cf?.requests_today) ? cf!.requests_today : daily.requests.used, limit: daily.requests.limit, unit: "count", period: "day", estimate: !has(cf?.requests_today), note: "كل رسالة من Meta، وكل ضغطة رابط، وكل فتح للتطبيق، وكل تشغيل للمهام. يتصفّر 03:00 بتوقيت السعودية." }),
    m({ key: "writes", label: "عمليات الكتابة في قاعدة البيانات اليوم", used: has(cf?.d1_rows_written_today) ? cf!.d1_rows_written_today : daily.writes.used, limit: daily.writes.limit, unit: "count", period: "day", estimate: !has(cf?.d1_rows_written_today), note: "صفوف مكتوبة في قاعدة البيانات. يتصفّر 03:00 بتوقيت السعودية." }),
    ...(has(cf?.d1_rows_read_today)
      ? [m({ key: "reads", label: "قراءات قاعدة البيانات اليوم", used: cf!.d1_rows_read_today, limit: FREE_STORAGE.d1RowsRead, unit: "count", period: "day", estimate: false, note: "صفوف مقروءة (صفحات التحليلات والمهام الدورية تقرأ أكثر شي). الحد المجاني 5 ملايين يوميًا، ويتصفّر 03:00 بتوقيت السعودية." })]
      : []),
    m({ key: "d1_size", label: "حجم قاعدة البيانات", used: has(cf?.d1_size_bytes) ? cf!.d1_size_bytes : size, limit: FREE_STORAGE.d1Bytes, unit: "bytes", period: "now", estimate: false, note: "الحد المجاني 500 ميجا لقاعدة البيانات. ينظف تلقائيًا حسب مدة الاحتفاظ في الإعدادات." }),
  ];
  if (r2Enabled) {
    meters.push(
      m({ key: "r2_size", label: "مساحة ملفات الجدولة (R2)", used: has(cf?.r2_bytes) ? cf!.r2_bytes : r2?.bytes ?? 0, limit: FREE_STORAGE.r2Bytes, unit: "bytes", period: "now", estimate: false, note: `${r2?.files ?? 0} ملف محفوظ الحين. الملفات تنحذف تلقائيًا بعد النشر.` }),
      m({ key: "r2_a", label: "عمليات رفع الملفات هذا الشهر (R2)", used: has(cf?.r2_class_a_month) ? cf!.r2_class_a_month : r2?.uploads ?? 0, limit: FREE_STORAGE.r2ClassA, unit: "count", period: "month", estimate: false, note: "كل ملف يرفعه عميل للجدولة = عملية وحدة." }),
      m({ key: "r2_b", label: "عمليات قراءة الملفات هذا الشهر (R2)", used: has(cf?.r2_class_b_month) ? cf!.r2_class_b_month : (r2?.uploads ?? 0) * 3, limit: FREE_STORAGE.r2ClassB, unit: "count", period: "month", estimate: !has(cf?.r2_class_b_month), note: "قراءة Meta للملف وقت النشر ومعاينات العميل (تقدير: 3 لكل ملف)." }),
    );
  }
  return { meters, generated_at: now, exact: !!cf && cf.errors.length === 0, cf_errors: cf?.errors ?? [], paid };
}
