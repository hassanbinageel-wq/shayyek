import type { Cue } from "./kit";

/**
 * The sound of a winner video, made in the browser (no audio files): every cue of the scene becomes a small
 * synthesized sound at its own second, all mixed beforehand into one track so nothing has to be made while drawing.
 */
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const SCALE = [0, 2, 4, 7, 9];

export async function renderSound(cues: Cue[], seconds: number, root: number, deviceRate: number): Promise<AudioBuffer | null> {
  const OC: typeof OfflineAudioContext | undefined = (window as any).OfflineAudioContext ?? (window as any).webkitOfflineAudioContext;
  if (!OC) return null;
  const rate = Math.min(deviceRate, 32000); // enough for these sounds, and quicker to make on a phone
  const c = new OC(2, Math.ceil(seconds * rate), rate);
  const dry = c.createGain();
  const wet = c.createGain();
  const out = c.createGain();
  const room = c.createConvolver();
  const n = Math.floor(rate * 1.6);
  const ir = c.createBuffer(2, n, rate);
  for (let q = 0; q < 2; q++) {
    const d = ir.getChannelData(q);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += (Math.random() * 2 - 1 - lp) * 0.55;
      d[i] = lp * Math.exp((-6 * i) / n);
    }
  }
  room.buffer = ir;
  const send = c.createGain();
  send.gain.value = 0.5;
  dry.connect(out);
  wet.connect(out);
  wet.connect(send).connect(room).connect(out);
  const cut = c.createBiquadFilter();
  cut.type = "highpass";
  cut.frequency.value = 30;
  out.connect(cut).connect(c.destination);

  const hiss = c.createBuffer(1, rate * 2, rate);
  const hd = hiss.getChannelData(0);
  for (let i = 0; i < hd.length; i++) hd[i] = Math.random() * 2 - 1;

  const at = (t: number) => Math.max(0.001, t);
  const pan = (g: GainNode, to: AudioNode, p: number) => {
    if (!p || !c.createStereoPanner) return void g.connect(to);
    const s = c.createStereoPanner();
    s.pan.value = p;
    g.connect(s).connect(to);
  };
  /** One tone: f0 glides to f1, a sharp start and a fading end. */
  const tone = (to: AudioNode, t: number, f0: number, f1: number, dur: number, vol: number, type: OscillatorType = "sine", p = 0, glide = dur * 0.35, attack = 0.003) => {
    if (t + dur < 0 || t > seconds) return;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, at(t));
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at(t) + glide);
    g.gain.setValueAtTime(0.0001, at(t));
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), at(t) + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at(t) + attack + dur);
    o.connect(g);
    pan(g, to, p);
    o.start(at(t));
    o.stop(at(t) + attack + dur + 0.02);
  };
  const air = (to: AudioNode, t: number, dur: number, type: BiquadFilterType, freqs: [number, number][], vols: [number, number][], q = 1, p = 0) => {
    if (t + dur < 0 || t > seconds) return;
    const s = c.createBufferSource();
    s.buffer = hiss;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    const g = c.createGain();
    freqs.forEach(([o, v], i) => (i ? f.frequency.exponentialRampToValueAtTime(v, at(t) + o * dur) : f.frequency.setValueAtTime(v, at(t))));
    vols.forEach(([o, v], i) => (i ? g.gain.exponentialRampToValueAtTime(Math.max(0.0001, v), at(t) + o * dur) : g.gain.setValueAtTime(Math.max(0.0001, v), at(t))));
    s.connect(f).connect(g);
    pan(g, to, p);
    s.start(at(t), (t * 0.37) % 1);
    s.stop(at(t) + dur + 0.02);
  };
  const pluck = (t: number, f: number, dur: number, vol: number, p = 0) => {
    tone(wet, t, f, f, dur, vol, "sine", p);
    tone(wet, t, f * 2, f * 2, dur * 0.4, vol * 0.5, "sine", p);
    tone(wet, t, f * 4, f * 4, dur * 0.18, vol * 0.28, "sine", p);
  };
  const glass = (t: number, f: number, dur: number, vol: number, p = 0) => {
    tone(wet, t, f, f, dur, vol, "sine", p, dur, 0.0015);
    tone(wet, t, f * 2.76, f * 2.76, dur * 0.5, vol * 0.4, "sine", p, dur, 0.0015);
    tone(wet, t, f * 5.4, f * 5.4, dur * 0.3, vol * 0.2, "sine", p, dur, 0.0015);
  };
  const click = (to: AudioNode, t: number, vol: number, f = 2600, p = 0) => air(to, t, 0.03, "highpass", [[0, f]], [[0, vol], [1, 0.0001]], 0.7, p);
  const thump = (t: number, f0: number, f1: number, dur: number, vol: number) => tone(dry, t, f0, f1, dur, vol, "sine", 0, Math.min(0.12, dur * 0.4));
  const whoosh = (t: number, dur: number, vol: number, lo: number, hi: number, p = 0.3) => air(wet, t, dur, "bandpass", [[0, lo], [0.45, hi], [1, lo * 1.4]], [[0, 0.0001], [0.42, vol], [1, 0.0001]], 1.1, p);

  // a quiet bed under everything, gone when the winner appears
  const end = cues.find((q) => q[1] === "win")?.[0] ?? seconds;
  for (const [m, v] of [[root, 0.05], [root + 7, 0.035], [root + 12, 0.025]] as const) {
    const o = c.createOscillator();
    const f = c.createBiquadFilter();
    const g = c.createGain();
    o.type = "sawtooth";
    o.frequency.value = hz(m);
    f.type = "lowpass";
    f.frequency.value = 480;
    g.gain.setValueAtTime(0, 0);
    g.gain.linearRampToValueAtTime(v * 0.6, Math.min(0.8, end / 3));
    g.gain.linearRampToValueAtTime(v, Math.max(0.9, end - 0.6));
    g.gain.linearRampToValueAtTime(0, end + 0.05);
    o.connect(f).connect(g).connect(wet);
    o.start(0);
    o.stop(end + 0.1);
  }

  let k = 0;
  for (const [t, kind, v] of cues) {
    const side = Math.sin(k * 1.7) * 0.3;
    switch (kind) {
      case "tick":
        click(dry, t, 0.5 * v + 0.1, 2200, side);
        tone(dry, t, 330, 170, 0.06, 0.3 * v + 0.05);
        k++;
        break;
      case "card":
        pluck(t, hz(72 + 12 * (Math.floor(k / 5) % 2) + SCALE[k % 5]), 0.32, 0.08 + 0.17 * v, side);
        click(dry, t, 0.3 * v + 0.08, 1500);
        tone(dry, t, 210, 110, 0.08, 0.24 * v);
        k++;
        break;
      case "note":
        pluck(t, hz(60 + 12 * Math.floor(v / 5) + SCALE[v % 5]), 0.6, 0.3);
        glass(t, hz(72 + 12 * Math.floor(v / 5) + SCALE[v % 5]), 0.7, 0.12, v % 2 ? 0.4 : -0.4);
        thump(t, 90, 52, 0.2, 0.3 + 0.03 * v);
        break;
      case "whoosh": whoosh(t, 0.7, 0.55 * v, 220, 3800, Math.sin(t * 7) * 0.5); break;
      case "flow": whoosh(t, 1.6, 0.25 * v, 800, 2600); break;
      case "riser": air(wet, t, v, "bandpass", [[0, 320], [1, 7500]], [[0, 0.0005], [0.96, v < 1 ? 0.4 : 0.6], [1, 0.0001]], 1.2); break;
      case "thud":
        thump(t, 130, 42, 0.65, 0.85 * v);
        air(wet, t, 0.35, "lowpass", [[0, 900]], [[0, 0.4], [1, 0.0001]]);
        break;
      case "beep":
        pluck(t, hz(69) * v, 0.5, 0.42);
        thump(t, 110, 60, 0.3, 0.55);
        break;
      case "go":
        for (const m of [76, 81, 88]) pluck(t, hz(m), 0.8, 0.24);
        whoosh(t - 0.1, 0.7, 0.55, 250, 4500);
        break;
      case "lock":
        thump(t, 160, 55, 0.5, 0.9);
        glass(t, hz(81), 1.2, 0.2);
        click(dry, t, 0.6, 1200);
        break;
      case "heart":
        for (const [o, g] of [[0, 0.8], [0.16, 0.5], [0.62, 0.95]]) thump(t + o, 80, 44, 0.3, g);
        break;
      case "hit":
        thump(t, 150, 36, 1.5, 1.1);
        air(wet, t, 0.7, "lowpass", [[0, 3200], [1, 400]], [[0, 0.5], [1, 0.0001]]);
        break;
      case "burst":
        thump(t, 120, 45, 0.45, 0.34 * v);
        air(wet, t, 0.45, "lowpass", [[0, 1500]], [[0, 0.34 * v], [1, 0.0001]], 0.7, Math.sin(t * 9) * 0.6);
        for (let i = 0; i < 8; i++) click(wet, t + 0.25 + Math.random() * 0.9, 0.14 * (1 - i / 14), 4200, Math.random() * 1.6 - 0.8);
        break;
      case "win": {
        const r = root + 12;
        for (const [i, m] of [0, 7, 12, 16, 19].entries()) {
          const o = c.createOscillator();
          const f = c.createBiquadFilter();
          const g = c.createGain();
          o.type = "sawtooth";
          o.frequency.value = hz(r + m) * (1 + (i - 2) * 0.0012);
          f.type = "lowpass";
          f.frequency.value = 1900;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.085, t + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 3.3);
          o.connect(f).connect(g);
          pan(g, wet, (i - 2) * 0.28);
          o.start(t);
          o.stop(t + 3.4);
        }
        [12, 16, 19, 24, 28, 31, 36].forEach((m, i) => {
          glass(t + i * 0.06, hz(r + m), 1.8, 0.17, i % 2 ? 0.5 : -0.5);
          pluck(t + i * 0.06, hz(r + m), 1.2, 0.14);
        });
        [31, 28, 31, 36].forEach((m, i) => glass(t + [1, 1.18, 1.36, 1.6][i], hz(r + m), 1.5, 0.15));
        for (let i = 0; i < 14; i++) glass(t + 0.2 + Math.pow(Math.random(), 1.5) * 2.4, hz(r + 24 + SCALE[i % 5] + 12 * (i % 2)), 0.6, 0.035, Math.random() * 1.6 - 0.8);
        break;
      }
    }
  }
  const buf = await c.startRendering();
  // One loudness for every video: soft peaks, then a fade so the end is not cut.
  let peak = 0;
  let sum = 0;
  const ch = [buf.getChannelData(0), buf.getChannelData(1)];
  for (const d of ch) for (let i = 0; i < d.length; i++) {
        peak = Math.max(peak, Math.abs(d[i]));
        sum += d[i] * d[i];
      }
  const rms = Math.sqrt(sum / (ch[0].length * 2));
  const k1 = peak ? Math.min(4 / peak, Math.max(1.5 / peak, 0.19 / rms)) : 1;
  const fade = Math.floor(rate * 0.9);
  for (const d of ch) for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * k1) * 0.93 * Math.min(1, (d.length - i) / fade);
  return buf;
}
