import { bindLink, linkRefusal, retireLink } from "./linklock";
import type { Env } from "../env";
import { all, first, getSetting, OWNER_TENANT, run } from "../lib/db";
import { decryptSecret, encryptSecret } from "../lib/crypto";
import { evaluateMatch } from "../../shared/match";
import { countMessage, getEntitlement, monthlyMessages } from "./plans";
import { suggestLabel } from "./inbox";
import { orderStatusReply } from "./orderstatus";
import { sallaLiveStatus } from "./salla";
import { templateProblem } from "../../shared/watemplate";
export { templateProblem };

/**
 * WhatsApp Business (Cloud API), connected with Meta's Embedded Signup on the same Meta app as Instagram and Facebook.
 * Phase 1: people who write to the business number get an automatic reply (welcome or keyword, with up to 3 reply
 * buttons), conversations show in the inbox, and the business replies by hand inside the 24-hour customer service
 * window. People are identified by their business-scoped user id (BSUID, `user_id`), as Meta asks; the phone number
 * is kept only when WhatsApp shares it.
 */
type Fetch = typeof fetch;
const graph = (env: Env) => `https://graph.facebook.com/${env.META_API_VERSION || "v26.0"}`;
const tokenAad = (phoneNumberId: string) => `wa-phone:${phoneNumberId}`;
export const WA_WINDOW_MS = 24 * 3600_000;
export const WA_PERSON_COOLDOWN_MS = 24 * 3600_000;
export const WA_RULES_MAX = 30;
/** A reply button's id: "war:<rule id>:<button index>". */
const BUTTON_ID = /^war:(\d+):(\d)$/;

export class WaConnectError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function getJson(f: Fetch, url: string, init?: RequestInit): Promise<any> {
  const r = await f(url, init);
  const j: any = await r.json().catch(() => ({}));
  // Meta's own explanation (error_user_msg) is clearer than the generic message («Invalid parameter»).
  if (!r.ok || j?.error) throw new Error(String(j?.error?.error_user_msg || j?.error?.error_user_title || j?.error?.message || `HTTP ${r.status}`).slice(0, 300));
  return j;
}

/** WhatsApp is open for this customer: the owner, or the owner opened it for everyone, or for this customer. */
export async function whatsappOpenFor(db: D1Database, tenantId: number, isOwner: boolean): Promise<boolean> {
  return (
    isOwner ||
    tenantId === OWNER_TENANT ||
    (await getSetting<boolean>(db, OWNER_TENANT, "whatsapp_customers", false)) === true ||
    (await getSetting<boolean>(db, tenantId, "whatsapp_access", false)) === true ||
    // The account given to Meta's reviewers.
    (await getSetting<boolean>(db, tenantId, "facebook_extras_access", false)) === true
  );
}

/** The Embedded Signup configuration id (Facebook Login for Business > Configurations), set by the owner. */
export async function waConfigId(db: D1Database): Promise<string | null> {
  const v = await getSetting<string>(db, OWNER_TENANT, "wa_config_id", "");
  return typeof v === "string" && /^\d{5,30}$/.test(v) ? v : null;
}

export type WaAccount = { phone_number_id: string; waba_id: string; display_phone: string | null; verified_name: string | null; status: string; webhook_status: string; coexistence: number; connected_at: number | null; last_webhook_at: number | null };

/** The customer's connected number (no token), or null. */
export async function tenantWhatsapp(db: D1Database, tenantId: number): Promise<WaAccount | null> {
  return first<WaAccount>(
    db,
    "SELECT phone_number_id, waba_id, display_phone, verified_name, status, webhook_status, coexistence, connected_at, last_webhook_at FROM whatsapp_accounts WHERE tenant_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1",
    tenantId,
  );
}

export async function waToken(env: Env, phoneNumberId: string): Promise<string | null> {
  const row = await first<{ token_ciphertext: string | null; token_iv: string | null }>(env.DB, "SELECT token_ciphertext, token_iv FROM whatsapp_accounts WHERE phone_number_id = ? AND status = 'active'", phoneNumberId);
  if (!row?.token_ciphertext || !row.token_iv) return null;
  try {
    return await decryptSecret(row.token_ciphertext, row.token_iv, env.TOKEN_ENC_KEY, tokenAad(phoneNumberId));
  } catch {
    return null;
  }
}

function sixDigits(): string {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(100000 + (a[0] % 900000));
}

/** The subscription's lock on its number (or the owner's pass), then the previous number is replaced. */
async function makeRoom(env: Env, tenantId: number, phoneNumberId: string, display: string | null, replaces: boolean, f: Fetch): Promise<void> {
  const refusal = await linkRefusal(env, tenantId, "whatsapp", phoneNumberId, display);
  if (refusal) throw new WaConnectError("locked", refusal);
  if (replaces) await disconnectWhatsapp(env, tenantId, f);
  await retireLink(env, tenantId, "whatsapp", phoneNumberId);
}

/**
 * Finish Embedded Signup (server to server, as Meta asks): exchange the code for the business token, read the number,
 * subscribe the app to the WABA's webhooks, and register the number for Cloud API (skipped for a WhatsApp Business app
 * number: it is already registered). One number per subscription; a number belongs to one customer.
 */
export async function completeSignup(
  env: Env,
  tenantId: number,
  input: { code: string; waba_id: string; phone_number_id: string; business_id?: string | null; coexistence: boolean },
  f: Fetch = (i, init) => fetch(i, init),
): Promise<{ phone_number_id: string; display_phone: string | null; verified_name: string | null; webhook_status: string }> {
  const db = env.DB;
  const other = await first<{ tenant_id: number }>(db, "SELECT tenant_id FROM whatsapp_accounts WHERE phone_number_id = ? AND status = 'active'", input.phone_number_id);
  if (other && other.tenant_id !== tenantId) throw new WaConnectError("owned_by_other_customer", "هذا الرقم مربوط بحساب عميل آخر");
  const mine = await first<{ phone_number_id: string }>(db, "SELECT phone_number_id FROM whatsapp_accounts WHERE tenant_id = ? AND status = 'active' AND phone_number_id != ?", tenantId, input.phone_number_id);

  const base = graph(env);
  const tok = await getJson(f, `${base}/oauth/access_token?${new URLSearchParams({ client_id: env.FACEBOOK_APP_ID!, client_secret: env.FACEBOOK_APP_SECRET!, code: input.code })}`);
  const token = String(tok.access_token ?? "");
  if (!token) throw new WaConnectError("token", "تعذّر إكمال الربط مع Meta");
  const auth = { Authorization: `Bearer ${token}` };
  const num = await getJson(f, `${base}/${encodeURIComponent(input.phone_number_id)}?fields=display_phone_number,verified_name`, { headers: auth }).catch(() => ({}));
  await makeRoom(env, tenantId, input.phone_number_id, num.display_phone_number ? String(num.display_phone_number) : null, !!mine, f);
  let webhook = "subscribed";
  try {
    await getJson(f, `${base}/${encodeURIComponent(input.waba_id)}/subscribed_apps`, { method: "POST", headers: auth });
  } catch {
    webhook = "failed";
  }
  if (!input.coexistence) {
    // Two-step verification PIN for the number: random, kept encrypted with the token (needed only to register again).
    try {
      await getJson(f, `${base}/${encodeURIComponent(input.phone_number_id)}/register`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", pin: sixDigits() }),
      });
    } catch (e) {
      throw new WaConnectError("register", `تعذّر تفعيل الرقم على واتساب: ${String((e as Error).message).slice(0, 120)}`);
    }
  }
  const sealed = await encryptSecret(token, env.TOKEN_ENC_KEY, tokenAad(input.phone_number_id));
  const now = Date.now();
  await run(
    db,
    `INSERT INTO whatsapp_accounts (tenant_id, waba_id, phone_number_id, business_id, display_phone, verified_name, token_ciphertext, token_iv, status, webhook_status, coexistence, connected_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
     ON CONFLICT(phone_number_id) DO UPDATE SET tenant_id = excluded.tenant_id, waba_id = excluded.waba_id, business_id = excluded.business_id, display_phone = excluded.display_phone,
       verified_name = excluded.verified_name, token_ciphertext = excluded.token_ciphertext, token_iv = excluded.token_iv, status = 'active', webhook_status = excluded.webhook_status,
       coexistence = excluded.coexistence, connected_at = COALESCE(whatsapp_accounts.connected_at, excluded.connected_at), updated_at = excluded.updated_at`,
    tenantId, input.waba_id, input.phone_number_id, input.business_id ?? null, num.display_phone_number ? String(num.display_phone_number) : null, num.verified_name ? String(num.verified_name) : null,
    sealed.ciphertext, sealed.iv, webhook, input.coexistence ? 1 : 0, now, now,
  );
  await bindLink(env, tenantId, "whatsapp", input.phone_number_id, num.display_phone_number ? String(num.display_phone_number) : null);
  return { phone_number_id: input.phone_number_id, display_phone: num.display_phone_number ?? null, verified_name: num.verified_name ?? null, webhook_status: webhook };
}

/**
 * Owner only: connect a number by hand with a token from Meta (App dashboard > WhatsApp > API Setup, or a system user
 * token). Used for Meta's test number while Embedded Signup waits on app review. The token is checked against the
 * number and the WABA, the app is subscribed to the WABA's webhooks, and the number is not registered again.
 */
export async function manualConnect(
  env: Env,
  tenantId: number,
  input: { waba_id: string; phone_number_id: string; access_token: string },
  f: Fetch = (i, init) => fetch(i, init),
): Promise<{ phone_number_id: string; display_phone: string | null; verified_name: string | null; webhook_status: string }> {
  const db = env.DB;
  const other = await first<{ tenant_id: number }>(db, "SELECT tenant_id FROM whatsapp_accounts WHERE phone_number_id = ? AND status = 'active'", input.phone_number_id);
  if (other && other.tenant_id !== tenantId) throw new WaConnectError("owned_by_other_customer", "هذا الرقم مربوط بحساب عميل آخر");
  const mine = await first(db, "SELECT 1 FROM whatsapp_accounts WHERE tenant_id = ? AND status = 'active' AND phone_number_id != ?", tenantId, input.phone_number_id);
  const base = graph(env);
  const auth = { Authorization: `Bearer ${input.access_token}` };
  let nums: any;
  try {
    nums = await getJson(f, `${base}/${encodeURIComponent(input.waba_id)}/phone_numbers?fields=id,display_phone_number,verified_name`, { headers: auth });
  } catch (e) {
    throw new WaConnectError("token", `Meta رفضت الرمز أو رقم الحساب: ${String((e as Error).message).slice(0, 120)}`);
  }
  const num = (Array.isArray(nums?.data) ? nums.data : []).find((n: any) => String(n?.id) === input.phone_number_id);
  if (!num) throw new WaConnectError("number_not_in_waba", "معرّف الرقم مو تابع لحساب واتساب هذا");
  await makeRoom(env, tenantId, input.phone_number_id, num.display_phone_number ? String(num.display_phone_number) : null, !!mine, f);
  let webhook = "subscribed";
  try {
    await getJson(f, `${base}/${encodeURIComponent(input.waba_id)}/subscribed_apps`, { method: "POST", headers: auth });
  } catch {
    webhook = "failed";
  }
  const sealed = await encryptSecret(input.access_token, env.TOKEN_ENC_KEY, tokenAad(input.phone_number_id));
  const now = Date.now();
  const display = num.display_phone_number ? String(num.display_phone_number) : null;
  const name = num.verified_name ? String(num.verified_name) : null;
  await run(
    db,
    `INSERT INTO whatsapp_accounts (tenant_id, waba_id, phone_number_id, business_id, display_phone, verified_name, token_ciphertext, token_iv, status, webhook_status, coexistence, connected_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 'active', ?, 0, ?, ?)
     ON CONFLICT(phone_number_id) DO UPDATE SET tenant_id = excluded.tenant_id, waba_id = excluded.waba_id, display_phone = excluded.display_phone,
       verified_name = excluded.verified_name, token_ciphertext = excluded.token_ciphertext, token_iv = excluded.token_iv, status = 'active', webhook_status = excluded.webhook_status,
       connected_at = COALESCE(whatsapp_accounts.connected_at, excluded.connected_at), updated_at = excluded.updated_at`,
    tenantId, input.waba_id, input.phone_number_id, display, name, sealed.ciphertext, sealed.iv, webhook, now, now,
  );
  await bindLink(env, tenantId, "whatsapp", input.phone_number_id, display);
  return { phone_number_id: input.phone_number_id, display_phone: display, verified_name: name, webhook_status: webhook };
}

// ---------------------------------------------------------------------------------------------------------------
// Message templates (business-initiated messages need an approved template)
// ---------------------------------------------------------------------------------------------------------------

export type WaTemplate = { id: string; name: string; status: string; category: string; language: string; body: string; header: string | null; footer: string | null; rejected_reason: string | null; examples: string[] };
export type WaTemplateInput = { name: string; category: "MARKETING" | "UTILITY"; language: string; header?: string | null; body: string; footer?: string | null; examples?: string[] };

/** {{1}}, {{2}} … in the body, in order. Meta needs them numbered from 1 without gaps, with one example each. */
export function templateVars(body: string): number[] {
  return [...new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
}

async function waTemplateAuth(env: Env, tenantId: number): Promise<{ waba: string; auth: Record<string, string> }> {
  const a = await tenantWhatsapp(env.DB, tenantId);
  if (!a) throw new WaConnectError("not_connected", "اربط رقم واتساب أول");
  const token = await waToken(env, a.phone_number_id);
  if (!token) throw new WaConnectError("reconnect", "أعد ربط واتساب");
  return { waba: a.waba_id, auth: { Authorization: `Bearer ${token}` } };
}

export async function listTemplates(env: Env, tenantId: number, f: Fetch = (i, init) => fetch(i, init)): Promise<WaTemplate[]> {
  const { waba, auth } = await waTemplateAuth(env, tenantId);
  const j = await getJson(f, `${graph(env)}/${encodeURIComponent(waba)}/message_templates?fields=id,name,status,category,language,components,rejected_reason&limit=100`, { headers: auth });
  return (Array.isArray(j?.data) ? j.data : []).map((t: any) => {
    const comp = (type: string) => (Array.isArray(t.components) ? t.components : []).find((x: any) => x?.type === type);
    const header = comp("HEADER");
    return {
      id: String(t.id ?? ""),
      name: String(t.name ?? ""),
      status: String(t.status ?? ""),
      category: String(t.category ?? ""),
      language: String(t.language ?? ""),
      body: String(comp("BODY")?.text ?? ""),
      header: header?.format === "TEXT" && header.text ? String(header.text) : null,
      footer: comp("FOOTER")?.text ? String(comp("FOOTER").text) : null,
      rejected_reason: t.rejected_reason && t.rejected_reason !== "NONE" ? String(t.rejected_reason) : null,
      // The example values sent with the template: they fill a test send.
      examples: (Array.isArray(comp("BODY")?.example?.body_text?.[0]) ? comp("BODY").example.body_text[0] : []).map((x: unknown) => String(x).slice(0, 200)),
    };
  });
}

export async function createTemplate(env: Env, tenantId: number, t: WaTemplateInput, f: Fetch = (i, init) => fetch(i, init)): Promise<{ id: string; status: string }> {
  const problem = templateProblem(t);
  if (problem) throw new WaConnectError("rules", problem);
  const vars = templateVars(t.body);
  if (vars.some((v, i) => v !== i + 1)) throw new WaConnectError("vars", "المتغيرات لازم تكون {{1}} ثم {{2}} بالترتيب");
  const examples = (t.examples ?? []).map((x) => x.trim()).filter(Boolean);
  if (examples.length < vars.length) throw new WaConnectError("examples", "اكتب مثال لكل متغير");
  const body: Record<string, unknown> = { type: "BODY", text: t.body };
  if (vars.length) body.example = { body_text: [examples.slice(0, vars.length)] };
  const components: Record<string, unknown>[] = [];
  if (t.header) components.push({ type: "HEADER", format: "TEXT", text: t.header });
  components.push(body);
  if (t.footer) components.push({ type: "FOOTER", text: t.footer });
  const { waba, auth } = await waTemplateAuth(env, tenantId);
  try {
    const j = await getJson(f, `${graph(env)}/${encodeURIComponent(waba)}/message_templates`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: t.name, category: t.category, language: t.language, components }),
    });
    return { id: String(j.id ?? ""), status: String(j.status ?? "PENDING") };
  } catch (e) {
    throw new WaConnectError("meta", `رفضت Meta القالب: ${String((e as Error).message).slice(0, 160)}`);
  }
}

export async function deleteTemplate(env: Env, tenantId: number, name: string, f: Fetch = (i, init) => fetch(i, init)): Promise<void> {
  const { waba, auth } = await waTemplateAuth(env, tenantId);
  try {
    await getJson(f, `${graph(env)}/${encodeURIComponent(waba)}/message_templates?name=${encodeURIComponent(name)}`, { method: "DELETE", headers: auth });
  } catch (e) {
    throw new WaConnectError("meta", `تعذّر الحذف: ${String((e as Error).message).slice(0, 160)}`);
  }
}

export async function disconnectWhatsapp(env: Env, tenantId: number, f: Fetch = (i, init) => fetch(i, init)): Promise<boolean> {
  const a = await tenantWhatsapp(env.DB, tenantId);
  if (!a) return false;
  const token = await waToken(env, a.phone_number_id);
  // Other numbers of the same WABA may belong to this customer only; one number per subscription, so unsubscribe.
  if (token) await f(`${graph(env)}/${encodeURIComponent(a.waba_id)}/subscribed_apps`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  await run(env.DB, "UPDATE whatsapp_accounts SET status = 'disconnected', token_ciphertext = NULL, token_iv = NULL, webhook_status = 'unknown', updated_at = ? WHERE phone_number_id = ?", Date.now(), a.phone_number_id);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------------------------------------------

export interface WaIncoming {
  phoneNumberId: string;
  userId: string; // BSUID
  waId: string | null;
  name: string | null;
  mid: string;
  text: string | null;
  at: number;
  /** A tap on a reply button or a list row: its id. */
  buttonId?: string | null;
}

/** WABA webhook body → incoming messages (text, button / list replies; other types kept as a short note). */
export function waMessagesOf(body: any, now = Date.now()): WaIncoming[] {
  if (body?.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) return [];
  const out: WaIncoming[] = [];
  for (const e of body.entry) {
    for (const ch of e?.changes ?? []) {
      if (ch?.field !== "messages") continue;
      const v = ch.value ?? {};
      const pnid = String(v.metadata?.phone_number_id ?? "");
      if (!pnid || !Array.isArray(v.messages)) continue;
      const contacts: any[] = Array.isArray(v.contacts) ? v.contacts : [];
      for (const m of v.messages) {
        const userId = String(m?.from_user_id ?? "") || String(contacts.find((c) => c?.wa_id && c.wa_id === m?.from)?.user_id ?? "") || "";
        // Older payloads without a BSUID: fall back to the phone number so the person is still handled.
        const who = userId || (m?.from ? `wa:${m.from}` : "");
        if (!who || !m?.id) continue;
        const contact = contacts.find((c) => (userId && c?.user_id === userId) || (m?.from && c?.wa_id === m.from)) ?? contacts[0];
        const at = (Number(m.timestamp) || 0) * 1000 || now;
        let text: string | null = null;
        let buttonId: string | null = null;
        if (m.type === "text") text = typeof m.text?.body === "string" ? m.text.body : null;
        else if (m.type === "interactive") {
          const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
          text = r?.title ? String(r.title) : null;
          buttonId = r?.id ? String(r.id) : null;
        } else if (m.type === "button") text = m.button?.text ? String(m.button.text) : null;
        else text = m.type ? `📎 ${String(m.type)}` : null;
        out.push({ phoneNumberId: pnid, userId: who, waId: m.from ? String(m.from) : null, name: contact?.profile?.name ? String(contact.profile.name).slice(0, 80) : null, mid: String(m.id), text, at, buttonId });
      }
    }
  }
  return out;
}

/** Store the webhook for connected numbers only, and apply delivery statuses to our sent messages. */
export async function storeWhatsappEvents(db: D1Database, body: any, now = Date.now()): Promise<number> {
  if (body?.object !== "whatsapp_business_account" || !Array.isArray(body.entry)) return 0;
  let n = 0;
  for (const e of body.entry) {
    for (const ch of e?.changes ?? []) {
      const pnid = String(ch?.value?.metadata?.phone_number_id ?? "");
      if (!pnid) continue;
      const known = await first(db, "SELECT 1 FROM whatsapp_accounts WHERE phone_number_id = ? AND status = 'active'", pnid);
      if (!known) continue;
      const kind = ch?.value?.messages ? "message" : ch?.value?.statuses ? "status" : "other";
      await run(db, "INSERT INTO whatsapp_events (phone_number_id, kind, payload, received_at) VALUES (?, ?, ?, ?)", pnid, kind, JSON.stringify(ch).slice(0, 20_000), now);
      for (const s of ch?.value?.statuses ?? []) {
        if (s?.id && s?.status) await run(db, "UPDATE wa_messages SET status = ? WHERE mid = ? AND (status IS NULL OR status != 'read')", String(s.status).slice(0, 20), String(s.id));
      }
      await run(db, "UPDATE whatsapp_accounts SET last_webhook_at = ? WHERE phone_number_id = ?", now, pnid);
      n++;
    }
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Sending and the conversation log
// ---------------------------------------------------------------------------------------------------------------

/** Send to a person by BSUID (or phone when the id is a "wa:<phone>" fallback). */
/**
 * Sends to a person. With their phone number known (wa_id), to that number first — Meta's test numbers deliver only to
 * the numbers on their list, matched by number — then by their business-scoped user id (BSUID). The error is Meta's own.
 */
/** Shown to the customer when Meta says the number's authorization ended (code 190). */
export const WA_EXPIRED = "انتهى تفويض واتساب — أعد الربط من صفحة «الربط» ثم أرسل من جديد";

export async function sendWhatsapp(env: Env, phoneNumberId: string, userId: string, message: Record<string, unknown>, token: string, f: Fetch, waId?: string | null): Promise<{ ok: true; mid: string | null } | { ok: false; error: string; expired?: boolean }> {
  const targets: Array<Record<string, string>> = [];
  if (userId.startsWith("wa:")) targets.push({ to: userId.slice(3) });
  else {
    if (waId && /^\d{6,20}$/.test(waId)) targets.push({ to: waId });
    targets.push({ recipient: userId });
  }
  let error = "";
  for (const to of targets) {
    try {
      const r = await f(`${graph(env)}/${encodeURIComponent(phoneNumberId)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...to, ...message }),
      });
      const j: any = await r.json().catch(() => ({}));
      if (r.ok && !j?.error) return { ok: true, mid: j.messages?.[0]?.id ? String(j.messages[0].id) : null };
      const e = j?.error ?? {};
      error = String(e.error_data?.details || e.error_user_msg || e.message || `HTTP ${r.status}`).slice(0, 200) + (e.code ? ` (${e.code})` : "");
      if (Number(e.code) === 190) {
        // The connection page says so («يحتاج إعادة ربط») instead of «متصل»; connecting again clears it.
        await run(env.DB, "UPDATE whatsapp_accounts SET webhook_status = 'token_expired', updated_at = ? WHERE phone_number_id = ? AND status = 'active'", Date.now(), phoneNumberId).catch(() => undefined);
        return { ok: false, error, expired: true };
      }
    } catch (err) {
      error = String(err).slice(0, 200);
    }
  }
  return { ok: false, error };
}

export async function recordWaMessage(db: D1Database, m: { participantId: number; direction: "in" | "out"; source: string; text: string | null; mid: string | null; at: number; sentBy?: string | null }): Promise<boolean> {
  const r = await first<{ id: number }>(
    db,
    `INSERT INTO wa_messages (participant_id, direction, source, text, mid, sent_by, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(mid) WHERE mid IS NOT NULL DO NOTHING RETURNING id`,
    m.participantId, m.direction, m.source, m.text?.slice(0, 4000) ?? null, m.mid, m.sentBy ?? null, m.direction === "out" ? "sent" : null, m.at,
  );
  if (!r) return false;
  await run(
    db,
    `UPDATE wa_participants SET last_message_at = MAX(COALESCE(last_message_at, 0), ?)${m.direction === "in" ? ", last_user_message_at = MAX(COALESCE(last_user_message_at, 0), ?)" : ""} WHERE id = ?`,
    ...(m.direction === "in" ? [m.at, m.at, m.participantId] : [m.at, m.participantId]),
  );
  if (m.direction === "in") {
    const label = suggestLabel(m.text);
    if (label) await run(db, "UPDATE wa_participants SET inbox_label = ?, inbox_label_source = 'auto' WHERE id = ? AND (inbox_label IS NULL OR inbox_label_source = 'auto')", label, m.participantId);
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Automatic replies
// ---------------------------------------------------------------------------------------------------------------

export interface WaRule {
  id: number;
  tenant_id: number;
  name: string;
  kind: "message" | "welcome";
  status: "active" | "paused";
  match_all: number;
  keywords: string;
  reply_text: string;
  reply_url: string | null;
  buttons: string;
}
export type WaButton = { title: string; reply: string };

export const ruleKeywords = (r: Pick<WaRule, "keywords">): string[] => {
  try {
    const v = JSON.parse(r.keywords);
    return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
};
export const ruleButtons = (r: Pick<WaRule, "buttons">): WaButton[] => {
  try {
    const v = JSON.parse(r.buttons);
    return Array.isArray(v) ? v.filter((b) => b && typeof b.title === "string" && typeof b.reply === "string").slice(0, 3) : [];
  } catch {
    return [];
  }
};

export function matchWaRule(rules: WaRule[], text: string): { rule: WaRule; keyword: string | null } | null {
  for (const rule of rules) {
    const m = evaluateMatch(text, {
      matchAll: rule.match_all === 1,
      keywords: ruleKeywords(rule).map((keyword) => ({ keyword, kind: "include" as const, matchType: "contains" as const })),
      normalize: { unifyAlef: true },
    });
    if (m.matched) return { rule, keyword: m.keyword ?? null };
  }
  return null;
}

/** The rule's reply as a WhatsApp message: plain text, or reply buttons (up to 3, titles up to 20 characters). */
export function waRuleMessage(r: WaRule): { message: Record<string, unknown>; plain: string } {
  const plain = r.reply_url ? `${r.reply_text}\n${r.reply_url}` : r.reply_text;
  const buttons = ruleButtons(r);
  if (!buttons.length) return { plain, message: { type: "text", text: { body: plain.slice(0, 4096), preview_url: !!r.reply_url } } };
  return {
    plain,
    message: {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: plain.slice(0, 1024) },
        action: { buttons: buttons.map((b, i) => ({ type: "reply", reply: { id: `war:${r.id}:${i}`, title: b.title.slice(0, 20) } })) },
      },
    },
  };
}

export async function waAutomationGate(db: D1Database, tenantId: number, now = Date.now()): Promise<{ ent: Awaited<ReturnType<typeof getEntitlement>> } | { reason: string }> {
  const ent = await getEntitlement(db, tenantId, now);
  if (!ent.active || !ent.limits.whatsapp) return { reason: "plan" };
  if (!(await whatsappOpenFor(db, tenantId, ent.owner))) return { reason: "not_open" };
  if (!(await getSetting(db, tenantId, "automation_enabled", true))) return { reason: "automation_paused" };
  return { ent };
}

const room = async (db: D1Database, tenantId: number, limit: number | null | undefined, now: number) => limit === null || limit === undefined || (await monthlyMessages(db, tenantId, now)) < limit;

export type WaOutcome = { status: "replied" | "recorded" | "ignored"; reason: string };

export async function handleWaMessage(env: Env, m: WaIncoming, f: Fetch = (i, init) => fetch(i, init), now = Date.now()): Promise<WaOutcome> {
  const db = env.DB;
  const acc = await first<{ tenant_id: number; tenant_status: string }>(
    db,
    "SELECT a.tenant_id, t.status AS tenant_status FROM whatsapp_accounts a JOIN tenants t ON t.id = a.tenant_id WHERE a.phone_number_id = ? AND a.status = 'active'",
    m.phoneNumberId,
  );
  if (!acc) return { status: "ignored", reason: "unknown_number" };
  const tenantId = acc.tenant_id;
  const p = await first<{ id: number; created_at: number; welcomed_at: number | null }>(
    db,
    `INSERT INTO wa_participants (tenant_id, phone_number_id, user_id, wa_id, name, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(phone_number_id, user_id) DO UPDATE SET tenant_id = excluded.tenant_id, wa_id = COALESCE(excluded.wa_id, wa_participants.wa_id), name = COALESCE(excluded.name, wa_participants.name)
     RETURNING id, created_at, welcomed_at`,
    tenantId, m.phoneNumberId, m.userId, m.waId, m.name, now,
  );
  const who = p!;
  if (!(await recordWaMessage(db, { participantId: who.id, direction: "in", source: "user", text: m.text, mid: m.mid, at: m.at }))) return { status: "ignored", reason: "duplicate" };
  if (acc.tenant_status !== "active") return { status: "recorded", reason: "customer_suspended" };
  const gate = await waAutomationGate(db, tenantId, now);
  if ("reason" in gate) return { status: "recorded", reason: gate.reason };
  const token = await waToken(env, m.phoneNumberId);
  if (!token) return { status: "recorded", reason: "no_token" };

  let send: { rule: WaRule | null; keyword: string | null; message: Record<string, unknown>; plain: string; reason: string } | null = null;
  const tap = m.buttonId ? BUTTON_ID.exec(m.buttonId) : null;
  if (tap) {
    // A tap on one of our reply buttons: that button's reply (the rule may be paused since; its buttons still answer).
    const rule = await first<WaRule>(db, "SELECT * FROM whatsapp_rules WHERE id = ? AND tenant_id = ?", Number(tap[1]), tenantId);
    const b = rule ? ruleButtons(rule)[Number(tap[2])] : null;
    if (!rule || !b) return { status: "recorded", reason: "button_unavailable" };
    send = { rule, keyword: b.title, message: { type: "text", text: { body: b.reply.slice(0, 4096), preview_url: /https?:\/\//.test(b.reply) } }, plain: b.reply, reason: "button" };
  } else {
    // «وين طلبي؟» / an order number: the order status from the connected store (when turned on).
    const order = await orderStatusReply(db, tenantId, `wa:${who.id}`, m.text, sallaLiveStatus(env));
    const rules = order ? [] : await all<WaRule>(db, "SELECT * FROM whatsapp_rules WHERE tenant_id = ? AND status = 'active' ORDER BY id", tenantId);
    if (order) send = { rule: null, keyword: "order", message: { type: "text", text: { body: order } }, plain: order, reason: "order_status" };
    let hit = m.text ? matchWaRule(rules.filter((r) => r.kind === "message"), m.text) : null;
    if (!hit && !who.welcomed_at) {
      const w = rules.find((r) => r.kind === "welcome");
      if (w) hit = { rule: w, keyword: null };
    }
    if (!send) {
      if (!hit) return { status: "recorded", reason: "no_rule_match" };
      send = { rule: hit.rule, keyword: hit.keyword, ...waRuleMessage(hit.rule), reason: hit.rule.kind === "welcome" ? "welcome" : "keyword" };
    }
  }
  if (!send) return { status: "recorded", reason: "no_rule_match" };

  const recent =
    send.rule && send.reason === "keyword"
      ? await first(db, "SELECT id FROM whatsapp_replies WHERE rule_id = ? AND user_id = ? AND created_at > ? AND status = 'sent' LIMIT 1", send.rule.id, m.userId, now - WA_PERSON_COOLDOWN_MS)
      : null;
  // The incoming message id claims this reply: a retried webhook finds it taken.
  const claim = await first<{ id: number }>(
    db,
    "INSERT INTO whatsapp_replies (tenant_id, phone_number_id, rule_id, mid, user_id, keyword, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(mid) DO NOTHING RETURNING id",
    tenantId, m.phoneNumberId, send.rule?.id ?? null, m.mid, m.userId, send.keyword, recent ? "cooldown" : null, now,
  );
  if (!claim) return { status: "ignored", reason: "duplicate" };
  if (recent) return { status: "recorded", reason: "person_cooldown" };
  if (!(await room(db, tenantId, gate.ent.limits.monthly_messages, now))) {
    await run(db, "UPDATE whatsapp_replies SET error = 'quota' WHERE id = ?", claim.id);
    return { status: "recorded", reason: "quota" };
  }
  const r = await sendWhatsapp(env, m.phoneNumberId, m.userId, send.message, token, f, m.waId);
  if (!r.ok) {
    await run(db, "UPDATE whatsapp_replies SET status = 'failed', error = ? WHERE id = ?", r.error, claim.id);
    return { status: "recorded", reason: "send_failed" };
  }
  await countMessage(db, tenantId, now);
  await run(db, "UPDATE whatsapp_replies SET status = 'sent' WHERE id = ?", claim.id);
  if (send.reason === "welcome") await run(db, "UPDATE wa_participants SET welcomed_at = ? WHERE id = ?", now, who.id);
  await recordWaMessage(db, { participantId: who.id, direction: "out", source: "bot", text: send.plain, mid: r.mid, at: now });
  return { status: "replied", reason: send.reason };
}

export async function handleWaMessages(env: Env, msgs: WaIncoming[], f?: Fetch): Promise<void> {
  for (const m of msgs) {
    try {
      await handleWaMessage(env, m, f);
    } catch (e) {
      console.error("whatsapp handling failed", String(e).slice(0, 200));
    }
  }
}

export type WaSimResult = { status: "replied" | "ignored"; reason: string; rule?: { id: number; name: string; kind: string } | null; keyword?: string | null; reply?: { text: string; buttons: string[] } };

/** Simulator (dry run): what would be answered to a WhatsApp message. Nothing is sent or stored. */
export async function simulateWa(db: D1Database, tenantId: number, input: { text: string; firstTime?: boolean; ruleId?: number | null }): Promise<WaSimResult> {
  const gate = await waAutomationGate(db, tenantId);
  if ("reason" in gate) return { status: "ignored", reason: gate.reason };
  const rows = await all<WaRule>(db, "SELECT * FROM whatsapp_rules WHERE tenant_id = ? ORDER BY id", tenantId);
  const pick = input.ruleId ? rows.filter((r) => r.id === input.ruleId) : rows.filter((r) => r.status === "active");
  let hit = input.text ? matchWaRule(pick.filter((r) => r.kind === "message"), input.text) : null;
  if (!hit && input.firstTime) {
    const w = pick.find((r) => r.kind === "welcome");
    if (w) hit = { rule: w, keyword: null };
  }
  if (!hit) return { status: "ignored", reason: "no_rule_match" };
  const { plain } = waRuleMessage(hit.rule);
  return { status: "replied", reason: hit.rule.kind, rule: { id: hit.rule.id, name: hit.rule.name, kind: hit.rule.kind }, keyword: hit.keyword, reply: { text: plain, buttons: ruleButtons(hit.rule).map((b) => b.title) } };
}
