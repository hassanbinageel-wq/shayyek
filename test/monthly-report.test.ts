import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMonthlyReport, reportOffTenant, reportOffToken, runMonthlyReports } from "../src/worker/services/monthlyreport";
import { verifyTurnstile } from "../src/worker/services/turnstile";
import { getSetting } from "../src/worker/lib/db";
import { DB, resetDb, seedAccount, seedCampaign, TEST_ENV } from "./helpers";

const ENV = { ...TEST_ENV, RESEND_API_KEY: "re_test" };
// Subscribed 16 November (09:00 Riyadh): 30-day cycles end 16 December and 15 January at 09:00 Riyadh.
const START = Date.UTC(2026, 10, 16, 6, 0);
const CYCLE = 30 * 86_400_000;
const END2 = START + 2 * CYCLE; // 15 January
const AFTER = END2 + 2 * 3_600_000; // 11:00 Riyadh that day
const DEC = Date.UTC(2026, 11, 20); // inside the cycle 16 December → 15 January

async function customer({ email = true, people = 3 } = {}) {
  const now = Date.now();
  await DB.prepare("INSERT INTO tenants (id, name, status, plan_id, plan_started_at, plan_expires_at, created_at, updated_at) VALUES (2, 'متجر فنجان', 'active', 'pro', ?, ?, ?, ?)").bind(START, START + 6 * CYCLE, now, now).run();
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

describe("«كم جابت لك شيّك» by email, every 30 days from the subscription", () => {
  it("when the customer's 30-day cycle ends: that cycle's report to the holder's confirmed email, once, with a working «إيقاف» link", async () => {
    await customer();
    const mails: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string, init: RequestInit) => {
      if (String(u).includes("resend")) mails.push(JSON.parse(String(init.body)));
      return new Response("{}", { status: 200 });
    }));
    expect(await runMonthlyReports(ENV as any, END2 - 86_400_000)).toBe(0); // the cycle is still running (and the one before had nothing)
    expect(await runMonthlyReports(ENV as any, END2 - 4 * 3_600_000 + 4 * 86_400_000)).toBe(0); // night in Riyadh
    expect(await runMonthlyReports(ENV as any, AFTER)).toBe(1);
    expect(mails).toHaveLength(1);
    expect(JSON.stringify(mails[0].to)).toContain("owner@finjan.example");
    expect(String(mails[0].subject)).toContain("آخر 30 يوم");
    expect(String(mails[0].subject)).toContain("3 شخص");
    expect(String(mails[0].html)).toContain("رابط المنتج");
    expect(String(mails[0].html)).toContain("من 16 ديسمبر إلى 15 يناير");
    expect(await runMonthlyReports(ENV as any, AFTER + 60_000)).toBe(0); // once per cycle

    const link = String(mails[0].text).match(/report-off\?t=([^\s]+)/)![1];
    const r = await (exports as any).default.fetch(new Request(`https://hsn.example.workers.dev/api/public/report-off?t=${link}`));
    expect(r.status).toBe(200);
    expect(await getSetting(DB, 2, "monthly_report_email", true)).toBe(false);
  });

  it("nothing for a cycle without activity, without a confirmed email, or after «إيقاف»", async () => {
    await customer({ people: 0 });
    expect(await buildMonthlyReport(ENV as any, 2, END2 - CYCLE, END2, null, AFTER)).toBeNull();
    const f = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", f);
    expect(await runMonthlyReports(ENV as any, AFTER)).toBe(0);
    await resetDb();
    await customer({ email: false });
    expect(await runMonthlyReports(ENV as any, AFTER)).toBe(0);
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
