import type { Env } from "../env";

/**
 * Serving many customers with a bounded amount of work per run: which ones get this run.
 * `ids` is everyone due in this slot, `n` how many fit, `turn` a number that goes up by one each time the slot comes.
 * Everyone fits → everyone; otherwise the window moves on each time, so nobody is ever left out.
 */
export function pickTurn<T>(ids: T[], n: number, turn: number): T[] {
  if (ids.length <= n) return ids;
  const start = (((turn * n) % ids.length) + ids.length) % ids.length;
  return Array.from({ length: n }, (_, i) => ids[(start + i) % ids.length]);
}

export const hourTurn = (now = Date.now()) => Math.floor(now / 3_600_000);

/** The same database, counting the queries made through it (a run has a limit of queries). */
export function countedDb(db: D1Database): { db: D1Database; used: () => number } {
  let n = 0;
  const wrap = {
    prepare: (sql: string) => (n++, db.prepare(sql)),
    batch: (s: D1PreparedStatement[]) => ((n -= s.length - 1), db.batch(s)), // Cloudflare counts a batch as one query
    exec: (sql: string) => (n++, db.exec(sql)),
    withSession: (c?: any) => db.withSession(c),
    dump: () => (db as any).dump(),
  };
  return { db: wrap as unknown as D1Database, used: () => n };
}

/** What one run may use on the paid plan, with room to spare: 1,000 database queries (Cloudflare's limit) and requests to Meta. */
const QUERIES_PER_RUN = 850;
const REQUESTS_PER_RUN = 300;

/** An engine context that counts its queries and requests, and the budget that ends the run when either is nearly used. */
export function fullRun<C>(env: Env, context: (env: Env, onRequest?: () => void) => C) {
  const { db, used } = countedDb(env.DB);
  let requests = 0;
  const ctx = context({ ...env, DB: db }, () => requests++);
  return { ctx, queries: used, budget: { used: () => Math.max(requests / REQUESTS_PER_RUN, used() / QUERIES_PER_RUN) * 1000, limit: 1004 } };
}

/** The crons of wrangler.jsonc: every minute the chores (default); the queue alone, twice every minute; the daily hour. */
export const QUEUE_CRONS = ["*/2 * * * *", "1-59/2 * * * *", "*/3 * * * *", "1-59/3 * * * *", "2-59/3 * * * *"];
/** Together: once every minute. */
export const ALERT_CRONS = ["*/4 * * * *", "1-59/4 * * * *", "2-59/4 * * * *", "3-59/4 * * * *"];
export const DAILY_CRON = "* 3 * * *";
