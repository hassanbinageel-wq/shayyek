import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emailText, handleInboundEmail, parseAddress, replySubject, sendSupportReply, setInboundFetch, verifySvix } from "../src/worker/services/inbound-email";
import { DB, resetDb, TEST_ENV } from "./helpers";

const env = { ...TEST_ENV, RESEND_API_KEY: "re_test" };
let calls: { url: string; init: RequestInit }[] = [];
let mail: any;
let files: any[] = [];
beforeEach(async () => {
  await resetDb();
  await DB.prepare("DELETE FROM support_email_in").run();
  await DB.prepare("DELETE FROM support_threads").run();
  calls = [];
  mail = { from: "Ahmad Ali <Ahmad@Example.com>", to: ["support@shayyek.sa"], subject: "استفسار عن الباقات", text: "السلام عليكم\nكم سعر الباقة؟\n\nOn Mon, someone wrote:\n> old", html: null, message_id: "<abc@mail.example.com>", attachments: [] };
  setInboundFetch(async (input, init) => {
    calls.push({ url: String(input), init: init ?? {} });
    const u = String(input);
    if (u.endsWith("/attachments")) return Response.json({ object: "list", data: files });
    if (u.startsWith("https://cdn.example/")) return new Response(new Uint8Array(u.includes("big") ? 6 * 1024 * 1024 : 2048).fill(7));
    if (u.includes("/emails/receiving/")) return Response.json(mail);
    return Response.json({ id: "sent_1" });
  });
  files = [];
});
afterEach(() => setInboundFetch(null));

async function sign(secretB64: string, id: string, ts: string, body: string) {
  const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob(secretB64), (c) => c.charCodeAt(0)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  return btoa(String.fromCharCode(...mac));
}
const ev = (id = "em_123456") => ({ type: "email.received", created_at: "2026-11-22T00:00:00Z", data: { email_id: id, from: "x@y.z", subject: "s" } });

describe("support email (Resend inbound)", () => {
  it("verifies Svix signatures and rejects bad or stale ones", async () => {
    const secret = btoa("super-secret-key-bytes-123456789");
    const body = JSON.stringify(ev());
    const now = Math.floor(Date.now() / 1000);
    const sig = await sign(secret, "msg_1", String(now), body);
    expect(await verifySvix(`whsec_${secret}`, "msg_1", String(now), `v1,${sig}`, body)).toBe(true);
    expect(await verifySvix(`whsec_${secret}`, "msg_1", String(now), `v1,bad v1,${sig}`, body)).toBe(true);
    expect(await verifySvix(`whsec_${secret}`, "msg_1", String(now), `v1,${sig}`, body + " ")).toBe(false);
    expect(await verifySvix(`whsec_${secret}`, "msg_1", String(now - 600), `v1,${await sign(secret, "msg_1", String(now - 600), body)}`, body)).toBe(false);
    expect(await verifySvix(`whsec_${secret}`, null, String(now), `v1,${sig}`, body)).toBe(false);
  });

  it("parses senders and keeps only the new part of the message", () => {
    expect(parseAddress("Ahmad Ali <Ahmad@Example.com>")).toEqual({ email: "ahmad@example.com", name: "Ahmad Ali" });
    expect(parseAddress("plain@x.io")).toEqual({ email: "plain@x.io", name: null });
    expect(parseAddress("not an email")).toBeNull();
    expect(emailText("hi\n\nOn Mon, X wrote:\n> old", null)).toBe("hi");
    expect(emailText(null, "<p>سلام</p><br><b>تجربة</b>")).toBe("سلام\n\nتجربة");
    expect(replySubject("استفسار", 5)).toBe("Re: استفسار [#1005]");
  });

  it("turns an email into a ticket, threads the reply, and ignores duplicates", async () => {
    const id = await handleInboundEmail(env, ev());
    expect(id).toBeGreaterThan(0);
    const t = await DB.prepare("SELECT * FROM support_threads WHERE id = ?").bind(id).first<any>();
    expect(t.channel).toBe("email");
    expect(t.email_from).toBe("ahmad@example.com");
    expect(t.tenant_id).toBe(1);
    const m = await DB.prepare("SELECT body FROM support_messages WHERE thread_id = ?").bind(id).first<any>();
    expect(m.body).toBe("السلام عليكم\nكم سعر الباقة؟");
    expect(calls[0].url).toBe("https://api.resend.com/emails/receiving/em_123456");
    // Same webhook again: nothing new.
    expect(await handleInboundEmail(env, ev())).toBeNull();
    // A reply with our ticket tag lands on the same ticket.
    mail = { ...mail, subject: `Re: استفسار عن الباقات [#${1000 + id!}]`, text: "شكرًا", message_id: "<def@mail.example.com>" };
    expect(await handleInboundEmail(env, ev("em_999999"))).toBe(id);
    const n = await DB.prepare("SELECT COUNT(*) AS n FROM support_messages WHERE thread_id = ?").bind(id).first<any>();
    expect(n.n).toBe(2);
    // The owner gets a notification.
    const bell = await DB.prepare("SELECT COUNT(*) AS n FROM app_notifications WHERE tenant_id = 1 AND title LIKE '📧%'").first<any>();
    expect(bell.n).toBe(2);
  });

  it("a ticket tag of someone else's ticket does not attach to it", async () => {
    const id = await handleInboundEmail(env, ev());
    mail = { ...mail, from: "attacker@evil.example", subject: `Re: x [#${1000 + id!}]` };
    const other = await handleInboundEmail(env, ev("em_777777"));
    expect(other).not.toBe(id);
  });

  it("does not open tickets for our own or no-reply senders", async () => {
    mail = { ...mail, from: "no-reply@shayyek.sa" };
    expect(await handleInboundEmail(env, ev())).toBeNull();
    mail = { ...mail, from: "mailer-daemon@google.com" };
    expect(await handleInboundEmail(env, ev("em_222222"))).toBeNull();
  });

  it("keeps the email's files on the ticket and lists the ones it cannot keep", async () => {
    mail = { ...mail, attachments: [{ id: "a1" }, { id: "a2" }, { id: "a3" }] };
    files = [
      { id: "a1", filename: "صورة الطلب.png", content_type: "image/png", size: 2048, download_url: "https://cdn.example/a1" },
      { id: "a2", filename: "invoice.pdf", content_type: "application/pdf", size: 2048, download_url: "https://cdn.example/a2" },
      { id: "a3", filename: "setup.exe", content_type: "application/x-msdownload", size: 2048, download_url: "https://cdn.example/a3" },
      { id: "a4", filename: "big.png", content_type: "image/png", download_url: "https://cdn.example/big" },
    ];
    const id = await handleInboundEmail(env, ev());
    const rows = (await DB.prepare("SELECT body, att_key, att_mime, att_name, att_size FROM support_messages WHERE thread_id = ? ORDER BY id").bind(id).all<any>()).results;
    const saved = rows.filter((r: any) => r.att_key);
    expect(saved.map((r: any) => [r.att_name, r.att_mime])).toEqual([["صورة الطلب.png", "image/png"], ["invoice.pdf", "application/pdf"]]);
    const obj = await TEST_ENV.MEDIA.get(saved[0].att_key);
    expect(obj && (await obj.arrayBuffer()).byteLength).toBe(2048);
    const note = rows.find((r: any) => r.body.includes("ما انحفظت"));
    expect(note.body).toContain("setup.exe");
    expect(note.body).toContain("big.png");
    for (const r of saved) await TEST_ENV.MEDIA.delete(r.att_key);
  });

  it("emails a reply with its file attached", async () => {
    const r = await sendSupportReply(env, { id: 9, subject: "س", email_from: "a@b.co", email_last_message_id: null }, "تفضل الملف", { filename: "guide.pdf", content: "JVBERi0=" });
    expect(r.ok).toBe(true);
    const sent = JSON.parse(String(calls[0].init.body));
    expect(sent.attachments).toEqual([{ filename: "guide.pdf", content: "JVBERi0=" }]);
  });

  it("sends the reply by email in the same thread", async () => {
    const r = await sendSupportReply(env, { id: 7, subject: "استفسار", email_from: "ahmad@example.com", email_last_message_id: "<abc@mail.example.com>" }, "أهلًا <أحمد>");
    expect(r.ok).toBe(true);
    const sent = JSON.parse(String(calls[0].init.body));
    expect(sent.to).toEqual(["ahmad@example.com"]);
    expect(sent.subject).toBe("Re: استفسار [#1007]");
    expect(sent.headers["In-Reply-To"]).toBe("<abc@mail.example.com>");
    expect(sent.html).toContain("&lt;أحمد&gt;");
  });
});

describe("support attachments through the API", () => {
  it("the team attaches a PDF to its reply, and only the team can read it", async () => {
    const { exports } = await import("cloudflare:workers");
    const SELF = (exports as any).default;
    const BASE = "https://hsn.example.workers.dev";
    const call = (p: string, init?: RequestInit) => SELF.fetch(new Request(BASE + p, init));
    await call("/api/auth/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }) });
    const lr = await call("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "admin", password: "a-very-strong-password" }) });
    const csrf = ((await lr.json()) as any).csrf_token;
    const cookie = (lr.headers.get("Set-Cookie") ?? "").split(";")[0];
    const h = { Cookie: cookie, "X-CSRF-Token": csrf };
    const id = await handleInboundEmail(env, ev("em_api_1"));
    const rep = await call(`/api/owner/support/${id}/reply`, { method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify({ body: "تفضل", defer_email: true }) });
    expect(rep.status).toBe(200);
    const mid = ((await rep.json()) as any).message_id;
    const pdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]);
    const up = await call(`/api/owner/support/${id}/messages/${mid}/attachment`, { method: "PUT", headers: { ...h, "Content-Type": "application/pdf", "Content-Length": String(pdf.length), "X-File-Name": encodeURIComponent("دليل.pdf") }, body: pdf });
    expect(up.status).toBe(200);
    const row = await DB.prepare("SELECT att_name, att_mime FROM support_messages WHERE id = ?").bind(mid).first<any>();
    expect(row).toEqual({ att_name: "دليل.pdf", att_mime: "application/pdf" });
    const get = await call(`/api/owner/support/attachment/${mid}`, { headers: h });
    expect(get.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await get.arrayBuffer())).toEqual(pdf);
    // An executable is refused.
    const bad = await call(`/api/owner/support/${id}/messages/${mid}/attachment`, { method: "PUT", headers: { ...h, "Content-Type": "application/x-msdownload", "Content-Length": "4" }, body: new Uint8Array(4) });
    expect([409, 422]).toContain(bad.status);
  });
});

describe("a new email from the support page", () => {
  const BASE = "https://hsn.example.workers.dev";
  async function login() {
    const { exports } = await import("cloudflare:workers");
    const SELF = (exports as any).default;
    const raw = (p: string, init?: RequestInit) => SELF.fetch(new Request(p.startsWith("http") ? p : BASE + p, init)) as Promise<Response>;
    const json = { "Content-Type": "application/json" };
    await raw("/api/auth/setup", { method: "POST", headers: json, body: JSON.stringify({ setup_token: "test_setup_token_123456", username: "admin", password: "a-very-strong-password" }) });
    const sign = async (username: string, password: string) => {
      const lr = await raw("/api/auth/login", { method: "POST", headers: json, body: JSON.stringify({ username, password }) });
      return { Cookie: (lr.headers.get("Set-Cookie") ?? "").split(";")[0], "X-CSRF-Token": ((await lr.json()) as any).csrf_token as string };
    };
    const h = await sign("admin", "a-very-strong-password");
    const post = async (p: string, body: unknown, who: Record<string, string> = h) => {
      const r = await raw(p, { method: "POST", headers: { ...who, ...json }, body: JSON.stringify(body) });
      return { status: r.status, body: (await r.json()) as any };
    };
    return { raw, h, post, sign };
  }
  const sentMails = () => calls.filter((c) => c.url === "https://api.resend.com/emails").map((c) => JSON.parse(String(c.init.body)));
  const msg = { to: "Sara@Example.com", subject: "عرض خاص", body: "هلا سارة" };
  let old: unknown;
  beforeEach(async () => {
    const { env: w } = await import("cloudflare:workers");
    old = (w as any).RESEND_API_KEY;
    (w as any).RESEND_API_KEY = "re_test";
  });
  afterEach(async () => {
    const { env: w } = await import("cloudflare:workers");
    (w as any).RESEND_API_KEY = old;
  });

  it("is sent, opens a ticket, and the person's answer comes back to it", async () => {
    const { post } = await login();
    const r = await post("/api/owner/support/compose", msg);
    expect(r.status).toBe(200);
    expect(sentMails()).toHaveLength(1);
    expect(sentMails()[0]).toMatchObject({ to: ["sara@example.com"], subject: `عرض خاص [#${r.body.number}]`, text: "هلا سارة" });
    mail = { ...mail, from: "sara@example.com", subject: `Re: عرض خاص [#${r.body.number}]`, text: "تمام" };
    expect(await handleInboundEmail(env, ev("em_answer_1"))).toBe(r.body.id);
  });

  it("refuses bad and own addresses, and keeps nothing when the email could not be sent", async () => {
    const { post } = await login();
    for (const to of ["not an email", "a@b.co, c@d.co", "support@shayyek.sa"]) expect((await post("/api/owner/support/compose", { ...msg, to })).status).toBe(422);
    setInboundFetch(async () => new Response("no", { status: 500 }));
    expect((await post("/api/owner/support/compose", msg)).status).toBe(503);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM support_threads").first<any>()).n).toBe(0);
  });

  it("is only for the service owner; a customer sees a ticket only when the address is theirs", async () => {
    const { post, sign, raw, h } = await login();
    for (const n of ["a", "b"]) await post("/api/owner/tenants", { name: `متجر ${n}`, username: `shop_${n}`, password: "another-strong-password" });
    await DB.prepare("UPDATE admin_users SET email = 'sara@example.com', email_verified_at = 1 WHERE username = 'shop_a'").run();
    const a = await sign("shop_a", "another-strong-password");
    const b = await sign("shop_b", "another-strong-password");
    expect((await post("/api/owner/support/compose", msg, a)).status).toBe(403);
    // The list to pick a customer from: the owner only, and never the owner's own account.
    expect((await raw("/api/owner/support-contacts", { headers: a })).status).toBe(403);
    const list = (await (await raw("/api/owner/support-contacts", { headers: h })).json()) as any[];
    expect(list.map((x) => [x.name, x.email, x.verified])).toEqual([["متجر b", null, 0], ["متجر a", "sara@example.com", 1]]);
    const { id } = (await post("/api/owner/support/compose", msg)).body;
    expect((await raw(`/api/support/${id}`, { headers: a })).status).toBe(200);
    expect((await raw(`/api/support/${id}`, { headers: b })).status).toBe(404);
  });

  it("goes out with its image attached, once", async () => {
    const { post, raw, h } = await login();
    const { id, message_id } = (await post("/api/owner/support/compose", { ...msg, defer_email: true })).body;
    expect(sentMails()).toHaveLength(0);
    const path = `/api/owner/support/${id}/messages/${message_id}`;
    const img = new Uint8Array([1, 2, 3, 4]);
    expect((await raw(`${path}/attachment`, { method: "PUT", headers: { ...h, "Content-Type": "image/png", "Content-Length": "4", "X-File-Name": "a.png" }, body: img })).status).toBe(200);
    expect((await post(`${path}/email`, {})).status).toBe(200);
    expect((await post(`${path}/email`, {})).status).toBe(409);
    expect(sentMails()).toHaveLength(1);
    expect(sentMails()[0]).toMatchObject({ subject: `عرض خاص [#${1000 + id}]`, attachments: [{ filename: "a.png", content: "AQIDBA==" }] });
    expect((await raw(path, { method: "DELETE", headers: h })).status).toBe(404); // sent: cannot be dropped
  });

  it("sends a big video as a signed link that plays in parts, and a held message can be sent again or dropped", async () => {
    const { post, raw, h } = await login();
    const { id, message_id } = (await post("/api/owner/support/compose", { ...msg, defer_email: true })).body;
    const path = `/api/owner/support/${id}/messages/${message_id}`;
    const size = 11 * 1024 * 1024;
    expect((await raw(`${path}/attachment`, { method: "PUT", headers: { ...h, "Content-Type": "video/mp4", "Content-Length": String(size), "X-File-Name": "v.mp4" }, body: new Uint8Array(size).fill(5) })).status).toBe(200);
    const good = async (input: any, init: any) => (calls.push({ url: String(input), init: init ?? {} }), Response.json({ id: "s" }));
    setInboundFetch(async () => new Response("no", { status: 500 }));
    expect((await post(`${path}/email`, {})).status).toBe(503);
    setInboundFetch(good as any);
    expect((await post(`${path}/email`, {})).status).toBe(200);
    const m = sentMails()[0];
    expect(m.attachments).toBeUndefined();
    const url = /https:\/\/\S+\/m\/\S+/.exec(m.text)![0];
    const local = BASE + new URL(url).pathname + new URL(url).search;
    const part = await raw(local, { headers: { Range: "bytes=0-1" } });
    expect([part.status, part.headers.get("Content-Range")]).toEqual([206, `bytes 0-1/${size}`]);
    expect((await part.arrayBuffer()).byteLength).toBe(2);
    const forged = await raw(local.replace(/s=./, (x) => (x === "s=0" ? "s=1" : "s=0")));
    expect(forged.status).toBe(404);
    await forged.text();
    // Its file never arrived: the message and its empty ticket go.
    const two = (await post("/api/owner/support/compose", { ...msg, defer_email: true })).body;
    expect((await raw(`/api/owner/support/${two.id}/messages/${two.message_id}`, { method: "DELETE", headers: h })).status).toBe(200);
    expect(await DB.prepare("SELECT id FROM support_threads WHERE id = ?").bind(two.id).first()).toBeNull();
  });
});
