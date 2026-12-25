// Scale check for draws on very big posts (millions of comments).
// Slow on purpose, so it is not part of `npm test`; run it with `npm run test:scale`.
import { beforeEach, describe, expect, it } from "vitest";
import { entriesPage, fetchBatch, loadDraw, pickNext, prepareEligibility, preview } from "../src/worker/services/draws";
import { DB, makeCtx, MockMeta, resetDb, seedAccount, seedCampaign } from "./helpers";
import type { CommentItem } from "../src/worker/meta/types";

const TOTAL = 2_000_000;
const PAGE = 50; // what Meta returns per page
const MIN = 60_000;

async function newDraw(campaignId: number, entryMode = "per_person", keyword: string | null = null) {
  const now = Date.now();
  const r = await DB.prepare(
    `INSERT INTO draws (campaign_id, name, source_type, media_id, winners_count, include_replies, exclude_own, excluded_accounts, entry_mode,
       allow_repeat_winner, exclude_previous_winners, keyword, created_at, updated_at)
     VALUES (?, 'سحب كبير', 'media', 'reel_big', 1, 0, 1, '[]', ?, 0, 0, ?, ?, ?) RETURNING id`,
  )
    .bind(campaignId, entryMode, keyword, now, now)
    .first<{ id: number }>();
  return r!.id;
}

/** Fills a draw with `total` comments straight in the database, from `people` different accounts. */
async function seedEntries(drawId: number, total: number, people: number) {
  for (let from = 1; from <= total; from += 500_000) {
    const to = Math.min(total, from + 499_999);
    await DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO draw_entries (draw_id, comment_id, author_id, author_username, text, created_time, source)
       SELECT ?, 'c' || i, 'u' || (i % CAST(? AS INTEGER)), 'user' || (i % CAST(? AS INTEGER)), CASE WHEN i % 4 = 0 THEN 'تم 🎁' ELSE 'مشاركة في السحب' END, i, 'comment' FROM n`,
    )
      .bind(from, to, drawId, people, people)
      .run();
  }
  await DB.prepare("UPDATE draws SET fetch_status = 'complete', fetched_count = ? WHERE id = ?").bind(total, drawId).run();
}

/** What the page does: keep calling «prepare» until the eligibility is worked out. */
async function prepareAll(drawId: number) {
  const t0 = Date.now();
  let calls = 0;
  for (;;) {
    calls++;
    const r = await prepareEligibility(DB, (await loadDraw(DB, drawId))!, 10_000);
    if (r.done) break;
    expect(calls).toBeLessThan(500);
  }
  return { ms: Date.now() - t0, calls };
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const size = (o: unknown) => `${(JSON.stringify(o).length / 1024).toFixed(1)} KB`;

describe(`draws with ${TOTAL.toLocaleString("en")} comments`, () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
  });

  it("fetches every comment, batch after batch, like the «جلب المشاركات» button", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid);
    const meta = new MockMeta();
    const ts = new Date(1_700_000_000_000).toISOString();
    meta.commentPages["reel_big"] = Array.from({ length: TOTAL / PAGE }, (_, p) =>
      Array.from({ length: PAGE }, (_, k): CommentItem => {
        const i = p * PAGE + k;
        return { id: `c${i}`, text: "مشاركة", timestamp: ts, from: { id: `u${i}`, username: `user${i}` } };
      }),
    );
    const ctx = makeCtx(meta);
    const t0 = Date.now();
    let batches = 0;
    let d = await fetchBatch(ctx, id);
    batches++;
    // The page sends at most 200 requests per press of the button; keep pressing ("متابعة الجلب") until done.
    while (d.fetch_status === "partial" && !d.fetch_error && batches < 5000) {
      d = await fetchBatch(ctx, id);
      batches++;
    }
    console.log(`[scale] fetch: ${d.fetched_count} of ${TOTAL} in ${batches} requests (${Math.ceil(batches / 200)} button presses), ${secs(Date.now() - t0)} locally`);
    expect(d.fetch_status).toBe("complete");
    expect(d.fetched_count).toBe(TOTAL);
  }, 30 * MIN);

  it("the preview page: summary, pages of entries and search stay small; the first pick is quick (all different people)", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid);
    await seedEntries(id, TOTAL, TOTAL);

    // First open: the summary answers within its time budget, telling the page to prepare.
    const t1 = Date.now();
    const first = await preview(DB, (await loadDraw(DB, id))!);
    console.log(`[scale] first open: ${secs(Date.now() - t1)}, preparing=${first.preparing}, ${size(first)}`);
    expect(Date.now() - t1).toBeLessThan(15_000);

    const prep = await prepareAll(id);
    console.log(`[scale] eligibility worked out in ${secs(prep.ms)} (${prep.calls} calls of ≤10s)`);

    const t2 = Date.now();
    const pv = await preview(DB, (await loadDraw(DB, id))!);
    console.log(`[scale] summary: ${secs(Date.now() - t2)}, ${size(pv)} — ${pv.total} entries, ${pv.eligible_count} eligible, ${pv.unique_people} people`);
    expect(pv.preparing).toBe(false);
    expect(pv.total).toBe(TOTAL);
    expect(pv.eligible_count).toBe(TOTAL);
    expect(pv.unique_people).toBe(TOTAL);

    const d = (await loadDraw(DB, id))!;
    const t3 = Date.now();
    const p1 = await entriesPage(DB, d, { filter: "all" });
    console.log(`[scale] first page of entries: ${secs(Date.now() - t3)}, ${size(p1)}`);
    expect(p1.items).toHaveLength(50);
    expect(p1.count).toBe(TOTAL);
    const t4 = Date.now();
    const p2 = await entriesPage(DB, d, { filter: "all", after: p1.next });
    console.log(`[scale] next page (scrolling): ${secs(Date.now() - t4)}, ${size(p2)}`);
    expect(p2.items[0].id).toBeGreaterThan(p1.items[49].id);
    const t5 = Date.now();
    const found = await entriesPage(DB, d, { filter: "all", q: "user1999999" });
    console.log(`[scale] search one account among ${TOTAL}: ${secs(Date.now() - t5)}, ${found.count} match`);
    expect(found.items.map((e) => e.author_username)).toEqual(["user1999999"]);

    const t6 = Date.now();
    const pick = await pickNext(DB, id, "req_scale_distinct");
    console.log(`[scale] first pick (all different people): ${secs(Date.now() - t6)}`);
    expect(pick).toMatchObject({ position: 1, done: true });
    expect(Date.now() - t6).toBeLessThan(30_000);
  }, 40 * MIN);

  it("one chance per person: 2,000,000 comments by 100,000 people, a keyword, and the first pick", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid, "per_person", "تم");
    await seedEntries(id, TOTAL, 100_000);
    const prep = await prepareAll(id);
    const pv = await preview(DB, (await loadDraw(DB, id))!);
    console.log(`[scale] keyword «تم», 20 comments per person: prepared in ${secs(prep.ms)}; ${pv.eligible_count} eligible by ${pv.unique_people} people`);
    expect(pv.eligible_count).toBe(TOTAL / 4); // every 4th comment has the keyword
    expect(pv.reasons).toEqual({ missing_keyword: (TOTAL * 3) / 4 });
    expect(pv.unique_people).toBe(25_000); // i % 100,000 over the multiples of 4
    const t0 = Date.now();
    const p = await pickNext(DB, id, "req_scale_repeat");
    console.log(`[scale] first pick (one chance per person): ${secs(Date.now() - t0)}`);
    expect(p).toMatchObject({ position: 1, done: true });
    const w = await DB.prepare("SELECT e.text FROM draw_winners w JOIN draw_entries e ON e.id = w.entry_id WHERE w.id = ?").bind(p.winner_id).first<{ text: string }>();
    expect(w!.text).toContain("تم");
    expect(Date.now() - t0).toBeLessThan(30_000);
  }, 40 * MIN);
});
