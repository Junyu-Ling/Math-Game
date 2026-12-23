// Bright arcade jelly sounds, made in the browser: crisp ticks, rising chimes and clear fanfares. No audio files.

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
    this.blip(980 + Math.random() * 60, 1240, 0.04, 0.038, "triangle");
  }

  rotate() {
    this.blip(784, 1175, 0.055, 0.055, "triangle");
    this.blip(1175, 1568, 0.05, 0.032, "sine", 0.028);
  }

  bump() {
    this.blip(660, 880, 0.06, 0.055, "triangle");
    this.blip(1320, 990, 0.045, 0.028, "sine", 0.018);
  }

  touch(hard: boolean) {
    this.tink(hard ? 587 : 698, hard ? 0.08 : 0.055, hard ? 0.11 : 0.075);
  }

  lock(impact: number) {
    const heavy = Math.min(1, impact / 28);
    this.tink(523 + heavy * 90, 0.09, 0.09 + heavy * 0.03);
    this.blip(1046, 1318, 0.07, 0.04, "sine", 0.02);
  }

  drop() {
    this.whoosh();
  }

  hold() {
    this.blip(698, 1046, 0.06, 0.05, "triangle");
    this.blip(1046, 1397, 0.055, 0.032, "sine", 0.035);
  }

  pop(rows: number, combo = 0, allClear = false) {
    const n = Math.max(1, Math.min(4, rows));
    const lift = 1 + Math.min(4, combo) * 0.04;
    const notes = [784, 988, 1175, 1568, 1976];
    for (let i = 0; i < n + 1; i++) this.chime(notes[i]! * lift, 0.13, 0.068, i * 0.052);
    this.sparkle(0.01, 0.07 + n * 0.018);
    if (n >= 3) this.chime(2093 * lift, 0.16, 0.05, 0.2);
    if (n >= 4 || allClear) {
      this.chime(2349, 0.18, 0.055, 0.26);
      this.chime(2637, 0.22, 0.048, 0.32);
      this.sparkle(0.28, 0.08);
    }
  }

  over() {
    this.blip(988, 784, 0.14, 0.06, "triangle");
    this.blip(784, 587, 0.2, 0.05, "sine", 0.1);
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
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private chime(freq: number, dur: number, gain: number, delay = 0) {
    this.blip(freq, freq * 1.01, dur, gain, "triangle", delay);
    this.blip(freq * 2, freq * 2.02, dur * 0.7, gain * 0.28, "sine", delay);
  }

  private tink(freq: number, dur: number, gain: number) {
    this.blip(freq, freq * 1.18, dur, gain, "triangle");
    this.blip(freq * 2.01, freq * 2.2, dur * 0.65, gain * 0.32, "sine");
    this.noiseHit(dur * 0.35, gain * 0.16, 2800);
  }

  private sparkle(delay: number, gain: number) {
    this.noiseHit(0.09, gain, 4200, delay);
    this.blip(1760, 2349, 0.08, gain * 0.55, "sine", delay);
  }

  private whoosh() {
    this.noiseHit(0.12, 0.04, 2600);
    this.blip(880, 1480, 0.11, 0.04, "triangle");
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
    filter.Q.value = 1.1;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }
}
