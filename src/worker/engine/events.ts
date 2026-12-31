import { containsControlWord, evaluateMatch, START_WORDS, VERIFY_WORDS, type KeywordRule } from "../../shared/match";
import { TERMINAL_FLOW_STATES } from "../../shared/states";
import { clampCooldown, clampDeliveries } from "../../shared/limits";

/** Reply flows one person may start per hour across all campaigns (fixed; no longer a setting). */
export const USER_HOURLY_FLOWS = 4;
import { all, first, getSetting, isUniqueViolation, run } from "../lib/db";
import { LAMMA_JOINED } from "../../shared/lamma";
import { joinLamma } from "./lamma";
import { joinRace, raceFull } from "./race";
import { randomToken } from "../lib/crypto";
import type { NormalizedEvent } from "../meta/webhook-parse";
import {
  followGated,
  FLOW_TTL_MS,
  loadFlow,
  transitionFlow,
  windowOpen,
  type AccountRow,
  type CampaignRow,
  type EngineContext,
  type FlowRow,
  type ParticipantRow,
} from "./context";
import { LINK_ASK, PROBE_CHECK, enqueue, VERIFY_CHECK } from "./jobs";
import { asksBeforeLink, hasLink } from "../../shared/linkreminder";
import { activeWheel } from "../services/wheel";
import { recordMessage } from "../services/inbox";
import { getEntitlement, monthlyMessages } from "../services/plans";
import { cacheMediaStmt } from "../services/media";
import { attachNextMedia } from "../services/next-media";
import { campaignMenuTap, isCampaignMenuPayload, isMenuPayload, menuForMessage, menuTap } from "./menu";
import { orderStatusReply } from "../services/orderstatus";

export interface EventRow {
  id: number;
  dedup_key: string;
  account_ig_id: string;
  event_type: string;
  payload: string;
  is_demo: number;
  event_time: number;
}

export interface ProcessOutcome {
  status: "processed" | "ignored";
  reason: string;
  campaignId?: number;
  flowId?: number;
  details?: string[];
}

const TERMINAL_SQL = TERMINAL_FLOW_STATES.map((s) => `'${s}'`).join(",");
const BUTTON_RE = /^hsn:v1:(start|verify):([A-Za-z0-9_-]{16,64})$/;

export function buttonPayload(action: "start" | "verify", token: string): string {
  return `hsn:v1:${action}:${token}`;
}

export async function processEvent(ctx: EngineContext, row: EventRow, opts: { forcedCampaignId?: number } = {}): Promise<ProcessOutcome> {
  const ev = JSON.parse(row.payload) as NormalizedEvent;
  const isDemo = row.is_demo === 1;

  const account = await first<AccountRow>(
    ctx.db,
    "SELECT a.*, t.status AS tenant_status FROM instagram_accounts a JOIN tenants t ON t.id = a.tenant_id WHERE a.ig_user_id = ? AND a.is_demo = ?",
    ev.accountIgId,
    isDemo ? 1 : 0,
  );
  if (!account) return { status: "ignored", reason: "unknown_account" };
  if (account.status !== "active") return { status: "ignored", reason: "account_not_active" };
  if (account.tenant_status !== "active") return { status: "ignored", reason: "customer_suspended" };
  const paused = !isDemo && !(await getSetting(ctx.db, account.tenant_id, "automation_enabled", true));

  switch (ev.kind) {
    case "echo":
      // A message sent from the account (Instagram app, or our own send echoed back): kept for the inbox.
      await recordEcho(ctx, account, ev);
      return { status: "ignored", reason: "message_echo" };
    case "reaction":
      return { status: "ignored", reason: "reaction_not_a_trigger" };
    case "other":
      return { status: "ignored", reason: "unsupported_event" };
  }
  if (!ev.senderId) return { status: "ignored", reason: "missing_sender" };
  if (
    ev.senderId === account.ig_user_id ||
    (account.app_scoped_id && ev.senderId === account.app_scoped_id) ||
    (ev.senderUsername && account.username && ev.senderUsername.toLowerCase() === account.username.toLowerCase())
  ) {
    return { status: "ignored", reason: "own_account" };
  }

  const isInbound = ev.kind !== "comment"; // DMs, story replies/mentions, quick replies, postbacks are user messages
  const participant = await upsertParticipant(ctx, account, ev, isInbound);
  if (isInbound) {
    await recordMessage(ctx.db, {
      accountId: account.id,
      participantId: participant.id,
      direction: "in",
      source: "user",
      kind: ev.kind,
      text: ev.kind === "story_mention" ? `📣 أشار إليك في قصته${ev.text ? `\n${ev.text}` : ""}` : ev.kind === "story_reply" ? `↩️ ردّ على قصتك\n${ev.text ?? ""}` : ev.text ?? null,
      mid: ev.mid ?? null,
      isDemo,
      at: Math.min(ev.time, ctx.now()),
    });
  }
  // Messages are still recorded while automation is paused; only the automatic replies stop.
  if (paused) return { status: "ignored", reason: "automation_paused" };

  switch (ev.kind) {
    case "comment":
    case "story_reply":
    case "story_mention":
      return triggerCampaign(ctx, row, ev, account, participant, opts.forcedCampaignId);
    case "quick_reply":
    case "postback":
      if (ev.buttonPayload && BUTTON_RE.test(ev.buttonPayload)) return routeButton(ctx, row, ev, participant);
      if (isMenuPayload(ev.buttonPayload)) return menuTap(ctx, row, ev.buttonPayload!, account, participant);
      if (isCampaignMenuPayload(ev.buttonPayload)) return campaignMenuTap(ctx, row, ev.buttonPayload!, account, participant);
      return routeControl(ctx, row, ev, participant, account);
    case "message":
      return routeControl(ctx, row, ev, participant, account);
  }
  return { status: "ignored", reason: "unsupported_event" };
}

async function recordEcho(ctx: EngineContext, account: AccountRow, ev: NormalizedEvent): Promise<void> {
  if (!ev.recipientId || ev.recipientId === account.ig_user_id) return;
  const now = ctx.now();
  await run(
    ctx.db,
    `INSERT INTO participants (account_id, igsid, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(account_id, igsid) DO NOTHING`,
    account.id,
    ev.recipientId,
    account.is_demo,
    now,
    now,
  );
  const p = await first<{ id: number }>(ctx.db, "SELECT id FROM participants WHERE account_id = ? AND igsid = ?", account.id, ev.recipientId);
  if (!p) return;
  await recordMessage(ctx.db, {
    accountId: account.id,
    participantId: p.id,
    direction: "out",
    source: "app",
    kind: "message",
    text: ev.text ?? null,
    mid: ev.mid ?? null,
    isDemo: account.is_demo === 1,
    at: Math.min(ev.time, now),
  });
}

async function upsertParticipant(ctx: EngineContext, account: AccountRow, ev: NormalizedEvent, inbound: boolean): Promise<ParticipantRow> {
  const now = ctx.now();
  const msgAt = inbound ? Math.min(ev.time, now) : null;
  await run(
    ctx.db,
    `INSERT INTO participants (account_id, igsid, username, is_demo, last_user_message_at, consent_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, igsid) DO UPDATE SET
       username = COALESCE(excluded.username, participants.username),
       last_user_message_at = CASE WHEN excluded.last_user_message_at IS NOT NULL AND
            (participants.last_user_message_at IS NULL OR excluded.last_user_message_at > participants.last_user_message_at)
            THEN excluded.last_user_message_at ELSE participants.last_user_message_at END,
       consent_at = COALESCE(participants.consent_at, excluded.consent_at),
       updated_at = excluded.updated_at`,
    account.id,
    ev.senderId,
    ev.senderUsername ?? null,
    account.is_demo,
    msgAt,
    msgAt,
    now,
    now,
  );
  return (await first<ParticipantRow>(
    ctx.db,
    "SELECT * FROM participants WHERE account_id = ? AND igsid = ?",
    account.id,
    ev.senderId,
  ))!;
}

async function loadKeywords(db: D1Database, campaignId: number): Promise<KeywordRule[]> {
  const rows = await all<{ keyword: string; kind: "include" | "exclude"; match_type: KeywordRule["matchType"] }>(
    db,
    "SELECT keyword, kind, match_type FROM campaign_keywords WHERE campaign_id = ? ORDER BY id",
    campaignId,
  );
  return rows.map((r) => ({ keyword: r.keyword, kind: r.kind, matchType: r.match_type }));
}

async function inCampaignScope(db: D1Database, c: CampaignRow, mediaId?: string): Promise<boolean> {
  if (c.scope === "all") return true;
  if (!mediaId) return false;
  return !!(await first(db, "SELECT 1 AS ok FROM campaign_media WHERE campaign_id = ? AND media_id = ?", c.id, mediaId));
}

/**
 * "Auto-attach new posts": a post/reel published after `auto_new_since` joins the campaign on its first comment.
 * Its publish time comes from the media cache, or one Graph API read that is then cached.
 */
async function autoAttachNewMedia(ctx: EngineContext, c: CampaignRow, account: AccountRow, ev: NormalizedEvent): Promise<boolean> {
  if (!c.auto_new_media || !c.auto_new_since || !ev.mediaId) return false;
  const m = await mediaInfo(ctx, account, ev.mediaId, "media");
  if (!m?.posted_at || m.posted_at < c.auto_new_since) return false;
  const type = m.media_product_type ?? ev.mediaProductType ?? null;
  if (c.auto_new_reels_only && type !== "REELS") return false;
  await run(ctx.db, "INSERT OR IGNORE INTO campaign_media (campaign_id, media_id) VALUES (?, ?)", c.id, ev.mediaId);
  return true;
}

/** Publish time and type of a post/reel/story: from the media cache, or one Graph API read that is then cached. */
async function mediaInfo(ctx: EngineContext, account: AccountRow, mediaId: string, kind: "media" | "story"): Promise<{ posted_at: number | null; media_product_type: string | null } | null> {
  const m = await first<{ posted_at: number | null; media_product_type: string | null }>(
    ctx.db,
    "SELECT posted_at, media_product_type FROM media_cache WHERE account_id = ? AND media_id = ?",
    account.id,
    mediaId,
  );
  if (m?.posted_at) return m;
  const token = await ctx.getAccessToken(account);
  const client = ctx.meta(account.is_demo === 1);
  const r = token && client.getMedia ? await client.getMedia(token, mediaId) : null;
  if (!r?.ok) return null;
  await cacheMediaStmt(ctx.db, account.id, r.data, kind, ctx.now()).run();
  const posted = r.data.timestamp ? Date.parse(r.data.timestamp) : NaN;
  return { posted_at: Number.isFinite(posted) ? posted : null, media_product_type: r.data.media_product_type ?? null };
}

/** «المنشور القادم فقط» still waiting: is this event on the first item published after it was turned on? */
async function isNextMedia(ctx: EngineContext, c: CampaignRow, account: AccountRow, mediaId?: string): Promise<boolean> {
  if (!c.next_media_only || !c.auto_new_since || !mediaId) return false;
  if (await first(ctx.db, "SELECT 1 AS ok FROM campaign_media WHERE campaign_id = ? LIMIT 1", c.id)) return false; // has its one item
  if (account.is_demo) return true; // the simulator stands for the coming post and attaches nothing
  const m = await mediaInfo(ctx, account, mediaId, c.type === "story_reply" ? "story" : "media");
  if (!m?.posted_at || m.posted_at < Math.floor(c.auto_new_since / 1000) * 1000) return false;
  await attachNextMedia(ctx, c, account, { id: mediaId, posted_at: m.posted_at });
  return inCampaignScope(ctx.db, c, mediaId);
}

/** Evaluates one campaign for one event. Returns null on match, or the skip reason. */
async function evaluateCampaign(ctx: EngineContext, c: CampaignRow, ev: NormalizedEvent, forced: boolean, account: AccountRow): Promise<string | null> {
  if (!forced) {
    // «لمّة» over: its post is free for the other automations again.
    if (c.lamma && (!c.lamma_ends_at || c.lamma_closed_at || ctx.now() >= c.lamma_ends_at)) return "lamma_ended";
    if (raceFull(c)) return "race_full";
    if (c.schedule_start && ev.time < c.schedule_start) return "outside_schedule";
    if (c.schedule_end && ev.time > c.schedule_end) return "outside_schedule";
    if (!c.process_old_events && c.activated_at && ev.time < c.activated_at) return "event_before_activation";
  }
  if (c.type === "comment") {
    if (ev.parentId && !c.include_replies) return "threaded_reply_excluded";
    if (!(await inCampaignScope(ctx.db, c, ev.mediaId)) && !(await autoAttachNewMedia(ctx, c, account, ev)) && !(await isNextMedia(ctx, c, account, ev.mediaId))) return "media_not_in_scope";
  }
  if (c.type === "story_reply" && c.scope === "selected") {
    if (!ev.storyId) return "story_not_identifiable";
    if (!(await inCampaignScope(ctx.db, c, ev.storyId)) && !(await isNextMedia(ctx, c, account, ev.storyId))) return "story_not_in_scope";
  }
  const keywords = await loadKeywords(ctx.db, c.id);
  // Story mentions usually carry no text: they match unless the campaign defines include keywords.
  const matchAll = !!c.match_all || (c.type === "story_mention" && !keywords.some((k) => k.kind === "include"));
  const m = evaluateMatch(ev.text ?? "", { matchAll, keywords, normalize: { unifyAlef: !!c.unify_alef } });
  return m.matched ? null : m.reason;
}

async function triggerCampaign(
  ctx: EngineContext,
  row: EventRow,
  ev: NormalizedEvent,
  account: AccountRow,
  participant: ParticipantRow,
  forcedCampaignId?: number,
): Promise<ProcessOutcome> {
  const type = ev.kind as CampaignRow["type"];
  // Subscription: no valid plan → nothing runs; plan events and the monthly message allowance apply
  // (the simulator is never limited — it sends nothing).
  if (row.is_demo !== 1) {
    const ent = await getEntitlement(ctx.db, account.tenant_id, ctx.now());
    if (!ent.active) return { status: "ignored", reason: "subscription_inactive" };
    if (!ent.limits.events.includes(type)) return { status: "ignored", reason: "plan_event_not_included" };
    if (ent.limits.monthly_messages !== null && (await monthlyMessages(ctx.db, account.tenant_id, ctx.now())) >= ent.limits.monthly_messages) {
      return { status: "ignored", reason: "monthly_limit_reached" };
    }
  }
  const candidates = forcedCampaignId
    ? await all<CampaignRow>(ctx.db, "SELECT * FROM campaigns WHERE id = ? AND tenant_id = ? AND type = ? AND deleted_at IS NULL", forcedCampaignId, account.tenant_id, type)
    : await all<CampaignRow>(
        ctx.db,
        // Only the campaigns of the customer who owns this Instagram account. Meta allows one private reply per
        // comment, so one campaign answers: a campaign for chosen posts before one for all posts, then the newest.
        "SELECT * FROM campaigns WHERE tenant_id = ? AND type = ? AND status = 'active' AND deleted_at IS NULL ORDER BY (scope = 'selected') DESC, id DESC",
        account.tenant_id,
        type,
      );
  if (!candidates.length) return { status: "ignored", reason: "no_active_campaign" };

  const details: string[] = [];
  let chosen: CampaignRow | null = null;
  for (const c of candidates) {
    const skip = await evaluateCampaign(ctx, c, ev, !!forcedCampaignId, account);
    if (skip === null) {
      chosen = c;
      break;
    }
    details.push(`${c.id}:${skip}`);
  }
  if (!chosen) return { status: "ignored", reason: details.length === 1 ? details[0].split(":")[1] : "no_matching_campaign", details };

  const now = ctx.now();
  // ---- repetition limits ----
  {
    const maxDeliveries = clampDeliveries(chosen.max_deliveries_per_user);
    const delivered = await first<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM conversation_flows WHERE +campaign_id = ? AND participant_id = ? AND state = 'content_sent' AND created_at >= ?",
      chosen.id,
      participant.id,
      // A new round of a «لمّة» counts from its own start.
      (chosen.lamma && chosen.lamma_started_at) || 0,
    );
    if ((delivered?.n ?? 0) >= maxDeliveries) {
      return { status: "ignored", reason: "max_deliveries_reached", campaignId: chosen.id };
    }
  }
  // «لمّة» and «الأسرع يكسب» need no wait between comments: a person counts once anyway.
  if (!chosen.lamma && !chosen.race) {
    const recent = await first(
      ctx.db,
      "SELECT id FROM conversation_flows WHERE +campaign_id = ? AND participant_id = ? AND created_at > ? LIMIT 1",
      chosen.id,
      participant.id,
      now - clampCooldown(chosen.per_user_cooldown_hours) * 3_600_000,
    );
    if (recent) return { status: "ignored", reason: "user_cooldown", campaignId: chosen.id };
  }
  // Fixed for every account (owner's decision): at most this many reply flows per person per hour, across campaigns.
  const hourlyLimit = USER_HOURLY_FLOWS;
  {
    const n = await first<{ n: number }>(
      ctx.db,
      "SELECT COUNT(*) AS n FROM conversation_flows WHERE participant_id = ? AND created_at > ?",
      participant.id,
      now - 3_600_000,
    );
    if ((n?.n ?? 0) >= hourlyLimit) return { status: "ignored", reason: "user_hourly_limit", campaignId: chosen.id };
  }

  // ---- create the flow (unique partial index = at most one open flow per campaign+participant) ----
  let flowId: number;
  try {
    const r = await first<{ id: number }>(
      ctx.db,
      `INSERT INTO conversation_flows
        (account_id, campaign_id, participant_id, trigger_event_id, trigger_type, source_comment_id, source_media_id,
         state, is_demo, start_token, verify_token, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'trigger_received', ?, ?, ?, ?, ?, ?) RETURNING id`,
      account.id,
      chosen.id,
      participant.id,
      row.id,
      ev.kind,
      ev.commentId ?? null,
      ev.mediaId ?? ev.storyId ?? null,
      row.is_demo,
      randomToken(18),
      randomToken(18),
      now + FLOW_TTL_MS,
      now,
      now,
    );
    flowId = r!.id;
  } catch (err) {
    if (isUniqueViolation(err)) return { status: "ignored", reason: "flow_already_open", campaignId: chosen.id };
    throw err;
  }
  const flow = (await loadFlow(ctx.db, flowId))!;
  const common = { accountId: account.id, flowId, campaignId: chosen.id, isDemo: row.is_demo === 1 };

  if (chosen.lamma) {
    await joinLamma(ctx, chosen, flow);
    return { status: "processed", reason: "campaign_matched", campaignId: chosen.id, flowId };
  }
  if (chosen.race) {
    await joinRace(ctx, chosen, flow);
    return { status: "processed", reason: "campaign_matched", campaignId: chosen.id, flowId };
  }
  const gated = followGated(chosen, account);
  const outOfStock = !!chosen.stock_out_at && chosen.stock_action === "waitlist";
  if (asksBeforeLink(chosen, gated) && !windowOpen(participant, now) && !outOfStock && (hasLink(chosen) || (await activeWheel(ctx.db, chosen.id, now)))) {
    // «نرسل لك الرابط؟»: the tap opens the 24h window the reminder needs. Someone already in it gets the link at once.
    await transitionFlow(ctx, flow, "awaiting_user_interaction", {}, "link_ask");
    await enqueue(ctx.db, { ...common, kind: "send_message", purpose: LINK_ASK, dedupKey: `opening:${flowId}` }, now);
  } else if (!gated) {
    await transitionFlow(ctx, flow, "delivering");
    await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "content", dedupKey: `deliver:${flowId}` }, now);
  } else if (ev.kind !== "comment" || (participant.consent_at && windowOpen(participant, now))) {
    // The user already messaged us (story reply / mention, or an earlier DM): check the follow status now.
    await transitionFlow(ctx, flow, "checking_follow");
    await enqueue(ctx.db, { ...common, kind: "follow_check", dedupKey: `follow:${flowId}:initial` }, now);
  } else {
    // A public comment alone usually does not grant User Profile consent, but someone who messaged the account
    // before has it: try the check first. If Instagram cannot answer, the probe falls back to the «ابدأ» message.
    await transitionFlow(ctx, flow, "checking_follow");
    await enqueue(ctx.db, { ...common, kind: "follow_check", purpose: PROBE_CHECK, dedupKey: `follow:${flowId}:probe` }, now);
  }
  return { status: "processed", reason: "campaign_matched", campaignId: chosen.id, flowId };
}

async function openFlows(db: D1Database, participantId: number): Promise<FlowRow[]> {
  return all<FlowRow>(
    db,
    // Someone waiting for a «لمّة» is not in a conversation: their messages go on as usual (menu, order status…).
    `SELECT * FROM conversation_flows WHERE participant_id = ? AND state NOT IN (${TERMINAL_SQL}) AND COALESCE(state_reason, '') != ? ORDER BY updated_at DESC, id DESC`,
    participantId,
    LAMMA_JOINED,
  );
}

async function routeButton(ctx: EngineContext, row: EventRow, ev: NormalizedEvent, participant: ParticipantRow): Promise<ProcessOutcome> {
  const [, action, token] = BUTTON_RE.exec(ev.buttonPayload!)!;
  const column = action === "start" ? "start_token" : "verify_token";
  const flow = await first<FlowRow>(ctx.db, `SELECT * FROM conversation_flows WHERE ${column} = ?`, token);
  // The opaque token must belong to this very participant — never trust the payload alone.
  if (!flow || flow.participant_id !== participant.id) return { status: "ignored", reason: "invalid_button_token" };
  if (TERMINAL_FLOW_STATES.includes(flow.state)) return { status: "ignored", reason: `flow_${flow.state}`, flowId: flow.id };
  if (action === "start" && flow.state === "awaiting_user_interaction") return handleStart(ctx, row, flow);
  return handleVerify(ctx, row, flow);
}

async function routeControl(ctx: EngineContext, row: EventRow, ev: NormalizedEvent, participant: ParticipantRow, account: AccountRow): Promise<ProcessOutcome> {
  const flows = await openFlows(ctx.db, participant.id);
  // Not inside a campaign conversation: the customer's DM menu (if they set one up).
  if (!flows.length) {
    if (ev.kind !== "message") return { status: "ignored", reason: "plain_message_no_trigger" };
    // «وين طلبي؟» / an order number: the order status from the connected store (when turned on).
    const order = await orderStatusReply(ctx.db, account.tenant_id, `ig:${participant.id}`, ev.text, ctx.liveOrderStatus);
    if (order) {
      const ent = await getEntitlement(ctx.db, account.tenant_id, ctx.now());
      if (!account.is_demo && ent.limits.monthly_messages !== null && (await monthlyMessages(ctx.db, account.tenant_id, ctx.now())) >= ent.limits.monthly_messages)
        return { status: "ignored", reason: "monthly_limit_reached" };
      await enqueue(
        ctx.db,
        { kind: "order_reply", accountId: account.id, isDemo: account.is_demo === 1, payload: { participant_id: participant.id, text: order }, dedupKey: `order:ev${row.id}` },
        ctx.now(),
      );
      return { status: "processed", reason: "order_status" };
    }
    return menuForMessage(ctx, row, account, participant, ev.text ?? "");
  }
  const text = ev.text ?? "";
  const awaitingStart = flows.find((f) => f.state === "awaiting_user_interaction");
  const awaitingFollow = flows.find((f) => f.state === "awaiting_follow");

  if (containsControlWord(text, START_WORDS) || containsControlWord(text, VERIFY_WORDS)) {
    if (awaitingStart) return handleStart(ctx, row, awaitingStart);
    if (awaitingFollow) return handleVerify(ctx, row, awaitingFollow);
    return { status: "ignored", reason: "flow_busy", flowId: flows[0].id };
  }
  const anyReply = await getSetting(ctx.db, account.tenant_id, "any_reply_counts_as_start", true);
  // «نرسل لك الرابط؟»: any answer is a yes whatever that setting says, except «لا» / «لا شكرًا» (the button still works).
  const asked = awaitingStart?.state_reason === "link_ask";
  if (asked && /^\s*لا(\s+(شكر\S*|مشكور\S*))?[\s.!،🙏]*$/u.test(text)) return { status: "ignored", reason: "declined", flowId: awaitingStart!.id };
  if (awaitingStart && (anyReply || asked)) return handleStart(ctx, row, awaitingStart);
  // A person waiting on the follow gate who writes anything (e.g. "تابعتك الحين") gets a FRESH check.
  // Cooldown + attempt limits still apply, and content is only sent if Meta returns following=true.
  if (awaitingFollow && anyReply) return handleVerify(ctx, row, awaitingFollow);
  return { status: "ignored", reason: "plain_message_no_trigger" };
}

async function handleStart(ctx: EngineContext, row: EventRow, flow: FlowRow): Promise<ProcessOutcome> {
  const ok = await transitionFlow(ctx, flow, "checking_follow", {}, "user_interaction");
  if (!ok) return { status: "ignored", reason: "flow_busy", flowId: flow.id };
  await enqueue(
    ctx.db,
    { kind: "follow_check", accountId: flow.account_id, flowId: flow.id, campaignId: flow.campaign_id, isDemo: flow.is_demo === 1, dedupKey: `follow:${flow.id}:ev${row.id}` },
    ctx.now(),
  );
  return { status: "processed", reason: "flow_start", campaignId: flow.campaign_id, flowId: flow.id };
}

async function handleVerify(ctx: EngineContext, row: EventRow, flow: FlowRow): Promise<ProcessOutcome> {
  const now = ctx.now();
  const campaign = await first<CampaignRow>(ctx.db, "SELECT * FROM campaigns WHERE id = ?", flow.campaign_id);
  if (!campaign) return { status: "ignored", reason: "campaign_missing", flowId: flow.id };
  if (flow.state !== "awaiting_follow") return { status: "ignored", reason: "flow_busy", flowId: flow.id };

  // A tap inside the cooldown is not dropped: the check is simply scheduled for the end of the cooldown.
  const runAt = flow.last_verify_at ? Math.max(now, flow.last_verify_at + campaign.verify_cooldown_seconds * 1000) : now;
  let attempts = flow.verify_attempts;
  let windowStart = flow.verify_window_start;
  if (!windowStart || now - windowStart > 24 * 3_600_000) {
    attempts = 0;
    windowStart = now;
  }
  if (campaign.max_verify_attempts > 0 && attempts >= campaign.max_verify_attempts) {
    await enqueue(
      ctx.db,
      { kind: "send_message", purpose: "verify_limit", accountId: flow.account_id, flowId: flow.id, campaignId: flow.campaign_id, isDemo: flow.is_demo === 1, dedupKey: `verify_limit:${flow.id}:${windowStart}` },
      now,
    );
    return { status: "ignored", reason: "verify_attempts_exceeded", flowId: flow.id, campaignId: campaign.id };
  }
  const ok = await transitionFlow(
    ctx,
    flow,
    "checking_follow",
    { verify_attempts: attempts + 1, verify_window_start: windowStart, last_verify_at: runAt },
    runAt > now ? "verify_deferred" : "verify_requested",
  );
  if (!ok) return { status: "ignored", reason: "flow_busy", flowId: flow.id };
  await enqueue(
    ctx.db,
    {
      kind: "follow_check",
      purpose: VERIFY_CHECK,
      accountId: flow.account_id,
      flowId: flow.id,
      campaignId: flow.campaign_id,
      isDemo: flow.is_demo === 1,
      runAt,
      dedupKey: `follow:${flow.id}:ev${row.id}`,
    },
    now,
  );
  return { status: "processed", reason: runAt > now ? "verify_deferred" : "verify_requested", campaignId: campaign.id, flowId: flow.id };
}
