import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { commentPayload, DB, deliver, drain, flowsOf, IG_ID, makeCtx, messagePayload, MockMeta, resetDb, seedAccount, seedCampaign, setCtxExtra } from "./helpers";
import { lammaStatus, withCode } from "../src/shared/lamma";
import { campaignInputSchema } from "../src/shared/schemas";
import { lammaCodesShort, runLammas, startLamma } from "../src/worker/engine/lamma";
import { stopCampaignWork } from "../src/worker/services/undo";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request | string, init?: RequestInit) => Promise<Response> };
const DAY = 86_400_000;
const POST = "media_lamma_1";
let meta: MockMeta;
let clock: { t: number };
let notices: string[];

beforeEach(async () => {
  await resetDb();
  await seedAccount();
  notices = [];
  setCtxExtra({ publicBaseUrl: BASE, notify: async (_t, _k, text) => void notices.push(text) });
  meta = new MockMeta();
  clock = { t: Date.now() };
});

async function lamma(o: Record<string, unknown> = {}) {
  const id = await seedCampaign({ match_all: true, keywords: [], scope: "selected", media_ids: [POST], final_text: "اكتملت اللمّة 🎉", final_url: "https://store.example.com/p" });
  const f = { lamma: 1, lamma_target: 3, lamma_days: 3, lamma_price_now: 150, lamma_price: 99, store_coupon: "LAMMA99", ...o };
  await DB.prepare(`UPDATE campaigns SET ${Object.keys(f).map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...Object.values(f), id).run();
  await startLamma(DB, id, clock.t);
  return id;
}
const join = async (n: number, text = "معكم") => {
  clock.t += 1000;
  await deliver(commentPayload({ text, from: `p${n}`, username: `u${n}`, mediaId: POST, time: clock.t }), meta, clock);
};
const tick = async (ms = 0) => {
  clock.t += ms;
  await runLammas(makeCtx(meta, clock));
  await drain(meta, clock);
};
const dms = () => meta.sends().filter((s) => s.kind === "private_reply");
const publics = () => meta.sends().filter((s) => s.kind === "public_reply");
const row = (id: number) => DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<any>();

describe("«لمّة»", () => {
  it("sends nothing until the number is reached, then the code to everyone once, each person counted once", async () => {
    const id = await lamma();
    await join(1);
    await join(1);
    await join(2);
    await join(1, "تحمست");
    expect(meta.sends()).toHaveLength(0);
    expect((await row(id)).lamma_completed_at).toBeNull();
    await join(3);
    expect(dms()).toHaveLength(3);
    expect(dms()[0].msg!.linkButton!.title).toBe("اطلب الحين");
    expect(dms()[0].msg!.linkButton!.text).toBe("اكتملت اللمّة 🎉\nكود الخصم: LAMMA99");
    expect(notices.filter((n) => n.includes("اكتملت لمّة"))).toHaveLength(1);
    expect(notices).toHaveLength(1);
    // late: at once; someone who has it: nothing more
    await join(4);
    expect(dms()).toHaveLength(4);
    await join(2);
    await tick(DAY);
    expect(dms()).toHaveLength(4);
    // time over: closed, and a new comment gets nothing
    await tick(3 * DAY);
    expect(await row(id)).toMatchObject({ status: "paused" });
    expect(lammaStatus(await row(id), clock.t)).toBe("done");
    await join(5);
    expect(dms()).toHaveLength(4);
  });

  it("time over without the number: nothing is sent, or the smaller discount", async () => {
    const id = await lamma();
    await join(1);
    await tick(3 * DAY);
    expect(meta.sends()).toHaveLength(0);
    expect((await flowsOf("p1"))[0]).toMatchObject({ state: "expired", state_reason: "lamma_not_reached" });
    expect(lammaStatus(await row(id), clock.t)).toBe("missed");
    expect(notices.join()).toContain("1 من 3");

    // turned on again: a new round, counted from zero
    await DB.prepare("UPDATE campaigns SET status = 'active', activated_at = ?, lamma_fallback = 1, lamma_fallback_text = 'ما اكتمل', lamma_fallback_code = 'SMALL5' WHERE id = ?").bind(clock.t, id).run();
    await startLamma(DB, id, clock.t);
    await join(1);
    await join(2);
    expect(meta.sends()).toHaveLength(0);
    await tick(3 * DAY);
    expect(dms().map((d) => d.msg!.linkButton!.text)).toEqual(["ما اكتمل\nكود الخصم: SMALL5", "ما اكتمل\nكود الخصم: SMALL5"]);
    await tick(60_000);
    expect((await row(id)).status).toBe("paused");
  });

  it("several codes: one person each, never again in a later round", async () => {
    const codes = ["A1", "B2", "C3"];
    const id = await lamma({ lamma_target: 4, lamma_fallback: 1, lamma_fallback_text: "ما اكتمل", lamma_fallback_code: "A1", lamma_fallback_codes: JSON.stringify(codes) });
    await join(1);
    await join(2);
    clock.t += 3 * DAY;
    // two runs at the same time
    await Promise.all([runLammas(makeCtx(meta, clock)), runLammas(makeCtx(meta, clock))]);
    await drain(meta, clock);
    expect(dms().map((d) => d.msg!.linkButton!.text).sort()).toEqual(["ما اكتمل\nكود الخصم: A1", "ما اكتمل\nكود الخصم: B2"]);
    await tick(60_000);
    const over = await row(id);
    expect(over).toMatchObject({ status: "paused", lamma_fallback_used: '["A1","B2"]' });
    expect(publics()).toHaveLength(0);
    expect(lammaCodesShort(over)).toBe(2); // 3 needed, only C3 is left
    expect(lammaCodesShort({ ...over, lamma_fallback_codes: null })).toBe(0);

    await DB.prepare("DELETE FROM conversation_flows").run(); // old conversations cleaned
    await DB.prepare("UPDATE campaigns SET status = 'active', activated_at = ? WHERE id = ?").bind(clock.t, id).run();
    await startLamma(DB, id, clock.t);
    await join(5);
    await join(6);
    await tick(3 * DAY);
    expect(dms().slice(2).map((d) => d.msg!.linkButton!.text)).toEqual(["ما اكتمل\nكود الخصم: C3"]);
    expect((await flowsOf("p6"))[0]).toMatchObject({ state: "expired", state_reason: "lamma_no_code" });
  });

  it("completed: a public reply under each comment after its message, also under one that has «وصلنا كم»", async () => {
    const id = await lamma({ lamma_target: 3, lamma_public: 1, lamma_done_public: 1 });
    for (let i = 1; i <= 2; i++) await join(i);
    expect(publics()).toHaveLength(2);
    await join(3);
    expect(dms()).toHaveLength(3);
    expect(publics().slice(2).map((p) => p.text)).toEqual(Array(3).fill("اكتملت اللمّة 🎉 شيّك على الخاص"));
    await DB.prepare("UPDATE campaigns SET lamma_done_public_text = 'مبروك عليكم 🎉' WHERE id = ?").bind(id).run();
    await join(4); // after it completed, before its time ends
    expect(publics().at(-1)!.text).toBe("مبروك عليكم 🎉");
    expect(publics()).toHaveLength(6);
  });

  it("completed in the last minute: it closes only after the public replies went out", async () => {
    const id = await lamma({ lamma_target: 2, lamma_done_public: 1 });
    await join(1);
    clock.t += 3 * DAY - 3000;
    await join(2);
    await tick(5000);
    await tick(60_000);
    expect(publics()).toHaveLength(2);
    expect((await row(id)).status).toBe("paused");
  });

  it("a comment before the end is still answered on the last day (inside Instagram's 7 days)", async () => {
    await lamma({ lamma_days: 6, lamma_target: 2 });
    await join(1);
    clock.t += 6 * DAY - 60_000;
    await join(2);
    expect(dms()).toHaveLength(2);
  });

  it("a pause keeps everyone's place, also while the codes are going out", async () => {
    const id = await lamma({ lamma_target: 2 });
    await join(1);
    const pause = async () => {
      await DB.prepare("UPDATE campaigns SET status = 'paused' WHERE id = ?").bind(id).run();
      await stopCampaignWork(DB, id, clock.t, "campaign_paused");
    };
    const resume = async () => {
      await DB.prepare("UPDATE campaigns SET status = 'active', activated_at = ? WHERE id = ?").bind(clock.t, id).run();
      await startLamma(DB, id, clock.t);
    };
    await pause();
    const ends = (await row(id)).lamma_ends_at;
    clock.t += 3_600_000;
    await resume();
    expect((await row(id)).lamma_ends_at).toBe(ends);
    // completes, but the messages are still queued when it is paused
    await DB.prepare("UPDATE campaigns SET lamma_target = 1 WHERE id = ?").bind(id).run();
    const { settleLamma } = await import("../src/worker/engine/lamma");
    await settleLamma(makeCtx(meta, clock), id);
    expect((await flowsOf("p1"))[0].state).toBe("delivering");
    await pause();
    await tick();
    expect(meta.sends()).toHaveLength(0);
    clock.t += 1000;
    await resume();
    await tick();
    expect(dms()).toHaveLength(1);
  });

  it("big ones go out in small batches", async () => {
    const id = await lamma({ lamma_target: 30 });
    for (let i = 1; i <= 29; i++) await join(i);
    const { settleLamma } = await import("../src/worker/engine/lamma");
    await DB.prepare("UPDATE campaigns SET lamma_target = 29 WHERE id = ?").bind(id).run();
    await settleLamma(makeCtx(meta, clock), id);
    await settleLamma(makeCtx(meta, clock), id);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM action_jobs WHERE purpose = 'content'").first<any>()).n).toBe(12);
    await drain(meta, clock);
    await tick();
    await tick();
    expect(dms()).toHaveLength(29);
  });

  it("«وصلنا كم» goes under a few comments only, with the real number", async () => {
    await lamma({ lamma_target: 20, lamma_public: 1, lamma_public_text: "وينزل السعر 🔥" });
    for (let i = 1; i <= 5; i++) await join(i);
    expect(publics().map((p) => p.text)).toEqual(["وصلنا 2 من 20، وينزل السعر 🔥", "وصلنا 4 من 20، وينزل السعر 🔥"]);
    expect(dms()).toHaveLength(0);
  });

  it("only its own post, and a joined person's messages are not held back", async () => {
    await lamma();
    await deliver(commentPayload({ text: "معكم", from: "p9", mediaId: "other_post", time: clock.t + 1 }), meta, clock);
    expect(await flowsOf("p9")).toHaveLength(0);
    await join(1);
    clock.t += 1000;
    await deliver(messagePayload({ from: "p1", text: "متى تكتمل؟", time: clock.t }), meta, clock);
    const e = await DB.prepare("SELECT reason FROM webhook_events ORDER BY id DESC LIMIT 1").first<any>();
    expect(e.reason).toBe("plain_message_no_trigger");
    expect((await flowsOf("p1"))[0]).toMatchObject({ state: "trigger_received", state_reason: "lamma_joined" });
  });

  it("another customer's lamma neither counts nor answers these people", async () => {
    await DB.prepare("INSERT INTO tenants (id, name, status, created_at, updated_at) VALUES (77, 'b', 'active', 0, 0)").run();
    const other = await lamma({ lamma_target: 1 });
    await DB.prepare("UPDATE campaigns SET tenant_id = 77 WHERE id = ?").bind(other).run();
    const mine = await lamma({ lamma_target: 2 });
    await join(1);
    expect(meta.sends()).toHaveLength(0);
    expect((await flowsOf("p1")).map((f) => f.campaign_id)).toEqual([mine]);
    await tick();
    expect((await row(other)).lamma_completed_at).toBeNull();
    expect(IG_ID).toBeTruthy();
    await DB.prepare("DELETE FROM campaigns WHERE tenant_id = 77").run();
    await DB.prepare("DELETE FROM tenants WHERE id = 77").run();
  });
});

describe("saving a «لمّة»", () => {
  const body = {
    name: "لمّة الورد", type: "comment", scope: "selected", media_ids: ["m1"], match_all: true, final_text: "اكتملت", final_url: "https://store.example.com/p", store_coupon: "lamma99",
    lamma: true, lamma_target: 50, lamma_days: 3, lamma_price_now: 150, lamma_price: 99, lamma_public: true, lamma_public_text: "يلا", public_reply_enabled: true, link_reminder_minutes: 0,
  };
  it("asks for everything it needs", () => {
    expect(campaignInputSchema.safeParse(body).success).toBe(true);
    for (const bad of [{ media_ids: [] }, { media_ids: ["a", "b"] }, { lamma_target: 1 }, { lamma_days: 7 }, { lamma_days: null }, { lamma_price: 150 }, { store_coupon: "" }, { final_text: " " }, { type: "story_reply" }, { lamma_fallback: true }, { lamma_fallback: true, lamma_fallback_text: "x" }])
      expect(campaignInputSchema.safeParse({ ...body, ...bad }).success, JSON.stringify(bad)).toBe(false);
    expect(campaignInputSchema.safeParse({ ...body, lamma: 1, lamma_public: 0, lamma_fallback: 0 }).success).toBe(true); // an older app
    const small = { ...body, lamma_target: 4, lamma_fallback: true, lamma_fallback_text: "شكرا" };
    const ok = (o: object) => campaignInputSchema.safeParse({ ...small, ...o }).success;
    expect(ok({ lamma_fallback_codes: ["one"] })).toBe(true); // the same for everybody
    expect(ok({ lamma_fallback_codes: ["a", "b", "c"] })).toBe(true);
    expect(ok({ lamma_fallback_codes: '["A","B","C"]', lamma_fallback_code: "A" })).toBe(true); // an older app
    expect(ok({ lamma_fallback_codes: ["a", "b"] })).toBe(false); // up to 3 people can miss it
    expect(ok({ lamma_fallback_codes: ["a", "b", "A"] })).toBe(false);
    expect(ok({ lamma_fallback_codes: ["xx1", "xx2", "xx3"], lamma_fallback_text: "كودك xx1" })).toBe(false);
    expect(campaignInputSchema.safeParse({ ...body, lamma_done_public: true, lamma_done_public_text: "الكود LAMMA99" }).success).toBe(false);
    expect(withCode("كودك LAMMA99 🎉", "lamma99")).toBe("كودك LAMMA99 🎉");
  });

  it("starts with activation, shows the count, a copy starts fresh, and a backup brings it back", async () => {
    const call = async (path: string, method = "GET", b?: unknown, h: Record<string, string> = {}) => {
      const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: b === undefined ? undefined : JSON.stringify(b) }));
      return { status: r.status, body: (await r.json()) as any };
    };
    const cred = { username: "admin", password: "a-very-strong-password" };
    await call("/api/auth/setup", "POST", { setup_token: "test_setup_token_123456", ...cred });
    const auth = { Authorization: `Bearer ${(await call("/api/auth/login", "POST", { ...cred, client: "app" })).body.token}` };
    const id = (await call("/api/campaigns", "POST", body, auth)).body.id;
    expect(await row(id)).toMatchObject({ lamma: 1, store_coupon: "LAMMA99", public_reply_enabled: 0, lamma_started_at: null });
    expect((await call(`/api/campaigns/${id}/status`, "POST", { status: "active" }, auth)).status).toBe(200);
    const on = await row(id);
    expect(on.lamma_ends_at - on.lamma_started_at).toBe(3 * DAY);
    await call(`/api/campaigns/${id}`, "PUT", { ...body, lamma_days: 5 }, auth);
    expect((await row(id)).lamma_ends_at - on.lamma_started_at).toBe(5 * DAY);
    clock.t = Date.now() + 1000;
    await deliver(commentPayload({ text: "معكم", from: "p1", mediaId: "m1", time: clock.t }), meta, clock);
    expect((await call("/api/campaigns", "GET", undefined, auth)).body[0]).toMatchObject({ lamma_count: 1, lamma_target: 50 });
    expect((await call(`/api/campaigns/${id}/duplicate`, "POST", { media_ids: ["a", "b"] }, auth)).status).toBe(400);
    const copy = (await call(`/api/campaigns/${id}/duplicate`, "POST", {}, auth)).body.id;
    expect(await row(copy)).toMatchObject({ lamma: 1, lamma_started_at: null, lamma_completed_at: null });
    const backup = (await call("/api/settings/backup", "GET", undefined, auth)).body;
    expect((await call("/api/settings/restore", "POST", { ...backup, campaigns: backup.campaigns.filter((c: any) => c.id === id) }, auth)).body.campaigns).toBe(1);
    expect(await DB.prepare("SELECT * FROM campaigns ORDER BY id DESC LIMIT 1").first<any>()).toMatchObject({ status: "draft", lamma: 1, lamma_target: 50, lamma_days: 5, lamma_price: 99, lamma_started_at: null });
    // one code each: used ones block a new round, a copy starts without codes, a backup keeps what was used
    const own = { ...body, lamma_target: 4, lamma_fallback: true, lamma_fallback_text: "شكرا", lamma_fallback_codes: ["a1", "b2", "c3"], lamma_done_public: true, lamma_done_public_text: "خلصنا" };
    const each = (await call("/api/campaigns", "POST", own, auth)).body.id;
    expect(await row(each)).toMatchObject({ lamma_fallback_code: "A1", lamma_fallback_codes: '["A1","B2","C3"]', lamma_done_public: 1, lamma_done_public_text: "خلصنا" });
    await DB.prepare("UPDATE campaigns SET lamma_fallback_used = '[\"A1\"]' WHERE id = ?").bind(each).run();
    expect(await call(`/api/campaigns/${each}/status`, "POST", { status: "active" }, auth)).toMatchObject({ status: 400 });
    expect(await row((await call(`/api/campaigns/${each}/duplicate`, "POST", {}, auth)).body.id)).toMatchObject({ lamma_fallback_codes: null, lamma_fallback_used: null, lamma_done_public: 1 });
    const b2 = (await call("/api/settings/backup", "GET", undefined, auth)).body;
    await call("/api/settings/restore", "POST", { ...b2, campaigns: b2.campaigns.filter((c: any) => c.id === each) }, auth);
    expect(await DB.prepare("SELECT * FROM campaigns ORDER BY id DESC LIMIT 1").first<any>()).toMatchObject({ lamma_fallback_codes: '["A1","B2","C3"]', lamma_fallback_used: '["A1"]', lamma_done_public: 1 });
    await call(`/api/campaigns/${each}`, "PUT", { ...own, lamma_fallback_codes: ["b2", "c3", "d4"] }, auth);
    expect((await call(`/api/campaigns/${each}/status`, "POST", { status: "active" }, auth)).status).toBe(200);
    await call(`/api/campaigns/${each}`, "PUT", { ...own, lamma_fallback_codes: ["one"] }, auth);
    expect(await row(each)).toMatchObject({ lamma_fallback_code: "ONE", lamma_fallback_codes: null });
    // the simulator shows the final message at once and does not count
    const sim = (await call("/api/simulate", "POST", { campaign_id: id, event: "comment", text: "معكم", participant: "t" }, auth)).body;
    expect(JSON.stringify(sim.jobs)).toContain("LAMMA99");
    expect((await call("/api/campaigns", "GET", undefined, auth)).body.find((c: any) => c.id === id).lamma_count).toBe(1);
  });
});
