import { useEffect, useMemo, useState } from "react";
import { AccountPhoneCard } from "../components/PhoneInput";
import { TwoFactorCard } from "../components/TwoFactor";
import { AccountEmailCard } from "../components/AccountEmail";
import { ChangePasswordCard } from "../components/ChangePassword";
import { isStaff, me } from "../lib/me";
import { askText } from "../components/Confirm";
import { api } from "../api";
import { APP_VERSION, isNative, PLAY_BUILD } from "../platform";
import { Link, navigate } from "../App";
import { normText } from "../lib/text";
import { TelegramReports, TelegramSettings } from "../components/NotificationsCard";
import { PushCard, PushSwitch, usePush } from "../components/PushCard";
import { Icon } from "../components/Icon";
import { Alert, Card, Field, InfoDot, Modal, PageHeader, SettingGroup, SettingRow, Spinner, Toggle, fmtTime, setTz, toast, useAsync } from "../components/ui";
import { bioUser, disableBio } from "../lib/biometric";
import { RecoveredList } from "../components/UsageCard";

type SectionId = "general" | "notifications" | "reports" | "security" | "devices" | "data";
/** Icon colour of each section, and the words its lines are found by. */
const SECTIONS: Array<{ id: SectionId; label: string; icon: string; tint: string; desc: string; items: string[] }> = [
  { id: "general", label: "عام", icon: "settings", tint: "bg-violet-500/10 text-violet-600 dark:text-violet-300", desc: "المنطقة الزمنية وسلوك الردود", items: ["المنطقة الزمنية والوقت", "أي رد يُعد «ابدأ»", "استرجاع التعليقات الفائتة"] },
  { id: "notifications", label: "الإشعارات", icon: "bell", tint: "bg-pink-500/10 text-pink-600 dark:text-pink-300", desc: "الجهاز وتيليجرام", items: ["إشعارات هذا الجهاز", "تيليجرام: ربط البوت", "تنبيه انقطاع الربط", "تنبيه فشل الرسائل", "تنبيه الحد المجاني", "تنبيه المخزون", "تنبيه التفاعل الكبير", "إشعار متابع جديد", "إشعار تسليم المحتوى"] },
  { id: "reports", label: "التقارير", icon: "report", tint: "bg-blue-500/10 text-blue-600 dark:text-blue-300", desc: "شهري بالإيميل، يومي، أسبوعي", items: ["التقرير الشهري بالإيميل", "التقرير اليومي", "التقرير الأسبوعي", "ساعة إرسال التقرير"] },
  { id: "security", label: "الدخول والأمان", icon: "lock", tint: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300", desc: "كلمة المرور والتحقق بخطوتين", items: ["رقم الجوال", "الإيميل واسترجاع الحساب", "تغيير كلمة المرور", "التحقق بخطوتين", "رموز الاسترداد"] },
  { id: "devices", label: "الأجهزة والجلسات", icon: "smartphone", tint: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-300", desc: "الأجهزة اللي دخلت منها", items: ["الأجهزة اللي دخلت منها", "إنهاء الجلسات الأخرى", "تسجيل الخروج", "الدخول بالبصمة", "إدارة الربط والتشخيص", "إصدار التطبيق"] },
  { id: "data", label: "البيانات والحذف", icon: "trash", tint: "bg-red-500/10 text-red-600 dark:text-red-300", desc: "بيانات التجربة والسجلات والحساب", items: ["حذف بيانات التجربة", "مسح نصوص السجلات", "حذف البيانات الشخصية", "حذف حسابي"] },
];

const GOOD = "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300";
const WARN = "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300";
const PLAIN = "surface-2 muted";

const CITY_AR: Record<string, string> = { "Asia/Riyadh": "الرياض", "Asia/Aden": "عدن", "Asia/Dubai": "دبي", "Asia/Kuwait": "الكويت", "Asia/Qatar": "قطر", "Asia/Bahrain": "البحرين", "Asia/Muscat": "مسقط", "Asia/Baghdad": "بغداد", "Asia/Amman": "عمّان", "Africa/Cairo": "القاهرة", "Europe/Istanbul": "إسطنبول", "Europe/London": "لندن" };

/** The section in the address (#/settings?tab=security), so the phone's back button returns to the list of sections. */
const tabFromUrl = (): SectionId | null => {
  const tab = new URLSearchParams(location.hash.split("?")[1] ?? "").get("tab");
  return SECTIONS.find((x) => x.id === tab)?.id ?? null;
};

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
  const [active, setActive] = useState(tabFromUrl);
  const [q, setQ] = useState("");
  const push = usePush();
  const quiet = <T,>(path: string) => () => api<T>(path).catch(() => null);
  const monthly = useAsync(quiet<{ enabled: boolean }>("/api/settings/monthly-report"), []);
  const totp = useAsync(quiet<{ enabled: boolean }>("/api/auth/totp"), []);
  const email = useAsync(quiet<{ email: string | null; verified: boolean }>("/api/account/email"), []);
  const devices = useAsync(quiet<Device[]>("/api/auth/devices"), []);
  const ai = useAsync(quiet<AiData>("/api/ai"), []);
  useEffect(() => {
    const h = () => {
      setActive(tabFromUrl());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  if (loading && !data) return <Spinner />;
  if (!data) return <Alert tone="bad">ما قدرنا نحمّل الإعدادات — حدّث الصفحة.</Alert>;

  const go = (id: SectionId) => {
    setQ("");
    navigate(`/settings?tab=${id}`);
  };
  const n = devices.data?.length ?? 0;
  const zone: string = data.settings.timezone;
  const state: Partial<Record<SectionId, [string, string] | null | false>> = {
    general: [CITY_AR[zone] ?? zone.split("/").pop()!.replace(/_/g, " "), GOOD],
    notifications: push.state?.available && (push.state.on ? ["جهازك شغّال", GOOD] : ["جهازك مطفأ", WARN]),
    reports: monthly.data && (monthly.data.enabled ? ["الشهري مفعّل", GOOD] : ["الشهري مطفأ", PLAIN]),
    security: email.data && totp.data && (!email.data.verified ? [email.data.email ? "أكّد إيميلك" : "أضف إيميلك", WARN] : totp.data.enabled ? ["محمي", GOOD] : ["فعّل الخطوتين", WARN]),
    devices: n > 0 && [n === 1 ? "جهاز واحد" : n === 2 ? "جهازين" : `${n} ${n <= 10 ? "أجهزة" : "جهاز"}`, GOOD],
  };
  const chip = (id: SectionId, cls = "") => {
    const x = state[id];
    return x ? <span className={`shrink-0 ${cls}`}><span className={`chip ${x[1]}`}>{x[0]}</span></span> : null;
  };
  const tile = (x: (typeof SECTIONS)[number], size = "size-11") => <span className={`grid ${size} shrink-0 place-items-center rounded-2xl ${x.tint}`}><Icon name={x.icon} size={22} /></span>;

  const section = SECTIONS.find((x) => x.id === active);
  if (section)
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => navigate("/settings")}><Icon name="chev" size={16} className="-rotate-90" />الإعدادات</button>
          {chip(section.id, "sm:hidden")}
        </div>
        <header className="flex items-center gap-3 sm:rounded-2xl sm:border sm:border-[var(--border)] sm:bg-[var(--surface)] sm:p-4">
          {tile(section, "size-12")}
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-extrabold leading-tight">{section.label}</h1>
            <p className="muted text-sm">{section.desc}</p>
          </div>
          {chip(section.id, "hidden sm:block")}
        </header>
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
          {section.id === "general" && <GeneralSection settings={data.settings} onSaved={reload} ai={ai.data ?? null} reloadAi={ai.reload} />}
          {section.id === "notifications" && <TelegramSettings device={<SettingGroup title="📱 هذا الجهاز"><PushSwitch push={push} /></SettingGroup>} />}
          {section.id === "reports" && (
            <>
              {monthly.data && <MonthlyReport enabled={monthly.data.enabled} reload={monthly.reload} email={email.data ?? null} openSecurity={() => go("security")} />}
              <TelegramReports openNotifications={() => go("notifications")} />
            </>
          )}
          {section.id === "security" && <SecuritySection email={email.data ?? null} reloadEmail={email.reload} onTotp={totp.reload} openDevices={() => go("devices")} />}
          {section.id === "devices" && <DevicesSection devices={devices.data ?? []} appVersion={data.app_version} onLogout={onLogout} />}
          {section.id === "data" && <DataSection onDeleted={onLogout} />}
        </div>
      </div>
    );

  const nq = normText(q);
  const hidden = me.is_owner ? ["رقم الجوال", "حذف حسابي"] : [];
  const found = nq
    ? SECTIONS.flatMap((x) => [...x.items, ...(x.id === "general" && ai.data?.open ? ["الردود الذكية"] : [])].filter((i) => !hidden.includes(i) && (normText(i).includes(nq) || normText(x.label).includes(nq))).map((i) => ({ x, i })))
    : [];
  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-extrabold leading-tight sm:text-[26px]">الإعدادات</h1>
        <p className="muted mt-1 text-sm">مسجّل كـ <bdi>{username}</bdi></p>
      </header>
      <div className="relative">
        <span className="muted pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"><Icon name="search" size={18} /></span>
        <input className="input pr-11" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث: الإشعارات، كلمة المرور…" aria-label="ابحث في الإعدادات" />
      </div>
      {nq ? (
        <div className="card divide-y divide-[var(--border)] overflow-hidden">
          {!found.length && <p className="muted p-5 text-center text-sm">ما لقينا شي بهذا الاسم</p>}
          {found.map(({ x, i }) => (
            <button key={x.id + i} type="button" onClick={() => go(x.id)} className="flex w-full items-center gap-3 p-3 text-right transition hover:bg-[var(--surface-2)]">
              {tile(x)}
              <span className="min-w-0 flex-1"><b className="block text-sm">{i}</b><span className="muted text-xs">{x.label}</span></span>
              <Icon name="chev" size={16} className="rotate-90" />
            </button>
          ))}
        </div>
      ) : (
        <nav className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3" aria-label="أقسام الإعدادات">
          {SECTIONS.map((x) => {
            const st = state[x.id];
            return (
              <button key={x.id} type="button" onClick={() => go(x.id)} className="card flex min-w-0 flex-col p-4 text-right transition hover:border-violet-400 sm:p-5">
                <span className="flex items-center justify-between gap-2">{tile(x)}{chip(x.id, "hidden sm:block")}</span>
                <span className="font-display mt-3 block text-[15px] font-extrabold sm:mt-4 sm:text-lg">{x.label}</span>
                <span className="muted mt-0.5 hidden text-sm sm:block">{x.desc}</span>
                <span className={`mt-0.5 block text-xs sm:hidden ${st && st[1] === WARN ? "font-semibold text-amber-700 dark:text-amber-400" : "muted"}`}>{st ? st[0] : x.desc}</span>
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}

function GeneralSection({ settings, onSaved, ai, reloadAi }: { settings: any; onSaved: () => void; ai: AiData | null; reloadAi: () => void }) {
  const [s, setS] = useState<any>(settings);
  const [showRecovered, setShowRecovered] = useState(false);
  const zones = useMemo(() => {
    try {
      return (Intl as any).supportedValuesOf?.("timeZone") as string[] | undefined;
    } catch {
      return undefined;
    }
  }, []);
  // Each change is saved on its own; a refused one goes back to what it was.
  const save = async (key: string, value: unknown) => {
    const before = s[key];
    if (before === value) return;
    setS((x: any) => ({ ...x, [key]: value }));
    try {
      await api("/api/settings", { method: "PUT", body: { [key]: value } });
      if (key === "timezone") setTz(value as string);
      toast("تم الحفظ — تقدر تسترجع التعديل من السجل");
      onSaved();
    } catch (e: any) {
      setS((x: any) => ({ ...x, [key]: before }));
      toast(e.message, "bad");
    }
  };
  return (
    <>
      <SettingGroup title="🌍 الوقت والردود">
        <SettingRow label="المنطقة الزمنية" hint="الأوقات تُعرض بهذه المنطقة">
          {zones ? (
            <select className="input !w-40 sm:!w-48" dir="ltr" value={s.timezone} onChange={(e) => save("timezone", e.target.value)} aria-label="المنطقة الزمنية">
              {!zones.includes(s.timezone) && <option value={s.timezone}>{s.timezone}</option>}
              {zones.map((z) => <option key={z} value={z}>{z}</option>)}
            </select>
          ) : (
            <input className="input !w-40 sm:!w-48" dir="ltr" key={s.timezone} defaultValue={s.timezone} onBlur={(e) => save("timezone", e.target.value.trim())} aria-label="المنطقة الزمنية" />
          )}
        </SettingRow>
        <Toggle
          checked={!!s.any_reply_counts_as_start}
          onChange={(v) => save("any_reply_counts_as_start", v)}
          label={<span className="inline-flex items-center gap-1.5">أي رد يُعد «ابدأ»<InfoDot text="في الأتمتة اللي تطلب من الشخص يرد في الخاص قبل ما يوصله المحتوى: لو مفعّل، أي رد منه (حتى «تم» أو إيموجي) يكمّل المسار. لو مطفأ، لازم يكتب «ابدأ» بالضبط. وينطبق نفس الشيء على «تحقق» في دعوة المتابعة." /></span>}
          description="يكمل المسار حتى لو ما كتب «ابدأ» بالضبط"
        />
      </SettingGroup>
      <SettingGroup title="💬 التعليقات الفائتة">
        <Toggle
          checked={s.auto_recover_comments !== false}
          onChange={(v) => save("auto_recover_comments", v)}
          label={<span className="inline-flex items-center gap-1.5">استرجاع التعليقات الفائتة<InfoDot text="أحيانًا ما توصلنا بعض التعليقات من Meta. كل ساعة يراجع النظام تعليقات منشورات أتمتتك النشطة في آخر 7 أيام، ويرد على اللي فاتت حسب قواعد الأتمتة، بدون تكرار على من سبق الرد عليه. Meta تسمح بالرد الخاص على التعليق خلال 7 أيام فقط." /></span>}
          description="كل ساعة، خلال 7 أيام (التعليقات اللي ما وصلت من Meta)"
        />
        <SettingRow label="التعليقات المسترجعة" hint="اللي رجعناها ورد عليها النظام">
          <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => setShowRecovered(true)}>عرض</button>
        </SettingRow>
      </SettingGroup>
      {ai?.open && <AiRepliesCard data={ai} reload={reloadAi} />}
      {showRecovered && <RecoveredList onClose={() => setShowRecovered(false)} />}
    </>
  );
}

function SecuritySection({ email, reloadEmail, onTotp, openDevices }: { email: { email: string | null; verified: boolean } | null; reloadEmail: () => void; onTotp: () => void; openDevices: () => void }) {
  const withPhone = !me.is_owner;
  const phone = useAsync(() => (withPhone ? api<{ phone: string | null }>("/api/account/phone").catch(() => null) : Promise.resolve(null)), []);
  const [edit, setEdit] = useState<"phone" | "email" | "password" | null>(null);
  const change = (what: "phone" | "email" | "password", label = "تغيير") => <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => setEdit(what)}>{label}</button>;
  const close = () => {
    setEdit(null);
    reloadEmail();
  };
  return (
    <>
      <SettingGroup title="👤 بيانات الدخول">
        {withPhone && (
          <SettingRow label="رقم الجوال" hint={phone.data?.phone ? <bdi dir="ltr">{phone.data.phone}</bdi> : "نتواصل معك عليه بخصوص حسابك فقط"}>
            {change("phone", phone.data?.phone ? "تغيير" : "إضافة")}
          </SettingRow>
        )}
        <SettingRow
          label="الإيميل"
          hint={email?.email ? <><bdi dir="ltr" className="break-all">{email.email}</bdi> · {email.verified ? <span className="text-emerald-700 dark:text-emerald-400">مؤكَّد</span> : <span className="text-amber-700 dark:text-amber-400">غير مؤكَّد</span>}</> : "تسترجع به حسابك لو نسيت كلمة المرور"}
        >
          {change("email", !email?.email ? "إضافة" : email.verified ? "تغيير" : "تأكيد")}
        </SettingRow>
        <SettingRow label="كلمة المرور" hint="غيّرها إذا شكّيت فيها">{change("password")}</SettingRow>
      </SettingGroup>
      <SettingGroup title="🛡️ الحماية">
        <TwoFactorCard rows onChanged={onTotp} />
        <SettingRow label="تنبيه الدخول الجديد" hint={email?.verified ? "يوصلك إيميل لو دخل جهاز جديد" : "يوصلك إشعار هنا، وإذا أكّدت إيميلك يوصلك عليه"}>
          <span className={`chip ${GOOD}`}>شغّال</span>
        </SettingRow>
        <SettingRow label="الأجهزة والجلسات" hint="شف من دخل حسابك وأنهِ الجلسات الأخرى">
          <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={openDevices}>عرض</button>
        </SettingRow>
      </SettingGroup>
      <Modal open={!!edit} onClose={close} center title={edit === "phone" ? "رقم الجوال" : edit === "email" ? "الإيميل" : "تغيير كلمة المرور"}>
        {edit === "phone" && <AccountPhoneCard bare onDone={() => { setEdit(null); phone.reload(); }} />}
        {edit === "email" && <AccountEmailCard bare onVerified={close} />}
        {edit === "password" && <ChangePasswordCard bare onDone={() => setEdit(null)} />}
      </Modal>
    </>
  );
}

function DevicesSection({ devices, appVersion, onLogout }: { devices: Device[]; appVersion: string; onLogout: () => void }) {
  const [busy, setBusy] = useState(false);
  const revoke = async () => {
    setBusy(true);
    try {
      await api("/api/auth/sessions/revoke-others", { body: {} });
      toast("تم تسجيل الخروج من الأجهزة الأخرى");
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SettingGroup title="📱 الأجهزة اللي دخلت منها">
        {!devices.length && <p className="muted text-sm">ما فيه أجهزة مسجّلة بعد.</p>}
        {devices.map((d, i) => (
          <SettingRow key={i} label={d.label} hint={`${d.country ? `${COUNTRY_AR[d.country] ?? d.country} · ` : ""}آخر دخول ${fmtTime(d.last_seen_at)}`} />
        ))}
        <p className="muted text-xs">🔐 أي دخول من جهاز جديد يوصلك عنه إيميل على إيميلك المؤكَّد (وإذا ما عندك إيميل مؤكَّد يوصلك إشعار هنا). إذا شفت جهاز ما تعرفه: غيّر كلمة المرور واضغط «إنهاء الجلسات الأخرى».</p>
      </SettingGroup>
      <SettingGroup title="🔑 الجلسة">
        <SettingRow label="إنهاء الجلسات الأخرى" hint="يطلع حسابك من كل الأجهزة إلا هذا"><button className="btn btn-ghost min-h-10 text-sm" disabled={busy} onClick={revoke}>إنهاء</button></SettingRow>
        <SettingRow label="تسجيل الخروج" hint="من هذا الجهاز فقط"><button className="btn btn-ghost min-h-10 text-sm" onClick={onLogout}><Icon name="logout" size={16} />خروج</button></SettingRow>
        {isNative && <BiometricRow />}
        <SettingRow label="الربط والتشخيص" hint="حالة الحسابات المربوطة"><Link to="/connection" className="btn btn-ghost min-h-10 text-sm">فتح</Link></SettingRow>
        <p className="muted text-sm">
          الإصدار: واجهة <b>{APP_VERSION}</b> ({isNative ? "Android" : "ويب/PWA"}) · خادم <b>{appVersion}</b>
          {!PLAY_BUILD && <Link to="/download" className="mr-2 font-semibold text-violet-600 underline dark:text-violet-300">تنزيل أحدث APK</Link>}
        </p>
      </SettingGroup>
    </>
  );
}

/** The privacy policy, terms and Meta's data-deletion page promise this from the settings. */
function DataSection({ onDeleted }: { onDeleted: () => void }) {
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
  return (
    <>
      <SettingGroup title="🧹 حذف البيانات">
        <SettingRow label="بيانات التجربة"><button className="btn btn-ghost min-h-10 text-sm" onClick={() => del("demo", "حذف بيانات التجربة")}>حذف</button></SettingRow>
        <SettingRow label="نصوص السجلات"><button className="btn btn-ghost min-h-10 text-sm" onClick={() => del("logs", "مسح نصوص السجلات")}>مسح</button></SettingRow>
        <SettingRow label="كل البيانات الشخصية"><button className="btn btn-danger min-h-10 text-sm" onClick={() => del("all_personal", "حذف كل البيانات الشخصية")}>حذف</button></SettingRow>
        <div><Alert tone="warn">الحذف نهائي ولا يمكن استرجاعه من السجل. مفاتيح منع التكرار للإجراءات المعلّقة تبقى لحماية الناس من الرسائل المكررة.</Alert></div>
      </SettingGroup>
      {!me.is_owner && <DeleteAccountCard onDeleted={onDeleted} />}
    </>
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
    <SettingGroup title="⛔ حذف حسابي">
      <p className="muted text-sm">ينحذف حسابك وكل بياناته نهائيًا: الحسابات المربوطة، والأتمتة، والرسائل، والسحوبات، وبيانات المتجر، والمستخدمين، وطلبات الدعم. ما يمكن التراجع، والأيام المتبقية من اشتراكك تروح.</p>
      {!open ? (
        <div><button className="btn btn-danger text-sm" onClick={() => setOpen(true)}>حذف حسابي نهائيًا</button></div>
      ) : (
        <div className="space-y-2">
          <Field label="كلمة المرور"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="للتأكيد اكتب: حذف حسابي"><input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="حذف حسابي" /></Field>
          <div className="flex gap-2">
            <button className="btn btn-danger text-sm" disabled={busy || !password || confirm.trim() !== "حذف حسابي"} onClick={go}>{busy ? "…" : "احذف حسابي"}</button>
            <button className="btn btn-ghost text-sm" onClick={() => { setOpen(false); setPassword(""); setConfirm(""); }}>إلغاء</button>
          </div>
        </div>
      )}
    </SettingGroup>
  );
}

/** Android app: fingerprint sign-in is switched on from the login screen; here it can be switched off. */
function BiometricRow() {
  const [user, setUser] = useState(() => bioUser());
  return (
    <SettingRow label="الدخول بالبصمة" hint={user ? `مفعّل على هذا الجوال (${user})` : "غير مفعّل — سجّل الخروج ثم ادخل بكلمة المرور وبيسألك عن التفعيل"}>
      {user && <button className="btn btn-ghost min-h-10 text-sm !text-red-600 dark:!text-red-400" onClick={async () => { await disableBio(); setUser(null); toast("أُوقف الدخول بالبصمة"); }}>إيقاف</button>}
    </SettingRow>
  );
}

/** «الردود الذكية»: Claude words the public reply under comments, from the automation's own replies and this description. */
type AiData = { open: boolean; configured: boolean; settings: { enabled: boolean; business: string } };
function AiRepliesCard({ data, reload }: { data: AiData; reload: () => void }) {
  const [business, setBusiness] = useState<string | null>(null);
  const [comment, setComment] = useState("كم السعر؟ وهل يوصل للرياض؟");
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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

/** A device this login has used; a login from a new one is told by email (the bell only without a confirmed one). */
type Device = { label: string; country: string | null; first_seen_at: number; last_seen_at: number };

/** «كم جابت لك شيّك» by email every 30 days from the subscription (to the account's confirmed email). */
function MonthlyReport({ enabled, reload, email, openSecurity }: { enabled: boolean; reload: () => void; email: { email: string | null; verified: boolean } | null; openSecurity: () => void }) {
  const set = async (v: boolean) => {
    try {
      await api("/api/settings/monthly-report", { method: "PUT", body: { enabled: v } });
      toast(v ? "بيوصلك التقرير كل 30 يوم ✅" : "تم إيقاف التقرير الشهري");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  return (
    <SettingGroup title="📧 بالإيميل">
      <Toggle checked={enabled} onChange={set} label="«كم جابت لك شيّك» كل 30 يوم" description="كم شخص ردّت عليه شيّك، والوقت اللي وفّرته، والضغطات والطلبات، وأفضل أتمتة. يوصلك يوم ما تتجدد رسائل باقتك." />
      {email && !email.verified && (
        <SettingRow label={email.email ? "إيميلك مو مؤكَّد" : "ما أضفت إيميلك"} hint="التقرير يوصل على إيميلك المؤكَّد">
          <button type="button" className="btn btn-primary min-h-10 text-sm" onClick={openSecurity}>{email.email ? "أكّده" : "أضفه"}</button>
        </SettingRow>
      )}
    </SettingGroup>
  );
}
