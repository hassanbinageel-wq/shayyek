import { useRef, useState } from "react";
import { askConfirm } from "../components/Confirm";
import { api } from "../api";
import { TemplateText, VariableChips } from "../components/Variables";
import { Alert, Card, Field, Modal, PageHeader, Spinner, toast, useAsync } from "../components/ui";
import { hasPlatform, me } from "../lib/me";
import { TemplateTabs } from "./WaTemplates";

const KINDS: Record<string, string> = {
  public: "رد عام",
  opening: "تمهيدي",
  follow_request: "طلب متابعة",
  reminder: "تذكير",
  final: "محتوى نهائي",
  error: "خطأ/تعذر التحقق",
  mention: "شكر المنشن",
};

export function TemplatesPage() {
  const { data, loading, error, reload } = useAsync(() => api<any[]>("/api/templates"), [], undefined, "/api/templates");
  const [edit, setEdit] = useState<any | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // At the cursor (or in place of the selected words), then the cursor goes after it.
  const insert = (code: string) => {
    const el = bodyRef.current;
    const body = String(edit?.body ?? "");
    const from = el?.selectionStart ?? body.length;
    const to = el?.selectionEnd ?? from;
    setEdit({ ...edit, body: body.slice(0, from) + code + body.slice(to) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + code.length, from + code.length);
    });
  };
  // The shell already knows whether a number is connected; on a fresh open of this page, it is asked with the list and both show together.
  const wa = useAsync(() => api<any>("/api/account").then((r) => !!r.whatsapp).catch(() => false), [], hasPlatform("whatsapp") ? me.wa : false);
  const first = (loading && !data) || wa.data === undefined;

  const save = async () => {
    try {
      const body = { kind: edit.kind, name: edit.name, body: edit.body };
      if (edit.id) await api(`/api/templates/${edit.id}`, { method: "PUT", body });
      else await api("/api/templates", { body });
      toast("تم الحفظ");
      setEdit(null);
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="القوالب" subtitle="نصوص جاهزة تُدرج في الأتمتة. تُرسل كنص عادي فقط." actions={<button className="btn btn-primary" onClick={() => setEdit({ kind: "public", name: "", body: "" })}>+ قالب جديد</button>} />
      <TemplateTabs active="texts" showWa={!!wa.data} />
      {!first && <Card>
        <h2 className="text-[15.5px] font-bold">كلمات تتبدّل لحالها</h2>
        <p className="muted mb-3 text-sm">اضغط وحدة، ويفتح لك قالب جديد فيها.</p>
        <VariableChips onPick={(code) => setEdit({ kind: code.includes("content_url") ? "final" : "public", name: "", body: code })} />
      </Card>}
      {first ? <Spinner /> : error ? <Alert tone="bad">{error}</Alert> : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {data!.map((t) => (
            <Card key={t.id} title={t.name} action={<span className="surface-2 rounded-full px-2 py-0.5 text-xs">{KINDS[t.kind] ?? t.kind}</span>}>
              <p className="whitespace-pre-wrap text-sm leading-loose"><TemplateText text={t.body} /></p>
              <div className="mt-3 flex gap-2">
                <button className="btn btn-ghost" onClick={() => setEdit(t)}>تعديل</button>
                <button className="btn text-red-700 hover:bg-red-500/10 dark:text-red-400" onClick={async () => { if (await askConfirm({ title: "حذف القالب؟", message: `«${t.name ?? ""}» ينحذف نهائيًا.`, confirmLabel: "حذف القالب", danger: true })) { await api(`/api/templates/${t.id}`, { method: "DELETE" }); reload(); } }}>حذف</button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "تعديل قالب" : "قالب جديد"}>
        {edit && (
          <div className="space-y-3">
            <Field label="النوع">
              <select className="input" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}>
                {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="الاسم"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="النص"><textarea ref={bodyRef} className="input" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></Field>
            <div>
              <p className="muted mb-2 text-sm">كلمات تتبدّل لحالها. اضغط وتنضاف للنص:</p>
              <VariableChips onPick={insert} />
            </div>
            {/\{\{/.test(edit.body) && <p className="surface-2 whitespace-pre-wrap rounded-xl p-3 text-sm leading-loose"><b className="muted mb-1 block text-xs">شكلها</b><TemplateText text={edit.body} /></p>}
            <button className="btn btn-primary w-full" onClick={save}>حفظ</button>
          </div>
        )}
      </Modal>
    </div>
  );
}
