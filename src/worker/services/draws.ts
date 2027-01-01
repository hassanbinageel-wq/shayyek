import {
  DrawError,
  effectiveAllowRepeat,
  EXCLUDE_LABELS,
  exclusionReason,
  identityKey,
  secureRandomInt,
  type DrawEntry,
  type DrawSettings,
  type EligibilityContext,
} from "../../shared/draw";
import type { AccountRow, EngineContext } from "../engine/context";
import { all, first, run } from "../lib/db";
import { sha256Hex } from "../lib/crypto";
import type { CommentItem } from "../meta/types";

export interface DrawRow {
  id: number;
  /** The customer the draw belongs to: its Instagram account is the only one used. */
  tenant_id: number;
  campaign_id: number;
  /** instagram (default) or facebook (comments of a Page post; campaign_id is the hidden holder). */
  platform?: string;
  name: string;
  source_type: "media" | "story";
  media_id: string;
  media_permalink: string | null;
  media_caption: string | null;
  media_thumb: string | null;
  media_comments_count: number | null;
  winners_count: number;
  starts_at: number | null;
  ends_at: number | null;
  timezone: string | null;
  include_replies: number;
  keyword: string | null;
  exclude_own: number;
  excluded_accounts: string;
  entry_mode: "per_person" | "per_comment";
  allow_repeat_winner: number;
  exclude_previous_winners: number;
  status: "draft" | "drawing" | "drawn";
  fetch_status: "idle" | "partial" | "complete" | "error";
  fetch_state: string | null;
  fetch_error: string | null;
  fetched_count: number;
  fetch_updated_at: number | null;
  eligible_count: number | null;
  unique_people: number | null;
  drawn_at: number | null;
  draw_request_id: string | null;
  created_at: number;
  updated_at: number;
  card_design_id?: number | null;
  elig_sig?: string | null;
  elig_cursor?: number | null;
}

export class DrawFailure extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function settingsOf(d: DrawRow): DrawSettings {
  let excluded: string[] = [];
  try {
    excluded = JSON.parse(d.excluded_accounts || "[]");
  } catch {
    excluded = [];
  }
  return {
    starts_at: d.starts_at,
    ends_at: d.ends_at,
    include_replies: !!d.include_replies,
    keyword: d.keyword,
    exclude_own: !!d.exclude_own,
    excluded_accounts: excluded,
    entry_mode: d.entry_mode,
    allow_repeat_winner: !!d.allow_repeat_winner,
  };
}

export async function loadDraw(db: D1Database, id: number): Promise<DrawRow | null> {
  return first<DrawRow>(db, "SELECT * FROM draws WHERE id = ?", id);
}

/** The draw owner's connected Instagram account. */
export async function activeAccount(db: D1Database, tenantId: number): Promise<AccountRow | null> {
  return first<AccountRow>(db, "SELECT * FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 AND status = 'active' ORDER BY id LIMIT 1", tenantId);
}

// ---------------------------------------------------------------------------------------------------------------
// Fetching participations (resumable, bounded per request to stay inside the Workers subrequest limit)
// ---------------------------------------------------------------------------------------------------------------

interface FetchState {
  phase: "comments" | "replies" | "done";
  after?: string | null;
  replyQueue: Array<{ commentId: string; after: string }>;
  pages: number;
  /** Full batches in a row that added nothing new (Meta can keep handing out "next" pages at the end of a big post). */
  stalls?: number;
}

/** After this many full batches with nothing new, the comments are taken as all fetched. */
const MAX_STALLS = 2;

const MAX_CALLS_PER_BATCH = 30;

interface NewEntry {
  comment_id: string;
  author_id: string | null;
  author_username: string | null;
  text: string | null;
  created_time: number | null;
  parent_id: string | null;
  source: "comment" | "reply" | "story_reply";
}

function toEntry(c: CommentItem, source: "comment" | "reply", parentId?: string | null): NewEntry {
  const t = c.timestamp ? Date.parse(c.timestamp) : NaN;
  return {
    comment_id: c.id,
    author_id: c.from?.id ?? null,
    author_username: c.from?.username ?? c.username ?? null,
    text: c.text ?? null,
    created_time: Number.isFinite(t) ? t : null,
    parent_id: parentId ?? c.parent_id ?? null,
    source,
  };
}

async function insertEntries(db: D1Database, drawId: number, rows: NewEntry[]): Promise<void> {
  if (!rows.length) return;
  const stmts = rows.map((r) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO draw_entries (draw_id, comment_id, author_id, author_username, text, created_time, parent_id, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(drawId, r.comment_id, r.author_id, r.author_username, r.text?.slice(0, 2200) ?? null, r.created_time, r.parent_id, r.source),
  );
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

/**
 * Fetches the next batch of pages for a draw. Returns the new fetch status. A draw can only be run once fetching is
 * "complete"; an error or rate limit leaves it "partial"/"error" with the reason, and the next call resumes from the
 * saved cursor. Duplicate comments are ignored by the (draw_id, comment_id) unique key.
 */
export async function fetchBatch(ctx: EngineContext, drawId: number, opts: { restart?: boolean } = {}): Promise<DrawRow> {
  const d = await loadDraw(ctx.db, drawId);
  if (!d) throw new DrawFailure(404, "not_found", "السحب غير موجود");
  if (d.status !== "draft") throw new DrawFailure(409, "locked", "تم تنفيذ السحب — المشاركات مجمّدة ولا يمكن إعادة جلبها");
  const now = ctx.now();
  if (opts.restart) {
    await deleteEntries(ctx.db, drawId);
    await run(ctx.db, "UPDATE draws SET fetch_status = 'idle', fetch_state = NULL, fetch_error = NULL, fetched_count = 0, elig_sig = NULL, elig_cursor = 0, updated_at = ? WHERE id = ?", now, drawId);
    d.fetch_status = "idle";
    d.fetch_state = null;
  }
  if (d.fetch_status === "complete") return d;

  if (d.source_type === "story") return fetchStoryReplies(ctx, d);

  const account = await activeAccount(ctx.db, d.tenant_id);
  if (!account) throw new DrawFailure(409, "no_account", "اربط حساب إنستقرام أولًا");
  const token = await ctx.getAccessToken(account);
  const client = ctx.meta(false);
  if (!token || !client.listCommentsPage || !client.listReplies) throw new DrawFailure(409, "no_token", "التفويض غير متاح — أعد الربط");

  const state: FetchState = d.fetch_state ? JSON.parse(d.fetch_state) : { phase: "comments", after: null, replyQueue: [], pages: 0 };
  let calls = 0;
  let error: string | null = null;
  let status: DrawRow["fetch_status"] = "partial";
  const before = (await first<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ?", d.id))?.n ?? 0;

  while (calls < MAX_CALLS_PER_BATCH && state.phase !== "done") {
    let r;
    let attempt = 0;
    // One quiet retry for transient errors inside the batch; rate limits stop the batch (resume later).
    for (;;) {
      calls++;
      r =
        state.phase === "comments"
          ? await client.listCommentsPage(token, d.media_id, state.after ?? undefined)
          : await client.listReplies(token, state.replyQueue[0].commentId, state.replyQueue[0].after);
      if (r.ok || r.error.kind !== "retryable" || attempt >= 1) break;
      attempt++;
    }
    if (!r.ok) {
      if (r.error.kind === "auth") await ctx.onAuthError?.(account, r.error.message);
      error =
        r.error.kind === "rate_limited"
          ? "بلغت حد طلبات Meta مؤقتًا — انتظر قليلًا ثم اضغط «متابعة الجلب»"
          : r.error.kind === "permission"
            ? `لا توجد صلاحية لقراءة تعليقات هذا المنشور (${r.error.message})`
            : `تعذر الجلب: ${r.error.message}`;
      status = r.error.kind === "rate_limited" || r.error.kind === "retryable" ? "partial" : "error";
      break;
    }
    state.pages++;
    const page = r.data;
    const rows: NewEntry[] = [];
    if (state.phase === "comments") {
      for (const c of page.data ?? []) {
        rows.push(toEntry(c, "comment", null));
        for (const rep of c.replies?.data ?? []) rows.push(toEntry(rep, "reply", c.id));
        const more = c.replies?.paging?.next ? c.replies?.paging?.cursors?.after : null;
        if (more) state.replyQueue.push({ commentId: c.id, after: more });
      }
      const next = page.paging?.next ? page.paging?.cursors?.after : null;
      // The end: no next page, an empty page, or the same cursor again.
      if (next && next !== state.after && (page.data ?? []).length) state.after = next;
      else state.phase = state.replyQueue.length ? "replies" : "done";
    } else {
      const head = state.replyQueue[0];
      for (const rep of page.data ?? []) rows.push(toEntry(rep, "reply", head.commentId));
      const next = page.paging?.next ? page.paging?.cursors?.after : null;
      if (next && next !== head.after && (page.data ?? []).length) head.after = next;
      else state.replyQueue.shift();
      if (!state.replyQueue.length) state.phase = "done";
    }
    await insertEntries(ctx.db, d.id, rows);
  }
  const count = await first<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ?", d.id);
  // A full batch that found nothing new: Meta is only repeating pages. Twice in a row, and what is left is skipped.
  if (!error && state.phase !== "done" && calls >= MAX_CALLS_PER_BATCH) {
    state.stalls = (count?.n ?? 0) > before ? 0 : (state.stalls ?? 0) + 1;
    if (state.stalls >= MAX_STALLS) state.phase = "done";
  }
  if (!error && state.phase === "done") status = "complete";

  await run(
    ctx.db,
    "UPDATE draws SET fetch_status = ?, fetch_state = ?, fetch_error = ?, fetched_count = ?, fetch_updated_at = ?, updated_at = ? WHERE id = ?",
    status,
    status === "complete" ? null : JSON.stringify(state),
    error,
    count?.n ?? 0,
    ctx.now(),
    ctx.now(),
    d.id,
  );
  return (await loadDraw(ctx.db, d.id))!;
}

/**
 * Stories: Meta offers no endpoint to list replies to a story. The only replies we can use are the ones that reached
 * this system through the messaging webhook while it was connected, each linked to the story by reply_to.story.id.
 * Story mentions and unrelated DMs are never included.
 */
async function fetchStoryReplies(ctx: EngineContext, d: DrawRow): Promise<DrawRow> {
  const rows = await all<{ dedup_key: string; sender_id: string | null; text: string | null; event_time: number; username: string | null }>(
    ctx.db,
    `SELECT e.dedup_key, e.sender_id, e.text, e.event_time, p.username
       FROM webhook_events e
       JOIN instagram_accounts a ON a.ig_user_id = e.account_ig_id AND a.is_demo = 0 AND a.tenant_id = ?
       LEFT JOIN participants p ON p.account_id = a.id AND p.igsid = e.sender_id
      WHERE e.event_type = 'story_reply' AND e.is_demo = 0 AND e.media_id = ?
      ORDER BY e.id`,
    d.tenant_id,
    d.media_id,
  );
  await insertEntries(
    ctx.db,
    d.id,
    rows.map((r) => ({
      comment_id: r.dedup_key,
      author_id: r.sender_id,
      author_username: r.username,
      text: r.text,
      created_time: r.event_time,
      parent_id: null,
      source: "story_reply" as const,
    })),
  );
  const count = await first<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ?", d.id);
  await run(
    ctx.db,
    "UPDATE draws SET fetch_status = 'complete', fetch_state = NULL, fetch_error = NULL, fetched_count = ?, fetch_updated_at = ?, updated_at = ? WHERE id = ?",
    count?.n ?? 0,
    ctx.now(),
    ctx.now(),
    d.id,
  );
  return (await loadDraw(ctx.db, d.id))!;
}

// ---------------------------------------------------------------------------------------------------------------
// Eligibility, worked out in the database in batches (a post can have millions of comments: nothing loads them all)
// ---------------------------------------------------------------------------------------------------------------

export async function eligibilityContext(db: D1Database, d: DrawRow, excludeDrawId = true): Promise<EligibilityContext> {
  // Facebook: «حسابك» is the Page (its id is the start of the post id).
  const fbPage = d.platform === "facebook" ? await first<{ page_id: string; name: string | null }>(db, "SELECT page_id, name FROM facebook_pages WHERE page_id = ?", d.media_id.split("_")[0]) : null;
  const acc = d.platform === "facebook" ? null : await first<{ ig_user_id: string; app_scoped_id: string | null; username: string | null }>(
    db,
    "SELECT ig_user_id, app_scoped_id, username FROM instagram_accounts WHERE tenant_id = ? AND is_demo = 0 ORDER BY status = 'active' DESC, id LIMIT 1",
    d.tenant_id,
  );
  const previous = new Set<string>();
  if (d.exclude_previous_winners) {
    const rows = await all<{ identity_key: string }>(
      db,
      // Earlier draws on the same post (of this customer).
      `SELECT w.identity_key FROM draw_winners w JOIN draws x ON x.id = w.draw_id
        WHERE x.tenant_id = ? AND x.media_id = ? AND w.status = 'active' ${excludeDrawId ? "AND x.id != ?" : ""}`,
      ...(excludeDrawId ? [d.tenant_id, d.media_id, d.id] : [d.tenant_id, d.media_id]),
    );
    for (const r of rows) previous.add(r.identity_key);
  }
  return {
    own_ids: (d.platform === "facebook" ? [fbPage?.page_id ?? d.media_id.split("_")[0]] : [acc?.ig_user_id, acc?.app_scoped_id]).filter(Boolean) as string[],
    own_username: d.platform === "facebook" ? fbPage?.name ?? null : acc?.username ?? null,
    previous_winner_keys: previous,
  };
}

/** Every entry of a draw, in memory. Only for small draws and checks — the draw itself never loads them all. */
export async function loadEntries(db: D1Database, drawId: number): Promise<DrawEntry[]> {
  return all<DrawEntry>(
    db,
    "SELECT id, comment_id, author_id, author_username, text, created_time, source FROM draw_entries WHERE draw_id = ? ORDER BY created_time, id",
    drawId,
  );
}

/** Entries worked out per database round trip (their ids, results and person keys travel as one JSON list). */
const ELIG_CHUNK = 5000;
const COLS = "id, comment_id, author_id, author_username, text, created_time, source";
/** person_key of an entry without any identity (never eligible: «هوية الكاتب غير متاحة»). */
const NO_KEY = "";

export interface Preparation {
  done: boolean;
  processed: number;
  total: number;
  /** The settings the stored eligibility belongs to (draft draws). */
  sig: string | null;
}

async function eligibilitySig(db: D1Database, d: DrawRow): Promise<{ sig: string; ctx: EligibilityContext }> {
  const ctx = await eligibilityContext(db, d);
  const s = settingsOf(d);
  // Only what decides whether one entry is eligible (the entry mode and repeat rule act at picking time).
  const sig = await sha256Hex(
    JSON.stringify([s.starts_at, s.ends_at, s.include_replies, s.keyword ?? null, s.exclude_own, s.excluded_accounts, ctx.own_ids, ctx.own_username, [...ctx.previous_winner_keys].sort()]),
  );
  return { sig, ctx };
}

/**
 * Brings the stored eligibility of every entry up to date with the draw's settings, a batch at a time, and stops when
 * `budgetMs` is used up (call again to continue — it resumes from where it stopped). A changed setting starts over.
 * Frozen draws (from the first pick) keep their eligibility; only the person keys of older entries are filled in.
 */
export async function prepareEligibility(db: D1Database, d: DrawRow, budgetMs = 8000): Promise<Preparation> {
  const start = Date.now();
  const total = (await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ?", d.id))?.n ?? 0;
  if (d.status !== "draft") {
    for (;;) {
      const rows = await all<Pick<DrawEntry, "id" | "author_id" | "author_username">>(
        db,
        "SELECT id, author_id, author_username FROM draw_entries WHERE draw_id = ? AND person_key IS NULL LIMIT ?",
        d.id,
        ELIG_CHUNK,
      );
      if (!rows.length) return { done: true, processed: total, total, sig: null };
      await run(
        db,
        // The ids come from this draw's own rows just read; matching on id alone keeps the primary key in use
        // (adding draw_id here made SQLite scan the table: 36 s instead of 20 ms for 5,000 rows).
        "UPDATE draw_entries SET person_key = j.value->>1 FROM json_each(?) AS j WHERE draw_entries.id = j.value->>0",
        JSON.stringify(rows.map((r) => [r.id, identityKey(r) ?? NO_KEY])),
      );
      if (Date.now() - start > budgetMs) {
        const left = (await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ? AND person_key IS NULL", d.id))?.n ?? 0;
        if (left) return { done: false, processed: total - left, total, sig: null };
      }
    }
  }
  const { sig, ctx } = await eligibilitySig(db, d);
  let cursor = d.elig_sig === sig ? d.elig_cursor ?? 0 : 0;
  if (d.elig_sig !== sig) await run(db, "UPDATE draws SET elig_sig = ?, elig_cursor = 0 WHERE id = ?", sig, d.id);
  const s = settingsOf(d);
  for (;;) {
    const rows = await all<DrawEntry>(db, `SELECT ${COLS} FROM draw_entries WHERE draw_id = ? AND id > ? ORDER BY id LIMIT ?`, d.id, cursor, ELIG_CHUNK);
    if (!rows.length) break;
    const data = rows.map((e) => {
      const r = exclusionReason(e, s, ctx);
      return [e.id, r ? 0 : 1, r, identityKey(e) ?? NO_KEY];
    });
    cursor = rows[rows.length - 1].id;
    await db.batch([
      db
        .prepare(
          // ids from this draw's rows just read; matched on the primary key only (see above)
          `UPDATE draw_entries SET eligible = j.value->>1, exclude_reason = j.value->>2, person_key = j.value->>3
             FROM json_each(?) AS j WHERE draw_entries.id = j.value->>0`,
        )
        .bind(JSON.stringify(data)),
      db.prepare("UPDATE draws SET elig_cursor = ? WHERE id = ? AND elig_sig = ?").bind(cursor, d.id, sig),
    ]);
    if (rows.length < ELIG_CHUNK) break;
    if (Date.now() - start > budgetMs) {
      const done = (await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ? AND id <= ?", d.id, cursor))?.n ?? 0;
      if (done < total) return { done: false, processed: done, total, sig };
    }
  }
  return { done: true, processed: total, total, sig };
}

interface Counts {
  total: number;
  eligible: number;
  people: number;
  unknown: number;
  reasons: Record<string, number>;
}

async function countsOf(db: D1Database, drawId: number): Promise<Counts> {
  const c = await first<{ total: number; eligible: number | null; people: number; unknown: number | null }>(
    db,
    `SELECT COUNT(*) AS total, SUM(eligible = 1) AS eligible, COUNT(DISTINCT CASE WHEN eligible = 1 THEN person_key END) AS people,
            SUM(eligible = 1 AND author_id IS NULL) AS unknown
       FROM draw_entries WHERE draw_id = ?`,
    drawId,
  );
  const rows = await all<{ r: string; n: number }>(
    db,
    "SELECT exclude_reason AS r, COUNT(*) AS n FROM draw_entries WHERE draw_id = ? AND eligible = 0 AND exclude_reason IS NOT NULL GROUP BY exclude_reason",
    drawId,
  );
  return { total: c?.total ?? 0, eligible: c?.eligible ?? 0, people: c?.people ?? 0, unknown: c?.unknown ?? 0, reasons: Object.fromEntries(rows.map((x) => [x.r, x.n])) };
}

function maxWinners(d: DrawRow, c: Counts): number {
  return effectiveAllowRepeat(settingsOf(d)) ? c.eligible : c.people;
}

/** Names of eligible people (each person once) for the winner video; the index is read only as far as `limit`. */
export async function eligibleNames(db: D1Database, drawId: number, limit: number): Promise<string[]> {
  const rows = await all<{ u: string }>(
    db,
    "SELECT MIN(author_username) AS u FROM draw_entries WHERE draw_id = ? AND eligible = 1 AND author_username IS NOT NULL GROUP BY person_key LIMIT ?",
    drawId,
    limit,
  );
  return rows.map((r) => r.u);
}

/**
 * The draw page's summary: counts only (the entries come page by page from `entriesPage`), plus up to 400 eligible
 * names for the picking animation. While a big draw is still being worked out it answers `preparing` with progress.
 */
export async function preview(db: D1Database, d: DrawRow, budgetMs = 3000) {
  const prep = await prepareEligibility(db, d, budgetMs);
  if (!prep.done) {
    return { preparing: true, processed: prep.processed, total: prep.total, eligible_count: 0, unique_people: 0, reasons: {}, max_winners: null, identity_reliable: true, frozen: d.status !== "draft", names: [] as string[] };
  }
  const c = await countsOf(db, d.id);
  const frozen = d.status !== "draft";
  const names = await eligibleNames(db, d.id, 400);
  return {
    preparing: false,
    processed: c.total,
    total: c.total,
    eligible_count: frozen ? d.eligible_count ?? c.eligible : c.eligible,
    unique_people: frozen ? d.unique_people ?? c.people : c.people,
    reasons: c.reasons,
    max_winners: frozen ? null : maxWinners(d, c),
    identity_reliable: c.unknown === 0,
    frozen,
    names,
  };
}

export const ENTRIES_PAGE = 50;

/**
 * One page of a draw's entries (oldest first), filtered and searched in the database. `after` is the cursor the
 * previous page returned. The first page also says how many entries match in all.
 */
export async function entriesPage(db: D1Database, d: DrawRow, o: { filter?: string; q?: string; after?: string | null; limit?: number }) {
  const limit = Math.min(Math.max(o.limit ?? ENTRIES_PAGE, 1), 200);
  const where = ["draw_id = ?"];
  const args: unknown[] = [d.id];
  if (o.filter === "eligible") where.push("eligible = 1");
  else if (o.filter === "excluded") where.push("eligible = 0");
  const k = (o.q ?? "").trim().toLowerCase().replace(/^@/, "");
  if (k) {
    where.push("(instr(lower(COALESCE(author_username, '')), ?) > 0 OR instr(lower(COALESCE(text, '')), ?) > 0)");
    args.push(k, k);
  }
  const base = where.join(" AND ");
  let keyset = "";
  const keyArgs: unknown[] = [];
  const m = o.after?.match(/^(-?\d+):(\d+)$/);
  if (m) {
    keyset = " AND (COALESCE(created_time, 0), id) > (?, ?)";
    keyArgs.push(Number(m[1]), Number(m[2]));
  }
  const rows = await all<DrawEntry & { eligible: number | null; exclude_reason: string | null }>(
    db,
    `SELECT ${COLS}, eligible, exclude_reason FROM draw_entries WHERE ${base}${keyset} ORDER BY COALESCE(created_time, 0), id LIMIT ?`,
    ...args,
    ...keyArgs,
    limit + 1,
  );
  const more = rows.length > limit;
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  const count = m ? null : (await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM draw_entries WHERE ${base}`, ...args))?.n ?? 0;
  return {
    items: items.map(({ eligible, exclude_reason, ...e }) => ({ ...e, eligible: eligible === 1, reason: eligible === 1 ? null : exclude_reason })),
    next: more && last ? `${last.created_time ?? 0}:${last.id}` : null,
    count,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Picking in the database: count what can still win, draw a secure random position, read only that entry
// ---------------------------------------------------------------------------------------------------------------

/** Entries and people that can no longer win (current and replaced winners, per the repeat rules). */
interface Blocked {
  ids: number[];
  keys: string[];
}

async function blockedOf(db: D1Database, d: DrawRow, extraKey?: string): Promise<Blocked> {
  const history = await all<{ identity_key: string; entry_id: number; status: string }>(db, "SELECT identity_key, entry_id, status FROM draw_winners WHERE draw_id = ?", d.id);
  const repeat = effectiveAllowRepeat(settingsOf(d));
  const keys = new Set<string>(extraKey ? [extraKey] : []);
  for (const h of history) if (h.status === "replaced" || !repeat) keys.add(h.identity_key);
  return { ids: history.map((h) => h.entry_id), keys: [...keys] }; // no comment ever wins twice
}

/**
 * One winner among the eligible entries that are not blocked. «One chance per person»: a person is drawn first (each
 * equally likely), then one of their comments. «Each comment a chance»: a comment is drawn. `order` fixes the order the
 * random position counts in ("id", or "time" = by comment time) so a given random value always means the same entry.
 */
async function pickOne(db: D1Database, d: DrawRow, b: Blocked, order: "id" | "time", rand32?: () => number): Promise<DrawEntry> {
  const s = settingsOf(d);
  const repeat = effectiveAllowRepeat(s);
  const ord = order === "id" ? "id" : "created_time, id";
  const perPerson = s.entry_mode === "per_person";
  const w = `draw_id = ? AND eligible = 1 AND id NOT IN (SELECT value FROM json_each(?))${perPerson || !repeat ? " AND person_key NOT IN (SELECT value FROM json_each(?))" : ""}`;
  const args: unknown[] = [d.id, JSON.stringify(b.ids), ...(perPerson || !repeat ? [JSON.stringify(b.keys)] : [])];
  if (perPerson) {
    const n = (await first<{ n: number }>(db, `SELECT COUNT(DISTINCT person_key) AS n FROM draw_entries WHERE ${w}`, ...args))?.n ?? 0;
    if (!n) throw new DrawError("not_enough", 0);
    const k = secureRandomInt(n, rand32);
    // People in the order of their first eligible comment.
    const person = await first<{ p: string }>(
      db,
      order === "id"
        ? `SELECT person_key AS p FROM draw_entries WHERE ${w} GROUP BY person_key ORDER BY MIN(id) LIMIT 1 OFFSET ?`
        : `SELECT person_key AS p FROM (SELECT person_key, ROW_NUMBER() OVER (ORDER BY created_time, id) AS rn FROM draw_entries WHERE ${w}) GROUP BY person_key ORDER BY MIN(rn) LIMIT 1 OFFSET ?`,
      ...args,
      k,
    );
    const m = (await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM draw_entries WHERE ${w} AND person_key = ?`, ...args, person!.p))?.n ?? 0;
    const j = secureRandomInt(m, rand32);
    return (await first<DrawEntry>(db, `SELECT ${COLS} FROM draw_entries WHERE ${w} AND person_key = ? ORDER BY ${ord} LIMIT 1 OFFSET ?`, ...args, person!.p, j))!;
  }
  const n = (await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM draw_entries WHERE ${w}`, ...args))?.n ?? 0;
  if (!n) throw new DrawError("not_enough", 0);
  const idx = secureRandomInt(n, rand32);
  return (await first<DrawEntry>(db, `SELECT ${COLS} FROM draw_entries WHERE ${w} ORDER BY ${ord} LIMIT 1 OFFSET ?`, ...args, idx))!;
}

/** Makes sure the draw's eligibility is current before it is frozen; a very big draw may need another press. */
async function readyToFreeze(db: D1Database, d: DrawRow): Promise<{ sig: string | null; counts: Counts }> {
  const prep = await prepareEligibility(db, d, 20_000);
  if (!prep.done) {
    throw new DrawFailure(409, "preparing", `جارٍ تجهيز المشاركات (${prep.processed.toLocaleString("en")} من ${prep.total.toLocaleString("en")}) — اضغط مرة ثانية بعد لحظات`, {
      processed: prep.processed,
      total: prep.total,
    });
  }
  return { sig: prep.sig, counts: await countsOf(db, d.id) };
}

export async function runDraw(db: D1Database, drawId: number, requestId: string, now = Date.now(), rand32?: () => number): Promise<{ replay: boolean }> {
  const d = await loadDraw(db, drawId);
  if (!d) throw new DrawFailure(404, "not_found", "السحب غير موجود");
  // Idempotent: the same request (double click / resend) returns the existing result.
  if (d.status === "drawn") {
    if (d.draw_request_id === requestId) return { replay: true };
    throw new DrawFailure(409, "already_drawn", "تم تنفيذ هذا السحب مسبقًا — النتيجة محفوظة ولا تتغير");
  }
  if (d.status === "drawing") throw new DrawFailure(409, "in_progress", "السحب قيد التنفيذ الآن");
  if (d.fetch_status !== "complete") {
    throw new DrawFailure(409, "incomplete_fetch", "جلب المشاركات لم يكتمل — أكمل الجلب أولًا حتى لا يُسحب من بيانات ناقصة");
  }
  const { sig, counts } = await readyToFreeze(db, d);
  const max = maxWinners(d, counts);
  if (d.winners_count > max) {
    throw new DrawFailure(422, "not_enough", `عدد الفائزين المطلوب (${d.winners_count}) أكبر من الممكن وفق إعداداتك (${max}). عدّل العدد أو الإعدادات.`, { possible: max });
  }
  // Only one request can move the draw from draft to drawing, and only with the eligibility just worked out.
  const lock = await run(db, "UPDATE draws SET status = 'drawing', draw_request_id = ?, updated_at = ? WHERE id = ? AND status = 'draft' AND elig_sig IS ?", requestId, now, d.id, sig);
  if (!(lock.meta?.changes ?? 0)) throw new DrawFailure(409, "in_progress", "السحب قيد التنفيذ أو نُفّذ للتو");
  try {
    const s = settingsOf(d);
    const repeat = effectiveAllowRepeat(s);
    const b: Blocked = { ids: [], keys: [] };
    const winners: DrawEntry[] = [];
    for (let i = 0; i < d.winners_count; i++) {
      const w = await pickOne(db, d, b, "time", rand32);
      winners.push(w);
      b.ids.push(w.id);
      if (s.entry_mode === "per_person" || !repeat) b.keys.push(identityKey(w)!);
    }
    const stmts: D1PreparedStatement[] = winners.map((w, i) =>
      db.prepare("INSERT INTO draw_winners (draw_id, position, entry_id, identity_key, status, created_at) VALUES (?, ?, ?, ?, 'active', ?)").bind(d.id, i + 1, w.id, identityKey(w)!, now),
    );
    stmts.push(
      db
        .prepare("UPDATE draws SET status = 'drawn', drawn_at = ?, eligible_count = ?, unique_people = ?, updated_at = ? WHERE id = ? AND status = 'drawing'")
        .bind(now, counts.eligible, counts.people, now, d.id),
    );
    for (let i = 0; i < stmts.length; i += 90) await db.batch(stmts.slice(i, i + 90));
    return { replay: false };
  } catch (err) {
    await run(db, "UPDATE draws SET status = 'draft', draw_request_id = NULL WHERE id = ? AND status = 'drawing'", d.id);
    if (err instanceof DrawError) throw new DrawFailure(422, "not_enough", `المشاركات المؤهلة لا تكفي (${err.possible})`, { possible: err.possible });
    throw err;
  }
}

/**
 * Replaces one winner: the old result stays in the history (status "replaced" + reason), the replaced person/comment
 * can never be picked again in this draw, and the same repeat rules apply to the substitute.
 */
export async function replaceWinner(db: D1Database, drawId: number, winnerId: number, reason: string, now = Date.now(), rand32?: () => number) {
  const d = await loadDraw(db, drawId);
  if (!d || d.status === "draft") throw new DrawFailure(409, "not_drawn", "لا يمكن الاستبدال قبل اختيار الفائز");
  const w = await first<{ id: number; position: number; status: string }>(db, "SELECT id, position, status FROM draw_winners WHERE id = ? AND draw_id = ?", winnerId, drawId);
  if (!w) throw new DrawFailure(404, "not_found", "الفائز غير موجود");
  if (w.status !== "active") throw new DrawFailure(409, "already_replaced", "تم استبدال هذا الفائز مسبقًا");

  await readyToFreeze(db, d); // older draws: fills the person keys the picking reads
  const replacedKey = (await first<{ identity_key: string }>(db, "SELECT identity_key FROM draw_winners WHERE id = ?", winnerId))!.identity_key;
  let pick: DrawEntry;
  try {
    pick = await pickOne(db, d, await blockedOf(db, d, replacedKey), "id", rand32); // the replaced person is out of this draw
  } catch (err) {
    if (err instanceof DrawError) throw new DrawFailure(422, "no_substitute", "لا توجد مشاركة مؤهلة متبقية لاختيار بديل وفق قواعد السحب");
    throw err;
  }
  // Atomic: a double click can only replace once.
  const upd = await run(db, "UPDATE draw_winners SET status = 'replaced', replaced_reason = ?, replaced_at = ? WHERE id = ? AND status = 'active'", reason, now, winnerId);
  if (!(upd.meta?.changes ?? 0)) throw new DrawFailure(409, "already_replaced", "تم استبدال هذا الفائز مسبقًا");
  const ins = await first<{ id: number }>(
    db,
    "INSERT INTO draw_winners (draw_id, position, entry_id, identity_key, status, created_at) VALUES (?, ?, ?, ?, 'active', ?) RETURNING id",
    drawId,
    w.position,
    pick.id,
    identityKey(pick)!,
    now,
  );
  await run(db, "UPDATE draw_winners SET replaced_by = ? WHERE id = ?", ins!.id, winnerId);
  return { winner_id: ins!.id };
}

/** Arabic ordinal for a winner position (الأول، الثاني، …). */
export function ordinal(n: number): string {
  const o = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع", "العاشر"];
  return o[n - 1] ?? `رقم ${n}`;
}

/**
 * Picks ONE winner (the next free position). The first pick validates the fetch and the feasibility, freezes the
 * eligibility of every entry and locks the settings; the draw becomes "drawn" once all positions are filled.
 * Idempotent per request id (a resend returns the same winner) and safe against concurrent clicks (one active winner
 * per position is enforced by a unique index).
 */
export async function pickNext(db: D1Database, drawId: number, requestId: string, now = Date.now(), rand32?: () => number): Promise<{ winner_id: number; position: number; replay: boolean; done: boolean }> {
  let d = await loadDraw(db, drawId);
  if (!d) throw new DrawFailure(404, "not_found", "السحب غير موجود");
  const replay = await first<{ id: number; position: number }>(db, "SELECT id, position FROM draw_winners WHERE draw_id = ? AND request_id = ?", drawId, requestId);
  if (replay) return { winner_id: replay.id, position: replay.position, replay: true, done: d.status === "drawn" };
  if (d.status === "drawn") throw new DrawFailure(409, "already_drawn", "اكتمل اختيار جميع الفائزين — النتيجة محفوظة ولا تتغير");

  if (d.status === "draft") {
    if (d.fetch_status !== "complete") {
      throw new DrawFailure(409, "incomplete_fetch", "جلب المشاركات لم يكتمل — أكمل الجلب أولًا حتى لا يُسحب من بيانات ناقصة");
    }
    const { sig, counts } = await readyToFreeze(db, d);
    const max = maxWinners(d, counts);
    if (d.winners_count > max) {
      throw new DrawFailure(422, "not_enough", `عدد الفائزين المطلوب (${d.winners_count}) أكبر من الممكن وفق إعداداتك (${max}). عدّل العدد أو الإعدادات.`, { possible: max });
    }
    // The stored eligibility becomes final and the settings lock (only if nothing changed since it was worked out).
    await run(
      db,
      "UPDATE draws SET status = 'drawing', eligible_count = ?, unique_people = ?, draw_request_id = ?, updated_at = ? WHERE id = ? AND status = 'draft' AND elig_sig IS ?",
      counts.eligible,
      counts.people,
      requestId,
      now,
      d.id,
      sig,
    );
    d = (await loadDraw(db, d.id))!;
    if (d.status === "draft") throw new DrawFailure(409, "changed", "تغيّرت إعدادات السحب للتو — اضغط مرة ثانية");
  } else {
    await readyToFreeze(db, d); // older draws: fills the person keys the picking reads
  }

  const active = await all<{ position: number }>(db, "SELECT position FROM draw_winners WHERE draw_id = ? AND status = 'active'", d.id);
  const taken = new Set(active.map((a) => a.position));
  let position = 1;
  while (taken.has(position)) position++;
  if (position > d.winners_count) {
    await run(db, "UPDATE draws SET status = 'drawn', drawn_at = COALESCE(drawn_at, ?), updated_at = ? WHERE id = ?", now, now, d.id);
    throw new DrawFailure(409, "already_drawn", "اكتمل اختيار جميع الفائزين");
  }

  let pick: DrawEntry;
  try {
    pick = await pickOne(db, d, await blockedOf(db, d), "id", rand32);
  } catch (err) {
    if (err instanceof DrawError) throw new DrawFailure(422, "not_enough", "لا توجد مشاركات مؤهلة متبقية وفق قواعد السحب", { possible: 0 });
    throw err;
  }
  let ins: { id: number } | null;
  try {
    ins = await first<{ id: number }>(
      db,
      "INSERT INTO draw_winners (draw_id, position, entry_id, identity_key, status, request_id, created_at) VALUES (?, ?, ?, ?, 'active', ?, ?) RETURNING id",
      d.id,
      position,
      pick.id,
      identityKey(pick)!,
      requestId,
      now,
    );
  } catch {
    // Another click took this position (or the same request raced): report the current state instead.
    const again = await first<{ id: number; position: number }>(db, "SELECT id, position FROM draw_winners WHERE draw_id = ? AND request_id = ?", d.id, requestId);
    if (again) return { winner_id: again.id, position: again.position, replay: true, done: false };
    throw new DrawFailure(409, "in_progress", "يتم اختيار فائز الآن — انتظر لحظة");
  }
  const done = taken.size + 1 >= d.winners_count;
  if (done) await run(db, "UPDATE draws SET status = 'drawn', drawn_at = ?, updated_at = ? WHERE id = ?", now, now, d.id);
  return { winner_id: ins!.id, position, replay: false, done };
}

/** Deletes a draw's entries a slice at a time (one statement over millions of rows can run past the database limit). */
export async function deleteEntries(db: D1Database, drawId: number): Promise<void> {
  for (;;) {
    const r = await run(db, "DELETE FROM draw_entries WHERE id IN (SELECT id FROM draw_entries WHERE draw_id = ? LIMIT 20000)", drawId);
    if (!(r.meta?.changes ?? 0)) return;
  }
}

export async function winnersOf(db: D1Database, drawId: number) {
  return all<any>(
    db,
    `SELECT w.id, w.position, w.status, w.replaced_reason, w.replaced_at, w.replaced_by, w.created_at, w.identity_key,
            w.send_status, w.send_channel, w.sent_at, w.send_error, w.public_reply_status, w.public_reply_at, w.public_reply_error,
            e.comment_id, e.author_id, e.author_username, e.text, e.created_time, e.source
       FROM draw_winners w JOIN draw_entries e ON e.id = w.entry_id
      WHERE w.draw_id = ? ORDER BY w.position, w.id`,
    drawId,
  );
}

export { EXCLUDE_LABELS };

/** Deletes draws with everything that belongs to them (card images → winners → entries → draw), in FK order. */
export async function deleteDraws(db: D1Database, ids: number[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20);
    const q = chunk.map(() => "?").join(",");
    await db.batch([
      db.prepare(`DELETE FROM draw_cards WHERE winner_id IN (SELECT id FROM draw_winners WHERE draw_id IN (${q}))`).bind(...chunk),
      db.prepare(`DELETE FROM draw_winners WHERE draw_id IN (${q})`).bind(...chunk),
    ]);
    for (const id of chunk) await deleteEntries(db, id); // after the winners that point at them
    await run(db, `DELETE FROM draws WHERE id IN (${q})`, ...chunk);
  }
}
