import type { Env } from "../env";
import { all, first, getSetting, OWNER_TENANT, run } from "../lib/db";
import { pageToken } from "./facebook";
import { signedMediaUrl } from "./publish";

/**
 * Facebook extras for the next Meta review (owner-only until approved):
 *  - posts on the connected Page, now or scheduled (Meta keeps the schedule: scheduled_publish_time, 10 minutes to
 *    75 days ahead), with up to 4 JPEG images (pages_manage_posts);
 *  - Page insights for «التحليلات» (read_insights).
 */
type Fetch = typeof fetch;
const graph = (env: Env) => `https://graph.facebook.com/${env.META_API_VERSION || "v26.0"}`;
export const FB_POST_IMAGES_MAX = 4;
export const FB_SCHEDULE_MIN_MS = 10 * 60_000;
export const FB_SCHEDULE_MAX_MS = 75 * 86_400_000;

/** The extras are open for this customer: the owner, or the owner opened them for everyone. */
export async function fbExtrasOpen(db: D1Database, tenantId: number, isOwner: boolean): Promise<boolean> {
  return (
    isOwner ||
    tenantId === OWNER_TENANT ||
    (await getSetting<boolean>(db, OWNER_TENANT, "facebook_extras_customers", false)) === true ||
    (await getSetting<boolean>(db, tenantId, "facebook_extras_access", false)) === true
  );
}

/** Whether the connected Page granted a permission (null scopes = connected before we kept them). */
export function pageHasScope(scopes: string | null | undefined, scope: string): boolean {
  return !!scopes && scopes.split(",").includes(scope);
}

export type FbPostRow = { id: number; tenant_id: number; page_id: string; message: string | null; link: string | null; media: string; publish_at: number | null; status: string; fb_post_id: string | null; error: string | null; created_at: number; updated_at: number };

export const postImages = (p: Pick<FbPostRow, "media">): string[] => {
  try {
    const v = JSON.parse(p.media);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

/** Arabic reason the post cannot be sent as it is, or null. */
export function validateFbPost(p: { message: string | null; link: string | null; publish_at: number | null }, images: number, now = Date.now()): string | null {
  if (!p.message?.trim() && !p.link && !images) return "اكتب نص المنشور أو أضف صورة أو رابط";
  if (images > FB_POST_IMAGES_MAX) return `الحد ${FB_POST_IMAGES_MAX} صور`;
  if (p.link && images) return "المنشور يكون صور أو رابط — مو الاثنين (حط الرابط داخل النص)";
  if (p.publish_at !== null) {
    if (p.publish_at < now + FB_SCHEDULE_MIN_MS) return "وقت الجدولة لازم يكون بعد 10 دقائق على الأقل";
    if (p.publish_at > now + FB_SCHEDULE_MAX_MS) return "فيسبوك يسمح بالجدولة لين 75 يوم فقط";
  }
  return null;
}

async function call(f: Fetch, url: string, token: string, body?: Record<string, unknown>, method = "POST"): Promise<{ ok: true; data: any } | { ok: false; error: string }> {
  try {
    const r = await f(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return { ok: false, error: String(j?.error?.message ?? `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, data: j };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 200) };
  }
}

/**
 * Send a draft to Facebook: each image is uploaded unpublished (temporary for a scheduled post, as Meta asks), then
 * the post is created on the Page feed with the images attached, published now or scheduled. The images are removed
 * from our storage once Meta has them.
 */
export async function sendFbPost(env: Env, post: FbPostRow, f: Fetch = (i, init) => fetch(i, init), now = Date.now()): Promise<{ ok: true; status: "published" | "scheduled"; fb_post_id: string } | { ok: false; error: string }> {
  const token = await pageToken(env, post.page_id);
  if (!token) return { ok: false, error: "صفحة فيسبوك غير مربوطة — أعد الربط" };
  const base = graph(env);
  const scheduled = post.publish_at !== null;
  const ids: string[] = [];
  for (const key of postImages(post)) {
    const url = await signedMediaUrl(env, key, now, 3_600_000);
    const r = await call(f, `${base}/${encodeURIComponent(post.page_id)}/photos`, token, { url, published: false, ...(scheduled ? { temporary: true } : {}) });
    if (!r.ok) return { ok: false, error: `رفع الصورة: ${r.error}` };
    ids.push(String(r.data.id));
  }
  const body: Record<string, unknown> = {};
  if (post.message) body.message = post.message;
  if (post.link) body.link = post.link;
  if (ids.length) body.attached_media = ids.map((id) => ({ media_fbid: id }));
  if (scheduled) Object.assign(body, { published: false, scheduled_publish_time: Math.floor(post.publish_at! / 1000), unpublished_content_type: "SCHEDULED" });
  const r = await call(f, `${base}/${encodeURIComponent(post.page_id)}/feed`, token, body);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, status: scheduled ? "scheduled" : "published", fb_post_id: String(r.data.id) };
}

/** Change the text of a published or scheduled post (Facebook lets an app edit only posts it created itself). */
export async function editFbPost(env: Env, post: FbPostRow, message: string, f: Fetch = (i, init) => fetch(i, init)): Promise<{ ok: boolean; error?: string }> {
  if (!post.fb_post_id) return { ok: false, error: "المنشور غير موجود على فيسبوك" };
  const token = await pageToken(env, post.page_id);
  if (!token) return { ok: false, error: "صفحة فيسبوك غير مربوطة — أعد الربط" };
  const r = await call(f, `${graph(env)}/${encodeURIComponent(post.fb_post_id)}`, token, { message });
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** Cancel a scheduled post on Facebook (it was never shown), or delete a published one. */
export async function deleteFbPost(env: Env, post: FbPostRow, f: Fetch = (i, init) => fetch(i, init)): Promise<{ ok: boolean; error?: string }> {
  if (!post.fb_post_id) return { ok: true };
  const token = await pageToken(env, post.page_id);
  if (!token) return { ok: false, error: "صفحة فيسبوك غير مربوطة — أعد الربط" };
  const r = await call(f, `${graph(env)}/${encodeURIComponent(post.fb_post_id)}`, token, undefined, "DELETE");
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** Scheduled posts whose time has passed are published by Meta: shown as published. */
export async function settleFbPosts(db: D1Database, tenantId: number, now = Date.now()): Promise<void> {
  await run(db, "UPDATE fb_posts SET status = 'published', updated_at = ? WHERE tenant_id = ? AND status = 'scheduled' AND publish_at <= ?", now, tenantId, now);
}

export async function listFbPosts(db: D1Database, tenantId: number, from: number, to: number) {
  await settleFbPosts(db, tenantId);
  return all<FbPostRow>(db, "SELECT * FROM fb_posts WHERE tenant_id = ? AND status != 'canceled' AND COALESCE(publish_at, created_at) BETWEEN ? AND ? ORDER BY COALESCE(publish_at, created_at)", tenantId, from, to);
}

// ---------------------------------------------------------------------------------------------------------------
// Page insights (read_insights). Meta updates most metrics once a day and only for Pages with 100+ likes.
// ---------------------------------------------------------------------------------------------------------------

export const FB_INSIGHT_METRICS = ["page_media_view", "page_total_media_view_unique", "page_post_engagements", "page_daily_follows_unique", "page_daily_unfollows_unique", "page_views_total"] as const;

export async function pageInsights(env: Env, pageId: string, from: number, to: number, f: Fetch = (i, init) => fetch(i, init)): Promise<{ ok: true; followers: number | null; metrics: Record<string, Array<{ day: string; value: number }>>; totals: Record<string, number> } | { ok: false; error: string }> {
  const token = await pageToken(env, pageId);
  if (!token) return { ok: false, error: "صفحة فيسبوك غير مربوطة — أعد الربط" };
  const base = graph(env);
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  const page = await f(`${base}/${encodeURIComponent(pageId)}?fields=followers_count,fan_count`, auth).then((r) => r.json() as Promise<any>).catch(() => ({}));
  // Meta allows at most 90 days per request.
  const since = Math.floor(Math.max(from, to - 90 * 86_400_000) / 1000);
  const until = Math.floor(to / 1000);
  const q = new URLSearchParams({ metric: FB_INSIGHT_METRICS.join(","), period: "day", since: String(since), until: String(until) });
  let j: any;
  try {
    const r = await f(`${base}/${encodeURIComponent(pageId)}/insights?${q}`, auth);
    j = await r.json().catch(() => ({}));
    if (!r.ok || j?.error) return { ok: false, error: String(j?.error?.message ?? `HTTP ${r.status}`).slice(0, 200) };
  } catch (e) {
    return { ok: false, error: String(e).slice(0, 200) };
  }
  const metrics: Record<string, Array<{ day: string; value: number }>> = {};
  const totals: Record<string, number> = {};
  for (const m of j.data ?? []) {
    const name = String(m?.name ?? "");
    if (!name) continue;
    const vals = (m.values ?? []).map((v: any) => ({ day: String(v?.end_time ?? "").slice(0, 10), value: typeof v?.value === "number" ? v.value : 0 }));
    metrics[name] = vals;
    totals[name] = vals.reduce((a: number, v: { value: number }) => a + v.value, 0);
  }
  const followers = typeof page?.followers_count === "number" ? page.followers_count : typeof page?.fan_count === "number" ? page.fan_count : null;
  return { ok: true, followers, metrics, totals };
}

export async function fbPostById(db: D1Database, tenantId: number, id: number): Promise<FbPostRow | null> {
  return first<FbPostRow>(db, "SELECT * FROM fb_posts WHERE id = ? AND tenant_id = ?", id, tenantId);
}
