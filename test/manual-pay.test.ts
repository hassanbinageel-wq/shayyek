import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, resetDb, seedAccount } from "./helpers";
import { usageCycle } from "../src/worker/services/plans";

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
let PROVIDER = 0;
async function register(username: string, phone?: string) {
  const code = (await call("/api/owner/codes", OWNER, "POST", { plan_id: "basic", days: 30, count: 1 })).body.codes[0];
  expect((await call("/api/auth/register", {}, "POST", { name: `متجر ${username}`, username, password: "another-strong-password", code, phone })).status).toBe(200);
  const h = await login(username, "another-strong-password");
  const tid = (await DB.prepare("SELECT tenant_id FROM admin_users WHERE username = ?").bind(username).first<any>()).tenant_id as number;
  return { h, tid };
}
/** A fake receipt: a few PNG bytes, different per call unless the same seed is given. */
const png = (seed: string) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new TextEncoder().encode(`receipt-${seed}`)]);
async function upload(h: H, q: Record<string, string | number>, bytes: Uint8Array, mime = "image/png") {
  const qs = new URLSearchParams(Object.fromEntries(Object.entries({ provider_id: PROVIDER, ...q }).map(([k, v]) => [k, String(v)])));
  const r = await SELF.fetch(new Request(`${BASE}/api/manual-pay?${qs}`, { method: "PUT", headers: { "Content-Type": mime, ...h }, body: bytes }));
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
const expiry = async (tid: number) => (await DB.prepare("SELECT plan_expires_at FROM tenants WHERE id = ?").bind(tid).first<any>()).plan_expires_at as number;
const lastNote = async (tid: number) => (await DB.prepare("SELECT title, body FROM app_notifications WHERE tenant_id = ? ORDER BY id DESC LIMIT 1").bind(tid).first<any>()) ?? null;

describe("الدفع بالتحويل (الإيصالات)", () => {
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
    await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
    OWNER = await login("admin", "a-very-strong-password");
    await DB.prepare("UPDATE plans SET price_amount = 39, price_currency = 'SAR', price_period = 'month', card_price_halalas = NULL, active = 1, free = 0, limits = json_set(limits, '$.monthly_messages', 1000) WHERE id = 'basic'").run();
    PROVIDER = (await call("/api/owner/payment-providers", OWNER, "POST", { name: "بنك الكريمي", kind: "bank" })).body.id;
    expect((await call(`/api/owner/payment-providers/${PROVIDER}/accounts`, OWNER, "POST", { holder: "شيّك", number: "123456789", currency: "YER" })).status).toBe(200);
  });

  it("only a Yemeni number sees the banks; they are no longer on the public plans page", async () => {
    expect((await call("/api/public/plans")).body.payment_methods).toEqual([]);
    const sa = await register("shop_sa", "+966551234567");
    const none = await register("shop_none");
    const ye = await register("shop_ye", "+967771234567");
    for (const h of [sa.h, none.h]) {
      const r = (await call("/api/manual-pay", h)).body;
      expect(r.allowed).toBe(false);
      expect(r.methods).toEqual([]);
      expect((await upload(h, { purpose: "plan", plan_id: "basic", txn: "TX1" }, png("x"))).status).toBe(403);
    }
    const r = (await call("/api/manual-pay", ye.h)).body;
    expect(r.allowed).toBe(true);
    expect(r.methods[0].accounts[0].number).toBe("123456789");
  });

  it("the owner's per-account choice wins over the number, and «open for all» opens current accounts", async () => {
    const ye = await register("shop_ye", "+967771234567");
    const sa = await register("shop_sa", "+966551234567");
    await call(`/api/owner/tenants/${ye.tid}/manual-pay`, OWNER, "PUT", { mode: "off" });
    expect((await call("/api/manual-pay", ye.h)).body.allowed).toBe(false);
    await call(`/api/owner/tenants/${sa.tid}/manual-pay`, OWNER, "PUT", { mode: "on" });
    expect((await call("/api/manual-pay", sa.h)).body.allowed).toBe(true);
    const old = await register("shop_old");
    expect((await call("/api/manual-pay", old.h)).body.allowed).toBe(false);
    expect((await call("/api/owner/manual-pay/open-all", OWNER, "POST", {})).body.count).toBe(1); // only the one still on «auto»
    expect((await call("/api/manual-pay", old.h)).body.allowed).toBe(true);
    expect((await call("/api/manual-pay", ye.h)).body.allowed).toBe(false); // the owner's «off» stays
  });

  it("a receipt for a plan: the same SAR price; the owner approves and the period extends once", async () => {
    const ye = await register("shop_ye", "+967771234567");
    expect((await call("/api/manual-pay/quote?plan_id=basic", ye.h)).body.amount).toBe(39);
    const before = await expiry(ye.tid);
    const up = await upload(ye.h, { purpose: "plan", plan_id: "basic", txn: "TX-1001" }, png("a"));
    expect(up.status).toBe(200);
    expect(up.body.amount).toBe(39);
    expect((await lastNote(ye.tid)).body ?? (await lastNote(ye.tid)).title).toBeTruthy();
    const list = (await call("/api/owner/manual-payments", OWNER)).body;
    expect(list.pending).toBe(1);
    expect(list.receipts[0]).toMatchObject({ tenant_name: "متجر shop_ye", amount: 3900, provider_name: "بنك الكريمي", txn_ref: "TX-1001", phone: "+967771234567" });
    const file = await SELF.fetch(new Request(`${BASE}/api/owner/manual-payments/${up.body.id}/file`, { headers: OWNER }));
    expect(file.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(png("a"));
    expect((await call(`/api/owner/manual-payments/${up.body.id}/approve`, OWNER, "POST", {})).status).toBe(200);
    expect(await expiry(ye.tid)).toBe(before + 30 * 86_400_000);
    expect(JSON.stringify(await lastNote(ye.tid))).toContain("اعتمدنا إيصالك");
    expect((await call(`/api/owner/manual-payments/${up.body.id}/approve`, OWNER, "POST", {})).status).toBe(409);
    expect(await expiry(ye.tid)).toBe(before + 30 * 86_400_000);
    expect((await call("/api/manual-pay", ye.h)).body.receipts[0].status).toBe("approved");
  });

  it("refuses the same receipt file or the same transfer number again (by anyone); a rejected one can be sent again", async () => {
    const a = await register("shop_a", "+967771111111");
    const b = await register("shop_b", "+967772222222");
    const first = await upload(a.h, { purpose: "plan", plan_id: "basic", txn: "٥٥٥ 123" }, png("same"));
    expect(first.status).toBe(200);
    const sameFile = await upload(b.h, { purpose: "plan", plan_id: "basic", txn: "OTHER-9" }, png("same"));
    expect(sameFile.status).toBe(409);
    expect(sameFile.body.error.code).toBe("duplicate");
    expect(sameFile.body.error.message).not.toContain("shop_a"); // says nothing about whose it was
    expect((await upload(b.h, { purpose: "plan", plan_id: "basic", txn: "555-123" }, png("new"))).body.error.code).toBe("duplicate");
    expect((await call(`/api/owner/manual-payments/${first.body.id}/reject`, OWNER, "POST", { reason: "المبلغ ناقص" })).status).toBe(200);
    expect(JSON.stringify(await lastNote(a.tid))).toContain("المبلغ ناقص");
    expect((await call(`/api/owner/manual-payments/${first.body.id}/approve`, OWNER, "POST", {})).status).toBe(409);
    expect((await upload(a.h, { purpose: "plan", plan_id: "basic", txn: "555123" }, png("same"))).status).toBe(200);
  });

  it("refuses wrong files, too many waiting, a missing transfer number; staff and other accounts can't touch it", async () => {
    const a = await register("shop_a", "+967771111111");
    const b = await register("shop_b", "+967772222222");
    expect((await upload(a.h, { purpose: "plan", plan_id: "basic", txn: "T100" }, png("t"), "text/html")).body.error.code).toBe("type");
    expect((await upload(a.h, { purpose: "plan", plan_id: "basic", txn: "" }, png("t"))).body.error.code).toBe("txn");
    expect((await upload(a.h, { purpose: "plan", plan_id: "basic", txn: "T100", provider_id: 999 }, png("t"))).body.error.code).toBe("provider");
    const ids: number[] = [];
    for (const k of [1, 2, 3]) ids.push((await upload(a.h, { purpose: "plan", plan_id: "basic", txn: `TT${k}` }, png(`p${k}`))).body.id);
    expect((await upload(a.h, { purpose: "plan", plan_id: "basic", txn: "TT4" }, png("p4"))).body.error.code).toBe("too_many");
    // Another account cannot withdraw it, see it, or reach the owner's review.
    expect((await call(`/api/manual-pay/${ids[0]}`, b.h, "DELETE")).status).toBe(404);
    expect((await call("/api/manual-pay", b.h)).body.receipts).toEqual([]);
    expect((await call("/api/owner/manual-payments", a.h)).status).toBe(403);
    expect((await SELF.fetch(new Request(`${BASE}/api/owner/manual-payments/${ids[0]}/file`, { headers: a.h }))).status).toBe(403);
    expect((await call(`/api/owner/manual-payments/${ids[0]}/approve`, b.h, "POST", {})).status).toBe(403);
    // Its own: withdrawn and gone from its list (and its PDF export); the owner still has the record.
    expect((await call(`/api/manual-pay/${ids[0]}`, a.h, "DELETE")).status).toBe(200);
    expect((await DB.prepare("SELECT status FROM manual_payments WHERE id = ?").bind(ids[0]).first<any>()).status).toBe("canceled");
    expect((await call("/api/manual-pay", a.h)).body.receipts.map((r: any) => r.id)).toEqual([ids[2], ids[1]]);
    expect((await call(`/api/manual-pay/${ids[0]}`, a.h, "DELETE")).status).toBe(404);
    const ex = (await call("/api/manual-pay/export", a.h)).body;
    expect(ex.receipts.map((r: any) => r.id)).toEqual([ids[2], ids[1]]);
    expect((await call("/api/manual-pay/export", b.h)).body.receipts).toEqual([]);
    // A reviewed one deleted by the customer: only hidden, still approved for the owner.
    await call(`/api/owner/manual-payments/${ids[1]}/approve`, OWNER, "POST", {});
    expect((await call(`/api/manual-pay/${ids[1]}`, a.h, "DELETE")).status).toBe(200);
    expect((await DB.prepare("SELECT status FROM manual_payments WHERE id = ?").bind(ids[1]).first<any>()).status).toBe("approved");
    const repR = await call(`/api/owner/manual-payments/report?from=0&to=${Date.now() + 1000}`, OWNER);
    const rep = repR.body.receipts;
    expect(rep.filter((r: any) => ids.includes(r.id)).map((r: any) => [r.id, r.status])).toEqual([[ids[2], "pending"], [ids[1], "approved"], [ids[0], "canceled"]]);
    expect(rep.find((r: any) => r.id === ids[2])).toMatchObject({ username: "shop_a", phone: "+967771111111" });
    expect((await call(`/api/owner/manual-payments/report?from=1&to=2`, a.h)).status).toBe(403);
    expect((await call(`/api/owner/manual-payments/report?from=5&to=2`, OWNER)).status).toBe(422);
    // A staff login of the account cannot pay.
    await DB.prepare("UPDATE plans SET limits = json_set(limits, '$.staff', 3) WHERE id = 'basic'").run();
    expect((await call("/api/staff", a.h, "POST", { username: "staff_a1", display_name: "مستخدم", password: "staff-strong-password-1", perms: ["inbox"] })).status).toBe(200);
    const s = await login("staff_a1", "staff-strong-password-1");
    expect((await upload(s, { purpose: "plan", plan_id: "basic", txn: "S1" }, png("s"))).status).toBe(403);
  });

  it("a message pack by transfer adds the messages to this cycle once approved (and counts toward the cycle cap)", async () => {
    const ye = await register("shop_ye", "+967771234567");
    const pack = (await call("/api/owner/topups/packs", OWNER, "POST", { messages: 5000, price: 35 })).body.id;
    const up = await upload(ye.h, { purpose: "topup", pack_id: pack, txn: "TOP-1" }, png("top"));
    expect(up.status).toBe(200);
    expect(up.body.amount).toBe(35);
    expect((await call(`/api/owner/manual-payments/${up.body.id}/approve`, OWNER, "POST", {})).status).toBe(200);
    const cy = await usageCycle(DB, ye.tid);
    const c = await DB.prepare("SELECT messages, source FROM message_credits WHERE tenant_id = ? AND cycle_key = ?").bind(ye.tid, cy.key).first<any>();
    expect(c).toMatchObject({ messages: 5000, source: "manual" });
    expect((await call("/api/topups", ye.h)).body.purchases).toBe(1);
  });

  it("a discount coupon works by transfer too: the bigger discount, plan limits, counted as used only once approved", async () => {
    const ye = await register("shop_ye", "+967771234567");
    expect((await call("/api/owner/coupons", OWNER, "POST", { code: "SAVE20", percent: 20, plan_ids: ["basic"] })).status).toBe(200);
    expect((await call("/api/owner/coupons", OWNER, "POST", { code: "PROONLY", percent: 30, plan_ids: ["pro"] })).status).toBe(200);
    const q = (await call("/api/manual-pay/quote?plan_id=basic&coupon=save20", ye.h)).body;
    expect(q.amount).toBe(31.2); // 39 - 20%
    expect(q.coupon).toEqual({ code: "SAVE20", pct: 20 });
    expect((await call("/api/manual-pay/quote?plan_id=basic&coupon=PROONLY", ye.h)).body.error.code).toBe("coupon_plan");
    expect((await call("/api/manual-pay/quote?plan_id=basic&coupon=NOPE", ye.h)).body.error.code).toBe("invalid_coupon");
    expect((await upload(ye.h, { purpose: "plan", plan_id: "basic", txn: "CP-1", coupon: "NOPE" }, png("c0"))).body.error.code).toBe("invalid_coupon");
    const up = await upload(ye.h, { purpose: "plan", plan_id: "basic", txn: "CP-1", coupon: "SAVE20" }, png("c1"));
    expect(up.body.amount).toBe(31.2);
    const uses = async () => (await DB.prepare("SELECT uses FROM sub_coupons WHERE code = 'SAVE20'").first<any>()).uses;
    expect(await uses()).toBe(0);
    expect((await call("/api/owner/manual-payments", OWNER)).body.receipts[0]).toMatchObject({ amount: 3120, coupon_code: "SAVE20", coupon_pct: 20 });
    expect((await call(`/api/owner/manual-payments/${up.body.id}/approve`, OWNER, "POST", {})).status).toBe(200);
    expect(await uses()).toBe(1);
  });

  it("approving in Yemeni riyals with a rate: the report has it in SAR; the owner can correct it, and delete receipts", async () => {
    const ye = await register("shop_cur", "+967771234567");
    const a = await upload(ye.h, { purpose: "plan", plan_id: "basic", txn: "CUR-1" }, png("cur1"));
    // A bad rate is refused before anything is activated.
    expect((await call(`/api/owner/manual-payments/${a.body.id}/approve`, OWNER, "POST", { paid: { currency: "YER_SAN", amount: 5460 } })).body.error.code).toBe("paid_rate");
    expect((await DB.prepare("SELECT status FROM manual_payments WHERE id = ?").bind(a.body.id).first<any>()).status).toBe("pending");
    expect((await call(`/api/owner/manual-payments/${a.body.id}/approve`, OWNER, "POST", { paid: { currency: "YER_SAN", amount: 5460, rate: 140 } })).status).toBe(200);
    const row = await DB.prepare("SELECT paid_currency, paid_amount, paid_rate, sar_value FROM manual_payments WHERE id = ?").bind(a.body.id).first<any>();
    expect(row).toEqual({ paid_currency: "YER_SAN", paid_amount: 5460, paid_rate: 140, sar_value: 3900 });
    // The rate is offered next time.
    expect((await call("/api/owner/manual-payments", OWNER)).body.rates).toMatchObject({ YER_SAN: 140 });
    // Corrected afterwards (dollars), only for approved ones.
    expect((await call(`/api/owner/manual-payments/${a.body.id}/paid`, OWNER, "PUT", { currency: "USD", amount: 10, rate: 3.75 })).status).toBe(200);
    expect((await DB.prepare("SELECT sar_value FROM manual_payments WHERE id = ?").bind(a.body.id).first<any>()).sar_value).toBe(3750);
    const b = await upload(ye.h, { purpose: "plan", plan_id: "basic", txn: "CUR-2" }, png("cur2"));
    expect((await call(`/api/owner/manual-payments/${b.body.id}/paid`, OWNER, "PUT", { currency: "SAR", amount: 39 })).status).toBe(409);
    expect((await call(`/api/owner/manual-payments/${b.body.id}/paid`, ye.h, "PUT", { currency: "SAR", amount: 39 })).status).toBe(403);
    // Approve without a currency = SAR, the price asked.
    const c3 = await upload(ye.h, { purpose: "topup", pack_id: (await DB.prepare("SELECT id FROM topup_packs ORDER BY id LIMIT 1").first<any>())?.id ?? 1, txn: "CUR-3" }, png("cur3"));
    if (c3.status === 200) {
      await call(`/api/owner/manual-payments/${c3.body.id}/approve`, OWNER, "POST", {});
      expect((await DB.prepare("SELECT paid_currency, sar_value, amount FROM manual_payments WHERE id = ?").bind(c3.body.id).first<any>()).paid_currency).toBe("SAR");
    }
    // Owner deletes: a waiting one is closed without activating; gone from lists, reports and the customer.
    expect((await call(`/api/owner/manual-payments/${b.body.id}`, ye.h, "DELETE")).status).toBe(403);
    expect((await call(`/api/owner/manual-payments/${b.body.id}`, OWNER, "DELETE")).status).toBe(200);
    expect((await DB.prepare("SELECT status, file_key FROM manual_payments WHERE id = ?").bind(b.body.id).first<any>())).toEqual({ status: "canceled", file_key: "" });
    expect((await call(`/api/owner/manual-payments/${a.body.id}`, OWNER, "DELETE")).status).toBe(200);
    expect((await DB.prepare("SELECT status FROM manual_payments WHERE id = ?").bind(a.body.id).first<any>()).status).toBe("approved");
    const ids = [a.body.id, b.body.id];
    for (const st of ["pending", "done"]) expect((await call(`/api/owner/manual-payments?status=${st}`, OWNER)).body.receipts.filter((r: any) => ids.includes(r.id))).toEqual([]);
    expect((await call(`/api/owner/manual-payments/report?from=0&to=${Date.now() + 1000}`, OWNER)).body.receipts.filter((r: any) => ids.includes(r.id))).toEqual([]);
    expect((await call("/api/manual-pay", ye.h)).body.receipts.filter((r: any) => ids.includes(r.id))).toEqual([]);
    expect((await call(`/api/owner/manual-payments/${a.body.id}`, OWNER, "DELETE")).status).toBe(404);
    // The approved one deleted still blocks reusing its file.
    expect((await upload(ye.h, { purpose: "plan", plan_id: "basic", txn: "CUR-9" }, png("cur1"))).body.error.code).toBe("duplicate");
  });
});
