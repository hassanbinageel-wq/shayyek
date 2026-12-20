import type { Env } from "../env";
import { all, first, getSetting, OWNER_TENANT, run } from "../lib/db";
import { evaluateMatch } from "../../shared/match";
import { countMessage, getEntitlement, monthlyMessages } from "./plans";
import { pageToken } from "./facebook";
import { smartPublicReply } from "./ai";

/**
 * Facebook phase 2: automatic replies to Page comments. A rule matches a new top-level comment by keyword (or every
 * comment) and answers with a public reply under it and/or a private reply in Messenger (Meta's private replies:
 * one message per comment, sent to the commenter through the comment id). Each comment is handled once (Meta retries
 * webhooks) and each person gets at most one reply per rule every 24 hours.
 */
type Fetch = typeof fetch;
const graph = (env: Env) => `https://graph.facebook.com/${env.META_API_VERSION || "v26.0"}`;
export const FB_RULES_MAX = 20;
export const FB_PERSON_COOLDOWN_MS = 24 * 3600_000;

export interface FbRule {
  id: number;
  tenant_id: number;
  name: string;
  status: "active" | "paused";
  match_all: number;
  keywords: string;
  public_reply_text: string | null;
  dm_text: string | null;
  dm_url: string | null;
  kind?: "comment" | "message" | "welcome";
  post_ids?: string | null;
}

/** The posts a comment rule is limited to (empty = every post). */
export function rulePosts(r: Pick<FbRule, "post_ids">): string[] {
  try {
    const k = JSON.parse(r.post_ids ?? "[]");
    return Array.isArray(k) ? k.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

/** A new comment from a page webhook (only what the reply needs; the comment text is not stored). */
export interface FbComment {
  pageId: string;
  commentId: string;
  postId: string | null;
  parentId: string | null;
  fromId: string;
  /** The commenter's name as Facebook sends it with the comment (shown on their inbox conversation). */
  fromName?: string | null;
  message: string;
}

/** Page webhook `feed` change → a new top-level comment by someone other than the page, or null. */
export function commentOf(pageId: string, change: any): FbComment | null {
  const v = change?.value;
  if (change?.field !== "feed" || v?.item !== "comment" || v?.verb !== "add") return null;
  const commentId = String(v.comment_id ?? "");
  const fromId = String(v.from?.id ?? "");
  if (!commentId || !fromId || fromId === pageId) return null;
  const postId = v.post_id ? String(v.post_id) : null;
  const parentId = v.parent_id ? String(v.parent_id) : null;
  // Replies inside a comment thread are not triggers (same default as Instagram). A reply's parent is another comment
  // on the same post ("<post number>_<comment>"); a top-level comment's parent is the post itself, or, on a photo
  // post, the photo ("<owner>_<photo number>").
  const postNo = postId?.split("_").pop();
  if (parentId && parentId !== postId && postNo && parentId.startsWith(`${postNo}_`)) return null;
  return { pageId, commentId, postId, parentId, fromId, fromName: v.from?.name ? String(v.from.name).slice(0, 80) : null, message: String(v.message ?? "") };
}

export function ruleKeywords(r: Pick<FbRule, "keywords">): string[] {
  try {
    const k = JSON.parse(r.keywords);
    return Array.isArray(k) ? k.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function matchRule(rules: FbRule[], text: string): { rule: FbRule; keyword: string | null } | null {
  for (const rule of rules) {
    const m = evaluateMatch(text, {
      matchAll: rule.match_all === 1,
      keywords: ruleKeywords(rule).map((keyword) => ({ keyword, kind: "include" as const, matchType: "contains" as const })),
      normalize: { unifyAlef: true },
    });
    if (m.matched) return { rule, keyword: m.keyword ?? null };
  }
  return null;
}

async function post(f: Fetch, url: string, token: string, body: unknown): Promise<{ ok: boolean; error?: string; data?: any }> {
  try {
    const r = await f(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return { ok: false, error: String(j?.error?.message ?? `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, data: j };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 200) };
  }
}

/** May this customer's Facebook automation send right now? (plan, owner's switch, paused automation) */
export async function fbAutomationGate(db: D1Database, tenantId: number, now = Date.now()): Promise<{ ent: Awaited<ReturnType<typeof getEntitlement>> } | { reason: string }> {
  const ent = await getEntitlement(db, tenantId, now);
  if (!ent.active || !ent.limits.facebook) return { reason: "plan" };
  // Until the owner opens Facebook to customers, only the owner's page replies.
  if (
    !ent.owner &&
    tenantId !== OWNER_TENANT &&
    (await getSetting<boolean>(db, OWNER_TENANT, "facebook_customers", false)) !== true &&
    (await getSetting<boolean>(db, tenantId, "facebook_access", false)) !== true
  )
    return { reason: "not_open" };
  if (!(await getSetting(db, tenantId, "automation_enabled", true))) return { reason: "automation_paused" };
  return { ent };
}

/** Room for one more message this cycle (null limit = unlimited). */
export async function fbRoom(db: D1Database, tenantId: number, limit: number | null | undefined, now = Date.now()): Promise<boolean> {
  return limit === null || limit === undefined || (await monthlyMessages(db, tenantId, now)) < limit;
}

export type FbReplyOutcome = { status: "replied" | "ignored"; reason: string };

/** Handle one new comment: find the page's customer, check they may use it, match a rule, reply, count the messages. */
export async function replyToComment(env: Env, c: FbComment, f: Fetch = (i, init) => fetch(i, init), now = Date.now()): Promise<FbReplyOutcome> {
  const db = env.DB;
  const page = await first<{ tenant_id: number; tenant_status: string }>(
    db,
    "SELECT p.tenant_id, t.status AS tenant_status FROM facebook_pages p JOIN tenants t ON t.id = p.tenant_id WHERE p.page_id = ? AND p.status = 'active'",
    c.pageId,
  );
  if (!page) return { status: "ignored", reason: "unknown_page" };
  const tenantId = page.tenant_id;
  if (page.tenant_status !== "active") return { status: "ignored", reason: "customer_suspended" };
  const gate = await fbAutomationGate(db, tenantId, now);
  if ("reason" in gate) return { status: "ignored", reason: gate.reason };
  const ent = gate.ent;

  const rules = await all<FbRule>(db, "SELECT * FROM facebook_rules WHERE tenant_id = ? AND status = 'active' AND kind = 'comment' ORDER BY id", tenantId);
  // A rule limited to some posts only answers comments on those posts.
  const hit = matchRule(rules.filter((r) => {
    const posts = rulePosts(r);
    return !posts.length || (!!c.postId && posts.includes(c.postId));
  }), c.message);
  if (!hit) return { status: "ignored", reason: "no_rule_match" };
  const { rule, keyword } = hit;

  // Claim the comment first: a retried webhook (or a parallel delivery) finds it taken.
  const recent = await first<{ id: number }>(db, "SELECT id FROM facebook_replies WHERE rule_id = ? AND from_id = ? AND created_at > ? AND (public_status = 'sent' OR dm_status = 'sent') LIMIT 1", rule.id, c.fromId, now - FB_PERSON_COOLDOWN_MS);
  const claim = await first<{ id: number }>(
    db,
    "INSERT INTO facebook_replies (tenant_id, page_id, rule_id, comment_id, from_id, keyword, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(comment_id) DO NOTHING RETURNING id",
    tenantId, c.pageId, rule.id, c.commentId, c.fromId, keyword, recent ? "cooldown" : null, now,
  );
  if (!claim) return { status: "ignored", reason: "duplicate" };
  if (recent) return { status: "ignored", reason: "person_cooldown" };

  const token = await pageToken(env, c.pageId);
  if (!token) {
    await run(db, "UPDATE facebook_replies SET error = 'no_token' WHERE id = ?", claim.id);
    return { status: "ignored", reason: "no_token" };
  }
  const limit = ent.limits.monthly_messages;
  const room = async () => limit === null || limit === undefined || (await monthlyMessages(db, tenantId, now)) < limit;
  const errors: string[] = [];
  let publicStatus = "skipped";
  let dmStatus = "skipped";

  if (rule.dm_text) {
    if (!(await room())) errors.push("quota");
    else {
      const text = rule.dm_url ? `${rule.dm_text}\n${rule.dm_url}` : rule.dm_text;
      const r = await post(f, `${graph(env)}/${encodeURIComponent(c.pageId)}/messages`, token, { recipient: { comment_id: c.commentId }, message: { text } });
      dmStatus = r.ok ? "sent" : "failed";
      if (r.ok) {
        await countMessage(db, tenantId, now);
        // Meta answers with the person's Messenger id: the private reply opens their conversation in the inbox.
        if (r.data?.recipient_id) await inboxPrivateReply(db, tenantId, c.pageId, String(r.data.recipient_id), text, r.data.message_id ? String(r.data.message_id) : null, now, c.fromName ?? null).catch(() => undefined);
      } else errors.push(`dm: ${r.error}`);
    }
  }
  if (rule.public_reply_text) {
    if (!(await room())) errors.push("quota");
    else {
      // «الردود الذكية»: Claude words the reply in the style of the rule's own; the rule's text when it cannot.
      const smart = await smartPublicReply(env, db, tenantId, { comment: c.message, username: c.fromName ?? null, examples: [rule.public_reply_text], dmSent: dmStatus === "sent", platform: "facebook" });
      const r = await post(f, `${graph(env)}/${encodeURIComponent(c.commentId)}/comments`, token, { message: smart ?? rule.public_reply_text });
      publicStatus = r.ok ? "sent" : "failed";
      if (r.ok) await countMessage(db, tenantId, now);
      else errors.push(`public: ${r.error}`);
    }
  }
  await run(db, "UPDATE facebook_replies SET public_status = ?, dm_status = ?, error = ? WHERE id = ?", publicStatus, dmStatus, errors.length ? [...new Set(errors)].join(" | ").slice(0, 300) : null, claim.id);
  return publicStatus === "sent" || dmStatus === "sent" ? { status: "replied", reason: "sent" } : { status: "ignored", reason: errors[0] ?? "nothing_to_send" };
}

/** Every new comment in a page webhook body (connected pages are checked by replyToComment). */
export function commentsOf(body: any): FbComment[] {
  if (body?.object !== "page" || !Array.isArray(body.entry)) return [];
  const out: FbComment[] = [];
  for (const e of body.entry) {
    const pid = String(e?.id ?? "");
    if (!pid) continue;
    for (const ch of e.changes ?? []) {
      const c = commentOf(pid, ch);
      if (c) out.push(c);
    }
  }
  return out;
}

export async function replyToComments(env: Env, comments: FbComment[], f?: Fetch): Promise<void> {
  for (const c of comments) {
    try {
      await replyToComment(env, c, f);
    } catch (e) {
      console.error("facebook reply failed", String(e).slice(0, 200));
    }
  }
}

/**
 * The private reply as the first message of the person's Messenger conversation (inbox «الرسائل» → ماسنجر). The person
 * has not written yet, so no reply window opens; when they answer, their messages join the same conversation.
 */
async function inboxPrivateReply(db: D1Database, tenantId: number, pageId: string, psid: string, text: string, mid: string | null, now: number, name: string | null): Promise<void> {
  const p = await first<{ id: number }>(
    db,
    `INSERT INTO fb_participants (tenant_id, page_id, psid, name, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(page_id, psid) DO UPDATE SET tenant_id = excluded.tenant_id, name = COALESCE(fb_participants.name, excluded.name) RETURNING id`,
    tenantId, pageId, psid, name, now,
  );
  if (!p) return;
  const m = await first<{ id: number }>(
    db,
    "INSERT INTO fb_messages (participant_id, direction, source, text, mid, created_at) VALUES (?, 'out', 'bot', ?, ?, ?) ON CONFLICT(mid) WHERE mid IS NOT NULL DO NOTHING RETURNING id",
    p.id, text.slice(0, 2000), mid, now,
  );
  if (m) await run(db, "UPDATE fb_participants SET last_message_at = MAX(COALESCE(last_message_at, 0), ?) WHERE id = ?", now, p.id);
}
