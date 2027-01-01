import { z } from "zod";

/** The winner video: which of the three motions, and its colours. Saved per customer, used by every later draw. */
export const VIDEO_MODELS = ["reel", "cards", "wall"] as const;
export const VIDEO_PALETTES = ["original", "berry", "sea", "custom"] as const;
export type VideoModel = (typeof VIDEO_MODELS)[number];
export type VideoPalette = (typeof VIDEO_PALETTES)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "لون غير صحيح");
export const drawVideoSchema = z.object({ model: z.enum(VIDEO_MODELS), palette: z.enum(VIDEO_PALETTES), primary: hex, bg: hex });
export type DrawVideoStyle = z.infer<typeof drawVideoSchema>;

export const DEFAULT_VIDEO: DrawVideoStyle = { model: "reel", palette: "original", primary: "#6947c1", bg: "#150b2b" };
/** The settings key (one row per customer). */
export const VIDEO_SETTING = "draw_video";

/** «جدار الأسماء» shows up to this many names (the page itself carries only 400). */
export const WALL_NAMES = 2100;

/** Whatever is stored, a usable style comes back. */
export function parseVideoStyle(v: unknown): DrawVideoStyle {
  const r = drawVideoSchema.safeParse(v);
  return r.success ? r.data : DEFAULT_VIDEO;
}

export const MODEL_LABEL: Record<VideoModel, string> = { reel: "القائمة الذهبية", cards: "الكروت", wall: "جدار الأسماء" };
export const PALETTE_LABEL: Record<VideoPalette, string> = { original: "الأصلي", berry: "توت وكريمي", sea: "بحر وشمس", custom: "لون خاص" };
/** «جدار الأسماء» was designed in «بحر وشمس», so the same colours are not offered twice. */
export const palettesFor = (m: VideoModel): VideoPalette[] => (m === "wall" ? ["sea", "berry", "custom"] : ["original", "berry", "sea", "custom"]);
export const paletteOf = (s: DrawVideoStyle): VideoPalette => (s.model === "wall" && s.palette === "original" ? "sea" : s.palette);

// ---------------------------------------------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------------------------------------------

export interface VideoTheme {
  dark: boolean;
  bg: string;
  text: string;
  muted: string;
  /** Big numbers, arrows, frames (a gradient). */
  accent: string[];
  /** The page the winner is shown on (a gradient) and the text over it. */
  flood: string[];
  on: string;
  soft: string;
  /** The winner's name over the flood. */
  hi: string;
  disc: string;
  discLetter: string[];
  tiles: string[];
  tileText: string[];
  dim: string;
  dimText: string;
  confetti: string[];
  /** Avatars take a colour from the name itself (the original reel). */
  rainbow?: boolean;
}

type RGB = [number, number, number];
const rgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
export const mix = (a: string, b: string, k: number) => {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v + (y[i] - v) * k));
};
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** White or ink, whichever reads better on every given colour. */
export const onColor = (bgs: string[], ink = "#140f22") => (Math.min(...bgs.map((b) => contrast(b, "#ffffff"))) >= Math.min(...bgs.map((b) => contrast(b, ink))) ? "#ffffff" : ink);
/** The colour itself, moved towards `to` only as far as needed to stand out from `from`. */
const standOut = (c: string, from: string, to: string, min: number) => {
  for (let k = 0; k <= 1; k += 0.05) {
    const m = mix(c, to, k);
    if (contrast(m, from) >= min) return m;
  }
  return to;
};
/** Turns the hue by `deg` and gives grey colours enough colour to tell the tiles apart. */
const turn = (h: string, deg: number) => {
  const [r, g, b] = rgb(h).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const hue = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const H = (hue * 60 + deg + 360) % 360;
  const f = (n: number) => {
    const k = (n + H / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return toHex([f(0), f(8), f(4)]);
};

function customTheme(primary: string, bg: string): VideoTheme {
  const text = onColor([bg]);
  const p = standOut(primary, bg, text, 1.7);
  const tiles = [p, turn(p, 32), mix(p, text, 0.38), turn(p, -38), mix(p, bg, 0.35), turn(p, 165)].map((t) => standOut(t, bg, text, 1.25));
  const flood = [mix(p, "#000000", 0.1), p];
  const on = onColor(flood);
  return {
    dark: text === "#ffffff",
    bg,
    text,
    muted: mix(text, bg, 0.3),
    accent: [standOut(p, bg, text, 3.2), standOut(mix(p, text, 0.25), bg, text, 3.2)],
    flood,
    on,
    soft: mix(on, p, 0.12),
    hi: on,
    disc: on,
    discLetter: flood,
    tiles,
    tileText: tiles.map((t) => onColor([t])),
    dim: mix(bg, text, 0.08),
    dimText: mix(bg, text, 0.38),
    confetti: [tiles[1], on, tiles[5], tiles[3], bg],
  };
}

const BERRY: VideoTheme = {
  dark: false, bg: "#f7eee0", text: "#3f1020", muted: "#7d5e53", accent: ["#7a1531", "#b8324f"], flood: ["#5f0f26", "#8e1c3b"], on: "#fbf1e2", soft: "#f2cfc2", hi: "#f3c969",
  disc: "#fbf1e2", discLetter: ["#7a1531", "#b8324f"], tiles: ["#7a1531", "#c4566b", "#e9b7a8", "#d9a441", "#3f1020", "#b8324f"], tileText: ["#fbf1e2", "#ffffff", "#3f1020", "#3f1020", "#f2cfc2", "#ffffff"],
  dim: "#ecdfcc", dimText: "#a88f7d", confetti: ["#d9a441", "#fbf1e2", "#e9b7a8", "#2d0712"],
};
const SEA: VideoTheme = {
  dark: true, bg: "#062b3a", text: "#ffffff", muted: "#8fbac2", accent: ["#ffd65c", "#ffb627"], flood: ["#ffd65c", "#ffbe33"], on: "#062b3a", soft: "#5b4300", hi: "#062b3a",
  disc: "#062b3a", discLetter: ["#ffd65c", "#ffb627"], tiles: ["#0e4a5c", "#17768a", "#3fb8af", "#e8f5f1", "#ffc83d", "#0b5563"], tileText: ["#a9e5df", "#ffffff", "#062b3a", "#062b3a", "#062b3a", "#e8f5f1"],
  dim: "#0a3546", dimText: "#4c7c8a", confetti: ["#17768a", "#ffffff", "#062b3a", "#ff6b4a"],
};
const CARDS: VideoTheme = {
  dark: false, bg: "#fbf6ef", text: "#1b1230", muted: "#6f6680", accent: ["#5b2be0", "#5b2be0"], flood: ["#5b2be0", "#5b2be0"], on: "#ffffff", soft: "#e9e1ff", hi: "#ffd23f",
  disc: "#ffffff", discLetter: ["#5b2be0", "#5b2be0"], tiles: ["#ff4f8b", "#ff8a1f", "#00a88f", "#2f6bff", "#d99a00", "#5b2be0"], tileText: Array(6).fill("#ffffff"),
  dim: "#efe8dc", dimText: "#a89fb5", confetti: ["#ffd23f", "#ff4f8b", "#ffffff", "#ff8a1f", "#4de0c6"],
};
const REEL: VideoTheme = {
  dark: true, bg: "#1f0c47", text: "#ffffff", muted: "#c9bfe6", accent: ["#fbbf24", "#fde68a"], flood: ["#6947c1", "#9c309f"], on: "#ffffff", soft: "#e9e1ff", hi: "#ffffff",
  disc: "#ffffff", discLetter: ["#6947c1", "#9c309f"], tiles: ["#8b5cf6", "#ec4899", "#fbbf24", "#22b8cf", "#c084fc", "#f97316"], tileText: ["#ffffff", "#ffffff", "#3b1d00", "#ffffff", "#2a0f4d", "#ffffff"],
  dim: "#2c1857", dimText: "#8f7fb8", confetti: ["#fde68a", "#c4b5fd", "#f9a8d4", "#a5f3fc"], rainbow: true,
};

export function videoTheme(s: DrawVideoStyle): VideoTheme {
  const p = paletteOf(s);
  if (p === "custom") return customTheme(s.primary, s.bg);
  if (p === "berry") return BERRY;
  if (p === "sea") return SEA;
  return s.model === "cards" ? CARDS : REEL;
}
