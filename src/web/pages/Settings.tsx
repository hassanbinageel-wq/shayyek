import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AccountPhoneCard } from "../components/PhoneInput";
import { TwoFactorCard } from "../components/TwoFactor";
import { AccountEmailCard } from "../components/AccountEmail";
import { ChangePasswordCard } from "../components/ChangePassword";
import { isStaff, me } from "../lib/me";
import { askText } from "../components/Confirm";
import { api } from "../api";
import { APP_VERSION, isNative, PLAY_BUILD } from "../platform";
import { Link } from "../App";
import { NotificationsCard } from "../components/NotificationsCard";
import { PushCard } from "../components/PushCard";
import { Icon } from "../components/Icon";
import { Alert, Card, Field, InfoDot, PageHeader, Spinner, Toggle, fmtTime, setTz, toast, useAsync } from "../components/ui";
import { bioUser, disableBio } from "../lib/biometric";
import { RecoveredList } from "../components/UsageCard";

const SECTIONS: Array<[string, string, string, string]> = [
  ["general", "عام", "settings", "المنطقة الزمنية واسترجاع التعليقات"],
  ["notifications", "الإشعارات", "send", "تيليجرام والتقارير والتنبيهات"],
  ["security", "الحساب والأمان", "lock", "الإيميل وكلمة المرور والتحقق بخطوتين والأجهزة وحذف البيانات"],
];
const SECTION_IDS = SECTIONS.map(([id]) => id);

/** One settings line: label + description on the right, the control on the left. */
function Row({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-52">
        <div className="font-display text-[15px] font-bold">{label}</div>
        {hint && <div className="muted mt-0.5 text-[13px]">{hint}</div>}
      </div>
      <div className="max-w-full shrink-0">{children}</div>
    </div>
  );
}

type SettingsProps = { theme: string; setTheme: (t: any) => void; onLogout: () => void; username: string };

export function SettingsPage(props: SettingsProps) {
  return isStaff() ? <StaffSettings {...props} /> : <HolderSettings {...props} />;
}

/** A staff login: only its own sign-in settings (the account's settings belong to the account holder). */
function StaffSettings({ onLogout, username }: SettingsProps) {
  return (
    <div className="space-y-5">
      <PageHeader title="حسابي" subtitle={`أنت داخل كمستخدم مضاف (${username}) — إعدادات الحساب الكاملة عند صاحب الحساب.`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <PushCard />
        <AccountEmailCard />
        <ChangePasswordCard />
        <TwoFactorCard />
        <Card title="الجلسة">
          <button className="btn btn-ghost" onClick={onLogout}><Icon name="logout" size={17} />تسجيل الخروج</button>
        </Card>
      </div>
    </div>
  );
}

function HolderSettings({ onLogout, username }: SettingsProps) {
  const { data, loading, reload } = useAsync(() => api("/api/settings"), []);
  const [s, setS] = useState<any>(null);
  // One section at a time; the choice is kept in the address (#/settings?tab=security) and for next time.
  const [active, setActive] = useState(() => {
    const fromUrl = new URLSearchParams(location.hash.split("?")[1] ?? "").get("tab");
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("hsn_settings_tab");
    } catch {
      /* private mode */
    }
    return [fromUrl, saved].find((x) => x && SECTION_IDS.includes(x)) ?? "general";
  });
  const [dirty, setDirty] = useState(false);
  const [showRecovered, setShowRecovered] = useState(false);
  useEffect(() => {
    if (data) setS(data.settings);
  }, [data]);
  const zones = useMemo(() => {
    try {
      return (Intl as any).supportedValuesOf?.("timeZone") as string[] | undefined;
    } catch {
      return undefined;
    }
  }, []);

  if (loading || !s) return <Spinner />;
  const edit = (patch: Record<string, unknown>) => {
    setS({ ...s, ...patch });
    setDirty(true);
  };

  const save = async () => {
    try {
      await api("/api/settings", {
        method: "PUT",
        body: {
          timezone: s.timezone,
          retention_days: Number(s.retention_days),
          dedup_retention_days: Number(s.dedup_retention_days),
          any_reply_counts_as_start: !!s.any_reply_counts_as_start,
          auto_recover_comments: s.auto_recover_comments !== false,
        },
      });
      setTz(s.timezone);
      setDirty(false);
      toast("تم الحفظ — تقدر تسترجع التعديل من السجل");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  const del = async (scope: string, label: string) => {
    const c = await askText({ title: `${label}؟`, message: "ما يمكن التراجع عن الحذف.", label: "للتأكيد اكتب DELETE", expect: "DELETE", confirmLabel: label, danger: true });
    if (c !== "DELETE") return;
    try {
      await api("/api/data/delete", { body: { scope, confirm: "DELETE" } });
      toast("تم الحذف");
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  const go = (id: string) => {
    setActive(id);
    try {
      localStorage.setItem("hsn_settings_tab", id);
    } catch {
      /* private mode */
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const section = SECTIONS.find(([id]) => id === active)!;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold leading-tight sm:text-[26px]">الإعدادات</h1>
          <p className="muted mt-1 text-sm">تحكم بسلوك النظام والإشعارات والحساب · مسجّل كـ {username}</p>
        </div>
        <button className="btn btn-primary" onClick={save} disabled={!dirty}>
          <Icon name="check" size={18} />{dirty ? "حفظ التغييرات" : "لا توجد تغييرات"}
        </button>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
        <nav className="card h-fit min-w-0 p-2 lg:sticky lg:top-20" aria-label="أقسام الإعدادات">
          {/* Faded left edge on phones: more sections are a swipe away. */}
          <div className="flex gap-1 overflow-x-auto [mask-image:linear-gradient(to_right,transparent,black_40px)] lg:flex-col lg:[mask-image:none]">
            {SECTIONS.map(([id, label, icon]) => (
              <button key={id} onClick={() => go(id)} aria-current={active === id ? "page" : undefined} className={`nav-link shrink-0 ${active === id ? "on" : ""}`}>
                <Icon name={icon} size={19} />
                {label}
              </button>
            ))}
          </div>
        </nav>

        <div className="min-w-0 space-y-4">
          <div className="hidden lg:block">
            <h2 className="font-display text-lg font-extrabold">{section[1]}</h2>
            <p className="muted text-sm">{section[3]}</p>
          </div>
          {active === "general" && <section id="set-general" className="max-w-3xl">
            <Card title="عام" className="h-full">
              <div className="divide-y divide-[var(--border)]">
                <Row label="المنطقة الزمنية" hint="الأوقات تُعرض بهذه المنطقة">
                  {zones ? (
                    <select className="input !w-48" dir="ltr" value={s.timezone} onChange={(e) => edit({ timezone: e.target.value })} aria-label="المنطقة الزمنية">
                      {!zones.includes(s.timezone) && <option value={s.timezone}>{s.timezone}</option>}
                      {zones.map((z) => <option key={z} value={z}>{z}</option>)}
                    </select>
                  ) : (
                    <input className="input !w-48" dir="ltr" value={s.timezone} onChange={(e) => edit({ timezone: e.target.value })} aria-label="المنطقة الزمنية" />
                  )}
                </Row>
                <Toggle
                  checked={!!s.any_reply_counts_as_start}
                  onChange={(v) => edit({ any_reply_counts_as_start: v })}
                  label={<span className="inline-flex items-center gap-1.5">أي رد يُعد «ابدأ»<InfoDot text="في الأتمتة اللي تطلب من الشخص يرد في الخاص قبل ما يوصله المحتوى: لو مفعّل، أي رد منه (حتى «تم» أو إيموجي) يكمّل المسار. لو مطفأ، لازم يكتب «ابدأ» بالضبط. وينطبق نفس الشيء على «تحقق» في دعوة المتابعة." /></span>}
                  description="يكمل المسار حتى لو ما كتب «ابدأ» بالضبط"
                />
                <Toggle
                  checked={s.auto_recover_comments !== false}
                  onChange={(v) => edit({ auto_recover_comments: v })}
                  label={<span className="inline-flex items-center gap-1.5">استرجاع التعليقات الفائتة<InfoDot text="أحيانًا ما توصلنا بعض التعليقات من Meta. كل ساعة يراجع النظام تعليقات منشورات أتمتتك النشطة في آخر 7 أيام، ويرد على اللي فاتت حسب قواعد الأتمتة، بدون تكرار على من سبق الرد عليه. Meta تسمح بالرد الخاص على التعليق خلال 7 أيام فقط." /></span>}
                  description="كل ساعة، خلال 7 أيام (التعليقات اللي ما وصلت من Meta)"
                />
                <button type="button" className="btn btn-ghost self-start" onClick={() => setShowRecovered(true)}>📋 عرض التعليقات المسترجعة</button>
                {showRecovered && <RecoveredList onClose={() => setShowRecovered(false)} />}
              </div>
            </Card>
            {!isStaff() && <AiRepliesCard />}
          </section>}

          {active === "notifications" && <section id="set-notifications" className="max-w-3xl space-y-4">
            <PushCard />
            <MonthlyReportCard />
            <NotificationsCard />
          </section>}

          {active === "security" && <section id="set-security" className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-2">
            {!isStaff() && !me.is_owner && <AccountPhoneCard />}
            <AccountEmailCard />
            <ChangePasswordCard />
            <TwoFactorCard />
            <Card title="الأجهزة والجلسة" className="h-full">
              <div className="flex flex-wrap gap-2">
                <Link to="/connection" className="btn btn-ghost"><Icon name="link" size={17} />إدارة الربط والتشخيص</Link>
                <button className="btn btn-ghost" onClick={async () => { await api("/api/auth/sessions/revoke-others", { body: {} }); toast("تم تسجيل الخروج من الأجهزة الأخرى"); }}>
                  <Icon name="shield" size={17} />إنهاء الجلسات الأخرى
                </button>
                <button className="btn btn-ghost" onClick={onLogout}><Icon name="logout" size={17} />تسجيل الخروج</button>
              </div>
              {isNative && <BiometricRow />}
              <KnownDevices />
              <div className="muted mt-4 border-t border-[var(--border)] pt-4 text-sm">
                الإصدار: واجهة <b>{APP_VERSION}</b> ({isNative ? "Android" : "ويب/PWA"}) · خادم <b>{data.app_version}</b>
                {!PLAY_BUILD && <Link to="/download" className="mr-2 font-semibold text-violet-600 underline dark:text-violet-300">تنزيل أحدث APK</Link>}
              </div>
            </Card>
            {!me.is_owner && <DeleteAccountCard onDeleted={onLogout} />}
            {/* The privacy policy, terms and Meta's data-deletion page promise this from the settings. */}
            <Card title="حذف البيانات" className="h-full">
              <Alert tone="warn">الحذف نهائي ولا يمكن استرجاعه من السجل. مفاتيح منع التكرار للإجراءات المعلّقة تبقى لحماية الناس من الرسائل المكررة.</Alert>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn btn-ghost text-sm" onClick={() => del("demo", "حذف بيانات التجربة")}>حذف بيانات التجربة</button>
                <button className="btn btn-ghost text-sm" onClick={() => del("logs", "مسح نصوص السجلات")}>مسح نصوص السجلات</button>
                <button className="btn btn-danger text-sm" onClick={() => del("all_personal", "حذف كل البيانات الشخصية")}>حذف كل البيانات الشخصية</button>
              </div>
            </Card>
          </section>}
        </div>
      </div>
      {dirty && (
        <div className="fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 lg:bottom-6" role="region" aria-label="تغييرات غير محفوظة">
          <div className="card flex w-full max-w-lg items-center gap-3 px-4 py-3 shadow-xl">
            <span className="min-w-0 flex-1 text-sm font-semibold">عندك تغييرات ما انحفظت</span>
            <button className="btn btn-ghost min-h-10 text-sm" onClick={() => { setS(data.settings); setDirty(false); }}>تراجع</button>
            <button className="btn btn-primary min-h-10 text-sm" onClick={save}>حفظ</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** «حذف حسابي»: the account and all of its data, for good (Google Play requires it inside the app). */
function DeleteAccountCard({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await api("/api/account/delete", { body: { password, confirm } });
      toast("انحذف حسابك وكل بياناته");
      onDeleted();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="حذف حسابي" className="h-full">
      <p className="muted text-sm">ينحذف حسابك وكل بياناته نهائيًا: الحسابات المربوطة، والأتمتة، والرسائل، والسحوبات، وبيانات المتجر، والمستخدمين، وطلبات الدعم. ما يمكن التراجع، والأيام المتبقية من اشتراكك تروح.</p>
      {!open ? (
        <button className="btn btn-danger mt-3 text-sm" onClick={() => setOpen(true)}>حذف حسابي نهائيًا</button>
      ) : (
        <div className="mt-3 space-y-2">
          <Field label="كلمة المرور"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="للتأكيد اكتب: حذف حسابي"><input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="حذف حسابي" /></Field>
          <div className="flex gap-2">
            <button className="btn btn-danger text-sm" disabled={busy || !password || confirm.trim() !== "حذف حسابي"} onClick={go}>{busy ? "…" : "احذف حسابي"}</button>
            <button className="btn btn-ghost text-sm" onClick={() => { setOpen(false); setPassword(""); setConfirm(""); }}>إلغاء</button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Android app: fingerprint sign-in is switched on from the login screen; here it can be switched off. */
function BiometricRow() {
  const [user, setUser] = useState(() => bioUser());
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] p-3">
      <Icon name="fingerprint" size={22} className="text-violet-600" />
      <span className="flex-1 text-sm">
        <b className="block">الدخول بالبصمة</b>
        <span className="muted text-xs">{user ? `مفعّل على هذا الجوال (${user})` : "غير مفعّل — سجّل الخروج ثم ادخل بكلمة المرور وبيسألك عن التفعيل"}</span>
      </span>
      {user && (
        <button className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={async () => { await disableBio(); setUser(null); toast("أُوقف الدخول بالبصمة"); }}>إيقاف</button>
      )}
    </div>
  );
}

/** «الردود الذكية»: Claude words the public reply under comments, from the automation's own replies and this description. */
function AiRepliesCard() {
  const { data, reload } = useAsync(() => api<{ open: boolean; configured: boolean; settings: { enabled: boolean; business: string } }>("/api/ai").catch(() => null), []);
  const [business, setBusiness] = useState<string | null>(null);
  const [comment, setComment] = useState("كم السعر؟ وهل يوصل للرياض؟");
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data?.open) return null;
  const desc = business ?? data.settings.business;
  const save = async (enabled: boolean) => {
    try {
      await api("/api/ai", { method: "PUT", body: { enabled, business: desc } });
      toast(enabled ? "تم التشغيل — Claude يكتب الردود العامة على التعليقات" : "تم الحفظ");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const tryIt = async () => {
    setBusy(true);
    setReply(null);
    try {
      setReply((await api<{ reply: string }>("/api/ai/try", { body: { comment, business: desc } })).reply);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="🤖 الردود الذكية (Claude)">
      <div className="space-y-3 text-sm">
        {!data.configured && <Alert tone="warn">الخدمة لسا ما تفعّلت على الخادم — تقدر تجهّز وصف نشاطك الحين.</Alert>}
        <Toggle checked={data.settings.enabled} onChange={save} label="Claude يكتب الرد العام على التعليقات" description="رد مختلف كل مرة وباللهجة السعودية، على نفس أسلوب ردودك في الأتمتة. إذا تعذّر، يُرسل ردك الثابت." />
        <Field label="عن نشاطك" hint="اكتب اللي تبغى Claude يعرفه: وش تبيع، المدن اللي توصل لها، أوقات العمل… ما يخترع معلومات من عنده.">
          <textarea className="input min-h-24" maxLength={1500} placeholder="متجر قهوة مختصة في الرياض، نوصل لكل مدن المملكة خلال 2-4 أيام، والطلب من الموقع." value={desc} onChange={(e) => setBusiness(e.target.value)} />
        </Field>
        {business !== null && business !== data.settings.business && <button className="btn btn-ghost text-xs" onClick={() => save(data.settings.enabled)}>حفظ الوصف</button>}
        <div className="surface-2 space-y-2 rounded-xl p-3">
          <div className="text-xs font-bold">جرّب قبل التشغيل</div>
          <div className="flex gap-2">
            <input className="input !min-h-9 flex-1 !py-1 text-sm" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} aria-label="تعليق للتجربة" />
            <button className="btn btn-primary !min-h-9 px-4 text-sm" disabled={busy || !comment.trim() || !data.configured} onClick={tryIt}>{busy ? "…" : "جرّب"}</button>
          </div>
          {reply && <div className="rounded-xl bg-[var(--surface)] p-2.5 text-sm">💬 {reply}</div>}
        </div>
        <p className="muted text-xs">يرسل لـ Anthropic نص التعليق ووصف نشاطك فقط، عشان يكتب الرد.</p>
      </div>
    </Card>
  );
}

const COUNTRY_AR: Record<string, string> = { SA: "السعودية", YE: "اليمن", AE: "الإمارات", KW: "الكويت", QA: "قطر", BH: "البحرين", OM: "عُمان", EG: "مصر", JO: "الأردن", IQ: "العراق", TR: "تركيا", US: "أمريكا", GB: "بريطانيا" };

/** The devices this login has used; a login from a new one is told by email (the bell only without a confirmed one). */
function KnownDevices() {
  const { data } = useAsync(() => api<Array<{ label: string; country: string | null; first_seen_at: number; last_seen_at: number }>>("/api/auth/devices").catch(() => []), []);
  if (!data?.length) return null;
  return (
    <div className="mt-4 border-t border-[var(--border)] pt-4">
      <div className="mb-2 text-sm font-bold">الأجهزة اللي دخلت منها</div>
      <ul className="space-y-1.5 text-sm">
        {data.map((d, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-2">
            <span>{d.label}{d.country ? <span className="muted"> · {COUNTRY_AR[d.country] ?? d.country}</span> : null}</span>
            <span className="muted text-xs">آخر دخول {fmtTime(d.last_seen_at)}</span>
          </li>
        ))}
      </ul>
      <p className="muted mt-2 text-xs">🔐 أي دخول من جهاز جديد يوصلك عنه إيميل على إيميلك المؤكَّد (وإذا ما عندك إيميل مؤكَّد يوصلك إشعار هنا). إذا شفت جهاز ما تعرفه: غيّر كلمة المرور واضغط «إنهاء الجلسات الأخرى».</p>
    </div>
  );
}

/** «كم جابت لك شيّك» by email every 30 days from the subscription (to the account's confirmed email). */
function MonthlyReportCard() {
  const { data, reload } = useAsync(() => api<{ enabled: boolean }>("/api/settings/monthly-report").catch(() => null), []);
  if (!data) return null;
  return (
    <Card title="📧 التقرير الشهري بالإيميل">
      <Toggle
        checked={data.enabled}
        onChange={async (v) => {
          try {
            await api("/api/settings/monthly-report", { method: "PUT", body: { enabled: v } });
            toast(v ? "بيوصلك التقرير كل 30 يوم ✅" : "تم إيقاف التقرير الشهري");
            reload();
          } catch (e: any) {
            toast(e.message, "bad");
          }
        }}
        label="«كم جابت لك شيّك» كل 30 يوم"
        description="يوصلك على إيميلك المؤكَّد يوم ما تتجدد رسائل باقتك (كل 30 يوم من تاريخ اشتراكك): كم شخص ردّت عليه شيّك، والوقت اللي وفّرته، والضغطات والطلبات، وأفضل أتمتة."
      />
    </Card>
  );
}
