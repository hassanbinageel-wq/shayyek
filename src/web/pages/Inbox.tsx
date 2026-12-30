import { DmMenuEditor, MenuHelp } from "../components/DmMenuEditor";
import { BrandTile, FacebookLogo, WhatsAppLogo } from "../components/BrandLogos";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { askConfirm, askText } from "../components/Confirm";
import { Alert, Badge, EmptyState, Modal, PageHeader, Spinner, fmtAgo, fmtTime, toast } from "../components/ui";
import { UserAvatar } from "../components/UserAvatar";
import { Icon } from "../components/Icon";
import { hasPerm, isStaff } from "../lib/me";

/** The built-in labels' default names; the merchant can rename them (shown everywhere in the inbox). */
const DEFAULT_NAMES: Record<string, string> = { inquiry: "استفسار", order: "طلب", complaint: "شكوى", other: "أخرى" };

export const LABELS: Record<string, { text: string; cls: string; icon: string }> = {
  inquiry: { text: "استفسار", icon: "❓", cls: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300" },
  order: { text: "طلب", icon: "🛒", cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" },
  complaint: { text: "شكوى", icon: "⚠️", cls: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300" },
  other: { text: "أخرى", icon: "💬", cls: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300" },
};

/** A built-in label, or one the merchant typed (shown with a tag icon). */
const labelInfo = (label: string) => LABELS[label] ?? { text: label, icon: "🏷️", cls: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300" };

function LabelChip({ label, auto }: { label: string | null; auto?: boolean }) {
  const l = label ? labelInfo(label) : null;
  if (!l) return null;
  return <span className={`chip shrink-0 !py-0 text-[10.5px] ${l.cls}`} title={auto ? "تصنيف تلقائي من كلام الشخص — تقدر تغيّره" : undefined}>{l.icon} {l.text}{auto ? " ·تلقائي" : ""}</span>;
}

const SOURCE: Record<string, string> = { bot: "🤖 تلقائي", manual: "✍️ ردك من هنا", app: "📱 من تطبيق إنستقرام" };

function left(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (h >= 24) return `${Math.floor(h / 24)} يوم و${h % 24} ساعة`;
  return h > 0 ? `${h} ساعة و${m} دقيقة` : `${m} دقيقة`;
}

/** A small Facebook / Instagram mark on an avatar. */
function PlatformDot({ platform }: { platform?: string }) {
  if (platform === "whatsapp") return <span className="absolute -bottom-0.5 -left-0.5 grid place-items-center rounded-full ring-2 ring-[var(--surface)]" title="واتساب"><WhatsAppLogo size={16} /></span>;
  if (platform !== "facebook") return null;
  return <span className="absolute -bottom-0.5 -left-0.5 grid place-items-center rounded-full ring-2 ring-[var(--surface)]" title="ماسنجر"><FacebookLogo size={16} /></span>;
}
/** Conversation key in the list: "ig:<id>" (Instagram) or "fb:<id>" (Messenger). */
const keyOf = (c: { id: number; platform?: string }) => `${c.platform === "facebook" ? "fb" : c.platform === "whatsapp" ? "wa" : "ig"}:${c.id}`;
const pathOf = (key: string) => (key.startsWith("fb:") ? `/api/fb-inbox/${key.slice(3)}` : key.startsWith("wa:") ? `/api/wa-inbox/${key.slice(3)}` : `/api/inbox/${key.slice(3)}`);

function Thread({ id: key, onSent, onDeleted, onBack, custom }: { id: string; onSent: () => void; onDeleted: () => void; onBack: () => void; custom: string[] }) {
  const wa = key.startsWith("wa:");
  // Messenger and WhatsApp conversations share the simple layout (a name, no Instagram profile link).
  const fb = key.startsWith("fb:") || wa;
  const path = pathOf(key);
  const [data, setData] = useState<any>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // The reply box grows with the text (up to about 5 lines), then scrolls.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [text]);
  const load = () => api(path).then(setData).catch((e) => toast(e.message, "bad"));
  useEffect(() => {
    setData(null);
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Scroll only the conversation box (never the page) to the newest message.
  useEffect(() => {
    const el = boxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [data?.messages?.length]);

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api(`${path}/send`, { body: { text } });
      setText("");
      await load();
      onSent();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const where = wa ? "واتساب" : fb ? "ماسنجر" : "إنستقرام";
    if (!(await askConfirm({ title: "حذف المحادثة؟", message: `تنحذف رسائلها من شيّك نهائيًا، وتبقى في ${where}. إذا راسلك الشخص مرة ثانية تبدأ محادثة جديدة.`, confirmLabel: "احذفها", danger: true }))) return;
    setBusy(true);
    try {
      await api(path, { method: "DELETE" });
      toast("انحذفت المحادثة");
      onDeleted();
    } catch (e: any) {
      toast(e.message, "bad");
      setBusy(false);
    }
  };

  if (!data) return <Spinner />;
  const p = data.participant;
  const agent = !data.window_open && !!data.agent_open;
  const remaining = (agent ? data.agent_expires_at : data.window_expires_at) ? (agent ? data.agent_expires_at : data.window_expires_at) - Date.now() : 0;
  return (
    <div className="flex flex-col lg:h-full lg:min-h-0">
      <div className="flex items-center gap-2.5 border-b border-[var(--border)] pb-3">
        <button type="button" className="btn btn-ghost h-10 w-10 shrink-0 p-0 lg:hidden" aria-label="رجوع للمحادثات" onClick={onBack}>
          <Icon name="arrowL" size={18} className="rotate-180" />
        </button>
        <span className="relative shrink-0"><UserAvatar url={p.profile_pic_url} name={p.username} size={40} /><PlatformDot platform={wa ? "whatsapp" : fb ? "facebook" : "instagram"} /></span>
        <div className="min-w-0 flex-1">
          {fb ? (
            <span className="block truncate font-bold">{p.username ?? (wa ? "شخص من واتساب" : "شخص من ماسنجر")}</span>
          ) : p.username ? (
            <a href={`https://www.instagram.com/${p.username}`} target="_blank" rel="noreferrer" className="block truncate font-bold hover:underline" dir="ltr" style={{ textAlign: "right" }}>@{p.username}</a>
          ) : (
            <span className="muted font-bold">حساب غير معروف</span>
          )}
          <div className="muted truncate text-xs">
            {wa ? <>واتساب{p.wa_id ? <> · <span dir="ltr">+{p.wa_id}</span></> : null}</> : fb ? "ماسنجر · صفحة فيسبوك" : data.flows.length ? data.flows.map((f: any) => `${f.campaign_name} · ${f.state === "content_sent" ? "استلم المحتوى" : "لم يكتمل"}${f.link_clicks ? " · ضغط الرابط" : ""}`).join(" | ") : "بدون أتمتة"}
          </div>
        </div>
        {!fb && p.username && (
          <a href={`https://www.instagram.com/${p.username}`} target="_blank" rel="noreferrer" className="btn btn-ghost h-10 shrink-0 px-2.5 text-xs" aria-label="فتح المحادثة في إنستقرام">
            <Icon name="instagram" size={17} /><span className="hidden sm:inline">إنستقرام</span>
          </a>
        )}
        {!isStaff() && (
          <button type="button" className="btn btn-ghost h-10 w-10 shrink-0 p-0 text-red-600" disabled={busy} title="حذف المحادثة" aria-label="حذف المحادثة" onClick={remove}>🗑️</button>
        )}
      </div>
      <div className="flex gap-1.5 overflow-x-auto py-2 [scrollbar-width:none]">
        {data.window_open ? (
          <span className="chip shrink-0 bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300"><Icon name="clock" size={13} />يمكن الرد · باقي {left(remaining)}</span>
        ) : agent ? (
          <span className="chip shrink-0 bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"><Icon name="clock" size={13} />رد يدوي فقط · باقي {left(remaining)}</span>
        ) : (
          <span className="chip surface-2 muted shrink-0"><Icon name="clock" size={13} />{p.last_user_message_at ? "انتهت مدة الرد" : "بانتظار رسالته"}</span>
        )}
        {p.last_follow_status && <span className="shrink-0"><Badge value={p.last_follow_status} /></span>}
        <select
          className="input !h-8 !min-h-0 !w-auto shrink-0 !py-0 text-xs"
          aria-label="تصنيف المحادثة"
          value={p.inbox_label ?? ""}
          onChange={async (e) => {
            let v: string | null = e.target.value || null;
            if (v === "__new") {
              v = (await askText({ title: "تصنيف جديد", label: "اكتب اسم التصنيف (مثل: عميل مهم، بانتظار الدفع)", confirmLabel: "حفظ" }))?.trim().slice(0, 24) || null;
              if (!v) return;
            }
            await api(`${path}/label`, { method: "PUT", body: { label: v } }).catch((err) => toast(err.message, "bad"));
            await load();
            onSent();
          }}
        >
          <option value="">🏷️ بدون تصنيف</option>
          {Object.entries(LABELS).map(([k, l]) => <option key={k} value={k}>{l.icon} {l.text}{p.inbox_label === k && p.inbox_label_source === "auto" ? " (تلقائي)" : ""}</option>)}
          {[...new Set([...custom, ...(p.inbox_label && !LABELS[p.inbox_label] ? [p.inbox_label] : [])])].map((c) => <option key={c} value={c}>🏷️ {c}</option>)}
          <option value="__new">✏️ تصنيف جديد…</option>
        </select>
      </div>
      <div ref={boxRef} className="-mx-3 h-[calc(100dvh-23rem)] min-h-[220px] space-y-2 overflow-y-auto overscroll-contain bg-[var(--surface-2)] px-3 py-3 sm:-mx-4 sm:px-4 lg:h-auto lg:min-h-[200px] lg:flex-1">
        {data.messages.map((m: any) => (
          <div key={m.id} className={`flex ${m.direction === "in" ? "justify-start" : "justify-end"}`}>
            <div className={`max-w-[86%] rounded-2xl px-3 py-2 text-[15px] leading-relaxed shadow-sm sm:max-w-[78%] sm:px-3.5 sm:py-2.5 sm:text-sm ${m.direction === "in" ? "rounded-br-md border border-[var(--border)] bg-[var(--surface)]" : "rounded-bl-md bg-gradient-to-br from-violet-600 to-indigo-500 text-white"}`}>
              {m.direction === "out" && SOURCE[m.source] && <div className="mb-0.5 text-[10.5px] opacity-75">{fb && m.source === "app" ? "📱 من فيسبوك" : SOURCE[m.source]}{m.sent_by ? ` · ${m.sent_by}` : ""}</div>}
              <div className="whitespace-pre-wrap break-words">{m.text || <span className="opacity-60">(مرفق أو رسالة بدون نص)</span>}</div>
              <div className={`mt-1 text-[10.5px] ${m.direction === "in" ? "muted" : "opacity-75"}`}>{fmtTime(m.created_at)}</div>
            </div>
          </div>
        ))}
      </div>
      {data.window_open || agent ? (
        <div className="border-t border-[var(--border)] pt-2.5">
          {agent && (
            <div className="mb-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[12.5px] leading-relaxed text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-200">
              👤 مرّت 24 ساعة على آخر رسالة منه — تقدر ترد عليه <b>بنفسك</b> لين {left(remaining)}.
            </div>
          )}
          <SavedReplies onPick={(body) => { setText((t) => (t.trim() ? `${t.trim()}\n${body}` : body)); inputRef.current?.focus(); }} username={p.username} />
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              className="input !min-h-[44px] max-h-40 min-w-0 flex-1 resize-none rounded-3xl py-2.5 leading-snug [field-sizing:content]"
              rows={1}
              maxLength={1000}
              value={text}
              aria-label="ردك"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
              }}
              placeholder="اكتب ردك…"
            />
            <button className="btn btn-primary h-11 w-11 shrink-0 rounded-full p-0 sm:w-auto sm:px-5" disabled={busy || !text.trim()} onClick={send} aria-label="إرسال">
              <Icon name="send" size={18} /><span className="hidden sm:inline">{busy ? "…" : "إرسال"}</span>
            </button>
          </div>
          {!agent && <div className="muted mt-1.5 text-[11px]">يُرسل من حسابك · تقدر ترد خلال {left(remaining)} (24 ساعة من آخر رسالة منه).</div>}
        </div>
      ) : (
        <div className="pt-3"><Alert tone="info">{p.last_user_message_at ? <>مرّت 24 ساعة على آخر رسالة من هذا الشخص، و{fb ? "ماسنجر" : "إنستقرام"} ما يسمح بالرد لين يراسلك مرة ثانية.</> : <>وصله ردك التلقائي على تعليقه. تقدر ترد عليه هنا أول ما يراسلك.</>}</Alert></div>
      )}
    </div>
  );
}

/** «الردود السريعة» (the DM menu): its own page in the sidebar, under «الرسائل». */
export function QuickRepliesPage() {
  const [help, setHelp] = useState(false);
  const [menuPlatform, setMenuPlatform] = useState<"instagram" | "facebook">("instagram");
  // The platform choice shows once a Facebook page is connected (and the plan includes Facebook).
  const [fbMenu, setFbMenu] = useState(false);
  useEffect(() => {
    api<any>("/api/facebook").then((r) => setFbMenu(!!r?.allowed && !!r?.page)).catch(() => undefined);
  }, []);
  return (
    <div className="space-y-4">
      <PageHeader
        title="الردود السريعة"
        subtitle="رسالة بأزرار توصل للي يراسلك أو يكتب كلمة تحددها، وكل زر يفتح محتوى ورابط وأزرار جديدة."
        actions={<button type="button" className="min-h-10 px-1 text-sm font-bold underline decoration-red-500 decoration-1 underline-offset-[6px] hover:text-red-600" onClick={() => setHelp(true)}>كيف تشتغل؟</button>}
      />
      <MenuHelp open={help} onClose={() => setHelp(false)} />
      {fbMenu && (
        <div className="grid max-w-md grid-cols-2 gap-2" role="group" aria-label="المنصة">
          {(["instagram", "facebook"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={menuPlatform === k} onClick={() => setMenuPlatform(k)} className={`flex items-center gap-2.5 rounded-2xl border-2 p-2.5 text-right font-bold transition ${menuPlatform === k ? (k === "facebook" ? "border-[#0866FF] bg-[#0866FF]/5" : "border-pink-500 bg-pink-500/5") : "border-[var(--border)] hover:bg-[var(--surface-2)]"}`}>
              <BrandTile brand={k} size={36} />
              {k === "instagram" ? "إنستقرام" : "ماسنجر (فيسبوك)"}
            </button>
          ))}
        </div>
      )}
      <DmMenuEditor key={menuPlatform} platform={fbMenu ? menuPlatform : "instagram"} />
    </div>
  );
}

export function InboxPage() {
  // Old links to the menu tab («#/inbox?view=menu») now open its own page.
  useEffect(() => {
    if (location.hash.includes("view=menu")) location.replace("#/quick-replies");
  }, []);
  return <Chats tabs={null} />;
}

function Chats({ tabs }: { tabs: React.ReactNode }) {
  const [list, setList] = useState<any[] | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [platform, setPlatform] = useState("");
  // The platform filter shows once a Facebook page or a WhatsApp number is connected.
  const [hasFb, setHasFb] = useState(false);
  const [hasWa, setHasWa] = useState(false);
  useEffect(() => {
    api<any>("/api/facebook").then((r) => setHasFb(!!r?.page)).catch(() => undefined);
    api<any>("/api/whatsapp").then((r) => setHasWa(!!r?.account)).catch(() => undefined);
  }, []);
  const showFb = hasFb || !!list?.some((c) => c.platform === "facebook");
  const showWa = hasWa || !!list?.some((c) => c.platform === "whatsapp");
  // No conversation at all (not a search or a filter without results): the next step instead of search and labels.
  const blank = !!list && !list.length && !q.trim() && !label && !platform;
  const [linked, setLinked] = useState<boolean | null>(null);
  useEffect(() => {
    if (blank && linked === null) api<any>("/api/account").then((r) => setLinked(r.account?.status === "active" || !!r.facebook || !!r.whatsapp), () => undefined);
  }, [blank, linked]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [editNames, setEditNames] = useState<Record<string, string> | null>(null);
  // The merchant's names for the built-in labels.
  for (const k of Object.keys(DEFAULT_NAMES)) LABELS[k].text = names[k] || DEFAULT_NAMES[k];
  useEffect(() => {
    api<Record<string, string>>("/api/inbox-label-names").then(setNames).catch(() => undefined);
  }, []);
  // Labels the merchant typed themselves (anything that is not a built-in one).
  const custom = Object.keys(counts).filter((k) => k !== "none" && !LABELS[k]).sort();
  const lastCounts = useRef(0);
  const load = (force = false) => {
    // The counts per label change slowly: refreshed at most every 2 minutes (they read many rows).
    if (force || Date.now() - lastCounts.current > 120_000) {
      lastCounts.current = Date.now();
      api<Array<{ label: string | null; n: number }>>("/api/inbox-labels").then((r) => setCounts(Object.fromEntries(r.map((x) => [x.label ?? "none", x.n])))).catch(() => undefined);
    }
    return api<any[]>(`/api/inbox?q=${encodeURIComponent(q)}&label=${encodeURIComponent(label)}&platform=${platform}`).then(setList).catch((e) => toast(e.message, "bad"));
  };
  const saveNames = async () => {
    if (!editNames) return;
    try {
      setNames(await api<Record<string, string>>("/api/inbox-label-names", { method: "PUT", body: editNames }));
      setEditNames(null);
      toast("تم حفظ أسماء التصنيفات");
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  // Fill missing / expired profile pictures once per visit (small batches, official User Profile API).
  useEffect(() => {
    let stop = false;
    (async () => {
      for (let i = 0; i < 4 && !stop; i++) {
        const r = await api<{ checked: number; updated: number }>("/api/inbox/avatars", { body: {} }).catch(() => null);
        if (!r || !r.checked) break;
        if (r.updated) load();
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    load(true);
    const t = setInterval(() => load(), 20_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, label, platform]);

  return (
    <div className="space-y-4">
      <div className={open !== null ? "hidden lg:block" : ""}>
        <PageHeader title="الرسائل" subtitle={blank ? "كل رسائل الخاص في مكان واحد." : "المحادثات التي بدأتها الأتمتة أو وصلتك عبر الخاص. الرد اليدوي متاح خلال 24 ساعة من آخر رسالة من الشخص."} />
        {tabs ? <div className="mt-3">{tabs}</div> : null}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[400px_minmax(0,1fr)] lg:items-start">
        {/* The list scrolls inside its own panel (mouse wheel / finger); the page and the open conversation stay put. */}
        <div className={`card flex h-[calc(100dvh-20rem)] min-h-[340px] min-w-0 flex-col p-2 sm:p-3 lg:sticky lg:top-20 lg:h-[calc(100dvh-15rem)] lg:min-h-[420px] ${open !== null ? "hidden lg:flex" : ""}`}>
          {!blank && <div className="mb-2 flex gap-2">
            <input className="input min-w-0 flex-1" placeholder="بحث باسم الحساب…" aria-label="بحث باسم الحساب" value={q} onChange={(e) => setQ(e.target.value)} />
            <button type="button" className="btn btn-ghost shrink-0 px-3" title="تعديل أسماء التصنيفات" aria-label="تعديل أسماء التصنيفات" onClick={() => setEditNames({ ...names })}>✏️</button>
          </div>}
          {(showFb || showWa) && (
            <div className={`mb-2 grid shrink-0 gap-1.5 ${showFb && showWa ? "grid-cols-4" : "grid-cols-3"}`} role="group" aria-label="تصفية حسب المنصة">
              {([["", "الكل"], ["instagram", "إنستقرام"], ...(showFb ? [["facebook", "ماسنجر"]] : []), ...(showWa ? [["whatsapp", "واتساب"]] : [])] as Array<["" | "instagram" | "facebook" | "whatsapp", string]>).map(([k, t]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={platform === k}
                  onClick={() => setPlatform(k)}
                  className={`flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-2 px-1.5 text-sm font-bold transition ${
                    platform === k
                      ? k === "facebook" ? "border-[#0866FF] bg-[#0866FF]/5" : k === "whatsapp" ? "border-[#25D366] bg-[#25D366]/5" : k === "instagram" ? "border-pink-500 bg-pink-500/5" : "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-300"
                      : "border-[var(--border)] hover:bg-[var(--surface-2)]"
                  }`}
                >
                  {k && <BrandTile brand={k} size={26} />}
                  {t}
                </button>
              ))}
            </div>
          )}
          {/* One row that slides under the finger; with a mouse the labels wrap instead. */}
          {!blank && <div className="-mx-1 mb-2 flex shrink-0 gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] lg:flex-wrap lg:overflow-visible [&::-webkit-scrollbar]:hidden" role="group" aria-label="تصفية حسب التصنيف">
            {[["", "الكل", ""], ...Object.entries(LABELS).map(([k, l]) => [k, l.text, l.icon]), ...custom.map((c) => [c, c, "🏷️"]), ["none", "بدون تصنيف", "🏷️"]].map(([k, t, ic]) => (
              <button key={k} type="button" aria-pressed={label === k} onClick={() => setLabel(k)} className={`chip min-h-[42px] shrink-0 !px-3.5 !text-sm lg:min-h-9 lg:!px-3 lg:!text-[13px] ${label === k ? "grad text-white" : "surface-2"}`}>
                {ic} {t}{k && counts[k] ? <span className="opacity-75"> {counts[k]}</span> : null}
              </button>
            ))}
          </div>}
          <Modal open={!!editNames} onClose={() => setEditNames(null)} title="أسماء التصنيفات">
            {editNames && (
              <div className="space-y-3">
                <p className="muted text-sm">غيّر اسم أي تصنيف بالكلام اللي يناسبك. الفاضي يرجع للاسم الأصلي. التصنيف التلقائي يبقى يشتغل بنفس الطريقة.</p>
                {Object.keys(DEFAULT_NAMES).map((k) => (
                  <label key={k} className="block">
                    <span className="mb-1 block text-sm font-semibold">{LABELS[k].icon} {DEFAULT_NAMES[k]}</span>
                    <input className="input" maxLength={24} placeholder={DEFAULT_NAMES[k]} value={editNames[k] ?? ""} onChange={(e) => setEditNames({ ...editNames, [k]: e.target.value })} />
                  </label>
                ))}
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn btn-ghost" onClick={() => setEditNames(null)}>إلغاء</button>
                  <button type="button" className="btn btn-primary" onClick={saveNames}>حفظ</button>
                </div>
              </div>
            )}
          </Modal>
          {!list ? (
            <Spinner />
          ) : blank ? (
            <div className="my-auto">
              {linked === false && hasPerm("connection") ? (
                <EmptyState icon={<Icon name="msg" size={28} />} title="ما وصلتك رسائل بعد" text="اربط إنستقرام، وأي رسالة توصلك تطلع لك هنا." action={<a href="#/connection" className="btn btn-primary">اربط حساب إنستقرام</a>} />
              ) : (
                <EmptyState icon={<Icon name="msg" size={28} />} title="ما وصلتك رسائل بعد" text={linked && hasPerm("campaigns") ? "شغّل أتمتة، وأي شخص تراسله أو يراسلك يطلع لك هنا." : "أي رسالة توصلك تطلع لك هنا."} action={linked && hasPerm("campaigns") ? <a href="#/campaigns" className="btn btn-primary">روح للأتمتة</a> : undefined} />
              )}
            </div>
          ) : !list.length ? (
            <p className="muted py-6 text-center text-sm">{label || q.trim() ? "ما فيه محادثات بهذا التصنيف أو البحث." : "ما فيه محادثات على هذي المنصة بعد."}</p>
          ) : (
            <div className="-mx-1 min-h-0 flex-1 divide-y divide-[var(--border)] overflow-y-auto overscroll-contain px-1">
              {list.map((c) => (
                <button key={keyOf(c)} onClick={() => setOpen(keyOf(c))} className={`flex w-full items-start gap-2.5 rounded-xl px-2 py-2.5 text-right transition hover:bg-[var(--surface-2)] ${open === keyOf(c) ? "bg-violet-500/10 shadow-[inset_-3px_0_0_#7c3aed]" : ""}`}>
                  <span className="relative shrink-0"><UserAvatar url={c.profile_pic_url} name={c.username} size={40} /><PlatformDot platform={c.platform} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {c.platform === "facebook" || c.platform === "whatsapp" ? (
                        <span className="min-w-0 truncate font-bold">{c.username ?? (c.platform === "whatsapp" ? "شخص من واتساب" : "شخص من ماسنجر")}</span>
                      ) : (
                        <span className="min-w-0 truncate font-bold" dir="ltr">{c.username ? `@${c.username}` : "حساب غير معروف"}</span>
                      )}
                      {c.unread > 0 && <span className="rounded-full bg-pink-600 px-1.5 text-[11px] text-white">{c.unread}</span>}
                      <span className="muted mr-auto shrink-0 text-xs" title={fmtTime(c.last_message_at)}>{fmtAgo(c.last_message_at)}</span>
                    </div>
                    <div className="muted truncate text-xs">
                      {c.last_direction === "out" ? "↩ " : ""}
                      {c.last_text ?? ""}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <LabelChip label={c.inbox_label} auto={c.inbox_label_source === "auto"} />
                      {c.window_open && <span className="text-[10px] text-emerald-700 dark:text-emerald-400">● يمكن الرد</span>}
                      {!c.window_open && c.agent_open && <span className="text-[10px] text-amber-700 dark:text-amber-400">● رد يدوي لخدمة العميل</span>}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className={`card min-w-0 p-3 sm:p-4 lg:sticky lg:top-20 lg:flex lg:h-[calc(100dvh-15rem)] lg:min-h-[420px] lg:flex-col ${open === null ? "hidden" : ""}`}>
          {open === null ? (
            <p className="muted py-10 text-center text-sm">اختر محادثة من القائمة.</p>
          ) : (
            <Thread key={open} id={open} onSent={() => load(true)} onDeleted={() => { setOpen(null); load(true); }} onBack={() => setOpen(null)} custom={custom} />
          )}
        </div>
      </div>
    </div>
  );
}

/** Saved replies: tap to insert into the reply box; add, edit and delete in place. {{username}} is filled in. */
function SavedReplies({ onPick, username }: { onPick: (body: string) => void; username: string | null }) {
  const [items, setItems] = useState<any[] | null>(null);
  const [edit, setEdit] = useState<any | null>(null);
  const load = () => api<any[]>("/api/saved-replies").then(setItems).catch(() => setItems([]));
  useEffect(() => {
    load();
  }, []);
  const save = async () => {
    try {
      const body = { title: edit.title, body: edit.body };
      if (edit.id) await api(`/api/saved-replies/${edit.id}`, { method: "PUT", body });
      else await api("/api/saved-replies", { body });
      setEdit(null);
      load();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  if (!items) return null;
  return (
    <div className="mb-2">
      <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
        {items.map((r) => (
          <span key={r.id} className="chip surface-2 shrink-0 !pe-1">
            <button
              type="button"
              title={r.body}
              onClick={() => {
                onPick(r.body.replace(/\{\{\s*username\s*\}\}/g, username ? `@${username}` : ""));
                api(`/api/saved-replies/${r.id}/use`, { body: {} }).catch(() => undefined);
              }}
            >
              ⚡ {r.title}
            </button>
            <button type="button" className="muted ms-1 rounded px-1 hover:bg-[var(--surface)]" aria-label={`تعديل ${r.title}`} onClick={() => setEdit({ ...r })}>✎</button>
          </span>
        ))}
        <button type="button" className="chip shrink-0 border border-dashed border-[var(--border)]" onClick={() => setEdit({ title: "", body: "" })}>+ رد محفوظ</button>
      </div>
      {edit && (
        <div className="surface-2 mt-1 space-y-2 rounded-2xl p-3">
          <input className="input" placeholder="اسم مختصر (مثل: السعر، الشحن، المقاسات)" maxLength={60} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
          <textarea className="input min-h-[5rem]" placeholder="نص الرد… تقدر تكتب {{username}} ويتعبّى باسم الشخص" maxLength={1000} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-9 text-sm" disabled={!edit.title.trim() || !edit.body.trim()} onClick={save}>حفظ</button>
            <button type="button" className="btn btn-ghost min-h-9 text-sm" onClick={() => setEdit(null)}>إلغاء</button>
            {edit.id && (
              <button type="button" className="btn btn-danger min-h-9 text-sm" onClick={async () => {
                await api(`/api/saved-replies/${edit.id}`, { method: "DELETE" }).catch((e) => toast(e.message, "bad"));
                setEdit(null);
                load();
              }}>حذف</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
