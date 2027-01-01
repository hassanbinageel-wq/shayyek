import { NewAutomationButton } from "./components/NewAutomation";
import { autoAskNative, disablePush, initNativePush } from "./lib/push";
import { PhonePrompt } from "./components/PhoneInput";
import { PushPrompt } from "./components/PushPrompt";
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type AnchorHTMLAttributes, type ComponentType, type ReactNode } from "react";
import { api, setCsrf, setUnauthorizedHandler } from "./api";
import { deviceToken, initNative, isNative, PLAY_BUILD, setStatusBarDark, watchNetwork } from "./platform";
import { Alert, Modal, Spinner, ToastHost, setTipsShown, setTz, tipsShown, toast } from "./components/ui";
import { FEATURE_LABELS, type PlanLimits } from "../shared/plans";
import { enableBio, takeBioOffer } from "./lib/biometric";
import { Icon } from "./components/Icon";
import { MoreMenu } from "./components/MoreMenu";
import { NotificationBell } from "./components/NotificationBell";
import { HelpWidget, IncidentBanner, useSupportCenter } from "./components/HelpWidget";
import { PromoLayer } from "./components/Promos";
import { extraNote, messagesUsed, subscriptionLeft, usageBarStyle } from "./lib/messagesBar";
import { Onboarding, clearStart, pendingStart, type StartChannel } from "./components/Onboarding";
import { BrandLogo } from "./components/Brand";
import { AccountAvatar } from "./components/UserAvatar";
import { FacebookLogo, InstagramLogo, WhatsAppLogo } from "./components/BrandLogos";
import { LoginPage } from "./pages/Login";
import { canOpenPage } from "../shared/staff";
import { connectBackQuery, readConnectBack } from "../shared/connectback";
import { hasPerm, setMe } from "./lib/me";
import { askConfirm } from "./components/Confirm";
import { clearCache } from "./lib/cache";
import { clearAllDrafts } from "./lib/wizardDraft";
import { LockedPage } from "./components/LockedPage";
import { LOCKED_PAGES } from "./lib/locked";
import { DashboardPage } from "./pages/Dashboard";
import { CampaignsPage } from "./pages/Campaigns";

// Every other screen loads on first visit, so sign-in and the dashboard download only what they need.
// A tab left open across a release may ask for a chunk that no longer exists: reload once to get the new files.
const lazyPage = <K extends string>(load: () => Promise<Record<K, ComponentType<any>>>, name: K) =>
  lazy(() =>
    load().then(
      (m) => {
        try { sessionStorage.removeItem("hsn.chunkReload"); } catch { /* storage blocked */ }
        return { default: m[name] };
      },
      (e) => {
        let again = false;
        try { again = !sessionStorage.getItem("hsn.chunkReload"); sessionStorage.setItem("hsn.chunkReload", "1"); } catch { /* storage blocked */ }
        if (again) location.reload();
        throw e;
      },
    ),
  );
const ConnectionPage = lazyPage(() => import("./pages/Connection"), "ConnectionPage");
const CampaignWizard = lazyPage(() => import("./pages/CampaignWizard"), "CampaignWizard");
const FacebookWizard = lazyPage(() => import("./pages/FacebookWizard"), "FacebookWizard");
const FacebookStatsPage = lazyPage(() => import("./pages/FacebookStats"), "FacebookStatsPage");
const CampaignStatsPage = lazyPage(() => import("./pages/CampaignStats"), "CampaignStatsPage");
const InboxPage = lazyPage(() => import("./pages/Inbox"), "InboxPage");
const QuickRepliesPage = lazyPage(() => import("./pages/Inbox"), "QuickRepliesPage");
const DrawsHomePage = lazyPage(() => import("./pages/Draws"), "DrawsHomePage");
const VideoStylePage = lazyPage(() => import("./components/VideoStyle"), "VideoStylePage");
const DrawPage = lazyPage(() => import("./pages/Draws"), "DrawPage");
const CardDesignsPage = lazyPage(() => import("./pages/CardDesigns"), "CardDesignsPage");
const WheelsPage = lazyPage(() => import("./pages/Wheels"), "WheelsPage");
const OrderTrackingPage = lazyPage(() => import("./pages/Store"), "OrderTrackingPage");
const TemplatesPage = lazyPage(() => import("./pages/Templates"), "TemplatesPage");
const WaTemplatesPage = lazyPage(() => import("./pages/WaTemplates"), "WaTemplatesPage");
const LogsPage = lazyPage(() => import("./pages/Logs"), "LogsPage");
const SimulatorPage = lazyPage(() => import("./pages/Simulator"), "SimulatorPage");
const OwnerPage = lazyPage(() => import("./pages/Owner"), "OwnerPage");
const UsagePage = lazyPage(() => import("./pages/Usage"), "UsagePage");
const StorePage = lazyPage(() => import("./pages/Store"), "StorePage");
const ReportPage = lazyPage(() => import("./pages/Report"), "ReportPage");
const SupportPage = lazyPage(() => import("./pages/Support"), "SupportPage");
const OwnerSupportPage = lazyPage(() => import("./pages/Support"), "OwnerSupportPage");
const SubscriptionPage = lazyPage(() => import("./pages/Subscription"), "SubscriptionPage");
const SettingsPage = lazyPage(() => import("./pages/Settings"), "SettingsPage");
const DownloadPage = lazyPage(() => import("./pages/Download"), "DownloadPage");
const AnalyticsPage = lazyPage(() => import("./pages/Analytics"), "AnalyticsPage");
const SchedulePage = lazyPage(() => import("./pages/Schedule"), "SchedulePage");
const StaffPage = lazyPage(() => import("./pages/Staff"), "StaffPage");

// ---------------- tiny hash router ----------------
// «/login» is the sign-in box on the public page, not a page inside the app: signed in, it is the home page.
const hashRoute = () => {
  const r = location.hash.replace(/^#/, "").split("?")[0] || "/";
  return r === "/login" ? "/" : r;
};
export function useRoute(): string {
  const [route, setRoute] = useState(hashRoute);
  useEffect(() => {
    const h = () => setRoute(hashRoute());
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  return route;
}
export function navigate(to: string) {
  location.hash = to;
}
export function Link({ to, children, ...rest }: { to: string; children: ReactNode } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  return (
    <a href={`#${to}`} {...rest}>
      {children}
    </a>
  );
}

// ---------------- theme ----------------
// Light is the default. Dark is only by the person's own choice (the moon button at the top), never from the
// phone's or computer's setting. Saved on this device. The public site and the login page stay light.
export type Theme = "light" | "dark";
const THEME_KEY = "hsn_theme";
const savedTheme = (): Theme => {
  try {
    return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
};
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, set] = useState<Theme>(savedTheme);
  const setTheme = (t: Theme) => {
    set(t);
    try {
      if (t === "dark") localStorage.setItem(THEME_KEY, "dark");
      else localStorage.removeItem(THEME_KEY);
    } catch {
      /* ignore */
    }
  };
  return [theme, setTheme];
}
function applyTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#000000" : "#6d28d9");
  void setStatusBarDark(dark);
}

const NAV_GROUPS: Array<{ title: string; items: Array<{ to: string; label: string; icon: string }> }> = [
  { title: "عام", items: [
    { to: "/", label: "الرئيسية", icon: "home" },
    { to: "/campaigns", label: "الأتمتة", icon: "target" },
    { to: "/schedule", label: "الجدولة", icon: "calendar" },
    { to: "/draws", label: "السحوبات", icon: "gift" },
    { to: "/inbox", label: "الرسائل", icon: "inbox" },
    { to: "/quick-replies", label: "الردود السريعة", icon: "quickreply" },
    { to: "/store", label: "المتجر", icon: "bag" },
    { to: "/analytics", label: "التحليلات", icon: "chart" },
  ] },
  { title: "الأدوات", items: [
    { to: "/templates", label: "القوالب", icon: "puzzle" },
    { to: "/simulator", label: "المحاكاة", icon: "flask" },
    { to: "/logs", label: "السجل", icon: "list" },
  ] },
  { title: "الحساب", items: [
    { to: "/connection", label: "الربط", icon: "link" },
    { to: "/settings", label: "الإعدادات", icon: "settings" },
    { to: "/staff", label: "المستخدمين", icon: "users" },
    // Not in the Google Play app (Play does not allow pointing to app downloads outside the store).
    ...(PLAY_BUILD ? [] : [{ to: "/download", label: "تنزيل التطبيق", icon: "smartphone" }]),
  ] },
];
/** Customers only: their subscription page. */
const SUBSCRIPTION_ITEM = { to: "/subscription", label: "اشتراكي", icon: "zap" };
/** Customers only: support conversations with the service owner. */
const SUPPORT_ITEM = { to: "/support", label: "مركز الدعم", icon: "msg" };
/** Owner-only section (customers management). */
const OWNER_GROUP = { title: "الإدارة", items: [{ to: "/owner", label: "العملاء", icon: "users" }, { to: "/owner-support", label: "الدعم", icon: "msg" }, { to: "/usage", label: "الاستهلاك", icon: "gauge" }] };
const NAV = [...NAV_GROUPS, OWNER_GROUP].flatMap((g) => g.items).concat(SUBSCRIPTION_ITEM, SUPPORT_ITEM);
const MOBILE_TABS = ["/", "/campaigns", "/inbox"];

export function App() {
  const route = useRoute();
  const [theme, setTheme] = useTheme();
  const [tips, setTips] = useState(() => {
    const on = tipsShown();
    document.documentElement.classList.toggle("hide-tips", !on);
    return on;
  });
  const [auth, setAuth] = useState<"loading" | "in" | "out">("loading");
  useEffect(() => applyTheme(auth === "in" && theme === "dark"), [auth, theme]);
  const [username, setUsername] = useState("");
  const [isOwner, setIsOwner] = useState(false);
  const supportCenter = useSupportCenter();
  // A staff login sees only the sections the account holder gave it (the server enforces the same).
  const [role, setRole] = useState<"owner" | "staff">("owner");
  const [needsPhone, setNeedsPhone] = useState(false);
  // The first screen of a new customer (choose a platform, connect it); null = nothing to show.
  const [start, setStart] = useState<StartChannel[] | null>(null);
  // Choosing a Facebook Page, or claiming a store installed from Salla: that happens on the connection page.
  const picking = useRef(false);
  useEffect(() => {
    // A Facebook Page was picked on the connection page: back to the start screen, one step further.
    const on = () => {
      picking.current = false;
      setStart(null);
      setRefreshKey((k) => k + 1);
    };
    window.addEventListener("shayyek:linked", on);
    return () => window.removeEventListener("shayyek:linked", on);
  }, []);
  const [perms, setPerms] = useState<string[]>([]);
  const can = (to: string) => canOpenPage(to, role, perms);
  const [sub, setSub] = useState<{ active: boolean; expires_at: number | null; reason?: string } | null>(null);
  // Customers: "تنزيل التطبيق" goes straight to the stable download link the owner controls.
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [limits, setLimits] = useState<PlanLimits | null>(null);
  // "Your plan does not include …" box (from a locked menu item or any 403 plan error from the API).
  const [blocked, setBlocked] = useState<string | null>(null);
  // Android app: "turn on fingerprint sign-in?" right after a password sign-in.
  const [bioOffer, setBioOffer] = useState<{ username: string; password: string } | null>(null);
  const [bioBusy, setBioBusy] = useState(false);
  useEffect(() => {
    const on = () => {
      const offer = takeBioOffer();
      if (offer) setBioOffer(offer);
    };
    window.addEventListener("hsn:bio-offer", on);
    return () => window.removeEventListener("hsn:bio-offer", on);
  }, []);
  useEffect(() => {
    const on = (e: Event) => setBlocked((e as CustomEvent<{ message: string }>).detail.message);
    window.addEventListener("hsn:plan-blocked", on);
    return () => window.removeEventListener("hsn:plan-blocked", on);
  }, []);
  // The box belongs to the page that raised it: moving to another page closes it.
  useEffect(() => setBlocked(null), [route]);
  // A push that arrives while the app is open: shown as a message, and the bell refreshes.
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ title?: string; body?: string }>).detail;
      toast([d.title, d.body].filter(Boolean).join(" — ") || "إشعار جديد", "info");
    };
    window.addEventListener("shayyek:push", on);
    return () => window.removeEventListener("shayyek:push", on);
  }, []);
  // The subscription page shares the fresh status, so the "expired" banner goes away right after renewing.
  useEffect(() => {
    const on = (e: Event) => {
      const x = (e as CustomEvent<{ active?: boolean; expires_at?: number | null; reason?: string } | undefined>).detail;
      if (x && typeof x.active === "boolean") setSub({ active: x.active, expires_at: x.expires_at ?? null, reason: x.reason });
    };
    window.addEventListener("shayyek:usage", on);
    return () => window.removeEventListener("shayyek:usage", on);
  }, []);
  // Android app: a tap on a push notification opens its page; a renewed device token is re-registered.
  useEffect(() => {
    if (auth === "in") void initNativePush().then(autoAskNative).catch(() => undefined);
  }, [auth]);
  const [online, setOnline] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  // «المزيد»: this login's own big cards (null = the original ones).
  const [pins, setPins] = useState<string[] | null>(null);
  const [planName, setPlanName] = useState<string | null>(null);
  const menuRef = useRef(false);
  menuRef.current = menuOpen;
  const [refreshKey, setRefreshKey] = useState(0);

  const checkAuth = useCallback(async () => {
    try {
      if (isNative && !(await deviceToken.get())) return setAuth("out");
      const me = await api<{ username: string; csrf_token?: string; is_owner?: boolean; role?: "owner" | "staff"; perms?: string[]; platforms?: string[] | null; display_name?: string | null; needs_phone?: boolean; start?: StartChannel[] | null; menu_pins?: string[] | null }>("/api/auth/me");
      setPins(me.menu_pins ?? null);
      setNeedsPhone(!!me.needs_phone);
      setStart(me.start ?? null);
      setCsrf(me.csrf_token);
      setUsername(me.role === "staff" && me.display_name ? me.display_name : me.username);
      setIsOwner(!!me.is_owner);
      setRole(me.role ?? "owner");
      setPerms(me.perms ?? []);
      setMe({ username: me.username, role: me.role ?? "owner", perms: me.perms ?? [], platforms: me.platforms ?? null, display_name: me.display_name ?? null, is_owner: !!me.is_owner, wa: undefined });
      if (me.role === "staff") {
        setSub(null);
        setLimits(null);
      } else if (!me.is_owner)
        api<any>("/api/subscription")
          .then((x) => {
            setSub({ active: x.active, expires_at: x.expires_at, reason: x.reason });
            setDownloadUrl(x.app_download_url ?? null);
            setLimits(x.active ? x.limits : null);
            setPlanName(x.active ? x.plan?.name ?? null : null);
          })
          .catch(() => undefined);
      else {
        setSub(null);
        setLimits(null);
        // The owner's "تنزيل التطبيق" downloads the APK directly too.
        api<{ app_download_url?: string | null }>("/api/public/branding").then((b) => setDownloadUrl(b.app_download_url ?? null), () => setDownloadUrl(null));
      }
      setAuth("in");

      api<{ settings: { timezone?: string } }>("/api/settings")
        .then((s) => setTz(s.settings.timezone ?? "Asia/Riyadh"))
        .catch(() => undefined);
    } catch (e: any) {
      setAuth(e?.status === 0 ? "in" : "out");
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setAuth("out"));
    checkAuth();
    watchNetwork(setOnline);
    initNative({
      onDeepLink: (url) => {
        // OAuth finished in the system browser — re-read the real state from the server.
        const back = readConnectBack(url);
        navigate(back.status === "error" ? `/connection?${connectBackQuery(false, back.why ?? undefined, back.account)}` : "/connection");
        void checkAuth().then(() => setRefreshKey((k) => k + 1));
      },
      onBack: () => {
        if (menuRef.current) {
          setMenuOpen(false);
          return true;
        }
        if ((location.hash || "#/") !== "#/") {
          history.back();
          return true;
        }
        return false;
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (auth === "out") clearCache(); }, [auth]);
  useEffect(() => setMenuOpen(false), [route]);
  const [flash, setFlash] = useState(false);
  const usageAt = useRef<{ at: number; req: any }>({ at: 0, req: null });
  const [shell, setShell] = useState<{ account?: any; unread: number; usagePct?: number; usageUsed?: number; usagePaid?: boolean; cycle?: { used: number; limit: number | null; extra: number; expires_at?: number | null } | null }>({ unread: 0 });
  useEffect(() => {
    if (auth !== "in") return;
    let alive = true;
    const load = () => {
      Promise.all([
        api<any>("/api/account").then((r) => (setMe({ wa: !!r.whatsapp }), { ...(r.account ?? {}), ig: r.account?.status === "active", fb: r.facebook ?? null, wa: r.whatsapp ?? null })).then((account) => { if (alive) setShell((s) => ({ ...s, account })); }).catch(() => undefined),
        api<{ unread: number }>("/api/inbox-unread").then((r) => r.unread).catch(() => 0),
        // The usage bar changes slowly: asked at most every 10 minutes (its counts read many rows).
        isOwner && Date.now() - usageAt.current.at > 600_000
          ? api<any>("/api/usage").then((r) => {
              // Workers Paid: this billing cycle's requests against the plan; free plan: today's estimate.
              const req = r.paid ? (r.paid.requests_month == null ? null : { used: r.paid.requests_month, limit: r.paid.limit, pct: (r.paid.requests_month / r.paid.limit) * 100, paid: true }) : r.usage?.requests;
              usageAt.current = { at: Date.now(), req };
              return req;
            }).catch(() => null)
          : Promise.resolve(isOwner ? usageAt.current.req : null),
        isOwner ? Promise.resolve(null) : api<any>("/api/cycle").catch(() => null),
      ]).then(([, unread, req, cycle]) => alive && setShell((s) => ({ account: s.account, unread, usagePct: req?.pct, usageUsed: req?.used, usagePaid: !!req?.paid, cycle: cycle?.used == null ? null : cycle })));
    };
    load();
    // Kept current: on every page change, when the app comes back to the screen, when a page saw newer usage
    // (event "shayyek:usage"), and every minute (not faster: every open app counts against the free requests).
    const t = setInterval(load, 60_000);
    const onShow = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("shayyek:usage", load);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("shayyek:usage", load);
    };
  }, [auth, isOwner, route]);

  if (auth === "loading") return <div className="p-6"><Spinner /></div>;
  if (auth === "out") return <LoginPage onDone={checkAuth} />;

  // A new customer: the start screen instead of the app, on the home page and when coming back from Meta or Salla.
  if (route !== "/connection") picking.current = false;
  else if (/[?&](fb_pick|claim)=/.test(location.hash)) picking.current = true;
  const going = !!pendingStart();
  if (role === "owner" && !isOwner && !picking.current && ((route === "/" && (start || going)) || (route === "/connection" && going)))
    return (
      <>
        {needsPhone && <PhonePrompt onDone={() => setNeedsPhone(false)} />}
        <Onboarding
          key={refreshKey}
          channels={start}
          onRecheck={() => void checkAuth().then(() => setRefreshKey((k) => k + 1))}
          onLeave={(to) => {
            setStart(null);
            navigate(to);
            setRefreshKey((k) => k + 1); // already on that page: still leaves the start screen
          }}
        />
        <ToastHost />
      </>
    );

  const logout = async () => {
    if (!(await askConfirm({ title: "تسجيل الخروج من حسابك؟", confirmLabel: "خروج", cancelLabel: "إلغاء", danger: true }))) return;
    // This device stops getting the account's notifications (the next person to sign in here must not see them).
    await disablePush().catch(() => undefined);
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => undefined);
    await deviceToken.clear();
    clearStart();
    clearAllDrafts();
    setCsrf(null);
    setAuth("out");
  };

  let page: ReactNode;
  const noAccess = !can(route);
  const m = route.match(/^\/campaigns\/(new|\d+)$/);
  const mfb = route.match(/^\/campaigns\/fb\/(new|\d+)$/);
  const mfbs = route.match(/^\/campaigns\/fb\/(\d+)\/stats$/);
  const ms = route.match(/^\/campaigns\/(\d+)\/stats$/);
  const md = route.match(/^\/campaigns\/(\d+)\/draws$/);
  const mdr = route.match(/^\/draws\/(\d+)$/);
  if (noAccess)
    page = (
      <div className="card mx-auto mt-6 max-w-md p-8 text-center">
        <span className="surface-2 mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"><Icon name="lock" size={26} /></span>
        <h1 className="mt-4 text-xl font-extrabold">ما عندك صلاحية لهذا القسم</h1>
        <p className="muted mt-2 text-sm">اطلبها من صاحب الحساب إذا تحتاجها.</p>
        <Link to="/" className="btn btn-primary mt-5">الرجوع للرئيسية</Link>
      </div>
    );
  else if (mfbs) page = <FacebookStatsPage key={mfbs[1]} id={Number(mfbs[1])} />;
  else if (mfb) page = <FacebookWizard key={mfb[1]} id={mfb[1] === "new" ? null : Number(mfb[1])} />;
  else if (m) page = <CampaignWizard id={m[1] === "new" ? null : Number(m[1])} />;
  else if (ms) page = <CampaignStatsPage id={Number(ms[1])} />;
  else if (md) page = <DrawsHomePage />;
  else if (mdr) page = <DrawPage key={mdr[1]} id={Number(mdr[1])} />;
  else
    switch (route) {
      case "/": page = <DashboardPage />; break;
      case "/connection": page = <ConnectionPage key={refreshKey} />; break;
      case "/campaigns": page = <CampaignsPage />; break;
      case "/templates": page = <TemplatesPage />; break;
      case "/templates/whatsapp": page = <WaTemplatesPage />; break;
      case "/logs": page = <LogsPage />; break;
      case "/draws": page = <DrawsHomePage />; break;
      case "/draws/designs": page = <CardDesignsPage />; break;
      case "/store/wheel": // old link: «عجلة الحظ» moved under «السحوبات»
      case "/draws/video": page = <VideoStylePage />; break;
      case "/draws/wheel": page = <WheelsPage />; break;
      case "/store/orders": page = <OrderTrackingPage />; break;
      case "/inbox": page = <InboxPage />; break;
      case "/quick-replies": page = <QuickRepliesPage />; break;
      case "/simulator": page = <SimulatorPage />; break;
      case "/settings": page = <SettingsPage theme={theme} setTheme={setTheme} onLogout={logout} username={username} />; break;
      case "/download": page = PLAY_BUILD ? <DashboardPage /> : <DownloadPage />; break;
      case "/owner": page = isOwner ? <OwnerPage /> : <DashboardPage />; break;
      case "/owner-support": page = isOwner ? <OwnerSupportPage /> : <DashboardPage />; break;
      case "/usage": page = isOwner ? <UsagePage /> : <DashboardPage />; break;
      case "/store": page = <StorePage />; break;
      case "/report": page = <ReportPage />; break;
      case "/support": page = isOwner ? <OwnerPage /> : <SupportPage />; break;
      case "/subscription": page = <SubscriptionPage />; break;
      case "/analytics": page = <AnalyticsPage />; break;
      case "/schedule": page = <SchedulePage />; break;
      case "/staff": page = <StaffPage />; break;
      default:
        page = (
          <div className="card mx-auto mt-6 max-w-md p-8 text-center">
            <span className="surface-2 mx-auto flex h-14 w-14 items-center justify-center rounded-2xl"><Icon name="search" size={26} /></span>
            <h1 className="mt-4 text-xl font-extrabold">الصفحة غير موجودة</h1>
            <p className="muted mt-2 text-sm">ربما تغيّر الرابط أو انحذفت الصفحة.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link to="/" className="btn btn-primary">الرجوع للرئيسية</Link>
              <Link to="/campaigns" className="btn btn-ghost">الأتمتة</Link>
            </div>
          </div>
        );
    }

  // A page and its sub-pages (/campaigns/12), but not a different page that only starts the same (/owner-support).
  const isActive = (to: string) => (to === "/" ? route === "/" : route === to || route.startsWith(`${to}/`));

  const current = NAV.find((n) => isActive(n.to));
  // A distinct tab title per screen (browser tabs, history, screen-reader page announcements).
  const pageTitle = m ? (m[1] === "new" ? "أتمتة جديدة" : "تعديل الأتمتة") : ms ? "إحصائيات الأتمتة" : mdr ? "السحب" : route === "/draws" ? "القرعة" : route === "/draws/designs" ? "تصاميم البطاقات" : route === "/draws/video" ? "شكل فيديو الفائز" : route === "/draws/wheel" || route === "/store/wheel" ? "عجلة الحظ" : route === "/store/orders" ? "تتبّع الطلبات" : route === "/templates/whatsapp" ? "قوالب واتساب" : route === "/store" ? "تحليل المتجر" : current?.label ?? "الصفحة غير موجودة";
  if (document.title !== `${pageTitle} · شيّك`) document.title = `${pageTitle} · شيّك`;
  // Sections a customer's plan does not include: the menu item shows a lock.
  const lockedFeature = (to: string): string | null => {
    if (isOwner || !limits) return null;
    // «السحوبات» holds the wheel and the draws: locked only when the plan has neither.
    if (to === "/draws" && limits.draws_per_month === 0 && !limits.wheel) return "السحوبات";
    if (to === "/simulator" && !limits.simulator) return FEATURE_LABELS.simulator;
    if (to === "/store" && !limits.store) return FEATURE_LABELS.store;
    if (to === "/analytics" && !limits.campaign_stats) return "التحليلات";
    if (to === "/schedule" && !limits.scheduling) return FEATURE_LABELS.scheduling;
    return null;
  };
  // Opening such a section shows what it gives and which plan has it, in the section's own place.
  const lockedPage = !noAccess && LOCKED_PAGES[route] && lockedFeature(route) ? route : null;
  if (lockedPage) page = <LockedPage key={lockedPage} to={lockedPage} />;
  const NavLink = ({ to, className, children }: { to: string; className?: string; children: ReactNode }) => {
    return to === "/download" && downloadUrl ? (
      <a href={downloadUrl} download rel="noopener" className={className}>{children}</a>
    ) : (
      <Link to={to} className={className} aria-current={isActive(to) ? "page" : undefined}>
        {children}
        {lockedFeature(to) && <><span className="sr-only"> (مو ضمن باقتك)</span><Icon name="lock" size={14} className="mr-auto opacity-60" /></>}
      </Link>
    );
  };
  const acc = shell.account;
  return (
    <div className="min-h-screen lg:flex">
      {needsPhone && <PhonePrompt onDone={() => setNeedsPhone(false)} />}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)] px-4 py-5 lg:flex">
        <Link to="/" className="mb-5 block px-2" aria-label="الرئيسية">
          <BrandLogo className="h-10" />
        </Link>
        <Link to="/connection" className="mb-3 flex items-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5">
          {/* Not known yet (first moments after a refresh): a placeholder, never "not linked". */}
          {!acc ? <><span className="sr-only">الربط</span><span className="animate-pulse bg-black/10 dark:bg-white/10 size-9 shrink-0 rounded-full" /><span className="flex-1 space-y-1.5"><span className="animate-pulse bg-black/10 dark:bg-white/10 block h-3.5 w-3/4 rounded" /><span className="animate-pulse bg-black/10 dark:bg-white/10 block h-3 w-1/2 rounded" /></span></> : <>
          <span className="rounded-full p-[2px]" style={{ background: acc?.ig || !acc?.fb ? "conic-gradient(from 200deg,#f97316,#db2777,#7c3aed,#f97316)" : "#0866FF" }}>
            <span className="block rounded-full border-2 border-[var(--surface)]">
              <AccountAvatar url={acc?.ig ? acc?.profile_picture_url : acc?.fb?.picture_url ?? acc?.profile_picture_url} name={acc?.ig ? acc?.username : acc?.fb?.name ?? acc?.username} size={32} />
            </span>
          </span>
          <span className="min-w-0 flex-1 leading-tight">
            <b className="block truncate text-sm" dir={acc?.ig ? "ltr" : "auto"} style={{ textAlign: "right" }}>
              {acc?.ig && acc?.username ? `@${acc.username}` : acc?.fb?.name ?? acc?.wa?.name ?? (acc?.username ? `@${acc.username}` : "لا يوجد حساب")}
            </b>
            {acc?.ig || acc?.fb || acc?.wa ? (
              <span className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                {acc?.ig && <InstagramLogo size={13} />}
                {acc?.fb && <FacebookLogo size={13} />}
                {acc?.wa && <WhatsAppLogo size={13} />}
                تم الربط
              </span>
            ) : (
              <span className="flex items-center gap-1 text-xs font-semibold text-amber-800 dark:text-amber-400">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                غير مربوط
              </span>
            )}
          </span>
          </>}
        </Link>
        <nav className="flex-1 overflow-y-auto">
          {(isOwner
            ? [NAV_GROUPS[0], OWNER_GROUP, ...NAV_GROUPS.slice(1)]
            : [...NAV_GROUPS.slice(0, 2), { ...NAV_GROUPS[2], items: [SUBSCRIPTION_ITEM, SUPPORT_ITEM, ...NAV_GROUPS[2].items] }]
          )
            .map((g) => ({ ...g, items: g.items.filter((n) => can(n.to)) }))
            .filter((g) => g.items.length > 0)
            .map((g) => (
            <div key={g.title}>
              {/* Group title: bold, with a thin line after it, so the sections stand apart. */}
              <div className="flex items-center gap-2 px-2.5 pb-1.5 pt-4">
                <b className="font-display shrink-0 text-[13px] font-black text-[var(--text)]">{g.title}</b>
                <span className="h-px flex-1 bg-[var(--border)]" aria-hidden />
              </div>
              {g.items.map((n) => (
                <NavLink key={n.to} to={n.to} className={`nav-link mb-0.5 ${isActive(n.to) ? "on" : ""}`}>
                  <Icon name={n.icon} size={19} />
                  <span>{n.label}</span>
                  {n.to === "/inbox" && shell.unread > 0 && <span className="mr-auto rounded-full bg-pink-600 px-1.5 text-[11px] leading-[18px] text-white">{shell.unread}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        {shell.usagePct != null && (
          <Link to="/" className="mt-3 block rounded-2xl border border-[var(--border)] p-3" >
            <b className="block text-xs">{shell.usagePaid ? "استهلاك الشهر" : "استهلاك اليوم"}</b>
            <span className="muted text-[11px]">{(shell.usageUsed ?? 0).toLocaleString("en-US")} من {shell.usagePaid ? "10,000,000" : "100,000"} طلب · {shell.usagePaid ? "مدفوع" : "مجاني"}</span>
            <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]"><span className="grad block h-full rounded-full" style={{ width: `${Math.max(2, Math.min(100, shell.usagePct))}%` }} /></span>
          </Link>
        )}
        {shell.cycle && (() => {
          const c = shell.cycle;
          const left = messagesUsed(c.used, c.limit, c.limit === null ? null : c.limit - c.extra);
          const note = extraNote(c.extra);
          return (
            <Link to="/subscription" className="mt-3 block rounded-2xl border border-[var(--border)] p-3">
              <b className="block text-xs">الرسائل</b>
              <span className="muted text-[11px]">{c.used.toLocaleString("en-US")} من {c.limit === null ? "غير محدود" : c.limit.toLocaleString("en-US")} رسالة{note ? ` (${note})` : ""}</span>
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]"><span className="block h-full rounded-full transition-all" style={left.style} /></span>
              {c.expires_at !== undefined && (() => {
                const sub = subscriptionLeft(c.expires_at ?? null);
                return (
                  <>
                    <span className="mt-3 flex items-center justify-between gap-2 text-xs"><b>الاشتراك</b><b className={sub.tone}>{sub.label}</b></span>
                    <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]" role="progressbar" aria-label="المدة المنقضية من الاشتراك" aria-valuenow={sub.pct} aria-valuemin={0} aria-valuemax={100}><span className="block h-full rounded-full transition-all" style={sub.style} /></span>
                  </>
                );
              })()}
            </Link>
          );
        })()}
      </aside>

      <div className="min-w-0 flex-1">
        <header style={{ paddingTop: "max(env(safe-area-inset-top, 0px), var(--safe-area-inset-top, 0px))" }} className={`sticky top-0 z-30 box-content flex h-16 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)]/90 px-4 backdrop-blur lg:h-[68px] lg:px-8 ${flash ? "bar-flash" : ""}`}>
          <Link to="/" className="flex shrink-0 items-center lg:hidden" aria-label="الرئيسية">
            <BrandLogo className="h-9" />
          </Link>
          <div className="min-w-0">
            <div className="font-display hidden truncate text-base font-bold lg:block">{current?.label ?? "Shayyek"}</div>
          </div>
          <div className="mr-auto flex items-center gap-2">
            <button className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text-2)]" title={theme === "dark" ? "الوضع الفاتح" : "الوضع الليلي"} aria-label={theme === "dark" ? "تشغيل الوضع الفاتح" : "تشغيل الوضع الليلي"} aria-pressed={theme === "dark"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
              <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
            </button>
            <button className={`flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] ${tips ? "bg-violet-500/10 text-violet-600 dark:text-violet-300" : "bg-[var(--surface)] text-[var(--text-2)]"}`} title={tips ? "إخفاء الشروحات (?)" : "إظهار الشروحات (?)"} aria-label="إظهار أو إخفاء الشروحات" aria-pressed={tips} onClick={() => { setTipsShown(!tips); setTips(!tips); toast(tips ? "أخفينا الشروحات (?)" : "الشروحات (?) ظاهرة"); }}>
              <Icon name="help" size={18} />
            </button>
            <NotificationBell route={route} onAlert={() => { setFlash(true); setTimeout(() => setFlash(false), 5000); }} />
            <button className="hidden items-center gap-2 rounded-xl px-1.5 py-1 hover:bg-[var(--surface-2)] sm:flex" onClick={logout} title="تسجيل الخروج">
              <span className="grad font-display flex h-9 w-9 items-center justify-center rounded-xl font-extrabold text-white">{(username || "?")[0]?.toUpperCase()}</span>
              <span className="text-right leading-tight"><b className="block text-[13px]">{username}</b><span className="muted flex items-center gap-1 text-[11px]"><Icon name="logout" size={12} />خروج</span></span>
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 pb-28 pt-5 lg:px-8 lg:pb-24">
          <IncidentBanner center={supportCenter} />
          {sub && route !== "/subscription" && (!sub.active || (sub.expires_at && sub.expires_at - Date.now() < 3 * 86_400_000)) && (
            <div className="mb-4">
              <Alert tone={sub.active ? "warn" : "bad"}>
                {sub.active
                  ? `اشتراكك ينتهي خلال ${Math.max(1, Math.ceil(((sub.expires_at ?? 0) - Date.now()) / 86_400_000))} يوم${PLAY_BUILD ? "." : " — جدّده حتى لا تتوقف الردود."}`
                  : sub.reason === "expired" ? "انتهى اشتراكك — الردود التلقائية متوقفة." : "لا يوجد اشتراك فعّال — الردود التلقائية لن تعمل قبل التفعيل."}{" "}
                {!PLAY_BUILD && <Link to="/subscription" className="font-bold underline">{sub.active ? "جدّد الحين" : sub.reason === "expired" ? "جدّد اشتراكك" : "اختر باقتك"}</Link>}
              </Alert>
            </div>
          )}
          {!online && (
            <div className="mb-3">
              <Alert tone="warn">لا يوجد اتصال بالإنترنت. الأتمتة مستمرة على الخادم؛ ستتحدث البيانات عند عودة الاتصال.</Alert>
            </div>
          )}
          {route === "/" && <PushPrompt />}
          <Suspense fallback={<Spinner />}>{page}</Suspense>
        </main>
      </div>

      {/* Stays above the open «المزيد» sheet: any tab leaves it, and «المزيد» again closes it. */}
      <nav className={`safe-bottom fixed inset-x-0 bottom-0 ${menuOpen ? "z-[51]" : "z-40"} grid grid-cols-5 items-start border-t border-[var(--border)] bg-[var(--surface)] lg:hidden`} aria-label="التنقل" onClick={(e) => (e.target as Element).closest("a") && setMenuOpen(false)}>
        {MOBILE_TABS.slice(0, 2).map((to) => {
          const n = NAV.find((x) => x.to === to)!;
          if (!can(to)) return <div key={to} />;
          return (
            <NavLink key={to} to={to} className={`font-display flex flex-col items-center gap-0.5 pb-2 pt-2.5 text-[11px] font-bold ${isActive(to) ? "text-violet-600 dark:text-violet-400" : "muted"}`}>
              <Icon name={n.icon} size={22} />
              {n.label}
            </NavLink>
          );
        })}
        <div className="flex justify-center">
          {!route.startsWith("/campaigns/") && hasPerm("campaigns") && <NewAutomationButton round />}
        </div>
        {(() => {
          const n = NAV.find((x) => x.to === "/inbox")!;
          if (!can("/inbox")) return <div />;
          return (
            <Link to="/inbox" className={`font-display relative flex flex-col items-center gap-0.5 pb-2 pt-2.5 text-[11px] font-bold ${isActive("/inbox") ? "text-violet-600 dark:text-violet-400" : "muted"}`}>
              <Icon name={n.icon} size={22} />
              {n.label}
              {shell.unread > 0 && <span className="absolute right-[calc(50%-20px)] top-1.5 rounded-full bg-pink-600 px-1 text-[10px] leading-4 text-white">{shell.unread}</span>}
            </Link>
          );
        })()}
        <button onClick={() => setMenuOpen((o) => !o)} className={`font-display flex flex-col items-center gap-0.5 pb-2 pt-2.5 text-[11px] font-bold ${menuOpen ? "text-violet-600 dark:text-violet-400" : "muted"}`} aria-haspopup="dialog" aria-expanded={menuOpen}>
          <Icon name="menu" size={22} />المزيد
        </button>
      </nav>

      {menuOpen && (
        <MoreMenu
          items={NAV.filter((n) => n.to !== "/" && can(n.to) && (isOwner ? n.to !== "/subscription" && n.to !== "/support" : n.to !== "/owner" && n.to !== "/owner-support" && n.to !== "/usage"))}
          pins={pins}
          isOwner={isOwner}
          name={username}
          sub={role === "staff" ? "مستخدم في الحساب" : isOwner ? "إدارة الخدمة" : planName ? (planName.startsWith("الباقة") ? planName : `الباقة ${planName}`) : sub && !sub.active ? "بدون اشتراك فعّال" : "حسابك"}
          unread={shell.unread}
          isActive={isActive}
          NavLink={NavLink}
          onSaved={setPins}
          onClose={() => setMenuOpen(false)}
          onLogout={logout}
        />
      )}
      {route === "/" && <HelpWidget center={supportCenter} isOwner={isOwner} />}
      {!isOwner && !PLAY_BUILD && <PromoLayer route={route} />}
      <ToastHost />
      {bioOffer && (
        <Modal open center onClose={() => setBioOffer(null)} title="الدخول بالبصمة">
          <div className="space-y-4 text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-500/10 text-violet-600 dark:text-violet-300"><Icon name="fingerprint" size={28} /></span>
            <p className="text-sm leading-relaxed">تبي تدخل المرة الجاية ببصمتك بدون كلمة مرور؟ بيانات الدخول تنحفظ مشفّرة في خزنة الجوال الآمنة، وما تنفتح إلا ببصمتك.</p>
            <div className="flex gap-2">
              <button
                className="btn btn-primary flex-1"
                disabled={bioBusy}
                onClick={async () => {
                  setBioBusy(true);
                  try {
                    await enableBio(bioOffer.username, bioOffer.password);
                    toast("تم تفعيل الدخول بالبصمة ✅");
                  } catch {
                    toast("ما تم التفعيل — تقدر تجرّب مرة ثانية بعد تسجيل الدخول", "bad");
                  } finally {
                    setBioBusy(false);
                    setBioOffer(null);
                  }
                }}
              >
                <Icon name="fingerprint" size={18} />{bioBusy ? "…" : "تفعيل البصمة"}
              </button>
              <button className="btn btn-ghost" disabled={bioBusy} onClick={() => setBioOffer(null)}>لاحقًا</button>
            </div>
          </div>
        </Modal>
      )}
      {blocked && !isOwner && !lockedPage && (
        <Modal open onClose={() => setBlocked(null)} title="ميزة غير متاحة في باقتك">
          <div className="space-y-4 text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-400"><Icon name="lock" size={26} /></span>
            <p className="font-display text-base font-bold leading-relaxed">{blocked}</p>
            <div className="flex gap-2">
              {!PLAY_BUILD && <button
                className="btn btn-primary flex-1"
                onClick={() => {
                  setBlocked(null);
                  location.hash = "#/subscription";
                  setTimeout(() => document.getElementById("plans")?.scrollIntoView({ behavior: "smooth", block: "start" }), 700);
                }}
              >
                <Icon name="zap" size={17} />رقِّ اشتراكي
              </button>}
              <button className="btn btn-ghost" onClick={() => setBlocked(null)}>لاحقًا</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
