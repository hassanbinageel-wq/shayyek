import { LAMMA_BUTTON, LAMMA_DONE_PUBLIC_TEXT, lammaProgress, withCode } from "../../shared/lamma";
import { parseTiers, RACE_BUTTON, raceAnnounce, raceMessage, tierOf } from "../../shared/race";
import { lammaCount } from "./lamma";
import { renderTemplate, claimsDelivery, contentLinkButton, LINK_BUTTON_TITLE, pickVariant, publicReplyVariants, SAFE_PUBLIC_REPLIES, withUtm } from "../../shared/template";
import { TERMINAL_FLOW_STATES } from "../../shared/states";
import { first, getSetting, run } from "../lib/db";
import { randomToken } from "../lib/crypto";
import { recordMessage } from "../services/inbox";
import { countMessage, getEntitlement, monthlyMessages } from "../services/plans";
import { asksBeforeLink, LINK_ASK_BUTTON, LINK_ASK_TEXT, LINK_REMINDER_TEXT } from "../../shared/linkreminder";
import type { MetaError, OutgoingMessage, QuickReply } from "../meta/types";
import {
  loadAccount,
  followGated,
  loadCampaign,
  loadFlow,
  loadParticipant,
  PRIVATE_REPLY_WINDOW_MS,
  transitionFlow,
  windowOpen,
  type AccountRow,
  type CampaignRow,
  type EngineContext,
  type FlowRow,
  type ParticipantRow,
} from "./context";
import { buttonPayload, processEvent, type EventRow } from "./events";
import { campaignMenuRoot, loadMenu, menuMessage } from "./menu";
import { findNode, menuParts, parseMenuRoot, type MenuNode } from "../../shared/menu";
import { activeWheel, DEFAULT_WHEEL_MESSAGE, wheelLink } from "../services/wheel";
import { commentTextOf } from "../services/ai";
import {
  AUTO_RECHECK,
  AUTO_RECHECK_DELAY_MS,
  AUTO_REMINDER,
  LINK_ASK,
  LINK_REMINDER,
  MAX_REMINDER_MINUTES,
  claimTurn,
  dueTurns,
  enqueue,
  finishJob,
  markExternalStart,
  recordAttempt,
  recoverStaleLeases,
  scheduleRetry,
  VERIFY_CHECK,
  PROBE_CHECK,
  SIDE_EFFECT_KINDS,
  type JobRow,
} from "./jobs";

export const FOLLOW_FRESHNESS_MS = 10 * 60_000;
const DEFAULTS = {
  opening: "حياك الله 🙌 رد بكلمة ابدأ عشان أتحقق من المتابعة وأرسل لك المحتوى.",
  follow_request:
    "باقي خطوة بسيطة 🔥 تابع حسابنا {{account_link}} ثم ارجع هنا واضغط «تحقّق من المتابعة» عشان أوصلك المحتوى.",
  reminder: "لسا ما ظهرت لنا متابعتك 🙏 تأكد إنك تابعت {{account_link}} ثم جرّب «تحقق» بعد دقيقة.",
  verify_error: "ما قدرنا نتحقق من المتابعة الآن ⏳ ما راح نرسل المحتوى قبل التحقق. جرّب تكتب «تحقق» بعد شوي.",
  verify_unavailable: "نعتذر 🙏 التحقق من المتابعة غير متاح حاليًا، ولن نتمكن من إرسال المحتوى تلقائيًا.",
  verify_limit: "وصلت للحد الأعلى من محاولات التحقق حاليًا 🙏 جرّب مرة ثانية لاحقًا بكتابة «تحقق».",
  start_prompt: "للمتابعة اضغط «ابدأ» أو اكتب: ابدأ",
  follow_invite: "ونسعد بمتابعتك لحسابنا 💜",
};

/** Messages that only exist for the old follow requirement; never sent once a campaign no longer requires it. */
const GATE_PURPOSES = new Set(["opening", "follow_request", "reminder", "verify_error", "verify_unavailable", "verify_limit", "start_prompt"]);

interface Loaded {
  flow: FlowRow;
  campaign: CampaignRow;
  participant: ParticipantRow;
  account: AccountRow;
}

async function loadAll(ctx: EngineContext, job: JobRow): Promise<Loaded | null> {
  if (!job.flow_id) return null;
  const flow = await loadFlow(ctx.db, job.flow_id);
  if (!flow) return null;
  const [campaign, participant, account] = await Promise.all([
    loadCampaign(ctx.db, flow.campaign_id),
    loadParticipant(ctx.db, flow.participant_id),
    loadAccount(ctx.db, flow.account_id),
  ]);
  if (!campaign || !participant || !account) return null;
  return { flow, campaign, participant, account };
}

/** Common guards before any Meta call. Returns a cancellation reason or null. */
async function guard(ctx: EngineContext, l: Loaded): Promise<string | null> {
  if (l.account.status !== "active") return "account_not_active";
  if (l.account.tenant_status && l.account.tenant_status !== "active") return "customer_suspended";
  if (!l.flow.is_demo && !(await getEntitlement(ctx.db, l.account.tenant_id, ctx.now())).active) return "subscription_inactive";
  if (l.flow.is_demo) return null; // demo flows ignore production switches
  if (!(await getSetting(ctx.db, l.account.tenant_id, "automation_enabled", true))) return "automation_paused";
  if (l.campaign.deleted_at) return "campaign_deleted";
  if (l.campaign.status !== "active") return "campaign_not_active";
  return null;
}

function accountLink(a: AccountRow): string {
  return a.username ? `https://www.instagram.com/${a.username}` : "";
}

/** Removes the protected content URL from any non-content message (defence against template mistakes). */
function stripContent(text: string, url: string | null): string {
  if (!url) return text;
  return text.split(url).join("").trim();
}

export { contentLinkButton, LINK_BUTTON_TITLE } from "../../shared/template";

export const OUT_OF_STOCK_TEXT = "هلا {{username|يا غالي}} 🌸 للأسف المنتج خلص حاليًا من المخزون.\nتبغى نبلغك أول ما يرجع؟ رد بكلمة: بلغني";

export function buildMessage(
  purpose: string,
  l: Loaded,
  channel: "private_reply" | "dm",
): OutgoingMessage {
  const c = l.campaign;
  const vars = {
    username: l.participant.username,
    account_username: l.account.username,
    account_link: accountLink(l.account),
    content_url: "",
    first_name: null,
  };
  // DMs get quick replies; the private reply gets a postback button (with automatic text-only fallback).
  const verifyQR: QuickReply[] = [{ title: "تحقّق من المتابعة", payload: buttonPayload("verify", l.flow.verify_token) }];
  const startQR: QuickReply[] = [{ title: "ابدأ", payload: buttonPayload("start", l.flow.start_token) }];
  const verifyFallback = (t: string) => (/تحقق|تحقّق/.test(t) ? t : `${t}\n(أو اكتب: تحقق)`);
  let text: string;
  let quickReplies: QuickReply[] = [];

  switch (purpose) {
    case "content": {
      // The linked product is out of stock and the merchant chose the waitlist: no link, an invitation to ask instead.
      if (c.stock_out_at && c.stock_action === "waitlist") {
        return { text: stripContent(renderTemplate(c.out_of_stock_text?.trim() || OUT_OF_STOCK_TEXT, vars), c.final_url) };
      }
      // «لمّة»: its message with the code; the smaller discount if the time ended first (the simulator shows the first).
      const missed = !!c.lamma && !c.lamma_completed_at && !l.flow.is_demo;
      let body = c.final_text?.trim() ? c.final_text : "تفضل 🎁 {{content_url}}";
      if (c.lamma) body = withCode(missed ? c.lamma_fallback_text ?? "" : body, missed ? (c.lamma_fallback_codes ? l.flow.race_code : c.lamma_fallback_code) : c.store_coupon);
      // «الأسرع يكسب»: the person's place and its prize.
      const rank = l.flow.race_rank ?? 1;
      if (c.race) body = raceMessage(c, rank, l.flow.race_code);
      // The link typed straight into the text gets the same tags.
      if (c.final_url) body = body.split(c.final_url).join("{{content_url}}");
      // UTM tags (unless turned off) so the store's own analytics credit the campaign.
      const url = c.utm === 0 ? c.final_url : withUtm(c.final_url, c.name);
      text = renderTemplate(body, { ...vars, content_url: url ?? "" });
      if (url && !text.includes(url)) text = `${text}\n${url}`.trim();
      // Optional invitation to follow: a line + an «open our account» button. The content is sent either way.
      const link = accountLink(l.account);
      if (c.follow_invite && link) {
        const invite = renderTemplate(c.follow_invite_text?.trim() || DEFAULTS.follow_invite, vars).split(link).join("").trim();
        const linkButton = contentLinkButton(text, url);
        if (linkButton) linkButton.text = `${linkButton.text}\n\n${invite}`.trim();
        // The plain-text fallback keeps the profile link; the button templates drop it from the text.
        return { text: `${text}\n\n${invite} ${link}`.trim(), linkButton, accountButton: { title: "👤 تابعنا", url: link } };
      }
      const button = contentLinkButton(text, url);
      if (button && c.lamma) button.title = LAMMA_BUTTON;
      if (button && c.race && tierOf(parseTiers(c.race_tiers), rank)) button.title = RACE_BUTTON;
      return { text, linkButton: button };
    }
    case "opening":
      text = renderTemplate(c.opening_text || DEFAULTS.opening, vars);
      if (!/ابدأ|ابدا/.test(text)) text = `${text}\n(رد بكلمة: ابدأ)`;
      quickReplies = startQR;
      break;
    case "follow_request":
      text = verifyFallback(renderTemplate(c.follow_request_text || DEFAULTS.follow_request, vars));
      quickReplies = verifyQR;
      break;
    case "reminder":
      text = verifyFallback(renderTemplate(c.follow_reminder_text || DEFAULTS.reminder, vars));
      quickReplies = verifyQR;
      break;
    case LINK_ASK:
      text = renderTemplate(c.link_ask_text?.trim() || LINK_ASK_TEXT, vars);
      quickReplies = [{ ...startQR[0], title: c.link_ask_button?.trim() || LINK_ASK_BUTTON }];
      break;
    case LINK_REMINDER:
      text = renderTemplate(c.link_reminder_text?.trim() || LINK_REMINDER_TEXT, vars);
      break;
    case "verify_error":
      text = verifyFallback(renderTemplate(c.verify_error_text || DEFAULTS.verify_error, vars));
      quickReplies = verifyQR;
      break;
    case "verify_unavailable":
      text = DEFAULTS.verify_unavailable;
      break;
    case "verify_limit":
      text = DEFAULTS.verify_limit;
      break;
    case "start_prompt":
      text = DEFAULTS.start_prompt;
      quickReplies = startQR;
      break;
    default:
      throw new Error(`unknown purpose ${purpose}`);
  }
  // The protected content never leaves the server before eligibility.
  text = stripContent(text, c.final_url);
  // Follow request / reminder: a tap opens the account instead of a long link in the text.
  const link = accountLink(l.account);
  const accountButton = link && (purpose === "follow_request" || purpose === "reminder") ? { title: "👤 افتح حسابنا", url: link } : undefined;
  return { text, quickReplies: quickReplies.length ? quickReplies : undefined, accountButton };
}

/** First message of a comment flow goes out as the (single) private reply; later ones as DMs. */
function channelFor(flow: FlowRow): "private_reply" | "dm" {
  return flow.source_comment_id && !flow.private_reply_status ? "private_reply" : "dm";
}

async function eventTime(db: D1Database, eventId: number | null, fallback: number): Promise<number> {
  if (!eventId) return fallback;
  const r = await first<{ event_time: number }>(db, "SELECT event_time FROM webhook_events WHERE id = ?", eventId);
  return r?.event_time ?? fallback;
}

type ExecResult = { outcome: string; error?: MetaError };

export async function executeJob(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  switch (job.kind) {
    case "process_event":
      return execProcessEvent(ctx, job, owner);
    case "follow_check":
      return execFollowCheck(ctx, job, owner);
    case "send_message":
      return execSendMessage(ctx, job, owner);
    case "public_reply":
      return execPublicReply(ctx, job, owner);
    case "menu_send":
      return execMenuSend(ctx, job, owner);
    case "order_reply":
      return execOrderReply(ctx, job, owner);
  }
  await finishJob(ctx.db, job, owner, "failed", ctx.now(), { error: "unknown job kind" });
  return { outcome: "failed" };
}

async function execProcessEvent(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  const row = await first<EventRow>(ctx.db, "SELECT * FROM webhook_events WHERE id = ?", job.event_id);
  if (!row) {
    await finishJob(ctx.db, job, owner, "failed", ctx.now(), { error: "event missing" });
    return { outcome: "failed" };
  }
  const payload = JSON.parse(job.payload || "{}") as { forcedCampaignId?: number };
  const out = await processEvent(ctx, row, { forcedCampaignId: payload.forcedCampaignId });
  const now = ctx.now();
  await run(
    ctx.db,
    "UPDATE webhook_events SET status = ?, reason = ?, campaign_id = ?, flow_id = ?, processed_at = ? WHERE id = ?",
    out.status,
    out.details?.length ? `${out.reason} (${out.details.join(", ")})` : out.reason,
    out.campaignId ?? null,
    out.flowId ?? null,
    now,
    row.id,
  );
  await finishJob(ctx.db, job, owner, "accepted", now, { result: out });
  return { outcome: out.status };
}

async function cancelFlowAndJob(ctx: EngineContext, job: JobRow, owner: string, l: Loaded | null, reason: string): Promise<ExecResult> {
  if (l && !TERMINAL_FLOW_STATES.includes(l.flow.state)) await transitionFlow(ctx, l.flow, "cancelled", {}, reason);
  await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: reason });
  return { outcome: "cancelled" };
}

/** Moves a flow left over from the old follow requirement straight to content delivery. */
async function deliverWithoutGate(ctx: EngineContext, job: JobRow, owner: string, l: Loaded, from: string): Promise<ExecResult> {
  const now = ctx.now();
  let flow = l.flow;
  if (flow.state !== "checking_follow") {
    if (!(await transitionFlow(ctx, flow, "checking_follow", {}, "follow_gate_removed"))) {
      await finishJob(ctx.db, job, owner, "cancelled", now, { error: `flow state is ${flow.state} (expected ${from})` });
      return { outcome: "cancelled" };
    }
    flow = (await loadFlow(ctx.db, flow.id))!;
  }
  await transitionFlow(ctx, flow, "ready_to_deliver", {}, "follow_gate_removed");
  await enqueue(ctx.db, { accountId: l.account.id, flowId: flow.id, campaignId: l.campaign.id, isDemo: flow.is_demo === 1, kind: "send_message", purpose: "content", dedupKey: `deliver:${flow.id}` }, now);
  await finishJob(ctx.db, job, owner, "accepted", now, { result: { follow_gate_removed: true } });
  return { outcome: "accepted" };
}

async function execFollowCheck(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  const l = await loadAll(ctx, job);
  if (!l) return cancelFlowAndJob(ctx, job, owner, null, "flow_missing");
  // A silent automatic re-check only runs while the flow is still waiting for the follow (no other check in flight).
  // AUTO_REMINDER works the same way, but sends one reminder if the person still does not follow.
  const silent = job.purpose === AUTO_RECHECK || job.purpose === AUTO_REMINDER;
  if (silent && l.flow.state !== "awaiting_follow") {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: `flow state is ${l.flow.state}` });
    return { outcome: "cancelled" };
  }
  if (!silent && l.flow.state !== "checking_follow") {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: `flow state is ${l.flow.state}` });
    return { outcome: "cancelled" };
  }
  const g = await guard(ctx, l);
  if (g) return cancelFlowAndJob(ctx, job, owner, l, g);
  // The campaign no longer requires a follow (flows started under the old requirement): deliver the content.
  if (!followGated(l.campaign, l.account)) {
    if (silent && !windowOpen(l.participant, ctx.now())) {
      await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: "follow no longer required; window closed" });
      return { outcome: "cancelled" };
    }
    return deliverWithoutGate(ctx, job, owner, l, silent ? "awaiting_follow" : "checking_follow");
  }
  if (silent && !(await transitionFlow(ctx, l.flow, "checking_follow", {}, "auto_recheck"))) {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: "flow changed" });
    return { outcome: "cancelled" };
  }

  const token = await ctx.getAccessToken(l.account);
  const started = ctx.now();
  const outcome = token
    ? await ctx.meta(l.flow.is_demo === 1).checkFollow(token, l.participant.igsid)
    : { result: "temporary_error" as const, fieldPresent: false, errorCode: "no_token" };
  const now = ctx.now();
  await recordAttempt(ctx.db, job, started, now, outcome.result, {
    httpStatus: outcome.httpStatus,
    errorCode: outcome.errorCode,
    errorMessage: outcome.error?.message,
  });

  if (outcome.error?.kind === "auth") await ctx.onAuthError?.(l.account, outcome.error.message);
  // Short transient errors are retried silently a couple of times before telling the user.
  const probe = job.purpose === PROBE_CHECK;
  if (!silent && !probe && outcome.result === "temporary_error" && outcome.error && ["rate_limited", "retryable"].includes(outcome.error.kind) && job.attempts < 3) {
    await scheduleRetry(ctx.db, job, owner, now, outcome.error.message, outcome.error.retryAfterMs);
    return { outcome: "retry_scheduled", error: outcome.error };
  }

  await run(
    ctx.db,
    "INSERT INTO follow_checks (flow_id, participant_id, result, field_present, http_status, error_code, is_demo, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    l.flow.id,
    l.participant.id,
    outcome.result,
    outcome.fieldPresent ? 1 : 0,
    outcome.httpStatus ?? null,
    outcome.errorCode ?? null,
    l.flow.is_demo,
    now,
  );
  await run(
    ctx.db,
    "UPDATE participants SET last_follow_status = ?, last_follow_checked_at = ?, username = COALESCE(?, username), updated_at = ? WHERE id = ?",
    outcome.result,
    now,
    outcome.username ?? null,
    now,
    l.participant.id,
  );
  if (!l.flow.is_demo) {
    if (outcome.result === "unsupported") {
      await run(
        ctx.db,
        "UPDATE instagram_accounts SET follow_check_support = 'unsupported', follow_check_note = ?, updated_at = ? WHERE id = ?",
        `Meta: ${outcome.error?.message ?? "field not available"} (code ${outcome.errorCode ?? "?"})`,
        now,
        l.account.id,
      );
    } else if (outcome.fieldPresent) {
      await run(
        ctx.db,
        "UPDATE instagram_accounts SET follow_check_support = 'supported', follow_check_note = NULL, updated_at = ? WHERE id = ?",
        now,
        l.account.id,
      );
    }
  }

  const common = { accountId: l.account.id, flowId: l.flow.id, campaignId: l.campaign.id, isDemo: l.flow.is_demo === 1 };
  const prev = l.flow.last_follow_result;
  if (silent && outcome.result !== "following") {
    // Nothing changed yet: go back to waiting without messaging the person (they already got a reply to their tap).
    const extra = outcome.result === "not_following" ? { last_follow_result: "not_following" } : {};
    await transitionFlow(ctx, l.flow, "awaiting_follow", extra, `${job.purpose}_${outcome.result}`);
    // The automatic reminder: one message, only inside the 24h window Instagram allows.
    if (job.purpose === AUTO_REMINDER && outcome.result === "not_following" && windowOpen(l.participant, now)) {
      await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "reminder", dedupKey: `msg:${l.flow.id}:auto_reminder` }, now);
    }
    await finishJob(ctx.db, job, owner, "accepted", now, { result: { follow: outcome.result, field_present: outcome.fieldPresent, silent: true } });
    return { outcome: outcome.result };
  }
  if (probe && outcome.result !== "following" && outcome.result !== "not_following") {
    // Instagram could not answer before any interaction (no consent yet, error, …): the usual «ابدأ» private reply.
    await transitionFlow(ctx, l.flow, "awaiting_user_interaction", {}, `probe_${outcome.result}`);
    await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "opening", dedupKey: `opening:${l.flow.id}` }, now);
    await finishJob(ctx.db, job, owner, "accepted", now, { result: { follow: outcome.result, field_present: outcome.fieldPresent, probe: true } });
    return { outcome: outcome.result };
  }
  switch (outcome.result) {
    case "following":
      await transitionFlow(ctx, l.flow, "ready_to_deliver", { last_follow_result: "following" }, "follow_verified");
      if (prev === "not_following" && ctx.notify && !l.flow.is_demo) {
        await ctx.notify(l.account.tenant_id, "new_follower", `🎉 متابع جديد: ${l.participant.username ? "@" + l.participant.username : "شخص"} تابعك عبر أتمتة «${l.campaign.name}»`);
      }
      await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "content", dedupKey: `deliver:${l.flow.id}` }, now);
      break;
    case "not_following": {
      await transitionFlow(ctx, l.flow, "awaiting_follow", { last_follow_result: "not_following" }, "not_following");
      const purpose = prev === "not_following" ? "reminder" : "follow_request";
      await enqueue(ctx.db, { ...common, kind: "send_message", purpose, dedupKey: `msg:${l.flow.id}:${purpose}:${job.id}` }, now);
      // The person just said they followed, but Instagram can take a few seconds to reflect it:
      // re-check once, quietly, so the content arrives on its own if the follow lands shortly after.
      if (job.purpose === VERIFY_CHECK) {
        await enqueue(ctx.db, { ...common, kind: "follow_check", purpose: AUTO_RECHECK, runAt: now + AUTO_RECHECK_DELAY_MS, dedupKey: `recheck:${l.flow.id}:${job.id}` }, now);
      }
      // Optional automatic reminder later on (once per flow), which first re-checks the follow.
      const mins = Math.min(Math.max(0, l.campaign.follow_reminder_minutes ?? 0), MAX_REMINDER_MINUTES);
      if (mins > 0) {
        await enqueue(ctx.db, { ...common, kind: "follow_check", purpose: AUTO_REMINDER, runAt: now + mins * 60_000, dedupKey: `autoremind:${l.flow.id}` }, now);
      }
      break;
    }
    case "needs_interaction":
      await transitionFlow(ctx, l.flow, "awaiting_user_interaction", { last_follow_result: "needs_interaction" }, "needs_interaction");
      if (channelFor(l.flow) === "private_reply") {
        await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "opening", dedupKey: `opening:${l.flow.id}` }, now);
      } else if (windowOpen(l.participant, now)) {
        await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "start_prompt", dedupKey: `msg:${l.flow.id}:start_prompt:${job.id}` }, now);
      }
      break;
    case "unsupported":
      await transitionFlow(ctx, l.flow, "verification_unavailable", { last_follow_result: "unsupported" }, outcome.errorCode ?? "unsupported");
      await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "verify_unavailable", dedupKey: `msg:${l.flow.id}:verify_unavailable` }, now);
      break;
    default: // unknown | temporary_error — never treated as "not following", never delivers
      await transitionFlow(ctx, l.flow, "awaiting_follow", { last_follow_result: outcome.result }, outcome.errorCode ?? outcome.result);
      await enqueue(ctx.db, { ...common, kind: "send_message", purpose: "verify_error", dedupKey: `msg:${l.flow.id}:verify_error:${job.id}` }, now);
  }
  await finishJob(ctx.db, job, owner, "accepted", now, { result: { follow: outcome.result, field_present: outcome.fieldPresent } });
  return { outcome: outcome.result };
}

/**
 * Click tracking: the content button points to /l/<token> on this Worker, which counts the tap and redirects
 * to the real link. The token is created once per flow (a retry reuses it) and only for the content message.
 */
async function trackLink(ctx: EngineContext, l: Loaded, msg: OutgoingMessage): Promise<void> {
  if (!msg.linkButton || !l.campaign.track_clicks || !ctx.publicBaseUrl) return;
  await run(
    ctx.db,
    "UPDATE conversation_flows SET link_token = COALESCE(link_token, ?), link_url = ?, updated_at = ? WHERE id = ?",
    randomToken(16),
    msg.linkButton.url,
    ctx.now(),
    l.flow.id,
  );
  const row = await first<{ link_token: string }>(ctx.db, "SELECT link_token FROM conversation_flows WHERE id = ?", l.flow.id);
  if (row?.link_token) msg.linkButton = { ...msg.linkButton, url: `${ctx.publicBaseUrl.replace(/\/+$/, "")}/l/${row.link_token}` };
}

/**
 * Click tracking for a campaign's «قائمة تفاعلية»: the node's link button points to /l/<flow token>?k=<node key>;
 * the redirect looks the link up in the campaign's tree (never trusts a URL from the request).
 */
async function trackMenuLink(ctx: EngineContext, flowId: number, trackClicks: number, nodeKey: string, msg: OutgoingMessage): Promise<void> {
  if (!msg.menu?.link || !trackClicks || !ctx.publicBaseUrl) return;
  await run(ctx.db, "UPDATE conversation_flows SET link_token = COALESCE(link_token, ?), link_url = COALESCE(link_url, ?), updated_at = ? WHERE id = ?", randomToken(16), msg.menu.link.url, ctx.now(), flowId);
  const row = await first<{ link_token: string }>(ctx.db, "SELECT link_token FROM conversation_flows WHERE id = ?", flowId);
  if (row?.link_token) msg.menu = { ...msg.menu, link: { ...msg.menu.link, url: `${ctx.publicBaseUrl.replace(/\/+$/, "")}/l/${row.link_token}?k=${encodeURIComponent(nodeKey)}` } };
}

/** The tracked address of a flow's link. */
const trackedUrl = (ctx: EngineContext, token: string) => `${ctx.publicBaseUrl!.replace(/\/+$/, "")}/l/${token}`;

/**
 * «ذكّر اللي ما ضغط الرابط»: everything is checked again when its time comes. The conversation has already ended, so
 * whatever happens here never changes its state.
 */
async function execLinkReminder(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  const cancel = async (why: string): Promise<ExecResult> => {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: why });
    return { outcome: "cancelled" };
  };
  const l = await loadAll(ctx, job);
  if (!l) return cancel("flow_missing");
  const g = await guard(ctx, l);
  if (g) return cancel(g);
  const { flow, campaign: c, participant, account } = l;
  if (!(c.link_reminder_minutes > 0)) return cancel("reminder turned off");
  if (flow.state !== "content_sent" || !flow.link_token || !ctx.publicBaseUrl) return cancel("no tracked link");
  if (c.stock_out_at && c.stock_action === "waitlist") return cancel("out of stock");
  let now = ctx.now();
  // A wheel link only works while its wheel is on.
  if (flow.link_url?.startsWith(ctx.publicBaseUrl) && !(await activeWheel(ctx.db, c.id, now))) return cancel("wheel off");
  // Once per person, and never to someone who opened the link (also from an earlier comment on the same automation).
  const seen = await first(ctx.db, "SELECT 1 AS x FROM conversation_flows WHERE +campaign_id = ? AND participant_id = ? AND (link_clicks > 0 OR link_reminded_at IS NOT NULL) LIMIT 1", c.id, participant.id);
  if (seen) return cancel("link opened or already reminded");
  // The store is talking to them itself: an automatic line would cut into it.
  const human = await first(ctx.db, "SELECT 1 AS x FROM messages WHERE participant_id = ? AND direction = 'out' AND source IN ('manual', 'app') AND created_at > ? LIMIT 1", participant.id, flow.content_delivered_at ?? 0);
  if (human) return cancel("a person is replying");
  if (!windowOpen(participant, now)) return cancel("messaging window closed (24h since last user message)");
  const ent = await getEntitlement(ctx.db, account.tenant_id, now);
  if (!flow.is_demo && ent.limits.monthly_messages !== null && (await monthlyMessages(ctx.db, account.tenant_id, now)) >= ent.limits.monthly_messages) return cancel("monthly_limit_reached");
  const token = await ctx.getAccessToken(account);
  if (!token) {
    await finishJob(ctx.db, job, owner, "failed", now, { error: "no access token" });
    return { outcome: "failed" };
  }
  if (!(await markExternalStart(ctx.db, job, owner, now))) return { outcome: "lease_lost" };
  const { text } = buildMessage(LINK_REMINDER, l, "dm");
  const url = trackedUrl(ctx, flow.link_token);
  const started = now;
  const r = await ctx.meta(flow.is_demo === 1).sendMessage(token, account.ig_user_id, participant.igsid, { text: `${text}\n${url}`, linkButton: { title: LINK_BUTTON_TITLE, url, text } });
  now = ctx.now();
  if (r.ok) {
    await run(ctx.db, "UPDATE conversation_flows SET link_reminded_at = ? WHERE id = ?", now, flow.id);
    await recordAttempt(ctx.db, job, started, now, "accepted", { httpStatus: r.httpStatus });
    if (!flow.is_demo) await countMessage(ctx.db, account.tenant_id, now);
    await finishJob(ctx.db, job, owner, "accepted", now, { result: { message_id: r.data.message_id, channel: "dm" } });
    await recordMessage(ctx.db, { accountId: account.id, participantId: participant.id, direction: "out", source: "bot", kind: LINK_REMINDER, text: `${text}\n[${LINK_BUTTON_TITLE}]`, mid: r.data.message_id ?? null, isDemo: flow.is_demo === 1, at: now });
    return { outcome: "accepted" };
  }
  const e = r.error;
  await recordAttempt(ctx.db, job, started, now, e.kind, { httpStatus: e.httpStatus, errorCode: e.code !== undefined ? String(e.code) : e.kind, errorMessage: e.message, retryAfterMs: e.retryAfterMs });
  if (e.kind === "rate_limited" || e.kind === "retryable") return { outcome: await scheduleRetry(ctx.db, job, owner, now, e.message, e.retryAfterMs, { rateLimited: e.kind === "rate_limited" }), error: e };
  if (e.kind === "auth") await ctx.onAuthError?.(account, e.message);
  const status = e.kind === "uncertain" ? "uncertain" : "failed";
  await finishJob(ctx.db, job, owner, status, now, { error: `${e.kind}: ${e.message}` });
  return { outcome: status, error: e };
}

async function execSendMessage(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  if (job.purpose === LINK_REMINDER) return execLinkReminder(ctx, job, owner);
  const l = await loadAll(ctx, job);
  if (!l) return cancelFlowAndJob(ctx, job, owner, null, "flow_missing");
  if (TERMINAL_FLOW_STATES.includes(l.flow.state) && !(job.purpose === "verify_unavailable" && l.flow.state === "verification_unavailable")) {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: `flow ${l.flow.state}` });
    return { outcome: "cancelled" };
  }
  const g = await guard(ctx, l);
  if (g) return cancelFlowAndJob(ctx, job, owner, l, g);

  const purpose = job.purpose ?? "";
  let now = ctx.now();
  const isContent = purpose === "content";
  if (GATE_PURPOSES.has(purpose) && !followGated(l.campaign, l.account)) {
    // A follow-gate message queued before the requirement was removed: send the content instead.
    if (l.flow.state === "awaiting_user_interaction" || l.flow.state === "awaiting_follow") return deliverWithoutGate(ctx, job, owner, l, l.flow.state);
    await finishJob(ctx.db, job, owner, "cancelled", now, { error: "follow no longer required" });
    return { outcome: "cancelled" };
  }

  if (isContent) {
    // Re-check delivery limits and follow eligibility right before sending the protected content.
    if (l.campaign.max_deliveries_per_user > 0) {
      const d = await first<{ n: number }>(
        ctx.db,
        "SELECT COUNT(*) AS n FROM conversation_flows WHERE +campaign_id = ? AND participant_id = ? AND state = 'content_sent' AND created_at >= ?",
        l.campaign.id,
        l.participant.id,
        (l.campaign.lamma && l.campaign.lamma_started_at) || 0,
      );
      if ((d?.n ?? 0) >= l.campaign.max_deliveries_per_user) return cancelFlowAndJob(ctx, job, owner, l, "max_deliveries_reached");
    }
    if (followGated(l.campaign, l.account)) {
      const fresh = l.flow.last_follow_result === "following" && !!l.participant.last_follow_checked_at && now - l.participant.last_follow_checked_at < FOLLOW_FRESHNESS_MS;
      if (!fresh) {
        if (l.flow.state === "delivering") await transitionFlow(ctx, l.flow, "ready_to_deliver", {}, "recheck_before_delivery");
        if (l.flow.state === "ready_to_deliver") {
          await transitionFlow(ctx, l.flow, "checking_follow", {}, "recheck_before_delivery");
          await enqueue(ctx.db, { kind: "follow_check", accountId: l.account.id, flowId: l.flow.id, campaignId: l.campaign.id, isDemo: l.flow.is_demo === 1, dedupKey: `follow:${l.flow.id}:recheck:${job.id}` }, now);
        }
        await finishJob(ctx.db, job, owner, "cancelled", now, { error: "follow status stale; re-check scheduled" });
        return { outcome: "cancelled" };
      }
    }
    if (l.flow.state === "ready_to_deliver" && !(await transitionFlow(ctx, l.flow, "delivering"))) {
      await finishJob(ctx.db, job, owner, "cancelled", now, { error: "flow changed concurrently" });
      return { outcome: "cancelled" };
    }
    if (l.flow.state !== "delivering") {
      await finishJob(ctx.db, job, owner, "cancelled", now, { error: `unexpected flow state ${l.flow.state}` });
      return { outcome: "cancelled" };
    }
  }

  const channel = channelFor(l.flow);
  if (channel === "private_reply") {
    const t = await eventTime(ctx.db, l.flow.trigger_event_id, l.flow.created_at);
    if (now - t > PRIVATE_REPLY_WINDOW_MS) {
      await transitionFlow(ctx, l.flow, "expired", { private_reply_status: "failed" }, "private_reply_window_expired");
      await finishJob(ctx.db, job, owner, "failed", now, { error: "private reply window (7 days) expired" });
      return { outcome: "failed" };
    }
  } else if (!windowOpen(l.participant, now)) {
    await transitionFlow(ctx, l.flow, "expired", isContent ? { content_status: "failed" } : {}, "messaging_window_closed");
    await finishJob(ctx.db, job, owner, "failed", now, { error: "messaging window closed (24h since last user message)" });
    return { outcome: "failed" };
  }

  // Campaign tags (UTM) on the content link only where the plan includes them.
  if (isContent && l.campaign.utm !== 0 && !l.flow.is_demo && !(await getEntitlement(ctx.db, l.account.tenant_id, ctx.now())).limits.utm) l.campaign = { ...l.campaign, utm: 0 };
  let msg = buildMessage(purpose, l, channel);
  // «قائمة تفاعلية»: the campaign's own menu instead of the content message (the content if the tree is missing or
  // the plan no longer includes the menu).
  // «عجلة الحظ»: the person's wheel link instead of the content link (while the wheel is on and the plan includes
  // the wheel — its own switch, not the draws). A wheel linked to the automation wins over its menu.
  let wheelMsg: typeof msg | null = null;
  if (isContent && ctx.publicBaseUrl && !l.campaign.lamma && !l.campaign.race) {
    const wheel = await activeWheel(ctx.db, l.campaign.id, ctx.now());
    const ent = wheel ? await getEntitlement(ctx.db, l.account.tenant_id, ctx.now()) : null;
    if (wheel && ent && (ent.owner || (ent.active && ent.limits.wheel) || l.flow.is_demo === 1)) {
      const url = await wheelLink(ctx.db, wheel, l.participant.id, l.flow.id, ctx.publicBaseUrl, ctx.now());
      const text = (wheel.message?.trim() || DEFAULT_WHEEL_MESSAGE).slice(0, 600);
      wheelMsg = { text: `${text}\n${url}`, linkButton: { title: "🎡 لف العجلة", url, text } };
    }
  }
  if (wheelMsg) msg = wheelMsg;
  else if (isContent && l.campaign.send_menu) {
    const root = parseMenuRoot(l.campaign.menu_root);
    const ent = await getEntitlement(ctx.db, l.account.tenant_id, ctx.now());
    if (root && (ent.owner || ent.limits.dm_menu || l.flow.is_demo === 1)) {
      msg = menuMessage(root, l.campaign.id);
      await trackMenuLink(ctx, l.flow.id, l.campaign.track_clicks, root.key, msg);
    }
  }
  if (isContent && msg.linkButton) await trackLink(ctx, l, msg);
  const token = await ctx.getAccessToken(l.account);
  if (!token) {
    await finishJob(ctx.db, job, owner, "failed", now, { error: "no access token" });
    return { outcome: "failed" };
  }
  if (!(await markExternalStart(ctx.db, job, owner, now))) return { outcome: "lease_lost" };
  const meta = ctx.meta(l.flow.is_demo === 1);
  const started = now;
  const r =
    channel === "private_reply"
      ? await meta.sendPrivateReply(token, l.account.ig_user_id, l.flow.source_comment_id!, msg)
      : await meta.sendMessage(token, l.account.ig_user_id, l.participant.igsid, msg);
  now = ctx.now();

  if (r.ok) {
    await recordAttempt(ctx.db, job, started, now, "accepted", { httpStatus: r.httpStatus });
    if (!l.flow.is_demo) await countMessage(ctx.db, l.account.tenant_id, now);
    await finishJob(ctx.db, job, owner, "accepted", now, { result: { message_id: r.data.message_id, channel, text: l.flow.is_demo ? msg.text : undefined, quick_replies: l.flow.is_demo ? msg.quickReplies : undefined, link_button: l.flow.is_demo ? msg.linkButton : undefined, account_button: l.flow.is_demo ? msg.accountButton : undefined, menu: l.flow.is_demo ? msg.menu : undefined } });
    if (channel === "private_reply") {
      await run(ctx.db, "UPDATE conversation_flows SET private_reply_status = 'accepted', updated_at = ? WHERE id = ?", now, l.flow.id);
      l.flow.private_reply_status = "accepted";
    }
    await recordMessage(ctx.db, {
      accountId: l.account.id,
      participantId: l.participant.id,
      direction: "out",
      source: "bot",
      kind: channel === "private_reply" ? "private_reply" : purpose,
      text: msg.linkButton ? `${msg.linkButton.text}\n[${msg.linkButton.title}]` : msg.menu ? [msg.text, msg.menu.link ? `[${msg.menu.link.title}]` : "", ...msg.menu.options.map((o) => `• ${o.title}`)].filter(Boolean).join("\n") : msg.text,
      mid: r.data.message_id ?? null,
      isDemo: l.flow.is_demo === 1,
      at: now,
    });
    if (isContent) {
      await transitionFlow(ctx, l.flow, "content_sent", { content_status: "accepted", content_delivered_at: now }, "content_accepted_by_meta");
      // The simulator sends nothing later, so it plans no reminder.
      const wait = Math.min(l.campaign.link_reminder_minutes ?? 0, MAX_REMINDER_MINUTES);
      if (wait > 0 && !l.flow.is_demo && ctx.publicBaseUrl && msg.linkButton?.url.startsWith(trackedUrl(ctx, ""))) {
        await enqueue(ctx.db, { kind: "send_message", purpose: LINK_REMINDER, accountId: l.account.id, flowId: l.flow.id, campaignId: l.campaign.id, runAt: now + wait * 60_000, dedupKey: `linkremind:${l.flow.id}` }, now);
      }
      // One notice when a «لمّة» completes or the prizes are gone, not one per person.
      if (ctx.notify && !l.flow.is_demo && !l.campaign.lamma && !l.campaign.race) {
        await ctx.notify(l.account.tenant_id, "delivery", `✅ استلم ${l.participant.username ? "@" + l.participant.username : "شخص"} محتوى أتمتة «${l.campaign.name}»`);
      }
    }
    // «اكتملت اللمّة، شيّك على الخاص»: only after the person's message really went out. Its own key: the comment may
    // already have «وصلنا كم» under it.
    if (isContent && l.campaign.lamma && l.campaign.lamma_done_public && (l.campaign.lamma_completed_at || l.flow.is_demo) && l.flow.source_comment_id) {
      await enqueue(ctx.db, { kind: "public_reply", purpose: "lamma_done", accountId: l.account.id, flowId: l.flow.id, campaignId: l.campaign.id, isDemo: l.flow.is_demo === 1, dedupKey: `lamma_done:${l.flow.source_comment_id}` }, now);
    }
    if (channel === "private_reply" && l.campaign.public_reply_enabled && l.flow.source_comment_id) {
      await enqueue(ctx.db, { kind: "public_reply", purpose: "success", accountId: l.account.id, flowId: l.flow.id, campaignId: l.campaign.id, isDemo: l.flow.is_demo === 1, dedupKey: `public_reply:${l.flow.source_comment_id}` }, now);
    }
    return { outcome: "accepted" };
  }

  const e = r.error;
  await recordAttempt(ctx.db, job, started, now, e.kind, { httpStatus: e.httpStatus, errorCode: e.code !== undefined ? String(e.code) : e.kind, errorMessage: e.message, retryAfterMs: e.retryAfterMs });
  if (e.kind === "uncertain") {
    await finishJob(ctx.db, job, owner, "uncertain", now, { error: e.message });
    await run(
      ctx.db,
      `UPDATE conversation_flows SET ${channel === "private_reply" ? "private_reply_status = 'uncertain'," : ""} ${isContent ? "content_status = 'uncertain'," : ""} state_reason = 'uncertain_needs_review', updated_at = ? WHERE id = ?`,
      now,
      l.flow.id,
    );
    return { outcome: "uncertain", error: e };
  }
  if (e.kind === "rate_limited" || e.kind === "retryable") {
    const st = await scheduleRetry(ctx.db, job, owner, now, e.message, e.retryAfterMs, { rateLimited: e.kind === "rate_limited" });
    if (st === "failed") await failFlow(ctx, l, channel, isContent, e.message);
    else if (isContent && l.flow.state === "delivering") await transitionFlow(ctx, l.flow, "ready_to_deliver", {}, "retry_scheduled");
    return { outcome: st, error: e };
  }
  if (e.kind === "auth") await ctx.onAuthError?.(l.account, e.message);
  await finishJob(ctx.db, job, owner, "failed", now, { error: `${e.kind}: ${e.message}` });
  if (e.kind === "window_closed") {
    await transitionFlow(ctx, l.flow, "expired", channel === "private_reply" ? { private_reply_status: "failed" } : {}, "messaging_window_closed");
  } else {
    await failFlow(ctx, l, channel, isContent, `${e.kind}: ${e.message}`);
  }
  if (channel === "private_reply" && l.campaign.public_reply_enabled && l.campaign.public_reply_on_dm_fail === "fallback" && l.campaign.public_reply_fallback_text && l.flow.source_comment_id) {
    await enqueue(ctx.db, { kind: "public_reply", purpose: "fallback", accountId: l.account.id, flowId: l.flow.id, campaignId: l.campaign.id, isDemo: l.flow.is_demo === 1, dedupKey: `public_reply:${l.flow.source_comment_id}` }, now);
  }
  return { outcome: "failed", error: e };
}

async function failFlow(ctx: EngineContext, l: Loaded, channel: string, isContent: boolean, reason: string) {
  const extra: Record<string, unknown> = {};
  if (channel === "private_reply") extra.private_reply_status = "failed";
  if (isContent) extra.content_status = "failed";
  const fresh = await loadFlow(ctx.db, l.flow.id);
  if (fresh && !TERMINAL_FLOW_STATES.includes(fresh.state)) await transitionFlow(ctx, fresh, "failed", extra, reason.slice(0, 200));
}

async function execPublicReply(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  const l = await loadAll(ctx, job);
  if (!l || !l.flow.source_comment_id) {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: "no comment" });
    return { outcome: "cancelled" };
  }
  const g = await guard(ctx, l);
  if (g) {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: g });
    return { outcome: "cancelled" };
  }
  const vars = { username: l.participant.username, account_username: l.account.username, account_link: accountLink(l.account) };
  let text: string;
  // Several phrasings (one per line) rotate between comments so the replies don't look like spam.
  if (job.purpose === "fallback") {
    const pool = publicReplyVariants(l.campaign.public_reply_fallback_text);
    text = pool.length ? renderTemplate(pickVariant(pool, l.flow.id), vars) : "";
  } else if (job.purpose === "lamma") {
    // «وصلنا 31 من 50»: the number as it is now; nothing once it is reached or over.
    const c = l.campaign;
    const count = c.lamma_completed_at || c.lamma_closed_at ? Infinity : await lammaCount(ctx.db, c.id);
    text = c.lamma_target && count < c.lamma_target ? lammaProgress(count, c.lamma_target, c.lamma_public_text) : "";
  } else if (job.purpose === "lamma_done") {
    const pool = publicReplyVariants(l.campaign.lamma_done_public_text);
    text = renderTemplate(pickVariant(pool.length ? pool : [LAMMA_DONE_PUBLIC_TEXT], l.flow.id), vars);
  } else if (job.purpose === "race") {
    text = raceAnnounce(parseTiers(l.campaign.race_tiers), l.flow.race_rank ?? 0);
  } else {
    // A follow-gated campaign (or one that asks before the link) must not publicly claim delivery before the content was actually sent.
    const gated = followGated(l.campaign, l.account);
    const mustNotClaim = (gated || asksBeforeLink(l.campaign, gated)) && l.flow.state !== "content_sent";
    let pool = publicReplyVariants(l.campaign.public_reply_text);
    if (mustNotClaim) pool = pool.filter((v) => !claimsDelivery(v));
    if (!pool.length) pool = SAFE_PUBLIC_REPLIES;
    text = renderTemplate(pickVariant(pool, l.flow.id), vars);
    if (mustNotClaim && claimsDelivery(text)) text = pickVariant(SAFE_PUBLIC_REPLIES, l.flow.id);
    // «الردود الذكية»: Claude words this reply (in the style of the campaign's own replies); the fixed one if not.
    if (ctx.smartReply && !l.flow.is_demo) {
      const comment = await commentTextOf(ctx.db, l.flow.trigger_event_id);
      const smart = comment
        ? await ctx.smartReply(l.account.tenant_id, { comment, username: l.participant.username, examples: pool.map((v) => renderTemplate(v, vars)), dmSent: !mustNotClaim, platform: "instagram" })
        : null;
      if (smart && !(mustNotClaim && claimsDelivery(smart))) text = smart;
    }
  }
  text = stripContent(text, l.campaign.final_url);
  let now = ctx.now();
  if (!text) {
    await finishJob(ctx.db, job, owner, "cancelled", now, { error: "empty public reply" });
    return { outcome: "cancelled" };
  }
  const token = await ctx.getAccessToken(l.account);
  if (!token) {
    await finishJob(ctx.db, job, owner, "failed", now, { error: "no access token" });
    return { outcome: "failed" };
  }
  if (!(await markExternalStart(ctx.db, job, owner, now))) return { outcome: "lease_lost" };
  const started = now;
  const r = await ctx.meta(l.flow.is_demo === 1).replyToComment(token, l.flow.source_comment_id, text);
  now = ctx.now();
  if (r.ok) {
    await recordAttempt(ctx.db, job, started, now, "accepted", { httpStatus: r.httpStatus });
    if (!l.flow.is_demo) await countMessage(ctx.db, l.account.tenant_id, now);
    await finishJob(ctx.db, job, owner, "accepted", now, { result: { id: r.data.id, text: l.flow.is_demo ? text : undefined } });
    await run(ctx.db, "UPDATE conversation_flows SET public_reply_status = 'accepted', updated_at = ? WHERE id = ?", now, l.flow.id);
    return { outcome: "accepted" };
  }
  const e = r.error;
  await recordAttempt(ctx.db, job, started, now, e.kind, { httpStatus: e.httpStatus, errorCode: e.code !== undefined ? String(e.code) : e.kind, errorMessage: e.message });
  let status: string;
  if (e.kind === "uncertain") {
    await finishJob(ctx.db, job, owner, "uncertain", now, { error: e.message });
    status = "uncertain";
  } else if (e.kind === "rate_limited" || e.kind === "retryable") {
    status = await scheduleRetry(ctx.db, job, owner, now, e.message, e.retryAfterMs, { rateLimited: e.kind === "rate_limited" });
  } else {
    if (e.kind === "auth") await ctx.onAuthError?.(l.account, e.message);
    await finishJob(ctx.db, job, owner, "failed", now, { error: `${e.kind}: ${e.message}` });
    status = "failed";
  }
  await run(ctx.db, "UPDATE conversation_flows SET public_reply_status = ?, updated_at = ? WHERE id = ?", status, now, l.flow.id);
  return { outcome: status, error: e };
}

/** DM menu: the menu message, or the reply of a tapped option (with its own options). */
async function execMenuSend(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  const p = JSON.parse(job.payload || "{}") as { participant_id?: number; node?: string; root?: boolean; campaign_id?: number };
  const cancel = async (why: string): Promise<ExecResult> => {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: why });
    return { outcome: "cancelled" };
  };
  const account = job.account_id ? await loadAccount(ctx.db, job.account_id) : null;
  const participant = p.participant_id ? await loadParticipant(ctx.db, p.participant_id) : null;
  if (!account || !participant || participant.account_id !== account.id) return cancel("missing account or person");
  if (account.status !== "active" || account.tenant_status !== "active") return cancel("account not active");
  let node: MenuNode | null = null;
  if (p.campaign_id) {
    // A campaign's own «قائمة تفاعلية» (only while that campaign of this customer is active).
    const root = await campaignMenuRoot(ctx.db, account.tenant_id, p.campaign_id, account.is_demo === 1);
    node = root && p.node ? findNode(root, p.node) : null;
  } else {
    const menu = await loadMenu(ctx.db, account.tenant_id);
    const parts = menuParts(menu);
    const on = p.root ? parts.auto : parts.auto || parts.ice || parts.persistent;
    node = on && p.node ? findNode(menu!.root, p.node) : null;
  }
  if (!node) return cancel("menu off or option removed");
  let now = ctx.now();
  if (!windowOpen(participant, now)) {
    await finishJob(ctx.db, job, owner, "failed", now, { error: "messaging window closed (24h since last user message)" });
    return { outcome: "failed" };
  }
  const token = await ctx.getAccessToken(account);
  if (!token) {
    await finishJob(ctx.db, job, owner, "failed", now, { error: "no access token" });
    return { outcome: "failed" };
  }
  if (!(await markExternalStart(ctx.db, job, owner, now))) return { outcome: "lease_lost" };
  const msg = menuMessage(node, p.campaign_id);
  if (p.campaign_id && msg.menu?.link) {
    // The person's latest conversation in this campaign carries the tap count.
    const flow = await first<{ id: number; track_clicks: number }>(
      ctx.db,
      "SELECT f.id, c.track_clicks FROM conversation_flows f JOIN campaigns c ON c.id = f.campaign_id WHERE f.campaign_id = ? AND f.participant_id = ? AND c.tenant_id = ? ORDER BY f.id DESC LIMIT 1",
      p.campaign_id, participant.id, account.tenant_id,
    );
    if (flow) await trackMenuLink(ctx, flow.id, flow.track_clicks, node.key, msg);
  }
  const started = now;
  const r = await ctx.meta(account.is_demo === 1).sendMessage(token, account.ig_user_id, participant.igsid, msg);
  now = ctx.now();
  if (r.ok) {
    await recordAttempt(ctx.db, job, started, now, "accepted", { httpStatus: r.httpStatus });
    if (!account.is_demo) await countMessage(ctx.db, account.tenant_id, now);
    if (p.root) await run(ctx.db, "UPDATE participants SET menu_sent_at = ? WHERE id = ?", now, participant.id);
    // The simulator shows what was sent (demo only).
    await finishJob(ctx.db, job, owner, "accepted", now, { result: { message_id: r.data.message_id, node: node.key, ...(account.is_demo === 1 ? { text: msg.text, menu: msg.menu } : {}) } });
    await recordMessage(ctx.db, {
      accountId: account.id,
      participantId: participant.id,
      direction: "out",
      source: "bot",
      kind: "menu",
      text: [node.text, node.link ? `[${node.link.title}]` : "", ...node.children.map((c) => `• ${c.label}`)].filter(Boolean).join("\n"),
      mid: r.data.message_id ?? null,
      isDemo: account.is_demo === 1,
      at: now,
    });
    return { outcome: "accepted" };
  }
  const e = r.error;
  await recordAttempt(ctx.db, job, started, now, e.kind, { httpStatus: e.httpStatus, errorCode: e.code !== undefined ? String(e.code) : e.kind, errorMessage: e.message, retryAfterMs: e.retryAfterMs });
  if (e.kind === "uncertain") {
    await finishJob(ctx.db, job, owner, "uncertain", now, { error: e.message });
    return { outcome: "uncertain", error: e };
  }
  if (e.kind === "rate_limited" || e.kind === "retryable") {
    const st = await scheduleRetry(ctx.db, job, owner, now, e.message, e.retryAfterMs, { rateLimited: e.kind === "rate_limited" });
    return { outcome: st, error: e };
  }
  if (e.kind === "auth") await ctx.onAuthError?.(account, e.message);
  await finishJob(ctx.db, job, owner, "failed", now, { error: `${e.kind}: ${e.message}` });
  return { outcome: "failed", error: e };
}

/** «وين طلبي؟»: the order status line, worked out when the message arrived (status only, no personal data). */
async function execOrderReply(ctx: EngineContext, job: JobRow, owner: string): Promise<ExecResult> {
  const p = JSON.parse(job.payload || "{}") as { participant_id?: number; text?: string };
  const account = job.account_id ? await loadAccount(ctx.db, job.account_id) : null;
  const participant = p.participant_id ? await loadParticipant(ctx.db, p.participant_id) : null;
  if (!account || !participant || participant.account_id !== account.id || !p.text) {
    await finishJob(ctx.db, job, owner, "cancelled", ctx.now(), { error: "missing account, person or text" });
    return { outcome: "cancelled" };
  }
  let now = ctx.now();
  if (account.status !== "active" || account.tenant_status !== "active") {
    await finishJob(ctx.db, job, owner, "cancelled", now, { error: "account not active" });
    return { outcome: "cancelled" };
  }
  if (!windowOpen(participant, now)) {
    await finishJob(ctx.db, job, owner, "failed", now, { error: "messaging window closed (24h since last user message)" });
    return { outcome: "failed" };
  }
  const token = await ctx.getAccessToken(account);
  if (!token) {
    await finishJob(ctx.db, job, owner, "failed", now, { error: "no access token" });
    return { outcome: "failed" };
  }
  if (!(await markExternalStart(ctx.db, job, owner, now))) return { outcome: "lease_lost" };
  const started = now;
  const r = await ctx.meta(account.is_demo === 1).sendMessage(token, account.ig_user_id, participant.igsid, { text: p.text });
  now = ctx.now();
  if (r.ok) {
    await recordAttempt(ctx.db, job, started, now, "accepted", { httpStatus: r.httpStatus });
    if (!account.is_demo) await countMessage(ctx.db, account.tenant_id, now);
    await finishJob(ctx.db, job, owner, "accepted", now, { result: { message_id: r.data.message_id, ...(account.is_demo === 1 ? { text: p.text } : {}) } });
    await recordMessage(ctx.db, { accountId: account.id, participantId: participant.id, direction: "out", source: "bot", kind: "order", text: p.text, mid: r.data.message_id ?? null, isDemo: account.is_demo === 1, at: now });
    return { outcome: "accepted" };
  }
  const e = r.error;
  await recordAttempt(ctx.db, job, started, now, e.kind, { httpStatus: e.httpStatus, errorCode: e.code !== undefined ? String(e.code) : e.kind, errorMessage: e.message, retryAfterMs: e.retryAfterMs });
  if (e.kind === "rate_limited" || e.kind === "retryable") {
    const st = await scheduleRetry(ctx.db, job, owner, now, e.message, e.retryAfterMs, { rateLimited: e.kind === "rate_limited" });
    return { outcome: st, error: e };
  }
  if (e.kind === "auth") await ctx.onAuthError?.(account, e.message);
  await finishJob(ctx.db, job, owner, e.kind === "uncertain" ? "uncertain" : "failed", now, { error: `${e.kind}: ${e.message}` });
  return { outcome: e.kind === "uncertain" ? "uncertain" : "failed", error: e };
}

export interface RunQueueOptions {
  owner?: string;
  maxJobs?: number;
  leaseMs?: number;
  deadlineMs?: number;
  demoOnly?: boolean;
  includeDemo?: boolean;
  /** Stop when the external subrequest budget is nearly used (Workers Free: 50 per invocation). */
  budget?: { used: () => number; limit: number };
  /**
   * When the queue is empty, wait for a job that becomes due within this many ms (e.g. a follow re-check a few
   * seconds out) instead of leaving it to the next cron tick. Bounded by `deadlineMs`; sleeping uses no CPU time.
   */
  waitForSoonMs?: number;
  /** Accounts (row ids) answered before anyone else: the ones the webhook at hand is for. */
  prefer?: number[];
  /** How many accounts are worked on at the same time (default 1). */
  lanes?: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Works through the queue. Customers are served in turn: one job of the account waiting longest, one of the next…, so
 * one busy post never holds up everybody else's replies. An account is worked on by one lane at a time.
 */
export async function runQueue(ctx: EngineContext, o: RunQueueOptions = {}): Promise<{ processed: number; recovered: number }> {
  const owner = o.owner ?? crypto.randomUUID();
  const started = Date.now();
  const recovered = await recoverStaleLeases(ctx.db, ctx.now());
  const maxJobs = o.maxJobs ?? 20;
  const demos: Array<0 | 1> = o.demoOnly ? [1] : o.includeDemo === false ? [0] : [0, 1];
  type Turn = { k: number; demo: 0 | 1 };
  const id = (t: Turn) => `${t.demo}:${t.k}`;
  let processed = 0;
  let turns: Turn[] = [];
  let listedAt = 0;
  const busy = new Set<string>();
  const list = async () => {
    listedAt = Date.now();
    const next: Turn[] = [];
    for (const demo of demos) for (const k of await dueTurns(ctx.db, ctx.now(), demo)) next.push({ k, demo });
    turns = next;
  };
  const claim = async (t: Turn): Promise<{ job: JobRow; t: Turn } | null> => {
    if (busy.has(id(t))) return null;
    busy.add(id(t));
    const job = await claimTurn(ctx.db, owner, ctx.now(), o.leaseMs ?? 60_000, t.k, t.demo).catch((e) => (busy.delete(id(t)), Promise.reject(e)));
    if (job) return { job, t };
    busy.delete(id(t));
    return null;
  };
  const next = async () => {
    for (const k of o.prefer ?? []) {
      const got = await claim({ k, demo: 0 });
      if (got) return got;
    }
    // The list is read again when it runs out, and every few seconds for accounts that became due meanwhile.
    for (let fresh = false; ; ) {
      if (!turns.length || Date.now() - listedAt > 5_000) {
        if (fresh) return null;
        await list();
        fresh = true;
      }
      const t = turns.shift();
      if (!t) return null;
      const got = await claim(t);
      if (got) return got;
    }
  };
  const stop = () => (o.deadlineMs !== undefined && Date.now() - started > o.deadlineMs) || (o.budget !== undefined && o.budget.used() >= o.budget.limit - 4);
  const lane = async () => {
    while (processed < maxJobs && !stop()) {
      processed++; // the place is taken before claiming: lanes together never pass maxJobs
      const got = await next().catch((e) => (processed--, Promise.reject(e)));
      if (!got) {
        processed--;
        if (!o.waitForSoonMs) break;
        const soon = await first<{ run_at: number }>(
          ctx.db,
          `SELECT MIN(run_at) AS run_at FROM action_jobs WHERE status IN ('pending','retry_scheduled') AND kind = 'follow_check'
             AND run_at > ? AND is_demo = ${o.demoOnly ? 1 : 0}`,
          ctx.now(),
        );
        const wait = soon?.run_at != null ? soon.run_at - ctx.now() : Infinity;
        const left = o.deadlineMs ? o.deadlineMs - (Date.now() - started) : o.waitForSoonMs;
        if (wait > o.waitForSoonMs || wait + 500 > left) break;
        await sleep(Math.max(0, wait) + 200);
        continue;
      }
      try {
        await runOne(ctx, got.job, owner);
      } finally {
        busy.delete(id(got.t));
        turns.push(got.t);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, o.lanes ?? 1) }, lane));
  return { processed, recovered };
}

async function runOne(ctx: EngineContext, job: JobRow, owner: string): Promise<void> {
  try {
    await executeJob(ctx, job, owner);
  } catch (err) {
    const msg = String((err as Error)?.message ?? err).slice(0, 300);
    const fresh = await first<JobRow>(ctx.db, "SELECT * FROM action_jobs WHERE id = ?", job.id);
    if (fresh && fresh.status === "processing" && fresh.lease_owner === owner) {
      if (fresh.external_call_started_at && SIDE_EFFECT_KINDS.includes(fresh.kind)) {
        await finishJob(ctx.db, fresh, owner, "uncertain", ctx.now(), { error: `internal error after send: ${msg}` });
      } else {
        await scheduleRetry(ctx.db, fresh, owner, ctx.now(), `internal error: ${msg}`);
      }
    }
  }
}
