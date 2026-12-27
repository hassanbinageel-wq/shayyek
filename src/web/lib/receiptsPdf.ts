import { downloadHtmlPdf } from "./htmlPdf";

/** Transfer receipts as a PDF: the customer's own list, or the owner's report for a period (with customers). */

export type ReceiptRow = {
  id: number; purpose: string; plan_name?: string | null; plan_id?: string | null; days?: number; messages?: number | null; amount: number;
  coupon_pct?: number | null; provider_name: string; txn_ref: string; status: string; reject_reason?: string | null; created_at: number; reviewed_at?: number | null;
  tenant_name?: string | null; username?: string | null; phone?: string | null;
  paid_currency?: string | null; paid_amount?: number | null; paid_rate?: number | null; sar_value?: number | null;
};
const CUR: Record<string, string> = { SAR: "ر.س", YER: "ر.ي (عدن)", YER_SAN: "ر.ي (صنعاء)", USD: "$" };
/** What came in, in SAR halalas: the converted amount where the owner set one, else the price asked. */
const sarOf = (r: ReceiptRow) => (r.status === "approved" && r.sar_value != null ? r.sar_value : r.amount);
const paidCell = (r: ReceiptRow) => {
  if (r.status !== "approved" || !r.paid_currency || r.paid_currency === "SAR") return "";
  const rate = r.paid_currency === "USD" ? `1$ = ${r.paid_rate} ر.س` : `1 ر.س = ${r.paid_rate}`;
  return `<div class="muted">وصل ${n(Number(r.paid_amount ?? 0))} ${esc(CUR[r.paid_currency] ?? r.paid_currency)} · ${esc(rate)}</div>`;
};

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const date = (ms: number) => new Date(ms).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Riyadh" });
const day = (ms: number) => new Date(ms + 3 * 3_600_000).toISOString().slice(0, 10);
export const RECEIPT_STATUS: Record<string, string> = { pending: "قيد المراجعة", approved: "تم التفعيل", rejected: "مرفوض", canceled: "مسحوب" };
const what = (r: ReceiptRow) => {
  if (r.purpose === "topup") return `${n(Number(r.messages ?? 0))} رسالة إضافية`;
  const name = r.plan_name ?? r.plan_id ?? "";
  return `${/^(ال)?باقة/.test(name) ? name : `باقة ${name}`}${r.days ? ` · ${r.days} يوم` : ""}`;
};

function html(title: string, sub: string, rows: ReceiptRow[], owner: boolean): string {
  const ok = rows.filter((r) => r.status === "approved");
  const sum = (xs: ReceiptRow[]) => xs.reduce((a, r) => a + sarOf(r), 0) / 100;
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const byProvider = new Map<string, { c: number; v: number }>();
  for (const r of ok) {
    const g = byProvider.get(r.provider_name) ?? { c: 0, v: 0 };
    g.c++;
    g.v += sarOf(r) / 100;
    byProvider.set(r.provider_name, g);
  }
  // Approved by the currency that came in (amount in it, and its value in SAR).
  const byCur = new Map<string, { c: number; a: number; v: number }>();
  for (const r of ok) {
    const k = r.paid_currency || "SAR";
    const g = byCur.get(k) ?? { c: 0, a: 0, v: 0 };
    g.c++;
    g.a += k === "SAR" ? sarOf(r) / 100 : Number(r.paid_amount ?? 0);
    g.v += sarOf(r) / 100;
    byCur.set(k, g);
  }
  const provRows = [...byProvider.entries()].sort((a, b) => b[1].v - a[1].v);
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
*{box-sizing:border-box}body{font-family:system-ui,sans-serif;color:#1c1a2b;font-size:12px;line-height:1.6;margin:0}
header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #7c3aed;padding-bottom:8px;margin-bottom:14px}
h1{font-size:22px;margin:0}h2{font-size:15px;margin:18px 0 6px}.muted{color:#6b6880}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.kpi{background:#f5f3ff;border:1px solid #ddd6fe;border-radius:10px;padding:10px;text-align:center}
.kpi b{display:block;font-size:19px}.kpi span{color:#6b6880;font-size:11px}.kpi.ok{background:#dcfce7;border-color:#86efac}
table{width:100%;border-collapse:collapse}th,td{padding:6px 7px;border-bottom:1px solid #eeeaf6;text-align:right;vertical-align:top}th{background:#f1ecff;font-size:11px}
tr{break-inside:avoid}.s{display:inline-block;border-radius:6px;padding:0 6px;font-size:10.5px;white-space:nowrap}
.approved{background:#dcfce7;color:#166534}.pending{background:#fef3c7;color:#92400e}.rejected{background:#fee2e2;color:#991b1b}.canceled{background:#f1f5f9;color:#475569}
.ltr{direction:ltr;unicode-bidi:isolate}
</style></head><body>
<header><div><h1>${esc(title)}</h1><div class="muted">شيّك Shayyek · ${esc(sub)}</div></div><div class="muted">أُنشئ ${esc(date(Date.now()))}</div></header>
<div class="kpis"><div class="kpi ok"><b>${n(sum(ok))} ر.س</b><span>المعتمد (${n(ok.length)})</span></div><div class="kpi"><b>${n(count("pending"))}</b><span>قيد المراجعة (${n(sum(rows.filter((r) => r.status === "pending")))} ر.س)</span></div><div class="kpi"><b>${n(count("rejected"))}</b><span>مرفوض</span></div><div class="kpi"><b>${n(rows.length)}</b><span>كل الإيصالات</span></div></div>
${owner && byCur.size > 1 ? `<h2>المعتمد حسب العملة</h2><table><thead><tr><th>العملة</th><th>الإيصالات</th><th>المبلغ اللي وصل</th><th>بالريال السعودي</th></tr></thead><tbody>${[...byCur.entries()].map(([k, g]) => `<tr><td><b>${esc(CUR[k] ?? k)}</b></td><td>${n(g.c)}</td><td>${n(g.a)} ${esc(CUR[k] ?? k)}</td><td>${n(g.v)} ر.س</td></tr>`).join("")}</tbody></table>` : ""}
${owner && provRows.length ? `<h2>المعتمد حسب البنك / المحفظة</h2><table><thead><tr><th>الجهة</th><th>الإيصالات</th><th>المبلغ</th></tr></thead><tbody>${provRows.map(([k, g]) => `<tr><td><b>${esc(k)}</b></td><td>${n(g.c)}</td><td>${n(g.v)} ر.س</td></tr>`).join("")}</tbody></table>` : ""}
<h2>الإيصالات (${n(rows.length)})</h2>
${rows.length ? `<table><thead><tr><th>#</th><th>التاريخ</th>${owner ? "<th>العميل</th>" : ""}<th>البند</th><th>المبلغ</th><th>الجهة</th><th>رقم العملية</th><th>الحالة</th></tr></thead><tbody>${rows
    .map((r) => `<tr><td>${r.id}</td><td>${esc(date(r.created_at))}</td>${owner ? `<td><b>${esc(r.tenant_name ?? "—")}</b>${r.username ? `<div class="muted ltr">@${esc(r.username)}</div>` : ""}${r.phone ? `<div class="muted ltr">${esc(r.phone)}</div>` : ""}</td>` : ""}<td>${esc(what(r))}${r.coupon_pct ? `<div class="muted">خصم كود ${r.coupon_pct}%</div>` : ""}</td><td>${n(sarOf(r) / 100)} ر.س${owner ? paidCell(r) : ""}${owner && r.status === "approved" && r.sar_value != null && r.sar_value !== r.amount ? `<div class="muted">المطلوب ${n(r.amount / 100)} ر.س</div>` : ""}</td><td>${esc(r.provider_name)}</td><td class="ltr">${esc(r.txn_ref)}</td><td><span class="s ${esc(r.status)}">${esc(RECEIPT_STATUS[r.status] ?? r.status)}</span>${r.status === "rejected" && r.reject_reason ? `<div class="muted">${esc(r.reject_reason)}</div>` : ""}</td></tr>`)
    .join("")}</tbody></table>` : `<p class="muted">ما فيه إيصالات.</p>`}
<p class="muted" style="margin-top:16px">المبالغ بالريال السعودي (شاملة الضريبة). ${owner ? "للإيصال المعتمد: المبلغ اللي وصلك محوّل بسعر الصرف اللي كتبته وقت الاعتماد؛ لغير المعتمد: المبلغ المطلوب. " : ""}«المعتمد» = إيصالات راجعناها وتفعّلت.</p>
</body></html>`;
}

export function customerReceiptsPdf(name: string, rows: ReceiptRow[]) {
  return downloadHtmlPdf(html("إيصالات الدفع بالتحويل", name || "حسابك", rows, false), `shayyek-receipts-${day(Date.now())}.pdf`);
}

export function ownerReceiptsPdf(from: number, to: number, rows: ReceiptRow[]) {
  const period = from ? `${date(from)} — ${date(to)}` : `كل الفترة حتى ${date(to)}`;
  return downloadHtmlPdf(html("تقرير إيصالات التحويل", period, rows, true), `shayyek-receipts-${from ? `${day(from)}_${day(to)}` : "all"}.pdf`);
}
