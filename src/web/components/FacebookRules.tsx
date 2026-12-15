import { useEffect, useRef, useState } from "react";
import { navigate } from "../App";
import { api } from "../api";
import { askConfirm } from "./Confirm";
import { Badge, Modal, fmtTime, toast } from "./ui";
import { BrandTile } from "./BrandLogos";
import { Icon } from "./Icon";

export type FbKind = "comment" | "message" | "welcome";
export type FbRule = { id: number; kind: FbKind; name: string; status: "active" | "paused"; match_all: boolean; keywords: string[]; public_reply_text: string | null; dm_text: string | null; dm_url: string | null; post_ids: string[]; sent: number };
export type FbReply = { id: number; rule_name: string | null; keyword: string | null; public_status: string; dm_status: string; error: string | null; created_at: number };
export type FbRulesData = { rules: FbRule[]; replies: FbReply[]; max: number };

export const FB_KIND_LABEL: Record<FbKind, string> = { comment: "تعليقات الصفحة", message: "رسائل ماسنجر", welcome: "رسالة ترحيب" };
const KIND_ICON: Record<FbKind, string> = { comment: "msg", message: "send", welcome: "sparkle" };
const STATUS: Record<string, [string, string]> = {
  sent: ["✓", "text-emerald-600 dark:text-emerald-400"],
  failed: ["✕", "text-red-600 dark:text-red-400"],
  skipped: ["—", "muted"],
};
const REASON: Record<string, string> = { cooldown: "نفس الشخص خلال 24 ساعة", quota: "خلصت رسائل الباقة", no_token: "الصفحة تحتاج إعادة ربط" };

/** A Facebook automation as a card in the Automation list (same size and layout as the Instagram cards). */
export function FbCard({ r, phone, compact, size, onChanged }: { r: FbRule; phone: boolean; compact: boolean; size: number; onChanged: () => void }) {
  const [stats, setStats] = useState(false);
  const copy = async () => {
    try {
      await api(`/api/facebook/rules/${r.id}/duplicate`, { body: {} });
      toast("تم النسخ (متوقفة)");
      onChanged();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const toggle = async () => {
    try {
      await api(`/api/facebook/rules/${r.id}`, { method: "PUT", body: { ...r, status: r.status === "active" ? "paused" : "active" } });
      toast(r.status === "active" ? "تم الإيقاف" : "تم التشغيل");
      onChanged();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const remove = async () => {
    if (!(await askConfirm({ title: `حذف «${r.name}»؟`, message: "تتوقف هذه الأتمتة على فيسبوك وتنحذف.", confirmLabel: "احذف", danger: true }))) return;
    try {
      await api(`/api/facebook/rules/${r.id}`, { method: "DELETE" });
      toast("تم الحذف");
      onChanged();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const words = r.kind === "welcome" ? "مرة" : r.match_all ? "الكل" : String(r.keywords.length);
  return (
    <div className="card group relative flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-xl">
      <div className={`relative grid w-full place-items-center overflow-hidden ${r.status !== "active" ? "opacity-70 grayscale-[30%]" : ""}`} style={{ background: "linear-gradient(135deg,#0866FF,#00a2ff)", height: phone ? 92 : Math.round(size * 0.45) }}>
        <span className="rounded-2xl bg-white/90 p-1 shadow-lg"><BrandTile brand="facebook" size={phone ? 40 : 52} /></span>
        <div className={`absolute ${phone ? "right-2 top-2 origin-top-right scale-90" : "right-3 top-3"}`}>
          <span className="rounded-full bg-white/95 px-0.5 py-0.5 dark:bg-black/60"><Badge value={r.status} label={r.status === "active" ? "نشطة" : "متوقفة"} /></span>
        </div>
        <span className={`absolute flex items-center justify-center rounded-xl bg-white/20 text-white backdrop-blur ${phone ? "left-2 top-2 h-7 w-7" : "left-3 top-3 h-9 w-9"}`}><Icon name={KIND_ICON[r.kind]} size={phone ? 15 : 18} /></span>
        {r.kind === "comment" && r.post_ids.length > 0 && !compact && <span className="chip absolute bottom-3 right-3 bg-black/40 text-white">{r.post_ids.length} منشورات</span>}
      </div>
      <div className={`flex flex-1 flex-col ${phone ? "p-2.5" : compact ? "p-3" : "p-4"}`}>
        <button type="button" onClick={() => navigate(`/campaigns/fb/${r.id}`)} className={`font-display truncate text-right font-extrabold after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-blue-500 ${phone ? "text-[13px]" : "text-[15px]"}`}>{r.name}</button>
        <span className="muted text-[11px] sm:text-xs">فيسبوك · {FB_KIND_LABEL[r.kind]}</span>
        <div className={`grid grid-cols-3 ${phone ? "mt-2 gap-1 text-[10px]" : "mt-3 gap-2 text-xs"}`}>
          <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{r.sent}</b><span className="muted">رد</span></div>
          <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{words}</b><span className="muted">{r.kind === "welcome" ? "لكل شخص" : "كلمات"}</span></div>
          <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{r.kind === "comment" ? (r.post_ids.length || "الكل") : "ماسنجر"}</b><span className="muted">{r.kind === "comment" ? "منشورات" : "القناة"}</span></div>
        </div>
        <div className={`relative z-10 flex gap-1.5 ${phone ? "mt-2" : "mt-3 gap-2"}`}>
          <button className="btn btn-ghost min-h-9 flex-1 text-xs" aria-label={`إحصائيات ${r.name}`} onClick={() => setStats(true)}>
            <Icon name="eye" size={16} />{!compact && "الإحصائيات"}
          </button>
          <FbCardMenu r={r} onStats={() => setStats(true)} onToggle={toggle} onCopy={copy} onRemove={remove} />
        </div>
      </div>
      {stats && <FbStatsModal id={r.id} name={r.name} onClose={() => setStats(false)} />}
    </div>
  );
}

/** The «⋮» menu of a Facebook card (same items as the Instagram cards). */
function FbCardMenu({ r, onStats, onToggle, onCopy, onRemove }: { r: FbRule; onStats: () => void; onToggle: () => void; onCopy: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const item = "block w-full px-4 py-2.5 text-right text-sm hover:bg-[var(--surface-2)]";
  const go = (fn: () => void) => () => { setOpen(false); fn(); };
  return (
    <div className="relative" ref={ref}>
      <button className="btn btn-ghost min-h-9 px-2.5" aria-label="خيارات الأتمتة" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}><Icon name="more" size={18} /></button>
      {open && (
        <div role="menu" className="card absolute bottom-9 left-0 z-20 w-44 overflow-hidden p-0 shadow-xl">
          <button role="menuitem" className={item} onClick={go(onStats)}>📊 الإحصائيات</button>
          <button role="menuitem" className={item} onClick={go(() => navigate(`/campaigns/fb/${r.id}`))}>✏️ تعديل</button>
          <button role="menuitem" className={item} onClick={go(onToggle)}>{r.status === "active" ? "⏸️ إيقاف" : "▶️ تشغيل"}</button>
          {r.kind !== "welcome" && <button role="menuitem" className={item} onClick={go(onCopy)}>📄 نسخ كمسودة</button>}
          <button role="menuitem" className={`${item} text-red-600`} onClick={go(onRemove)}>🗑️ حذف</button>
        </div>
      )}
    </div>
  );
}

type FbStats = { totals: { people: number; dm: number; pub: number; failed: number; skipped: number }; replies: Array<{ id: number; keyword: string | null; public_status: string; dm_status: string; error: string | null; created_at: number }> };

/** One Facebook automation's numbers and its latest replies. */
function FbStatsModal({ id, name, onClose }: { id: number; name: string; onClose: () => void }) {
  const [data, setData] = useState<FbStats | null>(null);
  useEffect(() => {
    api<FbStats>(`/api/facebook/rules/${id}/stats`).then(setData).catch((e) => toast(e.message, "bad"));
  }, [id]);
  const tiles: Array<[string, number | undefined]> = [
    ["شخص وصله رد", data?.totals.people],
    ["رسالة خاصة", data?.totals.dm],
    ["رد تحت تعليق", data?.totals.pub],
    ["فشل", data?.totals.failed],
  ];
  return (
    <Modal open onClose={onClose} title={`إحصائيات «${name}»`}>
      {!data ? (
        <p className="muted text-sm">جارٍ التحميل…</p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {tiles.map(([l, v]) => (
              <div key={l} className="surface-2 rounded-xl p-2.5 text-center"><b className="font-display block text-xl">{v ?? 0}</b><span className="muted text-xs">{l}</span></div>
            ))}
          </div>
          {data.totals.skipped > 0 && <p className="muted text-xs">ما انرسل {data.totals.skipped} مرة لأسباب مثل: نفس الشخص خلال 24 ساعة، أو خلصت رسائل الباقة.</p>}
          {!data.replies.length ? (
            <p className="muted text-sm">ما فيه ردود إلى الحين.</p>
          ) : (
            <ul className="max-h-80 space-y-1.5 overflow-y-auto text-sm">
              {data.replies.map((x) => (
                <li key={x.id} className="surface-2 rounded-xl p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <b className="truncate">{x.keyword ? `«${x.keyword}»` : "رد"}</b>
                    <span className="muted shrink-0 text-xs">{fmtTime(x.created_at)}</span>
                  </div>
                  <div className="text-xs">
                    الخاص <span className={STATUS[x.dm_status]?.[1]}>{STATUS[x.dm_status]?.[0]}</span> · التعليق <span className={STATUS[x.public_status]?.[1]}>{STATUS[x.public_status]?.[0]}</span>
                    {x.error && <span className="muted"> · {REASON[x.error] ?? x.error}</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}

/** The latest Facebook replies (what was sent, what failed and why). */
export function FbRepliesLog({ open, onClose, replies }: { open: boolean; onClose: () => void; replies: FbReply[] }) {
  return (
    <Modal open={open} onClose={onClose} title="آخر ردود فيسبوك">
      {!replies.length ? (
        <p className="muted text-sm">ما فيه ردود إلى الحين.</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {replies.map((r) => (
            <li key={r.id} className="surface-2 rounded-xl p-2.5">
              <div className="flex items-center justify-between gap-2">
                <b className="truncate">{r.rule_name ?? (r.keyword === "القائمة" ? "القائمة التلقائية" : "أتمتة محذوفة")}{r.keyword && r.keyword !== "القائمة" ? ` · «${r.keyword}»` : ""}</b>
                <span className="muted shrink-0 text-xs">{fmtTime(r.created_at)}</span>
              </div>
              <div className="text-xs">
                الخاص <span className={STATUS[r.dm_status]?.[1]}>{STATUS[r.dm_status]?.[0]}</span> · التعليق <span className={STATUS[r.public_status]?.[1]}>{STATUS[r.public_status]?.[0]}</span>
                {r.error && <span className="muted"> · {REASON[r.error] ?? r.error}</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
