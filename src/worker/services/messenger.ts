import type { Env } from "../env";
import { all, first, run } from "../lib/db";
import { countMessage } from "./plans";
import { pageToken } from "./facebook";
import { fbAutomationGate, fbRoom, FB_PERSON_COOLDOWN_MS, matchRule, type FbRule } from "./fbreplies";
import { suggestLabel } from "./inbox";
import { getSetting } from "../lib/db";
import { matchKeyword } from "../../shared/match";
import { normalizeText } from "../../shared/normalize";
import { findNode, MENU_PAYLOAD, menuParts, menuPayload, type DmMenu, type MenuNode } from "../../shared/menu";
import { orderStatusReply } from "./orderstatus";
import { sallaLiveStatus } from "./salla";

/**
 * Facebook phase 3: Messenger. Incoming messages (and messages the page sends from Facebook itself) are kept for the
 * inbox; a new message can get an automatic reply: a keyword rule first, else the welcome message for someone writing
 * for the first time. Same safety as comment replies: plan, owner's switch, paused automation, monthly messages,
 * one reply per person per rule every 24 hours, and each message handled once (Meta retries webhooks).
 */
type Fetch = typeof fetch;
const graph = (env: Env) => `https://graph.facebook.com/${env.META_API_VERSION || "v26.0"}`;
export const MESSENGER_WINDOW_MS = 24 * 3600_000;

export interface FbMessage {
  pageId: string;
  psid: string; // the person (sender for incoming, recipient for echoes)
  mid: string;
  text: string | null;
  echo: boolean; // sent by the page
  appId: string | null; // echoes: the app that sent it
  at: number;
  /** A tap: quick-reply chip or button (postback) payload. */
  payload?: string | null;
}

/** Page webhook body → Messenger messages (text or attachment) and echoes. Read receipts, reactions etc. are skipped. */
export function messagesOf(body: any, now = Date.now()): FbMessage[] {
  if (body?.object !== "page" || !Array.isArray(body.entry)) return [];
  const out: FbMessage[] = [];
  for (const e of body.entry) {
    const pageId = String(e?.id ?? "");
    for (const m of e?.messaging ?? []) {
      // A button tap (postback): kept like a message with the button title, carrying its payload.
      if (m?.postback && m.sender?.id && String(m.sender.id) !== pageId) {
        const at = Number(m.timestamp) || now;
        out.push({ pageId, psid: String(m.sender.id), mid: String(m.postback.mid ?? `pb:${m.sender.id}:${at}`), text: m.postback.title ? String(m.postback.title) : null, echo: false, appId: null, at, payload: m.postback.payload ? String(m.postback.payload) : null });
        continue;
      }
      const msg = m?.message;
      if (!pageId || !msg?.mid) continue;
      const echo = msg.is_echo === true;
      const psid = String((echo ? m.recipient?.id : m.sender?.id) ?? "");
      if (!psid || psid === pageId) continue;
      const text = typeof msg.text === "string" ? msg.text : Array.isArray(msg.attachments) && msg.attachments.length ? "📎 مرفق" : null;
      out.push({ pageId, psid, mid: String(msg.mid), text, echo, appId: msg.app_id ? String(msg.app_id) : null, at: Number(m.timestamp) || now, payload: msg.quick_reply?.payload ? String(msg.quick_reply.payload) : null });
    }
  }
  return out;
}

async function participant(env: Env, tenantId: number, pageId: string, psid: string, now: number): Promise<{ id: number; isNew: boolean; welcomed_at: number | null }> {
  const row = await first<{ id: number; created_at: number; welcomed_at: number | null }>(
    env.DB,
    `INSERT INTO fb_participants (tenant_id, page_id, psid, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(page_id, psid) DO UPDATE SET tenant_id = excluded.tenant_id RETURNING id, created_at, welcomed_at`,
    tenantId, pageId, psid, now,
  );
  return { id: row!.id, isNew: row!.created_at === now, welcomed_at: row!.welcomed_at };
}

/** Name and picture of someone who wrote to the page (best-effort, at most once a week). */
async function fillProfile(env: Env, pid: number, psid: string, token: string, f: Fetch, now: number): Promise<void> {
  const p = await first<{ name: string | null; profile_at: number | null }>(env.DB, "SELECT name, profile_at FROM fb_participants WHERE id = ?", pid);
  if (p?.name && p.profile_at && now - p.profile_at < 7 * 86_400_000) return;
  await run(env.DB, "UPDATE fb_participants SET profile_at = ? WHERE id = ?", now, pid);
  try {
    const r = await f(`${graph(env)}/${encodeURIComponent(psid)}?fields=first_name,last_name,profile_pic`, { headers: { Authorization: `Bearer ${token}` } });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return;
    const name = [j.first_name, j.last_name].filter(Boolean).join(" ").slice(0, 80) || null;
    await run(env.DB, "UPDATE fb_participants SET name = COALESCE(?, name), profile_pic_url = COALESCE(?, profile_pic_url) WHERE id = ?", name, j.profile_pic ? String(j.profile_pic).slice(0, 1000) : null, pid);
  } catch {
    // keep the conversation without a name
  }
}

export async function recordFbMessage(db: D1Database, m: { participantId: number; direction: "in" | "out"; source: string; text: string | null; mid: string | null; at: number; sentBy?: string | null }): Promise<boolean> {
  const r = await first<{ id: number }>(
    db,
    `INSERT INTO fb_messages (participant_id, direction, source, text, mid, sent_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(mid) WHERE mid IS NOT NULL DO NOTHING RETURNING id`,
    m.participantId, m.direction, m.source, m.text?.slice(0, 2000) ?? null, m.mid, m.sentBy ?? null, m.at,
  );
  if (!r) return false;
  await run(
    db,
    `UPDATE fb_participants SET last_message_at = MAX(COALESCE(last_message_at, 0), ?)${m.direction === "in" ? ", last_user_message_at = MAX(COALESCE(last_user_message_at, 0), ?)" : ""} WHERE id = ?`,
    ...(m.direction === "in" ? [m.at, m.at, m.participantId] : [m.at, m.participantId]),
  );
  if (m.direction === "in") {
    const label = suggestLabel(m.text);
    if (label) await run(db, "UPDATE fb_participants SET inbox_label = ?, inbox_label_source = 'auto' WHERE id = ? AND (inbox_label IS NULL OR inbox_label_source = 'auto')", label, m.participantId);
  }
  return true;
}

/** Send a Messenger message to a person (inside the 24-hour window; `humanAgent`: typed by a person, up to 7 days). */
export async function sendMessenger(env: Env, pageId: string, psid: string, text: string | Record<string, unknown>, token: string, f: Fetch, humanAgent = false): Promise<{ ok: true; mid: string | null } | { ok: false; error: string }> {
  try {
    const r = await f(`${graph(env)}/${encodeURIComponent(pageId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ recipient: { id: psid }, ...(humanAgent ? { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" } : { messaging_type: "RESPONSE" }), message: typeof text === "string" ? { text } : text }),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return { ok: false, error: String(j?.error?.message ?? `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, mid: j.message_id ? String(j.message_id) : null };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 200) };
  }
}

/** One menu option as a Messenger message: buttons (button template, a link takes one of the 3) or quick-reply chips. */
export function fbMenuMessage(n: MenuNode): { message: Record<string, unknown>; plain: string } {
  const plain = n.link ? `${n.text}\n${n.link.url}` : n.text;
  if (n.children.length && n.style === "quick") {
    return { plain, message: { text: plain.slice(0, 2000), quick_replies: n.children.slice(0, 13).map((c) => ({ content_type: "text", title: c.label.slice(0, 20), payload: menuPayload(c.key) })) } };
  }
  const buttons: unknown[] = n.children.slice(0, n.link ? 2 : 3).map((c) => ({ type: "postback", title: c.label.slice(0, 20), payload: menuPayload(c.key) }));
  if (n.link) buttons.push({ type: "web_url", url: n.link.url, title: (n.link.title || "فتح الرابط").slice(0, 20) });
  if (!buttons.length) return { plain, message: { text: plain.slice(0, 2000) } };
  return { plain, message: { attachment: { type: "template", payload: { template_type: "button", text: n.text.slice(0, 640), buttons } } } };
}

export type MessengerOutcome = { status: "replied" | "recorded" | "ignored"; reason: string };

export async function handleMessage(env: Env, m: FbMessage, f: Fetch = (i, init) => fetch(i, init), now = Date.now()): Promise<MessengerOutcome> {
  const db = env.DB;
  const page = await first<{ tenant_id: number; tenant_status: string }>(
    db,
    "SELECT p.tenant_id, t.status AS tenant_status FROM facebook_pages p JOIN tenants t ON t.id = p.tenant_id WHERE p.page_id = ? AND p.status = 'active'",
    m.pageId,
  );
  if (!page) return { status: "ignored", reason: "unknown_page" };
  const tenantId = page.tenant_id;
  const who = await participant(env, tenantId, m.pageId, m.psid, now);

  if (m.echo) {
    // Our own sends are already recorded under their mid; anything else was written in Facebook by the page.
    const ours = !!env.FACEBOOK_APP_ID && m.appId === env.FACEBOOK_APP_ID;
    const added = await recordFbMessage(db, { participantId: who.id, direction: "out", source: ours ? "bot" : "app", text: m.text, mid: m.mid, at: m.at });
    return { status: added ? "recorded" : "ignored", reason: added ? "echo" : "duplicate" };
  }
  if (!(await recordFbMessage(db, { participantId: who.id, direction: "in", source: "user", text: m.text, mid: m.mid, at: m.at }))) return { status: "ignored", reason: "duplicate" };
  const token = await pageToken(env, m.pageId);
  if (token) await fillProfile(env, who.id, m.psid, token, f, now);

  if (page.tenant_status !== "active") return { status: "recorded", reason: "customer_suspended" };
  const gate = await fbAutomationGate(db, tenantId, now);
  if ("reason" in gate) return { status: "recorded", reason: gate.reason };
  if (!token) return { status: "recorded", reason: "no_token" };

  const menu = await getSetting<DmMenu | null>(db, tenantId, "fb_dm_menu", null);
  const menuOk = gate.ent.owner || !!gate.ent.limits.dm_menu;
  // A tap on a menu option: that option's reply.
  const tap = m.payload ? MENU_PAYLOAD.exec(m.payload) : null;
  if (tap) {
    const node = menu && menuParts(menu).auto && menuOk ? findNode(menu.root, tap[1]) : null;
    if (!node) return { status: "recorded", reason: "menu_option_unavailable" };
    await run(db, "INSERT INTO dm_menu_taps (tenant_id, node_key, taps, last_at) VALUES (?, ?, 1, ?) ON CONFLICT(tenant_id, node_key) DO UPDATE SET taps = taps + 1, last_at = excluded.last_at", tenantId, `fb:${node.key}`, now);
    return sendMenuNode(env, db, tenantId, gate.ent.limits.monthly_messages, who.id, m, node, token, f, now, "menu_option");
  }

  // «وين طلبي؟» / an order number: the order status from the connected store (when turned on).
  const order = await orderStatusReply(db, tenantId, `fb:${who.id}`, m.text, sallaLiveStatus(env));
  if (order) {
    const claimed = await first<{ id: number }>(
      db,
      "INSERT INTO facebook_replies (tenant_id, page_id, rule_id, comment_id, from_id, keyword, error, created_at) VALUES (?, ?, NULL, ?, ?, 'order', NULL, ?) ON CONFLICT(comment_id) DO NOTHING RETURNING id",
      tenantId, m.pageId, `m:${m.mid}`, m.psid, now,
    );
    if (!claimed) return { status: "ignored", reason: "duplicate" };
    if (!(await fbRoom(db, tenantId, gate.ent.limits.monthly_messages, now))) {
      await run(db, "UPDATE facebook_replies SET error = 'quota' WHERE id = ?", claimed.id);
      return { status: "recorded", reason: "quota" };
    }
    const r = await sendMessenger(env, m.pageId, m.psid, order, token, f);
    if (!r.ok) {
      await run(db, "UPDATE facebook_replies SET dm_status = 'failed', error = ? WHERE id = ?", `dm: ${r.error}`, claimed.id);
      return { status: "recorded", reason: "send_failed" };
    }
    await countMessage(db, tenantId, now);
    await run(db, "UPDATE facebook_replies SET dm_status = 'sent' WHERE id = ?", claimed.id);
    await recordFbMessage(db, { participantId: who.id, direction: "out", source: "bot", text: order, mid: r.mid, at: now });
    return { status: "replied", reason: "order_status" };
  }

  const rules = await all<FbRule>(db, "SELECT * FROM facebook_rules WHERE tenant_id = ? AND status = 'active' AND kind IN ('message','welcome') ORDER BY id", tenantId);
  let hit: { rule: FbRule; keyword: string | null } | null = m.text ? matchRule(rules.filter((r) => r.kind === "message"), m.text) : null;
  if (!hit && !who.welcomed_at) {
    const welcome = rules.find((r) => r.kind === "welcome");
    if (welcome) hit = { rule: welcome, keyword: null };
  }
  if (!hit) {
    // No rule for this message: the automatic menu, when its trigger allows.
    if (menu && menuParts(menu).auto && menuOk && (await menuDue(db, menu, who.id, m.text, now))) {
      const out = await sendMenuNode(env, db, tenantId, gate.ent.limits.monthly_messages, who.id, m, menu.root, token, f, now, "menu_sent");
      if (out.status === "replied") await run(db, "UPDATE fb_participants SET menu_sent_at = ? WHERE id = ?", now, who.id);
      return out;
    }
    return { status: "recorded", reason: "no_rule_match" };
  }
  const { rule, keyword } = hit;

  const recent = rule.kind === "message"
    ? await first<{ id: number }>(db, "SELECT id FROM facebook_replies WHERE rule_id = ? AND from_id = ? AND created_at > ? AND dm_status = 'sent' LIMIT 1", rule.id, m.psid, now - FB_PERSON_COOLDOWN_MS)
    : null;
  // The message id claims this reply (facebook_replies.comment_id is unique): a retried webhook finds it taken.
  const claim = await first<{ id: number }>(
    db,
    "INSERT INTO facebook_replies (tenant_id, page_id, rule_id, comment_id, from_id, keyword, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(comment_id) DO NOTHING RETURNING id",
    tenantId, m.pageId, rule.id, `m:${m.mid}`, m.psid, keyword, recent ? "cooldown" : null, now,
  );
  if (!claim) return { status: "ignored", reason: "duplicate" };
  if (recent) return { status: "recorded", reason: "person_cooldown" };
  if (!rule.dm_text) return { status: "recorded", reason: "nothing_to_send" };
  if (!(await fbRoom(db, tenantId, gate.ent.limits.monthly_messages, now))) {
    await run(db, "UPDATE facebook_replies SET error = 'quota' WHERE id = ?", claim.id);
    return { status: "recorded", reason: "quota" };
  }
  const text = rule.dm_url ? `${rule.dm_text}\n${rule.dm_url}` : rule.dm_text;
  const r = await sendMessenger(env, m.pageId, m.psid, text, token, f);
  if (!r.ok) {
    await run(db, "UPDATE facebook_replies SET dm_status = 'failed', error = ? WHERE id = ?", `dm: ${r.error}`, claim.id);
    return { status: "recorded", reason: "send_failed" };
  }
  await countMessage(db, tenantId, now);
  await run(db, "UPDATE facebook_replies SET dm_status = 'sent' WHERE id = ?", claim.id);
  if (rule.kind === "welcome") await run(db, "UPDATE fb_participants SET welcomed_at = ? WHERE id = ?", now, who.id);
  await recordFbMessage(db, { participantId: who.id, direction: "out", source: "bot", text, mid: r.mid, at: now });
  return { status: "replied", reason: rule.kind === "welcome" ? "welcome" : "keyword" };
}

/** Whether the automatic menu answers this message (trigger rule, and quiet after a reply written by hand). */
async function menuDue(db: D1Database, menu: DmMenu, pid: number, text: string | null, now: number): Promise<boolean> {
  const p = await first<{ menu_sent_at: number | null }>(db, "SELECT menu_sent_at FROM fb_participants WHERE id = ?", pid);
  const last = p?.menu_sent_at ?? null;
  if (menu.trigger === "keywords") {
    const norm = normalizeText(text ?? "", { unifyAlef: true });
    if (!(menu.keywords ?? []).some((k) => k.trim() && matchKeyword(norm, k, "contains", { unifyAlef: true }))) return false;
  }
  if (menu.trigger === "first" && last) return false;
  if (menu.trigger === "daily" && last && now - last < 24 * 3600_000) return false;
  if (menu.pause_hours > 0) {
    const manual = await first<{ at: number | null }>(db, "SELECT MAX(created_at) AS at FROM fb_messages WHERE participant_id = ? AND direction = 'out' AND source IN ('manual','app')", pid);
    if (manual?.at && now - manual.at < menu.pause_hours * 3600_000) return false;
  }
  return true;
}

async function sendMenuNode(env: Env, db: D1Database, tenantId: number, limit: number | null | undefined, pid: number, m: FbMessage, node: MenuNode, token: string, f: Fetch, now: number, reason: string): Promise<MessengerOutcome> {
  // The message id claims this send: a retried webhook finds it taken.
  const claim = await first<{ id: number }>(
    db,
    "INSERT INTO facebook_replies (tenant_id, page_id, rule_id, comment_id, from_id, keyword, created_at) VALUES (?, ?, NULL, ?, ?, 'القائمة', ?) ON CONFLICT(comment_id) DO NOTHING RETURNING id",
    tenantId, m.pageId, `menu:${m.mid}`, m.psid, now,
  );
  if (!claim) return { status: "ignored", reason: "duplicate" };
  if (!(await fbRoom(db, tenantId, limit, now))) {
    await run(db, "UPDATE facebook_replies SET error = 'quota' WHERE id = ?", claim.id);
    return { status: "recorded", reason: "quota" };
  }
  const { message, plain } = fbMenuMessage(node);
  const r = await sendMessenger(env, m.pageId, m.psid, message, token, f);
  if (!r.ok) {
    await run(db, "UPDATE facebook_replies SET dm_status = 'failed', error = ? WHERE id = ?", `dm: ${r.error}`, claim.id);
    return { status: "recorded", reason: "send_failed" };
  }
  await countMessage(db, tenantId, now);
  await run(db, "UPDATE facebook_replies SET dm_status = 'sent' WHERE id = ?", claim.id);
  await recordFbMessage(db, { participantId: pid, direction: "out", source: "bot", text: plain, mid: r.mid, at: now });
  return { status: "replied", reason };
}

export async function handleMessages(env: Env, msgs: FbMessage[], f?: Fetch): Promise<void> {
  for (const m of msgs) {
    try {
      await handleMessage(env, m, f);
    } catch (e) {
      console.error("messenger handling failed", String(e).slice(0, 200));
    }
  }
}

export type FbSimReply = { channel: "dm" | "public"; text: string; buttons?: Array<{ title: string; payload?: string; url?: string }> };
export type FbSimResult = { status: "replied" | "ignored"; reason: string; rule?: { id: number; name: string; kind: string } | null; keyword?: string | null; replies: FbSimReply[] };

function simNode(n: MenuNode): FbSimReply {
  const buttons: FbSimReply["buttons"] = n.children.map((c) => ({ title: c.label.slice(0, 20), payload: menuPayload(c.key) }));
  if (n.link) buttons.push({ title: (n.link.title || "فتح الرابط").slice(0, 20), url: n.link.url });
  return { channel: "dm", text: n.text, buttons };
}

/**
 * Simulator (dry run): what Facebook automation would answer to a comment or a Messenger message, with the same
 * rules and order as the live handlers. Nothing is sent and nothing is stored. `ruleId` tries one automation even if
 * it is paused; `firstTime` = the person writes to the page for the first time (welcome); `payload` = a button tap.
 */
export async function simulateFb(db: D1Database, tenantId: number, input: { event: "comment" | "message"; text: string; ruleId?: number | null; firstTime?: boolean; payload?: string | null; mode?: "all" | "rules" | "menu" }): Promise<FbSimResult> {
  const mode = input.mode ?? "all";
  const gate = await fbAutomationGate(db, tenantId);
  if ("reason" in gate) return { status: "ignored", reason: gate.reason, replies: [] };
  const all_ = await all<FbRule>(db, "SELECT * FROM facebook_rules WHERE tenant_id = ? ORDER BY id", tenantId);
  const pick = input.ruleId ? all_.filter((r) => r.id === input.ruleId) : all_.filter((r) => r.status === "active");
  const ruleOut = (r: FbRule) => ({ id: r.id, name: r.name, kind: r.kind ?? "comment" });
  const dmOf = (r: FbRule): FbSimReply | null => (r.dm_text ? { channel: "dm", text: r.dm_text, buttons: r.dm_url ? [{ title: "فتح الرابط", url: r.dm_url }] : [] } : null);

  if (input.event === "comment") {
    const hit = matchRule(pick.filter((r) => (r.kind ?? "comment") === "comment"), input.text);
    if (!hit) return { status: "ignored", reason: "no_rule_match", replies: [] };
    const replies: FbSimReply[] = [];
    const dm = dmOf(hit.rule);
    if (dm) replies.push(dm);
    if (hit.rule.public_reply_text) replies.push({ channel: "public", text: hit.rule.public_reply_text });
    return { status: "replied", reason: "sent", rule: ruleOut(hit.rule), keyword: hit.keyword, replies };
  }

  const menu = await getSetting<DmMenu | null>(db, tenantId, "fb_dm_menu", null);
  const menuOn = !!menu && menuParts(menu).auto && (gate.ent.owner || !!gate.ent.limits.dm_menu);
  const tap = input.payload ? MENU_PAYLOAD.exec(input.payload) : null;
  if (tap) {
    const node = menuOn ? findNode(menu!.root, tap[1]) : null;
    return node ? { status: "replied", reason: "menu_option", replies: [simNode(node)] } : { status: "ignored", reason: "menu_option_unavailable", replies: [] };
  }
  // «القائمة التلقائية» tab: the menu only (whatever its trigger), as the person would see it.
  if (mode === "menu") return menuOn ? { status: "replied", reason: "menu_sent", replies: [simNode(menu!.root)] } : { status: "ignored", reason: "menu_off", replies: [] };
  const msgRules = pick.filter((r) => r.kind === "message");
  let hit = input.text ? matchRule(msgRules, input.text) : null;
  if (!hit && input.firstTime) {
    const w = pick.find((r) => r.kind === "welcome");
    if (w) hit = { rule: w, keyword: null };
  }
  if (hit) {
    const dm = dmOf(hit.rule);
    return dm ? { status: "replied", reason: hit.rule.kind === "welcome" ? "welcome" : "keyword", rule: ruleOut(hit.rule), keyword: hit.keyword, replies: [dm] } : { status: "ignored", reason: "nothing_to_send", replies: [] };
  }
  if (menuOn && !input.ruleId && mode === "all") {
    if (menu!.trigger === "keywords") {
      const norm = normalizeText(input.text ?? "", { unifyAlef: true });
      if (!(menu!.keywords ?? []).some((k) => k.trim() && matchKeyword(norm, k, "contains", { unifyAlef: true }))) return { status: "ignored", reason: "menu_no_keyword", replies: [] };
    }
    return { status: "replied", reason: "menu_sent", replies: [simNode(menu!.root)] };
  }
  return { status: "ignored", reason: "no_rule_match", replies: [] };
}
