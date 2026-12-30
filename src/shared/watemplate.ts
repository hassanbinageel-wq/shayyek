/** WhatsApp message templates: Meta's text rules, and ready templates to start from. Shared by the app and the server. */

/** Meta's rules for a template's text, checked before sending so the account holder sees the reason in Arabic. */
export function templateProblem(t: { header?: string | null; body: string; footer?: string | null }): string | null {
  const emoji = /\p{Extended_Pictographic}/u;
  if (t.header && (emoji.test(t.header) || /[\n*_~]/.test(t.header))) return "العنوان بدون إيموجي أو أسطر أو تنسيق (Meta ما تقبلها في العنوان)";
  if (t.header && /\{\{/.test(t.header)) return "العنوان بدون متغيرات";
  if (/^\s*\{\{\s*\d+\s*\}\}/.test(t.body) || /\{\{\s*\d+\s*\}\}\s*$/.test(t.body)) return "لا تبدأ النص أو تنهيه بمتغير مثل {{1}} — حط كلام قبله وبعده";
  if (/\n\s*\n\s*\n/.test(t.body)) return "لا تترك أكثر من سطر فاضي واحد في النص";
  if (t.footer && /\{\{/.test(t.footer)) return "التذييل بدون متغيرات";
  return null;
}


export type WaStarter = { key: string; title: string; name: string; category: "UTILITY" | "MARKETING"; header: string; body: string; footer: string; examples: string[] };

/** Ready templates the account holder starts from and edits (names must be unique in their WhatsApp account). */
export const WA_STARTERS: WaStarter[] = [
  { key: "ready", title: "📦 طلبك جاهز", name: "order_ready", category: "UTILITY", header: "تحديث طلبك", body: "هلا {{1}} 👋\nطلبك رقم {{2}} جاهز وبيوصلك قريب. شكرًا لثقتك فينا 🌸", footer: "", examples: ["أحمد", "12345678"] },
  { key: "shipped", title: "🚚 تم الشحن", name: "order_shipped", category: "UTILITY", header: "تم شحن طلبك", body: "هلا {{1}}، طلبك رقم {{2}} طلع مع شركة الشحن 🚚\nرقم التتبع: {{3}} — تقدر تتابع الشحنة من موقع الشركة.", footer: "", examples: ["أحمد", "12345678", "SA123456789"] },
  { key: "delivered", title: "✅ وصل طلبك", name: "order_delivered", category: "UTILITY", header: "وصل طلبك", body: "هلا {{1}}، تم توصيل طلبك رقم {{2}} ✅\nإذا عندك أي ملاحظة على الطلب رد علينا هنا ونخدمك.", footer: "", examples: ["أحمد", "12345678"] },
  { key: "confirmed", title: "🧾 استلمنا طلبك", name: "order_confirmed", category: "UTILITY", header: "استلمنا طلبك", body: "هلا {{1}}، وصلنا طلبك رقم {{2}} بمبلغ {{3}} ريال ✅\nنجهّزه الحين، وبنبلغك أول ما يطلع.", footer: "", examples: ["أحمد", "12345678", "150"] },
  { key: "payment", title: "💳 باقي الدفع", name: "payment_reminder", category: "UTILITY", header: "طلبك بانتظار الدفع", body: "هلا {{1}}، طلبك رقم {{2}} محجوز لك وباقي دفع {{3}} ريال.\nإذا دفعت تجاهل الرسالة، وإذا واجهتك مشكلة رد علينا هنا.", footer: "", examples: ["أحمد", "12345678", "150"] },
  { key: "pickup", title: "🏬 جاهز للاستلام", name: "pickup_ready", category: "UTILITY", header: "طلبك جاهز للاستلام", body: "هلا {{1}}، طلبك رقم {{2}} جاهز وتقدر تستلمه من {{3}} 🏬\nجيب معك رقم الطلب عند الاستلام.", footer: "", examples: ["أحمد", "12345678", "فرع العليا"] },
  { key: "delayed", title: "⏳ تأخر الطلب", name: "order_delayed", category: "UTILITY", header: "تحديث على موعد طلبك", body: "هلا {{1}}، نعتذر منك، طلبك رقم {{2}} تأخر شوي والموعد الجديد {{3}}.\nإذا ما يناسبك رد علينا هنا ونرتبها لك.", footer: "", examples: ["أحمد", "12345678", "الخميس 5 مارس"] },
  { key: "appointment", title: "📅 تذكير بموعدك", name: "appointment_reminder", category: "UTILITY", header: "تذكير بموعدك", body: "هلا {{1}}، نذكّرك بموعدك يوم {{2}} الساعة {{3}} 📅\nإذا تبغى تغيّره أو تلغيه رد علينا هنا.", footer: "", examples: ["أحمد", "الخميس", "5:00 مساءً"] },
  { key: "feedback", title: "⭐ رأيك يهمنا", name: "order_feedback", category: "UTILITY", header: "كيف كان طلبك؟", body: "هلا {{1}}، وصلك طلبك رقم {{2}} ونبغى نعرف رأيك ⭐\nرد علينا بملاحظتك، نقرأ كل الردود.", footer: "", examples: ["أحمد", "12345678"] },
  { key: "offer", title: "🎁 عرض بكود خصم", name: "weekend_offer", category: "MARKETING", header: "عرض خاص لك", body: "هلا {{1}} 🎁\nعندنا لك خصم {{2}} على كل المنتجات بالكود {{3}} — العرض لفترة محدودة.", footer: "للإلغاء رد بكلمة إيقاف", examples: ["أحمد", "20%", "SAVE20"] },
  { key: "stock", title: "🔔 رجع متوفر", name: "back_in_stock", category: "MARKETING", header: "رجع متوفر", body: "هلا {{1}} 🔔\nالمنتج اللي كنت تنتظره «{{2}}» رجع متوفر — الكمية محدودة، الحق عليه.", footer: "للإلغاء رد بكلمة إيقاف", examples: ["أحمد", "فنجان القهوة"] },
  { key: "cart", title: "🛒 سلتك تنتظرك", name: "cart_reminder", category: "MARKETING", header: "سلتك تنتظرك", body: "هلا {{1}} 🛒\nتركت «{{2}}» في سلتك وما كمّلت الطلب. إذا عندك سؤال قبل ما تطلب رد علينا هنا ونساعدك.", footer: "للإلغاء رد بكلمة إيقاف", examples: ["أحمد", "فنجان القهوة"] },
  { key: "arrival", title: "✨ وصل جديد", name: "new_arrival", category: "MARKETING", header: "وصل جديدنا", body: "هلا {{1}} ✨\nوصلنا «{{2}}» وحبينا تكون من أول اللي يشوفونه. رد علينا هنا ونرسل لك التفاصيل.", footer: "للإلغاء رد بكلمة إيقاف", examples: ["أحمد", "مجموعة الشتاء"] },
];
