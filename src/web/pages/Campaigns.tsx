import { lammaStatus } from "../../shared/lamma";
import { parseTiers, racePlaces, raceStatus, tierOf } from "../../shared/race";
import { useEffect, useRef, useState } from "react";
import { FacebookLogo, InstagramLogo, WhatsAppLogo } from "../components/BrandLogos";
import { WaCard, WaRuleEditor, type WaRule, type WaRulesData } from "../components/WhatsAppRules";
import { askConfirm } from "../components/Confirm";
import { api } from "../api";
import { Link, navigate } from "../App";
import { AR_LABELS } from "../../shared/states";
import { NewAutomationChooser } from "../components/NewAutomation";
import { Alert, Badge, Modal, Spinner, fmtAgo, fmtTime, toast, useAsync } from "../components/ui";
import { clearDraft, readDraft, type WizardDraft } from "../lib/wizardDraft";
import { Icon } from "../components/Icon";
import { FbCard, FbRepliesLog, type FbRulesData } from "../components/FacebookRules";
import { MetaThumb } from "../components/MetaThumb";
import { hasPlatform } from "../lib/me";

const TYPE_ICON: Record<string, string> = { comment: "msg", story_reply: "play", story_mention: "sparkle" };
const TYPE_GRAD: Record<string, string> = {
  comment: "linear-gradient(135deg,#7c3aed,#c026d3 60%,#f97316)",
  story_reply: "linear-gradient(135deg,#0ea5e9,#6366f1)",
  story_mention: "linear-gradient(135deg,#f97316,#e11d48)",
};

/** "Copy to a new reel": same messages and settings, attached to the posts/reels picked here, active right away. */
function CopyToReelModal({ c, onClose, onDone }: { c: any; onClose: () => void; onDone: () => void }) {
  const [items, setItems] = useState<any[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState(`${c.name} — ريل جديد`);
  const [busy, setBusy] = useState(false);
  const [reelsOnly, setReelsOnly] = useState(true);
  const load = () => api("/api/media?kind=media").then((r) => setItems(r.items)).catch((e) => toast(e.message, "bad"));
  useEffect(() => {
    load();
  }, []);
  const refresh = async () => {
    setBusy(true);
    try {
      await api("/api/media/refresh", { body: { kind: "media" } });
      await load();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const list = (items ?? [])
    .filter((m) => !reelsOnly || m.media_product_type === "REELS")
    .sort((a, b) => (b.posted_at ?? 0) - (a.posted_at ?? 0))
    .slice(0, 60);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api(`/api/campaigns/${c.id}/duplicate`, { body: { media_ids: picked, name: name.trim() || undefined, activate: true } });
      toast("تم إنشاء الأتمتة وتفعيلها على الريل الجديد ✅");
      onDone();
      navigate(`/campaigns/${r.id}`);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="🎬 نسخ الأتمتة لريل جديد">
      <p className="muted mb-3 text-sm">نفس الكلمات والرسائل والإعدادات، على المنشورات التي تختارها هنا، وتُفعَّل مباشرة. الأتمتة الأصلية تبقى كما هي.</p>
      <label className="mb-1 block text-sm font-semibold">اسم الأتمتة الجديدة</label>
      <input className="input mb-3" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button className="btn btn-ghost text-sm" disabled={busy} onClick={refresh}>🔄 جلب أحدث المنشورات</button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={reelsOnly} onChange={(e) => setReelsOnly(e.target.checked)} /> الريلز فقط</label>
        <span className="muted text-xs">اختيرت {picked.length}</span>
      </div>
      {!items ? (
        <Spinner />
      ) : !list.length ? (
        <p className="muted py-6 text-center text-sm">لا توجد عناصر — اضغط «جلب أحدث المنشورات».</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {list.map((m) => (
            <button
              key={m.media_id}
              type="button"
              onClick={() => toggle(m.media_id)}
              className={`relative aspect-[4/5] overflow-hidden rounded-lg border-2 ${picked.includes(m.media_id) ? "border-[var(--color-brand-500)]" : "border-transparent"}`}
              title={m.caption ?? ""}
            >
              {m.thumbnail_url ? (
                <MetaThumb src={m.thumbnail_url} mediaId={m.media_id} alt="" loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center bg-gradient-to-br from-violet-700 to-orange-500 text-2xl">🎬</div>
              )}
              {picked.includes(m.media_id) && <span className="absolute right-1 top-1 rounded-full bg-[var(--color-brand-500)] px-1.5 text-xs text-white">✓</span>}
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 py-0.5 text-[10px] text-white">{m.caption || "بدون وصف"}</span>
            </button>
          ))}
        </div>
      )}
      <button className="btn btn-primary mt-4 w-full" disabled={busy || !picked.length} onClick={submit}>
        نسخ وتفعيل على {picked.length || "…"} منشور
      </button>
    </Modal>
  );
}

function CardMenu({ c, act, onCopy }: { c: any; act: (fn: () => Promise<unknown>, msg: string) => void; onCopy: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);
  const item = "block w-full px-4 py-2.5 text-right text-sm hover:bg-[var(--surface-2)]";
  return (
    <div className="relative" ref={ref}>
      <button className="btn btn-ghost min-h-9 px-2.5" aria-label="خيارات الأتمتة" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}><Icon name="more" size={18} /></button>
      {open && (
        <div role="menu" className="card absolute bottom-9 left-0 z-20 w-44 overflow-hidden p-0 shadow-xl" onClick={(e) => e.stopPropagation()}>
          <button role="menuitem" className={item} onClick={() => navigate(`/campaigns/${c.id}/stats`)}>📊 الإحصائيات</button>
          <button role="menuitem" className={item} onClick={() => navigate(`/campaigns/${c.id}`)}>✏️ تعديل</button>
          {c.status === "active" ? (
            <button role="menuitem" className={item} onClick={() => act(() => api(`/api/campaigns/${c.id}/status`, { body: { status: "paused" } }), "تم الإيقاف")}>⏸️ إيقاف</button>
          ) : (
            <button role="menuitem" className={item} onClick={() => act(() => api(`/api/campaigns/${c.id}/status`, { body: { status: "active" } }), "تم التفعيل")}>▶️ تشغيل</button>
          )}
          {c.type === "comment" && !c.lamma && !c.race && <button role="menuitem" className={item} onClick={() => { setOpen(false); onCopy(); }}>🎬 نسخ لريل جديد</button>}
          <button role="menuitem" className={item} onClick={() => act(() => api(`/api/campaigns/${c.id}/duplicate`, { body: {} }), (c.race && parseTiers(c.race_tiers).some((t) => t.codes?.length)) || (c.lamma && c.lamma_fallback_codes) ? "تم النسخ كمسودة. اكتب لها أكواد جديدة" : "تم النسخ كمسودة")}>📄 نسخ كمسودة</button>
          <button role="menuitem" className={`${item} text-red-600`} onClick={async () => { setOpen(false); (await askConfirm({ title: `حذف «${c.name}»؟`, message: "تنحذف الأتمتة وتُلغى رسائلها المعلّقة.", confirmLabel: "حذف الأتمتة", danger: true })) && act(() => api(`/api/campaigns/${c.id}`, { method: "DELETE" }), "تم الحذف"); }}>🗑️ حذف</button>
        </div>
      )}
    </div>
  );
}

/** «باقي يومين», for a running «لمّة». */
function timeLeft(ms: number): string {
  const h = Math.ceil(ms / 3_600_000);
  if (h <= 1) return "باقي أقل من ساعة";
  if (h < 24) return h === 2 ? "باقي ساعتين" : `باقي ${h} ${h <= 10 ? "ساعات" : "ساعة"}`;
  const d = Math.round(h / 24);
  return d === 1 ? "باقي يوم" : d === 2 ? "باقي يومين" : `باقي ${d} أيام`;
}
const LAMMA_BADGE = { draft: "مسودة", running: "شغّالة", paused: "متوقفة", done: "اكتملت", missed: "انتهت" } as const;

/** The counter of a «لمّة», in the place of the card's three numbers. */
function LammaCounter({ c, phone }: { c: any; phone: boolean }) {
  const s = lammaStatus(c, Date.now());
  const n = c.lamma_count ?? 0;
  const note = s === "done" ? "يوصلهم الكود" : s === "missed" ? "ما اكتمل العدد" : s === "draft" ? "" : `باقي ${Math.max(0, c.lamma_target - n)}`;
  return (
    <div className={phone ? "mt-2 text-[11px]" : "mt-3 text-[13px]"}>
      <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)] ring-1 ring-inset ring-[var(--border)]" role="progressbar" aria-label="اللي انضموا" aria-valuenow={n} aria-valuemin={0} aria-valuemax={c.lamma_target}>
        <div className="grad h-full rounded-full" style={{ width: `${Math.min(100, (n / c.lamma_target) * 100)}%` }} />
      </div>
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-2">
        <b>{n} من {c.lamma_target} شخص</b>
        <span className="muted">{note}</span>
      </div>
      {s === "running" && <span className="muted block">{timeLeft(c.lamma_ends_at - Date.now())}</span>}
    </div>
  );
}

const RACE_BADGE = { draft: ["draft", "مسودة"], running: ["active", "شغّالة"], paused: ["paused", "متوقفة"], done: ["paused", "خلصت الجوائز"], archived: ["archived", "مؤرشفة"] } as const;
/** Status and label of a card's badge: «لمّة» and «الأسرع يكسب» have their own words. */
function badgeOf(c: any): [string, string] {
  if (c.race) {
    const s = raceStatus(c);
    return s === "done" && c.status === "active" ? ["active", RACE_BADGE.done[1]] : [...RACE_BADGE[s]];
  }
  if (c.lamma && c.status !== "archived") {
    const s = lammaStatus(c, Date.now());
    return [{ running: "active", done: "active", paused: "paused", missed: "paused", draft: "draft" }[s], LAMMA_BADGE[s]];
  }
  return [c.status, { active: "نشطة", paused: "متوقفة", draft: "مسودة", archived: "مؤرشفة" }[c.status as string] ?? c.status];
}

/** The places taken in «الأسرع يكسب», in the place of the card's three numbers. */
function RaceCounter({ c, phone }: { c: any; phone: boolean }) {
  const tiers = parseTiers(c.race_tiers);
  const total = racePlaces(tiers);
  const n = Math.min(c.race_count ?? 0, total);
  const now = tierOf(tiers, n + 1);
  return (
    <div className={phone ? "mt-2 text-[11px]" : "mt-3 text-[13px]"}>
      <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-2)] ring-1 ring-inset ring-[var(--border)]" role="progressbar" aria-label="الفايزين" aria-valuenow={n} aria-valuemin={0} aria-valuemax={total}>
        <div className="grad h-full rounded-full" style={{ width: `${total ? (n / total) * 100 : 0}%` }} />
      </div>
      <b className="mt-1.5 block">فاز {n} من {total}</b>
      <span className="muted block truncate">{now ? `الحين: ${now.tier.prize}` : c.race_rest ? "والباقي توصلهم رسالتهم" : "خلصت كلها"}</span>
    </div>
  );
}

/** Who won what, in order, to hand out the gifts. */
function Winners({ c }: { c: any }) {
  const { data, loading, error } = useAsync(() => api<{ items: Array<{ rank: number; prize: string; code: string | null; state: string; at: number; username: string | null }> }>(`/api/campaigns/${c.id}/winners`), [c.id]);
  if (loading && !data) return <Spinner />;
  if (error) return <Alert tone="bad">{error}</Alert>;
  if (!data?.items.length) return <p className="muted py-6 text-center text-sm">ما فاز أحد للحين. أول ما يعلّقون تشوف أسماءهم هنا.</p>;
  return (
    <ol className="divide-y divide-[var(--border)]">
      {data.items.map((w) => (
        <li key={w.rank} className="flex items-center gap-3 py-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-violet-500/10 text-sm font-extrabold text-violet-700 dark:text-violet-300">{w.rank}</span>
          <div className="min-w-0 flex-1">
            {w.username ? <a href={`https://www.instagram.com/${w.username}`} target="_blank" rel="noreferrer" className="block truncate font-bold hover:underline"><bdi dir="ltr">@{w.username}</bdi></a> : <b className="muted block">حساب غير معروف</b>}
            <span className="block break-words text-sm text-[var(--text-2)]">{w.prize}{w.code && <> · <bdi dir="ltr" className="font-bold">{w.code}</bdi></>}</span>
            <span className="muted block text-xs">{fmtTime(w.at)}</span>
          </div>
          <span className={`shrink-0 text-xs font-bold ${w.state === "content_sent" ? "text-emerald-700 dark:text-emerald-300" : ["failed", "expired", "cancelled"].includes(w.state) ? "text-rose-700 dark:text-rose-300" : "muted"}`}>{w.state === "content_sent" ? "وصلته" : ["failed", "expired", "cancelled"].includes(w.state) ? "ما وصلته" : "توصله الحين"}</span>
        </li>
      ))}
    </ol>
  );
}

type Draft = WizardDraft<{ keywords?: Array<{ keyword: string; kind: string }> }>;

export function CampaignsPage() {
  // Left before saving (kept on this device): shown here too, so it is not found only by pressing «أتمتة جديدة».
  const [winnersOf, setWinnersOf] = useState<any>(null);
  const [draft, setDraft] = useState<Draft | null>(() => readDraft(null));
  const draftWords = (draft?.form.keywords ?? []).filter((k) => k.kind === "include").map((k) => k.keyword).join("، ");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [copyFor, setCopyFor] = useState<any>(null);
  // Facebook: offered once the plan includes it and a page is connected (owner-only until opened to customers).
  const fb = useAsync(() => api<any>("/api/facebook").catch(() => null), [], undefined, "/api/facebook");
  const fbAvail = !!fb.data?.allowed && !!fb.data?.page;
  const [platformF, setPlatformF] = useState("");
  const [choose, setChoose] = useState(false);
  const [fbLog, setFbLog] = useState(false);
  // Facebook automations are listed with the Instagram ones (same cards, same filters).
  const fbRules = useAsync(() => (fbAvail ? api<FbRulesData>("/api/facebook/rules") : Promise.resolve(null)), [fbAvail], undefined, fbAvail ? "/api/facebook/rules" : undefined);
  // WhatsApp: offered once the plan includes it and a number is connected (owner-only until opened to customers).
  const wa = useAsync(() => api<any>("/api/whatsapp").catch(() => null), [], undefined, "/api/whatsapp");
  const waAvail = !!wa.data?.allowed && !!wa.data?.account;
  const waRules = useAsync(() => (waAvail ? api<WaRulesData>("/api/whatsapp/rules") : Promise.resolve(null)), [waAvail], undefined, waAvail ? "/api/whatsapp/rules" : undefined);
  const [waEdit, setWaEdit] = useState<WaRule | null | undefined>(undefined);
  // #/campaigns?new=1 opens the platforms; ?wa=new («واتساب» picked elsewhere, or from the bottom bar here) opens its editor.
  useEffect(() => {
    const read = () => {
      const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
      if (q.get("wa") === "new") setWaEdit(null);
      else if (q.get("new")) setChoose(true);
      else return;
      history.replaceState(null, "", "#/campaigns");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const multi = fbAvail || waAvail;
  // Card size (min card width in px), remembered on this device.
  const [size, setSize] = useState(() => {
    try {
      return Number(localStorage.getItem("hsn.campaignCardSize")) || 320;
    } catch {
      return 320;
    }
  });
  const changeSize = (v: number) => {
    setSize(v);
    try {
      localStorage.setItem("hsn.campaignCardSize", String(v));
    } catch {
      /* storage unavailable */
    }
  };
  // Phones: two campaigns per row (compact cards); the size slider is for larger screens.
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setPhone(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const compact = phone || size < 250;
  const { data, loading, error, reload } = useAsync(
    () => (hasPlatform("instagram") ? api<any[]>(`/api/campaigns?q=${encodeURIComponent(q)}&status=${status}&type=${type}`) : Promise.resolve([] as any[])),
    [q, status, type],
    undefined,
    `/api/campaigns?${q}|${status}|${type}`,
  );

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  return (
    <div className="space-y-4">
      <Modal open={!!winnersOf} onClose={() => setWinnersOf(null)} title="الفايزين">{winnersOf && <Winners c={winnersOf} />}</Modal>
      {copyFor && <CopyToReelModal c={copyFor} onClose={() => setCopyFor(null)} onDone={() => { setCopyFor(null); reload(); }} />}
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div>
            <h1 className="text-2xl font-extrabold leading-tight sm:text-[26px]">الأتمتة</h1>
            {data && <p className="muted mt-1 text-sm">{data.length + (fbRules.data?.rules.length ?? 0) + (waRules.data?.rules.length ?? 0)} أتمتة · {data.filter((c) => c.status === "active").length + (fbRules.data?.rules.filter((r) => r.status === "active").length ?? 0) + (waRules.data?.rules.filter((r) => r.status === "active").length ?? 0)} نشطة</p>}
          </div>
          <label className="hidden items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 sm:flex" title="حجم بطاقات الأتمتة">
            <Icon name="grid" size={15} className="muted" />
            <input
              type="range"
              min={200}
              max={460}
              step={10}
              value={size}
              onChange={(e) => changeSize(Number(e.target.value))}
              aria-label="حجم بطاقات الأتمتة"
              className="size-range w-28 sm:w-36"
            />
            <Icon name="image" size={19} className="muted" />
          </label>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setChoose(true)}><Icon name="plus" size={18} />أتمتة جديدة</button>
      </header>
      {draft && (
        <section className="card flex flex-wrap items-center gap-3 p-4 ring-1 ring-violet-300 dark:ring-violet-700" aria-label="أتمتة ما كمّلتها">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-500/10 text-violet-700 dark:text-violet-300"><Icon name="clock" size={19} /></span>
          <div className="min-w-0 flex-1 basis-48">
            <b className="block">عندك أتمتة ما كمّلتها</b>
            <span className="muted block truncate text-sm">{[draftWords && `كلمة التشغيل: ${draftWords}`, `محفوظة على هذا الجهاز ${fmtAgo(draft.at)}`].filter(Boolean).join(" · ")}</span>
          </div>
          <div className="flex gap-2 max-sm:w-full">
            <button type="button" className="btn btn-primary max-sm:flex-1" onClick={() => navigate("/campaigns/new?resume=1")}>كمّلها</button>
            <button type="button" className="btn btn-ghost" onClick={async () => { if (await askConfirm({ title: "تمسح الأتمتة اللي ما كمّلتها؟", confirmLabel: "امسحها", danger: true })) { clearDraft(null); setDraft(null); } }}>امسحها</button>
          </div>
        </section>
      )}
      <NewAutomationChooser open={choose} onClose={() => setChoose(false)} channels={(fb.loading && !fb.data) || (wa.loading && !wa.data) ? null : { fb: fbAvail, wa: waAvail }} onWhatsapp={() => setWaEdit(null)} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
          <Icon name="search" size={17} className="muted absolute right-3 top-1/2 -translate-y-1/2" />
          <input className="input pr-10" placeholder="بحث بالاسم…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="بحث" />
        </div>
        {multi && (
          <div className="seg max-w-full overflow-x-auto" role="group" aria-label="تصفية حسب المنصة">
            {([["", "كل المنصات"], ...(hasPlatform("instagram") ? [["instagram", "إنستقرام"]] : []), ...(fbAvail ? [["facebook", "فيسبوك"]] : []), ...(waAvail ? [["whatsapp", "واتساب"]] : [])] as Array<[string, string]>).map(([v, l]) => (
              <button key={v} type="button" aria-pressed={platformF === v} aria-label={l} title={l} className={platformF === v ? "on" : ""} onClick={() => setPlatformF(v)}>
                {v === "instagram" ? <InstagramLogo size={22} /> : v === "facebook" ? <FacebookLogo size={22} /> : v === "whatsapp" ? <WhatsAppLogo size={22} /> : l}
              </button>
            ))}
          </div>
        )}
        {fbAvail && !!fbRules.data?.replies.length && (platformF === "" || platformF === "facebook") && (
          <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => setFbLog(true)}>آخر ردود فيسبوك</button>
        )}
        <div className="seg max-w-full overflow-x-auto" role="group" aria-label="تصفية حسب الحالة">
          {[["", "الكل"], ["active", "نشطة"], ["paused", "متوقفة"], ["draft", "مسودة"]].map(([v, l]) => (
            <button key={v} type="button" aria-pressed={status === v} className={status === v ? "on" : ""} onClick={() => setStatus(v)}>{l}</button>
          ))}
        </div>
        <div className="seg max-w-full overflow-x-auto" role="group" aria-label="تصفية حسب النوع">
          {[["", "كل الأنواع"], ["comment", "تعليقات"], ["story_reply", "ردود ستوري"], ["story_mention", "منشن"]].map(([v, l]) => (
            <button key={v} type="button" aria-pressed={type === v} className={type === v ? "on" : ""} onClick={() => setType(v)}>{l}</button>
          ))}
        </div>
      </div>
      {waEdit !== undefined && <WaRuleEditor rule={waEdit} hasWelcome={!!waRules.data?.rules.some((r) => r.kind === "welcome")} onClose={() => setWaEdit(undefined)} onSaved={() => { setWaEdit(undefined); waRules.reload(); }} />}
      {(() => {
        // The last automatic WhatsApp reply failed: say why (Meta's reason), so it can be fixed.
        const last = waRules.data?.replies?.find((x: any) => x.status === "sent" || x.status === "failed");
        return last?.status === "failed" ? (
          <Alert tone="bad">آخر رد تلقائي على واتساب ما انرسل{last.rule_name ? ` («${last.rule_name}»)` : ""} — سبب Meta: <span dir="ltr">{last.error ?? "غير معروف"}</span></Alert>
        ) : null;
      })()}
      {fbRules.data && <FbRepliesLog open={fbLog} onClose={() => setFbLog(false)} replies={fbRules.data.replies} />}
      {(() => {
        const ql = q.trim().toLowerCase();
        // Facebook cards follow the same filters: name search, status (no drafts on Facebook), type (comments only).
        const waList = (platformF !== "" && platformF !== "whatsapp") || !waRules.data ? [] : waRules.data.rules.filter((r) =>
          (!ql || r.name.toLowerCase().includes(ql)) && (!status || r.status === status) && !type);
        const fbList = (platformF !== "" && platformF !== "facebook") || !fbRules.data ? [] : fbRules.data.rules.filter((r) =>
          (!ql || r.name.toLowerCase().includes(ql)) && (!status || r.status === status) && (!type || (type === "comment" && r.kind === "comment")));
        const igOnly = platformF === "" || platformF === "instagram";
        const igList = igOnly ? data ?? [] : [];
        if (igOnly && loading && !data) return <Spinner />;
        if (igOnly && error) return <Alert tone="bad">{error}</Alert>;
        if (!igList.length && !fbList.length && !waList.length)
          return (
            <div className="grid max-w-md">
              <button type="button" onClick={() => setChoose(true)} className="flex min-h-[180px] flex-col items-center sm:min-h-[220px] justify-center gap-2 rounded-2xl border-2 border-dashed border-[var(--border)] text-center transition hover:border-violet-400">
                <span className="grad flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-lg shadow-violet-500/30"><Icon name="plus" size={26} /></span>
                <b className="font-display mt-2 text-base">{q || status || type ? "ما فيه أتمتة بهذا البحث" : "لا توجد أتمتة — أنشئ أول أتمتة"}</b>
                <span className="muted text-xs">ابدأ واختبرها في المحاكاة قبل التفعيل</span>
              </button>
            </div>
          );
        return (
        <div className="grid gap-3 sm:gap-4" style={{ gridTemplateColumns: phone ? "repeat(2, minmax(0, 1fr))" : `repeat(auto-fill, minmax(min(100%, ${size}px), 1fr))` }}>
          {waList.map((r) => <WaCard key={`wa${r.id}`} r={r} phone={phone} compact={compact} size={size} onEdit={() => setWaEdit(r)} onChanged={waRules.reload} />)}
          {fbList.map((r) => <FbCard key={`fb${r.id}`} r={r} phone={phone} compact={compact} size={size} onChanged={fbRules.reload} />)}
          {igList.map((c) => {
            const rate = c.people_count ? Math.round((c.delivered_count / c.people_count) * 100) : null;
            return (
              // The name is the card's link and stretches over the whole card; the buttons sit above it.
              <div key={c.id} className="card group relative flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-xl">
                <div className="relative w-full overflow-hidden" style={{ background: TYPE_GRAD[c.type], height: phone ? 92 : Math.round(size * 0.45) }}>
                  {c.cover_url && <MetaThumb src={c.cover_url} mediaId={c.cover_media_id} alt="" loading="lazy" className={`h-full w-full object-cover transition group-hover:scale-105 ${c.status !== "active" ? "opacity-60 grayscale-[40%]" : ""}`} />}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
                  <div className={`absolute ${phone ? "right-2 top-2 origin-top-right scale-90" : "right-3 top-3"}`}>
                    <span className="rounded-full bg-white/95 px-0.5 py-0.5 dark:bg-black/60"><Badge value={badgeOf(c)[0]} label={badgeOf(c)[1]} /></span>
                  </div>
                  <span className={`absolute flex items-center justify-center rounded-xl bg-white/20 text-white backdrop-blur ${phone ? "left-2 top-2 h-7 w-7" : "left-3 top-3 h-9 w-9"}`}><Icon name={c.race ? "trophy" : c.lamma ? "users" : TYPE_ICON[c.type]} size={phone ? 15 : 18} /></span>
                  <div className="absolute bottom-3 right-3 flex flex-wrap gap-1.5">
                    {c.follow_invite && !compact ? <span className="chip bg-black/40 text-white"><Icon name="userplus" size={12} />دعوة للمتابعة</span> : null}
                    {c.next_media_only && !c.media_count ? <span className="chip bg-black/40 text-white">{c.type === "story_reply" ? "⏳ الستوري القادمة" : "⏳ المنشور القادم"}</span> : null}
                    {c.media_count > 1 && !compact && <span className="chip bg-black/40 text-white">{c.media_count} منشورات</span>}
                  </div>
                </div>
                <div className={`flex flex-1 flex-col ${phone ? "p-2.5" : compact ? "p-3" : "p-4"}`}>
                  <Link to={`/campaigns/${c.id}`} className={`font-display truncate font-extrabold after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-violet-500 ${phone ? "text-[13px]" : "text-[15px]"}`}>{c.name}</Link>
                  <span className="muted text-[11px] sm:text-xs">{c.lamma ? `لمّة · من ${c.lamma_price_now} إلى ${c.lamma_price} ريال` : c.race ? "الأسرع يكسب" : AR_LABELS[c.type] ?? c.type}</span>
                  {c.lamma ? <LammaCounter c={c} phone={phone} /> : c.race ? <RaceCounter c={c} phone={phone} /> : <div className={`grid grid-cols-3 ${phone ? "mt-2 gap-1 text-[10px]" : "mt-3 gap-2 text-xs"}`}>
                    <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{c.people_count}</b><span className="muted">شخص</span></div>
                    <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{c.delivered_count}</b><span className="muted">سُلِّم</span></div>
                    <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{rate == null ? "—" : `${rate}%`}</b><span className="muted">{phone ? "التسليم" : "نسبة التسليم"}</span></div>
                  </div>}
                  <div className={`relative z-10 flex gap-1.5 ${phone ? "mt-2" : "mt-3 gap-2"}`}>
                    {c.race ? <button className="btn btn-ghost min-h-9 flex-1 text-xs" aria-label={`الفايزين في ${c.name}`} onClick={(e) => { e.stopPropagation(); setWinnersOf(c); }}><Icon name="trophy" size={16} />الفايزين</button> : <button className="btn btn-ghost min-h-9 flex-1 text-xs" aria-label={`إحصائيات ${c.name}`} onClick={(e) => { e.stopPropagation(); navigate(`/campaigns/${c.id}/stats`); }}>
                      <Icon name="eye" size={16} />{!compact && "الإحصائيات"}
                    </button>}
                    <CardMenu c={c} act={act} onCopy={() => setCopyFor(c)} />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        );
      })()}
    </div>
  );
}
