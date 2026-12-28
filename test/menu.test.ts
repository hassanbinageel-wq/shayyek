import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { MENU_PAGES, parsePins, pinsToSave, visiblePins } from "../src/shared/nav";
import { DB, resetDb, seedAccount } from "./helpers";

const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request("https://hsn.example.workers.dev" + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
const login = async (u: string, p: string): Promise<H> => ({ Authorization: `Bearer ${(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).body.token}` });
const PW = "another-strong-password";
const pins = async (h: H) => (await call("/api/auth/me", h)).body.menu_pins;
let OWNER: H, A: H, B: H;

describe("«المزيد»: each login's own big cards", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
    await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
    OWNER = await login("admin", "a-very-strong-password");
    for (const u of ["shop_a", "shop_b"]) await call("/api/owner/tenants", OWNER, "POST", { name: u, username: u, password: PW });
    [A, B] = [await login("shop_a", PW), await login("shop_b", PW)];
  });

  it("saves the order on the login: another phone of the same login sees it, no other login does", async () => {
    expect(await pins(A)).toBeNull();
    expect((await call("/api/auth/menu", A, "PUT", { pins: ["/inbox", "/campaigns"] })).status).toBe(200);
    expect(await pins(A)).toEqual(["/inbox", "/campaigns"]);
    expect(await pins(await login("shop_a", PW))).toEqual(["/inbox", "/campaigns"]);
    expect(await pins(B)).toBeNull();
    expect(await pins(OWNER)).toBeNull();
    await call("/api/auth/menu", A, "PUT", { pins: null });
    expect(await pins(A)).toBeNull();
  });

  it("a staff login arranges its own menu, not the account holder's", async () => {
    await DB.prepare("INSERT INTO admin_users (username, password_hash, tenant_id, role, perms, created_at, updated_at) SELECT 'helper', password_hash, tenant_id, 'staff', '[\"inbox\"]', 1, 1 FROM admin_users WHERE username = 'shop_a'").run();
    const S = await login("helper", PW);
    expect((await call("/api/auth/menu", S, "PUT", { pins: ["/inbox"] })).status).toBe(200);
    expect(await pins(S)).toEqual(["/inbox"]);
    expect(await pins(A)).toBeNull();
  });

  it("refuses unknown, repeated, empty or too many sections, and anyone signed out", async () => {
    for (const bad of [["/evil"], ["/inbox", "/inbox"], [], ["/inbox", "/logs", "/draws", "/store", "/staff"], "x"]) expect((await call("/api/auth/menu", A, "PUT", { pins: bad })).status).toBe(422);
    expect((await call("/api/auth/menu", {}, "PUT", { pins: ["/inbox"] })).status).toBe(401);
    expect(await pins(A)).toBeNull();
  });
});

describe("which cards show", () => {
  const all = [...MENU_PAGES] as string[];
  it("the original order, the saved one, and only what the login can open", () => {
    expect(visiblePins(null, all, false)).toEqual(["/campaigns", "/schedule", "/draws", "/quick-replies"]);
    expect(visiblePins(null, all, true)).toEqual(["/owner", "/owner-support", "/campaigns", "/analytics"]);
    expect(visiblePins(["/logs", "/inbox"], all, false)).toEqual(["/logs", "/inbox"]);
    expect(visiblePins(["/logs", "/inbox"], ["/inbox", "/settings"], false)).toEqual(["/inbox"]);
    expect(visiblePins(null, ["/logs", "/settings"], false)).toEqual(["/logs"]);
  });
  it("saving the original order stores nothing; a section this device can't show is kept", () => {
    expect(pinsToSave(["/campaigns", "/schedule", "/draws", "/quick-replies"], ["/logs"], all, false)).toBeNull();
    expect(pinsToSave(["/inbox"], ["/download"], all.filter((p) => p !== "/download"), false)).toEqual(["/inbox", "/download"]);
  });
  it("an unreadable saved value is the original order", () => {
    expect(parsePins("{bad")).toBeNull();
    expect(parsePins('["/inbox","/gone"]')).toEqual(["/inbox"]);
  });
});
