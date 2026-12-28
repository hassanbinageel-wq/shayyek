import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { runNextMedia } from "../src/worker/services/next-media";
import { commentPayload, DB, deliver, makeCtx, messagePayload, MockMeta, resetDb, seedAccount, seedCampaign } from "./helpers";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request | string, init?: RequestInit) => Promise<Response> };
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+0000");
const H = 3_600_000;
const reel = (id: string, at: number) => ({ id, media_product_type: "REELS", media_type: "VIDEO", timestamp: iso(at) });
const story = (id: string, at: number) => ({ id, media_product_type: "STORY", media_type: "IMAGE", timestamp: iso(at) });
const mediaOf = async (id: number) => (await DB.prepare("SELECT media_id FROM campaign_media WHERE campaign_id = ? ORDER BY media_id").bind(id).all<any>()).results.map((r) => r.media_id);
const row = (id: number) => DB.prepare("SELECT * FROM campaigns WHERE id = ?").bind(id).first<any>();
const answered = (m: MockMeta) => m.sends().filter((s) => s.kind === "private_reply" || s.kind === "dm").length;
const everyMinute = async (m: MockMeta) => { let n = 0; for (let i = 0; i < 5; i++) n += await runNextMedia(makeCtx(m), i); return n; };
const waiting = (since: number, x: object = {}) => seedCampaign({ scope: "selected", next_media_only: true, auto_new_since: since, activated_at: since, ...x });

let auth: Record<string, string>;
async function call(path: string, method = "GET", body?: unknown, h: Record<string, string> = auth) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as any };
}
async function login(username: string, password: string) {
  return { Authorization: `Bearer ${(await call("/api/auth/login", "POST", { username, password, client: "app" }, {})).body.token}` };
}
const input = (x: object = {}) => ({ name: "القادم", type: "comment", scope: "selected", next_media_only: true, keywords: [{ keyword: "كورس", kind: "include", match_type: "contains" }], final_text: "تفضل", ...x });

beforeEach(async () => {
  await resetDb();
  await seedAccount();
  await call("/api/auth/setup", "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }, {});
  auth = await login("admin", "a-very-strong-password");
});

describe("«المنشور القادم فقط»", () => {
  it("attaches to the first item published after it was turned on, even when a later one gets the first comment", async () => {
    const now = Date.now();
    const id = await waiting(now - H);
    const m = new MockMeta();
    m.liveMedia = [reel("second", now - 60_000), reel("first", now - 600_000), reel("before", now - 2 * H)];
    for (const x of m.liveMedia) m.media[x.id] = x;
    await deliver(commentPayload({ text: "كورس", mediaId: "before", from: "u0" }), m);
    expect(await mediaOf(id)).toEqual([]);
    await deliver(commentPayload({ text: "كورس", mediaId: "second", from: "u1" }), m);
    expect(await mediaOf(id)).toEqual(["first"]);
    expect(answered(m)).toBe(0);
    await deliver(commentPayload({ text: "كورس", mediaId: "first", from: "u2" }), m);
    await deliver(commentPayload({ text: "كورس", mediaId: "second", from: "u3" }), m);
    expect(answered(m)).toBe(1);
    expect(await mediaOf(id)).toEqual(["first"]);
  });

  it("answers the very first comment when the new post is not in the account's list yet", async () => {
    const now = Date.now();
    const id = await waiting(now - H);
    const m = new MockMeta();
    m.media["fresh"] = reel("fresh", now - 5_000);
    await deliver(commentPayload({ text: "كورس", mediaId: "fresh" }), m);
    expect(answered(m)).toBe(1);
    expect(await mediaOf(id)).toEqual(["fresh"]);
  });

  it("stories: replies to the next story only", async () => {
    const now = Date.now();
    const id = await waiting(now - H, { type: "story_reply" });
    const m = new MockMeta();
    m.liveStories = [story("st_old", now - 2 * H), story("st_next", now - 600_000), story("st_later", now - 60_000)];
    for (const x of m.liveStories) m.media[x.id] = x;
    let i = 0;
    for (const s of ["st_old", "st_later", "st_next"]) await deliver(messagePayload({ text: "كورس", storyReply: { id: s }, from: `s${i++}`, mid: `m${i}` }), m);
    expect(await mediaOf(id)).toEqual(["st_next"]);
    expect(answered(m)).toBe(1);
  });

  it("the minute job attaches without any comment, once; paused and already attached campaigns are left alone", async () => {
    const now = Date.now();
    const id = await waiting(now - H);
    const paused = await waiting(now - H, { status: "paused" });
    const m = new MockMeta();
    expect(await everyMinute(m)).toBe(0);
    m.liveMedia = [reel("r1", now - 60_000)];
    expect(await everyMinute(m)).toBe(1);
    m.liveMedia.unshift(reel("r2", now));
    expect(await everyMinute(m)).toBe(0);
    expect(await mediaOf(id)).toEqual(["r1"]);
    expect(await mediaOf(paused)).toEqual([]);
  });

  it("saving: counts from activation, a stale form keeps the attached post, and waiting again is explicit", async () => {
    const c = await call("/api/campaigns", "POST", input({ media_ids: ["ignored"] }));
    expect(c.status).toBe(200);
    const id = c.body.id;
    expect(await mediaOf(id)).toEqual([]);
    await DB.prepare("UPDATE campaigns SET auto_new_since = 5 WHERE id = ?").bind(id).run();
    expect((await call(`/api/campaigns/${id}/status`, "POST", { status: "active" })).status).toBe(200);
    const since = (await row(id)).auto_new_since;
    expect(since).toBeGreaterThan(Date.now() - 60_000);
    await DB.prepare("INSERT INTO campaign_media (campaign_id, media_id) VALUES (?, 'r1')").bind(id).run();
    await call(`/api/campaigns/${id}`, "PUT", input({ name: "اسم ثاني" }));
    expect(await mediaOf(id)).toEqual(["r1"]);
    expect((await row(id)).auto_new_since).toBe(since);
    // pausing and resuming keeps it on its post
    await call(`/api/campaigns/${id}/status`, "POST", { status: "paused" });
    await call(`/api/campaigns/${id}/status`, "POST", { status: "active" });
    expect((await row(id)).auto_new_since).toBe(since);
    // a copy waits for its own post
    const copy = (await call(`/api/campaigns/${id}/duplicate`, "POST", {})).body.id;
    expect(await mediaOf(copy)).toEqual([]);
    expect((await row(copy)).next_media_only).toBe(1);
    await call(`/api/campaigns/${id}`, "PUT", input({ next_media_reset: true }));
    expect(await mediaOf(id)).toEqual([]);
    // mentions have no posts to wait for
    expect((await call("/api/campaigns", "POST", input({ type: "story_mention" }))).status).toBe(422);
  });

  it("the settings backup brings campaigns back, still waiting", async () => {
    await call("/api/campaigns", "POST", input());
    await call("/api/campaigns", "POST", input({ name: "الكل", scope: "all", next_media_only: false }));
    const b = (await call("/api/settings/backup")).body;
    const r = await call("/api/settings/restore", "POST", b);
    expect(r.body).toMatchObject({ ok: true, campaigns: 2 });
    const rows = (await DB.prepare("SELECT name, status, next_media_only FROM campaigns ORDER BY id DESC LIMIT 2").all<any>()).results;
    expect(rows.map((x) => x.status)).toEqual(["draft", "draft"]);
    expect(rows.find((x) => x.name === "القادم").next_media_only).toBe(1);
  });

  it("the simulator answers while waiting and attaches nothing", async () => {
    const { id } = (await call("/api/campaigns", "POST", input())).body;
    const r = await call("/api/simulate", "POST", { campaign_id: id, event: "comment", text: "كورس", participant: "tester" });
    expect(r.body.event.status).toBe("processed");
    expect(await mediaOf(id)).toEqual([]);
  });

  it("customers are isolated: one account's new post never attaches another customer's campaign", async () => {
    const t = (await call("/api/owner/tenants", "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).body.id;
    await call(`/api/owner/tenants/${t}/plan`, "POST", { plan_id: "max", days: 30 });
    const now = Date.now();
    const B = await login("shop_b", "another-strong-password");
    const theirs = (await call("/api/campaigns", "POST", input(), B)).body.id;
    await call(`/api/campaigns/${theirs}/status`, "POST", { status: "active" }, B);
    await DB.prepare("UPDATE campaigns SET auto_new_since = ? WHERE id = ?").bind(now - H, theirs).run();
    const mine = await waiting(now - H);
    const m = new MockMeta();
    m.liveMedia = [reel("mine_1", now - 60_000)];
    m.media["mine_1"] = m.liveMedia[0];
    await deliver(commentPayload({ text: "كورس", mediaId: "mine_1" }), m);
    expect(await everyMinute(m)).toBe(0); // shop_b has no connected account: nothing to read
    expect(await mediaOf(mine)).toEqual(["mine_1"]);
    expect(await mediaOf(theirs)).toEqual([]);
    expect((await call(`/api/campaigns/${mine}`, "PUT", input({ next_media_reset: true }), B)).status).toBe(404);
    expect(await mediaOf(mine)).toEqual(["mine_1"]);
  });
});
