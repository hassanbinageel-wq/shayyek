import { API_BASE, PLAY_BUILD } from "../platform";
import { PlanFinder } from "./PlanFinder";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Field, Modal, Tip, toast } from "./ui";
import { CURRENCIES, EVENT_LABELS, FEATURE_HINTS, FEATURE_LABELS, LIMIT_HINTS, PRICE_PERIODS, convertPrice, formatAmount, orderFeatures, type ExchangeRates, type PlanLimits } from "../../shared/plans";

export interface Catalog {
  plans: Array<{ id: string; name: string; price_label: string | null; price_amount: number | null; price_before?: number | null; price_currency: string; price_period: string; description: string | null; limits: PlanLimits; card_price?: number | null; offer_pct?: number; offer_card_price?: number; free?: boolean }>;
  rates: ExchangeRates;
  featured?: { plan_id: string | null; label: string };
  feature_order?: string[];
  payment_methods: Array<{ id: number; name: string; kind: "bank" | "wallet"; logo: string | null; accounts: Array<{ id: number; holder: string; number: string; currency: string | null; note: string | null }> }>;
  sales_contact: string | null;
  card_button_label?: string;
  /** Note next to every price (e.g. «شامل الضريبة المضافة 15%»); empty = none. */
  price_note?: string;
  /** Plan points not offered to customers yet (e.g. facebook, whatsapp): not shown at all. */
  hidden_features?: string[];
}

/** Points shown on a plan card before «عرض كل المزايا». */
const TOP_FEATURES = 5;

const n = (v: number | null) => (v === null ? "غير محدود" : v.toLocaleString("en-US"));

/** Every point of a plan, each with a hover / tap explanation, in the order the owner set. */
export function Features({ limits, order, hideMissing = false, hidden = [] }: { limits: PlanLimits; order?: string[]; hideMissing?: boolean; hidden?: string[] }) {
  const row = (key: string, on: boolean, text: string, hint?: string) => (
    <li key={key} className="flex items-start gap-2">
      <span className={`mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full ${on ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-[var(--border)] text-[var(--text-2)]"}`}>
        <Icon name={on ? "check" : "x"} size={11} />
      </span>
      <Tip text={hint}><span className={on ? "" : "muted line-through decoration-1"}>{text}</span></Tip>
    </li>
  );
  const render = (k: string) => {
    if (k === "events") return row(k, true, limits.events.map((e) => EVENT_LABELS[e] ?? e).join(" · ") || "—", LIMIT_HINTS.events);
    if (k === "active_campaigns") return row(k, true, `الأتمتة النشطة: ${n(limits.active_campaigns)}`, LIMIT_HINTS.active_campaigns);
    if (k === "monthly_messages") return row(k, true, `الرسائل شهريًا: ${n(limits.monthly_messages)}`, LIMIT_HINTS.monthly_messages);
    if (k === "draws_per_month") return row(k, limits.draws_per_month !== 0, `السحوبات: ${limits.draws_per_month === null ? "غير محدودة" : `${limits.draws_per_month} شهريًا`}`, LIMIT_HINTS.draws_per_month);
    if (k === "staff") return row(k, (limits.staff ?? 0) !== 0, `المستخدمين: ${limits.staff === null ? "حتى 10" : limits.staff ? `${limits.staff} ${limits.staff === 1 ? "مستخدم" : "مستخدمين"}` : "بدون"}`, LIMIT_HINTS.staff);
    return row(k, !!(limits as any)[k], FEATURE_LABELS[k], FEATURE_HINTS[k]);
  };
  const keys = orderFeatures(order).filter((k) => !hidden.includes(k));
  if (!hideMissing) return <ul className="space-y-2 text-sm">{keys.map(render)}</ul>;
  // Plan cards: the first points the plan includes (in the owner's order); the rest of what it includes, and
  // what it lacks, fold into one line so cards stay the same height and plans compare at a glance.
  const included = (k: string) => (k === "draws_per_month" ? limits.draws_per_month !== 0 : k === "staff" ? (limits.staff ?? 0) !== 0 : k in LIMIT_HINTS || !!(limits as any)[k]);
  const has = keys.filter(included);
  const missing = keys.filter((k) => !included(k));
  const more = has.slice(TOP_FEATURES);
  return (
    <div className="text-sm">
      <ul className="space-y-2">{has.slice(0, TOP_FEATURES).map(render)}</ul>
      {more.length + missing.length > 0 && (
        <details className="group mt-3">
          <summary className="muted inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 text-xs font-semibold [&::-webkit-details-marker]:hidden">
            <Icon name="chev" size={14} className="transition group-open:rotate-180" />
            {more.length ? `عرض كل المزايا (+${more.length})` : `${missing.length} ${missing.length <= 10 ? "مزايا" : "ميزة"} في الباقات الأعلى`}
          </summary>
          <ul className="mt-2 space-y-2">{[...more, ...missing].map(render)}</ul>
        </details>
      )}
    </div>
  );
}

/** A code typed in the box: a discount, or an activation code (its plans activate for free, no payment). */
export type Coupon = { code: string; percent: number; plans: string[] | null; kind?: "discount" | "activation" } | null;

/** The coupon's discount for a plan (0 when it does not apply). */
const off = (c: Coupon, planId: string) => (c && (!c.plans || c.plans.includes(planId)) ? c.percent : 0);
const discounted = (v: number, pct: number) => (pct ? Math.round(v * (100 - pct)) / 100 : v);

const priceText = (p: Catalog["plans"][number], cur: string, rates: ExchangeRates, coupon: Coupon = null) => {
  if (p.price_amount === null) return p.price_label || "حسب الاتفاق";
  const raw = convertPrice(p.price_amount, p.price_currency, cur, rates);
  const v = raw === null ? null : discounted(raw, off(coupon, p.id));
  return v === null ? p.price_label ?? "" : `${formatAmount(v, cur)} / ${PRICE_PERIODS[p.price_period] ?? PRICE_PERIODS.month}`;
};

/** Desktop grid: every plan on one row (up to four). */
const ROW_COLS: Record<number, string> = { 1: "@4xl:grid-cols-1", 2: "@4xl:grid-cols-2", 3: "@4xl:grid-cols-3", 4: "@4xl:grid-cols-4" };

/**
 * Plan cards, prices converted with the owner's exchange rates. Sized by the space they get (not the screen):
 * narrow (phones) a swipeable carousel that opens on the customer's plan (or the featured one), with the plan
 * names above and dots below; medium (tablets) two cards per row; wide (desktop) all plans on one row.
 */
export function PlanCards({ catalog, cur, currentPlanId, startPlanId, onChoose, onCardPay, onActivate, onTransfer, coupon = null, picked = null, lockBelow = false, cardLabel }: { lockBelow?: boolean; cardLabel?: string; catalog: Catalog; cur: string; currentPlanId?: string | null; startPlanId?: string | null; onChoose?: () => void; onCardPay?: (planId: string, coupon?: { code: string; percent: number }) => void; onActivate?: (planId: string, code: string) => void; onTransfer?: (planId: string, coupon?: { code: string; percent: number }) => void; coupon?: Coupon; picked?: { id: string; at: number } | null }) {
  const featured = catalog.featured ? catalog.featured.plan_id : catalog.plans.length >= 3 ? catalog.plans[1].id : null;
  const badge = catalog.featured?.label || "الأكثر طلبًا";
  const track = useRef<HTMLDivElement>(null);
  const cards = useRef<Array<HTMLDivElement | null>>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const root = track.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => entries.forEach((en) => en.isIntersecting && setActive(Number((en.target as HTMLElement).dataset.i))),
      { root, threshold: 0.6 },
    );
    cards.current.forEach((c) => c && io.observe(c));
    return () => io.disconnect();
  }, [catalog.plans.length]);
  // Centers a card in the carousel (measured on screen, so it works the same right-to-left); the page itself never scrolls.
  const go = (i: number, smooth = true) => {
    const root = track.current;
    const card = cards.current[Math.max(0, Math.min(catalog.plans.length - 1, i))];
    if (!root || !card || root.scrollWidth <= root.clientWidth) return;
    const a = card.getBoundingClientRect();
    const b = root.getBoundingClientRect();
    root.scrollBy({ left: a.left + a.width / 2 - (b.left + b.width / 2), behavior: smooth ? "smooth" : "auto" });
  };
  // Open on the customer's own plan, the page's chosen plan (visitors: the free one), or the featured one.
  const start = Math.max(0, catalog.plans.findIndex((p) => p.id === (currentPlanId || startPlanId || featured)));
  useEffect(() => {
    setActive(start);
    requestAnimationFrame(() => go(start, false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, catalog.plans.length]);
  // The plan suggested by «وش الباقة المناسبة لك؟»: brought into view and outlined for a moment.
  const [glow, setGlow] = useState<string | null>(null);
  useEffect(() => {
    if (!picked) return;
    const i = catalog.plans.findIndex((p) => p.id === picked.id);
    const card = cards.current[i];
    if (i < 0 || !card) return;
    setActive(i);
    go(i);
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    setGlow(picked.id);
    const t = setTimeout(() => setGlow(null), 2600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked?.at]);
  const many = catalog.plans.length > 1;
  return (
    <div className="@container relative">
      {many && (
        <div className="mb-1 flex flex-wrap justify-center gap-1.5 @2xl:hidden" role="tablist" aria-label="الباقات">
          {catalog.plans.map((p, i) => (
            <button key={p.id} type="button" role="tab" aria-selected={i === active} onClick={() => go(i)} className={`rounded-full border px-3 py-1 text-xs font-bold transition ${i === active ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-200" : "border-[var(--border)] muted"}`}>
              {p.name.replace(/^الباقة\s+/, "")}
            </button>
          ))}
        </div>
      )}
      <div ref={track} className={`-mx-4 flex items-start snap-x snap-mandatory gap-3 overflow-x-auto px-[10%] pb-2 pt-4 [scrollbar-width:none] @2xl:mx-0 @2xl:grid @2xl:grid-cols-2 @2xl:items-stretch @2xl:gap-4 @2xl:gap-y-6 @2xl:overflow-visible @2xl:px-0 ${ROW_COLS[Math.min(4, catalog.plans.length)] ?? "@4xl:grid-cols-4"} [&::-webkit-scrollbar]:hidden`}>
        {catalog.plans.map((p, i) => {
          const before = p.price_amount !== null ? convertPrice(p.price_amount, p.price_currency, cur, catalog.rates) : null;
          // A coupon typed here, or a running offer's discount for this customer (whichever is bigger).
          const pct = Math.max(off(coupon, p.id), p.offer_pct ?? 0);
          const price = before === null ? null : discounted(before, pct);
          // The owner's "price before" (struck through), or the price before the coupon.
          const old = pct > 0 ? before : p.price_before ? convertPrice(p.price_before, p.price_currency, cur, catalog.rates) : null;
          const isFeatured = p.id === featured;
          const isCurrent = p.id === currentPlanId;
          // Subscribed to a paid plan: the plans below it can't be bought now (no going down mid-subscription).
          const curIdx = catalog.plans.findIndex((x) => x.id === currentPlanId);
          const below = lockBelow && curIdx > 0 && i < curIdx;
          // The plan they're on now: says so, and its buttons renew it in advance (the days add after the current end).
          const subscribed = lockBelow && isCurrent;
          // An activation code that covers this plan: free, activated with one tap.
          const viaCode = coupon?.kind === "activation" && off(coupon, p.id) === 100;
          // A discount coupon that covers this plan goes with the card payment (the server checks it again).
          const cpPay = coupon && coupon.kind !== "activation" && off(coupon, p.id) > 0 ? { code: coupon.code, percent: coupon.percent } : undefined;
          return (
            <div key={p.id} ref={(el) => { cards.current[i] = el; }} data-i={i} className={`card relative flex w-[80%] min-w-0 shrink-0 snap-center flex-col p-5 @md:w-[64%] @2xl:w-auto @4xl:p-4 @6xl:p-5 ${glow === p.id ? "outline outline-4 outline-offset-4 outline-amber-400" : isFeatured ? "ring-2 ring-violet-500 @2xl:shadow-xl @2xl:shadow-violet-500/10" : ""} transition-shadow`}>
              {isFeatured && <span className="grad absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-extrabold text-white shadow">{badge}</span>}
              {!!p.offer_pct && <span className="absolute -top-3 right-4 whitespace-nowrap rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-extrabold text-white shadow">🎁 عرض خاص لك −{p.offer_pct}%</span>}
              <div className="flex items-start justify-between gap-2">
                <b className="font-display text-lg font-extrabold">{p.name}</b>
                {isCurrent && <span className="chip bg-violet-500/10 text-violet-700 dark:text-violet-200">باقتك</span>}
              </div>
              <p className={`muted mt-1 min-h-[2.5em] text-xs leading-relaxed @2xl:min-h-[3.4em] ${p.description ? "" : "hidden @2xl:block"}`}>{p.description}</p>
              <div className="mt-3 border-y border-[var(--border)] py-3 @2xl:min-h-[7.25rem]">
                {price !== null ? (
                  <div className="flex flex-wrap items-baseline gap-1.5">
                    {old !== null && old > price && <s className="muted text-lg font-bold decoration-rose-500 decoration-2">{formatAmount(old, cur)}</s>}
                    <span className={`font-display font-extrabold text-violet-600 dark:text-violet-300 text-3xl`}>{formatAmount(price, cur)}</span>
                    <span className="muted text-sm">/ {PRICE_PERIODS[p.price_period] ?? PRICE_PERIODS.month}</span>
                    {catalog.price_note && <span className="muted w-full text-[11px]">({catalog.price_note})</span>}
                  </div>
                ) : (
                  <span className="font-display text-2xl font-extrabold text-violet-600 dark:text-violet-300">{p.price_label || "تواصل معنا"}</span>
                )}
              </div>
              {subscribed && <div className="mt-4 rounded-xl bg-emerald-500/10 px-3 py-2 text-center text-sm font-bold text-emerald-700 dark:text-emerald-300">✓ أنت مشترك فيها حاليًا</div>}
              {below ? (
                <>
                  <button type="button" disabled aria-disabled="true" className="btn btn-ghost mt-4 w-full cursor-not-allowed opacity-50 grayscale">{p.free ? "ابدأ مجانًا" : cardLabel || catalog.card_button_label || "اشترك الآن"}</button>
                  <div className="muted mt-1 text-center text-[11px]">باقتك الحالية أعلى — تقدر تختارها بعد ما ينتهي اشتراكك</div>
                </>
              ) : viaCode && onActivate ? (
                <>
                  <button type="button" onClick={() => onActivate(p.id, coupon!.code)} className="btn btn-primary mt-4 w-full">فعّل الحين</button>
                  <div className="mt-1 text-center text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">مجانًا بالكود ✓ — بدون دفع</div>
                </>
              ) : viaCode ? (
                <div className="mt-4 text-center text-xs font-semibold text-emerald-700 dark:text-emerald-300">مجانًا بالكود ✓ — سجّل دخولك وفعّلها من «اشتراكي»</div>
              ) : onCardPay && p.free ? (
                <>
                  <button type="button" onClick={() => onCardPay(p.id)} className={`btn mt-4 w-full ${isFeatured ? "btn-primary" : "btn-ghost"}`}>ابدأ مجانًا</button>
                  <div className="muted mt-1 text-center text-[11px]">بدون دفع ولا بطاقة</div>
                </>
              ) : onCardPay && p.card_price ? (
                <>
                  <button type="button" onClick={() => onCardPay(p.id, cpPay)} className={`btn w-full ${subscribed ? "btn-ghost mt-2 text-sm" : `mt-4 ${isFeatured ? "btn-primary" : "btn-ghost"}`}`}>
                    {subscribed ? "🔄 جدّد مقدّمًا بالبطاقة" : cardLabel || catalog.card_button_label || "اشترك الآن"}
                  </button>
                  {coupon?.kind === "activation" && !p.free && <div className="mt-1 text-center text-[11px] font-semibold text-amber-700 dark:text-amber-300">الكود ما يشمل هذي الباقة</div>}
                  <div className="muted mt-1 text-center text-[11px]">{subscribed ? "المدة الجديدة تنضاف بعد نهاية اشتراكك الحالي" : "مدى · فيزا · ماستركارد · Apple Pay — تتفعّل فورًا"}</div>
                </>
              ) : onChoose ? (
                <button type="button" onClick={onChoose} className={`btn mt-4 w-full ${isFeatured ? "btn-primary" : "btn-ghost"}`}>اشترك في {p.name}</button>
              ) : null}
              {/* Paying by transfer (bank / wallet + receipt): only for accounts the server allows. */}
              {onTransfer && !below && !p.free && !viaCode && (p.card_price || p.price_amount) ? (
                <button type="button" onClick={() => onTransfer(p.id, cpPay)} className="btn btn-ghost mt-2 w-full text-sm">{subscribed ? "🔄 جدّد مقدّمًا بالتحويل" : "💸 الدفع بالتحويل (محفظة / بنك)"}</button>
              ) : null}
              <div className="mt-4 flex-1"><Features limits={p.limits} order={catalog.feature_order} hidden={catalog.hidden_features} hideMissing /></div>
            </div>
          );
        })}
      </div>
      {many && (
        <div className="mt-3 @2xl:hidden">
          <div className="flex justify-center gap-1.5" aria-hidden>
            {catalog.plans.map((p, i) => (
              <button key={p.id} type="button" tabIndex={-1} onClick={() => go(i)} className="flex h-6 items-center px-0.5">
                <span className={`block h-2 rounded-full transition-all ${i === active ? "w-6 bg-violet-600" : "w-2 bg-[var(--border)]"}`} />
              </button>
            ))}
          </div>
          <p className="muted text-center text-xs">⟵ اسحب يمين ويسار لباقي الباقات ⟶</p>
        </div>
      )}
    </div>
  );
}

export function PlansShowcase({ catalog, currentPlanId, startPlanId, onCardPay, onActivate, onTransfer, lockBelow, cardLabel }: { lockBelow?: boolean; cardLabel?: string; catalog: Catalog; currentPlanId?: string | null; startPlanId?: string | null; onCardPay?: (planId: string, coupon?: { code: string; percent: number }) => void; onActivate?: (planId: string, code: string) => Promise<boolean>; onTransfer?: (planId: string, coupon?: { code: string; percent: number }) => void }) {
  // Prices are shown in Saudi riyals only (converted with the owner's rates when a plan is priced in another currency).
  const cur = "SAR";
  const [coupon, setCoupon] = useState<Coupon>(null);
  const contact = catalog.sales_contact;
  const anyPrice = catalog.plans.some((p) => p.price_amount !== null);
  // «وش الباقة المناسبة لك؟»: only where several plans are offered (never in the Google Play app, which shows no prices).
  const [picked, setPicked] = useState<{ id: string; at: number } | null>(null);
  return (
    <div className="space-y-4">
      {!PLAY_BUILD && catalog.plans.length >= 2 && <PlanFinder catalog={catalog} onPick={(id) => setPicked({ id, at: Date.now() })} />}
      {anyPrice && <CouponBox coupon={coupon} setCoupon={setCoupon} />}
      <PlanCards lockBelow={lockBelow} cardLabel={cardLabel} catalog={catalog} cur={cur} currentPlanId={currentPlanId} startPlanId={startPlanId} picked={picked} onChoose={contact ? () => window.open(contact, "_blank", "noopener") : undefined} onCardPay={onCardPay} onTransfer={onTransfer} onActivate={onActivate ? async (pid, code) => { if (await onActivate(pid, code)) setCoupon(null); } : undefined} coupon={coupon} />
    </div>
  );
}

/** «عندك كود خصم؟» — checks the code and shows the prices after the discount. */
function CouponBox({ coupon, setCoupon }: { coupon: Coupon; setCoupon: (c: Coupon) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  if (coupon)
    return (
      <div className="mx-auto flex w-fit items-center gap-2 rounded-full bg-emerald-500/10 px-3 py-1.5 text-sm text-emerald-700 dark:text-emerald-300">
        ✅ كود <b dir="ltr">{coupon.code}</b>: {coupon.kind === "activation" ? `تفعيل مجاني${coupon.plans?.length === 1 ? "" : " على باقات محددة"} — اضغط «فعّل الحين» على الباقة` : `خصم ${coupon.percent}%${coupon.plans ? " على باقات محددة" : ""}`}
        <button type="button" className="text-xs underline" onClick={() => setCoupon(null)}>إزالة</button>
      </div>
    );
  if (!open) return <button type="button" className="mx-auto block text-sm font-semibold text-violet-700 underline dark:text-violet-300" onClick={() => setOpen(true)}>عندك كود خصم؟</button>;
  const apply = async () => {
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE}/api/public/coupon?code=${encodeURIComponent(code)}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message ?? "الكود غير صحيح أو منتهي");
      setCoupon({ code: j.code, percent: j.percent, plans: j.plans, kind: j.kind === "activation" ? "activation" : "discount" });
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto flex w-full max-w-sm gap-2">
      <input className="input" dir="ltr" placeholder="كود الخصم" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ""))} maxLength={30} aria-label="كود الخصم" onKeyDown={(e) => e.key === "Enter" && code.length >= 3 && apply()} />
      <button type="button" className="btn btn-primary shrink-0" disabled={busy || code.length < 3} onClick={apply}>{busy ? "…" : "تطبيق"}</button>
    </div>
  );
}
