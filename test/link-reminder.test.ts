import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { commentPayload, DB, deliver, drain, flowsOf, messagePayload, MockMeta, resetDb, seedAccount, seedCampaign, setCtxExtra } from "./helpers";
import { LINK_ASK_BUTTON, LINK_REMINDER_TEXT } from "../src/shared/linkreminder";
import { campaignInputSchema } from "../src/shared/schemas";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request | string, init?: RequestInit) => Promise<Response> };
const call = (path: string, init?: RequestInit) => SELF.fetch(new Request(BASE + path, init));
const json = (body: unknown, headers: Record<string, string> = {}, method = "POST"): RequestInit => ({ method, headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const H = 3_600_000;
const reminders = (m: MockMeta) => m.sends().filter((s) => s.text?.includes(LINK_REMINDER_TEXT));
const jobError = async () => (await DB.prepare("SELECT last_error AS e FROM action_jobs WHERE purpose = 'link_reminder'").first<{ e: string }>())?.e;

let meta: MockMeta;
let clock: { t: number };
beforeEach(async () => {
  await resetDb();
  await seedAccount();
  setCtxExtra({ publicBaseUrl: BASE });
  meta = new MockMeta();
  clock = { t: Date.now() };
});

/** Comment → question → the person answers → the link. */
async function upToLink(answer = "إيه أرسله") {
  await deliver(commentPayload({ text: "كورس", time: clock.t }), meta, clock);
  clock.t += 60_000;
  await deliver(messagePayload({ text: answer, time: clock.t }), meta, clock);
}
const after = async (ms: number) => {
  clock.t += ms;
  await drain(meta, clock);
};

describe("reminder for a link nobody opened", () => {
  it("asks first, sends the link on the tap, then reminds exactly once with the same tracked link", async () => {
    await seedCampaign({ link_reminder_minutes: 180, public_reply_enabled: true, public_reply_text: "أرسلنا لك الرابط" });
    await deliver(commentPayload({ text: "كورس", time: clock.t }), meta, clock);
    const ask = meta.sends()[0];
    expect(ask.kind).toBe("private_reply");
    expect(ask.msg!.quickReplies![0]).toMatchObject({ title: LINK_ASK_BUTTON });
    expect(ask.msg!.linkButton).toBeUndefined();
    // the public reply does not say «sent» while the link has not gone out
    expect(meta.sends().find((s) => s.kind === "public_reply")!.text).not.toContain("أرسلنا");
    clock.t += 60_000;
    await deliver(messagePayload({ text: "إيه أرسله", time: clock.t }), meta, clock);
    const link = meta.sends().at(-1)!.msg!.linkButton!;
    expect((await flowsOf())[0].state).toBe("content_sent");
    await after(2 * H);
    expect(reminders(meta)).toHaveLength(0);
    await after(1.1 * H);
    expect(reminders(meta)).toHaveLength(1);
    expect(reminders(meta)[0].msg!.linkButton!.url).toBe(link.url);
    await after(10 * H);
    expect(reminders(meta)).toHaveLength(1);
    expect((await flowsOf())[0].link_reminded_at).toBeTruthy();
  });

  it("nobody who opened the link is reminded", async () => {
    await seedCampaign({ link_reminder_minutes: 60 });
    await upToLink();
    const path = new URL(meta.sends().at(-1)!.msg!.linkButton!.url).pathname;
    await call(path, { headers: { "User-Agent": "Mozilla/5.0 (iPhone) Instagram 300.0" }, redirect: "manual" });
    await after(2 * H);
    expect(reminders(meta)).toHaveLength(0);
  });

  it("someone already writing to the store gets the link at once, and nothing after their 24 hours", async () => {
    await seedCampaign({ link_reminder_minutes: 720 });
    await deliver(messagePayload({ text: "مرحبا", time: clock.t }), meta, clock);
    clock.t += 13 * H;
    await deliver(commentPayload({ text: "كورس", time: clock.t }), meta, clock);
    expect(meta.sends()).toHaveLength(1);
    expect(meta.sends()[0].msg!.linkButton).toBeTruthy();
    await after(12.1 * H);
    expect(meta.sends()).toHaveLength(1);
    expect(await jobError()).toMatch(/window closed/);
  });

  it("stops when turned off, paused, or when the store answered the person itself", async () => {
    const id = await seedCampaign({ link_reminder_minutes: 60 });
    const cases: Array<[string, RegExp]> = [
      ["UPDATE campaigns SET link_reminder_minutes = 0 WHERE id = ?1", /turned off/],
      ["UPDATE campaigns SET status = 'paused' WHERE id = ?1", /not_active/],
      [`INSERT INTO messages (account_id, participant_id, direction, source, text, is_demo, created_at) SELECT account_id, participant_id, 'out', 'app', 'hi', 0, content_delivered_at + 1 FROM conversation_flows WHERE campaign_id = ?1`, /person is replying/],
    ];
    await upToLink();
    for (const [sql, why] of cases) {
      await DB.prepare("UPDATE campaigns SET link_reminder_minutes = 60, status = 'active' WHERE id = ?").bind(id).run();
      await DB.prepare("UPDATE action_jobs SET status = 'pending', last_error = NULL WHERE purpose = 'link_reminder'").run();
      await DB.prepare(sql).bind(id).run();
      await after(1.1 * H);
      expect(await jobError()).toMatch(why);
    }
    expect(reminders(meta)).toHaveLength(0);
  });

  it("a failed reminder leaves the delivery as it was", async () => {
    await seedCampaign({ link_reminder_minutes: 60 });
    await upToLink();
    meta.dm = "fail";
    await after(2 * H);
    const f = (await flowsOf())[0];
    expect(f).toMatchObject({ state: "content_sent", link_reminded_at: null });
  });

  it("a typed answer counts even where only «ابدأ» starts a conversation", async () => {
    await DB.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('any_reply_counts_as_start', 'false', 0)").run();
    await seedCampaign({ link_reminder_minutes: 60 });
    await upToLink("ايه");
    expect((await flowsOf())[0].state).toBe("content_sent");
  });

  it("«لا شكرًا» gets no link", async () => {
    await seedCampaign({ link_reminder_minutes: 60 });
    await upToLink("لا شكرًا");
    expect(meta.sends()).toHaveLength(1);
    expect((await flowsOf())[0].state).toBe("awaiting_user_interaction");
  });
});

describe("saving and numbers", () => {
  it("saves, needs click tracking, accepts what an older app sends back, and shows the result", async () => {
    await call("/api/auth/setup", json({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }));
    const token = ((await (await call("/api/auth/login", json({ username: "admin", password: "a-very-strong-password", client: "app" }))).json()) as any).token;
    const auth = { Authorization: `Bearer ${token}` };
    const body = { name: "x", type: "comment", match_all: true, final_text: "تفضل", final_url: "https://example.com/a", link_reminder_minutes: 180, link_reminder_text: "لسا عندك", link_ask_text: "نرسله؟", link_ask_button: "أبغاه" };
    const id = ((await (await call("/api/campaigns", json(body, auth))).json()) as any).id;
    const saved = (await (await call(`/api/campaigns/${id}`, { headers: auth })).json()) as any;
    expect(saved).toMatchObject({ link_reminder_minutes: 180, link_ask_button: "أبغاه", link_reminder_text: "لسا عندك" });
    // on comments the question is part of it: all three texts are needed (a story has no question)
    for (const k of ["link_reminder_text", "link_ask_text", "link_ask_button"]) expect(campaignInputSchema.safeParse({ ...body, [k]: " " }).success, k).toBe(false);
    expect(campaignInputSchema.safeParse({ ...body, type: "story_reply", link_ask_text: null, link_ask_button: null }).success).toBe(true);
    const off = (await (await call(`/api/campaigns/${id}`, json({ ...body, track_clicks: false }, auth, "PUT"))).json()) as any;
    expect(off.warnings.join()).toContain("تتبّع");
    expect((await DB.prepare("SELECT link_reminder_minutes AS m FROM campaigns WHERE id = ?").bind(id).first<any>()).m).toBe(0);

    const cid = await seedCampaign({ link_reminder_minutes: 60 });
    await DB.prepare("DELETE FROM campaigns WHERE id = ?").bind(id).run();
    await upToLink();
    const path = new URL(meta.sends().at(-1)!.msg!.linkButton!.url).pathname;
    await after(1.1 * H);
    await DB.prepare("UPDATE conversation_flows SET link_reminded_at = ?").bind(Date.now() - 1000).run();
    await call(path, { headers: { "User-Agent": "Mozilla/5.0 (iPhone) Instagram 300.0" }, redirect: "manual" });
    const s = (await (await call(`/api/campaigns/${cid}/stats`, { headers: auth })).json()) as any;
    expect(s.totals).toMatchObject({ delivered: 1, clicked: 1, reminded: 1, reminded_clicked: 1 });
  });
});
