import { exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DB, MockMeta, commentPayload, deliver, drain, resetDb, seedAccount, seedCampaign, setCtxExtra } from "./helpers";
import { activeWheel, cleanPrizes, isLose, pickPrize, prizeMessage, wheelLink, type Prize } from "../src/worker/services/wheel";

const BASE = "https://hsn.example.workers.dev";
const SELF = (exports as any).default as { fetch: (r: Request) => Promise<Response> };
type H = Record<string, string>;
async function call(path: string, h: H = {}, method = "GET", body?: unknown) {
  const r = await SELF.fetch(new Request(BASE + path, { method, headers: { "Content-Type": "application/json", ...h }, body: body === undefined ? undefined : JSON.stringify(body) }));
  return { status: r.status, text: await r.clone().text(), body: (await r.json().catch(() => null)) as any };
}
async function login(username: string, password: string): Promise<H> {
  const r = await call("/api/auth/login", {}, "POST", { username, password, client: "app" });
  return { Authorization: `Bearer ${r.body.token}` };
}
const PRIZES = [
  { label: "خصم 10%", code: "SAVE10", weight: 60 },
  { label: "شحن مجاني", code: "SHIPFREE", weight: 40 },
  { label: "حظ أوفر", code: "", weight: 0 },
];

describe("prizes", () => {
  it("are checked and drawn by weight", () => {
    expect(cleanPrizes([{ label: "a", code: "A", weight: 10 }])).toContain("من 2 إلى 8");
    expect(cleanPrizes([{ label: "a", code: "A B", weight: 10 }, { label: "b", code: "B", weight: 1 }])).toContain("رموز");
    expect(cleanPrizes([{ label: "a", code: "A", weight: 0 }, { label: "b", code: "B", weight: 0 }])).toContain("أكبر من صفر");
    const p = cleanPrizes(PRIZES) as Prize[];
    expect(p).toHaveLength(3);
    expect(pickPrize(p, 0)).toBe(0);
    expect(pickPrize(p, 0.59)).toBe(0);
    expect(pickPrize(p, 0.61)).toBe(1);
    expect(pickPrize(p, 0.9999)).toBe(1); // a 0% prize is never drawn
  });

  it("every prize needs a code; only «حظ أوفر» slots have none", () => {
    expect(cleanPrizes([{ label: "شحن مجاني", code: "", weight: 50 }, { label: "حظ أوفر", code: "", weight: 50 }])).toContain("اكتب كود «شحن مجاني»");
    const p = cleanPrizes([{ label: "شحن مجاني", code: "SHIP", weight: 50 }, { label: "حظ أوفر", code: "", weight: 50 }, { label: "هدية", code: "X1", weight: 0, lose: true }]) as Prize[];
    expect(p.map(isLose)).toEqual([false, true, true]);
    expect(p[2].code).toBe(""); // a «حظ أوفر» slot keeps no code
    expect(prizeMessage(p[0])).toContain("كودك: SHIP");
    expect(prizeMessage(p[1])).toBeNull();
    // saved before the switch existed: no code and «حظ» in the name
    expect(isLose({ label: "حظ أوفر", code: "" })).toBe(true);
    expect(isLose({ label: "شحن مجاني", code: "" })).toBe(false);
  });
});

describe("«عجلة الحظ» in an Instagram automation", () => {
  let OWNER: H;
  let cid = 0;
  beforeEach(async () => {
    await resetDb();
    await seedAccount();
    await call("/api/auth/setup", {}, "POST", { setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" });
    OWNER = await login("admin", "a-very-strong-password");
    setCtxExtra({ publicBaseUrl: BASE });
    cid = await seedCampaign({ keywords: [{ keyword: "عجلة" }], require_follow: false, public_reply_enabled: false, final_url: "https://shop.example/p" });
  });

  it("sends the person's wheel link, spins once on the server, and keeps the result", async () => {
    const save = await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: PRIZES, shop_url: "https://shop.example" });
    expect(save.status).toBe(200);
    const meta = new MockMeta();
    await deliver(commentPayload({ text: "عجلة", commentId: "w1", from: "u1", username: "one" }), meta);
    const sent = meta.calls.find((c) => c.kind === "private_reply")!.msg!;
    expect(sent.linkButton!.title).toBe("🎡 لف العجلة");
    const spin = await DB.prepare("SELECT token FROM wheel_spins").first<{ token: string }>();
    expect(spin).not.toBeNull();
    // The page opens and is counted as opened.
    const page = await SELF.fetch(new Request(`${BASE}/w/${spin!.token}`));
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("لف الحين");
    expect((await DB.prepare("SELECT opened_at FROM wheel_spins").first<any>()).opened_at).not.toBeNull();
    // Spin: a prize with a weight > 0; again: the same result.
    const r1 = (await call(`/w/${spin!.token}/spin`, {}, "POST", {})).body;
    expect(["SAVE10", "SHIPFREE"]).toContain(r1.code);
    expect(r1.won).toBe(true);
    expect(r1.dm).toBe(false); // a comment alone does not open Meta's 24 hours: no DM, the page says to keep the code
    const r2 = (await call(`/w/${spin!.token}/spin`, {}, "POST", {})).body;
    expect(r2).toEqual(r1);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM wheel_spins WHERE spun_at IS NOT NULL").first<any>()).n).toBe(1);
  });

  it("sends the code in the DM when the person messaged in the last 24 hours", async () => {
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ label: "خصم", code: "WIN1", weight: 1 }, { label: "حظ أوفر", code: "", weight: 0 }] });
    const meta = new MockMeta();
    await deliver(commentPayload({ text: "عجلة", commentId: "w2", from: "u2", username: "two" }), meta);
    await DB.prepare("UPDATE participants SET last_user_message_at = ?").bind(Date.now()).run();
    const spin = await DB.prepare("SELECT token FROM wheel_spins").first<{ token: string }>();
    const r = (await call(`/w/${spin!.token}/spin`, {}, "POST", {})).body;
    expect(r).toMatchObject({ code: "WIN1", dm: true });
    await drain(meta);
    expect(meta.calls.filter((c) => c.kind === "dm").map((c) => c.text)).toEqual(["🎉 مبروك! ربحت: خصم\nكودك: WIN1\nاستخدمه في متجرنا 🛍️"]);
  });

  it("without a wheel the content link is sent as before; a turned-off wheel stops", async () => {
    const meta = new MockMeta();
    await deliver(commentPayload({ text: "عجلة", commentId: "w3", from: "u3", username: "three" }), meta);
    expect(meta.calls.find((c) => c.kind === "private_reply")!.msg!.linkButton?.title).not.toBe("🎡 لف العجلة");
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: false, prizes: PRIZES });
    await deliver(commentPayload({ text: "عجلة", commentId: "w4", from: "u4", username: "four" }), meta);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM wheel_spins").first<any>()).n).toBe(0);
    expect((await call("/w/not-a-real-token-0000000000/spin", {}, "POST", {})).status).toBe(404);
  });

  it("reaches a subscriber whose plan has the wheel without draws, and wins over the automation's menu", async () => {
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: PRIZES });
    const tA = (await call("/api/owner/tenants", OWNER, "POST", { name: "متجر أ", username: "shop_a", password: "another-strong-password" })).body.id;
    await call(`/api/owner/tenants/${tA}/plan`, OWNER, "POST", { plan_id: "basic", days: 30 });
    const setLimits = async (l: Record<string, unknown>) => {
      const row = await DB.prepare("SELECT limits FROM plans WHERE id = 'basic'").first<any>();
      await DB.prepare("UPDATE plans SET limits = ? WHERE id = 'basic'").bind(JSON.stringify({ ...JSON.parse(row.limits), ...l })).run();
    };
    await setLimits({ draws_per_month: 0, wheel: true });
    for (const t of ["instagram_accounts", "campaigns", "wheels"]) await DB.prepare(`UPDATE ${t} SET tenant_id = ?`).bind(tA).run();
    const root = { key: "root0001", label: "", text: "اختر:", link: null, style: "buttons", children: [{ key: "price001", label: "الأسعار", text: "110", link: null, style: "buttons", children: [] }, { key: "areas001", label: "التغطية", text: "تريم", link: null, style: "buttons", children: [] }] };
    await DB.prepare("UPDATE campaigns SET send_menu = 1, menu_root = ?").bind(JSON.stringify(root)).run();
    const meta = new MockMeta();
    await deliver(commentPayload({ text: "عجلة", commentId: "w5", from: "u5", username: "five" }), meta);
    expect(meta.calls.find((c) => c.kind === "private_reply")!.msg!.linkButton?.title).toBe("🎡 لف العجلة");
    // the plan without the wheel: the automation's own message again
    await setLimits({ draws_per_month: null, wheel: false });
    await deliver(commentPayload({ text: "عجلة", commentId: "w6", from: "u6", username: "six" }), meta);
    expect(meta.calls.filter((c) => c.kind === "private_reply")[1].msg!.linkButton?.title).not.toBe("🎡 لف العجلة");
  });

  const linkFor = async (n: number) => {
    const meta = new MockMeta();
    await deliver(commentPayload({ text: "عجلة", commentId: `c${n}`, from: `p${n}`, username: `user${n}` }), meta);
    const t = await DB.prepare("SELECT s.token FROM wheel_spins s JOIN participants p ON p.id = s.participant_id WHERE p.igsid = ?").bind(`p${n}`).first<{ token: string }>();
    return { meta, token: t?.token ?? null };
  };
  const spin = (token: string) => call(`/w/${token}/spin`, {}, "POST", {});

  it("unique codes: each winner gets their own code, never twice; when they run out the prize leaves the draw", async () => {
    // a unique prize needs codes
    const none = await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ label: "خصم", unique: true, weight: 100 }, { label: "حظ أوفر", lose: true, weight: 0 }] });
    expect(none.status).toBe(422);
    const save = await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ label: "خصم", unique: true, weight: 100, new_codes: "U1\nU2\nU1\nbad!" }, { label: "حظ أوفر", lose: true, weight: 0 }] });
    expect(save.body).toMatchObject({ codes_added: 2, codes_skipped: 2 }); // U1 twice, «bad!»
    const got: string[] = [];
    for (const n of [1, 2]) got.push((await spin((await linkFor(n)).token!)).body.code);
    expect(got.sort()).toEqual(["U1", "U2"]);
    // the third: the prize ran out and «حظ أوفر» has no chance → the wheel says the prizes are gone
    const third = await spin((await linkFor(3)).token!);
    expect(third.status).toBe(409);
    expect(third.body.error.code).toBe("sold_out");
    // more codes later (the prize keeps its id across saves)
    const w = (await call(`/api/wheels/campaign/${cid}`, OWNER)).body;
    expect(w.usage[w.wheel.prizes[0].id]).toEqual({ won: 2, codes: 2, free: 0 });
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ ...w.wheel.prizes[0], new_codes: "U3" }, w.wheel.prizes[1]] });
    expect((await spin((await linkFor(4)).token!)).body.code).toBe("U3");
    expect((await DB.prepare("SELECT COUNT(DISTINCT code) AS n, COUNT(*) AS t FROM wheel_spins WHERE code IS NOT NULL").first<any>())).toEqual({ n: 3, t: 3 });
  });

  it("a prize capped at N winners stops after N; «حظ أوفر» takes over", async () => {
    // «حظ أوفر» has no chance in the first spin (so it always wins), and gets one before the second.
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ label: "شحن مجاني", code: "SHIP", weight: 100, max: 1 }, { label: "حظ أوفر", lose: true, weight: 0 }] });
    const a = (await spin((await linkFor(1)).token!)).body;
    const saved = (await call(`/api/wheels/campaign/${cid}`, OWNER)).body.wheel.prizes;
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [saved[0], { ...saved[1], weight: 1 }] });
    const b = (await spin((await linkFor(2)).token!)).body;
    expect([a.won, b.won].filter(Boolean)).toHaveLength(1);
    expect(b.won).toBe(false);
    const winners = (await call(`/api/wheels/campaign/${cid}/winners`, OWNER)).body.rows;
    expect(winners.find((r: any) => r.won)).toMatchObject({ username: "user1", prize: "شحن مجاني", code: "SHIP" });
    expect(winners).toHaveLength(2);
  });

  it("after its end date the wheel stops and the automation sends its own message; a link has a time limit", async () => {
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: PRIZES, link_hours: 24 });
    const { token } = await linkFor(1);
    await DB.prepare("UPDATE wheel_spins SET created_at = ?").bind(Date.now() - 25 * 3_600_000).run();
    const late = await spin(token!);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe("link_expired");
    expect((await SELF.fetch(new Request(`${BASE}/w/${token}`))).status).toBe(410);
    // sent again (they commented again): the time starts over — same link, still one spin
    const row = await DB.prepare("SELECT participant_id FROM wheel_spins").first<any>();
    const url = await wheelLink(DB, (await activeWheel(DB, cid))!, row.participant_id, null, BASE);
    expect(url).toBe(`${BASE}/w/${token}`);
    expect((await spin(token!)).status).toBe(200);
    // ended: no new wheel links, the automation's own message instead
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: PRIZES, ends_at: Date.now() - 1000 });
    const after = await linkFor(2);
    expect(after.token).toBeNull();
    expect(after.meta.calls.find((c) => c.kind === "private_reply")!.msg!.linkButton?.title).not.toBe("🎡 لف العجلة");
  });

  it("the account holder's test spin takes no code from the list and is counted nowhere", async () => {
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: false, prizes: [{ label: "خصم", unique: true, weight: 100, max: 1, new_codes: "ONLY1" }, { label: "حظ أوفر", lose: true, weight: 0 }] });
    const t = await call(`/api/wheels/campaign/${cid}/test`, OWNER, "POST", {});
    expect(t.status).toBe(200);
    const token = t.body.url.split("/w/")[1];
    const page = await (await SELF.fetch(new Request(`${BASE}/w/${token}`))).text();
    expect(page).toContain("لفة تجربة"); // works while the wheel is still off
    const r = (await spin(token)).body;
    expect(r).toMatchObject({ code: "TEST-CODE", won: true, dm: false });
    const w = (await call(`/api/wheels/campaign/${cid}`, OWNER)).body;
    expect(w.usage[w.wheel.prizes[0].id]).toEqual({ won: 0, codes: 1, free: 1 });
    expect((await call("/api/wheels", OWNER)).body.wheels[0]).toMatchObject({ sent: 0, spun: 0, won: 0 });
    expect((await call(`/api/wheels/campaign/${cid}/winners`, OWNER)).body.rows).toEqual([]);
    // a new test replaces the last
    await call(`/api/wheels/campaign/${cid}/test`, OWNER, "POST", {});
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM wheel_spins WHERE test = 1").first<any>()).n).toBe(1);
  });

  it("alerts once when a prize's codes come down to 10, and when a capped prize runs out", async () => {
    const codes = Array.from({ length: 11 }, (_, i) => `K${i}`).join("\n");
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ label: "خصم", unique: true, weight: 100, new_codes: codes }, { label: "شحن", code: "SHIP", weight: 0, max: 1 }, { label: "حظ أوفر", lose: true, weight: 0 }] });
    const bell = () => DB.prepare("SELECT title FROM app_notifications WHERE title LIKE '%🎡%' ORDER BY id").all<{ title: string }>().then((r) => r.results.map((x) => x.title));
    await spin((await linkFor(1)).token!);
    expect(await bell()).toEqual(["🎡 قربت تخلص جائزة «خصم»"]);
    await spin((await linkFor(2)).token!);
    expect(await bell()).toHaveLength(1); // once
    // a capped prize reaching its cap
    const w = (await call(`/api/wheels/campaign/${cid}`, OWNER)).body.wheel;
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ ...w.prizes[0], weight: 0 }, { ...w.prizes[1], weight: 100 }, w.prizes[2]] });
    await spin((await linkFor(3)).token!);
    expect((await bell()).at(-1)).toBe("🎡 خلصت جائزة «شحن» في العجلة");
  });

  it("counts the store orders that used the codes people won", async () => {
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: [{ label: "خصم", unique: true, weight: 100, new_codes: "WIN-A\nWIN-B" }, { label: "حظ أوفر", lose: true, weight: 0 }], code_valid_until: Date.UTC(2027, 0, 31, 20) });
    const a = (await spin((await linkFor(1)).token!)).body.code;
    await spin((await linkFor(2)).token!);
    const now = Date.now();
    const sid = (await DB.prepare("INSERT INTO stores (tenant_id, platform, merchant_id, connected_at, created_at, updated_at) VALUES (1, 'custom', 't1', ?, ?, ?) RETURNING id").bind(now, now, now).first<any>()).id;
    const order = (id: string, coupon: string, status: string, total: number, at = now + 1000) => DB.prepare("INSERT INTO store_orders (store_id, order_id, status, total, currency, coupon, ordered_at, updated_at) VALUES (?, ?, ?, ?, 'SAR', ?, ?, ?)").bind(sid, id, status, total, coupon, at, at).run();
    await order("1", a, "completed", 200);
    await order("2", a, "canceled", 999);
    await order("3", "OTHER", "completed", 50);
    await order("4", a === "WIN-A" ? "WIN-B" : "WIN-A", "completed", 80, now - 86_400_000); // before it was won
    expect((await call("/api/wheels", OWNER)).body.wheels[0].sales).toEqual({ orders: 1, revenue: 200, currency: "SAR" });
    const rows = (await call(`/api/wheels/campaign/${cid}/winners`, OWNER)).body.rows;
    expect(rows.find((r: any) => r.code === a).used).toBe(true);
    expect(rows.find((r: any) => r.code !== a).used).toBe(false);
    expect(prizeMessage({ id: "x", label: "خصم", code: "WIN-A", weight: 1, color: "#000" }, Date.UTC(2027, 0, 31, 20))).toContain("صالح لين 31 يناير");
  });

  it("moves to another automation with its results; not onto one that has a wheel or belongs to someone else", async () => {
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: PRIZES });
    const { token } = await linkFor(1);
    const other = await seedCampaign({ name: "ثانية", keywords: [{ keyword: "لف" }], require_follow: false, public_reply_enabled: false, final_url: "https://shop.example/q" });
    expect((await call(`/api/wheels/campaign/${cid}/move`, OWNER, "POST", { to: other })).status).toBe(200);
    expect((await call(`/api/wheels/campaign/${cid}`, OWNER)).body.wheel).toBeNull();
    expect((await call(`/api/wheels/campaign/${other}`, OWNER)).body.wheel.prizes).toHaveLength(3);
    expect((await call("/api/wheels", OWNER)).body.wheels[0]).toMatchObject({ campaign_id: other, sent: 1 });
    expect((await spin(token!)).status).toBe(200); // the link already sent still works
    // the old automation sends its own message again
    const meta = new MockMeta();
    await deliver(commentPayload({ text: "عجلة", commentId: "m2", from: "p2", username: "two" }), meta);
    expect(meta.calls.find((c) => c.kind === "private_reply")!.msg!.linkButton?.title).not.toBe("🎡 لف العجلة");
    // not onto an automation that has a wheel, nor another customer's
    await call(`/api/wheels/campaign/${cid}`, OWNER, "PUT", { enabled: true, prizes: PRIZES });
    expect((await call(`/api/wheels/campaign/${cid}/move`, OWNER, "POST", { to: other })).status).toBe(409);
    const now = Date.now();
    await DB.prepare("INSERT INTO tenants (id, name, status, created_at, updated_at) VALUES (8, 'y', 'active', ?, ?)").bind(now, now).run();
    const theirs = (await DB.prepare("INSERT INTO campaigns (tenant_id, name, type, status, created_at, updated_at) VALUES (8, 'o', 'comment', 'active', ?, ?) RETURNING id").bind(now, now).first<any>()).id;
    expect((await call(`/api/wheels/campaign/${cid}/move`, OWNER, "POST", { to: theirs })).status).toBe(404);
  });

  it("a customer cannot touch another customer's automation", async () => {
    const now = Date.now();
    await DB.prepare("INSERT INTO tenants (id, name, status, created_at, updated_at) VALUES (7, 'x', 'active', ?, ?)").bind(now, now).run();
    const other = (await DB.prepare("INSERT INTO campaigns (tenant_id, name, type, status, created_at, updated_at) VALUES (7, 'o', 'comment', 'active', ?, ?) RETURNING id").bind(now, now).first<any>()).id;
    expect((await call(`/api/wheels/campaign/${other}`, OWNER, "PUT", { enabled: true, prizes: PRIZES })).status).toBe(404);
    expect((await call(`/api/wheels/campaign/${other}`, OWNER)).status).toBe(404);
  });
});
