import type { TankId, TankSpec, Team } from './config';
import { DEFAULT_PAINT, drawPattern, livery, paletteFor, type Livery, type Palette } from './paints';
import type { Face } from './combat';
import type { World } from './world';
import type { Pilot } from './pilot';
import { clamp, roundRect, wrapAngle, type Vec } from './util';

const ENEMY: Palette = {
  track: '#2A2620', tread: '#47423A', hull: '#8A6A48', edge: '#4E3A26', plate: '#9C7B56',
  grille: '#6E5236', turret: '#9C7B56', barrel: '#5E4730', hatch: '#7A5E40',
};
const WRECK: Palette = {
  track: '#1C1C18', tread: '#24231F', hull: '#33302A', edge: '#1C1C18', plate: '#3A3730',
  grille: '#26241F', turret: '#2E2B25', barrel: '#24221D', hatch: '#1C1C18',
};
const DEFAULT_LIVERY = livery(DEFAULT_PAINT, '');
const SEED: Record<TankId, number> = { hornet: 11, ridgeback: 23, lancer: 37, bulwark: 41, titan: 53 };

export class Tank {
  private static seq = 1;
  readonly id = Tank.seq++;
  hull: number;
  turret: number;
  speed = 0;
  hp: number;
  reloadLeft = 0;
  reloadTotal = 1;
  reloadRate = 1; // above 1 while Fast Reload is active
  // AP magazine (player tanks): rounds loaded, whether the full reload is running,
  // and the background top-up after the gun sits idle
  mag = 0;
  magReload = false;
  idle = 0;
  topUp = 0;
  speedMul = 1; // above 1 while Speed Boost is active
  turretMul = 1; // player tanks traverse faster than the Survival AI
  damageMul = 1; // match bots hit a little softer than people
  alive = true;
  diedAt = 0;
  diedWave = 0;
  fadeAt = 0; // when a wreck started fading out, 0 while it stays
  lastHit: { face: Face; t: number } | null = null;
  livery: Livery = DEFAULT_LIVERY; // player paint; enemies always wear sand
  pilot: Pilot | null = null; // the person or bot driving it (none for Survival AI)
  private trackDist = 0;
  private treadPhase = 0;

  constructor(public spec: TankSpec, public team: Team, public x: number, public y: number, angle: number) {
    this.hull = angle;
    this.turret = angle;
    this.hp = spec.hp;
  }

  get radius(): number {
    return this.spec.width * 0.55;
  }

  tick(dt: number): void {
    this.reloadLeft = Math.max(0, this.reloadLeft - dt * this.reloadRate);
  }

  // throttle and turn are -1..1
  drive(dt: number, throttle: number, turn: number, world: World): void {
    if (!this.alive) return;
    const s = this.spec;
    const top = s.speed * this.speedMul;
    const target = throttle >= 0 ? throttle * top : throttle * top * 0.55;
    const speedingUp = Math.abs(target) > Math.abs(this.speed) && Math.sign(target) === Math.sign(this.speed || target);
    const rate = (speedingUp ? s.accel : s.accel * 1.8) * this.speedMul * dt;
    this.speed += clamp(target - this.speed, -rate, rate);
    this.hull = wrapAngle(this.hull + turn * s.hullTurn * dt);

    const ox = this.x, oy = this.y;
    this.x += Math.cos(this.hull) * this.speed * dt;
    this.y += Math.sin(this.hull) * this.speed * dt;
    if (world.resolveCircle(this, this.radius)) this.speed *= 0.92;

    const moved = Math.hypot(this.x - ox, this.y - oy);
    this.treadPhase += moved * (this.speed < 0 ? -1 : 1) + Math.abs(turn) * dt * 30;
    this.trackDist += moved + Math.abs(turn) * dt * 20;
    if (this.trackDist > 9) {
      this.trackDist = 0;
      world.tracks(this.x, this.y, this.hull, this.spec.width * 0.4);
    }
  }

  // Put the tank where another phone says it is, leaving tracks as if it drove there
  moveTo(x: number, y: number, hull: number, speed: number, world: World): void {
    const moved = Math.hypot(x - this.x, y - this.y);
    this.x = x;
    this.y = y;
    this.hull = hull;
    this.speed = speed;
    if (moved > 60) return; // a jump (respawn or correction), not driving
    this.treadPhase += moved * (speed < 0 ? -1 : 1);
    this.trackDist += moved;
    if (this.trackDist > 9) {
      this.trackDist = 0;
      world.tracks(this.x, this.y, this.hull, this.spec.width * 0.4);
    }
  }

  aim(angle: number, dt: number): void {
    if (!this.alive) return;
    const step = this.spec.turretTurn * this.turretMul * dt;
    this.turret = wrapAngle(this.turret + clamp(wrapAngle(angle - this.turret), -step, step));
  }

  muzzle(): Vec {
    const len = this.spec.length * this.spec.barrel;
    return { x: this.x + Math.cos(this.turret) * len, y: this.y + Math.sin(this.turret) * len };
  }

  containsPoint(px: number, py: number, margin = 0): boolean {
    const dx = px - this.x, dy = py - this.y;
    const c = Math.cos(this.hull), s = Math.sin(this.hull);
    const lx = dx * c + dy * s;
    const ly = -dx * s + dy * c;
    return Math.abs(lx) <= this.spec.length / 2 + margin && Math.abs(ly) <= this.spec.width / 2 + margin;
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const wreck = !this.alive;
    const p = wreck ? WRECK : this.team === 'enemy' ? ENEMY : paletteFor(this.livery.base);
    const lv = wreck || this.team === 'enemy' ? null : this.livery;
    const L = this.spec.length, W = this.spec.width;
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.save();
    ctx.rotate(this.hull);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    roundRect(ctx, -L / 2 + 4, -W / 2 + 5, L, W, 6);
    ctx.fill();
    this.drawTracks(ctx, p, L, W);
    this.drawHull(ctx, p, lv, L, W, wreck);
    ctx.restore();
    ctx.rotate(this.turret);
    this.drawTurret(ctx, p, lv, L, W, wreck);
    ctx.restore();
  }

  // ---- Model parts. Hull space: +x is the front, y runs across the tank. ----

  private drawTracks(ctx: CanvasRenderingContext2D, p: Palette, L: number, W: number): void {
    const id = this.spec.id, tw = W * (id === 'titan' ? 0.24 : 0.22);
    ctx.fillStyle = p.track;
    roundRect(ctx, -L / 2, -W / 2, L, tw, 3);
    ctx.fill();
    roundRect(ctx, -L / 2, W / 2 - tw, L, tw, 3);
    ctx.fill();
    ctx.strokeStyle = p.tread;
    ctx.lineWidth = tw * 0.7;
    ctx.setLineDash(id === 'titan' || id === 'bulwark' ? [4, 4] : [3, 4]);
    ctx.lineDashOffset = -this.treadPhase;
    ctx.beginPath();
    ctx.moveTo(-L / 2 + 2, -W / 2 + tw / 2);
    ctx.lineTo(L / 2 - 2, -W / 2 + tw / 2);
    ctx.moveTo(-L / 2 + 2, W / 2 - tw / 2);
    ctx.lineTo(L / 2 - 2, W / 2 - tw / 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // Side skirts on the bigger tanks: armour plates hung over the tracks
    const skirt = id === 'lancer' ? 0.55 : id === 'bulwark' ? 0.75 : id === 'titan' ? 0.8 : 0;
    if (!skirt) return;
    const segs = id === 'lancer' ? 3 : id === 'bulwark' ? 5 : 6;
    const len = L * skirt, sx = -len / 2 - L * 0.04, seg = len / segs, sw = tw * 0.62;
    for (const side of [-1, 1]) {
      const y = side < 0 ? -W / 2 - 1 : W / 2 - sw + 1;
      for (let i = 0; i < segs; i++) {
        ctx.fillStyle = i % 2 ? p.plate : p.hull;
        ctx.fillRect(sx + i * seg, y, seg - 1, sw);
      }
      ctx.strokeStyle = p.edge;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(sx, y, len - 1, sw);
    }
  }

  private hullPath(ctx: CanvasRenderingContext2D, L: number, W: number): { x: number; y: number; w: number; h: number } {
    const id = this.spec.id;
    const tw = W * (id === 'titan' ? 0.24 : 0.22);
    const x0 = -L / 2 + 6, x1 = L / 2 - 6, hw = W / 2 - tw * 0.7;
    ctx.beginPath();
    if (id === 'ridgeback') {
      ctx.roundRect(x0, -hw, x1 - x0, hw * 2, 5);
    } else {
      // Sloped glacis: light tanks get a sharp wedge, heavies a short chamfer
      const nose = id === 'hornet' ? 0.5 : id === 'lancer' ? 0.62 : 0.78;
      const cut = id === 'hornet' ? 12 : id === 'lancer' ? 14 : 8;
      ctx.moveTo(x0 + 3, -hw);
      ctx.lineTo(x1 - cut, -hw);
      ctx.lineTo(x1 + 2, -hw * nose);
      ctx.lineTo(x1 + 2, hw * nose);
      ctx.lineTo(x1 - cut, hw);
      ctx.lineTo(x0 + 3, hw);
      ctx.lineTo(x0, hw - 3);
      ctx.lineTo(x0, -hw + 3);
      ctx.closePath();
    }
    return { x: x0, y: -hw, w: x1 - x0 + 2, h: hw * 2 };
  }

  private drawHull(ctx: CanvasRenderingContext2D, p: Palette, lv: Livery | null, L: number, W: number, wreck: boolean): void {
    const id = this.spec.id;
    const box = this.hullPath(ctx, L, W);
    ctx.fillStyle = p.hull;
    ctx.fill();
    if (lv) {
      ctx.save();
      ctx.clip();
      drawPattern(ctx, lv, box.x, box.y, box.w, box.h, SEED[id]);
      ctx.restore();
      this.hullPath(ctx, L, W);
    }
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 2;
    ctx.stroke();

    const hw = box.h / 2, front = box.x + box.w, rear = box.x;
    // Glacis plate line
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(front - L * 0.16, -hw + 2);
    ctx.lineTo(front - L * 0.16, hw - 2);
    ctx.stroke();

    // Engine deck grilles at the rear
    const grilles = id === 'titan' ? 2 : 1;
    const gw = L * (id === 'hornet' ? 0.12 : 0.13), gh = hw * (id === 'titan' ? 0.38 : 0.7);
    for (let k = 0; k < grilles; k++) {
      const gy = grilles === 1 ? -gh / 2 : k === 0 ? -hw * 0.82 : hw * 0.82 - gh;
      ctx.fillStyle = p.grille;
      ctx.fillRect(rear + 4, gy, gw, gh);
      ctx.strokeStyle = p.edge;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 1; i < 4; i++) {
        ctx.moveTo(rear + 4 + 2, gy + (gh * i) / 4);
        ctx.lineTo(rear + 4 + gw - 2, gy + (gh * i) / 4);
      }
      ctx.stroke();
    }

    // Exhausts
    ctx.fillStyle = wreck ? '#141410' : '#2B2B26';
    const ex = id === 'hornet' ? [0.35] : id === 'titan' ? [-0.6, -0.2, 0.2, 0.6] : [-0.45, 0.45];
    for (const e of ex) ctx.fillRect(rear - 3, e * hw - 2.5, 5, 5);

    // Headlights
    if (!wreck) {
      ctx.fillStyle = '#E8E2B8';
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(front - 5, s * hw * 0.7, id === 'hornet' ? 1.8 : 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Front plate and stowage, per model
    ctx.fillStyle = p.plate;
    if (id === 'ridgeback' || id === 'hornet') {
      roundRect(ctx, front - 14, -hw * 0.75, 8, hw * 1.5, 2);
      ctx.fill();
    }
    if (id === 'ridgeback') this.box(ctx, p, rear + L * 0.2, hw * 0.45, L * 0.16, hw * 0.45);
    if (id === 'lancer') {
      // Rolled camo net across the rear deck
      ctx.fillStyle = p.grille;
      roundRect(ctx, rear + L * 0.17, -hw * 0.85, 7, hw * 1.7, 3);
      ctx.fill();
      ctx.strokeStyle = p.edge;
      ctx.setLineDash([2, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (id === 'bulwark' || id === 'titan') {
      // Spare track links bolted to the glacis
      ctx.fillStyle = p.track;
      const n = id === 'titan' ? 6 : 5;
      for (let i = 0; i < n; i++) {
        const y = -hw * 0.75 + (i * hw * 1.5) / (n - 1);
        ctx.fillRect(front - 12, y - 2.5, 6, 5);
      }
      // Stowage boxes on both flanks and a tow cable
      for (const s of [-1, 1]) this.box(ctx, p, rear + L * 0.22, s < 0 ? -hw + 2 : hw - 2 - hw * 0.28, L * 0.18, hw * 0.28);
      ctx.strokeStyle = wreck ? '#141410' : '#2E2E28';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(rear + L * 0.45, -hw + 3);
      ctx.quadraticCurveTo(rear + L * 0.6, -hw + 7, front - L * 0.2, -hw + 3);
      ctx.stroke();
    }
    if (id === 'titan') {
      // Reactive armour bricks across the front
      this.bricks(ctx, p, front - L * 0.3, -hw * 0.9, 2, 6, L * 0.06, (hw * 1.8) / 6);
    }
  }

  private drawTurret(ctx: CanvasRenderingContext2D, p: Palette, lv: Livery | null, L: number, W: number, wreck: boolean): void {
    const id = this.spec.id;
    const tr = W * (id === 'hornet' ? 0.27 : id === 'titan' ? 0.33 : 0.3);
    const bl = L * this.spec.barrel;
    const bw = W * (id === 'hornet' ? 0.1 : id === 'lancer' ? 0.11 : id === 'titan' ? 0.15 : id === 'bulwark' ? 0.14 : 0.13);

    // Gun barrel, with a fume extractor and muzzle brake on the bigger guns
    ctx.fillStyle = p.barrel;
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 1.5;
    ctx.fillRect(tr * 0.6, -bw / 2, bl - tr * 0.6, bw);
    ctx.strokeRect(tr * 0.6, -bw / 2, bl - tr * 0.6, bw);
    if (id === 'lancer' || id === 'titan' || id === 'bulwark') {
      const fx = tr + (bl - tr) * 0.45, fw = bl * 0.14;
      roundRect(ctx, fx, -bw * 0.8, fw, bw * 1.6, bw * 0.6);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = p.edge;
    if (id === 'hornet') ctx.fillRect(bl - 4, -bw * 0.65, 5, bw * 1.3);
    else if (id === 'ridgeback') ctx.fillRect(bl - 8, -W * 0.095, 9, W * 0.19);
    else {
      // Double-baffle brake
      const mw = id === 'lancer' ? 12 : 14, mh = bw * 1.9;
      ctx.fillRect(bl - mw, -mh / 2, mw * 0.42, mh);
      ctx.fillRect(bl - mw * 0.42, -mh / 2, mw * 0.42 + 1, mh);
    }

    // Turret shell
    const box = this.turretPath(ctx, tr);
    ctx.fillStyle = p.turret;
    ctx.fill();
    if (lv) {
      ctx.save();
      ctx.clip();
      drawPattern(ctx, lv, box.x, box.y, box.w, box.h, SEED[id] + 7);
      ctx.restore();
      this.turretPath(ctx, tr);
    }
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Gun mantlet on the heavier tanks
    if (id !== 'hornet') {
      ctx.fillStyle = p.barrel;
      const mx = id === 'ridgeback' ? tr * 0.72 : tr * 0.78;
      roundRect(ctx, mx, -bw * 1.1, tr * 0.32, bw * 2.2, 2);
      ctx.fill();
      ctx.strokeStyle = p.edge;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (id === 'titan') {
      for (const s of [-1, 1]) this.bricks(ctx, p, tr * 0.15, s < 0 ? -tr * 0.95 : tr * 0.55, 3, 1, tr * 0.22, tr * 0.38);
    }

    // Hatches, cupola and machine gun
    ctx.fillStyle = p.hatch;
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 1.2;
    const cup = (x: number, y: number, r: number) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };
    if (id === 'bulwark' || id === 'titan') {
      cup(-tr * 0.35, -tr * 0.38, tr * 0.28);
      ctx.strokeStyle = wreck ? '#141410' : '#262620';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-tr * 0.2, -tr * 0.38);
      ctx.lineTo(tr * 0.25, -tr * 0.45);
      ctx.stroke();
      ctx.strokeStyle = p.edge;
      ctx.lineWidth = 1.2;
      if (id === 'titan') cup(-tr * 0.35, tr * 0.4, tr * 0.22);
    } else {
      cup(-tr * 0.3, -tr * 0.3, tr * 0.27);
    }

    // Radio antennas trailing behind
    if (!wreck && id !== 'hornet') {
      ctx.strokeStyle = 'rgba(20,20,16,0.75)';
      ctx.lineWidth = 1;
      const ants = id === 'titan' ? [-0.55, 0.55] : [0.55];
      for (const a of ants) {
        ctx.beginPath();
        ctx.moveTo(-tr * 0.75, a * tr);
        ctx.lineTo(-tr * 0.75 - L * 0.32, a * tr * 1.1);
        ctx.stroke();
        ctx.fillStyle = '#1C1C18';
        ctx.fillRect(-tr * 0.75 - 2, a * tr - 2, 4, 4);
      }
    } else if (!wreck) {
      ctx.strokeStyle = 'rgba(20,20,16,0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-tr * 0.6, tr * 0.5);
      ctx.lineTo(-tr * 0.6 - L * 0.28, tr * 0.6);
      ctx.stroke();
    }
  }

  private turretPath(ctx: CanvasRenderingContext2D, tr: number): { x: number; y: number; w: number; h: number } {
    const id = this.spec.id;
    ctx.beginPath();
    if (id === 'hornet' || id === 'ridgeback') {
      ctx.arc(0, 0, tr, 0, Math.PI * 2);
      return { x: -tr, y: -tr, w: tr * 2, h: tr * 2 };
    }
    if (id === 'lancer') {
      // Low, wide and set back
      ctx.ellipse(-tr * 0.15, 0, tr * 1.15, tr * 0.88, 0, 0, Math.PI * 2);
      return { x: -tr * 1.3, y: -tr * 0.9, w: tr * 2.3, h: tr * 1.8 };
    }
    // Angular heavy turret; the Titan's carries a long rear bustle
    const back = id === 'titan' ? -tr * 1.45 : -tr * 1.1;
    ctx.moveTo(tr * 0.95, -tr * 0.55);
    ctx.lineTo(tr * 0.35, -tr);
    ctx.lineTo(-tr * 0.7, -tr);
    ctx.lineTo(back, -tr * 0.7);
    ctx.lineTo(back, tr * 0.7);
    ctx.lineTo(-tr * 0.7, tr);
    ctx.lineTo(tr * 0.35, tr);
    ctx.lineTo(tr * 0.95, tr * 0.55);
    ctx.closePath();
    return { x: back, y: -tr, w: tr * 0.95 - back, h: tr * 2 };
  }

  private box(ctx: CanvasRenderingContext2D, p: Palette, x: number, y: number, w: number, h: number): void {
    ctx.fillStyle = p.grille;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w / 2, y + h);
    ctx.stroke();
  }

  private bricks(ctx: CanvasRenderingContext2D, p: Palette, x: number, y: number, cols: number, rows: number, w: number, h: number): void {
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 ? p.plate : p.hatch;
        ctx.fillRect(x + c * w, y + r * h, w - 1, h - 1);
        ctx.strokeRect(x + c * w, y + r * h, w - 1, h - 1);
      }
    }
  }
}
