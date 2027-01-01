import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { DEFAULT_VIDEO, MODEL_LABEL, PALETTE_LABEL, paletteOf, palettesFor, videoTheme, type DrawVideoStyle, type VideoModel } from "../../shared/drawvideo";
import { makeScene } from "../lib/stage";
import { DrawsTabs } from "../pages/CardDesigns";
import { DrawStage } from "./DrawStage";
import { Card, Spinner, toast, useAsync } from "./ui";

/** Invented accounts: the trial never shows a customer's followers. */
const FIRST = ["noura", "salem", "reem", "faisal", "huda", "omar", "layan", "yousef", "sara", "rakan", "dana", "majed", "joud", "tariq", "amal", "nasser", "ghada", "bader", "hind", "ziad"];
const LAST = [".demo", "_test", ".sample", "_demo"];
const demoNames = (n: number) => Array.from({ length: n }, (_, i) => `${FIRST[i % 20]}${LAST[Math.floor(i / 20) % 4]}${i < 80 ? "" : Math.floor(i / 80)}`);
const DEMO = { title: "الفائز الأول", drawName: "سحب تجريبي", winner: { author_username: "noura.demo", text: "تم، يا رب أفوز 🤍", position: 1 }, total: 240 };
const ORDER: VideoModel[] = ["cards", "wall", "reel"];
const SHOT: Record<VideoModel, number> = { cards: 6.8, wall: 2.88, reel: 8.75 }; // the second each small picture shows

/** A real frame of the film in the chosen colours (nothing to download). */
function Thumb({ style }: { style: DrawVideoStyle }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(style);
  useEffect(() => {
    let off = false;
    const names = demoNames(DEMO.total);
    const scene = makeScene(style.model, { W: 1080, H: 1920, wide: false, theme: videoTheme(style), names, total: DEMO.total, winner: DEMO.winner.author_username, comment: null, title: DEMO.title, drawName: DEMO.drawName, footer: "", plain: false, seed: 2 });
    const paint = () => {
      const ctx = !off && ref.current?.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(0.3, 0, 0, 0.3, 0, 0);
      ctx.globalAlpha = 1;
      scene.draw(ctx, SHOT[style.model], 1);
    };
    // A dragged colour changes many times a second: only the last one is painted.
    const timer = setTimeout(() => {
      void Promise.all([500, 700, 900].map((w) => document.fonts?.load(`${w} 40px "Thmanyah Sans"`, "اa"))).then(paint, paint);
    }, 60);
    return () => {
      off = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return <canvas ref={ref} width={324} height={576} className="block h-full w-full" aria-hidden />;
}

export function VideoStylePicker({ initial, account, onSaved }: { initial: DrawVideoStyle; account: string | null; onSaved?: (v: DrawVideoStyle) => void }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [trial, setTrial] = useState<VideoModel | null>(null);
  const names = useMemo(() => demoNames(DEMO.total), []);
  const pal = paletteOf(v);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  const save = async () => {
    setBusy(true);
    try {
      await api("/api/draws/video-style", { method: "PUT", body: v });
      setSaved(v);
      toast("انحفظ — سحوباتك الجاية بهذا الشكل");
      onSaved?.(v);
    } catch (e: any) {
      toast(e.message, "bad");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <section aria-label="اختر النموذج">
        <h3 className="mb-3 font-bold">اختر النموذج</h3>
        <div className="mx-auto grid max-w-xl grid-cols-3 gap-2.5 sm:gap-4">
          {ORDER.map((m) => {
            const on = v.model === m;
            return (
              <div key={m} className="text-center">
                <div className={`relative aspect-[9/16] overflow-hidden rounded-2xl border-2 ${on ? "border-violet-500 shadow-[0_0_0_4px_rgba(139,92,246,.18)]" : "border-[var(--border)]"}`}>
                  <button type="button" className="block h-full w-full" aria-pressed={on} aria-label={`نموذج ${MODEL_LABEL[m]}`} onClick={() => setV({ ...v, model: m })}>
                    <Thumb style={{ ...v, model: m }} />
                  </button>
                  {on && <span className="pointer-events-none absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-violet-600 text-xs font-bold text-white" aria-hidden>✓</span>}
                  <button
                    type="button"
                    className="absolute bottom-1.5 left-1/2 grid size-11 -translate-x-1/2 place-items-center rounded-full bg-black/60 text-white hover:bg-black/75"
                    aria-label={`جرّب ${MODEL_LABEL[m]}`}
                    onClick={() => {
                      setV({ ...v, model: m });
                      setTrial(m);
                    }}
                  >
                    <svg width="14" height="14" viewBox="0 0 12 12" fill="currentColor" aria-hidden><path d="M3 1l8 5-8 5z" /></svg>
                  </button>
                </div>
                <div className={`mt-1.5 text-[13px] sm:text-sm ${on ? "font-bold text-violet-700 dark:text-violet-300" : "font-medium"}`}>{MODEL_LABEL[m]}</div>
              </div>
            );
          })}
        </div>
      </section>
      <section aria-label="اختر اللون">
        <h3 className="mb-3 font-bold">اختر اللون</h3>
        <div className="mx-auto grid max-w-xl auto-cols-fr grid-flow-col gap-2">
          {palettesFor(v.model).map((p) => {
            const on = pal === p;
            const th = videoTheme({ ...v, palette: p });
            return (
              <button key={p} type="button" className="text-center" aria-pressed={on} onClick={() => setV({ ...v, palette: p })}>
                <span className={`flex h-12 overflow-hidden rounded-xl border-2 ${on ? "border-violet-500 shadow-[0_0_0_4px_rgba(139,92,246,.18)]" : "border-[var(--border)]"}`}>
                  {p === "custom" && !on ? (
                    <span className="flex-1" style={{ background: "conic-gradient(from 90deg,#f55,#fb3,#5c6,#3bd,#65f,#e4a,#f55)" }} />
                  ) : (
                    [th.bg, th.flood[th.flood.length - 1], p === "custom" ? th.tiles[1] : th.rainbow ? th.accent[0] : th.tiles[p === "berry" ? 3 : p === "sea" ? 2 : 0]].map((c, i) => <span key={i} className="flex-1" style={{ background: c }} />)
                  )}
                </span>
                <span className={`mt-1.5 block text-xs sm:text-[13px] ${on ? "font-bold text-violet-700 dark:text-violet-300" : ""}`}>{PALETTE_LABEL[p]}</span>
              </button>
            );
          })}
        </div>
        {pal === "custom" && (
          <div className="mx-auto mt-3 grid max-w-xl grid-cols-2 gap-2.5">
            {([["primary", "اللون الأساسي"], ["bg", "لون الخلفية"]] as const).map(([k, label]) => (
              <label key={k} className="text-xs text-[var(--muted)]">
                {label}
                <span className="mt-1 flex h-12 cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border)] px-3 text-sm text-[var(--text)]">
                  <input type="color" className="size-7 shrink-0 cursor-pointer rounded-lg" value={v[k]} onChange={(e) => setV({ ...v, palette: "custom", [k]: e.target.value })} />
                  <bdi className="font-mono uppercase">{v[k]}</bdi>
                </span>
              </label>
            ))}
            <p className="muted col-span-2 text-xs">باقي الألوان ولون الكتابة نضبطها لك عشان تبقى واضحة.</p>
          </div>
        )}
      </section>
      <div className="mx-auto flex max-w-xl gap-2.5">
        <button className="btn btn-primary flex-1" disabled={busy || !dirty} onClick={save}>{busy ? "جارٍ الحفظ…" : dirty ? "حفظ" : "محفوظ ✓"}</button>
        <button className="btn btn-ghost flex-1" onClick={() => setTrial(v.model)}>▶ جرّب الفيديو</button>
      </div>
      {trial && (
        <DrawStage
          demo
          title={DEMO.title}
          drawName={DEMO.drawName}
          account={account}
          names={names}
          total={DEMO.total}
          winner={DEMO.winner}
          style={{ ...v, model: trial }}
          seed={2}
          record={false}
          onClose={() => setTrial(null)}
        />
      )}
    </div>
  );
}

/** «السحوبات ← شكل الفيديو» */
export function VideoStylePage() {
  const { data } = useAsync(() => api<DrawVideoStyle>("/api/draws/video-style").catch(() => DEFAULT_VIDEO), []);
  const { data: account } = useAsync(() => api("/api/account").then((r) => r.account).catch(() => null), []);
  return (
    <div className="space-y-4">
      <DrawsTabs active="video" note="شكل الفيديو اللي يطلع لحظة اختيار الفائز. ينحفظ اختيارك لكل سحوباتك الجاية." />
      <Card>{data ? <VideoStylePicker initial={data} account={account?.username ?? null} /> : <Spinner />}</Card>
    </div>
  );
}
