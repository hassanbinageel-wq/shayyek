import { useEffect, useState } from "react";
import { api } from "../api";
import { isNative, openOAuth } from "../platform";
import { askConfirm } from "./Confirm";
import { Alert, Card, Modal, fmtTime, toast, useAsync } from "./ui";

/** Facebook Page connection (top plan): one page per subscription, comments and Messenger. */
export function FacebookConnect({ isOwner }: { isOwner: boolean }) {
  const { data, reload } = useAsync(() => api<any>("/api/facebook"), []);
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
  // Not switched on for the service yet: only the owner sees why.
  if (!data.configured && !isOwner) return null;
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
    });

  return (
    <>
      <Card title={<span className="flex items-center gap-2"><span className="grid size-6 place-items-center rounded-full bg-[#1877f2] text-sm font-black text-white" aria-hidden>f</span>صفحة فيسبوك</span>}>
        {!data.configured ? (
          <Alert tone="warn">ربط فيسبوك يحتاج إعداد تطبيق Meta: أضف <span dir="ltr">FACEBOOK_APP_SECRET</span> في GitHub Secrets، ورابط الرجوع <span dir="ltr">{data.redirect_uri}</span> في Facebook Login، ورابط الاستقبال <span dir="ltr">{data.webhook_url}</span> في Webhooks ← Page.</Alert>
        ) : !data.allowed ? (
          <div className="space-y-3">
            <p className="muted text-sm">ردود تلقائية على تعليقات صفحتك ورسائل ماسنجر — نفس أتمتة إنستقرام.</p>
            <Alert tone="info">متاح في <b>الباقة الاحترافية</b>. <a className="font-semibold underline" href="#/subscription">رقِّ باقتك</a></Alert>
          </div>
        ) : p ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              {p.picture_url ? <img src={p.picture_url} alt="" referrerPolicy="no-referrer" className="size-14 rounded-full object-cover" /> : <div className="grid size-14 place-items-center rounded-full bg-[#1877f2] text-2xl font-black text-white">f</div>}
              <div>
                <div className="text-lg font-bold">{p.name ?? "صفحة فيسبوك"}</div>
                <div className="muted text-xs" dir="ltr">Page ID: {p.page_id}</div>
              </div>
            </div>
            <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
              <div><dt className="muted">استقبال التعليقات والرسائل</dt><dd>{p.webhook_status === "subscribed" ? <span className="font-semibold text-emerald-600 dark:text-emerald-400">مفعّل ✓</span> : "غير مفعّل — أعد الربط"}</dd></div>
              <div><dt className="muted">آخر حدث وصل</dt><dd>{fmtTime(p.last_webhook_at)}</dd></div>
            </dl>
            <Alert tone="info">الردود التلقائية على فيسبوك جاية في التحديث الجاي — الحين الصفحة مربوطة وتستقبل التعليقات والرسائل.</Alert>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-ghost" disabled={busy} onClick={connect}>إعادة الربط</button>
              <button
                className="btn btn-danger"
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
                فصل الصفحة
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="muted text-sm">اربط <b>صفحة</b> فيسبوك (مو الحساب الشخصي) عشان يرد شيّك على تعليقاتها ورسائل ماسنجر. صفحة وحدة لكل اشتراك.</p>
            <button className="btn btn-primary !bg-[#1877f2] !bg-none" disabled={busy} onClick={connect}>ربط صفحة فيسبوك</button>
          </div>
        )}
      </Card>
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
