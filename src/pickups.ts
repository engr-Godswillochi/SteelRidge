import { AMMO_PICKUP, PICKUP_TTL, POWERUPS, type AmmoType, type PowerKind } from './config';
import { roundRect, TAU } from './util';

export type PickupKind = 'coin' | PowerKind | AmmoType;

export interface Pickup {
  kind: PickupKind;
  value: number; // coins for a coin pickup
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number; // game time
  alive: boolean;
}

const MAGNET = 150; // coins drift toward a player this close
const GRAB = 26;

export interface Grabber {
  x: number;
  y: number;
  reach: number;
  canGrab: (k: Pickup) => boolean;
}

export class Pickups {
  list: Pickup[] = [];

  clear(): void {
    this.list = [];
  }

  // Scatter a tank's coins in a few piles, plus a power-up or ammo crate if one dropped
  drop(x: number, y: number, coins: number, power: PowerKind | null, ammo: AmmoType | null, now: number): void {
    const piles = coins <= 0 ? 0 : coins >= 30 ? 3 : coins >= 15 ? 2 : 1;
    let left = coins;
    for (let i = 0; i < piles; i++) {
      const v = i === piles - 1 ? left : Math.round(coins / piles);
      left -= v;
      this.spawn('coin', v, x, y, now);
    }
    if (power) this.spawn(power, 0, x, y, now);
    if (ammo) this.spawn(ammo, 0, x, y, now);
  }

  private spawn(kind: PickupKind, value: number, x: number, y: number, now: number): void {
    const a = Math.random() * TAU, v = 90 + Math.random() * 110;
    this.list.push({ kind, value, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, born: now, alive: true });
  }

  // Moves pickups and returns the ones the player drove over this frame.
  // canGrab can turn a pickup down, e.g. ammo while that rack is full.
  // Drops drift to a stop; coins are pulled toward the nearest tank that can take
  // them, and whoever reaches a drop first gets it. Returns what each grabber got.
  update(dt: number, now: number, grabbers: Grabber[]): { pickup: Pickup; by: number }[] {
    const got: { pickup: Pickup; by: number }[] = [];
    const drag = Math.pow(0.04, dt);
    for (const p of this.list) {
      p.vx *= drag;
      p.vy *= drag;
      let by = -1, best = Infinity;
      for (let i = 0; i < grabbers.length; i++) {
        const g = grabbers[i];
        const d = Math.hypot(g.x - p.x, g.y - p.y) - g.reach;
        if (d < best && g.canGrab(p)) {
          best = d;
          by = i;
        }
      }
      if (by >= 0 && p.kind === 'coin' && best < MAGNET) {
        const g = grabbers[by];
        const d = Math.hypot(g.x - p.x, g.y - p.y);
        if (d > 1) {
          const pull = 520 * (1 - best / MAGNET) * dt;
          p.x += ((g.x - p.x) / d) * pull;
          p.y += ((g.y - p.y) / d) * pull;
        }
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (by >= 0 && best < GRAB) {
        p.alive = false;
        got.push({ pickup: p, by });
      } else if (now - p.born > PICKUP_TTL) {
        p.alive = false;
      }
    }
    this.list = this.list.filter((p) => p.alive);
    return got;
  }

  draw(ctx: CanvasRenderingContext2D, now: number): void {
    for (const p of this.list) {
      const age = now - p.born;
      // Blink during the last few seconds so players know it's about to go
      if (PICKUP_TTL - age < 5 && Math.floor(age * 6) % 2 === 0) continue;
      const bob = Math.sin(age * 4 + p.x) * 2;
      if (p.kind === 'coin') {
        drawCoin(ctx, p.x, p.y + bob, age, p.value);
        continue;
      }
      if (age < 4) drawBeacon(ctx, p.x, p.y, age, pickupColor(p.kind));
      if (p.kind === 'AP' || p.kind === 'HE') drawAmmo(ctx, p.kind, p.x, p.y + bob, age);
      else drawPower(ctx, p.kind, p.x, p.y + bob, age);
    }
  }
}

export function pickupColor(kind: PickupKind): string {
  if (kind === 'coin') return '#F0CB6A';
  if (kind === 'AP' || kind === 'HE') return AMMO_PICKUP[kind].color;
  return POWERUPS[kind].color;
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function drawCoin(ctx: CanvasRenderingContext2D, x: number, y: number, age: number, value: number): void {
  const r = value >= 15 ? 11 : 9;
  // Spin by squashing the coin horizontally
  const sx = Math.max(0.15, Math.abs(Math.cos(age * 3)));
  glow(ctx, x, y, r * 2.6, 'rgba(240,203,106,0.35)');
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx, 1);
  ctx.fillStyle = '#B8862A';
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#F0CB6A';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.78, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#B8862A';
  ctx.fillRect(-r * 0.12, -r * 0.45, r * 0.24, r * 0.9);
  ctx.restore();
}

function drawBeacon(ctx: CanvasRenderingContext2D, x: number, y: number, age: number, color: string): void {
  const fade = 1 - age / 4;
  for (let i = 0; i < 2; i++) {
    const t = (age * 0.8 + i * 0.5) % 1;
    ctx.globalAlpha = (1 - t) * fade;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 20 + t * 70, 0, TAU);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

export function drawPower(ctx: CanvasRenderingContext2D, kind: PowerKind, x: number, y: number, age: number, halo = true): void {
  const color = POWERUPS[kind].color;
  const s = 15;
  const pulse = 1 + Math.sin(age * 5) * 0.08;
  if (halo) glow(ctx, x, y, 40 * pulse, `${color}66`);
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#14170F';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  roundRect(ctx, -s, -s, s * 2, s * 2, 6);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (kind === 'reload') {
    // Lightning bolt
    ctx.moveTo(2, -9);
    ctx.lineTo(-5, 1);
    ctx.lineTo(0, 1);
    ctx.lineTo(-2, 9);
    ctx.lineTo(5, -1);
    ctx.lineTo(0, -1);
    ctx.closePath();
    ctx.fill();
  } else if (kind === 'shield') {
    ctx.moveTo(0, -9);
    ctx.lineTo(8, -5);
    ctx.quadraticCurveTo(7, 6, 0, 10);
    ctx.quadraticCurveTo(-7, 6, -8, -5);
    ctx.closePath();
    ctx.stroke();
  } else if (kind === 'speed') {
    // Double chevron
    ctx.moveTo(-7, -7);
    ctx.lineTo(0, 0);
    ctx.lineTo(-7, 7);
    ctx.moveTo(1, -7);
    ctx.lineTo(8, 0);
    ctx.lineTo(1, 7);
    ctx.stroke();
  } else if (kind === 'scanner') {
    // Radar: rings and a sweep line
    ctx.lineWidth = 2;
    ctx.arc(0, 0, 9, 0, TAU);
    ctx.moveTo(4.5, 0);
    ctx.arc(0, 0, 4.5, 0, TAU);
    ctx.moveTo(0, 0);
    ctx.lineTo(6.4, -6.4);
    ctx.stroke();
  } else {
    // Repair cross
    ctx.lineWidth = 4;
    ctx.moveTo(0, -8);
    ctx.lineTo(0, 8);
    ctx.moveTo(-8, 0);
    ctx.lineTo(8, 0);
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
}

// Ammo crate: an olive box with shells standing in it, AP slim and pointed, HE squat and banded
export function drawAmmo(ctx: CanvasRenderingContext2D, kind: AmmoType, x: number, y: number, age: number): void {
  const color = AMMO_PICKUP[kind].color;
  glow(ctx, x, y, 40 * (1 + Math.sin(age * 5) * 0.08), `${color}55`);
  ctx.save();
  ctx.translate(x, y + 3);
  ctx.scale(1.25, 1.25);
  ctx.fillStyle = '#3B4524';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  roundRect(ctx, -16, -6, 32, 18, 3);
  ctx.fill();
  ctx.stroke();
  const n = kind === 'AP' ? 3 : 2;
  const w = kind === 'AP' ? 6 : 9;
  const gap = kind === 'AP' ? 9 : 12;
  for (let i = 0; i < n; i++) {
    const sx = (i - (n - 1) / 2) * gap;
    // Brass case
    ctx.fillStyle = '#C9A24A';
    ctx.fillRect(sx - w / 2, -6, w, 10);
    // Projectile
    ctx.fillStyle = kind === 'AP' ? '#D8DCCF' : '#6F7A4A';
    ctx.beginPath();
    ctx.moveTo(sx - w / 2, -6);
    if (kind === 'AP') {
      ctx.lineTo(sx - w / 2, -12);
      ctx.lineTo(sx, -18);
      ctx.lineTo(sx + w / 2, -12);
    } else {
      ctx.lineTo(sx - w / 2, -11);
      ctx.quadraticCurveTo(sx, -18, sx + w / 2, -11);
    }
    ctx.lineTo(sx + w / 2, -6);
    ctx.closePath();
    ctx.fill();
    if (kind === 'HE') {
      ctx.fillStyle = color;
      ctx.fillRect(sx - w / 2, -10, w, 2);
    }
  }
  // Stencilled label on the crate
  ctx.fillStyle = color;
  ctx.font = 'bold 9px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(kind, 0, 7);
  ctx.restore();
}
