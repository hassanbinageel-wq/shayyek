import type { z } from "zod";
import type { simulateSchema } from "../../shared/schemas";
import { TERMINAL_FLOW_STATES } from "../../shared/states";
import type { Env } from "../env";
import { all, first, OWNER_TENANT, run } from "../lib/db";
import type { NormalizedEvent } from "../meta/webhook-parse";
import { runQueue } from "../engine/executor";
import { engineContext } from "./account";
import { storeEvents } from "./webhook";
import type { FlowRow } from "../engine/context";
import { evaluateMatch, type KeywordRule } from "../../shared/match";

export const DEMO_IG_ID = "demo_business";
/** Each customer has its own demo account (the owner keeps the original one). */
export const demoIgId = (tenantId: number) => (tenantId === OWNER_TENANT ? DEMO_IG_ID : `${DEMO_IG_ID}_t${tenantId}`);
const TERMINAL_SQL = TERMINAL_FLOW_STATES.map((s) => `'${s}'`).join(",");

async function ensureDemoAccount(db: D1Database, tenantId: number): Promise<number> {
  const now = Date.now();
  const igId = demoIgId(tenantId);
  await run(
    db,
    `INSERT OR IGNORE INTO instagram_accounts (tenant_id, ig_user_id, username, name, is_demo, status, webhook_status, follow_check_support, created_at, updated_at)
     VALUES (?, ?, 'hsn_demo', 'حساب تجريبي', 1, 'active', 'subscribed', 'supported', ?, ?)`,
    tenantId,
    igId,
    now,
    now,
  );
  return (await first<{ id: number }>(db, "SELECT id FROM instagram_accounts WHERE ig_user_id = ? AND tenant_id = ?", igId, tenantId))!.id;
}

/**
 * Runs a scenario through the REAL pipeline (event store → queue → engine) using demo rows
 * (is_demo = 1) and the DemoMetaClient, so nothing is ever sent to Instagram.
 */
export async function simulate(env: Env, tenantId: number, input: z.infer<typeof simulateSchema>) {
  const db = env.DB;
  const now = Date.now();
  if (input.campaign_id && !(await first(db, "SELECT 1 FROM campaigns WHERE id = ? AND tenant_id = ?", input.campaign_id, tenantId))) {
    return { ok: false, error: "الأتمتة غير موجودة" };
  }
  const accountId = await ensureDemoAccount(db, tenantId);
  // Per account: the demo Meta client finds the test person by this id, so two accounts that both test with
  // «sim_user» must not share (or read) each other's consent and follow script.
  const igsid = `demo_t${tenantId}_${input.participant}`;

  if (input.reset) {
    await db.batch([
      db.prepare("DELETE FROM conversation_flows WHERE account_id = ? AND participant_id IN (SELECT id FROM participants WHERE account_id = ? AND igsid = ?)").bind(accountId, accountId, igsid),
      db.prepare("DELETE FROM messages WHERE participant_id IN (SELECT id FROM participants WHERE account_id = ? AND igsid = ?)").bind(accountId, igsid),
      db.prepare("DELETE FROM participants WHERE account_id = ? AND igsid = ?").bind(accountId, igsid),
    ]);
  }
  await run(
    db,
    `INSERT INTO participants (account_id, igsid, username, is_demo, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(account_id, igsid) DO NOTHING`,
    accountId,
    igsid,
    input.participant,
    now,
    now,
  );
  if (input.script) {
    await run(db, "UPDATE participants SET demo_follow_script = ? WHERE account_id = ? AND igsid = ?", JSON.stringify({ ...input.script, idx: 0 }), accountId, igsid);
  }
  if (input.script?.known) {
    await run(db, "UPDATE participants SET consent_at = ?, last_user_message_at = ? WHERE account_id = ? AND igsid = ?", now - 3 * 86_400_000, now - 3 * 86_400_000, accountId, igsid);
  }
  if (input.script?.dm === "window_closed") {
    // Simulate an expired messaging window: last user message 25h ago.
    await run(db, "UPDATE participants SET last_user_message_at = ? WHERE account_id = ? AND igsid = ?", now - 25 * 3_600_000, accountId, igsid);
  }

  // A chosen campaign limited to specific posts/stories: simulate on one of ITS posts, otherwise the test event
  // would land on a demo post outside the campaign scope and be ignored ("media_not_in_scope").
  let scopedMedia: string | null = null;
  if (!input.media_id && input.campaign_id) {
    const m = await first<{ media_id: string }>(db, "SELECT media_id FROM campaign_media WHERE campaign_id = ? ORDER BY rowid LIMIT 1", input.campaign_id);
    scopedMedia = m?.media_id ?? null;
  } else if (!input.media_id && (input.event === "comment" || input.event === "story_reply")) {
    // «الأتمتة النشطة»: the test comment lands on a post of the newest active automation whose words match it, so an
    // automation limited to chosen posts answers like it does live (otherwise: no automation covers the test post).
    scopedMedia = await mediaForText(db, tenantId, input.event, input.text);
  }
  const uid = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const base = { accountIgId: demoIgId(tenantId), senderId: igsid, senderUsername: input.participant, time: now };
  let ev: NormalizedEvent;
  let forced: number | undefined;
  switch (input.event) {
    case "comment":
      ev = { ...base, kind: "comment", dedupKey: `comment:${uid}`, text: input.text, mediaId: input.media_id || scopedMedia || "demo_media_1", commentId: `demo_c_${uid}`, parentId: input.is_reply ? "demo_parent" : undefined };
      forced = input.campaign_id;
      break;
    case "story_reply":
      ev = { ...base, kind: "story_reply", dedupKey: `msg:${uid}`, mid: uid, text: input.text, storyId: input.media_id || scopedMedia || "demo_story_1" };
      forced = input.campaign_id;
      break;
    case "story_mention":
      ev = { ...base, kind: "story_mention", dedupKey: `msg:${uid}`, mid: uid };
      forced = input.campaign_id;
      break;
    case "message":
      ev = { ...base, kind: "message", dedupKey: `msg:${uid}`, mid: uid, text: input.text };
      break;
    case "menu_tap":
      // A tap on a menu option (the menu message shows its buttons; tapping one sends that option's reply).
      if (!input.payload) return { ok: false, error: "زر غير معروف" };
      ev = { ...base, kind: "postback", dedupKey: `postback:${uid}`, mid: uid, text: input.text || "زر", buttonPayload: input.payload };
      break;
    case "verify_button":
    case "start_button": {
      const flow = await first<FlowRow>(
        db,
        `SELECT f.* FROM conversation_flows f JOIN participants p ON p.id = f.participant_id
          WHERE p.account_id = ? AND p.igsid = ? AND f.state NOT IN (${TERMINAL_SQL}) ORDER BY f.updated_at DESC LIMIT 1`,
        accountId,
        igsid,
      );
      if (!flow) return { ok: false, error: "لا يوجد مسار مفتوح لهذا المستخدم التجريبي" };
      const action = input.event === "verify_button" ? "verify" : "start";
      const token = action === "verify" ? flow.verify_token : flow.start_token;
      ev = { ...base, kind: "quick_reply", dedupKey: `msg:${uid}`, mid: uid, text: action === "verify" ? "تحقّق من المتابعة" : "ابدأ", buttonPayload: `hsn:v1:${action}:${token}` };
      break;
    }
  }
  await storeEvents(db, [ev], { isDemo: true, now, forcedCampaignId: forced });
  await runQueue(engineContext(env), { demoOnly: true, maxJobs: 25 });

  const event = await first(db, "SELECT id, event_type, status, reason, campaign_id, flow_id FROM webhook_events WHERE dedup_key = ?", `demo:${ev.dedupKey}`);
  const flows = await all(
    db,
    `SELECT f.id, f.campaign_id, f.state, f.state_reason, f.private_reply_status, f.public_reply_status, f.content_status, f.verify_attempts, f.last_follow_result, f.updated_at
       FROM conversation_flows f JOIN participants p ON p.id = f.participant_id
      WHERE p.account_id = ? AND p.igsid = ? ORDER BY f.id DESC LIMIT 5`,
    accountId,
    igsid,
  );
  const flowIds = flows.map((f: any) => f.id);
  // Menu sends are not tied to a conversation flow: this run's ones are added (the page shows each job once).
  const jobs = await all(
    db,
    `SELECT id, flow_id, kind, purpose, status, attempts, result, last_error, created_at FROM action_jobs
      WHERE account_id = ? AND (${flowIds.length ? `flow_id IN (${flowIds.map(() => "?").join(",")}) OR ` : ""}(kind = 'menu_send' AND created_at >= ?)) ORDER BY id`,
    accountId,
    ...flowIds,
    now,
  );
  return { ok: true, event, flows, jobs: jobs.map((j: any) => ({ ...j, result: j.result ? JSON.parse(j.result) : null })) };
}

/** A post (or story) of the newest active automation of this type, limited to chosen posts, whose words match `text`. */
async function mediaForText(db: D1Database, tenantId: number, type: "comment" | "story_reply", text: string): Promise<string | null> {
  const camps = await all<{ id: number; match_all: number; unify_alef: number }>(
    db,
    "SELECT id, match_all, unify_alef FROM campaigns WHERE tenant_id = ? AND type = ? AND status = 'active' AND scope = 'selected' AND deleted_at IS NULL ORDER BY COALESCE(activated_at, created_at) DESC LIMIT 30",
    tenantId,
    type,
  );
  for (const c of camps) {
    const keywords = await all<{ keyword: string; kind: string; match_type: string }>(db, "SELECT keyword, kind, match_type FROM campaign_keywords WHERE campaign_id = ? ORDER BY id", c.id);
    const rules = keywords.map((k) => ({ keyword: k.keyword, kind: k.kind, matchType: k.match_type })) as KeywordRule[];
    if (!evaluateMatch(text, { matchAll: !!c.match_all, keywords: rules, normalize: { unifyAlef: !!c.unify_alef } }).matched) continue;
    const m = await first<{ media_id: string }>(db, "SELECT media_id FROM campaign_media WHERE campaign_id = ? ORDER BY rowid LIMIT 1", c.id);
    if (m) return m.media_id;
  }
  return null;
}
