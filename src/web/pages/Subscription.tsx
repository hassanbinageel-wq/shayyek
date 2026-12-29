import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { askConfirm } from "../components/Confirm";
import { isStaff } from "../lib/me";
import { isNative, openExternal, PLAY_BUILD } from "../platform";
import { api } from "../api";
import { Icon } from "../components/Icon";
import { PlansShowcase } from "../components/PlansShowcase";
import { MyReceipts, RECEIPT_SENT, TransferModal, useTransfer, warmTransfer, type TransferTarget } from "../components/TransferPay";
import { TopupPicker } from "../components/Promos";
import { AccountEmailCard } from "../components/AccountEmail";
import { extraNote, messagesUsed, usageBarStyle } from "../lib/messagesBar";
import { Alert, Card, InfoDot, Spinner, fmtDate, fmtTime, toast, useAsync, useTogether } from "../components/ui";

const n = (v: number | null) => (v === null ? "غير محدود" : v.toLocaleString("en-US"));

function Meter({ label, used, max }: { label: React.ReactNode; used: number; max: number | null }) {
  const pct = max === null ? 0 : max === 0 ? 100 : Math.min(100, Math.round((used / max) * 100));
  return (
    <div>
      <div className="flex justify-between text-sm"><span className="font-semibold">{label}</span><span className="muted">{used.toLocaleString("en-US")} / {n(max)}</span></div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
        <div className="h-full rounded-full transition-all" style={usageBarStyle(max === null ? 0 : pct)} />
      </div>
    </div>
  );
}

/** The cycle's messages: the bar shows what is left (full when unused), with the owner's additions or deductions. */
function MessagesMeter({ label, used, max, extra = 0 }: { label: React.ReactNode; used: number; max: number | null; extra?: number }) {
  const left = messagesUsed(used, max, max === null ? null : max - extra);
  const note = extraNote(extra);
  return (
    <div>
      <div className="flex justify-between text-sm"><span className="font-semibold">{label}</span><span className="muted">{used.toLocaleString("en-US")} / {n(max)}</span></div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
        <div className="h-full rounded-full transition-all" style={left.style} />
      </div>
      <p className="muted mt-1 text-xs">باقي {max === null ? "غير محدود" : Math.max(0, max - used).toLocaleString("en-US")}{note ? <> · <span className={extra > 0 ? "font-semibold text-orange-600 dark:text-orange-400" : "font-semibold text-red-600 dark:text-red-400"}>{note}</span></> : null}</p>
    </div>
  );
}

/**
 * One date per paid month: the current month (its messages end with it) and, when more months are already paid,
 * the next one(s) up to the subscription's end.
 */
function PeriodLines({ resetsAt, expiresAt, perMonth }: { resetsAt: number | null; expiresAt: number | null; perMonth: number | null }) {
  const msgs = perMonth && perMonth > 0 ? `${perMonth.toLocaleString("en-US")} رسالة` : null;
  if (!resetsAt)
    return <p className="muted -mt-1 text-xs">{expiresAt ? `📅 رسائلك واشتراكك ينتهون ${fmtDate(expiresAt)} — اللي ما تستخدمه ما ينتقل للتجديد` : "📅 رسائلك صالحة لين نهاية اشتراكك"}</p>;
  const days = expiresAt ? Math.round((expiresAt - resetsAt) / 86_400_000) : 30;
  const months = Math.max(1, Math.round(days / 30));
  const rest = days < 28 ? `${days} يوم مدفوعة` : months > 1 ? `${months} أشهر مدفوعة` : "شهر مدفوع";
  return (
    <div className="-mt-1 space-y-1 text-xs">
      <p className="muted">📅 شهرك الحالي: لين {fmtDate(resetsAt)}{msgs ? ` (${msgs})` : ""} — اللي ما تستخدمه ما ينتقل للشهر الجاي</p>
      {expiresAt && (
        <p className="font-semibold text-emerald-700 dark:text-emerald-300">
          ➕ بعده {rest}: من {fmtDate(resetsAt)} لين {fmtDate(expiresAt)}{msgs ? ` (${msgs} جديدة${days >= 28 && months > 1 ? " كل شهر" : ""})` : ""}
        </p>
      )}
    </div>
  );
}

/** «وصلنا إيصالك» under the tabs, its arrow pointing at «إيصالاتي» (measured, so it fits phones and tablets). */
function SentBubble({ anchor, onOpen, onClose }: { anchor: React.RefObject<HTMLButtonElement | null>; onOpen: () => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [x, setX] = useState<number | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      const b = box.current?.getBoundingClientRect();
      if (a && b) setX(Math.min(b.width - 24, Math.max(8, a.left + a.width / 2 - b.left - 8)));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);
  return (
    <div ref={box} role="status" className="relative mt-3 w-full max-w-[340px] rounded-2xl bg-violet-600 px-4 py-3 text-sm leading-relaxed text-white shadow-lg shadow-violet-500/30">
      {x !== null && <span aria-hidden className="absolute -top-2 size-4 rotate-45 bg-violet-600" style={{ left: x }} />}
      <b>📨 وصلنا إيصالك!</b>
      <p className="mt-0.5 opacity-95">تابع حالته هنا في «إيصالاتي» — نفعّله عادةً خلال أقل من 24 ساعة ويوصلك إشعار.</p>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" onClick={onOpen} className="rounded-xl bg-white px-3 py-1.5 font-extrabold text-violet-800">شوف إيصالاتي</button>
        <button type="button" onClick={onClose} className="opacity-90 underline-offset-2 hover:underline">تمام</button>
      </div>
    </div>
  );
}

export function SubscriptionPage() {
  const { data, loading, error, reload } = useAsync(() => api<any>("/api/subscription"), []);
  // The sidebar's messages card follows what this page shows.
  useEffect(() => {
    if (data) window.dispatchEvent(new CustomEvent("shayyek:usage", { detail: { active: data.active, expires_at: data.expires_at, reason: data.reason } }));
  }, [data]);
  // The invitation, the extra messages and the payment options are drawn together with the plans.
  const boxes = useTogether({
    referral: () => api("/api/referral"),
    topups: () => api("/api/topups"),
    upgrade: () => api("/api/subscription/upgrade"),
    email: () => api("/api/account/email"),
    transfer: warmTransfer,
  });
  const { data: freshEmail, reload: reloadEmail } = useAsync(() => (boxes ? api<{ email: string | null; verified: boolean; enabled: boolean }>("/api/account/email").catch(() => null) : Promise.resolve(null)), []);
  const email = freshEmail ?? boxes?.email;
  const freePlan = data?.plans?.find((p: any) => p.free);
  const hasFree = !!freePlan;
  // The free plan needs a confirmed email first (when emails are on); not shown to someone already on it.
  const freeNeedsEmail = hasFree && !isStaff() && !!email?.enabled && !email.verified && !(data?.active && data?.plan?.id === freePlan.id);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const redeem = async () => {
    setBusy(true);
    try {
      const r = await api("/api/subscription/redeem", { body: { code } });
      toast(`تم التفعيل ✅ — صالح حتى ${fmtTime(r.expires_at)}`);
      setCode("");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  // An activation code from the «كود الخصم» box: «فعّل الحين» on a plan activates it at once, no payment.
  const activate = async (planId: string, code: string) => {
    try {
      const r = await api("/api/subscription/activate", { body: { code, plan_id: planId } });
      toast(`تم التفعيل ✅ — صالح حتى ${fmtTime(r.expires_at)}`);
      reload();
      return true;
    } catch (e: any) {
      toast(e.message, "bad");
      return false;
    }
  };
  // Back from the card payment page (#/subscription?paid=<id>): re-check that payment with the gateway.
  const [paidId, setPaidId] = useState(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("paid"));
  // Drop ?paid=… from the address once read, so a refresh does not show the payment notice again.
  useEffect(() => {
    if (location.hash.includes("paid=")) history.replaceState(null, "", `${location.pathname}${location.search}#/subscription`);
  }, []);
  const [checkKey, setCheckKey] = useState(0);
  const [payResult, setPayResult] = useState<{ status: string; amount?: number; days?: number; upgrade?: boolean; topup_messages?: number | null } | null>(null);
  useEffect(() => {
    if (payResult?.status !== "paid") return;
    const t = setTimeout(() => setPayResult(null), 15_000);
    return () => clearTimeout(t);
  }, [payResult?.status]);
  useEffect(() => {
    if (!paidId) return;
    let stop = false;
    let tries = 0;
    const check = async () => {
      try {
        const r = await api<{ status: string; amount: number; days: number; upgrade: boolean; topup_messages: number | null }>(`/api/subscription/pay/${encodeURIComponent(paidId)}`);
        if (stop) return;
        setPayResult(r);
        if (r.status === "paid") return reload();
        // The callback can arrive a few seconds after the customer is sent back.
        if (r.status === "initiated" && ++tries < 6) setTimeout(check, 4000);
      } catch (e: any) {
        if (!stop) setPayResult({ status: "error" });
      }
    };
    check();
    return () => { stop = true; };
  }, [paidId, checkKey]);
  const payCard = async (planId: string, coupon?: { code: string; percent: number }) => {
    const plan = data?.plans?.find((p: any) => p.id === planId);
    if (plan?.free) return subscribeFree(plan);
    if (!plan?.card_price) return;
    const fromFree = !!data.plans?.find((p: any) => p.id === data.plan?.id)?.free;
    if (data.active && data.plan?.id && data.plan.id !== planId && !fromFree) {
      const cur = data.plans.find((p: any) => p.id === data.plan.id);
      toast(cur?.card_price && plan.card_price > cur.card_price ? "للانتقال لباقة أعلى استخدم «ترقية الباقة» فوق وادفع الفرق فقط" : "ما تقدر تنزل لباقة أقل وانت مشترك — تقدر تختارها بعد ما ينتهي اشتراكك", "bad");
      document.getElementById("upgrade")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    // The bigger discount wins (an offer for this customer, or the coupon typed on this page) — as the server charges.
    const useCoupon = !!coupon && coupon.percent > (plan.offer_pct ?? 0);
    const price = useCoupon ? Math.round(plan.card_price * (100 - coupon!.percent)) / 100 : plan.offer_card_price ?? plan.card_price;
    const why = useCoupon ? ` (بعد خصم الكود ${coupon!.code} ${coupon!.percent}%)` : plan.offer_pct ? ` (بعد خصم العرض ${plan.offer_pct}%)` : "";
    const ok = await askConfirm({
      title: `الدفع بالبطاقة — ${plan.name}`,
      message: `راح تنتقل لصفحة الدفع وتدفع ${price.toLocaleString("en-US")} ر.س${why} بمدى أو فيزا أو ماستركارد أو Apple Pay. بعد الدفع تتفعّل الباقة تلقائيًا${data.active && data.plan?.id === planId ? "، والمدة الجديدة تنضاف بعد تاريخ انتهاء اشتراكك الحالي" : data.active ? " — تنبيه: باقتك الحالية تتغيّر لهذي الباقة، والأيام المتبقية تنضاف لها" : ""}.`,
      confirmLabel: "انتقل للدفع",
    });
    if (!ok) return;
    try {
      goPay(await api<{ id: number; url: string }>("/api/subscription/pay", { body: { plan_id: planId, coupon: useCoupon ? coupon!.code : null } }));
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  // Paying by transfer (only accounts the server allows): the same plan rules as by card.
  const transfer = useTransfer();
  const [tab, setTab] = useState<"plan" | "receipts">(() => (new URLSearchParams(location.hash.split("?")[1] ?? "").get("tab") === "receipts" ? "receipts" : "plan"));
  // A notification opened while already on this page switches the tab too.
  useEffect(() => {
    const h = () => { if (location.hash.startsWith("#/subscription")) setTab(new URLSearchParams(location.hash.split("?")[1] ?? "").get("tab") === "receipts" ? "receipts" : "plan"); };
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  // Just sent a receipt: a bubble under «إيصالاتي» shows where to follow it.
  const [sent, setSent] = useState(false);
  const receiptsTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const h = () => {
      setSent(true);
      scrollTo({ top: 0, behavior: "smooth" });
    };
    window.addEventListener(RECEIPT_SENT, h);
    return () => window.removeEventListener(RECEIPT_SENT, h);
  }, []);
  const pickTab = (t: "plan" | "receipts") => {
    setTab(t);
    setSent(false);
    history.replaceState(null, "", `${location.pathname}${location.search}#/subscription${t === "receipts" ? "?tab=receipts" : ""}`);
    scrollTo({ top: 0 });
  };
  const [transferTo, setTransferTo] = useState<TransferTarget | null>(null);
  const payTransfer = (planId: string, coupon?: { code: string; percent: number }) => {
    const plan = data?.plans?.find((p: any) => p.id === planId);
    if (!plan) return;
    const fromFree = !!data.plans?.find((p: any) => p.id === data.plan?.id)?.free;
    if (data.active && data.plan?.id && data.plan.id !== planId && !fromFree) {
      const cur = data.plans.find((p: any) => p.id === data.plan.id);
      toast((cur?.price_amount ?? 0) < (plan.price_amount ?? 0) ? "للانتقال لباقة أعلى تواصل معنا من «الدعم» — ننقلك ونحسب لك الفرق" : "ما تقدر تنزل لباقة أقل وانت مشترك — تقدر تختارها بعد ما ينتهي اشتراكك", "bad");
      return;
    }
    setTransferTo({ purpose: "plan", planId, title: plan.name, coupon: coupon?.code });
  };
  // The free plan: no payment, it starts now for its period.
  const subscribeFree = async (plan: any) => {
    if (!(await askConfirm({ title: `الاشتراك في ${plan.name}`, message: "تتفعّل الباقة الحين بدون أي دفع، لمدتها. تقدر تنتقل لباقة مدفوعة في أي وقت.", confirmLabel: "فعّل الباقة" }))) return;
    try {
      const r = await api<{ expires_at: number }>("/api/subscription/free", { body: { plan_id: plan.id } });
      toast(`تفعّلت ${plan.name} ✅ — صالحة حتى ${fmtTime(r.expires_at)}`);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
      if (e.code === "email_required") document.getElementById("free-email")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };
  // In the Android app the payment page opens in the browser; back in the app, this page checks the payment.
  const goPay = async (r: { id: number; url: string }) => {
    if (isNative) {
      await openExternal(r.url);
      setPaidId(String(r.id));
      setPayResult({ status: "initiated" });
    } else location.href = r.url;
  };
  if ((loading && !data) || !boxes) return <Spinner />;
  if (error) return <Alert tone="bad">{error}</Alert>;
  if (data.owner) return <Alert tone="info">حساب المالك يعمل بكل المزايا بدون اشتراك.</Alert>;
  // Next to «باقتك»: the upgrade card when a higher plan can be bought, otherwise (top plan) the invitation card.
  const curPlan = data.plans?.find((p: any) => p.id === data.plan?.id);
  const canUpgrade = !!(data.active && data.card_payments && !isStaff() && curPlan?.card_price && data.plans.some((p: any) => p.card_price && p.card_price > curPlan.card_price));
  const daysLeft = data.expires_at ? Math.ceil((data.expires_at - Date.now()) / 86_400_000) : null;
  // Two tabs under the title once there are receipts: «باقتي» (everything as before) and «إيصالاتي».
  const receipts = !PLAY_BUILD && !isStaff() ? transfer?.receipts ?? [] : [];
  const waiting = receipts.filter((r: any) => r.status === "pending").length;
  const header = (
    <header>
      <h1 className="text-2xl font-extrabold leading-tight sm:text-[26px]">اشتراكي</h1>
      <p className="muted mt-1 text-sm">{PLAY_BUILD ? "باقتك الحالية واستهلاكك هذا الشهر." : "باقتك الحالية واستهلاكك هذا الشهر، وتفعيل الكود."}</p>
      {receipts.length > 0 && (
        <div className="seg mt-3 w-fit" role="tablist" aria-label="أقسام اشتراكي">
          <button role="tab" aria-selected={tab === "plan"} className={tab === "plan" ? "on" : ""} onClick={() => pickTab("plan")}>⭐ باقتي</button>
          <button ref={receiptsTab} role="tab" aria-selected={tab === "receipts"} className={`${tab === "receipts" ? "on" : ""} ${sent ? "rounded-xl ring-2 ring-violet-500" : ""}`} onClick={() => pickTab("receipts")}>
            🧾 إيصالاتي{waiting > 0 && <span className="chip mr-1.5 bg-amber-100 px-1.5 text-[11px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">{waiting}</span>}
          </button>
        </div>
      )}
      {sent && receipts.length > 0 && tab === "plan" && <SentBubble anchor={receiptsTab} onOpen={() => pickTab("receipts")} onClose={() => setSent(false)} />}
    </header>
  );
  if (tab === "receipts" && receipts.length > 0)
    return (
      <div className="space-y-5">
        {header}
        <MyReceipts />
      </div>
    );
  return (
    <div className="space-y-5">
      {header}
      {payResult && (
        payResult.status === "paid" ? <Alert tone="good">{payResult.topup_messages ? `✅ تم الشحن: انضافت ${payResult.topup_messages.toLocaleString("en-US")} رسالة لرصيدك والردود التلقائية رجعت تشتغل.` : payResult.upgrade ? "✅ تم دفع الفرق وترقّت باقتك — تاريخ الانتهاء نفسه." : `✅ تم الدفع وتفعّلت باقتك${payResult.days ? ` (${payResult.days} يوم)` : ""}. شكرًا لك!`}</Alert>
        : payResult.status === "initiated" ? <Alert tone="info">ننتظر تأكيد الدفع… إذا دفعت، {payResult.topup_messages ? "تنضاف الرسائل" : "تتفعّل الباقة"} تلقائيًا خلال دقائق ويوصلك إشعار. <button className="font-bold underline" onClick={() => setCheckKey((k) => k + 1)}>تحقق الحين</button></Alert>
        : <Alert tone="bad">ما اكتمل الدفع ({payResult.status === "failed" ? "رُفضت البطاقة" : payResult.status === "expired" ? "انتهت مهلة الصفحة" : payResult.status === "canceled" ? "أُلغي" : "تعذر التأكد"}). ما انخصم منك شي إذا ما اكتمل — جرّب مرة ثانية أو استخدم طريقة دفع ثانية.</Alert>
      )}
      {!data.active ? (
        <Alert tone="bad">
          {data.reason === "expired" ? `انتهى اشتراكك${data.expires_at ? ` في ${fmtTime(data.expires_at)}` : ""}` : "لا يوجد اشتراك فعّال"} — الردود التلقائية متوقفة حتى تجدّد اشتراكك. بياناتك وأتمتتك محفوظة.
        </Alert>
      ) : daysLeft !== null && daysLeft <= 3 ? (
        <Alert tone="warn">اشتراكك ينتهي خلال {daysLeft} {daysLeft === 1 ? "يوم" : "أيام"}{PLAY_BUILD ? "." : " — جدّده حتى لا تتوقف الردود. الأيام المتبقية تُضاف للتجديد."}</Alert>
      ) : null}
      {/* Two slim strips (the plan, the invitation): a tap opens the details. */}
      <div className="grid items-start gap-3 sm:grid-cols-[repeat(auto-fit,minmax(280px,1fr))]">
        <Strip
          icon="⭐"
          title={data.plan?.name ?? "—"}
          sub={data.expires_at ? `صالح حتى ${fmtTime(data.expires_at)}${daysLeft !== null && daysLeft > 0 ? ` (${daysLeft} يوم)` : ""}` : "لم يُفعَّل بعد"}
          badge={data.active ? <span className="chip shrink-0 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-current" />فعّال</span> : <span className="chip shrink-0 bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300">غير فعّال</span>}
          label="تفاصيل باقتك"
        >
          {data.active ? (
            <div className="space-y-3">
              <MessagesMeter label={<span className="inline-flex items-center gap-1">الرسائل <InfoDot text="كل رسالة يرسلها النظام تلقائيًا وتقبلها إنستقرام تنحسب وحدة: الرد العلني على التعليق، والرد الخاص على التعليق، والرسائل في الخاص (مثل رسالة الرابط والمتابعة). ما تنحسب: تجارب المحاكاة، والردود اللي ترسلها بيدك من صندوق الرسائل. رسائل كل شهر مدفوع صالحة لين نهاية ذاك الشهر، واللي ما تستخدمه ما ينتقل للشهر اللي بعده." /></span>} used={data.usage.messages} max={data.limits.monthly_messages} extra={data.extra_messages ?? 0} />
              <PeriodLines resetsAt={data.usage.resets_at} expiresAt={data.expires_at} perMonth={data.limits.monthly_messages} />
              <Meter label="الأتمتة النشطة" used={data.usage.active_campaigns} max={data.limits.active_campaigns} />
              {data.limits.draws_per_month !== 0 && <Meter label="سحوبات الدورة الحالية" used={data.usage.draws_this_month} max={data.limits.draws_per_month} />}
            </div>
          ) : (
            <p className="muted text-sm">ما فيه اشتراك فعّال الحين — اختر باقة من تحت.</p>
          )}
        </Strip>
        <ReferralCard initial={boxes.referral} />
      </div>
      {canUpgrade && !PLAY_BUILD && <div id="upgrade" className="scroll-mt-20"><UpgradeCard initial={boxes.upgrade} data={data} onPay={goPay} /></div>}
      {PLAY_BUILD ? (
        // Google Play build: no purchases in the app — only the free plan can be started here.
        hasFree && !data.active && !isStaff() ? (
          <>
            {freeNeedsEmail && (
              <div id="free-email" className="scroll-mt-20">
                <AccountEmailCard title="📧 أكّد إيميلك لتفعيل الباقة المجانية" intro="الباقة المجانية تحتاج إيميل مؤكَّد (مو إيميل مؤقت). اكتب إيميلك ويوصلك رمز تأكيد." onVerified={reloadEmail} />
              </div>
            )}
            <PlansShowcase catalog={{ ...data, plans: data.plans.filter((p: any) => p.free) }} currentPlanId={data.plan?.id} onCardPay={payCard} />
          </>
        ) : null
      ) : <>
      <h2 id="plans" className="font-display scroll-mt-20 pt-2 text-lg font-extrabold">الباقات وطرق الدفع</h2>
      {freeNeedsEmail && (
        <div id="free-email" className="scroll-mt-20">
          <AccountEmailCard title="📧 أكّد إيميلك لتفعيل الباقة المجانية" intro="الباقة المجانية تحتاج إيميل مؤكَّد (مو إيميل مؤقت). اكتب إيميلك ويوصلك رمز تأكيد." onVerified={reloadEmail} />
        </div>
      )}
      <PlansShowcase cardLabel="💳 الدفع بالبطاقة" lockBelow={!!data.active && !!data.plan?.id && !data.plans?.find((p: any) => p.id === data.plan?.id)?.free} catalog={data} currentPlanId={data.plan?.id} onCardPay={(data.card_payments || hasFree) && !isStaff() ? payCard : undefined} onActivate={activate} onTransfer={transfer?.allowed && !isStaff() ? payTransfer : undefined} />
      <TransferModal target={transferTo} onClose={() => setTransferTo(null)} />
      {/* Extra messages under the plans. */}
      {data.active && !isStaff() && <TopupCard initial={boxes.topups} />}
      </>}
    </div>
  );
}

/** Extra message packs, always on «اشتراكي» while the plan is active (hidden when the owner sells none). */
function TopupCard({ initial }: { initial?: any }) {
  const [has, setHas] = useState(!initial || !!initial.packs?.length);
  return has ? (
    <div id="topup" className="scroll-mt-20">
      <Card title={<span className="flex items-center gap-2"><Icon name="zap" size={18} />رسائل إضافية</span>}>
        <TopupPickerOrHide initial={initial} onEmpty={() => setHas(false)} />
      </Card>
    </div>
  ) : null;
}
function TopupPickerOrHide({ initial, onEmpty }: { initial?: any; onEmpty: () => void }) {
  const { data } = useAsync(() => api<any>("/api/topups").catch(() => null), [], initial);
  useEffect(() => { if (data && !data.packs?.length) onEmpty(); }, [data]);
  return data?.packs?.length ? <TopupPicker initial={data} /> : <Spinner />;
}

/** The customer's invitation link: a friend who signs up with it gives both of them bonus days. */
function ReferralCard({ initial }: { initial?: any }) {
  const { data } = useAsync(() => api<any>("/api/referral").catch(() => null), [], initial);
  if (!data || (!data.days_per_referral && !data.messages_per_referral)) return null;
  // «7 أيام و 500 رسالة» — whichever the owner turned on.
  const d = data.days_per_referral;
  const gift = [d ? (d === 1 ? "يوم" : d === 2 ? "يومين" : `${d} ${d <= 10 ? "أيام" : "يوم"}`) : null, data.messages_per_referral ? `${Number(data.messages_per_referral).toLocaleString("en-US")} رسالة` : null].filter(Boolean).join(" و");
  // Always the public site (inside the app the page itself runs on a local address).
  const link = `https://shayyek.sa/#/register?ref=${data.code}`;
  const share = async () => {
    const text = `أستخدم شيّك للرد التلقائي على تعليقات إنستقرام 🚀 اشترك من رابطي وتاخذ ${gift} هدية:\n${link}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast("نسخنا الرابط ✅");
      }
    } catch {
      /* cancelled */
    }
  };
  return (
    <Strip icon="🎁" title={data.messages_per_referral && !d ? "ادعُ صديق واكسب رسائل مجانية" : "ادعُ صديق واكسب أيام مجانية"} sub={`${gift} لك وله`} label="تفاصيل الدعوة">
      <p className="muted text-sm">إذا اشترك أحد من رابطك، تاخذ أنت <b>{gift}</b> إضافية على اشتراكك، وهو بعد ياخذ {gift} هدية.</p>
      <div className="mt-3 flex gap-2">
        <input className="input text-xs" dir="ltr" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="رابط الدعوة" />
        <button className="btn btn-primary shrink-0" onClick={share}><Icon name="send" size={16} />مشاركة</button>
      </div>
      <p className="muted mt-2 text-xs">سجّل من رابطك: <b>{data.referred}</b> · اشترك: <b>{data.rewarded}</b> · كسبت: <b>{data.days_won}</b> يوم{data.messages_won ? <> و<b>{Number(data.messages_won).toLocaleString("en-US")}</b> رسالة</> : null}</p>
    </Strip>
  );
}

/** A slim strip (icon, title, a short line, a badge); a tap opens what is under it. */
function Strip({ icon, title, sub, badge, label, children }: { icon: string; title: React.ReactNode; sub?: React.ReactNode; badge?: React.ReactNode; label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="card overflow-hidden p-0">
      <button type="button" className="flex w-full items-center gap-3 p-3 text-start sm:p-3.5" aria-expanded={open} aria-label={label} onClick={() => setOpen((v) => !v)}>
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-500/10 text-lg" aria-hidden>{icon}</span>
        <span className="min-w-0 flex-1">
          <b className="font-display block truncate text-base font-extrabold">{title}</b>
          {sub && <span className="muted block truncate text-xs">{sub}</span>}
        </span>
        {badge}
        <Icon name="chev" size={18} className={`shrink-0 text-violet-600 transition dark:text-violet-300 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="border-t border-[var(--border)] p-4">{children}</div>}
    </section>
  );
}

/**
 * Upgrading to a higher plan, fully automatic: the price is the higher plan for the days left less what is left of
 * the current plan (its unused share), the customer pays it and the plan changes with the same expiry date.
 */
function UpgradeCard({ data, onPay, initial }: { initial?: any; data: any; onPay: (r: { id: number; url: string }) => void }) {
  const { data: st } = useAsync(() => api<{ upgrade: any }>("/api/subscription/upgrade"), [], initial);
  const current = data.plans?.find((p: any) => p.id === data.plan?.id);
  const higher = (data.plans ?? []).filter((p: any) => p.card_price && current?.card_price && p.card_price > current.card_price);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = higher.find((p: any) => p.id === (target || higher[0]?.id));
  const { data: quote, error: quoteError } = useAsync(
    () => (chosen ? api<{ amount: number; days_left: number; used_messages: number; messages_limit: number | null; new_value: number; credit: number; discount_pct: number }>(`/api/subscription/upgrade/quote?plan_id=${encodeURIComponent(chosen.id)}`) : Promise.resolve(null)),
    [chosen?.id],
  );
  // The «upgraded» notice shows once per upgrade (remembered on this device) and hides after 15 seconds.
  const [seenBefore] = useState(() => { try { return Number(localStorage.getItem("upgrade_seen")) || 0; } catch { return 0; } });
  const [showDone, setShowDone] = useState(true);
  const doneId = st?.upgrade?.id as number | undefined;
  useEffect(() => {
    if (!doneId) return;
    try { localStorage.setItem("upgrade_seen", String(doneId)); } catch { /* private mode */ }
    const t = setTimeout(() => setShowDone(false), 15_000);
    return () => clearTimeout(t);
  }, [doneId]);
  const u = showDone && doneId && doneId !== seenBefore ? st?.upgrade : null;
  if (!higher.length && !u) return null;
  const pay = async () => {
    if (!chosen || !quote) return;
    const ok = await askConfirm({
      title: `ترقية إلى ${chosen.name}`,
      message: `تدفع ${quote.amount.toLocaleString("en-US")} ر.س عبر بوابة الدفع، وتترقى باقتك فورًا بعد الدفع. تاريخ انتهاء اشتراكك يبقى نفسه.`,
      confirmLabel: "انتقل للدفع",
    });
    if (!ok) return;
    setBusy(true);
    try {
      onPay(await api<{ id: number; url: string }>("/api/subscription/upgrade", { body: { plan_id: chosen.id } }));
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const sar = (v: number) => `${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} ر.س`;
  return (
    <Card title="⬆️ ترقية الباقة">
      <div className="space-y-3">
        {u && <Alert tone="good">تمت ترقية باقتك إلى «{u.to_name ?? u.to_plan}».</Alert>}
        {higher.length > 0 && (
          <>
            <p className="muted text-sm">ترقَّ لباقة أعلى الحين بدون ما تنتظر انتهاء اشتراكك: تدفع <b>الفرق فقط</b> وتبقى نفس أيامك. ما تقدر تنزل لباقة أقل إلا بعد انتهاء اشتراكك.</p>
            <select className="input" value={target || higher[0].id} onChange={(e) => setTarget(e.target.value)} aria-label="الباقة الجديدة">
              {higher.map((p: any) => <option key={p.id} value={p.id}>{p.name} — {Number(p.card_price).toLocaleString("en-US")} ر.س</option>)}
            </select>
            {quoteError ? (
              <Alert tone="warn">{quoteError}</Alert>
            ) : !quote ? (
              <Spinner />
            ) : (
              <>
                <ul className="muted space-y-1 text-xs">
                  <li>الأيام الباقية: <b>{quote.days_left}</b> يوم (تبقى نفسها)</li>
                  <li>رسائل هذي الدورة: <b>{quote.used_messages.toLocaleString("en-US")}</b>{quote.messages_limit ? ` من ${quote.messages_limit.toLocaleString("en-US")}` : ""}</li>
                  <li>«{chosen.name}» للأيام الباقية: <b>{sar(quote.new_value)}</b> − المتبقي من باقتك: <b>{sar(quote.credit)}</b></li>
                  {quote.discount_pct > 0 && <li className="font-bold text-emerald-700 dark:text-emerald-400">🎁 عرض خاص لك: خصم {quote.discount_pct}% على الفرق</li>}
                </ul>
                <button className="btn btn-primary w-full" disabled={busy} onClick={pay}><Icon name="lock" size={17} />ادفع الفرق {sar(quote.amount)} وترقَّ الحين</button>
              </>
            )}
          </>
        )}
      </div>
    </Card>
  );
}
