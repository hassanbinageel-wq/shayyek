import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount, seedCampaign } from "./helpers";
import { pathPlatform, staffPlatformAllowed } from "../src/worker/services/staff";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
async function login(username: string, password: string): Promise<H> {
  const r = await call("/api/auth/login", {}, "POST", { username, password, client: "app" });
  if (!r.body?.token) throw new Error(`login failed: ${JSON.stringify(r.body)}`);
  return { Authorization: `Bearer ${r.body.token}` };
}
const PW = "staff-strong-password-1";

describe("which platform a route belongs to", () => {
  it("classifies routes", () => {
    expect(pathPlatform("/facebook/rules")).toBe("facebook");
    expect(pathPlatform("/fb-inbox/3/send")).toBe("facebook");
    expect(pathPlatform("/wa-inbox/3")).toBe("whatsapp");
    expect(pathPlatform("/whatsapp/rules/2")).toBe("whatsapp");
    expect(pathPlatform("/campaigns/4/stats")).toBe("instagram");
    expect(pathPlatform("/inbox/7/send")).toBe("instagram");
    expect(pathPlatform("/inbox")).toBeNull(); // mixed list, filtered in the handler
    expect(pathPlatform("/draws")).toBeNull();
    expect(pathPlatform("/saved-replies")).toBeNull();
    expect(staffPlatformAllowed("/campaigns", ["facebook"])).toBe(false);
    expect(staffPlatformAllowed("/facebook/rules", ["facebook"])).toBe(true);
    expect(staffPlatformAllowed("/campaigns", null)).toBe(true);
  });
});

describe("staff limited to some platforms", () => {
  let OWNER: H;
  let igDraw = 0;
  let fbDraw = 0;
  beforeEach(async () => {
    await resetDb();
    const acc = await seedAccount();
    await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
    OWNER = await login("admin", "a-very-strong-password");
    const now = Date.now();
    await DB.prepare("INSERT INTO participants (account_id, igsid, username, last_message_at, last_user_message_at, created_at, updated_at) VALUES (?, 'ig1', 'ig_person', ?, ?, ?, ?)").bind(acc, now, now, now, now).run();
    await DB.prepare("INSERT INTO fb_participants (tenant_id, page_id, psid, name, last_message_at, last_user_message_at, created_at) VALUES (1, 'P1', 'ps1', 'fb_person', ?, ?, ?)").bind(now, now, now).run();
    const camp = await seedCampaign();
    igDraw = (await DB.prepare("INSERT INTO draws (campaign_id, name, source_type, media_id, winners_count, tenant_id, platform, created_at, updated_at) VALUES (?, 'ig draw', 'media', 'm1', 1, 1, 'instagram', 1, 1) RETURNING id").bind(camp).first<any>()).id;
    fbDraw = (await DB.prepare("INSERT INTO draws (campaign_id, name, source_type, media_id, winners_count, tenant_id, platform, created_at, updated_at) VALUES (?, 'fb draw', 'media', 'P1_1', 1, 1, 'facebook', 1, 1) RETURNING id").bind(camp).first<any>()).id;
  });

  it("a Facebook-only staff member sees and reaches Facebook only", async () => {
    const r = await call("/api/staff", OWNER, "POST", { username: "sara_fb", display_name: "سارة", password: PW, perms: ["inbox", "campaigns", "draws"], platforms: ["facebook"] });
    expect(r.status).toBe(200);
    expect((await call("/api/staff", OWNER)).body.staff[0].platforms).toEqual(["facebook"]);
    const s = await login("sara_fb", PW);
    expect((await call("/api/auth/me", s)).body.platforms).toEqual(["facebook"]);

    // Instagram routes are closed, even when the section is allowed.
    expect((await call("/api/campaigns", s)).status).toBe(403);
    expect((await call("/api/media", s)).status).toBe(403);
    // Facebook routes of the same sections are open.
    expect((await call("/api/facebook/rules", s)).status).not.toBe(403);
    // Mixed lists only carry Facebook.
    const inbox = (await call("/api/inbox", s)).body as any[];
    expect(inbox.map((x) => x.username)).toEqual(["fb_person"]);
    expect((await call("/api/inbox-unread", s)).body.unread).toBe(1);
    const draws = (await call("/api/draws", s)).body as any[];
    expect(draws.map((d) => d.id)).toEqual([fbDraw]);
    expect((await call(`/api/draws/${igDraw}`, s)).status).toBe(403);
    expect((await call(`/api/draws/${igDraw}`, s, "DELETE")).status).toBe(403);
    // Clearing the draws log removes only the draws of their platforms.
    expect((await call("/api/draws/clear", s, "POST", { confirm: "مسح" })).body.deleted).toBe(1);
    expect(await DB.prepare("SELECT id FROM draws").first<any>()).toEqual({ id: igDraw });
  });

  it("staff with every platform (or added before platforms existed) keep everything", async () => {
    await call("/api/staff", OWNER, "POST", { username: "omar_all", display_name: "عمر", password: PW, perms: ["inbox"], platforms: ["instagram", "facebook", "whatsapp"] });
    expect((await call("/api/staff", OWNER)).body.staff[0].platforms).toBeNull();
    const s = await login("omar_all", PW);
    expect(((await call("/api/inbox", s)).body as any[]).map((x) => x.username).sort()).toEqual(["fb_person", "ig_person"]);
  });

  it("changing the platforms needs at least one", async () => {
    await call("/api/staff", OWNER, "POST", { username: "nora_ig", display_name: "نورة", password: PW, perms: ["inbox"], platforms: ["instagram"] });
    const id = (await call("/api/staff", OWNER)).body.staff[0].id;
    expect((await call(`/api/staff/${id}`, OWNER, "PUT", { platforms: [] })).status).toBe(422);
    expect((await call(`/api/staff/${id}`, OWNER, "PUT", { platforms: ["whatsapp"] })).status).toBe(200);
    const s = await login("nora_ig", PW);
    expect((await call("/api/inbox", s)).body).toEqual([]);
  });
});
