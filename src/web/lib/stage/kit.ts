import type { VideoTheme } from "../../../shared/drawvideo";

/** Shared drawing helpers of the winner videos. Every scene is a pure function of time, drawn on one canvas. */
export const FONT = `"Thmanyah Sans", "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif`;
export const PI = Math.PI;
export const TAU = PI * 2;
export const C = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** 0…1 progress of t between a and b. */
export const P = (t: number, a: number, b: number) => C((t - a) / (b - a));
export const L = (a: number, b: number, k: number) => a + (b - a) * k;
export const outC = (x: number) => 1 - (1 - x) ** 3;
export const outQ = (x: number) => 1 - (1 - x) ** 5;
export const inC = (x: number) => x ** 3;
export const io = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
export const sine = (x: number) => 0.5 - 0.5 * Math.cos(PI * x);
export const back = (x: number, s = 1.4) => 1 + (s + 1) * (x - 1) ** 3 + s * (x - 1) ** 2;
/** A fixed pseudo-random number for (i, s): the picture is the same however often a moment is drawn. */
export const R = (i: number, s = 0) => {
  let h = Math.imul(i + 1, 374761393) ^ Math.imul(s + 7, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
export const alpha = (hex: string, a: number) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",")},${a})`;
export const fmt = (n: number) => n.toLocaleString("en-US");

/** Shown for a winner whose account name Meta did not give. */
export const NO_NAME = "مشارك";
export const people = (n: number) => (n === 1 ? "مشارك واحد" : n === 2 ? "مشاركين اثنين" : `${fmt(n)} ${n >= 3 && n <= 10 ? "مشاركين" : "مشارك"}`);

/** [time, sound, strength] */
export type Cue = [number, "tick" | "card" | "note" | "whoosh" | "riser" | "thud" | "beep" | "go" | "flow" | "lock" | "heart" | "hit" | "burst" | "win", number];

export interface SceneInput {
  W: number;
  H: number;
  wide: boolean;
  theme: VideoTheme;
  /** Participants' names (a sample when there are many) — may or may not include the winner. */
  names: string[];
  /** The real number of participants. */
  total: number;
  winner: string;
  comment: string | null;
  /** «الفائز الأول» */
  title: string;
  drawName: string;
  footer: string;
  /** Facebook names are people's names: no @. */
  plain: boolean;
  /** Varies the motion between winners. */
  seed: number;
}
export interface Scene {
  /** When the winner appears. */
  reveal: number;
  /** When the video is complete. */
  end: number;
  cues: Cue[];
  draw: (ctx: CanvasRenderingContext2D, t: number, quality: number) => void;
}

export interface TxtOpts {
  w?: number;
  a?: CanvasTextAlign;
  max?: number;
  ltr?: boolean;
}

export class Pen {
  x!: CanvasRenderingContext2D;
  constructor(
    readonly W: number,
    readonly H: number,
    readonly plain: boolean,
  ) {}

  label = (name: string) => (this.plain || name === NO_NAME ? name : `@${name}`);
  /** The page is right-to-left; an @account must still be written left-to-right. */
  dir = (s: string): CanvasDirection => (/[\u0590-\u08ff]/.test(s) ? "rtl" : "ltr");
  ini = (name: string) => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? "★").toUpperCase();

  txt(s: string, X: number, Y: number, size: number, col: string | CanvasGradient, o: TxtOpts = {}) {
    const x = this.x;
    const { w = 700, a = "center", max = 0 } = o;
    x.save();
    x.direction = o.ltr ? this.dir(s) : "rtl";
    x.textAlign = a;
    x.textBaseline = "middle";
    x.font = `${w} ${size}px ${FONT}`;
    if (max) {
      const m = x.measureText(s).width;
      if (m > max) x.font = `${w} ${size * (max / m)}px ${FONT}`;
    }
    x.fillStyle = col;
    x.fillText(s, X, Y);
    x.restore();
  }
  /** A line rising out of its own mask. */
  rise(s: string, X: number, Y: number, size: number, col: string | CanvasGradient, k: number, o: TxtOpts = {}) {
    if (k <= 0) return;
    const x = this.x;
    x.save();
    x.beginPath();
    x.rect(0, Y - size * 0.78, this.W, size * 1.6);
    x.clip();
    this.txt(s, X, Y + (1 - outQ(k)) * size * 1.6, size, col, o);
    x.restore();
  }
  rr(X: number, Y: number, w: number, h: number, r: number) {
    this.x.beginPath();
    this.x.roundRect(X, Y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
  }
  circ(X: number, Y: number, r: number) {
    this.x.beginPath();
    this.x.arc(X, Y, Math.max(0, r), 0, TAU);
  }
  grad(cols: string[], X: number, Y: number, w: number, h: number) {
    if (cols.length < 2 || cols.every((c) => c === cols[0])) return cols[0] as unknown as CanvasGradient;
    const g = this.x.createLinearGradient(X, Y, X + w, Y + h);
    cols.forEach((c, i) => g.addColorStop(i / (cols.length - 1), c));
    return g;
  }
  confetti(s: number, cols: string[], X: number, Y: number, v = 2700, seed = 1) {
    if (s <= 0) return;
    const x = this.x;
    for (let i = 0; i < 120; i++) {
      const a = R(i, seed) * TAU;
      const sp = v * (0.25 + 0.75 * R(i, seed + 1));
      const e = (1 - Math.exp(-2.6 * s)) / 2.6;
      const px = X + Math.cos(a) * sp * e + Math.sin(s * 2 + i) * 18;
      const py = Y + (Math.sin(a) * sp - v * 0.6 * R(i, seed + 4)) * e + 420 * (s - e);
      if (py > this.H + 60 || py < -80) continue;
      const z = 16 + R(i, seed + 2) * 24;
      x.save();
      x.translate(px, py);
      x.rotate(R(i, seed + 3) * TAU + s * (R(i, seed + 5) * 6 - 3));
      x.scale(1, Math.cos(s * (4 + R(i, seed + 6) * 6) + i));
      x.fillStyle = cols[i % cols.length];
      if (i % 3 === 0) x.fillRect(-z / 2, -z / 3.4, z, z / 1.7);
      else if (i % 3 === 1) {
        this.circ(0, 0, z * 0.36);
        x.fill();
      } else {
        x.beginPath();
        x.moveTo(0, -z * 0.5);
        x.lineTo(z * 0.5, z * 0.4);
        x.lineTo(-z * 0.5, z * 0.4);
        x.fill();
      }
      x.restore();
    }
  }
  /** The winner's comment, at most two lines. */
  comment(text: string | null, X: number, Y: number, size: number, col: string, k: number, max: number) {
    if (!text || k <= 0) return 0;
    const x = this.x;
    x.save();
    x.font = `500 ${size}px ${FONT}`;
    const lines = wrap(x, `«${text.slice(0, 220)}»`, max, 2);
    x.restore();
    lines.forEach((l, i) => this.rise(l, X, Y + i * size * 1.45, size, col, C(k - i * 0.08), { w: 500, max }));
    return lines.length;
  }
}

export function wrap(x: Pick<CanvasRenderingContext2D, "measureText">, text: string, maxW: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && x.measureText(t).width > maxW) {
      out.push(line);
      line = w;
      if (out.length === maxLines) {
        out[maxLines - 1] = `${out[maxLines - 1].replace(/\s*\S*$/, "")} …»`;
        return out;
      }
    } else line = t;
  }
  if (line) out.push(line);
  return out;
}

/** Where the winner page puts things (tall story / wide screen). */
export const revealLayout = (wide: boolean) =>
  wide
    ? { ax: 1440, ay: 500, r: 270, tx: 610, tw: 1000, badge: 230, congrats: 400, name: 570, comment: 715, foot: 1035 }
    : { ax: 540, ay: 760, r: 290, tx: 540, tw: 960, badge: 372, congrats: 1160, name: 1315, comment: 1450, foot: 1790 };

/** Eases through [time, value, easing] points. */
export type Key = [number, number, ((x: number) => number)?];
export const track = (t: number, keys: Key[]) => {
  let v = keys[0][1];
  for (let i = 1; i < keys.length; i++) if (t >= keys[i - 1][0]) v = L(keys[i - 1][1], keys[i][1], (keys[i][2] ?? io)(P(t, keys[i - 1][0], keys[i][0])));
  return v;
};

/** Sounds for every time the row under the marker changes. */
export function crossings(p: (t: number) => number, a: number, b: number, kind: "tick" | "card", gap: number, top: number): Cue[] {
  const out: Cue[] = [];
  let l = Math.round(p(a));
  let last = -1;
  for (let t = a; t < b; t += 1 / 240) {
    const r = Math.round(p(t));
    if (r === l) continue;
    if (t - last > gap) {
      out.push([t, kind, C(1.15 - Math.abs(p(t + 0.01) - p(t - 0.01)) / 0.02 / top, 0.35, 1)]);
      last = t;
    }
    l = r;
  }
  return out;
}

/** `n` names in a mixed order with the winner at `at`. A short list repeats (a wheel keeps turning), a long one is a sample. */
export function lineUp(names: string[], winner: string, n: number, at: number, seed: number): string[] {
  const others = [...new Set(names.filter((x) => x && x !== winner))];
  const order = others.map((x, i) => [R(i, seed + 90), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  // Few people: the winner passes by like everybody else before the end.
  if (order.length < n) order.splice(Math.floor(R(1, seed) * (order.length + 1)), 0, winner);
  const out = Array.from({ length: n }, (_, i) => order[i % order.length]);
  // Rotate so that the winner sits exactly at `at` when the list repeats, or simply takes the place.
  const j = order.indexOf(winner);
  if (j >= 0) return Array.from({ length: n }, (_, i) => order[(((i - at + j) % order.length) + order.length) % order.length]);
  out[at] = winner;
  return out;
}

/** The page the winner is shown on: the letter in a disc, the name, the congratulation and the comment. */
export function winnerPage(pen: Pen, s: SceneInput, b: number, from?: { x: number; y: number; size: number; ny: number; nsize: number; k: number }) {
  const { theme: th, W } = s;
  const x = pen.x;
  const q = revealLayout(s.wide);
  // `from`: the letter and the name travel from the winner's tile to their places instead of appearing.
  const lx = from ? L(from.x, q.ax, from.k) : q.ax;
  const ly = from ? L(from.y, q.ay + q.r * 0.06, from.k) : q.ay + q.r * 0.06;
  const ls = from ? L(from.size, q.r * 1.07, from.k) : q.r * 1.07;
  const moving = () => {
    if (from) pen.txt(pen.label(s.winner), L(from.x, q.tx, from.k), L(from.ny, q.name, from.k), L(from.nsize, 112, from.k), b > 0.3 ? th.hi : th.on, { w: 900, max: L(from.nsize * 8, q.tw, from.k), ltr: true });
  };
  if (from) pen.txt(pen.ini(s.winner), lx, ly, ls, th.on, { w: 900 });
  if (b <= 0) return moving();
  // slow rays
  x.save();
  x.translate(q.ax, q.ay);
  x.rotate(b * 0.12);
  x.fillStyle = alpha(th.on, 0.07);
  const rl = 1600 * outQ(P(b, 0, 0.9));
  for (let i = 0; i < 14; i++) {
    x.rotate(TAU / 14);
    x.beginPath();
    x.moveTo(0, 0);
    x.lineTo(-rl * 0.11, -rl);
    x.lineTo(rl * 0.11, -rl);
    x.fill();
  }
  x.restore();
  pen.confetti(b, th.confetti, q.ax, q.ay, 2900, s.seed + 1);
  const a = back(P(b, 0, 0.6), 1.6);
  const pl = 1 + 0.012 * Math.sin(b * 3.4);
  x.fillStyle = th.hi;
  pen.circ(q.ax, q.ay, q.r * a * pl);
  x.fill();
  x.fillStyle = th.disc;
  pen.circ(q.ax, q.ay, q.r * 0.88 * a * pl);
  x.fill();
  x.save();
  if (from) x.clip();
  x.translate(lx, ly);
  if (!from) x.scale(a, a);
  pen.txt(pen.ini(s.winner), 0, 0, ls, pen.grad(th.discLetter, -110, -110, 220, 220), { w: 900 });
  x.restore();
  // badge
  x.save();
  x.translate(q.tx, q.badge);
  const bk = back(P(b, 0.15, 0.65), 1.5);
  x.scale(bk, bk);
  x.rotate(-0.035);
  const label = `${s.title} 🏆`;
  x.font = `900 50px ${FONT}`;
  const bw = Math.min(700, x.measureText(label).width + 100);
  x.fillStyle = th.disc;
  pen.rr(-bw / 2, -52, bw, 104, 52);
  x.fill();
  pen.txt(label, 0, 4, 50, pen.grad(th.discLetter, -bw / 2, 0, bw, 0), { w: 900, max: bw - 60 });
  x.restore();
  pen.rise("مبروك!", q.tx, q.congrats, 150, th.on, P(b, 0.12, 0.75), { w: 900 });
  if (from) moving();
  else pen.rise(pen.label(s.winner), q.tx, q.name, 112, th.hi, P(b, 0.22, 0.85), { w: 900, max: q.tw, ltr: true });
  pen.comment(s.comment, q.tx, q.comment, 46, th.on, P(b, 0.34, 0.95), q.tw - 60);
  pen.rise(s.footer, W / 2, q.foot, 34, th.soft, P(b, 0.45, 1.05), { w: 500, max: W - 100 });
}
