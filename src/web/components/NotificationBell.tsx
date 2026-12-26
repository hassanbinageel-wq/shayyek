import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Link } from "../App";
import { Icon } from "./Icon";
import { fmtTime } from "./ui";
import { me } from "../lib/me";
import { startPresence } from "../lib/presence";
import { isNative, openAppDownload } from "../platform";
import { consumeOpenedNotice } from "../lib/push";

/** Important notifications (stock, disconnected account, failures, subscription, story suggestions) behind the bell. */
const KIND_ICON: Record<string, string> = { stock: "📦", story: "📣", reauth: "🔌", failures: "⚠️", spike: "🔥", expiry: "⏳", usage: "📊", domain: "🌐", plan: "📨", service: "🛠️", message: "✉️", support: "🎧", support_reply: "🎧", security: "🔐" };

/**
 * The service owner's bell is split into sections. A notification's section comes from its kind, and for the
 * «plan» / «service» / «system» kinds from the emoji its title starts with.
 */
const OWNER_SECTIONS = [
  ["all", "الكل"],
  ["payments", "💳 المدفوعات"],
  ["codes", "🎟️ الأكواد والعروض"],
  ["customers", "👥 العملاء"],
  ["support", "🎧 الدعم"],
  ["health", "🛠️ صحة الخدمة"],
  ["mine", "✨ حسابي"],
] as const;
type Section = (typeof OWNER_SECTIONS)[number][0];
export function ownerSection(n: { kind: string; title: string }): Exclude<Section, "all"> {
  const t = n.title.trim();
  if (n.kind === "support" || n.kind === "support_reply") return "support";
  if (n.kind === "security") return "mine"; // a new login to the owner's own account
  if (/^(💳|⚠️ دفعة|⚠️ ترقية)/u.test(t)) return "payments";
  if (/^(🎟️|🤖)/u.test(t)) return "codes";
  if (/^(📭|🔐|🔒|⏳|⛔)/u.test(t)) return "customers";
  if (n.kind === "system" || n.kind === "usage" || n.kind === "domain") return "health";
  return "mine";
}

/** Kinds that ring: a message from the owner, a service notice, support messages. */
const RING = new Set(["message", "service", "support", "support_reply", "security"]);
const SEEN_KEY = "hsn_last_ring";

/** A short two-note chime, synthesized (no audio file). Browsers may stay silent until the page was tapped once. */
function chime() {
  try {
    const AC: typeof AudioContext | undefined = (window as any).AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    void ctx.resume().catch(() => undefined);
    [880, 1318.5].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.55);
    });
    setTimeout(() => void ctx.close().catch(() => undefined), 1500);
  } catch {
    /* no sound */
  }
}

export function NotificationBell({ route, onAlert }: { route: string; onAlert?: () => void }) {
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<any[] | null>(null);
  const [section, setSection] = useState<Section>("all");
  // Only the service owner's bell has sections; customers see one list.
  const sections = me.is_owner;
  // Opened from a web push (…?__n=<id>): that notification counts as read and opened.
  useEffect(() => {
    consumeOpenedNotice();
    window.addEventListener("hashchange", consumeOpenedNotice);
    return () => window.removeEventListener("hashchange", consumeOpenedNotice);
  }, []);
  const shown = !items ? null : sections && section !== "all" ? items.filter((n) => ownerSection(n) === section) : items;
  const fresh = (k: Section) => (items ?? []).filter((n) => !n.read_at && (k === "all" || ownerSection(n) === k)).length;
  const box = useRef<HTMLDivElement>(null);
  const refresh = () =>
    api<{ unread: number; latest: { id: number; kind: string } | null }>("/api/app-notifications/unread")
      .then((r) => {
        setUnread(r.unread);
        // A new owner message / notice / support message: a chime and a short flash of the top bar.
        if (r.latest && RING.has(r.latest.kind)) {
          let seen = 0;
          try {
            seen = Number(localStorage.getItem(SEEN_KEY) || 0);
          } catch {
            /* private mode */
          }
          if (r.latest.id > seen) {
            try {
              localStorage.setItem(SEEN_KEY, String(r.latest.id));
            } catch {
              /* private mode */
            }
            chime();
            onAlert?.();
          }
        }
      })
      .catch(() => undefined);
  useEffect(() => {
    refresh();
    // Checks only while the app is in front of the customer (no requests from a background tab or app);
    // coming back checks at once, and the app also says it is open (presence) for the owner's list.
    const t = setInterval(() => !document.hidden && refresh(), 30_000);
    const onVis = () => !document.hidden && refresh();
    document.addEventListener("visibilitychange", onVis);
    const stopPresence = startPresence();
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
      stopPresence();
    };
  }, []);
  useEffect(() => setOpen(false), [route]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const toggle = async () => {
    if (open) return setOpen(false);
    setOpen(true);
    const r = await api<{ items: any[]; unread: number }>("/api/app-notifications").catch(() => ({ items: [], unread: 0 }));
    setItems(r.items);
    if (r.unread) {
      await api("/api/app-notifications/read", { body: {} }).catch(() => undefined);
      setUnread(0);
    }
  };
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        onClick={toggle}
        className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)]"
        aria-label={`الإشعارات المهمة${unread ? ` (${unread} جديد)` : ""}`}
        aria-expanded={open}
      >
        <Icon name="bell" size={18} />
        {unread > 0 && <span className="absolute -left-1 -top-1 min-w-[18px] rounded-full bg-pink-600 px-1 text-center text-[10px] font-bold leading-[18px] text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className={`card fixed inset-x-3 top-16 z-50 max-h-[75vh] overflow-hidden p-0 shadow-xl sm:absolute sm:inset-x-auto sm:left-0 sm:top-12 ${sections ? "sm:w-[30rem]" : "sm:w-96"}`} role="dialog" aria-label="الإشعارات المهمة">
          <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
            <b className="text-sm">الإشعارات المهمة</b>
            <div className="flex items-center gap-3">
              {!!shown?.length && (
                <button
                  type="button"
                  className="muted text-xs hover:underline"
                  onClick={async () => {
                    if (sections && section !== "all") {
                      // Clears only the open section.
                      const ids = shown.map((n) => n.id);
                      await Promise.all(ids.map((id) => api(`/api/app-notifications/${id}`, { method: "DELETE" }).catch(() => undefined)));
                      setItems((l) => (l ?? []).filter((x) => !ids.includes(x.id)));
                    } else {
                      await api("/api/app-notifications", { method: "DELETE" }).catch(() => undefined);
                      setItems([]);
                    }
                  }}
                >
                  {sections && section !== "all" ? "مسح القسم" : "مسح الكل"}
                </button>
              )}
              <Link to="/settings" className="muted text-xs hover:underline">الإعدادات</Link>
            </div>
          </div>
          {sections && (
            <div className="flex flex-wrap gap-1.5 border-b border-[var(--border)] px-3 py-2" role="tablist" aria-label="أقسام الإشعارات">
              {OWNER_SECTIONS.map(([k, label]) => {
                const count = items ? (k === "all" ? items.length : items.filter((n) => ownerSection(n) === k).length) : 0;
                const neu = fresh(k);
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={section === k}
                    onClick={() => setSection(k)}
                    className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-bold transition ${section === k ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-200" : "border-[var(--border)] muted"}`}
                  >
                    {label}
                    {count > 0 && <span className={`mr-1 rounded-full px-1.5 ${neu ? "bg-pink-600 text-white" : "bg-[var(--surface-2)]"}`}>{neu || count}</span>}
                  </button>
                );
              })}
            </div>
          )}
          <div className={`${sections ? "max-h-[calc(75vh-8rem)]" : "max-h-[calc(75vh-3rem)]"} divide-y divide-[var(--border)] overflow-y-auto`}>
            {!shown ? (
              <p className="muted p-6 text-center text-sm">…</p>
            ) : !shown.length ? (
              <p className="muted p-6 text-center text-sm">{sections && section !== "all" ? "ما فيه إشعارات في هذا القسم." : "ما فيه إشعارات بعد. هنا يوصلك تنبيه المخزون، انقطاع الربط، فشل الرسائل، وانتهاء الاشتراك، واقتراحات مثل «حان وقت ستوري»."}</p>
            ) : (
              shown.map((n) => (
                <Link key={n.id} to={n.link || "/"} onClick={(e) => {
                  void api(`/api/app-notifications/${n.id}/click`, { body: {} }).catch(() => undefined);
                  // «تنزيل آخر تحديث» in the Android app: straight to the download in the browser.
                  if (isNative && n.link === "/download") {
                    e.preventDefault();
                    void openAppDownload().then((ok) => { if (!ok) location.hash = "#/download"; });
                  }
                }} className={`flex gap-3 px-4 py-3 text-right transition hover:bg-[var(--surface-2)] ${n.read_at ? "" : "bg-violet-500/5"}`}>
                  <span className="text-lg leading-6" aria-hidden>{n.title.match(/^\p{Extended_Pictographic}️?/u)?.[0] ?? KIND_ICON[n.kind] ?? "🔔"}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">{n.title.replace(/^\p{Extended_Pictographic}️?\s*/u, "")}</div>
                    {n.body && <p className="muted mt-0.5 whitespace-pre-line text-xs leading-relaxed">{n.body}</p>}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                      <span className="muted">{fmtTime(n.created_at)}</span>
                      {n.expires_at && <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">⏳ يختفي بعد {Math.max(1, Math.ceil((n.expires_at - Date.now()) / 86_400_000))} يوم</span>}
                    </div>
                  </div>
                  {!n.read_at && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-pink-600" aria-label="جديد" />}
                  <button
                    type="button"
                    className="muted -m-1 h-7 w-7 shrink-0 rounded-lg text-sm hover:bg-[var(--surface)]"
                    aria-label="حذف الإشعار"
                    onClick={async (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      await api(`/api/app-notifications/${n.id}`, { method: "DELETE" }).catch(() => undefined);
                      setItems((l) => (l ?? []).filter((x) => x.id !== n.id));
                    }}
                  >
                    ×
                  </button>
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
