// Procedural soundtrack: a tiny step sequencer driving synthesised instruments,
// so the game ships with no audio files.

export type Track = 'menu' | 'battle';

const midi = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

// D minor: Dm – B♭ – C – A, one chord per bar
const CHORDS = [
  [50, 53, 57],
  [46, 50, 53],
  [48, 52, 55],
  [45, 49, 52],
];

// Menu melody: [bar, step, midi note]
const MENU_MELODY: [number, number, number][] = [
  [0, 0, 69], [0, 6, 74], [0, 10, 72],
  [1, 0, 70], [1, 6, 69], [1, 10, 65],
  [2, 0, 67], [2, 6, 72], [2, 10, 76],
  [3, 0, 73], [3, 6, 76], [3, 12, 69],
];

interface TrackDef {
  bpm: number;
  step(bar: number, s: number, t: number, loop: number): void;
}

export class Music {
  private out: GainNode;
  private echo: DelayNode;
  private trackGain: GainNode | null = null;
  private current: Track | null = null;
  private def: TrackDef | null = null;
  private nextTime = 0;
  private stepIdx = 0;
  private timer = 0;

  constructor(private ctx: AudioContext, dest: AudioNode, private noise: AudioBuffer) {
    this.out = ctx.createGain();
    this.out.connect(dest);
    // Shared echo for melodies and stabs
    this.echo = ctx.createDelay(1);
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    this.echo.connect(fb).connect(this.echo);
    this.echo.connect(wet).connect(this.out);
  }

  get playing(): Track | null {
    return this.current;
  }

  play(track: Track): void {
    if (this.current === track) return;
    const ctx = this.ctx, t = ctx.currentTime;
    // Fade the old track out while the new one starts
    if (this.trackGain) {
      const old = this.trackGain;
      old.gain.cancelScheduledValues(t);
      old.gain.setValueAtTime(old.gain.value, t);
      old.gain.linearRampToValueAtTime(0, t + 1.2);
      setTimeout(() => old.disconnect(), 1500);
    }
    this.current = track;
    this.def = track === 'menu' ? this.menuTrack() : this.battleTrack();
    this.echo.delayTime.value = (60 / this.def.bpm) * 0.75;
    this.trackGain = ctx.createGain();
    this.trackGain.gain.setValueAtTime(0, t);
    this.trackGain.gain.linearRampToValueAtTime(1, t + 1.5);
    this.trackGain.connect(this.out);
    this.stepIdx = 0;
    this.nextTime = t + 0.1;
    if (!this.timer) this.timer = window.setInterval(() => this.schedule(), 40);
  }

  stop(fade = 1): void {
    if (this.trackGain) {
      const g = this.trackGain, t = this.ctx.currentTime;
      g.gain.cancelScheduledValues(t);
      g.gain.setValueAtTime(g.gain.value, t);
      g.gain.linearRampToValueAtTime(0, t + fade);
      setTimeout(() => g.disconnect(), fade * 1000 + 200);
    }
    this.trackGain = null;
    this.current = null;
    this.def = null;
    clearInterval(this.timer);
    this.timer = 0;
  }

  // Quieter while paused
  duck(on: boolean): void {
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(on ? 0.35 : 1, t, 0.15);
  }

  stinger(kind: 'victory' | 'defeat'): void {
    this.stop(0.6);
    const t = this.ctx.currentTime + 0.3;
    const dest = this.out;
    if (kind === 'victory') {
      // Rising fanfare ending on a held D major chord
      const notes: [number, number, number][] = [[62, 0, 0.18], [66, 0.18, 0.18], [69, 0.36, 0.18], [74, 0.54, 1.6]];
      for (const [n, at, len] of notes) {
        this.brass(midi(n), t + at, len, 0.16, dest);
        this.brass(midi(n - 12), t + at, len, 0.1, dest);
      }
      for (const n of [62, 66, 69]) this.pad(midi(n), t + 0.54, 2.2, 0.06, dest);
      this.tom(t + 0.54, 0.5, dest);
    } else {
      // Slow falling minor line
      const notes: [number, number, number][] = [[65, 0, 0.5], [64, 0.5, 0.5], [62, 1, 1.8]];
      for (const [n, at, len] of notes) this.brass(midi(n), t + at, len, 0.12, dest);
      for (const n of [50, 53, 57]) this.pad(midi(n), t + 1, 2.4, 0.06, dest);
      this.tom(t, 0.5, dest);
      this.tom(t + 1, 0.6, dest);
    }
  }

  private schedule(): void {
    if (!this.def || !this.trackGain) return;
    const spb = 60 / this.def.bpm / 4; // seconds per 16th
    while (this.nextTime < this.ctx.currentTime + 0.15) {
      const s = this.stepIdx % 16;
      const bar = Math.floor(this.stepIdx / 16) % 4;
      const loop = Math.floor(this.stepIdx / 64);
      this.def.step(bar, s, this.nextTime, loop);
      this.nextTime += spb;
      this.stepIdx++;
    }
  }

  // ---- Tracks ----

  private menuTrack(): TrackDef {
    const bpm = 84;
    const beat = 60 / bpm;
    return {
      bpm,
      step: (bar, s, t, loop) => {
        const out = this.trackGain!;
        const chord = CHORDS[bar];
        if (s === 0) for (const n of chord) this.pad(midi(n), t, beat * 4.2, 0.045, out);
        if (s === 0 || s === 8) this.bass(midi(chord[0] - 12), t, beat * 1.8, 0.16, out);
        if (s === 14) this.bass(midi(chord[0] - 12), t, beat * 0.4, 0.1, out);
        // Distant war drums
        if (s === 0 || s === 10 || (bar === 3 && s === 12)) this.tom(t, 0.35, out);
        if (bar === 3 && s >= 12) this.snare(t, 0.05 + (s - 12) * 0.02, out);
        // Melody comes in after the first loop
        if (loop > 0) {
          for (const [b, st, n] of MENU_MELODY) if (b === bar && st === s) this.bell(midi(n), t, beat * 1.5, 0.07, out);
        }
      },
    };
  }

  private battleTrack(): TrackDef {
    const bpm = 132;
    const beat = 60 / bpm;
    return {
      bpm,
      step: (bar, s, t, loop) => {
        const out = this.trackGain!;
        const chord = CHORDS[bar];
        if (s === 0 || s === 8 || (s === 10 && bar % 2 === 1)) this.kick(t, out);
        if (s === 4 || s === 12) this.snare(t, 0.22, out);
        if (bar === 3 && s >= 13) this.snare(t, 0.12, out);
        if (s % 2 === 0) this.hat(t, s === 14 ? 0.12 : 0.05, s === 14 ? 0.18 : 0.04, out);
        // Driving bass: root on 8ths, octave jump on the off-beat
        if (s % 2 === 0) this.bass(midi(chord[0] - 12 + (s % 8 === 6 ? 12 : 0)), t, beat * 0.45, 0.14, out);
        // Brass stabs
        if (s === 0 || s === 6) for (const n of chord) this.brass(midi(n + 12), t, beat * 0.35, 0.035, out, true);
        // Arpeggio from the second loop on
        if (loop > 0 && bar >= 2) {
          const n = chord[s % 3] + 24;
          this.bell(midi(n), t, beat * 0.25, 0.03, out);
        }
      },
    };
  }

  // ---- Instruments ----

  private env(g: GainNode, t: number, peak: number, attack: number, len: number): void {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  }

  private pad(f: number, t: number, len: number, vol: number, out: AudioNode): void {
    const ctx = this.ctx;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = ctx.createGain();
    this.env(g, t, vol, len * 0.3, len);
    lp.connect(g).connect(out);
    for (const d of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = d;
      o.connect(lp);
      o.start(t);
      o.stop(t + len + 0.05);
    }
  }

  private bass(f: number, t: number, len: number, vol: number, out: AudioNode): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(160, t + len);
    const g = ctx.createGain();
    this.env(g, t, vol, 0.01, len);
    o.connect(lp).connect(g).connect(out);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  private bell(f: number, t: number, len: number, vol: number, out: AudioNode): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = f;
    const g = ctx.createGain();
    this.env(g, t, vol, 0.01, len);
    o.connect(g);
    g.connect(out);
    g.connect(this.echo);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  private brass(f: number, t: number, len: number, vol: number, out: AudioNode, echo = false): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(400, t);
    lp.frequency.linearRampToValueAtTime(2200, t + 0.06);
    lp.frequency.exponentialRampToValueAtTime(600, t + len);
    const g = ctx.createGain();
    this.env(g, t, vol, 0.02, len);
    o.connect(lp).connect(g).connect(out);
    if (echo) g.connect(this.echo);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  private kick(t: number, out: AudioNode): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    const g = ctx.createGain();
    this.env(g, t, 0.5, 0.004, 0.3);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.35);
  }

  private tom(t: number, vol: number, out: AudioNode): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.5);
    const g = ctx.createGain();
    this.env(g, t, vol, 0.005, 0.7);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.75);
    this.noiseHit(t, 0.25, 400, 'lowpass', vol * 0.5, out);
  }

  private snare(t: number, vol: number, out: AudioNode): void {
    this.noiseHit(t, 0.16, 1800, 'bandpass', vol, out);
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const g = this.ctx.createGain();
    this.env(g, t, vol * 0.5, 0.002, 0.1);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.12);
  }

  private hat(t: number, len: number, vol: number, out: AudioNode): void {
    this.noiseHit(t, len, 7000, 'highpass', vol, out);
  }

  private noiseHit(t: number, len: number, freq: number, type: BiquadFilterType, vol: number, out: AudioNode): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    this.env(g, t, vol, 0.002, len);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + len + 0.02);
  }
}
