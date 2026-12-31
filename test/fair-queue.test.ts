import { cachedRead } from "../src/worker/lib/readcache";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, makeCtx, MockMeta, resetDb, TEST_ENV } from "./helpers";
import { arrive, comment, seedMany } from "./many";
import { runQueue } from "../src/worker/engine/executor";
import { claimTurn, dueTurns } from "../src/worker/engine/jobs";
import { countedDb, hourTurn, pickTurn } from "../src/worker/lib/turns";
import { autoRecover } from "../src/worker/services/recover";
import { setSetting } from "../src/worker/lib/db";
import worker, { runQueueOnly } from "../src/worker/index";
import { ALERT_CRONS, DAILY_CRON, QUEUE_CRONS } from "../src/worker/lib/turns";
import { DEFAULT_NOTIFY, runNotifications } from "../src/worker/services/notify";
import { systemIssues } from "../src/worker/services/watch";

const answered = (m: MockMeta) => m.calls.filter((c) => c.kind === "private_reply").map((c) => c.target);

describe("many customers at once", () => {
  beforeEach(resetDb);

  it("one customer's busy post does not hold up the others: they are served in turn", async () => {
    await seedMany(4);
    const t = Date.now();
    await arrive(Array.from({ length: 60 }, (_, i) => comment(2, i)), t - 5000);
    await arrive([comment(3, 0), comment(4, 0), comment(5, 0)], t);
    const meta = new MockMeta();
    await runQueue(makeCtx(meta), { maxJobs: 24, includeDemo: false });
    const got = answered(meta);
    for (const c of ["c3_0", "c4_0", "c5_0"]) expect(got).toContain(c);
    // and the busy one moves on too
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM action_jobs WHERE kind = 'process_event' AND status = 'accepted'").first<any>()).n).toBeGreaterThan(10);
  });

  it("within one account the order of arrival stays, also with several lanes; nothing is sent twice or by another account", async () => {
    await seedMany(3);
    await arrive([2, 3, 4].flatMap((c) => Array.from({ length: 8 }, (_, i) => comment(c, i))));
    const meta = new MockMeta();
    const via: string[] = [];
    const send = meta.sendPrivateReply.bind(meta);
    meta.sendPrivateReply = async (tok, ig, cid, msg) => (via.push(`${ig}>${cid}`), await new Promise((r) => setTimeout(r, 5)), send(tok, ig, cid, msg));
    await Promise.all([runQueue(makeCtx(meta), { lanes: 4, maxJobs: 400, includeDemo: false }), runQueue(makeCtx(meta), { lanes: 4, maxJobs: 400, includeDemo: false })]);
    expect(via).toHaveLength(24);
    expect(new Set(via).size).toBe(24);
    expect(via.every((v) => v.startsWith(`ig${v.split(">c")[1].split("_")[0]}>`))).toBe(true);
    const ev = (await DB.prepare("SELECT dedup_key FROM webhook_events WHERE account_ig_id = 'ig2' ORDER BY id").all<any>()).results.length;
    expect(ev).toBe(8);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM action_jobs WHERE status IN ('pending','processing')").first<any>()).n).toBe(0);
  });

  it("one lane keeps one account's comments in order", async () => {
    await seedMany(1);
    await arrive(Array.from({ length: 6 }, (_, i) => comment(2, i)));
    const meta = new MockMeta();
    await runQueue(makeCtx(meta), { lanes: 4, maxJobs: 100, includeDemo: false });
    expect(answered(meta)).toEqual(Array.from({ length: 6 }, (_, i) => `c2_${i}`));
  });

  it("a webhook answers its own account first", async () => {
    const { account } = await seedMany(3);
    await arrive([comment(2, 0), comment(2, 1), comment(3, 0)], Date.now() - 5000);
    await arrive([comment(4, 0)]);
    const meta = new MockMeta();
    await runQueue(makeCtx(meta), { prefer: [account.get(4)!], maxJobs: 3, includeDemo: false });
    expect(answered(meta)[0]).toBe("c4_0");
  });

  it("«too many» from Instagram rests that account only, then it goes on; the others are not touched", async () => {
    const { account } = await seedMany(2);
    await arrive([...Array.from({ length: 5 }, (_, i) => comment(2, i)), comment(3, 0)]);
    const meta = new MockMeta();
    let blocked = true;
    const send = meta.sendPrivateReply.bind(meta);
    let tries = 0;
    meta.sendPrivateReply = async (tok, ig, cid, msg) => {
      if (ig === "ig2" && blocked) return tries++, { ok: false as const, error: { kind: "rate_limited" as const, httpStatus: 429, code: 4, message: "rate" } };
      return send(tok, ig, cid, msg);
    };
    const clock = { t: Date.now() };
    await runQueue(makeCtx(meta, clock), { maxJobs: 100, includeDemo: false });
    expect(tries).toBe(1); // asked once, not once per message
    expect(answered(meta)).toEqual(["c3_0"]);
    expect(await dueTurns(DB, clock.t, 0)).toEqual([]);
    expect(await claimTurn(DB, "x", clock.t, 1000, account.get(2)!, 0)).toBeNull();
    blocked = false;
    clock.t += 10 * 60_000;
    await runQueue(makeCtx(meta, clock), { maxJobs: 100, includeDemo: false });
    expect(answered(meta)).toHaveLength(6);
  });

  it("the hourly round reaches everyone when more customers share a minute than fit", async () => {
    const ids = [1, 2, 3, 4, 5, 6, 7];
    expect(pickTurn(ids, 10, 3)).toEqual(ids);
    const seen = new Set<number>();
    for (let h = 0; h < 4; h++) for (const x of pickTurn(ids, 2, hourTurn(Date.now()) + h)) seen.add(x);
    expect(seen.size).toBe(7);

    await seedMany(242); // 62, 122, 182 and 242 share a minute
    const clock = { t: Date.now() };
    for (let h = 0; h < 3; h++) {
      await autoRecover(TEST_ENV, makeCtx(new MockMeta(), clock), (62 + 6) % 60, 2);
      clock.t += 3_600_000;
    }
    const done = (await DB.prepare("SELECT key FROM app_settings WHERE key LIKE '%:recover_last'").all<any>()).results.map((r) => r.key);
    for (const t of [2, 62, 122, 182, 242]) expect(done).toContain(`t${t}:recover_last`);
  });

  it("a queue run counts its queries, stops at its place limit and only runs on the paid plan", async () => {
    await seedMany(2);
    await arrive([comment(2, 0), comment(3, 0)]);
    const meta = new MockMeta();
    const context = ((env: any) => ({ ...makeCtx(meta), db: env.DB })) as any;
    const ec = { waitUntil: () => undefined } as any;
    await worker.scheduled({ cron: QUEUE_CRONS[0], scheduledTime: Date.now() } as any, TEST_ENV, ec);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM action_jobs WHERE status = 'pending'").first<any>()).n).toBe(2);
    await setSetting(DB, 1, "cf_subscription", { paid: true, start: null, end: null, checked_at: Date.now() });
    const r = await runQueueOnly(TEST_ENV, { context });
    expect(answered(meta).sort()).toEqual(["c2_0", "c3_0"]);
    expect(r.queries).toBeGreaterThan(5);
    const c = countedDb(DB);
    await c.db.batch([c.db.prepare("SELECT 1"), c.db.prepare("SELECT 2")]);
    expect(c.used()).toBe(1); // a batch is one query
    await DB.prepare("DELETE FROM app_settings WHERE key = 'cf_subscription'").run();
  });

  it("the crons of each group cover every minute the promised number of times", () => {
    const hits = (list: string[], m: number) => list.filter((c) => { const [r, s] = c.split(" ")[0].split("/"); const from = r === "*" ? 0 : Number(r.split("-")[0]); return m >= from && (m - from) % Number(s) === 0; }).length;
    for (let m = 0; m < 60; m++) {
      expect(hits(QUEUE_CRONS, m)).toBe(2);
      expect(hits(ALERT_CRONS, m)).toBe(1);
    }
  });

  it("notifications: everyone who set them up gets a turn within five minutes, the others are not looked at", async () => {
    await seedMany(7);
    const now = Math.floor(Date.now() / 300_000) * 300_000;
    const on = { ...DEFAULT_NOTIFY, enabled: true, chat_id: "1", timezone: "UTC", report_hour: new Date(now).getUTCHours() };
    for (const t of [1, 2, 3, 4, 5, 6, 7]) await setSetting(DB, t, "notify", on);
    for (const t of [1, 2, 3, 4, 5, 6, 7, 8]) await setSetting(DB, t, "timezone", "UTC");
    for (let m = 0; m < 5; m++) await runNotifications(TEST_ENV, now + m * 60_000);
    const got = (await DB.prepare("SELECT key FROM app_settings WHERE key LIKE '%notify_last_report_date'").all<any>()).results.map((r) => r.key).sort();
    expect(got).toEqual(["notify_last_report_date", ...[2, 3, 4, 5, 6, 7].map((t) => `t${t}:notify_last_report_date`)]);
    await DB.prepare("DELETE FROM app_settings WHERE key IN ('notify', 'notify_last_report_date')").run();
  });

  it("the crons in the code are the ones in the configuration", async () => {
    // @ts-expect-error -- read as text
    const conf = (await import("../wrangler.jsonc?raw")).default as string;
    for (const c of [...QUEUE_CRONS, ...ALERT_CRONS, DAILY_CRON, "* * * * *"]) expect(conf).toContain(`"${c}"`);
  });

  it("tells the owner when messages wait too long, not for an account that is resting", async () => {
    const { account } = await seedMany(1);
    const now = Date.now();
    await arrive(Array.from({ length: 25 }, (_, i) => comment(2, i)), now - 20 * 60_000);
    expect((await systemIssues(DB, now)).map((i) => i.key)).toContain("late");
    await DB.prepare("UPDATE instagram_accounts SET send_hold_until = ? WHERE id = ?").bind(now + 60_000, account.get(2)!).run();
    expect((await systemIssues(DB, now)).map((i) => i.key)).not.toContain("late");
  });
});

describe("figures kept for a while", () => {
  beforeEach(resetDb);
  it("a costly count is kept for its time and per customer; a small one is always counted again", async () => {
    await DB.prepare("DELETE FROM read_cache").run();
    let n = 0;
    const get = (key: string, keep: boolean, now: number) => cachedRead(DB, key, 1000, async () => ++n, () => keep, now);
    expect(await get("t2:x", true, 10_000)).toBe(1);
    expect(await get("t2:x", true, 10_500)).toBe(1);
    expect(await get("t3:x", true, 10_500)).toBe(2);
    expect(await get("t2:x", true, 11_500)).toBe(3);
    expect(await get("t4:x", false, 10_000)).toBe(4);
    expect(await get("t4:x", false, 10_001)).toBe(5);
    await DB.prepare("DELETE FROM read_cache").run();
  });

  it("looks a person up by the person, not through everyone the automation ever answered", async () => {
    const plan = (await DB.prepare("EXPLAIN QUERY PLAN SELECT COUNT(*) AS n FROM conversation_flows WHERE +campaign_id = ? AND participant_id = ? AND state = 'content_sent' AND created_at >= ?").bind(1, 1, 1).all<any>()).results.map((r) => r.detail).join();
    expect(plan).toContain("flows_participant");
  });
});
