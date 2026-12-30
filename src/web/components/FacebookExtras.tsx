import { useMemo, useState } from "react";
import { api, uploadFile } from "../api";
import { AreaChart } from "./Charts";
import { askConfirm } from "./Confirm";
import { DateTimeField } from "./DateTimeField";
import { FacebookLogo } from "./BrandLogos";
import { Icon } from "./Icon";
import { Alert, Card, Field, Modal, Spinner, Stat, fmtTime, toast, useAsync } from "./ui";

/** The Facebook status for the extras: open (owner until Meta approves) and whether the Page granted each permission. */
export function useFacebookExtras() {
  const fb = useAsync(() => api<any>("/api/facebook").catch(() => null), [], undefined, "/api/facebook");
  const d = fb.data;
  const avail = !!d?.allowed && !!d?.page;
  return { avail, open: avail && !!d?.extras?.open, posts: avail && !!d?.extras?.posts, insights: avail && !!d?.extras?.insights, loading: fb.loading };
}

/** Asked again when the Page was connected before the new permission existed. */
export function ReconnectForScope({ what }: { what: string }) {
  return (
    <Alert tone="warn">
      {what} يحتاج صلاحية جديدة من صفحتك. افتح <a className="font-bold underline" href="#/connection">«الربط»</a> واضغط «إعادة الربط» في مربع فيسبوك، ووافق على الصلاحيات.
    </Alert>
  );
}

async function toJpeg(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1440 / bmp.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("jpeg"))), "image/jpeg", 0.9));
}
const off = -new Date().getTimezoneOffset();
const toLocal = (ms: number) => new Date(ms + off * 60_000).toISOString().slice(0, 16);
const fromLocal = (s: string) => Date.parse(`${s}:00Z`) - off * 60_000;
const STATUS: Record<string, [string, string]> = {
  draft: ["مسودة", "surface-2"],
  scheduled: ["مجدول على فيسبوك", "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300"],
  published: ["منشور", "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"],
  failed: ["فشل", "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"],
};

/** New Facebook post: text, a link or up to 4 images, published now or scheduled by Facebook (10 minutes to 75 days). */
export function FbPostComposer({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [message, setMessage] = useState("");
  const [link, setLink] = useState("");
  const [files, setFiles] = useState<Array<{ blob: Blob; url: string }>>([]);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => toLocal(Math.ceil((Date.now() + 60 * 60_000) / 900_000) * 900_000));
  const [busy, setBusy] = useState<string | null>(null);
  const add = async (list: FileList | null) => {
    if (!list) return;
    const room = 4 - files.length;
    const picked = [...list].filter((f) => f.type.startsWith("image/")).slice(0, room);
    const out: Array<{ blob: Blob; url: string }> = [];
    for (const f of picked) {
      const blob = await toJpeg(f);
      out.push({ blob, url: URL.createObjectURL(blob) });
    }
    setFiles((x) => [...x, ...out]);
  };
  const send = async () => {
    setBusy("إنشاء المنشور…");
    try {
      const { id } = await api<{ id: number }>("/api/facebook/compose", { body: { message: message.trim() || null, link: files.length ? null : link.trim() || null } });
      for (let i = 0; i < files.length; i++) {
        setBusy(`رفع الصور ${i + 1}/${files.length}…`);
        await uploadFile(`/api/facebook/compose/${id}/image`, files[i].blob);
      }
      setBusy(later ? "جدولة على فيسبوك…" : "النشر على فيسبوك…");
      const r = await api<{ status: string }>(`/api/facebook/compose/${id}/send`, { body: { publish_at: later ? fromLocal(when) : null } });
      toast(r.status === "scheduled" ? "تمت الجدولة على فيسبوك ✅" : "تم النشر على صفحتك ✅");
      onSent();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal open onClose={() => !busy && onClose()} title="منشور فيسبوك جديد">
      <div className="space-y-4">
        <div className="flex items-center gap-2"><FacebookLogo size={26} /><span className="muted text-xs">ينشر على صفحتك مباشرة، أو فيسبوك ينشره بنفسه في الوقت اللي تختاره.</span></div>
        <Field label="النص"><textarea className="input min-h-28" maxLength={5000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="اكتب منشورك…" /></Field>
        <div className="space-y-2">
          <b className="text-sm">صور (حتى 4)</b>
          <div className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <div key={f.url} className="relative size-20 overflow-hidden rounded-xl">
                <img src={f.url} alt="" className="size-full object-cover" />
                <button type="button" aria-label="حذف الصورة" className="absolute left-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
            {files.length < 4 && (
              <label className="grid size-20 cursor-pointer place-items-center rounded-xl border-2 border-dashed border-[var(--border)] text-xs">
                <Icon name="image" size={20} />
                <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => add(e.target.files)} />
              </label>
            )}
          </div>
        </div>
        {!files.length && <Field label="رابط (اختياري)" hint="يظهر مع معاينة الرابط. مع الصور ضعه داخل النص."><input className="input" dir="ltr" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" /></Field>}
        <div className="seg grid grid-cols-2" role="group" aria-label="وقت النشر">
          <button type="button" aria-pressed={!later} className={!later ? "on" : ""} onClick={() => setLater(false)}>انشر الآن</button>
          <button type="button" aria-pressed={later} className={later ? "on" : ""} onClick={() => setLater(true)}>جدولة</button>
        </div>
        {later && <Field label="وقت النشر" hint="بين 10 دقائق و75 يوم (شرط فيسبوك)."><DateTimeField label="وقت النشر" value={when} onChange={setWhen} clearable={false} /></Field>}
        <button className="btn btn-primary w-full !bg-[#0866FF] !bg-none" disabled={!!busy || (!message.trim() && !files.length && !link.trim())} onClick={send}>{busy ?? (later ? "جدولة على فيسبوك" : "انشر على فيسبوك")}</button>
      </div>
    </Modal>
  );
}

/** «الجدولة» with the Facebook filter: the Page's posts from Shayyek (scheduled and published). */
export function FbPostsCard({ onNew, reloadKey }: { onNew: () => void; reloadKey: number }) {
  const { data, reload } = useAsync(() => api<{ items: any[] }>("/api/facebook/compose"), [reloadKey]);
  const [edit, setEdit] = useState<{ id: number; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!edit) return;
    setSaving(true);
    try {
      await api(`/api/facebook/compose/${edit.id}`, { method: "PUT", body: { message: edit.message.trim() } });
      toast("تم تعديل المنشور على فيسبوك ✅");
      setEdit(null);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setSaving(false);
    }
  };
  const remove = async (p: any) => {
    if (!(await askConfirm({ title: p.status === "scheduled" ? "إلغاء الجدولة؟" : "حذف المنشور من فيسبوك؟", message: p.status === "scheduled" ? "ينحذف من جدولة فيسبوك وما ينشر." : "ينحذف المنشور من صفحتك.", confirmLabel: "نعم", danger: true }))) return;
    try {
      await api(`/api/facebook/compose/${p.id}`, { method: "DELETE" });
      toast("تم");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const items = (data?.items ?? []).filter((p) => p.status !== "draft").sort((a, b) => (b.publish_at ?? b.created_at) - (a.publish_at ?? a.created_at));
  return (
    <Card title="منشورات فيسبوك" action={<button className="btn btn-primary min-h-9 text-xs !bg-[#0866FF] !bg-none" onClick={onNew}><Icon name="plus" size={15} />منشور جديد</button>}>
      {!data ? <Spinner /> : !items.length ? (
        <p className="muted py-6 text-center text-sm">ما فيه منشورات فيسبوك من شيّك. اضغط «منشور جديد».</p>
      ) : (
        <div className="divide-y divide-[var(--border)]">
          {items.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <FacebookLogo size={22} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{p.message || p.link || "منشور صور"}</div>
                <div className="muted text-xs">{p.publish_at ? `${p.status === "scheduled" ? "ينشر" : "نُشر"} ${fmtTime(p.publish_at)}` : `نُشر ${fmtTime(p.created_at)}`}{p.images ? ` · ${p.images} صور` : ""}</div>
              </div>
              <span className={`chip ${STATUS[p.status]?.[1] ?? "surface-2"}`}>{STATUS[p.status]?.[0] ?? p.status}</span>
              {p.fb_post_id && <a className="btn btn-ghost min-h-9 px-3 text-xs" href={`https://www.facebook.com/${p.fb_post_id}`} target="_blank" rel="noreferrer">فتح</a>}
              {p.fb_post_id && <button className="btn btn-ghost min-h-9 px-3 text-xs" onClick={() => setEdit({ id: p.id, message: p.message ?? "" })}>✏️ تعديل</button>}
              <button className="btn btn-ghost min-h-9 px-2.5 text-xs text-red-600" onClick={() => remove(p)} aria-label="حذف">🗑️</button>
            </div>
          ))}
        </div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title="تعديل منشور فيسبوك">
        {edit && (
          <div className="space-y-3">
            <Field label="النص" hint="يتعدّل المنشور نفسه على صفحتك. الصور والرابط ما تتغير."><textarea className="input min-h-32" maxLength={5000} value={edit.message} onChange={(e) => setEdit({ ...edit, message: e.target.value })} /></Field>
            <button className="btn btn-primary w-full !bg-[#0866FF] !bg-none" disabled={saving || !edit.message.trim()} onClick={save}>{saving ? "نعدّل…" : "احفظ التعديل"}</button>
          </div>
        )}
      </Modal>
    </Card>
  );
}

const fmt = (n: number) => n.toLocaleString("en-US");
/** «التحليلات» with Facebook: the Page's own numbers from Meta (read_insights). */
export function FbPageInsights({ range }: { range: { from: number; to: number } }) {
  const { data, loading, error } = useAsync(() => api<any>(`/api/facebook/insights?from=${range.from}&to=${range.to}`), [range.from, range.to]);
  const days = useMemo(() => (data?.metrics?.page_media_view ?? []).map((v: any) => v.day.slice(5)), [data]);
  if (loading && !data) return <Spinner />;
  if (error) return <Alert tone="warn">أرقام الصفحة من فيسبوك ما وصلت: {error}. (فيسبوك يعطي الأرقام للصفحات اللي عندها 100 متابع أو أكثر، ويحدّثها مرة باليوم.)</Alert>;
  if (!data) return null;
  const t = data.totals ?? {};
  const series = (k: string) => (data.metrics?.[k] ?? []).map((v: any) => v.value);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="متابعين الصفحة" value={data.followers == null ? "—" : fmt(data.followers)} hint={`+${fmt(t.page_daily_follows_unique ?? 0)} / −${fmt(t.page_daily_unfollows_unique ?? 0)} في الفترة`} icon={<Icon name="users" size={18} />} info="عدد متابعين صفحتك الحالي، وتحته اللي تابعوا وألغوا المتابعة خلال الفترة." />
        <Stat label="مرات الظهور" value={fmt(t.page_media_view ?? 0)} accent="sky" icon={<Icon name="eye" size={18} />} info="عدد مرات عرض محتوى صفحتك (منشورات، فيديو، ستوري، إعلانات) — من Meta." />
        <Stat label="الوصول" value={fmt(t.page_total_media_view_unique ?? 0)} hint="مجموع الأيام" accent="green" icon={<Icon name="target" size={18} />} info="عدد الأشخاص المختلفين اللي شافوا محتوى صفحتك، لكل يوم. مجموع الأيام ممكن يكرر نفس الشخص." />
        <Stat label="التفاعل مع المنشورات" value={fmt(t.page_post_engagements ?? 0)} hint={`${fmt(t.page_views_total ?? 0)} زيارة للصفحة`} accent="orange" icon={<Icon name="heart" size={18} />} info="تفاعلات ومشاركات وتعليقات على منشوراتك، وتحته زيارات صفحتك." />
      </div>
      {days.length > 1 && (
        <Card title="أرقام الصفحة يوم بيوم" action={<span className="muted text-xs">من Meta · تتحدث مرة باليوم</span>}>
          <AreaChart labels={days} series={[{ label: "مرات الظهور", color: "#0866FF", values: series("page_media_view") }, { label: "الوصول", color: "#10b981", values: series("page_total_media_view_unique") }, { label: "التفاعل", color: "#f97316", values: series("page_post_engagements") }]} />
        </Card>
      )}
    </>
  );
}
