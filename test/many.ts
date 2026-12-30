import { DB, seedAccount, seedCampaign } from "./helpers";
import { storeEvents } from "../src/worker/services/webhook";
import type { NormalizedEvent } from "../src/worker/meta/webhook-parse";

/** Customers 2..n+1 on the top plan, each with an Instagram account («ig<tenant>») and one running automation. */
export async function seedMany(n: number) {
  const acc = await seedAccount();
  const cid = await seedCampaign({ keywords: [{ keyword: "كورس" }] });
  const now = Date.now();
  await DB.prepare(
    `WITH RECURSIVE x(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM x WHERE i <= ?)
     INSERT INTO tenants (id, name, is_owner, status, plan_id, plan_started_at, plan_expires_at, created_at, updated_at)
     SELECT i, 'c' || i, 0, 'active', (SELECT id FROM plans WHERE limits LIKE '%"recover":true%' ORDER BY id LIMIT 1), ?, ?, ?, ? FROM x`,
  ).bind(n, now - 86_400_000, now + 20 * 86_400_000, now, now).run();
  await DB.prepare(
    `INSERT INTO instagram_accounts (tenant_id, ig_user_id, app_scoped_id, username, status, token_ciphertext, token_iv, created_at, updated_at)
     SELECT t.id, 'ig' || t.id, 'app' || t.id, 'shop' || t.id, 'active', 'x', 'y', ?, ? FROM tenants t WHERE t.id > 1`,
  ).bind(now, now).run();
  const cols = (await DB.prepare("SELECT name FROM pragma_table_info('campaigns') WHERE name NOT IN ('id','tenant_id')").all<any>()).results.map((r) => r.name).join(", ");
  await DB.prepare(`INSERT INTO campaigns (tenant_id, ${cols}) SELECT t.id, ${cols.split(", ").map((c) => "c." + c).join(", ")} FROM tenants t JOIN campaigns c ON c.id = ? WHERE t.id > 1`).bind(cid).run();
  await DB.prepare("INSERT INTO campaign_keywords (campaign_id, keyword, kind, match_type) SELECT id, 'كورس', 'include', 'contains' FROM campaigns WHERE id != ?").bind(cid).run();
  const rows = (await DB.prepare("SELECT id, tenant_id FROM instagram_accounts").all<any>()).results;
  return { owner: acc, account: new Map<number, number>(rows.map((r) => [r.tenant_id, r.id])) };
}

export const comment = (tenant: number, i: number, time = Date.now()): NormalizedEvent =>
  ({ kind: "comment", dedupKey: `comment:c${tenant}_${i}`, accountIgId: `ig${tenant}`, senderId: `p${tenant}_${i}`, senderUsername: `u${tenant}_${i}`, text: "كورس", mediaId: `m${tenant}`, commentId: `c${tenant}_${i}`, time }) as NormalizedEvent;

export async function arrive(events: NormalizedEvent[], now = Date.now()) {
  for (let i = 0; i < events.length; i += 40) await storeEvents(DB, events.slice(i, i + 40), { now });
}
