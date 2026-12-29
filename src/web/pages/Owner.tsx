import { MESSAGE_LINKS } from "../../shared/plans";
import { OffersTab, TopupsTab } from "./OwnerPromos";
import { PaymentsReportCard } from "./OwnerReport";
import { OUT_OF_MESSAGES_TEMPLATE, type MessageTemplate } from "../../shared/messageTemplates";
import { PlaceholderChips, TemplateBar } from "../components/MessageTemplates";
import { DiagnoseModal } from "../components/Diagnose";
import { hasPerm } from "../lib/me";
import { normText } from "../lib/text";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { DateTimeField } from "../components/DateTimeField";
import { FacebookLogo, InstagramLogo, WhatsAppLogo } from "../components/BrandLogos";
import { askConfirm, askText, showCopy } from "../components/Confirm";
import { api } from "../api";
import { API_BASE } from "../platform";
import { BANNER_SIZES, DEFAULT_TEXTS, DesktopBanner, MobileBanner, PointIcon, toCm, type BannerTexts, type Branding } from "../components/LoginBanner";
import { remixExists, remixName } from "../components/RemixIcon";
import { Icon } from "../components/Icon";
import { logoDataUrl } from "../lib/logoImage";
import { extraNote, messagesUsed, subscriptionLeft, usageBarStyle } from "../lib/messagesBar";
import { Alert, Card, Empty, Field, Modal, Spinner, Tip, Toggle, fmtDate, fmtTime, toast, useAsync } from "../components/ui";
import { CURRENCIES, EVENT_LABELS, FEATURE_HINTS, FEATURE_LABELS, LIMIT_HINTS, LIMIT_ROW_LABELS, PRICE_PERIODS, formatPrice, orderFeatures } from "../../shared/plans";
import { phoneCountry } from "../../shared/phone";

const TABS = [["customers", "العملاء"], ["health", "صحة العملاء"], ["plans", "الباقات"], ["codes", "أكواد التفعيل"], ["coupons", "الكوبونات والإحالة"], ["topups", "حزم الشحن"], ["offers", "العروض"], ["payments", "الدفع"], ["receipts", "🧾 الإيصالات"], ["branding", "صفحة الدخول"]] as const;
/** Which staff section opens each tab (the account holder sees all). */
const TAB_PERM: Record<(typeof TABS)[number][0], string> = { customers: "owner_customers", health: "owner_customers", plans: "owner_plans", codes: "owner_plans", coupons: "owner_plans", topups: "owner_plans", offers: "owner_plans", payments: "owner_payments", receipts: "owner_payments", branding: "owner_branding" };

/** A random 16-character password (the owner gives it to the customer, who can change it later). */
function generatePassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

function NewCustomer({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState(generatePassword);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ username: string; password: string } | null>(null);
  const submit = async () => {
    setBusy(true);
    try {
      await api("/api/owner/tenants", { body: { name: name.trim(), username: username.trim(), password, notes: notes.trim() || undefined } });
      setCreated({ username: username.trim(), password });
      onDone();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  if (created) {
    const text = `بيانات دخولك على شيّك:\nاسم الحساب (على الإنستقرام): ${created.username}\nكلمة المرور: ${created.password}\n${location.origin}`;
    return (
      <Modal open onClose={onClose} title="تم إنشاء العميل ✅">
        <Alert tone="warn">أرسل بيانات الدخول للعميل بنفسك عبر قناة خاصة. كلمة المرور لا تظهر مرة ثانية (تقدر تعيد تعيينها لاحقًا).</Alert>
        <pre className="surface-2 mt-3 whitespace-pre-wrap rounded-2xl p-4 text-sm" dir="auto">{text}</pre>
        <div className="mt-3 flex gap-2">
          <button className="btn btn-primary flex-1" onClick={() => navigator.clipboard?.writeText(text).then(() => toast("تم النسخ"))}><Icon name="copy" size={17} />نسخ البيانات</button>
          <button className="btn btn-ghost" onClick={onClose}>تم</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title="عميل جديد">
      <div className="space-y-3">
        <Field label="اسم حسابه على الإنستقرام (للدخول)" hint="بالإنجليزي بدون مسافات، مثل: shop_noor">
          <input className="input" dir="ltr" value={username} onChange={(e) => setUsername(e.target.value.replace(/\s/g, ""))} maxLength={64} />
        </Field>
        <Field label="اسم المستخدم (اسم العميل)"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
        <Field label="كلمة المرور المؤقتة" hint="12 حرفًا على الأقل. أنشأنا لك واحدة قوية.">
          <div className="flex gap-2">
            <input className="input" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="btn btn-ghost shrink-0" onClick={() => setPassword(generatePassword())} aria-label="توليد كلمة مرور"><Icon name="refresh" size={17} /></button>
          </div>
        </Field>
        <Field label="ملاحظات (اختياري، تظهر لك فقط)"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></Field>
        <button className="btn btn-primary w-full" disabled={busy || name.trim().length < 2 || username.trim().length < 3 || password.length < 12} onClick={submit}>
          {busy ? "جارٍ الإنشاء…" : "إنشاء العميل"}
        </button>
      </div>
    </Modal>
  );
}

/** Loose match for search: case, Arabic diacritics and alef / ya / ta-marbuta variants ignored. */

/** Where a customer is (or was last) signed in: the phone app, the site on a phone, or the site on a computer. */
const CLIENTS: Record<string, [string, string]> = {
  app: ["📲 التطبيق", "bg-violet-500/10 text-violet-700 dark:text-violet-300"],
  "web-mobile": ["🌐 موقع · جوال", "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"],
  "web-desktop": ["💻 كمبيوتر", "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"],
  web: ["🌐 الموقع", "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300"],
};
/** The released version (the server's, not this page's build number), read once. */
let releasedVersion: Promise<string | null> | null = null;
const getReleased = () => (releasedVersion ??= api<{ version: string }>("/api/app/version").then((r) => r.version ?? null).catch(() => null));

/** The customer's phone app version: green when it is the latest, amber when it needs updating. */
function AppVersionPill({ v }: { v?: string | null }) {
  const [released, setReleased] = useState<string | null>(null);
  useEffect(() => void getReleased().then(setReleased), []);
  if (!v) return null;
  const latest = !!released && v === released;
  const title = v === "old" ? "تطبيق قديم (قبل ما يصير يرسل رقم نسخته) — يحتاج تحديث" : latest ? "التطبيق على آخر نسخة" : `التطبيق على ${v}${released ? ` — آخر نسخة ${released}` : ""}`;
  return (
    <span title={title} className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-bold ${latest ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"}`}>
      📱 {latest ? <bdi dir="ltr">{v} ✓</bdi> : "قديمة"}
    </span>
  );
}

function ClientPill({ client }: { client?: string | null }) {
  const c = client ? CLIENTS[client] : null;
  return c ? <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10.5px] font-bold ${c[1]}`}>{c[0]}</span> : null;
}

/** «قبل 5 دقايق» / «قبل 3 ساعات» / «قبل يومين». */
function ago(at: number): string {
  const m = Math.max(1, Math.round((Date.now() - at) / 60_000));
  if (m < 60) return m === 1 ? "قبل دقيقة" : m === 2 ? "قبل دقيقتين" : `قبل ${m} ${m <= 10 ? "دقايق" : "دقيقة"}`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? "قبل ساعة" : h === 2 ? "قبل ساعتين" : `قبل ${h} ${h <= 10 ? "ساعات" : "ساعة"}`;
  const d = Math.round(h / 24);
  return d === 1 ? "أمس" : d === 2 ? "قبل يومين" : `قبل ${d} ${d <= 10 ? "أيام" : "يوم"}`;
}

function CustomersTab() {
  const { data: full, loading, error, reload } = useAsync(() => api<any[]>("/api/owner/tenants"), []);
  // Who is online changes by the minute: only that part refreshes (one light query), not the whole list.
  const [presence, setPresence] = useState<Record<number, { last_seen_at: number | null; last_seen_kind: string | null; online_kind: string | null; app_version: string | null }>>({});
  useEffect(() => {
    const load = () => !document.hidden && api<any[]>("/api/owner/presence").then((rows) => setPresence(Object.fromEntries(rows.map((r) => [r.id, r])))).catch(() => undefined);
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  const data = full?.map((t) => (presence[t.id] ? { ...t, ...presence[t.id] } : t));
  const { data: plans } = useAsync(() => api<any[]>("/api/owner/plans"), []);
  const [planFor, setPlanFor] = useState<any>(null);
  const [creditsFor, setCreditsFor] = useState<any>(null);
  const [messageFor, setMessageFor] = useState<any | null>(null);
  const [diagnoseFor, setDiagnoseFor] = useState<any | null>(null);
  const [adding, setAdding] = useState(false);
  // From the «خلّص رسائله» alert (?message=<id>): open that customer's message with the ready template.
  const [preset, setPreset] = useState<string | null>(null);
  useEffect(() => {
    const id = Number(new URLSearchParams(location.hash.split("?")[1] ?? "").get("message"));
    const t = id && data?.find((x) => x.id === id);
    if (!t) return;
    setPreset(OUT_OF_MESSAGES_TEMPLATE);
    setMessageFor(t);
    history.replaceState(null, "", location.hash.replace(/&?message=\d+/, ""));
  }, [data]);
  // Search by store (login) name, user name, email or Instagram handle; each card's details open on demand.
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"new" | "most" | "least">("new");
  const [only, setOnly] = useState<"all" | "free" | "dup" | "online">("all");
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const all = (data ?? []).filter((t) => !t.is_owner);
  const nq = normText(q);
  const dups = all.filter((t) => t.dup_ig);
  const online = all.filter((t) => t.online_kind);
  const shown = only === "free" ? all.filter((t) => t.plan_free) : only === "dup" ? dups : only === "online" ? online : all;
  const found = nq ? shown.filter((t) => [t.name, t.username, t.email, t.ig_username].some((v) => v && normText(String(v)).includes(nq)) || (!!t.phone && nq.replace(/\D/g, "").length >= 4 && t.phone.includes(nq.replace(/\D/g, "").replace(/^0+/, "")))) : shown;
  // Share of this cycle's messages used (plan + top-ups); unlimited or no plan sort last.
  const usage = (t: any) => {
    const limit = t.plan_id && t.messages_limit != null ? t.messages_limit + (t.messages_extra ?? 0) : null;
    return limit ? (t.messages_month ?? 0) / limit : -1;
  };
  const sorted = sort === "new" ? found : [...found].sort((a, b) => (sort === "most" ? usage(b) - usage(a) : (usage(a) < 0 ? 2 : usage(a)) - (usage(b) < 0 ? 2 : usage(b))));
  // Whoever is online right now comes first (the chosen order is kept inside each group).
  const customers = [...sorted.filter((t) => t.online_kind), ...sorted.filter((t) => !t.online_kind)];
  return (
    <div className="space-y-5">
      {adding && <NewCustomer onClose={() => setAdding(false)} onDone={reload} />}
      {creditsFor && <CreditsModal t={creditsFor} onClose={() => setCreditsFor(null)} onDone={() => { setCreditsFor(null); reload(); }} />}
      {messageFor && <MessageModal tenant={messageFor} preset={preset} onClose={() => { setMessageFor(null); setPreset(null); }} />}
      {diagnoseFor && <DiagnoseModal tenant={diagnoseFor} onClose={() => setDiagnoseFor(null)} />}
      {planFor && <SetPlan t={planFor} plans={plans ?? []} onClose={() => setPlanFor(null)} onDone={() => { setPlanFor(null); reload(); }} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="muted text-sm">{data ? `${all.length} عميل · ${all.filter((t) => t.status === "active" && t.plan_expires_at > Date.now()).length} باشتراك فعّال` : ""}</p>
          {data && (
            <button
              type="button"
              onClick={() => setOnly(only === "online" ? "all" : "online")}
              aria-pressed={only === "online"}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition ${only === "online" ? "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-[var(--border)] text-emerald-700 hover:border-emerald-400 dark:text-emerald-300"}`}
            >
              <span className={`h-2 w-2 rounded-full ${online.length ? "bg-emerald-500" : "bg-[var(--border)]"}`} />
              المتصلين الحين ({online.length}){only === "online" ? " ✕" : ""}
            </button>
          )}
        </div>
        <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={18} />عميل جديد</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 max-w-md flex-1">
          <span className="muted pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"><Icon name="search" size={18} /></span>
          <input className="input pr-10" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو حساب الإنستقرام أو رقم الجوال" aria-label="بحث في العملاء" />
        </div>
        <select className="input !w-auto" value={sort} onChange={(e) => setSort(e.target.value as any)} aria-label="الترتيب">
          <option value="new">الأحدث</option>
          <option value="most">الأكثر استهلاكًا للرسائل</option>
          <option value="least">الأقل استهلاكًا للرسائل</option>
        </select>
        <select className="input !w-auto" value={only} onChange={(e) => setOnly(e.target.value as any)} aria-label="عرض">
          <option value="all">كل العملاء</option>
          <option value="free">🎁 الباقة المجانية ({all.filter((t) => t.plan_free).length})</option>
          <option value="dup">⚠️ إنستقرام مكرر ({dups.length})</option>
          <option value="online">🟢 المتصلين الحين ({online.length})</option>
        </select>
      </div>
      {dups.length > 0 && only !== "dup" && (
        <Alert tone="warn">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>⚠️ <b>{dups.length}</b> {dups.length === 1 ? "عميل ربط" : "عملاء ربطوا"} حساب إنستقرام سبق واستخدم الباقة المجانية مع عميل ثاني — انتهت باقتهم المجانية تلقائيًا.</span>
            <button className="btn btn-ghost min-h-9 text-xs" onClick={() => setOnly("dup")}>اعرضهم</button>
          </div>
        </Alert>
      )}
      {q && data && <p className="muted text-sm">{customers.length ? `${customers.length} نتيجة` : "ما فيه عميل بهذا الاسم"}</p>}
      {loading && !data ? <Spinner /> : error ? <Alert tone="bad">{error}</Alert> : !all.length ? (
        <Empty title="لا يوجد عملاء بعد">اضغط «عميل جديد» لإنشاء أول حساب.</Empty>
      ) : (
        <div className="card divide-y divide-[var(--border)] p-0">
          {customers.map((t) => (
            <div key={t.id} className={`px-3 py-3 sm:px-4 ${t.status !== "active" ? "opacity-70" : ""}`}>
              <CustomerRow t={t} open={open.has(t.id)} onToggle={() => toggle(t.id)} onPlan={() => setPlanFor(t)} onMessages={() => (t.plan_id && t.messages_limit != null ? setCreditsFor(t) : toast("العميل ما عنده باقة بحد رسائل", "bad"))} />
              {t.dup_ig && (
                <div className="mt-3 rounded-2xl border border-amber-400/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200">
                  <b className="block">⚠️ إنستقرام مكرر</b>
                  <span className="block"><bdi dir="ltr">{t.dup_ig.username ? `@${t.dup_ig.username}` : "حسابه"}</bdi> استخدم الباقة المجانية من قبل.</span>
                  <span className="block">أول عميل استخدمها: <b><bdi>{t.dup_ig.first_tenant_id ? t.dup_ig.first_name ?? `#${t.dup_ig.first_tenant_id}` : "عميل محذوف"}</bdi></b></span>
                  <span className="block">{t.dup_ig.blocked > 0 ? `انتهت باقته المجانية تلقائيًا${t.dup_ig.blocked > 1 ? ` (${t.dup_ig.blocked} محاولات)` : ""} — يقدر يشترك بباقة مدفوعة.` : "ما يقدر يفعّل الباقة المجانية بهذا الحساب."}</span>
                </div>
              )}
              {t.ig_change_request && (
                <div className="mt-3 rounded-2xl border border-violet-400/70 bg-violet-50 px-3 py-2 text-xs text-violet-900 dark:border-violet-700/70 dark:bg-violet-950/40 dark:text-violet-200">
                  <b className="block">🔐 طلب تغيير حساب إنستقرام</b>
                  <span className="block">يبغى يربط <bdi dir="ltr">{t.ig_change_request.username ? `@${t.ig_change_request.username}` : "حساب جديد"}</bdi> بدل <bdi dir="ltr">{t.ig_bound_username ? `@${t.ig_bound_username}` : "حسابه الحالي"}</bdi> · {fmtTime(t.ig_change_request.at)}</span>
                  <div className="mt-2 flex gap-2">
                    <button className="btn btn-primary min-h-8 text-xs" onClick={() => act(() => api(`/api/owner/tenants/${t.id}/ig-change`, { body: { allow: true } }), "تمت الموافقة — يقدر يربط الحساب الجديد مرة وحدة")}>وافق</button>
                    <button className="btn btn-ghost min-h-8 text-xs" onClick={() => act(() => api(`/api/owner/tenants/${t.id}/ig-change`, { body: { allow: false } }), "تم رفض الطلب")}>ارفض</button>
                  </div>
                </div>
              )}
              {LINKS.map((l) => {
                const req = t[`${l.col}_change_request`];
                const set = (allow: boolean, msg: string) => act(() => api(`/api/owner/tenants/${t.id}/link-change`, { body: { platform: l.platform, allow } }), msg);
                if (req)
                  return (
                    <div key={l.col} className="mt-3 rounded-2xl border border-violet-400/70 bg-violet-50 px-3 py-2 text-xs text-violet-900 dark:border-violet-700/70 dark:bg-violet-950/40 dark:text-violet-200">
                      <b className="block">🔐 طلب تغيير {l.what}</b>
                      <span className="block">يبغى يربط <bdi>{req.name ?? l.other}</bdi> بدل <bdi>{t[`${l.col}_bound_name`] ?? l.current}</bdi> · {fmtTime(req.at)}</span>
                      <div className="mt-2 flex gap-2">
                        <button className="btn btn-primary min-h-8 text-xs" onClick={() => set(true, `تمت الموافقة — يقدر يغيّر ${l.what} مرة وحدة`)}>وافق</button>
                        <button className="btn btn-ghost min-h-8 text-xs" onClick={() => set(false, "تم رفض الطلب")}>ارفض</button>
                      </div>
                    </div>
                  );
                if (!t[`${l.col}_change_allowed`]) return null;
                return (
                  <div key={l.col} className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-emerald-400/60 px-3 py-2 text-xs dark:border-emerald-800/60">
                    <span>✅ مسموح له يغيّر {l.what} مرة وحدة</span>
                    <button className="btn btn-ghost min-h-8 text-xs" onClick={() => set(false, "أُلغي السماح")}>إلغاء</button>
                  </div>
                );
              })}
              {t.ig_change_allowed && !t.ig_change_request && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-emerald-400/60 px-3 py-2 text-xs dark:border-emerald-800/60">
                  <span>✅ مسموح له يغيّر حساب إنستقرام مرة وحدة</span>
                  <button className="btn btn-ghost min-h-8 text-xs" onClick={() => act(() => api(`/api/owner/tenants/${t.id}/ig-change`, { body: { allow: false } }), "أُلغي السماح")}>إلغاء</button>
                </div>
              )}
              {open.has(t.id) && (<>
              <div className="mt-3 space-y-0.5 text-xs">
                <span className="muted block">اسم المستخدم: <b className="text-[var(--text)]">{t.name}</b> · الدخول: <b className="text-[var(--text)]" dir="ltr">{t.username ?? "—"}</b></span>
                {!t.is_owner && <span className="muted block">الجوال: {t.phone ? <><b className="text-[var(--text)]" dir="ltr">{phoneCountry(t.phone)?.flag ?? ""} {t.phone}</b> <a className="text-emerald-700 underline dark:text-emerald-300" href={`https://wa.me/${t.phone.slice(1)}`} target="_blank" rel="noopener noreferrer">واتساب</a></> : <span className="text-amber-700 dark:text-amber-400">لم يضفه بعد</span>}</span>}
                {!t.is_owner && <span className="muted block">الإيميل: {t.email ? <><b className="text-[var(--text)]" dir="ltr">{t.email}</b> {t.email_verified_at ? <span className="text-emerald-700 dark:text-emerald-400">✓ مؤكَّد</span> : <span className="text-amber-700 dark:text-amber-400">(غير مؤكَّد)</span>}</> : "—"}</span>}
                {!t.is_owner && !!t.totp_enabled_at && (
                  <span className="muted flex flex-wrap items-center gap-2">
                    🔐 التحقق بخطوتين: <b className="text-emerald-700 dark:text-emerald-400">مفعّل</b>
                    <button
                      type="button"
                      className="font-semibold text-red-600 underline"
                      onClick={async () => {
                        if (!(await askConfirm({ title: `إيقاف التحقق بخطوتين لـ «${t.name}»؟`, message: "استخدمه بس إذا العميل ضيّع جواله ورموز الاسترداد، وتأكدت إنه صاحب الحساب فعلًا. بعدها يدخل بكلمة المرور وحدها ويقدر يفعّله من جديد.", confirmLabel: "إيقاف", danger: true }))) return;
                        act(() => api(`/api/owner/tenants/${t.id}/totp-reset`, { body: {} }), "تم إيقاف التحقق بخطوتين");
                      }}
                    >
                      إيقاف (فقد جواله)
                    </button>
                  </span>
                )}
                <PlatformLines t={t} />
              </div>

              {t.notes && <p className="muted mt-2 text-xs">📝 {t.notes}</p>}
              <p className="muted mt-2 text-[11px]">أُنشئ {fmtTime(t.created_at)} · آخر دخول {t.last_seen_at ? fmtTime(t.last_seen_at) : "لم يدخل بعد"}</p>
              {t.ig_username && (
                <div className="mt-2 rounded-2xl border border-amber-300/60 px-3 dark:border-amber-800/60">
                  <Toggle
                    checked={!!t.follow_gate_allowed}
                    onChange={async (v) => {
                      if (v && !(await askConfirm({ title: "السماح بشرط المتابعة الإلزامي؟", message: "معيار Meta للسبام يمنعه، وهو مخصص لحساباتك أنت فقط.", confirmLabel: "أفهم المخاطرة — اسمح", danger: true }))) return;
                      act(() => api(`/api/owner/tenants/${t.id}/follow-gate`, { body: { allowed: v } }), v ? "سُمح بالشرط" : "أُوقف الشرط");
                    }}
                    label="شرط المتابعة الإلزامي"
                    description="لحساباتك فقط — لا تفعّله لحسابات العملاء"
                  />
                </div>
              )}
              {!t.is_owner && (
                <div className="mt-2 rounded-2xl border border-blue-300/60 px-3 dark:border-blue-800/60">
                  <Toggle
                    checked={!!t.facebook_extras_access}
                    onChange={async (v) => {
                      if (v && !(await askConfirm({ title: `«${t.name}» حساب مراجعة Meta؟`, message: "يشوف نشر فيسبوك وإحصائياته، وواتساب (مع الربط اليدوي)، والرد اليدوي لين 7 أيام، وربط فيسبوك عنده يطلب الصلاحيات الجديدة. يحتاج الباقة الاحترافية. افتحه لحساب المراجعة فقط، لأن ربط أي عميل ثاني ممكن يفشل قبل موافقة Meta.", confirmLabel: "افتح له" }))) return;
                      act(() => api(`/api/owner/tenants/${t.id}/facebook-extras`, { body: { allowed: v } }), v ? "صار حساب مراجعة Meta" : "رجع حساب عادي");
                    }}
                    label="حساب مراجعة Meta"
                    description="يفتح له نشر فيسبوك وإحصائياته وواتساب والرد لين 7 أيام قبل الموافقة"
                  />
                </div>
              )}
              {!t.is_owner && (
                <div className="mt-2 rounded-2xl border border-emerald-300/60 px-3 dark:border-emerald-800/60">
                  <Toggle
                    checked={!!t.whatsapp_access}
                    onChange={async (v) => {
                      if (v && !(await askConfirm({ title: `فتح واتساب لـ «${t.name}»؟`, message: "يشوف ربط واتساب وأتمتة واتساب قبل باقي العملاء — مناسب لحساب مراجعة Meta. يحتاج الباقة الاحترافية.", confirmLabel: "افتح له" }))) return;
                      act(() => api(`/api/owner/tenants/${t.id}/whatsapp`, { body: { allowed: v } }), v ? "فُتح واتساب لهذا العميل" : "قُفل واتساب عن هذا العميل");
                    }}
                    label="فتح واتساب لهذا العميل"
                    description="قبل فتحه للكل — مثلًا حساب مراجعة Meta"
                  />
                </div>
              )}
              {!t.is_owner && (
                <div className="mt-2 rounded-2xl border border-violet-300/60 px-3 dark:border-violet-800/60">
                  <Toggle
                    checked={!!t.ai_access}
                    onChange={async (v) => {
                      if (v && !(await askConfirm({ title: `فتح «الردود الذكية» لـ «${t.name}»؟`, message: "Claude يكتب الرد العام على تعليقات عملائه باللهجة السعودية. كل رد له تكلفة على حساب Anthropic حقك (بحد أقصى 1000 رد باليوم لكل عميل).", confirmLabel: "افتح له" }))) return;
                      act(() => api(`/api/owner/tenants/${t.id}/ai`, { body: { allowed: v } }), v ? "فُتحت الردود الذكية لهذا العميل" : "قُفلت الردود الذكية عن هذا العميل");
                    }}
                    label="🤖 الردود الذكية (Claude)"
                    description="يقدر يشغّلها من الإعدادات ويكتب وصف نشاطه"
                  />
                </div>
              )}
              {!t.is_owner && <ManualPaySelect t={t} onSaved={reload} />}
              {t.app_version && <p className="muted mt-2 flex items-center gap-1.5 text-[11px]">التطبيق: <AppVersionPill v={t.app_version} /></p>}
              {t.ig_bound_username && !t.ig_change_allowed && !t.ig_change_request && (
                <p className="muted mt-2 text-[11px]">🔐 الاشتراك مقفل على <bdi dir="ltr">@{t.ig_bound_username}</bdi> — <button type="button" className="font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => act(() => api(`/api/owner/tenants/${t.id}/ig-change`, { body: { allow: true } }), "مسموح له يغيّر الحساب مرة وحدة")}>اسمح بتغيير الحساب</button></p>
              )}
              {LINKS.map((l) => t[`${l.col}_bound_id`] && !t[`${l.col}_change_allowed`] && !t[`${l.col}_change_request`] && (
                <p key={l.col} className="muted mt-2 text-[11px]">🔐 {l.what}: مقفل على <bdi>{t[`${l.col}_bound_name`] ?? l.current}</bdi> — <button type="button" className="font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => act(() => api(`/api/owner/tenants/${t.id}/link-change`, { body: { platform: l.platform, allow: true } }), `مسموح له يغيّر ${l.what} مرة وحدة`)}>اسمح بالتغيير</button></p>
              ))}
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn btn-ghost min-h-9 text-xs" onClick={() => setPlanFor(t)}><Icon name="zap" size={15} />الباقة</button>
                {!t.is_owner && <button className="btn btn-ghost min-h-9 text-xs" onClick={() => setMessageFor(t)}><Icon name="send" size={15} />رسالة</button>}
                {!t.is_owner && <button className="btn btn-ghost min-h-9 text-xs" onClick={() => setDiagnoseFor(t)}>🩺 تشخيص</button>}
                <button
                  className="btn btn-ghost min-h-9 text-xs"
                  onClick={async () => {
                    const pw = generatePassword();
                    if (!(await askConfirm({ title: `كلمة مرور جديدة لـ «${t.name}»؟`, message: "يُسجَّل خروجه من كل الأجهزة، وتعطيه كلمة المرور الجديدة بنفسك.", confirmLabel: "تعيين كلمة مرور جديدة" }))) return;
                    act(() => api(`/api/owner/tenants/${t.id}/password`, { body: { password: pw } }).then(() => showCopy({ title: "كلمة المرور الجديدة", message: "انسخها وأرسلها للعميل. ما راح تظهر مرة ثانية.", text: pw })), "تم تعيين كلمة مرور جديدة");
                  }}
                >
                  <Icon name="lock" size={15} />كلمة مرور جديدة
                </button>
                {t.status === "active" ? (
                  <button className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={async () => (await askConfirm({ title: `إيقاف «${t.name}»؟`, message: "يُسجَّل خروجه وتتوقف ردوده التلقائية. بياناته تبقى، وتقدر تفعّله لاحقًا.", confirmLabel: "إيقاف العميل", danger: true })) && act(() => api(`/api/owner/tenants/${t.id}/status`, { body: { status: "suspended" } }), "تم إيقاف العميل")}>
                    إيقاف
                  </button>
                ) : (
                  <button className="btn btn-ghost min-h-9 text-xs" onClick={() => act(() => api(`/api/owner/tenants/${t.id}/status`, { body: { status: "active" } }), "تم تفعيل العميل")}>
                    تفعيل
                  </button>
                )}
                <button
                  className="btn btn-ghost min-h-9 text-xs text-red-600"
                  onClick={async () => {
                    const typed = await askText({ title: `حذف «${t.name}» نهائيًا؟`, message: "تنحذف كل بياناته: الأتمتة والرسائل والسحوبات والسجلات. ما يمكن التراجع.", label: "للتأكيد اكتب اسم العميل كما هو", expect: t.name, confirmLabel: "حذف العميل نهائيًا", danger: true });
                    if (typed === null) return;
                    act(() => api(`/api/owner/tenants/${t.id}`, { method: "DELETE", body: { confirm: typed } }), "تم حذف العميل");
                  }}
                >
                  <Icon name="x" size={15} />حذف
                </button>
              </div>
              </>)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const initial = (name: string) => (name || "?").trim().slice(0, 1);
const AVATAR_GRADS = ["from-violet-600 via-pink-600 to-orange-500", "from-sky-500 to-indigo-600", "from-emerald-500 to-teal-600", "from-amber-500 to-rose-500"];

/** Each platform with its logo (coloured when connected); Instagram always, Facebook / WhatsApp when open or connected. */
function PlatformLogos({ t }: { t: any }) {
  const ig = t.ig_status === "active";
  const fb = !!t.fb_page_name && t.fb_status === "subscribed";
  const wa = !!t.wa_phone && t.wa_status === "subscribed";
  const label = ig && t.ig_username ? `@${t.ig_username}` : fb ? t.fb_page_name : wa ? t.wa_phone : "لم يربط";
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <span className={ig ? "" : "opacity-35 grayscale"} title={ig ? "إنستقرام متصل" : "إنستقرام غير مربوط"}><InstagramLogo size={18} /></span>
      {(t.fb_page_name || t.facebook_access) && <span className={fb ? "" : "opacity-35 grayscale"} title={fb ? `فيسبوك: ${t.fb_page_name}` : "فيسبوك غير مربوط"}><FacebookLogo size={18} /></span>}
      {(t.wa_phone || t.whatsapp_access) && <span className={wa ? "" : "opacity-35 grayscale"} title={wa ? `واتساب: ${t.wa_phone}` : "واتساب غير مربوط"}><WhatsAppLogo size={18} /></span>}
      <span className={`truncate text-xs ${ig || fb || wa ? "" : "muted"}`} dir="auto">{label}</span>
    </div>
  );
}
/** What a customer is locked to besides Instagram (each has its own one-time pass). */
const LINKS = [
  { platform: "facebook", col: "fb", what: "صفحة فيسبوك", other: "صفحة ثانية", current: "صفحته الحالية" },
  { platform: "whatsapp", col: "wa", what: "رقم واتساب", other: "رقم ثاني", current: "رقمه الحالي" },
] as const;
function PlatformLines({ t }: { t: any }) {
  return (
    <span className="muted block">
      إنستقرام: <b className="text-[var(--text)]" dir="ltr">{t.ig_username ? `@${t.ig_username}` : "—"}</b>
      {(t.fb_page_name || t.facebook_access) && <> · فيسبوك: <b className="text-[var(--text)]">{t.fb_page_name ?? "—"}</b></>}
      {(t.wa_phone || t.whatsapp_access) && <> · واتساب: <b className="text-[var(--text)]" dir="ltr">{t.wa_phone ?? "—"}</b></>}
    </span>
  );
}

/** One customer as a compact row: who, platforms, automations, engagement, the plan (days and messages left), status. */
function CustomerRow({ t, open, onToggle, onPlan, onMessages }: { t: any; open: boolean; onToggle: () => void; onPlan: () => void; onMessages: () => void }) {
  const sub = subscriptionLeft(t.plan_expires_at ?? null);
  const limit: number | null = t.plan_id ? (t.messages_limit == null ? null : t.messages_limit + (t.messages_extra ?? 0)) : 0;
  const used = t.messages_month ?? 0;
  const left = limit === null ? null : Math.max(0, limit - used);
  const leftPct = limit ? Math.max(0, Math.min(100, (left! / limit) * 100)) : 0;
  const leftTone = limit === null ? "text-emerald-700 dark:text-emerald-400" : leftPct < 10 ? "text-red-600 dark:text-red-400" : leftPct < 25 ? "text-amber-700 dark:text-amber-400" : "";
  const soon = sub.active && sub.daysLeft <= 7;
  const chip = t.status !== "active" ? ["موقوف", "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"] : !sub.active && t.plan_expires_at ? ["منتهي", "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"] : soon ? ["ينتهي قريبًا", "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"] : ["نشط", "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"];
  return (
    <div className="grid items-center gap-x-4 gap-y-3 [grid-template-columns:minmax(0,1fr)_auto] lg:[grid-template-columns:minmax(0,2.2fr)_minmax(0,1.4fr)_5rem_5rem_minmax(0,1.8fr)_auto]">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className={`grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-base font-extrabold text-white ${AVATAR_GRADS[t.id % AVATAR_GRADS.length]}`}>{initial(t.name)}</span>
        <div className="min-w-0">
          <b className="font-display block truncate">{t.name}</b>
          <div className="flex min-w-0 items-center gap-1.5 text-[11.5px]">
            <span className="muted truncate" dir="ltr">{t.username ?? ""}</span>
            <span className="muted">·</span>
            {t.online_kind ? (
              <span className="flex shrink-0 items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-300">
                <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
                متصل الآن <ClientPill client={t.online_kind} />
              </span>
            ) : t.last_seen_at ? (
              <span className="muted flex shrink-0 items-center gap-1">آخر ظهور {ago(t.last_seen_at)} <ClientPill client={t.last_seen_kind} /></span>
            ) : (
              <span className="muted shrink-0">لم يدخل بعد</span>
            )}
          </div>
        </div>
      </div>
      <div className="flex items-center gap-1.5 justify-self-end lg:order-last">
        <span className={`chip ${chip[1]}`}>{chip[0]}</span>
        <button type="button" className="btn btn-ghost min-h-9 px-2.5" aria-expanded={open} aria-label={`تفاصيل ${t.name}`} onClick={onToggle}><Icon name="chev" size={16} className={`transition ${open ? "rotate-180" : ""}`} /></button>
      </div>
      <div className="col-span-2 lg:col-span-1"><PlatformLogos t={t} /></div>
      <div className="text-center"><b className="font-display block">{t.active_campaigns}/{t.campaigns}</b><span className="muted text-[11px]">أتمتة نشطة</span></div>
      <div className="text-center"><b className="font-display block">{(t.flows_30d ?? 0).toLocaleString("en-US")}</b><span className="muted text-[11px]">تفاعل</span></div>
      <div className="col-span-2 min-w-0 lg:col-span-1">
        <button type="button" onClick={onPlan} className="block w-full text-right" title="تعديل الاشتراك">
          <div className="flex items-center justify-between gap-2 text-xs"><b>{t.plan_name ?? "بدون باقة"}</b><span className={`font-bold ${sub.tone}`}>{sub.label}</span></div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--border)]"><div className="h-full rounded-full" style={sub.style} /></div>
        </button>
        <button type="button" onClick={onMessages} className="mt-1.5 block w-full text-right" title="زيادة أو إنقاص رسائل الدورة">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="muted">متبقي <b className={leftTone || "text-[var(--text)]"}>{left === null ? "غير محدود" : left.toLocaleString("en-US")}</b>{left === null ? "" : " رسالة"}</span>
            {limit !== null && limit > 0 && <span className="muted">من {limit.toLocaleString("en-US")}</span>}
          </div>
        </button>
      </div>
    </div>
  );
}

const DAY = 86_400_000;

/** The customer's subscription: a bar that fills as the end nears (green → orange → red), with the plan and monthly usage. */
function SubscriptionBar({ t, onEdit, onMessages }: { t: any; onEdit: () => void; onMessages: () => void }) {
  const exp: number | null = t.plan_expires_at ?? null;
  const sub = subscriptionLeft(exp);
  const { active, pct } = sub;
  return (
    <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-3 transition hover:border-violet-400">
    <button type="button" onClick={onEdit} className="block w-full text-right" title="تعديل الاشتراك">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-display text-sm font-extrabold">{t.plan_name ?? "بدون باقة"}</span>
        <span className={`font-bold ${sub.tone}`}>{sub.label}</span>
      </div>
      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--border)]" role="progressbar" aria-label="المدة المنقضية من الاشتراك" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full transition-all" style={sub.style} />
      </div>
      <div className="muted mt-1.5 text-[11px]">{exp ? `${active ? "ينتهي" : "انتهى"} ${fmtDate(exp)}` : "اضغط لتعيين باقة"}</div>
    </button>
      <button type="button" className="-mx-1 block w-[calc(100%+0.5rem)] rounded-lg px-1 pb-1 text-right hover:bg-[var(--surface)]" title="زيادة أو إنقاص رسائل الدورة" onClick={onMessages}>
        <MessagesMeter used={t.messages_month ?? 0} limit={t.plan_id ? (t.messages_limit === null || t.messages_limit === undefined ? null : t.messages_limit + (t.messages_extra ?? 0)) : 0} extra={t.messages_extra ?? 0} />
      </button>
    </div>
  );
}

/** Add messages to (or take them off) a customer's current cycle. */
function CreditsModal({ t, onClose, onDone }: { t: any; onClose: () => void; onDone: () => void }) {
  const plan = t.messages_limit ?? 0;
  const extra = t.messages_extra ?? 0;
  const [mode, setMode] = useState<"add" | "remove">("add");
  const [count, setCount] = useState(1000);
  const [busy, setBusy] = useState(false);
  const total = plan + extra;
  const after = Math.max(0, total + (mode === "add" ? count : -count));
  const save = async () => {
    setBusy(true);
    try {
      await api(`/api/owner/tenants/${t.id}/credits`, { body: { messages: mode === "add" ? count : -count } });
      toast(mode === "add" ? "انضافت الرسائل ووصله إشعار" : "انقصت الرسائل");
      onDone();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`رسائل «${t.name}» لهذي الدورة`} center>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          <div className="surface-2 rounded-xl p-2"><div className="muted text-xs">الباقة</div><b>{plan.toLocaleString("en-US")}</b></div>
          <div className="surface-2 rounded-xl p-2"><div className="muted text-xs">إضافي</div><b>{extra.toLocaleString("en-US")}</b></div>
          <div className="surface-2 rounded-xl p-2"><div className="muted text-xs">استخدم</div><b>{(t.messages_month ?? 0).toLocaleString("en-US")}</b></div>
        </div>
        <div className="seg" role="tablist">
          <button type="button" className={mode === "add" ? "on" : ""} onClick={() => setMode("add")}>➕ زيادة</button>
          <button type="button" className={mode === "remove" ? "on" : ""} onClick={() => setMode("remove")}>➖ إنقاص</button>
        </div>
        <Field label="عدد الرسائل"><input className="input" type="number" min={1} value={count} onChange={(e) => setCount(Math.max(1, +e.target.value || 1))} /></Field>
        <p className="text-sm">الرصيد بعد التعديل: <b>{after.toLocaleString("en-US")}</b> رسالة لهذي الدورة {mode === "add" ? "· يوصله إشعار بالإضافة" : "· بدون إشعار"}</p>
        <div className="flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={onClose}>إلغاء</button>
          <button className="btn btn-primary" disabled={busy || count < 1 || (mode === "remove" && count > total)} onClick={save}>{busy ? "…" : "حفظ"}</button>
        </div>
      </div>
    </Modal>
  );
}

/** This month's messages against the plan's limit (null = unlimited). */
function MessagesMeter({ used, limit, extra = 0 }: { used: number; limit: number | null; extra?: number }) {
  const left = messagesUsed(used, limit, limit === null ? null : limit - extra);
  const note = extraNote(extra);
  return (
    <div className="mt-2.5">
      <div className="flex items-baseline justify-between gap-2 text-[11px]">
        <span className="font-semibold">الرسائل</span>
        <span className="muted text-left" dir="rtl">
          <span dir="ltr">{used.toLocaleString("en-US")} / {limit === null ? "∞" : limit.toLocaleString("en-US")}</span>
          {note && <span className={`block text-[10px] ${extra > 0 ? "text-orange-600 dark:text-orange-400" : "text-red-600 dark:text-red-400"}`}>({note})</span>}
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--border)]" role="progressbar" aria-label="الرسائل المستخدمة" aria-valuenow={Math.round(left.pct)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full transition-all" style={left.style} />
      </div>
    </div>
  );
}

function SetPlan({ t, plans, onClose, onDone }: { t: any; plans: any[]; onClose: () => void; onDone: () => void }) {
  const now = Date.now();
  const active = !!t.plan_expires_at && t.plan_expires_at > now;
  const [planId, setPlanId] = useState<string>(t.plan_id ?? plans[0]?.id ?? "");
  const [days, setDays] = useState(30);
  const [date, setDate] = useState(() => new Date(active ? t.plan_expires_at : now + 30 * DAY).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const save = async (body: Record<string, unknown>, msg: string) => {
    setBusy(true);
    try {
      await api(`/api/owner/tenants/${t.id}/plan`, { body });
      toast(msg);
      onDone();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const preview = (d: number) => fmtDate((active ? t.plan_expires_at : now) + d * DAY);
  return (
    <Modal open onClose={onClose} title={`اشتراك «${t.name}»`}>
      <div className="space-y-4">
        <div className="rounded-2xl bg-[var(--surface-2)] p-3 text-sm">
          {t.plan_expires_at ? (
            <>الباقة الحالية: <b>{t.plan_name ?? "—"}</b> · {active ? `ينتهي ${fmtDate(t.plan_expires_at)} (باقي ${Math.ceil((t.plan_expires_at - now) / DAY)} يوم)` : "منتهي"}</>
          ) : (
            "لا يوجد اشتراك بعد"
          )}
        </div>
        <Field label="الباقة">
          <select className="input" value={planId} onChange={(e) => setPlanId(e.target.value)}>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        {t.plan_expires_at && planId !== t.plan_id && (
          <button className="btn btn-ghost w-full" disabled={busy || !planId} onClick={() => save({ plan_id: planId }, "تم تغيير الباقة")}>تغيير الباقة فقط (نفس تاريخ الانتهاء)</button>
        )}
        <Field label={active ? "إضافة أيام (بعد تاريخ الانتهاء الحالي)" : "مدة الاشتراك (تبدأ من اليوم)"}>
          <div className="flex flex-wrap gap-2">
            {[7, 30, 90, 180, 365].map((d) => (
              <button key={d} type="button" className={`rounded-xl border px-3 py-2 text-sm font-bold ${days === d ? "border-violet-500 bg-violet-500/10" : "border-[var(--border)]"}`} onClick={() => setDays(d)}>+{d}</button>
            ))}
            <input className="input !w-24" type="number" min={1} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="عدد الأيام" />
          </div>
        </Field>
        <button className="btn btn-primary w-full" disabled={busy || !planId || days < 1} onClick={() => save({ plan_id: planId, days }, `تمت إضافة ${days} يوم`)}>
          {active ? `إضافة ${days} يوم — ينتهي ${preview(days)}` : `تفعيل ${days} يوم — ينتهي ${preview(days)}`}
        </button>
        {active && (
          <div className="flex flex-wrap gap-2">
            {[1, 7, 30].map((d) => (
              <button key={d} className="btn btn-ghost min-h-9 flex-1 text-xs" disabled={busy} onClick={async () => (await askConfirm({ title: `خصم ${d} يوم من اشتراك «${t.name}»؟`, confirmLabel: `خصم ${d} يوم` })) && save({ plan_id: t.plan_id ?? planId, days: -d }, `تم خصم ${d} يوم`)}>−{d} يوم</button>
            ))}
          </div>
        )}
        <Field label="أو حدّد تاريخ انتهاء بالضبط">
          <div className="space-y-2">
            <DateTimeField dateOnly clearable={false} label="تاريخ انتهاء الاشتراك" value={date} onChange={setDate} />
            <button className="btn btn-ghost w-full" disabled={busy || !planId || !date} onClick={() => save({ plan_id: planId, expires_at: new Date(`${date}T23:59:59`).getTime() }, "تم تحديد تاريخ الانتهاء")}>حفظ التاريخ</button>
          </div>
        </Field>
        {active && <button className="btn btn-ghost w-full text-red-600" disabled={busy} onClick={async () => (await askConfirm({ title: "إنهاء اشتراك العميل الآن؟", message: "تتوقف ردوده التلقائية فورًا.", confirmLabel: "إنهاء الاشتراك", danger: true })) && save({ plan_id: t.plan_id, expires_at: Date.now() }, "تم إنهاء الاشتراك")}>إنهاء الاشتراك الآن</button>}
      </div>
    </Modal>
  );
}

/**
 * Fixed activation codes: a name the owner picks (e.g. RAMADAN), given to many people. The customer types it in
 * the «كود الخصم» box and taps «فعّل الحين» on a plan it covers — the plan activates at once, no payment.
 */
/** A hard-to-guess name for a one-person code, e.g. K7QM-2XPA (not the XXXX-XXXX-XXXX shape of the old codes). */
const randomName = () => {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = crypto.getRandomValues(new Uint8Array(8));
  const s = Array.from(b, (x) => A[x % A.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4)}`;
};

function FixedCodesCard() {
  const { data, reload } = useAsync(() => api<any[]>("/api/owner/fixed-codes"), []);
  const { data: plans } = useAsync(() => api<any[]>("/api/owner/plans"), []);
  const [code, setCode] = useState("");
  const [planIds, setPlanIds] = useState<string[]>([]);
  const [days, setDays] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [openUses, setOpenUses] = useState<number | null>(null);
  const paid = (plans ?? []).filter((p) => !p.free && p.active);
  const planName = (id: string) => plans?.find((p) => p.id === id)?.name ?? id;
  const create = async () => {
    setBusy(true);
    try {
      await api("/api/owner/fixed-codes", {
        body: {
          code,
          plan_ids: planIds,
          days: days ? Number(days) : null,
          max_uses: maxUses ? Number(maxUses) : null,
          expires_at: until ? new Date(`${until}T23:59:59`).getTime() : null,
          note: note.trim() || null,
        },
      });
      toast("تم إنشاء الكود ✅");
      setCode(""); setPlanIds([]); setDays(""); setMaxUses(""); setUntil(""); setNote("");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="🎟️ كود تفعيل (بدون دفع)">
      <p className="muted mb-4 text-xs leading-relaxed">كود باسم تختاره (مثل <b dir="ltr">RAMADAN</b>) لأكثر من شخص، أو كود عشوائي لشخص واحد (مثلًا اللي حوّل لك بنكي). العميل يكتبه في خانة «كود الخصم» في «اشتراكي»، ويضغط «فعّل الحين» على الباقة — تتفعّل فورًا بدون دفع ولا بطاقة. كل عميل يستخدمه مرة وحدة، ولو عنده اشتراك شغّال تنضاف المدة عليه.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="الكود" hint={<button type="button" className="font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => setCode(randomName())}>🎲 اسم عشوائي (صعب ينخمّن)</button>}>
          <input className="input" dir="ltr" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} maxLength={30} placeholder="RAMADAN" />
        </Field>
        <Field label="المدة (أيام)" hint="فاضي = مدة الباقة العادية"><input className="input" type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} placeholder="مدة الباقة" /></Field>
        <Field label="عدد مرات الاستخدام" hint={<span>فاضي = بدون حد · <button type="button" className="font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => setMaxUses("1")}>👤 لشخص واحد</button></span>}><input className="input" type="number" min={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="بدون حد" /></Field>
        <Field label="ينتهي في (اختياري)"><input className="input" type="date" dir="ltr" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
      </div>
      <Field label="الباقات اللي يفعّلها">
        <div className="flex flex-wrap gap-2">
          {paid.map((p) => {
            const on = planIds.includes(p.id);
            return (
              <button key={p.id} type="button" onClick={() => setPlanIds(on ? planIds.filter((x) => x !== p.id) : [...planIds, p.id])} className={`rounded-full border px-3 py-1 text-xs font-bold ${on ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-200" : "border-[var(--border)] muted"}`}>
                {on ? "✓ " : ""}{p.name}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label="ملاحظة (اختياري)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="مثلًا: للعملاء اللي ما عندهم بطاقة" /></Field>
      <button className="btn btn-primary mt-1 w-full sm:w-auto" disabled={busy || code.length < 3 || !planIds.length} onClick={create}>{busy ? "…" : "إنشاء الكود"}</button>
      {data && data.length > 0 && (
        <ul className="mt-5 space-y-2">
          {data.map((c) => {
            const ended = !!c.expires_at && c.expires_at < Date.now();
            const usedUp = c.max_uses !== null && c.uses >= c.max_uses;
            return (
              <li key={c.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono rounded-lg bg-[var(--surface)] px-2 py-0.5 text-xs font-bold ring-1 ring-[var(--border)]" dir="ltr">{c.code}</span>
                  <span className="chip bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">تفعيل مباشر</span>
                  <span className="chip bg-violet-500/10 text-violet-700 dark:text-violet-200">{c.plan_ids.map(planName).join(" · ")} · {c.days ? `${c.days} يوم` : "مدة الباقة"}</span>
                  <span className="chip">{c.uses}{c.max_uses !== null ? ` / ${c.max_uses}` : ""} استخدام</span>
                  {(!c.active || ended || usedUp) && <span className="chip bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300">{!c.active ? "موقوف" : ended ? "منتهي" : "خلص العدد"}</span>}
                  <span className="mr-auto flex gap-1">
                    <button className="btn btn-ghost min-h-8 px-2 text-xs" onClick={() => api(`/api/owner/fixed-codes/${c.id}`, { method: "PUT", body: { active: !c.active } }).then(() => { toast(c.active ? "أُوقف" : "شُغّل"); reload(); }, (e) => toast(e.message, "bad"))}>{c.active ? "إيقاف" : "تشغيل"}</button>
                    <button className="btn btn-ghost min-h-8 px-2 text-xs text-red-600" onClick={async () => (await askConfirm({ title: "حذف الكود؟", message: "اشتراكات اللي فعّلوه تبقى كما هي.", confirmLabel: "حذف", danger: true })) && api(`/api/owner/fixed-codes/${c.id}`, { method: "DELETE" }).then(() => { toast("حُذف"); reload(); }, (e) => toast(e.message, "bad"))}><Icon name="x" size={14} />حذف</button>
                  </span>
                </div>
                <div className="muted mt-1 text-xs">
                  {c.expires_at ? `ينتهي ${fmtTime(c.expires_at)} · ` : ""}{c.note ? `📝 ${c.note} · ` : ""}أُنشئ {fmtTime(c.created_at)}
                  {c.used_by.length > 0 && (
                    <button type="button" className="mr-2 font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => setOpenUses(openUses === c.id ? null : c.id)}>مين استخدمه ({c.used_by.length})</button>
                  )}
                </div>
                {openUses === c.id && (
                  <ul className="mt-2 space-y-1 text-xs">
                    {c.used_by.map((u: any) => <li key={u.tenant_id}>• <b>{u.name ?? `#${u.tenant_id}`}</b> — {planName(u.plan_id)} · {fmtTime(u.used_at)}</li>)}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function CodesTab() {
  const { data, reload } = useAsync(() => api<any[]>("/api/owner/codes"), []);
  const { data: plans } = useAsync(() => api<any[]>("/api/owner/plans"), []);
  const planName = (id: string) => plans?.find((p) => p.id === id)?.name ?? id;
  // Nothing new is generated here any more (the card above does it); old codes stay listed until none are left.
  if (data && !data.length) return null;
  return (
    <div>
      <Card title="أكواد قديمة (لشخص واحد)" action={data && <span className="muted text-xs">{data.length} كود · {data.filter((c) => c.used_at).length} مستخدم</span>}>
        <p className="muted mb-3 text-xs leading-relaxed">ℹ️ حذف كود <b>مستخدم</b> يشيله من القائمة فقط — اشتراك العميل اللي فعّله يبقى كما هو بنفس مدته. أما حذف أو إلغاء كود <b>غير مستخدم</b> فيمنع أي أحد من استخدامه.</p>
        {!data ? <Spinner /> : !data.length ? <Empty title="لا توجد أكواد بعد" /> : (
          <ul className="space-y-2">
            {data.map((c) => {
              const state = c.used_at ? "used" : c.revoked_at ? "revoked" : "open";
              return (
                <li key={c.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono rounded-lg bg-[var(--surface)] px-2 py-0.5 text-xs font-bold ring-1 ring-[var(--border)]" dir="ltr">••••-••••-{c.hint}</span>
                    <span className="chip bg-violet-500/10 text-violet-700 dark:text-violet-200">{c.plan_name ?? planName(c.plan_id)} · {c.days} يوم</span>
                    <span className={`chip ${state === "used" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : state === "revoked" ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"}`}>
                      {state === "used" ? "مستخدم" : state === "revoked" ? "ملغى" : "غير مستخدم"}
                    </span>
                    <span className="mr-auto flex gap-1">
                      {state === "open" && (
                        <button className="btn btn-ghost min-h-8 px-2 text-xs" onClick={async () => (await askConfirm({ title: "إلغاء هذا الكود؟", message: "ما يقدر أحد يستخدمه بعد الإلغاء.", confirmLabel: "إلغاء الكود", danger: true })) && api(`/api/owner/codes/${c.id}/revoke`, { body: {} }).then(() => { toast("أُلغي"); reload(); }, (e) => toast(e.message, "bad"))}>إلغاء</button>
                      )}
                      <button className="btn btn-ghost min-h-8 px-2 text-xs text-red-600" aria-label="حذف الكود" onClick={async () => (await askConfirm({ title: state === "used" ? "حذف الكود من القائمة؟" : "حذف الكود نهائيًا؟", message: state === "used" ? "اشتراك العميل يبقى كما هو." : undefined, confirmLabel: "حذف الكود", danger: true })) && api(`/api/owner/codes/${c.id}`, { method: "DELETE" }).then(() => { toast("حُذف"); reload(); }, (e) => toast(e.message, "bad"))}>
                        <Icon name="x" size={14} />حذف
                      </button>
                    </span>
                  </div>
                  <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                    <div className="flex gap-1.5"><dt className="muted">أُنشئ:</dt><dd>{fmtTime(c.created_at)}</dd></div>
                    {c.note && <div className="flex gap-1.5"><dt className="muted">ملاحظة:</dt><dd>{c.note}</dd></div>}
                    {state === "used" && (
                      <>
                        <div className="flex flex-wrap gap-x-1.5"><dt className="muted">استخدمه:</dt><dd>
                          {c.used_by_username || c.used_by ? (
                            <>
                              {c.used_by_username && <b dir="ltr">@{c.used_by_username}</b>}
                              {c.used_by && <span className={c.used_by_username ? "muted" : "font-bold"}>{c.used_by_username ? ` — ${c.used_by}` : c.used_by}</span>}
                              {!c.customer_exists && <span className="text-red-600"> (العميل محذوف)</span>}
                            </>
                          ) : (
                            <span className="muted">عميل محذوف قبل ما يبدأ النظام يحفظ الأسماء</span>
                          )}
                        </dd></div>
                        <div className="flex gap-1.5"><dt className="muted">وقت التفعيل:</dt><dd>{fmtTime(c.used_at)}</dd></div>
                        {c.customer_exists && c.customer_expires_at ? <div className="flex gap-1.5"><dt className="muted">اشتراكه الحالي حتى:</dt><dd>{fmtDate(c.customer_expires_at)}</dd></div> : null}
                      </>
                    )}
                    {state === "revoked" && <div className="flex gap-1.5"><dt className="muted">أُلغي:</dt><dd>{fmtTime(c.revoked_at)}</dd></div>}
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
        <p className="muted mt-3 text-[11px]">الكود الكامل يظهر مرة واحدة عند التوليد فقط — نحفظ بصمته للأمان، ونعرض آخر 4 أحرف للتعرّف عليه.</p>
      </Card>
    </div>
  );
}

const LIMIT_FIELDS: Array<[string, string]> = [
  ["active_campaigns", "الأتمتة النشطة"],
  ["monthly_messages", "الرسائل شهريًا"],
  ["draws_per_month", "السحوبات شهريًا"],
  ["staff", "عدد المستخدمين (0 = بدون، فارغ = حتى 10)"],
];

function PlansTab() {
  const { data, reload } = useAsync(() => api<any[]>("/api/owner/plans"), []);
  const { data: catalog, reload: reloadCatalog } = useAsync(() => api<any>("/api/public/plans"), []);
  const { data: settings, reload: reloadSettings } = useAsync(() => api<{ sales_contact: string; app_download_url: string; card_button_label: string; price_note: string; exchange_rates: Record<string, number>; code_box: CodeBox; follow_step_customers: boolean; human_agent?: boolean; facebook_customers?: boolean; whatsapp_customers?: boolean; wa_config_id?: string }>("/api/owner/settings"), []);
  const [waConfig, setWaConfig] = useState<string | null>(null);
  const [contact, setContact] = useState<string | null>(null);
  const [download, setDownload] = useState<string | null>(null);
  const [cardLabel, setCardLabel] = useState<string | null>(null);
  const [priceNote, setPriceNote] = useState<string | null>(null);
  if (!data || !settings) return <Spinner />;
  const saveSetting = async (body: Record<string, unknown>) => {
    try {
      await api("/api/owner/settings", { method: "PUT", body });
      toast("تم الحفظ");
      reloadSettings();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  return (
    <div className="space-y-5">
      <AiModelCard />
      <Card title={<span className="inline-flex items-center gap-2"><WhatsAppLogo size={22} />ربط واتساب</span>}>
        <Field label="رقم إعداد Embedded Signup (Configuration ID)" hint="من لوحة Meta: Facebook Login for Business ← Configurations ← إعداد «WhatsApp Embedded Signup». رقم عام وليس سرًا.">
          <div className="flex gap-2">
            <input className="input flex-1" dir="ltr" inputMode="numeric" value={waConfig ?? settings.wa_config_id ?? ""} onChange={(e) => setWaConfig(e.target.value.replace(/\D/g, ""))} placeholder="1234567890" />
            <button className="btn btn-primary" disabled={waConfig === null} onClick={() => { saveSetting({ wa_config_id: waConfig ?? "" }); setWaConfig(null); }}>حفظ</button>
          </div>
        </Field>
        <Toggle
          checked={!!settings.whatsapp_customers}
          onChange={async (on) => {
            if (on && !(await askConfirm({ title: "إظهار ربط واتساب للعملاء؟", message: "عملاء الباقة الاحترافية يشوفون مربع «واتساب» في صفحة الربط ويقدرون يربطون أرقامهم.\n\nشغّله بعد ما توافق Meta على صلاحيات واتساب في مراجعة التطبيق — قبلها ربط العملاء يفشل.", confirmLabel: "أظهر للعملاء" }))) return;
            saveSetting({ whatsapp_customers: on });
          }}
          label="إظهار ربط واتساب للعملاء"
          description={settings.whatsapp_customers ? "ظاهر: عملاء الباقة الاحترافية يقدرون يربطون أرقامهم." : "مخفي: الربط لحسابك أنت فقط (للتجربة ومراجعة Meta)."}
        />
      </Card>
      <Card title="🧑‍💼 الرد بعد 24 ساعة (Human Agent)">
        <Toggle
          checked={!!settings.human_agent}
          onChange={async (on) => {
            if (on && !(await askConfirm({ title: "تشغيل الرد بعد 24 ساعة؟", message: "العميل يقدر يرد بنفسه من «الرسائل» لين 7 أيام من آخر رسالة من الشخص — لخدمة العملاء فقط، بدون عروض.\n\nشغّله بعد ما توافق Meta على خاصية Human Agent في مراجعة التطبيق (أو للتجربة على الحسابات المختبِرة) — وإلا ترفض Meta الرد. يشمل إنستقرام وماسنجر.", confirmLabel: "شغّل" }))) return;
            saveSetting({ human_agent: on });
          }}
          label="السماح بالرد اليدوي لين 7 أيام"
          description={settings.human_agent ? "مفعّل: بعد 24 ساعة يظل صندوق الرد مفتوح للعميل لين 7 أيام، والرسالة تنرسل بعلامة Human Agent." : "موقوف: الرد متاح خلال 24 ساعة فقط من آخر رسالة من الشخص."}
        />
        <p className="muted mt-2 text-xs">الردود التلقائية ما تتأثر — تبقى خلال 24 ساعة فقط حسب سياسة Meta.</p>
      </Card>
      <Card title="👤 خطوة المتابعة في الأتمتة">
        <Toggle
          checked={settings.follow_step_customers}
          onChange={(on) => saveSetting({ follow_step_customers: on })}
          label="إظهار خطوة «المتابعة» للعملاء"
          description={settings.follow_step_customers ? "ظاهرة: العميل يقدر يضيف دعوة متابعة اختيارية لأتمتته." : "مخفية: أتمتة العملاء تنحفظ بدون دعوة ولا شرط متابعة. حسابك يشوفها دائمًا."}
        />
      </Card>
      <Card title="صفحة الباقات العامة">
        <p className="muted mb-3 text-sm">
          صفحة يشوفها أي شخص فيها باقاتك وأسعارك:{" "}
          <a className="font-semibold text-violet-600 underline dark:text-violet-300" href="/pricing" target="_blank" rel="noopener">{location.origin}/pricing</a>
        </p>
        <Field label="رابط التواصل للشراء" hint="يظهر كزر «تواصل معنا» — مثل رابط واتساب https://wa.me/966… أو رابط حسابك في إنستقرام">
          <div className="flex gap-2">
            <input className="input" dir="ltr" value={contact ?? settings.sales_contact} onChange={(e) => setContact(e.target.value)} placeholder="https://wa.me/966..." />
            <button className="btn btn-primary shrink-0" onClick={() => saveSetting({ sales_contact: (contact ?? settings.sales_contact).trim() })}>حفظ</button>
          </div>
        </Field>
        <div className="mt-4">
          <Field label="رابط تنزيل التطبيق للعملاء" hint={`اتركه فارغًا لاستخدام الرابط الثابت ${location.origin}/app.apk — يتحدّث تلقائيًا مع كل إصدار جديد`}>
            <div className="flex gap-2">
              <input className="input" dir="ltr" value={download ?? settings.app_download_url} onChange={(e) => setDownload(e.target.value)} placeholder={`${location.origin}/app.apk`} />
              <button className="btn btn-primary shrink-0" onClick={() => saveSetting({ app_download_url: (download ?? settings.app_download_url).trim() })}>حفظ</button>
            </div>
          </Field>
        </div>
        <div className="mt-4">
          <Field label="نص زر الدفع بالبطاقة" hint="يظهر على زر كل باقة (بدون السعر والعملة). فارغ = «اشترك الآن»">
            <div className="flex gap-2">
              <input className="input" value={cardLabel ?? settings.card_button_label} onChange={(e) => setCardLabel(e.target.value)} maxLength={40} placeholder="اشترك الآن" />
              <button className="btn btn-primary shrink-0" onClick={() => saveSetting({ card_button_label: (cardLabel ?? settings.card_button_label).trim() })}>حفظ</button>
            </div>
          </Field>
        </div>
        <div className="mt-4">
          <Field label="نص بجانب السعر" hint="يظهر تحت سعر كل باقة بين قوسين. فارغ = ما يظهر شي">
            <div className="flex gap-2">
              <input className="input" value={priceNote ?? settings.price_note} onChange={(e) => setPriceNote(e.target.value)} maxLength={60} />
              <button className="btn btn-primary shrink-0" onClick={() => saveSetting({ price_note: (priceNote ?? settings.price_note).trim() })}>حفظ</button>
            </div>
          </Field>
        </div>
      </Card>
      <FeaturedCard plans={data} />
      {catalog && <FeatureOrderCard saved={orderFeatures(catalog.feature_order)} onSaved={reloadCatalog} />}
      <div className="grid gap-5 xl:grid-cols-3">
        {data.map((p) => <PlanEditor key={p.id} plan={p} order={catalog?.feature_order} onSaved={reload} />)}
      </div>
    </div>
  );
}

function PlanEditor({ plan, order, onSaved }: { plan: any; order?: string[]; onSaved: () => void }) {
  const [f, setF] = useState(() => ({ ...plan, free: !!plan.free, price_label: plan.free ? plan.price_label ?? "مجاناً" : "", price_before: plan.price_before ?? "", limits: { ...plan.limits } }));
  const [busy, setBusy] = useState(false);
  const setL = (k: string, v: unknown) => setF((x: any) => ({ ...x, limits: { ...x.limits, [k]: v } }));
  const save = async () => {
    setBusy(true);
    try {
      const amount = f.price_amount === "" || f.price_amount === null || f.price_amount === undefined ? null : Number(f.price_amount);
      const before = f.price_before === "" || f.price_before == null ? null : Number(f.price_before);
      await api(`/api/owner/plans/${plan.id}`, {
        method: "PUT",
        body: { name: f.name, price_amount: amount, price_before: before, price_currency: "SAR", price_period: f.price_period || "month", free: !!f.free, price_label: f.free ? (f.price_label || "").trim() || "مجاناً" : undefined, description: f.description || undefined, active: !!f.active, limits: f.limits },
      });
      toast(`تم حفظ باقة «${f.name}»`);
      onSaved();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={f.name || plan.id} action={<span className="chip surface-2 muted" dir="ltr">{plan.id}</span>}>
      <div className="space-y-3">
        <Field label="الاسم"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={40} /></Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!f.free} onChange={(e) => setF({ ...f, free: e.target.checked, price_label: e.target.checked ? f.price_label || "مجاناً" : f.price_label })} />
          <Tip text="العميل يشترك فيها بدون دفع وتتفعّل فورًا. السعر يظهر كنص تكتبه أنت (مثل «مجاناً»)، بدون كلمة ريال وبدون خيارات الدفع بالبطاقة.">🎁 باقة مجانية (بدون دفع)</Tip>
        </label>
        {f.free ? (
          <Field label="السعر (نص)" hint={`يظهر للعملاء: ${(f.price_label || "").trim() || "مجاناً"}`}>
            <div className="grid grid-cols-2 gap-2">
              <input className="input text-lg font-bold" value={f.price_label ?? ""} onChange={(e) => setF({ ...f, price_label: e.target.value })} maxLength={60} placeholder="مجاناً" aria-label="السعر" />
              <select className="input min-w-0 text-sm" value={f.price_period || "month"} onChange={(e) => setF({ ...f, price_period: e.target.value })} aria-label="المدة">
                {Object.entries(PRICE_PERIODS).filter(([k]) => k !== "once").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
          </Field>
        ) : (
          <>
            <Field label="السعر" hint={f.price_amount === "" || f.price_amount == null ? "فارغ = يظهر «تواصل معنا»" : `يظهر للعملاء: ${formatPrice(Number(f.price_amount), "SAR", f.price_period || "month")}`}>
              <div className="grid grid-cols-2 gap-2">
                <input className="input col-span-2 text-lg font-bold" type="number" min={0} step="any" dir="ltr" value={f.price_amount ?? ""} onChange={(e) => setF({ ...f, price_amount: e.target.value })} placeholder="المبلغ، مثل 99" aria-label="المبلغ" />
                <span className="input flex min-w-0 items-center text-sm">ريال سعودي</span>
                <select className="input min-w-0 text-sm" value={f.price_period || "month"} onChange={(e) => setF({ ...f, price_period: e.target.value })} aria-label="المدة">
                  {Object.entries(PRICE_PERIODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
            </Field>
            <Field label={<Tip text="السعر القديم بنفس العملة، يظهر مشطوبًا بجانب السعر مع نسبة الخصم. لازم يكون أعلى من السعر الحالي.">السعر قبل الخصم</Tip>} hint={f.price_before === "" || f.price_before == null ? "فارغ = بدون سعر مشطوب" : f.price_amount !== "" && f.price_amount != null && Number(f.price_before) > Number(f.price_amount) ? `يظهر مشطوبًا: ${Number(f.price_before).toLocaleString("en-US")} — خصم ${Math.round((1 - Number(f.price_amount) / Number(f.price_before)) * 100)}%` : "لازم يكون أعلى من السعر عشان يظهر"}>
              <input className="input" type="number" min={0} step="any" dir="ltr" value={f.price_before ?? ""} onChange={(e) => setF({ ...f, price_before: e.target.value })} />
            </Field>
          </>
        )}
        <Field label="وصف قصير"><input className="input" value={f.description ?? ""} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={200} /></Field>
        {LIMIT_FIELDS.map(([k, label]) => (
          <Field key={k} label={<Tip text={LIMIT_HINTS[k]}>{label}</Tip>} hint={f.limits[k] == null ? "∞ غير محدود" : "اكتب رقم، أو اضغط ∞ لغير محدود"}>
            <div className="flex gap-2">
              <input className="input flex-1" type="number" min={0} placeholder="غير محدود" value={f.limits[k] ?? ""} onChange={(e) => setL(k, e.target.value === "" ? null : Number(e.target.value))} />
              <button type="button" className={`shrink-0 rounded-xl border px-3 text-sm font-bold ${f.limits[k] == null ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300" : "border-[var(--border)] muted"}`} aria-pressed={f.limits[k] == null} onClick={() => setL(k, null)}>∞ غير محدود</button>
            </div>
          </Field>
        ))}
        <div>
          <div className="font-display mb-1.5 text-[13px] font-bold text-[var(--text-2)]"><Tip text={LIMIT_HINTS.events}>الأحداث</Tip></div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(EVENT_LABELS).map(([k, label]) => {
              const on = f.limits.events.includes(k);
              return (
                <button key={k} type="button" className={`rounded-xl border px-3 py-1.5 text-sm font-bold ${on ? "border-violet-500 bg-violet-500/10" : "border-[var(--border)] muted"}`} onClick={() => setL("events", on ? f.limits.events.filter((x: string) => x !== k) : [...f.limits.events, k])}>
                  {label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="divide-y divide-[var(--border)]">
          {orderFeatures(order).filter((k) => k in FEATURE_LABELS).map((k) => [k, FEATURE_LABELS[k]] as const).map(([k, label]) => <Toggle key={k} checked={!!f.limits[k]} onChange={(v) => setL(k, v)} label={<Tip text={FEATURE_HINTS[k]}>{label}</Tip>} />)}
          <Toggle checked={!!f.active} onChange={(v) => setF({ ...f, active: v })} label="معروضة للعملاء" description="تظهر في صفحة الأسعار وصفحة «اشتراكي». إخفاؤها لا يوقف المشتركين الحاليين فيها، وتقدر تولّد لها أكواد." />
        </div>
        <button className="btn btn-primary w-full" disabled={busy} onClick={save}>{busy ? "…" : "حفظ الباقة"}</button>
      </div>
    </Card>
  );
}

export function OwnerPage() {
  // Support moved to its own page (#/owner-support); old links (notifications) still land there.
  useEffect(() => {
    const go = () => {
      const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
      if (q.get("tab") === "support") location.replace(`#/owner-support${q.get("thread") ? `?thread=${q.get("thread")}` : ""}`);
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);
  const [tab, setTab] = useState<"customers" | "health" | "plans" | "codes" | "coupons" | "topups" | "offers" | "payments" | "receipts" | "branding">(() => (new URLSearchParams(location.hash.split("?")[1] ?? "").get("tab") as any) || "customers");
  // A link to a tab (e.g. a support notification → #/owner?tab=support) while the page is already open.
  useEffect(() => {
    const on = () => {
      const t = new URLSearchParams(location.hash.split("?")[1] ?? "").get("tab");
      if (t) setTab(t as any);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // A staff login opens on the first tab it may use.
  useEffect(() => {
    if (!hasPerm(TAB_PERM[tab])) {
      const first = TABS.find(([k]) => hasPerm(TAB_PERM[k]));
      if (first) setTab(first[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-extrabold leading-tight sm:text-[26px]">العملاء والاشتراكات</h1>
        <p className="muted mt-1 text-sm">العملاء، الباقات، وأكواد التفعيل — لإدارة الخدمة فقط.</p>
      </header>
      <div className="seg w-fit max-w-full overflow-x-auto" role="tablist">
        {TABS.filter(([k]) => hasPerm(TAB_PERM[k])).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === "customers" ? <><BroadcastCard /><SentMessages /><CustomersTab /></> : tab === "health" ? <HealthTab /> : tab === "coupons" ? <CouponsTab /> : tab === "plans" ? <PlansTab /> : tab === "codes" ? <div className="space-y-5"><FixedCodesCard /><CodesTab /></div> : tab === "topups" ? <TopupsTab /> : tab === "offers" ? <OffersTab /> : tab === "payments" ? <PaymentsTab /> : tab === "receipts" ? <ReceiptsTab /> : <BrandingTab />}
    </div>
  );
}

function LogoPicker({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <div className="flex items-center gap-3">
      {value ? <img src={value} alt="" className="h-14 w-14 rounded-xl bg-white object-contain p-1 ring-1 ring-[var(--border)]" /> : <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--text-2)] ring-1 ring-[var(--border)]"><Icon name="bank" size={24} /></span>}
      <label className="btn btn-ghost min-h-9 cursor-pointer text-xs">
        <Icon name="upload" size={15} />{value ? "تغيير الشعار" : "رفع شعار"}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) onChange(await logoDataUrl(f).catch((err) => { toast(err.message, "bad"); return value; })); e.target.value = ""; }} />
      </label>
      {value && <button type="button" className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={() => onChange(null)}>إزالة</button>}
    </div>
  );
}

const CARD_STATUS: Record<string, [string, string]> = {
  paid: ["مدفوع ✅", "text-emerald-700 dark:text-emerald-300"],
  initiated: ["بانتظار الدفع", "muted"],
  failed: ["فشل", "text-red-600"],
  expired: ["لم يكتمل (انتهت المهلة)", "muted"],
  canceled: ["ألغاه العميل", "muted"],
  error: ["خطأ في البوابة", "text-red-600"],
  mismatch: ["مبلغ غير مطابق ⚠️", "text-red-600"],
  refunded: ["مسترجع", "text-amber-700 dark:text-amber-400"],
};

const sarOf = (h: number | null | undefined) => (h == null ? "—" : `${(h / 100).toLocaleString("en-US")} ر.س`);

/** Plan upgrades (automatic): who moved up, their usage at that moment and the difference they paid. */
function UpgradesCard() {
  const { data } = useAsync(() => api<{ enabled: boolean; upgrades: any[] }>("/api/owner/upgrades"), []);
  if (!data || !data.upgrades.length) return null;
  return (
    <Card title="⬆️ ترقيات الباقات" className="mb-5">
      <p className="muted mb-3 text-xs">الترقية تلقائية: العميل يدفع الفرق (الباقة الأعلى للأيام الباقية ناقص المتبقي من باقته حسب استهلاكه) ويبقى تاريخ الانتهاء نفسه.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="muted text-right text-xs"><th className="p-2">العميل</th><th className="p-2">من ← إلى</th><th className="p-2">الرسائل وقتها</th><th className="p-2">الأيام الباقية</th><th className="p-2">المدفوع</th><th className="p-2">التاريخ</th></tr></thead>
          <tbody>
            {data.upgrades.map((u) => (
              <tr key={u.id} className="border-t border-[var(--border)]">
                <td className="p-2">{u.tenant_name ?? `#${u.tenant_id}`}</td>
                <td className="p-2">{u.from_name ?? u.from_plan} ← {u.to_name ?? u.to_plan}</td>
                <td className="p-2">{Number(u.used_messages).toLocaleString("en-US")}</td>
                <td className="p-2">{u.days_left}</td>
                <td className="p-2 font-bold">{u.status === "done" ? "مجانًا" : sarOf(u.amount)}</td>
                <td className="muted p-2">{fmtTime(u.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

type CodeBox = { enabled: boolean; title: string; text: string; button_label: string; button_url: string };

/** The activation-code box on the customer's «اشتراكي» page: shown or hidden, its texts and where its button goes. */
function CodeBoxCard({ saved, onSave }: { saved: CodeBox; onSave: (v: CodeBox) => void }) {
  const [f, setF] = useState<CodeBox>(saved);
  const set = (k: keyof CodeBox, v: string | boolean) => setF({ ...f, [k]: v });
  const changed = JSON.stringify(f) !== JSON.stringify(saved);
  return (
    <Card title="بوكس «كود التفعيل» في صفحة اشتراكي" action={<Toggle checked={f.enabled} onChange={(v) => { setF({ ...f, enabled: v }); onSave({ ...f, enabled: v }); }} label="إظهار البوكس" />}>
      <p className="muted mb-3 text-xs">الاشتراك الأساسي بالدفع بالبطاقة، وهذا البوكس طريقة ثانية لمن وصله كود. تقدر تخفيه كامل من المفتاح فوق.</p>
      <div className={`space-y-3 ${f.enabled ? "" : "pointer-events-none opacity-50"}`}>
        <Field label="العنوان"><input className="input" value={f.title} onChange={(e) => set("title", e.target.value)} maxLength={60} /></Field>
        <Field label="النص"><textarea className="input min-h-20" value={f.text} onChange={(e) => set("text", e.target.value)} maxLength={400} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="نص الزر" hint="فارغ = ما يظهر الزر"><input className="input" value={f.button_label} onChange={(e) => set("button_label", e.target.value)} maxLength={40} placeholder="تواصل معنا" /></Field>
          <Field label="رابط الزر" hint="واتساب https://wa.me/966… أو إنستقرام https://instagram.com/… أو إيميل mailto:you@… — فارغ = رابط التواصل للشراء"><input className="input" dir="ltr" value={f.button_url} onChange={(e) => set("button_url", e.target.value)} maxLength={300} placeholder="https://wa.me/966..." /></Field>
        </div>
        <button className="btn btn-primary" disabled={!changed} onClick={() => onSave({ ...f, title: f.title.trim(), text: f.text.trim(), button_label: f.button_label.trim(), button_url: f.button_url.trim() })}>حفظ</button>
      </div>
    </Card>
  );
}

/** Card payments through Moyasar: on/off state, the paid total and the latest attempts. */
function CardPaymentsCard() {
  const { data } = useAsync(() => api<any>("/api/owner/card-payments"), []);
  if (!data) return null;
  return (
    <Card title="💳 الدفع بالبطاقة (ميسّر)" className="mb-5">
      {!data.enabled ? (
        <Alert tone="info">غير مفعّل. أضف المفتاح السري من لوحة ميسّر كـ GitHub Secret باسم <b dir="ltr">MOYASAR_SECRET_KEY</b> ثم انشر. العميل يدفع سعر الباقة نفسه المعروض في تبويب الباقات.</Alert>
      ) : (
        <div className="space-y-3">
          {data.test_mode && <Alert tone="warn">وضع تجريبي (sk_test) — المدفوعات وهمية وما توصل فلوس حقيقية. بدّله بالمفتاح الحي (sk_live) بعد ما يتفعّل حسابك في ميسّر.</Alert>}
          <div className="flex flex-wrap gap-4 text-sm">
            <span>المدفوع: <b>{data.paid_count}</b> دفعة</span>
            <span>الإجمالي: <b>{Number(data.paid_total).toLocaleString("en-US")} ر.س</b> <span className="muted">(قبل عمولة ميسّر)</span></span>
          </div>
          {data.payments.length === 0 ? (
            <p className="muted text-sm">ما فيه دفعات بعد.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="muted text-right text-xs"><th className="p-2">#</th><th className="p-2">العميل</th><th className="p-2">الباقة</th><th className="p-2">المبلغ</th><th className="p-2">الحالة</th><th className="p-2">التاريخ</th></tr></thead>
                <tbody>
                  {data.payments.map((p: any) => ({ ...p, status: p.status === "initiated" && Date.now() - p.created_at > 2 * 3_600_000 ? "expired" : p.status })).map((p: any) => (
                    <tr key={p.id} className="border-t border-[var(--border)]">
                      <td className="p-2" dir="ltr">{p.id}</td>
                      <td className="p-2">{p.tenant_name ?? `#${p.tenant_id}`}</td>
                      <td className="p-2">{p.plan_name ?? p.plan_id} · {p.days} يوم</td>
                      <td className="p-2 font-bold" dir="ltr">{(p.amount / 100).toLocaleString("en-US")} SAR</td>
                      <td className={`p-2 ${CARD_STATUS[p.status]?.[1] ?? ""}`}>{CARD_STATUS[p.status]?.[0] ?? p.status}</td>
                      <td className="muted p-2">{fmtTime(p.paid_at ?? p.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/** Reads an image as a data: URL (allowed by the app's CSP) and shrinks it to fit maxW×maxH. */
async function shrinkImage(file: File, maxW: number, maxH: number, quality: number): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("اختر صورة PNG أو JPG أو WEBP");
  if (file.size > 15 * 1024 * 1024) throw new Error("الصورة كبيرة جدًا (أكثر من 15 ميقا)");
  const src = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error("تعذّر قراءة الملف"));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error("تعذّر قراءة الصورة — جرّب صورة ثانية"));
    i.src = src;
  });
  const scale = Math.min(1, maxW / img.width, maxH / img.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  let q = quality;
  let out = canvas.toDataURL("image/webp", q);
  if (!out.startsWith("data:image/webp")) out = canvas.toDataURL("image/jpeg", q);
  while (out.length > 1_300_000 && q > 0.4) {
    q -= 0.1;
    out = canvas.toDataURL(out.startsWith("data:image/webp") ? "image/webp" : "image/jpeg", q);
  }
  return out;
}


function FeaturedCard({ plans }: { plans: any[] }) {
  const { data, reload } = useAsync(() => api<any>("/api/public/plans"), []);
  const [planId, setPlanId] = useState<string | null | undefined>(undefined);
  const [label, setLabel] = useState<string | null>(null);
  if (!data) return null;
  const cur = planId === undefined ? data.featured?.plan_id ?? null : planId;
  const text = label ?? data.featured?.label ?? "الأكثر طلبًا";
  const save = async () => {
    try {
      await api("/api/owner/featured-plan", { method: "PUT", body: { plan_id: cur, label: text.trim() } });
      toast("تم الحفظ");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  return (
    <Card title="شارة الباقة المميزة">
      <p className="muted mb-3 text-sm">تظهر فوق الباقة اللي تختارها في صفحة الباقات (مثل «الأكثر طلبًا»).</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <Field label="الباقة">
          <select className="input" value={cur ?? ""} onChange={(e) => setPlanId(e.target.value || null)}>
            <option value="">بدون شارة</option>
            {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="نص الشارة"><input className="input" value={text} onChange={(e) => setLabel(e.target.value)} maxLength={30} disabled={!cur} /></Field>
        <button className="btn btn-primary" disabled={!!cur && !text.trim()} onClick={save}>حفظ</button>
      </div>
    </Card>
  );
}

/** Drag (mouse or finger) or use the arrows to set the order the plan points are listed in, everywhere. */
function FeatureOrderCard({ saved, onSaved }: { saved: string[]; onSaved: () => void }) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const cur = order ?? saved;
  const dirty = cur.join() !== saved.join();
  const label = (k: string) => LIMIT_ROW_LABELS[k] ?? FEATURE_LABELS[k] ?? k;
  const move = (k: string, to: number) => {
    const next = cur.filter((x) => x !== k);
    next.splice(Math.max(0, Math.min(next.length, to)), 0, k);
    setOrder(next);
  };
  const onDown = (k: string) => (e: ReactPointerEvent) => {
    e.preventDefault();
    setDragging(k);
    let last = cur;
    const onMove = (ev: PointerEvent) => {
      const items = [...(list.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])];
      const over = items.find((el) => {
        const r = el.getBoundingClientRect();
        return ev.clientY >= r.top && ev.clientY <= r.bottom && ev.clientX >= r.left && ev.clientX <= r.right;
      });
      const target = over?.dataset.key;
      if (!target || target === k) return;
      const next = last.filter((x) => x !== k);
      next.splice(last.indexOf(target), 0, k);
      last = next;
      setOrder(next);
    };
    const onUp = () => {
      setDragging(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };
  const save = async (value: string[]) => {
    setBusy(true);
    try {
      await api("/api/owner/feature-order", { method: "PUT", body: { order: value } });
      toast("تم حفظ الترتيب");
      setOrder(null);
      onSaved();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="ترتيب مزايا الباقات"
      action={
        <div className="flex gap-2">
          <button className="btn btn-ghost text-sm" disabled={busy} onClick={() => save([])}>الترتيب الافتراضي</button>
          <button className="btn btn-primary text-sm" disabled={busy || !dirty} onClick={() => save(cur)}>{busy ? "…" : "حفظ الترتيب"}</button>
        </div>
      }
    >
      <p className="muted mb-3 text-sm">امسك أي ميزة من المقبض <Icon name="grip" size={14} className="inline" /> واسحبها لمكانها، أو استخدم الأسهم. نفس الترتيب يظهر في صفحة الباقات وصفحة «اشتراكي».</p>
      <ol ref={list} className="grid max-w-2xl select-none gap-1.5">
        {cur.map((k, i) => (
          <li
            key={k}
            data-key={k}
            className={`surface-2 flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm transition ${dragging === k ? "ring-2 ring-violet-500 opacity-80" : ""}`}
          >
            <button
              type="button"
              aria-label={`اسحب لترتيب: ${label(k)}`}
              onPointerDown={onDown(k)}
              className="muted flex h-9 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg active:cursor-grabbing"
            >
              <Icon name="grip" size={18} />
            </button>
            <span className="font-display w-5 shrink-0 text-center text-xs font-bold text-violet-600 dark:text-violet-300">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{label(k)}</span>
            <button type="button" className="btn btn-ghost min-h-8 px-2" aria-label="لأعلى" disabled={i === 0} onClick={() => move(k, i - 1)}>↑</button>
            <button type="button" className="btn btn-ghost min-h-8 px-2" aria-label="لأسفل" disabled={i === cur.length - 1} onClick={() => move(k, i + 1)}>↓</button>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function BannerUpload({ variant, current, onSaved }: { variant: "desktop" | "mobile"; current: string | null; onSaved: () => void }) {
  const size = BANNER_SIZES[variant];
  const [busy, setBusy] = useState(false);
  const save = async (image: string | null) => {
    setBusy(true);
    try {
      await api("/api/owner/login-banner", { method: "PUT", body: { variant, image } });
      toast(image ? "تم حفظ الصورة" : "رجعت الخلفية الافتراضية");
      onSaved();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <b className="font-display">صورة {size.label}</b>
        <span className={`chip ${current ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "surface-2 muted"}`}>{current ? "صورة مخصّصة" : "الخلفية الافتراضية"}</span>
      </div>
      <div className="rounded-2xl bg-[var(--surface-2)] px-3 py-2 text-xs leading-relaxed">
        المقاس المقترح: <b dir="ltr">{size.w} × {size.h}</b> بكسل ({size.ratio})
        <br />
        بالسنتيمتر: <b dir="ltr">{toCm(size.w)} × {toCm(size.h)}</b> سم <span className="muted">(بدقة 72 بكسل/إنش)</span>
        {variant === "mobile" && <span className="muted block">إذا ما رفعت صورة للجوال تُستخدم صورة الكمبيوتر.</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <label className={`btn btn-primary min-h-9 cursor-pointer text-xs ${busy ? "pointer-events-none opacity-60" : ""}`}>
          <Icon name="upload" size={15} />{current ? "تغيير الصورة" : "رفع صورة"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                await save(await shrinkImage(f, size.w, size.h, 0.82));
              } catch (err: any) {
                toast(err.message, "bad");
              }
            }}
          />
        </label>
        {current && <button className="btn btn-ghost min-h-9 text-xs" disabled={busy} onClick={async () => (await askConfirm({ title: "الرجوع للخلفية الافتراضية؟", message: "تنحذف الصورة اللي رفعتها.", confirmLabel: "استرجاع الافتراضي" })) && save(null)}><Icon name="refresh" size={15} />الرجوع للخلفية الافتراضية</button>}
      </div>
    </div>
  );
}

function BrandingTab() {
  const { data, reload } = useAsync(() => api<Branding>("/api/public/branding"), []);
  const [texts, setTexts] = useState<BannerTexts | null>(null);
  const [logo, setLogo] = useState<string | null | undefined>(undefined);
  const [appIcon, setAppIcon] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  if (!data) return <Spinner />;
  const icon = appIcon === undefined ? data.app_icon ?? null : appIcon;
  const abs = (p: string | null) => (p ? `${API_BASE || ""}${p}` : null);
  const t = texts ?? data.texts ?? DEFAULT_TEXTS;
  const lg = logo === undefined ? data.logo : logo;
  const save = async (body: { texts: BannerTexts | null; logo: string | null; app_icon?: string | null }, msg: string) => {
    setBusy(true);
    try {
      await api("/api/owner/branding", { method: "PUT", body });
      toast(msg);
      setTexts(null);
      setLogo(undefined);
      setAppIcon(undefined);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const desktopImg = abs(data.login_banner);
  const mobileImg = abs(data.login_banner_mobile) ?? desktopImg;
  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_440px]">
      <div className="space-y-5">
        <Card title="صور البنر">
          <div className="grid gap-6 md:grid-cols-2">
            <BannerUpload variant="desktop" current={data.login_banner} onSaved={reload} />
            <BannerUpload variant="mobile" current={data.login_banner_mobile} onSaved={reload} />
          </div>
        </Card>
        <Card title="النصوص والشعار">
          <div className="space-y-3">
            <Field label="الشعار (اختياري)" hint="يظهر أعلى البنر — يفضّل PNG بخلفية شفافة"><LogoPicker value={lg ?? null} onChange={setLogo} /></Field>
            <Field label="العنوان" hint="سطر جديد = انتقال للسطر الثاني في الكمبيوتر">
              <textarea className="input min-h-[72px]" value={t.title} onChange={(e) => setTexts({ ...t, title: e.target.value })} maxLength={120} />
            </Field>
            <Field label="الوصف"><textarea className="input min-h-[72px]" value={t.subtitle} onChange={(e) => setTexts({ ...t, subtitle: e.target.value })} maxLength={300} /></Field>
            <div className="font-display text-[13px] font-bold text-[var(--text-2)]">النقاط ({t.points.length} من 6)</div>
            {t.points.map((p, i) => (
              <PointEditor
                key={i}
                i={i}
                point={p}
                count={t.points.length}
                onChange={(v) => setTexts({ ...t, points: t.points.map((x, j) => (j === i ? v : x)) })}
                onRemove={() => setTexts({ ...t, points: t.points.filter((_, j) => j !== i) })}
                onMove={(d) => {
                  const pts = [...t.points];
                  [pts[i], pts[i + d]] = [pts[i + d], pts[i]];
                  setTexts({ ...t, points: pts });
                }}
              />
            ))}
            {t.points.length < 6 && (
              <button type="button" className="btn btn-ghost w-full" onClick={() => setTexts({ ...t, points: [...t.points, { title: "", desc: "", icon: "" }] })}>
                <Icon name="plus" size={15} />إضافة نقطة
              </button>
            )}
            <Field label="أيقونة زر «تنزيل التطبيق للأندرويد»" hint="تظهر جنب النص في أسفل البنر — PNG بدون خلفية. الزر يحمّل التطبيق مباشرة.">
              <LogoPicker value={icon} onChange={setAppIcon} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary flex-1" disabled={busy} onClick={() => save({ texts: t, logo: lg ?? null, app_icon: icon }, "تم حفظ النصوص والشعار")}>حفظ</button>
              <button className="btn btn-ghost" disabled={busy} onClick={async () => (await askConfirm({ title: "استرجاع النصوص الافتراضية؟", message: "ترجع النصوص الأصلية وينشال الشعار.", confirmLabel: "استرجاع الافتراضي" })) && save({ texts: null, logo: null }, "رجعت النصوص الافتراضية")}><Icon name="refresh" size={15} />النصوص الافتراضية</button>
            </div>
          </div>
        </Card>
      </div>
      <Card title="المعاينة">
        <p className="muted mb-3 text-xs">معاينة مباشرة بالتعديلات قبل الحفظ.</p>
        <div className="space-y-5">
          <div>
            <div className="muted mb-1.5 text-xs font-bold">الكمبيوتر</div>
            <div className="relative mx-auto h-[450px] w-[320px] overflow-hidden rounded-2xl ring-1 ring-[var(--border)]">
              <div className="pointer-events-none absolute right-0 top-0 h-[900px] w-[640px] origin-top-right scale-50">
                <DesktopBanner className="flex h-full w-full" image={desktopImg} texts={t} logo={lg ?? null} download={data.app_download_url ? { url: "#", icon } : null} />
              </div>
            </div>
          </div>
          <div>
            <div className="muted mb-1.5 text-xs font-bold">الجوال</div>
            <div className="mx-auto w-[320px] overflow-hidden rounded-2xl bg-[var(--bg)] ring-1 ring-[var(--border)]">
              <MobileBanner image={mobileImg} texts={t} logo={lg ?? null} />
              <div className="space-y-2 p-4"><div className="h-3 w-24 rounded bg-[var(--border)]" /><div className="h-9 rounded-xl bg-[var(--surface)]" /><div className="h-9 rounded-xl bg-[var(--surface)]" /></div>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}

/** A small transparent PNG for a banner point (96px, kept as PNG so the transparency stays). */
async function pointPng(file: File): Promise<string> {
  if (file.type !== "image/png") throw new Error("الأيقونة لازم تكون PNG");
  if (file.size > 5 * 1024 * 1024) throw new Error("الصورة كبيرة جدًا");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("تعذّر قراءة الصورة"));
      i.src = url;
    });
    const scale = Math.min(1, 96 / img.width, 96 / img.height);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** One banner point: title, description, and its icon (built-in / uploaded PNG / Remix Icon name). */
function PointEditor({ i, point, count, onChange, onRemove, onMove }: { i: number; point: BannerTexts["points"][number]; count: number; onChange: (p: BannerTexts["points"][number]) => void; onRemove: () => void; onMove: (d: -1 | 1) => void }) {
  const icon = point.icon ?? "";
  const kind = icon.startsWith("data:") ? "png" : icon.startsWith("ri:") ? "remix" : "default";
  const [name, setName] = useState(kind === "remix" ? icon.slice(3) : "");
  const [bad, setBad] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const applyName = async (v: string) => {
    setName(v);
    const n = remixName(v);
    if (!n) return setBad(false);
    const ok = /^[a-z0-9-]{1,60}$/.test(n) && (await remixExists(n));
    setBad(!ok);
    if (ok) onChange({ ...point, icon: `ri:${n}` });
  };
  return (
    <div className="space-y-2 rounded-2xl border border-[var(--border)] p-3">
      <div className="flex items-center gap-2">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white" style={{ background: "linear-gradient(160deg,#4c1d95,#86198f)" }}><PointIcon icon={icon} i={i} size={20} /></span>
        <b className="flex-1 text-sm">النقطة {i + 1}</b>
        <button type="button" className="btn btn-ghost min-h-8 px-2 text-xs" disabled={i === 0} onClick={() => onMove(-1)} aria-label="لفوق">▲</button>
        <button type="button" className="btn btn-ghost min-h-8 px-2 text-xs" disabled={i === count - 1} onClick={() => onMove(1)} aria-label="لتحت">▼</button>
        <button type="button" className="btn btn-ghost min-h-8 px-2 text-xs text-red-600" disabled={count <= 1} onClick={onRemove}>حذف</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1.4fr]">
        <input className="input" value={point.title} onChange={(e) => onChange({ ...point, title: e.target.value })} maxLength={60} aria-label={`عنوان النقطة ${i + 1}`} />
        <input className="input" value={point.desc} onChange={(e) => onChange({ ...point, desc: e.target.value })} maxLength={120} aria-label={`وصف النقطة ${i + 1}`} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="muted">الأيقونة:</span>
        <button type="button" className={`rounded-lg border px-2.5 py-1 font-bold ${kind === "default" ? "border-violet-500 bg-violet-500/10" : "border-[var(--border)] muted"}`} onClick={() => onChange({ ...point, icon: "" })}>الأساسية</button>
        <button type="button" className={`rounded-lg border px-2.5 py-1 font-bold ${kind === "png" ? "border-violet-500 bg-violet-500/10" : "border-[var(--border)] muted"}`} onClick={() => fileRef.current?.click()}>رفع PNG</button>
        <input ref={fileRef} type="file" accept="image/png" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; try { onChange({ ...point, icon: await pointPng(f) }); } catch (err: any) { toast(err.message, "bad"); } }} />
        <input className={`input min-h-8 max-w-[210px] py-1 text-xs ${bad ? "border-red-500" : ""}`} dir="ltr" value={name} onChange={(e) => applyName(e.target.value)} placeholder="Remix Icon: rocket-line" aria-label="اسم أيقونة Remix Icon" />
        <a className="font-semibold text-violet-700 underline dark:text-violet-300" href="https://remixicon.com" target="_blank" rel="noopener">تصفّح الأيقونات</a>
      </div>
      {bad && <p className="text-xs text-red-600">ما لقينا أيقونة بهذا الاسم — انسخ الاسم من remixicon.com (مثل rocket-line)</p>}
    </div>
  );
}

/** A notice to every active customer's bell — in plain words, without technical details. */
function BroadcastCard() {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("/");
  const [days, setDays] = useState(7);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!(await askConfirm({ title: "إرسال لكل العملاء؟", message: `يوصل الإشعار في جرس «الإشعارات المهمة» عند كل العملاء النشطين:\n\n${title}`, confirmLabel: "أرسل" }))) return;
    setBusy(true);
    try {
      const r = await api<{ sent: number }>("/api/owner/broadcast", { body: { title, body: body || undefined, link, days } });
      toast(`وصل لـ ${r.sent} عميل`);
      setOpen(false);
      setTitle("");
      setBody("");
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="📢 إشعار لكل العملاء" action={!open && <button className="btn btn-ghost min-h-9 text-xs" onClick={() => setOpen(true)}>إشعار جديد</button>}>
      {!open ? (
        <p className="muted text-sm">لصيانة أو توقف مؤقت أو رجوع الخدمة — يوصل في جرس «الإشعارات المهمة» عند كل العملاء النشطين، بكلام بسيط بدون تفاصيل تقنية.</p>
      ) : (
        <div className="space-y-3">
          <TemplateBar kind="notice" current={{ title, body, link, days }} onPick={(t) => { setTitle(t.title); setBody(t.body); setLink(t.link); setDays(t.days); }} />
          <input className="input" placeholder="العنوان" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          <textarea className="input min-h-[6rem]" placeholder="التفاصيل (اختياري)" maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
          <PlaceholderChips onInsert={(k) => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}${k}`)} />
          <div className="grid gap-3 sm:grid-cols-2"><LinkSelect value={link} onChange={setLink} /><DaysSelect value={days} onChange={setDays} /></div>
          <div className="flex gap-2">
            <button className="btn btn-primary" disabled={busy || title.trim().length < 3} onClick={send}>{busy ? "…" : "إرسال للعملاء"}</button>
            <button className="btn btn-ghost" onClick={() => setOpen(false)}>إلغاء</button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** A private message from the owner to one customer: their bell, and their Telegram when they set it up. */
function DaysSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="muted text-xs">تبقى في إشعارات العميل لمدة:</span>
      <select className="input mt-1" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {[3, 7, 30, 90].map((d) => <option key={d} value={d}>{d === 3 ? "3 أيام" : d === 7 ? "أسبوع" : d === 30 ? "شهر" : "3 شهور"}</option>)}
      </select>
    </label>
  );
}

function LinkSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="muted text-xs">لما يضغط على الرسالة يروح إلى:</span>
      <select className="input mt-1" value={value} onChange={(e) => onChange(e.target.value)}>
        {MESSAGE_LINKS.map((l) => <option key={l.to} value={l.to}>{l.label}</option>)}
      </select>
    </label>
  );
}

function MessageModal({ tenant, preset, onClose }: { tenant: any; preset?: string | null; onClose: () => void }) {
  const [link, setLink] = useState("/");
  const [days, setDays] = useState(30);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const pick = (t: MessageTemplate) => { setTitle(t.title); setBody(t.body); setLink(t.link); setDays(t.days); };
  // Opened for a ready template (the owner's saved copy, else the built-in one).
  useEffect(() => {
    if (!preset) return;
    api<{ templates: { private: MessageTemplate[] }; defaults: { private: MessageTemplate[] } }>("/api/owner/message-templates")
      .then((d) => { const t = d.templates.private.find((x) => x.label === preset) ?? d.defaults.private.find((x) => x.label === preset); if (t) pick(t); })
      .catch(() => undefined);
  }, [preset]);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ telegram: boolean }>(`/api/owner/tenants/${tenant.id}/message`, { body: { title, body: body || undefined, link, days } });
      toast(r.telegram ? "وصلت الرسالة (في التطبيق وتيليجرام)" : "وصلت الرسالة في التطبيق");
      onClose();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={`رسالة إلى «${tenant.name}»`} center>
      <div className="space-y-3">
        <p className="muted text-xs">توصل في جرس «الإشعارات المهمة» عنده مع صوت تنبيه ووميض بسيط في الشريط العلوي، وعلى تيليجرام إذا مفعّله. هو بس اللي يشوفها.</p>
        <TemplateBar kind="private" current={{ title, body, link, days }} onPick={pick} />
        <input className="input" placeholder="العنوان (مثل: تجديد اشتراكك، ميزة جديدة لك…)" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="input min-h-[8rem]" placeholder="نص الرسالة" maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
        <PlaceholderChips onInsert={(k) => setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}${k}`)} />
        <div className="grid gap-3 sm:grid-cols-2"><LinkSelect value={link} onChange={setLink} /><DaysSelect value={days} onChange={setDays} /></div>
        <div className="flex justify-end gap-2">
          <button className="btn btn-ghost" onClick={onClose}>إلغاء</button>
          <button className="btn btn-primary" disabled={busy || title.trim().length < 3} onClick={send}>{busy ? "…" : "إرسال"}</button>
        </div>
      </div>
    </Modal>
  );
}

const RISK: Record<string, { label: string; cls: string }> = {
  high: { label: "خطر — تابعه الحين", cls: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300" },
  medium: { label: "يحتاج متابعة", cls: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" },
  good: { label: "بخير", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" },
  off: { label: "موقوف", cls: "surface-2 muted" },
};

/** Customer health: who may be about to leave, why, and a message button. */
/** The «unusual quiet» note (no comments or messages for hours) can be turned off. */
function SilenceToggle() {
  const { data, reload } = useAsync(() => api<{ silence_alert: boolean }>("/api/owner/settings"), []);
  if (!data) return null;
  return (
    <div className="card px-4 py-1">
      <Toggle
        checked={data.silence_alert}
        onChange={async (v) => { try { await api("/api/owner/settings", { method: "PUT", body: { silence_alert: v } }); reload(); } catch (e: any) { toast(e.message, "bad"); } }}
        label="تنبيه «هدوء غير معتاد»"
        description="ملاحظة هادئة (مرة باليوم كحد أقصى) إذا ما وصل أي تعليق أو رسالة 6 ساعات في وقت عادةً فيه نشاط. ما تعتبر مشكلة عامة، والتنبيهات الحقيقية تبقى شغّالة."
      />
    </div>
  );
}

function HealthTab() {
  const { data, reload } = useAsync(() => api<any>("/api/owner/health"), []);
  const [messageFor, setMessageFor] = useState<any | null>(null);
  const [diagnoseFor, setDiagnoseFor] = useState<any | null>(null);
  const [filter, setFilter] = useState<"all" | "high" | "medium" | "good">("all");
  if (!data) return <Spinner />;
  const list = data.customers.filter((c: any) => filter === "all" || c.risk === filter);
  const count = (r: string) => data.customers.filter((c: any) => c.risk === r).length;
  return (
    <div className="space-y-4">
      <SilenceToggle />
      <div className="grid grid-cols-3 gap-2">
        {(["high", "medium", "good"] as const).map((r) => (
          <button key={r} type="button" onClick={() => setFilter(filter === r ? "all" : r)} className={`card p-3 text-right ${filter === r ? "ring-2 ring-violet-500" : ""}`}>
            <div className="muted text-xs">{RISK[r].label}</div>
            <div className="font-display text-2xl font-extrabold">{count(r)}</div>
          </button>
        ))}
      </div>
      {!list.length ? <Empty title="ما فيه عملاء هنا" /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.map((c: any) => (
            <Card key={c.id} title={<span className="flex items-center gap-2">{c.name}<span className={`chip !py-0 text-[10.5px] ${RISK[c.risk].cls}`}>{RISK[c.risk].label}</span></span>} action={<span className="flex gap-1"><button className="btn btn-ghost min-h-9 text-xs" onClick={() => setDiagnoseFor(c)}>🩺 تشخيص</button><button className="btn btn-ghost min-h-9 text-xs" onClick={() => setMessageFor(c)}><Icon name="send" size={14} />رسالة</button></span>}>
              <div className="muted mb-2 text-xs">
                اسم المستخدم: <b className="text-[var(--text)]">{c.name}</b> · اسم الحساب على الإنستقرام (الدخول): <b className="text-[var(--text)]" dir="ltr">{c.usernames ?? "—"}</b>
                {c.ig_username ? <> · إنستقرام: <b className="text-[var(--text)]" dir="ltr">@{c.ig_username}</b></> : null}
                {c.store_name ? <> · المتجر: <b className="text-[var(--text)]">🛍️ {c.store_name}</b></> : null}
              </div>
              {c.reasons.length > 0 && (
                <ul className="mb-3 space-y-1 text-sm">
                  {c.reasons.map((r: string) => <li key={r}>• {r}</li>)}
                </ul>
              )}
              <dl className="muted grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <div>الباقة: <b className="text-[var(--text)]">{c.plan ?? "—"}</b>{c.days_left !== null ? ` · باقي ${c.days_left} يوم` : ""}</div>
                <div>آخر دخول: <b className="text-[var(--text)]">{c.last_seen ? fmtTime(c.last_seen) : "أبدًا"}</b></div>
                <div>أتمتة شغّالة: <b className="text-[var(--text)]">{c.active_campaigns}</b></div>
                <div>تفاعل آخر 7 أيام: <b className="text-[var(--text)]">{c.people_7d}</b></div>
                <div>الرسائل: <b className="text-[var(--text)]">{c.messages.used.toLocaleString("en-US")}{c.messages.limit ? ` / ${c.messages.limit.toLocaleString("en-US")}` : ""}</b></div>
                <div>إنستقرام: <b className="text-[var(--text)]">{c.ig_status === "active" ? "متصل" : c.ig_status ? "يحتاج إعادة ربط" : "غير مربوط"}</b></div>
              </dl>
            </Card>
          ))}
        </div>
      )}
      <button className="btn btn-ghost text-xs" onClick={reload}>تحديث</button>
      {messageFor && <MessageModal tenant={messageFor} onClose={() => setMessageFor(null)} />}
      {diagnoseFor && <DiagnoseModal tenant={diagnoseFor} onClose={() => setDiagnoseFor(null)} />}
    </div>
  );
}

/** Subscription discount codes and the referral reward. */
function CouponsTab() {
  const { data, reload } = useAsync(() => api<any>("/api/owner/coupons"), []);
  const { data: plans } = useAsync(() => api<any>("/api/public/plans").then((r) => r.plans as any[]).catch(() => []), []);
  const [f, setF] = useState({ code: "", percent: "20", plans: [] as string[], expires: "", max: "", note: "" });
  const [days, setDays] = useState<string | null>(null);
  const [refMsgs, setRefMsgs] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      await api("/api/owner/coupons", {
        body: {
          code: f.code,
          percent: Number(f.percent),
          plan_ids: f.plans.length ? f.plans : null,
          expires_at: f.expires ? new Date(`${f.expires}T23:59:59`).getTime() : null,
          max_uses: f.max ? Number(f.max) : null,
          note: f.note || null,
        },
      });
      toast("تم إنشاء الكوبون");
      setF({ code: "", percent: "20", plans: [], expires: "", max: "", note: "" });
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  if (!data) return <Spinner />;
  return (
    <div className="space-y-4">
      <Card title="🎁 مكافأة الإحالة">
        <p className="muted mb-3 text-sm">كل عميل عنده رابط دعوة في صفحة «اشتراكي». إذا سجّل عميل جديد من رابطه واشترك (بالبطاقة أو بكود)، ياخذ الطرفين المكافأة هذي — مرة وحدة، والباقة المجانية ما تنحسب. يوصلهم إشعار على الجوال. خلّ الاثنين 0 = إيقاف الإحالة.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input !w-24" inputMode="numeric" aria-label="أيام المكافأة" value={days ?? String(data.referral_days)} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} />
          <span className="muted text-sm">يوم</span>
          <span className="muted text-sm">+</span>
          <input className="input !w-28" inputMode="numeric" aria-label="رسائل المكافأة" value={refMsgs ?? String(data.referral_messages ?? 0)} onChange={(e) => setRefMsgs(e.target.value.replace(/\D/g, ""))} />
          <span className="muted text-sm">رسالة لكل طرف</span>
          <button className="btn btn-primary min-h-10" disabled={days === null && refMsgs === null} onClick={async () => { await api("/api/owner/referral", { method: "PUT", body: { days: Number(days ?? data.referral_days), messages: Number(refMsgs ?? data.referral_messages ?? 0) } }).then(() => toast("تم الحفظ")).catch((e) => toast(e.message, "bad")); setDays(null); setRefMsgs(null); reload(); }}>حفظ</button>
        </div>
        <p className="muted mt-2 text-xs">الرسائل تنضاف على رصيد دورتهم الحالية (مثل الشحن).</p>
      </Card>
      <Card title="كوبون خصم جديد">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="الكود"><input className="input" dir="ltr" placeholder="RAMADAN20" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })} maxLength={30} /></Field>
          <Field label="نسبة الخصم %" hint="من 1 إلى 99 — للمجاني استخدم «أكواد التفعيل»"><input className="input" inputMode="numeric" value={f.percent} onChange={(e) => setF({ ...f, percent: e.target.value.replace(/\D/g, "") })} /></Field>
          <Field label="ينتهي في (اختياري)"><input className="input" type="date" dir="ltr" value={f.expires} onChange={(e) => setF({ ...f, expires: e.target.value })} /></Field>
          <Field label="أقصى عدد استخدامات (اختياري)"><input className="input" inputMode="numeric" value={f.max} onChange={(e) => setF({ ...f, max: e.target.value.replace(/\D/g, "") })} /></Field>
        </div>
        <div className="mt-3">
          <span className="muted text-xs">الباقات (بدون اختيار = كل الباقات):</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {(plans ?? []).map((p: any) => (
              <button key={p.id} type="button" className={`chip ${f.plans.includes(p.id) ? "grad text-white" : "surface-2"}`} onClick={() => setF({ ...f, plans: f.plans.includes(p.id) ? f.plans.filter((x) => x !== p.id) : [...f.plans, p.id] })}>{p.name}</button>
            ))}
          </div>
        </div>
        <input className="input mt-3" placeholder="ملاحظة لك (اختياري): مثل عرض رمضان" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={120} />
        <button className="btn btn-primary mt-3" disabled={busy || f.code.length < 3 || !(Number(f.percent) >= 1 && Number(f.percent) <= 100)} onClick={create}>{busy ? "…" : "إنشاء الكوبون"}</button>
        <p className="muted mt-2 text-xs">العميل يكتب الكود في صفحة الباقات فيشوف السعر بعد الخصم، والكود ينكتب في رسالة السند اللي يرسلها لك. «الاستخدامات» = كم مرة أُرسل سند بهذا الكود.</p>
      </Card>
      <Card title="الكوبونات">
        {!data.coupons.length ? <p className="muted text-sm">ما فيه كوبونات بعد.</p> : (
          <div className="divide-y divide-[var(--border)]">
            {data.coupons.map((c: any) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <span className="chip surface-2 font-mono" dir="ltr">{c.code}</span>
                <b>{c.percent}%</b>
                <span className="muted min-w-0 flex-1 truncate text-xs">
                  {c.plan_ids ? `باقات: ${JSON.parse(c.plan_ids).join("، ")}` : "كل الباقات"}
                  {c.expires_at ? ` · ينتهي ${fmtDate(c.expires_at)}` : ""} · استُخدم {c.uses}{c.max_uses ? ` / ${c.max_uses}` : ""}{c.note ? ` · ${c.note}` : ""}
                </span>
                <Toggle checked={!!c.active} onChange={async (v) => { await api(`/api/owner/coupons/${c.id}`, { method: "PUT", body: { active: v } }); reload(); }} label={c.active ? "فعّال" : "موقوف"} />
                <button className="btn btn-ghost min-h-8 text-xs text-red-600" onClick={async () => { if (await askConfirm({ title: `حذف ${c.code}؟`, message: "ما يقدر أحد يستخدمه بعدها.", confirmLabel: "حذف", danger: true })) { await api(`/api/owner/coupons/${c.id}`, { method: "DELETE" }); reload(); } }}>حذف</button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

const LINK_LABEL = Object.fromEntries(MESSAGE_LINKS.map((l) => [l.to, l.label]));

/** Messages and notices already sent: who read them, opened the link; remind (rings again), delete. */
function SentMessages() {
  const { data, reload, loading } = useAsync(() => api<any[]>("/api/owner/messages"), []);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  // While the list is open it refreshes itself every 30 seconds (read / opened the link).
  useEffect(() => {
    if (!open) return;
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!data || !data.length) return null;
  const clearAll = async () => {
    if (!(await askConfirm({ title: "حذف كل الرسائل المرسلة؟", message: `تنحذف ${data.length} رسالة من سجلك ومن إشعارات كل العملاء. ما يمكن التراجع.`, confirmLabel: "حذف الكل", danger: true }))) return;
    await api("/api/owner/messages", { method: "DELETE" }).then(() => toast("تم حذف كل الرسائل")).catch((e) => toast(e.message, "bad"));
    reload();
  };
  return (
    <Card
      title={`📨 الرسائل المرسلة (${data.length})`}
      action={
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost min-h-9 text-xs" disabled={loading} onClick={reload}><Icon name="refresh" size={14} />{loading ? "…" : "تحديث"}</button>
          {open && <button className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={clearAll}>حذف الكل</button>}
          <button className="btn btn-ghost min-h-9 text-xs" onClick={() => setOpen(!open)}>{open ? "إخفاء" : "عرض"}</button>
        </div>
      }
    >
      {open && <p className="muted mb-2 text-[11px]">🟠 ما قرأها · 🟢 قرأها · 🔵 فتح الرابط · ⚪ حذفها من عنده — كل مرحلة تنحفظ عندك حتى لو حذفها. اضغط على أي رسالة لتفاصيلها. تتحدث تلقائيًا كل 30 ثانية.</p>}
      {!open ? <p className="muted text-sm">رسائلك السابقة للعملاء: تقدر تذكّرهم فيها مرة ثانية (يوصلهم صوت ووميض) أو تحذفها من عندهم.</p> : (
        <div className="divide-y divide-[var(--border)]">
          {data.map((m) => (
            <div key={m.id} className="py-3">
              <div className="flex flex-wrap items-start gap-3">
                <button type="button" className="min-w-0 flex-1 text-right" onClick={() => setExpanded(expanded === m.id ? null : m.id)} aria-expanded={expanded === m.id}>
                  <div className="text-sm font-semibold">{expanded === m.id ? "▾" : "◂"} {m.title}</div>
                  <div className="muted text-xs">
                    {m.tenant_id ? (
                      <>إلى: <b className="text-[var(--text)]">{m.tenant_name ?? "عميل محذوف"}</b>{m.tenant_usernames ? <> · اسم الحساب: <b className="text-[var(--text)]" dir="ltr">{m.tenant_usernames}</b></> : null}</>
                    ) : "إلى: كل العملاء"}
                    {" · "}{fmtTime(m.created_at)}
                    {m.reminders ? ` · ذكّرت ${m.reminders} مرة` : ""}
                  </div>
                </button>
                <ReadBox copies={m.copies} read={m.read} clicked={m.clicked} deleted={m.deleted} single={!!m.tenant_id} />
              </div>
              {expanded === m.id && <MessageDetail m={m} onChange={() => { setExpanded(null); reload(); }} />}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** The full message, where it leads, who got it (per customer for a notice), and its actions. */
function MessageDetail({ m, onChange }: { m: any; onChange: () => void }) {
  const { data: who } = useAsync(() => api<any[]>(`/api/owner/messages/${m.id}`), [m.id]);
  return (
    <div className="surface-2 mt-2 space-y-3 rounded-2xl p-3 text-sm">
      <div>
        <div className="muted text-xs">الموضوع</div>
        <div className="font-semibold">{m.title}</div>
      </div>
      <div>
        <div className="muted text-xs">نص الرسالة</div>
        <p className="whitespace-pre-wrap">{m.body || <span className="muted">بدون نص</span>}</p>
        {/\{[^}]+\}/.test(`${m.title} ${m.body ?? ""}`) && <p className="muted mt-1 text-[11px]">الكلمات بين {"{ }"} تعبّت تلقائي لكل عميل ببياناته وقت الإرسال.</p>}
      </div>
      <div className="muted grid gap-1 text-xs sm:grid-cols-3">
        <div>يفتح على: <b className="text-[var(--text)]">{LINK_LABEL[m.link ?? "/"] ?? m.link}</b></div>
        <div>تبقى عنده: <b className="text-[var(--text)]">{m.keep_days} يوم</b></div>
        <div>أُرسلت: <b className="text-[var(--text)]">{fmtTime(m.created_at)}</b>{m.reminded_at ? ` · آخر تذكير ${fmtTime(m.reminded_at)}` : ""}</div>
      </div>
      {m.tenant_id && who?.[0] && <Stages w={who[0]} />}
      {!m.tenant_id && who && who.length > 0 && (
        <div>
          <div className="muted mb-1 text-xs">العملاء ({who.length})</div>
          <div className="max-h-48 divide-y divide-[var(--border)] overflow-y-auto rounded-xl bg-[var(--surface)] px-3">
            {who.map((w) => (
              <div key={w.tenant_id} className="space-y-1 py-2 text-xs">
                <span className="block truncate"><b>{w.tenant_name}</b>{w.tenant_usernames ? <span className="muted" dir="ltr"> · {w.tenant_usernames}</span> : null}</span>
                <Stages w={w} compact />
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-ghost min-h-9 text-xs" onClick={async () => { try { const r = await api<{ sent: number }>(`/api/owner/messages/${m.id}/remind`, { body: {} }); toast(`وصل التذكير لـ ${r.sent}`); onChange(); } catch (e: any) { toast(e.message, "bad"); } }}>🔔 تذكير</button>
        <button className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={async () => { if (await askConfirm({ title: "حذف الرسالة؟", message: "تنحذف من سجلك ومن إشعارات العملاء.", confirmLabel: "حذف", danger: true })) { await api(`/api/owner/messages/${m.id}`, { method: "DELETE" }); onChange(); } }}>حذف</button>
      </div>
    </div>
  );
}

const TONE = {
  blue: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-700 dark:bg-sky-900/30 dark:text-sky-300",
  green: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
  orange: "border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-700 dark:bg-orange-900/30 dark:text-orange-300",
  grey: "border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300",
} as const;
const box = (t: keyof typeof TONE, text: string, small = false) => <span className={`shrink-0 rounded-xl border font-bold ${small ? "px-2 py-0.5 text-[10.5px]" : "px-3 py-1.5 text-xs"} ${TONE[t]}`}>{text}</span>;

/**
 * Status of a sent message, from the permanent record (kept even after the customer deletes it):
 * blue = opened the link, green = read, orange = not yet, grey = removed from their bell (shown alongside).
 */
function ReadBox({ copies, read, clicked, deleted, single }: { copies: number; read: number; clicked: number; deleted: number; single: boolean }) {
  if (!copies) return box("grey", "ما وصلت لأحد");
  if (single)
    return (
      <span className="flex shrink-0 flex-wrap gap-1.5">
        {clicked ? box("blue", "🔗 فتح الرابط") : read ? box("green", "✓ قرأها") : box("orange", "● ما قرأها")}
        {deleted > 0 && box("grey", "🗑 حذفها من عنده")}
      </span>
    );
  return (
    <span className="flex shrink-0 flex-wrap gap-1.5">
      {box(read >= copies ? "green" : "orange", `قرأها ${read} من ${copies}`)}
      {clicked > 0 && box("blue", `🔗 فتح الرابط ${clicked}`)}
      {deleted > 0 && box("grey", `🗑 حذفها ${deleted}`)}
    </span>
  );
}

/** Every stage for one customer, with its time: delivered → read → opened the link → removed / expired. */
function Stages({ w, compact }: { w: any; compact?: boolean }) {
  const step = (done: boolean, tone: keyof typeof TONE, label: string, at?: number | null) =>
    done ? box(tone, `${label}${at ? ` · ${fmtTime(at)}` : ""}`, compact) : box("orange", `● ${label === "قرأها" ? "ما قرأها" : `ما ${label}`}`, compact);
  return (
    <div className={compact ? "flex flex-wrap gap-1" : "space-y-1.5"}>
      {!compact && <div className="muted text-xs">مراحل الرسالة (تنحفظ حتى لو حذفها):</div>}
      <div className="flex flex-wrap gap-1.5">
        {box("grey", `📬 وصلت · ${fmtTime(w.delivered_at)}${w.last_delivered_at > w.delivered_at ? ` · آخر تذكير ${fmtTime(w.last_delivered_at)}` : ""}`, compact)}
        {step(!!w.read_at, "green", "قرأها", w.read_at)}
        {step(!!w.clicked_at, "blue", "فتح الرابط", w.clicked_at)}
        {w.deleted_at ? box("grey", `🗑 حذفها من عنده · ${fmtTime(w.deleted_at)}`, compact) : !w.on_bell ? box("grey", "⌛ انتهت مدتها عنده", compact) : null}
      </div>
    </div>
  );
}

/** The payments tab; deleting the payments record redraws the cards below it. */
function PaymentsTab() {
  const [v, setV] = useState(0);
  return <><PaymentsReportCard onDeleted={() => setV((x) => x + 1)} /><UpgradesCard key={`u${v}`} /><CardPaymentsCard key={`c${v}`} /></>;
}

/** «الردود الذكية»: which Claude model writes the replies (for every customer it is open to). */
function AiModelCard() {
  const { data, reload } = useAsync(() => api<{ configured: boolean; model: string | null }>("/api/ai").catch(() => null), []);
  if (!data) return null;
  const set = async (model: string) => {
    try {
      await api("/api/owner/ai-model", { method: "PUT", body: { model } });
      toast("تم تغيير النموذج");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const opts = [
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", hint: "الأرخص والأسرع — أقل من هللة للرد (الافتراضي)" },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", hint: "الأذكى — تقريبًا 4 هللات للرد" },
  ];
  return (
    <Card title="🤖 الردود الذكية (Claude)">
      <div className="space-y-2 text-sm">
        {!data.configured && <Alert tone="warn">مفتاح Anthropic غير مضاف بعد. أضفه في أسرار GitHub باسم <b dir="ltr">ANTHROPIC_API_KEY</b>، ويتفعّل مع النشر الجاي.</Alert>}
        <div className="grid gap-2 sm:grid-cols-2">
          {opts.map((o) => (
            <label key={o.id} className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2.5 ${data.model === o.id ? "border-violet-400 bg-violet-500/10" : "border-[var(--border)]"}`}>
              <input type="radio" name="ai-model" className="mt-1" checked={data.model === o.id} onChange={() => set(o.id)} />
              <span><b className="block">{o.name}</b><span className="muted text-xs">{o.hint}</span></span>
            </label>
          ))}
        </div>
        <p className="muted text-xs">التكلفة تقديرية من أسعار Anthropic المنشورة لرد قصير. حسابك أنت مفتوح دائمًا، والعملاء تفتحها لهم من «العملاء ← التفاصيل».</p>
      </div>
    </Card>
  );
}

// ---- Transfer receipts (Yemen): review, approve / reject, and the banks / wallets shown to those customers.

const RECEIPT_STATUS: Record<string, [string, string]> = {
  pending: ["بانتظار المراجعة", "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"],
  approved: ["معتمد ✅", "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"],
  rejected: ["مرفوض", "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"],
  canceled: ["سحبه العميل", "surface-2 muted"],
};
const REJECT_REASONS = ["المبلغ ناقص", "الإيصال غير واضح — ارفعه مرة ثانية", "ما وصلنا التحويل على الحساب", "رقم العملية ما يطابق الإيصال", "التحويل على حساب غير حساباتنا"];
const sarNum = (halalas: number) => (halalas / 100).toLocaleString("en-US");
const receiptWhat = (r: any) => (r.purpose === "topup" ? `${Number(r.messages ?? 0).toLocaleString("en-US")} رسالة إضافية` : `${/^(ال)?باقة/.test(r.plan_name ?? "") ? r.plan_name : `باقة ${r.plan_name ?? r.plan_id}`} · ${r.days} يوم`);

function ReceiptsTab() {
  const [view, setView] = useState<"pending" | "done" | "methods" | "reports">("pending");
  const { data, reload } = useAsync(() => api<{ receipts: any[]; pending: number; rates: Record<string, number> }>(`/api/owner/manual-payments?status=${view === "done" ? "done" : "pending"}`), [view]);
  return (
    <div className="space-y-4">
      <div className="seg w-fit max-w-full overflow-x-auto" role="tablist">
        <button role="tab" aria-selected={view === "pending"} className={view === "pending" ? "on" : ""} onClick={() => setView("pending")}>⏳ بانتظار المراجعة{data && data.pending ? ` (${data.pending})` : ""}</button>
        <button role="tab" aria-selected={view === "done"} className={view === "done" ? "on" : ""} onClick={() => setView("done")}>📁 السابقة</button>
        <button role="tab" aria-selected={view === "methods"} className={view === "methods" ? "on" : ""} onClick={() => setView("methods")}>🏦 البنوك والمحافظ</button>
        <button role="tab" aria-selected={view === "reports"} className={view === "reports" ? "on" : ""} onClick={() => setView("reports")}>📄 التقارير</button>
      </div>
      {view === "reports" ? (
        <ReceiptsExport />
      ) : view === "methods" ? (
        <TransferMethodsEditor />
      ) : !data ? (
        <Spinner />
      ) : !data.receipts.length ? (
        <Empty title={view === "pending" ? "ما فيه إيصالات تنتظر المراجعة" : "ما فيه إيصالات سابقة بعد"} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {data.receipts.map((r) => <ReceiptCard key={r.id} r={r} rates={data.rates ?? {}} onDone={reload} />)}
        </div>
      )}
    </div>
  );
}

/** The receipts report as a PDF for a period (by upload date), like the payments report. */
function ReceiptsExport() {
  const ymd = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
  const now = new Date();
  const [from, setFrom] = useState(() => ymd(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))));
  const [to, setTo] = useState(() => ymd(now));
  const [busy, setBusy] = useState(false);
  // Riyadh days: from 00:00 of the first day to the end of the last one.
  const ms = (v: string, end = false) => (v ? Date.parse(`${v}T00:00:00+03:00`) + (end ? 86_400_000 : 0) : 0);
  const run = async (all = false) => {
    const f = all ? 0 : ms(from);
    const t = all ? Date.now() + 60_000 : ms(to, true);
    if (!all && (!f || !t || t <= f)) return toast("اختر فترة صحيحة", "bad");
    setBusy(true);
    try {
      const d = await api<{ receipts: any[] }>(`/api/owner/manual-payments/report?from=${f}&to=${t}`);
      const { ownerReceiptsPdf } = await import("../lib/receiptsPdf");
      await ownerReceiptsPdf(f, Math.min(t, Date.now()), d.receipts);
    } catch (e: any) {
      toast(e.message || "ما قدرنا نجهّز الملف", "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card flex flex-wrap items-end gap-3 p-4">
      <div className="min-w-[10rem] flex-1">
        <b className="text-sm">📄 تقرير الإيصالات (PDF)</b>
        <p className="muted text-xs">كل الإيصالات في الفترة مع العميل والجهة ورقم العملية، والمعتمد حسب البنك والمحفظة.</p>
      </div>
      <label className="text-xs">من<input type="date" className="input mt-1 min-h-9 w-auto py-1 text-sm" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label className="text-xs">إلى<input type="date" className="input mt-1 min-h-9 w-auto py-1 text-sm" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <button className="btn btn-primary min-h-9 text-sm" disabled={busy} onClick={() => run()}>{busy ? "…" : "تنزيل PDF"}</button>
      <button className="btn btn-ghost min-h-9 text-sm" disabled={busy} onClick={() => run(true)}>كل الفترة</button>
    </div>
  );
}

/** The receipt file through the API (the app cannot send its token from an <img>). */
function useReceiptFile(id: number, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let u: string | null = null;
    let stop = false;
    api<Response>(`/api/owner/manual-payments/${id}/file`, { raw: true })
      .then((r) => r.blob())
      .then((b) => {
        if (stop) return;
        setBlob(b);
        setUrl((u = URL.createObjectURL(b)));
      })
      .catch(() => undefined);
    return () => {
      stop = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [id, enabled]);
  return { url, blob };
}

function ReceiptCard({ r, rates, onDone }: { r: any; rates: Record<string, number>; onDone: () => void }) {
  const isPdf = r.file_mime === "application/pdf";
  const { url, blob } = useReceiptFile(r.id, !!r.has_file);
  const [open, setOpen] = useState(false);
  const [paidFor, setPaidFor] = useState<"approve" | "edit" | null>(null);
  const [busy, setBusy] = useState(false);
  const c = phoneCountry(r.phone);
  const approve = () => setPaidFor("approve");
  const remove = async () => {
    const ok = await askConfirm({
      title: "حذف الإيصال نهائيًا؟",
      message: `${r.status === "pending" ? "الإيصال لسا ما انراجع — بينقفل بدون تفعيل وما يوصل العميل إشعار. للإيصال الغلط الأفضل «رفض» عشان يعرف السبب. " : ""}ينحذف من القائمة والتقارير وعند العميل، والملف ينحذف. ${r.status === "approved" ? "اللي تفعّل للعميل يبقى كما هو." : ""}`,
      confirmLabel: "احذف",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/owner/manual-payments/${r.id}`, { method: "DELETE" });
      toast("انحذف الإيصال");
      setOpen(false);
      onDone();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const reject = async () => {
    const reason = await askText({ title: "سبب الرفض", message: `يوصل للعميل كما تكتبه. أمثلة: ${REJECT_REASONS.join(" · ")}`, label: "السبب", initial: REJECT_REASONS[0], confirmLabel: "ارفض الإيصال", danger: true });
    if (!reason?.trim()) return;
    setBusy(true);
    try {
      await api(`/api/owner/manual-payments/${r.id}/reject`, { body: { reason: reason.trim() } });
      toast("تم الرفض ووصل العميل السبب");
      setOpen(false);
      onDone();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!blob) return;
    const { saveFile } = await import("../lib/save");
    await saveFile(blob, `receipt-${r.id}.${isPdf ? "pdf" : (r.file_mime.split("/")[1] ?? "jpg").replace("jpeg", "jpg")}`);
  };
  const actions = (
    <div className="flex flex-wrap gap-2">
      {r.status === "pending" && <button className="btn btn-primary flex-1" disabled={busy} onClick={approve}>✅ اعتمد وفعّل</button>}
      {r.status === "pending" && <button className="btn btn-ghost text-red-600" disabled={busy} onClick={reject}>رفض</button>}
      {r.status === "approved" && <button className="btn btn-ghost flex-1 text-sm" onClick={() => setPaidFor("edit")}>💱 تعديل المبلغ اللي وصلك</button>}
      <button className="btn btn-ghost text-sm" title="حذف الإيصال" aria-label="حذف الإيصال" onClick={remove}>🗑</button>
    </div>
  );
  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-start gap-3">
        <button type="button" onClick={() => setOpen(true)} className="flex h-24 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--surface-2)] ring-1 ring-[var(--border)]" aria-label="عرض الإيصال">
          {!r.has_file ? <span className="muted text-[11px]">محذوف</span> : isPdf ? <span className="text-center text-xs font-bold">📄<br />PDF</span> : url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <Spinner />}
        </button>
        <div className="min-w-0 flex-1 space-y-1 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <b className="truncate">{r.tenant_name}</b>
            <span className={`chip text-[11px] ${RECEIPT_STATUS[r.status]?.[1] ?? ""}`}>{RECEIPT_STATUS[r.status]?.[0] ?? r.status}</span>
          </div>
          <div className="muted text-xs" dir="ltr" style={{ textAlign: "right" }}>{r.username ? `@${r.username}` : ""} {r.phone ? `· ${c?.flag ?? ""} ${r.phone}` : ""}</div>
          <div>{receiptWhat(r)}</div>
          <div className="font-display text-lg font-extrabold text-violet-700 dark:text-violet-300">{sarNum(r.amount)} ر.س{r.coupon_code ? <span className="mr-2 align-middle text-xs font-semibold text-emerald-700 dark:text-emerald-300">كود {r.coupon_code} {r.coupon_pct}%</span> : null}</div>
          <div className="text-xs">على <b>{r.provider_name}</b> · رقم العملية: <b dir="ltr" className="font-mono">{r.txn_ref}</b></div>
          <div className="muted text-[11px]">{fmtTime(r.created_at)}{r.reviewed_at ? ` · راجعه ${r.reviewed_by ?? ""} ${fmtTime(r.reviewed_at)}` : ""}</div>
          {r.reject_reason && <div className="text-xs text-red-600">السبب: {r.reject_reason}</div>}
          {r.status === "approved" && r.paid_currency && r.paid_currency !== "SAR" && <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">وصلك: {paidText(r)}</div>}
        </div>
      </div>
      {r.dup_count > 0 && <Alert tone="warn">⚠️ نفس ملف الإيصال أو نفس رقم العملية موجود في {r.dup_count} إيصال ثاني — تأكد قبل الاعتماد.</Alert>}
      {actions}
      <Modal open={open} onClose={() => setOpen(false)} title={`إيصال «${r.tenant_name}» — ${sarNum(r.amount)} ر.س`}>
        <ReceiptViewer url={url} isPdf={isPdf} onSave={save} />
        <div className="mt-3">{actions}</div>
      </Modal>
      <PaidModal
        r={r}
        mode={paidFor}
        rates={rates}
        onClose={() => setPaidFor(null)}
        onDone={() => {
          setPaidFor(null);
          setOpen(false);
          onDone();
        }}
      />
    </div>
  );
}

const PAID_CUR: Array<[string, string, string]> = [["SAR", "ريال سعودي", "ر.س"], ["YER", "ريال يمني (عدن)", "ر.ي"], ["YER_SAN", "ريال يمني (صنعاء)", "ر.ي صنعاء"], ["USD", "دولار", "$"]];
const curShort = (k: string) => PAID_CUR.find((x) => x[0] === k)?.[2] ?? k;
/** Halalas of SAR for what was received (same rule as the server). */
const paidSar = (cur: string, amount: number, rate: number) => (cur === "SAR" ? amount : !(rate > 0) ? NaN : cur === "USD" ? amount * rate : amount / rate);
function paidText(r: any) {
  const a = Number(r.paid_amount).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const rate = r.paid_currency === "USD" ? `1 $ = ${r.paid_rate} ر.س` : `1 ر.س = ${r.paid_rate} ${curShort(r.paid_currency)}`;
  return `${a} ${curShort(r.paid_currency)} (${rate}) = ${sarNum(r.sar_value ?? 0)} ر.س`;
}

/**
 * Approving (or correcting after approval): what the customer actually sent — in SAR, or Yemeni riyals (Aden /
 * Sana'a) or dollars with the exchange rate, so the reports total everything in SAR.
 */
function PaidModal({ r, mode, rates, onClose, onDone }: { r: any; mode: "approve" | "edit" | null; rates: Record<string, number>; onClose: () => void; onDone: () => void }) {
  const [cur, setCur] = useState("SAR");
  const [amount, setAmount] = useState("");
  const [rate, setRate] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!mode) return;
    const c0 = mode === "edit" && r.paid_currency ? r.paid_currency : "SAR";
    setCur(c0);
    setAmount(mode === "edit" && r.paid_amount ? String(r.paid_amount) : String(r.amount / 100));
    setRate(mode === "edit" && r.paid_rate ? String(r.paid_rate) : rates[c0] ? String(rates[c0]) : "");
  }, [mode]);
  const pick = (k: string) => {
    setCur(k);
    setRate(rates[k] ? String(rates[k]) : "");
    if (k === "SAR") setAmount(String(r.amount / 100));
    else setAmount("");
  };
  const toNum = (v: string) => Number(v.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[,،\s]/g, ""));
  const a = toNum(amount);
  const rt = toNum(rate);
  const sar = paidSar(cur, a, rt);
  const diff = Number.isFinite(sar) ? Math.round(sar * 100) - r.amount : 0;
  const submit = async () => {
    if (!(a > 0)) return toast("اكتب المبلغ اللي وصلك", "bad");
    if (cur !== "SAR" && !(rt > 0)) return toast("اكتب سعر الصرف", "bad");
    const paid = { currency: cur, amount: a, rate: cur === "SAR" ? null : rt };
    setBusy(true);
    try {
      if (mode === "approve") await api(`/api/owner/manual-payments/${r.id}/approve`, { body: { paid } });
      else await api(`/api/owner/manual-payments/${r.id}/paid`, { method: "PUT", body: paid });
      toast(mode === "approve" ? "تم الاعتماد ✅ ووصل العميل إشعار" : "تم الحفظ");
      onDone();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={!!mode} onClose={onClose} title={mode === "approve" ? "اعتماد الإيصال" : "المبلغ اللي وصلك"} center>
      <div className="space-y-3 text-sm">
        {mode === "approve" && <p>{r.purpose === "topup" ? "تنضاف" : "تتفعّل"} <b>{receiptWhat(r)}</b> لـ «{r.tenant_name}». المطلوب <b>{sarNum(r.amount)} ر.س</b> — تأكد إن التحويل وصل حسابك.</p>}
        <div>
          <div className="mb-1 font-semibold">بأي عملة وصلك؟</div>
          <div className="flex flex-wrap gap-2">
            {PAID_CUR.map(([k, label]) => (
              <button key={k} type="button" onClick={() => pick(k)} className={`chip cursor-pointer px-3 py-1.5 text-xs ${cur === k ? "bg-violet-600 text-white" : "bg-[var(--surface-2)]"}`}>{label}</button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="font-semibold">المبلغ اللي وصلك ({curShort(cur)})</span>
          <input className="input mt-1" inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
        </label>
        {cur !== "SAR" && (
          <label className="block">
            <span className="font-semibold">سعر الصرف</span>
            <div className="mt-1 flex items-center gap-2" dir="ltr">
              {cur === "USD" ? <span className="shrink-0">1 $ =</span> : <span className="shrink-0">1 ر.س =</span>}
              <input className="input min-w-0 flex-1" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder={cur === "USD" ? "3.75" : "0"} />
              <span className="shrink-0">{cur === "USD" ? "ر.س" : curShort(cur)}</span>
            </div>
            <span className="muted text-xs">نحفظ آخر سعر تكتبه ونقترحه المرة الجاية.</span>
          </label>
        )}
        <div className="surface-2 rounded-2xl p-3">
          يعادل: <b>{Number.isFinite(sar) && sar > 0 ? `${sar.toLocaleString("en-US", { maximumFractionDigits: 2 })} ر.س` : "—"}</b>
          {Number.isFinite(sar) && sar > 0 && diff !== 0 && <span className={`mr-2 text-xs font-semibold ${diff < 0 ? "text-red-600" : "text-emerald-700 dark:text-emerald-300"}`}>{diff < 0 ? `أقل من المطلوب بـ ${sarNum(-diff)} ر.س` : `أكثر من المطلوب بـ ${sarNum(diff)} ر.س`}</span>}
        </div>
        <div className="flex gap-2">
          <button className="btn btn-primary flex-1" disabled={busy} onClick={submit}>{busy ? "…" : mode === "approve" ? "✅ اعتمد وفعّل" : "حفظ"}</button>
          <button className="btn btn-ghost" onClick={onClose}>إلغاء</button>
        </div>
      </div>
    </Modal>
  );
}

/** The receipt large: tap to zoom (actual size, scroll to move), open it full size, or save it. */
function ReceiptViewer({ url, isPdf, onSave }: { url: string | null; isPdf: boolean; onSave: () => void }) {
  const [zoom, setZoom] = useState(false);
  if (!url) return <Spinner />;
  return (
    <div className="space-y-3">
      {isPdf ? (
        <div className="surface-2 rounded-2xl p-8 text-center text-sm">📄 الإيصال ملف PDF — افتحه بالحجم الكامل أو احفظه.</div>
      ) : (
        <div className={`rounded-2xl bg-[var(--surface-2)] ring-1 ring-[var(--border)] ${zoom ? "max-h-[70vh] overflow-auto" : "overflow-hidden"}`}>
          <img src={url} alt="الإيصال" onClick={() => setZoom(!zoom)} className={zoom ? "max-w-none cursor-zoom-out" : "mx-auto max-h-[60vh] w-auto max-w-full cursor-zoom-in object-contain"} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!isPdf && <button className="btn btn-ghost text-sm" onClick={() => setZoom(!zoom)}>{zoom ? "🔍 تصغير" : "🔍 تكبير"}</button>}
        <button className="btn btn-ghost text-sm" onClick={() => window.open(url, "_blank", "noopener")}>↗️ فتح بالحجم الكامل</button>
        <button className="btn btn-ghost text-sm" onClick={onSave}>💾 حفظ</button>
      </div>
    </div>
  );
}

const ACCOUNT_CURRENCIES: Array<[string, string]> = [["SAR", "ريال سعودي"], ["USD", "دولار"], ["YER", "ريال يمني"]];
const KIND_NAMES: Record<string, string> = { bank: "بنك", wallet: "محفظة", exchange: "صرافة" };

/** The owner's banks / wallets / exchange offices and their accounts (shown only to accounts allowed to pay by transfer). */
function TransferMethodsEditor() {
  const { data, reload } = useAsync(() => api<any[]>("/api/owner/payment-methods"), []);
  const [name, setName] = useState("");
  const [kind, setKind] = useState("wallet");
  const [logo, setLogo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      await api("/api/owner/payment-providers", { body: { name: name.trim(), kind, logo } });
      toast("تمت الإضافة — أضف حساباته الحين");
      setName("");
      setLogo(null);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const openAll = async () => {
    if (!(await askConfirm({ title: "تفتح الدفع بالتحويل لكل العملاء الحاليين؟", message: "كل عميل حالي (على «حسب الرقم») يصير يشوف البنوك والمحافظ في «اشتراكي»، حتى لو رقمه مو يمني. العملاء الجدد يبقون حسب أرقامهم. تقدر تقفلها لأي عميل من تفاصيله.", confirmLabel: "افتحها للكل" }))) return;
    try {
      const r = await api<{ count: number }>("/api/owner/manual-pay/open-all", { body: {} });
      toast(`انفتحت لـ ${r.count} عميل`);
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
      <div className="space-y-4">
        <Card title="إضافة محفظة أو بنك أو صرافة">
          <div className="space-y-3">
            <Field label="الاسم"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="مثل: محفظة جيب" /></Field>
            <Field label="النوع">
              <div className="flex gap-2">
                {Object.entries(KIND_NAMES).map(([k, l]) => (
                  <button key={k} type="button" className={`flex-1 rounded-xl border px-3 py-2 text-sm font-bold ${kind === k ? "border-violet-500 bg-violet-500/10" : "border-[var(--border)]"}`} onClick={() => setKind(k)}>{l}</button>
                ))}
              </div>
            </Field>
            <Field label="الشعار (اختياري)"><LogoPicker value={logo} onChange={setLogo} /></Field>
            <button className="btn btn-primary w-full" disabled={busy || !name.trim()} onClick={add}>{busy ? "…" : "إضافة"}</button>
          </div>
        </Card>
        <Alert tone="info">تظهر هذي الحسابات <b>فقط</b> لأصحاب أرقام اليمن (+967) داخل «اشتراكي» وشراء الرسائل الإضافية، ولمن تفتحها له من تفاصيل العميل. ما تظهر قبل التسجيل ولا لغيرهم.</Alert>
        <Card title="العملاء الحاليين">
          <p className="muted mb-3 text-sm">عملاؤك الحاليين أغلبهم يمنيين وبعضهم لسا ما أضاف رقمه؟ افتحها لهم كلهم مرة وحدة.</p>
          <button className="btn btn-ghost w-full" onClick={openAll}>افتح الدفع بالتحويل لكل العملاء الحاليين</button>
        </Card>
      </div>
      <div className="space-y-4">
        {!data ? <Spinner /> : !data.length ? <Empty title="ما فيه بنوك أو محافظ بعد" /> : data.map((p, i) => <ProviderCard key={p.id} p={p} first={i === 0} last={i === data.length - 1} reload={reload} />)}
      </div>
    </div>
  );
}

function AccountForm({ initial, onSubmit, onCancel }: { initial?: any; onSubmit: (v: any) => Promise<void>; onCancel?: () => void }) {
  const [f, setF] = useState({ holder: initial?.holder ?? "", number: initial?.number ?? "", currency: initial?.currency ?? "", note: initial?.note ?? "" });
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await onSubmit({ holder: f.holder.trim(), number: f.number.trim(), currency: f.currency || null, note: f.note.trim() || undefined });
          if (!initial) setF({ holder: "", number: "", currency: "", note: "" });
        } catch {
          /* shown by the caller */
        } finally {
          setBusy(false);
        }
      }}
    >
      <input className="input" placeholder="اسم المستلم / الحساب" value={f.holder} onChange={(e) => setF({ ...f, holder: e.target.value })} maxLength={120} required />
      <input className="input" placeholder="رقم الحساب / المحفظة" dir="ltr" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} maxLength={80} required />
      <select className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} aria-label="العملة">
        <option value="">العملة (اختياري)</option>
        {ACCOUNT_CURRENCIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      <input className="input sm:col-span-2" placeholder="ملاحظة (اختياري) — مثل: الفرع، أو «حوّل بالريال اليمني»" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} maxLength={200} />
      <div className="flex gap-2">
        <button className="btn btn-primary flex-1" disabled={busy}>{busy ? "…" : initial ? "حفظ" : "إضافة الحساب"}</button>
        {onCancel && <button type="button" className="btn btn-ghost" onClick={onCancel}>إلغاء</button>}
      </div>
    </form>
  );
}

function ProviderCard({ p, first, last, reload }: { p: any; first: boolean; last: boolean; reload: () => void }) {
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(p.name);
  const [kind, setKind] = useState(p.kind);
  const [logo, setLogo] = useState<string | null>(p.logo);
  const [editing, setEditing] = useState<number | null>(null);
  const [adding, setAdding] = useState(!p.accounts.length);
  const call = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
      throw e;
    }
  };
  const curName = (c: string | null) => ACCOUNT_CURRENCIES.find(([k]) => k === c)?.[1] ?? "أي عملة";
  return (
    <Card
      title={
        <span className="flex items-center gap-2.5">
          {p.logo ? <img src={p.logo} alt="" className="h-8 w-8 rounded-lg bg-white object-contain p-0.5 ring-1 ring-[var(--border)]" /> : <Icon name="bank" size={20} />}
          {p.name}
          <span className="chip surface-2 muted text-[11px]">{KIND_NAMES[p.kind] ?? "بنك"}</span>
        </span>
      }
      action={
        <span className="flex gap-1">
          <button className="btn btn-ghost min-h-8 px-2 text-xs" disabled={first} aria-label="تحريك لأعلى" onClick={() => call(() => api(`/api/owner/payment-providers/${p.id}/move`, { body: { dir: "up" } }), "تم").catch(() => undefined)}>↑</button>
          <button className="btn btn-ghost min-h-8 px-2 text-xs" disabled={last} aria-label="تحريك لأسفل" onClick={() => call(() => api(`/api/owner/payment-providers/${p.id}/move`, { body: { dir: "down" } }), "تم").catch(() => undefined)}>↓</button>
          <button className="btn btn-ghost min-h-8 px-2 text-xs" onClick={() => setEdit(!edit)}>تعديل</button>
          <button className="btn btn-ghost min-h-8 px-2 text-xs text-red-600" onClick={async () => (await askConfirm({ title: `حذف «${p.name}»؟`, message: "تنحذف مع كل حساباتها. الإيصالات القديمة تبقى باسمها.", confirmLabel: "حذف", danger: true })) && call(() => api(`/api/owner/payment-providers/${p.id}`, { method: "DELETE" }), "تم الحذف").catch(() => undefined)}>حذف</button>
        </span>
      }
    >
      {edit && (
        <div className="mb-4 space-y-3 rounded-2xl bg-[var(--surface-2)] p-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} aria-label="الاسم" />
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="النوع">{Object.entries(KIND_NAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </div>
          <LogoPicker value={logo} onChange={setLogo} />
          <button className="btn btn-primary w-full" onClick={() => call(() => api(`/api/owner/payment-providers/${p.id}`, { method: "PUT", body: { name: name.trim(), kind, logo } }), "تم الحفظ").then(() => setEdit(false), () => undefined)}>حفظ</button>
        </div>
      )}
      <ul className="space-y-2">
        {p.accounts.map((a: any) =>
          editing === a.id ? (
            <li key={a.id} className="rounded-2xl border border-violet-400 p-3">
              <AccountForm initial={a} onCancel={() => setEditing(null)} onSubmit={(v) => call(() => api(`/api/owner/payment-accounts/${a.id}`, { method: "PUT", body: v }), "تم الحفظ").then(() => setEditing(null))} />
            </li>
          ) : (
            <li key={a.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-xs"><span className="chip bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">{curName(a.currency)}</span><span className="muted">{a.holder}</span></div>
                <div className="font-mono font-bold" dir="ltr" style={{ textAlign: "right" }}>{a.number}</div>
                {a.note && <div className="muted text-[11px]">{a.note}</div>}
              </div>
              <button className="btn btn-ghost min-h-8 px-2 text-xs" onClick={() => setEditing(a.id)}>تعديل</button>
              <button className="btn btn-ghost min-h-8 px-2 text-xs text-red-600" onClick={async () => (await askConfirm({ title: "حذف هذا الحساب؟", confirmLabel: "حذف", danger: true })) && call(() => api(`/api/owner/payment-accounts/${a.id}`, { method: "DELETE" }), "تم الحذف").catch(() => undefined)}>حذف</button>
            </li>
          ),
        )}
      </ul>
      {adding ? (
        <div className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-3">
          <AccountForm onSubmit={(v) => call(() => api(`/api/owner/payment-providers/${p.id}/accounts`, { body: v }), "تمت إضافة الحساب")} onCancel={p.accounts.length ? () => setAdding(false) : undefined} />
        </div>
      ) : (
        <button className="btn btn-ghost mt-3 w-full text-xs" onClick={() => setAdding(true)}><Icon name="plus" size={15} />إضافة حساب آخر</button>
      )}
    </Card>
  );
}

/** Customer details: who sees the transfer methods. */
function ManualPaySelect({ t, onSaved }: { t: any; onSaved: () => void }) {
  // Two states only: open or closed. A customer never set by hand follows the number (+967 = open).
  const on = t.manual_pay === "on" || (t.manual_pay !== "off" && phoneCountry(t.phone)?.iso === "YE");
  const set = async (v: boolean) => {
    try {
      await api(`/api/owner/tenants/${t.id}/manual-pay`, { method: "PUT", body: { mode: v ? "on" : "off" } });
      toast(v ? "فُتح الدفع بالتحويل لهذا العميل" : "قُفل الدفع بالتحويل عن هذا العميل");
      onSaved();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  return (
    <div className="mt-2 rounded-2xl border border-amber-300/60 px-3 dark:border-amber-800/60">
      <Toggle checked={on} onChange={set} label="🧾 الدفع بالتحويل (المحافظ والبنوك)" description="يشوف المحافظ والبنوك في «اشتراكي» والرسائل الإضافية" />
    </div>
  );
}
