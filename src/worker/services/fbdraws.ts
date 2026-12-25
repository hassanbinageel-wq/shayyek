import type { Env } from "../env";
import { first, run } from "../lib/db";
import { pageToken } from "./facebook";
import { DrawFailure, loadDraw, type DrawRow } from "./draws";

type Fetch = typeof fetch;
const graph = (env: Env) => `https://graph.facebook.com/${env.META_API_VERSION || "v26.0"}`;
/** The hidden campaign that holds a customer's Facebook draws (never listed: archived and marked deleted). */
export const FB_DRAWS_HOLDER = "__facebook_draws__";
const MAX_CALLS_PER_BATCH = 25;

export async function fbDrawsHolder(db: D1Database, tenantId: number, now = Date.now()): Promise<number> {
  return drawsHolder(db, tenantId, FB_DRAWS_HOLDER, now);
}

/** «القرعة» on Instagram picks its post, not an automation: draws on a post no automation uses live here. */
export const IG_DRAWS_HOLDER = "__instagram_draws__";

/** A hidden campaign holding draws that belong to no automation (never listed: archived and marked deleted). */
export async function drawsHolder(db: D1Database, tenantId: number, name: string, now = Date.now()): Promise<number> {
  const row = await first<{ id: number }>(db, "SELECT id FROM campaigns WHERE tenant_id = ? AND name = ? LIMIT 1", tenantId, name);
  if (row) return row.id;
  const r = await first<{ id: number }>(
    db,
    "INSERT INTO campaigns (tenant_id, account_id, name, type, status, final_text, deleted_at, created_at, updated_at) VALUES (?, NULL, ?, 'comment', 'archived', '', ?, ?, ?) RETURNING id",
    tenantId, name, now, now, now,
  );
  return r!.id;
}

/** The hidden holders are not automations: their names are never shown. */
export const isDrawsHolder = (name: string | null | undefined) => name === FB_DRAWS_HOLDER || name === IG_DRAWS_HOLDER;

/** A post of the customer's own Page (id, text, picture, link, comment count). */
export async function fbDrawPost(env: Env, tenantId: number, postId: string, f: Fetch = (i, init) => fetch(i, init)) {
  const page = await first<{ page_id: string }>(env.DB, "SELECT page_id FROM facebook_pages WHERE tenant_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1", tenantId);
  if (!page) throw new DrawFailure(409, "no_page", "اربط صفحة فيسبوك أولًا");
  if (!postId.startsWith(`${page.page_id}_`)) throw new DrawFailure(422, "not_page_post", "اختر منشورًا من صفحتك");
  const token = await pageToken(env, page.page_id);
  if (!token) throw new DrawFailure(409, "no_token", "صفحة فيسبوك غير مربوطة — أعد الربط");
  const r = await f(`${graph(env)}/${encodeURIComponent(postId)}?fields=id,message,full_picture,permalink_url,comments.summary(true).limit(0)`, { headers: { Authorization: `Bearer ${token}` } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j?.error) throw new DrawFailure(422, "post_unavailable", `تعذّر قراءة المنشور: ${String(j?.error?.message ?? r.status).slice(0, 120)}`);
  return { media_id: String(j.id), permalink: j.permalink_url ?? null, caption: j.message ? String(j.message).slice(0, 500) : null, thumb: j.full_picture ?? null, comments_count: typeof j.comments?.summary?.total_count === "number" ? j.comments.summary.total_count : null };
}

/**
 * Fetch the comments of a Facebook draw's post (resumable). `filter=stream` returns comments and replies in one list,
 * oldest first; a reply carries its parent. The Page's own comments are kept and dropped by «استبعاد حسابك».
 */
export async function fetchFbBatch(env: Env, drawId: number, opts: { restart?: boolean } = {}, f: Fetch = (i, init) => fetch(i, init), now = Date.now()): Promise<DrawRow> {
  const db = env.DB;
  const d = await loadDraw(db, drawId);
  if (!d) throw new DrawFailure(404, "not_found", "السحب غير موجود");
  if (d.status !== "draft") throw new DrawFailure(409, "locked", "تم تنفيذ السحب — المشاركات مجمّدة ولا يمكن إعادة جلبها");
  if (opts.restart) {
    await db.batch([
      db.prepare("DELETE FROM draw_entries WHERE draw_id = ?").bind(drawId),
      db.prepare("UPDATE draws SET fetch_status = 'idle', fetch_state = NULL, fetch_error = NULL, fetched_count = 0, updated_at = ? WHERE id = ?").bind(now, drawId),
    ]);
    d.fetch_status = "idle";
    d.fetch_state = null;
  }
  if (d.fetch_status === "complete") return d;
  const pageId = d.media_id.split("_")[0];
  const token = await pageToken(env, pageId);
  if (!token) throw new DrawFailure(409, "no_token", "صفحة فيسبوك غير مربوطة — أعد الربط");
  let after: string | null = d.fetch_state ? (JSON.parse(d.fetch_state).after ?? null) : null;
  let calls = 0;
  let error: string | null = null;
  let status: DrawRow["fetch_status"] = "partial";
  let done = false;
  while (calls < MAX_CALLS_PER_BATCH && !done) {
    calls++;
    const q = new URLSearchParams({ fields: "id,message,created_time,from{id,name},parent{id}", filter: "stream", order: "chronological", limit: "100" });
    if (after) q.set("after", after);
    let j: any;
    try {
      const r = await f(`${graph(env)}/${encodeURIComponent(d.media_id)}/comments?${q}`, { headers: { Authorization: `Bearer ${token}` } });
      j = await r.json().catch(() => ({}));
      if (!r.ok || j?.error) {
        const code = Number(j?.error?.code);
        error = code === 4 || code === 17 || code === 32 || code === 613 ? "بلغت حد طلبات Meta مؤقتًا — انتظر قليلًا ثم اضغط «متابعة الجلب»" : `تعذر الجلب: ${String(j?.error?.message ?? r.status).slice(0, 150)}`;
        status = code === 4 || code === 17 || code === 32 || code === 613 ? "partial" : "error";
        break;
      }
    } catch (e) {
      error = `تعذر الجلب: ${String(e).slice(0, 150)}`;
      break;
    }
    const rows = (j.data ?? []).filter((c: any) => c?.id);
    const stmts = rows.map((c: any) => {
      const t = c.created_time ? Date.parse(c.created_time) : NaN;
      const parent = c.parent?.id ? String(c.parent.id) : null;
      return db
        .prepare("INSERT OR IGNORE INTO draw_entries (draw_id, comment_id, author_id, author_username, text, created_time, parent_id, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(d.id, String(c.id), c.from?.id ? String(c.from.id) : null, c.from?.name ? String(c.from.name).slice(0, 120) : null, c.message ? String(c.message).slice(0, 2200) : null, Number.isFinite(t) ? t : null, parent, parent ? "reply" : "comment");
    });
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    const next = j.paging?.next ? j.paging?.cursors?.after : null;
    if (next) after = String(next);
    else done = true;
  }
  if (!error && done) status = "complete";
  const count = await first<{ n: number }>(db, "SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ?", d.id);
  await run(
    db,
    "UPDATE draws SET fetch_status = ?, fetch_state = ?, fetch_error = ?, fetched_count = ?, fetch_updated_at = ?, updated_at = ? WHERE id = ?",
    status, status === "complete" ? null : JSON.stringify({ after }), error, count?.n ?? 0, now, now, d.id,
  );
  return (await loadDraw(db, d.id))!;
}
