import { useEffect, useState } from "react";
import { BrandTile } from "../components/BrandLogos";
import { api } from "../api";
import { navigate } from "../App";
import { Alert, Card, Field, Modal, Spinner, toast } from "../components/ui";
import { Icon } from "../components/Icon";

/**
 * Facebook automation, step by step like the Instagram wizard: name → event → where → keywords → private message →
 * public reply → review and turn on. Saved through /api/facebook/rules (same rules as before).
 */
type Kind = "comment" | "message" | "welcome";
type Form = { name: string; kind: Kind; status: "active" | "paused"; match_all: boolean; keywords: string[]; public_reply_text: string; dm_text: string; dm_url: string; post_ids: string[] };
type Post = { id: string; text: string | null; picture: string | null; created_at: number | null };

const EMPTY: Form = { name: "", kind: "comment", status: "active", match_all: false, keywords: [], public_reply_text: "", dm_text: "", dm_url: "", post_ids: [] };
const KINDS: Array<[Kind, string, string, string]> = [
  ["comment", "تعليقات الصفحة", "💬", "أحد يعلّق على منشور في صفحتك ← رسالة خاصة له في ماسنجر، ورد تحت تعليقه"],
  ["message", "رسائل ماسنجر", "✉️", "أحد يراسل صفحتك بكلمة معيّنة ← رد تلقائي في ماسنجر"],
  ["welcome", "رسالة ترحيب", "👋", "أول ما يراسل أحد صفحتك ← رسالة ترحيب، مرة وحدة لكل شخص"],
];
// Step ids: 0 name · 1 event · 2 posts · 3 keywords · 4 message · 5 public reply · 6 review
const LABELS = ["اسم الأتمتة", "نوع الحدث", "نطاق التشغيل", "الكلمات والشروط", "الرسالة الخاصة", "الرد العام", "المعاينة والتفعيل"];
const stepIds = (k: Kind) => (k === "comment" ? [0, 1, 2, 3, 4, 5, 6] : k === "message" ? [0, 1, 3, 4, 6] : [0, 1, 4, 6]);

export function FacebookWizard({ id }: { id: number | null }) {
  const [form, setForm] = useState<Form>(EMPTY);
  const [loading, setLoading] = useState(!!id);
  const [page, setPage] = useState<{ name: string | null; picture_url: string | null } | null>(null);
  const [hasWelcome, setHasWelcome] = useState(false);
  const [step, setStep] = useState(0);
  const [kw, setKw] = useState("");
  const [onPosts, setOnPosts] = useState(false);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [postsErr, setPostsErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [savedId, setSavedId] = useState<number | null>(id);

  useEffect(() => {
    api<any>("/api/facebook").then((r) => setPage(r.page)).catch(() => undefined);
    api<{ rules: Array<Form & { id: number }> }>("/api/facebook/rules")
      .then((r) => {
        setHasWelcome(r.rules.some((x) => x.kind === "welcome" && x.id !== id));
        if (!id) return;
        const x = r.rules.find((y) => y.id === id);
        if (!x) {
          toast("الأتمتة غير موجودة", "bad");
          navigate("/campaigns");
          return;
        }
        setForm({ ...EMPTY, ...x, public_reply_text: x.public_reply_text ?? "", dm_text: x.dm_text ?? "", dm_url: x.dm_url ?? "" });
        setOnPosts(x.post_ids.length > 0);
      })
      .catch((e) => toast(e.message, "bad"))
      .finally(() => setLoading(false));
  }, [id]);
  const loadPosts = () => {
    setPostsErr("");
    api<{ posts: Post[] }>("/api/facebook/posts").then((r) => setPosts(r.posts)).catch((e) => setPostsErr(e.message));
  };
  useEffect(() => {
    if (onPosts && !posts) loadPosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onPosts]);

  if (loading) return <Spinner />;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const ids = stepIds(form.kind);
  const cur = ids[Math.min(step, ids.length - 1)];
  const allKeywords = [...new Set([...form.keywords, ...kw.split(/[,،\n]/).map((s) => s.trim()).filter(Boolean)])];
  const firstWord = allKeywords[0];
  const autoName = form.kind === "welcome" ? "رسالة ترحيب" : firstWord ? `فيسبوك «${firstWord}»` : "أتمتة فيسبوك";
  const what = form.kind === "message" ? "الرسالة" : "التعليق";

  const save = async (status?: "active" | "paused"): Promise<boolean> => {
    if (form.kind === "comment" && onPosts && !form.post_ids.length) {
      toast("اختر منشور واحد على الأقل، أو «كل المنشورات»", "bad");
      return false;
    }
    setSaving(true);
    try {
      const body = {
        ...form,
        status: status ?? form.status,
        name: form.name.trim() || autoName,
        keywords: allKeywords,
        post_ids: form.kind === "comment" && onPosts ? form.post_ids : [],
        public_reply_text: form.public_reply_text.trim() || null,
        dm_text: form.dm_text.trim() || null,
        dm_url: form.dm_url.trim() || null,
      };
      const r = savedId
        ? await api<{ id: number }>(`/api/facebook/rules/${savedId}`, { method: "PUT", body })
        : await api<{ id: number }>("/api/facebook/rules", { body });
      setSavedId(r.id);
      setForm((f) => ({ ...f, keywords: allKeywords, status: body.status }));
      setKw("");
      return true;
    } catch (e: any) {
      toast(e.message, "bad");
      return false;
    } finally {
      setSaving(false);
    }
  };
  const finish = async (status: "active" | "paused") => {
    if (await save(status)) {
      toast(status === "active" ? "تم التفعيل ✓" : "تم الحفظ (متوقفة)");
      navigate("/campaigns");
    }
  };
  const next = () => setStep((s) => Math.min(ids.length - 1, s + 1));

  const body = () => {
    switch (cur) {
      case 0:
        return (
          <Field label="اسم الأتمتة" hint="اسم داخلي يساعدك تميّز بين الأتمتات. لو تركته فاضي نسمّيها من أول كلمة.">
            <input className="input" maxLength={60} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder={autoName} />
          </Field>
        );
      case 1:
        return (
          <div className="grid gap-2">
            {KINDS.map(([k, l, i, d]) => {
              const off = k === "welcome" && hasWelcome && form.kind !== "welcome";
              return (
                <button
                  key={k}
                  type="button"
                  disabled={off}
                  onClick={() => setForm((f) => ({ ...f, kind: k, match_all: k === "welcome" ? false : f.match_all }))}
                  className={`flex items-start gap-3 rounded-2xl border-2 p-3 text-right transition disabled:opacity-50 ${form.kind === k ? "border-[#1877f2] bg-[#1877f2]/5" : "border-[var(--border)] hover:bg-[var(--surface-2)]"}`}
                >
                  <span className="text-2xl">{i}</span>
                  <span className="min-w-0">
                    <b className="block">{l}</b>
                    <span className="muted text-xs">{off ? "عندك رسالة ترحيب — عدّلها من القائمة" : d}</span>
                  </span>
                </button>
              );
            })}
          </div>
        );
      case 2:
        return (
          <div className="space-y-3">
            <div className="seg" role="group">
              <button type="button" className={!onPosts ? "on" : ""} onClick={() => { setOnPosts(false); set("post_ids", []); }}>كل المنشورات</button>
              <button type="button" className={onPosts ? "on" : ""} onClick={() => setOnPosts(true)}>منشورات محددة</button>
            </div>
            {!onPosts ? (
              <p className="muted text-sm">يرد على التعليقات في كل منشورات صفحتك، الحالية والجديدة.</p>
            ) : postsErr ? (
              <Alert tone="warn">{postsErr} <button type="button" className="font-bold underline" onClick={loadPosts}>حاول مرة ثانية</button></Alert>
            ) : !posts ? (
              <Spinner label="جاري جلب منشورات الصفحة…" />
            ) : !posts.length ? (
              <p className="muted text-sm">ما لقينا منشورات في الصفحة.</p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5">
                  {posts.map((p) => {
                    const on = form.post_ids.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-pressed={on}
                        title={p.text ?? ""}
                        onClick={() => set("post_ids", on ? form.post_ids.filter((x) => x !== p.id) : [...form.post_ids, p.id])}
                        className={`relative aspect-square overflow-hidden rounded-xl border-2 text-right ${on ? "border-[#1877f2]" : "border-transparent"}`}
                      >
                        {p.picture ? <img src={p.picture} alt="" referrerPolicy="no-referrer" loading="lazy" className="size-full object-cover" /> : <span className="surface-2 block size-full p-1.5 text-[11px] leading-snug">{p.text ?? "منشور"}</span>}
                        {on && <span className="absolute left-1 top-1 grid size-6 place-items-center rounded-full bg-[#1877f2] text-xs font-bold text-white">✓</span>}
                      </button>
                    );
                  })}
                </div>
                <p className="muted text-xs">{form.post_ids.length ? `اخترت ${form.post_ids.length} منشور.` : "اضغط على المنشورات اللي تبغى الأتمتة ترد على تعليقاتها."}</p>
              </>
            )}
          </div>
        );
      case 3:
        return (
          <div className="space-y-3">
            <div className="seg" role="group">
              <button type="button" className={!form.match_all ? "on" : ""} onClick={() => set("match_all", false)}>{form.kind === "message" ? "رسالة فيها كلمة" : "تعليق فيه كلمة"}</button>
              <button type="button" className={form.match_all ? "on" : ""} onClick={() => set("match_all", true)}>{form.kind === "message" ? "كل الرسائل" : "كل التعليقات"}</button>
            </div>
            {form.match_all ? (
              <p className="muted text-sm">يرد على أي {what}، بدون شرط كلمة.</p>
            ) : (
              <Field label="الكلمات" hint={`افصل بينها بفاصلة. يرد إذا ${what} فيه أي كلمة منها (الهمزات والأشكال المختلفة للألف تُعامل كحرف واحد).`}>
                <div className="flex flex-wrap gap-1.5">
                  {form.keywords.map((k) => (
                    <button key={k} type="button" className="chip surface-2" onClick={() => set("keywords", form.keywords.filter((x) => x !== k))}>{k} ✕</button>
                  ))}
                </div>
                <input className="input mt-1.5" value={kw} onChange={(e) => setKw(e.target.value)} onBlur={() => { set("keywords", allKeywords); setKw(""); }} placeholder="السعر، بكم، تفاصيل" />
              </Field>
            )}
          </div>
        );
      case 4:
        return (
          <div className="space-y-3">
            <Field label={form.kind === "comment" ? "الرسالة الخاصة في ماسنجر" : form.kind === "welcome" ? "رسالة الترحيب" : "الرد في ماسنجر"} hint={form.kind === "comment" ? "توصل للشخص في الخاص مرة وحدة لكل تعليق." : form.kind === "welcome" ? "توصل مرة وحدة لكل شخص، أول ما يراسل صفحتك." : undefined}>
              <textarea className="input min-h-28" maxLength={1000} value={form.dm_text} onChange={(e) => set("dm_text", e.target.value)} placeholder={form.kind === "welcome" ? "أهلين! كيف نقدر نخدمك؟" : "هلا! هذي التفاصيل…"} />
            </Field>
            <Field label="رابط مع الرسالة (اختياري)" hint="ينضاف تحت الرسالة.">
              <input className="input" dir="ltr" maxLength={300} value={form.dm_url} onChange={(e) => set("dm_url", e.target.value)} placeholder="https://" />
            </Field>
          </div>
        );
      case 5:
        return (
          <Field label="رد تحت التعليق (اختياري)" hint="يظهر للكل تحت تعليق الشخص. اتركه فاضي إذا ما تبغى رد عام.">
            <input className="input" maxLength={500} value={form.public_reply_text} onChange={(e) => set("public_reply_text", e.target.value)} placeholder="أرسلنا لك التفاصيل في الخاص 👋" />
          </Field>
        );
      default:
        return (
          <div className="space-y-3 text-sm">
            <dl className="surface-2 grid gap-2 rounded-2xl p-3 [&_dt]:muted [&_dt]:text-xs">
              <div><dt>الاسم</dt><dd className="font-bold">{form.name.trim() || autoName}</dd></div>
              <div><dt>الحدث</dt><dd>{KINDS.find((k) => k[0] === form.kind)?.[2]} {KINDS.find((k) => k[0] === form.kind)?.[1]}</dd></div>
              {form.kind === "comment" && <div><dt>المنشورات</dt><dd>{onPosts ? `${form.post_ids.length} منشور محدد` : "كل المنشورات"}</dd></div>}
              {form.kind !== "welcome" && <div><dt>الشرط</dt><dd>{form.match_all ? `كل ${form.kind === "message" ? "الرسائل" : "التعليقات"}` : allKeywords.map((k) => `«${k}»`).join(" · ") || "—"}</dd></div>}
              <div><dt>{form.kind === "comment" ? "الرسالة الخاصة" : "الرد"}</dt><dd className="whitespace-pre-wrap">{form.dm_text || "—"}{form.dm_url ? `\n${form.dm_url}` : ""}</dd></div>
              {form.kind === "comment" && <div><dt>الرد العام</dt><dd>{form.public_reply_text || "—"}</dd></div>}
            </dl>
            <p className="muted text-xs">{form.kind === "welcome" ? "مرة وحدة لكل شخص." : "كل شخص ياخذ رد واحد من هذي الأتمتة كل 24 ساعة."} الرسائل تنحسب من رصيد باقتك.</p>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary !bg-[#1877f2] !bg-none" disabled={saving} onClick={() => finish("active")}>{saving ? "…" : "فعّل الأتمتة"}</button>
              <button className="btn btn-ghost" disabled={saving} onClick={() => finish("paused")}>احفظها متوقفة</button>
            </div>
          </div>
        );
    }
  };

  const preview = <FbPreview form={form} keyword={firstWord} page={page} />;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <nav className="muted flex items-center gap-1.5 text-sm" aria-label="المسار">
            <button className="hover:underline" onClick={() => navigate("/campaigns")}>الأتمتة</button>
            <Icon name="chev" size={14} className="rotate-90" />
            <span>{id ? "تعديل أتمتة فيسبوك" : "أتمتة فيسبوك جديدة"}</span>
          </nav>
          <h1 className="mt-1 flex items-center gap-2 truncate text-2xl font-extrabold leading-tight sm:text-[28px]">
            <BrandTile brand="facebook" size={34} />
            <span className="truncate">{form.name.trim() || (id ? "تعديل أتمتة" : "أتمتة فيسبوك جديدة")}</span>
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-ghost" disabled={saving} onClick={async () => { if (await save(savedId ? undefined : "paused")) toast("تم الحفظ"); }}>{saving ? "جارٍ الحفظ…" : "حفظ كمسودة"}</button>
          {step < ids.length - 1 && <button className="btn btn-primary max-lg:!hidden" onClick={next}>التالي<Icon name="arrowL" size={18} /></button>}
        </div>
      </header>

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 lg:hidden" role="tablist" aria-label="الخطوات">
        {ids.map((sid, i) => (
          <button key={sid} role="tab" aria-selected={i === step} onClick={() => setStep(i)} className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${i === step ? "border-violet-500 bg-violet-500/10 text-violet-700 dark:text-violet-200" : "border-[var(--border)] muted"}`}>
            <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${i === step ? "grad text-white" : i < step ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "surface-2"}`}>{i < step ? "✓" : i + 1}</span>
            {LABELS[sid]}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[250px_minmax(0,1fr)] xl:grid-cols-[250px_minmax(0,1fr)_330px]">
        <nav className="card hidden h-fit p-3 lg:sticky lg:top-20 lg:block" aria-label="الخطوات">
          <ol className="space-y-1">
            {ids.map((sid, i) => (
              <li key={sid}>
                <button onClick={() => setStep(i)} className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-right text-sm font-bold transition ${i === step ? "bg-violet-500/10 text-violet-700 dark:text-violet-200" : i < step ? "" : "muted hover:bg-[var(--surface-2)]"}`}>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs ${i === step ? "grad text-white shadow-md shadow-violet-500/30" : i < step ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "surface-2 muted"}`}>
                    {i < step ? <Icon name="check" size={14} /> : i + 1}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{LABELS[sid]}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 space-y-5">
          <Card title={LABELS[cur]} action={<span className="chip bg-violet-500/10 text-violet-700 dark:text-violet-200">الخطوة {Math.min(step, ids.length - 1) + 1} من {ids.length}</span>}>
            {body()}
          </Card>
          <button type="button" className="btn btn-ghost touch-only w-full xl:hidden" onClick={() => setPreviewOpen(true)}><Icon name="eye" size={18} />معاينة الرسالة</button>
          <div className="flex justify-between gap-2">
            <button className="btn btn-ghost" disabled={step === 0} onClick={() => setStep((s) => s - 1)}><Icon name="arrowL" size={18} className="rotate-180" />السابق</button>
            {step < ids.length - 1 && <button className="btn btn-primary" onClick={next}>التالي<Icon name="arrowL" size={18} /></button>}
          </div>
        </div>

        <aside className="hidden xl:sticky xl:top-20 xl:block xl:self-start">{preview}</aside>
      </div>
      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} title="معاينة الرسالة">{previewOpen && preview}</Modal>
    </div>
  );
}

/** A Facebook-like live preview: the comment (or the person's message), the public reply and the Messenger message. */
function FbPreview({ form, keyword, page }: { form: Form; keyword?: string; page: { name: string | null; picture_url: string | null } | null }) {
  const pageName = page?.name ?? "صفحتك";
  // The person writes exactly the keyword (an example; any comment containing it is answered).
  const trigger = form.kind === "welcome" ? "السلام عليكم" : form.match_all ? (form.kind === "message" ? "مرحبا" : "حلو 😍") : keyword ?? "السعر";
  const avatar = page?.picture_url ? <img src={page.picture_url} alt="" referrerPolicy="no-referrer" className="size-7 rounded-full object-cover" /> : <span className="grid size-7 place-items-center rounded-full bg-[#1877f2] font-[Arial] text-xs font-black text-white">f</span>;
  const dm = form.dm_text ? `${form.dm_text}${form.dm_url ? `\n${form.dm_url}` : ""}` : null;
  return (
    <div className="card overflow-hidden p-0">
      {form.kind === "comment" && (
        <div className="border-b border-[var(--border)] p-3">
          <div className="muted mb-2 text-[11px] font-bold">التعليق على المنشور</div>
          <div className="flex gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-slate-300 text-xs font-bold text-slate-700">س</span>
            <div className="rounded-2xl bg-[var(--surface-2)] px-3 py-1.5 text-sm"><b className="block text-xs">سارة</b>{trigger}</div>
          </div>
          {form.public_reply_text.trim() && (
            <div className="mr-8 mt-2 flex gap-2">
              {avatar}
              <div className="rounded-2xl bg-[var(--surface-2)] px-3 py-1.5 text-sm"><b className="block text-xs">{pageName}</b>{form.public_reply_text}</div>
            </div>
          )}
        </div>
      )}
      <div className="p-3">
        <div className="mb-2 flex items-center gap-2 text-[11px] font-bold"><span className="grid size-5 place-items-center rounded-full bg-gradient-to-br from-[#00b2ff] to-[#006aff] text-[10px] text-white">✉</span><span className="muted">ماسنجر · {pageName}</span></div>
        <div className="space-y-2 rounded-2xl bg-[var(--surface-2)] p-2.5">
          {form.kind !== "comment" && <div className="flex justify-end"><span className="max-w-[80%] rounded-2xl bg-[var(--surface)] px-3 py-1.5 text-sm shadow-sm">{trigger}</span></div>}
          {dm ? (
            <div className="flex items-end gap-1.5">
              {avatar}
              <span className="max-w-[82%] whitespace-pre-wrap break-words rounded-2xl bg-[#0084ff] px-3 py-1.5 text-sm text-white">{dm}</span>
            </div>
          ) : (
            <p className="muted py-3 text-center text-xs">اكتب الرسالة وبتظهر هنا</p>
          )}
        </div>
        <p className="muted mt-2 text-[11px]">معاينة مباشرة تتحدث أثناء التعديل — لا يُرسل شيء.</p>
      </div>
    </div>
  );
}
