import type { PlanLimits } from "../../shared/plans";

type Info = { title: string; text: string; points: string[]; example: { title: string; rows: Array<[string, string, number]> }; has: (l: PlanLimits) => boolean };

/** What each section gives, shown in its place while the plan does not include it. The numbers are a marked example. */
export const LOCKED_PAGES: Record<string, Info> = {
  "/store": {
    title: "اعرف أي منشور جاب لك مبيعات",
    text: "اربط متجرك، وشيّك يحسب لك كل طلب من وين جا.",
    points: ["مبيعات كل أتمتة وكل منشور", "منتجاتك وطلباتها في مكان واحد", "قراءة فقط، وما نحفظ بيانات المشترين الشخصية"],
    example: { title: "مبيعات الأسبوع", rows: [["ريلز «عرض الجمعة»", "2,100 ر.س", 100], ["منشور «وصل حديثًا»", "1,450 ر.س", 69], ["ستوري «كود خصم»", "800 ر.س", 38]] },
    has: (l) => !!l.store,
  },
  "/analytics": {
    title: "اعرف وش يشتغل مع جمهورك",
    text: "كل تعليق ورسالة وضغطة على الرابط، بأرقام واضحة.",
    points: ["كم شخص تفاعل، وكم واحد وصله المحتوى", "كم ضغطة على رابطك", "أكثر الأوقات اللي يتفاعل فيها جمهورك"],
    example: { title: "آخر 7 أيام", rows: [["تعليقات وتفاعلات", "1,284", 100], ["وصلهم المحتوى", "946", 74], ["ضغطوا الرابط", "312", 24]] },
    has: (l) => !!l.campaign_stats,
  },
  "/schedule": {
    title: "جهّز منشوراتك وخلها تنشر لحالها",
    text: "حدد الوقت، وشيّك ينشر على حسابك في إنستقرام.",
    points: ["منشورات وريلز وستوري", "أتمتة تشتغل على المنشور أول ما ينتشر", "تقويم يبيّن لك كل اللي جاي"],
    example: { title: "جدول الأسبوع", rows: [["منشور «وصل حديثًا»", "الأحد 8 م", 100], ["ريلز «عرض الأسبوع»", "الثلاثاء 9 م", 100], ["ستوري «كود خصم»", "الخميس 6 م", 100]] },
    has: (l) => !!l.scheduling,
  },
  "/simulator": {
    title: "جرّب أتمتتك قبل ما تفعّلها",
    text: "اكتب تعليق تجريبي وشوف وش بيوصل للشخص بالضبط.",
    points: ["تشوف الرد العلني والرسالة الخاصة", "تجرّب كل الأزرار", "ما ينرسل شي حقيقي لأي أحد"],
    example: { title: "تجربة تعليق «السعر»", rows: [["التعليق وصل", "تم", 100], ["الرد العلني", "تم", 100], ["الرسالة الخاصة", "تم", 100]] },
    has: (l) => !!l.simulator,
  },
  "/draws": {
    title: "سحوبات عادلة من تعليقات جمهورك",
    text: "اختيار عشوائي للفائز بالشروط اللي تحددها.",
    points: ["من تعليقات المنشور أو ردود الستوري", "تستبعد المكرر بضغطة", "سجل بكل السحوبات والفائزين"],
    example: { title: "سحب «هدية المتابعين»", rows: [["المشاركات", "2,140", 100], ["بعد الشروط", "1,872", 87], ["الفائزين", "3", 4]] },
    has: (l) => l.draws_per_month !== 0 || !!l.wheel,
  },
};

/** The cheapest plan on sale that includes a section. */
export function planWith<P extends { limits: PlanLimits; price_amount: number | null }>(plans: P[], has: (l: PlanLimits) => boolean): P | null {
  return plans.filter((p) => has(p.limits) && p.price_amount != null).sort((a, b) => a.price_amount! - b.price_amount!)[0] ?? null;
}

