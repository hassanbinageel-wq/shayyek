import { useState, type ComponentType, type ReactNode } from "react";
import { api } from "../api";
import { PLAY_BUILD } from "../platform";
import { MAX_PINS, pinsToSave, visiblePins } from "../../shared/nav";
import { Icon } from "./Icon";
import { toast } from "./ui";

export interface MenuItem { to: string; label: string; icon: string }

/** One line under each big card. */
const SUBTITLES: Record<string, string> = {
  "/campaigns": "ردودك التلقائية",
  "/schedule": "انشر في وقته",
  "/draws": "اختر الفائزين",
  "/inbox": "محادثات عملائك",
  "/quick-replies": "أزرار الرد الجاهزة",
  "/store": "الطلبات والمبيعات",
  "/analytics": "أداء حسابك",
  "/templates": "رسائل جاهزة",
  "/simulator": "جرّب قبل التشغيل",
  "/logs": "كل اللي صار",
  "/connection": "حساباتك ومتجرك",
  "/settings": "الحساب والأمان",
  "/staff": "فريقك وصلاحياتهم",
  "/download": "شيّك على جوالك",
  "/owner": "المشتركين والباقات",
  "/owner-support": "رسائل العملاء",
  "/usage": "طلبات الخدمة",
  "/subscription": PLAY_BUILD ? "باقتك واستهلاكك" : "باقتك وإيصالاتك",
  "/support": "راسلنا",
};
// By place, not by section: the four cards never share a colour. A light tint; the icon carries the colour.
const TINTS = ["bg-violet-500/12 dark:bg-violet-500/20", "bg-pink-500/12 dark:bg-pink-500/20", "bg-orange-500/12 dark:bg-orange-500/20", "bg-sky-500/12 dark:bg-sky-500/20"];
const INKS = ["text-violet-600 dark:text-violet-300", "text-pink-600 dark:text-pink-300", "text-orange-600 dark:text-orange-300", "text-sky-600 dark:text-sky-300"];

const swap = (a: string[], i: number, j: number) => {
  const n = [...a];
  [n[i], n[j]] = [n[j], n[i]];
  return n;
};

/** «المزيد» (phones): four big cards the person picks and orders, then every other section. */
export function MoreMenu({ items, pins, isOwner, name, sub, unread, isActive, NavLink, onSaved, onClose, onLogout }: {
  /** The sections this login can open, in their fixed order. */
  items: MenuItem[];
  pins: string[] | null;
  isOwner: boolean;
  name: string;
  sub: string;
  unread: number;
  isActive: (to: string) => boolean;
  NavLink: ComponentType<{ to: string; className?: string; children: ReactNode }>;
  onSaved: (pins: string[] | null) => void;
  onClose: () => void;
  onLogout: () => void;
}) {
  const available = items.map((n) => n.to);
  const shown = visiblePins(pins, available, isOwner);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const top = (draft ?? shown).map((to) => items.find((n) => n.to === to)!);
  const rest = items.filter((n) => !top.includes(n));
  const full = top.length >= MAX_PINS;

  const save = async () => {
    if (!draft) return;
    const next = pinsToSave(draft, pins, available, isOwner);
    setBusy(true);
    try {
      await api("/api/auth/menu", { method: "PUT", body: { pins: next } });
      onSaved(next);
      setDraft(null);
      toast("تم حفظ ترتيبك");
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  // The app's bottom bar stays usable over the open menu; only arranging covers it, so a stray tap loses nothing.
  // While arranging, a tap outside doesn't throw the changes away (حفظ or إلغاء does).
  return (
    <div className={`fixed inset-0 ${draft ? "z-[52]" : "z-50"} bg-black/40 lg:hidden`} onClick={() => !draft && onClose()}>
      <div className="card absolute inset-x-0 bottom-0 mx-auto flex max-h-[88dvh] max-w-3xl flex-col overflow-hidden rounded-b-none !rounded-t-3xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal={!!draft} aria-label={draft ? "ترتيب القائمة" : "المزيد"}>
        <div className="mx-auto mb-2 mt-3 h-1.5 w-12 shrink-0 rounded-full bg-[var(--border)]" />
        {draft ? (
          <>
            <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2">
              <b className="font-display text-lg font-extrabold">✏️ رتّب قائمتك</b>
              <button type="button" className="muted min-h-10 text-xs font-bold underline" onClick={() => setDraft(visiblePins(null, available, isOwner))}>رجّع الترتيب الأصلي</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
              <div className="muted mb-2 text-xs font-bold">تطلع فوق ({top.length} من {MAX_PINS})</div>
              <ul className="space-y-2">
                {top.map((n, i) => (
                  <li key={n.to} className="flex items-center gap-2.5 rounded-2xl border border-[var(--border)] p-2">
                    <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${TINTS[i]} ${INKS[i]}`}><Icon name={n.icon} size={19} /></span>
                    <b className="min-w-0 flex-1 truncate text-sm">{n.label}</b>
                    <button type="button" className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-2)] font-bold disabled:opacity-30" disabled={i === 0} aria-label={`ارفع ${n.label}`} onClick={() => setDraft(swap(draft, i, i - 1))}>↑</button>
                    <button type="button" className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-2)] font-bold disabled:opacity-30" disabled={i === top.length - 1} aria-label={`نزّل ${n.label}`} onClick={() => setDraft(swap(draft, i, i + 1))}>↓</button>
                    <button type="button" className="grid size-10 shrink-0 place-items-center rounded-xl bg-red-500/10 font-bold text-red-600 disabled:opacity-30 dark:text-red-400" disabled={top.length === 1} aria-label={`شيل ${n.label} من فوق`} onClick={() => setDraft(draft.filter((x) => x !== n.to))}>✕</button>
                  </li>
                ))}
              </ul>
              <div className="muted mb-1 mt-4 flex items-center justify-between gap-2 text-xs"><b>باقي الأقسام</b><span>{full ? "شيل واحد من فوق عشان تضيف غيره" : "اضغط ＋ عشان يطلع فوق"}</span></div>
              <ul className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
                {rest.map((n) => (
                  <li key={n.to} className="flex min-h-12 items-center gap-2">
                    <Icon name={n.icon} size={19} className="shrink-0 text-violet-600 dark:text-violet-400" />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-bold">{n.label}</span>
                    <button type="button" className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-500/10 text-lg font-bold text-violet-700 disabled:opacity-35 dark:text-violet-300" disabled={full} aria-label={`حط ${n.label} فوق`} onClick={() => setDraft([...draft, n.to])}>＋</button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex shrink-0 gap-2 border-t border-[var(--border)] px-4 pt-3" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 0.75rem)" }}>
              <button type="button" className="btn btn-primary flex-1" disabled={busy} onClick={save}>{busy ? "…" : "حفظ"}</button>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDraft(null)}>إلغاء</button>
            </div>
          </>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-4" style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 6rem)" }}>
            <div className="flex items-center gap-3 pb-3 pt-1">
              <span className="grad font-display grid size-11 shrink-0 place-items-center rounded-xl text-lg font-extrabold text-white" aria-hidden>{(name || "?")[0]?.toUpperCase()}</span>
              <span className="min-w-0 flex-1 leading-tight"><b className="block truncate text-sm">{name}</b><span className="muted block truncate text-xs">{sub}</span></span>
              <button type="button" onClick={onLogout} className="btn btn-ghost min-h-10 shrink-0 text-xs !text-red-600 dark:!text-red-400"><Icon name="logout" size={16} />خروج</button>
            </div>
            <div className="mb-2 flex items-center justify-between">
              <b className="muted text-xs">الأكثر استخدامًا</b>
              <button type="button" className="min-h-9 rounded-xl bg-violet-500/10 px-3 text-xs font-bold text-violet-700 dark:text-violet-300" onClick={() => setDraft(shown)}>✏️ تعديل</button>
            </div>
            {/* A section outside the plan ends with a lock (NavLink): in the card's corner. */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {top.map((n, i) => (
                <NavLink key={n.to} to={n.to} className={`relative flex min-h-24 flex-col items-start justify-between rounded-2xl p-3.5 [&>svg:last-child]:absolute [&>svg:last-child]:left-3.5 [&>svg:last-child]:top-3.5 ${TINTS[i]}`}>
                  <Icon name={n.icon} size={23} className={INKS[i]} />
                  <span className="mt-2 block leading-tight">
                    <b className="font-display block text-base font-extrabold">{n.label}</b>
                    <span className="mt-1 block text-[11px] opacity-75">{SUBTITLES[n.to]}</span>
                  </span>
                  {n.to === "/inbox" && unread > 0 && <span className="absolute left-3 top-3 rounded-full bg-pink-600 px-1.5 text-[11px] font-bold leading-5 text-white">{unread}</span>}
                </NavLink>
              ))}
            </div>
            <b className="muted mb-1 mt-4 block text-xs">باقي الأقسام</b>
            <div className="grid grid-cols-2 gap-x-2 sm:grid-cols-3">
              {rest.map((n) => (
                <NavLink key={n.to} to={n.to} className={`flex min-h-11 items-center gap-2.5 rounded-xl px-2 text-[13px] font-bold ${isActive(n.to) ? "bg-violet-500/10 text-violet-700 dark:text-violet-300" : ""}`}>
                  <Icon name={n.icon} size={20} className="shrink-0 text-violet-600 dark:text-violet-400" />
                  <span className="truncate">{n.label}</span>
                  {n.to === "/inbox" && unread > 0 && <span className="mr-auto rounded-full bg-pink-600 px-1.5 text-[11px] leading-[18px] text-white">{unread}</span>}
                </NavLink>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
