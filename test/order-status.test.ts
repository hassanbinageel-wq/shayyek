import { beforeEach, describe, expect, it } from "vitest";
import { DB, MockMeta, deliver, messagePayload, resetDb, seedAccount } from "./helpers";
import { orderQuery, orderStatusReply } from "../src/worker/services/orderstatus";
import { setSetting } from "../src/worker/lib/db";

async function store(tenantId: number, merchant: string) {
  const now = Date.now();
  if (tenantId !== 1) await DB.prepare("INSERT OR IGNORE INTO tenants (id, name, status, created_at, updated_at) VALUES (?, 'other', 'active', ?, ?)").bind(tenantId, now, now).run();
  return (await DB.prepare("INSERT INTO stores (tenant_id, platform, merchant_id, name, connected_at, created_at, updated_at) VALUES (?, 'salla', ?, 's', ?, ?, ?) RETURNING id").bind(tenantId, merchant, now, now, now).first<any>()).id as number;
}
async function order(storeId: number, ref: string, status: string) {
  await DB.prepare("INSERT INTO store_orders (store_id, order_id, reference, status, total, ordered_at, updated_at) VALUES (?, ?, ?, ?, 250, ?, ?)").bind(storeId, `id${ref}`, ref, status, Date.now(), Date.now()).run();
}

describe("what a message asks about orders", () => {
  it("finds an order number, a question, or nothing", () => {
    expect(orderQuery("12345678")).toEqual({ kind: "number", ref: "12345678", explicit: false });
    expect(orderQuery("#١٢٣٤٥٦٧٨")).toEqual({ kind: "number", ref: "12345678", explicit: false }); // Arabic digits
    expect(orderQuery("وين طلبي رقم 98765")).toEqual({ kind: "number", ref: "98765", explicit: true });
    expect(orderQuery("وين طلبي؟")).toEqual({ kind: "ask" });
    expect(orderQuery("حالة الطلب")).toEqual({ kind: "ask" });
    expect(orderQuery("0551234567")).toBeNull(); // a phone number
    expect(orderQuery("كم السعر؟")).toBeNull();
    expect(orderQuery("عندي 3 اسئلة")).toBeNull();
    expect(orderQuery("ابغى اطلب")).toBeNull(); // wants to order, not asking where an order is
  });
});

describe("«وين طلبي؟» replies", () => {
  let s1 = 0;
  beforeEach(async () => {
    await resetDb();
    s1 = await store(1, "m1");
    await order(s1, "12345678", "shipped");
  });

  it("stays off until the account holder turns it on", async () => {
    expect(await orderStatusReply(DB, 1, "p1", "12345678")).toBeNull();
  });

  it("reads the current status from the store when it can, and keeps it", async () => {
    await setSetting(DB, 1, "order_status_reply", true);
    const asked: string[] = [];
    // The status changed in Salla but its webhook did not arrive: the live read wins and is stored.
    const live = async (_store: number, orderId: string) => (asked.push(orderId), "delivering");
    expect(await orderStatusReply(DB, 1, "p1", "12345678", live)).toBe("طلبك رقم 12345678: جاري التوصيل 🛵");
    expect(asked.length).toBe(1);
    expect((await DB.prepare("SELECT status FROM store_orders WHERE store_id = ?").bind(s1).first<any>()).status).toBe("delivering");
    // The store cannot be read (no token, slow): the stored status is used.
    expect(await orderStatusReply(DB, 1, "p2", "12345678", async () => null)).toBe("طلبك رقم 12345678: جاري التوصيل 🛵");
    expect(await orderStatusReply(DB, 1, "p3", "12345678", async () => { throw new Error("down"); })).toBe("طلبك رقم 12345678: جاري التوصيل 🛵");
  });

  it("puts each status's own icon, and moves the first default (a fixed 📦) to it", async () => {
    await setSetting(DB, 1, "order_status_reply", true);
    await setSetting(DB, 1, "order_reply_texts", { found: "طلبك رقم {رقم_الطلب}: {الحالة} 📦" });
    expect(await orderStatusReply(DB, 1, "p1", "12345678")).toBe("طلبك رقم 12345678: تم الشحن 🚚");
    await setSetting(DB, 1, "order_reply_texts", { found: "{أيقونة} حالة طلبك: {الحالة}" });
    expect(await orderStatusReply(DB, 1, "p1", "12345678")).toBe("🚚 حالة طلبك: تم الشحن");
  });

  it("answers with the status only", async () => {
    await setSetting(DB, 1, "order_status_reply", true);
    expect(await orderStatusReply(DB, 1, "p1", "وين طلبي")).toContain("أرسل رقم طلبك");
    const r = await orderStatusReply(DB, 1, "p1", "12345678");
    expect(r).toBe("طلبك رقم 12345678: تم الشحن 🚚");
    expect(r).not.toContain("250"); // never the amount
    expect(await orderStatusReply(DB, 1, "p1", "11112222")).toBeNull(); // a bare unknown number: quiet
    expect(await orderStatusReply(DB, 1, "p1", "وين طلبي 11112222")).toContain("ما لقيت طلب");
  });

  it("uses the account holder's own wording", async () => {
    await setSetting(DB, 1, "order_status_reply", true);
    await setSetting(DB, 1, "order_reply_texts", { ask: "عطنا رقم الطلب يا غالي", found: "الطلب {رقم_الطلب} حالته: {الحالة}", missing: "" });
    expect(await orderStatusReply(DB, 1, "p1", "وين طلبي")).toBe("عطنا رقم الطلب يا غالي");
    expect(await orderStatusReply(DB, 1, "p1", "12345678")).toBe("الطلب 12345678 حالته: تم الشحن");
    expect(await orderStatusReply(DB, 1, "p1", "طلبي 99998888")).toContain("ما لقيت طلب"); // empty → the default
  });

  it("never finds another customer's order", async () => {
    const s2 = await store(2, "m2");
    await order(s2, "55556666", "delivered");
    await setSetting(DB, 1, "order_status_reply", true);
    await setSetting(DB, 2, "order_status_reply", true);
    expect(await orderStatusReply(DB, 1, "p1", "طلبي 55556666")).toContain("ما لقيت طلب");
    expect(await orderStatusReply(DB, 2, "p1", "12345678")).toBeNull();
    expect(await orderStatusReply(DB, 2, "p1", "55556666")).toBe("طلبك رقم 55556666: تم التوصيل 🎉");
  });

  it("limits lookups per person (no trying numbers one after another)", async () => {
    await setSetting(DB, 1, "order_status_reply", true);
    for (let i = 0; i < 10; i++) expect(await orderStatusReply(DB, 1, "p9", "12345678")).not.toBeNull();
    expect(await orderStatusReply(DB, 1, "p9", "12345678")).toBeNull();
    expect(await orderStatusReply(DB, 1, "other", "12345678")).not.toBeNull();
  });

  it("replies in an Instagram DM", async () => {
    await seedAccount();
    await setSetting(DB, 1, "order_status_reply", true);
    const meta = new MockMeta();
    await deliver(messagePayload({ text: "12345678" }), meta);
    const dms = meta.calls.filter((c) => c.kind === "dm");
    expect(dms.map((c) => c.text)).toEqual(["طلبك رقم 12345678: تم الشحن 🚚"]);
  });
});
