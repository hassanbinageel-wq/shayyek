import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount } from "./helpers";
import { detectTyped, normalizePhone, otherCountryFit, phoneCountry, validE164 } from "../src/shared/phone";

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
let OWNER: H;
const code = async () => (await call("/api/owner/codes", OWNER, "POST", { plan_id: "basic", days: 30, count: 1 })).body.codes[0];
async function register(username: string, phone?: string) {
  const r = await call("/api/auth/register", {}, "POST", { name: `متجر ${username}`, username, password: "another-strong-password", code: await code(), phone });
  return r;
}
const phoneOf = async (username: string) =>
  (await DB.prepare("SELECT t.phone FROM tenants t JOIN admin_users u ON u.tenant_id = t.id WHERE u.username = ?").bind(username).first<{ phone: string | null }>())?.phone ?? null;

describe("رقم الجوال", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
    await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
    OWNER = await login("admin", "a-very-strong-password");
  });

  it("normalizes what people type (leading 0, Arabic digits, spaces, a pasted code) and refuses the wrong length", () => {
    expect(normalizePhone("967", "771 234 567")).toBe("+967771234567");
    expect(normalizePhone("967", "0771234567")).toBe("+967771234567");
    expect(normalizePhone("966", "٠٥٥١٢٣٤٥٦٧")).toBe("+966551234567");
    expect(normalizePhone("966", "+966 55 123 4567")).toBe("+966551234567");
    expect(normalizePhone("966", "00966551234567")).toBe("+966551234567");
    expect(normalizePhone("966", "966551234567")).toBe("+966551234567");
    expect(normalizePhone("966", "55123")).toBeNull();
    expect(normalizePhone("966", "+967771234567")).toBeNull(); // another country's number under the Saudi code
    expect(normalizePhone("999", "551234567")).toBeNull();
    expect(phoneCountry("+967771234567")?.iso).toBe("YE");
    expect(validE164("+967771234567")).toBe("+967771234567");
    expect(validE164("+96777")).toBeNull();
  });

  it("a number typed with its code switches the country; a Yemeni number under +966 is offered the switch", () => {
    expect(detectTyped("966", "+967 77 123 4567")).toEqual({ dial: "967", local: "771234567" });
    expect(detectTyped("966", "00967771234567")).toEqual({ dial: "967", local: "771234567" });
    expect(detectTyped("966", "967771234567")).toEqual({ dial: "967", local: "771234567" });
    expect(detectTyped("966", "0551234567")).toBeNull(); // a local number stays as typed
    expect(detectTyped("967", "771234567")).toBeNull();
    expect(otherCountryFit("966", "771234567")?.iso).toBe("YE");
    expect(otherCountryFit("967", "551234567")?.iso).toBe("SA");
    expect(otherCountryFit("966", "551234567")).toBeNull();
    expect(normalizePhone("966", "771234567")).toBeNull(); // Saudi mobiles start with 5
    // Yemeni home numbers: area code (01 Sana'a, 02 Aden, 05 Hadramout…) + 6–7 digits
    expect(normalizePhone("967", "05123456")).toBe("+9675123456");
    expect(normalizePhone("967", "01234567")).toBe("+9671234567");
    expect(normalizePhone("967", "011234567")).toBe("+96711234567");
    expect(normalizePhone("967", "+967 5 123456")).toBe("+9675123456");
    expect(validE164("+9675123456")).toBe("+9675123456");
    expect(normalizePhone("967", "0512345")).toBeNull(); // too short
    expect(normalizePhone("967", "812345678")).toBeNull(); // 9 digits must be a mobile (7…)
    expect(otherCountryFit("966", "05123456")?.iso).toBe("YE");
  });

  it("sign-up stores the number; a bad one is refused before any account is made; old clients without it still sign up", async () => {
    expect((await register("shop_ye", "+967771234567")).status).toBe(200);
    expect(await phoneOf("shop_ye")).toBe("+967771234567");
    const bad = await register("shop_bad", "+96655");
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe("invalid_phone");
    expect(await DB.prepare("SELECT 1 FROM admin_users WHERE username = 'shop_bad'").first()).toBeNull();
    expect((await register("shop_old")).status).toBe(200);
    expect(await phoneOf("shop_old")).toBeNull();
  });

  it("an account without a number is asked once it logs in, then saves it; the owner sees it", async () => {
    await register("shop_old");
    const h = await login("shop_old", "another-strong-password");
    expect((await call("/api/auth/me", h)).body.needs_phone).toBe(true);
    expect((await call("/api/account/phone", h, "PUT", { phone: "+96777" })).status).toBe(422);
    const r = await call("/api/account/phone", h, "PUT", { phone: "+967 77 123 4567" });
    expect(r.status).toBe(200);
    expect(r.body.phone).toBe("+967771234567");
    expect((await call("/api/auth/me", h)).body.needs_phone).toBe(false);
    expect((await call("/api/account/phone", h)).body.phone).toBe("+967771234567");
    const list = (await call("/api/owner/tenants", OWNER)).body as any[];
    expect(list.find((t) => t.username === "shop_old").phone).toBe("+967771234567");
    // The owner's own account is never asked.
    expect((await call("/api/auth/me", OWNER)).body.needs_phone).toBe(false);
    // The audit keeps the country code, not the number.
    const a = await DB.prepare("SELECT details FROM audit_logs WHERE action = 'account.phone_added'").first<{ details: string }>();
    expect(a!.details).not.toContain("771234567");
  });

  it("each account changes only its own number; staff can't see or change it", async () => {
    await register("shop_a", "+967771111111");
    await register("shop_b", "+966551111111");
    const a = await login("shop_a", "another-strong-password");
    await call("/api/account/phone", a, "PUT", { phone: "+967772222222" });
    expect(await phoneOf("shop_a")).toBe("+967772222222");
    expect(await phoneOf("shop_b")).toBe("+966551111111");
    await DB.prepare("UPDATE plans SET limits = json_set(limits, '$.staff', 3) WHERE id = 'basic'").run();
    expect((await call("/api/staff", a, "POST", { username: "staff_a1", display_name: "مستخدم", password: "staff-strong-password-1", perms: ["inbox"] })).status).toBe(200);
    const s = await login("staff_a1", "staff-strong-password-1");
    expect((await call("/api/account/phone", s)).status).toBe(403);
    expect((await call("/api/account/phone", s, "PUT", { phone: "+967773333333" })).status).toBe(403);
    expect((await call("/api/auth/me", s)).body.needs_phone).toBe(false);
    expect(await phoneOf("shop_a")).toBe("+967772222222");
  });
});
