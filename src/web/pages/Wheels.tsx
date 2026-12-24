import { useState } from "react";
import { api } from "../api";
import { askConfirm } from "../components/Confirm";
import { Alert, Card, Field, Modal, PageHeader, Spinner, Toggle, toast, useAsync } from "../components/ui";
import { DateTimeField } from "../components/DateTimeField";
import { labelAngle, labelLines, labelSize } from "../../shared/wheelLabel";
import { DrawsTabs } from "./CardDesigns";
import { isNative, openExternal } from "../platform";

/**
 * «عجلة الحظ»: an Instagram automation can send each person a link to a prize wheel instead of its content link.
 * The account holder sets the prizes (a store discount code each, or «حظ أوفر») and their chances; the server draws.
 */
type Prize = { id?: string; label: string; code: string; weight: number; color: string; lose?: boolean; max?: number | null; unique?: boolean; new_codes?: string };
type Form = { enabled: boolean; title: string; message: string; shop_url: string; ends_at: string; link_hours: string; code_valid_until: string; prizes: Prize[] };
type Usage = Record<string, { won: number; codes: number; free: number }>;
/** ms ↔ the value of an <input type="datetime-local"> (local time). */
const toLocal = (ms: number | null | undefined) => {
  if (!ms) return "";
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
};
const fromLocal = (v: string) => (v ? new Date(v).getTime() : null);
const splitCodes = (t: string) => [...new Set(t.split(/[\s,،;]+/).filter(Boolean))];
const fmtDate = (ms: number) => new Date(ms).toLocaleString("ar-SA-u-nu-latn", { dateStyle: "medium", timeStyle: "short" });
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
          // Along the radius (see shared/wheelLabel): a long name gets the slice's whole length.
          const x = 59 * Math.cos(am);
          const y = 59 * Math.sin(am);
          const lines = labelLines(p.label);
          const fs = labelSize(lines) * 100;
          return (
            <g key={i}>
              <path d={`M0 0 L${100 * Math.cos(a0)} ${100 * Math.sin(a0)} A100 100 0 ${seg > Math.PI ? 1 : 0} 1 ${100 * Math.cos(a1)} ${100 * Math.sin(a1)} Z`} fill={p.color} stroke="#fff" strokeWidth="2" />
              {lines.map((t, k) => (
                <text key={k} x={x} y={y} fill="#fff" fontSize={fs} fontWeight={800} textAnchor="middle" dominantBaseline="middle" transform={`rotate(${labelAngle(am)} ${x} ${y}) translate(0 ${((k - (lines.length - 1) / 2) * fs * 1.15).toFixed(2)})`}>{t}</text>
              ))}
            </g>
          );
        })}
      </svg>
      <div className="absolute inset-0 m-auto grid h-[17%] w-[17%] place-items-center rounded-full bg-white text-[10px] font-extrabold text-violet-700 shadow">شيّك</div>
    </div>
  );
}

function WheelEditor({ campaigns, cid: initial, spun = 0, onClose, onSaved }: { campaigns: Array<{ id: number; name: string; status: string }>; cid: number | null; spun?: number; onClose: () => void; onSaved: () => void }) {
  const [cid, setCid] = useState<number | "">(initial ?? "");
  // Editing: the wheel can move to another automation (one with no wheel); it moves when saved.
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const { data } = useAsync(() => (cid ? api<{ wheel: any; usage: Usage }>(`/api/wheels/campaign/${cid}`) : Promise.resolve({ wheel: null, usage: {} as Usage })), [cid]);
  const usage: Usage = data?.usage ?? {};
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const loadedFor = data ? cid : null;
  const f: Form | null =
    form ??
    (data && loadedFor === cid
      ? { enabled: data.wheel ? !!data.wheel.enabled : true, title: data.wheel?.title ?? "", message: data.wheel?.message ?? "", shop_url: data.wheel?.shop_url ?? "", ends_at: toLocal(data.wheel?.ends_at), link_hours: data.wheel?.link_hours ? String(data.wheel.link_hours) : "", code_valid_until: data.wheel?.code_valid_until ? toLocal(data.wheel.code_valid_until).slice(0, 10) : "", prizes: (data.wheel?.prizes as Prize[] | undefined) ?? STARTER }
      : null);
  const set = (p: Partial<Form>) => setForm({ ...(f as Form), ...p });
  const setPrize = (i: number, p: Partial<Prize>) => set({ prizes: f!.prizes.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const total = f ? f.prizes.reduce((a, p) => a + (Number(p.weight) || 0), 0) : 0;
  const save = async () => {
    if (!f || !cid) return;
    setBusy(true);
    try {
      const ends = fromLocal(f.ends_at);
      if (ends && ends <= Date.now() && f.enabled && !(await askConfirm({ title: "تاريخ النهاية فات", message: "العجلة بتكون منتهية على طول، والأتمتة ترسل رسالتها الأصلية. تحفظ كذا؟", confirmLabel: "احفظ" }))) return;
      let target = cid;
      if (moveTo && moveTo !== cid) {
        await api(`/api/wheels/campaign/${cid}/move`, { method: "POST", body: { to: moveTo } });
        target = moveTo;
      }
      const r = await api<{ codes_added: number; codes_skipped: number }>(`/api/wheels/campaign/${target}`, {
        method: "PUT",
        body: {
          ...f, title: f.title || null, message: f.message || null, shop_url: f.shop_url || null, ends_at: ends, link_hours: f.link_hours ? Number(f.link_hours) : null,
          code_valid_until: f.code_valid_until ? new Date(`${f.code_valid_until}T12:00:00`).getTime() : null, // midday: the same date in Saudi time
          prizes: f.prizes.map((p) => ({ ...p, weight: Number(p.weight) || 0, max: p.max ? Number(p.max) : null })),
        },
      });
      const codes = r.codes_added ? ` · انضاف ${r.codes_added} كود${r.codes_skipped ? ` (تجاهلنا ${r.codes_skipped} مكرر أو غير صالح)` : ""}` : "";
      toast((target !== cid ? `انتقلت العجلة لأتمتة «${campaigns.find((c) => c.id === target)?.name ?? ""}» · ` : "") + (f.enabled ? "تم الحفظ — الأتمتة ترسل رابط العجلة بدل رسالتها الأخيرة" : "تم الحفظ — العجلة متوقفة") + codes);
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
        <Field
          label="الأتمتة"
          hint={moveTo && moveTo !== cid
            ? "بعد الحفظ تنتقل العجلة لهالأتمتة بجوائزها وأكوادها ونتائجها، وترجع الأتمتة القديمة ترسل رسالتها الأصلية. الروابط اللي انرسلت قبل تظل شغّالة."
            : "لما يكمل الشخص خطوات الأتمتة، يوصله رابط العجلة بدل رابط المحتوى."}
        >
          <select className="input" value={initial !== null ? moveTo ?? cid : cid} onChange={async (e) => {
            const v = e.target.value ? Number(e.target.value) : "";
            if (initial === null) {
              setForm(null);
              setCid(v);
              return;
            }
            // Moving to another automation: explained (and confirmed) the moment it is picked, before anything changes.
            if (v !== "" && v !== cid && v !== moveTo) {
              const name = campaigns.find((c) => c.id === v)?.name ?? "";
              const ok = await askConfirm({
                title: `تنقل العجلة لأتمتة «${name}»؟`,
                message: (spun
                  ? `العجلة فيها ${spun === 1 ? "لفة وحدة" : spun === 2 ? "لفتين" : `${spun} ${spun <= 10 ? "لفّات" : "لفة"}`}، ونتائجها بتنتقل معها للأتمتة الجديدة. `
                  : "") + "تنتقل بجوائزها وأكوادها، وترجع الأتمتة القديمة ترسل رسالتها الأصلية. الروابط اللي انرسلت قبل تظل شغّالة. النقل يصير لما تضغط «حفظ».",
                confirmLabel: "أكمل",
              });
              if (!ok) return;
            }
            setMoveTo(v === "" || v === cid ? null : v);
          }}>
            <option value="">— اختر أتمتة إنستقرام —</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}{c.status !== "active" ? " (متوقفة)" : ""}</option>)}
          </select>
        </Field>
        {!cid ? null : !f ? <Spinner /> : (
          <>
            <Toggle checked={f.enabled} onChange={(v) => set({ enabled: v })} label="تشغيل العجلة" description="إذا أوقفتها، ترجع الأتمتة ترسل رسالتها الأصلية على طول." />
            <WheelPreview prizes={f.prizes.map((p) => ({ ...p, label: p.label || "—" }))} size={170} />
            <div className="space-y-2">
              <div className="text-sm font-bold">الجوائز <span className="muted text-xs font-normal">— كل ما زادت نسبة طلوع الجائزة، طلعت أكثر</span></div>
              {f.prizes.map((p, i) => (
                <div key={i} className="space-y-1.5 rounded-xl border border-[var(--border)] p-2">
                  <div className="flex items-center gap-1.5">
                    <input type="color" aria-label="اللون" className="h-9 w-9 shrink-0 cursor-pointer rounded-lg border border-[var(--border)] bg-transparent p-0.5" value={p.color} onChange={(e) => setPrize(i, { color: e.target.value })} />
                    <input className="input !min-h-9 flex-1 !py-1 text-sm" placeholder="اسم الجائزة (مثل: خصم 10%)" maxLength={24} value={p.label} onChange={(e) => setPrize(i, { label: e.target.value })} />
                    <label className="flex shrink-0 cursor-pointer items-center gap-1 text-xs" title="بدون جائزة"><input type="checkbox" checked={p.lose ?? (!p.code && /حظ/.test(p.label))} onChange={(e) => setPrize(i, { lose: e.target.checked, ...(e.target.checked ? { code: "", new_codes: undefined } : {}) })} />🍀 حظ أوفر</label>
                    <button className="btn btn-ghost !min-h-9 shrink-0 px-2.5 text-red-600" disabled={f.prizes.length <= 2} aria-label="حذف الجائزة" onClick={() => set({ prizes: f.prizes.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                  {(() => {
                    const lose = p.lose ?? (!p.code && /حظ/.test(p.label));
                    const u = (p.id && usage[p.id]) || { won: 0, codes: 0, free: 0 };
                    const hasList = !!p.unique && u.codes > 0; // codes saved before: what is typed now is added to them
                    const text = p.new_codes ?? p.code ?? "";
                    const typed = splitCodes(text);
                    // One code goes to every winner; more than one, and each winner gets their own.
                    const setCodes = (v: string) => {
                      const list = splitCodes(v);
                      setPrize(i, hasList || list.length > 1 ? { new_codes: v, unique: true, code: "" } : { new_codes: v, unique: false, code: (list[0] ?? "").toUpperCase() });
                    };
                    return (
                      <>
                        {!lose && (
                          <div className="space-y-1">
                            <textarea className="input !min-h-9 !py-1.5 text-sm" rows={hasList || typed.length > 1 ? 3 : 1} dir={text ? "ltr" : "rtl"} aria-label="أكواد الخصم" placeholder={hasList ? "أضف أكواد — كود في كل سطر" : "أكواد الخصم من متجرك — كود في كل سطر"} value={text} onChange={(e) => setCodes(e.target.value)} />
                            <div className="muted text-[11px]">
                              {hasList ? (
                                <>
                                  🔐 كل فائز ياخذ كود مختلف · عندك {u.codes} كود، باقي {u.free}{typed.length ? ` · بتنضاف ${typed.length}` : ""}. لما تخلص، ما تطلع هالجائزة لأحد.{" "}
                                  <button type="button" className="font-semibold underline" title="الأكواد اللي ما انعطت تنحذف بعد الحفظ" onClick={() => setPrize(i, { unique: false, new_codes: "", code: "" })}>خلّها كود واحد للكل</button>
                                </>
                              ) : typed.length > 1 ? (
                                `🔐 ${typed.length} أكواد: كل فائز ياخذ كود مختلف. لما تخلص، ما تطلع هالجائزة لأحد.`
                              ) : typed.length === 1 ? (
                                "كود واحد: كل الفائزين ياخذونه. تبغى كود مختلف لكل فائز؟ اكتب أكثر من كود."
                              ) : (
                                "كود واحد ياخذه كل الفائزين، أو أكثر من كود وكل فائز ياخذ كود مختلف."
                              )}
                            </div>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                          <label className="flex items-center gap-1.5"><span className="muted">نسبة طلوع الجائزة</span><input className="input !min-h-9 !w-20 !py-1 text-center text-sm" type="number" min={0} max={100} aria-label="نسبة طلوع الجائزة" value={p.weight} onChange={(e) => setPrize(i, { weight: Number(e.target.value) })} /><span className="muted">%</span></label>
                          {lose ? (
                            <span className="muted">🍀 بدون جائزة — يطلع له «حظ أوفر المرة الجاية»</span>
                          ) : (
                            // The box is gone (the number of codes is the limit); a limit saved before stays until it is removed.
                            !!p.max && <span className="muted">محدودة بـ{p.max} فائز{" "}<button type="button" className="font-semibold underline" onClick={() => setPrize(i, { max: null })}>شيل الحد</button></span>
                          )}
                          {!lose && u.won > 0 && <span className="muted">ربحها {u.won}</span>}
                        </div>
                      </>
                    );
                  })()}
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <button className="btn btn-ghost !min-h-8 px-3 text-xs" disabled={f.prizes.length >= 8} onClick={() => set({ prizes: [...f.prizes, { label: "", code: "", weight: 0, color: COLORS[f.prizes.length % COLORS.length] }] })}>+ جائزة</button>
                <span className={total === 100 ? "text-emerald-600" : "text-amber-600"}>مجموع النسب: {total}%{total !== 100 ? " — النظام يوزّعها بنفس النسبة بينها" : " ✅"}</span>
              </div>
            </div>
            <Alert tone="info">أنشئ أكواد الخصم في متجرك أول، واكتبها هنا بنفس الشكل. الكود يطلع للفائز في الصفحة، ويوصله في الخاص إذا راسلك خلال 24 ساعة. ولو خفت أحد ينشر كوده، اكتب أكثر من كود: كل كود ينعطى لشخص واحد بس.</Alert>
            <div className="grid gap-3">
              <Field label="تنتهي العجلة في (اختياري)" hint="بعدها توقف لحالها، وترجع الأتمتة ترسل رسالتها الأصلية.">
                <DateTimeField label="نهاية العجلة" emptyLabel="بدون — تستمر لين توقفها" value={f.ends_at} onChange={(v) => set({ ends_at: v })} />
              </Field>
              <Field label="لازم يلف خلال (اختياري)" hint="من وقت ما يوصله الرابط. لو علّق مرة ثانية تبدأ المدة من جديد.">
                <select className="input" value={f.link_hours} onChange={(e) => set({ link_hours: e.target.value })}>
                  <option value="">بدون حد</option>
                  {[[1, "ساعة"], [6, "6 ساعات"], [24, "24 ساعة"], [48, "48 ساعة"], [72, "3 أيام"], [168, "أسبوع"]].map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
                </select>
              </Field>
              <Field label="الكود صالح لين (اختياري)" hint="يطلع للفائز تحت الكود وفي رسالة الخاص. خلّه نفس تاريخ انتهاء الكوبون في متجرك.">
                <DateTimeField dateOnly label="آخر يوم للكود" emptyLabel="بدون تاريخ" value={f.code_valid_until} onChange={(v) => set({ code_valid_until: v })} />
              </Field>
            </div>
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

/** «الفائزين»: who spun, what they got and when, with a CSV export. */
function Winners({ cid, name, onClose }: { cid: number; name: string; onClose: () => void }) {
  const { data } = useAsync(() => api<{ rows: Array<{ username: string | null; prize: string; code: string; won: boolean; at: number; used: boolean | null }> }>(`/api/wheels/campaign/${cid}/winners`), [cid]);
  const [all, setAll] = useState(false);
  const rows = (data?.rows ?? []).filter((r) => all || r.won);
  const csv = () => {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const text = ["الحساب,الجائزة,الكود,استخدمه,الوقت", ...rows.map((r) => [q(r.username ? "@" + r.username : "—"), q(r.prize), q(r.code), q(r.used === null ? "" : r.used ? "نعم" : "لا"), q(fmtDate(r.at))].join(","))].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + text], { type: "text/csv;charset=utf-8" }));
    a.download = `wheel-${cid}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <Modal open onClose={onClose} title={`🏆 فائزين «${name}»`} center>
      {!data ? <Spinner /> : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <label className="flex items-center gap-1.5"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />اعرض «حظ أوفر» كمان</label>
            <button className="btn btn-ghost min-h-9 text-xs" disabled={!rows.length} onClick={csv}>⬇️ تصدير CSV</button>
          </div>
          <p className="muted text-xs">«استخدمه؟» يطلع إذا كان لكل فائز كود مختلف: ✅ يعني انطلب فيه من متجرك المربوط بعد ما ربحه.</p>
          {!rows.length ? <p className="muted py-6 text-center text-sm">ما فيه فائزين بعد.</p> : (
            <div className="max-h-[60vh] overflow-auto rounded-xl border border-[var(--border)]">
              <table className="w-full text-sm">
                <thead className="surface-2 sticky top-0 text-xs"><tr><th className="p-2 text-start">الحساب</th><th className="p-2 text-start">الجائزة</th><th className="p-2 text-start">الكود</th><th className="p-2 text-start" title="إذا كان لكل فائز كود مختلف: هل انطلب فيه من متجرك">استخدمه؟</th><th className="p-2 text-start">الوقت</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-t border-[var(--border)]">
                      <td className="p-2" dir="ltr">{r.username ? `@${r.username}` : "—"}</td>
                      <td className="p-2">{r.won ? r.prize : <span className="muted">🍀 {r.prize}</span>}</td>
                      <td className="p-2 font-mono text-xs" dir="ltr">{r.code || "—"}</td>
                      <td className="p-2 text-xs">{r.used === null ? <span className="muted">—</span> : r.used ? "✅ طلب" : <span className="muted">لسه</span>}</td>
                      <td className="muted p-2 text-xs">{fmtDate(r.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

export function WheelsPage() {
  const { data, reload } = useAsync(() => api<{ allowed: boolean; wheels: any[]; campaigns: Array<{ id: number; name: string; status: string; type: string }> }>("/api/wheels"), []);
  const [edit, setEdit] = useState<number | null | "new">(null);
  const [winners, setWinners] = useState<{ cid: number; name: string } | null>(null);
  const [testing, setTesting] = useState<number | null>(null);
  if (!data) return <Spinner />;
  // «جرّب العجلة»: the wheel page as a person sees it — no code from the list, counted nowhere.
  const test = async (cid: number) => {
    const win = isNative ? null : window.open("", "_blank"); // opened on the tap, or the browser blocks it
    setTesting(cid);
    try {
      const r = await api<{ url: string }>(`/api/wheels/campaign/${cid}/test`, { method: "POST" });
      if (win) win.location.href = r.url;
      else await openExternal(r.url);
    } catch (e: any) {
      win?.close();
      toast(e.message, "bad");
    } finally {
      setTesting(null);
    }
  };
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
      />
      <DrawsTabs active="wheel">
        <button className="btn btn-primary" disabled={!data.allowed || !free.length} onClick={() => setEdit("new")}>+ عجلة جديدة</button>
      </DrawsTabs>
      {!data.allowed && <Alert tone="warn">باقتك الحالية ما تشمل عجلة الحظ. رقِّ باقتك من «اشتراكي».</Alert>}
      <p className="muted text-xs">💡 رابط العجلة ينرسل بدل رسالة الأتمتة الأخيرة. لو طفّيت العجلة، ترجع الأتمتة ترسل رسالتها الأصلية على طول.</p>
      {winners && <Winners cid={winners.cid} name={winners.name} onClose={() => setWinners(null)} />}
      {edit !== null && <WheelEditor campaigns={edit === "new" ? free : [...data.campaigns.filter((c) => c.id === edit), ...free]} cid={edit === "new" ? null : edit} spun={edit === "new" ? 0 : data.wheels.find((w) => w.campaign_id === edit)?.spun ?? 0} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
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
              <Card key={w.id} title={<span className="flex items-center gap-2">{w.campaign_name}<span className={`chip !py-0 text-[11px] ${w.enabled && !(w.ends_at && w.ends_at <= Date.now()) ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "surface-2 muted"}`}>{!w.enabled ? "متوقفة" : w.ends_at && w.ends_at <= Date.now() ? "انتهت" : "شغّالة"}</span></span>} action={<div className="flex gap-1"><button className="btn btn-ghost min-h-9 text-xs" disabled={testing === w.campaign_id} title="تشوف العجلة زي ما يشوفها العميل — ما تاخذ كود ولا تنحسب" onClick={() => test(w.campaign_id)}>{testing === w.campaign_id ? "…" : "🧪 جرّب"}</button><button className="btn btn-ghost min-h-9 text-xs" onClick={() => setWinners({ cid: w.campaign_id, name: w.campaign_name })}>🏆 الفائزين</button><button className="btn btn-ghost min-h-9 text-xs" onClick={() => setEdit(w.campaign_id)}>تعديل</button><button className="btn btn-ghost min-h-9 px-2 text-xs text-red-600" aria-label="حذف" onClick={() => remove(w)}>🗑️</button></div>}>
                <div className="flex items-center gap-4">
                  <WheelPreview prizes={prizes} size={120} />
                  <div className="grid flex-1 grid-cols-2 gap-2 text-center">
                    {[["وصلهم الرابط", w.sent], ["فتحوا العجلة", w.opened], ["لفّوا", w.spun], ["ربحوا", w.won]].map(([l, v]) => (
                      <div key={l as string} className="surface-2 rounded-xl p-2"><div className="font-display text-lg font-extrabold tabular-nums">{v as number}</div><div className="muted text-[11px]">{l}</div></div>
                    ))}
                  </div>
                </div>
                {w.won > 0 && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm">
                    <span>💰 مبيعات من أكواد العجلة</span>
                    <b className="tabular-nums text-emerald-700 dark:text-emerald-300">{w.sales.orders ? `${w.sales.orders} طلب · ${w.sales.revenue.toLocaleString("en-US")} ${w.sales.currency === "SAR" || !w.sales.currency ? "ر.س" : w.sales.currency}` : "ما فيه طلبات بعد"}</b>
                  </div>
                )}
                {(w.ends_at || w.link_hours) && (
                  <div className="muted mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {w.ends_at && <span>⏳ {w.ends_at <= Date.now() ? "انتهت" : "تنتهي"} {fmtDate(w.ends_at)}</span>}
                    {w.link_hours && <span>⏱️ يلف خلال {w.link_hours} ساعة من وصول الرابط</span>}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
