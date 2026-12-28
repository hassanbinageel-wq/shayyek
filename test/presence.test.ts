import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { isHandheld } from "../src/web/lib/device";
import { DB, resetDb, seedAccount } from "./helpers";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
async function login(u: string, p: string): Promise<H> {
  return { Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).body.token}` };
}
let OWNER: H, A: H, tA = 0, tB = 0;
const row = async (id: number) => (await call("/api/owner/tenants", OWNER)).body.find((t: any) => t.id === id);
beforeEach(async () => {
  await resetDb();
  await seedAccount();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).body.id;
  tB = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).body.id;
  A = await login("shop_a", "another-strong-password");
  // nobody is online at the start of each test (logging in counts as a visit)
  await DB.prepare("UPDATE sessions SET last_seen_at = last_seen_at - 3600000").run();
});

describe("who is online now", () => {
  it("«here» shows the customer online with the device; «left» takes them off at once; stale goes offline", async () => {
    expect((await row(tA)).online_kind).toBeNull();
    expect((await call("/api/presence", A, "POST", { state: "here" })).status).toBe(200);
    expect((await row(tA)).online_kind).toBe("app");
    expect((await row(tB)).online_kind).toBeNull(); // another customer is not affected
    await call("/api/presence", A, "POST", { state: "left" });
    expect((await row(tA)).online_kind).toBeNull();
    // back in front: online again right away (not limited by the once-a-minute write)
    await call("/api/presence", A, "POST", { state: "here" });
    expect((await row(tA)).online_kind).toBe("app");
    // no word for over 90 s → offline
    await DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_a')").bind(Date.now() - 120_000).run();
    expect((await row(tA)).online_kind).toBeNull();
    // the last device they were seen on stays shown
    expect((await row(tA)).last_seen_kind).toBe("app");
  });

  it("the light refresh (/owner/presence) gives the same answer as the full list, and only to the owner", async () => {
    const pres = async (id: number) => ((await call("/api/owner/presence", OWNER)).body as any[]).find((r) => r.id === id);
    await call("/api/presence", A, "POST", { state: "here" });
    expect(await pres(tA)).toMatchObject({ online_kind: "app", last_seen_kind: "app" });
    expect((await pres(tB))?.online_kind ?? null).toBeNull();
    await call("/api/presence", A, "POST", { state: "left" });
    expect((await pres(tA)).online_kind).toBeNull();
    expect((await row(tA)).online_kind).toBeNull();
    expect((await call("/api/owner/presence", A)).status).toBe(403);
  });

  it("the owner sees the customer's app version; an app from before it reported one shows as old", async () => {
    const pres = async (id: number) => ((await call("/api/owner/presence", OWNER)).body as any[]).find((r) => r.id === id);
    await call("/api/presence", A, "POST", { state: "here" }); // an old app: no version
    expect((await pres(tA)).app_version).toBe("old");
    await call("/api/presence", A, "POST", { state: "here", version: "2.84.4" }); // recorded at once, even inside the minute
    expect((await pres(tA)).app_version).toBe("2.84.4");
    expect((await row(tA)).app_version).toBe("2.84.4"); // the full list has it too (before the first light refresh)
    expect((await call("/api/presence", A, "POST", { state: "here", version: "x<script>" })).status).toBe(422);
    // the site (a web session) has no app version
    const W = { Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: "shop_b", password: "another-strong-password", client: "web" })).body.token ?? ""}` };
    expect((await pres(tB))?.app_version ?? null).toBeNull();
    expect(W).toBeTruthy();
  });

  it("at most one write a minute per session while it stays in front", async () => {
    await call("/api/presence", A, "POST", { state: "here" });
    const seen = async () => (await DB.prepare("SELECT last_seen_at FROM sessions WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_a')").first<any>()).last_seen_at;
    const t1 = await seen();
    await call("/api/presence", A, "POST", { state: "here" });
    expect(await seen()).toBe(t1);
  });

  it("the site tells a phone from a computer (by the browser), the app is the app", async () => {
    let last: H = {};
    const web = async (ua: string, mobile?: boolean) => {
      const r = await SELF.fetch(new Request(BASE + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": ua }, body: JSON.stringify({ username: "shop_b", password: "another-strong-password", client: "web" }) }));
      const cookie = (r.headers.get("Set-Cookie") ?? "").split(";")[0];
      const csrf = ((await r.json()) as any).csrf_token;
      await SELF.fetch(new Request(BASE + "/api/presence", { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie, "X-CSRF-Token": csrf, "User-Agent": ua, Origin: BASE }, body: JSON.stringify({ state: "here", mobile }) }));
      last = { Cookie: cookie, "User-Agent": ua };
    };
    await web("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1");
    expect((await row(tB)).online_kind).toBe("web-mobile");
    await DB.prepare("UPDATE sessions SET last_seen_at = last_seen_at - 3600000 WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_b')").run();
    await web("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36");
    expect((await row(tB)).online_kind).toBe("web-desktop");
    // A phone with «Request Desktop Site» on: its browser says Mac, the page says phone — and later requests keep it.
    await DB.prepare("UPDATE sessions SET last_seen_at = last_seen_at - 3600000 WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_b')").run();
    await web("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15", true);
    expect((await row(tB)).online_kind).toBe("web-mobile");
    await DB.prepare("UPDATE sessions SET last_seen_at = last_seen_at - 600000 WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_b')").run();
    expect((await call("/api/auth/me", last)).status).toBe(200);
    expect((await row(tB)).online_kind).toBe("web-mobile");
  });

  it("the page knows a phone behind «Request Desktop Site», and never takes a real computer for one", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.0 Safari/605.1.15";
    const linux = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140 Safari/537.36";
    const win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36";
    expect(isHandheld({ userAgent: mac, maxTouchPoints: 5 }, true)).toBe(true); // iPhone / iPad
    expect(isHandheld({ userAgent: linux, maxTouchPoints: 5 }, true)).toBe(true); // Android
    expect(isHandheld({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", maxTouchPoints: 5 }, true)).toBe(true);
    expect(isHandheld({ userAgent: mac, maxTouchPoints: 0 }, false)).toBe(false);
    expect(isHandheld({ userAgent: linux, maxTouchPoints: 10 }, false)).toBe(false);
    expect(isHandheld({ userAgent: win, maxTouchPoints: 10 }, true)).toBe(false); // touch laptop
  });

  it("stays signed in while in use (sliding): 30 days for customers, 7 for the service owner; ends after that long unused", async () => {
    const DAY = 86_400_000;
    const exp = async (u: string) => (await DB.prepare("SELECT MAX(expires_at) AS e FROM sessions WHERE user_id = (SELECT id FROM admin_users WHERE username = ?) AND revoked_at IS NULL").bind(u).first<any>()).e;
    expect(Math.round(((await exp("shop_a")) - Date.now()) / DAY)).toBe(30);
    expect(Math.round(((await exp("admin")) - Date.now()) / DAY)).toBe(7);
    // close to the end: using it moves the end forward again
    await DB.prepare("UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_a')").bind(Date.now() + 60_000, Date.now() - 10 * 60_000).run();
    expect((await call("/api/auth/me", A)).status).toBe(200);
    expect(Math.round(((await exp("shop_a")) - Date.now()) / DAY)).toBe(30);
    // unused past the end: signed out
    await DB.prepare("UPDATE sessions SET expires_at = ? WHERE user_id = (SELECT id FROM admin_users WHERE username = 'shop_a')").bind(Date.now() - 1000).run();
    expect((await call("/api/auth/me", A)).status).toBe(401);
  });

  it("needs a signed-in session", async () => {
    expect((await call("/api/presence", {}, "POST", { state: "here" })).status).toBe(401);
  });
});
