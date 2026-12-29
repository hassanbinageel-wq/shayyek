import { api } from "../api";
import { askConfirm } from "./Confirm";
import { Alert, Card, fmtTime, toast, useAsync } from "./ui";
import { Icon } from "./Icon";
import { Link } from "../App";
import { isNative, openOAuth, PLAY_BUILD } from "../platform";
import { useEffect, useState } from "react";

/** Connect the customer's online store (Salla now, Zid later) through the platform's official approval page. */
export function StoreConnect({ initial, custom }: { initial?: any; custom?: any }) {
  const { data, reload } = useAsync(() => api<any>("/api/stores"), [], initial);
  const [busy, setBusy] = useState<string | null>(null);
  // Coming back from an install started on Salla's side: claim the store for this account.
  useEffect(() => {
    const claim = new URLSearchParams(location.hash.split("?")[1] ?? "").get("claim");
    if (!claim) return;
    history.replaceState(null, "", "#/connection");
    api("/api/stores/claim", { body: { token: claim } })
      .then(() => { toast("تم ربط متجر سلة بحسابك ✅"); reload(); })
      .catch((e) => toast(e.message, "bad"));
  }, []);
  if (!data) return null;
  const salla = data.stores.find((s: any) => s.platform === "salla");
  const run = async (k: string, fn: () => Promise<void>) => {
    setBusy(k);
    try {
      await fn();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(null);
    }
  };
  const connect = () => run("connect", async () => openOAuth((await api<{ url: string }>("/api/stores/salla/connect", { body: { client: isNative ? "app" : "web" } })).url));
  const active = salla?.status === "active";
  return (
    <Card title={<span className="flex items-center gap-2"><span className="grad grid size-6 shrink-0 place-items-center rounded-full text-xs font-extrabold text-white" aria-hidden>2</span>ربط المتجر <span className="muted text-xs font-normal">(اختياري)</span></span>} action={salla ? <Link to="/store" className="btn btn-ghost min-h-9 text-xs"><Icon name="chart" size={15} />تحليل المتجر</Link> : undefined}>
      <p className="muted mb-4 text-sm">بعد ربط إنستقرام، اربط متجرك عشان تعرف كم طلب ومبيعات وربح جابت كل أتمتة ومنشور. الربط رسمي من المنصة بصلاحيات <b>قراءة فقط</b> (الطلبات والمنتجات)، وما نحفظ بيانات المشترين الشخصية.</p>
      {!data.plan && (
        <div className="mb-4"><Alert tone="warn">
          {!data.plan_active ? "اشتراكك غير فعّال، وربط المتجر يحتاج اشتراك فعّال." : `ربط المتجر (سلة أو متجر خاص) مو ضمن باقتك الحالية${data.plan_needed ? `، وتلقاه في «${data.plan_needed}»` : ""}.`}
          {!PLAY_BUILD && <> <Link to="/subscription" className="font-bold underline">شوف الباقات</Link></>}
        </Alert></div>
      )}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {/* Salla */}
        <section className={`rounded-2xl border p-4 ${salla ? (active ? "border-emerald-500/40" : "border-amber-500/50") : "border-[var(--border)]"}`} aria-label="سلة">
          <header className="flex items-center gap-3">
            <SallaLogo />
            <div className="min-w-0 flex-1">
              <div className="font-display text-base font-extrabold">سلة</div>
              <div className="muted text-xs" dir="ltr" style={{ textAlign: "right" }}>Salla</div>
            </div>
            {salla ? (
              <span className={`chip ${active ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"}`}>{active ? "● متصل" : "يحتاج إعادة ربط"}</span>
            ) : <span className="chip surface-2 muted">غير مربوط</span>}
          </header>
          {salla ? (
            <div className="mt-3 space-y-3">
              <div className="surface-2 flex items-center gap-3 rounded-xl p-2.5">
                {salla.avatar_url ? <img src={salla.avatar_url} alt="" className="size-10 rounded-lg bg-white object-contain" onError={(e) => ((e.target as HTMLImageElement).style.display = "none")} /> : <span className="grid size-10 place-items-center rounded-lg bg-white text-lg">🛍️</span>}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{salla.name ?? "متجر سلة"}</div>
                  <div className="muted truncate text-[11px]" dir="ltr" style={{ textAlign: "right" }}>{salla.domain ?? ""}</div>
                </div>
              </div>
              <dl className="muted grid grid-cols-2 gap-2 text-[11px]">
                <div><dt>مربوط من</dt><dd className="font-semibold text-[var(--text)]">{fmtTime(salla.connected_at)}</dd></div>
                <div><dt>آخر جلب للمنتجات</dt><dd className="font-semibold text-[var(--text)]">{salla.products_synced_at ? fmtTime(salla.products_synced_at) : "—"}</dd></div>
              </dl>
              {active && salla.last_error && <Alert tone="warn">{salla.last_error}</Alert>}
              {!active && <Alert tone="warn">انتهى تفويض المتجر{salla.last_error ? ` (${salla.last_error})` : ""} — اضغط «إعادة الربط».</Alert>}
              <p className="muted text-[11px]">المنتجات والطلبات تتحدث تلقائيًا لحظة تغيّرها، ومعها مراجعة يومية — زر التحديث احتياطي فقط.</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-ghost min-h-10 text-sm" disabled={!!busy} onClick={connect}>إعادة الربط</button>
                {active && <button className="btn btn-ghost min-h-10 text-sm" disabled={!!busy} onClick={() => run("sync", async () => { const r = await api<any>(`/api/stores/${salla.id}/sync`, { body: {} }); toast(`تم جلب ${r.products} منتج`); reload(); })}><Icon name="refresh" size={15} />{busy === "sync" ? "…" : "تحديث المنتجات"}</button>}
                <button className="btn btn-danger min-h-10 text-sm" disabled={!!busy} onClick={() => run("del", async () => {
                  if (!(await askConfirm({ title: "فصل المتجر؟", message: "يتوقف استقبال الطلبات الجديدة. الطلبات المحفوظة تبقى في التحليل. لإزالة التطبيق نهائيًا احذفه أيضًا من لوحة تحكم سلة › التطبيقات.", confirmLabel: "فصل", danger: true }))) return;
                  await api(`/api/stores/${salla.id}`, { method: "DELETE" });
                  toast("تم فصل المتجر");
                  reload();
                })}>فصل</button>
              </div>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <p className="muted text-xs leading-relaxed">توافق على صفحة سلة الرسمية وترجع هنا تلقائيًا. الطلبات توصل لحظة إنشائها.</p>
              {data.plan && (data.salla_configured
                ? <button className="btn btn-primary w-full" disabled={!!busy} onClick={connect}>{busy === "connect" ? "…" : "ربط متجر سلة"}</button>
                : <Alert tone="info">ربط سلة قيد التفعيل من إدارة الخدمة.</Alert>)}
            </div>
          )}
        </section>

        <CustomStoreCard initial={custom} plan={!!data.plan} onChange={reload} />

        {/* Zid — next */}
        <section className="rounded-2xl border border-dashed border-[var(--border)] p-4" aria-label="زد">
          <header className="flex items-center gap-3">
            <ZidLogo />
            <div className="min-w-0 flex-1">
              <div className="font-display text-base font-extrabold">زد</div>
              <div className="muted text-xs" dir="ltr" style={{ textAlign: "right" }}>Zid</div>
            </div>
            <span className="chip bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300">قريبًا</span>
          </header>
          <p className="muted mt-3 text-xs leading-relaxed">ربط متاجر زد بنفس الطريقة: موافقة رسمية، قراءة فقط، وتحليل الطلبات والربح لكل أتمتة.</p>
          <button className="btn btn-ghost mt-3 w-full" disabled>ربط متجر زد (قريبًا)</button>
        </section>

        {/* Done (دن) — next */}
        <section className="rounded-2xl border border-dashed border-[var(--border)] p-4" aria-label="دن ستور">
          <header className="flex items-center gap-3">
            <img src="/integrations/done.png" alt="" className="size-12 shrink-0 rounded-2xl" />
            <div className="min-w-0 flex-1">
              <div className="font-display text-base font-extrabold">دن ستور</div>
              <div className="muted text-xs" dir="ltr" style={{ textAlign: "right" }}>Done Store</div>
            </div>
            <span className="chip bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300">قريبًا</span>
          </header>
          <p className="muted mt-3 text-xs leading-relaxed">ربط متاجر دن ستور بنفس الطريقة: موافقة رسمية، قراءة فقط، وتحليل الطلبات والربح لكل أتمتة.</p>
          <button className="btn btn-ghost mt-3 w-full" disabled>ربط دن ستور (قريبًا)</button>
        </section>
      </div>
    </Card>
  );
}

/** Salla's mark (from Salla's brand assets via Simple Icons) on its mint brand color. */
export function SallaLogo() {
  return (
    <span className="grid size-12 shrink-0 place-items-center rounded-2xl" style={{ background: "#BAF3E6" }} aria-hidden>
      <svg viewBox="0 0 24 24" width="28" height="28" fill="#004D5A">
        <path d="M18.862 13.439a1.27 1.27 0 0 0-.81-.555 1.27 1.27 0 0 0-.964.18c-3.422 2.231-6.75 2.231-10.178 0a1.27 1.27 0 0 0-.964-.18 1.283 1.283 0 0 0-.434 2.327c2.142 1.394 4.326 2.1 6.49 2.1 2.166 0 4.348-.706 6.488-2.102a1.27 1.27 0 0 0 .555-.81 1.27 1.27 0 0 0-.18-.964zm5.103 2.82-1.171-9.764a5.24 5.24 0 0 0-5.2-4.614H6.406a5.236 5.236 0 0 0-5.198 4.612l-1.17 9.766a5.235 5.235 0 0 0 5.198 5.86h13.529a5.238 5.238 0 0 0 5.198-5.86zm-3.21 2.4c-.532.6-1.265.929-2.066.929H5.311c-.801 0-1.536-.33-2.066-.929a2.73 2.73 0 0 1-.676-2.16l1.157-9.657A2.764 2.764 0 0 1 6.468 4.41h11.064a2.765 2.765 0 0 1 2.742 2.432l1.157 9.656a2.72 2.72 0 0 1-.676 2.161" />
      </svg>
    </span>
  );
}

/** Zid's icon (the mark only, without the wordmark). */
export function ZidLogo() {
  return (
    <span className="grid size-12 shrink-0 place-items-center rounded-2xl" style={{ background: "#F1ECF8" }} aria-hidden>
      <img src="/integrations/zid.png" alt="" className="size-8" />
    </span>
  );
}

/** What the account holder sends their developer (or the tool that built their store): the contract, with the address. */
function developerBrief(endpoint: string): string {
  return [
    "اربط المتجر مع شيّك (shayyek.sa): أرسل الطلبات تلقائيًا من السيرفر فقط.",
    `POST ${endpoint}`,
    "Headers: Content-Type: application/json — Authorization: Bearer <SHAYYEK_API_KEY> (المفتاح في متغيرات البيئة بالسيرفر، أبدًا في الواجهة)",
    "الطلبات: طلب جديد (order.created)، تغيّر الحالة (order.updated)، حذف (order.deleted). وزر «اختبار الربط» يرسل event: \"ping\" بدون order.",
    'JSON: {"event":"order.updated","event_id":"UUID فريد","occurred_at":"ISO-8601","order":{"id":"المعرّف الداخلي","number":"رقم الطلب للعميل","status":"payment_pending | under_review | in_progress | completed | shipped | delivering | delivered | canceled | refunded","total":174,"currency":"SAR","subtotal":174,"discount":0,"shipping":0,"tax":0,"coupon":null,"created_at":"ISO-8601","items":[{"product_id":"p1","name":"فستان","quantity":1,"price":174}]}}',
    "تحديث الحالة يكفي فيه id و status. لا ترسل بيانات العميل الشخصية (لا اسم ولا جوال ولا إيميل ولا عنوان).",
    "المنتجات (عشان تطلع في شيّك لاختيار رابط المنتج وتنبيهات المخزون): أرسل product.created / product.updated / product.deleted، وأول مرة أرسل product.updated لكل المنتجات الموجودة.",
    'JSON: {"event":"product.updated","event_id":"UUID فريد","product":{"id":"p1","name":"فستان","url":"https://رابط صفحة المنتج","image_url":"https://رابط الصورة","price":174,"currency":"SAR","quantity":5,"in_stock":true,"status":"active أو hidden"}}',
    "الروابط لازم https. تحديث المخزون يكفي فيه id و quantity أو in_stock.",
    'كل المنتجات دفعة وحدة (أول ربط أو تحديث دوري، لين 200 منتج في الرسالة): {"event":"products.sync","event_id":"UUID فريد","products":[{...منتج...},{...}]}',
    "الرد 200 = تم. غير 2xx أو بدون رد: أعد المحاولة (دقيقة، 5 دقائق، 30 دقيقة، ساعتين) لين 24 ساعة؛ نفس event_id ما يتكرر.",
    "",
    "تجربة سريعة من الطرفية:",
    curlPing(endpoint),
  ].join("\n");
}

const curlPing = (endpoint: string) => `curl -X POST ${endpoint} -H "Authorization: Bearer $SHAYYEK_API_KEY" -H "Content-Type: application/json" -d '{"event":"ping","event_id":"test-1"}'`;

const EVENT_AR: Record<string, string> = {
  ping: "اختبار",
  "order.created": "طلب جديد",
  "order.updated": "تحديث طلب",
  "order.deleted": "حذف طلب",
  "product.created": "منتج جديد",
  "product.updated": "تحديث منتج",
  "product.deleted": "حذف منتج",
  "products.sync": "كل المنتجات",
};

/** Messages from the store that were refused this week: hidden when there are none, folded otherwise. */
function HookLog() {
  const { data } = useAsync(() => api<{ items: Array<{ received_at: number; event: string; ref: string | null; detail: string | null }> }>("/api/stores/custom/log"), []);
  const [open, setOpen] = useState(false);
  if (!data?.items.length) return null;
  return (
    <div className="rounded-xl border border-amber-500/50 bg-amber-50 text-xs dark:bg-amber-950/30">
      <button className="flex w-full items-center justify-between gap-2 p-2.5 text-start" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>⚠️ <b>{data.items.length}</b> رسالة من متجرك انرفضت هالأسبوع</span>
        <span className="muted shrink-0 underline">{open ? "إخفاء" : "عرض السبب"}</span>
      </button>
      {open && (
        <ul className="max-h-56 divide-y divide-amber-500/30 overflow-auto border-t border-amber-500/30 text-[11px]">
          {data.items.map((x, i) => (
            <li key={i} className="p-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="font-semibold">{EVENT_AR[x.event] ?? x.event}{x.ref ? <span className="muted font-normal"> · <bdi>{x.ref}</bdi></span> : null}</span>
                <span className="muted text-[10px]">{fmtTime(x.received_at)}</span>
              </div>
              {x.detail && <div className="mt-0.5 text-red-600 [overflow-wrap:anywhere] dark:text-red-400" dir="ltr" style={{ textAlign: "left" }}>{x.detail}</div>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A picked image made into a small square logo (128 px, WebP when the browser can), as a data URL. */
async function smallLogo(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d")!;
  const k = Math.min(size / img.width, size / img.height);
  const w = img.width * k;
  const h = img.height * k;
  g.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
  const webp = c.toDataURL("image/webp", 0.85);
  return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/png");
}

/** «متجر خاص»: a store the account holder built sends its orders to Shayyek with a key. */
export function CustomStoreCard({ plan, onChange, initial }: { initial?: any; plan: boolean; onChange: () => void }) {
  const { data, reload } = useAsync(() => api<{ store: any; endpoint: string }>("/api/stores/custom"), [], initial);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [brief, setBrief] = useState(false);
  const [info, setInfo] = useState<{ name: string; domain: string; logo: string | null } | null>(null);
  if (!data) return null;
  const s = data.store;
  const saveInfo = async () => {
    if (!info) return;
    setBusy(true);
    try {
      await api("/api/stores/custom", { method: "PUT", body: { name: info.name.trim() || undefined, domain: info.domain.trim() || null, logo: info.logo } });
      toast("تم الحفظ");
      setInfo(null);
      reload();
      onChange();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  const copy = async (t: string, done: string) => {
    try {
      await navigator.clipboard.writeText(t);
      toast(done);
    } catch {
      toast("ما قدرنا ننسخ — انسخه يدويًا", "bad");
    }
  };
  const issue = async (again: boolean) => {
    if (again && !(await askConfirm({ title: "مفتاح جديد؟", message: "المفتاح الحالي يتوقف فورًا — لازم تحط الجديد في إعدادات متجرك.", confirmLabel: "أنشئ مفتاح جديد" }))) return;
    setBusy(true);
    try {
      const r = await api<{ key: string }>("/api/stores/custom", { body: {} });
      setKey(r.key);
      reload();
      onChange();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={`rounded-2xl border p-4 ${s ? "border-emerald-500/40" : "border-[var(--border)]"}`} aria-label="متجر خاص">
      <header className="flex items-center gap-3">
        {s?.avatar_url ? (
          <img src={s.avatar_url} alt="" className="size-12 shrink-0 rounded-2xl border border-[var(--border)] bg-white object-contain" />
        ) : (
          <span className="grad grid size-12 shrink-0 place-items-center rounded-2xl text-xl text-white" aria-hidden>🧩</span>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-display truncate text-base font-extrabold">{s?.name || "متجر خاص"}</div>
          <div className="muted truncate text-xs" dir="ltr" style={{ textAlign: "right" }}>{s?.domain || "API"}</div>
        </div>
        {s && plan && !info && (
          <button className="grid size-8 shrink-0 place-items-center rounded-lg text-sm hover:bg-[var(--surface-2)]" aria-label="تعديل الاسم والشعار" title="تعديل الاسم والشعار" onClick={() => setInfo({ name: s.name ?? "", domain: s.domain ?? "", logo: s.avatar_url ?? null })}>✏️</button>
        )}
        {s ? <span className="chip bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">● متصل</span> : <span className="chip surface-2 muted">غير مربوط</span>}
      </header>
      {info && (
        <div className="mt-3 space-y-2 rounded-xl border border-[var(--border)] p-2.5">
          <div className="flex items-center gap-3">
            {info.logo ? <img src={info.logo} alt="" className="size-14 rounded-2xl border border-[var(--border)] bg-white object-contain" /> : <span className="grad grid size-14 place-items-center rounded-2xl text-2xl text-white" aria-hidden>🧩</span>}
            <div className="flex flex-wrap gap-2">
              <label className="btn btn-ghost min-h-9 cursor-pointer text-xs">
                🖼️ {info.logo ? "تغيير الشعار" : "رفع شعار"}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  try {
                    setInfo({ ...info, logo: await smallLogo(f) });
                  } catch {
                    toast("ما قدرنا نقرأ الصورة", "bad");
                  }
                }} />
              </label>
              {info.logo && <button className="btn btn-ghost min-h-9 text-xs text-red-600" onClick={() => setInfo({ ...info, logo: null })}>إزالة</button>}
            </div>
          </div>
          <input className="input !min-h-9 text-sm" maxLength={60} placeholder="اسم المتجر" value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} />
          <input className="input !min-h-9 text-sm" dir="ltr" maxLength={200} placeholder="my-store.com" value={info.domain} onChange={(e) => setInfo({ ...info, domain: e.target.value })} />
          <div className="flex gap-2">
            <button className="btn btn-primary min-h-9 flex-1 text-sm" disabled={busy} onClick={saveInfo}>حفظ</button>
            <button className="btn btn-ghost min-h-9 text-sm" onClick={() => setInfo(null)}>إلغاء</button>
          </div>
        </div>
      )}
      <div className="mt-3 space-y-3">
        {key && (
          <div className="space-y-2 rounded-xl border-2 border-dashed border-violet-400 p-3">
            <div className="text-xs font-bold">🔑 مفتاحك — انسخه الحين، ما راح يطلع مرة ثانية</div>
            <code className="surface-2 block break-all rounded-lg p-2 text-[11px]" dir="ltr">{key}</code>
            <button className="btn btn-primary min-h-9 w-full text-sm" onClick={() => copy(key, "تم نسخ المفتاح — حطه في إعدادات متجرك")}>📋 نسخ المفتاح</button>
            <p className="muted text-[11px] leading-relaxed">حطه في إعدادات متجرك (متغيرات السيرفر). لا ترسله في محادثة ولا تحطه في كود الواجهة.</p>
          </div>
        )}
        {s ? (
          <>
            <dl className="muted grid grid-cols-2 gap-2 text-[11px]">
              <div><dt>المفتاح</dt><dd className="font-semibold text-[var(--text)]" dir="ltr" style={{ textAlign: "right" }}>shk_…{s.api_key_hint}</dd></div>
              <div><dt>آخر طلب وصل</dt><dd className="font-semibold text-[var(--text)]">{s.last_event_at ? fmtTime(s.last_event_at) : "لسه ما وصل شيء"}</dd></div>
            </dl>
            <HookLog key={s.last_event_at ?? 0} />
          </>
        ) : (
          <p className="muted text-xs leading-relaxed">بنيت متجرك بنفسك؟ أنشئ مفتاح، وخلّ متجرك يرسل الطلبات لشيّك — وتشتغل لك تتبّع الطلبات والتحليلات مثل سلة.</p>
        )}
        {/* Without the store in the plan there is no key, so the address and the programmer's notes are no use yet. */}
        {!plan && !s && <button className="btn btn-ghost w-full min-h-10 cursor-not-allowed text-sm opacity-60" disabled>🔒 إنشاء مفتاح الربط</button>}
        {(plan || s) && <>
        <div className="surface-2 rounded-xl p-2.5 text-[11px]">
          <div className="muted mb-1">رابط الاستقبال</div>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate" dir="ltr">{data.endpoint}</code>
            <button className="btn btn-ghost min-h-8 px-2 text-xs" onClick={() => copy(data.endpoint, "تم نسخ الرابط")}>نسخ</button>
          </div>
        </div>
        <button className="muted w-full text-center text-xs underline" onClick={() => setBrief(!brief)}>{brief ? "إخفاء" : "تعليمات للمبرمج"}</button>
        {brief && (
          <div className="space-y-2">
            <pre className="surface-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-xl p-2.5 text-[11px] leading-relaxed">{developerBrief(data.endpoint)}</pre>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn btn-ghost min-h-9 text-sm" onClick={() => copy(developerBrief(data.endpoint), "تم نسخ التعليمات")}>📋 نسخ التعليمات</button>
              <button className="btn btn-ghost min-h-9 text-sm" onClick={() => copy(curlPing(data.endpoint), "تم نسخ أمر التجربة")}>⌨️ نسخ أمر التجربة</button>
            </div>
          </div>
        )}
        </>}
        {plan && (
          <div className="flex flex-wrap gap-2">
            <button className={`btn ${s ? "btn-ghost" : "btn-primary w-full"} min-h-10 text-sm`} disabled={busy} onClick={() => issue(!!s)}>{busy ? "…" : s ? "مفتاح جديد" : "إنشاء مفتاح الربط"}</button>
            {s && (
              <button className="btn btn-danger min-h-10 text-sm" disabled={busy} onClick={async () => {
                if (!(await askConfirm({ title: "فصل المتجر الخاص؟", message: "المفتاح يتوقف ومتجرك ما يقدر يرسل طلبات. الطلبات المحفوظة تبقى في التحليل.", confirmLabel: "فصل", danger: true }))) return;
                await api("/api/stores/custom", { method: "DELETE" });
                setKey(null);
                toast("تم فصل المتجر الخاص");
                reload();
                onChange();
              }}>فصل</button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
