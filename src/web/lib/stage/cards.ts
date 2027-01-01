import { alpha, back, C, crossings, inC, io, L, lineUp, P, Pen, people, PI, winnerPage, type Scene, type SceneInput } from "./kit";

/** «الكروت»: cards turn past, the name of the card in the middle is written below it, and the last card opens on the winner. */
export function cardsScene(s: SceneInput): Scene {
  const { W, H, theme: th, wide } = s;
  const pen = new Pen(W, H, s.plain);
  const N = 34 + (s.seed % 4);
  const list = lineUp(s.names, s.winner, N + 4, N, s.seed);
  const T0 = 0.75;
  const T1 = 6.7;
  const reveal = 7.05;
  const at = (t: number) => N * (1 - Math.pow(1 - Math.pow(P(t, T0, T1), 1.35), 3.4));
  const Z = wide ? 0.64 : 1; // card size
  const CX = W / 2;
  const CY = wide ? 570 : 960;
  const NY = wide ? 905 : 1575;
  const head = wide ? { a: 52, b: 138, c: 226, s: 84 } : { a: 205, b: 300, c: 395, s: 104 };
  const footY = wide ? 1035 : 1790;
  const cw = 540;
  const ch = 740;
  const col = (i: number) => (i === N ? th.flood[th.flood.length - 1] : th.tiles[((i % 5) + 5) % 5]);
  const ink = (i: number) => (i === N ? th.on : th.tileText[((i % 5) + 5) % 5]);

  // Each card is drawn once and then moved as a picture (the fast part shows many copies of it).
  const cache = new Map<number, HTMLCanvasElement>();
  const PAD = 24;
  const card = (i: number) => {
    const hit = cache.get(i);
    if (hit) return hit;
    const cv = document.createElement("canvas");
    cv.width = Math.ceil((cw + PAD * 2) * Z);
    cv.height = Math.ceil((ch + PAD * 2) * Z);
    const main = pen.x;
    const x = (pen.x = cv.getContext("2d")!);
    x.scale(Z, Z);
    x.translate(cw / 2 + PAD, ch / 2 + PAD);
    x.fillStyle = th.dark ? "rgba(0,0,0,.28)" : "rgba(40,20,80,.10)";
    pen.rr(-cw / 2, -ch / 2 + 18, cw, ch, 64);
    x.fill();
    x.fillStyle = col(i);
    pen.rr(-cw / 2, -ch / 2, cw, ch, 64);
    x.fill();
    x.save();
    x.clip();
    x.fillStyle = alpha(ink(i), 0.13);
    pen.circ(cw * 0.32, -ch * 0.42, 300);
    x.fill();
    x.restore();
    x.fillStyle = ink(i);
    pen.circ(0, -10, 190);
    x.fill();
    pen.txt(pen.ini(list[i]), 0, 6, 236, col(i), { w: 900 });
    pen.x = main;
    if (cache.size > 14) cache.delete(cache.keys().next().value!);
    cache.set(i, cv);
    return cv;
  };

  return {
    reveal,
    end: 12,
    cues: [[0.05, "whoosh", 0.6], ...crossings(at, T0, T1, "card", 0.045, 34), [5.6, "riser", 1.45], [reveal, "whoosh", 1.2], [reveal + 0.42, "hit", 1], [reveal + 0.45, "win", 1]],
    draw(ctx, t, quality) {
      const x = (pen.x = ctx);
      x.fillStyle = th.bg;
      x.fillRect(0, 0, W, H);
      const r = t - reveal;
      const te = t + 0.42; // the first frame (a video's cover) is never empty
      const out = inC(P(r, 0, 0.4));
      const hy = -out * 460;
      pen.rise(s.drawName, CX, head.a + hy, 44, th.accent[0], P(te, 0.1, 0.6), { w: 700, max: W - 160 });
      pen.rise(`مين ${s.title}؟`, CX, head.b + hy, head.s, th.text, P(te, 0.18, 0.75), { w: 900, max: W - 120 });
      pen.rise(people(s.total), CX, head.c + hy, 42, th.muted, P(te, 0.28, 0.85), { w: 500 });
      const Rr = 1500 * Z;
      const y = at(t);
      const v = Math.abs(at(t + 0.008) - at(t - 0.008)) / 0.016;
      const k = Math.max(1, Math.round((v > 4 ? 8 : v > 1.5 ? 4 : 1) * quality));
      const inn = (1 - back(P(te, 0.15, 0.95), 1.1)) * 1500;
      for (let q = 0; q < k; q++) {
        x.globalAlpha = 1 / (q + 1);
        const yy = at(t - q * (0.0168 / k));
        const ord: number[] = [];
        for (let i = Math.max(0, Math.floor(yy) - 3); i <= Math.min(list.length - 1, yy + 4); i++) ord.push(i);
        ord.sort((a, b) => Math.abs(b - yy) - Math.abs(a - yy));
        for (const i of ord) {
          if (i === N && r > 0) continue;
          let d = i - yy;
          d += Math.sign(d || 1) * out * 2.4;
          const sc = 1 - 0.14 * Math.min(1, Math.abs(d)) + (i === N && t > T1 ? 0.04 * Math.sin(P(t, T1, reveal) * PI) : 0);
          const pic = card(i);
          x.save();
          x.translate(CX, CY + Rr + inn);
          x.rotate(d * 0.41);
          x.translate(0, -Rr);
          x.scale(sc, sc);
          x.drawImage(pic, -pic.width / 2, -pic.height / 2);
          x.restore();
        }
      }
      x.globalAlpha = 1;
      // the pointer above the middle card
      const kick = v > 0.4 ? -14 * Math.abs(Math.sin(y * PI)) : 0;
      const po = (1 - out) * (wide ? 0.75 : 1);
      const py = CY - (ch / 2 + 48) * Z + inn + kick;
      x.fillStyle = th.text;
      x.beginPath();
      x.moveTo(CX - 34 * po, py - 34 * po);
      x.lineTo(CX + 34 * po, py - 34 * po);
      x.lineTo(CX, py + 22 * po);
      x.fill();
      // the name plate: always the card in the middle, in its colour
      const f = y - Math.round(y);
      const i = C(Math.round(y), 0, N);
      const pin = back(P(te, 0.5, 1), 1.3) * (1 - inC(P(r, -0.02, 0.25)));
      if (pin > 0) {
        const near = 1 - Math.abs(f) * 2;
        const pop = 1 + 0.05 * near * C(1 - v / 14);
        x.save();
        x.translate(CX, NY);
        const pz = pin * (wide ? 0.78 : 1);
        x.scale(pz, pz);
        pen.rr(-450, -84, 900, 168, 84);
        x.fillStyle = alpha(col(i), 0.16);
        x.fill();
        x.lineWidth = 5;
        x.strokeStyle = col(i);
        x.stroke();
        pen.rr(-446, -80, 892, 160, 80);
        x.clip();
        x.globalAlpha = v < 12 ? 0.55 + 0.45 * Math.min(1, near * 2.2) : 1;
        x.translate(v < 12 ? -f * 44 : 0, 6);
        x.scale(pop, pop);
        pen.txt(pen.label(list[i]), 0, 0, 96, th.text, { w: 900, max: 800, ltr: true });
        x.restore();
      }
      pen.txt(s.footer, CX, footY + out * 300, 34, th.muted, { w: 500, max: W - 100 });
      if (r > 0) {
        // the winner's card turns over and becomes the page
        const g = io(P(r, 0, 0.72));
        const fl = Math.cos(g * PI);
        const w = cw * Z * Math.pow((W + 4) / (cw * Z), g);
        const h = ch * Z * Math.pow((H + 4) / (ch * Z), g);
        x.save();
        x.translate(CX, L(CY, H / 2, g) - Math.sin(g * PI) * 90);
        x.scale(Math.max(0.02, Math.abs(fl)), 1 + 0.06 * Math.sin(g * PI));
        if (fl > 0) {
          x.scale(w / (cw * Z), h / (ch * Z));
          const pic = card(N);
          x.drawImage(pic, -pic.width / 2, -pic.height / 2);
        } else {
          x.fillStyle = pen.grad(th.flood, -w / 2, -h / 2, w, h);
          pen.rr(-w / 2, -h / 2, w, h, 64 * (1 - g));
          x.fill();
        }
        x.restore();
        winnerPage(pen, s, r - 0.6);
      }
    },
  };
}
