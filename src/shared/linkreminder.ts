/** «ذكّر اللي ما ضغط الرابط»: the example texts, grey in the empty boxes (the store writes its own to turn it on). */
export const LINK_REMINDER_TEXT = "هلا 👋 لسا الرابط عندك. إذا عندك سؤال عن المنتج رد علينا هنا.";
export const LINK_ASK_TEXT = "هلا 🌸 شكرًا على تعليقك، نرسل لك الرابط؟";
export const LINK_ASK_BUTTON = "إيه أرسله";

export const LINK_REMINDER_OPTIONS: ReadonlyArray<readonly [number, string]> = [
  [60, "بعد ساعة"],
  [180, "بعد 3 ساعات"],
  [720, "بعد 12 ساعة"],
];

interface Reminder {
  type: string;
  link_reminder_minutes: number;
  link_reminder_text?: string | null;
  link_ask_text?: string | null;
  link_ask_button?: string | null;
  send_menu?: number | boolean;
}

/** On comments the question always comes first, except with a menu or a follow requirement (they have their own first message). */
export function asksBeforeLink(c: Reminder, gated: boolean): boolean {
  return c.type === "comment" && c.link_reminder_minutes > 0 && !c.send_menu && !gated;
}

/** What is still to be written before the reminder can be on. */
export function reminderMissing(c: Reminder, gated: boolean): Array<"link_reminder_text" | "link_ask_text" | "link_ask_button"> {
  if (!(c.link_reminder_minutes > 0) || c.send_menu) return [];
  return (["link_reminder_text", ...(asksBeforeLink(c, gated) ? (["link_ask_text", "link_ask_button"] as const) : [])] as const).filter((k) => !c[k]?.trim());
}

/** Whether the message carries a link of its own. */
export const hasLink = (c: { final_url?: string | null; final_text?: string | null }) => !!c.final_url || /https?:\/\/\S/i.test(c.final_text ?? "");
