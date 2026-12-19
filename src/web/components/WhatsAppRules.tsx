import { useState } from "react";
import { api } from "../api";
import { BrandTile, WhatsAppLogo } from "./BrandLogos";
import { askConfirm } from "./Confirm";
import { Icon } from "./Icon";
import { Field, Modal, Toggle, toast } from "./ui";

export type WaRule = {
  id: number;
  kind: "message" | "welcome";
  name: string;
  status: "active" | "paused";
  match_all: boolean;
  keywords: string[];
  reply_text: string;
  reply_url: string | null;
  buttons: Array<{ title: string; reply: string }>;
  sent: number;
};
export type WaRulesData = { rules: WaRule[]; replies: any[]; max: number };
const KIND: Record<string, string> = { message: "رد حسب الكلمة", welcome: "رسالة ترحيب" };

/** A WhatsApp automation card, in the same grid as the Instagram and Facebook ones. */
export function WaCard({ r, phone, compact, size, onEdit, onChanged }: { r: WaRule; phone: boolean; compact: boolean; size: number; onEdit: () => void; onChanged: () => void }) {
  const toggle = async () => {
    try {
      await api(`/api/whatsapp/rules/${r.id}/status`, { body: { status: r.status === "active" ? "paused" : "active" } });
      toast(r.status === "active" ? "تم الإيقاف" : "تم التشغيل");
      onChanged();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const remove = async () => {
    if (!(await askConfirm({ title: `حذف «${r.name}»؟`, message: "ما يمكن التراجع.", confirmLabel: "حذف", danger: true }))) return;
    try {
      await api(`/api/whatsapp/rules/${r.id}`, { method: "DELETE" });
      toast("تم الحذف");
      onChanged();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  return (
    <div className="card group relative flex flex-col overflow-hidden transition hover:-translate-y-0.5 hover:shadow-xl">
      <div className="relative flex w-full items-center justify-center overflow-hidden bg-gradient-to-br from-[#25D366] to-[#128C7E]" style={{ height: phone ? 92 : Math.round(size * 0.45) }}>
        <span className={`rounded-2xl bg-white/95 p-2 ${r.status !== "active" ? "opacity-60" : ""}`}><WhatsAppLogo size={phone ? 30 : 40} /></span>
        <span className={`chip absolute ${phone ? "right-2 top-2" : "right-3 top-3"} ${r.status === "active" ? "bg-white/95 text-emerald-700" : "bg-white/80 text-slate-600"}`}>{r.status === "active" ? "● نشطة" : "متوقفة"}</span>
        {!compact && r.buttons.length > 0 && <span className="chip absolute bottom-3 right-3 bg-black/30 text-white">{r.buttons.length} أزرار</span>}
      </div>
      <div className={`flex flex-1 flex-col ${phone ? "p-2.5" : compact ? "p-3" : "p-4"}`}>
        <button type="button" onClick={onEdit} className={`font-display truncate text-right font-extrabold after:absolute after:inset-0 after:content-[''] ${phone ? "text-[13px]" : "text-[15px]"}`}>{r.name}</button>
        <span className="muted text-[11px] sm:text-xs">واتساب · {KIND[r.kind]}{r.kind === "message" && !compact ? ` · ${r.match_all ? "كل رسالة" : r.keywords.slice(0, 3).join("، ")}` : ""}</span>
        <div className={`grid grid-cols-2 ${phone ? "mt-2 gap-1 text-[10px]" : "mt-3 gap-2 text-xs"}`}>
          <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{r.sent}</b><span className="muted">ردّ أُرسل</span></div>
          <div><b className={`font-display block ${phone ? "text-sm" : "text-base"}`}>{r.buttons.length}</b><span className="muted">أزرار</span></div>
        </div>
        <div className={`relative z-10 flex gap-1.5 ${phone ? "mt-2" : "mt-3 gap-2"}`}>
          <button className="btn btn-ghost min-h-9 flex-1 text-xs" onClick={onEdit}>{compact ? "✏️" : "تعديل"}</button>
          <button className="btn btn-ghost min-h-9 px-2.5 text-xs" onClick={toggle} aria-label={r.status === "active" ? "إيقاف" : "تشغيل"}>{r.status === "active" ? "إيقاف" : "تشغيل"}</button>
          <button className="btn btn-ghost min-h-9 px-2.5 text-xs text-red-600" onClick={remove} aria-label={`حذف ${r.name}`}>🗑️</button>
        </div>
      </div>
    </div>
  );
}

/** Create or edit a WhatsApp automation: welcome or keyword reply, an optional link and up to 3 reply buttons. */
export function WaRuleEditor({ rule, hasWelcome, onClose, onSaved }: { rule: WaRule | null; hasWelcome: boolean; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(() => ({
    name: rule?.name ?? "",
    kind: rule?.kind ?? ("message" as WaRule["kind"]),
    status: rule?.status ?? ("active" as WaRule["status"]),
    match_all: rule?.match_all ?? false,
    keywords: (rule?.keywords ?? []).join("، "),
    reply_text: rule?.reply_text ?? "",
    reply_url: rule?.reply_url ?? "",
    buttons: rule?.buttons ?? [],
  }));
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const kw = f.keywords.split(/[,،\n]/).map((k) => k.trim()).filter(Boolean);
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: f.name.trim(), kind: f.kind, status: f.status, match_all: f.kind === "message" && f.match_all, keywords: f.kind === "message" ? kw : [], reply_text: f.reply_text.trim(), reply_url: f.reply_url.trim() || null, buttons: f.buttons.map((b) => ({ title: b.title.trim(), reply: b.reply.trim() })).filter((b) => b.title && b.reply) };
      if (rule) await api(`/api/whatsapp/rules/${rule.id}`, { method: "PUT", body });
      else await api("/api/whatsapp/rules", { body });
      toast(rule ? "تم الحفظ" : "تم إنشاء الأتمتة");
      onSaved();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const welcomeTaken = hasWelcome && rule?.kind !== "welcome";
  return (
    <Modal open onClose={() => !busy && onClose()} title={rule ? "تعديل أتمتة واتساب" : "أتمتة واتساب جديدة"}>
      <div className="space-y-4">
        <div className="flex items-center gap-3"><BrandTile brand="whatsapp" size={40} /><p className="muted text-xs leading-relaxed">يرد شيّك على من يراسل رقمك في واتساب. الرد مسموح خلال 24 ساعة من آخر رسالة للشخص (شرط Meta).</p></div>
        <Field label="اسم الأتمتة"><input className="input" value={f.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="مثلًا: السعر" /></Field>
        <div className="seg grid grid-cols-2" role="group" aria-label="نوع الأتمتة">
          <button type="button" aria-pressed={f.kind === "message"} className={f.kind === "message" ? "on" : ""} onClick={() => set({ kind: "message" })}>رد حسب الكلمة</button>
          <button type="button" aria-pressed={f.kind === "welcome"} disabled={welcomeTaken} title={welcomeTaken ? "عندك رسالة ترحيب — عدّلها" : undefined} className={f.kind === "welcome" ? "on" : ""} onClick={() => set({ kind: "welcome" })}>رسالة ترحيب</button>
        </div>
        {f.kind === "message" ? (
          <>
            <Toggle checked={f.match_all} onChange={(v) => set({ match_all: v })} label="الرد على كل رسالة (بدون كلمات)" />
            {!f.match_all && (
              <Field label="الكلمات" hint="افصل بينها بفاصلة. يرد إذا الرسالة فيها أي كلمة منها.">
                <input className="input" value={f.keywords} onChange={(e) => set({ keywords: e.target.value })} placeholder="السعر، بكم، التوصيل" />
              </Field>
            )}
          </>
        ) : <p className="muted text-xs">تنرسل مرة وحدة لكل شخص، أول ما يراسلك.</p>}
        <Field label="الرد"><textarea className="input min-h-24" maxLength={1000} value={f.reply_text} onChange={(e) => set({ reply_text: e.target.value })} placeholder="أهلًا بك! كيف نقدر نساعدك؟" /></Field>
        <Field label="رابط (اختياري)"><input className="input" dir="ltr" value={f.reply_url} onChange={(e) => set({ reply_url: e.target.value })} placeholder="https://" /></Field>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><b className="text-sm">أزرار رد سريع (حتى 3)</b>{f.buttons.length < 3 && <button type="button" className="btn btn-ghost min-h-9 text-xs" onClick={() => set({ buttons: [...f.buttons, { title: "", reply: "" }] })}><Icon name="plus" size={14} />زر</button>}</div>
          {f.buttons.map((b, i) => (
            <div key={i} className="surface-2 space-y-2 rounded-xl p-2.5">
              <div className="flex gap-2">
                <input className="input flex-1" maxLength={20} value={b.title} placeholder="اسم الزر (20 حرف)" onChange={(e) => set({ buttons: f.buttons.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                <button type="button" className="btn btn-ghost px-2.5 text-red-600" aria-label="حذف الزر" onClick={() => set({ buttons: f.buttons.filter((_, j) => j !== i) })}>🗑️</button>
              </div>
              <textarea className="input min-h-16" maxLength={1000} value={b.reply} placeholder="الرد لما يضغط الزر" onChange={(e) => set({ buttons: f.buttons.map((x, j) => (j === i ? { ...x, reply: e.target.value } : x)) })} />
            </div>
          ))}
        </div>
        <div className="rounded-2xl bg-[#e5ddd5] p-3 dark:bg-[#0b141a]" aria-label="معاينة">
          <div className="max-w-[85%] rounded-xl rounded-tr-sm bg-white p-2.5 text-sm shadow-sm dark:bg-[#202c33]">
            <p className="whitespace-pre-wrap">{f.reply_text || "…"}</p>
            {f.reply_url && <p className="text-[#027eb5]" dir="ltr">{f.reply_url}</p>}
          </div>
          {f.buttons.filter((b) => b.title).map((b, i) => <div key={i} className="mt-1 max-w-[85%] rounded-xl bg-white py-2 text-center text-sm font-semibold text-[#027eb5] shadow-sm dark:bg-[#202c33]">{b.title}</div>)}
        </div>
        <Toggle checked={f.status === "active"} onChange={(v) => set({ status: v ? "active" : "paused" })} label="مفعّلة" />
        <button className="btn btn-primary w-full !bg-[#25D366] !bg-none" disabled={busy || !f.name.trim() || !f.reply_text.trim() || (f.kind === "message" && !f.match_all && !kw.length)} onClick={save}>{busy ? "…" : "حفظ"}</button>
      </div>
    </Modal>
  );
}
