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
        // Gunfire is loud and layered; the limiter keeps a volley from clipping
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -10;
        limiter.knee.value = 6;
        limiter.ratio.value = 8;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.15;
        limiter.connect(out);
        this.master = ctx.createGain();
        this.master.gain.value = 0.6;
        this.master.connect(limiter);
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
    this.noiseHit({ dur, f0: freq, f1: sweepTo || undefined, vol });
  }

  // Filtered noise with an envelope: the raw material for blasts, cracks and debris
  private noiseHit(o: {
    dur: number; f0: number; f1?: number; vol: number;
    type?: BiquadFilterType; q?: number; attack?: number; delay?: number;
  }): void {
    const ctx = this.ctx;
    if (!this.sfxOn || !ctx || !this.noise || !this.master || o.vol < 0.01) return;
    const t = ctx.currentTime + (o.delay ?? 0), end = t + o.dur;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type ?? 'lowpass';
    if (o.q !== undefined) filter.Q.value = o.q;
    filter.frequency.setValueAtTime(o.f0, t);
    if (o.f1) filter.frequency.exponentialRampToValueAtTime(o.f1, end);
    const gain = ctx.createGain();
    if (o.attack) {
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(o.vol, t + o.attack);
    } else gain.gain.setValueAtTime(o.vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, end);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(end);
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

  // Struck steel: a few inharmonic partials (the modes of a metal plate) that die off
  // high-first, over a short strike of noise
  private metal(f: number, dur: number, vol: number, delay = 0): void {
    [1, 2.76, 5.4, 8.93].forEach((m, i) => this.tone(f * m, f * m * 0.985, dur / (1 + i * 0.8), vol / (1 + i * 0.6), 'sine', delay));
    this.noiseHit({ dur: 0.03, f0: 4000, type: 'highpass', vol: vol * 1.2, delay });
  }

  // Small random spread so repeated sounds never repeat exactly
  private jit(amt = 0.06): number {
    return 1 + (Math.random() - 0.5) * 2 * amt;
  }

  // Main gun. v = closeness to the listener (0..1), w = gun weight (0 = Hornet, 1 = Titan).
  // A sharp crack, a blast of gas, a deep boom, a rolling tail and the breech clanking open.
  // Far away the crack fades first, so distant fire is mostly rumble.
  fire(v = 1, w = 0.5): void {
    const r = this.jit();
    const crack = v * v;
    this.noiseHit({ dur: 0.05 + w * 0.02, f0: (3200 - w * 1200) * r, type: 'highpass', vol: 0.9 * crack });
    this.tone(1400 * r, 300, 0.04, 0.25 * crack, 'square');
    this.noiseHit({ dur: 0.35 + w * 0.15, f0: 2600 * r, f1: 260, vol: 0.75 * v });
    this.tone((100 - w * 40) * r, 28, 0.45 + w * 0.3, 0.75 * v);
    this.tone((52 - w * 18) * r, 22, 0.55 + w * 0.3, 0.45 * v, 'triangle');
    this.noiseHit({ dur: 1.1 + w * 0.6, f0: 520, f1: 90, vol: 0.32 * (0.5 + 0.5 * v), attack: 0.05, delay: 0.03 });
    if (v > 0.4) this.metal(780 * this.jit(), 0.12, 0.05 * v, 0.2 + w * 0.08);
  }

  boom(v = 1): void {
    this.noiseHit({ dur: 0.06, f0: 2400, type: 'highpass', vol: 0.6 * v * v });
    this.burst(1.0, 600, 0.8 * v);
    this.tone(70 * this.jit(), 25, 0.7, 0.6 * v);
    this.noiseHit({ dur: 1.6, f0: 380, f1: 70, vol: 0.3 * (0.5 + 0.5 * v), attack: 0.08, delay: 0.05 });
  }

  // A shell striking something. pen = punched through armor, nopen = bounced off armor
  // without breaking in, otherwise it hit cover (concrete, earth)
  hit(v = 1, m?: 'pen' | 'nopen'): void {
    const r = this.jit(0.08);
    if (m === 'pen') {
      this.noiseHit({ dur: 0.04, f0: 2800, type: 'highpass', vol: 0.5 * v });
      this.metal(310 * r, 0.45, 0.16 * v);
      this.tone(140 * r, 45, 0.25, 0.5 * v);
      this.noiseHit({ dur: 0.3, f0: 1800, f1: 200, vol: 0.4 * v });
    } else if (m === 'nopen') {
      this.metal(480 * r, 0.9, 0.22 * v);
      this.tone(220 * r, 120, 0.12, 0.25 * v, 'triangle');
    } else {
      this.noiseHit({ dur: 0.22, f0: 900 * r, type: 'bandpass', q: 0.8, vol: 0.6 * v });
      this.tone(95 * r, 38, 0.2, 0.4 * v);
      for (let i = 0; i < 3; i++) this.noiseHit({ dur: 0.04, f0: 3000, type: 'highpass', vol: 0.12 * v, delay: 0.08 + Math.random() * 0.25 });
    }
  }

  ricochet(v = 1): void {
    this.metal(1150 * this.jit(), 0.2, 0.12 * v);
    this.tone(2600 * this.jit(), 650, 0.4, 0.12 * v, 'triangle', 0.02);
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

  // Wrench ratchet, a part bolting home, then a rising chime. Maxed adds a heavy lock-in
  upgrade(maxed = false): void {
    for (let i = 0; i < 4; i++) {
      this.noiseHit({ dur: 0.025, f0: 3800, type: 'bandpass', q: 3, vol: 0.22, delay: i * 0.055 });
      this.tone(1900, 1500, 0.02, 0.06, 'square', i * 0.055);
    }
    this.metal(520, 0.35, 0.12, 0.24);
    this.tone(160, 60, 0.18, 0.35, 'sine', 0.24);
    [784, 1175, 1568].forEach((f, i) => this.tone(f, f, 0.22, 0.09, 'triangle', 0.34 + i * 0.06));
    if (maxed) {
      this.tone(90, 35, 0.6, 0.6, 'sine', 0.55);
      this.noiseHit({ dur: 0.5, f0: 1600, f1: 150, vol: 0.45, delay: 0.55 });
      this.metal(260, 1.1, 0.2, 0.55);
      [1047, 1319, 1568, 2093].forEach((f, i) => this.tone(f, f, 0.5, 0.1, 'triangle', 0.7 + i * 0.07));
    }
  }

  // A new tank rolls in: engine rev, a heavy clank as it stops, then the purchase chime
  newTank(): void {
    this.tone(60, 140, 0.6, 0.3, 'sawtooth');
    this.noiseHit({ dur: 0.6, f0: 300, f1: 1200, vol: 0.3, attack: 0.2 });
    this.tone(110, 40, 0.3, 0.5, 'sine', 0.6);
    this.metal(300, 0.6, 0.14, 0.6);
    [784, 988, 1319, 1568].forEach((f, i) => this.tone(f, f, 0.2, 0.12, 'square', 0.75 + i * 0.06));
  }

  deny(): void {
    this.tone(180, 140, 0.18, 0.2, 'square');
  }
}
