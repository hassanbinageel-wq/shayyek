import { useEffect, useState } from "react";
import { BrandTile } from "./BrandLogos";
import { api } from "../api";
import { isNative, openOAuth, PLAY_BUILD } from "../platform";
import { askConfirm } from "./Confirm";
import { Alert, Modal, fmtTime, toast, useAsync } from "./ui";

/** Facebook Page connection (top plan): one page per subscription, comments and Messenger. */
export function FacebookConnect({ isOwner, initial }: { isOwner: boolean; initial?: any }) {
  const { data, reload } = useAsync(() => api<any>("/api/facebook"), [], initial);
  const [busy, setBusy] = useState(false);
  const pickId = new URLSearchParams(location.hash.split("?")[1] ?? "").get("fb_pick");
  const [pick, setPick] = useState<{ id: string; pages: Array<{ id: string; name: string; picture: string | null }> } | null>(null);

  useEffect(() => {
    if (!pickId) return;
    api<any>(`/api/facebook/pending/${encodeURIComponent(pickId)}`)
      .then((r) => setPick({ id: pickId, pages: r.pages }))
      .catch((e) => toast(e.message, "bad"));
    history.replaceState(null, "", location.hash.replace(/[?&]fb_pick=[^&]*/, ""));
  }, [pickId]);

  if (!data) return null;
  // Hidden from customers while it is closed on the server or the Meta app is not set up.
  if (!isOwner && (!data.open || !data.configured)) return null;
  const p = data.page;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const connect = () =>
    run(async () => {
      const r = await api<{ url: string }>("/api/facebook/connect", { body: { client: isNative ? "app" : "web" } });
      await openOAuth(r.url);
    });
  const choose = (pageId: string) =>
    run(async () => {
      const r = await api<any>(`/api/facebook/pending/${encodeURIComponent(pick!.id)}/choose`, { body: { page_id: pageId } });
      toast(`تم ربط صفحة «${r.name}»`);
      setPick(null);
      reload();
      window.dispatchEvent(new Event("shayyek:linked"));
    });

  const tone = p ? (p.webhook_status === "subscribed" ? "border-emerald-500/40" : "border-amber-500/50") : "border-[var(--border)]";
  return (
    <>
      <section className={`rounded-2xl border p-4 ${tone}`} aria-label="فيسبوك">
        <header className="flex items-center gap-3">
          <BrandTile brand="facebook" />
          <div className="min-w-0 flex-1">
            <div className="font-display text-base font-extrabold">فيسبوك</div>
            <div className="muted text-xs" dir="ltr" style={{ textAlign: "right" }}>Facebook Page</div>
          </div>
          {!data.allowed && data.configured ? (
            <span className="chip bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">{PLAY_BUILD ? "مو ضمن باقتك" : "الباقة الاحترافية"}</span>
          ) : p ? (
            <span className={`chip ${p.webhook_status === "subscribed" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"}`}>{p.webhook_status === "subscribed" ? "● متصل" : "يحتاج إعادة ربط"}</span>
          ) : <span className="chip surface-2 muted">غير مربوط</span>}
        </header>
        {!data.configured ? (
          <div className="mt-3"><Alert tone="warn">يحتاج إعداد تطبيق Meta: أضف <span dir="ltr">FACEBOOK_APP_SECRET</span> في GitHub Secrets، ورابط الرجوع <span dir="ltr">{data.redirect_uri}</span> في Facebook Login، ورابط الاستقبال <span dir="ltr">{data.webhook_url}</span> في Webhooks ← Page.</Alert></div>
        ) : !data.allowed ? (
          <div className="mt-3 space-y-3">
            <p className="muted text-xs leading-relaxed">ردود تلقائية على تعليقات صفحتك ورسائل ماسنجر — نفس أتمتة إنستقرام.</p>
            {!PLAY_BUILD && <a className="btn btn-ghost w-full" href="#/subscription">رقِّ باقتك</a>}
          </div>
        ) : p ? (
          <div className="mt-3 space-y-3">
            <div className="surface-2 flex items-center gap-3 rounded-xl p-2.5">
              {p.picture_url ? <img src={p.picture_url} alt="" referrerPolicy="no-referrer" className="size-10 rounded-full object-cover" /> : <span className="grid size-10 place-items-center rounded-full bg-[#1877f2] font-black text-white">f</span>}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{p.name ?? "صفحة فيسبوك"}</div>
                <div className="muted truncate text-[11px]">{p.webhook_status === "subscribed" ? "استقبال التعليقات والرسائل مفعّل ✓" : "الاستقبال غير مفعّل — أعد الربط"} · آخر حدث {fmtTime(p.last_webhook_at)}</div>
              </div>
            </div>
            <a className="btn btn-ghost w-full min-h-10 text-sm" href="#/campaigns">إعداد الردود التلقائية على تعليقات فيسبوك ←</a>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-ghost min-h-10 text-sm" disabled={busy} onClick={connect}>إعادة الربط</button>
              <button
                className="btn btn-danger min-h-10 text-sm"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (!(await askConfirm({ title: "فصل صفحة فيسبوك؟", message: "يتوقف استقبال تعليقات ورسائل الصفحة ويُحذف تفويضها. تقدر تربط نفس الصفحة من جديد — ربط صفحة ثانية يحتاج موافقة الإدارة.", confirmLabel: "افصل", danger: true }))) return;
                    await api("/api/facebook", { method: "DELETE" });
                    toast("تم فصل الصفحة");
                    reload();
                  })
                }
              >
                فصل
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <p className="muted text-xs leading-relaxed">اربط <b>صفحة</b> فيسبوك عشان يرد شيّك على تعليقاتها ورسائل ماسنجر. صفحة وحدة لكل اشتراك.</p>
            <p className="rounded-xl bg-blue-50 p-2.5 text-[11px] leading-relaxed text-blue-900 dark:bg-blue-950/40 dark:text-blue-200">ℹ️ الربط يكون لـ<b>صفحة فيسبوك</b> فقط، مو الحساب الشخصي — هذا شرط Meta لكل أدوات الرد التلقائي. ما عندك صفحة؟ سوّها من فيسبوك ← الصفحات ← إنشاء صفحة.</p>
            <button className="btn btn-primary w-full !bg-[#1877f2] !bg-none" disabled={busy} onClick={connect}>ربط صفحة فيسبوك</button>
          </div>
        )}
        {data.configured && !data.extras?.open && (
          <div className="mt-3 flex items-start gap-2 border-t border-[var(--border)] pt-3 text-xs leading-relaxed">
            <span className="chip shrink-0 bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300">قريبًا</span>
            <span className="muted pt-0.5">نشر المنشورات وجدولتها، وإحصائيات صفحة فيسبوك.</span>
          </div>
        )}
      </section>
      <Modal open={!!pick} onClose={() => setPick(null)} title="اختر صفحة فيسبوك">
        {pick && (
          <div className="space-y-2">
            <p className="muted text-sm">عندك أكثر من صفحة — اختر الصفحة اللي يشتغل عليها شيّك. صفحة وحدة لكل اشتراك.</p>
            {pick.pages.map((pg) => (
              <button key={pg.id} type="button" disabled={busy} onClick={() => choose(pg.id)} className="flex w-full items-center gap-3 rounded-2xl border border-[var(--border)] p-3 text-right hover:bg-[var(--surface-2)]">
                {pg.picture ? <img src={pg.picture} alt="" referrerPolicy="no-referrer" className="size-10 rounded-full object-cover" /> : <div className="grid size-10 place-items-center rounded-full bg-[#1877f2] font-black text-white">f</div>}
                <span className="font-bold">{pg.name}</span>
              </button>
            ))}
          </div>
        )}
      </Modal>
    </>
  );
}
