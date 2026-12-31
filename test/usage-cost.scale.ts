// What one comment costs in database rows (Cloudflare's daily limits count rows). Made-up data. Run with `npm run test:scale`.
import { afterAll, expect, it } from "vitest";
import { DB, makeCtx, MockMeta, resetDb } from "./helpers";
import { arrive, comment, seedMany } from "./many";
import { runQueue } from "../src/worker/engine/executor";

const lines: string[] = [];
afterAll(() => console.log("\n" + lines.join("\n")));

function metered() {
  const n = { read: 0, written: 0 };
  const add = (r: any) => ((n.read += r.meta?.rows_read ?? 0), (n.written += r.meta?.rows_written ?? 0), r);
  const wrap = (s: any): any => ({ raw: s, bind: (...a: any[]) => wrap(s.bind(...a)), all: async () => add(await s.all()), run: async () => add(await s.run()), first: async () => add(await s.all()).results[0] ?? null });
  return { n, db: { prepare: (q: string) => wrap(DB.prepare(q)), batch: async (x: any[]) => (await DB.batch(x.map((y) => y.raw))).map(add) } as any };
}

it("rows for a comment that is answered, and for one that is not", async () => {
  await resetDb();
  const { account } = await seedMany(1);
  const c = (await DB.prepare("SELECT id FROM campaigns WHERE tenant_id = 2").first<any>()).id;
  // a post that already has 3,000 people
  await DB.prepare("WITH RECURSIVE x(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM x WHERE i < 3000) INSERT INTO participants (account_id, igsid, created_at, updated_at) SELECT ?, 'old' || i, 1, 1 FROM x").bind(account.get(2)).run();
  await DB.prepare("INSERT INTO conversation_flows (account_id, campaign_id, participant_id, trigger_type, state, start_token, verify_token, expires_at, created_at, updated_at) SELECT account_id, ?, id, 'comment', 'content_sent', 's' || id, 'v' || id, 1, 1, 1 FROM participants WHERE igsid LIKE 'old%'").bind(c).run();
  const { storeEvents } = await import("../src/worker/services/webhook");
  void arrive;
  for (const [name, text] of [["answered", "كورس"], ["not answered", "ما شاء الله"]] as const) {
    const m = metered();
    for (let i = 0; i < 20; i++) {
      await storeEvents(m.db, [{ ...comment(2, i + (name === "answered" ? 0 : 100)), text }]);
      await runQueue({ ...makeCtx(new MockMeta()), db: m.db }, { maxJobs: 8, includeDemo: false });
    }
    lines.push(`[cost] ${name}: ${Math.round(m.n.written / 20)} written, ${Math.round(m.n.read / 20)} read`);
    expect(m.n.written).toBeGreaterThan(0);
  }
}, 100_000);
