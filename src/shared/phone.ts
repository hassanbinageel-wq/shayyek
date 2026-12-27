/**
 * The account holder's mobile number (asked at sign-up): a country code picked from the list plus the local
 * number. Stored as E.164 ("+967771234567"). The country code later decides which payment methods the account
 * sees (the server reads it; nothing is shown before sign-up).
 */
export type PhoneCountry = { iso: string; dial: string; name: string; flag: string; min: number; max: number; /** mobiles start with this digit (where known) */ lead?: string; /** the full check where a country takes more than mobiles (overrides lead) */ fits?: RegExp; hint?: string };

/** Gulf and Arab countries first (most customers), then a few others. min/max = digits after the country code. */
export const PHONE_COUNTRIES: PhoneCountry[] = [
  { iso: "SA", dial: "966", name: "السعودية", flag: "🇸🇦", min: 9, max: 9, lead: "5" },
  {
    iso: "YE", dial: "967", name: "اليمن", flag: "🇾🇪", min: 7, max: 9, lead: "7",
    // Mobile: 9 digits starting with 7. Landline (بيت): the area code 1–7 then 6–7 digits (01, 02, 05 … without the 0).
    fits: /^(7\d{8}|[1-7]\d{6,7})$/,
    hint: "رقم اليمن: جوال 9 أرقام يبدأ بـ 7، أو رقم بيت مع رمز المنطقة مثل 05XXXXXX",
  },
  { iso: "AE", dial: "971", name: "الإمارات", flag: "🇦🇪", min: 8, max: 9 },
  { iso: "KW", dial: "965", name: "الكويت", flag: "🇰🇼", min: 8, max: 8 },
  { iso: "QA", dial: "974", name: "قطر", flag: "🇶🇦", min: 8, max: 8 },
  { iso: "BH", dial: "973", name: "البحرين", flag: "🇧🇭", min: 8, max: 8 },
  { iso: "OM", dial: "968", name: "عُمان", flag: "🇴🇲", min: 8, max: 8 },
  { iso: "EG", dial: "20", name: "مصر", flag: "🇪🇬", min: 10, max: 10 },
  { iso: "JO", dial: "962", name: "الأردن", flag: "🇯🇴", min: 8, max: 9 },
  { iso: "IQ", dial: "964", name: "العراق", flag: "🇮🇶", min: 10, max: 10 },
  { iso: "SY", dial: "963", name: "سوريا", flag: "🇸🇾", min: 9, max: 9 },
  { iso: "LB", dial: "961", name: "لبنان", flag: "🇱🇧", min: 7, max: 8 },
  { iso: "PS", dial: "970", name: "فلسطين", flag: "🇵🇸", min: 9, max: 9 },
  { iso: "SD", dial: "249", name: "السودان", flag: "🇸🇩", min: 9, max: 9 },
  { iso: "LY", dial: "218", name: "ليبيا", flag: "🇱🇾", min: 9, max: 10 },
  { iso: "TN", dial: "216", name: "تونس", flag: "🇹🇳", min: 8, max: 8 },
  { iso: "DZ", dial: "213", name: "الجزائر", flag: "🇩🇿", min: 9, max: 9 },
  { iso: "MA", dial: "212", name: "المغرب", flag: "🇲🇦", min: 9, max: 9 },
  { iso: "SO", dial: "252", name: "الصومال", flag: "🇸🇴", min: 7, max: 9 },
  { iso: "DJ", dial: "253", name: "جيبوتي", flag: "🇩🇯", min: 8, max: 8 },
  { iso: "MR", dial: "222", name: "موريتانيا", flag: "🇲🇷", min: 8, max: 8 },
  { iso: "TR", dial: "90", name: "تركيا", flag: "🇹🇷", min: 10, max: 10 },
  { iso: "MY", dial: "60", name: "ماليزيا", flag: "🇲🇾", min: 9, max: 10 },
  { iso: "GB", dial: "44", name: "بريطانيا", flag: "🇬🇧", min: 10, max: 10 },
  { iso: "US", dial: "1", name: "أمريكا / كندا", flag: "🇺🇸", min: 10, max: 10 },
];

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const toLatin = (s: string) => s.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) & 0xf) % 10));

/**
 * Builds the E.164 number from the picked country and what was typed; null when it doesn't fit that country.
 * Accepts Arabic digits, spaces and dashes, a leading 0 (the local trunk prefix) and a pasted country code.
 */
export function normalizePhone(dial: string, local: string): string | null {
  const c = PHONE_COUNTRIES.find((x) => x.dial === dial);
  if (!c) return null;
  let d = toLatin(local).replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  // Otherwise it is the local number, unless it is too long for that and already starts with the code (pasted).
  else if (!(d.length > c.max && d.startsWith(c.dial))) d = c.dial + d.replace(/^0+/, "");
  d = d.replace(/\D/g, "");
  if (!d.startsWith(c.dial)) return null;
  const rest = d.slice(c.dial.length).replace(/^0+/, "");
  if (rest.length < c.min || rest.length > c.max) return null;
  if (c.fits ? !c.fits.test(rest) : c.lead && !rest.startsWith(c.lead)) return null;
  return `+${c.dial}${rest}`;
}

/**
 * What was typed already carries a country code (+967…, 00967…, or 967… too long to be local): that country and
 * the local part, so the picker can switch to it by itself instead of calling the number wrong.
 */
export function detectTyped(currentDial: string, typed: string): { dial: string; local: string } | null {
  let d = toLatin(typed).replace(/[^\d+]/g, "");
  const cur = PHONE_COUNTRIES.find((x) => x.dial === currentDial);
  let explicit = false;
  if (d.startsWith("+")) { d = d.slice(1); explicit = true; }
  else if (d.startsWith("00")) { d = d.slice(2); explicit = true; }
  d = d.replace(/\D/g, "");
  if (!explicit && (!cur || d.length <= cur.max)) return null;
  const c = phoneCountry(`+${d}`);
  if (!c || d.length <= c.dial.length) return null;
  return { dial: c.dial, local: d.slice(c.dial.length) };
}

/** The typed number doesn't fit the picked country but fits another one exactly (e.g. 7XXXXXXXX with +966 picked). */
export function otherCountryFit(currentDial: string, typed: string): PhoneCountry | null {
  if (normalizePhone(currentDial, typed)) return null;
  return PHONE_COUNTRIES.find((c) => c.lead && c.dial !== currentDial && normalizePhone(c.dial, typed)) ?? null;
}

/** «9 أرقام يبدأ بـ 5» — what the picked country expects, for the error under the field. */
export function phoneHint(dial: string): string {
  const c = PHONE_COUNTRIES.find((x) => x.dial === dial);
  if (!c) return "";
  if (c.hint) return c.hint;
  const len = c.min === c.max ? `${c.min} أرقام` : `${c.min}–${c.max} أرقام`;
  return `رقم ${c.name} ${len}${c.lead ? ` يبدأ بـ ${c.lead}` : ""}`;
}

/** A stored number back to its country (the longest matching code), or null. */
export function phoneCountry(e164: string | null | undefined): PhoneCountry | null {
  if (!e164 || !/^\+\d{6,16}$/.test(e164)) return null;
  const d = e164.slice(1);
  return [...PHONE_COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => d.startsWith(c.dial)) ?? null;
}

/** Checks a stored-form number ("+967…"), as the server receives it. */
export function validE164(v: string): string | null {
  const clean = toLatin(v).replace(/[^\d+]/g, "");
  const c = phoneCountry(clean);
  return c ? normalizePhone(c.dial, clean) : null;
}
