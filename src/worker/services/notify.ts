import { messagesGonePct } from "../../shared/usage";
import type { Env } from "../env";
import type { NotifyKind } from "../engine/context";
import { pushToTenant } from "./push";
import { decryptSecret, encryptSecret } from "../lib/crypto";
import { all, first, getSetting, OWNER_TENANT, setSetting, settingKey } from "../lib/db";
import { sanitize } from "../meta/client";
import { cfPlan, estimateUsage, platformUsage } from "./usage";
import { cloudflareUsage } from "./cfusage";
import { domainInfo } from "./domain";
import { drawsThisMonth, getEntitlement, monthlyMessages, usageCycle } from "./plans";
import { weeklyReport, weeklyText } from "./growth";
import { topupSettings } from "./topups";
import { autoOfferRule, maybeAutoOffer, maybeRenewOffer, renewOfferRule } from "./offers";
import { tzOffsetMinutes } from "./analytics";
import { serviceDomain } from "./domain";
import { DEFAULT_MESSAGE_TEMPLATES, fillMessage, OUT_OF_MESSAGES_TEMPLATE, type MessageTemplates } from "../../shared/messageTemplates";

/**
 * Owner notifications through a Telegram bot the owner creates (free, no extra account needed).
 * The bot token is entered in the app's settings, stored AES-GCM encrypted, and never returned to the client.
 */
export interface NotifySettings {
  enabled: boolean;
  chat_id: string | null;
  daily_report: boolean;
  weekly_report: boolean;
  report_hour: number; // 0-23, in `timezone`
  timezone: string;
  alert_reauth: boolean;
  alert_failures: boolean;
  alert_spike: boolean;
  spike_per_hour: number;
  alert_usage: boolean;
  alert_stock: boolean;
  notify_new_follower: boolean;
  notify_delivery: boolean;
}

export const DEFAULT_NOTIFY: NotifySettings = {
  enabled: false,
  chat_id: null,
  daily_report: true,
  weekly_report: true,
  report_hour: 21,
  timezone: "Asia/Riyadh",
  alert_reauth: true,
  alert_failures: true,
  alert_spike: true,
  spike_per_hour: 50,
  alert_usage: true,
  alert_stock: true,
  notify_new_follower: false,
  notify_delivery: false,
};

const TOKEN_KEY = "telegram_token";
/** The encrypted token is bound to its tenant (the owner keeps the original binding). */
const tokenAad = (tenantId: number) => (tenantId === OWNER_TENANT ? "telegram-bot-token" : `telegram-bot-token:t${tenantId}`);
const TELEGRAM_TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/;

/** Minimum time between two alerts of the same kind, so a bad hour never floods the owner's phone. */
const THROTTLE_MS: Partial<Record<NotifyKind, number>> = {
  reauth: 6 * 3_600_000,
  failures: 3 * 3_600_000,
  spike: 6 * 3_600_000,
  usage: 12 * 3_600_000,
  domain: 24 * 3_600_000,
};

export function isTelegramToken(t: string): boolean {
  return TELEGRAM_TOKEN_RE.test(t);
}

export async function getNotifySettings(db: D1Database, tenantId: number): Promise<NotifySettings> {
  return { ...DEFAULT_NOTIFY, ...(await getSetting<Partial<NotifySettings>>(db, tenantId, "notify", {})) };
}

export async function hasBotToken(db: D1Database, tenantId: number): Promise<boolean> {
  return !!(await getSetting<{ ciphertext?: string } | null>(db, tenantId, TOKEN_KEY, null))?.ciphertext;
}

export async function saveBotToken(env: Env, tenantId: number, token: string | null): Promise<void> {
  if (!token) {
    await env.DB.prepare("DELETE FROM app_settings WHERE key = ?").bind(settingKey(tenantId, TOKEN_KEY)).run();
    return;
  }
  const enc = await encryptSecret(token, env.TOKEN_ENC_KEY, tokenAad(tenantId));
  await setSetting(env.DB, tenantId, TOKEN_KEY, enc);
}

async function botToken(env: Env, tenantId: number): Promise<string | null> {
  const enc = await getSetting<{ ciphertext: string; iv: string } | null>(env.DB, tenantId, TOKEN_KEY, null);
  if (!enc?.ciphertext) return null;
  try {
    return await decryptSecret(enc.ciphertext, enc.iv, env.TOKEN_ENC_KEY, tokenAad(tenantId));
  } catch {
    return null;
  }
}

async function telegram(env: Env, tenantId: number, method: string, body: Record<string, unknown>, token?: string | null): Promise<{ ok: boolean; result?: any; error?: string }> {
  const t = token ?? (await botToken(env, tenantId));
  if (!t) return { ok: false, error: "لم يُضبط توكن البوت" };
  try {
    const r = await fetch(`https://api.telegram.org/bot${t}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const j = (await r.json().catch(() => ({}))) as any;
    if (!r.ok || !j.ok) return { ok: false, error: sanitize(String(j.description ?? `HTTP ${r.status}`)).replaceAll(t, "***") };
    return { ok: true, result: j.result };
  } catch (e) {
    return { ok: false, error: sanitize(String((e as Error)?.message ?? e)).replaceAll(t, "***") };
  }
}

export async function sendTelegram(env: Env, tenantId: number, text: string, s?: NotifySettings): Promise<{ ok: boolean; error?: string }> {
  const cfg = s ?? (await getNotifySettings(env.DB, tenantId));
  if (!cfg.chat_id) return { ok: false, error: "لم تُحدَّد المحادثة بعد" };
  return telegram(env, tenantId, "sendMessage", { chat_id: cfg.chat_id, text: text.slice(0, 4000), disable_web_page_preview: true });
}

/** Finds the chat of the latest message sent to the bot (the owner sends /start once). */
export async function detectChat(env: Env, tenantId: number, token?: string | null): Promise<{ ok: boolean; chat_id?: string; name?: string; error?: string }> {
  const r = await telegram(env, tenantId, "getUpdates", { limit: 20, allowed_updates: ["message"] }, token);
  if (!r.ok) return { ok: false, error: r.error };
  const msgs = (r.result as any[]).map((u) => u.message).filter((m) => m?.chat?.type === "private");
  const last = msgs.at(-1);
  if (!last) return { ok: false, error: "لم تصل رسالة للبوت بعد — افتح البوت في تيليجرام واضغط Start ثم أعد المحاولة" };
  return { ok: true, chat_id: String(last.chat.id), name: [last.chat.first_name, last.chat.last_name].filter(Boolean).join(" ") || last.chat.username };
}

/** Kinds that also go to the in-app bell, and where a tap leads. Frequent ones (followers, deliveries) stay out. */
const IN_APP: Partial<Record<NotifyKind, string>> = {
  stock: "/store",
  story: "/schedule",
  reauth: "/connection",
  failures: "/logs",
  spike: "/analytics",
  expiry: "/subscription",
  usage: "/usage",
  domain: "/usage",
  plan: "/subscription",
  service: "/",
  message: "/",
  support: "/owner-support",
  support_reply: "/support",
  referral: "/subscription",
  system: "/owner?tab=health",
  security: "/settings?tab=security",
};

/** Saves an important notification for the in-app bell (first line = title, the rest = body). */
export async function addAppNotification(db: D1Database, tenantId: number, kind: NotifyKind, text: string, now = Date.now(), linkOverride?: string): Promise<number | null> {
  const link = linkOverride ?? IN_APP[kind];
  if (link === undefined) return null;
  const [title, ...rest] = text.split("\n");
  const row = await db
    .prepare("INSERT INTO app_notifications (tenant_id, kind, title, body, link, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
    .bind(tenantId, kind, title.slice(0, 200), rest.join("\n").trim().slice(0, 1000) || null, link, now + NOTIFICATION_KEEP_DAYS * 86_400_000, now)
    .first<{ id: number }>();
  return row?.id ?? null;
}

/**
 * An owner/customer notification: the in-app bell (important kinds) and Telegram (when set up and that kind is on).
 * Throttled per kind so a bad hour never floods either. Never throws.
 */
export async function notify(env: Env, tenantId: number, kind: NotifyKind, text: string, onRequest?: () => void, opts: { link?: string } = {}): Promise<void> {
  try {
    const throttle = THROTTLE_MS[kind];
    if (throttle) {
      const key = `notify_last_${kind}`;
      const last = await getSetting<number>(env.DB, tenantId, key, 0);
      if (Date.now() - last < throttle) return;
      await setSetting(env.DB, tenantId, key, Date.now());
    }
    const nid = await addAppNotification(env.DB, tenantId, kind, text, Date.now(), opts.link).catch((e) => (console.error("app notification failed", sanitize(String(e))), null));
    // The same important notifications reach the customer's phones and computers (push), even with the app closed.
    const link = opts.link ?? IN_APP[kind];
    if (link !== undefined) {
      const [title, ...rest] = text.split("\n");
      await pushToTenant(env, tenantId, { title, body: rest.join("\n").trim() || null, link, nid });
    }
    const s = await getNotifySettings(env.DB, tenantId);
    if (!s.enabled || !s.chat_id) return;
    const on: Record<NotifyKind, boolean> = {
      new_follower: s.notify_new_follower,
      delivery: s.notify_delivery,
      reauth: s.alert_reauth,
      failures: s.alert_failures,
      spike: s.alert_spike,
      usage: s.alert_usage,
      report: s.daily_report,
      test: true,
      expiry: true,
      domain: true,
      stock: s.alert_stock !== false,
      story: s.alert_stock !== false,
      plan: true,
      service: true,
      message: true,
      support: true,
      support_reply: true,
      referral: true,
      security: true,
      system: true,
    };
    if (!on[kind]) return;
    onRequest?.(); // counts against the same per-invocation subrequest budget as the Meta calls
    await sendTelegram(env, tenantId, text, s);
  } catch (e) {
    console.error("notify failed", sanitize(String(e)));
  }
}

function localParts(ms: number, tz: string): { date: string; hour: number; weekday: number } {
  try {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, weekday: "short" });
    const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, weekday };
  } catch {
    const d = new Date(ms);
    return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), weekday: d.getUTCDay() };
  }
}

/** Numbers for the last 24 hours (production data only). */
export async function buildDailyReport(db: D1Database, tenantId: number, now = Date.now()): Promise<string> {
  const since = now - 86_400_000;
  const ACC = "(SELECT id FROM instagram_accounts WHERE tenant_id = ?)";
  const perFlow = `
    SELECT f.campaign_id, f.participant_id, f.state, f.link_clicks,
           EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result = 'not_following') AS saw_not,
           EXISTS (SELECT 1 FROM follow_checks fc WHERE fc.flow_id = f.id AND fc.result = 'following') AS saw_yes
      FROM conversation_flows f WHERE f.account_id IN ${ACC} AND f.is_demo = 0 AND f.created_at >= ?`;
  const [t, comments, top, failed] = await Promise.all([
    first<any>(
      db,
      `SELECT COUNT(DISTINCT participant_id) AS people,
              COUNT(DISTINCT CASE WHEN saw_not AND saw_yes THEN participant_id END) AS new_followers,
              COUNT(DISTINCT CASE WHEN state = 'content_sent' THEN participant_id END) AS delivered,
              COUNT(DISTINCT CASE WHEN link_clicks > 0 THEN participant_id END) AS clicked
         FROM (${perFlow})`,
      tenantId,
      since,
    ),
    first<{ n: number }>(
      db,
      "SELECT COUNT(*) AS n FROM webhook_events WHERE account_ig_id IN (SELECT ig_user_id FROM instagram_accounts WHERE tenant_id = ?) AND is_demo = 0 AND event_type = 'comment' AND received_at >= ?",
      tenantId,
      since,
    ),
    all<any>(
      db,
      `SELECT c.name, COUNT(DISTINCT x.participant_id) AS people, COUNT(DISTINCT CASE WHEN x.state = 'content_sent' THEN x.participant_id END) AS delivered
         FROM (${perFlow}) x JOIN campaigns c ON c.id = x.campaign_id GROUP BY x.campaign_id ORDER BY people DESC LIMIT 3`,
      tenantId,
      since,
    ),
    first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM action_jobs WHERE account_id IN ${ACC} AND is_demo = 0 AND status IN ('failed','uncertain') AND updated_at >= ?`, tenantId, since),
  ]);
  const lines = [
    "📊 تقرير شيّك — آخر 24 ساعة",
    "",
    `💬 تعليقات مستلمة: ${comments?.n ?? 0}`,
    `👥 أشخاص تفاعلوا: ${t?.people ?? 0}`,
    `➕ متابعون جدد: ${t?.new_followers ?? 0}`,
    `✅ استلموا المحتوى: ${t?.delivered ?? 0}`,
    `🔗 ضغطوا الرابط: ${t?.clicked ?? 0}`,
  ];
  if (top.length) {
    lines.push("", "🏆 أنشط الأتمتة:");
    for (const r of top) lines.push(`• ${r.name}: ${r.people} شخص · ${r.delivered} استلموا`);
  }
  if ((failed?.n ?? 0) > 0) lines.push("", `⚠️ مهام فشلت أو غير مؤكدة: ${failed!.n} (راجع السجل)`);
  return lines.join("\n");
}

/**
 * Every 10 minutes (`spread`: a tenth of the customers each minute): each customer's own plan usage — messages: once each at the owner's steps (85%, 90%, 95% by default) and used up; draws: at 80% and when used up.
 * Told once per threshold per usage cycle (30 days of the subscription) (in the app, and on Telegram when set up). The owner has no limits.
 */
export async function runPlanAlerts(env: Env, now = Date.now(), spread = false): Promise<number> {
  const minute = Math.floor(now / 60_000) % 10;
  if (!spread && minute !== 3) return 0;
  const tenants = await all<{ id: number }>(env.DB, "SELECT id FROM tenants WHERE status = 'active' AND is_owner = 0 AND (? IS NULL OR id % 10 = ?) ORDER BY id", spread ? minute : null, spread ? minute : null);
  let sent = 0;
  const autoRule = await autoOfferRule(env.DB);
  const renewRule = await renewOfferRule(env.DB);
  for (const t of tenants) {
    const ent = await getEntitlement(env.DB, t.id, now);
    if (!ent.active) continue;
    const cy = await usageCycle(env.DB, t.id, now);
    // The owner's renewal offer: the subscription ends within the owner's days → a private discount to renew.
    if (renewRule.enabled && ent.expires_at && ent.expires_at - now <= renewRule.days_before * 86_400_000) {
      const name = (await first<{ name: string }>(env.DB, "SELECT name FROM tenants WHERE id = ?", t.id))?.name ?? "";
      const made = await maybeRenewOffer(env.DB, renewRule, { tenantId: t.id, name, expiresAt: ent.expires_at, planId: ent.plan?.id ?? null }, now);
      if (made) {
        await notify(env, t.id, "plan", `${made.title}\n${made.body}`, undefined, { link: "/subscription" });
        await notify(env, OWNER_TENANT, "plan", `🤖 عرض تجديد تلقائي: «${name || t.id}» ينتهي اشتراكه قريب — انرسل له خصم ${renewRule.pct}%.`, undefined, { link: "/owner?tab=offers" });
        sent++;
      }
    }
    // The owner's automatic offer: few messages left but many days left in the subscription → a private discount.
    const msgLimit = ent.limits.monthly_messages;
    const usedMsgs = await monthlyMessages(env.DB, t.id, now);
    const left = msgLimit === null ? null : Math.max(0, msgLimit - usedMsgs);
    const daysLeft = ent.expires_at ? Math.ceil((ent.expires_at - now) / 86_400_000) : null; // as the customer card shows it
    // Only customers who match the owner's thresholds cost any extra reads.
    if (autoRule.enabled && left !== null && daysLeft !== null && left <= autoRule.max_left && daysLeft >= autoRule.min_days) {
      const name = (await first<{ name: string }>(env.DB, "SELECT name FROM tenants WHERE id = ?", t.id))?.name ?? "";
      const made = await maybeAutoOffer(env.DB, autoRule, { tenantId: t.id, name, left, daysLeft, cycleKey: cy.key, planId: ent.plan?.id ?? null }, now);
      if (made) {
        await notify(env, t.id, "plan", `${made.title}\n${made.body}`, undefined, { link: "/subscription?topup=1" });
        await notify(env, OWNER_TENANT, "plan", `🤖 عرض تلقائي: «${name || t.id}» باقي له ${left.toLocaleString("en-US")} رسالة و${daysLeft} يوم — انرسل له خصم ${autoRule.pct}%.`, undefined, { link: "/owner?tab=offers" });
        sent++;
      }
    }
    const when = cy.resets_at ? `لين يتجدد العدّاد في ${new Date(cy.resets_at).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long", timeZone: "Asia/Riyadh" })}` : "لين تجدد اشتراكك";
    const checks: Array<{ key: string; used: number; limit: number | null; what: string; full: string }> = [
      { key: "messages", used: usedMsgs, limit: ent.limits.monthly_messages, what: "رسائل باقتك لهذي الدورة", full: `الردود التلقائية متوقفة ${when} — تقدر تشحن رسائل إضافية أو ترقّي باقتك من «اشتراكي».` },
      { key: "draws", used: ent.limits.draws_per_month ? await drawsThisMonth(env.DB, t.id, now) : 0, limit: ent.limits.draws_per_month || null, what: "سحوبات باقتك لهذي الدورة", full: `ما تقدر تسوي سحب جديد ${when} أو ترقّي باقتك من «اشتراكي».` },
    ];
    for (const c of checks) {
      if (c.limit === null || (c.key !== "messages" && !c.limit)) continue;
      // Messages: the share gone counts messages the owner took off (like the bar); a limit of 0 is used up.
      const pct = c.key === "messages" ? messagesGonePct(c.used, c.limit, c.limit - (ent.extra_messages ?? 0)) / 100 : c.used / c.limit;
      const n = (x: number) => x.toLocaleString("en-US");
      if (c.key === "messages") {
        // Messages: one note each at 85%, 90% and 95% of the cycle's messages (plan + top-ups), once per cycle;
        // used up (100%): the owner's ready «خلصت الرسائل» message (editable in the templates), and the owner is
        // told. Jumping several steps at once sends only the highest one.
        const steps = [100, ...(await topupSettings(env.DB)).alert_steps.slice().reverse()];
        const step = steps.find((x) => pct * 100 >= x) ?? 0;
        if (!step) continue;
        const cycleKey = `plan_alert_messages_${cy.key}`;
        if ((await getSetting<number>(env.DB, t.id, cycleKey, 0)) >= step) continue;
        await setSetting(env.DB, t.id, cycleKey, step);
        if (step === 100) {
          const templates = await getSetting<MessageTemplates>(env.DB, OWNER_TENANT, "message_templates", DEFAULT_MESSAGE_TEMPLATES);
          const tpl = templates.private?.find((x) => x.label === OUT_OF_MESSAGES_TEMPLATE) ?? DEFAULT_MESSAGE_TEMPLATES.private.find((x) => x.label === OUT_OF_MESSAGES_TEMPLATE)!;
          await sendOwnerMessage(env, { tenantId: t.id, title: tpl.title, body: tpl.body, link: tpl.link, days: tpl.days }, now);
          const name = (await first<{ name: string }>(env.DB, "SELECT name FROM tenants WHERE id = ?", t.id))?.name ?? String(t.id);
          await notify(env, OWNER_TENANT, "plan", `📭 «${name}» خلّص رسائل دورته (${n(c.used)} من ${n(c.limit)}) — وصلته رسالة «${OUT_OF_MESSAGES_TEMPLATE}» تلقائيًا.`, undefined, { link: "/owner?tab=customers" });
        } else {
          await notify(env, t.id, "plan", `📨 وصلت ${step}% من ${c.what}\nباقي ${n(Math.max(0, c.limit - c.used))} رسالة — تقدر تشحن رسائل إضافية أو ترقّي باقتك من «اشتراكي».`);
        }
        sent++;
        continue;
      }
      const level = pct >= 1 ? 100 : pct >= 0.8 ? 80 : 0;
      if (!level) continue;
      const key = `plan_alert_${c.key}_${cy.key}`;
      if ((await getSetting<number>(env.DB, t.id, key, 0)) >= level) continue;
      await setSetting(env.DB, t.id, key, level);
      await notify(
        env,
        t.id,
        "plan",
        level === 100
          ? `⛔ خلصت ${c.what} (${n(c.used)} من ${n(c.limit)})\n${c.full}`
          : `📨 استخدمت ${Math.round(pct * 100)}% من ${c.what} (${n(c.used)} من ${n(c.limit)})\nإذا تتوقع تفاعل أكثر، رقّ باقتك من «اشتراكي» قبل لا يخلص.`,
      );
      sent++;
    }
  }
  return sent;
}

/** How long bell notifications stay: system ones 30 days; owner messages as the owner chose. */
export const NOTIFICATION_KEEP_DAYS = 30;
export const OWNER_MESSAGE_DAYS = [3, 7, 30, 90] as const;

/**
 * A message from the owner — to one customer (tenantId) or every active customer (null, a notice). Kept as a
 * history entry so it can be reminded or deleted later; on the customer's bell until it expires.
 */
export async function sendOwnerMessage(env: Env, o: { tenantId: number | null; title: string; body: string | null; link: string; days: number }, now = Date.now()): Promise<{ id: number; sent: number }> {
  const kind = o.tenantId === null ? "service" : "message";
  const m = await first<{ id: number }>(
    env.DB,
    "INSERT INTO owner_messages (tenant_id, kind, title, body, link, keep_days, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
    o.tenantId,
    kind,
    o.title.slice(0, 200),
    o.body?.slice(0, 1000) || null,
    o.link,
    o.days,
    now,
  );
  const sent = await deliverOwnerMessage(env, m!.id, null, now);
  return { id: m!.id, sent };
}

/** The customers (alias t) who got a message and have not read it yet. */
const UNREAD_BY = "t.id IN (SELECT tenant_id FROM owner_message_receipts WHERE owner_message_id = ? AND read_at IS NULL)";

/**
 * Puts an owner message (again) on the bell of its customer(s), unread — a reminder rings and flashes again.
 * Placeholders ({الاسم}…) are filled per customer, and each recipient gets a permanent receipt row.
 */
async function deliverOwnerMessage(env: Env, id: number, prefix: string | null, now: number, unreadOnly = false): Promise<number> {
  const m = await first<{ id: number; tenant_id: number | null; kind: string; title: string; body: string | null; link: string | null; keep_days: number }>(env.DB, "SELECT * FROM owner_messages WHERE id = ?", id);
  if (!m) return 0;
  const expires = now + m.keep_days * 86_400_000;
  const kind = m.tenant_id === null ? "service" : "message";
  const recipients = await all<{ id: number; name: string; plan_expires_at: number | null; plan_name: string | null }>(
    env.DB,
    `SELECT t.id, t.name, t.plan_expires_at, p.name AS plan_name FROM tenants t LEFT JOIN plans p ON p.id = t.plan_id
      WHERE t.is_owner = 0 AND ${m.tenant_id === null ? "t.status = 'active'" : "t.id = ?"}${unreadOnly ? ` AND ${UNREAD_BY}` : ""} ORDER BY t.id`,
    ...(m.tenant_id === null ? [] : [m.tenant_id]),
    ...(unreadOnly ? [m.id] : []),
  );
  if (!recipients.length) return 0;
  const stmts: D1PreparedStatement[] = [];
  const pushes: Array<{ tenantId: number; title: string; body: string | null }> = [];
  for (const r of recipients) {
    const v = { name: r.name, plan: r.plan_name, expiresAt: r.plan_expires_at };
    const title = `${prefix ?? ""}${kind === "message" ? "✉️ " : ""}${fillMessage(m.title, v, now)}`.slice(0, 220);
    const body = m.body ? fillMessage(m.body, v, now).slice(0, 1200) : null;
    stmts.push(
      env.DB.prepare("INSERT INTO app_notifications (tenant_id, kind, title, body, link, expires_at, owner_message_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(r.id, kind, title, body, m.link ?? "/", expires, m.id, now),
      env.DB
        .prepare("INSERT INTO owner_message_receipts (owner_message_id, tenant_id, delivered_at, last_delivered_at) VALUES (?, ?, ?, ?) ON CONFLICT(owner_message_id, tenant_id) DO UPDATE SET last_delivered_at = excluded.last_delivered_at, deleted_at = NULL")
        .bind(m.id, r.id, now, now),
    );
    pushes.push({ tenantId: r.id, title, body });
    // A private message also goes to the customer's Telegram when they set it up.
    if (m.tenant_id !== null) {
      const s = await getNotifySettings(env.DB, r.id);
      if (s.enabled && s.chat_id) await sendTelegram(env, r.id, `${title}${body ? `\n${body}` : ""}`, s).catch(() => undefined);
    }
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  // Each customer's copy in the bell: its id rides with the push, so opening the push marks it read (as the bell does).
  const ids = new Map((await all<{ id: number; tenant_id: number }>(env.DB, "SELECT id, tenant_id FROM app_notifications WHERE owner_message_id = ? AND created_at = ?", m.id, now)).map((x) => [x.tenant_id, x.id]));
  // Also to the customers' phones and computers (push), even with the app closed — like every other notification.
  for (let i = 0; i < pushes.length; i += 10) {
    await Promise.allSettled(pushes.slice(i, i + 10).map((p) => pushToTenant(env, p.tenantId, { title: p.title, body: p.body, link: m.link ?? "/", nid: ids.get(p.tenantId) ?? null })));
  }
  return recipients.length;
}

/** A reminder: the earlier copies leave the bell and one fresh, unread copy arrives (ring + flash). The receipts stay.
 *  `unreadOnly`: just the customers who have not read it; the others' copies are left alone. */
export async function remindOwnerMessage(env: Env, id: number, now = Date.now(), unreadOnly = false): Promise<number> {
  await env.DB.prepare(`DELETE FROM app_notifications WHERE owner_message_id = ?1${unreadOnly ? " AND tenant_id IN (SELECT tenant_id FROM owner_message_receipts WHERE owner_message_id = ?1 AND read_at IS NULL)" : ""}`).bind(id).run();
  const n = await deliverOwnerMessage(env, id, "🔔 تذكير: ", now, unreadOnly);
  if (n) await env.DB.prepare("UPDATE owner_messages SET reminders = reminders + 1, reminded_at = ? WHERE id = ?").bind(now, id).run();
  return n;
}

/** Deletes an owner message from the history, its receipts, and every customer's bell. */
export async function deleteOwnerMessage(db: D1Database, id: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM app_notifications WHERE owner_message_id = ?").bind(id),
    db.prepare("DELETE FROM owner_message_receipts WHERE owner_message_id = ?").bind(id),
    db.prepare("DELETE FROM owner_messages WHERE id = ?").bind(id),
  ]);
}

/**
 * The customer acted on bell notifications (read / opened / removed): the owner-message receipts remember it for
 * good. `where` selects the customer's notifications (it is ANDed with the tenant).
 */
export function receiptUpdate(db: D1Database, tenantId: number, field: "read_at" | "clicked_at" | "deleted_at", where: string, args: unknown[], now: number): D1PreparedStatement {
  const set = field === "clicked_at" ? "clicked_at = COALESCE(clicked_at, ?1), read_at = COALESCE(read_at, ?1)" : field === "read_at" ? "read_at = COALESCE(read_at, ?1)" : "deleted_at = ?1";
  return db
    .prepare(`UPDATE owner_message_receipts SET ${set} WHERE tenant_id = ?2 AND owner_message_id IN (SELECT owner_message_id FROM app_notifications WHERE tenant_id = ?2 AND owner_message_id IS NOT NULL AND ${where})`)
    .bind(now, tenantId, ...args);
}

/** The owner's notice to every active customer — kept for tests and older callers. */
export async function broadcastNotice(db: D1Database, title: string, body: string | null, now = Date.now(), link = "/"): Promise<number> {
  const r = await db
    .prepare("INSERT INTO app_notifications (tenant_id, kind, title, body, link, expires_at, created_at) SELECT id, 'service', ?, ?, ?, ?, ? FROM tenants WHERE status = 'active' AND is_owner = 0")
    .bind(title.slice(0, 200), body?.slice(0, 1000) || null, link, now + NOTIFICATION_KEEP_DAYS * 86_400_000, now)
    .run();
  return r.meta.changes ?? 0;
}

/** Called every minute by the cron: a fifth of the customers who set notifications up (each one every 5 minutes). */
export async function runNotifications(env: Env, now = Date.now()): Promise<void> {
  const tenants = await all<{ id: number }>(
    env.DB,
    `SELECT t.id FROM tenants t WHERE t.status = 'active' AND t.id % 5 = ?
       AND EXISTS (SELECT 1 FROM app_settings s WHERE s.key = CASE WHEN t.id = ? THEN 'notify' ELSE 't' || t.id || ':notify' END) ORDER BY t.id`,
    Math.floor(now / 60_000) % 5,
    OWNER_TENANT,
  );
  for (const t of tenants) {
    if (!(await getEntitlement(env.DB, t.id, now)).limits.telegram) continue; // not in the customer's plan
    await runTenantNotifications(env, t.id, now);
  }
}

/**
 * Daily: reminds customers whose subscription ends within 3 days (Telegram when they set it up; the app always
 * shows a banner). At most one reminder per customer per day.
 */
export async function remindExpiringSubscriptions(env: Env, now = Date.now()): Promise<number> {
  const rows = await all<{ id: number; plan_expires_at: number; name: string }>(
    env.DB,
    `SELECT id, plan_expires_at, name FROM tenants WHERE is_owner = 0 AND status = 'active' AND plan_expires_at > ? AND plan_expires_at <= ?
       AND (expiry_notice_at IS NULL OR expiry_notice_at < ?)`,
    now,
    now + 3 * 86_400_000,
    now - 20 * 3_600_000,
  );
  for (const r of rows) {
    const days = Math.max(1, Math.ceil((r.plan_expires_at - now) / 86_400_000));
    await env.DB.prepare("UPDATE tenants SET expiry_notice_at = ? WHERE id = ?").bind(now, r.id).run();
    const when = days === 1 ? "يوم" : days === 2 ? "يومين" : `${days} أيام`;
    await notify(env, r.id, "expiry", `⏳ اشتراكك ينتهي بعد ${when} — جدّد اشتراكك الحين عشان ما تتوقف الردود.`, undefined, { link: "/subscription" });
    // The owner sees it too (section «العملاء»), to follow up or send an offer.
    await notify(env, OWNER_TENANT, "plan", `⏳ اشتراك «${r.name}» ينتهي بعد ${when}`, undefined, { link: "/owner?tab=customers" });
  }
  return rows.length;
}

/**
 * Every minute: announces referral rewards given since the last run (bell + push + Telegram), to the new
 * customer and to the one who invited them. Each reward is announced once.
 */
export async function notifyReferralRewards(env: Env, now = Date.now()): Promise<number> {
  const rows = await all<{ id: number; referred_by: number; d: number | null; m: number | null; ref_got: number | null }>(
    env.DB,
    `SELECT id, referred_by, referral_reward_days AS d, referral_reward_messages AS m, referral_referrer_rewarded AS ref_got FROM tenants
      WHERE referral_rewarded_at IS NOT NULL AND referral_notified_at IS NULL AND referred_by IS NOT NULL LIMIT 20`,
  );
  for (const r of rows) {
    const claimed = await env.DB.prepare("UPDATE tenants SET referral_notified_at = ? WHERE id = ? AND referral_notified_at IS NULL").bind(now, r.id).run();
    if (!claimed.meta.changes) continue;
    const gift = [r.d ? (r.d === 1 ? "يوم" : r.d === 2 ? "يومين" : `${r.d} ${r.d <= 10 ? "أيام" : "يوم"}`) : null, r.m ? `${r.m.toLocaleString("en-US")} رسالة` : null].filter(Boolean).join(" و");
    await notify(
      env,
      r.referred_by,
      "referral",
      r.ref_got
        ? `🎁 عميل جديد اشترك من رابط دعوتك!\nأضفنا لك ${gift} مجانًا. شكرًا لأنك نشرت الخدمة 💜`
        : "🎉 عميل جديد اشترك من رابط دعوتك!\nجدّد اشتراكك عشان تاخذ مكافأة الدعوات الجاية.",
      undefined,
      { link: "/subscription" },
    );
    await notify(env, r.id, "referral", `🎁 هدية ترحيب: ${gift} على اشتراكك لأنك جيت من دعوة عميل.`, undefined, { link: "/subscription" });
  }
  return rows.length;
}

/**
 * Every 10 minutes: tells a customer once that their subscription has just ended (within the last 3 days),
 * one notice per end date, so renewing and ending again later gets its own notice.
 */
export async function notifyEndedSubscriptions(env: Env, now = Date.now()): Promise<number> {
  const rows = await all<{ id: number; plan_expires_at: number; name: string }>(
    env.DB,
    `SELECT id, plan_expires_at, name FROM tenants WHERE is_owner = 0 AND status = 'active' AND plan_expires_at IS NOT NULL
       AND plan_expires_at <= ? AND plan_expires_at > ? AND (expired_notice_for IS NULL OR expired_notice_for != plan_expires_at)`,
    now,
    now - 3 * 86_400_000,
  );
  for (const r of rows) {
    const claimed = await env.DB.prepare("UPDATE tenants SET expired_notice_for = ? WHERE id = ? AND (expired_notice_for IS NULL OR expired_notice_for != ?)")
      .bind(r.plan_expires_at, r.id, r.plan_expires_at)
      .run();
    if (!claimed.meta.changes) continue; // another run sent it
    // The «ends in N days» reminders are stale now: this notice replaces them.
    await env.DB.prepare("DELETE FROM app_notifications WHERE tenant_id = ? AND kind = 'expiry'").bind(r.id).run();
    await notify(env, r.id, "expiry", "⛔ انتهى اشتراكك — جدّد اشتراكك وترجع ردودك تشتغل على طول.", undefined, { link: "/subscription" });
    await notify(env, OWNER_TENANT, "plan", `⛔ انتهى اشتراك «${r.name}»`, undefined, { link: "/owner?tab=customers" });
  }
  // Renewed customers: their «ends soon» / «ended» notices no longer apply, so they leave the bell.
  await env.DB.prepare(
    "DELETE FROM app_notifications WHERE kind = 'expiry' AND tenant_id IN (SELECT id FROM tenants WHERE is_owner = 0 AND plan_expires_at > ?)",
  )
    .bind(now + 3 * 86_400_000)
    .run();
  return rows.length;
}

/** Daily report at the chosen local hour, failure and spike alerts (usage alerts: owner only). */
async function runTenantNotifications(env: Env, tenantId: number, now: number): Promise<void> {
  const s = await getNotifySettings(env.DB, tenantId);
  if (!s.enabled || !s.chat_id) return;
  const ACC = "(SELECT id FROM instagram_accounts WHERE tenant_id = ?)";
  const local = localParts(now, await getSetting<string>(env.DB, tenantId, "timezone", s.timezone));
  if (s.daily_report && local.hour === s.report_hour) {
    const last = await getSetting<string>(env.DB, tenantId, "notify_last_report_date", "");
    if (last !== local.date) {
      await setSetting(env.DB, tenantId, "notify_last_report_date", local.date);
      await sendTelegram(env, tenantId, await buildDailyReport(env.DB, tenantId, now), s);
    }
  }
  // Weekly report: Saturday (the end of the Saudi week) at the same local hour as the daily report.
  if (s.weekly_report && local.hour === s.report_hour && local.weekday === 6) {
    const last = await getSetting<string>(env.DB, tenantId, "notify_last_weekly_date", "");
    if (last !== local.date) {
      await setSetting(env.DB, tenantId, "notify_last_weekly_date", local.date);
      const tz = await getSetting<string>(env.DB, tenantId, "timezone", s.timezone);
      const domain = serviceDomain(env);
      const r = await weeklyReport(env.DB, tenantId, tzOffsetMinutes(tz || "Asia/Riyadh", now), now);
      await sendTelegram(env, tenantId, weeklyText(r, domain ? `https://${domain}/#/report` : undefined), s);
    }
  }
  // Failure/spike checks every 10 minutes (not every cron minute) to stay far below the free D1 read quota.
  if (Math.floor(now / 300_000) % 2 !== 0) return;
  if (s.alert_failures) {
    const f = await first<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM action_jobs WHERE account_id IN ${ACC} AND is_demo = 0 AND status IN ('failed','uncertain') AND updated_at >= ?`, tenantId, now - 3_600_000);
    if ((f?.n ?? 0) >= 3) await notify(env, tenantId, "failures", `⚠️ ${f!.n} رسائل فشلت أو نتيجتها غير مؤكدة خلال الساعة الأخيرة. افتح «السجل» في التطبيق للتفاصيل.`);
  }
  if (s.alert_usage && tenantId === OWNER_TENANT) {
    // Storage (database, R2) once an hour: an early warning at 70%.
    if (Math.floor(now / 300_000) % 12 === 0) {
      const plan = await cfPlan(env.DB, now, env);
      const p = await platformUsage(env.DB, !!env.MEDIA, now, await cloudflareUsage(env, now, false, undefined, plan.cycleStart ?? undefined).catch(() => null), plan.paid);
      const full = p.meters.filter((x) => x.pct >= (["requests", "writes", "reads"].includes(x.key) ? 80 : 70));
      if (full.length) await notify(env, tenantId, "usage", plan.paid ? `⚠️ اقتربت مما تشمله باقة Cloudflare: ${full.map((x) => `${x.label} ${x.pct}%`).join("، ")}. الخدمة ما تتوقف، بس الزيادة تنحسب. التفاصيل في «الاستهلاك».` : `⚠️ اقتربت من حد Cloudflare المجاني: ${full.map((x) => `${x.label} ${x.pct}%`).join("، ")}. التفاصيل في «الاستهلاك» بلوحة الإدارة.`);
      // The service domain: warn from 30 days before it expires.
      const d = await domainInfo(env, now).catch(() => null);
      const left = d?.expires_at ? Math.floor((d.expires_at - now) / 86_400_000) : null;
      if (left !== null && left <= 30) await notify(env, tenantId, "domain", `⏰ الدومين ${d!.name} ينتهي بعد ${left} يوم — جدّده${d!.registrar ? ` من ${d!.registrar}` : ""}، لأن انتهاءه يوقف الموقع والردود.`);
    }
    // The daily free limit only exists on the free plan.
    const u = (await cfPlan(env.DB, now)).paid ? null : await estimateUsage(env.DB, now);
    const worst = !u ? null : u.writes.pct >= u.requests.pct ? { name: "عمليات الكتابة في قاعدة البيانات", ...u.writes } : { name: "الطلبات", ...u.requests };
    if (worst && worst.pct >= 80) {
      await notify(
        env,
        tenantId,
        "usage",
        `⚠️ اقتربت من الحد المجاني اليومي في Cloudflare: ${worst.name} ≈ ${worst.pct}% (تقديري). عند بلوغ 100% تتوقف الردود حتى 03:00 بتوقيت السعودية ثم تكمل تلقائيًا، ويسترجع النظام التعليقات الفائتة.`,
      );
    }
  }
  if (s.alert_spike) {
    const c = await first<{ n: number }>(env.DB, `SELECT COUNT(*) AS n FROM conversation_flows WHERE account_id IN ${ACC} AND is_demo = 0 AND created_at >= ?`, tenantId, now - 3_600_000);
    if ((c?.n ?? 0) >= s.spike_per_hour) await notify(env, tenantId, "spike", `🔥 تفاعل كبير: ${c!.n} شخص تفاعلوا مع أتمتتك خلال الساعة الأخيرة.`);
  }
}
