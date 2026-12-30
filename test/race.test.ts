import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { commentPayload, DB, deliver, flowsOf, makeCtx, MockMeta, resetDb, seedAccount, seedCampaign, setCtxExtra } from "./helpers";
import { raceAnnounce, raceMessage, raceStatus, splitCodes } from "../src/shared/race";
import { campaignInputSchema } from "../src/shared/schemas";
import { closeRaces } from "../src/worker/engine/race";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request | string, init?: RequestInit) => Promise<Response> };
const POST = "media_race_1";
const TIERS = [{ count: 2, prize: "خصم 30%", codes: ["F-1", "F-2"] }, { count: 1, prize: "كيكة هدية مع طلبك" }];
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

async function race(o: Record<string, unknown> = {}) {
  const id = await seedCampaign({ match_all: true, keywords: [], scope: "selected", media_ids: [POST], final_text: "مبروك 🎉", final_url: null });
  const f = { race: 1, race_tiers: JSON.stringify(TIERS), ...o };
  await DB.prepare(`UPDATE campaigns SET ${Object.keys(f).map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).bind(...Object.values(f), id).run();
  return id;
}
const say = async (n: number, text = "أنا") => {
  clock.t += 1000;
  await deliver(commentPayload({ text, from: `p${n}`, username: `u${n}`, mediaId: POST, time: clock.t }), meta, clock);
};
const dms = () => meta.sends().filter((s) => s.kind === "private_reply").map((s) => s.msg!.linkButton?.text ?? s.msg!.text);
const publics = () => meta.sends().filter((s) => s.kind === "public_reply").map((s) => s.text);
const row = (id: number) => DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<any>();

describe("«الأسرع يكسب»", () => {
  it("gives each place its own prize at once, a person counts once, and it stops when the prizes are gone", async () => {
    const id = await race();
    await say(1);
    await say(1);
    await say(2);
    await say(3);
    expect(dms()).toEqual([
      "مبروك 🎉\n🏆 ترتيبك: 1\n🎁 جائزتك: خصم 30%\nالكود: F-1",
      "مبروك 🎉\n🏆 ترتيبك: 2\n🎁 جائزتك: خصم 30%\nالكود: F-2",
      "مبروك 🎉\n🏆 ترتيبك: 3\n🎁 جائزتك: كيكة هدية مع طلبك",
    ]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("فاز 3 شخص");
    await say(4);
    expect(await flowsOf("p4")).toHaveLength(0);
    expect(dms()).toHaveLength(3);
    await closeRaces(makeCtx(meta, clock));
    expect(await row(id)).toMatchObject({ status: "paused", race_count: 3 });
    expect(raceStatus(await row(id))).toBe("done");
  });

  it("the ones after the prizes get their own message, once each, and it goes on", async () => {
    const id = await race({ race_rest: 1, race_rest_text: "شكرًا لك", race_rest_code: "THX10", final_url: "https://store.example.com/p" });
    for (const n of [1, 2, 3, 4, 4, 5]) await say(n);
    expect(dms().slice(3)).toEqual(["شكرًا لك\nالكود: THX10", "شكرًا لك\nالكود: THX10"]);
    const titles = meta.sends().filter((s) => s.kind === "private_reply").map((s) => s.msg!.linkButton!.title);
    expect(titles[0]).toBe("استلم جائزتك");
    expect(titles[3]).not.toBe("استلم جائزتك");
    await closeRaces(makeCtx(meta, clock));
    expect((await row(id)).status).toBe("active");
  });

  it("says in the comments only when a prize runs out", async () => {
    await race({ race_public: 1 });
    for (const n of [1, 2, 3]) await say(n);
    expect(publics()).toEqual(["خلصت «خصم 30%» 🏁 والحين: كيكة هدية مع طلبك", "خلصت الجوائز 🏁 شكرًا لكل اللي شارك 🌸"]);
    expect(raceAnnounce([{ count: 1, prize: "https://secret.example.com/file" }, { count: 1, prize: "b" }], 1)).not.toContain("http");
  });

  it("two comments at the same moment never share a place or pass the number", async () => {
    const id = await race({ race_tiers: JSON.stringify([{ count: 2, prize: "هدية", codes: ["A", "B"] }]) });
    clock.t += 1000;
    await Promise.all([1, 2, 3, 4].map((n) => deliver(commentPayload({ text: "أنا", from: `p${n}`, mediaId: POST, time: clock.t }), meta, clock)));
    const ranks = (await DB.prepare("SELECT race_rank, race_code FROM conversation_flows WHERE campaign_id = ? AND race_rank IS NOT NULL ORDER BY race_rank").bind(id).all<any>()).results.map((r) => [r.race_rank, r.race_code]);
    expect(ranks).toEqual([[1, "A"], [2, "B"]]);
    expect((await row(id)).race_count).toBe(2);
  });

  it("someone whose message failed keeps the place; cleaned conversations never reopen one", async () => {
    const id = await race();
    await say(1);
    await DB.prepare("UPDATE conversation_flows SET state = 'failed' WHERE campaign_id = ?").bind(id).run();
    await say(1);
    expect((await flowsOf("p1")).map((f) => [f.race_rank, f.race_code])).toEqual([[1, "F-1"], [1, "F-1"]]);
    expect((await row(id)).race_count).toBe(1);
    await DB.prepare("DELETE FROM action_jobs").run();
    await DB.prepare("DELETE FROM conversation_flows").run();
    await say(2);
    expect((await flowsOf("p2"))[0].race_rank).toBe(2);
  });

  it("the second group starts from its own first code, and a list with a code already sent gives the next one", async () => {
    const tiers = [{ count: 1, prize: "أ", codes: ["A1"] }, { count: 2, prize: "ب", codes: ["B1", "B2"] }];
    const id = await race({ race_tiers: JSON.stringify(tiers) });
    await say(1);
    await say(2);
    expect((await flowsOf("p2"))[0]).toMatchObject({ race_rank: 2, race_code: "B1" });
    // put back to an older list in which the third place gives B1
    await DB.prepare("UPDATE campaigns SET race_tiers = ? WHERE id = ?").bind(JSON.stringify([{ count: 3, prize: "ب", codes: ["X", "Y", "B1", "B2"] }]), id).run();
    await say(3);
    expect((await flowsOf("p3"))[0].race_code).toBe("X");
  });

  it("another customer's race takes no place from these comments", async () => {
    await DB.prepare("INSERT INTO tenants (id, name, status, created_at, updated_at) VALUES (77, 'b', 'active', 0, 0)").run();
    const other = await race();
    await DB.prepare("UPDATE campaigns SET tenant_id = 77 WHERE id = ?").bind(other).run();
    await say(1);
    expect((await row(other)).race_count).toBe(0);
    expect(dms()).toHaveLength(0);
    await DB.prepare("DELETE FROM campaigns WHERE tenant_id = 77").run();
    await DB.prepare("DELETE FROM tenants WHERE id = 77").run();
  });
});

describe("saving «الأسرع يكسب»", () => {
  const body = { name: "سباق", type: "comment", scope: "selected", media_ids: ["m1"], match_all: true, final_text: "مبروك", race: true, race_tiers: [{ count: 1, prize: "خصم 30%", codes: ["fast30"] }, { count: 1, prize: "هدية" }], race_public: true, public_reply_enabled: true };
  it("asks for what it needs, and the prize is any text", () => {
    const ok = (o: object) => campaignInputSchema.safeParse({ ...body, ...o }).success;
    expect(ok({})).toBe(true);
    expect(ok({ media_ids: [], next_media_only: true })).toBe(true);
    expect(ok({ race: 1, race_public: 0, race_rest: 0, race_tiers: JSON.stringify(body.race_tiers) })).toBe(true); // an older app
    expect(ok({ race: false, race_tiers: null })).toBe(true);
    for (const bad of [{ media_ids: [] }, { media_ids: ["a", "b"] }, { race_tiers: [] }, { race_tiers: [{ count: 0, prize: "x" }] }, { race_tiers: [{ count: 5, prize: " " }] }, { race_tiers: [{ count: 1001, prize: "x" }] }, { race_tiers: [{ count: 2, prize: "x", codes: ["A"] }] }, { race_tiers: [{ count: 2, prize: "x", codes: ["A", "a"] }] }, { race_tiers: [{ count: 1, prize: "x", codes: ["A"] }, { count: 1, prize: "y", codes: ["A"] }] }, { race_rest: true }, { final_text: "" }, { type: "story_reply" }])
      expect(ok(bad), JSON.stringify(bad)).toBe(false);
    expect(raceMessage({ final_text: "a", race_tiers: [{ count: 1, prize: "كود ABC" }] }, 1, "abc")).not.toContain("الكود:");
  });

  it("reads a pasted list of codes", () => {
    expect(splitCodes("a-1\n b2 ,C3،\n\nكود d4")).toEqual(["A-1", "B2", "C3", "D4"]);
  });

  it("winners, a full one is not turned on again, a copy and a backup start fresh, the simulator takes no place", async () => {
    const call = async (path: string, method = "GET", b?: unknown, h: Record<string, string> = {}) => {
      const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: b === undefined ? undefined : JSON.stringify(b) }));
      return { status: r.status, body: (await r.json()) as any };
    };
    const cred = { username: "admin", password: "a-very-strong-password" };
    await call("/api/auth/setup", "POST", { setup_token: "test_setup_token_123456", ...cred });
    const auth = { Authorization: `Bearer ${(await call("/api/auth/login", "POST", { ...cred, client: "app" })).body.token}` };
    const id = (await call("/api/campaigns", "POST", body, auth)).body.id;
    expect(await row(id)).toMatchObject({ race: 1, race_count: 0, public_reply_enabled: 0, race_tiers: JSON.stringify([{ count: 1, prize: "خصم 30%", codes: ["FAST30"] }, { count: 1, prize: "هدية", codes: [] }]) });
    const sim = (await call("/api/simulate", "POST", { campaign_id: id, event: "comment", text: "أنا", participant: "t" }, auth)).body;
    expect(JSON.stringify(sim.jobs)).toContain("FAST30");
    expect((await row(id)).race_count).toBe(0);
    expect((await call(`/api/campaigns/${id}/status`, "POST", { status: "active" }, auth)).status).toBe(200);
    clock.t = Date.now() + 1000;
    for (const n of [1, 2]) await deliver(commentPayload({ text: "أنا", from: `p${n}`, username: `u${n}`, mediaId: "m1", time: clock.t + n }), meta, clock);
    expect((await call(`/api/campaigns/${id}/winners`, "GET", undefined, auth)).body.items).toMatchObject([{ rank: 1, prize: "خصم 30%", code: "FAST30", username: "u1", state: "content_sent" }, { rank: 2, prize: "هدية", username: "u2" }]);
    // an edit keeps the places taken
    await call(`/api/campaigns/${id}`, "PUT", { ...body, name: "سباق 2" }, auth);
    expect((await row(id)).race_count).toBe(2);
    // more places: not with a code that was already sent
    const more = (codes: string[]) => call(`/api/campaigns/${id}`, "PUT", { ...body, race_tiers: [{ count: 3, prize: "خصم 30%", codes }] }, auth);
    expect(await more(["n1", "n2", "fast30"])).toMatchObject({ status: 400, body: { error: { code: "race_code" } } });
    expect((await more(["fast30", "n2", "n3"])).status).toBe(200);
    await call(`/api/campaigns/${id}`, "PUT", body, auth);
    await call(`/api/campaigns/${id}/status`, "POST", { status: "paused" }, auth);
    expect((await call(`/api/campaigns/${id}/status`, "POST", { status: "active" }, auth)).status).toBe(400);
    const copy = (await call(`/api/campaigns/${id}/duplicate`, "POST", {}, auth)).body.id;
    expect(await row(copy)).toMatchObject({ race: 1, race_count: 0 });
    expect((await row(copy)).race_tiers).not.toContain("FAST30"); // a code is for one person
    expect((await call(`/api/campaigns/${id}/duplicate`, "POST", { activate: true, media_ids: ["m1"] }, auth)).status).toBe(400);
    expect((await call(`/api/campaigns/${id}/duplicate`, "POST", { media_ids: ["a", "b"] }, auth)).status).toBe(400);
    const backup = (await call("/api/settings/backup", "GET", undefined, auth)).body;
    expect((await call("/api/settings/restore", "POST", { ...backup, campaigns: backup.campaigns.filter((c: any) => c.id === id) }, auth)).body.campaigns).toBe(1);
    expect(await DB.prepare("SELECT * FROM campaigns ORDER BY id DESC LIMIT 1").first<any>()).toMatchObject({ status: "draft", race: 1, race_count: 0, race_public: 1 });
    // another customer's: not found
    await DB.prepare("INSERT INTO tenants (id, name, status, created_at, updated_at) VALUES (77, 'b', 'active', 0, 0)").run();
    await DB.prepare("UPDATE campaigns SET tenant_id = 77 WHERE id = ?").bind(id).run();
    expect((await call(`/api/campaigns/${id}/winners`, "GET", undefined, auth)).status).toBe(404);
    await DB.prepare("UPDATE campaigns SET tenant_id = 1 WHERE id = ?").bind(id).run();
    await DB.prepare("DELETE FROM tenants WHERE id = 77").run();
  });
});
