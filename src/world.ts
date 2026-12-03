import { CELL, GRID_H, GRID_W, WORLD_H, WORLD_W } from './config';
import { MAPS, type Biome } from './maps';
import { clamp, mulberry32, type Vec } from './util';

export type BlockKind = 'wall' | 'building';

export interface Block {
  gx: number;
  gy: number;
  kind: BlockKind;
  hp: number;
  maxHp: number;
}

export interface Tree {
  x: number;
  y: number;
  r: number;
  hp: number;
  alive: boolean;
}

export interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BLOCK_HP: Record<BlockKind, number> = { wall: 100, building: 220 };

// A track or crater mark, kept so old ones can be wiped and the rest repainted
interface Decal {
  kind: 'track' | 'crater' | 'scorch';
  x: number;
  y: number;
  a: number; // angle, or crater size
  hw: number; // track half width, or scorch length
  w?: number; // scorch width
  wave: number;
}

// A wall block (grid cell) or tree (index) and its health after a hit
export type WorldChange = ['b', number, number, number] | ['t', number, number];

export class World {
  grid: (Block | null)[] = [];
  trees: Tree[] = [];
  // Trees bucketed by every grid cell they overlap, for fast lookups
  private treeCells: Tree[][] = [];
  readonly ground: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  // Rubble and stumps, which outlast cleared battle scars. Clearing scars repaints the
  // ground from its seed and these, instead of keeping a second full-size copy in memory.
  private seed = 0;
  private lasting: ([kind: 'r', gx: number, gy: number] | [kind: 's', tree: number])[] = [];
  private decals: Decal[] = [];
  // Only Survival clears old scars; elsewhere they're painted and forgotten
  keepDecals = false;
  decalWave = 0; // tags new tracks and craters
  biome: Biome = MAPS[0];
  // Bumped whenever blocks or trees change, so the minimap can re-cache
  version = 0;
  // Damage to walls and trees since the last drain, so a host can tell other phones
  changes: WorldChange[] = [];
  track = false;

  constructor() {
    this.ground = document.createElement('canvas');
    this.ground.width = WORLD_W;
    this.ground.height = WORLD_H;
    this.g = this.ground.getContext('2d')!;
  }

  generate(seed: number, spawn: Vec, clearR: number, biome: Biome = MAPS[0]): void {
    this.biome = biome;
    this.seed = seed;
    this.lasting = [];
    const n = biome.counts;
    const rnd = mulberry32(seed);
    const r = (lo: number, hi: number) => lo + rnd() * (hi - lo);
    const ri = (lo: number, hi: number) => Math.floor(r(lo, hi + 1));
    const clearOf = (x: number, y: number, pad: number) => Math.hypot(x - spawn.x, y - spawn.y) > clearR + pad;

    this.grid = new Array(GRID_W * GRID_H).fill(null);
    this.trees = [];
    this.treeCells = Array.from({ length: GRID_W * GRID_H }, () => []);
    this.version++;
    this.decals = [];
    this.decalWave = 0;
    this.paintGround(rnd);

    for (let i = 0; i < n.buildings; i++) {
      const bw = ri(3, 5);
      const bh = ri(2, 4);
      const gx = ri(2, GRID_W - bw - 3);
      const gy = ri(2, GRID_H - bh - 3);
      if (!this.areaFree(gx - 1, gy - 1, bw + 2, bh + 2)) continue;
      if (!clearOf((gx + bw / 2) * CELL, (gy + bh / 2) * CELL, 140)) continue;
      if (this.rectOnRoad(gx, gy, bw, bh)) continue;
      const broken = rnd() < 0.6;
      for (let y = 0; y < bh; y++) {
        for (let x = 0; x < bw; x++) {
          if (broken && x === bw - 1 && y === bh - 1) this.paintRubble(gx + x, gy + y);
          else this.place(gx + x, gy + y, 'building');
        }
      }
    }

    for (let i = 0; i < n.walls; i++) {
      const horiz = rnd() < 0.5;
      const len = ri(3, 9);
      const gx = ri(1, GRID_W - (horiz ? len : 1) - 2);
      const gy = ri(1, GRID_H - (horiz ? 1 : len) - 2);
      for (let k = 0; k < len; k++) {
        const x = gx + (horiz ? k : 0);
        const y = gy + (horiz ? 0 : k);
        const roadside = this.onRoad((x + 0.5) * CELL, (y + 0.5) * CELL, 22);
        if (rnd() < 0.15) {
          if (!roadside) this.paintRubble(x, y);
          continue;
        }
        if (this.grid[y * GRID_W + x] || roadside || !clearOf((x + 0.5) * CELL, (y + 0.5) * CELL, 40)) continue;
        this.place(x, y, 'wall');
      }
    }
    this.dropLoneBlocks();

    for (let c = 0; c < n.groves; c++) {
      const cx = r(60, WORLD_W - 60);
      const cy = r(60, WORLD_H - 60);
      const n = ri(2, 6);
      for (let k = 0; k < n; k++) {
        const t: Tree = { x: cx + r(-70, 70), y: cy + r(-70, 70), r: r(18, 32), hp: 60, alive: true };
        if (t.x < t.r || t.y < t.r || t.x > WORLD_W - t.r || t.y > WORLD_H - t.r) continue;
        if (!clearOf(t.x, t.y, t.r + 20) || this.circleHitsBlock(t.x, t.y, t.r + 6)) continue;
        if (this.onRoad(t.x, t.y, t.r + 6)) continue;
        // Trees either clump into one blob or leave a gap a tank fits through
        if (this.trees.some((o) => this.snagGap(o, t))) continue;
        this.addTree(t);
      }
    }
  }

  // Road centre lines, sampled densely, so nothing gets built on a road
  private roadPts: Vec[] = [];

  onRoad(x: number, y: number, pad: number): boolean {
    const reach = 40 + pad;
    for (const p of this.roadPts) if (Math.abs(p.x - x) < reach && Math.hypot(p.x - x, p.y - y) < reach) return true;
    return false;
  }

  private rectOnRoad(gx: number, gy: number, w: number, h: number): boolean {
    for (let y = gy; y < gy + h; y++) for (let x = gx; x < gx + w; x++) if (this.onRoad((x + 0.5) * CELL, (y + 0.5) * CELL, 30)) return true;
    return false;
  }

  // A gap between two trees that's too narrow for a tank but not closed: tanks snag on these
  private snagGap(a: Tree, b: Tree): boolean {
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    return d >= Math.max(a.r, b.r) && d < a.r + b.r + 70;
  }

  // Single wall blocks with nothing beside them are just obstacles to bump into
  private dropLoneBlocks(): void {
    const at = (x: number, y: number) => x >= 0 && y >= 0 && x < GRID_W && y < GRID_H && !!this.grid[y * GRID_W + x];
    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const b = this.grid[gy * GRID_W + gx];
        if (!b || b.kind !== 'wall') continue;
        if (!at(gx - 1, gy) && !at(gx + 1, gy) && !at(gx, gy - 1) && !at(gx, gy + 1)) this.grid[gy * GRID_W + gx] = null;
      }
    }
  }

  private place(gx: number, gy: number, kind: BlockKind): void {
    this.grid[gy * GRID_W + gx] = { gx, gy, kind, hp: BLOCK_HP[kind], maxHp: BLOCK_HP[kind] };
  }

  private areaFree(gx: number, gy: number, w: number, h: number): boolean {
    for (let y = gy; y < gy + h; y++) {
      for (let x = gx; x < gx + w; x++) {
        if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H || this.grid[y * GRID_W + x]) return false;
      }
    }
    return true;
  }

  private addTree(t: Tree): void {
    this.trees.push(t);
    const x0 = Math.max(0, Math.floor((t.x - t.r) / CELL));
    const x1 = Math.min(GRID_W - 1, Math.floor((t.x + t.r) / CELL));
    const y0 = Math.max(0, Math.floor((t.y - t.r) / CELL));
    const y1 = Math.min(GRID_H - 1, Math.floor((t.y + t.r) / CELL));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.treeCells[y * GRID_W + x].push(t);
  }

  // ---- Queries ----

  blockAt(x: number, y: number): Block | null {
    if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return null;
    return this.grid[Math.floor(y / CELL) * GRID_W + Math.floor(x / CELL)];
  }

  treeAt(x: number, y: number, shrink = 1): Tree | null {
    if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return null;
    for (const t of this.treeCells[Math.floor(y / CELL) * GRID_W + Math.floor(x / CELL)]) {
      if (t.alive && Math.hypot(x - t.x, y - t.y) < t.r * shrink) return t;
    }
    return null;
  }

  solidAt(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= WORLD_W || y >= WORLD_H) return true;
    return !!this.blockAt(x, y) || !!this.treeAt(x, y);
  }

  circleHitsBlock(x: number, y: number, rad: number): boolean {
    const x0 = Math.floor((x - rad) / CELL), x1 = Math.floor((x + rad) / CELL);
    const y0 = Math.floor((y - rad) / CELL), y1 = Math.floor((y + rad) / CELL);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H || !this.grid[gy * GRID_W + gx]) continue;
        const cx = clamp(x, gx * CELL, gx * CELL + CELL);
        const cy = clamp(y, gy * CELL, gy * CELL + CELL);
        if (Math.hypot(x - cx, y - cy) < rad) return true;
      }
    }
    return false;
  }

  circleFree(x: number, y: number, rad: number): boolean {
    if (x < rad || y < rad || x > WORLD_W - rad || y > WORLD_H - rad) return false;
    if (this.circleHitsBlock(x, y, rad)) return false;
    return !this.trees.some((t) => t.alive && Math.hypot(t.x - x, t.y - y) < t.r + rad);
  }

  // Walls, buildings and trees block sight
  lineOfSight(ax: number, ay: number, bx: number, by: number): boolean {
    const d = Math.hypot(bx - ax, by - ay);
    const steps = Math.ceil(d / 14);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      if (this.blockAt(x, y) || this.treeAt(x, y, 0.8)) return false;
    }
    return true;
  }

  // Pushes a circle out of walls, trees and the map edge. Returns true on contact.
  resolveCircle(p: Vec, rad: number): boolean {
    let hit = false;
    const nx = clamp(p.x, rad, WORLD_W - rad);
    const ny = clamp(p.y, rad, WORLD_H - rad);
    if (nx !== p.x || ny !== p.y) hit = true;
    p.x = nx;
    p.y = ny;

    const x0 = Math.floor((p.x - rad) / CELL), x1 = Math.floor((p.x + rad) / CELL);
    const y0 = Math.floor((p.y - rad) / CELL), y1 = Math.floor((p.y + rad) / CELL);
    const nearTrees = new Set<Tree>();
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H) continue;
        for (const t of this.treeCells[gy * GRID_W + gx]) nearTrees.add(t);
        if (!this.grid[gy * GRID_W + gx]) continue;
        const cx = clamp(p.x, gx * CELL, gx * CELL + CELL);
        const cy = clamp(p.y, gy * CELL, gy * CELL + CELL);
        const dx = p.x - cx, dy = p.y - cy;
        const d = Math.hypot(dx, dy);
        if (d >= rad) continue;
        hit = true;
        if (d > 0.001) {
          p.x += (dx / d) * (rad - d);
          p.y += (dy / d) * (rad - d);
        } else {
          p.y = dy >= 0 ? gy * CELL + CELL + rad : gy * CELL - rad;
        }
      }
    }
    for (const t of nearTrees) {
      if (!t.alive) continue;
      const dx = p.x - t.x, dy = p.y - t.y;
      const d = Math.hypot(dx, dy);
      // Tanks brush past the outer leaves; only the trunk area stops them
      const min = rad + t.r * 0.6;
      if (d < min && d > 0.001) {
        p.x += (dx / d) * (min - d);
        p.y += (dy / d) * (min - d);
        hit = true;
      }
    }
    return hit;
  }

  // ---- Damage ----

  damageBlock(b: Block, dmg: number): boolean {
    b.hp -= dmg;
    if (this.track) this.changes.push(['b', b.gx, b.gy, Math.round(b.hp)]);
    if (b.hp > 0) return false;
    this.grid[b.gy * GRID_W + b.gx] = null;
    this.paintRubble(b.gx, b.gy);
    this.version++;
    return true;
  }

  damageTree(t: Tree, dmg: number): boolean {
    t.hp -= dmg;
    if (this.track && t.alive) this.changes.push(['t', this.trees.indexOf(t), Math.round(t.hp)]);
    if (t.hp > 0 || !t.alive) return false;
    t.alive = false;
    this.paintStump(t);
    this.lasting.push(['s', this.trees.indexOf(t)]);
    this.version++;
    return true;
  }

  // Apply damage another phone reported, so this map matches the host's
  syncBlock(gx: number, gy: number, hp: number): void {
    const b = this.grid[gy * GRID_W + gx];
    if (b && hp < b.hp) this.damageBlock(b, b.hp - hp);
  }

  syncTree(i: number, hp: number): void {
    const t = this.trees[i];
    if (t && t.alive && hp < t.hp) this.damageTree(t, t.hp - hp);
  }

  // Returns how many blocks were destroyed
  damageArea(x: number, y: number, rad: number, dmg: number): number {
    let broken = 0;
    const reach = rad + CELL / 2;
    const x0 = Math.floor((x - reach) / CELL), x1 = Math.floor((x + reach) / CELL);
    const y0 = Math.floor((y - reach) / CELL), y1 = Math.floor((y + reach) / CELL);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H) continue;
        const b = this.grid[gy * GRID_W + gx];
        if (!b) continue;
        const d = Math.hypot((gx + 0.5) * CELL - x, (gy + 0.5) * CELL - y);
        if (d < reach && this.damageBlock(b, dmg * (1 - (0.5 * d) / reach))) broken++;
      }
    }
    for (const t of this.trees) {
      if (t.alive && Math.hypot(t.x - x, t.y - y) < rad + t.r) this.damageTree(t, dmg);
    }
    return broken;
  }

  // ---- Ground decals (painted once into the ground canvas) ----

  private paintGround(rnd: () => number): void {
    const g = this.g, bi = this.biome;
    this.roadPts = [];
    g.globalAlpha = 1;
    g.fillStyle = bi.ground;
    g.fillRect(0, 0, WORLD_W, WORLD_H);

    const patches = bi.patches;
    g.globalAlpha = 0.35;
    for (let i = 0; i < 260; i++) {
      g.fillStyle = patches[Math.floor(rnd() * patches.length)];
      g.beginPath();
      g.ellipse(rnd() * WORLD_W, rnd() * WORLD_H, 60 + rnd() * 180, 40 + rnd() * 120, rnd() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 0.16;
    for (let i = 0; i < 10000; i++) {
      g.fillStyle = rnd() < 0.5 ? bi.specks[0] : bi.specks[1];
      g.fillRect(rnd() * WORLD_W, rnd() * WORLD_H, 2, 2);
    }
    g.globalAlpha = 1;

    const road = (pts: Vec[]) => {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const path = () => {
        g.beginPath();
        g.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) / 2;
          const my = (pts[i].y + pts[i + 1].y) / 2;
          g.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        const last = pts[pts.length - 1];
        g.lineTo(last.x, last.y);
      };
      // Remember where the road runs, following the same curves
      let from = pts[0];
      for (let i = 1; i < pts.length - 1; i++) {
        const to = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
        for (let k = 0; k <= 20; k++) {
          const u = k / 20, v = 1 - u;
          this.roadPts.push({ x: v * v * from.x + 2 * v * u * pts[i].x + u * u * to.x, y: v * v * from.y + 2 * v * u * pts[i].y + u * u * to.y });
        }
        from = to;
      }
      path();
      g.strokeStyle = bi.road.edge;
      g.lineWidth = 80;
      g.stroke();
      path();
      g.strokeStyle = bi.road.fill;
      g.lineWidth = 66;
      g.stroke();
      path();
      g.strokeStyle = bi.road.dash;
      g.lineWidth = 3;
      g.setLineDash([18, 12]);
      g.stroke();
      g.setLineDash([]);
    };
    const across: Vec[] = [];
    let y = 300 + rnd() * (WORLD_H - 600);
    for (let x = -100; x <= WORLD_W + 400; x += 400) {
      across.push({ x, y });
      y = clamp(y + (rnd() - 0.5) * 260, 150, WORLD_H - 150);
    }
    road(across);
    const down: Vec[] = [];
    let x = 400 + rnd() * (WORLD_W - 800);
    for (let yy = -100; yy <= WORLD_H + 400; yy += 400) {
      down.push({ x, y: yy });
      x = clamp(x + (rnd() - 0.5) * 300, 150, WORLD_W - 150);
    }
    road(down);
  }

  // Seeded by cell so the ground and base layers get the same pile
  private paintRubble(gx: number, gy: number, g = this.g, remember = true): void {
    if (remember) this.lasting.push(['r', gx, gy]);
    const rand = mulberry32(gx * 7919 + gy * 104729);
    const cx = gx * CELL + CELL / 2, cy = gy * CELL + CELL / 2;
    const sc = g.createRadialGradient(cx, cy, 0, cx, cy, CELL * 0.8);
    sc.addColorStop(0, 'rgba(20,18,12,0.4)');
    sc.addColorStop(1, 'rgba(20,18,12,0)');
    g.fillStyle = sc;
    g.fillRect(cx - CELL, cy - CELL, CELL * 2, CELL * 2);
    const colors = this.biome.rubble;
    for (let i = 0; i < 8; i++) {
      g.save();
      g.translate(cx + (rand() - 0.5) * CELL, cy + (rand() - 0.5) * CELL);
      g.rotate(rand() * Math.PI);
      g.fillStyle = colors[i % 3];
      const s = 4 + rand() * 8;
      g.fillRect(-s / 2, -s / 3, s, s * 0.66);
      g.restore();
    }
  }

  private paintStump(t: Tree, g = this.g): void {
    const rand = mulberry32(Math.round(t.x) * 7919 + Math.round(t.y));
    g.fillStyle = this.biome.stump.scatter;
    for (let i = 0; i < 10; i++) {
      g.beginPath();
      g.arc(t.x + (rand() - 0.5) * t.r * 2, t.y + (rand() - 0.5) * t.r * 2, 3 + rand() * 4, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = this.biome.stump.core;
    g.beginPath();
    g.arc(t.x, t.y, t.r * 0.3, 0, Math.PI * 2);
    g.fill();
  }

  crater(x: number, y: number, size: number): void {
    if (this.keepDecals) this.decals.push({ kind: 'crater', x, y, a: size, hw: 0, wave: this.decalWave });
    this.paintCrater(x, y, size);
  }

  tracks(x: number, y: number, angle: number, halfWidth: number): void {
    if (this.keepDecals) this.decals.push({ kind: 'track', x, y, a: angle, hw: halfWidth, wave: this.decalWave });
    this.g.fillStyle = this.biome.track;
    this.paintTrack(x, y, angle, halfWidth);
  }

  // Wipes tracks and craters made before the given wave, keeping newer ones
  clearDecals(beforeWave: number): void {
    const keep = this.decals.filter((d) => d.wave >= beforeWave);
    if (keep.length === this.decals.length) return;
    this.decals = keep;
    // Same seed, same ground; then the rubble and stumps on top
    this.paintGround(mulberry32(this.seed));
    for (const m of this.lasting) {
      if (m[0] === 'r') this.paintRubble(m[1], m[2], this.g, false);
      else if (this.trees[m[1]]) this.paintStump(this.trees[m[1]]);
    }
    for (const d of keep) {
      if (d.kind === 'crater') this.paintCrater(d.x, d.y, d.a);
      else if (d.kind === 'scorch') this.paintScorch(d.x, d.y, d.a, d.hw, d.w ?? 0);
      else {
        this.g.fillStyle = this.biome.track;
        this.paintTrack(d.x, d.y, d.a, d.hw);
      }
    }
  }

  // The burnt outline a wreck leaves behind
  scorch(x: number, y: number, angle: number, length: number, width: number): void {
    if (this.keepDecals) this.decals.push({ kind: 'scorch', x, y, a: angle, hw: length, w: width, wave: this.decalWave });
    this.paintScorch(x, y, angle, length, width);
  }

  private paintScorch(x: number, y: number, angle: number, L: number, W: number): void {
    const g = this.g;
    const r = Math.max(L, W) * 0.75;
    const burn = g.createRadialGradient(x, y, 0, x, y, r);
    burn.addColorStop(0, 'rgba(14,12,9,0.5)');
    burn.addColorStop(0.6, 'rgba(14,12,9,0.28)');
    burn.addColorStop(1, 'rgba(14,12,9,0)');
    g.fillStyle = burn;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    const c = Math.cos(angle), s = Math.sin(angle);
    g.setTransform(c, s, -s, c, x, y);
    g.fillStyle = 'rgba(10,9,7,0.42)';
    g.beginPath();
    g.roundRect(-L / 2, -W / 2, L, W, 6);
    g.fill();
    // Track imprints along both sides
    g.fillStyle = 'rgba(10,9,7,0.35)';
    for (let i = -L / 2 + 2; i < L / 2 - 4; i += 7) {
      g.fillRect(i, -W / 2, 4, W * 0.2);
      g.fillRect(i, W / 2 - W * 0.2, 4, W * 0.2);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  private paintCrater(x: number, y: number, size: number): void {
    const g = this.g;
    const grad = g.createRadialGradient(x, y, 0, x, y, size / 2);
    grad.addColorStop(0, this.biome.crater.inner);
    grad.addColorStop(0.55, this.biome.crater.mid);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, size / 2, 0, Math.PI * 2);
    g.fill();
  }

  private paintTrack(x: number, y: number, angle: number, halfWidth: number): void {
    const g = this.g;
    const c = Math.cos(angle), s = Math.sin(angle);
    for (const side of [-1, 1]) {
      g.setTransform(c, s, -s, c, x - s * halfWidth * side, y + c * halfWidth * side);
      g.fillRect(-3, -6, 6, 12);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  // ---- Rendering ----

  drawGround(ctx: CanvasRenderingContext2D, v: View): void {
    const sx = clamp(Math.floor(v.x), 0, WORLD_W), sy = clamp(Math.floor(v.y), 0, WORLD_H);
    const sw = clamp(Math.ceil(v.w) + 2, 0, WORLD_W - sx), sh = clamp(Math.ceil(v.h) + 2, 0, WORLD_H - sy);
    if (sw > 0 && sh > 0) ctx.drawImage(this.ground, sx, sy, sw, sh, sx, sy, sw, sh);
  }

  private cellRange(v: View) {
    return {
      x0: Math.max(0, Math.floor(v.x / CELL)),
      x1: Math.min(GRID_W - 1, Math.floor((v.x + v.w) / CELL)),
      y0: Math.max(0, Math.floor(v.y / CELL)),
      y1: Math.min(GRID_H - 1, Math.floor((v.y + v.h) / CELL)),
    };
  }

  drawBlocks(ctx: CanvasRenderingContext2D, v: View): void {
    const { x0, x1, y0, y1 } = this.cellRange(v);
    const wall = this.biome.wall, bld = this.biome.building;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        if (this.grid[gy * GRID_W + gx]) ctx.fillRect(gx * CELL + 5, gy * CELL + 6, CELL, CELL);
      }
    }
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const b = this.grid[gy * GRID_W + gx];
        if (!b) continue;
        const x = gx * CELL, y = gy * CELL;
        const hurt = b.hp < b.maxHp * 0.5;
        if (b.kind === 'wall') {
          ctx.fillStyle = hurt ? wall.hurt : wall.fill;
          ctx.fillRect(x + 1, y + 1, CELL - 2, CELL - 2);
          ctx.strokeStyle = wall.edge;
          ctx.lineWidth = 2;
          ctx.strokeRect(x + 2, y + 2, CELL - 4, CELL - 4);
        } else {
          ctx.fillStyle = hurt ? bld.hurt : bld.fill;
          ctx.fillRect(x, y, CELL, CELL);
          ctx.strokeStyle = bld.edge;
          ctx.lineWidth = 3;
          ctx.beginPath();
          if (!this.isBuilding(gx, gy - 1)) { ctx.moveTo(x, y + 1.5); ctx.lineTo(x + CELL, y + 1.5); }
          if (!this.isBuilding(gx, gy + 1)) { ctx.moveTo(x, y + CELL - 1.5); ctx.lineTo(x + CELL, y + CELL - 1.5); }
          if (!this.isBuilding(gx - 1, gy)) { ctx.moveTo(x + 1.5, y); ctx.lineTo(x + 1.5, y + CELL); }
          if (!this.isBuilding(gx + 1, gy)) { ctx.moveTo(x + CELL - 1.5, y); ctx.lineTo(x + CELL - 1.5, y + CELL); }
          ctx.stroke();
        }
        if (hurt) {
          ctx.strokeStyle = 'rgba(40,36,28,0.7)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x + 8, y + 10);
          ctx.lineTo(x + 20, y + 22);
          ctx.lineTo(x + 30, y + 18);
          ctx.stroke();
        }
      }
    }
  }

  private isBuilding(gx: number, gy: number): boolean {
    if (gx < 0 || gy < 0 || gx >= GRID_W || gy >= GRID_H) return false;
    return this.grid[gy * GRID_W + gx]?.kind === 'building';
  }

  drawTrees(ctx: CanvasRenderingContext2D, v: View): void {
    const tc = this.biome.trees;
    for (const t of this.trees) {
      if (!t.alive || t.x + t.r < v.x || t.x - t.r > v.x + v.w || t.y + t.r < v.y || t.y - t.r > v.y + v.h) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath();
      ctx.arc(t.x + 5, t.y + 8, t.r, 0, Math.PI * 2);
      ctx.fill();
      if (tc.style === 'pine') this.drawPine(ctx, t);
      else if (tc.style === 'rock') this.drawRock(ctx, t);
      else if (tc.style === 'dead') this.drawDead(ctx, t);
      else {
        ctx.fillStyle = tc.dark;
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tc.light;
        ctx.beginPath();
        ctx.arc(t.x - t.r * 0.2, t.y - t.r * 0.2, t.r * 0.68, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Seen from above: a star of layered boughs with snow on the tips
  private drawPine(ctx: CanvasRenderingContext2D, t: Tree): void {
    const tc = this.biome.trees;
    const star = (r: number, color: string, turn: number) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + turn;
        const rr = i % 2 ? r * 0.62 : r;
        ctx.lineTo(t.x + Math.cos(a) * rr, t.y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    };
    star(t.r, tc.dark, t.x);
    star(t.r * 0.72, tc.light, t.x + 0.3);
    star(t.r * 0.42, tc.trim, t.x + 0.6);
  }

  private drawRock(ctx: CanvasRenderingContext2D, t: Tree): void {
    const tc = this.biome.trees;
    const rand = mulberry32(Math.round(t.x * 31 + t.y));
    const blob = (r: number, dx: number, dy: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const rr = r * (0.8 + rand() * 0.25);
        ctx.lineTo(t.x + dx + Math.cos(a) * rr, t.y + dy + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
    };
    blob(t.r, 0, 0, tc.dark);
    blob(t.r * 0.7, -t.r * 0.15, -t.r * 0.18, tc.light);
    blob(t.r * 0.28, -t.r * 0.3, -t.r * 0.32, tc.trim);
  }

  // A burnt tree: charred canopy ring and bare branches
  private drawDead(ctx: CanvasRenderingContext2D, t: Tree): void {
    const tc = this.biome.trees;
    ctx.fillStyle = tc.dark;
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = tc.trim;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + t.y;
      ctx.moveTo(t.x, t.y);
      ctx.lineTo(t.x + Math.cos(a) * t.r, t.y + Math.sin(a) * t.r);
      ctx.moveTo(t.x + Math.cos(a) * t.r * 0.6, t.y + Math.sin(a) * t.r * 0.6);
      ctx.lineTo(t.x + Math.cos(a + 0.5) * t.r * 0.85, t.y + Math.sin(a + 0.5) * t.r * 0.85);
    }
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.fillStyle = tc.light;
    ctx.beginPath();
    ctx.arc(t.x, t.y, t.r * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
}
