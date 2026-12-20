import type { MediaItem, MetaResult } from "../meta/types";

/** The image to show for a post: a video's cover, else the image itself. */
export function mediaPreview(m: MediaItem): string | null {
  return m.media_type === "VIDEO" ? m.thumbnail_url ?? null : m.thumbnail_url ?? m.media_url ?? null;
}

/** Wait between two refreshes of the same post's preview (Meta's image links are signed and expire after some days). */
export const THUMB_REFRESH_GAP_MS = 10 * 60_000;

/**
 * Gets a fresh preview link from Meta for one post this account already has (its stored link expired).
 * Only posts already in this account's cache are looked up; stories are never refreshed (they expire).
 */
export async function refreshMediaThumb(
  db: D1Database,
  accountId: number,
  mediaId: string,
  getMedia: (id: string) => Promise<MetaResult<MediaItem>>,
  now = Date.now(),
): Promise<{ url: string | null; refreshed: boolean }> {
  const row = await db
    .prepare("SELECT kind, thumbnail_url, fetched_at FROM media_cache WHERE account_id = ? AND media_id = ?")
    .bind(accountId, mediaId)
    .first<{ kind: string; thumbnail_url: string | null; fetched_at: number | null }>();
  if (!row || row.kind !== "media") return { url: null, refreshed: false };
  if (row.fetched_at && now - row.fetched_at < THUMB_REFRESH_GAP_MS) return { url: row.thumbnail_url, refreshed: false };
  const r = await getMedia(mediaId);
  if (!r.ok) {
    await db.prepare("UPDATE media_cache SET fetched_at = ? WHERE account_id = ? AND media_id = ?").bind(now, accountId, mediaId).run();
    return { url: null, refreshed: false };
  }
  await db.batch([cacheMediaStmt(db, accountId, r.data, "media", now)]);
  return { url: mediaPreview(r.data), refreshed: true };
}

/** Stores (or refreshes) one post/reel preview. Only a preview URL is kept; videos are never stored. */
export function cacheMediaStmt(db: D1Database, accountId: number, m: MediaItem, kind: "media" | "story", now: number): D1PreparedStatement {
  const posted = m.timestamp ? Date.parse(m.timestamp) : null;
  const preview = mediaPreview(m);
  return db
    .prepare(
      `INSERT INTO media_cache (account_id, media_id, kind, media_type, media_product_type, caption, permalink, thumbnail_url, posted_at, expires_at, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, media_id) DO UPDATE SET caption = excluded.caption, permalink = excluded.permalink,
         thumbnail_url = excluded.thumbnail_url, media_type = excluded.media_type, media_product_type = excluded.media_product_type,
         posted_at = COALESCE(excluded.posted_at, media_cache.posted_at), fetched_at = excluded.fetched_at`,
    )
    .bind(
      accountId,
      m.id,
      kind,
      m.media_type ?? null,
      m.media_product_type ?? null,
      m.caption ? m.caption.slice(0, 2000) : null,
      m.permalink ?? null,
      preview,
      Number.isFinite(posted) ? posted : null,
      kind === "story" && posted ? posted + 24 * 3_600_000 : null,
      now,
    );
}
