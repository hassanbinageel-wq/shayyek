import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, TEST_ENV } from "./helpers";
import { missingScopes, runScopeAlerts, scopeAlertResolved, SCOPE_ALERT_DELAY_MS } from "../src/worker/services/scopealert";

const NOW = Date.UTC(2026, 11, 24, 18, 0);
const FULL = ["instagram_business_basic", "instagram_business_manage_messages", "instagram_business_manage_comments"];

async function customer(name: string) {
  return (await DB.prepare("INSERT INTO tenants (name, is_owner, status, created_at, updated_at) VALUES (?, 0, 'active', ?, ?) RETURNING id").bind(name, NOW, NOW).first<any>()).id as number;
}
async function account(tenantId: number, ig: string, scopes: string[], connectedAt: number) {
  await DB.prepare(
    `INSERT INTO instagram_accounts (tenant_id, ig_user_id, app_scoped_id, username, status, token_ciphertext, token_iv, scopes, connected_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', 'x', 'y', ?, ?, ?, ?)`,
  ).bind(tenantId, ig, `as_${ig}`, `user_${ig}`, JSON.stringify(scopes), connectedAt, connectedAt, connectedAt).run();
}
const bell = async (t: number) => (await DB.prepare("SELECT kind, title, body, link FROM app_notifications WHERE tenant_id = ? ORDER BY id").bind(t).all<any>()).results;

beforeEach(resetDb);

describe("«صلاحيات ناقصة»: one automatic message 15 minutes after connecting", () => {
  it("waits 15 minutes, tells the customer once, and tells the owner it went", async () => {
    const a = await customer("متجر أ");
    const b = await customer("متجر ب");
    await account(a, "101", ["instagram_business_basic"], NOW - 5 * 60_000);
    await account(b, "102", FULL, NOW - 60 * 60_000);
    expect(await runScopeAlerts(TEST_ENV, NOW)).toBe(0); // only 5 minutes: time to notice and reconnect
    expect(await runScopeAlerts(TEST_ENV, NOW + SCOPE_ALERT_DELAY_MS)).toBe(1);
    expect(await runScopeAlerts(TEST_ENV, NOW + SCOPE_ALERT_DELAY_MS + 60_000)).toBe(0); // once
    const n = await bell(a);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "message", link: "/connection" });
    expect(n[0].title).toContain("@user_101");
    expect(n[0].body).toContain("الرد على الرسائل والرد على التعليقات");
    expect(await bell(b)).toEqual([]); // nothing missing
    const owner = (await bell(1)).map((x: any) => x.title);
    expect(owner).toEqual(["📨 أرسلنا لـ متجر أ (@user_101) تنبيه الصلاحيات الناقصة"]);
    // the owner's message log holds it, like one sent by hand
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM owner_message_receipts WHERE tenant_id = ?").bind(a).first<any>()).n).toBe(1);
  });

  it("the owner hears when a customer who was told reconnects with everything", async () => {
    const a = await customer("متجر أ");
    await scopeAlertResolved(TEST_ENV, a, null, FULL, "user_101"); // never told: nothing
    await scopeAlertResolved(TEST_ENV, a, NOW, ["instagram_business_basic"], "user_101"); // still missing: nothing
    expect(await bell(1)).toEqual([]);
    await scopeAlertResolved(TEST_ENV, a, NOW, FULL, "user_101");
    expect((await bell(1)).map((x: any) => x.title)).toEqual(["✅ متجر أ (@user_101) أعاد الربط وصارت الصلاحيات كاملة"]);
  });

  it("reads the stored permissions safely", () => {
    expect(missingScopes(JSON.stringify(FULL))).toEqual([]);
    expect(missingScopes(JSON.stringify(["instagram_business_basic"]))).toHaveLength(2);
    expect(missingScopes("[]")).toEqual([]); // unknown: no alert
    expect(missingScopes("not json")).toEqual([]);
  });
});
