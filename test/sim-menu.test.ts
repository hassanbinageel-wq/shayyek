import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedCampaign } from "./helpers";
import type { MenuNode } from "../src/shared/menu";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
const ROOT: MenuNode = {
  key: "root0001", label: "", text: "حياااك اختر:", link: null, style: "buttons",
  children: [
    { key: "andr0001", label: "تطبيق الاندرويد", text: "حمل التطبيق", link: { title: "افتح الرابط", url: "https://example.com/apk" }, style: "buttons", children: [] },
    { key: "ios00001", label: "تطبيق الايفون", text: "قريبًا", link: null, style: "buttons", children: [] },
  ],
};

let OWNER: H;
beforeEach(async () => {
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = { Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: "admin", password: "a-very-strong-password", client: "app" })).body.token}` };
});

describe("simulator with a «قائمة تفاعلية» campaign (like a customer's live one)", () => {
  it("the first message shows its buttons; tapping a button sends that option (also for a draft campaign)", async () => {
    const id = await seedCampaign({ keywords: [{ keyword: "كرتون" }], public_reply_enabled: false });
    await DB.prepare("UPDATE campaigns SET send_menu = 1, menu_root = ?, status = 'draft' WHERE id = ?").bind(JSON.stringify(ROOT), id).run();
    const first = await call("/api/simulate", OWNER, "POST", { campaign_id: id, event: "comment", text: "كرتون", participant: "sim_user", reset: true });
    expect(first.status).toBe(200);
    const sent = first.body.jobs.find((j: any) => j.kind === "send_message" && j.status === "accepted");
    expect(sent.result.menu.options.map((o: any) => o.title)).toEqual(["تطبيق الاندرويد", "تطبيق الايفون"]);
    const payload = sent.result.menu.options[0].payload;
    expect(payload).toBe(`hsn:cmenu:${id}:andr0001`);
    const tap = await call("/api/simulate", OWNER, "POST", { campaign_id: id, event: "menu_tap", payload, text: "تطبيق الاندرويد", participant: "sim_user" });
    expect(tap.body.event.status).toBe("processed");
    const opt = tap.body.jobs.find((j: any) => j.kind === "menu_send");
    expect(opt).toMatchObject({ status: "accepted", result: { text: "حمل التطبيق", menu: { link: { title: "افتح الرابط", url: expect.stringContaining("http") } } } });
    // a forged payload is refused by validation
    expect((await call("/api/simulate", OWNER, "POST", { event: "menu_tap", payload: "javascript:x", participant: "sim_user" })).status).toBe(422);
  });
});

describe("simulator with «الأتمتة النشطة» (no automation chosen)", () => {
  it("an active automation limited to a chosen post answers the test comment (it was ignored: media_not_in_scope)", async () => {
    const id = await seedCampaign({ keywords: [{ keyword: "كرتون" }], scope: "selected", media_ids: ["media_9"], public_reply_enabled: false, final_text: "المحتوى" });
    await DB.prepare("UPDATE campaigns SET send_menu = 1, menu_root = ? WHERE id = ?").bind(JSON.stringify(ROOT), id).run();
    const r = await call("/api/simulate", OWNER, "POST", { event: "comment", text: "ابغى كرتون", participant: "sim_user", reset: true });
    expect(r.body.event).toMatchObject({ status: "processed", campaign_id: id });
    expect(r.body.jobs.find((j: any) => j.kind === "send_message").result.menu.options).toHaveLength(2);
    // words that match no automation are still ignored
    const n = await call("/api/simulate", OWNER, "POST", { event: "comment", text: "مرحبا", participant: "sim_user", reset: true });
    expect(n.body.event.status).toBe("ignored");
  });
});
