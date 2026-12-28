import type { AccountRow, CampaignRow, EngineContext } from "../engine/context";
import { all, first, run } from "../lib/db";
import type { MediaItem } from "../meta/types";
import { cacheMediaStmt } from "./media";

type NextCampaign = Pick<CampaignRow, "id" | "type" | "auto_new_since">;

/**
 * «المنشور القادم فقط»: attaches the campaign to the FIRST post/reel (or story) published after `auto_new_since`.
 * Reads what is live on the account now, so a later post never takes the place of the first one, whichever gets the
 * first comment. `seen` is an item we already know was published after the start (it counts even if the list lags).
 * Returns the attached item's id, or null while nothing new was published.
 */
export async function attachNextMedia(ctx: EngineContext, c: NextCampaign, account: AccountRow, seen?: { id: string; posted_at: number }): Promise<string | null> {
  if (!c.auto_new_since) return null;
  const token = await ctx.getAccessToken(account);
  const client = ctx.meta(account.is_demo === 1);
  const story = c.type === "story_reply";
  const r = !token ? null : story ? await client.listStories?.(token) : await client.listMedia?.(token);
  const since = Math.floor(c.auto_new_since / 1000) * 1000; // Meta's timestamps have whole seconds
  const items: Array<{ id: string; at: number; item?: MediaItem }> = (r?.ok ? r.data.data ?? [] : [])
    .map((m) => ({ id: m.id, at: m.timestamp ? Date.parse(m.timestamp) : NaN, item: m }))
    .filter((m) => Number.isFinite(m.at) && m.at >= since);
  if (seen && !items.some((m) => m.id === seen.id)) items.push({ id: seen.id, at: seen.posted_at });
  const next = items.sort((a, b) => a.at - b.at)[0];
  if (!next) return null;
  if (next.item) await cacheMediaStmt(ctx.db, account.id, next.item, story ? "story" : "media", ctx.now()).run();
  // One item only: two events at the same moment cannot attach two.
  await run(
    ctx.db,
    "INSERT INTO campaign_media (campaign_id, media_id) SELECT ?1, ?2 WHERE NOT EXISTS (SELECT 1 FROM campaign_media WHERE campaign_id = ?1)",
    c.id,
    next.id,
  );
  return next.id;
}

/**
 * Every minute: campaigns still waiting for their next post are checked about every 5 minutes, so the customer sees
 * what it attached to without waiting for the first comment. A few accounts per run (one API read per campaign).
 */
export async function runNextMedia(ctx: EngineContext, minute: number, limit = 4): Promise<number> {
  const rows = await all<{ id: number; tenant_id: number; type: CampaignRow["type"]; auto_new_since: number }>(
    ctx.db,
    `SELECT c.id, c.tenant_id, c.type, c.auto_new_since FROM campaigns c JOIN tenants t ON t.id = c.tenant_id AND t.status = 'active'
      WHERE c.next_media_only = 1 AND c.status = 'active' AND c.deleted_at IS NULL AND c.auto_new_since IS NOT NULL AND c.id % 5 = ?
        AND NOT EXISTS (SELECT 1 FROM campaign_media m WHERE m.campaign_id = c.id)
      ORDER BY RANDOM() LIMIT ?`,
    minute % 5,
    limit,
  );
  let attached = 0;
  for (const c of rows) {
    const account = await first<AccountRow>(ctx.db, "SELECT * FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 AND status = 'active' ORDER BY id LIMIT 1", c.tenant_id);
    if (account && (await attachNextMedia(ctx, c, account))) attached++;
  }
  return attached;
}
