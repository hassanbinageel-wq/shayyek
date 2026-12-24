import { useState } from "react";
import { api } from "../api";
import { askConfirm } from "../components/Confirm";
import { Alert, Card, Field, Modal, PageHeader, Spinner, Toggle, toast, useAsync } from "../components/ui";
import { DrawsTabs } from "./CardDesigns";

/**
 * «عجلة الحظ»: an Instagram automation can send each person a link to a prize wheel instead of its content link.
 * The account holder sets the prizes (a store discount code each, or «حظ أوفر») and their chances; the server draws.
 */
type Prize = { label: string; code: string; weight: number; color: string; lose?: boolean };
type Form = { enabled: boolean; title: string; message: string; shop_url: string; prizes: Prize[] };
const COLORS = ["#7c3aed", "#f97316", "#c026d3", "#64748b", "#2563eb", "#16a34a", "#e11d48", "#0891b2"];
const STARTER: Prize[] = [
  { label: "خصم 10%", code: "", weight: 40, color: COLORS[0] },
  { label: "شحن مجاني", code: "", weight: 25, color: COLORS[1] },
  { label: "خصم 15%", code: "", weight: 15, color: COLORS[2] },
  { label: "حظ أوفر", code: "", weight: 20, color: COLORS[3], lose: true },
];

/** A small preview of the wheel (same drawing as the page the person opens). */
function WheelPreview({ prizes, size = 180 }: { prizes: Prize[]; size?: number }) {
  const n = Math.max(prizes.length, 1);
  const seg = (2 * Math.PI) / n;
  return (
    <div className="relative mx-auto" style={{ width: size, height: size }}>
      <div className="absolute left-1/2 top-[-4px] z-10 h-0 w-0 -translate-x-1/2 border-x-[10px] border-t-[18px] border-x-transparent border-t-[var(--text)]" />
      <svg viewBox="-102 -102 204 204" width={size} height={size} aria-hidden>
        {prizes.map((p, i) => {
          const a0 = i * seg - Math.PI / 2;
          const a1 = a0 + seg;
          const am = a0 + seg / 2;
          const x = 62 * Math.cos(am);
          const y = 62 * Math.sin(am);
          let deg = ((am * 180) / Math.PI + 90 + 360) % 360;
          if (deg > 90 && deg < 270) deg += 180;
          return (
            <g key={i}>
              <path d={`M0 0 L${100 * Math.cos(a0)} ${100 * Math.sin(a0)} A100 100 0 ${seg > Math.PI ? 1 : 0} 1 ${100 * Math.cos(a1)} ${100 * Math.sin(a1)} Z`} fill={p.color} stroke="#fff" strokeWidth="2" />
              <text x={x} y={y} fill="#fff" fontSize={p.label.length > 10 ? 8.5 : 10.5} fontWeight={800} textAnchor="middle" dominantBaseline="middle" transform={`rotate(${deg} ${x} ${y})`}>{p.label}</text>
            </g>
          );
        })}
      </svg>
      <div className="absolute inset-0 m-auto grid h-[17%] w-[17%] place-items-center rounded-full bg-white text-[10px] font-extrabold text-violet-700 shadow">شيّك</div>
    </div>
  );
}

function WheelEditor({ campaigns, cid: initial, onClose, onSaved }: { campaigns: Array<{ id: number; name: string; status: string }>; cid: number | null; onClose: () => void; onSaved: () => void }) {
  const [cid, setCid] = useState<number | "">(initial ?? "");
  const { data } = useAsync(() => (cid ? api<{ wheel: any }>(`/api/wheels/campaign/${cid}`) : Promise.resolve({ wheel: null })), [cid]);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const loadedFor = data ? cid : null;
  const f: Form | null =
    form ??
    (data && loadedFor === cid
      ? { enabled: data.wheel ? !!data.wheel.enabled : true, title: data.wheel?.title ?? "", message: data.wheel?.message ?? "", shop_url: data.wheel?.shop_url ?? "", prizes: (data.wheel?.prizes as Prize[] | undefined) ?? STARTER }
      : null);
  const set = (p: Partial<Form>) => setForm({ ...(f as Form), ...p });
  const setPrize = (i: number, p: Partial<Prize>) => set({ prizes: f!.prizes.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const total = f ? f.prizes.reduce((a, p) => a + (Number(p.weight) || 0), 0) : 0;
  const save = async () => {
    if (!f || !cid) return;
    setBusy(true);
    try {
      await api(`/api/wheels/campaign/${cid}`, { method: "PUT", body: { ...f, title: f.title || null, message: f.message || null, shop_url: f.shop_url || null, prizes: f.prizes.map((p) => ({ ...p, weight: Number(p.weight) || 0 })) } });
      toast(f.enabled ? "تم الحفظ — الأتمتة ترسل رابط العجلة بدل رابط المحتوى" : "تم الحفظ — العجلة متوقفة");
      onSaved();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title="🎡 عجلة الحظ" center>
      <div className="max-h-[72vh] space-y-3 overflow-y-auto pe-1">
        <Field label="الأتمتة" hint="لما يكمل الشخص خطوات الأتمتة، يوصله رابط العجلة بدل رابط المحتوى.">
          <select className="input" value={cid} disabled={initial !== null} onChange={(e) => { setForm(null); setCid(e.target.value ? Number(e.target.value) : ""); }}>
            <option value="">— اختر أتمتة إنستقرام —</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}{c.status !== "active" ? " (متوقفة)" : ""}</option>)}
          </select>
        </Field>
        {!cid ? null : !f ? <Spinner /> : (
          <>
            <Toggle checked={f.enabled} onChange={(v) => set({ enabled: v })} label="تشغيل العجلة" description="إذا أوقفتها، ترجع الأتمتة ترسل رابط المحتوى العادي." />
            <WheelPreview prizes={f.prizes.map((p) => ({ ...p, label: p.label || "—" }))} size={170} />
            <div className="space-y-2">
              <div className="text-sm font-bold">الجوائز</div>
              {f.prizes.map((p, i) => (
                <div key={i} className="space-y-1.5 rounded-xl border border-[var(--border)] p-2">
                  <div className="flex items-center gap-1.5">
                    <input type="color" aria-label="اللون" className="h-9 w-9 shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-0.5" value={p.color} onChange={(e) => setPrize(i, { color: e.target.value })} />
                    <input className="input !min-h-9 flex-1 !py-1 text-sm" placeholder="اسم الجائزة (مثل: خصم 10%)" maxLength={24} value={p.label} onChange={(e) => setPrize(i, { label: e.target.value })} />
                    <label className="flex shrink-0 cursor-pointer items-center gap-1 text-xs" title="بدون جائزة"><input type="checkbox" checked={p.lose ?? (!p.code && /حظ/.test(p.label))} onChange={(e) => setPrize(i, { lose: e.target.checked, code: e.target.checked ? "" : p.code })} />🍀 حظ أوفر</label>
                    <button className="btn btn-ghost !min-h-9 shrink-0 px-2.5 text-red-600" disabled={f.prizes.length <= 2} aria-label="حذف الجائزة" onClick={() => set({ prizes: f.prizes.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {p.lose ?? (!p.code && /حظ/.test(p.label)) ? (
                      <span className="muted flex-1 text-xs">🍀 بدون جائزة — يطلع له «حظ أوفر المرة الجاية»</span>
                    ) : (
                      <input className="input !min-h-9 flex-1 !py-1 text-sm" dir="ltr" placeholder="كود الخصم من متجرك (مطلوب)" maxLength={40} value={p.code} onChange={(e) => setPrize(i, { code: e.target.value.replace(/\s/g, "").toUpperCase() })} />
                    )}
                    <label className="flex shrink-0 items-center gap-1 text-xs"><span className="muted">النسبة</span><input className="input !min-h-9 !w-20 !py-1 text-center text-sm" type="number" min={0} max={100} aria-label="النسبة" value={p.weight} onChange={(e) => setPrize(i, { weight: Number(e.target.value) })} /><span className="muted">%</span></label>
                  </div>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <button className="btn btn-ghost !min-h-8 px-3 text-xs" disabled={f.prizes.length >= 8} onClick={() => set({ prizes: [...f.prizes, { label: "", code: "", weight: 0, color: COLORS[f.prizes.length % COLORS.length] }] })}>+ جائزة</button>
                <span className={total === 100 ? "text-emerald-600" : "text-amber-600"}>مجموع النسب: {total}%{total !== 100 ? " — النظام يوزّعها بنفس النسبة بينها" : " ✅"}</span>
              </div>
            </div>
            <Alert tone="info">أنشئ أكواد الخصم في سلة أول (التسويق ← كوبونات)، واكتبها هنا بنفس الشكل. الكود يطلع للفائز في الصفحة، ويوصله في الخاص إذا راسلك خلال 24 ساعة.</Alert>
            <Field label="رسالة الخاص" hint="تنرسل مع زر «🎡 لف العجلة»."><textarea className="input min-h-20" maxLength={600} placeholder="هلا والله 👋 شكرًا على تعليقك! عندك لفة مجانية على عجلة الحظ 🎡" value={f.message} onChange={(e) => set({ message: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="عنوان صفحة العجلة"><input className="input" maxLength={60} placeholder="لف وجرّب حظك!" value={f.title} onChange={(e) => set({ title: e.target.value })} /></Field>
              <Field label="رابط المتجر (زر «تسوّق الحين»)"><input className="input" dir="ltr" placeholder="https://" value={f.shop_url} onChange={(e) => set({ shop_url: e.target.value.trim() })} /></Field>
            </div>
          </>
        )}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={onClose}>إلغاء</button>
        <button className="btn btn-primary" disabled={busy || !cid || !f || f.prizes.length < 2 || f.prizes.some((p) => !p.label.trim()) || total <= 0} onClick={save}>{busy ? "…" : "حفظ"}</button>
      </div>
    </Modal>
  );
}

export function WheelsPage() {
  const { data, reload } = useAsync(() => api<{ allowed: boolean; wheels: any[]; campaigns: Array<{ id: number; name: string; status: string; type: string }> }>("/api/wheels"), []);
  const [edit, setEdit] = useState<number | null | "new">(null);
  if (!data) return <Spinner />;
  const used = new Set(data.wheels.map((w) => w.campaign_id));
  const free = data.campaigns.filter((c) => !used.has(c.id));
  const remove = async (w: any) => {
    if (!(await askConfirm({ title: `حذف عجلة «${w.campaign_name}»؟`, message: "ترجع الأتمتة ترسل رابط المحتوى العادي، وتنحذف نتائج اللفّات.", confirmLabel: "حذف العجلة", danger: true }))) return;
    try {
      await api(`/api/wheels/campaign/${w.campaign_id}`, { method: "DELETE" });
      toast("تم الحذف");
      reload();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  return (
    <div className="space-y-5">
      <PageHeader
        title="🎡 عجلة الحظ"
        subtitle="يعلّق الشخص، يوصله في الخاص رابط عجلة، يلف مرة وحدة ويربح كود خصم من متجرك. الفائز يُحسب على الخادم بشكل عادل."
        actions={<><DrawsTabs active="wheel" /><button className="btn btn-primary" disabled={!data.allowed || !free.length} onClick={() => setEdit("new")}>+ عجلة جديدة</button></>}
      />
      {!data.allowed && <Alert tone="warn">باقتك الحالية ما تشمل عجلة الحظ. رقِّ باقتك من «اشتراكي».</Alert>}
      <p className="muted text-xs">💡 رابط العجلة ينرسل بدل رسالة الأتمتة الأخيرة. لو طفّيت العجلة، ترجع الأتمتة ترسل رسالتها الأصلية على طول.</p>
      {edit !== null && <WheelEditor campaigns={edit === "new" ? free : data.campaigns} cid={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {!data.wheels.length ? (
        <Card>
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <WheelPreview prizes={STARTER} size={150} />
            <b className="font-display text-lg">ما عندك عجلة بعد؟</b>
            <p className="muted max-w-md text-sm">اختر أتمتة إنستقرام، وحدد الجوائز وأكوادها ونسبها. لما يكمل الشخص خطوات الأتمتة، يوصله رابط العجلة بدل رابط المحتوى.</p>
            <button className="btn btn-primary" disabled={!data.allowed || !free.length} onClick={() => setEdit("new")}>+ عجلة جديدة</button>
          </div>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.wheels.map((w) => {
            const prizes: Prize[] = JSON.parse(w.prizes || "[]");
            return (
              <Card key={w.id} title={<span className="flex items-center gap-2">{w.campaign_name}<span className={`chip !py-0 text-[11px] ${w.enabled ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "surface-2 muted"}`}>{w.enabled ? "شغّالة" : "متوقفة"}</span></span>} action={<div className="flex gap-1"><button className="btn btn-ghost min-h-9 text-xs" onClick={() => setEdit(w.campaign_id)}>تعديل</button><button className="btn btn-ghost min-h-9 px-2 text-xs text-red-600" aria-label="حذف" onClick={() => remove(w)}>🗑️</button></div>}>
                <div className="flex items-center gap-4">
                  <WheelPreview prizes={prizes} size={120} />
                  <div className="grid flex-1 grid-cols-2 gap-2 text-center">
                    {[["وصلهم الرابط", w.sent], ["فتحوا العجلة", w.opened], ["لفّوا", w.spun], ["ربحوا", w.won]].map(([l, v]) => (
                      <div key={l as string} className="surface-2 rounded-xl p-2"><div className="font-display text-lg font-extrabold tabular-nums">{v as number}</div><div className="muted text-[11px]">{l}</div></div>
                    ))}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
