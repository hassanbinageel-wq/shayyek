import { WALL_NAMES } from "../../../shared/drawvideo";
import { alpha, C, fmt, FONT, inC, io, L, outC, outQ, P, Pen, R, winnerPage, type Cue, type Scene, type SceneInput } from "./kit";

interface Item {
  i: number;
  r: number; // 0 = the winner, higher leaves earlier
  name: string;
  label: string;
  c: number;
  k: number; // the last step it is still in
  row: number;
  p: [number, number][];
}
interface Step {
  n: number;
  cols: number;
  cw: number;
  ch: number;
  w: number;
  h: number;
  f: number;
}

/** The columns that give the biggest writing for `n` names in this area. */
function gridFor(n: number, aw: number, ah: number, wide: boolean, small: boolean): Step {
  if (n <= 8) {
    const cols = Math.min(n, wide ? (n <= 3 ? n : n <= 4 ? 2 : Math.ceil(n / 2)) : n === 1 ? 1 : 2);
    const cw = Math.min(510, aw / cols);
    const ch = Math.min(384, ah / Math.ceil(n / cols));
    return { n, cols, cw, ch, w: cw - 24, h: ch - 28, f: Math.min(62, cw * 0.125) };
  }
  let best: Step | null = null;
  for (let cols = 1; cols <= 60; cols++) {
    const cw = Math.min(510, aw / cols);
    const ch = Math.min(120, ah / Math.ceil(n / cols));
    const f = Math.min(56, cw * 0.15, ch * (small ? 0.72 : 0.54));
    if (!best || f > best.f + 0.01) best = { n, cols, cw, ch, f, w: cw - C(cw * 0.05, 2, 20), h: ch - C(ch * 0.14, 2.2, 16) };
  }
  return best!;
}

/** The steps the number goes down through: only the ones below this draw's own count. */
export function wallSteps(shown: number): number[] {
  const out = [shown];
  for (const n of [1000, 300, 100, 20, 6]) if (n < out[out.length - 1] * 0.8) out.push(n);
  return out;
}

/** «جدار الأسماء»: everybody's name from the first frame; the names grow as the number goes down, until one is left. */
export function wallScene(s: SceneInput): Scene {
  const { W, H, theme: th, wide } = s;
  const pen = new Pen(W, H, s.plain);
  const others = [...new Set(s.names.filter((n) => n && n !== s.winner))].slice(0, Math.max(0, Math.min(WALL_NAMES, Math.max(1, s.total)) - 1));
  const M = others.length + 1;
  const total = Math.max(s.total, M);
  const S = wallSteps(M);
  const last = S.length - 1;
  const asText = M > 1000; // the first picture is bare names, too many for plates
  const Y0 = wide ? 285 : 505;
  const Y1 = wide ? 985 : 1725;
  const cy = (Y0 + Y1) / 2;
  const area = wide ? W : 1060;
  const G = S.map((n, i) => gridFor(n, i || !asText ? area - 20 : W, Y1 - Y0, wide, i === 0 && asText));
  // when each step begins, then the light hopping between the last ones, then the winner
  const first = M > 300 ? 2.7 : 1.9;
  const E = S.slice(1).map((_, i) => first + i * 1.09);
  const hopAt = last ? E[last - 1] + 0.95 : 1.5;
  const lastN = S[last];
  const hopLen = lastN > 1 ? 1.3 : 0.4;
  const ev = hopAt + hopLen + 0.3;

  // ---- people: who stays until when ----
  const order = others.map((n, i) => [R(i, s.seed + 41), n] as const).sort((a, b) => a[0] - b[0]);
  const ranked = [s.winner, ...order.map((o) => o[1])];
  const slot = ranked.map((_, i) => i).sort((a, b) => R(a, s.seed + 5) - R(b, s.seed + 5));
  const cols0 = G[0].cols;
  const rows0 = Math.ceil(M / cols0);
  const items: Item[] = ranked.map((name, r) => {
    const i = slot[r];
    const row = Math.floor(i / cols0);
    const inRow = row === rows0 - 1 ? M - row * cols0 : cols0;
    let k = 0;
    while (k < last && r < S[k + 1]) k++;
    return { i, r, name, label: pen.label(name), c: Math.floor(R(i, 12) * 6), k, row, p: [[W / 2 + ((i % cols0) - (inRow - 1) / 2) * G[0].cw, cy + (row - (rows0 - 1) / 2) * G[0].ch]] };
  });
  for (let q = 1; q <= last; q++) {
    const g = G[q];
    const left = items.filter((a) => a.k >= q).sort((a, b) => a.p[q - 1][1] - b.p[q - 1][1]);
    const rows = Math.ceil(left.length / g.cols);
    for (let r = 0; r < rows; r++)
      left
        .slice(r * g.cols, (r + 1) * g.cols)
        .sort((a, b) => a.p[q - 1][0] - b.p[q - 1][0])
        .forEach((a, j, l) => a.p.push([W / 2 + (j - (l.length - 1) / 2) * g.cw, cy + (r - (rows - 1) / 2) * g.ch]));
  }
  const win = items[0];
  items.sort((a, b) => b.r - a.r);
  const finals = items.filter((a) => a.k === last).sort((a, b) => a.p[last][1] - b.p[last][1] || a.p[last][0] - b.p[last][0]);
  const hops: [number, Item][] = [];
  if (finals.length > 1) {
    const wi = finals.indexOf(win);
    const step = finals.length > 3 && finals.length % 5 ? 5 : 1;
    let t = 0;
    let g = 0.08;
    for (let i = 0; i < 13; i++) {
      hops.push([t, finals[(((wi + (12 - i) * step) % finals.length) + finals.length) % finals.length]]);
      t += g;
      g *= 1.17;
    }
    const z = (hopLen - 0.1) / hops[12][0];
    for (const h of hops) h[0] = hopAt + h[0] * z;
  } else hops.push([hopAt, win]);

  // ---- the rows run left and right and come to rest exactly on the grid ----
  const period = asText ? W : W + G[0].cw * 1.3;
  const pad = asText ? 0 : G[0].cw * 0.65;
  const rowShift = (row: number, t: number) => {
    const left = Math.max(0, first - (M > 300 ? 0.25 : 0.7) - t);
    return (row % 2 ? 1 : -1) * (70 + R(row, 5) * 110) * Math.pow(left, 1.7);
  };
  const run = (X: number, row: number, t: number) => ((((X + rowShift(row, t) + pad) % period) + period) % period) - pad;
  const z0 = Math.log(C(52 / G[0].f, 1, 6.2));
  const zoomAt = (t: number) => Math.exp(L(z0, 0, io(P(t, 0, 1.75))));

  // The full wall is one picture whose rows slide (thousands of names every frame would be too heavy for a phone).
  const textCol = (c: number) => (th.dark ? [th.tiles[2], th.dimText, th.tiles[3], th.text, th.accent[0], th.muted] : [th.accent[0], th.muted, th.text, th.tiles[1], th.dimText, th.accent[1]])[c];
  const ATLAS = 1.5;
  let atlas: HTMLCanvasElement | null = null;
  const makeAtlas = () => {
    const cv = document.createElement("canvas");
    cv.width = Math.round(W * ATLAS);
    cv.height = Math.ceil(rows0 * G[0].ch * ATLAS);
    const x = cv.getContext("2d")!;
    x.scale(ATLAS, ATLAS);
    x.textAlign = "center";
    x.textBaseline = "middle";
    for (const a of items) {
      x.font = `500 ${G[0].f}px ${FONT}`;
      x.fillStyle = textCol(a.c);
      x.direction = pen.dir(a.label);
      const Y = (a.row + 0.5) * G[0].ch;
      const X = a.p[0][0];
      const half = G[0].cw / 2;
      for (const o of X < half ? [0, W] : X > W - half ? [0, -W] : [0]) x.fillText(a.label, X + o, Y, G[0].w * 0.98);
    }
    return cv;
  };

  const counts = [total, ...S.slice(1)];
  const countAt = (t: number) => {
    let v = counts[0] * (total > 20 ? L(0.35, 1, outC(P(t, 0, 1.3))) : 1);
    E.forEach((e, i) => {
      if (t >= e) v = L(counts[i], counts[i + 1], outC(P(t, e, e + 0.6)));
    });
    return Math.round(v);
  };
  const headY = wide ? { a: 46, b: 134, c: 232, s: 132, h: 285 } : { a: 190, b: 315, c: 436, s: 180, h: 505 };
  const footY = wide ? 1035 : 1790;

  const cues: Cue[] = [[0.02, "whoosh", 0.9]];
  if (M > 100) cues.push([Math.max(0.4, first - 1.6), "flow", 1.2]);
  E.forEach((e) => cues.push([e - 0.6, "riser", 0.6], [e, "thud", 1], [e + 0.22, "whoosh", 0.7]));
  hops.forEach((h, i) => cues.push([h[0], "note", i]));
  cues.push([ev - 0.02, "whoosh", 1], [ev + 0.3, "hit", 1], [ev + 0.34, "win", 1]);

  return {
    reveal: ev,
    end: ev + 4.7,
    cues,
    draw(ctx, t, quality) {
      const x = (pen.x = ctx);
      x.fillStyle = th.bg;
      x.fillRect(0, 0, W, H);
      const r = t - ev;
      let sg = 0;
      E.forEach((e, i) => {
        if (t >= e) sg = i + 1;
      });
      const lit = hops.filter((h) => h[0] <= t).pop();
      const zo = zoomAt(t);
      const sh = sg ? Math.exp(-(t - E[sg - 1]) * 9) * 10 : 0;
      x.save();
      x.translate(W / 2 + Math.sin(t * 90) * sh, cy + Math.cos(t * 70) * sh);
      x.scale(zo, zo);
      x.translate(-W / 2, -cy);
      if (asText && !atlas && t > 0.02) atlas = makeAtlas();
      const whole = asText && zo < 1.7 && t < (E[0] ?? hopAt);
      if (whole && atlas) {
        const top = cy - (rows0 * G[0].ch) / 2;
        const rh = G[0].ch;
        for (let row = 0; row < rows0; row++) {
          const dx = ((rowShift(row, t) % W) + W) % W;
          x.drawImage(atlas, 0, row * rh * ATLAS, atlas.width, rh * ATLAS, dx, top + row * rh, W, rh);
          if (dx > 0.01) x.drawImage(atlas, 0, row * rh * ATLAS, atlas.width, rh * ATLAS, dx - W, top + row * rh, W, rh);
        }
      } else {
        const vx = W / 2 / zo + G[0].cw;
        const vy = (Y1 - Y0) / 2 / zo + G[0].ch * 2;
        x.textBaseline = "middle";
        for (const a of items) {
          const gone = a.k < last ? E[a.k] : Infinity;
          if (t > gone + 0.85) continue;
          if (a.r === 0 && r > 0) continue;
          let X = run(a.p[0][0], a.row, t);
          let Y = a.p[0][1];
          if (zo > 1.01 && (Math.abs(X - W / 2) > vx || Math.abs(Y - cy) > vy)) continue;
          let { w, h, f } = G[0];
          let plate = asText ? 0 : 1;
          let big = S[0] <= 8 ? 1 : 0;
          let rot = 0;
          let al = 1;
          for (let q = 1; q <= a.k; q++) {
            const e = E[q - 1] + 0.26 + R(a.i, 2) * 0.12;
            const m = io(P(t, e, e + 0.52));
            if (m <= 0) break;
            X = L(X, a.p[q][0], m);
            Y = L(Y, a.p[q][1], m);
            w *= Math.pow(G[q].w / w, m);
            h *= Math.pow(G[q].h / h, m);
            f *= Math.pow(G[q].f / f, m);
            if (q === 1 && asText) plate = m;
            if (S[q] <= 8) big = m;
          }
          if (t > gone) {
            if (quality < 0.5 && a.r % 3) continue; // fewer falling names on a slow phone
            const d = R(a.i, 5) * 0.22;
            const q = P(t, gone + d, gone + d + 0.55);
            if (q >= 1) continue;
            X += (R(a.i, 9) - 0.5) * 300 * q;
            Y += q * q * (800 + R(a.i, 8) * 900);
            rot = (R(a.i, 7) - 0.5) * 1.6 * q;
            al = 1 - inC(q);
          }
          if (Y > H + h || X < -w || X > W + w) continue;
          if (plate < 0.5 && atlas && zo < 1.7) {
            // still bare small writing: a cut of the ready picture, not new writing
            const cw = G[0].cw;
            const rh = G[0].ch;
            const z = f / G[0].f;
            x.save();
            x.translate(X, Y);
            if (rot) x.rotate(rot);
            x.globalAlpha = al;
            if (plate > 0) {
              x.fillStyle = alpha(th.tiles[a.c], plate);
              pen.rr(-w / 2, -h / 2, w, h, h * 0.36);
              x.fill();
            }
            x.drawImage(atlas, (a.p[0][0] - cw / 2) * ATLAS, a.row * rh * ATLAS, cw * ATLAS, rh * ATLAS, (-cw * z) / 2, (-rh * z) / 2, cw * z, rh * z);
            x.restore();
            continue;
          }
          const on = lit?.[1] === a;
          const dim = !!lit && !on;
          x.save();
          x.translate(X, Y);
          if (rot) x.rotate(rot);
          if (on) {
            const u = 1.035 + 0.05 * Math.exp(-(t - lit![0]) * 10);
            x.scale(u, u);
          }
          if (plate > 0) {
            x.globalAlpha = al * plate;
            x.fillStyle = on ? pen.grad(th.flood, -w / 2, -h / 2, w, h) : dim ? th.dim : th.tiles[a.c];
            pen.rr(-w / 2, -h / 2, w, h, Math.min(h * 0.36, 48));
            x.fill();
          }
          x.globalAlpha = al;
          const tc = on ? th.on : dim ? th.dimText : plate > 0.5 ? th.tileText[a.c] : textCol(a.c);
          if (big > 0) pen.txt(pen.ini(a.name), 0, -h * 0.16, L(10, h * 0.53, big), tc, { w: 900 });
          x.font = `${f < 12 ? 500 : 700} ${f}px ${FONT}`;
          x.textAlign = "center";
          x.fillStyle = tc;
          x.direction = pen.dir(a.label);
          x.fillText(a.label, 0, f * 0.06 + big * h * 0.31, w * 0.92);
          x.restore();
        }
      }
      x.restore();
      // the number stands on its own plate while the names run behind it
      const up = inC(P(r, -0.05, 0.32)) * 640;
      const pk = outQ(P(t, 0.15, 0.6));
      if (up < 630 && pk > 0) {
        const hh = headY.h;
        const g = x.createLinearGradient(0, 0, 0, hh);
        g.addColorStop(0, th.bg);
        g.addColorStop(0.93, th.bg);
        g.addColorStop(1, alpha(th.bg, 0));
        x.save();
        x.translate(0, -up - (1 - pk) * (hh + 5));
        if (zo > 1.001 || t < first || sg) {
          x.fillStyle = g;
          x.fillRect(0, 0, W, hh);
        }
        const bump = E.reduce((b, e) => (t >= e ? Math.exp(-(t - e) * 7) : b), 0);
        pen.txt(s.drawName, W / 2, headY.a, 42, th.muted, { w: 500, max: W - 160 });
        x.save();
        x.translate(W / 2, headY.b);
        x.scale(1 + 0.1 * bump, 1 + 0.1 * bump);
        pen.txt(fmt(countAt(t)), 0, 0, headY.s, pen.grad(th.accent, -330, -60, 660, 120), { w: 900, ltr: true });
        x.restore();
        const ask = t >= (E[last - 1] ?? hopAt - 0.3);
        const [line, from] = ask ? [`مين ${s.title}؟`, E[last - 1] ?? hopAt - 0.3] : sg ? ["باقي في السحب", E[0]] : [total > M ? "مشارك في السحب" : "كل اسم هنا مشارك", 0.2];
        pen.rise(line, W / 2, headY.c, 46, th.text, P(t, from, from + 0.45), { w: 700, max: W - 160 });
        x.restore();
      }
      if (t < first + 1 && r < 0) {
        const g = x.createLinearGradient(0, Y1 - 10, 0, Y1 + 35);
        g.addColorStop(0, alpha(th.bg, 0));
        g.addColorStop(1, th.bg);
        x.fillStyle = g;
        x.fillRect(0, Y1 - 10 + (1 - pk) * (H - Y1), W, H - Y1 + 10);
      }
      x.globalAlpha = P(t, 0.3, 0.6) * (1 - P(r, 0, 0.2));
      pen.txt(s.footer, W / 2, footY, 34, th.muted, { w: 500, max: W - 100 });
      x.globalAlpha = 1;
      if (r > 0) {
        const a = win.p[last];
        const z = G[last];
        const g = io(P(r, 0, 0.6));
        const w = L(z.w, W * 2.7, g);
        const h = L(z.h, H * 1.95, g);
        const l = L(a[0] - z.w / 2, 0, g);
        const tp = L(a[1] - z.h / 2, 0, g);
        x.fillStyle = pen.grad(th.flood, l, tp, L(z.w, W, g), L(z.h, H, g));
        pen.rr(L(a[0], W / 2, g) - w / 2, L(a[1], H / 2, g) - h / 2, w, h, 48);
        x.fill();
        winnerPage(pen, s, r - 0.38, { x: a[0], y: a[1] - z.h * 0.16, size: z.h * 0.53, ny: a[1] + z.h * 0.31 + z.f * 0.06, nsize: z.f, k: io(P(r, 0, 0.7)) });
      }
    },
  };
}
