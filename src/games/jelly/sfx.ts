// Soft jelly sounds, made in the browser: short wet plops, wobbles and pops. No audio files.

const MUTE_KEY = "bitefun-jelly-mute";

export class JellySfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;
  private lastMove = 0;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      this.muted = false;
    }
  }

  /** Browsers only start audio after a tap or key press. */
  unlock() {
    const ctx = this.ensure();
    if (ctx && ctx.state === "suspended") void ctx.resume();
  }

  setMuted(on: boolean) {
    this.muted = on;
    if (this.master) this.master.gain.value = on ? 0 : 0.7;
    try {
      localStorage.setItem(MUTE_KEY, on ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  move() {
    const now = performance.now();
    if (now - this.lastMove < 45) return;
    this.lastMove = now;
    this.blip(380 + Math.random() * 40, 280, 0.05, 0.045, "sine");
  }

  rotate() {
    this.blip(520, 340, 0.07, 0.06, "triangle");
    this.blip(300, 460, 0.06, 0.035, "sine", 0.04);
  }

  bump() {
    this.blip(180, 140, 0.09, 0.08, "sine");
    this.wobble(220, 0.12, 0.05);
  }

  touch(hard: boolean) {
    this.plop(hard ? 150 : 190, hard ? 0.11 : 0.07, hard ? 0.16 : 0.09);
  }

  lock(impact: number) {
    const heavy = Math.min(1, impact / 28);
    this.plop(130 - heavy * 30, 0.12 + heavy * 0.06, 0.12 + heavy * 0.08);
  }

  drop() {
    this.whoosh();
  }

  hold() {
    this.blip(260, 180, 0.08, 0.06, "triangle");
    this.blip(200, 320, 0.07, 0.04, "sine", 0.05);
  }

  pop(rows: number) {
    const n = Math.max(1, Math.min(4, rows));
    for (let i = 0; i < n; i++) this.burst(0.02 + i * 0.07, 700 + i * 90);
  }

  over() {
    this.blip(320, 140, 0.28, 0.1, "sine");
    this.wobble(160, 0.32, 0.06);
  }

  close() {
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
  }

  private ensure() {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.7;
    master.connect(ctx.destination);
    const noise = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.ctx = ctx;
    this.master = master;
    this.noise = noise;
    return ctx;
  }

  private blip(from: number, to: number, dur: number, gain: number, type: OscillatorType, delay = 0) {
    const ctx = this.ensure();
    if (!ctx || !this.master || this.muted) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  /** A damped wobble, like jelly settling after a bump. */
  private wobble(freq: number, dur: number, gain: number) {
    const ctx = this.ensure();
    if (!ctx || !this.master || this.muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    lfo.frequency.value = 14;
    depth.gain.value = 28;
    lfo.connect(depth);
    depth.connect(osc.frequency);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    lfo.start(t);
    osc.stop(t + dur + 0.02);
    lfo.stop(t + dur + 0.02);
  }

  private plop(freq: number, dur: number, gain: number) {
    this.blip(freq * 1.8, freq, dur, gain, "sine");
    this.noiseHit(dur * 0.7, gain * 0.35, 500);
  }

  private burst(delay: number, freq: number) {
    this.blip(freq, freq * 0.45, 0.09, 0.07, "triangle", delay);
    this.noiseHit(0.08, 0.05, freq, delay);
  }

  private whoosh() {
    this.noiseHit(0.16, 0.045, 900);
    this.blip(240, 520, 0.14, 0.035, "sine");
  }

  private noiseHit(dur: number, gain: number, freq: number, delay = 0) {
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.noise || this.muted) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    src.buffer = this.noise;
    filter.type = "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = 1.4;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }
}
