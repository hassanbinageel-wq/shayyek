import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DB, TEST_ENV, resetDb } from "./helpers";
import { deviceLabel, noteLogin } from "../src/worker/services/logins";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
const CHROME_WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const SAFARI_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

const login = (ua: string, client: "web" | "app" = "web") =>
  SELF.fetch(new Request(BASE + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": ua }, body: JSON.stringify({ username: "admin", password: "a-very-strong-password", client }) }));
const alerts = async () => (await DB.prepare("SELECT title, body FROM app_notifications WHERE kind = 'security' ORDER BY id").all<{ title: string; body: string }>()).results;

describe("«دخول من جهاز جديد»", () => {
  beforeEach(async () => {
    await resetDb();
    await SELF.fetch(new Request(BASE + "/api/auth/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }) }));
  });

  it("the first device is remembered quietly; the same one again says nothing; a new one alerts the account", async () => {
    expect((await login(CHROME_WIN)).status).toBe(200);
    expect(await alerts()).toEqual([]); // the account's first device
    expect((await login(CHROME_WIN)).status).toBe(200);
    expect(await alerts()).toEqual([]); // known device
    expect((await login(SAFARI_IPHONE)).status).toBe(200);
    const a = await alerts();
    expect(a).toHaveLength(1);
    expect(a[0].title).toContain("دخول جديد");
    expect(a[0].body).toContain("Safari على iPhone");
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM known_devices").first<{ n: number }>())!.n).toBe(2);
  });

  it("with a confirmed email the holder is told by email only; the bell steps in when the email fails, and for a staff login", async () => {
    const env = { ...TEST_ENV, DB, RESEND_API_KEY: "test_key" } as any;
    let ok = true;
    const mails: string[] = [];
    vi.stubGlobal("fetch", async (_: unknown, init?: RequestInit) => {
      if (ok) mails.push(String(JSON.parse(String(init?.body)).to));
      return new Response(JSON.stringify(ok ? { id: "m1" } : { message: "no" }), { status: ok ? 200 : 422 });
    });
    try {
      const id = (await DB.prepare("SELECT id FROM admin_users").first<{ id: number }>())!.id;
      const u = { id, username: "admin", tenant_id: 1, email: "a@example.com", email_verified_at: 1, role: null as string | null };
      expect(await noteLogin(env, u, "web", CHROME_WIN, "SA")).toBe("first");
      expect(await noteLogin(env, u, "web", SAFARI_IPHONE, "YE")).toBe("new");
      expect(mails).toEqual(["a@example.com"]);
      expect(await alerts()).toEqual([]);
      ok = false;
      await noteLogin(env, u, "device", SAFARI_IPHONE, "YE");
      expect(await alerts()).toHaveLength(1);
      ok = true;
      await noteLogin(env, { ...u, role: "staff" }, "device", CHROME_WIN, "SA");
      expect(mails).toHaveLength(2);
      expect(await alerts()).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a wrong password remembers nothing and alerts nothing", async () => {
    await login(CHROME_WIN);
    const bad = await SELF.fetch(new Request(BASE + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": SAFARI_IPHONE }, body: JSON.stringify({ username: "admin", password: "wrong-password-123", client: "app" }) }));
    expect(bad.status).toBe(401);
    expect(await alerts()).toEqual([]);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM known_devices").first<{ n: number }>())!.n).toBe(1);
  });

  it("names the device from the browser and the system (the phone app says so)", () => {
    expect(deviceLabel("web", CHROME_WIN).label).toBe("Chrome على Windows");
    expect(deviceLabel("web", SAFARI_IPHONE).label).toBe("Safari على iPhone");
    expect(deviceLabel("device", "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36").label).toBe("تطبيق شيّك على Android");
    expect(deviceLabel("web", "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0").label).toBe("Edge على Windows");
  });
});
