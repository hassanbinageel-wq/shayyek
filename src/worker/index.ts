import { runNextMedia } from "./services/next-media";
import { runScopeAlerts } from "./services/scopealert";
import { createApp } from "./app";
import { runFollowRecheck } from "./services/retention";
import { runInsights } from "./services/insights";
import { cleanupScheduledFiles, runPublisher } from "./services/publish";
import { dailyProductResync, refreshStoreTokens } from "./services/salla";
import type { Env } from "./env";
import { all, getSetting, OWNER_TENANT, run } from "./lib/db";
import { runQueue } from "./engine/executor";
import { engineContext, ensureWebhookSubscriptions, refreshAccountProfiles, refreshExpiringTokens } from "./services/account";
import { sanitize } from "./meta/client";
import { notifyEndedSubscriptions, notifyReferralRewards, remindExpiringSubscriptions, runNotifications, runPlanAlerts } from "./services/notify";
import { autoRecover } from "./services/recover";
import { runRestock } from "./services/restock";
import { runSystemWatch } from "./services/watch";
import { runWelcomeMessages } from "./services/welcome";
import { cleanupSupportFiles } from "./services/support";
import { refreshDisposableDomains } from "./lib/disposable";
import { runLammas } from "./engine/lamma";
import { closeRaces } from "./engine/race";
import { cfPlan } from "./services/usage";
import { fullRun } from "./lib/turns";
import { runMonthlyReports } from "./services/monthlyreport";

const app = createApp();

/** Marks stale flows as expired and cancels their pending jobs. */
export async function expireFlows(db: D1Database, now = Date.now()): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE action_jobs SET status = 'cancelled', last_error = 'flow expired', updated_at = ?
         WHERE status IN ('pending','retry_scheduled') AND flow_id IN (
           SELECT id FROM conversation_flows WHERE expires_at < ? AND state NOT IN ('content_sent','verification_unavailable','expired','failed','cancelled'))`,
      )
      .bind(now, now),
    db
      .prepare(
        `UPDATE conversation_flows SET state = 'expired', state_reason = 'flow_ttl', updated_at = ?
         WHERE expires_at < ? AND state NOT IN ('content_sent','verification_unavailable','expired','failed','cancelled')`,
      )
      .bind(now, now),
  ]);
}

/**
 * Retention policy:
 *  - personal text is scrubbed after `retention_days`;
 *  - rows that carry dedup keys (events, jobs) are only deleted after max(retention, dedup_retention) days,
 *    so duplicate protection keeps working for the whole window in which Meta may redeliver.
 */
export async function cleanup(db: D1Database, now = Date.now(), slice?: number): Promise<void> {
  // Each customer's data follows that customer's retention settings.
  const tenants = await all<{ id: number }>(db, "SELECT id FROM tenants WHERE (? IS NULL OR id % 60 = ?) ORDER BY id", slice ?? null, slice ?? null);
  for (const t of tenants) await cleanupTenant(db, t.id, now);
  if (slice !== undefined && slice !== 17) return;
  // Events of Instagram accounts that no customer has (never connected or removed): the owner's retention.
  const retention = await getSetting(db, OWNER_TENANT, "retention_days", 90);
  const dedup = await getSetting(db, OWNER_TENANT, "dedup_retention_days", 30);
  const orphan = "account_ig_id NOT IN (SELECT ig_user_id FROM instagram_accounts)";
  await db.batch([
    db.prepare(`UPDATE webhook_events SET text = NULL, sender_username = NULL, payload = '{}' WHERE ${orphan} AND received_at < ? AND payload != '{}'`).bind(now - retention * 86_400_000),
    db.prepare(`DELETE FROM webhook_events WHERE ${orphan} AND received_at < ?`).bind(now - Math.max(retention, dedup) * 86_400_000),
    db.prepare("DELETE FROM sessions WHERE expires_at < ? OR revoked_at < ?").bind(now, now - 86_400_000),
    db.prepare("DELETE FROM oauth_states WHERE expires_at < ?").bind(now),
    db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(now - 86_400_000),
    db.prepare("DELETE FROM audit_logs WHERE at < ?").bind(now - 365 * 86_400_000),
    db.prepare("DELETE FROM media_cache WHERE kind = 'story' AND expires_at < ? AND media_id NOT IN (SELECT media_id FROM media_insights)").bind(now - 7 * 86_400_000),
    db.prepare("DELETE FROM media_insights WHERE captured_at < ?").bind(now - 400 * 86_400_000),
    db.prepare("DELETE FROM account_insights WHERE captured_at < ?").bind(now - 400 * 86_400_000),
    db.prepare("DELETE FROM app_notifications WHERE expires_at < ? OR (expires_at IS NULL AND created_at < ?)").bind(now, now - 30 * 86_400_000),
    db.prepare("DELETE FROM password_resets WHERE created_at < ?").bind(now - 7 * 86_400_000),
    db.prepare("DELETE FROM email_codes WHERE expires_at < ?").bind(now - 86_400_000),
    db.prepare("DELETE FROM owner_message_receipts WHERE owner_message_id IN (SELECT id FROM owner_messages WHERE created_at < ?)").bind(now - 365 * 86_400_000),
    db.prepare("DELETE FROM owner_messages WHERE created_at < ?").bind(now - 365 * 86_400_000),
  ]);
}

async function cleanupTenant(db: D1Database, tenantId: number, now: number): Promise<void> {
  const retention = await getSetting(db, tenantId, "retention_days", 90);
  const dedup = await getSetting(db, tenantId, "dedup_retention_days", 30);
  const scrubBefore = now - retention * 86_400_000;
  const deleteBefore = now - Math.max(retention, dedup) * 86_400_000;
  const ACC = "(SELECT id FROM instagram_accounts WHERE tenant_id = ?)";
  const IG = "(SELECT ig_user_id FROM instagram_accounts WHERE tenant_id = ?)";
  const PART = `(SELECT id FROM participants WHERE account_id IN ${ACC})`;
  await db.batch([
    db.prepare(`UPDATE webhook_events SET text = NULL, sender_username = NULL, payload = '{}' WHERE account_ig_id IN ${IG} AND received_at < ? AND payload != '{}'`).bind(tenantId, scrubBefore),
    db.prepare(`DELETE FROM webhook_events WHERE account_ig_id IN ${IG} AND received_at < ?`).bind(tenantId, deleteBefore),
    db.prepare(`DELETE FROM action_attempts WHERE job_id IN (SELECT id FROM action_jobs WHERE account_id IN ${ACC}) AND started_at < ?`).bind(tenantId, scrubBefore),
    db.prepare(`DELETE FROM action_jobs WHERE account_id IN ${ACC} AND updated_at < ? AND status IN ('accepted','failed','cancelled','uncertain')`).bind(tenantId, deleteBefore),
    db.prepare(`DELETE FROM follow_checks WHERE participant_id IN ${PART} AND checked_at < ?`).bind(tenantId, scrubBefore),
    db.prepare(`DELETE FROM messages WHERE participant_id IN ${PART} AND created_at < ?`).bind(tenantId, scrubBefore),
    db
      .prepare(`DELETE FROM conversation_flows WHERE account_id IN ${ACC} AND updated_at < ? AND state IN ('content_sent','verification_unavailable','expired','failed','cancelled')`)
      .bind(tenantId, scrubBefore),
    db.prepare(`DELETE FROM participants WHERE account_id IN ${ACC} AND updated_at < ? AND id NOT IN (SELECT participant_id FROM conversation_flows)`).bind(tenantId, scrubBefore),
    // Facebook Page: raw events, Messenger conversations, then the reply log (it carries the dedup keys).
    db.prepare("DELETE FROM facebook_events WHERE page_id IN (SELECT page_id FROM facebook_pages WHERE tenant_id = ?) AND received_at < ?").bind(tenantId, scrubBefore),
    db.prepare("DELETE FROM fb_messages WHERE participant_id IN (SELECT id FROM fb_participants WHERE tenant_id = ?) AND created_at < ?").bind(tenantId, scrubBefore),
    db.prepare("DELETE FROM fb_participants WHERE tenant_id = ? AND MAX(created_at, COALESCE(last_message_at, 0), COALESCE(last_user_message_at, 0)) < ?").bind(tenantId, scrubBefore),
    db.prepare("DELETE FROM facebook_replies WHERE tenant_id = ? AND created_at < ?").bind(tenantId, deleteBefore),
    // WhatsApp number: the same.
    db.prepare("DELETE FROM whatsapp_events WHERE phone_number_id IN (SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id = ?) AND received_at < ?").bind(tenantId, scrubBefore),
    db.prepare("DELETE FROM wa_messages WHERE participant_id IN (SELECT id FROM wa_participants WHERE tenant_id = ?) AND created_at < ?").bind(tenantId, scrubBefore),
    db.prepare("DELETE FROM wa_participants WHERE tenant_id = ? AND MAX(created_at, COALESCE(last_message_at, 0), COALESCE(last_user_message_at, 0)) < ?").bind(tenantId, scrubBefore),
    db.prepare("DELETE FROM whatsapp_replies WHERE tenant_id = ? AND created_at < ?").bind(tenantId, deleteBefore),
  ]);
}

/** The crons of wrangler.jsonc: every minute the chores (default); the queue alone, twice every minute; the daily hour. */
export const QUEUE_CRONS = ["*/2 * * * *", "1-59/2 * * * *", "*/3 * * * *", "1-59/3 * * * *", "2-59/3 * * * *"];
/** Together: once every minute. */
export const ALERT_CRONS = ["*/4 * * * *", "1-59/4 * * * *", "2-59/4 * * * *", "3-59/4 * * * *"];
export const DAILY_CRON = "* 3 * * *";

/** One run for the queue only: several accounts at once, stopping well inside a run's limits (time, queries, requests). */
export async function runQueueOnly(env: Env, o: { deadlineMs?: number; context?: typeof engineContext } = {}): Promise<{ processed: number; queries: number }> {
  const run = fullRun(env, o.context ?? engineContext);
  const r = await runQueue(run.ctx, { lanes: 5, maxJobs: 200, includeDemo: false, deadlineMs: o.deadlineMs ?? 45_000, budget: run.budget });
  return { processed: r.processed, queries: run.queries() };
}

/** Notices and reports to the customers and the owner. A run of its own on the paid plan: it grows with the number of customers. */
async function runAlerts(env: Env): Promise<void> {
  await runNotifications(env).catch((e) => console.error("notifications", sanitize(String(e))));
  await runPlanAlerts(env, Date.now(), true).catch((e) => console.error("plan alerts", sanitize(String(e))));
  // An Instagram account connected without all the permissions: one message to the customer after 15 minutes.
  await runScopeAlerts(env).catch((e) => console.error("scope alerts", sanitize(String(e))));
  await notifyEndedSubscriptions(env).catch((e) => console.error("ended subscriptions", sanitize(String(e))));
  await notifyReferralRewards(env).catch((e) => console.error("referral notices", sanitize(String(e))));
  // A thank-you message on the bell ~5 minutes after a customer signs up.
  await runWelcomeMessages(env).catch((e) => console.error("welcome", sanitize(String(e))));
  // «كم جابت لك شيّك» by email when a customer's 30-day cycle ends (a few customers per minute).
  await runMonthlyReports(env).catch((e) => console.error("monthly report", sanitize(String(e))));
  // Every 10 minutes: problems hitting the whole service → the owner (bell + Telegram).
  await runSystemWatch(env).catch((e) => console.error("system watch", sanitize(String(e))));
}

/** Daily maintenance, over an hour: each minute the customers of that minute, and once (minute 17) what is for everyone. */
export async function runDaily(env: Env, minute: number): Promise<void> {
  const step = (name: string, p: Promise<unknown>) => p.catch((e) => console.error(name, sanitize(String(e))));
  await step("token refresh", refreshExpiringTokens(env, minute));
  await step("webhook check", ensureWebhookSubscriptions(env, minute));
  await step("profile refresh", refreshAccountProfiles(env, undefined, minute));
  await step("cleanup", cleanup(env.DB, Date.now(), minute));
  await step("store tokens", refreshStoreTokens(env, undefined, undefined, minute));
  if (minute !== 17) return;
  await step("read cache", run(env.DB, "DELETE FROM read_cache WHERE at < ?", Date.now() - 86_400_000));
  await step("schedule files", cleanupScheduledFiles(env));
  await step("support files", cleanupSupportFiles(env));
  await step("expiry reminders", remindExpiringSubscriptions(env));
  await step("disposable domains", refreshDisposableDomains(env.DB));
}

export default {
  fetch: app.fetch,

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const now = controller.scheduledTime;
    const minute = new Date(now).getUTCMinutes();
    if (controller.cron === DAILY_CRON) {
      ctx.waitUntil(runDaily(env, minute));
      return;
    }
    const alone = QUEUE_CRONS.includes(controller.cron) || ALERT_CRONS.includes(controller.cron);
    // The chores' run asks Cloudflare again once a day; the others use what it wrote down.
    const paid = (await cfPlan(env.DB, Date.now(), alone ? undefined : env).catch(() => null))?.paid ?? false;
    if (alone) {
      // The queue on its own, with a run's whole allowance (the free plan's allowance only fits the run below).
      if (paid && ALERT_CRONS.includes(controller.cron)) await runAlerts(env);
      else if (paid) await runQueueOnly(env).catch((e) => console.error("queue run", sanitize(String(e))));
      return;
    }
    // How many customers fit in one minute of each hourly round (the rest take turns).
    const fit = paid ? 6 : 2;
    // Every minute: durable queue processing.
    let used = 0;
    const limit = paid ? 300 : 44; // Workers Free: 50 external subrequests per invocation
    const ectx = engineContext(env, () => used++);
    await expireFlows(env.DB);
    // Once an hour: pick up comments whose webhook never arrived (quota reached, outage, Meta stopped retrying).
    // Each customer has its own minute in the hour (the owner keeps minute 7).
    await autoRecover(env, ectx, minute, fit).catch((e) => console.error("recover", sanitize(String(e))));
    // «المنشور القادم فقط»: attach waiting campaigns to the first item published since they were turned on.
    await runNextMedia(ectx, minute, paid ? 12 : 4).catch((e) => console.error("next media", sanitize(String(e))));
    // Optional follow re-check for retention analytics (off unless the customer enables it; few people per hour).
    await runFollowRecheck(env, ectx, minute, fit).catch((e) => console.error("follow recheck", sanitize(String(e))));
    // Scheduled publishing: one step per due post (containers, status checks, publish).
    await runPublisher(env, () => used++, paid ? 4 : 1).catch((e) => console.error("publisher", sanitize(String(e))));
    // Store products: a daily safety re-read per store (webhooks keep them current in between).
    await dailyProductResync(env, minute).catch((e) => console.error("store resync", sanitize(String(e))));
    // Instagram insights snapshots, hourly per customer (only accounts that granted the insights permission).
    await runInsights(env, minute, () => used++, fit).catch((e) => console.error("insights", sanitize(String(e))));
    // «لمّة»: the ones whose time is over, and the next messages of the completed ones.
    await runLammas(ectx).catch((e) => console.error("lamma", sanitize(String(e))));
    await closeRaces(ectx).catch((e) => console.error("race", sanitize(String(e))));
    await runQueue(ectx, {
      maxJobs: paid ? 5 : 25, // paid: the queue has its own runs, this one keeps its allowance for the chores
      includeDemo: false,
      deadlineMs: 25_000,
      budget: { used: () => used, limit }, // shared with recovery/alerts
    }).catch((e) => console.error("queue", sanitize(String(e))));
    // "Back in stock" messages to people who asked (within Instagram's 24-hour window), with what the queue left.
    used += await runRestock(env, limit - used).catch((e) => (console.error("restock", sanitize(String(e))), 0));
    if (!paid) await runAlerts(env);
    await run(env.DB, "DELETE FROM rate_limits WHERE window_start < ?", Date.now() - 86_400_000).catch(() => undefined);
  },
} satisfies ExportedHandler<Env>;
