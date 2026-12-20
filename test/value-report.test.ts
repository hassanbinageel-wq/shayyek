import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb } from "./helpers";
import { monthRange, valueReport } from "../src/worker/services/growth";

const RIYADH = 180;
const NOW = Date.UTC(2026, 11, 20, 9, 0); // 20 Dec 2026, 12:00 in Riyadh

describe("the month of «كم جابت لك شيّك»", () => {
  it("is the calendar month in the customer's time zone", () => {
    const r = monthRange(RIYADH, 0, NOW);
    expect(r).toMatchObject({ y: 2026, m: 12, from: Date.UTC(2026, 10, 30, 21, 0), to: NOW });
    const last = monthRange(RIYADH, 1, NOW);
    expect(last).toMatchObject({ y: 2026, m: 11, from: Date.UTC(2026, 9, 31, 21, 0), to: Date.UTC(2026, 10, 30, 21, 0) });
    // January: the month before is December of the year before.
    expect(monthRange(RIYADH, 1, Date.UTC(2027, 0, 5))).toMatchObject({ y: 2026, m: 12 });
  });
});

describe("what the automation did in a month", () => {
  beforeEach(async () => {
    await resetDb();
    const now = Date.now();
    await DB.prepare("INSERT OR IGNORE INTO tenants (id, name, status, created_at, updated_at) VALUES (2, 'other', 'active', ?, ?)").bind(now, now).run();
    const fb = (t: number, id: string, from: string, dm: string, pub: string, at: number) =>
      DB.prepare("INSERT INTO facebook_replies (tenant_id, page_id, comment_id, from_id, dm_status, public_status, created_at) VALUES (?, 'P', ?, ?, ?, ?, ?)").bind(t, id, from, dm, pub, at).run();
    const wa = (t: number, mid: string, user: string, status: string, at: number) =>
      DB.prepare("INSERT INTO whatsapp_replies (tenant_id, phone_number_id, mid, user_id, status, created_at) VALUES (?, 'N', ?, ?, ?, ?)").bind(t, mid, user, status, at).run();
    const inDec = Date.UTC(2026, 11, 10);
    await fb(1, "c1", "u1", "sent", "sent", inDec); // 2 replies, 1 person
    await fb(1, "c2", "u1", "sent", "skipped", inDec); // same person again
    await fb(1, "c3", "u2", "failed", "skipped", inDec); // nothing sent
    await fb(1, "c4", "u3", "sent", "skipped", Date.UTC(2026, 10, 10)); // last month
    await fb(2, "c5", "u9", "sent", "sent", inDec); // another customer
    await wa(1, "m1", "w1", "sent", inDec);
    await wa(1, "m2", "w2", "sent", inDec);
    await wa(1, "m3", "w3", "failed", inDec);
    await wa(2, "m4", "w9", "sent", inDec);
  });

  it("counts people and replies of this customer only, in that month", async () => {
    const r = await valueReport(DB, 1, RIYADH, 0, NOW);
    expect(r.by_platform.facebook).toEqual({ people: 1, replies: 3 });
    expect(r.by_platform.whatsapp).toEqual({ people: 2, replies: 2 });
    expect(r.people).toBe(3);
    expect(r.replies).toBe(5);
    expect(r.hours_saved).toBe(0.1); // 5 minutes
    expect(r.store).toBeNull();
    const last = await valueReport(DB, 1, RIYADH, 1, NOW);
    expect(last.by_platform.facebook).toEqual({ people: 1, replies: 1 });
    const other = await valueReport(DB, 2, RIYADH, 0, NOW);
    expect(other.replies).toBe(3);
  });
});
