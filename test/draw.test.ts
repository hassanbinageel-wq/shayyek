import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DrawError,
  exclusionReason,
  identityKey,
  instagramShortcode,
  pickWinners,
  secureRandomInt,
  summarize,
  type DrawEntry,
  type DrawSettings,
} from "../src/shared/draw";
import { fetchBatch, ordinal, pickNext, replaceWinner, runDraw, winnersOf } from "../src/worker/services/draws";
import { DB, IG_ID, makeCtx, MockMeta, resetDb, seedAccount, seedCampaign, deliver, messagePayload } from "./helpers";
import type { CommentItem } from "../src/worker/meta/types";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request | string, init?: RequestInit) => Promise<Response> };
const call = (path: string, init?: RequestInit) => SELF.fetch(new Request(BASE + path, init));

let seq = 0;
const entry = (author: string | null, o: Partial<DrawEntry> = {}): DrawEntry => ({
  id: ++seq,
  comment_id: `c${seq}`,
  author_id: author,
  author_username: author ? `user_${author}` : null,
  text: "مشاركة",
  created_time: 1_000_000,
  source: "comment",
  ...o,
});
const base: DrawSettings = {
  starts_at: null,
  ends_at: null,
  include_replies: false,
  keyword: null,
  exclude_own: true,
  excluded_accounts: [],
  entry_mode: "per_person",
  allow_repeat_winner: false,
};
const ctx0 = { own_ids: ["OWN"], own_username: "hsn_shop", previous_winner_keys: new Set<string>() };

describe("secure random", () => {
  it("is uniform (chi-square) and rejects biased values", () => {
    const n = 7;
    const counts = new Array(n).fill(0);
    const N = 70_000;
    // Deterministic, well-distributed 32-bit source (mulberry32, fixed seed): the mapping + rejection logic is
    // checked for uniformity without the run-to-run chance of a real random source tripping the threshold.
    let seed = 0x9e3779b9;
    const rand32 = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = seed;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return (t ^ (t >>> 14)) >>> 0;
    };
    for (let i = 0; i < N; i++) counts[secureRandomInt(n, rand32)]++;
    const exp = N / n;
    const chi = counts.reduce((a, c) => a + (c - exp) ** 2 / exp, 0);
    expect(chi).toBeLessThan(22.46); // p=0.001 critical value for 6 degrees of freedom
    // values in the biased tail (>= floor(2^32/n)*n) are rejected, never folded with modulo
    const seqVals = [0xffffffff, 0xfffffffe, 5];
    expect(secureRandomInt(n, () => seqVals.shift()!)).toBe(5);
    // the default (crypto) source always stays in range
    for (let i = 0; i < 2_000; i++) {
      const v = secureRandomInt(n);
      expect(v >= 0 && v < n && Number.isInteger(v)).toBe(true);
    }
  });
});

describe("fairness of the two counting modes", () => {
  const A = Array.from({ length: 10 }, () => entry("A"));
  const B = [entry("B")];
  const trials = 20_000;

  it("one chance per person: 10 comments and 1 comment win equally often", () => {
    let a = 0;
    for (let i = 0; i < trials; i++) if (pickWinners([...A, ...B], base, 1)[0].author_id === "A") a++;
    expect(a / trials).toBeGreaterThan(0.47);
    expect(a / trials).toBeLessThan(0.53);
  });

  it("each comment is a chance: 10 comments win ~10x more often", () => {
    let a = 0;
    for (let i = 0; i < trials; i++) if (pickWinners([...A, ...B], { ...base, entry_mode: "per_comment" }, 1)[0].author_id === "A") a++;
    expect(a / trials).toBeGreaterThan(0.89);
    expect(a / trials).toBeLessThan(0.93);
  });

  it("without repeat winners a person wins once; with repeat, never the same comment twice", () => {
    for (let i = 0; i < 200; i++) {
      const w = pickWinners([...A, ...B], { ...base, entry_mode: "per_comment" }, 2);
      expect(new Set(w.map((x) => x.author_id))).toEqual(new Set(["A", "B"]));
    }
    const three = Array.from({ length: 3 }, () => entry("C"));
    for (let i = 0; i < 100; i++) {
      const w = pickWinners(three, { ...base, entry_mode: "per_comment", allow_repeat_winner: true }, 3);
      expect(new Set(w.map((x) => x.comment_id)).size).toBe(3);
    }
    expect(() => pickWinners(three, { ...base, entry_mode: "per_comment", allow_repeat_winner: true }, 4)).toThrow(DrawError);
  });

  it("one chance per person ignores 'allow repeat' (a person can win only once)", () => {
    const w = pickWinners([...A, ...B], { ...base, allow_repeat_winner: true }, 2);
    expect(new Set(w.map((x) => x.author_id)).size).toBe(2);
    try {
      pickWinners([...A, ...B], { ...base, allow_repeat_winner: true }, 3);
      throw new Error("should fail");
    } catch (e) {
      expect(e).toBeInstanceOf(DrawError);
      expect((e as DrawError).possible).toBe(2);
    }
  });
});

describe("eligibility rules", () => {
  it("replies, time window, keyword (Arabic-normalized), own, manual and previous winners, unknown author", () => {
    const s: DrawSettings = { ...base, starts_at: 100, ends_at: 200, keyword: "مسابقه", excluded_accounts: ["@Blocked_One", "id:X9"] };
    const ctx = { ...ctx0, previous_winner_keys: new Set(["id:PREV"]) };
    expect(exclusionReason(entry("R", { source: "reply", created_time: 150, text: "مسابقة" }), s, ctx)).toBe("reply_excluded");
    expect(exclusionReason(entry("T", { created_time: 50, text: "مسابقة" }), s, ctx)).toBe("before_start");
    expect(exclusionReason(entry("T", { created_time: 250, text: "مسابقة" }), s, ctx)).toBe("after_end");
    expect(exclusionReason(entry("K", { created_time: 150, text: "ما شاء الله" }), s, ctx)).toBe("missing_keyword");
    expect(exclusionReason(entry("K", { created_time: 150, text: "أشارك في المُسابقة 🎉" }), s, ctx)).toBeNull();
    expect(exclusionReason(entry("OWN", { created_time: 150, text: "مسابقة" }), s, ctx)).toBe("own_account");
    expect(exclusionReason(entry("Z", { created_time: 150, text: "مسابقة", author_username: "blocked_one" }), s, ctx)).toBe("excluded_manually");
    expect(exclusionReason(entry("X9", { created_time: 150, text: "مسابقة" }), s, ctx)).toBe("excluded_manually");
    expect(exclusionReason(entry("PREV", { created_time: 150, text: "مسابقة" }), s, ctx)).toBe("previous_winner");
    expect(exclusionReason(entry(null, { created_time: 150, text: "مسابقة" }), s, ctx)).toBe("unknown_author");
    // identity = stable id, not the display name
    expect(identityKey({ author_id: "123", author_username: "renamed" })).toBe("id:123");
  });

  it("summary counts unique people and the maximum possible winners", () => {
    const list = [entry("A"), entry("A"), entry("B"), entry("OWN")];
    const s1 = summarize(list, base, ctx0);
    expect(s1).toMatchObject({ total: 4, unique_people: 2, max_winners: 2 });
    expect(s1.reasons.own_account).toBe(1);
    expect(summarize(list, { ...base, entry_mode: "per_comment", allow_repeat_winner: true }, ctx0).max_winners).toBe(3);
  });

  it("parses post / reel links", () => {
    expect(instagramShortcode("https://www.instagram.com/reel/DAbc123_xY/?igsh=1")).toBe("DAbc123_xY");
    expect(instagramShortcode("https://instagram.com/p/C9zz-1/")).toBe("C9zz-1");
    expect(instagramShortcode("https://example.com/p/abc")).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------

const cm = (id: string, from: string, o: Partial<CommentItem> = {}): CommentItem => ({
  id,
  text: "مشاركة",
  timestamp: new Date(1_700_000_000_000).toISOString(),
  from: { id: from, username: `u_${from}` },
  ...o,
});

async function newDraw(campaignId: number, o: Record<string, unknown> = {}) {
  const now = Date.now();
  const r = await DB.prepare(
    `INSERT INTO draws (campaign_id, name, source_type, media_id, winners_count, include_replies, exclude_own, excluded_accounts, entry_mode, allow_repeat_winner,
       exclude_previous_winners, created_at, updated_at)
     VALUES (?, 'سحب', ?, ?, ?, ?, 1, '[]', ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(
      campaignId,
      o.source_type ?? "media",
      o.media_id ?? "reel_1",
      o.winners_count ?? 1,
      o.include_replies ? 1 : 0,
      o.entry_mode ?? "per_person",
      o.allow_repeat_winner ? 1 : 0,
      o.exclude_previous_winners ? 1 : 0,
      now,
      now,
    )
    .first<{ id: number }>();
  return r!.id;
}

describe("fetching participations", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
  });

  it("follows every page and reply page, never stores a comment twice, resumes after a rate limit", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid, { include_replies: true });
    const meta = new MockMeta();
    meta.commentPages["reel_1"] = [
      [cm("c1", "A", { replies: { data: [cm("r1", "B", { parent_id: "c1" })], paging: { cursors: { after: "c1" }, next: "x" } } }), cm("c2", "B")],
      [cm("c2", "B"), cm("c3", "C")], // c2 repeated across pages → still one entry
      [cm("c4", "A")],
    ];
    meta.replyPages["c1"] = [[], [cm("r2", "D", { parent_id: "c1" })]];
    meta.pickerErrors = [];
    // rate limit after the first page
    const ctx = makeCtx(meta);
    let d = await fetchBatch(ctx, id);
    expect(d.fetch_status).toBe("complete");
    const rows = (await DB.prepare("SELECT comment_id, source FROM draw_entries WHERE draw_id = ? ORDER BY comment_id").bind(id).all<any>()).results;
    expect(rows.map((r) => r.comment_id)).toEqual(["c1", "c2", "c3", "c4", "r1", "r2"]);
    expect(rows.filter((r) => r.source === "reply").length).toBe(2);

    // restart + a rate limit in the middle: partial, error shown, then resume to complete
    meta.pickerErrors = [];
    d = await fetchBatch(ctx, id, { restart: true });
    expect(d.fetch_status).toBe("complete");
    const id2 = await newDraw(cid);
    meta.pickerErrors = [];
    const ctx2 = makeCtx(meta);
    // first page ok, second page rate-limited
    let n = 0;
    const orig = meta.listCommentsPage.bind(meta);
    meta.listCommentsPage = async (t, m, after) => (++n === 2 ? { ok: false, error: { kind: "rate_limited", httpStatus: 429, message: "rate" } } : orig(t, m, after));
    d = await fetchBatch(ctx2, id2);
    expect(d.fetch_status).toBe("partial");
    expect(d.fetch_error).toContain("حد طلبات");
    await expect(runDraw(DB, id2, "req_partial_1")).rejects.toMatchObject({ code: "incomplete_fetch" });
    d = await fetchBatch(ctx2, id2);
    expect(d.fetch_status).toBe("complete");
    expect(d.fetched_count).toBe(6); // 4 comments + 2 replies (replies are stored; the setting decides eligibility)
  });

  it("finishes a big post when Meta keeps handing out pages with nothing new at the end", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid);
    const meta = new MockMeta();
    // 3 real pages, then Meta keeps giving "next" pages that only repeat the last comments (fresh cursors each time)
    meta.commentPages["reel_1"] = [[cm("c1", "A"), cm("c2", "B")], [cm("c3", "C")], [cm("c4", "D")], ...Array.from({ length: 200 }, () => [cm("c4", "D")])];
    const ctx = makeCtx(meta);
    let d = await fetchBatch(ctx, id);
    for (let i = 0; i < 10 && d.fetch_status === "partial"; i++) d = await fetchBatch(ctx, id);
    expect(d.fetch_status).toBe("complete");
    expect(d.fetched_count).toBe(4);
    // an empty page or the same cursor again also ends it at once
    const id2 = await newDraw(cid);
    meta.commentPages["reel_1"] = [[cm("c1", "A")], [], [cm("c9", "Z")]];
    d = await fetchBatch(ctx, id2);
    expect(d).toMatchObject({ fetch_status: "complete", fetched_count: 1 });
  });

  it("stories: only replies linked to that story, never mentions or other DMs", async () => {
    const cid = await seedCampaign({ type: "story_reply", match_all: true, keywords: [] });
    const meta = new MockMeta();
    await deliver(messagePayload({ from: "s1", text: "أنا", storyReply: { id: "story_A" } }), meta);
    await deliver(messagePayload({ from: "s2", text: "وأنا", storyReply: { id: "story_A" } }), meta);
    await deliver(messagePayload({ from: "s3", text: "ستوري ثانية", storyReply: { id: "story_B" } }), meta);
    await deliver(messagePayload({ from: "s4", storyMention: true }), meta);
    await deliver(messagePayload({ from: "s5", text: "رسالة عادية" }), meta);
    const id = await newDraw(cid, { source_type: "story", media_id: "story_A" });
    const d = await fetchBatch(makeCtx(meta), id);
    expect(d.fetch_status).toBe("complete");
    const rows = (await DB.prepare("SELECT author_id, source FROM draw_entries WHERE draw_id = ? ORDER BY author_id").bind(id).all<any>()).results;
    expect(rows).toEqual([
      { author_id: "s1", source: "story_reply" },
      { author_id: "s2", source: "story_reply" },
    ]);
  });
});

describe("running the draw, idempotency, replacement", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
  });

  async function readyDraw(o: Record<string, unknown> = {}, comments?: CommentItem[]) {
    const cid = (o.campaign as number) ?? (await seedCampaign({}));
    const id = await newDraw(cid, o);
    const meta = new MockMeta();
    meta.commentPages[(o.media_id as string) ?? "reel_1"] = [comments ?? [cm("a1", "A"), cm("a2", "A"), cm("b1", "B"), cm("c1", "C"), cm("own", IG_ID)]];
    await fetchBatch(makeCtx(meta), id);
    return { id, cid };
  }

  it("runs once, freezes eligibility, and a resend returns the same result", async () => {
    const { id } = await readyDraw({ winners_count: 2 });
    await runDraw(DB, id, "req_abc_123");
    const w1 = await winnersOf(DB, id);
    expect(w1).toHaveLength(2);
    expect(new Set(w1.map((w) => w.author_id)).size).toBe(2);
    expect(w1.some((w) => w.author_id === IG_ID)).toBe(false); // own account excluded
    expect((await runDraw(DB, id, "req_abc_123")).replay).toBe(true);
    expect(await winnersOf(DB, id)).toEqual(w1);
    await expect(runDraw(DB, id, "req_other_99")).rejects.toMatchObject({ code: "already_drawn" });
    const frozen = await DB.prepare("SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ? AND eligible IS NULL").bind(id).first<any>();
    expect(frozen.n).toBe(0);
    const d = await DB.prepare("SELECT status, eligible_count, unique_people FROM draws WHERE id = ?").bind(id).first<any>();
    expect(d).toMatchObject({ status: "drawn", eligible_count: 4, unique_people: 3 });
  });

  it("asks to change the count instead of silently adjusting it", async () => {
    const { id } = await readyDraw({ winners_count: 4 }); // only A, B, C are eligible people
    await expect(runDraw(DB, id, "req_toomany")).rejects.toMatchObject({ code: "not_enough", extra: { possible: 3 } });
    const d = await DB.prepare("SELECT status, winners_count FROM draws WHERE id = ?").bind(id).first<any>();
    expect(d).toMatchObject({ status: "draft", winners_count: 4 });
  });

  it("concurrent run requests: exactly one draw", async () => {
    const { id } = await readyDraw({ winners_count: 1 });
    const results = await Promise.allSettled([runDraw(DB, id, "req_p1_xxxx"), runDraw(DB, id, "req_p2_xxxx"), runDraw(DB, id, "req_p3_xxxx")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await winnersOf(DB, id)).toHaveLength(1);
  });

  it("replacing a winner keeps history, excludes the replaced person, respects repeat rules, and only once", async () => {
    const { id } = await readyDraw({ winners_count: 2 });
    await runDraw(DB, id, "req_rep_1");
    const [first] = await winnersOf(DB, id);
    await replaceWinner(DB, id, first.id, "لم يرد خلال 48 ساعة");
    const all = await winnersOf(DB, id);
    const old = all.find((w) => w.id === first.id)!;
    expect(old).toMatchObject({ status: "replaced", replaced_reason: "لم يرد خلال 48 ساعة" });
    const active = all.filter((w) => w.status === "active");
    expect(active).toHaveLength(2);
    expect(active.map((w) => w.author_id)).not.toContain(first.author_id);
    expect(new Set(active.map((w) => w.author_id)).size).toBe(2);
    expect(active.find((w) => w.position === first.position)).toBeTruthy();
    await expect(replaceWinner(DB, id, first.id, "مرة ثانية")).rejects.toMatchObject({ code: "already_replaced" });
    // A, B, C: two active + one replaced → nobody left
    const second = active[0];
    await expect(replaceWinner(DB, id, second.id, "سبب")).rejects.toMatchObject({ code: "no_substitute" });
  });

  it("can exclude people who already won an earlier draw of the same campaign", async () => {
    const cid = await seedCampaign({});
    const { id: d1 } = await readyDraw({ campaign: cid, winners_count: 2 });
    await runDraw(DB, d1, "req_prev_1");
    const firstWinners = new Set((await winnersOf(DB, d1)).map((w) => w.author_id));
    const { id: d2 } = await readyDraw({ campaign: cid, winners_count: 1, exclude_previous_winners: true });
    await runDraw(DB, d2, "req_prev_2");
    const [w] = await winnersOf(DB, d2);
    expect(firstWinners.has(w.author_id)).toBe(false);
  });
});

describe("one winner at a time", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
  });

  async function ready(winners: number, comments: CommentItem[]) {
    const cid = await seedCampaign({});
    const id = await newDraw(cid, { winners_count: winners });
    const meta = new MockMeta();
    meta.commentPages["reel_1"] = [comments];
    await fetchBatch(makeCtx(meta), id);
    return id;
  }

  it("the first pick on a big post (20,000 entries) is quick, and eligibility is frozen right", async () => {
    const cid = await seedCampaign({});
    const id = await newDraw(cid, { winners_count: 2 });
    // 18,000 comments by different people, 2,000 replies (replies are excluded by the settings)
    await DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
       INSERT INTO draw_entries (draw_id, comment_id, author_id, author_username, text, created_time, source)
       SELECT ?, 'c' || i, 'u' || i, 'user' || i, 'تم', i, CASE WHEN i > 18000 THEN 'reply' ELSE 'comment' END FROM n`,
    ).bind(id).run();
    await DB.prepare("UPDATE draws SET fetch_status = 'complete', fetched_count = 20000 WHERE id = ?").bind(id).run();
    const t0 = Date.now();
    const p1 = await pickNext(DB, id, "req_big_1");
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(p1).toMatchObject({ position: 1, replay: false });
    const counts = (await DB.prepare("SELECT eligible, exclude_reason AS r, COUNT(*) AS n FROM draw_entries WHERE draw_id = ? GROUP BY eligible, exclude_reason ORDER BY eligible").bind(id).all<any>()).results;
    expect(counts).toEqual([{ eligible: 0, r: "reply_excluded", n: 2000 }, { eligible: 1, r: null, n: 18000 }]);
    expect((await DB.prepare("SELECT eligible_count FROM draws WHERE id = ?").bind(id).first<any>()).eligible_count).toBe(18000);
    const w = await DB.prepare("SELECT e.source FROM draw_winners w JOIN draw_entries e ON e.id = w.entry_id WHERE w.id = ?").bind(p1.winner_id).first<any>();
    expect(w.source).toBe("comment");
    expect(await pickNext(DB, id, "req_big_2")).toMatchObject({ position: 2, done: true });
  });

  it("picks positions 1..N in order, locks settings on the first pick, a resend returns the same winner", async () => {
    const id = await ready(3, [cm("a", "A"), cm("b", "B"), cm("c", "C"), cm("d", "D"), cm("a2", "A")]);
    const p1 = await pickNext(DB, id, "req_step_1");
    expect(p1).toMatchObject({ position: 1, replay: false, done: false });
    let d = await DB.prepare("SELECT status, eligible_count FROM draws WHERE id = ?").bind(id).first<any>();
    expect(d).toMatchObject({ status: "drawing", eligible_count: 5 });
    expect(await pickNext(DB, id, "req_step_1")).toMatchObject({ winner_id: p1.winner_id, replay: true });
    const p2 = await pickNext(DB, id, "req_step_2");
    const p3 = await pickNext(DB, id, "req_step_3");
    expect([p2.position, p3.position]).toEqual([2, 3]);
    expect(p3.done).toBe(true);
    d = await DB.prepare("SELECT status, drawn_at FROM draws WHERE id = ?").bind(id).first<any>();
    expect(d.status).toBe("drawn");
    expect(d.drawn_at).toBeTruthy();
    const w = await winnersOf(DB, id);
    expect(new Set(w.map((x) => x.author_id)).size).toBe(3); // one chance per person → three different people
    await expect(pickNext(DB, id, "req_step_4")).rejects.toMatchObject({ code: "already_drawn" });
    expect(ordinal(2)).toBe("الثاني");
  });

  it("concurrent clicks never create two winners for one position", async () => {
    const id = await ready(2, [cm("a", "A"), cm("b", "B"), cm("c", "C")]);
    await pickNext(DB, id, "req_first_1");
    const r = await Promise.allSettled([pickNext(DB, id, "req_race_a1"), pickNext(DB, id, "req_race_b2"), pickNext(DB, id, "req_race_c3")]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const active = (await winnersOf(DB, id)).filter((w) => w.status === "active");
    expect(active.map((w) => w.position).sort()).toEqual([1, 2]);
    expect(new Set(active.map((w) => w.author_id)).size).toBe(2);
  });

  it("the first pick is refused on incomplete data or when the count is impossible, without changing settings", async () => {
    const id = await ready(5, [cm("a", "A"), cm("b", "B")]);
    await expect(pickNext(DB, id, "req_impossible")).rejects.toMatchObject({ code: "not_enough", extra: { possible: 2 } });
    const d = await DB.prepare("SELECT status, winners_count FROM draws WHERE id = ?").bind(id).first<any>();
    expect(d).toMatchObject({ status: "draft", winners_count: 5 });
  });

  it("a winner can be replaced while the remaining positions are still being picked", async () => {
    const id = await ready(2, [cm("a", "A"), cm("b", "B"), cm("c", "C")]);
    const p1 = await pickNext(DB, id, "req_rp_1");
    await replaceWinner(DB, id, p1.winner_id, "حساب وهمي");
    const p2 = await pickNext(DB, id, "req_rp_2");
    expect(p2.position).toBe(2);
    const active = (await winnersOf(DB, id)).filter((w) => w.status === "active");
    expect(active).toHaveLength(2);
    expect(new Set(active.map((w) => w.author_id)).size).toBe(2);
  });
});

describe("draw API", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
  });

  it("«قرعة جديدة» asks only for the post: filed under the automation that uses it, else a hidden holder", async () => {
    await call("/api/auth/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }) });
    const lr = await call("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "a-very-strong-password", client: "app" }) });
    const H = { Authorization: `Bearer ${((await lr.json()) as any).token}`, "Content-Type": "application/json" };
    const other = await seedCampaign({ name: "ثانية", type: "story_reply", match_all: true, keywords: [] });
    const cid = await seedCampaign({ name: "أتمتة الستوري", type: "story_reply", match_all: true, keywords: [] });
    await DB.prepare("INSERT INTO campaign_media (campaign_id, media_id) VALUES (?, 'story_X')").bind(cid).run();
    const meta = new MockMeta();
    for (const sid of ["story_X", "story_Y"]) await deliver(messagePayload({ from: `p_${sid}`, text: "مشاركة", storyReply: { id: sid } }), meta);
    const make = async (media: string) => ((await (await call("/api/draws", { method: "POST", headers: H, body: JSON.stringify({ name: "قرعة", source_type: "story", media_id: media, winners_count: 1 }) })).json()) as any).id as number;
    const a = await make("story_X");
    const b = await make("story_Y");
    const camp = async (id: number) => (await DB.prepare("SELECT c.id, c.name, c.deleted_at FROM draws d JOIN campaigns c ON c.id = d.campaign_id WHERE d.id = ?").bind(id).first<any>());
    expect((await camp(a)).id).toBe(cid); // the automation that uses the post
    expect((await camp(b)).name).toBe("__instagram_draws__"); // no automation: the hidden holder
    expect((await camp(b)).id).not.toBe(other);
    const list = (await (await call("/api/draws", { headers: H })).json()) as any[];
    expect(list.find((x) => x.id === b).campaign_name).toBeNull();
    expect(list.find((x) => x.id === a).campaign_name).toBe("أتمتة الستوري");
    expect(((await (await call(`/api/draws/${b}`, { headers: H })).json()) as any).campaign).toBeNull();
    // the holder is no automation in the list
    expect(((await (await call("/api/campaigns", { headers: H })).json()) as any[]).map((x) => x.name)).not.toContain("__instagram_draws__");
  });

  it("«استبعاد من فاز سابقًا» is by post: a winner on the same post is out, on another post they can win", async () => {
    const cid = await seedCampaign({});
    const meta = new MockMeta();
    meta.commentPages["reel_1"] = [[cm("c1", "A"), cm("c2", "B")]];
    meta.commentPages["reel_2"] = [[cm("d1", "A")]];
    const first = await newDraw(cid, { media_id: "reel_1" });
    await fetchBatch(makeCtx(meta), first);
    await DB.prepare("UPDATE draw_entries SET author_id = 'uA' WHERE comment_id IN ('c1', 'd1')").run();
    const w = await pickNext(DB, first, "req_prev_1", Date.now(), () => 0); // the first eligible entry
    const won = await DB.prepare("SELECT identity_key FROM draw_winners WHERE id = ?").bind(w.winner_id).first<any>();
    // same post again, excluding previous winners: the winner is out
    const again = await newDraw(cid, { media_id: "reel_1", exclude_previous_winners: true });
    await fetchBatch(makeCtx(meta), again);
    await DB.prepare("UPDATE draw_entries SET author_id = 'uA' WHERE draw_id = ? AND comment_id = 'c1'").bind(again).run();
    expect(won.identity_key).toBe("id:uA");
    const rows = (await DB.prepare("SELECT author_id, author_username FROM draw_entries WHERE draw_id = ?").bind(again).all<any>()).results;
    const r2 = await pickNext(DB, again, "req_prev_2");
    const reasons = (await DB.prepare("SELECT exclude_reason FROM draw_entries WHERE draw_id = ? AND eligible = 0").bind(again).all<any>()).results.map((x: any) => x.exclude_reason);
    expect(reasons).toEqual(["previous_winner"]);
    expect(r2.position).toBe(1);
    expect(rows.length).toBe(2);
    expect(won.identity_key).toBeTruthy();
    // another post (same automation): nobody is excluded for winning elsewhere
    const other = await newDraw(cid, { media_id: "reel_2", exclude_previous_winners: true });
    await fetchBatch(makeCtx(meta), other);
    await DB.prepare("UPDATE draw_entries SET author_id = 'uA' WHERE draw_id = ?").bind(other).run();
    await pickNext(DB, other, "req_prev_3");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM draw_entries WHERE draw_id = ? AND eligible = 0").bind(other).first<any>()).n).toBe(0);
  });

  it("the entries come page by page from the server, with filter and search; the eligibility follows the settings", async () => {
    await call("/api/auth/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }) });
    const lr = await call("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "a-very-strong-password", client: "app" }) });
    const H = { Authorization: `Bearer ${((await lr.json()) as any).token}`, "Content-Type": "application/json" };
    const cid = await seedCampaign({});
    const id = await newDraw(cid, { winners_count: 1 });
    // 120 comments by 60 people; every 3rd one is a reply (excluded by default)
    await DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 120)
       INSERT INTO draw_entries (draw_id, comment_id, author_id, author_username, text, created_time, source)
       SELECT ?, 'c' || i, 'u' || (i % 60), 'user' || (i % 60), 'تعليق ' || i, 1000 + i, CASE WHEN i % 3 = 0 THEN 'reply' ELSE 'comment' END FROM n`,
    ).bind(id).run();
    await DB.prepare("UPDATE draws SET fetch_status = 'complete', fetched_count = 120 WHERE id = ?").bind(id).run();

    const g = (await (await call(`/api/draws/${id}`, { headers: H })).json()) as any;
    expect(g.preview).toMatchObject({ preparing: false, total: 120, eligible_count: 80, reasons: { reply_excluded: 40 } });
    expect(g.preview.entries).toBeUndefined(); // no longer sent all at once
    expect(g.preview.names.length).toBeGreaterThan(0);

    const p1 = (await (await call(`/api/draws/${id}/entries`, { headers: H })).json()) as any;
    expect(p1.items).toHaveLength(50);
    expect(p1.count).toBe(120);
    expect(p1.items[0]).toMatchObject({ comment_id: "c1", eligible: true });
    const p2 = (await (await call(`/api/draws/${id}/entries?after=${encodeURIComponent(p1.next)}`, { headers: H })).json()) as any;
    const p3 = (await (await call(`/api/draws/${id}/entries?after=${encodeURIComponent(p2.next)}`, { headers: H })).json()) as any;
    expect(p3.next).toBeNull();
    const all = [...p1.items, ...p2.items, ...p3.items].map((e: any) => e.comment_id);
    expect(new Set(all).size).toBe(120); // every entry once, in order
    expect(all.slice(0, 3)).toEqual(["c1", "c2", "c3"]);

    const ex = (await (await call(`/api/draws/${id}/entries?filter=excluded`, { headers: H })).json()) as any;
    expect(ex.count).toBe(40);
    expect(ex.items.every((e: any) => !e.eligible && e.reason === "reply_excluded")).toBe(true);
    const found = (await (await call(`/api/draws/${id}/entries?q=${encodeURIComponent("@USER7")}`, { headers: H })).json()) as any;
    expect(found.items.map((e: any) => e.author_username).every((u: string) => u.startsWith("user7"))).toBe(true);
    const byText = (await (await call(`/api/draws/${id}/entries?q=${encodeURIComponent("تعليق 119")}`, { headers: H })).json()) as any;
    expect(byText.items.map((e: any) => e.comment_id)).toEqual(["c119"]);

    // A changed setting works the eligibility out again (replies now count).
    const d0 = (await DB.prepare("SELECT * FROM draws WHERE id = ?").bind(id).first<any>())!;
    await call(`/api/draws/${id}`, { method: "PUT", headers: H, body: JSON.stringify({ name: d0.name, source_type: "media", media_id: d0.media_id, winners_count: 1, include_replies: true }) });
    const g2 = (await (await call(`/api/draws/${id}`, { headers: H })).json()) as any;
    expect(g2.preview).toMatchObject({ total: 120, eligible_count: 120, unique_people: 60, reasons: {} });
    const pr = (await (await call(`/api/draws/${id}/prepare`, { method: "POST", headers: H, body: "{}" })).json()) as any;
    expect(pr).toEqual({ done: true, processed: 120, total: 120 });
  });

  it("story draw end to end through the API (create, fetch, preview, run, replace, list)", async () => {
    await call("/api/auth/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }) });
    const lr = await call("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "a-very-strong-password", client: "app" }) });
    const H = { Authorization: `Bearer ${((await lr.json()) as any).token}`, "Content-Type": "application/json" };
    const cid = await seedCampaign({ type: "story_reply", match_all: true, keywords: [] });
    const meta = new MockMeta();
    for (const u of ["p1", "p2", "p3"]) await deliver(messagePayload({ from: u, text: "مشاركة", storyReply: { id: "story_X" } }), meta);

    const bad = await call(`/api/campaigns/${cid}/draws`, { method: "POST", headers: H, body: JSON.stringify({ name: "س", source_type: "story", media_id: "unknown_story", winners_count: 1 }) });
    expect(bad.status).toBe(404);
    const cr = await call(`/api/campaigns/${cid}/draws`, { method: "POST", headers: H, body: JSON.stringify({ name: "سحب الستوري", source_type: "story", media_id: "story_X", winners_count: 2 }) });
    expect(cr.status).toBe(200);
    const { id } = (await cr.json()) as any;
    const early = await call(`/api/draws/${id}/run`, { method: "POST", headers: H, body: JSON.stringify({ request_id: "req_early_01" }) });
    expect(early.status).toBe(409);
    const f = (await (await call(`/api/draws/${id}/fetch`, { method: "POST", headers: H, body: "{}" })).json()) as any;
    expect(f).toMatchObject({ fetch_status: "complete", fetched_count: 3 });
    const g = (await (await call(`/api/draws/${id}`, { headers: H })).json()) as any;
    expect(g.preview).toMatchObject({ total: 3, eligible_count: 3, unique_people: 3, max_winners: 3 });
    const r = (await (await call(`/api/draws/${id}/run`, { method: "POST", headers: H, body: JSON.stringify({ request_id: "req_run_0001" }) })).json()) as any;
    expect(r.winners).toHaveLength(2);
    const again = (await (await call(`/api/draws/${id}/run`, { method: "POST", headers: H, body: JSON.stringify({ request_id: "req_run_0001" }) })).json()) as any;
    expect(again.replay).toBe(true);
    const rep = await call(`/api/draws/${id}/winners/${r.winners[0].id}/replace`, { method: "POST", headers: H, body: JSON.stringify({ reason: "تواصل ولم يرد" }) });
    expect(rep.status).toBe(200);
    const edit = await call(`/api/draws/${id}`, { method: "PUT", headers: H, body: JSON.stringify({ name: "x", source_type: "story", media_id: "story_X", winners_count: 1 }) });
    expect(edit.status).toBe(409); // settings frozen after the draw
    const list = (await (await call(`/api/campaigns/${cid}/draws`, { headers: H })).json()) as any[];
    expect(list[0]).toMatchObject({ id, status: "drawn", active_winners: 2 });
  });
});
