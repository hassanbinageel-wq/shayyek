import { useMemo, useState } from "react";
import { CAMPAIGN_STEPS, DRAW_STEPS, MESSAGE_STEPS, NEEDS, STAFF_STEPS, nearestStep, recommendPlan, stepsFor, type NeedKey } from "../../shared/planfinder";
import { PRICE_PERIODS, convertPrice, formatAmount } from "../../shared/plans";
import type { Catalog } from "./PlansShowcase";

const fmt = (v: number) => (v === Infinity ? "∞ غير محدود" : v.toLocaleString("en-US"));

/** A slider over fixed stops (the visitor picks a stop, not a free number). */
function Stops({ label, icon, steps, i, set, unit }: { label: string; icon: string; steps: number[]; i: number; set: (i: number) => void; unit: (v: number) => string }) {
  return (
    <label className="surface-2 block rounded-2xl p-3">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>{icon} {label}</span>
        <b className="font-display whitespace-nowrap text-base text-violet-700 dark:text-violet-300">{unit(steps[i])}</b>
      </div>
      <input type="range" min={0} max={steps.length - 1} step={1} value={i} onChange={(e) => set(Number(e.target.value))} className="mt-2 w-full accent-violet-600" aria-label={label} />
    </label>
  );
}

/**
 * «وش الباقة المناسبة لك؟» on the pricing: the visitor ticks what they want and sets their volume, and the cheapest
 * plan that covers it is suggested with the reason. «شوف الباقة» takes them to that plan's card (its own buttons
 * — pay, activate, contact — stay the only way to subscribe).
 */
export function PlanFinder({ catalog, onPick }: { catalog: Catalog; onPick: (planId: string) => void }) {
  const [open, setOpen] = useState(false);
  const [needs, setNeeds] = useState<NeedKey[]>(["comments"]);
  // The sliders follow the owner's plans: they go up to the biggest limit, then «غير محدود» where a plan has none.
  const st = useMemo(() => {
    const ls = catalog.plans.map((p) => p.limits);
    return {
      m: stepsFor(MESSAGE_STEPS, ls.map((l) => l.monthly_messages)),
      c: stepsFor(CAMPAIGN_STEPS, ls.map((l) => l.active_campaigns)),
      d: stepsFor(DRAW_STEPS, ls.filter((l) => l.draws_per_month !== 0).map((l) => l.draws_per_month)),
      s: stepsFor(STAFF_STEPS, ls.filter((l) => (l.staff ?? 0) !== 0).map((l) => l.staff)),
    };
  }, [catalog]);
  const [mv, setMv] = useState(300);
  const [cv, setCv] = useState(2);
  const [dv, setDv] = useState(2);
  const [sv, setSv] = useState(1);
  const mi = nearestStep(st.m, mv), ci = nearestStep(st.c, cv), di = nearestStep(st.d, dv), si = nearestStep(st.s, sv);
  const setMi = (i: number) => setMv(st.m[i]), setCi = (i: number) => setCv(st.c[i]), setDi = (i: number) => setDv(st.d[i]), setSi = (i: number) => setSv(st.s[i]);
  const x = { needs, messages: st.m[mi], campaigns: st.c[ci], draws: st.d[di], staff: st.s[si] };
  const r = useMemo(() => recommendPlan(catalog.plans, catalog.rates, x), [catalog, needs, mi, ci, di, si, st]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="card mx-auto flex w-full max-w-2xl items-center gap-3 p-4 text-start transition hover:shadow-lg">
        <span className="grad grid size-11 shrink-0 place-items-center rounded-2xl text-xl text-white" aria-hidden>🧭</span>
        <span className="min-w-0 flex-1">
          <b className="font-display block text-base font-extrabold">ما تدري وش الباقة المناسبة لك؟</b>
          <span className="muted block text-xs">جاوب على سؤالين، ونرشّح لك الباقة اللي تكفيك بدون ما تدفع زيادة.</span>
        </span>
        <span className="btn btn-primary shrink-0 text-sm">ساعدني أختار</span>
      </button>
    );

  // Features not offered to customers yet (Facebook / WhatsApp until the owner opens them) are not asked about.
  const needList = NEEDS.filter((n) => !(catalog.hidden_features ?? []).includes(n.key));
  const toggle = (k: NeedKey) => setNeeds((n) => (n.includes(k) ? n.filter((v) => v !== k) : [...n, k]));
  const p = r?.plan;
  const before = p && p.price_amount !== null ? convertPrice(p.price_amount, p.price_currency, "SAR", catalog.rates) : null;
  const pct = p?.offer_pct ?? 0;
  const price = before === null ? null : pct ? Math.round(before * (100 - pct)) / 100 : before;
  const old = p ? (pct > 0 ? before : p.price_before ? convertPrice(p.price_before, p.price_currency, "SAR", catalog.rates) : null) : null;
  const filled = r ? (r.cap === null ? 6 : Math.min(30, Math.max(1, Math.round((30 * r.used) / Math.max(1, r.cap))))) : 0;

  return (
    <section className="card overflow-hidden p-0" aria-label="وش الباقة المناسبة لك؟">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-3 sm:px-5">
        <b className="font-display text-lg font-extrabold">🧭 وش الباقة المناسبة لك؟</b>
        <button type="button" className="muted text-xs underline" onClick={() => setOpen(false)}>إخفاء</button>
      </div>
      <div className="grid gap-5 p-4 sm:p-5 lg:grid-cols-[1.45fr_1fr]">
        <div className="min-w-0 space-y-5">
          <div>
            <h3 className="font-display flex items-center gap-2 text-base font-extrabold"><span className="grad grid size-7 place-items-center rounded-full text-xs text-white">1</span>وش تبي شيّك يسوي لك؟</h3>
            <p className="muted mt-0.5 text-xs">تقدر تختار أكثر من شي</p>
            <div className={`mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 ${needList.length > 8 ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
              {needList.map((n) => {
                const on = needs.includes(n.key);
                return (
                  <button key={n.key} type="button" aria-pressed={on} title={n.hint} onClick={() => toggle(n.key)} className={`relative flex min-h-[86px] flex-col items-start gap-1 rounded-2xl border-2 p-3 text-start text-sm font-bold transition ${on ? "border-violet-500 bg-violet-500/10" : "border-[var(--border)] hover:border-violet-300"}`}>
                    <span className={`absolute left-2 top-2 grid size-5 place-items-center rounded-md border-2 text-[11px] text-white ${on ? "border-violet-600 bg-violet-600" : "border-[var(--border)]"}`}>{on ? "✓" : ""}</span>
                    <span className="text-xl" aria-hidden>{n.icon}</span>
                    <span className="leading-snug">{n.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <h3 className="font-display flex items-center gap-2 text-base font-extrabold"><span className="grad grid size-7 place-items-center rounded-full text-xs text-white">2</span>كم حجم التفاعل عندك؟</h3>
            <p className="muted mt-0.5 text-xs">تقدير تقريبي — كل شخص يعلّق أو يراسلك ويوصله رد = رسالة على الأقل</p>
            <div className="mt-3 space-y-2">
              <Stops icon="💬" label="الرسائل اللي يرسلها النظام شهريًا" steps={st.m} i={mi} set={setMi} unit={(v) => (v === Infinity ? fmt(v) : `تقريبًا ${fmt(v)}`)} />
              <Stops icon="🎯" label="الأتمتة الشغالة بنفس الوقت" steps={st.c} i={ci} set={setCi} unit={(v) => fmt(v)} />
              {needs.includes("draws") && <Stops icon="🎲" label="السحوبات في الشهر" steps={st.d} i={di} set={setDi} unit={(v) => fmt(v)} />}
              {needs.includes("staff") && <Stops icon="👥" label="عدد المستخدمين" steps={st.s} i={si} set={setSi} unit={(v) => fmt(v)} />}
            </div>
          </div>
        </div>

        {r && p && (
          <div className="min-w-0 space-y-3" aria-live="polite">
            <div className="grad rounded-3xl p-5 text-white shadow-lg shadow-violet-500/20">
              <span className="inline-block rounded-full bg-white/20 px-3 py-1 text-xs font-bold">⭐ الأنسب لك</span>
              <div className="font-display mt-2 text-2xl font-extrabold">{p.name}</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-2">
                {price !== null ? (
                  <>
                    {old !== null && old > price && <s className="text-lg font-bold opacity-70">{formatAmount(old, "SAR")}</s>}
                    <span className="font-display text-4xl font-extrabold">{price === 0 ? "مجانًا" : formatAmount(price, "SAR")}</span>
                    {price !== 0 && <span className="text-sm opacity-90">/ {PRICE_PERIODS[p.price_period] ?? PRICE_PERIODS.month}</span>}
                  </>
                ) : (
                  <span className="font-display text-2xl font-extrabold">{p.price_label || "تواصل معنا"}</span>
                )}
              </div>
              <button type="button" onClick={() => onPick(p.id)} className="mt-4 w-full rounded-2xl bg-white px-4 py-3 text-base font-extrabold text-[#16132a] shadow">
                شوف الباقة واشترك ↓
              </button>
            </div>
            <div className="surface-2 rounded-2xl p-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="muted text-xs">استهلاكك المتوقع</div>
                  <b className="font-display text-base">{fmt(r.used)} من {r.cap === null ? "بدون حد" : fmt(r.cap)} رسالة</b>
                </div>
                <div className="grid shrink-0 grid-cols-10 gap-1" aria-hidden>
                  {Array.from({ length: 30 }, (_, i) => <i key={i} className={`block size-2.5 rounded-[3px] ${i < filled ? (r.needsTopup ? "bg-amber-500" : "bg-violet-600") : "bg-[var(--border)]"}`} />)}
                </div>
              </div>
              <p className="mt-3 rounded-xl bg-violet-500/10 p-3 text-xs leading-relaxed text-violet-900 dark:text-violet-100">
                💡{" "}
                {r.needsTopup
                  ? `ولا باقة فيها ${fmt(r.used)} رسالة، فهذي أكبرها. تقدر تضيف رسائل إضافية لها وقت ما تحتاج.`
                  : r.reasons.length
                    ? `اخترناها لأنك تحتاج: ${r.reasons.join("، ")} — وهذا ما يتوفر في الباقات الأرخص.`
                    : p.free
                      ? "اللي اخترته يكفيه المجاني. ابدأ فيه، وترقّي لما يكبر تفاعلك."
                      : "هذي أرخص باقة تغطي كل اللي اخترته."}
              </p>
            </div>
            {r.next && !r.needsTopup && <p className="muted text-center text-xs">لو كبر تفاعلك بعدين: <b className="text-violet-700 dark:text-violet-300">{r.next.name}</b></p>}
          </div>
        )}
      </div>
    </section>
  );
}
