import { useState } from "react";
import { BrandTile } from "./BrandLogos";
import { api } from "../api";
import { openOAuth } from "../platform";
import { askConfirm } from "./Confirm";
import { Alert, fmtTime, toast, useAsync } from "./ui";

/** WhatsApp Business number (top plan): one number per subscription, connected with Meta's Embedded Signup. */
export function WhatsAppConnect({ isOwner }: { isOwner: boolean }) {
  const { data, reload } = useAsync(() => api<any>("/api/whatsapp"), []);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  // Hidden from customers until the owner opens it for them.
  if (!isOwner && (!data.open || !data.configured)) return null;
  const a = data.account;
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
  // The signup runs on its own page (Meta's popup); it opens in the browser, also from the app.
  const connect = () =>
    run(async () => {
      const r = await api<{ url: string }>("/api/whatsapp/signup", { body: {} });
      await openOAuth(r.url);
    });
  const ok = a?.webhook_status === "subscribed";
  return (
    <section className={`rounded-2xl border p-4 ${a ? (ok ? "border-emerald-500/40" : "border-amber-500/50") : "border-[var(--border)]"}`} aria-label="واتساب">
      <header className="flex items-center gap-3">
        <BrandTile brand="whatsapp" />
        <div className="min-w-0 flex-1">
          <div className="font-display text-base font-extrabold">واتساب</div>
          <div className="muted text-xs" dir="ltr" style={{ textAlign: "right" }}>WhatsApp Business</div>
        </div>
        {!data.allowed && data.configured ? (
          <span className="chip bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">الباقة الاحترافية</span>
        ) : a ? (
          <span className={`chip ${ok ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"}`}>{ok ? "● متصل" : "يحتاج إعادة ربط"}</span>
        ) : <span className="chip surface-2 muted">غير مربوط</span>}
      </header>
      {!data.configured ? (
        <div className="mt-3"><Alert tone="warn">يحتاج إعداد في Meta: إعداد «Embedded Signup» في Facebook Login for Business، ثم ضع رقم الإعداد (Configuration ID) من صفحة الإدارة. رابط الاستقبال للـ Webhooks: <span dir="ltr">{data.webhook_url}</span></Alert></div>
      ) : !data.allowed ? (
        <div className="mt-3 space-y-3">
          <p className="muted text-xs leading-relaxed">ردود تلقائية على رسائل واتساب، ورسالة ترحيب، وأزرار — والرد اليدوي من «الرسائل».</p>
          <a className="btn btn-ghost w-full" href="#/subscription">رقِّ باقتك</a>
        </div>
      ) : a ? (
        <div className="mt-3 space-y-3">
          <div className="surface-2 flex items-center gap-3 rounded-xl p-2.5">
            <BrandTile brand="whatsapp" size={40} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{a.verified_name ?? "رقم واتساب"}</div>
              <div className="muted truncate text-[11px]"><span dir="ltr">{a.display_phone ?? ""}</span> · {ok ? "استقبال الرسائل مفعّل ✓" : "الاستقبال غير مفعّل — أعد الربط"} · آخر حدث {fmtTime(a.last_webhook_at)}</div>
            </div>
          </div>
          <a className="btn btn-ghost w-full min-h-10 text-sm" href="#/campaigns">إعداد الردود التلقائية على واتساب ←</a>
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-ghost min-h-10 text-sm" disabled={busy} onClick={connect}>إعادة الربط</button>
            <button
              className="btn btn-danger min-h-10 text-sm"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (!(await askConfirm({ title: "فصل رقم واتساب؟", message: "يتوقف استقبال رسائل الرقم ويُحذف تفويضه. المحادثات السابقة تبقى في «الرسائل».", confirmLabel: "افصل", danger: true }))) return;
                  await api("/api/whatsapp", { method: "DELETE" });
                  toast("تم فصل الرقم");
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
          <p className="muted text-xs leading-relaxed">اربط رقم واتساب للأعمال عشان يرد شيّك على الرسائل تلقائيًا، وتشوف المحادثات في «الرسائل». رقم واحد لكل اشتراك.</p>
          <p className="rounded-xl bg-emerald-50 p-2.5 text-[11px] leading-relaxed text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">ℹ️ استخدم رقم <b>غير مستخدم</b> في تطبيق واتساب أو واتساب للأعمال (يجيك كود تأكيد برسالة أو اتصال). الربط من نافذة Meta الرسمية وبدون كلمات مرور.</p>
          <button className="btn btn-primary w-full !bg-[#25D366] !bg-none" disabled={busy} onClick={connect}>ربط واتساب</button>
        </div>
      )}
    </section>
  );
}
