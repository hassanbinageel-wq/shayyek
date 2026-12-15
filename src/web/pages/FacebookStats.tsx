import { useMemo, useState } from "react";
import { api } from "../api";
import { Link } from "../App";
import { Icon } from "../components/Icon";
import { Alert, Card, Empty, PageHeader, Spinner, Stat, fmtTime, useAsync } from "../components/ui";
import { BrandTile } from "../components/BrandLogos";
import { FB_KIND_LABEL } from "../components/FacebookRules";
import { Funnel, Metric, PERIODS, pct } from "./CampaignStats";

type Totals = { triggers: number; people: number; reached: number; dm: number; pub: number; failed: number; cooldown: number; quota: number; comments: number; last_at: number | null };
type PostRow = { post_id: string; comments: number; matched: number; people: number; reached: number; pub: number; failed: number; last_at: number | null };
type Post = { id: string; text: string | null; picture: string | null; created_at: number | null };
const REASON: Record<string, string> = { cooldown: "نفس الشخص خلال 24 ساعة", quota: "خلصت رسائل الباقة", no_token: "الصفحة تحتاج إعادة ربط" };
const MARK: Record<string, [string, string]> = { sent: ["✓", "text-emerald-600 dark:text-emerald-400"], failed: ["✕", "text-red-600 dark:text-red-400"], skipped: ["—", "muted"] };

/** Statistics of one Facebook automation, laid out like the Instagram automation statistics. */
export function FacebookStatsPage({ id }: { id: number }) {
  const [days, setDays] = useState(0);
  const { data, loading, error } = useAsync(() => api<{ rule: any; totals: Totals; posts: PostRow[]; replies: any[] }>(`/api/facebook/rules/${id}/stats?days=${days}`), [id, days]);
  const isComment = data?.rule?.kind === "comment";
  // Pictures and text of the posts (the Page's latest posts).
  const { data: pagePosts } = useAsync(() => (isComment ? api<{ posts: Post[] }>("/api/facebook/posts").then((r) => r.posts).catch(() => [] as Post[]) : Promise.resolve([] as Post[])), [isComment]);
  const postById = useMemo(() => new Map((pagePosts ?? []).map((p) => [p.id, p])), [pagePosts]);
  const t = data?.totals;

  return (
    <div className="space-y-4">
      <PageHeader
        title={`إحصائيات: ${data?.rule?.name ?? "…"}`}
        subtitle="أرقام حقيقية من فيسبوك فقط (بدون المحاكاة). «وصلتهم الرسالة» = قبلت Meta إرسالها، وليس بالضرورة أنها قُرئت."
        actions={
          <>
            <Link to={`/campaigns/fb/${id}`} className="btn btn-ghost">✏️ تعديل الأتمتة</Link>
            <Link to="/campaigns" className="btn btn-ghost">→ الأتمتة</Link>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <div className="surface-2 inline-flex rounded-full p-1 text-sm" role="tablist">
          {PERIODS.map(([d, label]) => (
            <button key={d} role="tab" aria-selected={days === d} onClick={() => setDays(d)} className={`rounded-full px-4 py-1.5 font-semibold ${days === d ? "bg-[var(--surface)] shadow" : "muted"}`}>{label}</button>
          ))}
        </div>
        {data && <span className="muted flex items-center gap-1.5 text-sm"><BrandTile brand="facebook" size={26} />فيسبوك · {FB_KIND_LABEL[data.rule.kind as keyof typeof FB_KIND_LABEL]}</span>}
      </div>

      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <Alert tone="bad">{error}</Alert>
      ) : t ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {isComment && <Stat icon={<Icon name="msg" size={18} />} accent="sky" label="التعليقات المستلمة" info="كل التعليقات الجديدة اللي وصلت على منشورات الأتمتة (بدون تعليقات الصفحة نفسها). «طابقت الكلمات» = منها كم تعليق فيه كلمة من كلمات الأتمتة." value={t.comments} hint={`${t.triggers} طابقت الكلمات`} />}
            {!isComment && <Stat icon={<Icon name="msg" size={18} />} accent="sky" label="رسائل طابقت" info={data!.rule.kind === "welcome" ? "كم مرة راسل شخص صفحتك أول مرة وانطبقت رسالة الترحيب." : "كم رسالة ماسنجر فيها كلمة من كلمات الأتمتة."} value={t.triggers} />}
            <Stat icon={<Icon name="users" size={18} />} label="أشخاص وصلهم رد" info="عدد الأشخاص المختلفين اللي وصلهم رد من الأتمتة. الشخص ينحسب مرة وحدة." value={t.people} hint={`${t.triggers} مرة تشغيل`} />
            <Stat icon={<Icon name="send" size={18} />} accent="pink" label="وصلتهم الرسالة" info="كم شخص قبلت Meta إرسال الرسالة الخاصة له في ماسنجر. النسبة = منهم كم من اللي وصلهم رد." value={t.reached} hint={pct(t.reached, t.people)} tone="good" />
            {isComment && <Stat icon={<Icon name="check" size={18} />} accent="green" label="ردود تحت التعليقات" info="كم رد عام نشرته الأتمتة تحت التعليقات." value={t.pub} tone="good" />}
          </div>

          {t.triggers > 0 && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="مسار الأشخاص">
                <Funnel
                  base={Math.max(t.people, t.reached)}
                  steps={[
                    ["وصلهم رد", t.people, ""],
                    ["وصلتهم رسالة خاصة", t.reached, ""],
                  ]}
                />
              </Card>
              <Card title="أين توقف الباقون؟">
                <ul className="space-y-2 text-sm">
                  <li className="flex justify-between"><span>🔁 نفس الشخص خلال 24 ساعة (ما يتكرر له الرد)</span><b className="tabular-nums">{t.cooldown}</b></li>
                  <li className="flex justify-between"><span>⚠️ فشل الإرسال</span><b className="tabular-nums">{t.failed}</b></li>
                  <li className="flex justify-between"><span>📦 خلصت رسائل الباقة</span><b className="tabular-nums">{t.quota}</b></li>
                  {isComment && <li className="flex justify-between"><span>💬 ردود عامة نُشرت تحت التعليقات</span><b className="tabular-nums">{t.pub}</b></li>}
                  {t.last_at && <li className="muted flex justify-between text-xs"><span>آخر تفاعل</span><span>{fmtTime(t.last_at)}</span></li>}
                </ul>
              </Card>
            </div>
          )}

          {isComment && (
            <>
              <h2 className="pt-2 text-lg font-bold">حسب كل منشور</h2>
              {!data!.posts.length ? (
                <Empty title="لا توجد بيانات بعد">ستظهر الأرقام هنا بعد أول تعليق حقيقي على منشورات الأتمتة.</Empty>
              ) : (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {data!.posts.map((m) => {
                    const p = postById.get(m.post_id);
                    return (
                      <div key={m.post_id} className="card overflow-hidden p-0">
                        <div className="flex gap-3 p-3">
                          <div className="h-24 w-20 shrink-0 overflow-hidden rounded-lg bg-gradient-to-br from-[#0866FF] to-[#00a2ff]">
                            {p?.picture ? <img src={p.picture} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center"><BrandTile brand="facebook" size={36} /></div>}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="line-clamp-2 text-sm font-semibold">{p?.text || "منشور بدون وصف"}</div>
                            <div className="muted mt-1 text-xs">منشور{p?.created_at ? ` · ${fmtTime(p.created_at)}` : ""}</div>
                            <div className="mt-1 text-xs">
                              تحويل: <b>{pct(m.reached, m.matched)}</b>
                              {m.last_at ? <span className="muted"> · آخر تفاعل {fmtTime(m.last_at)}</span> : null}
                            </div>
                            <a href={`https://www.facebook.com/${m.post_id}`} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-brand-600 underline">فتح في فيسبوك ↗</a>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 border-t border-[var(--border)] p-2">
                          <Metric label="تعليقات" value={m.comments} />
                          <Metric label="طابقت" value={m.matched} />
                          <Metric label="أشخاص" value={m.people} />
                          <Metric label="وصلتهم الرسالة" value={m.reached} tone="text-sky-600 dark:text-sky-400" />
                          <Metric label="ردود عامة" value={m.pub} tone="text-emerald-600 dark:text-emerald-400" />
                          <Metric label="فشل" value={m.failed} tone={m.failed ? "text-red-600 dark:text-red-400" : undefined} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          <Card title="آخر الردود">
            {!data!.replies.length ? (
              <p className="muted text-sm">ما فيه ردود في هذي الفترة.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {data!.replies.map((x) => (
                  <li key={x.id} className="surface-2 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
                    <span>
                      <b>{x.keyword ? `«${x.keyword}»` : data!.rule.kind === "welcome" ? "ترحيب" : "رد"}</b>
                      <span className="text-xs"> · الخاص <span className={MARK[x.dm_status]?.[1]}>{MARK[x.dm_status]?.[0]}</span>{isComment && <> · التعليق <span className={MARK[x.public_status]?.[1]}>{MARK[x.public_status]?.[0]}</span></>}</span>
                      {x.error && <span className="muted text-xs"> · {REASON[x.error] ?? x.error}</span>}
                    </span>
                    <span className="muted text-xs">{fmtTime(x.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
