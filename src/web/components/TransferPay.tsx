import { useEffect, useState } from "react";
import { api, uploadFile } from "../api";
import { PLAY_BUILD } from "../platform";
import { isStaff } from "../lib/me";
import { askConfirm } from "./Confirm";
import { Alert, Card, Modal, Spinner, fmtTime, toast } from "./ui";

/** Paying by transfer: what the server allows this account (nothing at all for the others). */
type Account = { id: number; holder: string; number: string; currency: string | null; note: string | null };
type Method = { id: number; name: string; kind: string; logo: string | null; accounts: Account[] };
export type TransferInfo = { allowed: boolean; methods: Method[]; receipts: any[]; rates: { USD: number; SAR: number } };

// Asked again each time a page that shows it opens (shared for 20 s only), so a change by the owner (opened /
// closed for this account, a bank added) shows without signing out or reloading the app.
let cache: Promise<TransferInfo> | null = null;
let cacheAt = 0;
const listeners = new Set<() => void>();
const load = () => {
  if (!cache || Date.now() - cacheAt > 20_000) {
    cacheAt = Date.now();
    cache = api<TransferInfo>("/api/manual-pay").catch(() => ({ allowed: false, methods: [], receipts: [], rates: { USD: 1, SAR: 3.75 } }));
  }
  return cache;
};
const refresh = () => {
  cache = null;
  listeners.forEach((f) => f());
};

export function useTransfer(): TransferInfo | null {
  const [v, setV] = useState<TransferInfo | null>(null);
  useEffect(() => {
    if (PLAY_BUILD || isStaff()) return;
    let stop = false;
    const get = () => load().then((d) => !stop && setV(d));
    get();
    listeners.add(get);
    return () => {
      stop = true;
      listeners.delete(get);
    };
  }, []);
  return v;
}

const CUR: Record<string, string> = { SAR: "ريال سعودي", USD: "دولار", YER: "ريال يمني" };
const KIND: Record<string, string> = { bank: "بنك", wallet: "محفظة", exchange: "صرافة" };
/** Plan names already start with «الباقة» (e.g. «الباقة المتقدمة»): no second «باقة». */
export const planLabel = (name: string) => (/^(ال)?باقة/.test(name) ? name : `باقة ${name}`);
const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** iPhone photos (HEIC) sometimes come without a type: read it from the name. */
function typed(file: File): Blob {
  if (file.type) return file;
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const t = ext === "heic" || ext === "heif" ? `image/${ext}` : ext === "pdf" ? "application/pdf" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : "";
  return t ? new Blob([file], { type: t }) : file;
}

/** Fired after a receipt was sent (the subscription page shows where to follow it). */
export const RECEIPT_SENT = "shayyek:receipt-sent";

export type TransferTarget = { purpose: "plan"; planId: string; title: string; coupon?: string } | { purpose: "topup"; packId: number; title: string; amount: number };

/** The window: pick the bank / wallet, see its accounts and the amount, then upload the receipt and the transfer number. */
export function TransferModal({ target, onClose }: { target: TransferTarget | null; onClose: () => void }) {
  const info = useTransfer();
  const [amount, setAmount] = useState<number | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [discount, setDiscount] = useState<string | null>(null);
  const [provider, setProvider] = useState<number | null>(null);
  const [txn, setTxn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    if (!target) return;
    setProvider(null);
    setTxn("");
    setFile(null);
    setProgress(null);
    setQuoteErr(null);
    if (target.purpose === "topup") return setAmount(target.amount);
    setAmount(null);
    setDiscount(null);
    const q = new URLSearchParams({ plan_id: target.planId });
    if (target.coupon) q.set("coupon", target.coupon);
    api<{ amount: number; pct: number; coupon: { code: string; pct: number } | null; offer: boolean }>(`/api/manual-pay/quote?${q}`).then(
      (r) => {
        setAmount(r.amount);
        setDiscount(r.coupon ? `بعد خصم الكود ${r.coupon.code} ${r.coupon.pct}%` : r.pct ? `بعد خصم العرض ${r.pct}%` : null);
      },
      (e) => setQuoteErr(e.message),
    );
  }, [target]);
  if (!target) return null;
  const method = info?.methods.find((m) => m.id === provider);
  const usd = amount !== null && info ? amount / (info.rates.SAR || 3.75) : null;
  const copy = (v: string) => navigator.clipboard?.writeText(v).then(() => toast("نسخت الرقم ✅"), () => undefined);
  const submit = async () => {
    if (!file || !provider || txn.trim().length < 3) return;
    const q = new URLSearchParams({ purpose: target.purpose, provider_id: String(provider), txn: txn.trim() });
    if (target.purpose === "plan") {
      q.set("plan_id", target.planId);
      if (target.coupon) q.set("coupon", target.coupon);
    }
    else q.set("pack_id", String(target.packId));
    setProgress(0);
    try {
      await uploadFile(`/api/manual-pay?${q}`, typed(file), setProgress);
      // On «اشتراكي» a bubble points at «إيصالاتي»; elsewhere a toast says it.
      if (location.hash.startsWith("#/subscription")) window.dispatchEvent(new Event(RECEIPT_SENT));
      else toast("📨 وصلنا إيصالك — تابع حالته من «اشتراكي» ← «إيصالاتي»");
      refresh();
      onClose();
    } catch (e: any) {
      toast(e.message, "bad");
      setProgress(null);
    }
  };
  return (
    <Modal open onClose={onClose} title={`💸 الدفع بالتحويل — ${target.title}`}>
      {!info ? (
        <Spinner />
      ) : !info.allowed ? (
        <Alert tone="info">الدفع بالتحويل غير متاح لحسابك.</Alert>
      ) : (
        <div className="space-y-4 text-sm">
          {quoteErr ? (
            <Alert tone="bad">{quoteErr}</Alert>
          ) : (
            <div className="surface-2 rounded-2xl px-4 py-3">
              <span className="muted block text-xs">المبلغ المطلوب</span>
              {amount === null ? <Spinner /> : <b className="font-display text-2xl font-extrabold text-violet-700 dark:text-violet-300">{fmt(amount)} ر.س</b>}
              {usd !== null && <span className="muted mr-2 text-xs">(≈ {fmt(usd)} $)</span>}
              {discount && <span className="mt-1 block text-xs font-semibold text-emerald-700 dark:text-emerald-300">✓ {discount}</span>}
              <span className="muted mt-1 block text-xs">نفس السعر بالبطاقة. إذا حوّلت بعملة ثانية، حوّل ما يعادل المبلغ.</span>
            </div>
          )}
          <div>
            <b className="mb-2 block">1) اختر وين بتحوّل</b>
            <div className="grid gap-2 sm:grid-cols-2">
              {info.methods.map((m) => (
                <button key={m.id} type="button" onClick={() => setProvider(m.id)} className={`flex items-center gap-2.5 rounded-2xl border-2 px-3 py-2.5 text-right ${provider === m.id ? "border-violet-500 bg-violet-500/5" : "border-[var(--border)]"}`}>
                  {m.logo ? <img src={m.logo} alt="" className="h-9 w-9 rounded-lg bg-white object-contain p-0.5 ring-1 ring-[var(--border)]" /> : <span className="text-xl">🏦</span>}
                  <span className="leading-tight"><b className="block">{m.name}</b><span className="muted text-[11px]">{KIND[m.kind] ?? "بنك"}</span></span>
                </button>
              ))}
            </div>
          </div>
          {method && (
            <div className="space-y-2">
              <b className="block">2) حوّل على أحد هذي الحسابات</b>
              {method.accounts.map((a) => (
                <div key={a.id} className="flex items-center gap-3 rounded-2xl border border-[var(--border)] px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="muted text-xs">{a.holder}{a.currency ? ` · ${CUR[a.currency] ?? a.currency}` : ""}</div>
                    <div className="font-mono text-base font-bold" dir="ltr" style={{ textAlign: "right" }}>{a.number}</div>
                    {a.note && <div className="muted text-[11px]">{a.note}</div>}
                  </div>
                  <button type="button" className="btn btn-ghost min-h-8 px-2 text-xs" onClick={() => copy(a.number)}>نسخ</button>
                </div>
              ))}
            </div>
          )}
          {method && (
            <div className="space-y-3">
              <b className="block">3) ارفع الإيصال</b>
              <label className="block space-y-1">
                <span className="text-xs font-semibold">رقم العملية (رقم الحوالة)</span>
                <input className="input" dir="ltr" value={txn} onChange={(e) => setTxn(e.target.value)} maxLength={60} placeholder="المكتوب في الإيصال" />
              </label>
              <label className="flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--border)] px-4 py-3">
                <span className="text-2xl">{file ? (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf") ? "📄" : "🖼️") : "📎"}</span>
                <span className="min-w-0 flex-1 leading-tight">
                  <b className="block truncate">{file ? file.name : "اختر صورة الإيصال أو ملف PDF"}</b>
                  <span className="muted text-[11px]">{file ? file.size < 1024 * 1024 ? `${Math.max(1, Math.round(file.size / 1024))} كيلوبايت` : `${(file.size / 1024 / 1024).toFixed(1)} ميجا` : "صورة أو PDF — حتى 10 ميجا"}</span>
                </span>
                <input type="file" accept="image/*,application/pdf,.pdf,.heic" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
              {file && file.size > 10 * 1024 * 1024 && <Alert tone="bad">الملف أكبر من 10 ميجا — صوّر الإيصال من جديد أو صغّره.</Alert>}
              <button className="btn btn-primary w-full" disabled={!file || txn.trim().length < 3 || progress !== null || !!quoteErr || (file?.size ?? 0) > 10 * 1024 * 1024} onClick={submit}>
                {progress !== null ? `جاري الرفع… ${Math.round(progress * 100)}%` : "أرسل الإيصال للمراجعة"}
              </button>
              <p className="muted text-center text-xs">نراجع الإيصال ونفعّل لك عادةً خلال أقل من 24 ساعة، ويوصلك إشعار. إذا فيه مشكلة نبلغك بالسبب.</p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const STATUS: Record<string, [string, string]> = {
  pending: ["قيد المراجعة ⏳", "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"],
  approved: ["تم التفعيل ✅", "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"],
  rejected: ["مرفوض", "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"],
  canceled: ["سحبته", "surface-2 muted"],
};

/** How long a review normally takes: past it the customer is pointed to support instead. */
const REVIEW_MS = 24 * 60 * 60_000;

/** «اشتراكي»: the account's own receipts and where each stands. */
export function MyReceipts() {
  const info = useTransfer();
  const [busy, setBusy] = useState(false);
  if (!info?.receipts.length) return null;
  const remove = async (r: any) => {
    const waiting = r.status === "pending";
    const ok = await askConfirm({
      title: "تحذف هذا الإيصال من قائمتك؟",
      message: waiting ? "الإيصال لسا قيد المراجعة — بينسحب وما راح نراجعه. تقدر ترفع الصحيح بعدها." : "ينحذف من قائمتك بس. اشتراكك ورسائلك ما تتأثر.",
      confirmLabel: "احذفه",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/api/manual-pay/${r.id}`, { method: "DELETE" });
      toast(waiting ? "انسحب الإيصال وانحذف" : "انحذف الإيصال من قائمتك");
      refresh();
    } catch (e: any) {
      toast(e.message, "bad");
    }
  };
  const exportPdf = async () => {
    setBusy(true);
    try {
      const d = await api<{ name: string; receipts: any[] }>("/api/manual-pay/export");
      const { customerReceiptsPdf } = await import("../lib/receiptsPdf");
      await customerReceiptsPdf(d.name, d.receipts);
    } catch (e: any) {
      toast(e.message || "ما قدرنا نجهّز الملف", "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="🧾 إيصالاتك" action={<button className="btn btn-ghost min-h-9 text-xs" disabled={busy} onClick={exportPdf}>{busy ? "…" : "📄 تصدير PDF"}</button>}>
      <ul className="space-y-2 text-sm">
        {info.receipts.map((r) => (
          <li key={r.id} className="rounded-2xl border border-[var(--border)] px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <b>{r.purpose === "topup" ? `${Number(r.messages ?? 0).toLocaleString("en-US")} رسالة إضافية` : planLabel(r.plan_name ?? r.plan_id)}</b>
              <span className="muted">· {fmt(r.amount / 100)} ر.س · {r.provider_name}</span>
              <span className={`chip mr-auto text-[11px] ${STATUS[r.status]?.[1] ?? ""}`}>{STATUS[r.status]?.[0] ?? r.status}</span>
            </div>
            <div className="muted mt-0.5 text-[11px]">{fmtTime(r.created_at)} · رقم العملية <bdi dir="ltr">{r.txn_ref}</bdi></div>
            {r.status === "pending" &&
              (Date.now() - r.created_at < REVIEW_MS ? (
                <div className="mt-1.5 rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200">🕐 عادةً نفعّله خلال أقل من 24 ساعة، ويوصلك إشعار.</div>
              ) : (
                <div className="mt-1.5 rounded-xl bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                  🙏 تأخرنا عليك، والإيصال لسا عندنا. <a href="#/support" className="underline">راسل الدعم</a> ونخلّصه لك.
                </div>
              ))}
            {r.status === "rejected" && r.reject_reason && <div className="mt-1 text-xs text-red-600">السبب: {r.reject_reason}</div>}
            <button className="mt-1 text-xs font-semibold text-red-600 underline" onClick={() => remove(r)}>حذف</button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
