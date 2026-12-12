import { useState } from "react";
import { navigate } from "../App";
import { api } from "../api";
import { askConfirm } from "./Confirm";
import { Modal, fmtTime, toast, useAsync } from "./ui";

type Kind = "comment" | "message" | "welcome";
type Rule = { id: number; kind: Kind; name: string; status: "active" | "paused"; match_all: boolean; keywords: string[]; public_reply_text: string | null; dm_text: string | null; dm_url: string | null; post_ids: string[] };
type Reply = { id: number; rule_name: string | null; keyword: string | null; public_status: string; dm_status: string; error: string | null; created_at: number };

const STATUS: Record<string, [string, string]> = {
  sent: ["✓", "text-emerald-600 dark:text-emerald-400"],
  failed: ["✕", "text-red-600 dark:text-red-400"],
  skipped: ["—", "muted"],
};
const REASON: Record<string, string> = { cooldown: "نفس الشخص خلال 24 ساعة", quota: "خلصت رسائل الباقة", no_token: "الصفحة تحتاج إعادة ربط" };

/** Automatic replies to Facebook Page comments (shown once a page is connected and the plan includes Facebook). */
const KINDS: Array<[Kind, string, string]> = [
  ["comment", "تعليقات الصفحة", "💬"],
  ["message", "رسائل ماسنجر", "✉️"],
  ["welcome", "رسالة ترحيب", "👋"],
];
const KIND_LABEL = Object.fromEntries(KINDS.map(([k, l, i]) => [k, `${i} ${l}`])) as Record<Kind, string>;

/** Facebook automations on the Automation page; creating and editing open the step-by-step wizard. */
export function FacebookRules() {
  const fb = useAsync(() => api<any>("/api/facebook"), []);
  const show = !!fb.data?.allowed && !!fb.data?.page;
  const { data, reload } = useAsync(() => (show ? api<{ rules: Rule[]; replies: Reply[]; max: number }>("/api/facebook/rules") : Promise.resolve(null)), [show]);
  const [log, setLog] = useState(false);
  if (!show || !data) return null;

  const toggle = async (r: Rule) => {
    try {
      await api(`/api/facebook/rules/${r.id}`, { method: "PUT", body: { ...r, status: r.status === "active" ? "paused" : "active" } });
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const remove = async (r: Rule) => {
    if (!(await askConfirm({ title: `حذف «${r.name}»؟`, message: "يتوقف الرد التلقائي على تعليقات فيسبوك بهذه الكلمات.", confirmLabel: "احذف", danger: true }))) return;
    try {
      await api(`/api/facebook/rules/${r.id}`, { method: "DELETE" });
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  return (
    <section className="rounded-2xl border border-[#1877f2]/30 bg-[var(--surface)] p-4" aria-label="ردود تعليقات فيسبوك">
      <header className="flex flex-wrap items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#1877f2] font-[Arial] text-2xl font-black text-white" aria-hidden>f</span>
        <div className="min-w-0 flex-1">
          <div className="font-display font-extrabold">أتمتة فيسبوك</div>
          <div className="muted truncate text-xs">صفحة «{fb.data.page.name ?? "فيسبوك"}» — تعليقات الصفحة ورسائل ماسنجر</div>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          {data.replies.length > 0 && <button className="btn btn-ghost min-h-10 flex-1 text-sm sm:flex-none" onClick={() => setLog(true)}>آخر الردود</button>}
          {data.rules.length < data.max && <button className="btn btn-primary min-h-10 flex-1 text-sm !bg-[#1877f2] !bg-none sm:flex-none" onClick={() => navigate("/campaigns/fb/new")}>+ أتمتة فيسبوك</button>}
        </div>
      </header>
      {data.rules.length === 0 ? (
        <p className="muted mt-3 text-sm">ما عندك ردود تلقائية على فيسبوك. أضف كلمة مثل «السعر» وشيّك يرد على كل من يكتبها في تعليق أو رسالة، أو رسالة ترحيب لكل من يراسل صفحتك أول مرة.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {data.rules.map((r) => (
            <li key={r.id} className="surface-2 flex flex-wrap items-center gap-2 rounded-xl p-2.5">
              <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                <div className="flex items-center gap-2 text-sm font-bold">
                  <span className="truncate">{r.name}</span>
                  <span className="chip surface-2 shrink-0 text-[10px]">{KIND_LABEL[r.kind] ?? KIND_LABEL.comment}</span>
                  <span className={`chip text-[10px] ${r.status === "active" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "surface-2 muted"}`}>{r.status === "active" ? "نشط" : "متوقف"}</span>
                </div>
                <div className="muted truncate text-xs">
                  {r.kind === "welcome" ? "أول رسالة من أي شخص" : r.match_all ? (r.kind === "message" ? "كل الرسائل" : "كل التعليقات") : r.keywords.map((k) => `«${k}»`).join(" · ")}{r.kind === "comment" ? (r.post_ids.length ? ` · ${r.post_ids.length} منشور` : " · كل المنشورات") : ""} ← {[r.dm_text && (r.kind === "comment" ? "رسالة خاصة" : "رد في ماسنجر"), r.public_reply_text && "رد على التعليق"].filter(Boolean).join(" + ")}
                </div>
              </div>
              <button className="btn btn-ghost min-h-9 text-xs" onClick={() => toggle(r)}>{r.status === "active" ? "إيقاف" : "تشغيل"}</button>
              <button className="btn btn-ghost min-h-9 text-xs" onClick={() => navigate(`/campaigns/fb/${r.id}`)}>تعديل</button>
              <button className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={() => remove(r)}>حذف</button>
            </li>
          ))}
        </ul>
      )}

      <Modal open={log} onClose={() => setLog(false)} title="آخر ردود فيسبوك">
        <ul className="space-y-1.5 text-sm">
          {data.replies.map((r) => (
            <li key={r.id} className="surface-2 rounded-xl p-2.5">
              <div className="flex items-center justify-between gap-2">
                <b className="truncate">{r.rule_name ?? "رد محذوف"}{r.keyword ? ` · «${r.keyword}»` : ""}</b>
                <span className="muted shrink-0 text-xs">{fmtTime(r.created_at)}</span>
              </div>
              <div className="text-xs">
                الخاص <span className={STATUS[r.dm_status]?.[1]}>{STATUS[r.dm_status]?.[0]}</span> · التعليق <span className={STATUS[r.public_status]?.[1]}>{STATUS[r.public_status]?.[0]}</span>
                {r.error && <span className="muted"> · {REASON[r.error] ?? r.error}</span>}
              </div>
            </li>
          ))}
        </ul>
      </Modal>
    </section>
  );
}
