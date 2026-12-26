import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMonthlyReport, reportOffTenant, reportOffToken, runMonthlyReports } from "../src/worker/services/monthlyreport";
import { verifyTurnstile } from "../src/worker/services/turnstile";
import { getSetting } from "../src/worker/lib/db";
import { DB, resetDb, seedAccount, seedCampaign, TEST_ENV } from "./helpers";

const ENV = { ...TEST_ENV, RESEND_API_KEY: "re_test" };
const JAN1 = Date.UTC(2027, 0, 1, 8, 0); // 11:00 in Riyadh on 1 January
const DEC = Date.UTC(2026, 11, 15);

async function customer({ email = true, people = 3 } = {}) {
  const now = Date.now();
  await DB.prepare("INSERT INTO tenants (id, name, status, plan_id, plan_expires_at, created_at, updated_at) VALUES (2, 'متجر فنجان', 'active', 'pro', ?, ?, ?)").bind(JAN1 + 30 * 86_400_000, now, now).run();
  await DB.prepare("INSERT INTO admin_users (username, password_hash, tenant_id, email, email_verified_at, created_at, updated_at) VALUES ('finjan', 'x', 2, ?, ?, ?, ?)")
    .bind("owner@finjan.example", email ? now : null, now, now).run();
  const acc = await seedAccount({ username: "finjan.house" });
  const cid = await seedCampaign({ name: "رابط المنتج" });
  await DB.prepare("UPDATE instagram_accounts SET tenant_id = 2").run();
  await DB.prepare("UPDATE campaigns SET tenant_id = 2").run();
  for (let i = 1; i <= people; i++) {
    const p = await DB.prepare("INSERT INTO participants (account_id, igsid, created_at, updated_at) VALUES (?, ?, ?, ?) RETURNING id").bind(acc, `u${i}`, DEC, DEC).first<{ id: number }>();
    await DB.prepare(
      "INSERT INTO conversation_flows (account_id, campaign_id, participant_id, trigger_type, state, start_token, verify_token, link_clicks, created_at, updated_at) VALUES (?, ?, ?, 'comment', 'content_sent', ?, ?, ?, ?, ?)",
    ).bind(acc, cid, p!.id, `s${i}`, `v${i}`, i === 1 ? 1 : 0, DEC, DEC).run();
  }
}

beforeEach(resetDb);
afterEach(() => vi.unstubAllGlobals());

describe("«كم جابت لك شيّك» by email", () => {
  it("on the 1st: last month's report to the holder's confirmed email, once, with a working «إيقاف» link", async () => {
    await customer();
    const mails: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init: RequestInit) => {
      if (String(u).includes("resend")) mails.push(JSON.parse(String(init.body)));
      return new Response("{}", { status: 200 });
    }));
    expect(await runMonthlyReports(ENV as any, Date.UTC(2026, 11, 20))).toBe(0); // not the start of a month
    expect(await runMonthlyReports(ENV as any, JAN1)).toBe(1);
    expect(mails).toHaveLength(1);
    expect(JSON.stringify(mails[0].to)).toContain("owner@finjan.example");
    expect(String(mails[0].subject)).toContain("ديسمبر");
    expect(String(mails[0].subject)).toContain("3 شخص");
    expect(String(mails[0].html)).toContain("رابط المنتج");
    expect(await runMonthlyReports(ENV as any, JAN1 + 60_000)).toBe(0); // once a month

    const link = String(mails[0].text).match(/report-off\?t=([^\s]+)/)![1];
    const r = await (exports as any).default.fetch(new Request(`https://hsn.example.workers.dev/api/public/report-off?t=${link}`));
    expect(r.status).toBe(200);
    expect(await getSetting(DB, 2, "monthly_report_email", true)).toBe(false);
  });

  it("nothing for a month without activity, without a confirmed email, or after «إيقاف»", async () => {
    await customer({ people: 0 });
    expect(await buildMonthlyReport(ENV as any, 2, JAN1)).toBeNull();
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    expect(await runMonthlyReports(ENV as any, JAN1)).toBe(0);
    await resetDb();
    await customer({ email: false });
    expect(await runMonthlyReports(ENV as any, JAN1)).toBe(0);
    expect(f).not.toHaveBeenCalled();
  });

  it("the «إيقاف» link only works for its own customer", async () => {
    const t = await reportOffToken(ENV as any, 2);
    expect(await reportOffTenant(ENV as any, t)).toBe(2);
    expect(await reportOffTenant(ENV as any, t.replace(/^2\./, "3."))).toBeNull();
    expect(await reportOffTenant(ENV as any, "2.deadbeef")).toBeNull();
  });
});

describe("«تحقق أنك إنسان» (Turnstile)", () => {
  it("off without keys; with keys it asks Cloudflare and needs a token", async () => {
    expect(await verifyTurnstile(TEST_ENV, null, "1.2.3.4")).toBe(true);
    const on = { ...TEST_ENV, TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret" };
    expect(await verifyTurnstile(on, null, "1.2.3.4")).toBe(false);
    const ok = vi.fn(async () => new Response('{"success":true}'));
    expect(await verifyTurnstile(on, "tok", "1.2.3.4", ok as any)).toBe(true);
    expect(String((ok.mock.calls[0] as any)[1].body)).toContain("secret=secret");
    const bad = vi.fn(async () => new Response('{"success":false}'));
    expect(await verifyTurnstile(on, "tok", "1.2.3.4", bad as any)).toBe(false);
  });
});
