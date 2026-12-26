import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { onTurnstileUsed, setTurnstileToken } from "../lib/turnstile";

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id?: string) => void };
  }
}

let siteKey: Promise<string | null> | null = null;
const getSiteKey = () => (siteKey ??= api<{ site_key: string | null }>("/api/public/turnstile").then((r) => r.site_key, () => null));
let script: Promise<void> | null = null;
const loadScript = () =>
  (script ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("turnstile"));
    document.head.appendChild(s);
  }));

/**
 * «تحقق أنك إنسان» (Cloudflare Turnstile) above a form's button: most people see it tick by itself; a doubtful visitor
 * is asked for one tap. Shows nothing while the service has no Turnstile keys.
 */
export function TurnstileBox() {
  const el = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    void getSiteKey().then(setKey);
  }, []);
  useEffect(() => {
    if (!key || !el.current) return;
    let id: string | undefined;
    let off = () => {};
    let gone = false;
    loadScript()
      .then(() => {
        if (gone || !el.current || !window.turnstile) return;
        id = window.turnstile.render(el.current, {
          sitekey: key,
          language: "ar",
          theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
          callback: (t: string) => setTurnstileToken(t),
          "expired-callback": () => setTurnstileToken(null),
          "error-callback": () => setTurnstileToken(null),
        });
        off = onTurnstileUsed(() => window.turnstile?.reset(id));
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      off();
      setTurnstileToken(null);
      if (id) window.turnstile?.remove(id);
    };
  }, [key]);
  if (!key) return null;
  return <div ref={el} className="mt-3 flex min-h-[65px] justify-center" />;
}
