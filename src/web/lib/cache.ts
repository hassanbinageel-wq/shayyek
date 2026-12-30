/**
 * What each page showed last, kept in memory only: coming back to a page shows it at once while the fresh copy loads.
 * Emptied after anything is saved (so an old copy is never shown after a change) and when the person signs out.
 */
const MAX_AGE = 10 * 60_000;
const store = new Map<string, { at: number; data: unknown }>();
let gen = 0;

/** Changes each time the store is emptied: an answer asked for before that must not be kept. */
export const cacheGen = () => gen;
export function readCache<T>(key: string | undefined, now = Date.now()): T | undefined {
  const e = key === undefined ? undefined : store.get(key);
  return e && now - e.at < MAX_AGE ? (e.data as T) : undefined;
}
export function writeCache(key: string | undefined, data: unknown, askedAt: number, now = Date.now()) {
  if (key !== undefined && data != null && askedAt === gen) store.set(key, { at: now, data });
}
export function clearCache() {
  gen++;
  store.clear();
}

/** Requests that save something the pages show (not the once-a-minute «I am here», nor this device's push address). */
export const changesPages = (method: string, path: string) => method !== "GET" && !/^\/api\/(presence|push)\b/.test(path);
