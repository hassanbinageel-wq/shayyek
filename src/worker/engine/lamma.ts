import { LAMMA_JOINED, lammaCodesNeeded, lammaReplyEvery, codeList } from "../../shared/lamma";
import { all, first, getSetting, run } from "../lib/db";
import { getEntitlement } from "../services/plans";
import { loadCampaign, transitionFlow, type CampaignRow, type EngineContext, type FlowRow } from "./context";
import { enqueue } from "./jobs";

const DAY = 86_400_000;
/** Messages of one lamma waiting in the shared queue at a time, so a big one never holds up other customers. */
const BATCH = 12;

/** The people of the current round (each counted once), as SQL over `c` = the campaign. */
export const LAMMA_COUNT_SQL =
  "(SELECT COUNT(DISTINCT f.participant_id) FROM conversation_flows f WHERE f.campaign_id = c.id AND f.is_demo = 0 AND f.state != 'cancelled' AND f.created_at >= COALESCE(c.lamma_started_at, 0))";

export async function lammaCount(db: D1Database, id: number): Promise<number> {
  return (await first<{ n: number }>(db, `SELECT ${LAMMA_COUNT_SQL} AS n FROM campaigns c WHERE c.id = ?`, id))?.n ?? 0;
}

/** Turned on: the clock starts now, or goes on if this round was only paused. One that was wrapped up starts a new round. */
export async function startLamma(db: D1Database, id: number, now: number): Promise<void> {
  await run(
    db,
    `UPDATE campaigns SET lamma_started_at = ?, lamma_ends_at = ? + lamma_days * ${DAY}, lamma_completed_at = NULL, lamma_closed_at = NULL
     WHERE id = ? AND lamma = 1 AND (lamma_started_at IS NULL OR lamma_closed_at IS NOT NULL)`,
    now, now, id,
  );
}

/** The delivery job of one joined person (its own key per activation: a pause cancels jobs, turning on sends again). */
export async function deliverJoined(ctx: EngineContext, c: CampaignRow, flow: FlowRow): Promise<boolean> {
  if (!(await transitionFlow(ctx, flow, "delivering"))) return false;
  await enqueue(
    ctx.db,
    { kind: "send_message", purpose: "content", accountId: flow.account_id, flowId: flow.id, campaignId: c.id, isDemo: flow.is_demo === 1, dedupKey: `deliver:${flow.id}:${c.activated_at ?? 0}` },
    ctx.now(),
  );
  return true;
}

/** Someone joined with a comment: nothing is sent until the number is reached (the simulator shows the message at once). */
export async function joinLamma(ctx: EngineContext, c: CampaignRow, flow: FlowRow): Promise<void> {
  if (flow.is_demo) return void (await deliverJoined(ctx, c, flow));
  await transitionFlow(ctx, flow, "trigger_received", {}, LAMMA_JOINED);
  await settleLamma(ctx, c.id);
  const target = c.lamma_target ?? 0;
  const count = await lammaCount(ctx.db, c.id);
  if (c.lamma_public && count < target && count % lammaReplyEvery(target) === 0 && flow.source_comment_id) {
    await enqueue(ctx.db, { kind: "public_reply", purpose: "lamma", accountId: flow.account_id, flowId: flow.id, campaignId: c.id, dedupKey: `public_reply:${flow.source_comment_id}` }, ctx.now());
  }
}

/**
 * One code per person, for a round that missed its number: everyone waiting gets the next unused code, by order of
 * joining. One transaction, so two runs at the same time can not give a code twice.
 */
async function giveCodes(db: D1Database, id: number): Promise<void> {
  await db.batch([
    db.prepare(
      `UPDATE conversation_flows SET race_code = g.code FROM (
         SELECT w.id, u.code FROM
           (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS n FROM conversation_flows WHERE campaign_id = ?1 AND is_demo = 0 AND state = 'trigger_received' AND race_code IS NULL) w
           JOIN (SELECT j.value AS code, ROW_NUMBER() OVER (ORDER BY j.key) AS n FROM campaigns c, json_each(c.lamma_fallback_codes) j
                  WHERE c.id = ?1 AND j.value NOT IN (SELECT value FROM json_each(COALESCE(c.lamma_fallback_used, '[]')))) u ON u.n = w.n
       ) g WHERE conversation_flows.id = g.id`,
    ).bind(id),
    db.prepare(
      `UPDATE campaigns SET lamma_fallback_used = (SELECT json_group_array(v) FROM (
         SELECT value AS v FROM json_each(COALESCE(campaigns.lamma_fallback_used, '[]'))
         UNION SELECT race_code FROM conversation_flows WHERE campaign_id = ?1 AND is_demo = 0 AND race_code IS NOT NULL))
       WHERE id = ?1`,
    ).bind(id),
  ]);
}

/** A new round with codes of one person each needs enough that nobody got before: how many are missing (0 = fine). */
export function lammaCodesShort(c: { lamma?: number; lamma_fallback?: number; lamma_target?: number | null; lamma_fallback_codes?: string | null; lamma_fallback_used?: string | null; lamma_started_at?: number | null; lamma_closed_at?: number | null }): number {
  if (!c.lamma || !c.lamma_fallback || !c.lamma_fallback_codes || (c.lamma_started_at && !c.lamma_closed_at)) return 0;
  const used = new Set(codeList(c.lamma_fallback_used));
  return Math.max(0, lammaCodesNeeded(c.lamma_target) - codeList(c.lamma_fallback_codes).filter((x) => !used.has(x)).length);
}

/** Reached the number → the code to everyone who joined; time over → the smaller discount, or nothing; then it is closed. */
export async function settleLamma(ctx: EngineContext, id: number): Promise<void> {
  const now = ctx.now();
  let c = await loadCampaign(ctx.db, id);
  if (!c?.lamma || c.status !== "active" || c.deleted_at || !c.lamma_ends_at || c.lamma_closed_at) return;
  if (!c.lamma_completed_at && now < c.lamma_ends_at) {
    // One statement: two comments arriving together can not both complete it.
    const done = await run(
      ctx.db,
      `UPDATE campaigns AS c SET lamma_completed_at = ? WHERE c.id = ? AND c.status = 'active' AND c.lamma_completed_at IS NULL AND ${LAMMA_COUNT_SQL} >= c.lamma_target`,
      now, id,
    );
    if (!done.meta?.changes) return;
    c = { ...c, lamma_completed_at: now };
    await ctx.notify?.(c.tenant_id, "delivery", `🎉 اكتملت لمّة «${c.name}»: وصلتوا ${c.lamma_target} شخص، والكود يوصلهم الحين`);
  }
  // The plan ended or the automation is switched off: people keep their place until it is back.
  if (!(await getEntitlement(ctx.db, c.tenant_id, now)).active || !(await getSetting(ctx.db, c.tenant_id, "automation_enabled", true))) return;
  const waiting = "campaign_id = ? AND is_demo = 0 AND state = 'trigger_received'";
  if (!c.lamma_completed_at && !c.lamma_fallback) {
    await run(ctx.db, `UPDATE conversation_flows SET state = 'expired', state_reason = 'lamma_not_reached', updated_at = ? WHERE ${waiting}`, now, id);
  } else {
    const own = !c.lamma_completed_at && !!c.lamma_fallback_codes;
    if (own && (await first(ctx.db, `SELECT 1 AS x FROM conversation_flows WHERE ${waiting} AND race_code IS NULL LIMIT 1`, id))) {
      await giveCodes(ctx.db, id);
      // More people than codes (comments that arrived in the last second): a message without its code helps nobody.
      await run(ctx.db, `UPDATE conversation_flows SET state = 'expired', state_reason = 'lamma_no_code', updated_at = ? WHERE ${waiting} AND race_code IS NULL`, now, id);
    }
    const queued = (await first<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM action_jobs WHERE campaign_id = ? AND kind = 'send_message' AND is_demo = 0 AND status IN ('pending','processing','retry_scheduled')", id))?.n ?? 0;
    if (queued < BATCH) {
      const flows = await all<FlowRow>(
        ctx.db,
        `SELECT * FROM conversation_flows WHERE ${waiting} AND account_id IN (SELECT id FROM instagram_accounts WHERE status = 'active') ORDER BY id LIMIT ?`,
        id, BATCH - queued,
      );
      for (const f of flows) await deliverJoined(ctx, c, f);
    }
  }
  if (now < c.lamma_ends_at!) return;
  const closed = await run(
    ctx.db,
    `UPDATE campaigns SET lamma_closed_at = ?, status = 'paused', updated_at = ? WHERE id = ? AND status = 'active' AND lamma_closed_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM conversation_flows WHERE campaign_id = ? AND is_demo = 0 AND state IN ('trigger_received','delivering','ready_to_deliver'))
       AND NOT EXISTS (SELECT 1 FROM action_jobs WHERE campaign_id = ? AND kind = 'public_reply' AND is_demo = 0 AND status IN ('pending','processing','retry_scheduled'))`,
    now, now, id, id, id,
  );
  if (closed.meta?.changes && !c.lamma_completed_at) {
    await ctx.notify?.(c.tenant_id, "delivery", `⏳ انتهى وقت لمّة «${c.name}» وما اكتمل العدد (${await lammaCount(ctx.db, id)} من ${c.lamma_target})${c.lamma_fallback ? "، ووصلهم الخصم البديل" : ""}`);
  }
}

/** Every minute: the ones whose time is over, and the next messages of the completed ones. */
export async function runLammas(ctx: EngineContext): Promise<void> {
  const rows = await all<{ id: number }>(
    ctx.db,
    "SELECT id FROM campaigns WHERE lamma = 1 AND status = 'active' AND deleted_at IS NULL AND lamma_closed_at IS NULL AND (lamma_completed_at IS NOT NULL OR lamma_ends_at <= ?)",
    ctx.now(),
  );
  for (const r of rows) await settleLamma(ctx, r.id).catch((e) => console.error("lamma", r.id, String(e).slice(0, 200)));
}
