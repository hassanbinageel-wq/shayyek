/** Plays the winner video's sound track. It also goes into a MediaStream, so the recorded video has the same sound. */
export class Sfx {
  readonly ctx: AudioContext | null;
  private master: GainNode | null = null;
  readonly stream: MediaStream | null = null;

  constructor() {
    const AC: typeof AudioContext | undefined = (window as any).AudioContext ?? (window as any).webkitAudioContext;
    this.ctx = AC ? new AC() : null;
    if (!this.ctx) return;
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
    try {
      const dest = this.ctx.createMediaStreamDestination();
      this.master.connect(dest);
      this.stream = dest.stream;
    } catch {
      /* recording without sound */
    }
    void this.ctx.resume().catch(() => undefined);
  }

  set muted(v: boolean) {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v ? 0 : 0.9, this.ctx.currentTime, 0.02);
  }

  /** Starts the track at the video's present second (`now` says it: the sound may become ready a moment later). */
  async play(track: AudioBuffer | null, now: () => number) {
    if (!track || !this.ctx || !this.master) return;
    await this.ctx.resume().catch(() => undefined);
    if (this.ctx.state === "closed") return;
    const s = this.ctx.createBufferSource();
    s.buffer = track;
    s.connect(this.master);
    const t = now();
    if (t < track.duration) s.start(this.ctx.currentTime + Math.max(0, -t), Math.max(0, t));
  }

  pause = () => void this.ctx?.suspend().catch(() => undefined);
  resume = () => void this.ctx?.resume().catch(() => undefined);

  close() {
    void this.ctx?.close().catch(() => undefined);
  }
}
