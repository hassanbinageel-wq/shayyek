import { useState } from "react";
import { api } from "../api";
import { Link } from "../App";
import { WhatsAppLogo } from "../components/BrandLogos";
import { askConfirm } from "../components/Confirm";
import { Alert, Card, Field, Modal, PageHeader, Spinner, toast, useAsync } from "../components/ui";
import { templateProblem, WA_STARTERS } from "../../shared/watemplate";

export function TemplateTabs({ active, showWa }: { active: "texts" | "whatsapp"; showWa: boolean }) {
  if (!showWa) return null;
  const tab = (to: string, key: typeof active, label: React.ReactNode) => (
    <Link to={to} className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 font-semibold ${active === key ? "bg-[var(--surface)] shadow" : "muted"}`}>{label}</Link>
  );
  return (
    <div className="surface-2 inline-flex max-w-full overflow-x-auto rounded-full p-1 text-sm">
      {tab("/templates", "texts", "📝 نصوص الأتمتة")}
      {tab("/templates/whatsapp", "whatsapp", <><WhatsAppLogo size={16} /> قوالب واتساب</>)}
    </div>
  );
}

type Tpl = { id: string; name: string; status: string; category: string; language: string; body: string; header: string | null; footer: string | null; rejected_reason: string | null; examples?: string[] };

const STATUS: Record<string, [string, string]> = {
  APPROVED: ["معتمد ✓", "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"],
  PENDING: ["قيد المراجعة", "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"],
  REJECTED: ["مرفوض", "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"],
  PAUSED: ["موقوف", "surface-2 muted"],
  DISABLED: ["معطّل", "surface-2 muted"],
};
const CATEGORY: Record<string, string> = { MARKETING: "تسويق", UTILITY: "خدمة/تحديث طلب", AUTHENTICATION: "تحقق" };
// The last number a test went to, kept on this device only (so the next test needs one tap).
const lastTo = () => {
  try {
    return localStorage.getItem("wa_test_to") ?? "";
  } catch {
    return "";
  }
};
const vars = (body: string) => [...new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
const fill = (body: string, ex: string[]) => body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => ex[Number(n) - 1] || `{{${n}}}`);

function Bubble({ header, body, footer }: { header?: string | null; body: string; footer?: string | null }) {
  return (
    <div className="rounded-2xl bg-[#e7fbe0] p-3 text-[13px] leading-relaxed text-slate-900 shadow-sm dark:bg-[#144d37] dark:text-slate-100">
      {header && <div className="mb-1 font-bold">{header}</div>}
      <div className="whitespace-pre-wrap">{body || "…"}</div>
      {footer && <div className="mt-1 text-[11px] opacity-60">{footer}</div>}
    </div>
  );
}

/** What a template is for, next to the automations (people mix the two up). */
function DiffBox() {
  const rows: Array<[string, string, string]> = [
    ["مين يبدأ؟", "العميل يراسلك أول وشيّك يرد", "أنت تبدأ المحادثة"],
    ["متى؟", "خلال 24 ساعة من آخر رسالة له", "أي وقت"],
    ["موافقة Meta؟", "لا — تكتب اللي تبغاه", "نعم — كل قالب يتراجع"],
    ["مثال", "«كم السعر؟» ← رد بالسعر", "«طلبك جاهز 📦»"],
  ];
  return (
    <Card title="🤔 الأتمتة ولا القالب؟">
      <div className="overflow-hidden rounded-xl border border-[var(--border)] text-xs">
        <div className="surface-2 grid grid-cols-[72px_1fr_1fr] font-bold">
          <div className="p-2" />
          <div className="p-2">الأتمتة</div>
          <div className="p-2">القالب</div>
        </div>
        {rows.map(([k, a, b]) => (
          <div key={k} className="grid grid-cols-[72px_1fr_1fr] border-t border-[var(--border)]">
            <div className="muted p-2 font-semibold">{k}</div>
            <div className="p-2">{a}</div>
            <div className="p-2">{b}</div>
          </div>
        ))}
      </div>
      <p className="muted mt-3 text-xs leading-relaxed">باختصار: الأتمتة ترد على اللي يكلمك، والقالب لما تبغى أنت تكلم العميل أول — واتساب ما يسمح تبدأ رسالة إلا بقالب معتمد.</p>
      <Link to="/campaigns" className="btn btn-ghost mt-3 w-full min-h-9 text-sm">الردود التلقائية ←</Link>
    </Card>
  );
}

/** WhatsApp message templates on the customer's own WhatsApp Business account: list, create, test send, delete. */
export function WaTemplatesPage() {
  const wa = useAsync(() => api<any>("/api/whatsapp"), [], undefined, "/api/whatsapp");
  const connected = !!wa.data?.account;
  const list = useAsync(() => (connected ? api<{ templates: Tpl[] }>("/api/whatsapp/templates") : Promise.resolve(null)), [connected], undefined, connected ? "/api/whatsapp/templates" : undefined);
  const [edit, setEdit] = useState<{ name: string; category: "MARKETING" | "UTILITY"; header: string; body: string; footer: string; examples: string[] } | null>(null);
  const [send, setSend] = useState<{ t: Tpl; to: string; params: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <PageHeader
      title="قوالب واتساب"
      subtitle="الرسائل اللي تبدأها أنت (عروض، تحديث طلب) تحتاج قالب معتمد من Meta. اكتبه هنا، وتراجعه Meta عادةً خلال دقائق."
      actions={connected ? <button className="btn btn-primary" onClick={() => setEdit({ name: "", category: "UTILITY", header: "", body: "", footer: "", examples: [] })}>+ قالب جديد</button> : undefined}
    />
  );
  if (!wa.data) return <Spinner />;
  const editVars = edit ? vars(edit.body) : [];
  const nameOk = edit ? /^[a-z0-9_]{1,512}$/.test(edit.name) : false;

  return (
    <div className="space-y-4">
      {header}
      <TemplateTabs active="whatsapp" showWa />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1fr_320px]">
      <div className="min-w-0">
      {(wa.loading && !wa.data) || (connected && !list.data && !list.error) ? (
        <Spinner />
      ) : !connected ? (
        <Alert tone="warn">اربط رقم واتساب أول من <Link to="/connection" className="font-semibold underline">الربط</Link>.</Alert>
      ) : list.loading && !list.data ? (
        <Spinner />
      ) : list.error ? (
        <Alert tone="bad">{list.error}</Alert>
      ) : !list.data?.templates.length ? (
        <Card><p className="muted py-6 text-center text-sm">ما عندك قوالب بعد. اضغط «+ قالب جديد».</p></Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {list.data.templates.map((t) => {
            const [label, cls] = STATUS[t.status] ?? [t.status, "surface-2 muted"];
            return (
              <Card key={t.id} title={<span dir="ltr" className="font-mono text-sm">{t.name}</span>} action={<span className={`chip ${cls}`}>{label}</span>}>
                <div className="space-y-3">
                  <div className="muted text-xs">{CATEGORY[t.category] ?? t.category} · {t.language === "ar" ? "عربي" : t.language}</div>
                  <Bubble header={t.header} body={t.body} footer={t.footer} />
                  {t.rejected_reason && <Alert tone="bad">سبب الرفض: {t.rejected_reason}</Alert>}
                  <div className="flex flex-wrap gap-2">
                    <button className="btn btn-ghost min-h-9 text-sm" disabled={t.status !== "APPROVED"} title={t.status !== "APPROVED" ? "بعد اعتماد Meta" : ""} onClick={() => setSend({ t, to: lastTo(), params: vars(t.body).map((_, i) => t.examples?.[i] ?? WA_STARTERS.find((x) => x.name === t.name)?.examples[i] ?? "") })}>إرسال تجربة</button>
                    <button
                      className="btn btn-danger min-h-9 text-sm"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          if (!(await askConfirm({ title: `حذف القالب ${t.name}؟`, message: "يُحذف من حساب واتساب للأعمال، وما تقدر تستخدم نفس الاسم 30 يوم.", confirmLabel: "احذف", danger: true }))) return;
                          await api(`/api/whatsapp/templates/${encodeURIComponent(t.name)}`, { method: "DELETE" });
                          toast("تم الحذف");
                          list.reload();
                        })
                      }
                    >
                      حذف
                    </button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      </div>
      <DiffBox />
      </div>

      <Modal open={!!edit} onClose={() => setEdit(null)} title="قالب واتساب جديد">
        {edit && (
          <div className="space-y-3">
            <div>
              <div className="mb-1.5 text-sm font-semibold">ابدأ من قالب جاهز <span className="muted text-xs font-normal">— وعدّل عليه براحتك</span></div>
              {(["UTILITY", "MARKETING"] as const).map((k) => (
                <div key={k} className="mb-2">
                  <div className="muted mb-1 text-xs">{CATEGORY[k]}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {WA_STARTERS.filter((t) => t.category === k).map((t) => (
                      <button key={t.key} type="button" aria-pressed={edit.name === t.name} className={`chip ${edit.name === t.name ? "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200" : "surface-2 hover:bg-violet-100 dark:hover:bg-violet-900/40"}`} onClick={() => setEdit({ name: t.name, category: t.category, header: t.header, body: t.body, footer: t.footer, examples: [...t.examples] })}>{t.title}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <Field label="اسم القالب" hint="بالإنجليزي الصغير وأرقام و _ — مثل order_ready" error={edit.name && !nameOk ? "حروف إنجليزية صغيرة وأرقام و _ فقط" : undefined}>
              <input className="input font-mono" dir="ltr" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value.toLowerCase().replace(/\s+/g, "_") })} placeholder="order_ready" />
            </Field>
            <Field label="النوع">
              <div className="grid grid-cols-2 gap-2">
                {(["UTILITY", "MARKETING"] as const).map((k) => (
                  <button key={k} type="button" className={`rounded-xl border p-2.5 text-sm ${edit.category === k ? "border-violet-500 bg-violet-50 font-semibold dark:bg-violet-950/40" : "border-[var(--border)]"}`} onClick={() => setEdit({ ...edit, category: k })}>
                    {CATEGORY[k]}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="العنوان (اختياري)" hint="بدون إيموجي — Meta ما تقبلها في العنوان"><input className="input" maxLength={60} value={edit.header} onChange={(e) => setEdit({ ...edit, header: e.target.value })} /></Field>
            <Field label="نص الرسالة" hint="للمتغيرات اكتب {{1}} ثم {{2}} — مثل: هلا {{1}}، طلبك جاهز">
              <textarea className="input min-h-28" maxLength={1024} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            </Field>
            {editVars.map((v, i) => (
              <Field key={v} label={`مثال للمتغير {{${v}}}`} hint="Meta تطلب مثال لكل متغير">
                <input className="input" value={edit.examples[i] ?? ""} onChange={(e) => { const ex = [...edit.examples]; ex[i] = e.target.value; setEdit({ ...edit, examples: ex }); }} />
              </Field>
            ))}
            <Field label="التذييل (اختياري)"><input className="input" maxLength={60} value={edit.footer} onChange={(e) => setEdit({ ...edit, footer: e.target.value })} /></Field>
            <div className="surface-2 rounded-2xl p-3">
              <div className="muted mb-2 text-xs">المعاينة</div>
              <div className="max-w-[85%]"><Bubble header={edit.header} body={fill(edit.body, edit.examples)} footer={edit.footer} /></div>
            </div>
            {edit.body.trim() && templateProblem(edit) && <Alert tone="warn">{templateProblem(edit)}</Alert>}
            <button
              className="btn btn-primary w-full"
              disabled={busy || !nameOk || !edit.body.trim() || !!templateProblem(edit)}
              onClick={() =>
                run(async () => {
                  await api("/api/whatsapp/templates", { body: { name: edit.name, category: edit.category, language: "ar", header: edit.header || null, body: edit.body, footer: edit.footer || null, examples: edit.examples.slice(0, editVars.length) } });
                  toast("أُرسل القالب لمراجعة Meta");
                  setEdit(null);
                  list.reload();
                })
              }
            >
              أرسله للمراجعة
            </button>
          </div>
        )}
      </Modal>

      <Modal open={!!send} onClose={() => setSend(null)} title="إرسال تجربة">
        {send && (
          <div className="space-y-3">
            <Field label="رقم الجوال" hint="بالصيغة الدولية بدون + — مثل 9665xxxxxxxx. رقم Meta التجريبي يرسل فقط للأرقام المضافة عندك في Meta.">
              <input className="input" dir="ltr" inputMode="tel" value={send.to} onChange={(e) => setSend({ ...send, to: e.target.value.replace(/[^\d+]/g, "") })} />
            </Field>
            {send.params.map((p, i) => (
              <Field key={i} label={`قيمة {{${i + 1}}}`}>
                <input className="input" value={p} onChange={(e) => { const ps = [...send.params]; ps[i] = e.target.value; setSend({ ...send, params: ps }); }} />
              </Field>
            ))}
            <div className="max-w-[85%]"><Bubble header={send.t.header} body={fill(send.t.body, send.params)} footer={send.t.footer} /></div>
            <button
              className="btn btn-primary w-full !bg-[#25D366] !bg-none"
              disabled={busy || send.to.length < 8 || send.params.some((p) => !p.trim())}
              onClick={() =>
                run(async () => {
                  await api("/api/whatsapp/templates/send", { body: { name: send.t.name, language: send.t.language, to: send.to, params: send.params } });
                  try {
                    localStorage.setItem("wa_test_to", send.to);
                  } catch {
                    /* private mode: nothing kept */
                  }
                  toast("تم الإرسال ✓");
                  setSend(null);
                })
              }
            >
              أرسل
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
