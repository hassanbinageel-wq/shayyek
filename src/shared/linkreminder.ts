/** «ذكّر اللي ما ضغط الرابط»: the example texts (grey in the empty boxes) are what is sent when a box is left empty. */
export const LINK_REMINDER_TEXT = "هلا 👋 لسا الرابط عندك. إذا عندك سؤال عن المنتج رد علينا هنا.";
export const LINK_ASK_TEXT = "هلا 🌸 شكرًا على تعليقك، نرسل لك الرابط؟";
export const LINK_ASK_BUTTON = "إيه أرسله";

export const LINK_REMINDER_OPTIONS: ReadonlyArray<readonly [number, string]> = [
  [60, "بعد ساعة"],
  [180, "بعد 3 ساعات"],
  [720, "بعد 12 ساعة"],
];

/** The question comes first only on comments, and never with a menu or a follow requirement (they have their own first message). */
export function asksBeforeLink(c: { type: string; link_reminder_minutes: number; link_ask: number | boolean; send_menu?: number | boolean }, gated: boolean): boolean {
  return c.type === "comment" && c.link_reminder_minutes > 0 && !!c.link_ask && !c.send_menu && !gated;
}

/** Whether the message carries a link of its own. */
export const hasLink = (c: { final_url?: string | null; final_text?: string | null }) => !!c.final_url || /https?:\/\/\S/i.test(c.final_text ?? "");
