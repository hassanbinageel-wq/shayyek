import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, TEST_ENV } from "./helpers";
import { parseRdap } from "../src/worker/services/domain";
import { cloudflareUsage } from "../src/worker/services/cfusage";
import { platformUsage } from "../src/worker/services/usage";

beforeEach(resetDb);

describe("usage: domain and exact Cloudflare figures", () => {
  it("reads registration / expiry / registrar from an RDAP record", () => {
    const d = parseRdap("hsnreply.online", {
      events: [{ eventAction: "registration", eventDate: "2026-09-20T10:00:00Z" }, { eventAction: "expiration", eventDate: "2027-09-20T10:00:00Z" }],
      entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "Cloudflare, Inc."]]] }],
    });
    expect(d).toMatchObject({ registered_at: Date.parse("2026-09-20T10:00:00Z"), expires_at: Date.parse("2027-09-20T10:00:00Z"), registrar: "Cloudflare, Inc." });
    expect(parseRdap("x.online", {}).expires_at).toBeNull();
  });

  it("uses Cloudflare's numbers when the token is set, and keeps estimates for a dataset that fails", async () => {
    const env = { ...TEST_ENV, CF_ANALYTICS_TOKEN: "t", CF_ACCOUNT_ID: "a".repeat(32) };
    const fake = (async (_u: string, init: RequestInit) => {
      const q = JSON.parse(String(init.body)).query as string;
      const acc = (x: unknown) => new Response(JSON.stringify({ data: { viewer: { accounts: [x] } } }));
      if (q.includes("workersInvocationsAdaptive")) return acc({ workersInvocationsAdaptive: [{ sum: { requests: 1200 } }, { sum: { requests: 300 } }] });
      if (q.includes("d1AnalyticsAdaptiveGroups")) return acc({ d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead: 250000, rowsWritten: 4000 } }] });
      if (q.includes("d1StorageAdaptiveGroups")) return acc({ d1StorageAdaptiveGroups: [{ max: { databaseSizeBytes: 12_000_000 } }] });
      if (q.includes("r2OperationsAdaptiveGroups"))
        return acc({ r2OperationsAdaptiveGroups: [{ sum: { requests: 7 }, dimensions: { actionType: "PutObject" } }, { sum: { requests: 20 }, dimensions: { actionType: "GetObject" } }, { sum: { requests: 5 }, dimensions: { actionType: "DeleteObject" } }] });
      return new Response(JSON.stringify({ errors: [{ message: "unknown field" }] }));
    }) as unknown as typeof fetch;
    const cf = await cloudflareUsage(env, Date.now(), true, fake);
    expect(cf).toMatchObject({ requests_today: 1500, d1_rows_read_today: 250000, d1_rows_written_today: 4000, d1_size_bytes: 12_000_000, r2_class_a_month: 7, r2_class_b_month: 20 });
    expect(cf!.errors.length).toBe(1); // r2 storage failed
    const u = await platformUsage(DB, true, Date.now(), cf);
    const by = Object.fromEntries(u.meters.map((m) => [m.key, m]));
    expect(by.requests).toMatchObject({ used: 1500, estimate: false });
    expect(by.reads).toMatchObject({ used: 250000, limit: 5_000_000, pct: 5 });
    expect(by.writes.estimate).toBe(false);
    expect(by.r2_size.estimate).toBe(false); // from the system's own records
    // cached for 10 minutes: no second call
    let calls = 0;
    await cloudflareUsage(env, Date.now(), false, (async () => (calls++, new Response("{}"))) as unknown as typeof fetch);
    expect(calls).toBe(0);
    // without a token: no Cloudflare figures at all
    expect(await cloudflareUsage(TEST_ENV)).toBeNull();
  });
});

describe("usage on Cloudflare Workers Paid", () => {
  beforeEach(async () => {
    await resetDb();
    await DB.prepare("DELETE FROM app_settings WHERE key LIKE '%cf_paid_since%'").run();
  });

  it("the plan is paid once its start day is set; the billing cycle renews on the same day each month", async () => {
    const { cfPlan } = await import("../src/worker/services/usage");
    expect((await cfPlan(DB)).paid).toBe(false);
    const since = Date.UTC(2026, 11, 11, 12);
    await DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('cf_paid_since', ?, 0)").bind(JSON.stringify(since)).run();
    const p = await cfPlan(DB, Date.UTC(2027, 1, 20));
    expect(p.paid).toBe(true);
    expect(new Date(p.cycleStart!).toISOString().slice(0, 10)).toBe("2027-02-11");
    expect(new Date(p.cycleEnd!).toISOString().slice(0, 10)).toBe("2027-03-11");
  });

  it("paid meters are monthly against what the plan includes (not the free daily limits)", async () => {
    const cf = { at: Date.now(), errors: [], requests_month: 1_000_000, d1_rows_read_month: 2_500_000_000, d1_rows_written_month: 5_000_000, d1_size_bytes: 1024 ** 3 };
    const u = await platformUsage(DB, false, Date.now(), cf as any, true);
    const by = Object.fromEntries(u.meters.map((m) => [m.key, m]));
    expect(u.paid).toBe(true);
    expect(by.requests).toMatchObject({ period: "month", limit: 10_000_000, pct: 10 });
    expect(by.reads).toMatchObject({ period: "month", limit: 25_000_000_000, pct: 10 });
    expect(by.writes).toMatchObject({ period: "month", limit: 50_000_000, pct: 10 });
    expect(by.d1_size).toMatchObject({ limit: 5 * 1024 ** 3, pct: 20 });
    const free = await platformUsage(DB, false, Date.now(), cf as any, false);
    expect(free.meters.find((m) => m.key === "d1_size")!.limit).toBe(500 * 1024 * 1024);
  });
});

describe("Cloudflare plan read automatically (Billing: Read)", () => {
  beforeEach(async () => {
    await resetDb();
    await DB.prepare("DELETE FROM app_settings WHERE key LIKE '%cf_subscription%' OR key LIKE '%cf_paid_since%'").run();
  });
  const env = () => ({ ...TEST_ENV, CF_ANALYTICS_TOKEN: "t", CF_ACCOUNT_ID: "a" });
  const reply = (result: unknown, success = true) => (async () => new Response(JSON.stringify({ success, result }), { status: 200 })) as any;

  it("Workers Paid with its billing period, from Cloudflare; read once a day", async () => {
    const { cfSubscription, cfPlan } = await import("../src/worker/services/usage");
    let calls = 0;
    const f = (async () => {
      calls++;
      return new Response(JSON.stringify({ success: true, result: [
        { rate_plan: { id: "free" }, state: "Paid" },
        { rate_plan: { id: "workers_paid" }, state: "Paid", current_period_start: "2026-11-17T00:00:00Z", current_period_end: "2026-12-17T00:00:00Z" },
      ] }), { status: 200 });
    }) as any;
    const now = Date.UTC(2026, 11, 12);
    const s = await cfSubscription(env(), now, false, f);
    expect(s).toMatchObject({ paid: true, start: Date.UTC(2026, 10, 17), end: Date.UTC(2026, 11, 17) });
    await cfSubscription(env(), now + 3_600_000, false, f);
    expect(calls).toBe(1);
    expect(await cfPlan(DB, now)).toMatchObject({ paid: true, source: "auto", cycleEnd: Date.UTC(2026, 11, 17) });
  });

  it("no Workers Paid → free plan; Cloudflare unreadable → the owner's typed day is used", async () => {
    const { cfSubscription, cfPlan } = await import("../src/worker/services/usage");
    expect(await cfSubscription(env(), Date.now(), true, reply([{ rate_plan: { id: "free" }, state: "Paid" }]))).toMatchObject({ paid: false });
    expect(await cfPlan(DB)).toMatchObject({ paid: false, source: "auto" });
    await DB.prepare("DELETE FROM app_settings WHERE key LIKE '%cf_subscription%'").run();
    expect(await cfSubscription(env(), Date.now(), true, reply(null, false))).toBeNull();
    await DB.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('cf_paid_since', ?, 0)").bind(JSON.stringify(Date.now() - 86_400_000)).run();
    expect(await cfPlan(DB)).toMatchObject({ paid: true, source: "manual" });
  });
});
