import { useEffect, useState } from "react";
import { api } from "../api";
import { PLAY_BUILD } from "../platform";
import { formatAmount, PRICE_PERIODS } from "../../shared/plans";
import type { Catalog } from "./PlansShowcase";
import { LOCKED_PAGES, planWith } from "../lib/locked";
import { Icon } from "./Icon";

/** A section outside the customer's plan: what it gives, an example, and one button (none in the Google Play app). */
export function LockedPage({ to }: { to: string }) {
  const info = LOCKED_PAGES[to];
  const [plan, setPlan] = useState<Catalog["plans"][number] | null>(null);
  useEffect(() => {
    if (!PLAY_BUILD) api<Catalog>("/api/public/plans").then((c) => setPlan(planWith(c.plans, info.has)), () => undefined);
  }, [info]);
  const go = () => {
    location.hash = "#/subscription";
    setTimeout(() => document.getElementById("plans")?.scrollIntoView({ behavior: "smooth", block: "start" }), 700);
  };
  const price = plan ? formatAmount(plan.price_amount!, plan.price_currency) : null;
  return (
    <section className="card grid gap-6 p-5 sm:p-7 lg:grid-cols-2 lg:items-center" data-locked={to}>
      <div>
        <span className="chip !whitespace-normal bg-violet-500/10 !py-1 text-violet-800 dark:text-violet-200"><Icon name="lock" size={14} />{plan ? `ضمن ${plan.name}` : "مو ضمن باقتك الحالية"}</span>
        <h1 className="mt-3 text-2xl font-extrabold leading-snug sm:text-[28px]">{info.title}</h1>
        <p className="muted mt-2 text-[15px]">{info.text}</p>
        <ul className="mt-4 space-y-2.5 text-[15px]">
          {info.points.map((p) => (
            <li key={p} className="flex items-start gap-2.5"><Icon name="check" size={18} className="mt-1 shrink-0 text-emerald-700 dark:text-emerald-400" />{p}</li>
          ))}
        </ul>
        {!PLAY_BUILD && (
          <button type="button" className="btn btn-primary mt-6 min-h-12 w-full !whitespace-normal px-6 sm:w-auto" onClick={go}>
            {plan ? `رقِّ إلى ${plan.name}: ${price} ${PRICE_PERIODS[plan.price_period] ?? PRICE_PERIODS.month}` : "شوف الباقات"}
          </button>
        )}
      </div>
      <div className="surface-2 rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between gap-2"><b>{info.example.title}</b><span className="chip bg-[var(--surface)] text-[var(--text-2)]">مثال توضيحي</span></div>
        <ul className="space-y-2.5">
          {info.example.rows.map(([l, v, w]) => (
            <li key={l} className="rounded-xl bg-[var(--surface)] p-3">
              <div className="flex items-center justify-between gap-3 text-sm"><b>{l}</b><span className="shrink-0 tabular-nums">{v}</span></div>
              <span className="mt-2 block h-2 overflow-hidden rounded-full bg-[var(--surface-2)]"><span className="block h-full rounded-full bg-violet-600" style={{ width: `${w}%` }} /></span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
