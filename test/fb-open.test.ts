import { applyD1Migrations, env } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb } from "./helpers";
import { cleanup } from "../src/worker/index";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, text: await r.text() };
}
const j = (r: { text: string }) => JSON.parse(r.text);
const login = async (u: string, p: string): Promise<H> => ({ Authorization: `Bearer ${j(await call("/api/auth/login", {}, "POST", { username: u, password: p, client: "app" })).token}` });
const DAY = 86_400_000;
const NOW = Date.now();

let OWNER: H, A: H, tA = 0, tB = 0;
beforeEach(async () => {
  await resetDb();
  await DB.batch(["facebook_events", "fb_messages", "fb_participants", "facebook_replies", "facebook_pages"].map((t) => DB.prepare(`DELETE FROM ${t}`)));
  await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
  OWNER = await login("admin", "a-very-strong-password");
  tA = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).id;
  tB = j(await call("/api/owner/tenants", OWNER, "POST", { name: "متجر ب", username: "shop_b", password: "another-strong-password" })).id;
  A = await login("shop_a", "another-strong-password");
});

/** One Page with a comment event, a Messenger conversation and a reply, all `at`. */
async function seed(tenant: number, page: string, at: number) {
  await DB.prepare("INSERT OR IGNORE INTO facebook_pages (tenant_id, page_id, status, updated_at) VALUES (?, ?, 'active', 0)").bind(tenant, page).run();
  await DB.prepare("INSERT INTO facebook_events (page_id, kind, payload, received_at) VALUES (?, 'feed', '{\"text\":\"خاص\"}', ?)").bind(page, at).run();
  const p = await DB.prepare("INSERT INTO fb_participants (tenant_id, page_id, psid, name, last_message_at, created_at) VALUES (?, ?, ?, 'شخص', ?, ?) RETURNING id").bind(tenant, page, `u${at}`, at, at).first<{ id: number }>();
  await DB.prepare("INSERT INTO fb_messages (participant_id, direction, source, text, created_at) VALUES (?, 'in', 'user', 'رسالة', ?)").bind(p!.id, at).run();
  await DB.prepare("INSERT INTO facebook_replies (tenant_id, page_id, comment_id, from_id, keyword, created_at) VALUES (?, ?, ?, 'u1', 'السعر', ?)").bind(tenant, page, `${page}_${at}`, at).run();
}
const counts = async (tenant: number, page: string) =>
  Promise.all(
    [
      DB.prepare("SELECT COUNT(*) AS n FROM facebook_events WHERE page_id = ?").bind(page),
      DB.prepare("SELECT COUNT(*) AS n FROM fb_messages WHERE participant_id IN (SELECT id FROM fb_participants WHERE tenant_id = ?)").bind(tenant),
      DB.prepare("SELECT COUNT(*) AS n FROM fb_participants WHERE tenant_id = ?").bind(tenant),
      DB.prepare("SELECT COUNT(*) AS n FROM facebook_replies WHERE tenant_id = ?").bind(tenant),
    ].map(async (q) => (await q.first<{ n: number }>())!.n),
  );

describe("Facebook opened to every customer", () => {
  it("the migration opens Facebook for the top plan only, and closes the extras given to chosen customers", async () => {
    await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "max", days: 30 });
    await call(`/api/owner/tenants/${tB}/plan`, OWNER, "POST", { plan_id: "basic", days: 30 });
    await call(`/api/owner/tenants/${tA}/facebook-extras`, OWNER, "POST", { allowed: true });
    await call("/api/owner/settings", OWNER, "PUT", { facebook_customers: false });
    expect(j(await call("/api/facebook", A)).open).toBe(false);
    const m = (env as any).TEST_MIGRATIONS.filter((x: any) => x.name.startsWith("0099_"));
    expect(m).toHaveLength(1);
    await applyD1Migrations(DB, m, "again");
    expect(j(await call("/api/facebook", A))).toMatchObject({ open: true, allowed: true, extras: { open: false, posts: false, insights: false } });
    expect(j(await call("/api/facebook", await login("shop_b", "another-strong-password")))).toMatchObject({ open: true, allowed: false });
    expect(j(await call("/api/public/plans")).hidden_features).toEqual(["whatsapp"]);
    const scope = new URL(j(await call("/api/facebook/connect", A, "POST", {})).url).searchParams.get("scope")!;
    expect(scope).toContain("pages_messaging");
    expect(scope).not.toMatch(/pages_manage_posts|read_insights/);
  });
});

describe("Facebook data follows the customer's retention and deletion", () => {
  it("old comments and Messenger messages are deleted after the retention period; recent ones stay", async () => {
    await seed(tA, "PA", NOW - 100 * DAY);
    await seed(tA, "PA", NOW - DAY);
    await cleanup(DB, NOW);
    expect(await counts(tA, "PA")).toEqual([1, 1, 1, 1]);
  });

  it("each customer's own period applies: a longer one keeps the other customer's data", async () => {
    await seed(tA, "PA", NOW - 100 * DAY);
    await seed(tB, "PB", NOW - 100 * DAY);
    await DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, '200', 0)").bind(`t${tB}:retention_days`).run();
    await cleanup(DB, NOW);
    expect(await counts(tA, "PA")).toEqual([0, 0, 0, 0]);
    expect(await counts(tB, "PB")).toEqual([1, 1, 1, 1]);
  });

  it("«حذف البيانات» removes the caller's Facebook conversations only, and keeps what stops a second reply", async () => {
    await seed(tA, "PA", NOW - DAY);
    await seed(tB, "PB", NOW - DAY);
    expect((await call("/api/data/delete", A, "POST", { scope: "all_personal", confirm: "DELETE" })).status).toBe(200);
    expect(await counts(tA, "PA")).toEqual([0, 0, 0, 1]);
    expect(await DB.prepare("SELECT from_id, keyword FROM facebook_replies WHERE tenant_id = ?").bind(tA).first()).toEqual({ from_id: "", keyword: null });
    expect(await counts(tB, "PB")).toEqual([1, 1, 1, 1]);
    expect(await DB.prepare("SELECT from_id FROM facebook_replies WHERE tenant_id = ?").bind(tB).first()).toEqual({ from_id: "u1" });
  });

  it("WhatsApp conversations follow the same retention and deletion, for the caller only", async () => {
    await DB.batch(["whatsapp_events", "wa_messages", "wa_participants", "whatsapp_replies", "whatsapp_accounts"].map((x) => DB.prepare(`DELETE FROM ${x}`)));
    const wa = async (tenant: number, phone: string, at: number) => {
      await DB.prepare("INSERT OR IGNORE INTO whatsapp_accounts (tenant_id, waba_id, phone_number_id, status, updated_at) VALUES (?, ?, ?, 'active', 0)").bind(tenant, `w${phone}`, phone).run();
      await DB.prepare("INSERT INTO whatsapp_events (phone_number_id, kind, payload, received_at) VALUES (?, 'message', '{}', ?)").bind(phone, at).run();
      const p = await DB.prepare("INSERT INTO wa_participants (tenant_id, phone_number_id, user_id, last_message_at, created_at) VALUES (?, ?, ?, ?, ?) RETURNING id").bind(tenant, phone, `u${at}`, at, at).first<{ id: number }>();
      await DB.prepare("INSERT INTO wa_messages (participant_id, direction, source, text, created_at) VALUES (?, 'in', 'user', 'رسالة', ?)").bind(p!.id, at).run();
      await DB.prepare("INSERT INTO whatsapp_replies (tenant_id, phone_number_id, mid, user_id, created_at) VALUES (?, ?, ?, 'u1', ?)").bind(tenant, phone, `${phone}_${at}`, at).run();
    };
    const n = async (tenant: number, phone: string) =>
      Promise.all(
        [
          DB.prepare("SELECT COUNT(*) AS n FROM whatsapp_events WHERE phone_number_id = ?").bind(phone),
          DB.prepare("SELECT COUNT(*) AS n FROM wa_messages WHERE participant_id IN (SELECT id FROM wa_participants WHERE tenant_id = ?)").bind(tenant),
          DB.prepare("SELECT COUNT(*) AS n FROM wa_participants WHERE tenant_id = ?").bind(tenant),
          DB.prepare("SELECT COUNT(*) AS n FROM whatsapp_replies WHERE tenant_id = ?").bind(tenant),
        ].map(async (q) => (await q.first<{ n: number }>())!.n),
      );
    await wa(tA, "11", NOW - 100 * DAY);
    await wa(tA, "11", NOW - DAY);
    await wa(tB, "22", NOW - DAY);
    await cleanup(DB, NOW);
    expect(await n(tA, "11")).toEqual([1, 1, 1, 1]);
    expect((await call("/api/data/delete", A, "POST", { scope: "all_personal", confirm: "DELETE" })).status).toBe(200);
    expect(await n(tA, "11")).toEqual([0, 0, 0, 1]);
    expect(await n(tB, "22")).toEqual([1, 1, 1, 1]);
  });
});
