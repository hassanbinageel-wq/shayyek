import { useEffect, useMemo, useRef, useState } from "react";
import { DateTimeField } from "../components/DateTimeField";
import { askConfirm, askText } from "../components/Confirm";
import { api } from "../api";
import { Link, navigate } from "../App";
import { Alert, Card, EmptyState, Field, InfoDot, Modal, PageHeader, Spinner, Toggle, fmtTime, toast, useAsync } from "../components/ui";
import { PlatformChooser, PlatformFilter, PlatformMark, type Platform } from "../components/Platform";
import { useFacebookExtras } from "../components/FacebookExtras";
import { toCsv } from "../../shared/csv";
import { canvasesToPdf, renderPages, saveBlob, type PdfLine } from "../lib/pdf";
import { DrawStage } from "../components/DrawStage";
import { UserAvatar } from "../components/UserAvatar";
import { Icon } from "../components/Icon";
import { VideoStylePicker } from "../components/VideoStyle";
import { MODEL_LABEL, PALETTE_LABEL, paletteOf, parseVideoStyle, type DrawVideoStyle } from "../../shared/drawvideo";
import { saveFile } from "../lib/save";
import { openExternal } from "../platform";
import { DrawsTabs } from "./CardDesigns";
import { DEFAULT_CARD, cardDesignSchema, fillCard, type CardDesign } from "../../shared/card";
import { canvasToJpegDataUrl, renderCard } from "../lib/card";
import { MetaThumb } from "../components/MetaThumb";
import { hasPlatform } from "../lib/me";

// ---------------------------------------------------------------------------------------------------------------
// Settings form (create + edit while draft)
// ---------------------------------------------------------------------------------------------------------------

interface DrawForm {
  name: string;
  source_type: "media" | "story";
  media_id: string;
  url: string;
  winners_count: number;
  starts_at: number | null;
  ends_at: number | null;
  include_replies: boolean;
  keyword: string;
  exclude_own: boolean;
  excluded_text: string;
  entry_mode: "per_person" | "per_comment";
  allow_repeat_winner: boolean;
  exclude_previous_winners: boolean;
}

const EMPTY: DrawForm = {
  name: "",
  source_type: "media",
  media_id: "",
  url: "",
  winners_count: 1,
  starts_at: null,
  ends_at: null,
  include_replies: false,
  keyword: "",
  exclude_own: true,
  excluded_text: "",
  entry_mode: "per_person",
  allow_repeat_winner: false,
  exclude_previous_winners: false,
};

const deviceTz = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
})();

const toLocalInput = (ms: number | null) => {
  if (!ms) return "";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromLocalInput = (v: string) => (v ? new Date(v).getTime() : null);

function payload(f: DrawForm) {
  return {
    name: f.name.trim(),
    source_type: f.source_type,
    media_id: f.media_id || undefined,
    url: f.url.trim() || undefined,
    winners_count: f.winners_count,
    starts_at: f.starts_at,
    ends_at: f.ends_at,
    timezone: deviceTz,
    include_replies: f.source_type === "media" && f.include_replies,
    keyword: f.keyword.trim() || null,
    exclude_own: f.exclude_own,
    excluded_accounts: f.excluded_text.split(/[\n,،\s]+/).map((x) => x.trim()).filter(Boolean),
    entry_mode: f.entry_mode,
    allow_repeat_winner: f.entry_mode === "per_comment" && f.allow_repeat_winner,
    exclude_previous_winners: f.exclude_previous_winners,
  };
}

function SourcePicker({ form, set, locked }: { form: DrawForm; set: (p: Partial<DrawForm>) => void; locked: boolean }) {
  const [media, setMedia] = useState<any[] | null>(null);
  const [stories, setStories] = useState<any[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"list" | "url">("list");
  const load = () => {
    api("/api/media?kind=media").then((r) => setMedia(r.items)).catch(() => setMedia([]));
    api("/api/media?kind=story").then((r) => setStories(r.items)).catch(() => setStories([]));
  };
  useEffect(load, []);
  const refresh = async (kind: "media" | "story") => {
    setBusy(true);
    try {
      await api("/api/media/refresh", { body: { kind, all: true } });
      load();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  if (locked) return null;
  const list = form.source_type === "media" ? media : stories;
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className={`btn ${form.source_type === "media" ? "btn-primary" : "btn-ghost"}`} onClick={() => set({ source_type: "media", media_id: "", url: "" })}>
          منشور أو ريلز
        </button>
        <button type="button" className={`btn ${form.source_type === "story" ? "btn-primary" : "btn-ghost"}`} onClick={() => set({ source_type: "story", media_id: "", url: "", include_replies: false })}>
          ردود ستوري (عبر الخاص)
        </button>
      </div>
      {form.source_type === "story" ? (
        <Alert tone="info">
          <b>ردود الستوري</b> توصل كرسائل خاصة. السحب يشمل بس الردود على هذي الستوري اللي وصلت بعد ربط حسابك، لأن Meta ما تعطينا الردود الأقدم. المنشن والرسائل العادية ما تدخل.
        </Alert>
      ) : (
        <div className="flex gap-2 text-sm">
          <button type="button" className={`rounded-full px-3 py-1 ${mode === "list" ? "bg-brand-600 text-white" : "surface-2"}`} onClick={() => setMode("list")}>
            من قائمة المحتوى
          </button>
          <button type="button" className={`rounded-full px-3 py-1 ${mode === "url" ? "bg-brand-600 text-white" : "surface-2"}`} onClick={() => setMode("url")}>
            لصق رابط
          </button>
        </div>
      )}
      {form.source_type === "media" && mode === "url" ? (
        <Field label="رابط المنشور أو الريلز" hint="يجب أن يكون من حسابك المربوط. سيتحقق النظام من إمكانية الوصول إليه عبر Meta عند الحفظ.">
          <input className="input" dir="ltr" placeholder="https://www.instagram.com/reel/..." value={form.url} onChange={(e) => set({ url: e.target.value, media_id: "" })} />
        </Field>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-ghost text-sm" disabled={busy} onClick={() => refresh(form.source_type)}>
              {busy ? "جارٍ الجلب…" : form.source_type === "media" ? "🔄 تحديث المنشورات" : "🔄 جلب الستوري الحالية"}
            </button>
            {form.source_type === "story" && <span className="muted text-xs">تظهر الستوري الحالية والستوري التي حُفظت سابقًا.</span>}
          </div>
          {!list ? (
            <Spinner />
          ) : !list.length ? (
            <p className="muted text-sm">لا توجد عناصر — اضغط زر التحديث.</p>
          ) : (
            <div className="grid max-h-80 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6">
              {list.map((m) => (
                <button
                  key={m.media_id}
                  type="button"
                  onClick={() => set({ media_id: m.media_id, url: "" })}
                  className={`relative aspect-[4/5] overflow-hidden rounded-lg border-2 ${form.media_id === m.media_id ? "border-[var(--color-brand-500)]" : "border-transparent"}`}
                  title={m.caption ?? ""}
                >
                  {m.thumbnail_url ? (
                    <MetaThumb src={m.thumbnail_url} mediaId={m.media_id} alt="" loading="lazy" className="h-full w-full object-cover" />
                  ) : (
                    <div className="surface-2 flex h-full items-center justify-center text-xl">🎞️</div>
                  )}
                  {m.media_product_type === "REELS" && <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 text-[10px] text-white">ريلز</span>}
                  {form.media_id === m.media_id && <span className="absolute left-1 top-1 rounded-full bg-[var(--color-brand-500)] px-1.5 text-xs text-white">✓</span>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SettingsFields({ form, set }: { form: DrawForm; set: (p: Partial<DrawForm>) => void }) {
  const perPerson = form.entry_mode === "per_person";
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="اسم القرعة">
          <input className="input" value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="مثال: مسابقة ريل الشهر" />
        </Field>
        <Field label="عدد الفائزين">
          <input className="input" type="number" min={1} max={500} value={form.winners_count} onChange={(e) => set({ winners_count: Math.max(1, Number(e.target.value) || 1) })} />
        </Field>
        <Field label="بداية فترة المشاركات (اختياري)" hint={form.starts_at ? dateHint(form.starts_at, deviceTz) : undefined}>
          <DateTimeField label="بداية فترة المشاركات" value={toLocalInput(form.starts_at)} onChange={(v) => set({ starts_at: fromLocalInput(v) })} />
        </Field>
        <Field label="نهاية فترة المشاركات (اختياري)" hint={form.ends_at ? dateHint(form.ends_at, deviceTz) : undefined}>
          <DateTimeField label="نهاية فترة المشاركات" value={toLocalInput(form.ends_at)} onChange={(v) => set({ ends_at: fromLocalInput(v) })} />
        </Field>
        <Field label="كلمة أو عبارة يجب وجودها (اختياري)" hint="المقارنة تتجاهل التشكيل والفرق بين أ/إ/ا و ة/ه و ى/ي.">
          <input className="input" value={form.keyword} maxLength={100} onChange={(e) => set({ keyword: e.target.value })} placeholder="مثال: مسابقة" />
        </Field>
        <Field label="حسابات مستبعدة يدويًا" hint="اسم مستخدم في كل سطر (مع @ أو بدونها). يمكنك أيضًا الاستبعاد من قائمة المشاركين.">
          <textarea className="input min-h-[80px]" dir="ltr" value={form.excluded_text} onChange={(e) => set({ excluded_text: e.target.value })} placeholder={"@account_one\naccount_two"} />
        </Field>
      </div>
      {form.source_type === "media" && (
        <Toggle checked={form.include_replies} onChange={(v) => set({ include_replies: v })} label="احتساب الردود على التعليقات" description="عند الإيقاف تُحتسب التعليقات الأساسية فقط." />
      )}
      <Toggle checked={form.exclude_own} onChange={(v) => set({ exclude_own: v })} label="استبعاد حسابي" />

      <Card className="surface-2" title="طريقة احتساب المشاركات">
        <div className="space-y-2">
          <label className="flex items-start gap-2">
            <input type="radio" className="mt-1.5" checked={perPerson} onChange={() => set({ entry_mode: "per_person", allow_repeat_winner: false })} />
            <span>
              <b>فرصة واحدة لكل شخص</b>
              <span className="muted block text-sm">مهما كان عدد تعليقاته — تتساوى فرص كل الحسابات المؤهلة.</span>
            </span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" className="mt-1.5" checked={!perPerson} onChange={() => set({ entry_mode: "per_comment" })} />
            <span>
              <b>كل تعليق مؤهل فرصة مستقلة</b>
              <span className="muted block text-sm">تزيد فرص الشخص بعدد تعليقاته المؤهلة.</span>
            </span>
          </label>
        </div>
      </Card>

      <Card className="surface-2" title="السماح بتكرار الفائز داخل السحب">
        <Toggle
          checked={!perPerson && form.allow_repeat_winner}
          onChange={(v) => set({ allow_repeat_winner: v })}
          disabled={perPerson}
          label={form.allow_repeat_winner && !perPerson ? "مسموح — يمكن للحساب الفوز أكثر من مرة بتعليقات مختلفة" : "غير مسموح — الحساب يفوز مرة واحدة فقط"}
          description={
            perPerson
              ? "معطّل لأنك اخترت «فرصة واحدة لكل شخص»: كل شخص له فرصة واحدة، فلا يمكن أن يفوز مرتين."
              : form.allow_repeat_winner
                ? "لا يُختار التعليق نفسه مرتين أبدًا."
                : "بعد فوز الحساب تُستبعد جميع تعليقاته من بقية الاختيارات."
          }
        />
      </Card>
      <Toggle
        checked={form.exclude_previous_winners}
        onChange={(v) => set({ exclude_previous_winners: v })}
        label="استبعاد من فاز في قرعات سابقة على نفس المنشور"
        description="يُطابَق بمعرّف الحساب الثابت الذي يرسله إنستقرام، وليس بالاسم الظاهر."
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Campaign draws list + create
// ---------------------------------------------------------------------------------------------------------------

/** The picked moment in plain Arabic under the date field (the native picker's format depends on the browser). */
function dateHint(ms: number | null | undefined, tz: string): string {
  if (!ms) return `بتوقيت جهازك (${tz})`;
  const f = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
  return `${f.format(new Date(ms))} — بتوقيت جهازك (${tz})`;
}

export function DrawsHomePage() {
  const { data: draws, reload: reloadDraws } = useAsync(() => api<any[]>("/api/draws"), [], undefined, "/api/draws");
  const removeDraw = async (d: any) => {
    const done = d.status !== "draft";
    if (!(await askConfirm({ title: `حذف «${d.name}» من السجل؟`, message: `${done ? "ينحذف مع فائزيه وبطاقاتهم، وما يُحسب في «استبعاد الفائزين السابقين».\n" : ""}ما يمكن التراجع.`, confirmLabel: "حذف السحب", danger: true }))) return;
    try {
      await api(`/api/draws/${d.id}`, { method: "DELETE" });
      toast("تم الحذف");
      reloadDraws();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const clearAll = async () => {
    const word = await askText({ title: "مسح سجل السحوبات بالكامل؟", message: "تنحذف كل السحوبات وفائزيها وبطاقاتهم. ما يمكن التراجع.", label: "للتأكيد اكتب: مسح", expect: "مسح", confirmLabel: "مسح السجل", danger: true });
    if (word === null) return;
    try {
      const r = await api<{ deleted: number }>("/api/draws/clear", { body: { confirm: "مسح" } });
      toast(`تم مسح ${r.deleted} سحب`);
      reloadDraws();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const [creating, setCreating] = useState(false);
  const fbx = useFacebookExtras();
  const fbAvail = fbx.avail;
  const [pf, setPf] = useState<Platform>("");
  const [choose, setChoose] = useState(false);
  const [fbCreate, setFbCreate] = useState(false);
  const shown = draws?.filter((d) => !pf || (d.platform ?? "instagram") === pf);
  const [form, setForm] = useState<DrawForm>(EMPTY);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<DrawForm>) => setForm((f) => ({ ...f, ...p }));
  // The button stays pressable: what is missing is said instead of a silent grey button.
  const create = async () => {
    if (!form.media_id && !form.url.trim()) return toast(form.source_type === "story" ? "اختر الستوري" : "اختر المنشور من القائمة أو الصق رابطه", "bad");
    if (!form.name.trim()) return toast("اكتب اسم القرعة", "bad");
    setBusy(true);
    try {
      // Only the post is asked: the server files the draw under the automation that uses it.
      const r = await api(`/api/draws`, { body: payload(form) });
      toast("تم إنشاء السحب");
      navigate(`/draws/${r.id}`);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const STATUS: Record<string, string> = { draft: "مسودة", drawing: "قيد السحب", drawn: "اكتمل" };
  return (
    <div className="space-y-4">
      <DrawsTabs active="draws" note="سحب عشوائي عادل للفائزين من تعليقات منشوراتك وريلزاتك أو ردود الستوري. الاختيار يتم على الخادم بمولد أرقام عشوائية آمن.">
        {/* The empty list has its own button: one main button on the page. */}
        {!(shown && !shown.length && (pf !== "facebook" || fbx.open)) && <button className="btn btn-primary" onClick={() => setChoose(true)}>+ قرعة جديدة</button>}
      </DrawsTabs>
      <PlatformChooser
        open={choose}
        loading={fbx.loading}
        single={!fbAvail}
        onClose={() => setChoose(false)}
        title="قرعة جديدة — على أي منصة؟"
        instagram={{ desc: "من تعليقات منشور أو ريلز، أو ردود الستوري", onPick: () => setCreating(true) }}
        facebook={fbx.open ? { desc: "من تعليقات منشور على صفحتك", onPick: () => setFbCreate(true) } : { desc: "من تعليقات منشور على صفحتك", soon: "السحب من تعليقات صفحة فيسبوك قريبًا" }}
      />
      {fbAvail && <PlatformFilter value={pf} onChange={setPf} />}
      {fbCreate && <FbDrawModal onClose={() => setFbCreate(false)} />}
      {creating && (
        <Modal open onClose={() => setCreating(false)} title="قرعة جديدة">
          <div className="space-y-4">
            <SourcePicker form={form} set={set} locked={false} />
            <SettingsFields form={form} set={set} />
            <button className="btn btn-primary w-full" disabled={busy} onClick={create}>
              {busy ? "جارٍ التحقق…" : "إنشاء القرعة"}
            </button>
          </div>
        </Modal>
      )}
      <Card title="سجل السحوبات" action={draws?.length ? <button className="btn btn-ghost text-sm text-red-600" onClick={clearAll}>🗑️ مسح السجل</button> : undefined}>
        {!shown ? (
          <Spinner />
        ) : pf === "facebook" && !fbx.open ? (
          <p className="muted py-6 text-center text-sm">السحب من تعليقات صفحة فيسبوك قريبًا. سحوباتك الحالية كلها على إنستقرام.</p>
        ) : !shown.length ? (
          <EmptyState icon={<Icon name="gift" size={28} />} title="ما عندك قرعة بعد" text="اختر منشور من حسابك، وشيّك يسحب الفائز من تعليقاته." action={<button type="button" className="btn btn-primary" onClick={() => setChoose(true)}>سوِّ أول قرعة</button>} />
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {shown.map((d) => (
              <div key={d.id} className="flex items-center gap-1">
              <Link to={`/draws/${d.id}`} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 hover:bg-[var(--surface-2)]">
                <div className="h-14 w-11 shrink-0 overflow-hidden rounded-md bg-gradient-to-br from-violet-700 to-orange-500">
                  {d.media_thumb && <img src={d.media_thumb} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-bold">{fbAvail && <PlatformMark platform={d.platform === "facebook" ? "facebook" : "instagram"} size={15} />}{d.name}</div>
                  <div className="muted text-xs">
                    {d.campaign_name ? `${d.campaign_name} · ` : ""}
                    {d.source_type === "story" ? "ردود ستوري" : "تعليقات منشور"} · {d.active_winners}/{d.winners_count} فائز · {d.fetched_count} مشاركة ·{" "}
                    {d.drawn_at ? `اكتمل ${fmtTime(d.drawn_at)}` : `أُنشئ ${fmtTime(d.created_at)}`}
                  </div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs ${d.status === "drawn" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "surface-2"}`}>{STATUS[d.status]}</span>
              </Link>
              <button className="btn btn-ghost shrink-0 px-2.5 text-red-600" title="حذف من السجل" aria-label={`حذف ${d.name}`} onClick={() => removeDraw(d)}>🗑️</button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/** New Facebook draw: pick a post of the Page, the name, the winners and the rules (same rules as Instagram). */
function FbDrawModal({ onClose }: { onClose: () => void }) {
  const { data, error } = useAsync(() => api<{ posts: Array<{ id: string; text: string | null; picture: string | null; created_at: number | null }> }>("/api/facebook/posts"), []);
  const [form, setForm] = useState<DrawForm>({ ...EMPTY, source_type: "media" });
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<DrawForm>) => setForm((f) => ({ ...f, ...p }));
  const create = async () => {
    if (!form.media_id) return toast("اختر المنشور", "bad");
    if (!form.name.trim()) return toast("اكتب اسم القرعة", "bad");
    setBusy(true);
    try {
      const r = await api<{ id: number }>("/api/facebook/draws", { body: { ...payload(form), url: undefined } });
      toast("تم إنشاء السحب");
      navigate(`/draws/${r.id}`);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={() => !busy && onClose()} title="سحب فيسبوك جديد">
      <div className="space-y-4">
        <Field label="المنشور" hint="منشورات صفحتك الأخيرة. السحب من التعليقات والردود عليه.">
          {error ? <Alert tone="bad">{error}</Alert> : !data ? <Spinner /> : !data.posts.length ? <p className="muted text-sm">ما لقينا منشورات في صفحتك.</p> : (
            <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
              {data.posts.map((p) => (
                <button key={p.id} type="button" aria-pressed={form.media_id === p.id} onClick={() => set({ media_id: p.id })} className={`overflow-hidden rounded-xl border-2 text-right ${form.media_id === p.id ? "border-[#0866FF]" : "border-transparent"}`}>
                  <div className="aspect-square bg-[var(--surface-2)]">{p.picture ? <img src={p.picture} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" /> : <div className="grid size-full place-items-center p-1 text-[10px] leading-tight">{(p.text ?? "").slice(0, 60)}</div>}</div>
                </button>
              ))}
            </div>
          )}
        </Field>
        <SettingsFields form={form} set={set} />
        <button className="btn btn-primary w-full !bg-[#0866FF] !bg-none" disabled={busy} onClick={create}>{busy ? "جارٍ التحقق…" : "إنشاء السحب"}</button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Draw page: fetch, preview, run (animation), results, replace, export
// ---------------------------------------------------------------------------------------------------------------

/** Keeps a left-to-right token (e.g. @username, a link) intact inside Arabic text (Unicode isolate). */
const ltr = (t: string) => `\u2066${t}\u2069`;

function ordinal(n: number): string {
  const o = ["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس", "السابع", "الثامن", "التاسع", "العاشر"];
  return o[n - 1] ?? `رقم ${n}`;
}

const newRequestId = () => {
  const a = new Uint8Array(12);
  crypto.getRandomValues(a);
  return "req_" + Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
};

const SEND_LABEL: Record<string, [string, string]> = {
  sent: ["✅ أُرسلت البطاقة", "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"],
  failed: ["⚠️ فشل الإرسال", "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"],
  uncertain: ["❔ غير مؤكد", "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"],
  sending: ["⏳ جارٍ الإرسال", "surface-2"],
};

/** The open draw is on Facebook: names are shown as they are (no @, no Instagram link). Set by DrawPage. */
let drawFb = false;
const nm = (u: string | null | undefined, empty = "—") => (u ? (drawFb ? u : `@${u}`) : empty);

function WinnerCard({ w, onReplace, onCard, onReplay }: { w: any; onReplace?: () => void; onCard?: () => void; onReplay?: () => void }) {
  return (
    <div className="card count-pop flex items-start gap-3 p-4">
      <div
        className="font-display flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-extrabold text-[#3b2a00] shadow-md"
        style={{ background: w.position === 1 ? "radial-gradient(circle at 30% 30%,#fff3c4,#f5c542 50%,#b7862c)" : w.position === 2 ? "radial-gradient(circle at 30% 30%,#fff,#d1d5db 50%,#8b8f99)" : w.position === 3 ? "radial-gradient(circle at 30% 30%,#ffe2c4,#e0975b 50%,#9a5a28)" : "radial-gradient(circle at 30% 30%,#ede9fe,#a78bfa 55%,#6d28d9)" }}
      >
        {w.position}
      </div>
      <UserAvatar name={w.author_username} size={44} />
      <div className="min-w-0 flex-1">
        {w.author_username && drawFb ? (
          <span className="text-lg font-bold">{w.author_username}</span>
        ) : w.author_username ? (
          <a href={`https://www.instagram.com/${w.author_username}`} target="_blank" rel="noreferrer" className="text-lg font-bold hover:underline" dir="ltr">
            @{w.author_username}
          </a>
        ) : (
          <span className="muted text-lg font-bold">حساب غير معروف الاسم (المعرّف محفوظ)</span>
        )}
        <div className="mt-1 whitespace-pre-wrap break-words text-sm">«{w.text ?? ""}»</div>
        <div className="muted mt-1 text-xs">
          {w.source === "reply" ? "رد على تعليق" : w.source === "story_reply" ? "رد على الستوري" : "تعليق"}
          {w.created_time ? ` · ${fmtTime(w.created_time)}` : ""}
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        {w.send_status && SEND_LABEL[w.send_status] && <span className={`rounded-full px-2 py-0.5 text-[11px] ${SEND_LABEL[w.send_status][1]}`}>{SEND_LABEL[w.send_status][0]}</span>}
        {w.public_reply_status === "sent" && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] text-sky-800 dark:bg-sky-900/40 dark:text-sky-300">💬 تم الرد العام</span>}
        {(w.public_reply_status === "uncertain" || w.public_reply_status === "failed") && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">💬 الرد العام {w.public_reply_status === "failed" ? "فشل" : "غير مؤكد"}</span>}
        {onCard && <button className="btn btn-primary min-h-9 px-3 text-xs" onClick={onCard}><Icon name="image" size={15} />البطاقة</button>}
        {onReplay && <button className="btn btn-ghost min-h-9 px-3 text-xs" title="نفس الفائز المحفوظ، بفيديو بمقاس الستوري — ما يختار فائز جديد" onClick={onReplay}>🎬 اعرض الاختيار</button>}
        {onReplace && <button className="btn btn-ghost min-h-9 px-3 text-xs" onClick={onReplace}><Icon name="refresh" size={15} />استبدال</button>}
      </div>
    </div>
  );
}

function WinnerCardModal({ draw, winner, design, account, onClose, onSent }: { draw: any; winner: any; design: CardDesign; account: string | null; onClose: () => void; onSent: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  const [plan, setPlan] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const vars = {
    username: winner.author_username,
    position: winner.position,
    contest: design.title || draw.name,
    account,
    drawnAt: draw.drawn_at ?? winner.created_at ?? Date.now(),
    timezone: draw.timezone,
  };
  const [replyText, setReplyText] = useState(() => fillCard(design.public_reply_text, design, vars));
  const message = fillCard(design.message_text, design, vars);
  const loadPlan = () => api(`/api/draws/${draw.id}/winners/${winner.id}/plan`).then(setPlan).catch((e) => setPlan({ can: false, reason: e.message }));
  useEffect(() => {
    renderCard(design, vars).then((c) => setSrc(canvasToJpegDataUrl(c)));
    loadPlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design, winner.id]);
  const fileName = `winner-${winner.position}-${winner.author_username ?? winner.id}.jpg`;
  const download = async () => {
    if (!src) return;
    const [head, b64] = src.split(",", 2);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: head.slice(5).split(";")[0] });
    await saveFile(blob, fileName, "بطاقة الفوز").catch(() => undefined);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast("تم نسخ نص التهنئة");
    } catch {
      toast("تعذر النسخ", "bad");
    }
  };
  const send = async () => {
    if (!src || !plan?.can) return;
    const how = plan.channel === "dm" ? "صورة البطاقة + رسالة التهنئة في الخاص" : "رد خاص واحد على تعليقه (نص التهنئة + زر يفتح البطاقة)";
    if (!(await askConfirm({ title: `إرسال إلى ${winner.author_username ? "@" + winner.author_username : "الفائز"}؟`, message: `${how}\nهذه رسالة حقيقية وما يمكن التراجع عنها.`, confirmLabel: "إرسال" }))) return;
    setBusy(true);
    try {
      await api(`/api/draws/${draw.id}/winners/${winner.id}/card`, { body: { image: src } });
      await api(`/api/draws/${draw.id}/winners/${winner.id}/send`, { body: {} });
      toast("تم إرسال البطاقة ✅");
      onSent();
      onClose();
    } catch (e: any) {
      toast(e.message, "bad");
      onSent();
    } finally {
      setBusy(false);
    }
  };
  const publicReply = async () => {
    if (!replyText.trim()) return;
    if (!(await askConfirm({ title: `نشر رد عام تحت تعليق ${winner.author_username ? "@" + winner.author_username : "الفائز"}؟`, message: `«${replyText}»\n\nيظهر للجميع، وما يمكن التراجع عنه من هنا.`, confirmLabel: "نشر الرد" }))) return;
    setBusy(true);
    try {
      await api(`/api/draws/${draw.id}/winners/${winner.id}/public-reply`, { body: { text: replyText } });
      toast("تم نشر الرد تحت تعليقه ✅");
      onSent();
      loadPlan();
    } catch (e: any) {
      toast(e.message, "bad");
      onSent();
      loadPlan();
    } finally {
      setBusy(false);
    }
  };
  const pr = plan?.public_reply;
  return (
    <Modal open onClose={onClose} title={`بطاقة الفائز ${winner.position} — ${winner.author_username ? "@" + winner.author_username : ""}`}>
      <div className="space-y-4">
        {src ? <img src={src} alt="بطاقة الفوز" className="mx-auto max-h-[55vh] rounded-2xl shadow-xl" /> : <Spinner />}
        <div className="flex flex-wrap justify-center gap-2">
          <button className="btn btn-ghost" disabled={!src} onClick={download}>⬇️ حفظ / مشاركة الصورة</button>
          <button className="btn btn-ghost" onClick={copy}>📋 نسخ نص التهنئة</button>
        </div>

        <section className="space-y-2 rounded-2xl border border-[var(--border)] p-3">
          <div className="font-bold">📨 إرسال مباشر من النظام</div>
          {!plan ? (
            <Spinner />
          ) : plan.can ? (
            <Alert tone="info">
              {plan.reason}
              {plan.window_expires_at ? <span className="block text-xs">متاح حتى {fmtTime(plan.window_expires_at)}</span> : null}
            </Alert>
          ) : (
            <Alert tone="warn">{plan.reason}</Alert>
          )}
          <button className="btn btn-primary w-full" disabled={!plan?.can || !src || busy} onClick={send}>{busy ? "جارٍ الإرسال…" : "📨 إرسال البطاقة للفائز"}</button>
        </section>

        {plan && !plan.can && (
          <section className="space-y-3 rounded-2xl border border-[var(--border)] p-3">
            <div className="font-bold">طرق أخرى للوصول للفائز</div>
            {pr && (
              <div className="space-y-2">
                <div className="text-sm font-semibold">1) 💬 رد عام تحت تعليقه</div>
                {pr.can ? (
                  <>
                    <textarea className="input min-h-[70px] text-sm" value={replyText} maxLength={1000} onChange={(e) => setReplyText(e.target.value)} />
                    <button className="btn btn-ghost w-full" disabled={busy || !replyText.trim()} onClick={publicReply}>💬 نشر الرد تحت تعليقه</button>
                    <p className="muted text-xs">يصله تنبيه بالرد. لما يراسلك على الخاص تنفتح نافذة 24 ساعة ويصير زر «إرسال البطاقة» متاحًا هنا.</p>
                  </>
                ) : (
                  <p className="muted text-sm">{pr.reason}</p>
                )}
              </div>
            )}
            {winner.author_username && (
              <div className="space-y-2">
                <div className="text-sm font-semibold">2) 📲 أرسلها بنفسك من تطبيق إنستقرام</div>
                <p className="muted text-xs">احفظ الصورة وانسخ النص، ثم افتح محادثته وأرسلها يدويًا (قد تصله كطلب رسالة إذا لم يكن يتابعك).</p>
                <div className="flex flex-wrap gap-2">
                  <button className="btn btn-ghost text-sm" onClick={() => openExternal(`https://ig.me/m/${encodeURIComponent(winner.author_username)}`)}>📲 افتح محادثته</button>
                  <button className="btn btn-ghost text-sm" onClick={() => openExternal(`https://www.instagram.com/${encodeURIComponent(winner.author_username)}/`)}>👤 ملفه الشخصي</button>
                </div>
              </div>
            )}
          </section>
        )}
        <p className="muted text-xs">لا يُرسل ولا يُنشر شيء إلا بضغطك وتأكيدك. الرسائل المرسلة تظهر في «الرسائل».</p>
      </div>
    </Modal>
  );
}

export function DrawPage({ id }: { id: number }) {
  const { data, loading, error, reload } = useAsync(() => api<any>(`/api/draws/${id}`), [id]);
  const [form, setForm] = useState<DrawForm | null>(null);
  const [fetching, setFetching] = useState(false);
  const [running, setRunning] = useState(false);
  const [anim, setAnim] = useState<{ title: string; winner: any; replayOf?: number; names?: string[] } | null>(null);
  const [videoStyle, setVideoStyle] = useState<DrawVideoStyle | null>(null); // just changed here
  const [pickStyle, setPickStyle] = useState(false);
  const [recordVideo, setRecordVideo] = useState(() => {
    try {
      return localStorage.getItem("hsn_draw_record") !== "0";
    } catch {
      return true;
    }
  });
  const [lastVideo, setLastVideo] = useState<{ blob: Blob; name: string } | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "eligible" | "excluded">("all");
  const [replaceFor, setReplaceFor] = useState<any>(null);
  const [cardFor, setCardFor] = useState<any>(null);
  const { data: designs } = useAsync(() => api<any[]>("/api/card-designs"), []);
  const { data: account } = useAsync(() => api("/api/account").then((r) => r.account).catch(() => null), []);
  const [reason, setReason] = useState("");
  const reqId = useRef<string>(newRequestId());
  const stopFetch = useRef(false);

  const d = data?.draw;
  drawFb = d?.platform === "facebook";
  const PLAT = drawFb ? "فيسبوك" : "إنستقرام";
  useEffect(() => {
    if (!d) return;
    setForm({
      ...EMPTY,
      name: d.name,
      source_type: d.source_type,
      media_id: d.media_id,
      winners_count: d.winners_count,
      starts_at: d.starts_at,
      ends_at: d.ends_at,
      include_replies: !!d.include_replies,
      keyword: d.keyword ?? "",
      exclude_own: !!d.exclude_own,
      excluded_text: (d.excluded_accounts ?? []).join("\n"),
      entry_mode: d.entry_mode,
      allow_repeat_winner: !!d.allow_repeat_winner,
      exclude_previous_winners: !!d.exclude_previous_winners,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d?.id, d?.updated_at]);

  // The entries come from the server a page at a time (a post can have millions of comments).
  const [page, setPage] = useState<{ items: any[]; next: string | null; count: number; loading: boolean }>({ items: [], next: null, count: 0, loading: false });
  const [qDebounced, setQDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQDebounced(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  const listKey = useRef(0);
  const pvSig = data?.preview ? `${data.preview.preparing ? "p" : "r"}:${data.preview.total}:${data.preview.eligible_count}:${data?.draw?.updated_at}:${data?.draw?.status}` : "";
  const loadEntries = async (more = false) => {
    const key = more ? listKey.current : ++listKey.current;
    setPage((p) => ({ ...(more ? p : { items: [], next: null, count: 0 }), loading: true }));
    try {
      const qs = new URLSearchParams({ filter, q: qDebounced.trim() });
      if (more && page.next) qs.set("after", page.next);
      const r = await api<{ items: any[]; next: string | null; count: number | null }>(`/api/draws/${id}/entries?${qs}`);
      if (key !== listKey.current) return; // a newer search started meanwhile
      setPage((p) => ({ items: more ? [...p.items, ...r.items] : r.items, next: r.next, count: r.count ?? p.count, loading: false }));
    } catch (e: any) {
      if (key === listKey.current) setPage((p) => ({ ...p, loading: false }));
      toast(e.message, "bad");
    }
  };
  useEffect(() => {
    if (!data?.preview || data.preview.preparing) return;
    loadEntries(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, filter, qDebounced, pvSig]);
  // Big draws: the server works out the eligibility a batch at a time; keep asking until it is done.
  const [prep, setPrep] = useState<{ processed: number; total: number } | null>(null);
  const preparing = !!data?.preview?.preparing;
  useEffect(() => {
    if (!preparing) return;
    let stop = false;
    (async () => {
      setPrep({ processed: data.preview.processed, total: data.preview.total });
      try {
        for (let i = 0; i < 500 && !stop; i++) {
          const r = await api<{ done: boolean; processed: number; total: number }>(`/api/draws/${id}/prepare`, { body: {} });
          if (stop) return;
          setPrep({ processed: r.processed, total: r.total });
          if (r.done) break;
        }
      } catch (e: any) {
        toast(e.message, "bad");
      }
      if (!stop) {
        setPrep(null);
        reload();
      }
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preparing, id, data?.draw?.updated_at]);

  if (loading && !data) return <Spinner />;
  if (error) return <Alert tone="bad">{error}</Alert>;
  if (!d || !form) return <Spinner />;
  const pv = data.preview;
  const labels: Record<string, string> = data.labels ?? {};
  const locked = d.status !== "draft"; // settings and entries are frozen from the first pick
  const winners: any[] = data.winners ?? [];
  const active = winners.filter((w) => w.status === "active").sort((a, b) => a.position - b.position);
  const history = winners.filter((w) => w.status === "replaced");
  const set = (p: Partial<DrawForm>) => setForm((f) => ({ ...(f as DrawForm), ...p }));

  const saveSettings = async () => {
    try {
      await api(`/api/draws/${id}`, { method: "PUT", body: payload(form) });
      toast("تم حفظ الإعدادات");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  // Fetches batch after batch until complete (or an error / rate limit stops it).
  const fetchAll = async (restart = false) => {
    setFetching(true);
    stopFetch.current = false;
    try {
      let first = true;
      for (let i = 0; i < 200 && !stopFetch.current; i++) {
        const r = await api(`/api/draws/${id}/fetch`, { body: { restart: restart && first } });
        first = false;
        await reload();
        if (r.fetch_status !== "partial" || r.fetch_error) break;
      }
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setFetching(false);
      reload();
    }
  };

  const excludeAccount = async (e: any) => {
    const token = e.author_id ? `id:${e.author_id}` : `@${e.author_username}`;
    const next = { ...form, excluded_text: [...form.excluded_text.split("\n").filter(Boolean), token].join("\n") };
    setForm(next);
    try {
      await api(`/api/draws/${id}`, { method: "PUT", body: payload(next) });
      toast(`استُبعد ${e.author_username ? "@" + e.author_username : "الحساب"}`);
      reload();
    } catch (err: any) {
      toast(err.message, "bad");
    }
  };

  const video = videoStyle ?? parseVideoStyle(data.video);
  // «جدار الأسماء» shows many more names than the page carries: they are asked for right before it plays.
  const play = async (a: { title: string; winner: any; replayOf?: number }) => {
    let names: string[] | undefined;
    if (video.model === "wall" && (pv.unique_people ?? 0) > (pv.names?.length ?? 0)) names = await api<{ names: string[] }>(`/api/draws/${id}/names`).then((r) => r.names).catch(() => undefined);
    setAnim({ ...a, names });
  };

  // Picks the next winner on the server (the same request id is reused until it succeeds, so a retry never picks twice).
  const pickNextWinner = async (position: number) => {
    setRunning(true);
    try {
      const r = await api(`/api/draws/${id}/next`, { body: { request_id: reqId.current } });
      reqId.current = newRequestId();
      const winner = (r.winners as any[]).find((w) => w.id === r.winner_id);
      await play({ title: `الفائز ${ordinal(position)}`, winner });
    } catch (e: any) {
      toast(e.message, "bad");
      if (e.status !== 0) reqId.current = newRequestId();
    } finally {
      setRunning(false);
    }
  };
  const animDone = () => {
    setAnim(null);
    reload();
  };

  const doReplace = async () => {
    try {
      await api(`/api/draws/${id}/winners/${replaceFor.id}/replace`, { body: { reason } });
      toast("تم اختيار فائز بديل");
      setReplaceFor(null);
      setReason("");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  const exportCsv = () => {
    const headers = ["الترتيب", "الحساب", "المعرّف", "المشاركة", "النوع", "وقت المشاركة", "الحالة", "سبب الاستبدال"];
    const rows = [...active, ...history].map((w) => ({
      الترتيب: w.position,
      الحساب: w.author_username ?? "",
      المعرّف: w.author_id ?? "",
      المشاركة: w.text ?? "",
      النوع: w.source === "reply" ? "رد" : w.source === "story_reply" ? "رد ستوري" : "تعليق",
      "وقت المشاركة": w.created_time ? fmtTime(w.created_time) : "",
      الحالة: w.status === "active" ? "فائز" : "مستبدَل",
      "سبب الاستبدال": w.replaced_reason ?? "",
    }));
    saveBlob(new Blob([toCsv(headers, rows)], { type: "text/csv;charset=utf-8" }), `draw-${id}-results.csv`);
  };
  const exportPdf = () => {
    const lines: PdfLine[] = [
      { text: `نتائج السحب: ${d.name}`, size: 44, bold: true, gap: 10 },
      ...(data.campaign?.name ? [{ text: `الأتمتة: ${data.campaign.name}`, size: 26, color: "#374151" } as PdfLine] : []),
      { text: `المصدر: ${d.source_type === "story" ? "ردود ستوري" : "تعليقات منشور"}${d.media_permalink ? ` — ${ltr(d.media_permalink)}` : ""}`, size: 22, color: "#374151" },
      { text: `وقت التنفيذ: ${d.drawn_at ? fmtTime(d.drawn_at) : "—"}`, size: 22, color: "#374151" },
      {
        text: `المشاركات: ${pv.total} · المؤهلة: ${pv.eligible_count} · حسابات فريدة: ${pv.unique_people} · الطريقة: ${d.entry_mode === "per_person" ? "فرصة واحدة لكل شخص" : "كل تعليق فرصة"}${d.keyword ? ` · الكلمة: ${d.keyword}` : ""}`,
        size: 22,
        color: "#374151",
        gap: 24,
      },
      { text: "الفائزون", size: 34, bold: true, gap: 10 },
      ...active.map((w) => ({
        text: `المركز ${w.position}: ${w.author_username ? ltr("@" + w.author_username) : "حساب غير معروف الاسم"}\n«${w.text ?? ""}»`,
        size: 28,
        box: true,
        gap: 14,
      })),
      ...(history.length
        ? [
            { text: "سجل الاستبدال", size: 28, bold: true, gap: 8 } as PdfLine,
            ...history.map((w) => ({ text: `المركز ${w.position}: ${w.author_username ? ltr("@" + w.author_username) : "—"} — استُبدل: ${w.replaced_reason ?? ""}`, size: 22, color: "#6b7280" })),
          ]
        : []),
      { text: "تم الاختيار عشوائيًا على الخادم بمولد أرقام عشوائية آمن (crypto.getRandomValues) بتوزيع غير منحاز.", size: 18, color: "#6b7280", gap: 0 },
    ];
    saveBlob(canvasesToPdf(renderPages(lines, `شيّك — ${d.name}`)), `draw-${id}-results.pdf`);
  };

  const firstPickOk = d.fetch_status === "complete" && (d.status !== "draft" || (pv.max_winners != null && d.winners_count <= pv.max_winners && pv.eligible_count > 0));
  const byPosition = new Map(active.map((w) => [w.position, w]));
  const nextPosition = Array.from({ length: d.winners_count }, (_, i) => i + 1).find((p) => !byPosition.has(p)) ?? null;

  return (
    <div className="space-y-4">
      {anim && (() => {
        const names: string[] = anim.names ?? pv.names ?? [];
        return (
          <DrawStage
            title={anim.title}
            drawName={d.name}
            account={account?.username ?? null}
            names={names}
            total={pv.unique_people || names.length}
            winner={anim.winner}
            style={video}
            seed={d.id * 7 + anim.winner.position}
            plain={drawFb}
            record={anim.replayOf ? true : recordVideo}
            replayOf={anim.replayOf ?? null}
            onVideo={(blob, name) => setLastVideo({ blob, name })}
            onClose={animDone}
          />
        );
      })()}
      <PageHeader
        title={`🎁 ${d.name}`}
        subtitle={`${data.campaign?.name ? `أتمتة «${data.campaign.name}» · ` : ""}${d.source_type === "story" ? "ردود ستوري" : "تعليقات منشور"}`}
        actions={<Link to="/draws" className="btn btn-ghost">→ كل السحوبات</Link>}
      />

      <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
        <Card>
          <a href={d.media_permalink ?? undefined} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg">
            {d.media_thumb ? (
              <img src={d.media_thumb} alt="" referrerPolicy="no-referrer" className="aspect-[4/5] w-full object-cover" />
            ) : (
              <div className="surface-2 flex aspect-[4/5] items-center justify-center text-4xl">{d.source_type === "story" ? "📱" : "🎞️"}</div>
            )}
          </a>
          {d.media_caption && <p className="muted mt-2 line-clamp-3 text-xs">{d.media_caption}</p>}
          {d.media_comments_count != null && <p className="mt-2 text-xs">{PLAT} يذكر {d.media_comments_count} تعليقًا على المنشور.</p>}
        </Card>

        <div className="space-y-4">
          <Card title="1) جلب المشاركات">
            <div className="space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  الحالة:{" "}
                  <b>
                    {{ idle: "لم يبدأ", partial: "ناقص — لم يكتمل", complete: "مكتمل ✅", error: "خطأ" }[d.fetch_status as string]}
                  </b>
                </span>
                <span className="muted">· تم جلب {d.fetched_count} مشاركة</span>
                {d.fetch_updated_at && <span className="muted">· آخر تحديث {fmtTime(d.fetch_updated_at)}</span>}
              </div>
              {d.fetch_error && <Alert tone="warn">{d.fetch_error}</Alert>}
              {d.source_type === "media" && d.fetch_status === "complete" && d.media_comments_count != null && d.fetched_count < d.media_comments_count && (
                <Alert tone="info">
                  جُلب {d.fetched_count} من أصل {d.media_comments_count} يذكرها {PLAT}. الفرق عادةً تعليقات محذوفة أو مخفية أو مقيّدة لا تعيدها واجهة Meta — هذا كل ما
                  تتيحه الواجهة الرسمية.
                </Alert>
              )}
              {!locked && (
                <div className="flex flex-wrap gap-2">
                  <button className="btn btn-primary" disabled={fetching} onClick={() => fetchAll(false)}>
                    {fetching ? "جارٍ الجلب…" : d.fetch_status === "idle" ? "جلب المشاركات" : d.fetch_status === "complete" ? "🔄 جلب الجديد" : "متابعة الجلب"}
                  </button>
                  {fetching && <button className="btn btn-ghost" onClick={() => (stopFetch.current = true)}>إيقاف</button>}
                  {d.fetch_status !== "idle" && !fetching && (
                    <button className="btn btn-ghost" onClick={async () => (await askConfirm({ title: "إعادة الجلب من البداية؟", message: "تنحذف المشاركات المجلوبة وتنجلب من جديد.", confirmLabel: "إعادة الجلب" })) && fetchAll(true)}>إعادة الجلب من البداية</button>
                  )}
                </div>
              )}
              {locked && <p className="muted text-xs">بدأ السحب — المشاركات والإعدادات مجمّدة كنسخة ثابتة.</p>}
            </div>
          </Card>

          <Card title="2) الإعدادات">
            {locked ? (
              <ul className="space-y-1 text-sm">
                <li>عدد الفائزين: <b>{d.winners_count}</b></li>
                <li>الطريقة: <b>{d.entry_mode === "per_person" ? "فرصة واحدة لكل شخص" : "كل تعليق فرصة"}</b> · تكرار الفائز: <b>{d.allow_repeat_winner ? "مسموح" : "غير مسموح"}</b></li>
                <li>الفترة: {d.starts_at ? fmtTime(d.starts_at) : "—"} ← {d.ends_at ? fmtTime(d.ends_at) : "—"} {d.timezone ? `(${d.timezone})` : ""}</li>
                {d.keyword && <li>الكلمة المطلوبة: «{d.keyword}»</li>}
                <li>الردود: {d.include_replies ? "مُحتسبة" : "مستبعدة"} · حسابي: {d.exclude_own ? "مستبعد" : "مسموح"} · الفائزون السابقون: {d.exclude_previous_winners ? "مستبعدون" : "مسموح"}</li>
              </ul>
            ) : (
              <div className="space-y-3">
                <SettingsFields form={form} set={set} />
                <button className="btn btn-primary" onClick={saveSettings}>حفظ الإعدادات</button>
              </div>
            )}
          </Card>
        </div>
      </div>

      <Card title="3) المعاينة قبل السحب">
        {pv.preparing ? (
          <div className="space-y-2 py-2" role="status">
            <p className="text-sm font-semibold">جارٍ تجهيز المشاركات حسب شروط السحب…</p>
            <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-2)]">
              <div className="grad h-full transition-all" style={{ width: `${Math.round((100 * (prep?.processed ?? pv.processed)) / Math.max(1, prep?.total ?? pv.total))}%` }} />
            </div>
            <p className="muted text-xs">
              {(prep?.processed ?? pv.processed).toLocaleString("en")} من {(prep?.total ?? pv.total).toLocaleString("en")} — المنشورات الكبيرة تاخذ ثواني، خلّ الصفحة مفتوحة.
            </p>
          </div>
        ) : (<>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="surface-2 rounded-xl p-3 text-center"><div className="text-2xl font-bold">{pv.total}</div><div className="muted flex items-center justify-center gap-1 text-xs">مشاركات مجلوبة<InfoDot text={`كل التعليقات والردود اللي جبناها من ${PLAT} مباشرة على المنشور (مع المكرر وتعليقات حسابك).`} /></div></div>
          <div className="surface-2 rounded-xl p-3 text-center"><div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400">{pv.eligible_count}</div><div className="muted flex items-center justify-center gap-1 text-xs">مؤهلة<InfoDot text="التعليقات اللي تنطبق عليها شروط السحب وتدخل القرعة." /></div></div>
          <div className="surface-2 rounded-xl p-3 text-center"><div className="text-2xl font-bold">{pv.total - pv.eligible_count}</div><div className="muted flex items-center justify-center gap-1 text-xs">مستبعدة<InfoDot text="التعليقات اللي انشالت حسب شروطك، مثل: تعليقات حسابك، أو ما فيها الكلمة المطلوبة، أو خارج فترة السحب، أو ردود على تعليقات، أو فائز سابق. الأسباب بالتفصيل تحت." /></div></div>
          <div className="surface-2 rounded-xl p-3 text-center"><div className="text-2xl font-bold">{pv.unique_people}</div><div className="muted flex items-center justify-center gap-1 text-xs">حسابات فريدة مؤهلة<InfoDot text="عدد الأشخاص المختلفين بين المشاركات المؤهلة. اللي علّق أكثر من مرة ينحسب هنا شخص واحد." /></div></div>
        </div>
        {Object.keys(pv.reasons ?? {}).length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
            {Object.entries(pv.reasons).map(([k, v]) => (
              <span key={k} className="surface-2 rounded-full px-2 py-1">{labels[k] ?? k}: <b>{String(v)}</b></span>
            ))}
          </div>
        )}
        {!pv.identity_reliable && (
          <Alert tone="warn">بعض المشاركات بدون معرّف حساب ثابت من Meta؛ تُميَّز هذه الحسابات باسم المستخدم فقط، فلا يمكن ضمان منع التكرار لها بالكامل.</Alert>
        )}
        {d.fetch_status !== "complete" && d.status === "draft" && (
          <Alert tone="info">اجلب المشاركات أولًا (الخطوة 1)، وبعدها نحسب لك عدد المؤهلين والمستبعدين.</Alert>
        )}
        {d.fetch_status === "complete" && pv.max_winners != null && d.winners_count > pv.max_winners && (
          <Alert tone="bad">عدد الفائزين المطلوب ({d.winners_count}) أكبر من الممكن وفق إعداداتك ({pv.max_winners}). عدّل العدد أو الإعدادات — لن يُغيَّر تلقائيًا.</Alert>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input className="input max-w-xs" placeholder="بحث بالحساب أو النص…" value={q} onChange={(e) => setQ(e.target.value)} />
          {(["all", "eligible", "excluded"] as const).map((k) => (
            <button key={k} className={`rounded-full px-3 py-1 text-xs ${filter === k ? "bg-brand-600 text-white" : "surface-2"}`} onClick={() => setFilter(k)}>
              {{ all: "الكل", eligible: "المؤهلة", excluded: "المستبعدة" }[k]}
            </button>
          ))}
          <span className="muted text-xs">{page.count.toLocaleString("en")} نتيجة</span>
        </div>
        <div
          className="mt-2 max-h-96 divide-y divide-[var(--border)] overflow-y-auto"
          onScroll={(ev) => {
            const el = ev.currentTarget;
            if (page.next && !page.loading && el.scrollTop + el.clientHeight > el.scrollHeight - 200) loadEntries(true);
          }}
        >
          {page.items.map((e) => (
            <div key={e.id} className="flex items-start gap-2 py-2 text-sm">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${e.eligible ? "bg-emerald-500" : "bg-slate-400"}`} />
              <div className="min-w-0 flex-1">
                <span className="font-semibold" dir={drawFb ? "auto" : "ltr"}>{nm(e.author_username, "بدون اسم")}</span>
                {e.source === "reply" && <span className="muted text-xs"> · رد</span>}
                <span className="muted text-xs"> · {e.created_time ? fmtTime(e.created_time) : "—"}</span>
                <div className="break-words">{e.text}</div>
                {!e.eligible && e.reason && <div className="text-xs text-amber-700 dark:text-amber-400">مستبعد: {labels[e.reason] ?? e.reason}</div>}
              </div>
              {!locked && e.eligible && (e.author_id || e.author_username) && (
                <button className="btn btn-ghost shrink-0 text-xs" onClick={() => excludeAccount(e)}>استبعاد</button>
              )}
            </div>
          ))}
          {page.loading && <p className="muted py-2 text-center text-xs">جارٍ التحميل…</p>}
          {!page.loading && page.next && (
            <button className="muted w-full py-2 text-center text-xs underline" onClick={() => loadEntries(true)}>عرض المزيد</button>
          )}
          {!page.loading && !page.items.length && <p className="muted py-4 text-center text-xs">لا توجد مشاركات مطابقة.</p>}
        </div>
        </>)}
      </Card>

      <Card title="🎨 بطاقة التهنئة">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select
            className="input w-auto"
            aria-label="تصميم بطاقة التهنئة"
            value={d.card_design_id ?? ""}
            onChange={async (e) => {
              try {
                await api(`/api/draws/${id}/card-design`, { method: "PUT", body: { card_design_id: e.target.value ? Number(e.target.value) : null } });
                reload();
              } catch (err: any) {
                toast(err.message, "bad");
              }
            }}
          >
            <option value="">البطاقة الافتراضية</option>
            {designs?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <Link to="/draws/designs" className="btn btn-ghost text-sm">🎨 تصميم بطاقة</Link>
          <span className="muted text-xs">بعد اختيار كل فائز اضغط «🖼️ البطاقة» لمعاينتها وتنزيلها أو إرسالها له.</span>
        </div>
      </Card>

      <Card title="4) السحب والنتائج">
        <div className="space-y-3">
          {d.fetch_status !== "complete" && d.status === "draft" && <Alert tone="warn">أكمل جلب المشاركات أولًا — لا يبدأ السحب على بيانات ناقصة.</Alert>}
          {d.status !== "draft" && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">
                {d.status === "drawn" ? `اكتمل السحب ${d.drawn_at ? fmtTime(d.drawn_at) : ""}` : `تم اختيار ${active.length} من ${d.winners_count}`} · من {d.eligible_count} مشاركة مؤهلة ({d.unique_people} حساب)
              </span>
              {active.length > 0 && (
                <>
                  <button className="btn btn-ghost text-sm" onClick={exportCsv}>⬇️ CSV</button>
                  <button className="btn btn-ghost text-sm" onClick={exportPdf}>⬇️ PDF</button>
                </>
              )}
            </div>
          )}
          <div className="space-y-2">
            {Array.from({ length: d.winners_count }, (_, i) => i + 1).map((pos) => {
              const w = byPosition.get(pos);
              if (w) return <WinnerCard key={w.id} w={w} onReplace={() => setReplaceFor(w)} onCard={drawFb ? undefined : () => setCardFor(w)} onReplay={() => play({ title: `الفائز ${ordinal(w.position)}`, winner: w, replayOf: w.created_at })} />;
              if (pos === nextPosition)
                return (
                  <button key={pos} className="btn btn-primary w-full py-4 text-lg" disabled={running || !firstPickOk} onClick={() => pickNextWinner(pos)}>
                    {running ? "جارٍ الاختيار…" : `🎲 اختر الفائز ${ordinal(pos)}`}
                  </button>
                );
              return (
                <div key={pos} className="surface-2 rounded-xl p-4 text-center text-sm text-[var(--muted)]">
                  المركز {pos} — الفائز {ordinal(pos)} (بعد اختيار السابق)
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Toggle
              checked={recordVideo}
              onChange={(v) => {
                setRecordVideo(v);
                try {
                  localStorage.setItem("hsn_draw_record", v ? "1" : "0");
                } catch {
                  /* ignore */
                }
              }}
              label="🎥 تسجيل فيديو لحظة الاختيار"
            />
            <button className="btn btn-ghost text-sm" onClick={() => setPickStyle(true)}>
              🎬 شكل الفيديو: {MODEL_LABEL[video.model]} · {PALETTE_LABEL[paletteOf(video)]}
            </button>
            {lastVideo && (
              <button className="btn btn-ghost text-sm" onClick={() => saveFile(lastVideo.blob, lastVideo.name, "فيديو السحب").catch(() => undefined)}>
                ⬇️ حفظ فيديو آخر اختيار
              </button>
            )}
          </div>
          <p className="muted text-xs">
            كل فائز يُختار على الخادم عند ضغطك ويُحفظ فورًا؛ الحركة للعرض فقط ولا تؤثر على النتيجة. الضغط المتكرر لا يختار فائزًا إضافيًا. بعد اختيار الفائز الأول تُجمَّد
            الإعدادات والمشاركات. لا تُرسل أي رسائل ولا تُنشر الأسماء تلقائيًا.
          </p>
          {history.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">سجل الاستبدال ({history.length})</summary>
              <ul className="mt-2 space-y-1">
                {history.map((w) => (
                  <li key={w.id} className="muted">
                    المركز {w.position}: {nm(w.author_username)} — استُبدل {w.replaced_at ? fmtTime(w.replaced_at) : ""} بسبب: {w.replaced_reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </Card>

      {pickStyle && (
        <Modal open onClose={() => setPickStyle(false)} title="شكل فيديو الفائز">
          <VideoStylePicker
            initial={video}
            account={account?.username ?? null}
            onSaved={(v) => {
              setVideoStyle(v);
              setPickStyle(false);
            }}
          />
        </Modal>
      )}

      {cardFor && (
        <WinnerCardModal
          draw={d}
          winner={cardFor}
          account={account?.username ?? null}
          design={(() => {
            const row = designs?.find((x) => x.id === d.card_design_id);
            if (!row) return DEFAULT_CARD;
            const parsed = cardDesignSchema.safeParse(JSON.parse(row.design));
            return parsed.success ? parsed.data : DEFAULT_CARD;
          })()}
          onClose={() => setCardFor(null)}
          onSent={reload}
        />
      )}

      {replaceFor && (
        <Modal open onClose={() => setReplaceFor(null)} title={`استبدال الفائز في المركز ${replaceFor.position}`}>
          <p className="mb-2 text-sm">
            سيُستبعد {nm(replaceFor.author_username, "هذا الحساب")} من هذا السحب، ويُختار بديل عشوائيًا بنفس القواعد. تبقى النتيجة السابقة في السجل.
          </p>
          <Field label="سبب الاستبدال">
            <input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="مثال: لم يرد خلال 48 ساعة" />
          </Field>
          <button className="btn btn-primary mt-3 w-full" disabled={reason.trim().length < 2} onClick={doReplace}>اختيار بديل</button>
        </Modal>
      )}
    </div>
  );
}
