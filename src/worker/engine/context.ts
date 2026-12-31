import type { MetaClient } from "../meta/types";
import { canTransition, type FlowState } from "../../shared/states";
import { first, run } from "../lib/db";

export interface EngineContext {
  db: D1Database;
  now: () => number;
  /** Real Meta client for production rows, simulator for demo rows. */
  meta: (isDemo: boolean) => MetaClient;
  /** Returns the decrypted access token for an account (or a placeholder for demo). */
  getAccessToken: (account: AccountRow) => Promise<string | null>;
  /** Called when Meta reports that the token is no longer valid. */
  onAuthError?: (account: AccountRow, message: string) => Promise<void>;
  /** Public origin of this Worker (e.g. https://x.workers.dev); enables tracked content links. */
  publicBaseUrl?: string;
  /** Owner notifications (Telegram), best-effort: never throws, never blocks the flow. */
  /** Telegram notification to the account's owner (tenant). */
  notify?: (tenantId: number, kind: NotifyKind, text: string) => Promise<void>;
  /** «الردود الذكية»: Claude's public reply to a comment, or null (off, failed) — the fixed replies are used then. */
  /** «تتبّع الطلبات»: an order's current status read from the store (Salla), or null. */
  liveOrderStatus?: (storeId: number, orderId: string) => Promise<string | null>;
  smartReply?: (tenantId: number, input: { comment: string; username?: string | null; examples: string[]; dmSent: boolean; platform: "instagram" | "facebook" }) => Promise<string | null>;
}

export type NotifyKind = "new_follower" | "delivery" | "reauth" | "failures" | "spike" | "usage" | "report" | "test" | "expiry" | "domain" | "stock" | "story" | "plan" | "service" | "message" | "support" | "support_reply" | "referral" | "system" | "security";

export interface AccountRow {
  id: number;
  ig_user_id: string;
  app_scoped_id: string | null;
  username: string | null;
  is_demo: number;
  status: string;
  follow_check_support: string;
  /** The customer (tenant) the account belongs to. */
  tenant_id: number;
  /** active | suspended (a suspended customer's automation never runs). */
  tenant_status?: string;
  /** The owner allowed the follow REQUIREMENT on this account (admin panel only). */
  follow_gate_allowed?: number;
}

/**
 * Whether a campaign's follow requirement is in effect: only on accounts the owner explicitly allowed
 * (the simulator's demo account follows the campaign setting). Everyone else gets the optional invitation.
 */
export function followGated(c: { require_follow: number }, a: { is_demo: number; follow_gate_allowed?: number }): boolean {
  return !!c.require_follow && (a.is_demo === 1 || a.follow_gate_allowed === 1);
}

export interface CampaignRow {
  id: number;
  tenant_id: number;
  name: string;
  type: "comment" | "story_reply" | "story_mention";
  status: string;
  priority: number;
  scope: "all" | "selected";
  match_all: number;
  unify_alef: number;
  include_replies: number;
  require_follow: number;
  follow_invite: number;
  follow_invite_text: string | null;
  opening_text: string | null;
  follow_request_text: string | null;
  follow_reminder_text: string | null;
  verify_error_text: string | null;
  final_text: string;
  final_url: string | null;
  stock_action?: string | null;
  out_of_stock_text?: string | null;
  stock_out_at?: number | null;
  utm?: number;
  /** 1 = the content message is the account's DM menu. */
  send_menu?: number;
  /** That campaign's own menu tree (JSON of the root node). */
  menu_root?: string | null;
  public_reply_enabled: number;
  public_reply_text: string | null;
  public_reply_on_dm_fail: "none" | "fallback";
  public_reply_fallback_text: string | null;
  schedule_start: number | null;
  schedule_end: number | null;
  per_user_cooldown_hours: number;
  max_deliveries_per_user: number;
  max_verify_attempts: number;
  verify_cooldown_seconds: number;
  process_old_events: number;
  activated_at: number | null;
  deleted_at: number | null;
  track_clicks: number;
  follow_reminder_minutes: number;
  link_reminder_minutes: number;
  link_reminder_text: string | null;
  link_ask_text: string | null;
  link_ask_button: string | null;
  auto_new_media: number;
  auto_new_since: number | null;
  auto_new_reels_only: number;
  /** «المنشور القادم فقط»: attaches to the first item published after `auto_new_since`, then stays on it. */
  next_media_only: number;
  /** «لمّة»: the code goes to everyone once enough people joined (see engine/lamma.ts). */
  lamma: number;
  lamma_target: number | null;
  lamma_public: number;
  lamma_public_text: string | null;
  lamma_fallback: number;
  lamma_fallback_text: string | null;
  lamma_fallback_code: string | null;
  lamma_fallback_codes: string | null;
  lamma_fallback_used: string | null;
  lamma_done_public: number;
  lamma_done_public_text: string | null;
  lamma_started_at: number | null;
  lamma_ends_at: number | null;
  lamma_completed_at: number | null;
  lamma_closed_at: number | null;
  /** «الأسرع يكسب»: prizes by order of commenting (see engine/race.ts). */
  race: number;
  race_tiers: string | null;
  race_public: number;
  race_rest: number;
  race_rest_text: string | null;
  race_rest_code: string | null;
  race_count: number;
  store_coupon: string | null;
}

export interface ParticipantRow {
  id: number;
  account_id: number;
  igsid: string;
  username: string | null;
  is_demo: number;
  last_user_message_at: number | null;
  consent_at: number | null;
  last_follow_status: string | null;
  last_follow_checked_at: number | null;
  demo_follow_script: string | null;
  last_message_at?: number | null;
}

export interface FlowRow {
  id: number;
  account_id: number;
  campaign_id: number;
  participant_id: number;
  trigger_event_id: number | null;
  trigger_type: string;
  source_comment_id: string | null;
  source_media_id: string | null;
  state: FlowState;
  is_demo: number;
  start_token: string;
  verify_token: string;
  private_reply_status: string | null;
  public_reply_status: string | null;
  content_status: string | null;
  verify_attempts: number;
  verify_window_start: number | null;
  last_verify_at: number | null;
  last_follow_result: string | null;
  content_delivered_at: number | null;
  state_reason: string | null;
  expires_at: number | null;
  created_at: number;
  updated_at: number;
  link_token?: string | null;
  link_url?: string | null;
  link_clicks?: number;
  link_reminded_at?: number | null;
  race_rank?: number | null;
  race_prize?: string | null;
  race_code?: string | null;
}

export const MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Meta's Human Agent tag: a person (never the bot) may still answer up to 7 days after the user's last message. */
export const HUMAN_AGENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const FLOW_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function windowOpen(p: ParticipantRow, now: number): boolean {
  return !!p.last_user_message_at && now - p.last_user_message_at < MESSAGING_WINDOW_MS;
}

/**
 * Moves a flow to a new state using optimistic concurrency: the update only applies if the flow is
 * still in the expected state. Returns false if another worker changed it first or the transition is invalid.
 */
export async function transitionFlow(
  ctx: EngineContext,
  flow: FlowRow,
  to: FlowState,
  extra: Partial<Record<keyof FlowRow, unknown>> = {},
  reason?: string,
): Promise<boolean> {
  if (flow.state !== to && !canTransition(flow.state, to)) return false;
  const now = ctx.now();
  const sets = ["state = ?", "updated_at = ?", "state_reason = ?"];
  const vals: unknown[] = [to, now, reason ?? null];
  for (const [k, v] of Object.entries(extra)) {
    sets.push(`${k} = ?`);
    vals.push(v);
  }
  const r = await run(
    ctx.db,
    `UPDATE conversation_flows SET ${sets.join(", ")} WHERE id = ? AND state = ?`,
    ...vals,
    flow.id,
    flow.state,
  );
  if ((r.meta?.changes ?? 0) > 0) {
    Object.assign(flow, extra, { state: to, updated_at: now, state_reason: reason ?? null });
    return true;
  }
  return false;
}

export async function loadFlow(db: D1Database, id: number): Promise<FlowRow | null> {
  return first<FlowRow>(db, "SELECT * FROM conversation_flows WHERE id = ?", id);
}
export async function loadCampaign(db: D1Database, id: number): Promise<CampaignRow | null> {
  return first<CampaignRow>(db, "SELECT * FROM campaigns WHERE id = ?", id);
}
export async function loadParticipant(db: D1Database, id: number): Promise<ParticipantRow | null> {
  return first<ParticipantRow>(db, "SELECT * FROM participants WHERE id = ?", id);
}
export async function loadAccount(db: D1Database, id: number): Promise<AccountRow | null> {
  return first<AccountRow>(db, "SELECT a.*, t.status AS tenant_status FROM instagram_accounts a JOIN tenants t ON t.id = a.tenant_id WHERE a.id = ?", id);
}
