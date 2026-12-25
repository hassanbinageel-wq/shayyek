// Scale check for draws on very big posts (hundreds of thousands of comments).
// Slow on purpose, so it is not part of `npm test`; run it with `npm run test:scale`.
import { beforeEach, describe, expect, it } from "vitest";
import { fetchBatch, loadEntries, pickNext } from "../src/worker/services/draws";
import { DB, makeCtx, MockMeta, resetDb, seedAccount, seedCampaign } from "./helpers";
import type { CommentItem } from "../src/worker/meta/types";

const TOTAL = 500_000;
const PAGE = 50; // what Meta returns per page
const MIN = 60_000;

async function newDraw(campaignId: number, entryMode = "per_person") {
  const now = Date.now();
  const r = await DB.prepare(
    `INSERT INTO draws (campaign_id, name, source_type, media_id, winners_count, include_replies, exclude_own, excluded_accounts, entry_mode,
       allow_repeat_winner, exclude_previous_winners, created_at, updated_at)
     VALUES (?, 'سحب كبير', 'media', 'reel_big', 1, 0, 1, '[]', ?, 0, 0, ?, ?) RETURNING id`,
  )
    .bind(campaignId, entryMode, now, now)
    .first<{ id: number }>();
  return r!.id;
}

/** Fills a draw with `total` comments straight in the database, from `people` different accounts. */
async function seedEntries(drawId: number, total: number, people: number) {
  await DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
     INSERT INTO draw_entries (draw_id, comment_id, author_id, author_username, text, created_time, source)
     SELECT ?, 'c' || i, 'u' || (i % ?), 'user' || (i % ?), 'مشاركة في السحب 🎁', i, 'comment' FROM n`,
  )
    .bind(total, drawId, people, people)
    .run();
  await DB.prepare("UPDATE draws SET fetch_status = 'complete', fetched_count = ? WHERE id = ?").bind(total, drawId).run();
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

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
    while (d.fetch_status === "partial" && !d.fetch_error && batches < 1000) {
      d = await fetchBatch(ctx, id);
      batches++;
    }
    const ms = Date.now() - t0;
    console.log(`[scale] fetch: ${d.fetched_count} of ${TOTAL} in ${batches} requests (${Math.ceil(batches / 200)} button presses), ${secs(ms)} locally`);
    expect(d.fetch_status).toBe("complete");
    expect(d.fetched_count).toBe(TOTAL);
  }, 20 * MIN);

  it("picks the first winner from 500,000 comments by 500,000 different people", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid);
    await seedEntries(id, TOTAL, TOTAL);
    const loaded = JSON.stringify(await loadEntries(DB, id)).length;
    console.log(`[scale] all entries in memory ≈ ${(loaded / 1e6).toFixed(0)} MB as JSON (a Worker has 128 MB)`);
    const t0 = Date.now();
    const p = await pickNext(DB, id, "req_scale_distinct");
    const ms = Date.now() - t0;
    const d = await DB.prepare("SELECT eligible_count FROM draws WHERE id = ?").bind(id).first<{ eligible_count: number }>();
    console.log(`[scale] pick (all different people): ${secs(ms)} locally, eligible ${d?.eligible_count}`);
    expect(p).toMatchObject({ position: 1, done: true });
    expect(d?.eligible_count).toBe(TOTAL);
    expect(ms).toBeLessThan(30_000);
  }, 20 * MIN);

  it("picks the first winner from 500,000 comments by 50,000 people (one chance each)", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid);
    await seedEntries(id, TOTAL, 50_000);
    const t0 = Date.now();
    const p = await pickNext(DB, id, "req_scale_repeat");
    const ms = Date.now() - t0;
    const d = await DB.prepare("SELECT eligible_count, unique_people FROM draws WHERE id = ?").bind(id).first<{ eligible_count: number; unique_people: number }>();
    console.log(`[scale] pick (10 comments per person): ${secs(ms)} locally, ${d?.eligible_count} eligible comments by ${d?.unique_people} people`);
    expect(p).toMatchObject({ position: 1, done: true });
    // eligible_count counts comments; with one chance per person the draw is over the 50,000 people
    expect(d?.eligible_count).toBe(TOTAL);
    expect(d?.unique_people).toBe(50_000);
    expect(ms).toBeLessThan(30_000);
  }, 20 * MIN);
});
