import { Music, type Track } from './music';

const KEY = 'sr.audio';

// Synthesised sounds and music, so the game ships with no audio files
export class Sfx {
  sfxOn = true;
  musicOn = true;
  private ctx: AudioContext | null = null;
  private noise: AudioBuffer | null = null;
  private master: GainNode | null = null; // effects bus
  private musicBus: GainNode | null = null;
  private music: Music | null = null;
  private wanted: Track | null = null;
  private engine: { osc: OscillatorNode[]; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private lastHover = 0;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || '{}') as { sfx?: boolean; music?: boolean };
      if (typeof saved.sfx === 'boolean') this.sfxOn = saved.sfx;
      if (typeof saved.music === 'boolean') this.musicOn = saved.music;
    } catch {
      /* defaults */
    }
  }

  get unlocked(): boolean {
    return !!this.ctx;
  }

  // Browsers only allow audio after a user gesture, so call this from a click
  unlock(): void {
    try {
      if (!this.ctx) {
        const ctx = new AudioContext();
        const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        const out = ctx.createGain();
        out.gain.value = 0.8;
        out.connect(ctx.destination);
        this.master = ctx.createGain();
        this.master.gain.value = 0.6;
        this.master.connect(out);
        this.musicBus = ctx.createGain();
        this.musicBus.gain.value = this.musicOn ? 0.32 : 0;
        this.musicBus.connect(out);
        this.noise = buf;
        this.ctx = ctx;
        this.music = new Music(ctx, this.musicBus, buf);
        if (this.wanted) this.music.play(this.wanted);
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ sfx: this.sfxOn, music: this.musicOn }));
    } catch {
      /* not saved */
    }
  }

  // Pause all audio while the app is hidden, pick up where it left off after
  suspend(on: boolean): void {
    if (!this.ctx) return;
    if (on) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  setSfx(on: boolean): void {
    this.sfxOn = on;
    if (!on) this.engineStop();
    this.persist();
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (this.ctx && this.musicBus) this.musicBus.gain.setTargetAtTime(on ? 0.32 : 0, this.ctx.currentTime, 0.1);
    this.persist();
  }

  // ---- Music ----

  playMusic(track: Track): void {
    this.wanted = track;
    this.music?.play(track);
  }

  stinger(kind: 'victory' | 'defeat'): void {
    this.wanted = null;
    this.music?.stinger(kind);
  }

  duck(on: boolean): void {
    this.music?.duck(on);
    if (on) this.engineStop();
  }

  // ---- Engine rumble for the player's tank ----

  engineUpdate(speedFrac: number, throttle: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.sfxOn) return;
    if (!this.engine) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      filter.connect(gain).connect(this.master);
      const osc = [ctx.createOscillator(), ctx.createOscillator()];
      osc[0].type = 'sawtooth';
      osc[1].type = 'square';
      for (const o of osc) {
        o.connect(filter);
        o.start();
      }
      this.engine = { osc, filter, gain };
    }
    const t = ctx.currentTime, e = this.engine;
    const rev = Math.min(1, Math.abs(speedFrac) * 0.8 + Math.abs(throttle) * 0.3);
    e.osc[0].frequency.setTargetAtTime(34 + rev * 46, t, 0.12);
    e.osc[1].frequency.setTargetAtTime(17 + rev * 23, t, 0.12);
    e.filter.frequency.setTargetAtTime(180 + rev * 420, t, 0.12);
    e.gain.gain.setTargetAtTime(0.05 + rev * 0.09, t, 0.12);
  }

  engineStop(): void {
    const e = this.engine;
    if (!e || !this.ctx) return;
    this.engine = null;
    const t = this.ctx.currentTime;
    e.gain.gain.setTargetAtTime(0, t, 0.08);
    for (const o of e.osc) o.stop(t + 0.5);
  }

  // ---- UI ----

  click(): void {
    this.tone(1400, 900, 0.05, 0.12, 'square');
    this.tone(160, 90, 0.08, 0.2, 'sine');
  }

  hover(): void {
    const now = performance.now();
    if (now - this.lastHover < 60) return;
    this.lastHover = now;
    this.tone(2600, 2400, 0.025, 0.04, 'triangle');
  }

  tab(): void {
    this.burst(0.12, 2500, 0.15, 600);
    this.tone(700, 1000, 0.07, 0.07, 'triangle');
  }

  private burst(dur: number, freq: number, vol: number, sweepTo = 0): void {
    const ctx = this.ctx;
    if (!this.sfxOn || !ctx || !this.noise || !this.master || vol < 0.01) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq, t);
    if (sweepTo) filter.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur);
  }

  private tone(f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'sine', delay = 0): void {
    const ctx = this.ctx;
    if (!this.sfxOn || !ctx || !this.master || vol < 0.01) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + dur);
  }

  fire(v = 1): void {
    this.burst(0.4, 1100, 0.6 * v);
    this.tone(110, 40, 0.3, 0.5 * v);
  }

  boom(v = 1): void {
    this.burst(1.0, 600, 0.8 * v);
    this.tone(70, 25, 0.7, 0.6 * v);
  }

  hit(v = 1): void {
    this.burst(0.18, 3000, 0.35 * v);
  }

  ricochet(v = 1): void {
    this.tone(2400, 700, 0.22, 0.12 * v, 'triangle');
  }

  // Two-note chime
  coin(): void {
    this.tone(988, 988, 0.09, 0.18, 'square');
    this.tone(1319, 1319, 0.28, 0.16, 'square', 0.07);
  }

  // A power-up hit the ground: bright sparkle
  drop(): void {
    [1568, 2093, 2637].forEach((f, i) => this.tone(f, f, 0.2, 0.08, 'sine', i * 0.06));
  }

  // Stashing a power-up in the inventory
  item(): void {
    this.tone(660, 1320, 0.12, 0.14, 'triangle');
    this.tone(1320, 1320, 0.18, 0.1, 'sine', 0.1);
  }

  // Shells racked into the loader: metal clanks then a bolt slam
  ammo(kind: 'AP' | 'HE'): void {
    const n = kind === 'AP' ? 3 : 2;
    for (let i = 0; i < n; i++) {
      this.tone(1800, 1200, 0.05, 0.1, 'square', i * 0.07);
      this.tone(420, 300, 0.07, 0.12, 'triangle', i * 0.07);
    }
    this.tone(200, 70, 0.14, 0.3, 'square', n * 0.07 + 0.04);
    this.tone(2600, 2000, 0.05, 0.08, 'square', n * 0.07 + 0.04);
  }

  // A fresh AP magazine seated: latch click then a solid slam
  loaded(): void {
    this.tone(2200, 1600, 0.04, 0.08, 'square');
    this.tone(180, 80, 0.12, 0.22, 'square', 0.06);
  }

  power(kind: 'reload' | 'shield' | 'repair' | 'speed' | 'scanner'): void {
    if (kind === 'reload') {
      // Fast rising arpeggio
      [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.12, 0.14, 'sawtooth', i * 0.05));
    } else if (kind === 'shield') {
      // Deep swell with a bright ring on top
      this.tone(180, 520, 0.5, 0.3, 'triangle');
      this.tone(1046, 1568, 0.6, 0.08, 'sine', 0.15);
    } else if (kind === 'speed') {
      // Engine rev: rising whoosh
      this.burst(0.6, 300, 0.5, 4000);
      this.tone(90, 260, 0.55, 0.25, 'sawtooth');
    } else if (kind === 'scanner') {
      // Sonar pings
      [0, 0.35, 0.7].forEach((d, i) => this.tone(1500, 1450, 0.5, 0.16 - i * 0.04, 'sine', d));
    } else {
      // Warm major chord, rolled
      [392, 494, 587, 784].forEach((f, i) => this.tone(f, f, 0.35, 0.12, 'triangle', i * 0.07));
    }
  }

  expire(): void {
    this.tone(660, 330, 0.3, 0.12, 'triangle');
  }

  buy(): void {
    [784, 988, 1319, 1568].forEach((f, i) => this.tone(f, f, 0.16, 0.13, 'square', i * 0.06));
  }

  deny(): void {
    this.tone(180, 140, 0.18, 0.2, 'square');
  }
}
