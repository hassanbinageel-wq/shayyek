import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { paletteOf, videoTheme, type DrawVideoStyle } from "../../shared/drawvideo";
import { Sfx } from "../lib/sfx";
import { saveFile } from "../lib/save";
import { makeScene } from "../lib/stage";
import { NO_NAME } from "../lib/stage/kit";
import { renderSound } from "../lib/stage/sound";

/**
 * Full-screen winner video, drawn entirely on one canvas so it can be recorded — story format (1080×1920) on phones,
 * wide (1920×1080) on computer screens. Which motion and colours: the customer's own choice («شكل فيديو الفائز»).
 * The winner was already chosen on the server; the film only shows it. It stays on this device.
 */
const isWideScreen = () => typeof window !== "undefined" && window.innerWidth > window.innerHeight && window.innerWidth >= 900;
/** Few cores or little memory: the same film with fewer pixels. */
const weakDevice = () => ((navigator as any).deviceMemory ?? 8) <= 3 || (navigator.hardwareConcurrency ?? 8) <= 3;
const ROOT = { cards: 48, wall: 38, reel: 41 } as const;
const day = (ms: number, weekday: boolean) => new Date(ms).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { ...(weekday ? { weekday: "long" } : {}), day: "numeric", month: "long", year: "numeric" });

export interface StageWinner {
  author_username: string | null;
  text?: string | null;
  position: number;
}

export function DrawStage({
  title,
  drawName,
  account,
  names,
  total,
  winner,
  style,
  seed = 1,
  plain = false,
  record,
  replayOf = null,
  demo = false,
  onClose,
  onVideo,
}: {
  title: string;
  drawName: string;
  account: string | null;
  names: string[];
  /** The real number of participants (the names may be a sample of them). */
  total: number;
  winner: StageWinner;
  style: DrawVideoStyle;
  /** Changes the motion a little between winners. */
  seed?: number;
  /** Facebook: people's names, not @accounts. */
  plain?: boolean;
  record: boolean;
  /** Showing again a winner picked before (the time it was picked): the video says so, so it is never taken for a new draw. */
  replayOf?: number | null;
  /** A trial with invented names: said on the picture, never recorded, can be left at any moment. */
  demo?: boolean;
  onClose: () => void;
  onVideo?: (blob: Blob, filename: string) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const sfxRef = useRef<Sfx | null>(null);
  const [muted, setMuted] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [rec, setRec] = useState<"off" | "rec" | "done" | "unsupported">(record ? "rec" : "off");
  const [left, setLeft] = useState(0);
  const [video, setVideo] = useState<{ blob: Blob; name: string } | null>(null);
  // Chosen once when the stage opens (the canvas size cannot change while recording).
  const [wide] = useState(isWideScreen);
  const [scale] = useState(() => (weakDevice() ? 2 / 3 : 1));
  const W = wide ? 1920 : 1080;
  const H = wide ? 1080 : 1920;
  const theme = videoTheme(style);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d", { alpha: false })!;
    const reduce = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const when = demo ? "تجربة بأسماء غير حقيقية" : replayOf ? `إعادة عرض لاختيار تم في ${day(replayOf, false)}` : day(Date.now(), true);
    const scene = makeScene(style.model, {
      W,
      H,
      wide,
      theme,
      names,
      total: Math.max(1, total),
      winner: winner.author_username ?? NO_NAME,
      comment: winner.text?.trim() || null,
      title,
      drawName,
      footer: account ? `${plain ? account : `\u2066@${account}\u2069`}  ·  ${when}` : when,
      plain,
      seed,
    });
    // Reduced motion: two still pictures instead of the film.
    const reveal = reduce ? 1.2 : scene.reveal;
    const end = reduce ? 5 : scene.end;
    const sfx = new Sfx();
    sfxRef.current = sfx;

    // ---------- recording ----------
    let recorder: MediaRecorder | null = null;
    let complete = false; // only a film that reached its end is kept
    const chunks: Blob[] = [];
    const startRec = () => {
      const types = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
      const mime = typeof MediaRecorder !== "undefined" ? types.find((t) => MediaRecorder.isTypeSupported?.(t)) : undefined;
      if (!mime || !canvas.captureStream) return setRec("unsupported");
      try {
        const stream = canvas.captureStream(30);
        sfx.stream?.getAudioTracks().forEach((t) => stream.addTrack(t));
        recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
        recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        recorder.onerror = () => setRec("unsupported");
        recorder.onstop = () => {
          if (!complete || !chunks.length) return;
          const blob = new Blob(chunks, { type: mime.split(";")[0] });
          const safe = (winner.author_username ?? "").replace(/[^A-Za-z0-9._-]/g, "") || "winner";
          const v = { blob, name: `draw-winner-${winner.position}-${safe}.${mime.startsWith("video/mp4") ? "mp4" : "webm"}` };
          setVideo(v);
          setRec("done");
          onVideo?.(v.blob, v.name);
        };
        recorder.start(500);
      } catch {
        recorder = null;
        setRec("unsupported");
      }
    };

    let raf = 0;
    let start = 0;
    let before = 0;
    let pace = 16;
    let quality = weakDevice() ? 0.6 : 1;
    let checked = 0;
    let shown = false;
    let secs = -1;
    let hiddenAt = 0;
    const clock = () => (start ? (performance.now() - start) / 1000 : 0);
    const frame = () => {
      const now = performance.now();
      const t = (now - start) / 1000;
      // A phone that cannot keep up gets fewer blended copies and sparks, not a slower film.
      if (before) pace += (Math.min(200, now - before) - pace) * 0.12;
      before = now;
      if (pace > 38 && now - checked > 400) {
        checked = now;
        quality = Math.max(0.3, quality * 0.75);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.globalAlpha = 1;
      scene.draw(ctx, reduce ? (t < reveal ? scene.reveal - 0.02 : scene.end - 0.4) : t, quality);
      if (!shown && t >= reveal) {
        shown = true;
        setRevealed(true);
      }
      if (recorder?.state === "recording") {
        const s = Math.max(0, Math.ceil(end - t));
        if (s !== secs) setLeft((secs = s));
        if (t >= end) {
          complete = true;
          recorder.stop();
        }
      }
      if (t < end + 5) raf = requestAnimationFrame(frame);
    };

    // Leaving the app for a moment (a call, another tab) pauses the film, its sound and its recording.
    const onHide = () => {
      if (!start) return;
      if (document.hidden) {
        hiddenAt = performance.now();
        cancelAnimationFrame(raf);
        sfx.pause();
        if (recorder?.state === "recording") recorder.pause();
      } else if (hiddenAt) {
        start += performance.now() - hiddenAt;
        hiddenAt = 0;
        before = 0;
        sfx.resume();
        if (recorder?.state === "paused") recorder.resume();
        raf = requestAnimationFrame(frame);
      }
    };
    document.addEventListener("visibilitychange", onHide);

    let cancelled = false;
    const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    const cues = reduce ? scene.cues.filter((c) => c[1] === "win").map((c): typeof c => [reveal, c[1], c[2]]) : scene.cues;
    const track = sfx.ctx ? renderSound(cues, end + 1.5, ROOT[style.model], sfx.ctx.sampleRate).catch(() => null) : Promise.resolve(null);
    const fonts = Promise.all([500, 700, 900].map((w) => document.fonts?.load(`${w} 40px "Thmanyah Sans"`, "اa"))).catch(() => undefined);
    void Promise.race([Promise.all([fonts, track]), wait(1800)]).then(() => {
      if (cancelled) return;
      start = performance.now();
      if (record && !demo) startRec();
      void track.then((b) => (cancelled ? undefined : sfx.play(b, clock)));
      if (document.hidden) onHide();
      else raf = requestAnimationFrame(frame);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onHide);
      if (recorder && recorder.state !== "inactive") recorder.stop();
      sfx.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (sfxRef.current) sfxRef.current.muted = muted;
  }, [muted]);

  const side = "flex h-14 w-14 items-center justify-center rounded-full bg-black/45 text-2xl text-white shadow-lg backdrop-blur hover:bg-black/60 disabled:opacity-40";
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center" style={{ background: theme.dark ? "#05020d" : theme.dim }}>
      <canvas
        ref={ref}
        width={Math.round(W * scale)}
        height={Math.round(H * scale)}
        className="h-auto max-h-[100dvh] w-auto max-w-[100vw]"
        style={wide ? { aspectRatio: "16 / 9", width: "min(100vw, calc(100dvh * 16 / 9))" } : { aspectRatio: "9 / 16", height: "min(100dvh, calc(100vw * 16 / 9))" }}
        aria-label={`اختيار ${title}`}
        data-model={style.model}
        data-palette={paletteOf(style)}
      />
      <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col items-center gap-3">
        <button className={side} title={muted ? "تشغيل الصوت" : "كتم الصوت"} onClick={() => setMuted((m) => !m)}>
          {muted ? "🔇" : "🔊"}
        </button>
        {/* Only says that it is recording: a button here used to cut the video short when touched by mistake. */}
        {rec === "rec" && (
          <span className={`${side} pointer-events-none flex-col !text-xs`} role="status" aria-label="جارٍ تسجيل الفيديو">
            <span className="h-3 w-3 animate-pulse rounded-full bg-red-500" />
            <span className="mt-1 font-mono">{left}s</span>
          </span>
        )}
        {rec === "done" && video && (
          <button className={`${side} !bg-red-600 hover:!bg-red-500`} title="حفظ فيديو السحب" onClick={() => saveFile(video.blob, video.name, "فيديو السحب").catch(() => undefined)}>
            🎥
          </button>
        )}
        {rec === "unsupported" && (
          <span className="max-w-[4.5rem] rounded-lg bg-black/45 p-1 text-center text-[10px] leading-tight text-white">التسجيل غير مدعوم في هذا المتصفح</span>
        )}
        {(demo || (revealed && rec !== "rec")) && (
          <button className={`${side} !bg-white !text-violet-900 hover:!bg-violet-50`} title={demo && !revealed ? "إغلاق" : "متابعة"} onClick={onClose}>
            {demo && !revealed ? "✕" : "✓"}
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
