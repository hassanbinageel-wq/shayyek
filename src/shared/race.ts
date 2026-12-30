/** «الأسرع يكسب»: prizes by order of commenting on one post. A prize is any text: a discount, a gift, a link. */

export const RACE_MAX_TIERS = 5;
export const RACE_MAX_PEOPLE = 1000;
export const RACE_PRIZE_MAX = 150;
export const RACE_TEXT_MAX = 300;
export const RACE_BUTTON = "استلم جائزتك";

/** Example texts, grey in the empty boxes. */
export const RACE_TEXT = "مبروك! كنت من الأسرع 🎉";
export const RACE_REST_TEXT = "خلصت الجوائز، بس هذا لك على مشاركتك 🌸 خصم 10%";
export const RACE_PRIZES = ["خصم 30%", "توصيل مجاني", "هدية مع طلبك", "خصم 10%", "كوب مجاني"];

export interface RaceTier {
  count: number | null;
  prize: string;
  /** From the store, one per person: the first code to the first winner, and so on. Empty = no codes. */
  codes?: string[];
}
export interface RaceFields {
  type: string;
  race?: number | boolean;
  race_tiers?: unknown;
  race_rest?: number | boolean;
  race_rest_text?: string | null;
  race_rest_code?: string | null;
  final_text?: string | null;
  media_ids?: string[];
  next_media_only?: number | boolean;
}

/** The prizes as saved (JSON text) or as sent. */
export function parseTiers(v: unknown): RaceTier[] {
  if (Array.isArray(v)) return v as RaceTier[];
  if (typeof v !== "string") return [];
  try {
    const p = JSON.parse(v);
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

export const racePlaces = (tiers: RaceTier[]) => tiers.reduce((n, t) => n + (t.count ?? 0), 0);

/** The prize of a place (counted from 1), or null once they are all taken. */
export function tierOf(tiers: RaceTier[], rank: number): { tier: RaceTier; index: number; last: boolean; code: string | null } | null {
  let end = 0;
  for (const [index, tier] of tiers.entries()) {
    const start = end;
    end += tier.count ?? 0;
    if (rank <= end) return { tier, index, last: rank === end, code: tier.codes?.[rank - start - 1] ?? null };
  }
  return null;
}

/** The codes of the places from..to (counted from 1), as these prizes give them. */
export function codesOfPlaces(tiers: RaceTier[], from: number, to: number): string[] {
  const out: string[] = [];
  for (let r = from; r <= Math.min(to, racePlaces(tiers)); r++) {
    const c = tierOf(tiers, r)?.code;
    if (c) out.push(c.toUpperCase());
  }
  return out;
}

/** A pasted list: one code per line (spaces and commas also part them). */
export const splitCodes = (text: string) => text.split(/[\s,،;]+/).map((c) => c.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase()).filter(Boolean);

/** What still has to be filled in, in the order of the form: [field, message]. */
export function raceMissing(c: RaceFields): Array<[string, string]> {
  if (!c.race) return [];
  const out: Array<[string, string]> = [];
  const tiers = parseTiers(c.race_tiers);
  if (c.type !== "comment") out.push(["type", "«الأسرع يكسب» تشتغل على التعليقات بس"]);
  if (!c.next_media_only && c.media_ids?.length !== 1) out.push(["media_ids", "اختر منشور واحد، أو «المنشور القادم»"]);
  if (!tiers.length) out.push(["race_tiers", "أضف جائزة واحدة على الأقل"]);
  if (tiers.length > RACE_MAX_TIERS) out.push(["race_tiers", `الحد ${RACE_MAX_TIERS} جوائز`]);
  tiers.forEach((t, i) => {
    const name = tiers.length > 1 ? `الجائزة ${i + 1}` : "الجائزة";
    if (!((t.count ?? 0) >= 1)) out.push([`race_tiers.${i}.count`, `${name}: اكتب كم شخص ياخذها`]);
    if (!t.prize?.trim()) out.push([`race_tiers.${i}.prize`, `${name}: اكتب وش يكسبون`]);
    const codes = t.codes?.length ?? 0;
    if (codes && codes < (t.count ?? 0)) out.push([`race_tiers.${i}.codes`, `${name}: كتبت ${codes} من ${t.count} كود. كل شخص له كود لحاله`]);
  });
  const all = tiers.flatMap((t) => (t.codes ?? []).map((x) => x.toUpperCase()));
  const twice = all.find((x, i) => all.indexOf(x) !== i);
  if (twice) out.push(["race_tiers", `الكود ${twice} مكتوب مرتين. كل كود لشخص واحد`]);
  if (racePlaces(tiers) > RACE_MAX_PEOPLE) out.push(["race_tiers", `مجموع الفايزين: ${RACE_MAX_PEOPLE} كحد أقصى`]);
  if (!c.final_text?.trim()) out.push(["final_text", "اكتب رسالة الفوز"]);
  else if (c.final_text.length > RACE_TEXT_MAX) out.push(["final_text", `رسالة الفوز: ${RACE_TEXT_MAX} حرف كحد أقصى`]);
  if (c.race_rest && !c.race_rest_text?.trim()) out.push(["race_rest_text", "اكتب الرسالة اللي توصل للباقي"]);
  return out;
}

const code = (text: string, c: string | null | undefined) => (!c?.trim() || text.toLowerCase().includes(c.trim().toLowerCase()) ? text : `${text.trimEnd()}\nالكود: ${c.trim()}`);

/** The private message of a place: the greeting, the place, the prize and the person's own code; or the one for everybody after the prizes. */
export function raceMessage(c: Pick<RaceFields, "race_tiers" | "race_rest_text" | "race_rest_code" | "final_text">, rank: number, own?: string | null): string {
  const won = tierOf(parseTiers(c.race_tiers), rank);
  if (!won) return code(c.race_rest_text ?? "", c.race_rest_code);
  return code(`${(c.final_text ?? "").trimEnd()}\n🏆 ترتيبك: ${rank}\n🎁 جائزتك: ${won.tier.prize.trim()}`, own);
}

/** Public, so without links: a prize may be one. */
const plain = (prize: string) => prize.replace(/https?:\/\/\S+/gi, "").trim();

/** The public reply under the comment that took the last place of a prize; empty for any other place. */
export function raceAnnounce(tiers: RaceTier[], rank: number): string {
  const won = tierOf(tiers, rank);
  if (!won?.last) return "";
  const next = tiers[won.index + 1];
  if (!next) return "خلصت الجوائز 🏁 شكرًا لكل اللي شارك 🌸";
  const [a, b] = [plain(won.tier.prize), plain(next.prize)];
  return a && b ? `خلصت «${a}» 🏁 والحين: ${b}` : "خلصت الجائزة هذي 🏁 والحين اللي بعدها";
}

export type RaceStatus = "draft" | "running" | "paused" | "done" | "archived";
export function raceStatus(c: { status: string; race_count?: number; race_tiers?: unknown }): RaceStatus {
  if (c.status === "archived" || c.status === "draft") return c.status;
  if ((c.race_count ?? 0) >= racePlaces(parseTiers(c.race_tiers))) return "done";
  return c.status === "active" ? "running" : "paused";
}
