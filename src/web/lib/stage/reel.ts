import { mix, onColor } from "../../../shared/drawvideo";
import { alpha, back, C, crossings, FONT, inC, io, L, lineUp, outC, outQ, P, Pen, people, PI, R, revealLayout, sine, TAU, track, type Cue, type Key, type Scene, type SceneInput } from "./kit";

/** The rail marker: long when few take part, thin when many do (never so thin that it disappears). */
export const railLength = (count: number, rail: number) => L(rail * 0.32, rail * 0.022, P(Math.log10(Math.max(1, count)), 1.3, 5.1));

/** «القائمة»: 3-2-1, the list turns up and down past the gold band, stops on the winner, then fireworks. */
export function reelScene(s: SceneInput): Scene {
  const { W, H, theme: th, wide } = s;
  const pen = new Pen(W, H, s.plain);
  const big = s.total >= 10_000;
  const N = big ? 150 : 72;
  const flip = s.seed % 2 === 1; // half of the winners come from the other end of the list
  const turn = (v: number) => (flip ? N - 1 - v : v);
  const jig = s.seed % 5;
  const TG = turn((big ? 92 : 47) - jig);
  const Q = (big ? [6, 120, 48, 100, 76] : [9, 62, 25, 56, 38]).map((v, i) => turn(v - (i ? jig : 0)));
  const list = lineUp(s.names, s.winner, N, TG, s.seed);
  const T0 = 2.1;
  const TS = 8.35;
  const reveal = 9.25;
  const keys: Key[] = [
    [T0, Q[0]],
    [3.55, Q[1], (u) => sine(Math.pow(u, 1.25))],
    [4.75, Q[2], sine],
    [5.75, Q[3], sine],
    [6.65, Q[4], sine],
    [TS, TG, (u) => 1 - Math.pow(1 - u, 3.2)],
  ];
  const at = (t: number) => track(t, keys);

  const CX = W / 2;
  const CY = wide ? 622 : 1010;
  const DR = wide ? 320 : 455; // the drum's radius
  const DA = wide ? 0.372 : 0.262; // the angle between two names
  const BW = wide ? 1160 : 920;
  const BX = CX - BW / 2;
  const BH = wide ? 325 : 500;
  const railH = wide ? 440 : 660;
  const cdR = wide ? 200 : 250;
  const q0 = revealLayout(wide);
  const pos = wide
    ? { pill: 58, title: 150, ts: 76, count: 236, foot: 1040, badge: 250, name: 440, congrats: 580, comment: 715, r: 215 }
    : { pill: 190, title: 330, ts: 96, count: 432, foot: 1790, badge: 440, name: 1135, congrats: 1275, comment: 1436, r: 205 };

  // ---- colours ----
  const gold = th.accent[0];
  const deep = th.rainbow ? "#b9770e" : mix(gold, "#000000", 0.28);
  const shine = th.rainbow ? "#fff3c4" : mix(gold, "#ffffff", 0.72);
  const glowCol = th.rainbow ? "#8b5cf6" : th.dark ? mix(th.tiles[1], th.accent[1], 0.15) : th.tiles[2];
  const lines = th.rainbow ? "#c4b5fd" : mix(th.text, glowCol, 0.4);
  const bgTop = th.rainbow ? "#0c0624" : th.dark ? mix(th.bg, "#000000", 0.35) : mix(th.bg, "#ffffff", 0.35);
  const bgEnd = th.rainbow ? "#070311" : th.dark ? mix(th.bg, "#000000", 0.5) : mix(th.bg, th.tiles[2], 0.18);
  const edge = th.rainbow ? "#08031a" : th.dark ? mix(th.bg, "#000000", 0.65) : mix(th.bg, th.text, 0.22);
  const cong = th.rainbow ? "#fde68a" : th.accent[th.accent.length - 1];
  const onGold = th.rainbow ? "#3b1d00" : onColor([gold, mix(gold, shine, 0.5)]);
  const goldFill = (X: number, w: number) => {
    const g = pen.x.createLinearGradient(X, 0, X + w, 0);
    for (const [o, c] of [[0, deep], [0.22, gold], [0.5, shine], [0.78, gold], [1, deep]] as const) g.addColorStop(o, c);
    return g;
  };
  // the badge carries dark or light writing, so its gradient stays on one side
  const badgeFill = (X: number, w: number) => (onGold === "#ffffff" ? pen.grad([deep, gold], X, 0, w, 0) : goldFill(X, w));

  const hash = (n: string) => {
    let h = 0;
    for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
    return h;
  };
  const avatar = (n: string, X: number, Y: number, r: number, ring: string | CanvasGradient | null) => {
    const x = pen.x;
    const h = hash(n);
    let ink = "#ffffff";
    if (th.rainbow) {
      const g = x.createLinearGradient(X - r, Y - r, X + r, Y + r);
      g.addColorStop(0, `hsl(${h % 360},78%,64%)`);
      g.addColorStop(1, `hsl(${((h % 360) + 50) % 360},72%,42%)`);
      x.fillStyle = g;
    } else {
      x.fillStyle = th.tiles[h % 6];
      ink = th.tileText[h % 6];
    }
    pen.circ(X, Y, r);
    x.fill();
    if (ring) {
      x.lineWidth = Math.max(3, r * 0.075);
      x.strokeStyle = ring;
      x.stroke();
    }
    pen.txt(pen.ini(n), X, Y + r * 0.06, r * 1.05, ink, { w: 900 });
  };

  // ---- a name with its avatar, drawn once and then moved as a picture ----
  const F = 58;
  const AR = 39;
  const NAME_MAX = 500;
  const SW = 760;
  const SH = 110;
  const SS = 1.25; // sharp enough for the enlarged row in the band
  const rows = new Map<string, { cv: HTMLCanvasElement; tw: number }>();
  const row = (n: string, lit: boolean) => {
    const key = (lit ? "1" : "0") + n;
    const hit = rows.get(key);
    if (hit) return hit;
    const cv = document.createElement("canvas");
    cv.width = SW * SS;
    cv.height = SH * SS;
    const main = pen.x;
    const x = (pen.x = cv.getContext("2d")!);
    x.scale(SS, SS);
    x.translate(SW / 2, SH / 2);
    const label = pen.label(n);
    x.font = `${lit ? 900 : 700} ${F}px ${FONT}`;
    const m = x.measureText(label).width;
    const size = m > NAME_MAX ? F * (NAME_MAX / m) : F;
    const tw = Math.min(m, NAME_MAX);
    const gw = tw + AR * 2 + 26;
    avatar(n, gw / 2 - AR, 0, AR, lit ? (th.rainbow ? "#fde68a" : gold) : null);
    pen.txt(label, -gw / 2 + tw / 2, 4, size, th.text, { w: lit ? 900 : 700, ltr: true });
    pen.x = main;
    if (rows.size > 60) rows.delete(rows.keys().next().value!);
    const v = { cv, tw };
    rows.set(key, v);
    return v;
  };

  const star = Array.from({ length: 70 }, (_, i) => [R(i, 1) * W, R(i, 2) * H, 1 + R(i, 3) * 2.4, 6 + R(i, 4) * 22]);
  const bok = Array.from({ length: 26 }, (_, i) => [R(i, 11) * W, R(i, 12) * H, 10 + R(i, 13) * 34, 5 + R(i, 14) * 12, i % 4]);
  const bokCol = th.rainbow ? ["#8b5cf6", "#ec4899", "#fbbf24", "#22b8cf"] : [th.tiles[1], th.tiles[2], gold, th.tiles[4]];
  const FW: [number, number, number, number, number][] = [[0, 0.5, 0.29, 0, 1.25], [0.28, 0.2, 0.2, 1, 1], [0.55, 0.82, 0.23, 2, 1.05], [0.95, 0.36, 0.13, 3, 0.9], [1.3, 0.7, 0.12, 0, 1], [1.75, 0.15, 0.33, 2, 0.95], [2.1, 0.86, 0.36, 1, 1], [2.55, 0.5, 0.15, 3, 1.15]];
  const fc = th.rainbow
    ? [["#fde68a", "#fbbf24"], ["#c4b5fd", "#8b5cf6"], ["#f9a8d4", "#ec4899"], ["#a5f3fc", "#ffffff"]]
    : [[gold, th.accent[1]], [th.tiles[1], th.tiles[2]], [th.tiles[3], th.tiles[4]], [th.tiles[5], gold]];

  const drawBg = (t: number, r: number) => {
    const x = pen.x;
    let g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, bgTop);
    g.addColorStop(0.55, th.bg);
    g.addColorStop(1, bgEnd);
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    const X = L(CX, q0.ax, r);
    const Y = L(CY, q0.ay, r);
    g = x.createRadialGradient(X, Y, 0, X, Y, 1000);
    g.addColorStop(0, alpha(glowCol, (th.dark ? 0.42 : 0.3) + 0.16 * r));
    g.addColorStop(1, alpha(glowCol, 0));
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    for (const b of bok) {
      x.fillStyle = alpha(bokCol[b[4]], 0.09);
      pen.circ(b[0], (((b[1] - t * b[3]) % H) + H) % H, b[2]);
      x.fill();
    }
    for (const p of star) {
      x.fillStyle = alpha(cong, 0.12 + 0.3 * Math.abs(Math.sin(t * 1.3 + p[0])));
      pen.circ(p[0], (((p[1] - t * p[3]) % H) + H) % H, p[2]);
      x.fill();
    }
  };

  const fire = (b: number, quality: number) => {
    const x = pen.x;
    const n = quality < 0.5 ? 48 : 84;
    x.save();
    if (th.dark) x.globalCompositeOperation = "lighter";
    FW.forEach(([o, fx, fy, c, z], j) => {
      const g = b - o;
      const px = fx * W;
      const py = fy * H;
      if (j && g > -0.45 && g < 0) {
        const u = (g + 0.45) / 0.45;
        const yy = L(H * 0.75, py, outC(u));
        x.fillStyle = cong;
        for (let q = 0; q < 9; q++) {
          x.globalAlpha = (1 - q / 9) * 0.8;
          pen.circ(px + Math.sin(q) * 2, yy + q * 16 * (1 - u), 4 - q * 0.35);
          x.fill();
        }
      }
      if (g < 0 || g > 1.9) return;
      const fl = Math.exp(-g * 12);
      if (fl > 0.02) {
        const r = 330 * z;
        const gg = x.createRadialGradient(px, py, 0, px, py, r);
        gg.addColorStop(0, alpha(shine, fl * 0.8));
        gg.addColorStop(1, alpha(shine, 0));
        x.globalAlpha = 1;
        x.fillStyle = gg;
        x.fillRect(px - r, py - r, r * 2, r * 2);
      }
      x.lineCap = "round";
      for (let i = 0; i < n; i++) {
        const f = 1 - P(g, 0.75, 1.75 + R(i, 3) * 0.15);
        if (f <= 0) continue;
        const a = (i / n) * TAU + R(i, j) * 0.2;
        const sp = (i % 3 === 0 ? 0.55 : 1) * (780 + R(i, j + 20) * 220) * z;
        const q = (u: number): [number, number] => {
          const e = (1 - Math.exp(-2.9 * u)) / 2.9;
          return [px + Math.cos(a) * sp * e, py + Math.sin(a) * sp * e + 150 * u * u];
        };
        x.globalAlpha = f * (g > 0.9 ? 0.55 + 0.45 * Math.sin(g * 50 + i * 2) : 1);
        x.strokeStyle = fc[c][i % 2];
        x.lineWidth = 4.2 * f + 1;
        x.beginPath();
        x.moveTo(...q(g));
        x.lineTo(...q(Math.max(0, g - 0.07 - g * 0.13)));
        x.stroke();
      }
    });
    x.restore();
  };

  // The fast swings are drawn on a side canvas: several positions blended evenly look like real motion.
  const BS = 0.75;
  let side: HTMLCanvasElement | null = null;
  const drawRows = (x: CanvasRenderingContext2D, yy: number, al: number, hideWinner: boolean) => {
    const f = Math.round(yy);
    const reach = Math.ceil(1.5 / DA);
    for (let j = reach; j >= 0; j--)
      for (const i of j ? [f - j, f + j] : [f]) {
        if (i < 0 || i >= N || (i === TG && hideWinner)) continue;
        const d = i - yy;
        const a = d * DA;
        if (Math.abs(a) > 1.5) continue;
        const c = Math.cos(a);
        const ad = Math.abs(d);
        const m = Math.max(0, 1 - ad);
        const sc = 0.8 + 0.16 * c + 0.36 * m * m * (3 - 2 * m);
        const pic = row(list[i], ad < 0.5).cv;
        const h = SH * sc * Math.max(0.05, c);
        x.globalAlpha = al * Math.pow(c, 1.7) * (ad < 0.5 ? 1 : 0.82);
        x.drawImage(pic, CX - (SW * sc) / 2, CY + Math.sin(a) * DR - h / 2, SW * sc, h);
      }
  };

  const cues: Cue[] = [
    [0, "beep", 1], [0.7, "beep", 1.12], [1.4, "beep", 1.26], [T0, "go", 1],
    ...crossings(at, T0, TS, "tick", 0.034, big ? 80 : 40),
    [7.1, "riser", 1.9], [TS + 0.02, "lock", 1], [TS + 0.35, "heart", 1], [reveal - 0.12, "whoosh", 1], [reveal + 0.12, "hit", 1], [reveal + 0.16, "win", 1],
    ...FW.map((f): Cue => [reveal + 0.12 + f[0], "burst", f[4]]),
  ];

  return {
    reveal,
    end: 14.4,
    cues,
    draw(ctx, t, quality) {
      const x = (pen.x = ctx);
      const r0 = t - reveal;
      const te = t + 0.4; // the first frame (a video's cover) is never empty
      const r = io(P(r0, 0, 0.65));
      const y = at(t);
      const v = (at(t + 0.006) - at(t - 0.006)) / 0.012;
      const glow = quality > 0.45; // blurred shadows are the dearest thing for a slow phone
      const shadow = (c: string, b: number) => {
        if (!glow) return;
        x.shadowColor = c;
        x.shadowBlur = b;
      };
      drawBg(t, r);
      if (r0 > 0) {
        x.save();
        x.translate(q0.ax, q0.ay);
        x.rotate(t * 0.14);
        const g = x.createRadialGradient(0, 0, 120, 0, 0, 1250);
        g.addColorStop(0, alpha(cong, 0.17 * r));
        g.addColorStop(1, alpha(cong, 0));
        x.fillStyle = g;
        for (let i = 0; i < 16; i++) {
          x.rotate(TAU / 16);
          x.beginPath();
          x.moveTo(0, 0);
          x.lineTo(-70, -1300);
          x.lineTo(70, -1300);
          x.fill();
        }
        x.restore();
      }
      // ---- header ----
      x.save();
      x.translate(0, -inC(P(r0, -0.05, 0.35)) * 560);
      const pk = back(P(te, 0.05, 0.55), 1.3);
      if (pk > 0) {
        const label = `🎁 ${s.drawName}`;
        x.save();
        x.translate(CX, pos.pill);
        x.scale(pk, pk);
        x.font = `700 37px ${FONT}`;
        const pw = Math.min(900, x.measureText(label).width + 90);
        x.fillStyle = alpha(th.text, 0.08);
        pen.rr(-pw / 2, -40, pw, 80, 40);
        x.fill();
        x.lineWidth = 2.5;
        x.strokeStyle = goldFill(-pw / 2, pw);
        x.stroke();
        pen.txt(label, 0, 3, 37, cong, { w: 700, max: pw - 60 });
        x.restore();
      }
      pen.rise(`اختيار ${s.title}`, CX, pos.title, pos.ts, th.text, P(te, 0.15, 0.7), { w: 900, max: W - 120 });
      pen.rise(`من بين ${people(s.total)}`, CX, pos.count, 42, th.muted, P(te, 0.25, 0.8), { w: 500 });
      x.restore();
      // ---- the drum ----
      const da = outQ(P(te, 0.1, 0.8)) * (1 - P(r0, 0, 0.3));
      const lead = P(t, 1.7, 2.15);
      if (da > 0) {
        x.save();
        x.translate(CX, CY);
        const zz = 1 + P(r0, 0, 0.3) * 0.12;
        x.scale(zz, zz);
        x.translate(-CX, -CY);
        x.save();
        x.globalAlpha = da;
        pen.rr(BX, CY - BH, BW, BH * 2, 64);
        let g = x.createLinearGradient(0, CY - BH - 60, 0, CY + BH + 60);
        const mid = th.rainbow ? "#9669ff" : th.dark ? glowCol : "#ffffff";
        const low = th.rainbow ? "#4c2896" : mid;
        g.addColorStop(0, alpha(edge, 0.85));
        g.addColorStop(0.3, alpha(low, th.dark ? 0.28 : 0.45));
        g.addColorStop(0.5, alpha(mid, th.dark ? 0.34 : 0.8));
        g.addColorStop(0.7, alpha(low, th.dark ? 0.28 : 0.45));
        g.addColorStop(1, alpha(edge, 0.85));
        x.fillStyle = g;
        x.fill();
        x.lineWidth = 2;
        x.strokeStyle = alpha(lines, 0.28);
        x.stroke();
        x.clip();
        x.fillStyle = lines;
        for (let i = -7; i <= 7; i++) {
          const a = (i + 0.5 - (y - Math.floor(y))) * DA;
          if (Math.abs(a) >= 1.5) continue;
          x.globalAlpha = da * 0.22 * Math.cos(a);
          x.fillRect(BX + 90, CY + Math.sin(a) * DR - 1, BW - 180, 2);
        }
        x.restore();
        // the band
        const gl = t > TS ? 0.5 + 0.5 * Math.sin((t - TS) * 13) : 0;
        const bh = 146 + (t > TS ? 10 * Math.exp(-(t - TS) * 6) : 0);
        x.save();
        x.globalAlpha = da;
        shadow(alpha(gold, 0.9), 26 + gl * 46);
        pen.rr(BX + 24, CY - bh / 2, BW - 48, bh, 44);
        g = x.createLinearGradient(BX, 0, BX + BW, 0);
        g.addColorStop(0, alpha(gold, 0.1));
        g.addColorStop(0.5, alpha(gold, 0.24 + gl * 0.22));
        g.addColorStop(1, alpha(gold, 0.1));
        x.fillStyle = g;
        x.fill();
        x.lineWidth = 5;
        x.strokeStyle = goldFill(BX, BW);
        x.stroke();
        x.restore();
        // the names
        x.save();
        pen.rr(BX, CY - BH, BW, BH * 2, 64);
        x.clip();
        const av = Math.abs(v);
        const k = Math.max(1, Math.min(Math.round(14 * quality), Math.ceil(av * 0.24)));
        const al = 0.3 + 0.7 * lead;
        if (k === 1) drawRows(x, y, da * al, r0 > 0);
        else {
          if (!side) {
            side = document.createElement("canvas");
            side.width = Math.round(BW * BS);
            side.height = Math.round(BH * 2 * BS);
          }
          const o = side.getContext("2d")!;
          o.setTransform(1, 0, 0, 1, 0, 0);
          o.globalCompositeOperation = "source-over";
          o.clearRect(0, 0, side.width, side.height);
          o.setTransform(BS, 0, 0, BS, -BX * BS, -(CY - BH) * BS);
          o.globalCompositeOperation = "lighter";
          for (let q = 0; q < k; q++) drawRows(o, at(t - (q * 0.0085) / k), al / k, r0 > 0);
          x.globalAlpha = da;
          x.drawImage(side, BX, CY - BH, BW, BH * 2);
        }
        x.restore();
        // after the stop a light runs across the band
        const sw = P(t, TS + 0.05, TS + 0.6);
        if (sw > 0 && sw < 1) {
          x.save();
          pen.rr(BX + 24, CY - bh / 2, BW - 48, bh, 44);
          x.clip();
          const X = L(BX - 200, BX + BW + 200, sw);
          g = x.createLinearGradient(X - 120, 0, X + 120, 0);
          g.addColorStop(0, "rgba(255,255,255,0)");
          g.addColorStop(0.5, "rgba(255,255,255,.55)");
          g.addColorStop(1, "rgba(255,255,255,0)");
          x.fillStyle = g;
          x.fillRect(X - 120, CY - 100, 240, 200);
          x.restore();
        }
        // the arrows bend with every name that passes, like the flap of a wheel
        const fr = y - Math.floor(y + 0.5);
        const bend = -Math.sign(v) * C(av / 6) * 0.3 * Math.max(0, 1 - Math.abs(fr) * 2.4);
        for (const q of [-1, 1]) {
          x.save();
          x.globalAlpha = da;
          x.translate(q < 0 ? BX - 34 : BX + BW + 34, CY);
          x.rotate(-bend * q);
          shadow(alpha(gold, 0.9), 20);
          x.fillStyle = gold;
          x.beginPath();
          x.moveTo(-q * 40, 0);
          x.lineTo(q * 24, -40);
          x.quadraticCurveTo(q * 12, 0, q * 24, 40);
          x.closePath();
          x.fill();
          x.restore();
        }
        // where we are in the whole list
        const tp = CY - railH / 2;
        const ln = railLength(s.total, railH) * (1 + C(av / 40) * 0.5);
        const yb = C(L(tp, tp + railH, y / (N - 1)), tp + ln / 2, tp + railH - ln / 2);
        x.globalAlpha = da;
        x.fillStyle = alpha(th.text, 0.14);
        pen.rr(BX + 40, tp, 6, railH, 3);
        x.fill();
        x.fillStyle = gold;
        shadow(alpha(gold, 0.9), 14);
        pen.rr(BX + 34, yb - ln / 2, 18, ln, Math.min(9, ln / 2));
        x.fill();
        x.restore();
      }
      // ---- 3 2 1 ----
      if (t < T0) {
        const c = 3 - Math.floor(t / 0.7);
        const k = (t % 0.7) / 0.7;
        const e = back(P(k, 0, 0.4), 1.8);
        x.save();
        x.translate(CX, CY);
        x.globalAlpha = 1 - inC(P(k, 0.72, 1));
        x.fillStyle = alpha(bgTop, 0.78);
        pen.circ(0, 0, cdR * Math.min(1, e));
        x.fill();
        x.lineWidth = 16;
        x.strokeStyle = alpha(th.text, 0.14);
        pen.circ(0, 0, cdR);
        x.stroke();
        x.strokeStyle = goldFill(-cdR, cdR * 2);
        x.lineCap = "round";
        x.beginPath();
        x.arc(0, 0, cdR, -PI / 2, -PI / 2 + TAU * (1 - k));
        x.stroke();
        x.scale(e, e);
        shadow(alpha(gold, 0.9), 50);
        pen.txt(String(c), 0, 14, cdR * 1.32, th.text, { w: 900, ltr: true });
        x.restore();
      }
      pen.txt(s.footer, CX, pos.foot, 34, th.muted, { w: 500, max: W - 100 });
      // ---- the winner ----
      if (r0 > 0) {
        const b = r0 - 0.12;
        fire(b, quality);
        const tw = row(s.winner, true).tw * 1.32;
        const a0 = AR * 1.32;
        const gw = tw + a0 * 2 + 26 * 1.32;
        const q = io(P(r0, 0, 0.6));
        const R1 = pos.r * (1 + 0.014 * Math.sin(b * 3.6));
        const X = L(CX + gw / 2 - a0, q0.ax, q);
        const Y = L(CY, q0.ay, q) - Math.sin(q * PI) * 60;
        const rg = back(P(b, 0.3, 0.95), 1.3);
        if (rg > 0) {
          x.fillStyle = alpha(gold, 0.16);
          pen.circ(X, Y, (R1 + 58) * rg);
          x.fill();
          x.save();
          x.translate(X, Y);
          x.rotate(b * 0.5);
          x.strokeStyle = goldFill(-260, 520);
          x.lineWidth = 9;
          x.lineCap = "round";
          for (let i = 0; i < 3; i++) {
            x.beginPath();
            x.arc(0, 0, R1 + 34, (i * TAU) / 3, (i * TAU) / 3 + 1.65 * rg);
            x.stroke();
          }
          x.restore();
        }
        avatar(s.winner, X, Y, L(a0, R1, q), gold);
        const fs = L(F * 1.32, 118, q);
        const NX = L(CX - gw / 2 + tw / 2, q0.tx, q);
        const NYY = L(CY + 4, pos.name, q);
        x.save();
        if (th.dark) shadow("rgba(0,0,0,.45)", 22);
        pen.txt(pen.label(s.winner), NX, NYY, fs, th.text, { w: 900, max: L(NAME_MAX * 1.32, q0.tw, q), ltr: true });
        x.restore();
        const sh = P(b, 0.7, 1.4);
        if (sh > 0 && sh < 1) {
          const Z = L(q0.tx - q0.tw / 2, q0.tx + q0.tw / 2, sh);
          const g = x.createLinearGradient(Z - 110, 0, Z + 110, 0);
          g.addColorStop(0, alpha(gold, 0));
          g.addColorStop(0.5, gold);
          g.addColorStop(1, alpha(gold, 0));
          pen.txt(pen.label(s.winner), NX, NYY, fs, g, { w: 900, max: q0.tw, ltr: true });
        }
        const bk = back(P(b, 0.25, 0.8), 1.5);
        if (bk > 0) {
          const label = `🏆 ${s.title}`;
          x.save();
          x.translate(q0.tx, pos.badge);
          x.scale(bk, bk);
          x.font = `900 52px ${FONT}`;
          const bw = Math.min(760, x.measureText(label).width + 110);
          x.fillStyle = badgeFill(-bw / 2, bw);
          pen.rr(-bw / 2, -56, bw, 112, 56);
          x.fill();
          pen.txt(label, 0, 4, 52, onGold, { w: 900, max: bw - 70 });
          x.restore();
        }
        pen.rise("مبروك الفوز! 🎉", q0.tx, pos.congrats, 80, cong, P(b, 0.3, 0.95), { w: 900 });
        if (s.comment) {
          const ck = outQ(P(b, 0.45, 1.05));
          const n = pen.comment(s.comment, q0.tx, pos.comment, 44, th.text, P(b, 0.5, 1.1), q0.tw - 150);
          if (ck > 0 && n) {
            x.globalAlpha = ck;
            x.fillStyle = alpha(th.text, 0.08);
            const bw = q0.tw - 60;
            pen.rr(q0.tx - bw / 2, pos.comment - 60 + 30 * (1 - ck), bw, 118 + (n - 1) * 64, 40);
            x.fill();
            x.globalAlpha = 1;
          }
        }
      }
    },
  };
}
