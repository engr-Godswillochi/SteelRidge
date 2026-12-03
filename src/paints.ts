import { mulberry32 } from './util';

// Paint jobs for the player's tanks. Enemies always wear sand brown, so no paint
// (including a custom colour) may come close to it or to the charred wreck grey.

export type PaintId =
  | 'olive' | 'forest' | 'steel' | 'arctic' | 'crimson' | 'royal'
  | 'woodland' | 'winter' | 'digital' | 'jungle' | 'hazard' | 'gold' | 'custom';
export type Pattern = 'solid' | 'camo' | 'digital' | 'stripes' | 'hazard' | 'gold';

export interface PaintSpec {
  name: string;
  price: number;
  base: string;
  pattern: Pattern;
  marks: string[]; // pattern colours
}

export const PAINTS: Record<PaintId, PaintSpec> = {
  olive: { name: 'Olive Drab', price: 0, base: '#6B7A3A', pattern: 'solid', marks: [] },
  forest: { name: 'Forest', price: 150, base: '#3F6B3A', pattern: 'solid', marks: [] },
  steel: { name: 'Navy Steel', price: 200, base: '#4A5E78', pattern: 'solid', marks: [] },
  arctic: { name: 'Arctic', price: 250, base: '#C9D0D2', pattern: 'solid', marks: [] },
  crimson: { name: 'Crimson', price: 300, base: '#8E2F2F', pattern: 'solid', marks: [] },
  royal: { name: 'Royal Blue', price: 300, base: '#2F5BA8', pattern: 'solid', marks: [] },
  woodland: { name: 'Woodland Camo', price: 400, base: '#5C6B34', pattern: 'camo', marks: ['#2B3320', '#7E8B4A', '#3E5A2A'] },
  winter: { name: 'Winter Camo', price: 450, base: '#B8C0C2', pattern: 'camo', marks: ['#7E8A90', '#E6EBED', '#5D6970'] },
  digital: { name: 'Digital Blue', price: 500, base: '#3E5A7A', pattern: 'digital', marks: ['#2A3E58', '#6F8CAA', '#1E2C40'] },
  jungle: { name: 'Jungle Tiger', price: 550, base: '#2F7A6E', pattern: 'stripes', marks: ['#173E38'] },
  hazard: { name: 'Hazard', price: 600, base: '#D2B032', pattern: 'hazard', marks: ['#24241F'] },
  gold: { name: 'Gold Plate', price: 1500, base: '#C9A23A', pattern: 'gold', marks: ['#F6E08A', '#8C6A1C'] },
  custom: { name: 'Custom Colour', price: 800, base: '#3E7CB1', pattern: 'solid', marks: [] },
};
export const PAINT_ORDER = Object.keys(PAINTS) as PaintId[];
export const DEFAULT_PAINT: PaintId = 'olive';
export const DEFAULT_CUSTOM = '#3E7CB1';

// What a tank is actually painted with, after resolving the custom colour
export interface Livery {
  base: string;
  pattern: Pattern;
  marks: string[];
}

export function livery(id: PaintId, custom: string): Livery {
  const s = PAINTS[id];
  return { base: id === 'custom' ? custom : s.base, pattern: s.pattern, marks: s.marks };
}

// ---- Colour maths ----

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

// f > 0 mixes toward white, f < 0 toward black
export function shade(h: string, f: number): string {
  const [r, g, b] = rgb(h);
  const t = f < 0 ? 0 : 255, k = Math.abs(f);
  return hex(r + (t - r) * k, g + (t - g) * k, b + (t - b) * k);
}

function hsl(h: string): [number, number, number] {
  const [r, g, b] = rgb(h).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const hue = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, s, l];
}

export function isHex(s: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(s);
}

// Returns why a colour can't be used, or null if it's fine.
// Enemy hulls are a dull sand brown (#8A6A48) and wrecks are near black.
export function paintProblem(h: string): string | null {
  if (!isHex(h)) return 'Pick a colour';
  const [hue, s, l] = hsl(h);
  if (l < 0.2) return 'Too dark: it would look like a destroyed wreck';
  if (hue >= 12 && hue <= 55 && s < 0.55 && l >= 0.2 && l <= 0.72) return 'Too close to the enemy sand-brown';
  return null;
}

export interface Palette {
  track: string;
  tread: string;
  hull: string;
  edge: string;
  plate: string;
  grille: string;
  turret: string;
  barrel: string;
  hatch: string;
}

const cache = new Map<string, Palette>();

export function paletteFor(base: string): Palette {
  let p = cache.get(base);
  if (!p) {
    p = {
      track: '#2A2E22', tread: '#45493A', hull: base, edge: shade(base, -0.42), plate: shade(base, 0.14),
      grille: shade(base, -0.2), turret: shade(base, 0.1), barrel: shade(base, -0.28), hatch: shade(base, -0.12),
    };
    cache.set(base, p);
  }
  return p;
}

// ---- Patterns, drawn over a clipped hull or turret ----

export function drawPattern(
  ctx: CanvasRenderingContext2D, lv: Livery, x: number, y: number, w: number, h: number, seed: number,
): void {
  if (lv.pattern === 'solid') return;
  const rnd = mulberry32(seed);
  const m = lv.marks;
  if (lv.pattern === 'camo') {
    for (let i = 0; i < 9; i++) {
      ctx.fillStyle = m[i % m.length];
      ctx.beginPath();
      ctx.ellipse(x + rnd() * w, y + rnd() * h, w * (0.08 + rnd() * 0.12), h * (0.1 + rnd() * 0.14), rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (lv.pattern === 'digital') {
    const c = 4;
    for (let gy = y; gy < y + h; gy += c) {
      for (let gx = x; gx < x + w; gx += c) {
        const r = rnd();
        if (r > 0.45) continue;
        ctx.fillStyle = m[Math.floor(r * 6.6) % m.length];
        ctx.fillRect(gx, gy, c, c);
      }
    }
  } else if (lv.pattern === 'stripes') {
    // Tiger stripes: tapered strokes from both sides
    ctx.fillStyle = m[0];
    for (let i = 0; i < 7; i++) {
      const sx = x + (i + 0.3 + rnd() * 0.4) * (w / 7);
      for (const side of [-1, 1]) {
        const y0 = side < 0 ? y : y + h;
        const reach = h * (0.3 + rnd() * 0.25) * -side;
        ctx.beginPath();
        ctx.moveTo(sx - 3, y0);
        ctx.quadraticCurveTo(sx + 3, y0 + reach * 0.6, sx + 5, y0 + reach);
        ctx.quadraticCurveTo(sx + 2, y0 + reach * 0.5, sx + 3, y0);
        ctx.fill();
      }
    }
  } else if (lv.pattern === 'hazard') {
    ctx.fillStyle = m[0];
    const step = 12;
    for (let s = x - h; s < x + w; s += step * 2) {
      ctx.beginPath();
      ctx.moveTo(s, y + h);
      ctx.lineTo(s + h, y);
      ctx.lineTo(s + h + step, y);
      ctx.lineTo(s + step, y + h);
      ctx.fill();
    }
  } else {
    // Gold: polished sheen with a darker rim
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.42, `${m[0]}00`);
    g.addColorStop(0.5, `${m[0]}CC`);
    g.addColorStop(0.58, `${m[0]}00`);
    g.addColorStop(1, `${m[1]}88`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
}
