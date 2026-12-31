import { parseTiers, racePlaces, tierOf } from "../../shared/race";
import { all, first, run } from "../lib/db";
import { transitionFlow, type CampaignRow, type EngineContext, type FlowRow } from "./context";
import { enqueue } from "./jobs";

/** All prizes gone and nothing for the ones after them: the post is free for the other automations. */
export const raceFull = (c: CampaignRow) => !!c.race && !c.race_rest && c.race_count >= racePlaces(parseTiers(c.race_tiers));

/** Someone commented: they take the next place, and its prize is sent at once. */
export async function joinRace(ctx: EngineContext, c: CampaignRow, flow: FlowRow): Promise<void> {
  const tiers = parseTiers(c.race_tiers);
  const places = racePlaces(tiers);
  const demo = flow.is_demo === 1; // the simulator shows the first place and takes none
  let rank: number | undefined = demo ? 1 : undefined;
  let fresh = false;
  let code: string | null = null;
  if (!demo) {
    // Their message failed before: they keep the place and the code they had.
    const had = await first<{ r: number; code: string | null }>(ctx.db, "SELECT race_rank AS r, race_code AS code FROM conversation_flows WHERE +campaign_id = ? AND participant_id = ? AND is_demo = 0 AND race_rank IS NOT NULL ORDER BY id LIMIT 1", c.id, flow.participant_id);
    rank = had?.r;
    code = had?.code ?? null;
    if (!rank) {
      // One statement: two comments arriving together can not take the same place, nor one more than there are.
      rank = (await first<{ r: number }>(ctx.db, "UPDATE campaigns SET race_count = race_count + 1 WHERE id = ? AND (race_rest = 1 OR race_count < ?) RETURNING race_count AS r", c.id, places))?.r;
      fresh = true;
    }
  }
  if (!rank) return void (await transitionFlow(ctx, flow, "cancelled", {}, "race_full"));
  const won = tierOf(tiers, rank);
  if (demo) code = won?.code ?? null;
  else if (fresh && won?.code) {
    // The place gives the code, so two people never get one. If the list was changed back (undo) to one with a code
    // already sent, the next code nobody has.
    const sent = new Set((await all<{ code: string }>(ctx.db, "SELECT DISTINCT race_code AS code FROM conversation_flows WHERE campaign_id = ? AND is_demo = 0 AND race_code IS NOT NULL", c.id)).map((x) => x.code));
    code = sent.has(won.code) ? won.tier.codes?.find((x) => !sent.has(x)) ?? null : won.code;
  }
  if (!(await transitionFlow(ctx, flow, "delivering", { race_rank: rank, race_prize: won?.tier.prize ?? null, race_code: code }))) return;
  const common = { accountId: flow.account_id, flowId: flow.id, campaignId: c.id, isDemo: demo };
  await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "content", dedupKey: `deliver:${flow.id}` }, ctx.now());
  if (!fresh) return;
  if (c.race_public && won?.last && flow.source_comment_id) {
    await enqueue(ctx.db, { ...common, kind: "public_reply", purpose: "race", dedupKey: `public_reply:${flow.source_comment_id}` }, ctx.now());
  }
  if (rank === places) await ctx.notify?.(c.tenant_id, "delivery", `🏁 خلصت جوائز «${c.name}»: فاز ${places} شخص. أسماؤهم في «الفايزين»`);
}

/** Every minute: one whose prizes are gone is switched off once its last messages are out. */
export async function closeRaces(ctx: EngineContext): Promise<void> {
  const rows = await all<CampaignRow>(ctx.db, "SELECT * FROM campaigns WHERE race = 1 AND race_rest = 0 AND race_count > 0 AND status = 'active' AND deleted_at IS NULL");
  for (const c of rows) {
    if (!raceFull(c)) continue;
    await run(
      ctx.db,
      `UPDATE campaigns SET status = 'paused', updated_at = ? WHERE id = ? AND status = 'active' AND race_count = ? AND race_tiers IS ?
         AND NOT EXISTS (SELECT 1 FROM conversation_flows WHERE campaign_id = ? AND is_demo = 0 AND state IN ('trigger_received','delivering','ready_to_deliver'))
         AND NOT EXISTS (SELECT 1 FROM action_jobs WHERE campaign_id = ? AND is_demo = 0 AND status IN ('pending','processing','retry_scheduled'))`,
      ctx.now(), c.id, c.race_count, c.race_tiers, c.id, c.id,
    );
  }
}
