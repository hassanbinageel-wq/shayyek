/**
 * «وش الباقة المناسبة لك؟» — recommends the cheapest plan that covers what a visitor needs. Pure logic, shared by the
 * pricing page and the tests; it reads the owner's live plans and limits, so a changed price or limit needs no code.
 */
import { convertPrice, type ExchangeRates, type PlanLimits } from "./plans";

export type NeedKey = "comments" | "story" | "dm_menu" | "draws" | "wheel" | "store" | "scheduling" | "facebook" | "whatsapp" | "staff";

export const NEEDS: Array<{ key: NeedKey; icon: string; label: string; hint: string }> = [
  { key: "comments", icon: "💬", label: "ردود على التعليقات", hint: "اللي يعلّق على منشورك يوصله رد تلقائي في الخاص" },
  { key: "story", icon: "📲", label: "ردود الستوري والمنشن", hint: "رد تلقائي لما أحد يرد على الستوري أو يمنشنك" },
  { key: "dm_menu", icon: "🧭", label: "الردود السريعة (أزرار في الرسائل)", hint: "اللي يراسلك توصله أزرار (الأسعار، التوصيل…) وكل زر له رد" },
  { key: "draws", icon: "🎲", label: "سحوبات وقرعة", hint: "اختيار فائز عشوائي عادل من تعليقات منشور" },
  { key: "wheel", icon: "🎡", label: "عجلة الحظ وأكواد خصم", hint: "اللي يعلّق يلف العجلة ويربح كود خصم من متجرك" },
  { key: "store", icon: "🛍️", label: "ربط متجر سلة والمبيعات", hint: "تعرف كم طلب ومبيعات جابت كل أتمتة" },
  { key: "scheduling", icon: "🗓️", label: "جدولة النشر", hint: "تجهّز المنشور أو الريلز وينزل في وقته تلقائيًا" },
  { key: "facebook", icon: "📘", label: "صفحة فيسبوك", hint: "ردود تلقائية على تعليقات الصفحة وماسنجر" },
  { key: "whatsapp", icon: "🟢", label: "واتساب للأعمال", hint: "ردود تلقائية ورسائل واتساب من نفس اللوحة" },
  { key: "staff", icon: "👥", label: "فريق عمل (مستخدمين)", hint: "دخول خاص لكل مستخدم بصلاحيات تحددها" },
];

/** Slider stops (the visitor picks a stop, not a free number). */
export const MESSAGE_STEPS = [50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 30000];
export const CAMPAIGN_STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30];
export const DRAW_STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 30];
export const STAFF_STEPS = [1, 2, 3, 4, 5, 6, 8, 10];

/**
 * The stops a slider offers, from the owner's live plans: up to the biggest limit any plan has (its own limits are
 * stops too), then «غير محدود» (Infinity) when a plan has no limit. Changing a plan's limits changes the sliders.
 */
export function stepsFor(base: number[], limits: Array<number | null | undefined>): number[] {
  const finite = limits.filter((v): v is number => typeof v === "number" && v > 0);
  const max = finite.length ? Math.max(...finite) : 0;
  const out = [...new Set([...base.filter((v) => v <= max), ...finite])].sort((a, b) => a - b);
  if (limits.some((v) => v === null)) out.push(Infinity);
  return out.length ? out : [base[0]];
}
/** The stop nearest to a value (for a default that stays valid when the stops change). */
export const nearestStep = (steps: number[], v: number) => (v === Infinity ? steps.length - 1 : steps.reduce((bi, s, i) => (Math.abs(s - v) < Math.abs(steps[bi] - v) ? i : bi), 0));

export interface FinderInput {
  needs: NeedKey[];
  messages: number;
  campaigns: number;
  draws: number;
  staff: number;
}

export interface FinderPlan {
  id: string;
  name: string;
  price_amount: number | null;
  price_currency: string;
  limits: PlanLimits;
  free?: boolean;
}

export interface FinderResult<P extends FinderPlan = FinderPlan> {
  plan: P;
  /** True when no plan has enough messages: the biggest one is suggested, with extra messages. */
  needsTopup: boolean;
  /** Messages the visitor expects, and what the plan includes per month (null = unlimited). */
  used: number;
  cap: number | null;
  /** Why this plan: the needs that only it (or the plans above it) cover, in words. */
  reasons: string[];
  /** The next plan up, when there is one (to tell the visitor where to go if they grow). */
  next: P | null;
}

const within = (limit: number | null | undefined, want: number) => limit === null || (limit ?? 0) >= want;

/** Whether a plan covers one need (with the visitor's numbers). */
export function covers(l: PlanLimits, need: NeedKey, x: FinderInput): boolean {
  switch (need) {
    case "comments":
      return l.events.includes("comment");
    case "story":
      return l.events.includes("story_reply") && l.events.includes("story_mention");
    case "dm_menu":
      return !!l.dm_menu;
    case "draws":
      return l.draws_per_month !== 0 && within(l.draws_per_month, x.draws);
    case "wheel":
      return !!l.wheel;
    case "store":
      return !!l.store;
    case "scheduling":
      return !!l.scheduling;
    case "facebook":
      return !!l.facebook;
    case "whatsapp":
      return !!l.whatsapp;
    case "staff":
      return (l.staff ?? 0) !== 0 && within(l.staff, x.staff);
  }
}

/** Plans by monthly price in riyals (free first; plans without a price — «تواصل معنا» — last). */
function byPrice<P extends FinderPlan>(plans: P[], rates: ExchangeRates): Array<{ p: P; sar: number }> {
  return plans
    .map((p) => ({ p, sar: p.free ? 0 : p.price_amount === null ? Infinity : convertPrice(p.price_amount, p.price_currency, "SAR", rates) ?? Infinity }))
    .sort((a, b) => a.sar - b.sar);
}

function reasonFor(need: NeedKey, x: FinderInput): string {
  const label = NEEDS.find((n) => n.key === need)!.label;
  if (need === "draws" && x.draws === Infinity) return "سحوبات بدون حد";
  if (need === "staff" && x.staff === Infinity) return "مستخدمين بدون حد";
  if (need === "draws") return x.draws === 1 ? "سحب في الشهر" : x.draws === 2 ? "سحبين في الشهر" : `${x.draws} سحوبات في الشهر`;
  if (need === "staff") return `${x.staff} ${x.staff === 1 ? "مستخدم" : "مستخدمين"}`;
  return label;
}

export function recommendPlan<P extends FinderPlan>(plans: P[], rates: ExchangeRates, x: FinderInput): FinderResult<P> | null {
  const sorted = byPrice(plans, rates);
  if (!sorted.length) return null;
  const fitsFeatures = (l: PlanLimits) => x.needs.every((n) => covers(l, n, x)) && within(l.active_campaigns, x.campaigns);
  const fitsAll = (l: PlanLimits) => fitsFeatures(l) && within(l.monthly_messages, x.messages);
  let i = sorted.findIndex((s) => fitsAll(s.p.limits));
  let needsTopup = false;
  if (i < 0) {
    // Nothing has enough messages: the plan with the most messages among those with the features (extra messages on top).
    const withFeatures = sorted.map((s, k) => ({ s, k })).filter(({ s }) => fitsFeatures(s.p.limits));
    const pool = withFeatures.length ? withFeatures : sorted.map((s, k) => ({ s, k }));
    const best = pool.reduce((a, b) => ((b.s.p.limits.monthly_messages ?? Infinity) > (a.s.p.limits.monthly_messages ?? Infinity) ? b : a));
    i = best.k;
    needsTopup = true;
  }
  const plan = sorted[i].p;
  // The reasons: what the plan just below (the next cheaper one) is missing.
  const reasons: string[] = [];
  const below = i > 0 ? sorted[i - 1].p.limits : null;
  if (below) {
    for (const n of x.needs) if (!covers(below, n, x)) reasons.push(reasonFor(n, x));
    if (!within(below.monthly_messages, x.messages)) reasons.push(`${x.messages.toLocaleString("en-US")} رسالة شهريًا`);
    if (!within(below.active_campaigns, x.campaigns)) reasons.push(`${x.campaigns} أتمتة شغالة بنفس الوقت`);
  }
  const next = sorted.slice(i + 1).find((s) => s.sar !== Infinity)?.p ?? null;
  return { plan, needsTopup, used: x.messages, cap: plan.limits.monthly_messages, reasons, next };
}
