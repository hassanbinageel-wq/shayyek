/**
 * Email to support@shayyek.sa → a support ticket. Resend receives the mail (MX) and calls /webhooks/resend
 * (Svix-signed, metadata only); the body is fetched from Resend's API. A reply on an email ticket is sent back
 * by email from the support address, in the same thread.
 */
import type { Env } from "../env";
import { first, OWNER_TENANT, run } from "../lib/db";
import { fromB64, timingSafeEqual } from "../lib/crypto";
import { ticketNo } from "../../shared/support";
import { notify } from "./notify";
import { attachKey, attachLimit, cleanFileName } from "./support";
import { randomToken } from "../lib/crypto";

type Fetch = typeof fetch;
let fetchImpl: Fetch = (i, init) => fetch(i, init);
/** Tests replace the network. */
export function setInboundFetch(f: Fetch | null): void {
  fetchImpl = f ?? ((i, init) => fetch(i, init));
}

const enc = new TextEncoder();
const TOLERANCE_S = 5 * 60;

/** Svix signature (Resend webhooks): base64 HMAC-SHA256 of "{id}.{timestamp}.{raw body}", key = base64 after "whsec_". */
export async function verifySvix(secret: string, id: string | null, ts: string | null, sigHeader: string | null, raw: string, nowS = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!secret || !id || !ts || !sigHeader) return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(nowS - t) > TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey("raw", fromB64(secret.replace(/^whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${id}.${ts}.${raw}`)));
  let s = "";
  for (const b of mac) s += String.fromCharCode(b);
  const expected = btoa(s);
  // The header may carry several space-separated signatures: "v1,<b64> v1,<b64>".
  return sigHeader.split(" ").some((part) => {
    const [ver, sig] = part.split(",");
    return ver === "v1" && !!sig && timingSafeEqual(sig, expected);
  });
}

/** "Name <a@b.c>" → { email, name }. */
export function parseAddress(v: unknown): { email: string; name: string | null } | null {
  const s = Array.isArray(v) ? String(v[0] ?? "") : typeof v === "object" && v ? String((v as any).email ?? (v as any).address ?? "") : String(v ?? "");
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(s);
  const email = (m ? m[2] : s).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const name = m ? m[1].trim() || null : null;
  return { email, name };
}

/** The new part of an email: plain text (or HTML turned to text), without the quoted earlier messages. */
export function emailText(text: string | null | undefined, html: string | null | undefined): string {
  let t = text?.trim()
    ? text
    : (html ?? "")
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
  const lines = t.replace(/\r\n/g, "\n").split("\n");
  const cut = lines.findIndex((l) => /^\s*>/.test(l) || /^On .+wrote:\s*$/i.test(l.trim()) || /^في .+كتب.*:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()));
  t = (cut > 0 ? lines.slice(0, cut) : lines).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return t.slice(0, 4000) || "(رسالة بدون نص)";
}

const TAG = /\[#(\d{4,})\]/;
/** The subject of an email the team starts: its own words plus the tag that brings the answer back to the same ticket. */
export const newSubject = (subject: string, id: number) => `${subject.replace(TAG, "").trim()} [#${ticketNo(id)}]`;
export const replySubject = (subject: string, id: number) => `${/^re:/i.test(subject) ? "" : "Re: "}${subject.replace(TAG, "").trim()} [#${ticketNo(id)}]`;

/** Handles one verified email.received event. Returns the ticket id (or null when skipped). */
export async function handleInboundEmail(env: Env, event: any, now = Date.now()): Promise<number | null> {
  if (event?.type !== "email.received") return null;
  const emailId = String(event?.data?.email_id ?? "");
  if (!/^[\w-]{6,100}$/.test(emailId)) return null;
  const fresh = await run(env.DB, "INSERT OR IGNORE INTO support_email_in (email_id, created_at) VALUES (?, ?)", emailId, now);
  if (!fresh.meta.changes) return null; // already handled
  const readKey = env.RESEND_RECEIVING_KEY || env.RESEND_API_KEY;
  if (!readKey) return null;
  const r = await fetchImpl(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, { headers: { Authorization: `Bearer ${readKey}` } });
  if (!r.ok) {
    // Let Resend retry later.
    await run(env.DB, "DELETE FROM support_email_in WHERE email_id = ?", emailId);
    throw new Error(`resend receiving ${r.status}: ${(await r.text().catch(() => "")).replace(/re_[A-Za-z0-9_]+/g, "re_***").slice(0, 80)}`);
  }
  const mail = (await r.json()) as any;
  const from = parseAddress(mail.from ?? event.data.from);
  if (!from) return null;
  // Our own mailer never opens tickets (no loops with no-reply bounces).
  if (/@shayyek\.sa$/i.test(from.email) || /^(mailer-daemon|postmaster|no-?reply)@/i.test(from.email)) return null;
  const subject = String(mail.subject ?? event.data.subject ?? "").trim().slice(0, 200) || "(بدون عنوان)";
  const body = emailText(mail.text, mail.html);
  const atts = Array.isArray(mail.attachments ?? event.data.attachments) ? (mail.attachments ?? event.data.attachments) : [];
  const messageId = String(mail.message_id ?? event.data.message_id ?? "").slice(0, 300) || null;

  // Same ticket: our tag in the subject, else the same sender's open email ticket with the same subject.
  const tag = TAG.exec(subject);
  const base = subject.replace(TAG, "").replace(/^(re|fwd?|رد)\s*:\s*/gi, "").trim();
  let thread = tag
    ? await first<{ id: number; tenant_id: number; state: string }>(env.DB, "SELECT id, tenant_id, state FROM support_threads WHERE id = ? AND channel = 'email' AND email_from = ?", Number(tag[1]) - 1000, from.email)
    : await first<{ id: number; tenant_id: number; state: string }>(env.DB, "SELECT id, tenant_id, state FROM support_threads WHERE channel = 'email' AND email_from = ? AND subject = ? AND state != 'resolved' ORDER BY id DESC LIMIT 1", from.email, base.slice(0, 200));
  if (!thread) {
    // A customer whose confirmed account email matches: the ticket is theirs (they see it in the app too).
    const owner = await first<{ tenant_id: number }>(env.DB, "SELECT tenant_id FROM admin_users WHERE email = ? COLLATE NOCASE AND email_verified_at IS NOT NULL LIMIT 1", from.email);
    thread = await first<{ id: number; tenant_id: number; state: string }>(
      env.DB,
      `INSERT INTO support_threads (tenant_id, subject, status, last_from, created_at, updated_at, category, state, priority, channel, email_from, email_name, email_last_message_id)
       VALUES (?, ?, 'open', 'customer', ?, ?, 'question', 'new', 'normal', 'email', ?, ?, ?) RETURNING id, tenant_id, state`,
      owner?.tenant_id ?? OWNER_TENANT, base.slice(0, 200) || subject, now, now, from.email, from.name, messageId,
    );
  } else {
    await run(
      env.DB,
      "UPDATE support_threads SET last_from = 'customer', updated_at = ?, email_last_message_id = COALESCE(?, email_last_message_id), state = CASE WHEN state = 'new' THEN 'new' ELSE 'in_progress' END, status = 'open', closed_at = NULL WHERE id = ?",
      now, messageId, thread.id,
    );
  }
  await run(env.DB, "INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'customer', ?, ?)", thread!.id, body, now);
  if (atts.length) await saveAttachments(env, emailId, thread!, readKey, now).catch((e) => console.error("email attachments", String(e).slice(0, 200)));
  await run(env.DB, "UPDATE support_email_in SET thread_id = ? WHERE email_id = ?", thread!.id, emailId);
  await notify(env, OWNER_TENANT, "support", `📧 إيميل للدعم رقم ${ticketNo(thread!.id)}: ${subject}\nمن ${from.name ? `${from.name} ` : ""}<${from.email}>`);
  return thread!.id;
}

const MAX_FILES = 5;

/**
 * The email's files (image 5 MB, video 25 MB, PDF 10 MB, at most 5): each is kept in private storage as its own
 * message on the ticket. Other files are listed by name, so nothing is silently lost.
 */
async function saveAttachments(env: Env, emailId: string, thread: { id: number; tenant_id: number }, key: string, now: number): Promise<void> {
  const r = await fetchImpl(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments`, { headers: { Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`attachments ${r.status}`);
  const j = (await r.json()) as any;
  const list: any[] = Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : [];
  const skipped: string[] = [];
  let saved = 0;
  for (const a of list) {
    const name = cleanFileName(a.filename) ?? "ملف";
    const mime = String(a.content_type ?? a.contentType ?? "").split(";")[0].trim().toLowerCase();
    const limit = attachLimit(mime);
    const url = String(a.download_url ?? "");
    if (!limit || saved >= MAX_FILES || !env.MEDIA || !/^https:\/\//.test(url) || (Number(a.size) > limit)) {
      skipped.push(name);
      continue;
    }
    const f = await fetchImpl(url);
    const buf = f.ok ? new Uint8Array(await f.arrayBuffer()) : null;
    if (!buf || !buf.byteLength || buf.byteLength > limit) {
      skipped.push(name);
      continue;
    }
    const m = await first<{ id: number }>(env.DB, "INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'customer', ?, ?) RETURNING id", thread.id, `📎 ${name}`, now);
    const k = attachKey(thread.tenant_id, thread.id, m!.id, randomToken(10), mime);
    await env.MEDIA.put(k, buf, { httpMetadata: { contentType: mime } });
    await run(env.DB, "UPDATE support_messages SET att_key = ?, att_mime = ?, att_size = ?, att_name = ? WHERE id = ?", k, mime, buf.byteLength, name, m!.id);
    saved++;
  }
  if (skipped.length)
    await run(env.DB, "INSERT INTO support_messages (thread_id, sender, body, created_at) VALUES (?, 'customer', ?, ?)", thread.id, `📎 مرفقات ما انحفظت (نوع أو حجم غير مدعوم — صورة 5 ميجا، فيديو 25 ميجا، PDF 10 ميجا): ${skipped.slice(0, 10).join("، ")}`, now);
}

/** A file up to this size travels inside the email; a bigger one (a video) goes as a link, which every mailbox accepts. */
export const EMAIL_ATTACH_BYTES = 10 * 1024 * 1024;
export const EMAIL_LINK_TTL_MS = 30 * 86_400_000;

/**
 * Sends the team's reply on an email ticket, as a reply in the sender's thread (or, with `fresh`, the email that
 * starts the ticket). `link`: a file too big for an email, as a button.
 */
export async function sendSupportReply(env: Env, t: { id: number; subject: string; email_from: string; email_last_message_id: string | null }, body: string, file?: { filename: string; content: string }, opts: { fresh?: boolean; link?: { url: string; label: string } } = {}): Promise<{ ok: boolean; error?: string }> {
  if (!env.RESEND_API_KEY) return { ok: false, error: "email_not_configured" };
  const from = env.SUPPORT_EMAIL_FROM || "دعم شيّك <support@shayyek.sa>";
  const headers: Record<string, string> = {};
  if (t.email_last_message_id) {
    headers["In-Reply-To"] = t.email_last_message_id;
    headers.References = t.email_last_message_id;
  }
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const link = opts.link;
  const button = link ? `<p dir="rtl" style="font-family:Tahoma,Arial,sans-serif"><a href="${esc(link.url)}" style="display:inline-block;background:#7c3aed;color:#fff;text-decoration:none;padding:12px 22px;border-radius:12px;font-weight:bold">${esc(link.label)}</a><br><span style="color:#777;font-size:12px">الرابط صالح 30 يوم</span></p>` : "";
  const r = await fetchImpl("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [t.email_from],
      subject: opts.fresh ? newSubject(t.subject, t.id) : replySubject(t.subject, t.id),
      text: link ? `${body}\n\n${link.label}: ${link.url}\n(الرابط صالح 30 يوم)` : body,
      html: `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:15px;line-height:1.7;white-space:pre-wrap">${esc(body)}</div>${button}`,
      headers,
      ...(file ? { attachments: [file] } : {}),
    }),
  });
  if (!r.ok) return { ok: false, error: `resend ${r.status}` };
  return { ok: true };
}
