import { useState } from "react";
import { api } from "../api";
import { Badge, Card, Modal, Spinner, Toggle, fmtTime, toast, useAsync } from "./ui";
import { REASONS } from "../pages/Logs";

/** Recovered comments: who commented, on which post, what happened and which messages the system sent. */
export function RecoveredList({ onClose }: { onClose: () => void }) {
  const { data, loading } = useAsync(() => api("/api/recover/items?days=7"), []);
  return (
    <Modal open onClose={onClose} title="التعليقات المسترجعة (آخر 7 أيام)">
      {loading && !data ? (
        <Spinner />
      ) : !data?.items?.length ? (
        <p className="muted py-6 text-center text-sm">لم يُسترجع أي تعليق خلال آخر 7 أيام — كل التنبيهات وصلت في وقتها ✅</p>
      ) : (
        <div className="divide-y divide-[var(--border)]">
          {data.items.map((i: any) => {
            const answered = i.status === "processed" && i.flow_id;
            return (
              <div key={i.id} className="flex gap-3 py-3">
                <a href={i.permalink ?? undefined} target="_blank" rel="noreferrer" className="h-16 w-12 shrink-0 overflow-hidden rounded-md bg-gradient-to-br from-violet-700 via-fuchsia-600 to-orange-500">
                  {i.thumbnail_url && <img src={i.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />}
                </a>
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    {i.sender_username ? (
                      <a href={`https://www.instagram.com/${i.sender_username}`} target="_blank" rel="noreferrer" className="font-bold hover:underline" dir="ltr">@{i.sender_username}</a>
                    ) : (
                      <span className="muted font-bold">حساب غير معروف</span>
                    )}
                    {answered ? (
                      <Badge value={i.state === "content_sent" ? "content_sent" : i.state} />
                    ) : (
                      <span className="surface-2 rounded-full px-2 py-0.5 text-[11px]">لم يُرد: {REASONS[String(i.reason ?? "").split(" ")[0]] ?? i.reason ?? i.status}</span>
                    )}
                    {i.link_clicks > 0 && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] text-sky-800 dark:bg-sky-900/40 dark:text-sky-300">🔗 ضغط الرابط</span>}
                  </div>
                  <div className="mt-0.5">💬 «<span className="break-words">{i.text}</span>»</div>
                  <div className="muted text-xs">
                    {i.caption ? `على: ${i.caption.slice(0, 60)}${i.caption.length > 60 ? "…" : ""}` : `منشور ${i.media_id ?? ""}`}
                    {i.campaign_name ? ` · أتمتة «${i.campaign_name}»` : ""} · علّق {fmtTime(i.event_time)} · استُرجع {fmtTime(i.received_at)}
                  </div>
                  {i.sent?.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {i.sent.map((m: any, k: number) => (
                        <div key={k} className="rounded-xl bg-gradient-to-l from-violet-600 to-indigo-500 px-3 py-1.5 text-xs whitespace-pre-wrap break-words text-white">
                          {m.text}
                          <span className="block text-[10px] opacity-70">🤖 أُرسلت {fmtTime(m.created_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {i.public_reply_status === "accepted" && <div className="muted mt-1 text-xs">+ رد عام تحت التعليق ✅</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

function Bar({ label, used, limit, pct, info }: { label: string; used: number; limit: number; pct: number; info: string }) {
  const color = pct >= 90 ? "bg-red-500" : pct >= 70 ? "bg-amber-500" : "bg-emerald-500";
  const [open, setOpen] = useState(false);
  return (
    <div>
      <div className="mb-1 flex justify-between text-sm">
        <span className="flex items-center gap-1.5">
          {label}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={`ما معنى «${label}»؟`}
            className="surface-2 flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold"
          >
            ؟
          </button>
        </span>
        <span className="tabular-nums">
          <b>{pct}%</b> <span className="muted">({used.toLocaleString("en-US")} من {limit.toLocaleString("en-US")})</span>
        </span>
      </div>
      <div className="surface-2 h-2.5 overflow-hidden rounded-full">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.max(1, pct)}%` }} />
      </div>
      {open && <p className="surface-2 mt-2 rounded-lg p-2.5 text-xs leading-relaxed">{info}</p>}
    </div>
  );
}

const INFO_REQUESTS =
  "كل مرة يتصل فيها أي شيء بخادمك تُحسب «طلبًا»: كل تنبيه يرسله إنستقرام (تعليق جديد، رسالة، ضغطة زر)، كل ضغطة على رابط المحتوى، الفحص الآلي كل دقيقة، وفتحك للتطبيق. الحد المجاني 100 ألف طلب يوميًا، ويكفي عادة آلاف الأشخاص في اليوم.";
const INFO_WRITES =
  "كل مرة يحفظ فيها النظام معلومة في قاعدة البيانات تُحسب «كتابة»: تسجيل التعليق، إنشاء مسار للشخص، حفظ الرسائل، نتيجة التحقق من المتابعة، تحديث حالة الإرسال… التفاعل الواحد يحتاج عدة كتابات، لذلك هذا غالبًا أول حد تقترب منه (100 ألف يوميًا). عند بلوغه تتوقف الردود حتى 03:00 بتوقيت السعودية بدون أي رسوم.";

/** Today's (estimated) share of the Cloudflare free limits, and recovery of comments whose webhook was missed. */
/** Owner-only: today's usage of the free platform limits. Missed comments are recovered automatically every hour. */
export function UsageCard() {
  const { data } = useAsync(() => api("/api/usage"), []);
  const u = data?.usage;
  if (!u) return null;
  return (
    <Card title="استهلاك اليوم من الحد المجاني">
      <div className="space-y-3">
        <Bar label="الطلبات" {...u.requests} info={INFO_REQUESTS} />
        <Bar label="الكتابة في قاعدة البيانات" {...u.writes} info={INFO_WRITES} />
        <p className="muted text-xs">
          تقدير تقريبي من نشاط اليوم (الأرقام الدقيقة في لوحة Cloudflare). يتجدد الحد {fmtTime(u.reset_at)} (03:00 بتوقيت السعودية). عند بلوغ 100% تتوقف
          الردود مؤقتًا بدون أي رسوم، ثم تكمل تلقائيًا.
        </p>
      </div>
    </Card>
  );
}
