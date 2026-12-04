// Battlefield effects, seen from above.
// The look (fire that cools through a stepped ramp, puffs with a darker rim and a lit core, molten debris
// that cools to stone, scorch that glows and fades to soot, star-shaped impact flashes) is adapted from
// pixelfx (https://github.com/patch-gg/pixelfx, MIT, Copyright (c) 2026 Patch) and the Sprite Fusion
// effects it builds on (MIT, Copyright (c) 2026 Hugo Duprez), redrawn for a top-down camera.

type Kind = 'smoke' | 'dust' | 'fire' | 'spark' | 'ember' | 'chunk' | 'flash' | 'star' | 'ring';

interface Particle {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  grow: number;
  delay: number; // seconds before it appears
  rot: number; // chunks spin; stars and flashes point along it
  spin: number;
  heat: number; // chunks: 1 = molten, 0 = cold stone
  seed: number;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  max: number;
}

// Burnt ground under a blast: glows white-hot, cools through the fire ramp, then fades as soot
interface Scorch {
  x: number;
  y: number;
  r: number;
  t: number;
  cool: number;
  spots: { a: number; d: number; k: number }[];
}

export type ImpactKind = 'pen' | 'nopen' | 'cover' | 'soft';

const MAX_PARTICLES = 900;
const MAX_SCORCH = 24;
const TAU = Math.PI * 2;

// White-hot down to smouldering
const FIRE = ['#ffffff', '#fff3b0', '#ffd34a', '#ffa22b', '#f2672a', '#c83a24', '#7d2420', '#3e1a1a', '#1d1416'];
// Gun smoke: lit side, body, shaded side
const SMOKE = ['#8d8a7e', '#66645a', '#45443d'];
// Dust and earth thrown up by hits on cover
const DUST = ['#b9a27a', '#8f7b58', '#665640'];
// Steel spall and stone chunks: lit, body, shade
const STEEL = ['#9a9c8f', '#5e6157', '#383a33'];
const STONE = ['#a89a80', '#7a6e5a', '#4c4538'];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

// Lite effects for slower phones: half the particles and no glow off fire or debris.
// Shared by every match; the game turns it on when frames start dropping.
export const fxQuality = { lite: false };

// A soft round light, tinted, drawn additively. Cached per colour so a frame never builds gradients.
const glowCache = new Map<string, HTMLCanvasElement>();
function glowSprite(color: string): HTMLCanvasElement {
  let c = glowCache.get(color);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, color);
  grad.addColorStop(0.35, color + '88');
  grad.addColorStop(1, color + '00');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowCache.set(color, c);
  return c;
}

// A smoke or dust puff: a soft-edged ball, lit toward the top-left. One drawImage per puff is far
// cheaper on a phone than building the shape from circles every frame.
const puffCache = new Map<readonly string[], HTMLCanvasElement>();
function puffSprite(pal: readonly string[]): HTMLCanvasElement {
  let c = puffCache.get(pal);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const body = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  body.addColorStop(0, pal[1]);
  body.addColorStop(0.45, pal[1]);
  body.addColorStop(0.75, pal[2] + 'aa');
  body.addColorStop(1, pal[2] + '00');
  g.fillStyle = body;
  g.fillRect(0, 0, 64, 64);
  const cap = g.createRadialGradient(24, 24, 0, 24, 24, 16);
  cap.addColorStop(0, pal[0]);
  cap.addColorStop(1, pal[0] + '00');
  g.fillStyle = cap;
  g.fillRect(0, 0, 64, 64);
  puffCache.set(pal, c);
  return c;
}

export class Effects {
  private ps: Particle[] = [];
  private texts: FloatText[] = [];
  private scorches: Scorch[] = [];
  // Smoke and dust drift together on one light breeze
  private wind = { x: rnd(-14, 14), y: rnd(-14, 14) };

  private add(kind: Kind, x: number, y: number, o: Partial<Particle> & { life: number; size: number }): void {
    if (this.ps.length >= MAX_PARTICLES) return;
    this.ps.push({ kind, x, y, vx: 0, vy: 0, grow: 0, delay: 0, rot: 0, spin: 0, heat: 0, seed: Math.random(), max: o.life, ...o });
  }

  // n particles thrown from (x, y). angle undefined = all directions, else a cone of ±spread around it
  private burst(
    kind: Kind, x: number, y: number, n: number, speed: number, life: number, size: number,
    o: { grow?: number; angle?: number; spread?: number; delay?: number; heat?: number; spin?: number; jitter?: number } = {},
  ): void {
    if (fxQuality.lite) n = Math.ceil(n / 2);
    for (let i = 0; i < n; i++) {
      const a = o.angle === undefined ? Math.random() * TAU : o.angle + (Math.random() - 0.5) * 2 * (o.spread ?? Math.PI);
      const v = speed * rnd(0.4, 1);
      const l = life * rnd(0.6, 1.2);
      const j = o.jitter ?? 0;
      this.add(kind, x + rnd(-j, j), y + rnd(-j, j), {
        vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: l, size: size * rnd(0.7, 1.3), grow: o.grow ?? 0,
        delay: (o.delay ?? 0) * Math.random(), rot: kind === 'chunk' ? Math.random() * TAU : a,
        spin: o.spin ? rnd(-o.spin, o.spin) : 0, heat: o.heat ?? 0,
      });
    }
  }

  // Main gun firing. w = gun weight (0 Hornet .. 1 Titan): heavier guns throw a bigger blast and more dust
  muzzle(x: number, y: number, angle: number, w = 0.5): void {
    const s = 0.8 + w * 0.6, ca = Math.cos(angle), sa = Math.sin(angle);
    this.add('flash', x + ca * 10 * s, y + sa * 10 * s, { life: 0.07, size: 30 * s, rot: angle });
    // A tongue of fire out of the barrel, and two side jets from the muzzle brake
    this.burst('fire', x, y, Math.round(3 + 3 * w), 420 * s, 0.16, 7 * s, { angle, spread: 0.18, grow: 18 });
    for (const side of [-1, 1]) this.burst('fire', x, y, 1, 220 * s, 0.12, 5 * s, { angle: angle + side * 1.45, spread: 0.2, grow: 10 });
    this.burst('spark', x, y, 3, 650, 0.14, 1.6, { angle, spread: 0.22 });
    // The blast flattens the dust around the muzzle into a ring, then smoke rolls forward
    this.burst('dust', x, y, Math.round(3 + 4 * w), 160 * s, 0.9, 8 * s, { grow: 16, angle, spread: 2.2, delay: 0.04 });
    this.burst('smoke', x + ca * 14, y + sa * 14, Math.round(3 + 2 * w), 90 * s, 1.3, 10 * s, { angle, spread: 0.5, grow: 20, delay: 0.05 });
  }

  // A shell striking: armor it went through, armor it didn't, cover, or something soft (trees, wrecks)
  impact(x: number, y: number, kind: ImpactKind = 'soft'): void {
    if (kind === 'pen') {
      this.add('star', x, y, { life: 0.12, size: 30, rot: Math.random() * TAU });
      this.burst('spark', x, y, 8, 520, 0.3, 1.8);
      this.burst('chunk', x, y, 3, 220, 1.1, 3, { heat: 1, spin: 14 });
      this.burst('fire', x, y, 3, 70, 0.35, 8, { grow: 14 });
      this.burst('smoke', x, y, 2, 40, 1.3, 10, { grow: 18, delay: 0.1 });
    } else if (kind === 'nopen') {
      this.add('star', x, y, { life: 0.1, size: 24, rot: Math.random() * TAU });
      this.burst('spark', x, y, 10, 600, 0.35, 1.6);
      this.burst('ember', x, y, 3, 160, 0.6, 1.6);
      this.burst('smoke', x, y, 1, 30, 0.9, 8, { grow: 14 });
    } else if (kind === 'cover') {
      this.add('flash', x, y, { life: 0.06, size: 16 });
      this.burst('chunk', x, y, 4, 260, 1.2, 3.2, { spin: 12 });
      this.burst('dust', x, y, 4, 110, 1.2, 10, { grow: 22 });
      this.burst('spark', x, y, 3, 340, 0.2, 1.5);
    } else {
      this.burst('spark', x, y, 4, 260, 0.2, 1.5);
      this.burst('dust', x, y, 2, 40, 0.8, 7, { grow: 14 });
    }
  }

  ricochet(x: number, y: number, angle: number): void {
    this.add('star', x, y, { life: 0.09, size: 20, rot: angle });
    this.burst('spark', x, y, 8, 620, 0.32, 1.8, { angle, spread: 0.55 });
    this.burst('ember', x, y, 2, 200, 0.5, 1.6, { angle, spread: 0.8 });
  }

  // HE burst (scale 0.7) or a tank brewing up (scale 1.4)
  explosion(x: number, y: number, scale: number): void {
    const s = scale;
    this.add('flash', x, y, { life: 0.1, size: 70 * s });
    this.add('ring', x, y, { life: 0.4, size: 12 * s, grow: 320 * s });
    // A cluster of fire balls that swell, then cool from white to soot
    this.burst('fire', x, y, Math.round(11 * s), 170 * s, 0.75, 17 * s, { grow: 12, jitter: 8 * s });
    this.burst('fire', x, y, Math.round(4 * s), 50 * s, 1.0, 22 * s, { grow: 8, delay: 0.08 });
    // Molten debris and embers thrown wide, cooling as they go
    this.burst('chunk', x, y, Math.round(6 * s), 360 * s, 1.8, 3.6, { heat: 1, spin: 16 });
    this.burst('ember', x, y, Math.round(8 * s), 300 * s, 1.1, 2);
    this.burst('spark', x, y, Math.round(9 * s), 520 * s, 0.4, 2);
    // A skirt of dust pushed out along the ground by the shock, and smoke once the fire dies
    this.burst('dust', x, y, Math.round(8 * s), 230 * s, 1.3, 13 * s, { grow: 20, jitter: 10 * s });
    this.burst('smoke', x, y, Math.round(7 * s), 60 * s, 2.4, 19 * s, { grow: 22, delay: 0.35, jitter: 14 * s });
    this.scorch(x, y, 34 * s, 2.5 + s);
  }

  private scorch(x: number, y: number, r: number, cool: number): void {
    if (this.scorches.length >= MAX_SCORCH) this.scorches.shift();
    const spots = Array.from({ length: Math.round(r / 3) }, () => ({ a: Math.random() * TAU, d: Math.sqrt(Math.random()) * 0.9, k: Math.random() }));
    this.scorches.push({ x, y, r, t: 0, cool, spots });
  }

  // Smoke off a damaged tank or a wreck
  smoke(x: number, y: number): void {
    this.burst('smoke', x, y, 1, 25, 2.4, 11, { grow: 18 });
  }

  // Flames licking off a burning wreck
  flame(x: number, y: number): void {
    this.burst('fire', x, y, 2, 30, 0.45, 7, { grow: 8, jitter: 6 });
    if (Math.random() < 0.3) this.burst('ember', x, y, 1, 60, 0.8, 1.3);
  }

  text(x: number, y: number, text: string, color: string): void {
    this.texts.push({ x, y, text, color, life: 1.1, max: 1.1 });
  }

  update(dt: number): void {
    const wx = this.wind.x * dt, wy = this.wind.y * dt;
    for (const p of this.ps) {
      if (p.delay > 0) {
        p.delay -= dt;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const k = p.kind;
      const drag = Math.pow(k === 'spark' ? 0.93 : k === 'chunk' ? 0.9 : k === 'fire' ? 0.88 : 0.94, dt * 60);
      p.vx *= drag;
      p.vy *= drag;
      if (k === 'smoke' || k === 'dust' || k === 'ember') {
        p.x += wx;
        p.y += wy;
      }
      if (k === 'chunk') {
        p.rot += p.spin * dt;
        p.spin *= drag;
        p.heat = Math.max(0, p.heat - dt * 1.1);
      }
      p.size += p.grow * dt;
      p.life -= dt;
    }
    this.ps = this.ps.filter((p) => p.life > 0);
    for (const s of this.scorches) s.t += dt;
    this.scorches = this.scorches.filter((s) => s.t < s.cool + 6);
    for (const t of this.texts) {
      t.y -= 30 * dt;
      t.life -= dt;
    }
    this.texts = this.texts.filter((t) => t.life > 0);
  }

  // Under the tanks: scorch glowing on the ground
  drawGround(ctx: CanvasRenderingContext2D): void {
    for (const s of this.scorches) {
      const fade = Math.min(1, (s.cool + 6 - s.t) / 3);
      const grow = Math.min(1, s.t / 0.08);
      // Soot with a soft edge, so it blends into the crater the world leaves
      const sr = s.r * 1.5 * grow;
      ctx.globalAlpha = 0.7 * fade;
      ctx.drawImage(glowSprite(FIRE[8]), s.x - sr, s.y - sr, sr * 2, sr * 2);
      // Hot spots cool through the fire ramp; a few cracks hold their glow longer
      const heat = Math.max(0, 1 - s.t / s.cool);
      if (heat <= 0) continue;
      ctx.globalCompositeOperation = 'lighter';
      for (const sp of s.spots) {
        const h = Math.pow(heat, sp.k > 0.8 ? 0.6 : 1.4) * (1.1 - sp.d * 0.6) - sp.k * 0.2;
        if (h <= 0.05) continue;
        const c = FIRE[Math.min(8, Math.floor((1 - Math.min(1, h)) * 8))];
        const x = s.x + Math.cos(sp.a) * sp.d * s.r, y = s.y + Math.sin(sp.a) * sp.d * s.r;
        const g = 4 + 6 * h;
        ctx.globalAlpha = Math.min(1, h) * fade * 0.8;
        ctx.drawImage(glowSprite(c), x - g, y - g, g * 2, g * 2);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;
  }

  // Drawn in two passes to keep canvas state changes few (they cost more than the shapes on a
  // phone): everything solid first, then every glow and spark in one additive pass
  draw(ctx: CanvasRenderingContext2D): void {
    const ps = this.ps;
    // Smoke and dust under everything else
    for (const p of ps) {
      if (p.delay > 0 || (p.kind !== 'smoke' && p.kind !== 'dust')) continue;
      const k = p.life / p.max, r = p.size * 1.15;
      ctx.globalAlpha = Math.min(1, (1 - k) * 8) * k * (p.kind === 'smoke' ? 0.6 : 0.5);
      ctx.drawImage(puffSprite(p.kind === 'smoke' ? SMOKE : DUST), p.x - r, p.y - r, r * 2, r * 2);
    }
    for (const p of ps) if (p.delay <= 0 && p.kind === 'chunk') this.drawChunk(ctx, p);
    for (const p of ps) if (p.delay <= 0 && p.kind === 'fire') this.drawFire(ctx, p);

    ctx.globalCompositeOperation = 'lighter';
    for (const p of ps) {
      if (p.delay > 0) continue;
      const t = p.life / p.max;
      switch (p.kind) {
        case 'fire': {
          // Only young, hot fire gives off light
          const idx = this.fireIdx(p);
          if (idx > 2 || fxQuality.lite) break;
          const g = this.fireR(p) * 2.4 + 2;
          ctx.globalAlpha = 0.22 * t;
          ctx.drawImage(glowSprite(FIRE[idx]), p.x - g, p.y - g, g * 2, g * 2);
          break;
        }
        case 'chunk': {
          if (p.heat < 0.15 || fxQuality.lite) break;
          const g = p.size * 2.5 + 3;
          ctx.globalAlpha = 0.4 * p.heat * Math.min(1, p.life / 0.4);
          ctx.drawImage(glowSprite(FIRE[3]), p.x - g, p.y - g, g * 2, g * 2);
          break;
        }
        case 'flash': {
          const r = p.size * (0.7 + 0.3 * t);
          ctx.globalAlpha = t;
          ctx.drawImage(glowSprite(FIRE[1]), p.x - r * 1.6, p.y - r * 1.6, r * 3.2, r * 3.2);
          ctx.drawImage(glowSprite(FIRE[0]), p.x - r * 0.6, p.y - r * 0.6, r * 1.2, r * 1.2);
          break;
        }
        case 'star': {
          // A four-point star with two long and two short rays
          const r = p.size * (0.5 + 0.5 * t);
          ctx.globalAlpha = t;
          ctx.fillStyle = FIRE[0];
          ctx.beginPath();
          for (let i = 0; i < 8; i++) {
            const a = p.rot + (i * TAU) / 8, l = i % 2 ? r * 0.16 : i % 4 ? r * 0.55 : r;
            ctx.lineTo(p.x + Math.cos(a) * l, p.y + Math.sin(a) * l);
          }
          ctx.fill();
          ctx.drawImage(glowSprite(FIRE[2]), p.x - r, p.y - r, r * 2, r * 2);
          break;
        }
        case 'spark':
          ctx.globalAlpha = Math.min(1, t * 1.5);
          ctx.strokeStyle = FIRE[Math.min(4, Math.floor((1 - t) * 5))];
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
          ctx.stroke();
          break;
        case 'ember':
          ctx.globalAlpha = t;
          ctx.fillStyle = FIRE[Math.min(6, 2 + Math.floor((1 - t) * 5))];
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
          break;
        case 'ring':
          ctx.globalAlpha = t * 0.6;
          ctx.strokeStyle = FIRE[1];
          ctx.lineWidth = 2 + 3 * t;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, TAU);
          ctx.stroke();
          break;
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // Where a fire ball is on the ramp (0 white-hot .. 8 soot), and how big it is now
  private fireIdx(p: Particle): number {
    const age = 1 - p.life / p.max;
    return Math.min(FIRE.length - 2, Math.floor(Math.min(0.999, Math.pow(age, 0.8) + p.seed * 0.1) * (FIRE.length - 1)));
  }

  private fireR(p: Particle): number {
    const age = 1 - p.life / p.max;
    return p.size * (0.55 + 0.45 * Math.min(1, age * 7)) * (1 - age * 0.45);
  }

  // A fire ball: darker rim, lit core toward the top-left, a hot heart while it's young
  private drawFire(ctx: CanvasRenderingContext2D, p: Particle): void {
    const idx = this.fireIdx(p), r = this.fireR(p);
    ctx.globalAlpha = Math.min(1, (p.life / p.max) * 3) * 0.9;
    ctx.fillStyle = FIRE[Math.min(FIRE.length - 1, idx + 2)];
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = FIRE[idx];
    ctx.beginPath();
    ctx.arc(p.x - r * 0.16, p.y - r * 0.18, r * 0.76, 0, TAU);
    ctx.fill();
    if (idx <= 3) {
      ctx.fillStyle = FIRE[Math.max(0, idx - 1)];
      ctx.beginPath();
      ctx.arc(p.x - r * 0.28, p.y - r * 0.32, r * 0.36, 0, TAU);
      ctx.fill();
    }
  }

  // A tumbling bit of debris: a dark body with a lit face, glowing while molten. Corners are
  // worked out by hand rather than with save/rotate/restore, which is slow on phones.
  private drawChunk(ctx: CanvasRenderingContext2D, p: Particle): void {
    const s = p.size, c = Math.cos(p.rot), n = Math.sin(p.rot);
    const pal = p.heat > 0 || p.seed > 0.5 ? STEEL : STONE;
    const quad = (x0: number, y0: number, x1: number, y1: number) => {
      ctx.beginPath();
      ctx.moveTo(p.x + x0 * c - y0 * n, p.y + x0 * n + y0 * c);
      ctx.lineTo(p.x + x1 * c - y0 * n, p.y + x1 * n + y0 * c);
      ctx.lineTo(p.x + x1 * c - y1 * n, p.y + x1 * n + y1 * c);
      ctx.lineTo(p.x + x0 * c - y1 * n, p.y + x0 * n + y1 * c);
      ctx.fill();
    };
    ctx.globalAlpha = Math.min(1, p.life / 0.4);
    ctx.fillStyle = p.heat > 0.2 ? FIRE[p.heat > 0.8 ? 1 : p.heat > 0.6 ? 2 : p.heat > 0.4 ? 3 : 4] : pal[2];
    quad(-s * 0.6, -s * 0.45, s * 0.6, s * 0.45);
    ctx.fillStyle = pal[0];
    quad(-s * 0.6, -s * 0.45, s * 0.6, -s * 0.1);
  }

  drawTexts(ctx: CanvasRenderingContext2D): void {
    ctx.font = '700 16px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    for (const t of this.texts) {
      ctx.globalAlpha = Math.min(1, (t.life / t.max) * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillText(t.text, t.x + 1, t.y + 1);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }
}
