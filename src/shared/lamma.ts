/** «لمّة»: a price that drops for everyone once enough people comment on a post. */

/** Instagram allows the one private reply for 7 days after the comment: the last day is left for sending. */
export const LAMMA_MAX_DAYS = 6;
export const LAMMA_MAX_TARGET = 1000;
export const LAMMA_BUTTON = "اطلب الحين";

/** Example texts, grey in the empty boxes. */
export const LAMMA_TEXT = "اكتملت اللمّة 🎉 السعر صار 99 بدل 150";
export const LAMMA_PUBLIC_TEXT = "وينزل السعر للكل 🔥";
export const LAMMA_FALLBACK_TEXT = "ما اكتمل العدد هالمرة، بس هذا خصم لك على وقفتك معنا 🌸";

/** The flow's state_reason while a person has joined and nothing was sent yet. */
export const LAMMA_JOINED = "lamma_joined";

export interface LammaFields {
  type: string;
  lamma?: number | boolean;
  lamma_target?: number | null;
  lamma_days?: number | null;
  lamma_price_now?: number | null;
  lamma_price?: number | null;
  lamma_public?: number | boolean;
  lamma_public_text?: string | null;
  lamma_fallback?: number | boolean;
  lamma_fallback_text?: string | null;
  lamma_fallback_code?: string | null;
  store_coupon?: string | null;
  final_text?: string | null;
  media_ids?: string[];
}

/** What still has to be filled in, in the order of the form: [field, message]. */
export function lammaMissing(c: LammaFields): Array<[string, string]> {
  if (!c.lamma) return [];
  const out: Array<[string, string]> = [];
  const target = c.lamma_target ?? 0;
  const days = c.lamma_days ?? 0;
  if (c.type !== "comment") out.push(["type", "«لمّة» تشتغل على التعليقات بس"]);
  if (c.media_ids?.length !== 1) out.push(["media_ids", "اختر منشور واحد للمّة"]);
  if (!(target >= 2 && target <= LAMMA_MAX_TARGET)) out.push(["lamma_target", `عدد الأشخاص: من 2 إلى ${LAMMA_MAX_TARGET}`]);
  if (!(days >= 1 && days <= LAMMA_MAX_DAYS)) out.push(["lamma_days", `مدة اللمّة: من يوم إلى ${LAMMA_MAX_DAYS} أيام`]);
  if (!((c.lamma_price_now ?? 0) > 0)) out.push(["lamma_price_now", "اكتب السعر الحين"]);
  if (!((c.lamma_price ?? 0) > 0)) out.push(["lamma_price", "اكتب سعر اللمّة"]);
  else if ((c.lamma_price_now ?? 0) > 0 && c.lamma_price! >= c.lamma_price_now!) out.push(["lamma_price", "سعر اللمّة لازم يكون أقل من السعر الحين"]);
  if (!c.store_coupon?.trim()) out.push(["store_coupon", "اكتب كود الخصم من متجرك"]);
  if (!c.final_text?.trim()) out.push(["final_text", "اكتب الرسالة اللي توصل لما تكتمل اللمّة"]);
  if (c.lamma_fallback && !c.lamma_fallback_text?.trim()) out.push(["lamma_fallback_text", "اكتب الرسالة لو ما اكتمل العدد"]);
  if (c.lamma_fallback && !c.lamma_fallback_code?.trim()) out.push(["lamma_fallback_code", "اكتب كود الخصم لو ما اكتمل العدد"]);
  return out;
}

/** The message with its code: added on a line of its own unless the text already has it. */
export function withCode(text: string, code: string | null | undefined): string {
  const c = code?.trim();
  return !c || text.toLowerCase().includes(c.toLowerCase()) ? text : `${text.trimEnd()}\nكود الخصم: ${c}`;
}

/** A public «وصلنا 31 من 50» goes under one comment in every this many, so replies stay few. */
export const lammaReplyEvery = (target: number) => Math.max(1, Math.ceil(target / 10));

export const lammaProgress = (count: number, target: number, text: string | null | undefined) =>
  `وصلنا ${count} من ${target}، ${text?.trim() || LAMMA_PUBLIC_TEXT}`;

export type LammaStatus = "draft" | "running" | "paused" | "done" | "missed";
/** What the automations list says about it. */
export function lammaStatus(c: { status: string; lamma_ends_at?: number | null; lamma_completed_at?: number | null; lamma_started_at?: number | null }, now: number): LammaStatus {
  if (c.lamma_completed_at) return "done";
  if (!c.lamma_started_at || !c.lamma_ends_at) return "draft";
  if (c.lamma_ends_at <= now) return "missed";
  return c.status === "active" ? "running" : "paused";
}
