import { NewAutomationButton } from "../components/NewAutomation";
import { webhookLabel } from "../../shared/states";
import { askConfirm } from "../components/Confirm";
import { useMemo, useState } from "react";
import { api } from "../api";
import { Link } from "../App";
import { Alert, Badge, Card, InfoDot, PageHeader, Spinner, Toggle, toast, useAsync, fmtTime, currentTz } from "../components/ui";
import { AccountAvatar, UserAvatar } from "../components/UserAvatar";
import { UsageCard } from "../components/UsageCard";
import { hasPerm, isStaff } from "../lib/me";
import { Icon } from "../components/Icon";
import { FacebookLogo, InstagramLogo } from "../components/BrandLogos";
import { AreaChart, Sparkline } from "../components/Charts";
import { AR_LABELS } from "../../shared/states";

type Row = { n: number; [k: string]: any };
const sum = (rows: Row[] | undefined, pred: (r: Row) => boolean) => (rows ?? []).filter(pred).reduce((a, r) => a + r.n, 0);
const fmt = (n: number) => n.toLocaleString("en-US");
const TYPE_ICON: Record<string, string> = { comment: "msg", story_reply: "play", story_mention: "sparkle" };
const TYPE_GRAD: Record<string, string> = {
  comment: "linear-gradient(135deg,#7c3aed,#c026d3 60%,#f97316)",
  story_reply: "linear-gradient(135deg,#0ea5e9,#6366f1)",
  story_mention: "linear-gradient(135deg,#f97316,#e11d48)",
};

/** Daily buckets (UTC day numbers from the API) → values for the last `days` days, oldest first. */
function daily(rows: Array<{ d: number; n: number }> | undefined, days: number): number[] {
  const today = Math.floor(Date.now() / 86_400_000);
  const map = new Map((rows ?? []).map((r) => [r.d, r.n]));
  return Array.from({ length: days }, (_, i) => map.get(today - (days - 1 - i)) ?? 0);
}

export function DashboardPage() {
  const [days, setDays] = useState(7);
  const { data, loading, error, reload } = useAsync(() => api("/api/dashboard?days=" + days), [days], undefined, "/api/dashboard?" + days);
  // undefined = not known yet, null = could not be read: neither may be shown as "not linked".
  const { data: fbInfo } = useAsync(() => api<any>("/api/facebook").catch(() => null), [], undefined, "/api/facebook");
  const [busy, setBusy] = useState(false);

  const chartDays = Math.max(days, 7);
  const series = useMemo(() => {
    if (!data?.series) return null;
    return { comments: daily(data.series.comments, chartDays), delivered: daily(data.series.delivered, chartDays) };
  }, [data, chartDays]);
  const labels = useMemo(() => {
    const today = Math.floor(Date.now() / 86_400_000);
    const f = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { timeZone: currentTz(), ...(chartDays <= 7 ? { weekday: "long" } : { day: "numeric", month: "short" }) });
    return Array.from({ length: chartDays }, (_, i) => f.format(new Date((today - (chartDays - 1 - i)) * 86_400_000 + 43_200_000)));
  }, [chartDays]);

  if ((loading && !data) || fbInfo === undefined) return <Spinner />;
  if (error) return <Alert tone="bad">{error}</Alert>;
  const d = data!;
  const ev = d.events as Row[];
  const jobs = d.jobs as Row[];
  const flows = d.flows as Row[];
  const acc = d.account;
  // Linked = an Instagram account the automation can work on. A customer who never linked one sees only the first
  // steps and the status (empty numbers and charts before that only look broken).
  const linked = !!acc && acc.status !== "disconnected";
  const fresh = !acc;
  // A Facebook Page counts too: the same switch runs its automations.
  const fbPage = fbInfo?.open && fbInfo?.allowed ? fbInfo.page ?? null : null;
  const anyLinked = linked || !!fbPage;
  const unlinked = !anyLinked && fbInfo !== null;

  const toggleAutomation = async (enabled: boolean) => {
    if (!enabled && !(await askConfirm({ title: "إيقاف كل الأتمتة؟", message: "تُلغى الرسائل المعلّقة، وما تُعالج التعليقات الجديدة لين تشغّلها من جديد.", confirmLabel: "إيقاف الأتمتة", danger: true }))) return;
    setBusy(true);
    try {
      await api("/api/automation", { body: { enabled } });
      toast(enabled ? "تم تشغيل الأتمتة" : "تم إيقاف الأتمتة");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const received = sum(ev, (r) => ["comment", "story_reply", "story_mention"].includes(r.event_type));
  const sent = sum(jobs, (r) => r.kind === "send_message" && r.status === "accepted");
  const delivered = sum(flows, (r) => r.state === "content_sent");
  const newFollowers = d.follows?.new_followers ?? 0;
  const spark = (v?: number[]) => (v ? v.slice(-Math.min(14, v.length)) : []);

  return (
    <div className="space-y-5">
      <PageHeader
        title="لوحة التحكم"
        subtitle="ملخص أداء حسابك — الأرقام تستثني بيانات وضع التجربة."
        actions={
          <>
            <div className="seg" role="tablist" aria-label="المدة">
              {[1, 7, 30, 90].map((n) => (
                <button key={n} role="tab" aria-selected={days === n} className={days === n ? "on" : ""} onClick={() => setDays(n)}>
                  {n === 1 ? "24 ساعة" : `${n} يومًا`.replace("7 يومًا", "7 أيام")}
                </button>
              ))}
            </div>
            {hasPerm("campaigns") && <NewAutomationButton />}
          </>
        }
      />

      <EmailNudge />
      {!isStaff() && <GettingStarted fb={fbInfo} connected={!!acc && acc.status === "active"} igName={acc?.username ?? null} total={(d.campaigns?.active ?? 0) + (d.campaigns?.paused ?? 0) + (d.campaigns?.draft ?? 0)} active={d.campaigns?.active ?? 0} />}

      {(!fresh || !!fbInfo?.page) && <div className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${fresh ? "" : "lg:grid-cols-2"}`}>
        <ValueCard />
        {!fresh && <Card title={`📊 نشاط ${days === 1 ? "آخر 24 ساعة" : days === 7 ? "آخر 7 أيام" : `آخر ${days} يومًا`}`}>
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: "📥 وصلتك تفاعلات", value: received, info: "كل تعليق أو رد على ستوري أو منشن في ستوري وصل للنظام خلال المدة المختارة، ومعها المكرر واللي ما طابق كلمات الأتمتة.", s: series?.comments, c: "#7c3aed" },
              { label: "📤 رسائل أرسلناها", value: sent, info: "الرسائل الخاصة اللي أرسلها النظام وقبلتها Meta خلال المدة. القبول يعني إنها انرسلت، مو بالضرورة إن الشخص قرأها.", s: undefined, c: "#db2777" },
              { label: "✅ وصلهم المحتوى", value: delivered, info: "الأشخاص اللي وصلتهم الرسالة الأخيرة فيها المحتوى أو الرابط، يعني أكملوا خطوات الأتمتة.", s: series?.delivered, c: "#10b981" },
              { label: "➕ متابعون جدد", value: newFollowers, info: "الأشخاص اللي كانوا مو متابعين وقت تفاعلهم، وتأكد النظام من Meta إنهم صاروا متابعين خلال المدة.", s: undefined, c: "#f97316" },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-[var(--border)] p-3">
                <div className="muted flex items-center gap-1 text-xs">{k.label}<InfoDot text={k.info} /></div>
                <div className="flex items-end justify-between gap-2">
                  <div className="font-display text-2xl font-extrabold tabular-nums">{fmt(k.value)}</div>
                  {k.s && <div className="hidden sm:block"><Sparkline values={spark(k.s)} color={k.c} /></div>}
                </div>
              </div>
            ))}
          </div>
        </Card>}
      </div>}

      <div className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${fresh ? "" : "lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]"}`}>
        {!fresh && <Card
          title="نشاط الأتمتة"
          action={
            <div className="flex items-center gap-2 text-xs font-bold">
              <span className="chip bg-violet-500/10 text-violet-600 dark:text-violet-300"><span className="h-1.5 w-1.5 rounded-full bg-current" />تفاعلات</span>
              <span className="chip bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-current" />تسليم المحتوى</span>
            </div>
          }
        >
          {series ? (
            <AreaChart labels={labels} series={[{ label: "تفاعل", color: "#7c3aed", values: series.comments }, { label: "تسليم", color: "#10b981", values: series.delivered }]} />
          ) : (
            <Spinner />
          )}
        </Card>}

        <Card className="order-first lg:order-none" title="حالة النظام" action={anyLinked ? <Badge value={d.automation_enabled ? "active" : "paused"} label={d.automation_enabled ? "يعمل" : "متوقف"} /> : unlinked ? <Badge value="paused" label="غير مربوط" /> : undefined}>
          <div className="space-y-4">
            {anyLinked && <Toggle
              checked={!!d.automation_enabled}
              onChange={toggleAutomation}
              disabled={busy || isStaff()}
              label={d.automation_enabled ? "الأتمتة تعمل" : "الأتمتة متوقفة"}
              description="إيقاف شامل: يوقف معالجة الأحداث الجديدة ويلغي الرسائل المعلّقة."
            />}
            {linked && (
              <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-3">
                <AccountAvatar url={acc.profile_picture_url} name={acc.username} size={44} />
                <div className="min-w-0 flex-1">
                  <b className="block truncate" dir="ltr" style={{ textAlign: "right" }}>@{acc.username}</b>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Badge value={acc.status} label={acc.status === "active" ? "متصل" : undefined} />
                    <Badge value={acc.webhook_status} label={webhookLabel(acc.webhook_status)} />
                  </div>
                  <div className="muted mt-1 text-xs">آخر حدث: {fmtTime(acc.last_webhook_at)}</div>
                </div>
                <Link to="/connection" className="btn btn-ghost min-h-9 px-3 text-xs">إدارة</Link>
              </div>
            )}
            {fbPage && (
              <div className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-white"><FacebookLogo size={40} /></span>
                <div className="min-w-0 flex-1">
                  <b className="block truncate">{fbPage.name ?? "صفحة فيسبوك"}</b>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Badge value={fbPage.status} label={fbPage.status === "active" ? "متصل" : undefined} />
                    <Badge value={fbPage.webhook_status} label={webhookLabel(fbPage.webhook_status)} />
                  </div>
                  <div className="muted mt-1 text-xs">آخر حدث: {fmtTime(fbPage.last_webhook_at)}</div>
                </div>
                <Link to="/connection" className="btn btn-ghost min-h-9 px-3 text-xs">إدارة</Link>
              </div>
            )}
            {unlinked && <Alert tone="warn">لا يوجد حساب متصل. اربط إنستقرام أو صفحة فيسبوك — الأتمتة لن تعمل قبل الربط الرسمي عبر Meta.</Alert>}
            <div className="grid grid-cols-3 gap-2 text-center">
              {[
                ["نشطة", d.campaigns?.active ?? 0, "text-emerald-700 dark:text-emerald-400"],
                ["متوقفة", d.campaigns?.paused ?? 0, "text-amber-700 dark:text-amber-400"],
                ["مسودة", d.campaigns?.draft ?? 0, ""],
              ].map(([l, v, c]) => (
                <Link key={l as string} to="/campaigns" className="rounded-xl border border-[var(--border)] p-2">
                  <div className={`font-display text-xl font-extrabold ${c}`}>{v as number}</div>
                  <div className="muted text-[11px]">أتمتة {l}</div>
                </Link>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {!fresh && <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <Card title="أفضل الأتمتة" action={<Link to="/campaigns" className="btn btn-ghost min-h-9 px-3 text-xs">عرض الكل</Link>}>
          {!(d.top_campaigns as any[])?.length ? (
            <p className="muted py-6 text-center text-sm">لا توجد تفاعلات في هذه المدة بعد.</p>
          ) : (
            <div className="-mx-4 -my-4 overflow-x-auto sm:-mx-5 sm:-my-5">
              <table className="w-full text-sm">
                <thead>
                  <tr className="muted bg-[var(--surface-2)] text-right text-xs">
                    <th className="px-4 py-2.5 font-semibold">الأتمتة</th>
                    <th className="px-3 py-2.5 font-semibold">تفاعلات</th>
                    <th className="px-3 py-2.5 font-semibold">سُلِّم</th>
                    <th className="hidden px-4 py-2.5 font-semibold sm:table-cell">التحويل</th>
                  </tr>
                </thead>
                <tbody>
                  {(d.top_campaigns as any[]).map((c) => {
                    const pct = c.triggers ? Math.round(((c.delivered ?? 0) / c.triggers) * 100) : 0;
                    return (
                      <tr key={c.id} className="border-t border-[var(--border)]">
                        <td className="px-4 py-3">
                          <Link to={`/campaigns/${c.id}/stats`} className="flex items-center gap-2.5">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white" style={{ background: TYPE_GRAD[c.type] }}><Icon name={TYPE_ICON[c.type] ?? "msg"} size={17} /></span>
                            <span className="min-w-0"><b className="block truncate">{c.name}</b><span className="muted text-xs">{AR_LABELS[c.type] ?? c.type}</span></span>
                          </Link>
                        </td>
                        <td className="font-display px-3 py-3 font-bold">{fmt(c.triggers)}</td>
                        <td className="px-3 py-3">{fmt(c.delivered ?? 0)}</td>
                        <td className="hidden w-40 px-4 py-3 sm:table-cell">
                          <div className="flex items-center gap-2">
                            <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-2)]"><div className="grad h-full rounded-full" style={{ width: `${pct}%` }} /></div>
                            <span className="muted w-9 text-xs">{pct}%</span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="آخر النشاطات">
          {!(d.recent as any[])?.length ? (
            <p className="muted py-6 text-center text-sm">لا يوجد نشاط بعد.</p>
          ) : (
            <div className="space-y-3">
              {(d.recent as any[]).map((r) => (
                <div key={r.id} className="flex items-center gap-3">
                  <UserAvatar url={r.profile_pic_url} name={r.username} size={34} />
                  <div className="min-w-0 flex-1 text-sm">
                    <b className="block truncate"><span dir="ltr">{r.username ? `@${r.username}` : "شخص"}</span> · {AR_LABELS[r.state] ?? r.state}</b>
                    <span className="muted block truncate text-xs">{r.campaign} · {fmtTime(r.updated_at)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>}

      {!isStaff() && <UsageCard />}

    </div>
  );
}


/** First steps for a new account; disappears once an account (Instagram or Facebook) is connected and an automation is running. */
function GettingStarted({ fb, connected, igName, total, active }: { fb: any; connected: boolean; igName: string | null; total: number; active: number }) {
  // Facebook is offered only when it is open for this customer and in the plan.
  const fbOffered = !!fb?.open && !!fb?.allowed;
  const fbPage = fbOffered ? fb?.page ?? null : null;
  const { data: more } = useAsync(
    () =>
      Promise.all([
        api<any>("/api/stores").catch(() => null),
        fbPage ? api<{ rules: Array<{ status: string }> }>("/api/facebook/rules").catch(() => null) : null,
      ]),
    [!!fbPage],
    undefined,
    `first-steps|${!!fbPage}`,
  );
  // Shown only when every answer is in, so a customer who finished the steps never sees them flash on refresh.
  if (!more || (!connected && !fb) || (fbPage && !more[1])) return null;
  const [stores, fbRules] = more;
  const fbTotal = fbRules?.rules.length ?? 0;
  const fbActive = fbRules?.rules.filter((r) => r.status === "active").length ?? 0;
  const linked = connected || !!fbPage;
  const allTotal = total + fbTotal;
  const allActive = active + fbActive;
  if (linked && allActive > 0) return null;
  const storeConnected = !!stores?.stores?.some((s: any) => s.status === "active");
  const steps: Array<{ done: boolean; title: string; text: string; to: string; cta: string; connect?: true }> = [
    fbOffered
      ? { done: linked, title: "اربط حسابك", text: "واحد يكفي للبداية، وتقدر تضيف الثاني أي وقت. الربط رسمي عبر Meta وبدون كلمة مرور.", to: "/connection", cta: "", connect: true }
      : { done: connected, title: "اربط حساب إنستقرام حقك", text: "دقيقة وحدة عبر Meta الرسمي، بدون كلمة مرور إنستقرام. لازم يكون الحساب «احترافي» (أعمال أو صانع محتوى) — التحويل مجاني من إعدادات إنستقرام.", to: "/connection", cta: "اربط حسابي" },
    { done: allTotal > 0, title: "أنشئ أول أتمتة", text: "اختر المنشور، والكلمة اللي يكتبها المتابع، والرسالة اللي توصله.", to: !connected && fbPage ? "/campaigns/fb/new" : "/campaigns?new=1", cta: "أتمتة جديدة" },
    { done: allActive > 0, title: "جرّبها ثم فعّلها", text: "المحاكاة تبيّن لك وش يصير بالضبط، بدون إرسال أي رسالة حقيقية.", to: allTotal > 0 ? "/campaigns" : "/simulator", cta: allTotal > 0 ? "الأتمتة" : "المحاكاة" },
  ];
  // Optional: the store, for orders and profit per campaign (only when the plan includes it).
  if (stores?.plan) steps.push({ done: storeConnected, title: "اربط متجرك (اختياري)", text: "سلة: تعرف كم طلب وربح جابت كل أتمتة، بصلاحيات قراءة فقط.", to: "/connection", cta: "اربط المتجر" });
  const next = steps.findIndex((s) => !s.done);
  const wide = fbOffered && next === 0;
  const tile = (brand: "instagram" | "facebook") => {
    const on = brand === "instagram" ? connected : !!fbPage;
    return (
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="flex w-full items-center justify-between gap-2">
          {brand === "instagram" ? <InstagramLogo size={24} /> : <FacebookLogo size={24} />}
          <span className={`chip ${on ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "surface-2 muted"}`}>{on ? "● تم الربط" : "غير مربوط"}</span>
        </div>
        <b className="text-sm">{brand === "instagram" ? "إنستقرام" : "فيسبوك"}</b>
        <span className="muted min-w-0 max-w-full truncate text-[11.5px]" dir={on ? "auto" : undefined}>
          {on ? (brand === "instagram" ? (igName ? `@${igName}` : "") : fbPage?.name ?? "") : brand === "instagram" ? "حساب احترافي (أعمال أو صانع محتوى)" : "صفحة فيسبوك تديرها"}
        </span>
        <Link to="/connection" className={`btn mt-1 min-h-9 px-3 text-xs ${on || !wide ? "btn-ghost" : "btn-primary"}`}>{on ? "إدارة الربط" : brand === "instagram" ? "اربط إنستقرام" : "اربط فيسبوك"}</Link>
      </div>
    );
  };
  return (
    <section className="card border-violet-500/30 p-4 sm:p-5" aria-labelledby="start-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="start-title" className="font-display text-lg font-extrabold">ابدأ هنا</h2>
        <span className="muted text-xs">{steps.filter((s) => s.done).length} من {steps.length} خطوات</span>
        <p className="muted w-full text-xs">{fbOffered ? "اربط إنستقرام أو فيسبوك (أو الاثنين)، بعدها أنشئ أتمتتك، وإذا عندك متجر اربطه عشان تشوف المبيعات والربح." : "ابدأ بربط إنستقرام (أساسي)، بعدها أنشئ أتمتتك، وإذا عندك متجر اربطه عشان تشوف المبيعات والربح."}</p>
      </div>
      <ol className={`mt-3 grid gap-2 ${wide ? (steps.length > 3 ? "md:grid-cols-2 xl:grid-cols-[1.7fr_1fr_1fr_1fr]" : "md:grid-cols-[1.7fr_1fr_1fr]") : steps.length > 3 ? "md:grid-cols-2 xl:grid-cols-4" : "md:grid-cols-3"}`}>
        {steps.map((s, i) => (
          <li key={s.title} className={`flex gap-3 rounded-2xl border p-3 ${i === next ? "border-violet-500/50 bg-violet-500/5" : "border-[var(--border)]"}`}>
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${s.done ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : i === next ? "grad text-white" : "surface-2 muted"}`} aria-hidden>
              {s.done ? <Icon name="check" size={14} /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <b className={`block text-sm ${s.done ? "muted line-through decoration-1" : ""}`}>{s.title}<span className="sr-only">{s.done ? " (تم)" : ""}</span></b>
              {(!s.done || s.connect) && <p className="muted mt-0.5 text-xs leading-relaxed">{s.done ? "تقدر تربط المنصة الثانية أي وقت من «الربط»." : s.text}</p>}
              {s.connect ? (
                (i === next || !connected || !fbPage) && <div className={`mt-2 flex flex-col gap-2 ${wide ? "sm:flex-row" : ""}`}>{tile("instagram")}{tile("facebook")}</div>
              ) : (
                i === next && <Link to={s.to} className="btn btn-primary mt-2 min-h-10 px-4 text-sm">{s.cta}</Link>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Customers without a confirmed email cannot recover their password: a gentle reminder until they add one. */
function EmailNudge() {
  const { data } = useAsync(() => api<{ email: string | null; verified: boolean; enabled: boolean }>("/api/account/email").catch(() => null), []);
  if (!data || !data.enabled || data.verified) return null;
  return (
    <Alert tone="warn">
      📧 {data.email ? "أكّد إيميلك" : "أضف إيميلك"} عشان تقدر تسترجع حسابك لو نسيت كلمة المرور.{" "}
      <Link to="/settings" className="font-bold underline">من الإعدادات ←</Link>
    </Alert>
  );
}

const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

/** «كم جابت لك شيّك»: one clear number per thing the automation did this month (or last month), with a copy-to-share. */
function ValueCard() {
  const [back, setBack] = useState<0 | 1>(0);
  const { data } = useAsync(() => api<any>(`/api/growth/value?back=${back}`).catch(() => null), [back], undefined, `/api/growth/value?${back}`);
  if (!data) return null;
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  const cur = data.store?.currency === "SAR" || !data.store?.currency ? "ر.س" : data.store.currency;
  const month = `${AR_MONTHS[data.month.m - 1]} ${data.month.y}`;
  const hours = data.hours_saved >= 1 ? `${n(data.hours_saved)} ساعة` : `${n(data.replies)} دقيقة`;
  const lines = [
    `🎁 كم جابت لي شيّك — ${month}`,
    `👥 ردّت على ${n(data.people)} شخص`,
    `💬 ${n(data.replies)} رد تلقائي`,
    ...(data.clicked ? [`🔗 ${n(data.clicked)} ضغطوا الرابط`] : []),
    ...(data.store && data.store.orders ? [`🛍️ ${n(data.store.orders)} طلب من الأتمتة بقيمة ${n(data.store.revenue)} ${cur}`] : []),
    `⏱️ وفّرت عليّ تقريبًا ${hours}`,
  ];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast("تم النسخ — شاركه وين ما تبغى");
    } catch {
      toast("ما قدرنا ننسخ — انسخه يدويًا", "bad");
    }
  };
  const small = [
    { icon: "💬", label: "ردود أرسلناها", value: n(data.replies) },
    { icon: "🔗", label: "ضغطوا الرابط", value: n(data.clicked) },
    ...(data.store ? [{ icon: "🛍️", label: "طلبات من أتمتتك", value: n(data.store.orders), hint: data.store.orders ? `بقيمة ${n(data.store.revenue)} ${cur}` : undefined }] : []),
    { icon: "⏱️", label: "كم وقت وفّرناه لك", value: `≈ ${hours}` },
  ];
  return (
    <Card
      className="bg-gradient-to-b from-violet-500/[0.04] to-transparent"
      title={<span className="flex items-center gap-2">🎁 كم جابت شيّك</span>}
      action={
        <div className="flex items-center gap-2">
          <div className="seg" role="group" aria-label="الشهر">
            <button type="button" aria-pressed={back === 0} className={back === 0 ? "on" : ""} onClick={() => setBack(0)}>هذا الشهر</button>
            <button type="button" aria-pressed={back === 1} className={back === 1 ? "on" : ""} onClick={() => setBack(1)}>الشهر الماضي</button>
          </div>
          <button className="btn btn-ghost min-h-9 px-3 text-xs" onClick={copy}>📋 نسخ</button>
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-4">
        <div className="relative grid size-28 shrink-0 place-items-center">
          <svg viewBox="0 0 120 120" className="absolute inset-0" aria-hidden>
            <defs><linearGradient id="vc-ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7c3aed" /><stop offset="1" stopColor="#f97316" /></linearGradient></defs>
            <circle cx="60" cy="60" r="52" fill="none" stroke="url(#vc-ring)" strokeWidth="9" />
          </svg>
          <div className="text-center"><div className="font-display text-2xl font-extrabold tabular-nums">{n(data.people)}</div><div className="muted text-[11px]">شخص</div></div>
        </div>
        <p className="font-display text-base font-extrabold leading-8 sm:text-lg">
          في {month} ردّت شيّك على <span className="text-[var(--primary)]">{n(data.people)} شخص</span>
          {data.store && data.store.orders ? <>، وجابت لك <span className="text-emerald-700 dark:text-emerald-400">{n(data.store.orders)} طلب</span></> : null}
          <br />ووفّرت عليك تقريبًا <span className="text-[var(--primary)]">{hours}</span>
        </p>
      </div>
      <div className={`grid gap-2 ${small.length === 4 ? "grid-cols-2" : "grid-cols-3"}`}>
        {small.map((t) => (
          <div key={t.label} className="surface-2 rounded-2xl p-3">
            <div className="muted text-xs">{t.icon} {t.label}</div>
            <div className="font-display mt-1 text-xl font-extrabold tabular-nums">{t.value}</div>
            {"hint" in t && t.hint && <div className="muted text-[11px]">{t.hint}</div>}
          </div>
        ))}
      </div>
      <p className="muted mt-2 text-[11px]">الوقت تقديري (دقيقة لكل رد) · الأرقام تجمع إنستقرام وفيسبوك وواتساب</p>
    </Card>
  );
}
