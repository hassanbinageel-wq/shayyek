import type { Env } from "../env";
import { all, first, run } from "../lib/db";
import { sha256Hex } from "../lib/crypto";
import { notify } from "./notify";
import { emailLayout, sendEmail } from "./email";

/** «Chrome على Windows» / «تطبيق شيّك على Android» from the client kind and the browser's User-Agent. */
export function deviceLabel(kind: "web" | "device", ua: string | null | undefined): { label: string; key: string } {
  const u = ua ?? "";
  const os = /iPad/i.test(u) ? "iPad" : /iPhone|iPod/i.test(u) ? "iPhone" : /Android/i.test(u) ? "Android" : /Windows/i.test(u) ? "Windows" : /Mac OS X|Macintosh/i.test(u) ? "Mac" : /CrOS/i.test(u) ? "Chromebook" : /Linux/i.test(u) ? "Linux" : "جهاز غير معروف";
  const browser =
    kind === "device"
      ? "تطبيق شيّك"
      : /Edg\//i.test(u) ? "Edge" : /SamsungBrowser/i.test(u) ? "Samsung Internet" : /OPR\/|Opera/i.test(u) ? "Opera" : /Firefox|FxiOS/i.test(u) ? "Firefox" : /CriOS|Chrome\//i.test(u) ? "Chrome" : /Safari/i.test(u) ? "Safari" : "متصفح";
  return { label: `${browser} على ${os}`, key: `${kind}|${browser}|${os}` };
}

const COUNTRY_AR: Record<string, string> = { SA: "السعودية", YE: "اليمن", AE: "الإمارات", KW: "الكويت", QA: "قطر", BH: "البحرين", OM: "عُمان", EG: "مصر", JO: "الأردن", IQ: "العراق", SY: "سوريا", LB: "لبنان", PS: "فلسطين", SD: "السودان", LY: "ليبيا", TN: "تونس", DZ: "الجزائر", MA: "المغرب", TR: "تركيا", US: "أمريكا", GB: "بريطانيا", DE: "ألمانيا", FR: "فرنسا", NL: "هولندا", IN: "الهند", PK: "باكستان", MY: "ماليزيا", ID: "إندونيسيا" };
export const countryName = (code: string | null | undefined) => (code ? COUNTRY_AR[code.toUpperCase()] ?? code.toUpperCase() : null);

/**
 * After a successful login: remembers the device, and when it is a new one (and not the account's very first), tells
 * the account, with the way to end the other sessions. The holder is told by email only: whoever just got in would read
 * (and clear) the bell. The bell, push and Telegram are used when no email reached them, and for a staff login (its
 * holder is someone else). Never throws (the login is already done).
 */
export async function noteLogin(
  env: Env,
  u: { id: number; username: string; tenant_id: number; email?: string | null; email_verified_at?: number | null; display_name?: string | null; role?: string | null },
  kind: "web" | "device",
  ua: string | null | undefined,
  country: string | null | undefined,
  now = Date.now(),
): Promise<"first" | "known" | "new"> {
  try {
    const d = deviceLabel(kind, ua);
    const key = await sha256Hex(d.key);
    const known = await first<{ n: number; me: number }>(
      env.DB,
      "SELECT COUNT(*) AS n, SUM(device_key = ?) AS me FROM known_devices WHERE user_id = ?",
      key,
      u.id,
    );
    if ((known?.me ?? 0) > 0) {
      await run(env.DB, "UPDATE known_devices SET last_seen_at = ? WHERE user_id = ? AND device_key = ?", now, u.id, key);
      return "known";
    }
    await run(
      env.DB,
      "INSERT OR IGNORE INTO known_devices (user_id, device_key, label, country, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)",
      u.id,
      key,
      d.label,
      country ? country.toUpperCase().slice(0, 2) : null,
      now,
      now,
    );
    // The account's first device ever (a new sign-up, or before this existed): remembered without an alert.
    if (!(known?.n ?? 0)) return "first";
    const where = countryName(country);
    const who = u.display_name ? `«${u.display_name}» (${u.username})` : u.username;
    const bell = () => notify(
      env,
      u.tenant_id,
      "security",
      `🔐 دخول جديد لحساب ${who}\nمن ${d.label}${where ? ` — ${where}` : ""}. إذا مو أنت: غيّر كلمة المرور واضغط «إنهاء الجلسات الأخرى» من الإعدادات.`,
    );
    let mailed = false;
    if (u.email && u.email_verified_at) {
      const base = (env.PUBLIC_BASE_URL || "https://shayyek.sa").replace(/\/$/, "");
      const lines = [
        `أحد دخل حسابك في شيّك (${u.username}) من جهاز ما دخل منه قبل:`,
        `${d.label}${where ? ` — ${where}` : ""}`,
        "إذا كنت أنت، ما تحتاج تسوي شي.",
        "إذا مو أنت: غيّر كلمة المرور على طول، واضغط «إنهاء الجلسات الأخرى» من الإعدادات › الأجهزة والجلسات، وفعّل التحقق بخطوتين.",
      ];
      const sent = await sendEmail(env, {
        to: u.email,
        subject: "🔐 دخول جديد لحسابك في شيّك",
        text: lines.join("\n"),
        html: emailLayout({ title: "دخول جديد لحسابك", lines, button: { label: "مو أنا — أمّن حسابي", url: `${base}/#/settings?tab=security` } }),
      }).catch(() => ({ ok: false }));
      mailed = sent.ok;
    }
    if (!mailed || u.role === "staff") await bell();
    return "new";
  } catch (e) {
    console.error("noteLogin failed", String(e).slice(0, 200));
    return "known";
  }
}

/** The devices a login has used (for the security settings). */
export async function knownDevices(db: D1Database, userId: number) {
  return all<{ label: string; country: string | null; first_seen_at: number; last_seen_at: number }>(
    db,
    "SELECT label, country, first_seen_at, last_seen_at FROM known_devices WHERE user_id = ? ORDER BY last_seen_at DESC LIMIT 20",
    userId,
  );
}
