import { useEffect, useState } from "react";
import { api } from "../api";
import { askConfirm } from "./Confirm";
import { Field, Modal, fmtTime, toast, useAsync } from "./ui";

type Kind = "comment" | "message" | "welcome";
type Rule = { id: number; kind: Kind; name: string; status: "active" | "paused"; match_all: boolean; keywords: string[]; public_reply_text: string | null; dm_text: string | null; dm_url: string | null; post_ids: string[] };
type Post = { id: string; text: string | null; picture: string | null; created_at: number | null };
type Reply = { id: number; rule_name: string | null; keyword: string | null; public_status: string; dm_status: string; error: string | null; created_at: number };
const EMPTY: Omit<Rule, "id"> = { kind: "comment", name: "", status: "active", match_all: false, keywords: [], public_reply_text: "", dm_text: "", dm_url: "", post_ids: [] };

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

/** `newSignal` changes when «أتمتة جديدة» → فيسبوك is picked: the form opens. */
export function FacebookRules({ newSignal = 0 }: { newSignal?: number }) {
  const fb = useAsync(() => api<any>("/api/facebook"), []);
  const show = !!fb.data?.allowed && !!fb.data?.page;
  const { data, reload } = useAsync(() => (show ? api<{ rules: Rule[]; replies: Reply[]; max: number }>("/api/facebook/rules") : Promise.resolve(null)), [show]);
  const [edit, setEdit] = useState<(Omit<Rule, "id"> & { id?: number }) | null>(null);
  const [kw, setKw] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState(false);
  // The page's posts, loaded when a comment rule is limited to chosen posts.
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [postsErr, setPostsErr] = useState("");
  const [onPosts, setOnPosts] = useState(false);
  const loadPosts = () => {
    setPostsErr("");
    api<{ posts: Post[] }>("/api/facebook/posts").then((r) => setPosts(r.posts)).catch((e) => setPostsErr(e.message));
  };
  useEffect(() => {
    if (edit?.kind === "comment" && onPosts && !posts) loadPosts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit?.kind, onPosts]);
  useEffect(() => {
    if (newSignal > 0) {
      setKw("");
      setOnPosts(false);
      setEdit({ ...EMPTY });
    }
  }, [newSignal]);
  if (!show || !data) return null;
  const hasWelcome = data.rules.some((r) => r.kind === "welcome");

  const save = async () => {
    if (!edit) return;
    const keywords = [...edit.keywords, ...kw.split(/[,،\n]/).map((s) => s.trim()).filter(Boolean)];
    setBusy(true);
    try {
      if (edit.kind === "comment" && onPosts && !edit.post_ids.length) {
        toast("اختر منشور واحد على الأقل، أو «كل المنشورات»", "bad");
        setBusy(false);
        return;
      }
      const body = { ...edit, post_ids: edit.kind === "comment" && onPosts ? edit.post_ids : [], keywords, public_reply_text: edit.public_reply_text || null, dm_text: edit.dm_text || null, dm_url: edit.dm_url || null };
      delete (body as any).id;
      await api(edit.id ? `/api/facebook/rules/${edit.id}` : "/api/facebook/rules", { method: edit.id ? "PUT" : "POST", body });
      toast("تم الحفظ");
      setEdit(null);
      setKw("");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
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
          {data.rules.length < data.max && <button className="btn btn-primary min-h-10 flex-1 text-sm !bg-[#1877f2] !bg-none sm:flex-none" onClick={() => { setOnPosts(false); setEdit({ ...EMPTY }); }}>+ رد تلقائي</button>}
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
              <button className="btn btn-ghost min-h-9 text-xs" onClick={() => { setKw(""); setOnPosts(r.post_ids.length > 0); setEdit({ ...r, public_reply_text: r.public_reply_text ?? "", dm_text: r.dm_text ?? "", dm_url: r.dm_url ?? "" }); }}>تعديل</button>
              <button className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={() => remove(r)}>حذف</button>
            </li>
          ))}
        </ul>
      )}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "تعديل أتمتة فيسبوك" : "أتمتة فيسبوك جديدة"}>
        {edit && (
          <div className="space-y-3">
            <Field label="نوع الرد">
              <div className="seg flex-wrap" role="group">
                {KINDS.map(([k, l, i]) => (
                  <button key={k} type="button" disabled={k === "welcome" && hasWelcome && edit.kind !== "welcome"} className={edit.kind === k ? "on" : ""} onClick={() => setEdit({ ...edit, kind: k, name: edit.name || (k === "welcome" ? "رسالة ترحيب" : "") })}>{i} {l}</button>
                ))}
              </div>
            </Field>
            <Field label="الاسم">
              <input className="input" maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="مثال: السعر" />
            </Field>
            {edit.kind === "welcome" ? (
              <p className="surface-2 rounded-xl p-2.5 text-xs leading-relaxed">👋 توصل لكل شخص يراسل صفحتك في ماسنجر <b>أول مرة</b> — مرة وحدة بس لكل شخص. لو رسالته فيها كلمة من ردود ماسنجر، ياخذ ذاك الرد بدلها.</p>
            ) : (
            <Field label="متى يرد؟">
              <div className="seg" role="group">
                <button type="button" className={!edit.match_all ? "on" : ""} onClick={() => setEdit({ ...edit, match_all: false })}>{edit.kind === "message" ? "رسالة فيها كلمة" : "تعليق فيه كلمة"}</button>
                <button type="button" className={edit.match_all ? "on" : ""} onClick={() => setEdit({ ...edit, match_all: true })}>{edit.kind === "message" ? "كل الرسائل" : "كل التعليقات"}</button>
              </div>
            </Field>
            )}
            {edit.kind === "comment" && (
              <Field label="على أي منشور؟">
                <div className="seg" role="group">
                  <button type="button" className={!onPosts ? "on" : ""} onClick={() => { setOnPosts(false); setEdit({ ...edit, post_ids: [] }); }}>كل المنشورات</button>
                  <button type="button" className={onPosts ? "on" : ""} onClick={() => setOnPosts(true)}>منشورات محددة</button>
                </div>
                {onPosts && (
                  <div className="mt-2">
                    {postsErr ? (
                      <p className="text-xs text-red-600">{postsErr} <button type="button" className="underline" onClick={loadPosts}>حاول مرة ثانية</button></p>
                    ) : !posts ? (
                      <p className="muted text-xs">جاري جلب منشورات الصفحة…</p>
                    ) : !posts.length ? (
                      <p className="muted text-xs">ما لقينا منشورات في الصفحة.</p>
                    ) : (
                      <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                        {posts.map((p) => {
                          const on = edit.post_ids.includes(p.id);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => setEdit({ ...edit, post_ids: on ? edit.post_ids.filter((x) => x !== p.id) : [...edit.post_ids, p.id] })}
                              className={`relative aspect-square overflow-hidden rounded-xl border-2 text-right ${on ? "border-[#1877f2]" : "border-transparent"}`}
                              title={p.text ?? ""}
                            >
                              {p.picture ? <img src={p.picture} alt="" referrerPolicy="no-referrer" loading="lazy" className="size-full object-cover" /> : <span className="surface-2 block size-full p-1.5 text-[10px] leading-snug">{p.text ?? "منشور"}</span>}
                              {on && <span className="absolute left-1 top-1 grid size-5 place-items-center rounded-full bg-[#1877f2] text-[11px] font-bold text-white">✓</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {edit.post_ids.length > 0 && <p className="muted mt-1 text-xs">اخترت {edit.post_ids.length} منشور.</p>}
                  </div>
                )}
              </Field>
            )}
            {edit.kind !== "welcome" && !edit.match_all && (
              <Field label="الكلمات" hint={`افصل بينها بفاصلة. يرد إذا ${edit.kind === "message" ? "الرسالة" : "التعليق"} فيه أي كلمة منها.`}>
                <div className="flex flex-wrap gap-1.5">
                  {edit.keywords.map((k) => (
                    <button key={k} type="button" className="chip surface-2" onClick={() => setEdit({ ...edit, keywords: edit.keywords.filter((x) => x !== k) })}>{k} ✕</button>
                  ))}
                </div>
                <input className="input mt-1.5" value={kw} onChange={(e) => setKw(e.target.value)} placeholder="السعر، بكم، تفاصيل" />
              </Field>
            )}
            <Field label={edit.kind === "comment" ? "رسالة خاصة في ماسنجر" : "الرد في ماسنجر"} hint={edit.kind === "comment" ? "توصل للشخص في الخاص مرة وحدة لكل تعليق." : undefined}>
              <textarea className="input min-h-20" maxLength={1000} value={edit.dm_text ?? ""} onChange={(e) => setEdit({ ...edit, dm_text: e.target.value })} placeholder="هلا! هذي التفاصيل…" />
            </Field>
            <Field label="رابط مع الرسالة (اختياري)">
              <input className="input" dir="ltr" maxLength={300} value={edit.dm_url ?? ""} onChange={(e) => setEdit({ ...edit, dm_url: e.target.value })} placeholder="https://" />
            </Field>
            {edit.kind === "comment" && (
              <Field label="رد تحت التعليق (اختياري)" hint="يظهر للكل تحت تعليق الشخص.">
                <input className="input" maxLength={500} value={edit.public_reply_text ?? ""} onChange={(e) => setEdit({ ...edit, public_reply_text: e.target.value })} placeholder="أرسلنا لك التفاصيل في الخاص 👋" />
              </Field>
            )}
            <p className="muted text-xs">{edit.kind === "welcome" ? "مرة وحدة لكل شخص." : "كل شخص ياخذ رد واحد من هذا الرد التلقائي كل 24 ساعة."} الرسائل تنحسب من رصيد باقتك.</p>
            <button className="btn btn-primary w-full !bg-[#1877f2] !bg-none" disabled={busy} onClick={save}>حفظ</button>
          </div>
        )}
      </Modal>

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
