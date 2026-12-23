import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb } from "./helpers";
import { parseLimits } from "../src/worker/services/plans";
import { setSetting } from "../src/worker/lib/db";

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

let OWNER: H, A: H, tA = 0;
beforeEach(async () => {
  await resetDb();
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).body.id;
  A = await login("shop_a", "another-strong-password");
});

const savePlan = async (id: string, limits: Record<string, unknown>) => {
  const plan = (await call("/api/owner/plans", OWNER)).body.find((p: any) => p.id === id);
  return call(`/api/owner/plans/${id}`, OWNER, "PUT", { name: plan.name, price_label: plan.price_label ?? undefined, description: plan.description ?? undefined, active: true, limits: { ...plan.limits, ...limits } });
};

describe("plan features", () => {
  it("a plan from before the wheel had its own switch keeps it with its draws", () => {
    expect(parseLimits(JSON.stringify({ draws_per_month: 1 })).wheel).toBe(true);
    expect(parseLimits(JSON.stringify({ draws_per_month: 0 })).wheel).toBe(false);
    expect(parseLimits(JSON.stringify({ draws_per_month: 0, wheel: true })).wheel).toBe(true);
    expect(parseLimits(JSON.stringify({ draws_per_month: null, wheel: false })).wheel).toBe(false);
  });

  it("saving a plan keeps Facebook, WhatsApp and the wheel, and subscribers get the change at once", async () => {
    await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "basic", days: 30 });
    // the wheel without draws
    expect((await savePlan("basic", { draws_per_month: 0, wheel: true, facebook: true, whatsapp: true })).status).toBe(200);
    const saved = parseLimits((await DB.prepare("SELECT limits FROM plans WHERE id = 'basic'").first<any>()).limits);
    expect(saved).toMatchObject({ draws_per_month: 0, wheel: true, facebook: true, whatsapp: true });
    expect((await call("/api/wheels", A)).body.allowed).toBe(true); // already subscribed: no action needed
    // draws without the wheel; unlimited draws (empty = null)
    await savePlan("basic", { draws_per_month: null, wheel: false });
    expect((await call("/api/wheels", A)).body.allowed).toBe(false);
    expect(parseLimits((await DB.prepare("SELECT limits FROM plans WHERE id = 'basic'").first<any>()).limits).draws_per_month).toBeNull();
  });
  it("the ready «تحديث التطبيق» message reaches an owner who already saved their own list, once", async () => {
    await setSetting(DB, 1, "message_templates", { notice: [{ label: "x", title: "x", body: "x", link: "/", days: 3 }], private: [] });
    const t = (await call("/api/owner/message-templates", OWNER)).body.templates;
    expect(t.notice.map((x: any) => x.label)).toEqual(["تحديث التطبيق", "x"]);
    expect(t.notice[0].link).toBe("/download");
    expect(t.private.some((x: any) => x.label === "تحديث التطبيق")).toBe(true);
    // deleting it afterwards sticks
    await setSetting(DB, 1, "message_templates", { notice: [], private: [] });
    expect((await call("/api/owner/message-templates", OWNER)).body.templates.notice).toEqual([]);
  });
  it("the app version says where to download the latest app: the owner's link, else this domain's APK", async () => {
    expect((await call("/api/app/version")).body.apk_url).toBe(`${BASE}/app.apk`);
    await setSetting(DB, 1, "app_download_url", "https://example.com/shayyek.apk");
    expect((await call("/api/app/version")).body.apk_url).toBe("https://example.com/shayyek.apk");
  });
});
