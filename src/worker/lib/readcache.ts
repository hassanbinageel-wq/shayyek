import { first, run } from "./db";

/**
 * A figure that takes many row reads to count, kept for `ttlMs`. Small results are not kept (`keep` says which are worth it),
 * so an account with little data always sees the exact figure. The key must name the customer (tenant) it belongs to.
 */
export async function cachedRead<T>(db: D1Database, key: string, ttlMs: number, read: () => Promise<T>, keep: (v: T) => boolean, now = Date.now()): Promise<T> {
  const hit = await first<{ value: string }>(db, "SELECT value FROM read_cache WHERE key = ? AND at > ? AND at <= ?", key, now - ttlMs, now);
  if (hit) return JSON.parse(hit.value) as T;
  const v = await read();
  if (keep(v)) await run(db, "INSERT INTO read_cache (key, value, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at", key, JSON.stringify(v), now);
  return v;
}

/** Counts above this are worth keeping for a while. */
export const MANY = 2_000;
