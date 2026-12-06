import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, TEST_ENV } from "./helpers";
import { notifyEndedSubscriptions, remindExpiringSubscriptions } from "../src/worker/services/notify";

const DAY = 86_400_000;
async function tenant(name: string, expires: number | null) {
  const now = Date.now();
  const r = await DB.prepare("INSERT INTO tenants (name, status, is_owner, plan_id, plan_expires_at, created_at, updated_at) VALUES (?, 'active', 0, 'basic', ?, ?, ?)").bind(name, expires, now, now).run();
  return Number(r.meta.last_row_id);
}
const bell = async (id: number) => (await DB.prepare("SELECT title, link FROM app_notifications WHERE tenant_id = ? ORDER BY id").bind(id).all<any>()).results;

beforeEach(resetDb);

describe("subscription end notices", () => {
  it("reminder before the end says renew, with no activation-code wording, and opens «اشتراكي»", async () => {
    const now = Date.now();
    const a = await tenant("أ", now + 1.5 * DAY);
    await remindExpiringSubscriptions(TEST_ENV, now);
    const n = await bell(a);
    expect(n).toHaveLength(1);
    expect(n[0].title).toBe("⏳ اشتراكك ينتهي بعد يومين — جدّد اشتراكك الحين عشان ما تتوقف الردود.");
    expect(n[0].title).not.toContain("كود");
    expect(n[0].link).toBe("/subscription");
  });

  it("an ended subscription is told once per end date, only that customer, and again after a renewal ends", async () => {
    const now = Date.now();
    const ended = await tenant("انتهى", now - 60_000);
    const other = await tenant("شغال", now + 20 * DAY);
    const old = await tenant("قديم", now - 10 * DAY);
    expect(await notifyEndedSubscriptions(TEST_ENV, now)).toBe(1);
    await notifyEndedSubscriptions(TEST_ENV, now + 600_000);
    const n = await bell(ended);
    expect(n.map((x) => x.title)).toEqual(["⛔ انتهى اشتراكك — جدّد اشتراكك وترجع ردودك تشتغل على طول."]);
    expect(n[0].link).toBe("/subscription");
    expect(await bell(other)).toHaveLength(0);
    expect(await bell(old)).toHaveLength(0);

    // renewed, then ended again → a new notice
    const end2 = now + 5 * DAY;
    await DB.prepare("UPDATE tenants SET plan_expires_at = ? WHERE id = ?").bind(end2, ended).run();
    await notifyEndedSubscriptions(TEST_ENV, now + DAY);
    expect(await bell(ended)).toHaveLength(0); // renewed: the old notice leaves the bell
    await notifyEndedSubscriptions(TEST_ENV, end2 + 60_000);
    expect((await bell(ended)).map((x) => x.title)).toEqual(["⛔ انتهى اشتراكك — جدّد اشتراكك وترجع ردودك تشتغل على طول."]);
  });
});
