import { Icon } from "../components/Icon";
import { PhoneInput } from "../components/PhoneInput";
import { BrandLogo } from "../components/Brand";
import { Suspense, lazy, useEffect, useState, type FormEvent } from "react";
import { api, ApiError, setCsrf } from "../api";
import { API_BASE, deviceToken, isNative, openExternal, PLAY_BUILD } from "../platform";
import { Alert, Field } from "../components/ui";
import type { Catalog } from "../components/PlansShowcase";

// The plans page (cards, payment accounts, receipt form) loads only when someone opens it.
const PlansShowcase = lazy(() => import("../components/PlansShowcase").then((m) => ({ default: m.PlansShowcase })));
import { AppDownloadBox, DesktopBanner, MobileBanner, type Branding } from "../components/LoginBanner";
import { Landing } from "./Landing";
import { bioCredentials, bioUser, disableBio, offerBioLater } from "../lib/biometric";
import { Spinner } from "../components/ui";
import { RecoveryPage } from "./Recovery";
import { TurnstileBox } from "../components/TurnstileBox";

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [status, setStatus] = useState<{ needs_setup: boolean; setup_enabled: boolean; missing_secrets: string[] } | null>(null);
  const [show, setShow] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [setupToken, setSetupToken] = useState("");
  // Two-step login: shown after the right password when the account has it switched on.
  const [needTotp, setNeedTotp] = useState(false);
  // «تحقق أنك إنسان»: always on sign-up; on login once the server asks for it (after a few wrong passwords).
  const [needHuman, setNeedHuman] = useState(false);
  const [totp, setTotp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Self sign-up with an activation code (#/register); public plans page (#/plans).
  const [register, setRegister] = useState(() => location.hash.startsWith("#/register"));
  const [plans, setPlans] = useState(() => location.hash.startsWith("#/plans"));
  const [loginOpen, setLoginOpen] = useState(() => location.hash.startsWith("#/login"));
  const openLogin = (open: boolean) => {
    setLoginOpen(open);
    if (!open && location.hash.startsWith("#/login")) history.replaceState(null, "", "#/");
  };
  // Account recovery: «forgot password» and the emailed reset link.
  const recoveryOf = () => (location.hash.startsWith("#/forgot") ? "forgot" : location.hash.startsWith("#/reset") ? "reset" : null);
  const [recovery, setRecovery] = useState<"forgot" | "reset" | null>(recoveryOf);
  useEffect(() => {
    const on = () => {
      setPlans(location.hash.startsWith("#/plans"));
      setRegister(location.hash.startsWith("#/register"));
      if (location.hash.startsWith("#/login")) setLoginOpen(true);
      setRecovery(recoveryOf());
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  // Sign-up from a plan's card button (#/register?plan=pro): no code, the card payment page opens right after.
  const planOf = () => (location.hash.startsWith("#/register") ? new URLSearchParams(location.hash.split("?")[1] ?? "").get("plan") : null);
  const [payPlanId, setPayPlanId] = useState<string | null>(planOf);
  const [payPlan, setPayPlan] = useState<{ id: string; name: string; card_price: number; free: boolean; price_label: string | null } | null>(null);
  useEffect(() => {
    const on = () => setPayPlanId(planOf());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    if (!payPlanId) return setPayPlan(null);
    api<Catalog>("/api/public/plans").then((c) => {
      const p = c.plans.find((x) => x.id === payPlanId && (x.card_price || x.free));
      setPayPlan(p ? { id: p.id, name: p.name, card_price: p.card_price ?? 0, free: !!p.free, price_label: p.price_label } : null);
    }, () => setPayPlan(null));
  }, [payPlanId]);
  const cardSignup = register && !!payPlan;
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState<string | null>(null);
  // Free plan: the email is confirmed inside this form (a code is emailed, typed here), then the plan starts.
  const freeSignup = register && !!payPlan?.free;
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [emailCode, setEmailCode] = useState("");
  const sendCode = async (): Promise<boolean> => {
    try {
      await api("/api/auth/register/email-code", { body: { email: email.trim() } });
      setCodeSentTo(email.trim());
      setEmailCode("");
      return true;
    } catch (e: any) {
      if (e.code === "email_off") return false; // email sending is off: sign up without the code
      throw e;
    }
  };
  useEffect(() => {
    document.title = `${plans ? "الباقات" : register ? "إنشاء حساب" : "تسجيل الدخول"} · شيّك`;
  }, [plans, register]);

  const [brand, setBrand] = useState<Branding | null>(null);
  useEffect(() => {
    api("/api/auth/status").then(setStatus, (e) => setError(e.message));
    api<Branding>("/api/public/branding").then(setBrand, () => undefined);
  }, []);

  const signIn = async (u: string, pw: string) => {
    const r = await api<{ token?: string; csrf_token?: string }>("/api/auth/login", {
      body: { username: u, password: pw, client: isNative ? "app" : "web", device_label: isNative ? "Android" : undefined, totp: needTotp && totp.trim() ? totp.trim() : undefined },
    });
    if (isNative && r.token) await deviceToken.set(r.token);
    setCsrf(r.csrf_token);
  };

  // Fingerprint sign-in (Android app): offered automatically when this device has it switched on.
  const [bio, setBio] = useState<string | null>(() => bioUser());
  const fingerprint = async () => {
    setError(null);
    let creds: { username: string; password: string } | null = null;
    try {
      creds = await bioCredentials();
    } catch {
      return; // cancelled, or biometrics changed on the phone
    }
    if (!creds) return;
    setBusy(true);
    try {
      await signIn(creds.username, creds.password);
      onDone();
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.code === "totp_required") {
        setUsername(creds.username);
        setPassword(creds.password);
        setNeedTotp(true);
        setError(null);
      } else if (e2.status === 401 || e2.code === "invalid_credentials") {
        await disableBio();
        setBio(null);
        setError("كلمة المرور تغيّرت — سجّل دخولك بكلمة المرور مرة وحدة وفعّل البصمة من جديد.");
      } else setError(e2.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (bio && !register && !location.hash.startsWith("#/plans")) void fingerprint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (status?.needs_setup) {
        await api("/api/auth/setup", { body: { setup_token: setupToken, username, password } });
      } else if (register) {
        if (!phone) {
          setError("اكتب رقم جوال صحيح — اختر الدولة واكتب الرقم بدون مفتاحها");
          setBusy(false);
          return;
        }
        // First press on a free sign-up: send the email code and wait for it (unless email sending is off).
        if (freeSignup && codeSentTo !== email.trim() && (await sendCode())) {
          setBusy(false);
          return;
        }
        let ref: string | undefined;
        try {
          ref = localStorage.getItem("hsn_ref") || undefined;
        } catch {
          /* private mode */
        }
        await api("/api/auth/register", { body: { name: name.trim(), username: username.trim(), password, code: cardSignup ? undefined : code, plan_id: cardSignup ? payPlan!.id : undefined, ref, email: email.trim() || undefined, phone: phone ?? undefined, email_code: freeSignup && emailCode ? emailCode : undefined } });
        try {
          localStorage.removeItem("hsn_ref");
        } catch {
          /* private mode */
        }
        if (!cardSignup || payPlan?.free) location.hash = "#/";
      }
      await signIn(username, password);
      if (register && cardSignup && !payPlan?.free) {
        // New account without a code: straight to the card payment page; the plan activates when it is paid.
        try {
          const r = await api<{ id: number; url: string }>("/api/subscription/pay", { body: { plan_id: payPlan!.id } });
          if (isNative) {
            await openExternal(r.url);
            location.hash = `#/subscription?paid=${r.id}`;
          } else {
            location.href = r.url;
            return;
          }
        } catch {
          location.hash = "#/subscription";
        }
      }
      // Sign-in is done here; fingerprint sign-in is offered afterwards in the app (never blocks this step).
      offerBioLater(username, password);
      setPassword("");
      // Signed in from the box (#/login): land on the home page, not on a «login» route inside the app.
      if (location.hash.startsWith("#/login")) history.replaceState(null, "", "#/");
      onDone();
    } catch (err) {
      const e2 = err as ApiError;
      if (e2.code === "totp_required") {
        setNeedTotp(true);
        return;
      }
      if (e2.code === "captcha_required") setNeedHuman(true);
      setError(e2.details?.map((d) => d.message).join("، ") || e2.message);
    } finally {
      setBusy(false);
    }
  };

  if (plans && !status?.needs_setup) return <PublicPlansPage />;
  if (recovery && !status?.needs_setup) return <RecoveryPage mode={recovery} />;
  // Not shown inside the Android app itself (it is already installed).
  const download = !isNative && brand?.app_download_url ? { url: brand.app_download_url, icon: brand.app_icon ?? null } : null;

  const form = (
        <form onSubmit={submit} className="w-full max-w-[400px] space-y-4">
          <div className="mb-6">
            <BrandLogo className="h-10" />
          </div>
          <div>
            <h1 className="text-[28px] font-extrabold leading-tight">{status?.needs_setup ? "إعداد حساب الإدارة" : register ? "أنشئ حسابك ✨" : "أهلًا بعودتك 👋"}</h1>
            <p className="muted mt-1.5 text-sm empty:hidden">
              {status?.needs_setup ? "الإعداد الأولي لحساب الإدارة (مرة واحدة)" : cardSignup ? (payPlan?.free ? "أنشئ حسابك، أكّد إيميلك، وابدأ مجانًا." : "أنشئ حسابك، وبعدها تنتقل مباشرة لصفحة الدفع الآمنة.") : register ? "عندك كود تفعيل؟ أنشئ حسابك وابدأ مباشرة." : ""}
            </p>
          </div>
          {isNative && !API_BASE && <Alert tone="bad">لم يُحدَّد عنوان الخادم في هذا الإصدار (VITE_API_BASE).</Alert>}
          {status?.missing_secrets?.length ? <Alert tone="warn">أسرار الخادم غير مكتملة: {status.missing_secrets.join(", ")}</Alert> : null}
          {status?.needs_setup && !status.setup_enabled && (
            <Alert tone="warn">الإعداد الأولي معطّل. أضف السر SETUP_TOKEN و PASSWORD_PEPPER إلى Worker ثم أعد المحاولة (انظر docs/DEPLOY.md).</Alert>
          )}
          {status?.needs_setup && (
            <Field label="رمز الإعداد (SETUP_TOKEN)" hint="القيمة التي وضعتها كسر في Cloudflare. لا تشاركها مع أحد.">
              <input className="input" type="password" autoComplete="off" value={setupToken} onChange={(e) => setSetupToken(e.target.value)} required />
            </Field>
          )}
          {register && !status?.needs_setup && (
            <p className="flex items-start gap-2 rounded-xl border border-amber-300/60 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:border-amber-800/60 dark:text-amber-300">
              <Icon name="instagram" size={16} />
              <span>يلزم أن يكون حسابك في إنستقرام <b>احترافيًا</b> (أعمال أو صانع محتوى) عشان تربطه بعد التسجيل — التحويل مجاني من إعدادات إنستقرام.</span>
            </p>
          )}
          {cardSignup && !status?.needs_setup && (
            <div className="flex items-center gap-3 rounded-2xl border border-violet-500/30 bg-violet-500/[0.06] p-3.5">
              <span className="text-2xl">{payPlan!.free ? "🎁" : "💳"}</span>
              <span className="flex-1 leading-tight">
                <b className="block text-sm">{payPlan!.name} — {payPlan!.free ? payPlan!.price_label || "مجاناً" : `${payPlan!.card_price.toLocaleString("en-US")} ر.س`}</b>
                <span className="muted text-xs">{payPlan!.free ? "بدون دفع ولا كود — تأكّد إيميلك هنا وتتفعّل على طول" : "تدفع بالبطاقة بعد إنشاء الحساب، وتتفعّل الباقة فورًا — بدون كود"}</span>
              </span>
              <a href="#/plans" className="text-xs font-semibold text-violet-700 underline dark:text-violet-300">تغيير</a>
            </div>
          )}
          {register && !cardSignup && !status?.needs_setup && !PLAY_BUILD && (
            <>
              <Field label="كود التفعيل" hint="يصلك بعد الاشتراك، مثل: XXXX-XXXX-XXXX">
                <input className="input" dir="ltr" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" required />
              </Field>
            </>
          )}
          <Field
            label={status?.needs_setup ? "اسم المستخدم" : "اسم حسابك (على الإنستقرام)"}
            hint={register && !status?.needs_setup ? "بالإنجليزي بدون مسافات، مثل: shayyek.sa — وهو اللي تسجّل فيه دخولك للحساب" : undefined}
          >
            <input className="input" dir="ltr" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={status?.needs_setup ? undefined : "shayyek.sa"} required />
          </Field>
          {register && !status?.needs_setup && (
            <Field label="رقم جوالك" hint="اختر الدولة واكتب رقمك — نتواصل معك عليه بخصوص حسابك فقط.">
              <PhoneInput onChange={setPhone} />
            </Field>
          )}
          {register && !status?.needs_setup && (
            <Field label="إيميلك" hint="لاسترجاع حسابك إذا نسيت كلمة المرور — يوصلك رمز تأكيد عليه. ما نرسل عليه إعلانات.">
              <input className="input" dir="ltr" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" required maxLength={254} />
            </Field>
          )}
          {freeSignup && codeSentTo && codeSentTo === email.trim() && !status?.needs_setup && (
            <div className="space-y-2 rounded-2xl border border-violet-500/30 bg-violet-500/[0.06] p-3.5">
              <Field label={<>📬 الرمز اللي وصلك على <b dir="ltr">{codeSentTo}</b></>} hint="ما وصلك؟ شيّك على البريد غير المرغوب (Spam). الرمز صالح 15 دقيقة.">
                <input className="input text-center text-lg tracking-[0.3em]" dir="ltr" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={8} value={emailCode} onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" required />
              </Field>
              <button type="button" className="text-xs font-semibold text-violet-700 underline dark:text-violet-300" disabled={busy} onClick={() => sendCode().then((ok) => ok && setError(null), (e) => setError(e.message))}>إعادة إرسال الرمز</button>
            </div>
          )}
          {register && !status?.needs_setup && (
            <Field label="اسم المستخدم" hint="اسمك — عربي أو إنجليزي، يظهر داخل التطبيق.">
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
            </Field>
          )}
          <Field label="كلمة المرور" hint={status?.needs_setup ? "12 حرفًا على الأقل" : register ? "كلمة مرور لحسابك في شيّك، مو كلمة مرور الإنستقرام — 12 خانة على الأقل (حروف أو أرقام)" : undefined}>
            <div className="relative">
              <input className="input pl-11" dir="ltr" type={show ? "text" : "password"} autoComplete={status?.needs_setup || register ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
              <button type="button" onClick={() => setShow((v) => !v)} className="muted absolute left-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg" aria-label={show ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}><Icon name="eye" size={18} /></button>
            </div>
          </Field>
          {needTotp && !register && !status?.needs_setup && (
            <Field label="🔐 رمز التحقق" hint="الرمز المكوّن من 6 أرقام في تطبيق المصادقة — أو رمز استرداد إذا ما عندك الجوال.">
              <input className="input text-center text-lg tracking-[0.3em]" dir="ltr" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={14} value={totp} onChange={(e) => setTotp(e.target.value)} placeholder="123456" required />
            </Field>
          )}
          {error && <Alert tone="bad">{error}</Alert>}
          {bio && !register && !status?.needs_setup && (
            <button type="button" onClick={fingerprint} disabled={busy} className="flex w-full items-center justify-center gap-2.5 rounded-2xl border-2 border-violet-500/40 bg-violet-500/5 py-3 font-bold text-violet-700 transition hover:bg-violet-500/10 dark:text-violet-300">
              <Icon name="fingerprint" size={22} />الدخول بالبصمة <span className="muted text-xs font-normal" dir="ltr">{bio}</span>
            </button>
          )}
          {!status?.needs_setup && (register || needHuman) && <TurnstileBox />}
          <button type="submit" className="btn btn-primary min-h-12 w-full text-[15px]" disabled={busy || !status}>
            {busy ? "…" : status?.needs_setup ? "إنشاء حساب الإدارة والدخول" : freeSignup ? (codeSentTo === email.trim() ? "تأكيد الرمز وإنشاء الحساب" : "أرسل رمز التأكيد لإيميلي") : cardSignup ? "إنشاء الحساب والانتقال للدفع" : register ? "إنشاء الحساب والدخول" : "تسجيل الدخول"}
          </button>
          {!status?.needs_setup &&
            (register ? (
              <p className="text-center text-sm">
                <button type="button" className="inline-flex min-h-10 items-center font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => { setRegister(false); setError(null); location.hash = isNative ? "#/" : "#/login"; }}>عندي حساب — تسجيل الدخول</button>
              </p>
            ) : (
              <div className="space-y-1.5">
                <a href="#/plans" className="btn btn-ghost min-h-11 w-full border-red-500/30 text-red-600 dark:text-red-400">
                  <Icon name="zap" size={17} />{PLAY_BUILD ? "جديد؟ ابدأ مجانًا" : "جديد؟ شوف الباقات وابدأ"}
                </a>
                <p className="flex flex-wrap items-center justify-center gap-x-4 text-center text-sm">
                  <a href="#/forgot" className="inline-flex min-h-10 items-center font-semibold text-violet-700 underline dark:text-violet-300">نسيت كلمة المرور؟</a>
                </p>
              </div>
            ))}
          {download && <AppDownloadBox className="lg:hidden" tone="light" url={download.url} icon={download.icon} />}
          {register && !cardSignup && !status?.needs_setup && (
            <a href="#/plans" className="flex items-center gap-3 rounded-2xl border border-red-500/25 bg-red-500/[0.06] p-3.5 transition hover:bg-red-500/10">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/10 text-red-600 dark:text-red-400"><Icon name="zap" size={20} /></span>
              <span className="flex-1 leading-tight"><b className="block text-sm">ما عندك كود؟</b><span className="muted text-xs">اختر باقة وادفع بالبطاقة، أو شوف طرق الدفع الأخرى</span></span>
              <Icon name="arrowL" size={18} className="text-red-600 dark:text-red-400" />
            </a>
          )}
          <p className="muted text-center text-[11px] leading-relaxed">
            <a className="inline-block py-1 underline" href={`${API_BASE || ""}/privacy`} target="_blank" rel="noopener">الخصوصية</a> · <a className="inline-block py-1 underline" href={`${API_BASE || ""}/terms`} target="_blank" rel="noopener">الشروط</a> · <a className="inline-block py-1 underline" href={`${API_BASE || ""}/refund`} target="_blank" rel="noopener">الاسترجاع</a>
          </p>
        </form>
  );
  // The web front page (visitors): the sign-in and sign-up forms open in a box over it. The Android app and
  // first-time setup keep the full-screen form.
  if (!isNative && !status?.needs_setup) {
    // Sign-up (#/register…) opens in the same box as sign-in; closing it goes back to the front page.
    const setOpen = (open: boolean) => {
      if (!open && register) location.hash = "#/";
      openLogin(open);
    };
    return <Landing loginForm={form} loginOpen={loginOpen || register} setLoginOpen={setOpen} />;
  }

  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <MobileBanner className="lg:hidden" image={abs(brand?.login_banner_mobile ?? brand?.login_banner)} texts={brand?.texts ?? null} logo={brand?.logo ?? null} />
      {/* Top-aligned on phones: boxes that appear after loading (download, fingerprint) never push the form. */}
      <div className="flex flex-1 items-start justify-center p-5 lg:items-center">
        {form}
      </div>
      <DesktopBanner className="hidden w-[44%] max-w-[640px] lg:flex" image={abs(brand?.login_banner)} texts={brand?.texts ?? null} logo={brand?.logo ?? null} download={download} />
    </div>
  );
}


const abs = (path: string | null | undefined) => (path ? `${API_BASE || ""}${path}` : null);

/** Public plans page for visitors (#/plans): plans, prices in four currencies, payment accounts, "send the receipt". */
function PublicPlansPage() {
  const [data, setData] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Catalog>("/api/public/plans").then(setData, (e) => setError(e.message));
    window.scrollTo(0, 0);
  }, []);
  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <header className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--surface)]/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <a href="#/" className="flex items-center" aria-label="شيّك Shayyek">
            <BrandLogo className="h-10" />
          </a>
          <a href="#/login" className="btn btn-ghost min-h-10 text-xs">تسجيل الدخول</a>
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-8 px-4 py-8">
        <div className="text-center">
          <span className="inline-block rounded-full bg-red-500/10 px-3 py-1 text-xs font-bold text-red-600 dark:text-red-400">الباقات</span>
          <h1 className="font-display mt-3 text-[28px] font-extrabold leading-tight sm:text-4xl">اختر الباقة المناسبة لحسابك</h1>
          <p className="muted mx-auto mt-2 max-w-xl text-sm leading-relaxed">ردود تلقائية على تعليقات وستوري إنستقرام عبر واجهة Meta الرسمية — بدون كلمة مرور، وبدون أي أدوات غير رسمية.</p>
        </div>
        {error ? <p className="text-center text-red-600">{error}</p> : !data ? <Spinner /> : PLAY_BUILD && !data.plans.some((p) => p.free) ? <p className="muted text-center text-sm">إنشاء حساب جديد غير متاح من التطبيق حاليًا.</p> : <Suspense fallback={<Spinner />}><PlansShowcase catalog={PLAY_BUILD ? { ...data, plans: data.plans.filter((p) => p.free) } : data} startPlanId={data.plans.find((p) => p.free)?.id ?? null} onCardPay={(id) => { location.hash = `#/register?plan=${encodeURIComponent(id)}`; }} /></Suspense>}
        <p className="muted text-center text-[11px] leading-relaxed">
          <a className="underline" href={`${API_BASE || ""}/privacy`} target="_blank" rel="noopener">الخصوصية</a> · <a className="underline" href={`${API_BASE || ""}/terms`} target="_blank" rel="noopener">الشروط</a> · <a className="underline" href={`${API_BASE || ""}/refund`} target="_blank" rel="noopener">الاسترجاع</a>
        </p>
      </main>
    </div>
  );
}
