import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../api";
import { isNative, openOAuth, PLAY_BUILD } from "../platform";
import { BrandLogo } from "./Brand";
import { BrandTile } from "./BrandLogos";
import { ConnectFailed } from "./ConnectFailed";
import { Icon } from "./Icon";
import { CustomStoreCard, SallaLogo, ZidLogo } from "./StoreConnect";
import { Alert, Spinner, toast } from "./ui";

type Key = "instagram" | "facebook" | "whatsapp";
export type StartChannel = { key: Key; allowed: boolean };

const PENDING = "shayyek.start";
type Step = Key | "store" | "done";
const STEPS = ["instagram", "facebook", "whatsapp", "store", "done"];

/** Where the customer is in the start screen (kept for an hour): coming back from Meta or Salla continues there. */
export function pendingStart(): Step | null {
  try {
    const [step, at] = (localStorage.getItem(PENDING) ?? "").split(":");
    return STEPS.includes(step) && Date.now() - Number(at) < 3_600_000 ? (step as Step) : null;
  } catch {
    return null;
  }
}
const setPending = (step: Step) => {
  try {
    localStorage.setItem(PENDING, `${step}:${Date.now()}`);
  } catch { /* storage blocked: the customer comes back to the connection page */ }
};
export const clearStart = () => {
  try {
    localStorage.removeItem(PENDING);
  } catch { /* nothing was kept */ }
};

const INFO: Record<Key, { name: string; desc: string; title: string; sub: string; connect: string; first: string; points: Array<[string, string]> }> = {
  instagram: {
    name: "إنستقرام",
    desc: "رد تلقائي على التعليقات والرسائل والستوري",
    title: "اربط إنستقرام",
    sub: "بحسابك في إنستقرام، وتبدأ الردود التلقائية.",
    connect: "/api/account/connect",
    first: "/campaigns/new",
    points: [["حساب احترافي", "أعمال أو صانع محتوى، والتحويل مجاني"], ["دقيقة وحدة", "توافق على الصلاحيات في Meta وترجع هنا"], ["تفصله متى ما تبي", "من صفحة الربط"]],
  },
  facebook: {
    name: "فيسبوك",
    desc: "رد تلقائي على تعليقات صفحتك وماسنجر",
    title: "اربط فيسبوك",
    sub: "بصفحة تديرها في فيسبوك.",
    connect: "/api/facebook/connect",
    first: "/campaigns/fb/new",
    points: [["صفحة فيسبوك", "الربط للصفحات، مو للحساب الشخصي"], ["دقيقة وحدة", "تختار الصفحة في Meta وترجع هنا"], ["تفصلها متى ما تبي", "من صفحة الربط"]],
  },
  whatsapp: {
    name: "واتساب",
    desc: "رد على عملائك من رقم متجرك",
    title: "اربط واتساب",
    sub: "برقم متجرك في واتساب للأعمال.",
    connect: "/api/whatsapp/signup",
    first: "/campaigns",
    points: [["رقم واتساب للأعمال", "رقم متجرك، مو رقمك الشخصي"], ["عبر Meta", "تسجّل الرقم في صفحة Meta وترجع هنا"], ["تفصله متى ما تبي", "من صفحة الربط"]],
  },
};

function Steps({ labels, at }: { labels: string[]; at: number }) {
  return (
    <ol className="flex items-start justify-center gap-1 sm:gap-3" aria-label="الخطوات">
      {labels.map((l, i) => (
        <li key={l} className="flex items-start gap-1 sm:gap-3" aria-current={i === at ? "step" : undefined}>
          {i > 0 && <span className="mt-3.5 h-0.5 w-4 bg-violet-500/30 sm:w-11" aria-hidden />}
          <span className={`font-display flex flex-col items-center gap-1 whitespace-nowrap text-xs font-bold sm:flex-row sm:gap-2 sm:text-sm ${i < at ? "text-emerald-700 dark:text-emerald-400" : i === at ? "text-violet-700 dark:text-violet-300" : "muted"}`}>
            <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs ${i < at ? "bg-emerald-600 text-white" : i === at ? "bg-violet-600 text-white" : "surface-2"}`} aria-hidden>
              {i < at ? <Icon name="check" size={14} /> : i + 1}
            </span>
            {l}
          </span>
        </li>
      ))}
    </ol>
  );
}

type Loaded = { channels: StartChannel[]; linked: Partial<Record<Key, string>>; storePlan: boolean; salla: boolean; stores: Array<{ platform: string; name: string | null }> };

/** One row to press: a platform or a store. */
function Choice({ icon, name, desc, tag, done, soon, onClick }: { icon: ReactNode; name: string; desc: string; tag?: string; done?: boolean; soon?: boolean; onClick?: () => void }) {
  const body = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <b className="font-display text-base font-extrabold">{name}</b>
          {tag && <span className="chip bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">{tag}</span>}
        </span>
        <span className="muted block text-[13px] leading-relaxed" dir="auto" style={{ textAlign: "right" }}>{desc}</span>
      </span>
      {done ? <span className="chip bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">✓ مربوط</span> : !soon && <span className="muted text-xl" aria-hidden>‹</span>}
    </>
  );
  const cls = "flex w-full min-w-0 items-center gap-3 rounded-2xl border p-3.5 text-right";
  if (done) return <div className={`${cls} border-emerald-500/40 bg-[var(--surface)]`}>{body}</div>;
  if (soon) return <div className={`${cls} border-dashed border-[var(--border)] opacity-60`}>{body}</div>;
  return <button type="button" className={`${cls} border-[var(--border)] bg-[var(--surface)] transition hover:border-violet-400 hover:shadow-[0_0_0_4px_rgba(139,92,246,0.1)]`} onClick={onClick}>{body}</button>;
}

/**
 * A new customer's first screens, one decision at a time instead of the whole app: choose a platform → connect it →
 * the store (when the plan has it) → the first automation. `channels` null = something is connected already.
 * What is connected always comes from the server, never from the link the customer came back with.
 */
export function Onboarding({ channels, onLeave, onRecheck }: { channels: StartChannel[] | null; onLeave: (to: string) => void; onRecheck: () => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [view, setView] = useState<"pick" | "custom" | Step>("pick");
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  // How the attempt ended (from the return page), read once.
  const [{ status, why }] = useState(() => {
    const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
    return { status: q.get("status"), why: q.get("why") };
  });
  const [failed, setFailed] = useState(status === "error");
  useEffect(() => {
    if (status) history.replaceState(null, "", `${location.pathname}${location.search}#/connection`);
  }, [status]);
  useEffect(() => {
    document.title = "ابدأ · شيّك";
  }, []);

  const leave = (to: string) => {
    clearStart();
    onLeave(to);
  };
  const go = (to: "pick" | "custom" | Step) => {
    setFailed(false);
    setHelp(false);
    if (to === "store" || to === "done") setPending(to);
    setView(to);
    window.scrollTo(0, 0);
  };

  const load = useCallback(async (): Promise<Loaded> => {
    const [acc, st, fb, wa] = await Promise.all([
      api<any>("/api/account"),
      api<any>("/api/stores").catch(() => null),
      channels ? null : api<any>("/api/facebook").catch(() => null),
      channels ? null : api<any>("/api/whatsapp").catch(() => null),
    ]);
    const linked: Loaded["linked"] = {};
    if (acc.account?.status === "active") linked.instagram = acc.account.username ? `@${acc.account.username}` : "حسابك";
    if (acc.facebook) linked.facebook = acc.facebook.name ?? "صفحتك";
    if (acc.whatsapp) linked.whatsapp = acc.whatsapp.phone ?? acc.whatsapp.name ?? "رقمك";
    const list: StartChannel[] = channels ?? [
      { key: "instagram", allowed: true },
      ...(fb?.open && fb.configured ? [{ key: "facebook" as const, allowed: !!fb.allowed }] : []),
      ...(wa?.open && wa.configured ? [{ key: "whatsapp" as const, allowed: !!wa.allowed }] : []),
    ];
    return {
      // The Play version does not offer upgrades: platforms outside the plan are left out there.
      channels: list.filter((c) => c.allowed || !PLAY_BUILD),
      linked,
      storePlan: !!st?.plan,
      salla: !!st?.salla_configured,
      stores: (st?.stores ?? []).filter((s: any) => s.status === "active").map((s: any) => ({ platform: s.platform, name: s.name ?? null })),
    };
  }, [channels]);

  useEffect(() => {
    let alive = true;
    load()
      .then((d) => {
        if (!alive) return;
        const at = pendingStart();
        const key = at && at in INFO ? (at as Key) : null;
        if (!Object.keys(d.linked).length) {
          // Nothing connected and nothing to offer (skipped, or disconnected since): the normal app.
          if (!channels) return leave("/connection");
          setView(key && d.channels.some((c) => c.key === key && c.allowed) ? key : "pick");
        } else if (key && !d.linked[key] && status === "error") setView(key);
        else if (key && !d.linked[key]) setView("pick");
        else if (d.storePlan && !d.stores.length && at !== "done") {
          setPending("store");
          setView("store");
        } else {
          setPending("done");
          setView("done");
        }
        setData(d);
      })
      .catch(() => alive && leave("/connection"));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The app: the browser was closed by hand (WhatsApp has no link back), so what got connected is read again.
  const waiting = useRef(false);
  useEffect(() => {
    if (!isNative) return;
    const on = () => {
      if (document.visibilityState !== "visible" || !waiting.current) return;
      waiting.current = false;
      onRecheck();
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [onRecheck]);

  const skip = async () => {
    setBusy(true);
    try {
      await api("/api/auth/start/skip", { body: {} });
      leave("/");
    } catch (e: any) {
      toast(e.message, "bad");
      setBusy(false);
    }
  };
  const open = async (step: Step, path: string, body: object) => {
    setBusy(true);
    try {
      const r = await api<{ url: string }>(path, { body });
      setPending(step);
      waiting.current = true;
      await openOAuth(r.url);
      // The app stays open behind the browser: the button must work again if the person comes back without finishing.
      if (isNative) setBusy(false);
    } catch (e: any) {
      waiting.current = false;
      toast(e.message, "bad");
      setBusy(false);
    }
  };
  const client = isNative ? "app" : "web";
  const connect = (key: Key) => open(key, INFO[key].connect, key === "whatsapp" ? {} : { client });

  if (!data) return <main className="p-6"><Spinner /></main>;
  const { linked, stores } = data;
  const linkedKeys = Object.keys(linked) as Key[];
  const some = linkedKeys.length > 0;
  // The next platform the customer could add now (one outside the plan is not pushed here).
  const next = data.channels.find((c) => c.allowed && !linked[c.key]);

  const labels = ["المنصة", "الربط", ...(data.storePlan ? ["المتجر"] : []), "أول أتمتة"];
  const shell = (at: number, title: ReactNode, sub: ReactNode, body: ReactNode, foot: ReactNode) => (
    <main className="flex min-h-screen flex-col items-center bg-[radial-gradient(90%_60%_at_50%_0,rgba(139,92,246,0.14),transparent)] px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-[calc(1.75rem+env(safe-area-inset-top))] text-center sm:py-12">
      <BrandLogo className="h-11" />
      <div className="mt-7"><Steps labels={labels} at={at} /></div>
      <h1 className="font-display mt-8 text-[26px] font-extrabold leading-tight sm:text-3xl">{title}</h1>
      <p className="muted mt-2 text-sm sm:text-base">{sub}</p>
      <div className="mt-6 w-full max-w-lg">{body}</div>
      <div className="mt-5 flex flex-col items-center gap-1">{foot}</div>
    </main>
  );
  const textBtn = "min-h-11 px-4 text-sm font-bold text-violet-700 dark:text-violet-300";
  const text = (label: string, onClick: () => void) => <button type="button" className={textBtn} disabled={busy} onClick={onClick}>{label}</button>;
  const after = data.storePlan && !stores.length ? "store" : "done";
  const addMore = next && (
    <Choice icon={<BrandTile brand={next.key} />} name={`اربط ${INFO[next.key].name} كمان`} desc="وترجع تكمّل من هنا" onClick={() => go("pick")} />
  );

  if (view === "store")
    return shell(
      2,
      "اربط متجرك",
      "تعرف كم طلب وربح جابت لك كل أتمتة.",
      <div className="grid gap-3">
        {failed ? <div className="text-right"><Alert tone="bad">ما اكتمل ربط المتجر. جرّب مرة ثانية، وإذا تكرر راسل الدعم.</Alert></div> : some && (
          <p className="rounded-xl bg-emerald-100 p-2.5 text-sm font-bold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">✓ تم ربط {linkedKeys.map((k) => INFO[k].name).join(" و")} <bdi>{linkedKeys.length === 1 ? linked[linkedKeys[0]] : ""}</bdi></p>
        )}
        <div className={`grid gap-3 sm:grid-cols-2 ${busy ? "pointer-events-none opacity-60" : ""}`}>
          <Choice icon={<SallaLogo />} name="سلة" desc={data.salla ? "ربط رسمي، قراءة فقط" : "قريبًا"} soon={!data.salla} onClick={() => open("store", "/api/stores/salla/connect", { client })} />
          <Choice icon={<span className="grad grid size-12 shrink-0 place-items-center rounded-2xl text-xl text-white" aria-hidden>🧩</span>} name="متجر خاص" desc="موقعك، تربطه بمفتاح" onClick={() => go("custom")} />
          <Choice icon={<ZidLogo />} name="زد" desc="قريبًا" soon />
          <Choice icon={<img src="/integrations/done.png" alt="" className="size-12 shrink-0 rounded-2xl" />} name="دن ستور" desc="قريبًا" soon />
        </div>
        {addMore}
      </div>,
      text("ما عندي متجر، كمّل ←", () => go("done")),
    );

  if (view === "custom")
    return shell(
      2,
      "اربط متجرك الخاص",
      "أنشئ مفتاح وأعطه مبرمج متجرك.",
      // Kept mounted while the state is read again: the key is shown once only.
      <div className="rounded-2xl bg-[var(--surface)] text-right"><CustomStoreCard plan onChange={() => void load().then(setData, () => undefined)} /></div>,
      <>
        {stores.length > 0 && <button type="button" className="btn btn-primary min-h-12 px-8" onClick={() => go("done")}>كمّل لأول أتمتة</button>}
        {text("→ رجوع", () => go(stores.length ? "done" : "store"))}
      </>,
    );

  if (view === "done")
    return shell(
      labels.length - 1,
      "جاهز! سوّ أول أتمتة",
      "تختار المنشور، والكلمة اللي يكتبها المتابع، والرد اللي يوصله.",
      <div className="grid gap-3">
        <ul className="card space-y-3 p-4 text-right">
          {linkedKeys.map((k) => (
            <li key={k} className="flex items-center gap-3"><BrandTile brand={k} size={38} /><span className="min-w-0"><b className="block text-sm">{INFO[k].name} مربوط ✓</b><span className="muted block truncate text-[13px]" dir="auto" style={{ textAlign: "right" }}>{linked[k]}</span></span></li>
          ))}
          {stores.map((s) => (
            <li key={s.platform} className="flex items-center gap-3"><Icon name="check" size={20} className="mx-2 text-emerald-600 dark:text-emerald-400" /><span className="min-w-0"><b className="block text-sm">المتجر مربوط ✓</b><span className="muted block truncate text-[13px]">{s.name ?? (s.platform === "salla" ? "متجر سلة" : "متجر خاص")}</span></span></li>
          ))}
        </ul>
        <button type="button" className="btn btn-primary min-h-12 w-full text-base" onClick={() => leave(INFO[linkedKeys[0]]?.first ?? "/campaigns")}>أنشئ أول أتمتة</button>
        {addMore}
      </div>,
      <>
        {after === "store" && text("→ ربط المتجر", () => go("store"))}
        {text("خذني للرئيسية", () => leave("/"))}
      </>,
    );

  if (view === "pick")
    return shell(
      0,
      some ? "تبغى تضيف منصة ثانية؟" : "وين تبغى تبدأ؟",
      some ? "اختر اللي بعدها، أو كمّل." : data.channels.length > 1 ? "اختر وحدة، وتقدر تضيف الباقي بعدين." : "اربط حسابك وخل شيّك يرد عنك.",
      <div className="grid gap-3">
        {data.channels.map((c) => (
          <Choice
            key={c.key}
            icon={<BrandTile brand={c.key} />}
            name={INFO[c.key].name}
            desc={linked[c.key] ?? INFO[c.key].desc}
            tag={c.allowed ? undefined : "الباقة الاحترافية"}
            done={!!linked[c.key]}
            onClick={() => (c.allowed ? go(c.key) : leave("/subscription"))}
          />
        ))}
      </div>,
      some ? text(after === "store" ? "لا، كمّل للمتجر ←" : "لا، كمّل ←", () => go(after)) : text("تخطي الحين", skip),
    );

  const info = INFO[view];
  return shell(
    1,
    info.title,
    info.sub,
    <div className="mx-auto max-w-md space-y-3">
      {failed && <div className="text-right"><ConnectFailed why={view === "instagram" ? why : null} username={null} /></div>}
      <ul className="card space-y-3 p-4 text-right">
        {info.points.map(([t, d]) => (
          <li key={t} className="flex gap-3">
            <Icon name="check" size={18} className="mt-0.5 text-emerald-600 dark:text-emerald-400" />
            <span><b className="block text-sm">{t}</b><span className="muted text-[13px]">{d}</span></span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn btn-primary min-h-12 w-full text-base" disabled={busy} onClick={() => connect(view)}>{busy ? "…" : "اربط عبر Meta"}</button>
      <p className="surface-2 flex items-center justify-center gap-2 rounded-xl p-2.5 text-xs"><Icon name="lock" size={15} />الربط رسمي من Meta، وما نطلب كلمة مرورك</p>
      {view === "instagram" && (
        <div>
          <button type="button" className={textBtn} aria-expanded={help} onClick={() => setHelp(!help)}>حسابي شخصي، وش أسوي؟</button>
          {help && (
            <p className="card p-4 text-right text-sm leading-loose">
              من تطبيق إنستقرام: الإعدادات ← نوع الحساب والأدوات ← «التبديل إلى حساب احترافي» ← «أعمال». مجاني، وبعدها ارجع هنا واضغط «اربط عبر Meta».
            </p>
          )}
        </div>
      )}
    </div>,
    text("→ رجوع", () => go("pick")),
  );
}
