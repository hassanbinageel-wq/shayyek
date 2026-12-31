import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DateTimeField } from "../components/DateTimeField";
import { api, ApiError } from "../api";
import { navigate } from "../App";
import { renderTemplate, claimsDelivery, claimsFollowRequired, contentLinkButton, LINK_BUTTON_TITLE, publicReplyVariants, pickVariant, SAFE_PUBLIC_REPLIES, MAX_PUBLIC_VARIANTS, TEMPLATE_VARIABLES } from "../../shared/template";
import { asksBeforeLink, LINK_ASK_BUTTON, LINK_ASK_TEXT, LINK_REMINDER_OPTIONS, LINK_REMINDER_TEXT, reminderMissing } from "../../shared/linkreminder";
import { LAMMA_BUTTON, LAMMA_DONE_PUBLIC_TEXT, LAMMA_FALLBACK_TEXT, LAMMA_MAX_DAYS, LAMMA_PUBLIC_TEXT, lammaCodesNeeded, lammaMissing, lammaProgress, lammaReplyEvery, codeList, withCode } from "../../shared/lamma";
import { parseTiers, RACE_BUTTON, RACE_MAX_PEOPLE, RACE_MAX_TIERS, RACE_PRIZE_MAX, RACE_PRIZES, RACE_REST_TEXT, RACE_TEXT, RACE_TEXT_MAX, raceAnnounce, raceMessage, raceMissing, racePlaces, splitCodes, tierOf, type RaceTier } from "../../shared/race";
import { LammaExample, RaceExample } from "../components/LammaExample";
import { AR_LABELS } from "../../shared/states";
import { Alert, Card, Field, InfoDot, Modal, Spinner, Toggle, currentTz, toast, fmtAgo, fmtTime } from "../components/ui";
import { newKey, parseMenuRoot, type MenuNode } from "../../shared/menu";
import { clampCooldown } from "../../shared/limits";
import { CampaignMenuEditor } from "../components/ChatMenuEditor";
import { PhonePreview, type ChatMsg, type CommentMsg } from "../components/PhonePreview";
import { localInputToUtc, utcToLocalInput } from "../lib/tzInput";
import { Icon } from "../components/Icon";
import { clearDraft, readDraft, writeDraft, type WizardDraft } from "../lib/wizardDraft";
import { MetaThumb } from "../components/MetaThumb";

type Keyword = { keyword: string; kind: "include" | "exclude"; match_type: "exact" | "word" | "contains" };
type Form = {
  name: string;
  type: "comment" | "story_reply" | "story_mention";
  priority: number;
  scope: "all" | "selected";
  media_ids: string[];
  match_all: boolean;
  unify_alef: boolean;
  include_replies: boolean;
  keywords: Keyword[];
  require_follow: boolean;
  follow_invite: boolean;
  follow_invite_text: string;
  opening_text: string;
  follow_request_text: string;
  follow_reminder_text: string;
  verify_error_text: string;
  final_text: string;
  final_url: string;
  public_reply_enabled: boolean;
  public_reply_text: string;
  public_reply_on_dm_fail: "none" | "fallback";
  public_reply_fallback_text: string;
  schedule_start: number | null;
  schedule_end: number | null;
  timezone: string;
  per_user_cooldown_hours: number;
  max_deliveries_per_user: number;
  max_verify_attempts: number;
  verify_cooldown_seconds: number;
  process_old_events: boolean;
  track_clicks: boolean;
  store_coupon: string;
  stock_action: "notify" | "pause" | "waitlist";
  utm: boolean;
  out_of_stock_text: string;
  follow_reminder_minutes: number;
  link_reminder_minutes: number;
  link_reminder_text: string;
  link_ask_text: string;
  link_ask_button: string;
  auto_new_media: boolean;
  auto_new_reels_only: boolean;
  auto_new_since: number | null;
  next_media_only: boolean;
  next_media_reset?: boolean;
  send_menu: boolean;
  menu_root: MenuNode | null;
  lamma: boolean;
  lamma_target: number | null;
  lamma_days: number | null;
  lamma_price_now: number | null;
  lamma_price: number | null;
  lamma_public: boolean;
  lamma_public_text: string;
  lamma_fallback: boolean;
  lamma_fallback_text: string;
  lamma_fallback_code: string;
  lamma_fallback_codes: string[];
  lamma_done_public: boolean;
  lamma_done_public_text: string;
  race: boolean;
  race_tiers: RaceTier[];
  race_public: boolean;
  race_rest: boolean;
  race_rest_text: string;
  race_rest_code: string;
};

const EMPTY: Form = {
  name: "",
  type: "comment",
  priority: 100,
  scope: "all",
  media_ids: [],
  match_all: false,
  unify_alef: true,
  include_replies: false,
  keywords: [],
  require_follow: false,
  follow_invite: false,
  follow_invite_text: "ونسعد بمتابعتك لحسابنا 💜",
  opening_text: "حياك الله 🙌 رد بكلمة ابدأ عشان أتحقق من المتابعة وأرسل لك المحتوى.",
  follow_request_text: "باقي خطوة بسيطة 🔥 تابع حسابنا {{account_link}} ثم ارجع هنا واضغط «تحقّق من المتابعة» عشان أوصلك المحتوى.",
  follow_reminder_text: "لسا ما ظهرت لنا متابعتك 🙏 تأكد إنك تابعت {{account_link}} ثم جرّب «تحقق» بعد دقيقة.",
  verify_error_text: "ما قدرنا نتحقق من المتابعة الآن ⏳ جرّب تكتب «تحقق» بعد شوي.",
  final_text: "تفضل 🎁 {{content_url}}",
  final_url: "",
  send_menu: false,
  menu_root: null,
  store_coupon: "",
  stock_action: "notify",
  utm: true,
  out_of_stock_text: "",
  public_reply_enabled: false,
  public_reply_text: SAFE_PUBLIC_REPLIES.join("\n"),
  public_reply_on_dm_fail: "none",
  public_reply_fallback_text: "",
  schedule_start: null,
  schedule_end: null,
  timezone: "Asia/Riyadh",
  per_user_cooldown_hours: 24,
  max_deliveries_per_user: 1,
  max_verify_attempts: 5,
  verify_cooldown_seconds: 10,
  process_old_events: false,
  track_clicks: true,
  follow_reminder_minutes: 60,
  link_reminder_minutes: 0,
  link_reminder_text: "",
  link_ask_text: "",
  link_ask_button: "",
  auto_new_media: false,
  auto_new_reels_only: false,
  auto_new_since: null,
  next_media_only: false,
  lamma: false,
  lamma_target: null,
  lamma_days: 3,
  lamma_price_now: null,
  lamma_price: null,
  lamma_public: true,
  lamma_public_text: "",
  lamma_fallback: false,
  lamma_fallback_text: "",
  lamma_fallback_code: "",
  lamma_fallback_codes: [],
  lamma_done_public: true,
  lamma_done_public_text: "",
  race: false,
  race_tiers: [{ count: null, prize: "", codes: [] }],
  race_public: true,
  race_rest: false,
  race_rest_text: "",
  race_rest_code: "",
};

const REMINDER_OPTIONS: Array<[number, string]> = [
  [0, "بدون تذكير"],
  [30, "بعد 30 دقيقة"],
  [60, "بعد ساعة"],
  [120, "بعد ساعتين"],
  [360, "بعد 6 ساعات"],
  [720, "بعد 12 ساعة"],
  [1380, "بعد 23 ساعة"],
];

const STEPS = [
  "اسم الأتمتة",
  "نوع الحدث",
  "نطاق التشغيل",
  "الكلمات والشروط",
  "استثناءات المطابقة",
  "المتابعة",
  "الرسالة التمهيدية",
  "طلب المتابعة وإعادة التحقق",
  "المحتوى النهائي",
  "الرد العام",
  "الجدول والتكرار",
  "المعاينة والمحاكاة",
  "التفعيل",
];

/**
 * «ذكّر اللي ما ضغط الرابط»: one line under the message that opens its own window. The window works on a copy, and
 * «تم» waits until everything is written (the grey texts are examples only); closing it changes nothing.
 */
function LinkReminder({ form, setForm }: { form: Form; setForm: (fn: (f: Form) => Form) => void }) {
  const [draft, setDraft] = useState<Pick<Form, "link_reminder_minutes" | "link_reminder_text" | "link_ask_text" | "link_ask_button"> | null>(null);
  const on = form.link_reminder_minutes > 0;
  const unfinished = reminderMissing(form, form.require_follow).length > 0;
  const now = { ...form, ...(draft ?? {}) };
  const missing = reminderMissing(now, form.require_follow);
  const asks = asksBeforeLink(now, form.require_follow);
  const set = (v: Partial<NonNullable<typeof draft>>) => setDraft((d) => d && { ...d, ...v });
  const example = (key: "link_reminder_text" | "link_ask_text" | "link_ask_button", text: string) =>
    now[key].trim() ? null : (
      <button type="button" className="mt-1 text-sm font-bold text-violet-700 underline dark:text-violet-300" onClick={(e) => { e.preventDefault(); set({ [key]: text }); }}>
        استخدم المثال
      </button>
    );
  return (
    <>
      <button
        type="button"
        onClick={() => setDraft({ link_reminder_minutes: form.link_reminder_minutes, link_reminder_text: form.link_reminder_text, link_ask_text: form.link_ask_text, link_ask_button: form.link_ask_button })}
        className="flex w-full items-center gap-3 rounded-2xl border border-violet-300 bg-violet-500/5 p-3 text-start transition hover:bg-violet-500/10 dark:border-violet-700"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-700 dark:text-violet-300"><Icon name="clock" size={20} /></span>
        <span className="min-w-0 flex-1">
          <b className="block">ذكّر اللي ما ضغط الرابط</b>
          <span className="muted block text-sm">{on ? `رسالة وحدة ${LINK_REMINDER_OPTIONS.find(([m]) => m === form.link_reminder_minutes)?.[1] ?? ""}` : "رسالة وحدة بعد كم ساعة"}</span>
        </span>
        <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${unfinished ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" : on ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "surface-2 muted"}`}>{unfinished ? "ناقص" : on ? "شغّال" : "مطفي"}</span>
        <Icon name="chev" size={16} className="shrink-0 rotate-90 text-violet-600 dark:text-violet-300" />
      </button>
      <Modal open={!!draft} onClose={() => setDraft(null)} title="تذكير الرابط">
        {draft && (
          <div className="space-y-4">
            <Toggle checked={draft.link_reminder_minutes > 0} onChange={(v) => set({ link_reminder_minutes: v ? 180 : 0 })} label="تشغيل التذكير" description="رسالة وحدة فقط لكل شخص، واللي فتح الرابط ما يوصله شي." />
            {draft.link_reminder_minutes > 0 && (
              <>
                <div>
                  <div className="font-display mb-1.5 text-[13px] font-bold text-[var(--text-2)]">متى يوصل التذكير؟</div>
                  <div className="seg grid w-full grid-cols-3" role="group" aria-label="متى يوصل التذكير؟">
                    {LINK_REMINDER_OPTIONS.map(([m, l]) => (
                      <button key={m} type="button" aria-pressed={draft.link_reminder_minutes === m} className={`text-center ${draft.link_reminder_minutes === m ? "on" : ""}`} onClick={() => set({ link_reminder_minutes: m })}>{l}</button>
                    ))}
                  </div>
                </div>
                <div>
                  <Field label="نص التذكير">
                    <textarea className="input" value={draft.link_reminder_text} maxLength={600} onChange={(e) => set({ link_reminder_text: e.target.value })} placeholder={LINK_REMINDER_TEXT} />
                  </Field>
                  {example("link_reminder_text", LINK_REMINDER_TEXT)}
                </div>
                {asks && (
                  <div className="space-y-4 border-t border-[var(--border)] pt-4">
                    <div>
                      <b className="block">السؤال قبل الرابط</b>
                      <span className="muted block text-sm">أول رسالة سؤال بزر، والرابط يوصله لما يضغط. بدونه إنستقرام ما يسمح نذكّره.</span>
                    </div>
                    <div>
                      <Field label="نص السؤال">
                        <textarea className="input" value={draft.link_ask_text} maxLength={600} onChange={(e) => set({ link_ask_text: e.target.value })} placeholder={LINK_ASK_TEXT} />
                      </Field>
                      {example("link_ask_text", LINK_ASK_TEXT)}
                    </div>
                    <div>
                      <Field label="اسم الزر">
                        <input className="input" value={draft.link_ask_button} maxLength={20} onChange={(e) => set({ link_ask_button: e.target.value })} placeholder={LINK_ASK_BUTTON} />
                      </Field>
                      {example("link_ask_button", LINK_ASK_BUTTON)}
                    </div>
                  </div>
                )}
                <Alert tone="warn">{asks ? "السؤال والتذكير كل واحد ينحسب رسالة من باقتك." : "كل تذكير ينحسب رسالة من باقتك."} والتذكير يوصل خلال 24 ساعة من آخر رد أو ضغطة زر من الشخص.</Alert>
              </>
            )}
            {missing.length > 0 && <p className="muted text-center text-sm" role="status">باقي: {missing.map((k) => ({ link_reminder_text: "نص التذكير", link_ask_text: "نص السؤال", link_ask_button: "اسم الزر" })[k]).join("، ")}</p>}
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={missing.length > 0}
              onClick={() => {
                // Only click tracking tells who opened the link, so it comes on with the reminder.
                setForm((f) => ({ ...f, ...draft, ...(draft.link_reminder_minutes > 0 ? { track_clicks: true } : {}) }));
                setDraft(null);
              }}
            >
              تم
            </button>
          </div>
        )}
      </Modal>
    </>
  );
}

type MediaFilter = "all" | "reels" | "posts";

function MediaPicker({ media, selected, onChange, onRefreshed, kind = "media" }: { media: any[]; selected: string[]; onChange: (ids: string[]) => void; onRefreshed: (items: any[]) => void; kind?: "media" | "story" }) {
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const isStory = kind === "story";
  const refresh = async () => {
    setBusy(true);
    try {
      const r = await api<{ count: number }>("/api/media/refresh", { body: { kind, all: true } });
      const m = await api(`/api/media?kind=${kind}`);
      onRefreshed(m.items);
      toast(isStory ? (r.count ? `تم جلب ${r.count} ستوري` : "لا توجد ستوري منشورة حاليًا (آخر 24 ساعة)") : `تم جلب ${r.count} منشور`);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const isReel = (m: any) => m.media_product_type === "REELS";
  const list = media.filter(
    (m) => (isStory || filter === "all" || (filter === "reels" ? isReel(m) : !isReel(m))) && (!q.trim() || (m.caption ?? "").toLowerCase().includes(q.trim().toLowerCase())),
  );
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" onClick={refresh} disabled={busy}>
          {busy ? "جارٍ الجلب…" : isStory ? (media.length ? "🔄 تحديث الستوري" : "جلب الستوري الحالية") : media.length ? "🔄 تحديث منشوراتي" : "جلب منشوراتي من إنستقرام"}
        </button>
        {!isStory && <div className="surface-2 flex rounded-xl p-1 text-sm" role="tablist">
          {([["all", "الكل"], ["reels", "ريلز"], ["posts", "منشورات"]] as const).map(([k, v]) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)} className={`rounded-lg px-3 py-1.5 font-semibold ${filter === k ? "bg-[var(--surface)] shadow" : "muted"}`}>{v}</button>
          ))}
        </div>}
        <span className="muted text-sm">{list.length} عنصر · المحدد: {selected.length}</span>
      </div>
      {!isStory && media.length > 0 && <input className="input" placeholder="بحث في وصف المنشور…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="بحث في المنشورات" />}
      {isStory && <p className="muted text-xs">تظهر هنا الستوري المنشورة حاليًا فقط (آخر 24 ساعة) — هذا ما يتيحه إنستقرام. الستوري المنتهية لا تستقبل ردودًا أصلًا.</p>}
      {!media.length && !busy && <Alert tone="info">{isStory ? "اضغط «جلب الستوري الحالية» لعرض الستوري المنشورة الآن." : "لم تُجلب منشوراتك بعد — اضغط «جلب منشوراتي»."}</Alert>}
      <div className="grid max-h-[28rem] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
        {list.map((m) => {
          const on = selected.includes(m.media_id);
          return (
            <button type="button" key={m.media_id} onClick={() => toggle(m.media_id)} title={m.caption ?? ""} className={`relative overflow-hidden rounded-lg border-2 ${on ? "border-brand-600 ring-2 ring-brand-500" : "border-transparent"}`}>
              {m.thumbnail_url ? <MetaThumb src={m.thumbnail_url} mediaId={m.media_id} alt={m.caption ?? ""} loading="lazy" className="aspect-[4/5] w-full object-cover" /> : <div className="surface-2 flex aspect-[4/5] items-center justify-center text-2xl">🎞️</div>}
              {isReel(m) && <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 text-[10px] text-white">▶ ريلز</span>}
              {on && <span className="absolute left-1 top-1 rounded-full bg-brand-700 px-1.5 text-xs text-white">✓</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function KeywordEditor({ kind, keywords, onChange, onTyping }: { kind: "include" | "exclude"; keywords: Keyword[]; onChange: (k: Keyword[]) => void; onTyping?: (k: Keyword[]) => void }) {
  const [kw, setKw] = useState("");
  const [mt, setMt] = useState<Keyword["match_type"]>("contains");
  const list = keywords.map((k, i) => ({ ...k, i })).filter((k) => k.kind === kind);
  const parse = (t: string): Keyword[] => t.split(/[,،\n]/).map((x) => x.trim()).filter(Boolean).map((p) => ({ keyword: p, kind, match_type: mt }));
  const type = (t: string) => {
    setKw(t);
    onTyping?.(parse(t));
  };
  const add = () => {
    const words = parse(kw);
    if (!words.length) return;
    onChange([...keywords, ...words]);
    type("");
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input className="input min-h-12 flex-1" value={kw} onChange={(e) => type(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())} onBlur={add} aria-label={kind === "include" ? "كلمة تشغيل" : "كلمة استثناء"} />
        <button type="button" className="btn btn-ghost shrink-0" onClick={add}>إضافة</button>
      </div>
      <select className="input sm:max-w-xs" value={mt} onChange={(e) => setMt(e.target.value as Keyword["match_type"])} aria-label="نوع المطابقة">
        <option value="contains">يحتوي على (عبارة جزئية)</option>
        <option value="word">كلمة/عبارة كاملة</option>
        <option value="exact">مطابقة كاملة للنص</option>
      </select>
      <div className="flex flex-wrap gap-2">
        {list.map((k) => (
          <span key={k.i} className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm font-bold ${kind === "include" ? "border-violet-300 bg-violet-500/10 text-violet-700 dark:border-violet-700 dark:text-violet-200" : "border-red-300 bg-red-500/10 text-red-700 dark:border-red-800 dark:text-red-300"}`}>
            {k.keyword} <span className="text-xs font-medium opacity-70">{{ contains: "يحتوي", word: "كلمة كاملة", exact: "مطابق تمامًا" }[k.match_type]}</span>
            <button type="button" aria-label="حذف" className="opacity-70 hover:opacity-100" onClick={() => onChange(keywords.filter((_, j) => j !== k.i))}>✕</button>
          </span>
        ))}
      </div>
    </div>
  );
}

/** Quick setup for a new campaign: event → post → keyword → message → activate; everything else keeps its defaults. */
const quickSteps = (type: Form["type"]): Array<[number, string]> => [
  [1, "نوع الحدث"],
  ...(type === "story_mention" ? [] : [[2, type === "comment" ? "المنشور" : "الستوري"] as [number, string]]), // mentions have no scope
  [3, "الكلمة"],
  [8, "الرسالة"],
  [12, "المراجعة والتفعيل"],
];
/** «قائمة تفاعلية»: post → keyword → the campaign's own menu tree → public reply → activate. Step 13 = the tree. */
const MENU_IDS = [2, 3, 13, 9, 12];
const MENU_LABELS = ["المنشور", "الكلمة", "القائمة", "الرد العام", "المراجعة والتفعيل"];
/** «لمّة»: post → the offer (14) → the code and message (15) → activate. */
const LAMMA_IDS = [2, 14, 15, 12];
const LAMMA_LABELS = ["المنشور", "العرض", "الكود والرسالة", "المراجعة والتفعيل"];
/** «الأسرع يكسب»: post → the prizes (16) → the message (17) → activate. */
const RACE_IDS = [2, 16, 17, 12];
const RACE_LABELS = ["المنشور", "الجوائز", "الرسالة", "المراجعة والتفعيل"];
type Mode = "quick" | "advanced" | "menu" | "lamma" | "race";
const firstRoot = (): MenuNode => ({
  key: newKey(),
  label: "",
  text: "أهلًا 👋 اختر من الأزرار:",
  link: null,
  style: "buttons",
  children: [{ key: newKey(), label: "", text: "", link: null, style: "buttons", children: [] }],
});

/**
 * Step ids shown: the follow-requirement messages (6, 7) only when the requirement is on. Step 11 (preview and
 * simulation) was removed: the message preview stays beside the steps, and the simulator has its own page.
 */
const stepIds = (gated: boolean, followStep = true) =>
  STEPS.map((_, i) => i).filter((i) => i !== 11 && (followStep || i !== 5) && (gated || (i !== 6 && i !== 7)));

const daysText = (n: number | null) => (n === 1 ? "يوم" : n === 2 ? "يومين" : n ? `${n} أيام` : "—");
/** The grey example of the final message, with the prices already written. */
const lammaExample = (f: Form) => `اكتملت اللمّة 🎉 السعر صار ${f.lamma_price ?? 99} بدل ${f.lamma_price_now ?? 150}`;
const code = (v: string) => v.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase();

function NumberBox({ label, value, onChange, placeholder, unit, integer }: { label: string; value: number | null; onChange: (v: number | null) => void; placeholder: string; unit: string; integer?: boolean }) {
  // Its own text while typing, so «99.» is not cut to «99».
  const [text, setText] = useState(value == null ? "" : String(value));
  return (
    <Field label={label}>
      <div className="relative">
        <input
          className="input !pl-14"
          inputMode={integer ? "numeric" : "decimal"}
          value={text}
          placeholder={placeholder}
          onChange={(e) => {
            const t = e.target.value.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632)).replace("٫", ".").replace(integer ? /\D/g : /[^\d.]/g, "").slice(0, 8);
            setText(t);
            const n = Number(t);
            onChange(t && Number.isFinite(n) ? n : null);
          }}
        />
        <span className="muted pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm">{unit}</span>
      </div>
    </Field>
  );
}

type LammaStep = { form: Form; setForm: React.Dispatch<React.SetStateAction<Form>> };

/** One optional word that makes a comment count; empty = any comment. */
function JoinWord({ form, setForm, label, placeholder }: LammaStep & { label: string; placeholder: string }) {
  return (
    <Field label={label} hint="اتركها فاضية وأي تعليق ينحسب. كل شخص ينحسب مرة وحدة مهما علّق.">
      <input className="input" value={form.keywords.find((k) => k.kind === "include")?.keyword ?? ""} maxLength={100} placeholder={placeholder} onChange={(e) => {
        const v = e.target.value;
        setForm((f) => ({ ...f, match_all: !v.trim(), keywords: [...f.keywords.filter((k) => k.kind === "exclude"), ...(v.trim() ? [{ keyword: v, kind: "include" as const, match_type: "contains" as const }] : [])] }));
      }} />
    </Field>
  );
}

/** The codes of one prize: a box with one code per line, each for one person, by order. */
function RaceCodes({ tier, first, onChange }: { tier: RaceTier; first: boolean; onChange: (codes: string[]) => void }) {
  const [text, setText] = useState((tier.codes ?? []).join("\n"));
  const have = tier.codes?.length ?? 0;
  const need = tier.count ?? 0;
  const nums = ["الأول", "الثاني", "الثالث"];
  return (
    <Field label="أكواد الجائزة (اختياري)">
      <p className="muted mb-2 text-[13px] leading-relaxed">أنشئ الأكواد من متجرك أول، واكتب كل كود في سطر. <b className="text-[var(--text-2)]">كل كود يوصل لشخص واحد بس، وبالترتيب</b>، وما يتكرر{first ? ": أول كود لأول فايز، والثاني للي بعده." : ": أول كود لأول واحد من هالمجموعة، والثاني للي بعده."}</p>
      <textarea className="input min-h-[104px] font-mono" dir="ltr" spellCheck={false} autoCapitalize="characters" placeholder={first ? "FAST-A1\nFAST-B2\nFAST-C3" : "GIFT-A1\nGIFT-B2\nGIFT-C3"} value={text} onChange={(e) => { setText(e.target.value); onChange(splitCodes(e.target.value)); }} />
      {have > 0 && (
        <div className="mt-1.5 text-[13px]" aria-live="polite">
          <b className={need && have >= need ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}>
            {!need ? `${have} كود. اكتب كم شخص فوق` : have < need ? `${have} من ${need} كود، باقي ${need - have}` : have > need ? `${need} من ${need} كود ✓ والزيادة (${have - need}) ما تنرسل` : `${have} من ${need} كود ✓`}
          </b>
          <span className="muted block">{(tier.codes ?? []).slice(0, Math.min(3, need || 3)).map((c, i) => <span key={i} className="me-3 inline-block">{nums[i]}: <bdi dir="ltr">{c}</bdi></span>)}{Math.min(have, need || have) > 3 ? "…" : ""}</span>
        </div>
      )}
    </Field>
  );
}

/** «الأسرع يكسب», the prizes: how many people, and what they win (any text), one box per prize; then the others. */
function RacePrizes({ form, setForm }: LammaStep) {
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const tiers = form.race_tiers;
  // Its own id per box, so removing one never leaves its typed number in another.
  const keys = useRef<number[]>([]);
  while (keys.current.length < tiers.length) keys.current.push(Date.now() + Math.random());
  const tier = (i: number, v: Partial<RaceTier>) => setForm((f) => ({ ...f, race_tiers: f.race_tiers.map((t, n) => (n === i ? { ...t, ...v } : t)) }));
  const places = racePlaces(tiers);
  return (
    <div className="space-y-4">
      <p className="muted text-sm">اكتب الجائزة بكلامك: خصم، هدية، توصيل مجاني، رابط، أو أي شي ثاني.</p>
      {tiers.map((t, i) => (
        <div key={keys.current[i]} className="rounded-2xl border border-[var(--border)] p-4">
          <div className="mb-3 flex min-h-9 items-center justify-between gap-2">
            <b className="font-display flex items-center gap-2"><span className="grid size-7 place-items-center rounded-full bg-violet-500/10 text-[13px] text-violet-700 dark:text-violet-300">{i + 1}</span>{i === 0 ? "الأسرع" : "اللي بعدهم"}</b>
            {tiers.length > 1 && <button type="button" className="btn btn-ghost min-h-9 !px-2.5" aria-label={`حذف الجائزة ${i + 1}`} onClick={() => { keys.current.splice(i, 1); set("race_tiers", tiers.filter((_, n) => n !== i)); }}><Icon name="x" size={16} /></button>}
          </div>
          <div className="grid gap-3 sm:grid-cols-[150px_minmax(0,1fr)]">
            <NumberBox label="كم شخص؟" unit="شخص" integer placeholder={i === 0 ? "10" : "40"} value={t.count} onChange={(v) => tier(i, { count: v })} />
            <Field label="وش يكسبون؟"><input className="input" maxLength={RACE_PRIZE_MAX} placeholder={RACE_PRIZES[i % RACE_PRIZES.length]} value={t.prize} onChange={(e) => tier(i, { prize: e.target.value })} /></Field>
          </div>
          <div className="mt-3"><RaceCodes tier={t} first={i === 0} onChange={(codes) => tier(i, { codes })} /></div>
        </div>
      ))}
      {tiers.length < RACE_MAX_TIERS && <button type="button" className="btn btn-ghost w-full" onClick={() => set("race_tiers", [...tiers, { count: null, prize: "", codes: [] }])}><Icon name="plus" size={18} />أضف جائزة للي بعدهم</button>}
      <div className="rounded-2xl border border-[var(--border)] px-4 py-2">
        <Toggle checked={form.race_rest} onChange={(v) => set("race_rest", v)} label="أرسل شي للباقي بعد ما تخلص الجوائز" description={form.race_rest ? "تستمر لين توقفها أنت." : "مطفي = تتوقف لحالها أول ما تخلص الجوائز."} />
        {form.race_rest && (
          <div className="space-y-3 pb-2">
            <Field label="الرسالة">
              <textarea className="input min-h-[84px]" maxLength={400} placeholder={RACE_REST_TEXT} value={form.race_rest_text} onChange={(e) => set("race_rest_text", e.target.value)} />
              {!form.race_rest_text.trim() && <button type="button" className="mt-1 min-h-8 text-sm font-bold text-violet-700 underline dark:text-violet-300" onClick={() => set("race_rest_text", RACE_REST_TEXT)}>استخدم المثال</button>}
            </Field>
            <Field label="كود للباقي (اختياري)" hint="هذا كود واحد يوصل للكل، لأن عددهم مو محدد."><input className="input" dir="ltr" maxLength={60} placeholder="THANKS10" value={form.race_rest_code} onChange={(e) => set("race_rest_code", code(e.target.value))} /></Field>
          </div>
        )}
      </div>
      {places > 0 && <p className="text-sm font-bold">مجموع الفايزين: {places} شخص{places > RACE_MAX_PEOPLE ? ` (الحد ${RACE_MAX_PEOPLE})` : ""}</p>}
    </div>
  );
}

/** «الأسرع يكسب», what goes out: the greeting (place, prize and code are added under it), a link, and the public line. */
function RaceMessage({ form, setForm, storeItems }: LammaStep & { storeItems: any[] }) {
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-4">
      <Field label="رسالة الفوز" hint="نضيف تحتها لحالنا: ترتيبه، وجائزته، والكود.">
        <textarea className="input min-h-[84px]" maxLength={RACE_TEXT_MAX} placeholder={RACE_TEXT} value={form.final_text} onChange={(e) => set("final_text", e.target.value)} />
        {!form.final_text.trim() && <button type="button" className="mt-1 min-h-8 text-sm font-bold text-violet-700 underline dark:text-violet-300" onClick={() => set("final_text", RACE_TEXT)}>استخدم المثال</button>}
      </Field>
      <StoreLink form={form} setForm={setForm} storeItems={storeItems} label="رابط (اختياري)" hint="يطلع زر «استلم جائزتك» تحت الرسالة." />
      <JoinWord form={form} setForm={setForm} label="كلمة المشاركة (اختياري)" placeholder="أنا" />
      <div className="rounded-2xl border border-[var(--border)] px-4 py-2">
        <Toggle checked={form.race_public} onChange={(v) => set("race_public", v)} label="اكتب في التعليقات لما تخلص جائزة" description="رد عام واحد لكل جائزة، مو تحت كل تعليق." />
        {form.race_public && <p className="muted pb-2 text-sm">مثال: {raceAnnounce(previewTiers(form), previewTiers(form)[0].count ?? 0)}</p>}
      </div>
    </div>
  );
}
/** The prizes for the previews: what is not written yet shows as its grey example. */
const previewTiers = (f: Form): RaceTier[] => f.race_tiers.map((t, i) => ({ count: t.count || (i === 0 ? 10 : 40), prize: t.prize.trim() || RACE_PRIZES[i % RACE_PRIZES.length], codes: t.codes }));

function StoreLink({ form, setForm, storeItems, label, hint }: LammaStep & { storeItems: any[]; label: string; hint: string }) {
  const set = (v: string) => setForm((f) => ({ ...f, final_url: v }));
  return (
    <Field label={label} hint={hint}>
      <input className="input" dir="ltr" value={form.final_url} onChange={(e) => set(e.target.value)} placeholder="https://..." />
      {storeItems.some((p) => p.url) && (
        <select className="input mt-2" value="" onChange={(e) => e.target.value && set(e.target.value)} aria-label="اختيار منتج من متجرك">
          <option value="">أو اختر منتج من متجرك…</option>
          {storeItems.filter((p) => p.url).map((p) => <option key={p.product_id} value={p.url}>{p.name}</option>)}
        </select>
      )}
    </Field>
  );
}

/** «لمّة», the offer: how many people, how long, and the two prices. */
function LammaOffer({ form, setForm }: LammaStep) {
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <NumberBox label="كم شخص؟" unit="شخص" integer placeholder="50" value={form.lamma_target} onChange={(v) => set("lamma_target", v)} />
        <Field label="كم تستمر؟">
          <select className="input" value={form.lamma_days ?? 3} onChange={(e) => set("lamma_days", Number(e.target.value))}>
            {Array.from({ length: LAMMA_MAX_DAYS }, (_, i) => <option key={i} value={i + 1}>{daysText(i + 1)}</option>)}
          </select>
        </Field>
        <NumberBox label="السعر الحين" unit="ريال" placeholder="150" value={form.lamma_price_now} onChange={(v) => set("lamma_price_now", v)} />
        <NumberBox label="سعر اللمّة" unit="ريال" placeholder="99" value={form.lamma_price} onChange={(v) => set("lamma_price", v)} />
      </div>
      <Alert tone="info">
        <b>ليش أقصى مدة {LAMMA_MAX_DAYS} أيام؟</b> إنستقرام يسمح لك ترسل للي علّق رسالة خاصة وحدة خلال 7 أيام من تعليقه. اللمّة ترسل للكل في النهاية، فخلينا اليوم السابع للإرسال عشان ما يفوت أحد. ولو اكتمل العدد قبل الوقت، نرسل لهم على طول.
      </Alert>
      <JoinWord form={form} setForm={setForm} label="كلمة الانضمام (اختياري)" placeholder="معكم" />
    </div>
  );
}

/** The smaller discount: one code = the same for everybody, several = one person each. The box says which one it is. */
function FallbackCodes({ form, setForm }: LammaStep) {
  const codes = codeList(form.lamma_fallback_codes);
  const [text, setText] = useState(codes.join("\n"));
  const have = codes.length;
  const need = lammaCodesNeeded(form.lamma_target);
  const ok = have === 1 || (!!form.lamma_target && have >= need);
  return (
    <Field label="كود الخصم الأصغر">
      <ul className="muted mb-2 list-inside list-disc text-[13px] leading-relaxed">
        <li><b className="text-[var(--text-2)]">كود واحد:</b> يوصل نفسه للكل.</li>
        <li><b className="text-[var(--text-2)]">أكثر من كود (كل كود في سطر):</b> كل شخص يوصله كود لحاله، وما يتكرر.</li>
      </ul>
      <textarea className="input min-h-[104px] font-mono" dir="ltr" spellCheck={false} autoCapitalize="characters" placeholder={"THANKS-A1\nTHANKS-B2\nTHANKS-C3"} value={text} onChange={(e) => {
        const list = splitCodes(e.target.value);
        setText(e.target.value);
        setForm((f) => ({ ...f, lamma_fallback_codes: list, lamma_fallback_code: list[0] ?? "" }));
      }} />
      {have > 0 && (
        <div className="mt-1.5 text-[13px]" aria-live="polite">
          <b className={ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}>
            {have === 1 ? <>كود واحد ✓ <bdi dir="ltr">{codes[0]}</bdi> يوصل للكل</> : !form.lamma_target ? `${have} كود. اكتب عدد أشخاص اللمّة أول` : have < need ? `${have} من ${need} كود، باقي ${need - have}` : `${need} كود ✓ كل شخص له كود لحاله${have > need ? `، والزيادة (${have - need}) احتياط` : ""}`}
          </b>
          <span className="muted block">{have === 1 ? "في متجرك خلّ استخدامه مرة وحدة للعميل." : form.lamma_target ? `ليش ${need}؟ لو وصلوا ${form.lamma_target} اكتملت اللمّة، فأكثر عدد ممكن ياخذ الخصم الأصغر هو ${need}.` : ""}</span>
        </div>
      )}
    </Field>
  );
}

/** «لمّة», what goes out: the code and message at the end, «وصلنا كم» on the way, and what if it is not reached. */
function LammaMessage({ form, setForm, storeItems }: LammaStep & { storeItems: any[] }) {
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const example = (k: "final_text" | "lamma_fallback_text" | "lamma_done_public_text", t: string) =>
    !form[k].trim() && <button type="button" className="mt-1 min-h-8 text-sm font-bold text-violet-700 underline dark:text-violet-300" onClick={() => set(k, t)}>استخدم المثال</button>;
  return (
    <div className="space-y-4">
      <Field label="كود الخصم من متجرك" hint="أنشئه في متجرك أول، واكتبه هنا. وفي إعدادات الكود هناك: خلّ الاستخدام مرة وحدة للعميل، وحط حد إجمالي أكبر شوي من عدد اللمّة.">
        <input className="input" dir="ltr" maxLength={60} placeholder="LAMMA99" value={form.store_coupon} onChange={(e) => set("store_coupon", code(e.target.value))} />
      </Field>
      <Field label="الرسالة لما تكتمل" hint="نضيف الكود تحتها إذا ما كتبته فيها.">
        <textarea className="input min-h-[84px]" maxLength={800} placeholder={lammaExample(form)} value={form.final_text} onChange={(e) => set("final_text", e.target.value)} />
        {example("final_text", lammaExample(form))}
      </Field>
      <StoreLink form={form} setForm={setForm} storeItems={storeItems} label="رابط المنتج (اختياري)" hint="يطلع زر «اطلب الحين» تحت الرسالة." />
      <div className="rounded-2xl border border-[var(--border)] px-4 py-2">
        <Toggle checked={form.lamma_public} onChange={(v) => set("lamma_public", v)} label="اكتب «وصلنا كم» في التعليقات" description={form.lamma_target && lammaReplyEvery(form.lamma_target) === 1 ? "رد عام تحت كل تعليق، لأن العدد صغير." : form.lamma_target ? `رد عام تحت تعليق واحد من كل ${lammaReplyEvery(form.lamma_target)}، مو تحت الكل.` : "رد عام تحت بعض التعليقات، مو تحت الكل."} />
        {form.lamma_public && (
          <div className="pb-2">
            <div className="flex items-center gap-2">
              <span className="muted shrink-0 text-sm">وصلنا {Math.max(1, Math.round((form.lamma_target || 50) * 0.6))} من {form.lamma_target || 50}،</span>
              <input className="input min-w-0 flex-1" maxLength={200} placeholder={LAMMA_PUBLIC_TEXT} aria-label="بقية الرد العام" value={form.lamma_public_text} onChange={(e) => set("lamma_public_text", e.target.value)} />
            </div>
            <p className="muted mt-1.5 text-xs">خلها جملة عادية: إنستقرام يقلل وصول المنشورات اللي تلح على الناس يعلقون أو ينادون أصحابهم.</p>
          </div>
        )}
      </div>
      <div className="rounded-2xl border border-[var(--border)] px-4 py-2">
        <Toggle checked={form.lamma_done_public} onChange={(v) => set("lamma_done_public", v)} label="رد تحت التعليقات لما تكتمل" description="رد عام تحت تعليق كل شخص بعد ما توصله رسالته بالخاص." />
        {form.lamma_done_public && (
          <div className="pb-2">
            <textarea className="input min-h-[64px]" maxLength={900} placeholder={LAMMA_DONE_PUBLIC_TEXT} aria-label="الرد العام لما تكتمل اللمّة" value={form.lamma_done_public_text} onChange={(e) => set("lamma_done_public_text", e.target.value)} />
            {example("lamma_done_public_text", LAMMA_DONE_PUBLIC_TEXT)}
            <p className="muted mt-1 text-xs">لو تركتها فاضية نرسل الجملة الرمادية. وتقدر تكتب أكثر من صيغة، كل صيغة في سطر، ونبدّل بينها عشان ما تتكرر.</p>
          </div>
        )}
      </div>
      <div className="rounded-2xl border border-[var(--border)] px-4 py-2">
        <Toggle checked={form.lamma_fallback} onChange={(v) => set("lamma_fallback", v)} label="لو ما اكتمل العدد، أرسل خصم أصغر" description="مطفي = ما ينرسل لهم شي لما ينتهي الوقت." />
        {form.lamma_fallback && (
          <div className="space-y-3 pb-2">
            <FallbackCodes form={form} setForm={setForm} />
            <Field label="الرسالة">
              <textarea className="input min-h-[84px]" maxLength={800} placeholder={LAMMA_FALLBACK_TEXT} value={form.lamma_fallback_text} onChange={(e) => set("lamma_fallback_text", e.target.value)} />
              {example("lamma_fallback_text", LAMMA_FALLBACK_TEXT)}
            </Field>
          </div>
        )}
      </div>
    </div>
  );
}

/** The form as text, to tell what was changed. Left out: what is asked once per save, and a menu nobody wrote in yet. */
const fingerprint = (f: Form) => {
  const strip = (n: MenuNode): unknown => ({ ...n, key: undefined, children: n.children.map(strip) });
  const menu = f.menu_root ? JSON.stringify(strip(f.menu_root)) : null;
  return JSON.stringify({ ...f, send_menu: undefined, lamma: undefined, race: undefined, ...(f.lamma || f.race ? { final_text: f.final_text || EMPTY.final_text, scope: "all", match_all: !f.match_all || f.keywords.length > 0 } : {}), next_media_reset: undefined, menu_root: menu === JSON.stringify(strip(firstRoot())) ? null : menu });
};
const draftSteps = (d: WizardDraft<Form>, followStep: boolean) =>
  d.mode === "quick" ? quickSteps(d.form.type).length : d.mode === "menu" ? MENU_IDS.length : d.mode === "lamma" ? LAMMA_IDS.length : d.mode === "race" ? RACE_IDS.length : stepIds(d.form.require_follow, followStep).length;

export function CampaignWizard({ id }: { id: number | null }) {
  const [form, setForm] = useState<Form>({ ...EMPTY, timezone: currentTz() });
  const [step, setStep] = useState(0);
  // Below xl the live preview sits behind a button (in a window) instead of a screen-tall phone under the form.
  const [previewOpen, setPreviewOpen] = useState(false);
  const [exampleOpen, setExampleOpen] = useState(false);
  const [mode, setModeState] = useState<Mode>(id ? "advanced" : "quick");
  const quick = mode === "quick";
  const menuMode = mode === "menu";
  const lammaMode = mode === "lamma";
  const raceMode = mode === "race";
  const [loading, setLoading] = useState(!!id);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(id);
  const [errors, setErrors] = useState<Array<{ path: string; message: string }>>([]);
  const [media, setMedia] = useState<any[]>([]);
  const [stories, setStories] = useState<any[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [account, setAccount] = useState<any>(null);
  // The owner can hide the «المتابعة» step from customers.
  const [followStep, setFollowStep] = useState(true);
  const [testText, setTestText] = useState("أبغى الكورس");
  // A campaign made for a scheduled post (from the scheduling editor): it is linked to that post and turns on by
  // itself once the post is published.
  const [forPost, setForPost] = useState<{ id: number; publish_at?: number } | null>(() => {
    const n = Number(new URLSearchParams(location.hash.split("?")[1] ?? "").get("for_post"));
    return n > 0 ? { id: n } : null;
  });
  const [sim, setSim] = useState<any>(null);
  const [storeItems, setStoreItems] = useState<any[]>([]);
  // What is written stays on this device until it is saved (see lib/wizardDraft); coming back offers to continue.
  const [offer, setOffer] = useState<WizardDraft<Form> | null>(() => (id || forPost ? null : readDraft<Form>(null)));
  const clean = useRef(fingerprint({ ...EMPTY, timezone: currentTz() }));
  const base = useRef<number | null>(null);
  const wrote = useRef(false);
  // A word still in the box (not added yet) counts too: the page may close while the cursor is in it.
  const [typing, setTyping] = useState<Keyword[]>([]);
  useEffect(() => {
    if (loading || forPost) return;
    const written = typing.length ? { ...form, keywords: [...form.keywords, ...typing] } : form;
    if (fingerprint(written) !== clean.current) {
      wrote.current = true;
      writeDraft(id, { form: written, mode, step, savedId, base: base.current });
    } else if (wrote.current) {
      wrote.current = false;
      clearDraft(id);
    }
  }, [form, typing, mode, step, savedId, loading]);
  // Phones: the bar stays under the thumb, so a new step starts from its top.
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    if (window.innerWidth < 1024) window.scrollTo(0, 0);
  }, [step]);
  const resume = async () => {
    const d = offer;
    if (!d) return;
    // Saved once while it was being written, then deleted: it is saved as a new one.
    const still = !id && d.savedId ? await api(`/api/campaigns/${d.savedId}`).then(() => true, (e) => e?.status !== 404) : true;
    setModeState(d.mode as Mode);
    setForm({ ...EMPTY, ...d.form });
    setStep(Math.min(d.step, draftSteps(d, followStep) - 1));
    if (!id) setSavedId(still ? d.savedId : null);
    setOffer(null);
  };
  // «كمّلها» in the automations list already is the answer.
  useEffect(() => {
    if (offer && !id && location.hash.includes("resume=1")) void resume();
  }, []);
  // Not now: it stays kept (and shown in the automations list), and the person goes on to wherever they want.
  const later = () => {
    setOffer(null);
    navigate("/campaigns");
  };
  const discard = () => {
    clearDraft(id);
    setOffer(null);
  };
  // A saved «قائمة تفاعلية» campaign opens in its own mode.
  useEffect(() => {
    if (form.send_menu && mode !== "menu") setModeState("menu");
  }, [form.send_menu]);
  useEffect(() => {
    if (form.lamma && mode !== "lamma") setModeState("lamma");
  }, [form.lamma]);
  useEffect(() => {
    if (form.race && mode !== "race") setModeState("race");
  }, [form.race]);
  const setMode = (m: Mode) => {
    setModeState(m);
    setStep(0);
    setForm((f) => ({ ...f, send_menu: m === "menu", menu_root: m === "menu" ? f.menu_root ?? firstRoot() : f.menu_root, ...((m === "menu" || m === "lamma" || m === "race") && f.type !== "comment" ? { type: "comment" as const, media_ids: [] } : {}),
      // «لمّة» and «الأسرع يكسب» are about one post, any comment joins unless a word is set, and its message starts empty (with an example).
      lamma: m === "lamma",
      race: m === "race",
      ...(m === "lamma" || m === "race"
        ? { scope: "selected" as const, next_media_only: false, auto_new_media: false, media_ids: f.type === "comment" ? f.media_ids.slice(0, 1) : [], match_all: !f.keywords.some((k) => k.kind === "include"), final_text: f.final_text === EMPTY.final_text ? "" : f.final_text }
        : f.lamma || f.race ? { scope: "all" as const, match_all: false, final_text: f.final_text || EMPTY.final_text } : {}),
    }));
  };

  useEffect(() => {
    if (id) {
      api(`/api/campaigns/${id}`)
        .then((c) => {
          if (c.scheduled_post) setForPost({ id: c.scheduled_post.id, publish_at: c.scheduled_post.publish_at });
          const loaded = {
            ...EMPTY,
            ...Object.fromEntries(Object.entries(c).filter(([, v]) => v !== null)),
            match_all: !!c.match_all,
            unify_alef: !!c.unify_alef,
            utm: c.utm !== 0,
            include_replies: !!c.include_replies,
            require_follow: !!c.require_follow,
            follow_invite: !!c.follow_invite,
            public_reply_enabled: !!c.public_reply_enabled,
            process_old_events: !!c.process_old_events,
            track_clicks: c.track_clicks === undefined ? true : !!c.track_clicks,
            follow_reminder_minutes: c.follow_reminder_minutes ?? 0,
            auto_new_media: !!c.auto_new_media,
            next_media_only: !!c.next_media_only,
            send_menu: !!c.send_menu,
            lamma: !!c.lamma,
            lamma_public: !!c.lamma_public,
            lamma_fallback: !!c.lamma_fallback,
            lamma_fallback_codes: codeList(c.lamma_fallback_codes).length ? codeList(c.lamma_fallback_codes) : c.lamma_fallback_code ? [c.lamma_fallback_code] : [],
            lamma_done_public: !!c.lamma_done_public,
            race: !!c.race,
            race_public: !!c.race_public,
            race_rest: !!c.race_rest,
            race_tiers: c.race ? parseTiers(c.race_tiers) : EMPTY.race_tiers,
            menu_root: parseMenuRoot(c.menu_root),
            auto_new_reels_only: !!c.auto_new_reels_only,
            auto_new_since: c.auto_new_since ?? null,
            schedule_start: c.schedule_start,
            schedule_end: c.schedule_end,
          } as Form;
          clean.current = fingerprint(loaded);
          base.current = c.updated_at ?? null;
          setForm(loaded);
          if (!c.scheduled_post) setOffer(readDraft<Form>(id, base.current));
        })
        .catch((e) => toast(e.message, "bad"))
        .finally(() => setLoading(false));
    }
    if (!id && forPost) setForm((f) => ({ ...f, type: "comment", scope: "selected", media_ids: [], auto_new_media: false, auto_new_since: null }));
    api("/api/media?kind=media").then((r) => setMedia(r.items)).catch(() => undefined);
    api("/api/media?kind=story").then((r) => setStories(r.items)).catch(() => undefined);
    api("/api/templates").then(setTemplates).catch(() => undefined);
    api("/api/store/products").then((r) => setStoreItems(r.items ?? [])).catch(() => undefined);
    api<any>("/api/account").then((r) => { setAccount(r.account); setFollowStep(r.follow_step !== false); }).catch(() => undefined);
  }, [id]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const vars = { username: "sara_test", account_username: account?.username ?? "your_account", account_link: `https://www.instagram.com/${account?.username ?? "your_account"}` };
  const isComment = form.type === "comment";
  const quickList = quickSteps(form.type);
  const ids = quick ? quickList.map(([i]) => i) : menuMode ? MENU_IDS : lammaMode ? LAMMA_IDS : raceMode ? RACE_IDS : stepIds(form.require_follow, followStep);
  const labels = quick ? quickList.map(([, l]) => l) : menuMode ? MENU_LABELS : lammaMode ? LAMMA_LABELS : raceMode ? RACE_LABELS : ids.map((i) => STEPS[i]);
  // Quick setup does not ask for a name: it is derived from the first keyword (editable later).
  const firstKeyword = form.keywords.find((k) => k.kind === "include")?.keyword;
  const autoName = lammaMode || raceMode ? `${raceMode ? "الأسرع يكسب" : "لمّة"} ${new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long" }).format(new Date())}` : firstKeyword ? `أتمتة «${firstKeyword}»` : `أتمتة ${new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "long" }).format(new Date())}`;

  const payload = () => ({
    ...form,
    name: form.name.trim() || autoName,
    final_url: form.final_url.trim() || null,
    store_coupon: form.store_coupon.trim() || null,
    stock_action: form.stock_action,
    utm: form.utm,
    out_of_stock_text: form.out_of_stock_text.trim() || null,
    opening_text: form.opening_text || null,
    public_reply_fallback_text: form.public_reply_fallback_text || null,
    media_ids: form.scope === "selected" ? form.media_ids : [],
    public_reply_enabled: isComment && form.public_reply_enabled,
    ...(forPost ? { for_scheduled_post: forPost.id, type: "comment" as const, scope: "selected" as const } : {}),
  });

  const save = async (): Promise<number | null> => {
    setSaving(true);
    setErrors([]);
    const reset = form.next_media_reset;
    try {
      const r = savedId
        ? await api<{ id: number; warnings: string[] }>(`/api/campaigns/${savedId}`, { method: "PUT", body: payload() })
        : await api<{ id: number; warnings: string[] }>("/api/campaigns", { body: payload() });
      setSavedId(r.id);
      clean.current = fingerprint(form);
      wrote.current = false;
      clearDraft(id);
      if (id) api<any>(`/api/campaigns/${id}`).then((c) => { base.current = c.updated_at ?? null; }, () => undefined);
      if (reset) set("next_media_reset", undefined); // asked once: saving again must not drop a new item
      r.warnings?.forEach((w) => toast(w, "info"));
      toast("تم الحفظ");
      return r.id;
    } catch (e) {
      const err = e as ApiError;
      const friendly = (d: { path: string; message: string }) =>
        d.path.startsWith("media_ids") ? { path: "", message: "معرّف منشور غير صالح في «المعرفات اليدوية» — امسح الخانة واختر المنشور من الصور، أو اختر «جميع المنشورات»." } : d;
      setErrors((err.details ?? [{ path: "", message: err.message }]).map(friendly));
      toast(err.details?.length ? friendly(err.details[0]).message : err.message, "bad");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const runSim = async (event: string, script: any, reset = false, text = testText) => {
    const cid = savedId ?? (await save());
    if (!cid) return;
    try {
      setSim(await api("/api/simulate", { body: { campaign_id: cid, event, text, participant: "wizard_tester", script, reset } }));
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  if (loading) return <Spinner />;

  const publicVariants = publicReplyVariants(form.public_reply_text);
  const previewPublic = (() => {
    let pool = form.require_follow ? publicVariants.filter((v) => !claimsDelivery(v)) : publicVariants;
    if (!pool.length) pool = SAFE_PUBLIC_REPLIES;
    return renderTemplate(pickVariant(pool, 0), vars);
  })();
  const templatePicker = (kind: string, field: keyof Form) => {
    const list = templates.filter((t) => t.kind === kind);
    if (!list.length) return null;
    return (
      <select className="input mt-1 text-sm" defaultValue="" onChange={(e) => e.target.value && set(field, list.find((t) => String(t.id) === e.target.value)!.body as any)} aria-label="إدراج قالب">
        <option value="">— استخدم قالبًا —</option>
        {list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    );
  };

  // Appends a saved template as one more phrasing instead of replacing the list.
  const templatePickerAppend = (kind: string, field: keyof Form) => {
    const list = templates.filter((t) => t.kind === kind);
    if (!list.length) return null;
    return (
      <select
        className="input w-auto text-sm"
        value=""
        onChange={(e) => {
          const t = list.find((x) => String(x.id) === e.target.value);
          if (t) set(field, [...publicReplyVariants(String(form[field] ?? "")), t.body].join("\n") as any);
        }}
        aria-label="إضافة قالب كصيغة"
      >
        <option value="">+ من القوالب</option>
        {list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    );
  };

  const lammaLeft = lammaMode ? lammaMissing({ ...form, lamma: true }) : raceMode ? raceMissing({ ...form, race: true }) : [];
  const selected = (isComment ? media : stories).find((m) => form.media_ids.includes(m.media_id));
  const scopeKey = form.scope === "all" ? "all" : form.next_media_only ? "next" : "selected";
  const cardTitle = lammaMode && ids[step] === 2 ? "على أي منشور اللمّة؟" : raceMode && ids[step] === 2 ? "على أي منشور السباق؟" : raceMode && ids[step] === 16 ? "وش الجوائز؟" : ids[step] === 1 ? "متى يرد شيّك؟" : ids[step] === 2 && !forPost && form.type !== "story_mention" ? (isComment ? "على أي منشور ترد؟" : "على أي ستوري ترد؟") : labels[step];
  const nextName = isComment ? "المنشور القادم فقط" : "الستوري القادمة فقط";
  const scopeText = form.type === "story_mention" ? "كل المنشنات" : forPost ? "المنشور المجدول (يتربط عند النشر)" : scopeKey === "all" ? (isComment ? "جميع المنشورات والريلز" : "جميع ردود الستوري") : scopeKey === "next" ? `${nextName}${form.media_ids.length ? " (ارتبطت)" : ""}` : isComment ? `${form.media_ids.length} منشور محدد` : `${form.media_ids.length} ستوري محددة`;
  const stepBody = () => {
    switch (ids[step]) {
      case 0:
        return (
          <Field label="اسم الأتمتة" hint="اسم داخلي يساعدك على التمييز بين الأتمتة.">
            <input className="input" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </Field>
        );
      case 1:
        if (forPost) return <Alert tone="info">أتمتة تعليقات على المنشور المجدول.</Alert>;
        return (
          <div className="space-y-2">
            {(["comment", "story_reply", "story_mention"] as const).map((t) => (
              <label key={t} className={`card flex cursor-pointer items-start gap-3 p-4 ${form.type === t ? "ring-2 ring-brand-600" : ""}`}>
                <input type="radio" name="type" className="mt-1.5" checked={form.type === t} onChange={() => setForm((f) => (f.type === t ? f : { ...f, type: t, media_ids: [], auto_new_media: false, auto_new_since: null, ...(t === "story_mention" ? { scope: "all" as const, next_media_only: false } : {}) }))} />
                <span>
                  <b>{t === "comment" ? "تعليق على منشور أو ريلز" : t === "story_reply" ? "رد على ستوري" : "منشن في ستوري"}</b>
                  <span className="muted block text-sm">
                    {t === "comment" && "شخص يعلّق عندك، ويوصله ردك في الخاص."}
                    {t === "story_reply" && "شخص يرد على الستوري حقك، ويوصله ردك في الخاص."}
                    {t === "story_mention" && "شخص يحط حسابك في الستوري حقه، وتوصله رسالتك. المنشن في منشور أو تعليق ما يشغّلها."}
                  </span>
                </span>
              </label>
            ))}
          </div>
        );
      case 2:
        if (forPost)
          return (
            <Alert tone="info">
              هذي الأتمتة مربوطة بـ<b>منشور مجدول</b>{forPost.publish_at ? ` (${fmtTime(forPost.publish_at)})` : ""}. أول ما ينتشر، تنربط فيه وتتفعّل تلقائيًا — والتعليقات من أول لحظة تنحسب. ما تحتاج تختار منشور.
            </Alert>
          );
        if (lammaMode)
          return (
            <div className="space-y-3">
              <p className="muted text-sm">منشور واحد يتجمعون عليه الناس بالتعليقات. اذكر العرض في وصف المنشور عشان يعرفون.</p>
              <MediaPicker kind="media" media={media} selected={form.media_ids} onChange={(ids) => set("media_ids", ids.slice(-1))} onRefreshed={setMedia} />
            </div>
          );
        if (form.type === "story_mention") return <Alert tone="info">أتمتة المنشن تعمل على جميع إشعارات المنشن المؤهلة — لا يوجد نطاق عناصر.</Alert>;
        return (
          <div className="space-y-3">
            <div className="space-y-2" role="radiogroup" aria-label={cardTitle}>
              {([
                ["all", isComment ? "جميع المنشورات والريلز" : "جميع ردود الستوري", isComment ? "أي تعليق فيه الكلمة، على أي منشور" : "أي رد فيه الكلمة، على أي ستوري"],
                ["selected", raceMode ? "منشور محدد" : isComment ? "منشورات محددة" : "ستوري محددة", raceMode ? "نشرته قبل، وتختاره من حسابك" : "تختارها من حسابك"],
                ["next", isComment ? "المنشور القادم فقط" : "الستوري القادمة فقط", isComment ? "يبدأ مع أول منشور تنشره" : "تبدأ مع أول ستوري تنشرها"],
              ] as const).filter(([k]) => !raceMode || k !== "all").map(([k, l, hint]) => (
                <label key={k} className={`card flex cursor-pointer items-start gap-3 p-4 ${scopeKey === k ? "ring-2 ring-brand-600" : ""}`}>
                  <input
                    type="radio"
                    name="scope"
                    className="mt-1.5"
                    checked={scopeKey === k}
                    onChange={() => k !== scopeKey && setForm((f) => ({ ...f, scope: k === "all" ? "all" : "selected", next_media_only: k === "next", ...(k === "next" ? { auto_new_media: false, media_ids: [] } : {}) }))}
                  />
                  <span><b>{l}</b><span className="muted block text-sm">{hint}</span></span>
                </label>
              ))}
            </div>
            {scopeKey === "next" && (
              form.media_ids.length ? (
                <div className="surface-2 flex items-center gap-3 rounded-2xl p-3">
                  {selected?.thumbnail_url ? <MetaThumb src={selected.thumbnail_url} mediaId={selected.media_id} alt="" className="h-16 w-13 shrink-0 rounded-lg object-cover" /> : <span className="flex h-16 w-13 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] text-xl">🎞️</span>}
                  <div className="min-w-0 flex-1 text-sm">
                    <b className="block">✅ ارتبطت بـ{isComment ? "المنشور" : "الستوري"}{selected?.posted_at ? ` (${fmtTime(selected.posted_at)})` : ""}</b>
                    <span className="muted block truncate">{selected?.caption || "الأتمتة تشتغل عليه هو بس."}</span>
                    <button type="button" className="mt-1 font-bold text-violet-700 underline dark:text-violet-300" onClick={() => setForm((f) => ({ ...f, media_ids: [], next_media_reset: true }))}>انتظر {isComment ? "منشور جديد" : "ستوري جديدة"} بداله</button>
                  </div>
                </div>
              ) : (
                <Alert tone="info">
                  {isComment
                    ? "فعّل الأتمتة، وبعدها انشر عادي: أول منشور أو ريل تنشره يرتبط فيها تلقائيًا، وما تشتغل على غيره."
                    : "فعّل الأتمتة، وبعدها انشر عادي: أول ستوري تنشرها ترتبط فيها تلقائيًا، وما تشتغل على غيرها."}
                </Alert>
              )
            )}
            {scopeKey === "selected" && !isComment && (
              <Alert tone="warn">اختيار ستوري محددة يعمل فقط إذا تضمّن الحدث معرّف الستوري. إن لم يتضمّنه ستُتجاهل الردود (سبب: story_not_identifiable). الأوضح استخدام «جميع ردود الستوري».</Alert>
            )}
            {scopeKey === "selected" && raceMode && (
              <>
                <p className="muted text-sm">التعليقات اللي انكتبت قبل التفعيل ما تنحسب. إذا ما نشرته للحين، اختر «المنشور القادم فقط» عشان ما يفوتك أول المعلّقين.</p>
                <MediaPicker kind="media" media={media} selected={form.media_ids} onChange={(ids) => set("media_ids", ids.slice(-1))} onRefreshed={setMedia} />
              </>
            )}
            {scopeKey === "selected" && isComment && !raceMode && (
              <Card className="surface-2">
                <Toggle
                  checked={form.auto_new_media}
                  onChange={(v) => setForm((f) => ({ ...f, auto_new_media: v, auto_new_since: v ? f.auto_new_since ?? Date.now() : null }))}
                  label="اربط تلقائيًا كل منشور/ريل جديد أنشره"
                  description={
                    form.auto_new_media && form.auto_new_since
                      ? `أي منشور تنشره بعد ${fmtTime(form.auto_new_since)} يدخل الأتمتة تلقائيًا عند أول تعليق عليه — بدون تعديل.`
                      : "أي منشور جديد تنشره من الآن يدخل الأتمتة تلقائيًا عند أول تعليق عليه. يمكنك أيضًا اختيار منشورات حالية بالأسفل."
                  }
                />
                {form.auto_new_media && (
                  <div className="mt-2">
                    <Toggle checked={form.auto_new_reels_only} onChange={(v) => set("auto_new_reels_only", v)} label="الريلز فقط" description="تجاهل منشورات الصور العادية الجديدة." />
                  </div>
                )}
              </Card>
            )}
            {scopeKey === "selected" && !raceMode && (
              <>
                <MediaPicker
                  key={form.type}
                  kind={isComment ? "media" : "story"}
                  media={isComment ? media : stories.filter((m) => !m.expires_at || m.expires_at > Date.now() || form.media_ids.includes(m.media_id))}
                  selected={form.media_ids}
                  onChange={(ids) => set("media_ids", ids)}
                  onRefreshed={(items) => (isComment ? setMedia(items) : setStories(items))}
                />
                <Field label="معرفات يدوية (اختياري — للمتقدمين)" hint="أرقام معرّفات Meta فقط، مفصولة بفاصلة. روابط المنشورات لا تُقبل هنا — اختر المنشور من الصور أعلاه.">
                  <input className="input" dir="ltr" value={form.media_ids.join(",")} onChange={(e) => set("media_ids", e.target.value.split(",").map((s) => s.trim()).filter((s) => /^[0-9A-Za-z_]{1,64}$/.test(s)))} />
                </Field>
              </>
            )}
          </div>
        );
      case 3:
        return (
          <div className="space-y-3">
            <div>
              <div className="font-display mb-2 text-[15px] font-bold">متى يرد النظام؟</div>
              <div className="flex flex-wrap gap-2">
                {([[false, "عند كلمات محددة"], [true, isComment ? "على كل التعليقات" : "على كل الردود"]] as const).map(([v, l]) => (
                  <button key={String(v)} type="button" onClick={() => set("match_all", v)} className={`rounded-2xl border px-5 py-3 text-sm font-bold transition ${form.match_all === v ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-200" : "border-[var(--border)] hover:bg-[var(--surface-2)]"}`}>
                    {l}
                  </button>
                ))}
              </div>
              {form.match_all && <p className="muted mt-2 text-[13px]">أي نص يطابق، مع احترام كلمات الاستثناء.</p>}
            </div>
            {!form.match_all && <div className="font-display -mb-1 inline-flex items-center gap-1 text-[15px] font-bold">كلمات التشغيل <InfoDot text="الكلمات اللي إذا كتبها العميل في تعليقه (أو رده على الستوري) تشتغل الأتمتة وترد عليه. اكتب الكلمة واضغط «إضافة»، وتقدر تضيف أكثر من كلمة، مثل: بكم، السعر، رابط. واختر طريقة المطابقة: «يحتوي» يكفي إن العبارة موجودة داخل التعليق، «كلمة كاملة» لازم تكون كلمة مستقلة، و«مطابق تمامًا» لازم يكون التعليق هو الكلمة نفسها." /></div>}
            {!form.match_all && <KeywordEditor onTyping={setTyping} kind="include" keywords={form.keywords} onChange={(k) => set("keywords", k)} />}
            <p className="muted text-[13px]">المطابقة تتجاهل التشكيل والتطويل والإيموجي والمسافات الزائدة وحالة الأحرف الإنجليزية.</p>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              <div className="rounded-2xl border border-[var(--border)] px-4 py-1">
                <Toggle checked={form.unify_alef} onChange={(v) => set("unify_alef", v)} label="توحيد أشكال الألف" description="أ إ آ → ا" />
              </div>
            </div>
          </div>
        );
      case 4:
        return (
          <div className="space-y-2">
            <p className="muted text-sm">إذا احتوى النص على أي كلمة استثناء لن تعمل الأتمتة، حتى في وضع «جميع التعليقات».</p>
            <KeywordEditor onTyping={setTyping} kind="exclude" keywords={form.keywords} onChange={(k) => set("keywords", k)} />
          </div>
        );
      case 5: {
        const gateOk = !!account?.follow_gate_allowed;
        const mode = form.require_follow ? "required" : form.follow_invite ? "invite" : "none";
        const setMode = (m: string) => setForm((f) => ({ ...f, require_follow: m === "required", follow_invite: m === "invite" }));
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {([["none", "بدون"], ["invite", "دعوة اختيارية"], ...(gateOk || form.require_follow ? [["required", "شرط إلزامي (حساباتك فقط)"]] : [])] as Array<[string, string]>).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setMode(k)} className={`rounded-2xl border px-4 py-2.5 text-sm font-bold transition ${mode === k ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-200" : "border-[var(--border)] hover:bg-[var(--surface-2)]"}`}>
                  {l}
                </button>
              ))}
            </div>
            {mode === "invite" && (
              <>
                <p className="muted text-sm">يُضاف سطر دعوة وزر «👤 تابعنا» داخل رسالة المحتوى نفسها. المحتوى يوصل للجميع سواء تابع أو لا.</p>
                <Field label="نص الدعوة" hint="اكتبها كدعوة لطيفة، لا كشرط. ممنوع مثل: «تابع عشان يوصلك» أو «المتابعة شرط».">
                  <input className="input" value={form.follow_invite_text} maxLength={300} onChange={(e) => set("follow_invite_text", e.target.value)} />
                </Field>
                {claimsFollowRequired(form.follow_invite_text) && <Alert tone="warn">النص يوحي أن المتابعة شرط للحصول على المحتوى — سياسة Meta تمنع ذلك. اجعلها دعوة اختيارية.</Alert>}
              </>
            )}
            {mode === "required" && !gateOk && <Alert tone="bad">شرط المتابعة غير مسموح لهذا الحساب — سيُحفظ بدونه. فعّله من «الربط» إذا كان حسابك.</Alert>}
            {mode === "required" && (
              <Alert tone="warn">
                ⚠️ معيار Meta للسبام يمنع إلزام الناس بالمتابعة للوصول لمحتوى. هذا الخيار لحساباتك فقط وعلى مسؤوليتك، ولا يظهر لحسابات العملاء.<br />
                • التعليق العام وحده لا يمنح إذن قراءة ملف المستخدم؛ لذلك يُرسل رد خاص تمهيدي ويُطلب من الشخص الرد بـ «ابدأ».<br />
                • «غير معروف» أو خطأ API لا يعني «غير متابع» — ولا يُسلَّم المحتوى.
                {account?.follow_check_support === "unsupported" && <><br /><b>⚠️ التحقق غير متاح حاليًا لهذا الربط: {account.follow_check_note}</b></>}
              </Alert>
            )}
            {mode !== "required" && <Alert tone="info">الدعوة الاختيارية مسموحة في سياسة Meta، وما تحتاج رسائل إضافية ولا تحقق.</Alert>}
          </div>
        );
      }
      case 6:
        if (!form.require_follow || !isComment)
          return <Alert tone="info">{!isComment ? "في ردود/منشن الستوري الشخص راسلك بالفعل، فيتم التحقق مباشرة دون رسالة تمهيدية." : "الرسالة التمهيدية تُستخدم فقط عند اشتراط المتابعة. بدونها يُرسل المحتوى مباشرة في الرد الخاص."}</Alert>;
        return (
          <Field label="الرسالة التمهيدية (رد خاص واحد على التعليق)" hint="بدون المحتوى النهائي. تُرسل كنص فقط؛ إن لم تحتوِ «ابدأ» تُضاف تلقائيًا.">
            <textarea className="input" value={form.opening_text} onChange={(e) => set("opening_text", e.target.value)} />
            {templatePicker("opening", "opening_text")}
          </Field>
        );
      case 7:
        if (!form.require_follow) return <Alert tone="info">فعّل شرط المتابعة لضبط هذه الرسائل.</Alert>;
        return (
          <div className="space-y-4">
            <Field label="رسالة طلب المتابعة" hint="يُضاف زر «تحقّق من المتابعة» عندما يكون مدعومًا، مع بديل نصي «اكتب: تحقق».">
              <textarea className="input" value={form.follow_request_text} onChange={(e) => set("follow_request_text", e.target.value)} />
              {templatePicker("follow_request", "follow_request_text")}
            </Field>
            <Field label="تذكير لطيف (عند تكرار التحقق دون متابعة، وفي التذكير التلقائي)">
              <textarea className="input" value={form.follow_reminder_text} onChange={(e) => set("follow_reminder_text", e.target.value)} />
              {templatePicker("reminder", "follow_reminder_text")}
            </Field>
            <Field label="رسالة تعذر التحقق (unknown / خطأ)">
              <textarea className="input" value={form.verify_error_text} onChange={(e) => set("verify_error_text", e.target.value)} />
              {templatePicker("error", "verify_error_text")}
            </Field>
            <Field
              label="تذكير تلقائي لمن لم يتابع"
              hint="يعيد النظام فحص المتابعة بعد المدة: إن تابع يصله المحتوى تلقائيًا، وإن لم يتابع تصله رسالة «التذكير اللطيف» أعلاه مرة واحدة فقط (داخل نافذة 24 ساعة التي يسمح بها إنستقرام)."
            >
              <select className="input" value={form.follow_reminder_minutes} onChange={(e) => set("follow_reminder_minutes", Number(e.target.value))}>
                {REMINDER_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="حد محاولات التحقق (لكل 24 ساعة)">
                <input className="input" type="number" min={1} max={50} value={form.max_verify_attempts} onChange={(e) => set("max_verify_attempts", Number(e.target.value))} />
              </Field>
              <Field label="الفاصل بين المحاولات (ثانية)" hint="الضغط داخل الفاصل لا يُهمل: يُجدول التحقق لنهايته تلقائيًا. المقترح 10.">
                <input className="input" type="number" min={5} value={form.verify_cooldown_seconds} onChange={(e) => set("verify_cooldown_seconds", Number(e.target.value))} />
              </Field>
            </div>
          </div>
        );
      case 8:
        return (
          <div className="space-y-4">
            <Field label="نص المحتوى النهائي" hint="استخدم {{content_url}} لموضع الرابط. يُخزّن على الخادم ولا يظهر قبل أهلية التسليم.">
              <textarea className="input" value={form.final_text} onChange={(e) => set("final_text", e.target.value)} />
              {templatePicker(form.type === "story_mention" ? "mention" : "final", "final_text")}
            </Field>
            <Field label="رابط المحتوى (https)">
              <input className="input" dir="ltr" value={form.final_url} onChange={(e) => set("final_url", e.target.value)} placeholder="https://..." />
              {storeItems.length > 0 && (
                <select className="input mt-2" value="" onChange={(e) => e.target.value && set("final_url", e.target.value)} aria-label="اختيار منتج من متجرك">
                  <option value="">🛍️ أو اختر منتج من متجرك…</option>
                  {storeItems.filter((p) => p.url).map((p) => <option key={p.product_id} value={p.url}>{p.name}</option>)}
                </select>
              )}
            </Field>
            {storeItems.length > 0 && (
              <Field
                label={<span className="inline-flex items-center gap-1">كود خصم الأتمتة في متجرك (اختياري) <InfoDot text="أنشئ كود خصم في متجرك (سلة) خاص بهذي الأتمتة واكتبه هنا، وحطه في نص الرسالة. أي طلب يستخدم الكود ينحسب لهذي الأتمتة في «تحليل المتجر» — وهذي أدق طريقة تعرف فيها كم طلب ومبيعات جابت الأتمتة." /></span>}
                hint="مثال: REEL18 — حروف إنجليزية وأرقام."
              >
                <input className="input" dir="ltr" value={form.store_coupon} onChange={(e) => set("store_coupon", e.target.value.replace(/[^A-Za-z0-9_-]/g, "").toUpperCase())} placeholder="REEL18" maxLength={60} />
              </Field>
            )}
            {storeItems.some((p) => p.url && p.url === form.final_url) && (
              <Field
                label={<span className="inline-flex items-center gap-1">لو خلص المنتج من المخزون <InfoDot text="النظام يعرف من متجرك لما ينفد المنتج أو يرجع، ويبلغك على تيليجرام. «قائمة انتظار»: بدل الرابط ترد الأتمتة إن المنتج خلص وتطلب منه يكتب «بلغني» — ولما يرجع نرسل له رسالة واحدة، بشرط إنه كتب لنا خلال آخر 24 ساعة (قاعدة إنستقرام: ما نقدر نراسل أحد بعد 24 ساعة من آخر رسالة منه)." /></span>}
              >
                <div className="seg grid w-full grid-cols-3 !overflow-visible" role="group" aria-label="لو خلص المنتج">
                  {([["notify", "أبلغني بس"], ["pause", "أوقف الأتمتة"], ["waitlist", "قائمة انتظار"]] as const).map(([k, l]) => (
                    <button key={k} type="button" aria-pressed={form.stock_action === k} className={`text-center ${form.stock_action === k ? "on" : ""}`} onClick={() => set("stock_action", k)}>{l}</button>
                  ))}
                </div>
                <p className="muted mt-1.5 text-xs">
                  {form.stock_action === "notify" ? "الأتمتة تكمل ترسل الرابط عادي، ويوصلك تنبيه." : form.stock_action === "pause" ? "الأتمتة تتوقف مؤقتًا لما ينفد، وترجع تشتغل لحالها لما يتوفر." : "الأتمتة ترد إن المنتج خلص وتعرض التنبيه، ولما يرجع نرسل لمن كتب «بلغني» (خلال 24 ساعة من رسالته)."}
                </p>
                {form.stock_action === "waitlist" && (
                  <textarea className="input mt-2" value={form.out_of_stock_text} onChange={(e) => set("out_of_stock_text", e.target.value)} maxLength={1000}
                    placeholder={"هلا {{username|يا غالي}} 🌸 للأسف المنتج خلص حاليًا من المخزون.\nتبغى نبلغك أول ما يرجع؟ رد بكلمة: بلغني"} />
                )}
              </Field>
            )}
            <Toggle
              checked={form.track_clicks}
              onChange={(v) => setForm((f) => ({ ...f, track_clicks: v, ...(v ? {} : { link_reminder_minutes: 0 }) }))}
              label="تتبّع الضغط على الرابط"
              description="يُرسل الرابط كزر «فتح الرابط 🔗» يمر عبر خادمك أولًا فيُحسب الضغط ثم يُحوَّل فورًا للرابط الأصلي. تظهر الأرقام وأسماء من ضغطوا في الإحصائيات."
            />
            <Toggle
              checked={form.utm}
              onChange={(v) => set("utm", v)}
              label="وسوم Google Analytics (UTM)"
              description="نضيف لآخر الرابط اسم المصدر (instagram) واسم الأتمتة، فتعرف من Google Analytics أو تقارير متجرك كم زائر وطلب جابت هذي الأتمتة — حتى اللي اشتروا بدون كود الخصم. المتابع يفتح نفس الصفحة بدون أي فرق. (حسب باقتك — إذا ما كانت تشملها ما تنضاف الوسوم)"
            />
            <LinkReminder form={form} setForm={setForm} />
            <div className="muted text-xs">المتغيرات المتاحة: {Object.entries(TEMPLATE_VARIABLES).map(([k, v]) => `{{${k}}} — ${v}`).join(" · ")}. مثال بديل: {"{{username|يا غالي}}"}</div>
          </div>
        );
      case 9:
        if (!isComment) return <Alert tone="info">الرد العام متاح لأتمتة التعليقات فقط.</Alert>;
        return (
          <div className="space-y-3">
            <Toggle checked={form.public_reply_enabled} onChange={(v) => set("public_reply_enabled", v)} label="رد عام على التعليق" description="يُنشر فقط بعد قبول Meta للرد الخاص." />
            {form.public_reply_enabled && (
              <>
                <Field
                  label={`صيغ الرد العام (${publicVariants.length} من ${MAX_PUBLIC_VARIANTS})`}
                  hint="اكتب كل صيغة في سطر مستقل. يختار النظام صيغة مختلفة لكل تعليق بالتناوب حتى لا تتكرر نفس الجملة فيعتبرها إنستقرام سبام. ننصح بـ 4 صيغ أو أكثر، ويمكن استخدام {{username}} لتمييز كل رد."
                >
                  <textarea
                    className="input min-h-[140px]"
                    value={form.public_reply_text}
                    onChange={(e) => set("public_reply_text", e.target.value)}
                    placeholder={SAFE_PUBLIC_REPLIES.join("\n")}
                  />
                  <div className="mt-1 flex flex-wrap gap-2">
                    <button type="button" className="btn btn-ghost text-sm" onClick={() => set("public_reply_text", [...new Set([...publicVariants, ...SAFE_PUBLIC_REPLIES])].slice(0, MAX_PUBLIC_VARIANTS).join("\n"))}>
                      + أضف صيغًا جاهزة
                    </button>
                    {templatePickerAppend("public", "public_reply_text")}
                  </div>
                </Field>
                {publicVariants.length === 1 && <Alert tone="warn">صيغة واحدة فقط ستتكرر تحت كل التعليقات. أضف صيغًا أخرى (سطر لكل صيغة).</Alert>}
                {form.require_follow && publicVariants.some((v) => claimsDelivery(v)) && (
                  <Alert tone="warn">بعض الصيغ تدّعي الإرسال (مثل «أرسلت لك»). لن تُستخدم قبل التسليم الفعلي، وتُستخدم بدلها الصيغ الأخرى أو صيغ محايدة.</Alert>
                )}
                <Field label="إذا فشل الرد الخاص">
                  <select className="input" value={form.public_reply_on_dm_fail} onChange={(e) => set("public_reply_on_dm_fail", e.target.value as any)}>
                    <option value="none">لا ترد علنًا</option>
                    <option value="fallback">رد بنص بديل (بدون ادعاء الإرسال)</option>
                  </select>
                </Field>
                {form.public_reply_on_dm_fail === "fallback" && (
                  <Field label="النص البديل">
                    <textarea className="input min-h-[90px]" value={form.public_reply_fallback_text} onChange={(e) => set("public_reply_fallback_text", e.target.value)} placeholder={"راسلنا على الخاص 🙏\nأرسل لنا رسالة خاصة 💬"} />
                  </Field>
                )}
              </>
            )}
          </div>
        );
      case 10:
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3">
              <Field label={`بداية التشغيل — اختياري (${form.timezone})`} hint={form.schedule_start ? `تبدأ ${fmtTime(form.schedule_start, form.timezone)}` : undefined}>
                <DateTimeField label="بداية التشغيل" emptyLabel="بدون — تبدأ من التفعيل" value={utcToLocalInput(form.schedule_start, form.timezone)} onChange={(v) => set("schedule_start", localInputToUtc(v, form.timezone))} />
              </Field>
              <Field label={`نهاية التشغيل — اختياري (${form.timezone})`} hint={form.schedule_end ? `تتوقف ${fmtTime(form.schedule_end, form.timezone)}` : undefined}>
                <DateTimeField label="نهاية التشغيل" emptyLabel="بدون — تستمر لين توقفها" value={utcToLocalInput(form.schedule_end, form.timezone)} onChange={(v) => set("schedule_end", localInputToUtc(v, form.timezone))} />
              </Field>
            </div>
            <p className="surface-2 rounded-xl px-3 py-2.5 text-sm text-[var(--text-2)]">
              {!form.schedule_start && !form.schedule_end
                ? "ما حددت تاريخ: الأتمتة تشتغل طول ما هي «نشطة»، من لحظة تفعيلها لين توقفها بنفسك."
                : form.schedule_start && form.schedule_end
                  ? `الأتمتة ترد على التعليقات من ${fmtTime(form.schedule_start, form.timezone)} إلى ${fmtTime(form.schedule_end, form.timezone)} فقط. خارج هالفترة ما ترد على أحد.`
                  : form.schedule_start
                    ? `الأتمتة ترد على التعليقات من ${fmtTime(form.schedule_start, form.timezone)}، وتستمر لين توقفها أنت.`
                    : `الأتمتة ترد من لحظة تفعيلها لين ${fmtTime(form.schedule_end!, form.timezone)}، وبعدها ما ترد على أحد.`}
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={<span className="inline-flex items-center gap-1">فاصل لكل شخص <InfoDot text="بعد ما يستلم الشخص رد الأتمتة، كم لازم ينتظر قبل ما ترد عليه نفس الأتمتة مرة ثانية. يفرق لما تختار «مرتين» في أقصى تسليم: 24 ساعة = المرة الثانية بعد يوم على الأقل، 3 أيام = أأمن لحسابك." /></span>}>
                <select className="input" value={clampCooldown(form.per_user_cooldown_hours)} onChange={(e) => set("per_user_cooldown_hours", Number(e.target.value))}>
                  <option value={24}>24 ساعة</option>
                  <option value={72}>3 أيام</option>
                </select>
              </Field>
              <Field label={<span className="inline-flex items-center gap-1">أقصى تسليم لكل شخص <InfoDot text="كم مرة يقدر نفس الشخص يستلم رد هذي الأتمتة. الحد مفعّل دائمًا (مرة أو مرتين) عشان ما يتكرر الإرسال لنفس الشخص — يحمي حسابك من شكل الرسائل المزعجة ويوفّر رسائل باقتك." /></span>}>
                <select className="input" value={Math.min(2, Math.max(1, form.max_deliveries_per_user || 1))} onChange={(e) => set("max_deliveries_per_user", Number(e.target.value))}>
                  <option value={1}>مرة واحدة</option>
                  <option value={2}>مرتين</option>
                </select>
              </Field>
            </div>
            <Toggle checked={form.process_old_events} onChange={(v) => set("process_old_events", v)} label={<span className="inline-flex items-center gap-1.5">معالجة الأحداث الأقدم من وقت التفعيل<InfoDot text="افتراضيًا الأتمتة ترد فقط على التعليقات اللي انكتبت بعد ما فعّلتها. لو فعّلت هذا الخيار، ترد أيضًا على تعليقات انكتبت قبل التفعيل إذا وصلت للنظام متأخرة (مثلًا عبر «استرجاع التعليقات الفائتة»). Meta تسمح بالرد الخاص على التعليق خلال 7 أيام فقط من كتابته. خلّه مطفأ إلا لو تبغى الأتمتة تلحق تعليقات قديمة." /></span>} description="افتراضيًا تُتجاهل." />
          </div>
        );
      case 14:
        return <LammaOffer form={form} setForm={setForm} />;
      case 15:
        return <LammaMessage form={form} setForm={setForm} storeItems={storeItems} />;
      case 16:
        return <RacePrizes form={form} setForm={setForm} />;
      case 17:
        return <RaceMessage form={form} setForm={setForm} storeItems={storeItems} />;
      case 13:
        return (
          <div className="space-y-3">
            <p className="muted text-sm">لما يعلّق الشخص بالكلمة يوصله في الخاص أول رسالة مع أزرارها، وكل زر يرسل رده وأزراره. هذي القائمة خاصة بهالأتمتة وما تأثر على «الردود السريعة» في الرسائل.</p>
            <CampaignMenuEditor root={form.menu_root ?? firstRoot()} onChange={(r) => set("menu_root", r)} username={account?.username ?? "your_account"} avatarUrl={account?.profile_picture_url} />
            <p className="muted text-xs">Meta تسمح برسالة خاصة واحدة لكل تعليق خلال 7 أيام؛ التنقل بعدها يكمل لما يضغط الشخص زر. كل رسالة ينحسب من رسائل باقتك.</p>
          </div>
        );
      case 12:
        return (
          <div className="space-y-3">
            {(quick || menuMode || lammaMode || raceMode) && (
              <Field label="اسم الأتمتة (اختياري)" hint="اسم داخلي تشوفه أنت فقط.">
                <input className="input" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="أتمتة ..." />
              </Field>
            )}
            {(quick || menuMode) && (
              <div className="surface-2 space-y-1 rounded-xl p-3 text-sm">
                <div><span className="muted">نوع الحدث: </span>{AR_LABELS[form.type]}</div>
                <div><span className="muted">{isComment ? "المنشور" : "الستوري"}: </span>{scopeText}</div>
                <div><span className="muted">الكلمات: </span>{form.match_all ? (isComment ? "أي تعليق" : "أي رد") : form.keywords.filter((k) => k.kind === "include").map((k) => k.keyword).join("، ") || (form.type === "story_mention" ? "أي منشن" : "— لم تُحدد كلمة")}</div>
                {menuMode ? (
                  <div><span className="muted">القائمة: </span>{form.menu_root ? `${form.menu_root.children.length} زر تحت الرسالة الأولى` : "—"}</div>
                ) : (
                  <div><span className="muted">الرابط: </span><span dir="ltr">{form.final_url || "—"}</span></div>
                )}
              </div>
            )}
            {lammaMode && (
              <>
                <div className="surface-2 space-y-1 rounded-xl p-3 text-sm">
                  <div><span className="muted">المنشور: </span>{(selected?.caption && (selected.caption.length > 60 ? `${selected.caption.slice(0, 60)}…` : selected.caption)) || (form.media_ids.length ? "منشور محدد" : "—")}</div>
                  <div><span className="muted">اللمّة: </span>{form.lamma_target ?? "—"} شخص خلال {daysText(form.lamma_days)}</div>
                  <div><span className="muted">السعر: </span>من {form.lamma_price_now ?? "—"} إلى {form.lamma_price ?? "—"} ريال</div>
                  <div><span className="muted">الكود: </span><span dir="ltr">{form.store_coupon || "—"}</span></div>
                  <div><span className="muted">لو ما اكتمل العدد: </span>{!form.lamma_fallback ? "ما ينرسل شي" : codeList(form.lamma_fallback_codes).length > 1 ? `كل شخص يوصله كود لحاله (${codeList(form.lamma_fallback_codes).length} كود)` : <>يوصل للكل كود <span dir="ltr">{form.lamma_fallback_code || "—"}</span></>}</div>
                  <div><span className="muted">الرد تحت التعليقات لما تكتمل: </span>{form.lamma_done_public ? publicReplyVariants(form.lamma_done_public_text)[0] ?? LAMMA_DONE_PUBLIC_TEXT : "مطفي"}</div>
                </div>
                {lammaLeft.length > 0 ? (
                  <Alert tone="warn"><b>باقي قبل التفعيل:</b><ul className="list-inside list-disc">{lammaLeft.map(([k, m]) => <li key={k}>{m}</li>)}</ul></Alert>
                ) : (
                  <Alert tone="info">الوقت يبدأ من لحظة التفعيل. وتأكد إن الكود <b dir="ltr">{form.store_coupon}</b> موجود في متجرك وشغّال.</Alert>
                )}
              </>
            )}
            {raceMode && (
              <>
                <div className="surface-2 space-y-1 rounded-xl p-3 text-sm">
                  <div><span className="muted">المنشور: </span>{scopeKey === "next" ? scopeText : (selected?.caption && (selected.caption.length > 60 ? `${selected.caption.slice(0, 60)}…` : selected.caption)) || (form.media_ids.length ? "منشور محدد" : "—")}</div>
                  {form.race_tiers.map((t, i) => <div key={i}><span className="muted">{i === 0 ? "أول" : "بعدهم"} {t.count ?? "—"}: </span>{t.prize || "—"}{t.codes?.length ? ` · ${Math.min(t.codes.length, t.count ?? 0)} كود، لكل شخص كود` : ""}</div>)}
                  <div><span className="muted">الباقي: </span>{form.race_rest ? form.race_rest_text || "—" : "ما ينرسل لهم شي"}</div>
                </div>
                {lammaLeft.length > 0 ? (
                  <Alert tone="warn"><b>باقي قبل التفعيل:</b><ul className="list-inside list-disc">{lammaLeft.map(([k, m]) => <li key={k}>{m}</li>)}</ul></Alert>
                ) : (
                  <Alert tone="info">الترتيب يبدأ من لحظة التفعيل. وتشوف أسماء الفايزين من زر «الفايزين» في صفحة الأتمتة{form.race_tiers.some((t) => t.codes?.length) ? "، وتأكد إن الأكواد شغّالة في متجرك." : "."}</Alert>
                )}
              </>
            )}
            {!account || account.status !== "active" ? <Alert tone="warn">لا يوجد حساب متصل ونشط — يمكنك الحفظ كمسودة، لكن التفعيل لن يعالج أحداثًا حقيقية قبل الربط.</Alert> : null}
            {forPost ? (
              <>
                <Alert tone="info">الأتمتة تنحفظ الحين وتتفعّل تلقائيًا أول ما ينتشر المنشور المجدول. بعد الحفظ نرجعك للمنشور عشان تكمل جدولته.</Alert>
                <button
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={async () => {
                    const cid = await save();
                    if (!cid) return;
                    toast("تم حفظ الأتمتة وربطها بالمنشور ✅");
                    navigate(`/schedule?post=${forPost.id}`);
                  }}
                >
                  حفظ وربطها بالمنشور
                </button>
              </>
            ) : (
            <>
            {!lammaMode && !raceMode && <p>بعد التفعيل تُعالج الأحداث الجديدة فقط (الأحدث من لحظة التفعيل) ما لم تختر غير ذلك.</p>}
            <div className="flex flex-wrap gap-2">
              <button
                className="btn btn-primary"
                disabled={saving || lammaLeft.length > 0}
                onClick={async () => {
                  const cid = await save();
                  if (!cid) return;
                  await api(`/api/campaigns/${cid}/status`, { body: { status: "active" } });
                  toast("تم تفعيل الأتمتة ✅");
                  navigate("/campaigns");
                }}
              >
                حفظ وتفعيل
              </button>
              <button className="btn btn-ghost" disabled={saving || lammaLeft.length > 0} onClick={async () => (await save()) && navigate("/campaigns")}>حفظ كمسودة</button>
            </div>
            </>
            )}
          </div>
        );
    }
  };

  // ---- live phone preview (nothing is sent) ----
  const link = form.final_url || "";
  const strip = (t: string) => (link ? t.split(link).join("") : t);
  const racePreview = Math.min(3, previewTiers(form)[0]?.count ?? 3);
  const contentText = raceMode ? renderTemplate(raceMessage({ final_text: form.final_text || RACE_TEXT, race_tiers: previewTiers(form) }, racePreview, tierOf(previewTiers(form), racePreview)?.code), vars) + (link ? `\n${link}` : "") : lammaMode ? withCode(renderTemplate(form.final_text || lammaExample(form), vars), form.store_coupon || "LAMMA99") + (link ? `\n${link}` : "") : renderTemplate(form.final_text || "تفضل 🎁 {{content_url}}", { ...vars, content_url: link }) + (link && !form.final_text.includes("{{content_url}}") ? `\n${link}` : "");
  const sampleText = testText || "أبغى الكورس";
  // The content link is delivered as a tappable button (Instagram does not open bare links in a first message).
  const contentBtn = contentLinkButton(contentText, form.final_url || null);
  if (contentBtn && lammaMode) contentBtn.title = LAMMA_BUTTON;
  if (contentBtn && raceMode) contentBtn.title = RACE_BUTTON;
  const invite = !form.require_follow && form.follow_invite ? form.follow_invite_text.trim() || "ونسعد بمتابعتك لحسابنا 💜" : "";
  const root = form.menu_root;
  const contentMsg = (note?: string): ChatMsg => menuMode && root ? ({
    from: "bot",
    text: root.text,
    buttons: [...(root.link ? [root.link.title] : []), ...root.children.map((c) => c.label)],
    note,
  }) : ({
    from: "bot",
    text: [contentBtn?.text ?? contentText, invite].filter(Boolean).join("\n\n"),
    buttons: [...(contentBtn ? [contentBtn.title] : []), ...(invite ? ["👤 تابعنا"] : [])],
    note,
  });
  const dm: ChatMsg[] = [];
  if (form.type === "story_reply") dm.push({ from: "user", text: `↩️ ردّ على قصتك\n${sampleText}` });
  if (form.type === "story_mention") dm.push({ from: "user", text: "📣 أشار إليك في قصته" });
  if (form.require_follow) {
    if (isComment) {
      const opening = strip(renderTemplate(form.opening_text || "حياك الله 🙌 رد بكلمة ابدأ", vars));
      dm.push({ from: "bot", text: opening, buttons: ["ابدأ"], note: "رد خاص على التعليق" });
      dm.push({ from: "user", text: "ابدأ" });
    }
    // The account link is sent as an «افتح حسابنا» button (see sendAccountButtons), not as text.
    const followText = strip(renderTemplate(form.follow_request_text, vars)).split(vars.account_link).join("").replace(/[ \t]{2,}/g, " ").trim();
    dm.push({ from: "bot", text: followText, buttons: ["👤 افتح حسابنا", "تحقّق من المتابعة"] });
    dm.push({ from: "user", text: "تحقّق من المتابعة" });
    dm.push(contentMsg("بعد تأكيد المتابعة من Meta"));
  } else {
    const reminds = !menuMode && form.link_reminder_minutes > 0 && !!contentBtn;
    if (reminds && isComment) {
      const button = form.link_ask_button.trim() || LINK_ASK_BUTTON;
      dm.push({ from: "bot", text: strip(renderTemplate(form.link_ask_text.trim() || LINK_ASK_TEXT, vars)), buttons: [button], note: "رد خاص على التعليق" });
      dm.push({ from: "user", text: button });
      dm.push(contentMsg());
    } else dm.push(contentMsg(lammaMode ? "يوصل للكل لما يكتمل العدد" : raceMode ? "يوصل للفايز على طول" : isComment ? "رد خاص على التعليق" : undefined));
    if (reminds) {
      const when = LINK_REMINDER_OPTIONS.find(([m]) => m === form.link_reminder_minutes)?.[1] ?? "لاحقًا";
      dm.push({ from: "bot", text: strip(renderTemplate(form.link_reminder_text.trim() || LINK_REMINDER_TEXT, vars)), buttons: [LINK_BUTTON_TITLE], note: `تذكير ${when}، إذا ما فتح الرابط` });
    }
  }
  const goal = form.lamma_target || 50;
  const firstPrize = previewTiers(form)[0]?.count ?? 0;
  const comments: CommentMsg[] = raceMode
    ? [
        { username: "noura_t", text: "أنا الأولى 😍" },
        { username: "fahad.x", text: "تم" },
        ...(form.race_public ? [{ username: account?.username ?? "your_account", isOwner: true, text: raceAnnounce(previewTiers(form), firstPrize) }] : []),
      ]
    : lammaMode
    ? [
        { username: "noura_t", text: "أنا معكم 🙋‍♀️" },
        { username: "fahad.x", text: "معكم" },
        ...(form.lamma_public ? [{ username: account?.username ?? "your_account", isOwner: true, text: lammaProgress(Math.max(1, Math.round(goal * 0.6)), goal, form.lamma_public_text) }] : []),
        ...(form.lamma_done_public ? [{ username: account?.username ?? "your_account", isOwner: true, text: publicReplyVariants(form.lamma_done_public_text)[0] ?? LAMMA_DONE_PUBLIC_TEXT }] : []),
      ]
    : isComment
    ? [
        { username: "sara_test", text: sampleText },
        ...(form.public_reply_enabled
          ? [{ username: account?.username ?? "your_account", isOwner: true, text: previewPublic }]
          : []),
      ]
    : [];
  const preview = (
    <PhonePreview
      key={form.type}
      accountUsername={account?.username ?? "your_account"}
      avatarUrl={account?.profile_picture_url}
      postImage={isComment || form.type === "story_reply" ? selected?.thumbnail_url : null}
      postCaption={isComment ? selected?.caption : form.type === "story_reply" ? "📱 قصتك" : "📣 قصة أشار فيها إليك أحدهم"}
      comments={comments}
      dm={dm}
      defaultTab="dm"
      footnote="معاينة مباشرة تتحدث أثناء التعديل — لا يُرسل شيء."
    />
  );

  const tryInSimulator = async () => {
    const cid = await save();
    if (cid) navigate(`/simulator?campaign=${cid}`);
  };
  // The menu step is itself a conversation on a phone: no second preview beside it.
  const showPreview = ids[step] !== 13;
  const next = () => setStep((st) => Math.min(labels.length - 1, st + 1));

  return (
    <div className="space-y-5">
      {/* Phones and tablets: close, name and save in one row; the steps' buttons stay in a bar at the bottom. */}
      <header className="flex items-center justify-between gap-2 lg:hidden">
        <button type="button" className="btn btn-ghost shrink-0 !px-3" onClick={() => navigate("/campaigns")}><Icon name="x" size={16} />إغلاق</button>
        <h1 className="min-w-0 truncate text-[17px] font-extrabold">{form.name.trim() || (id ? "تعديل أتمتة" : "أتمتة جديدة")}</h1>
        <button type="button" className="btn btn-ghost shrink-0 !px-4" onClick={save} disabled={saving} aria-label="حفظ كمسودة">{saving ? "يحفظ…" : "حفظ"}</button>
      </header>
      <header className="hidden flex-wrap items-end justify-between gap-3 lg:flex">
        <div className="min-w-0">
          <nav className="muted flex items-center gap-1.5 text-sm" aria-label="المسار">
            <button className="hover:underline" onClick={() => navigate("/campaigns")}>الأتمتة</button>
            <Icon name="chev" size={14} className="rotate-90" />
            <span>{id ? "تعديل أتمتة" : "أتمتة جديدة"}</span>
          </nav>
          <h1 className="mt-1 truncate text-2xl font-extrabold leading-tight sm:text-[28px]">{form.name.trim() || (id ? "تعديل أتمتة" : "أتمتة جديدة")}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost" onClick={save} disabled={saving}>{saving ? "جارٍ الحفظ…" : "حفظ كمسودة"}</button>
          <span className="inline-flex items-center gap-1"><button className="btn btn-ghost" onClick={tryInSimulator} disabled={saving}><Icon name="flask" size={18} />جرّب في المحاكاة</button><InfoDot text="يحفظ الأتمتة أولًا، ثم يفتح المحاكاة: تكتب تعليقًا تجريبيًا وتشوف بالضبط شكل الرد العلني والرسالة الخاصة اللي بتوصل للعميل — بدون ما يوصل شي حقيقي لأي أحد." /></span>
          {step < labels.length - 1 ? (
            <button className="btn btn-primary" onClick={next}>التالي<Icon name="arrowL" size={18} /></button>
          ) : null}
        </div>
      </header>

      {!id && (
        <div className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-1 lg:max-w-[1080px] lg:grid-cols-3 lg:gap-3 xl:grid-cols-5 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0" role="group" aria-label="طريقة الإعداد">
          {([
            ["quick", "سريع", "zap", `${quickList.length} خطوات وتشتغل`],
            ["advanced", "متقدم", "sliders", "كل الخيارات"],
            ["menu", "قائمة تفاعلية", "buttons", "أزرار داخل الخاص"],
            ...(forPost ? [] : [["lamma", "لمّة", "users", "يتجمعون وينزل السعر"] as const, ["race", "الأسرع يكسب", "trophy", "جائزة لأول المعلّقين"] as const]),
          ] as const).map(([m, l, icon, hint]) => {
            const on = mode === m;
            return (
              <button
                key={m}
                type="button"
                aria-pressed={on}
                onClick={() => !on && setMode(m)}
                className={`last:odd:col-span-2 lg:last:odd:col-span-1 flex min-h-[52px] min-w-0 items-center gap-2 rounded-xl px-2.5 py-1.5 text-start ring-inset transition lg:justify-start lg:gap-3 lg:rounded-2xl lg:px-4 lg:py-3 lg:text-start ${on ? "bg-[var(--surface)] ring-2 ring-violet-600 lg:bg-violet-500/10 dark:ring-violet-400" : "lg:bg-[var(--surface)] lg:ring-1 lg:ring-[var(--border)] lg:hover:ring-violet-300"}`}
              >
                <Icon name={icon} size={18} className={`shrink-0 max-[350px]:hidden ${on ? "text-violet-700 dark:text-violet-300" : "text-[var(--muted)]"}`} />
                <span className="min-w-0">
                  <b className={`font-display block whitespace-nowrap text-[13px] lg:text-[15px] ${on ? "text-violet-700 dark:text-violet-300" : ""}`}>{l}{(m === "lamma" || m === "race") && <span className="me-0 ms-1.5 inline-block rounded-full bg-emerald-500/15 px-2 py-0.5 align-middle text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">متجر</span>}</b>
                  <span className="muted block text-[11px] leading-snug lg:text-xs">{hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {!id && (lammaMode || raceMode) && (
        <div className="!mt-3 space-y-2.5">
          {raceMode
            ? <p className="text-sm text-[var(--text-2)]"><b>عندك متجر؟</b> أول ناس يعلّقون يفوزون: حدد كم شخص ووش جائزتهم، وشيّك يعرف ترتيب كل واحد ويرسل له جائزته وكوده في الخاص.</p>
            : <p className="text-sm text-[var(--text-2)]"><b>عندك متجر؟</b> حدد كم شخص، ولما يكتمل العدد بالتعليقات ينزل السعر ويوصلهم كود الخصم في الخاص.</p>}
          <button type="button" className="btn btn-ghost w-full !text-violet-700 sm:w-auto dark:!text-violet-300" onClick={() => setExampleOpen(true)}><Icon name="eye" size={18} />شوف مثال: اللي يشوفه الزبون</button>
        </div>
      )}

      {/* Phones and tablets: where you are, what is next, and a bar whose parts open their step. */}
      <div className="lg:hidden">
        <div className="flex items-baseline justify-between gap-3 text-[13px]">
          <b aria-live="polite">الخطوة {step + 1} من {labels.length}: {labels[step]}</b>
          {step < labels.length - 1 && <span className="muted min-w-0 truncate">التالي: {labels[step + 1]}</span>}
        </div>
        <div className="flex gap-1.5" role="group" aria-label="الخطوات">
          {labels.map((label, i) => (
            <button key={i} type="button" aria-label={`الخطوة ${i + 1}: ${label}`} aria-current={i === step ? "step" : undefined} onClick={() => setStep(i)} className="flex h-8 min-w-0 flex-1 items-center">
              <span className={`h-1.5 w-full rounded-full ${i <= step ? "bg-violet-600 dark:bg-violet-400" : "bg-[var(--border)]"}`} />
            </button>
          ))}
        </div>
      </div>

      <div className={`grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)] ${showPreview ? "xl:grid-cols-[250px_minmax(0,1fr)_330px]" : ""}`}>
        <nav className="card hidden h-fit p-3 lg:sticky lg:top-20 lg:block" aria-label="الخطوات">
          <ol className="space-y-1">
            {labels.map((label, i) => (
              <li key={i}>
                <button onClick={() => setStep(i)} className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-right text-sm font-bold transition ${i === step ? "bg-violet-500/10 text-violet-700 dark:text-violet-200" : i < step ? "" : "muted hover:bg-[var(--surface-2)]"}`}>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs ${i === step ? "grad text-white shadow-md shadow-violet-500/30" : i < step ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "surface-2 muted"}`}>
                    {i < step ? <Icon name="check" size={14} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 space-y-5">
          {errors.length > 0 && (
            <Alert tone="bad">
              <ul className="list-inside list-disc">{errors.map((e, i) => <li key={i}>{e.message}{e.path ? ` (${e.path})` : ""}</li>)}</ul>
            </Alert>
          )}
          <Card title={cardTitle} action={<span className="chip max-lg:!hidden bg-violet-500/10 text-violet-700 dark:text-violet-200">الخطوة {step + 1} من {labels.length}</span>}>
            {stepBody()}
          </Card>
          {showPreview && <button type="button" className="btn btn-ghost touch-only w-full max-lg:!hidden xl:hidden" onClick={() => setPreviewOpen(true)}><Icon name="eye" size={18} />معاينة الرسالة</button>}
          <div className="hidden justify-between gap-2 lg:flex">
            <button className="btn btn-ghost" disabled={step === 0} onClick={() => setStep((st) => st - 1)}><Icon name="arrowL" size={18} className="rotate-180" />السابق</button>
            {step < labels.length - 1 && <button className="btn btn-primary" onClick={next}>التالي<Icon name="arrowL" size={18} /></button>}
          </div>
        </div>

        {showPreview && <aside className="hidden xl:sticky xl:top-20 xl:block xl:self-start">{preview}</aside>}
      </div>
      {/* In the place of the app's own bottom bar (hidden while this one is shown, see .wizard-bar). */}
      {createPortal(
        <div className="wizard-bar safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border)] bg-[var(--surface)] lg:hidden" role="group" aria-label="التنقل بين الخطوات">
          <div className="mx-auto flex max-w-2xl gap-2 px-4 py-3">
            <button type="button" className="btn btn-ghost !px-4" disabled={step === 0} onClick={() => setStep((st) => st - 1)}>السابق</button>
            {showPreview && <button type="button" className="btn btn-ghost !px-4" onClick={() => setPreviewOpen(true)}>معاينة</button>}
            {step < labels.length - 1 ? (
              <button type="button" className="btn btn-primary min-w-0 flex-1 !px-3" onClick={next}><span className="truncate">التالي: {labels[step + 1]}</span></button>
            ) : (
              <button type="button" className="btn btn-ghost min-w-0 flex-1 !px-3" onClick={tryInSimulator} disabled={saving}><Icon name="flask" size={18} /><span className="truncate">جرّب في المحاكاة</span></button>
            )}
          </div>
        </div>,
        document.body,
      )}
      <Modal open={!!offer} onClose={later} title={id ? "عندك تعديل ما حفظته" : "عندك أتمتة ما كمّلتها"}>
        {offer && (
          <div className="space-y-4">
            <p className="muted text-sm">حفظناها لك على هذا الجهاز {fmtAgo(offer.at)}.</p>
            <dl className="space-y-1.5 rounded-2xl border border-[var(--border)] p-4 text-sm">
              {offer.form.type === "comment" && !offer.form.match_all && <div><dt className="inline font-bold">كلمة التشغيل: </dt><dd className="inline">{offer.form.keywords.filter((k) => k.kind === "include").map((k) => k.keyword).join("، ") || "ما انكتبت بعد"}</dd></div>}
              {offer.form.type !== "comment" && <div><dt className="inline font-bold">النوع: </dt><dd className="inline">{AR_LABELS[offer.form.type]}</dd></div>}
              <div><dt className="inline font-bold">وقفت عند: </dt><dd className="inline">الخطوة {Math.min(offer.step + 1, draftSteps(offer, followStep))} من {draftSteps(offer, followStep)}</dd></div>
            </dl>
            <button type="button" className="btn btn-primary w-full" onClick={() => void resume()}>{id ? "كمّل التعديل" : `كمّل من الخطوة ${Math.min(offer.step + 1, draftSteps(offer, followStep))}`}</button>
            <button type="button" className="btn btn-ghost w-full" onClick={later}>أكمّلها لاحقًا</button>
            <button type="button" className="muted mx-auto block min-h-10 px-3 text-sm font-semibold underline" onClick={discard}>{id ? "تجاهل التعديل" : "امسحها وابدأ من جديد"}</button>
          </div>
        )}
      </Modal>
      <Modal open={exampleOpen} onClose={() => setExampleOpen(false)} title="اللي يشوفه الزبون">{raceMode ? <RaceExample /> : <LammaExample />}</Modal>
      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} title="معاينة الرسالة">{previewOpen && preview}</Modal>
    </div>
  );
}

export function SimResult({ sim }: { sim: any }) {
  if (!sim.ok) return <div className="mt-3"><Alert tone="warn">{sim.error}</Alert></div>;
  return (
    <div className="mt-3 space-y-2 text-sm">
      <div>
        الحدث: <b>{AR_LABELS[sim.event?.event_type] ?? sim.event?.event_type}</b> — <span className="muted">{sim.event?.status} · {sim.event?.reason}</span>
      </div>
      {sim.flows[0] && (
        <div>
          حالة المسار: <b>{AR_LABELS[sim.flows[0].state] ?? sim.flows[0].state}</b>
          {sim.flows[0].last_follow_result && <> · آخر تحقق: {AR_LABELS[sim.flows[0].last_follow_result] ?? sim.flows[0].last_follow_result}</>}
        </div>
      )}
      <ol className="space-y-2">
        {sim.jobs.filter((j: any) => j.kind !== "process_event").map((j: any) => (
          <li key={j.id} className="surface-2 rounded-lg p-2">
            <div className="muted text-xs">
              {j.kind === "send_message" ? (j.result?.channel === "private_reply" ? "رد خاص" : "رسالة خاصة") : j.kind === "public_reply" ? "رد عام" : "تحقق من المتابعة"} · {j.purpose ?? ""} · <b>{AR_LABELS[j.status] ?? j.status}</b>
              {j.last_error ? ` · ${j.last_error}` : ""}
            </div>
            {j.result?.text && <div className="whitespace-pre-wrap">{j.result.text}</div>}
            {j.result?.quick_replies?.length ? <div className="mt-1 flex gap-1">{j.result.quick_replies.map((q: any) => <span key={q.title} className="rounded-full border px-2 text-xs">{q.title}</span>)}</div> : null}
            {j.result?.follow && <div>النتيجة: {AR_LABELS[j.result.follow] ?? j.result.follow}</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}
