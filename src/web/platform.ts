import { Capacitor } from "@capacitor/core";

declare const __APP_TARGET__: "web" | "app";
declare const __APP_VERSION__: string;

export const APP_TARGET = __APP_TARGET__;
export const APP_VERSION = __APP_VERSION__;
export const isNative = APP_TARGET === "app" && Capacitor.isNativePlatform();
/**
 * The Google Play build: no purchase, top-up, upgrade or payment screens or links (Google Play payments policy).
 * Subscriptions are bought on the website; the app shows the status and the free plan only.
 */
export const PLAY_BUILD = APP_TARGET === "app" && import.meta.env.VITE_DISTRIBUTION === "play";

/** API origin: same origin for the PWA, the production HTTPS Worker for the APK. */
export const API_BASE: string = APP_TARGET === "app" ? (import.meta.env.VITE_API_BASE as string) || "" : "";

const TOKEN_KEY = "hsn_device_session";

/**
 * Device session token storage for the Android app.
 * Uses Android Keystore-backed secure storage; never localStorage.
 * The web build never stores tokens in JS — it relies on an HttpOnly cookie.
 */
export const deviceToken = {
  async get(): Promise<string | null> {
    if (!isNative) return null;
    const { SecureStorage } = await import("@aparajita/capacitor-secure-storage");
    try {
      const v = await SecureStorage.get(TOKEN_KEY);
      return typeof v === "string" ? v : null;
    } catch {
      return null;
    }
  },
  async set(token: string): Promise<void> {
    if (!isNative) return;
    const { SecureStorage } = await import("@aparajita/capacitor-secure-storage");
    await SecureStorage.set(TOKEN_KEY, token);
  },
  async clear(): Promise<void> {
    if (!isNative) return;
    const { SecureStorage } = await import("@aparajita/capacitor-secure-storage");
    await SecureStorage.remove(TOKEN_KEY).catch(() => undefined);
  },
};

/** Opens a URL outside the app: Custom Tabs (system browser) on Android, new tab on the web. */
export async function openExternal(url: string): Promise<void> {
  if (isNative) {
    const { Browser } = await import("@capacitor/browser");
    await Browser.open({ url, presentationStyle: "fullscreen" });
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/** OAuth must happen in the system browser, never in a WebView that could capture the password. */
export async function openOAuth(url: string): Promise<void> {
  if (isNative) await openExternal(url);
  else window.location.assign(url);
}

export async function initNative(handlers: { onDeepLink: (url: string) => void; onBack: () => boolean }): Promise<void> {
  if (!isNative) return;
  const [{ App }, { SplashScreen }, { Browser }, { StatusBar, Style }] = await Promise.all([
    import("@capacitor/app"),
    import("@capacitor/splash-screen"),
    import("@capacitor/browser"),
    import("@capacitor/status-bar"),
  ]);
  App.addListener("appUrlOpen", async ({ url }) => {
    // Only our own scheme is accepted; the payload is never trusted — the app re-fetches state from the server.
    if (url.startsWith("sa.shayyek.app://")) {
      await Browser.close().catch(() => undefined);
      handlers.onDeepLink(url);
    }
  });
  App.addListener("backButton", () => {
    if (!handlers.onBack()) App.exitApp();
  });
  // Light by default (dark icons on the light bar); the night mode switches it (setStatusBarDark).
  StatusBar.setStyle({ style: document.documentElement.classList.contains("dark") ? Style.Dark : Style.Light }).catch(() => undefined);
  await SplashScreen.hide().catch(() => undefined);
}

export async function watchNetwork(cb: (online: boolean) => void): Promise<void> {
  if (isNative) {
    const { Network } = await import("@capacitor/network");
    cb((await Network.getStatus()).connected);
    Network.addListener("networkStatusChange", (s) => cb(s.connected));
  } else {
    cb(navigator.onLine);
    window.addEventListener("online", () => cb(true));
    window.addEventListener("offline", () => cb(false));
  }
}

/** In the Android app, «تنزيل آخر تحديث» opens the latest APK in the browser straight away (no page in between). */
/** The app's page on Google Play (where the Play version updates). */
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=sa.shayyek.app";

export async function openAppDownload(): Promise<boolean> {
  // Google Play version: updates only through the store, never an APK download.
  if (PLAY_BUILD) {
    await openExternal(PLAY_STORE_URL);
    return true;
  }
  try {
    const r = await fetch(`${API_BASE}/api/app/version`).then((x) => x.json() as Promise<{ apk_url?: string | null }>);
    if (!r.apk_url) return false;
    await openExternal(r.apk_url);
    return true;
  } catch {
    return false;
  }
}

/** The phone's status bar follows the app's own light / night mode (not the phone's setting). */
export async function setStatusBarDark(dark: boolean): Promise<void> {
  if (!isNative) return;
  try {
    const { StatusBar, Style } = await import("@capacitor/status-bar");
    await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
    await StatusBar.setBackgroundColor({ color: dark ? "#000000" : "#ffffff" }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}
