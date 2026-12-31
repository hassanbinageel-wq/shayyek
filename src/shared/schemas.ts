import { LAMMA_MAX_TARGET, lammaMissing, codeList } from "./lamma";
import { parseTiers, RACE_MAX_PEOPLE, RACE_PRIZE_MAX, raceMissing } from "./race";
import { reminderMissing } from "./linkreminder";
import { z } from "zod";
import { clampCooldown, clampDeliveries } from "./limits";
import { MAX_PUBLIC_VARIANTS, MAX_PUBLIC_VARIANT_LENGTH } from "./template";

const text = (max: number) => z.string().trim().max(max);
const optText = (max: number) => z.string().trim().max(max).nullable().optional();
/** Public reply phrasings: one per line (rotated automatically). */
const publicVariants = z
  .string()
  .trim()
  .max(MAX_PUBLIC_VARIANTS * (MAX_PUBLIC_VARIANT_LENGTH + 1))
  .refine((v) => v.split(/\r?\n/).filter((l) => l.trim()).length <= MAX_PUBLIC_VARIANTS, `حتى ${MAX_PUBLIC_VARIANTS} صيغة (سطر لكل صيغة)`)
  .refine((v) => v.split(/\r?\n/).every((l) => l.trim().length <= MAX_PUBLIC_VARIANT_LENGTH), `كل صيغة حتى ${MAX_PUBLIC_VARIANT_LENGTH} حرف`)
  .nullable()
  .optional();

export const keywordSchema = z.object({
  keyword: text(100).min(1),
  kind: z.enum(["include", "exclude"]),
  match_type: z.enum(["exact", "word", "contains"]),
});


type MenuNodeIn = { key: string; label: string; text: string; link?: { title: string; url: string } | null; style: "buttons" | "quick"; children: MenuNodeIn[] };
const menuNodeSchema: z.ZodType<MenuNodeIn> = z.lazy(() =>
  z.object({
    key: z.string().regex(/^[A-Za-z0-9]{4,16}$/),
    label: z.string().trim().max(20),
    text: z.string().trim().max(640),
    link: z.object({ title: z.string().trim().max(20), url: z.string().trim().max(500) }).nullable().optional(),
    style: z.enum(["buttons", "quick"]),
    children: z.array(menuNodeSchema).max(13),
  }),
);

/** On/off columns that older apps send back as they loaded them (0/1). */
const flag = z.union([z.boolean(), z.literal(0), z.literal(1)]).default(false).transform(Boolean);

export const campaignInputSchema = z
  .object({
    name: text(120).min(1),
    type: z.enum(["comment", "story_reply", "story_mention"]),
    priority: z.number().int().min(0).max(1000).default(100),
    scope: z.enum(["all", "selected"]).default("all"),
    media_ids: z.array(z.string().regex(/^[0-9A-Za-z_]{1,64}$/)).max(200).default([]),
    match_all: z.boolean().default(false),
    unify_alef: z.boolean().default(true),
    include_replies: z.boolean().default(false),
    keywords: z.array(keywordSchema).max(100).default([]),
    // Kept for older clients only: the follow requirement is no longer offered and is always saved as off.
    require_follow: z.boolean().default(false),
    follow_invite: z.boolean().default(false),
    follow_invite_text: optText(300),
    opening_text: optText(900),
    follow_request_text: optText(900),
    follow_reminder_text: optText(900),
    verify_error_text: optText(900),
    final_text: text(900).default(""),
    final_url: z
      .string()
      .trim()
      .max(1000)
      .refine((v) => v === "" || /^https:\/\/[^\s]+$/i.test(v), "يجب أن يبدأ الرابط بـ https://")
      .nullable()
      .optional(),
    public_reply_enabled: z.boolean().default(false),
    public_reply_text: publicVariants,
    public_reply_on_dm_fail: z.enum(["none", "fallback"]).default("none"),
    public_reply_fallback_text: publicVariants,
    schedule_start: z.number().int().nullable().optional(),
    schedule_end: z.number().int().nullable().optional(),
    timezone: text(64).default("Asia/Riyadh"),
    per_user_cooldown_hours: z.number().int().min(0).max(24 * 365).default(24).transform(clampCooldown),
    // Always on, at most twice per person per campaign (older values are brought into 1–2).
    max_deliveries_per_user: z.number().int().min(0).max(100).default(1).transform(clampDeliveries),
    max_verify_attempts: z.number().int().min(1).max(50).default(5),
    verify_cooldown_seconds: z.number().int().min(5).max(86_400).default(10),
    process_old_events: z.boolean().default(false),
    // v1.2
    track_clicks: z.boolean().default(true),
    follow_reminder_minutes: z.number().int().min(0).max(23 * 60).default(0),
    /** «ذكّر اللي ما ضغط الرابط» (0 = off), and the question that comes before the link. */
    link_reminder_minutes: z.number().int().min(0).max(23 * 60).default(0),
    link_reminder_text: optText(600),
    link_ask_text: optText(600),
    link_ask_button: optText(20),
    auto_new_media: z.boolean().default(false),
    auto_new_reels_only: z.boolean().default(false),
    auto_new_since: z.number().int().nullable().optional(),
    /** «المنشور القادم فقط»: attaches to the first post/reel (or story) published after it is turned on. */
    next_media_only: z.boolean().default(false),
    /** Drop the item it attached to and wait for another new one. */
    next_media_reset: z.boolean().optional(),
    /** A campaign made for a scheduled post: it gets the post's id once the post is published. */
    for_scheduled_post: z.number().int().positive().optional(),
    /** Discount code in the customer's store: orders using it count for this campaign. */
    utm: z.boolean().optional(),
    stock_action: z.enum(["notify", "pause", "waitlist"]).optional(),
    out_of_stock_text: z.string().trim().max(1000).nullable().optional(),
    store_coupon: z.string().trim().max(60).regex(/^[A-Za-z0-9_-]*$/, "كود الخصم: حروف إنجليزية وأرقام فقط").nullable().optional(),
    /** «قائمة تفاعلية»: the matching comment gets this campaign's own menu (`menu_root`) instead of a content message. */
    send_menu: z.boolean().default(false),
    menu_root: menuNodeSchema.nullable().optional(),
    /** «لمّة»: the code (store_coupon) to everyone who commented, once enough people did. */
    lamma: flag,
    lamma_target: z.number().int().nullable().optional(),
    lamma_days: z.number().int().nullable().optional(),
    lamma_price_now: z.number().max(1_000_000).nullable().optional(),
    lamma_price: z.number().max(1_000_000).nullable().optional(),
    lamma_public: flag,
    lamma_public_text: optText(200),
    lamma_fallback: flag,
    lamma_fallback_text: optText(900),
    lamma_fallback_code: z.string().trim().max(60).regex(/^[A-Za-z0-9_-]*$/, "كود الخصم: حروف إنجليزية وأرقام فقط").nullable().optional(),
    /** One per person. JSON text when an older app sends back what it loaded. */
    lamma_fallback_codes: z.preprocess(codeList, z.array(z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/, "كود الخصم: حروف إنجليزية وأرقام فقط").toUpperCase()).max(LAMMA_MAX_TARGET)),
    lamma_done_public: flag,
    lamma_done_public_text: publicVariants,
    /** «الأسرع يكسب»: prizes by order of commenting. JSON text when an older app sends back what it loaded. */
    race: flag,
    race_tiers: z.preprocess(
      parseTiers,
      z.array(z.object({ count: z.number().int().min(0).nullable(), prize: z.string().trim().max(RACE_PRIZE_MAX), codes: z.array(z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9_-]+$/, "الكود: حروف إنجليزية وأرقام فقط")).max(RACE_MAX_PEOPLE).default([]) })).max(20),
    ),
    race_public: flag,
    race_rest: flag,
    race_rest_text: optText(400),
    race_rest_code: z.string().trim().max(60).regex(/^[A-Za-z0-9_-]*$/, "الكود: حروف إنجليزية وأرقام فقط").nullable().optional(),
  })
  .superRefine((c, ctx) => {
    if (!c.match_all && !c.keywords.some((k) => k.kind === "include") && c.type !== "story_mention") {
      ctx.addIssue({ code: "custom", path: ["keywords"], message: "أضف كلمة تشغيل واحدة على الأقل أو فعّل «جميع التعليقات/الردود»" });
    }
    for (const [path, message] of lammaMissing(c)) ctx.addIssue({ code: "custom", path: [path], message });
    for (const [path, message] of raceMissing(c)) ctx.addIssue({ code: "custom", path: path.split("."), message });
    if (!c.lamma && !c.race && c.scope === "selected" && c.media_ids.length === 0 && !(c.type === "comment" && (c.auto_new_media || c.for_scheduled_post)) && !(c.next_media_only && c.type !== "story_mention")) {
      ctx.addIssue({ code: "custom", path: ["media_ids"], message: "اختر منشورًا أو ستوري واحدة على الأقل" });
    }
    if (c.send_menu && !c.menu_root) {
      ctx.addIssue({ code: "custom", path: ["menu_root"], message: "ابنِ القائمة التفاعلية (الرسالة الأولى وزر واحد على الأقل)" });
    }
    if (!c.send_menu && !c.lamma && !c.race && !c.final_text.trim() && !c.final_url) {
      ctx.addIssue({ code: "custom", path: ["final_text"], message: "حدد المحتوى النهائي (نص أو رابط)" });
    }
    for (const f of reminderMissing(c, c.require_follow)) {
      ctx.addIssue({ code: "custom", path: [f], message: { link_reminder_text: "اكتب نص تذكير الرابط", link_ask_text: "اكتب نص السؤال اللي قبل الرابط", link_ask_button: "اكتب اسم زر السؤال" }[f] });
    }
    if (c.type !== "comment" && c.public_reply_enabled) {
      ctx.addIssue({ code: "custom", path: ["public_reply_enabled"], message: "الرد العام متاح لأتمتة التعليقات فقط" });
    }
    if (c.schedule_start && c.schedule_end && c.schedule_end <= c.schedule_start) {
      ctx.addIssue({ code: "custom", path: ["schedule_end"], message: "نهاية الجدول يجب أن تكون بعد البداية" });
    }
    if (c.final_url) {
      for (const f of ["opening_text", "follow_request_text", "follow_reminder_text", "verify_error_text", "link_reminder_text", "link_ask_text", "public_reply_text", "public_reply_fallback_text"] as const) {
        if (c[f] && c[f]!.includes(c.final_url)) {
          ctx.addIssue({ code: "custom", path: [f], message: "لا تضع رابط المحتوى النهائي في هذه الرسالة" });
        }
      }
    }
  });
export type CampaignInput = z.infer<typeof campaignInputSchema>;

export const templateInputSchema = z.object({
  kind: z.enum(["public", "opening", "follow_request", "reminder", "final", "error", "mention"]),
  name: text(80).min(1),
  body: text(900).min(1),
});

/**
 * Login names. Invisible direction marks that RTL keyboards add, Arabic diacritics, tatweel and a leading @ are
 * removed, so what the person sees is what is stored and compared.
 */
export const normUsername = (v: string) => v.normalize("NFC").replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u064B-\u0652\u0640]/g, "").trim().replace(/^@+/, "");
/** The login name is the store's Instagram-style name: English letters, digits, _ . - (3–64). */
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,64}$/;
export const username = () => z.string().max(200).transform(normUsername).pipe(z.string().regex(USERNAME_RE, "اسم الحساب: بالإنجليزي (حروف وأرقام و _ .) بدون مسافات، مثل اسم حسابك على الإنستقرام"));

export const loginSchema = z.object({
  username: z.string().max(200).transform(normUsername).pipe(z.string().min(1).max(64)),
  password: z.string().min(1).max(256),
  client: z.enum(["web", "app"]).default("web"),
  device_label: optText(80),
  // Two-step login: the 6-digit authenticator code, or a recovery code.
  totp: z.string().trim().max(20).optional(),
});

export const setupSchema = z.object({
  setup_token: z.string().min(16).max(256),
  username: username(),
  password: z.string().min(12, "كلمة المرور 12 حرفًا على الأقل").max(256),
});

export const tenantCreateSchema = z.object({
  name: text(80).min(2, "اكتب اسم العميل"),
  username: username(),
  password: z.string().min(12, "كلمة المرور 12 حرفًا على الأقل").max(256),
  notes: text(500).optional(),
});

export const registerSchema = z.object({
  name: text(80).min(2, "اكتب اسم المستخدم (اسمك)"),
  username: username(),
  password: z.string().min(12, "كلمة المرور 12 حرفًا على الأقل").max(256),
  // Either an activation code, or a plan the new customer pays for by card right after signing up.
  code: z.string().trim().max(40).optional().transform((v) => (v ? v : undefined)).refine((v) => v === undefined || v.length >= 4, "أدخل كود التفعيل"),
  plan_id: z.string().max(20).optional(),
  ref: z.string().trim().max(20).optional(),
  // For password recovery (confirmed by a code after sign-up).
  email: z.string().trim().max(254).email("اكتب إيميل صحيح").optional().or(z.literal("").transform(() => undefined)),
  // The code emailed from the sign-up form (the free plan confirms the email before the account is made).
  email_code: z.string().trim().max(10).optional(),
  // The holder's mobile, E.164 ("+967…"). The new form always sends it; old app builds without the field
  // don't, and those accounts are asked for it on their next login.
  phone: z.string().trim().max(20).optional(),
});

const limitNum = z.number().int().min(0).max(10_000_000).nullable();
export const planUpdateSchema = z.object({
  name: text(40).min(1),
  price_label: text(60).optional(),
  price_amount: z.number().min(0).max(1_000_000).nullable().optional(),
  /** The old price (same currency), shown struck through; empty = none. */
  price_before: z.number().min(0).max(1_000_000).nullable().optional(),
  price_currency: z.enum(["SAR", "USD"]).optional(),
  price_period: z.enum(["month", "quarter", "year", "once"]).optional(),
  /** Fixed card price in SAR (Moyasar); empty = no card payment for this plan. */
  card_price_sar: z.number().min(0).max(100_000).nullable().optional(),
  /** A free plan: subscribed to without paying, its price shown as the text in price_label (e.g. «مجاناً»). */
  free: z.coerce.boolean().optional(),
  description: text(200).optional(),
  active: z.boolean().default(true),
  limits: z.object({
    active_campaigns: limitNum,
    monthly_messages: limitNum,
    events: z.array(z.enum(["comment", "story_reply", "story_mention"])).max(3),
    public_reply: z.boolean(),
    link_tracking: z.boolean(),
    inbox_manual: z.boolean(),
    telegram: z.boolean(),
    recover: z.boolean(),
    csv_export: z.boolean(),
    draws_per_month: limitNum,
    draw_video: z.boolean(),
    cards: z.boolean(),
    simulator: z.boolean().default(false),
    campaign_stats: z.boolean().default(false),
    undo: z.boolean().default(false),
    scheduling: z.boolean().default(false),
    store: z.boolean().default(false),
    utm: z.boolean().default(false),
    staff: z.number().int().min(0).max(10).nullable().default(0),
    dm_menu: z.boolean().default(false),
    facebook: z.boolean().default(false),
    whatsapp: z.boolean().default(false),
    wheel: z.boolean().optional(),
  }),
});

/** The customer's DM menu (deeper checks: menuProblem). */
export const dmMenuSchema = z.object({
  enabled: z.boolean(),
  trigger: z.enum(["first", "daily", "every", "keywords"]),
  keywords: z.array(z.string().trim().max(40)).max(30).default([]),
  pause_hours: z.number().int().min(0).max(168),
  root: menuNodeSchema,
  ice_breakers: z.array(z.object({ question: z.string().trim().max(80), key: z.string().regex(/^[A-Za-z0-9]{4,16}$/) })).max(4).default([]),
  persistent: z.array(z.object({ title: z.string().trim().max(30), key: z.string().regex(/^[A-Za-z0-9]{4,16}$/).optional(), url: z.string().trim().max(500).optional() })).max(5).default([]),
  ice_enabled: z.boolean().optional(),
  persistent_enabled: z.boolean().optional(),
});

export const settingsSchema = z.object({
  timezone: text(64).optional(),
  retention_days: z.number().int().min(7).max(3650).optional(),
  dedup_retention_days: z.number().int().min(8).max(3650).optional(),
  any_reply_counts_as_start: z.boolean().optional(),
  global_user_hourly_limit: z.number().int().min(0).max(1000).optional(),
  auto_recover_comments: z.boolean().optional(),
});

export const simulateSchema = z.object({
  campaign_id: z.number().int().positive().optional(),
  event: z.enum(["comment", "story_reply", "story_mention", "message", "verify_button", "start_button", "menu_tap"]),
  /** menu_tap: the tapped option's payload (automatic menu or a campaign's «قائمة تفاعلية»). */
  payload: z.string().regex(/^hsn:(menu:[A-Za-z0-9]{4,16}|cmenu:\d{1,12}:[A-Za-z0-9]{4,16})$/).optional(),
  text: text(500).default(""),
  participant: text(40).regex(/^[A-Za-z0-9_.-]+$/).default("demo_user"),
  is_reply: z.boolean().default(false),
  media_id: z.string().max(64).optional(),
  script: z
    .object({
      follow: z.array(z.enum(["following", "not_following", "unknown", "needs_interaction", "temporary_error", "unsupported"])).max(10).optional(),
      privateReply: z.enum(["ok", "fail", "uncertain"]).optional(),
      dm: z.enum(["ok", "window_closed", "fail", "uncertain"]).optional(),
      publicReply: z.enum(["ok", "fail"]).optional(),
      /** The demo person messaged the account days ago (consent exists, 24h window closed). */
      known: z.boolean().optional(),
    })
    .optional(),
  reset: z.boolean().default(false),
});

export const drawInputSchema = z
  .object({
    name: text(120).min(1, "اكتب اسم السحب"),
    source_type: z.enum(["media", "story"]),
    media_id: z.string().regex(/^[0-9A-Za-z_]{1,64}$/).optional(),
    url: z.string().trim().max(500).optional(),
    winners_count: z.number().int().min(1, "عدد الفائزين 1 على الأقل").max(500),
    starts_at: z.number().int().nullable().optional(),
    ends_at: z.number().int().nullable().optional(),
    timezone: text(64).optional(),
    include_replies: z.boolean().default(false),
    keyword: text(100).nullable().optional(),
    exclude_own: z.boolean().default(true),
    excluded_accounts: z.array(z.string().trim().max(80)).max(500).default([]),
    entry_mode: z.enum(["per_person", "per_comment"]).default("per_person"),
    allow_repeat_winner: z.boolean().default(false),
    exclude_previous_winners: z.boolean().default(false),
  })
  .superRefine((d, ctx) => {
    if (!d.media_id && !d.url) ctx.addIssue({ code: "custom", path: ["media_id"], message: "اختر منشورًا أو ستوري، أو الصق رابط المنشور" });
    if (d.starts_at && d.ends_at && d.ends_at <= d.starts_at) ctx.addIssue({ code: "custom", path: ["ends_at"], message: "نهاية الفترة يجب أن تكون بعد بدايتها" });
  });
export type DrawInput = z.infer<typeof drawInputSchema>;

const logoSchema = z
  .string()
  .max(200_000, "الشعار كبير — اختر صورة أصغر")
  .refine((v) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v), "صيغة الشعار غير مدعومة");
export const paymentProviderSchema = z.object({
  name: text(80).min(1, "اكتب اسم البنك"),
  kind: z.enum(["bank", "wallet", "exchange"]).default("bank"),
  logo: logoSchema.nullable().optional(),
});
export const paymentAccountSchema = z.object({
  holder: text(120).min(1, "اكتب اسم الحساب"),
  number: text(80).min(1, "اكتب رقم الحساب"),
  currency: z.enum(["SAR", "USD", "YER"]).nullable().optional(),
  note: text(200).optional(),
});
export const exchangeRatesSchema = z.object({
  SAR: z.number().positive().max(1_000_000),
});

const shortText = (n: number) => z.string().trim().max(n);
/** Texts on the login-page banner (owner-editable); null restores the defaults. */
export const brandingSchema = z.object({
  texts: z
    .object({
      title: shortText(120),
      subtitle: shortText(300),
      points: z
        .array(
          z.object({
            title: shortText(60),
            desc: shortText(120),
            /** "" = the built-in icon, "ri:<name>" = a Remix Icon, or a small uploaded PNG. */
            icon: z
              .string()
              .max(80_000, "الأيقونة كبيرة — اختر صورة أصغر")
              .refine((v) => v === "" || /^ri:[a-z0-9-]{1,60}$/.test(v) || /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v), "الأيقونة: ارفع PNG أو اكتب اسم أيقونة من Remix Icon")
              .default(""),
          }),
        )
        .min(1, "أضف نقطة واحدة على الأقل")
        .max(6, "الحد 6 نقاط"),
    })
    .nullable(),
  logo: logoSchema.nullable(),
  app_icon: logoSchema.nullable().optional(),
});
export const featureOrderSchema = z.object({ order: z.array(z.string().max(40)).max(60) });
export const featuredSchema = z.object({ plan_id: z.string().max(20).nullable(), label: shortText(30).min(1, "اكتب نص الشارة") });

/** A «لمّة» is comments on its one post with one message each: what belongs to the other kinds is switched off. */
export function lammaOnly(d: CampaignInput): void {
  Object.assign(d, {
    scope: "selected", auto_new_media: false, next_media_only: false, for_scheduled_post: undefined, include_replies: false, require_follow: false, follow_invite: false,
    send_menu: false, menu_root: null, link_reminder_minutes: 0, public_reply_enabled: false, public_reply_on_dm_fail: "none", process_old_events: false,
    schedule_start: null, schedule_end: null, max_deliveries_per_user: 1, stock_action: "notify",
  } satisfies Partial<CampaignInput>);
}

export const lammaCols = (d: CampaignInput) => ({
  lamma: d.lamma ? 1 : 0, lamma_target: d.lamma_target ?? null, lamma_days: d.lamma_days ?? null, lamma_price_now: d.lamma_price_now ?? null, lamma_price: d.lamma_price ?? null,
  lamma_public: d.lamma_public ? 1 : 0, lamma_public_text: d.lamma_public_text || null,
  lamma_fallback: d.lamma_fallback ? 1 : 0, lamma_fallback_text: d.lamma_fallback_text || null, 
  // A single code is the same for everybody. The first of a list is kept there too, for apps that do not know lists.
  lamma_fallback_code: (d.lamma_fallback_codes[0] ?? d.lamma_fallback_code)?.toUpperCase() || null,
  lamma_fallback_codes: d.lamma_fallback_codes.length > 1 ? JSON.stringify(d.lamma_fallback_codes) : null,
  lamma_done_public: d.lamma_done_public ? 1 : 0, lamma_done_public_text: d.lamma_done_public_text || null,
});

/** «الأسرع يكسب» is the same: one post (chosen, or the next one), one message each. */
export function raceOnly(d: CampaignInput): void {
  const next = d.next_media_only;
  lammaOnly(d);
  Object.assign(d, { next_media_only: next, lamma: false, store_coupon: null } satisfies Partial<CampaignInput>);
}

export const raceCols = (d: CampaignInput) => ({
  race: d.race ? 1 : 0,
  race_tiers: d.race ? JSON.stringify(d.race_tiers.map((t) => ({ count: t.count, prize: t.prize, codes: t.codes.map((x) => x.toUpperCase()) }))) : null,
  race_public: d.race && d.race_public ? 1 : 0,
  race_rest: d.race && d.race_rest ? 1 : 0, race_rest_text: d.race_rest_text || null, race_rest_code: d.race_rest_code?.toUpperCase() || null,
});
