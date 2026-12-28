import { askConfirm, askChoice } from "../components/Confirm";
import { BrandTile } from "../components/BrandLogos";
import { useEffect, useState } from "react";
import { api } from "../api";
import { isNative, openOAuth } from "../platform";
import { StoreConnect } from "../components/StoreConnect";
import { FacebookConnect } from "../components/FacebookConnect";
import { WhatsAppConnect } from "../components/WhatsAppConnect";
import { AccountAvatar } from "../components/UserAvatar";
import { Toggle, Alert, Badge, Card, PageHeader, Spinner, fmtTime, toast, useAsync } from "../components/ui";

export function ConnectionPage() {
  const { data, loading, error, reload } = useAsync(() => api("/api/account"), []);
  const { data: me } = useAsync(() => api<{ is_owner?: boolean }>("/api/auth/me"), []);
  const [diagData, setDiagData] = useState<{ checks: Array<{ name: string; ok: boolean | null; detail?: string }> } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // How the last attempt ended (from the return page). Read once, then taken off the address: refreshing the page or
  // coming back to it later must not show an old failure.
  const [{ status, why }] = useState(() => {
    const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
    return { status: q.get("status"), why: q.get("why") };
  });
  useEffect(() => {
    if (status) history.replaceState(null, "", `${location.pathname}${location.search}#/connection`);
  }, [status]);

  if (loading && !data) return <Spinner />;
  if (error) return <Alert tone="bad">{error}</Alert>;
  const a = data.account;
  const connected = a && a.status !== "disconnected";

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(null);
    }
  };

  const connect = () =>
    run("connect", async () => {
      const r = await api<{ url: string }>("/api/account/connect", { body: { client: isNative ? "app" : "web" } });
      await openOAuth(r.url);
    });

  const missing = connected ? (data.required_scopes as string[]).filter((s) => !a.scopes.includes(s)) : [];

  return (
    <div className="space-y-4">
      <PageHeader title="الربط" subtitle={`١) حساباتك في إنستقرام وفيسبوك — أساسي لتشغيل الأتمتة · ٢) متجرك في سلة — اختياري لتحليل المبيعات والربح · Instagram API ${data.api_version}`} />
      {status === "ok" && <Alert tone="good">عاد المتصفح من Meta. الحالة أدناه مقروءة من الخادم مباشرة.</Alert>}
      {status === "error" && <ConnectFailed why={why} username={a?.status === "active" ? a.username : null} />}
      {!data.configured && <Alert tone="warn">لم تُضبط بيانات تطبيق Meta على الخادم (INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET).</Alert>}

      <Card title={<span className="flex items-center gap-2"><StepNo n={1} />ربط الحسابات <span className="muted text-xs font-normal">(أساسي لتشغيل الأتمتة)</span></span>}>
        <p className="muted mb-4 text-sm">اربط حساباتك عشان يرد شيّك تلقائيًا على التعليقات والرسائل. الربط رسمي من Meta، وما نطلب كلمة المرور.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <section className={`rounded-2xl border p-4 ${connected ? (a.status === "active" ? "border-emerald-500/40" : "border-amber-500/50") : "border-[var(--border)]"}`} aria-label="إنستقرام">
            <header className="flex items-center gap-3">
              <BrandTile brand="instagram" />
              <div className="min-w-0 flex-1">
                <div className="font-display text-base font-extrabold">إنستقرام</div>
                <div className="muted text-xs" dir="ltr" style={{ textAlign: "right" }}>Instagram</div>
              </div>
              {connected ? (
                <span className={`chip ${a.status === "active" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"}`}>{a.status === "active" ? "● متصل" : "يحتاج إعادة ربط"}</span>
              ) : <span className="chip surface-2 muted">غير مربوط</span>}
            </header>
            {connected ? (
              <div className="mt-3 space-y-3">
                <div className="surface-2 flex items-center gap-3 rounded-xl p-2.5">
                  <AccountAvatar url={a.profile_picture_url} name={a.username} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold" dir="ltr" style={{ textAlign: "right" }}>@{a.username ?? "—"}</div>
                    <div className="muted truncate text-[11px]">{a.status === "active" ? "يتجدد تلقائيًا ✓" : "أعد الربط ليرجع يتجدد"} · آخر حدث {fmtTime(a.last_webhook_at)}</div>
                  </div>
                </div>
                {a.follow_check_note && <Alert tone="warn">سبب تعذر التحقق من المتابعة: {a.follow_check_note}</Alert>}
                {a.last_error && <Alert tone="warn">آخر خطأ: {a.last_error}</Alert>}
                <div className="flex flex-wrap gap-2">
                  <button className="btn btn-ghost min-h-10 text-sm" onClick={connect} disabled={!!busy || !data.configured}>إعادة الربط</button>
                  <button className="btn btn-ghost min-h-10 text-sm" disabled={!!busy} onClick={() => run("sub", async () => { await api("/api/account/resubscribe", { body: {} }); toast("تم تفعيل استقبال التعليقات والرسائل"); reload(); })}>تفعيل الاستقبال</button>
                  <button className="btn btn-ghost min-h-10 text-sm" disabled={!!busy} onClick={() => run("ref", async () => { await api("/api/account/refresh-token", { body: {} }); toast("تم تجديد التفويض"); reload(); })}>تجديد التفويض</button>
                  <button className="btn btn-ghost min-h-10 text-sm" disabled={!!busy} onClick={() => run("diag", async () => setDiagData(await api("/api/account/diagnostics")))}>تشخيص</button>
                  <button
                    className="btn btn-danger min-h-10 text-sm"
                    disabled={!!busy}
                    onClick={() =>
                      run("disc", async () => {
                        const choice = await askChoice({
                          title: "فصل حساب إنستقرام؟",
                          message: "تتوقف الأتمتة وتُلغى المهام المعلّقة ويُحذف التفويض. تقدر تربط نفس الحساب من جديد في أي وقت — ربط حساب إنستقرام ثاني يحتاج موافقة الإدارة.",
                          choices: [
                            { label: "فصل الحساب فقط (نحتفظ بالسجل)", value: "keep" },
                            { label: "فصل وحذف بيانات المتفاعلين والمسارات", value: "purge", danger: true },
                          ],
                        });
                        if (!choice) return;
                        await api("/api/account/disconnect", { body: { purge: choice === "purge" } });
                        toast("تم فصل الحساب");
                        reload();
                      })
                    }
                  >
                    فصل
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <p className="muted text-xs leading-relaxed">حسابك لازم يكون <b>احترافي</b> (أعمال أو صانع محتوى). من تطبيق إنستقرام: الإعدادات ← نوع الحساب والأدوات ← «التبديل إلى حساب احترافي» ← «أعمال». مجاني.</p>
                <button className="btn btn-primary w-full" onClick={connect} disabled={!!busy || !data.configured}>{busy === "connect" ? "…" : "ربط حساب إنستقرام"}</button>
              </div>
            )}
          </section>
          <FacebookConnect isOwner={!!me?.is_owner} />
          <WhatsAppConnect isOwner={!!me?.is_owner} />
        </div>
        {connected && me?.is_owner && (
          <div className="mt-4 rounded-2xl border border-amber-300/60 px-4 py-1 dark:border-amber-800/60">
            <Toggle
              checked={!!a.follow_gate_allowed}
              disabled={!!busy}
              onChange={(v) =>
                run("gate", async () => {
                  if (v && !(await askConfirm({ title: "تفعيل شرط المتابعة الإلزامي؟", message: "معيار Meta للسبام يمنع ربط المحتوى بالمتابعة، والمخاطرة على هذا الحساب تتحملها أنت. لا تعرضه في مراجعة Meta ولا تفعّله لحسابات العملاء.", confirmLabel: "أفهم المخاطرة — فعّل", danger: true }))) return;
                  await api("/api/account/follow-gate", { body: { allowed: v } });
                  toast(v ? "تم السماح بشرط المتابعة لهذا الحساب" : "أُوقف شرط المتابعة — الأتمتة تُرسل المحتوى للجميع");
                  reload();
                })
              }
              label="السماح بشرط المتابعة الإلزامي (لحساباتك فقط)"
              description="عند الإيقاف: أي أتمتة عليها الشرط ترسل المحتوى للجميع مباشرة. باقي الأتمتة تستخدم الدعوة الاختيارية."
            />
          </div>
        )}
      </Card>

      {diagData && (
        <Card title="نتيجة التشخيص">
          <ul className="space-y-2">
            {diagData.checks.map((c) => (
              <li key={c.name} className="flex items-start gap-2">
                <span>{c.ok === true ? "✅" : c.ok === false ? "❌" : "⚪"}</span>
                <span><b>{c.name}</b>{c.detail && <span className="muted"> — {c.detail}</span>}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <StoreConnect />

      {/* Missing permissions: the only thing left of the permissions box (the list and the Meta settings are not shown). */}
      {missing.length > 0 && <Alert tone="warn">صلاحيات ناقصة: {missing.join(", ")} — أعد الربط ووافق عليها.</Alert>}
    </div>
  );
}

function StepNo({ n }: { n: number }) {
  return <span className="grad grid size-6 shrink-0 place-items-center rounded-full text-xs font-extrabold text-white" aria-hidden>{n}</span>;
}

const PERSONAL = <>أكثر سبب شائع: حساب إنستقرام <b>شخصي</b> — حوّله إلى «احترافي» (الإعدادات ← نوع الحساب والأدوات ← التبديل إلى حساب احترافي) ثم أعد المحاولة.</>;

/** Why the last attempt didn't finish. With an account already connected it isn't a failure to fix: it still works. */
function ConnectFailed({ why, username }: { why: string | null; username: string | null }) {
  const reason =
    why === "owned" ? <>هذا الحساب مربوط بعميل ثاني في شيّك — راسل الدعم.</>
    : why === "locked" ? <>اشتراكك مربوط بحساب إنستقرام ثاني. أرسلنا طلب التغيير للإدارة، وبنبلغك أول ما يتوافق عليه.</>
    : why === "expired" ? <>رابط الربط انتهى أو انفتح مرتين — اضغط «ربط» وجرّب من جديد.</>
    : why === "canceled" ? <>انلغى الربط أو ما انعطت الصلاحيات. لو ما ألغيته بنفسك: {PERSONAL}</>
    : why === "meta" ? PERSONAL
    : <>جرّب مرة ثانية، وإذا تكرر راسل الدعم.</>;
  // The others are about another account, or not about Instagram: always said.
  if (username && (why === "expired" || why === "canceled" || why === "meta"))
    return <Alert tone="good">حسابك <b dir="ltr">@{username}</b> متصل ✅ آخر محاولة ربط ما اكتملت، بس ما أثرت عليه.</Alert>;
  return <Alert tone="bad">لم يكتمل الربط. {reason}</Alert>;
}
