// How the queue holds up with many customers: one post goes viral while the others get ordinary comments.
// Made-up customers and a pretend Instagram (300 ms an answer); nothing leaves the machine. Run with `npm run test:scale`.
import { afterAll, beforeEach, expect, it } from "vitest";
import { DB, makeCtx, MockMeta, resetDb, TEST_ENV } from "./helpers";
import { arrive, comment, seedMany } from "./many";
import { runQueue } from "../src/worker/engine/executor";
import { fullRun } from "../src/worker/lib/turns";
import { accountsOf } from "../src/worker/services/webhook";
import { runQueueOnly } from "../src/worker/index";

const CUSTOMERS = 300;
const VIRAL = 400;
const lines: string[] = [];
const say = (s: string) => lines.push(`[scale] ${s}`);
afterAll(() => console.log("\n" + lines.join("\n")));
beforeEach(resetDb);

function pretend() {
  const meta = new MockMeta();
  const sent: Array<{ id: string; at: number }> = [];
  const send = meta.sendPrivateReply.bind(meta);
  meta.sendPrivateReply = async (tok, ig, cid, msg) => {
    await new Promise((r) => setTimeout(r, 300));
    sent.push({ id: cid, at: Date.now() });
    return send(tok, ig, cid, msg);
  };
  return { sent, context: ((env: any) => ({ ...makeCtx(meta), db: env.DB })) as any };
}

it("everything waiting in the queue (no notifications coming in): the every-minute runs alone", async () => {
  await seedMany(CUSTOMERS);
  const t = Date.now();
  await arrive(Array.from({ length: VIRAL }, (_, i) => comment(2, i)), t - 60_000);
  await arrive(Array.from({ length: CUSTOMERS - 1 }, (_, i) => comment(i + 3, 0)), t - 1000);
  const { sent, context } = pretend();
  const others = () => sent.filter((s) => !s.id.startsWith("c2_")).length;
  let runs = 0, jobs = 0, most = 0;
  while (others() < CUSTOMERS - 1 && runs < 40) {
    const r = await runQueueOnly(TEST_ENV, { context });
    runs++, (jobs += r.processed), (most = Math.max(most, r.queries));
  }
  say(`backlog: all ${CUSTOMERS - 1} ordinary customers answered after ${runs} runs (2 a minute → ~${Math.ceil(runs / 2)} min), ${Math.round(jobs / runs)} steps a run, at most ${most} queries a run`);
  expect(others()).toBe(CUSTOMERS - 1);
  expect(most).toBeLessThan(1000);
  expect(new Set(sent.map((s) => s.id)).size).toBe(sent.length);
}, 200_000);

it("comments arriving with their notifications, 20 at the same time", async () => {
  await seedMany(CUSTOMERS);
  const { sent, context } = pretend();
  // the viral post and the others, mixed: all arrive as fast as they can be taken in
  const all = [...Array.from({ length: VIRAL }, (_, i) => comment(2, i)), ...Array.from({ length: CUSTOMERS - 1 }, (_, i) => comment(i + 3, 0))].map((e, i) => ({ e, k: (i * 7919) % 699 })).sort((a, b) => a.k - b.k);
  const came = new Map<string, number>();
  let most = 0, i = 0;
  const t0 = Date.now();
  const one = async () => {
    for (let x = all[i++]; x; x = all[i++]) {
      came.set(x.e.commentId!, Date.now());
      await arrive([x.e]);
      const run = fullRun(TEST_ENV, context) as any;
      await runQueue(run.ctx, { prefer: await accountsOf(DB, [x.e]), maxJobs: 30, lanes: 2, includeDemo: false, deadlineMs: 25_000, budget: run.budget });
      most = Math.max(most, run.queries());
    }
  };
  await Promise.all(Array.from({ length: 20 }, one));
  const wait = (f: (id: string) => boolean) => sent.filter((s) => f(s.id)).map((s) => (s.at - came.get(s.id)!) / 1000).sort((a, b) => a - b);
  const others = wait((id) => !id.startsWith("c2_")), viral = wait((id) => id.startsWith("c2_"));
  const at = (a: number[], p: number) => a[Math.floor((a.length - 1) * p)].toFixed(1);
  say(`live: ${sent.length} answers in ${((Date.now() - t0) / 1000).toFixed(0)} s; ordinary customers waited ${at(others, 0.5)} s (half), ${at(others, 0.95)} s (95%), ${at(others, 1)} s (longest); the viral post ${at(viral, 0.5)} s / ${at(viral, 1)} s; at most ${most} queries a run`);
  expect(sent.length).toBe(VIRAL + CUSTOMERS - 1);
  expect(new Set(sent.map((s) => s.id)).size).toBe(sent.length);
  expect(most).toBeLessThan(1000);
}, 200_000);
