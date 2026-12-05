import {
  BUNDLE, INVENTORY_MAX, MAX_UPGRADE, POWERUPS, POWER_ORDER, STARTER_INVENTORY, STARTER_TANK, STARTING_COINS, TANKS,
  TANK_ORDER, upgradeCost, upgradedSpec,
  type Inventory, type Mode, type PowerKind, type TankId, type TankSpec, type UpgradeKey, type Upgrades,
} from './config';
import type { RunStats } from './game';
import { AVATARS, DEFAULT_AVATAR, type AvatarId } from './avatars';
import { DEFAULT_CUSTOM, DEFAULT_PAINT, PAINTS, PAINT_ORDER, isHex, livery, paintProblem, type Livery, type PaintId } from './paints';

export interface MatchRecord {
  date: number; // ms since epoch
  tank: string;
  won: boolean;
  score: number;
  wave: number;
  kills: number;
  coins: number;
  accuracy: number;
  time: number;
  mode?: Mode; // missing on Survival runs saved before Team Deathmatch existed
  deaths?: number;
}

export interface Stats {
  battles: number;
  wins: number;
  kills: number;
  bestScore: number;
  totalScore: number;
  bestWave: number;
  shots: number;
  hits: number;
  coinsEarned: number;
  timePlayed: number;
}

// Everything about a player in one object, so it can move to a server account later
export interface Profile {
  version: 1;
  username: string;
  avatar: AvatarId;
  coins: number;
  owned: TankId[];
  selected: TankId;
  upgrades: Record<TankId, Upgrades>;
  inventory: Inventory; // power-ups carried into every battle
  paints: Record<TankId, PaintId[]>; // each tank buys its own paints
  paint: Record<TankId, PaintId>;
  customColor: Record<TankId, string>;
  stats: Stats;
  history: MatchRecord[];
  tips: boolean; // been to the practice range (shown on first launch)
}

const KEY = 'sr.profile';
const HISTORY_MAX = 10;
const NAME_MAX = 18;

function noUpgrades(): Upgrades {
  return { armor: 0, engine: 0, gun: 0, hull: 0 };
}

function fresh(): Profile {
  const upgrades = {} as Record<TankId, Upgrades>;
  const paint = {} as Record<TankId, PaintId>;
  const paints = {} as Record<TankId, PaintId[]>;
  const customColor = {} as Record<TankId, string>;
  for (const id of TANK_ORDER) {
    upgrades[id] = noUpgrades();
    paint[id] = DEFAULT_PAINT;
    paints[id] = [DEFAULT_PAINT];
    customColor[id] = DEFAULT_CUSTOM;
  }
  return {
    version: 1,
    username: `Commander-${Math.floor(1000 + Math.random() * 9000)}`,
    avatar: DEFAULT_AVATAR,
    coins: STARTING_COINS,
    owned: [STARTER_TANK],
    selected: STARTER_TANK,
    upgrades,
    inventory: { ...STARTER_INVENTORY },
    paints,
    paint,
    customColor,
    stats: {
      battles: 0, wins: 0, kills: 0, bestScore: 0, totalScore: 0, bestWave: 0,
      shots: 0, hits: 0, coinsEarned: 0, timePlayed: 0,
    },
    history: [],
    tips: false,
  };
}

function read(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

export function load(): Profile {
  const p = fresh();
  const raw = read(KEY);
  if (raw) {
    try {
      const saved = JSON.parse(raw) as Partial<Profile>;
      if (typeof saved.username === 'string' && saved.username.trim()) p.username = saved.username.slice(0, NAME_MAX);
      if (saved.avatar && saved.avatar in AVATARS) p.avatar = saved.avatar;
      if (typeof saved.coins === 'number' && saved.coins >= 0) p.coins = Math.floor(saved.coins);
      if (Array.isArray(saved.owned)) {
        p.owned = saved.owned.filter((id): id is TankId => id in TANKS);
        if (!p.owned.includes(STARTER_TANK)) p.owned.unshift(STARTER_TANK);
      }
      if (saved.selected && p.owned.includes(saved.selected)) p.selected = saved.selected;
      for (const id of TANK_ORDER) {
        const u = saved.upgrades?.[id];
        if (!u) continue;
        for (const k of Object.keys(p.upgrades[id]) as UpgradeKey[]) {
          const v = u[k];
          if (typeof v === 'number') p.upgrades[id][k] = Math.max(0, Math.min(MAX_UPGRADE, Math.floor(v)));
        }
      }
      for (const k of POWER_ORDER) {
        const v = saved.inventory?.[k];
        if (typeof v === 'number') p.inventory[k] = Math.max(0, Math.min(INVENTORY_MAX, Math.floor(v)));
      }
      // Paints used to be shared by every tank: tanks owned back then keep what was bought
      const oldPaints = saved.paints as unknown;
      const valid = (list: unknown): PaintId[] => (Array.isArray(list) ? list.filter((k): k is PaintId => k in PAINTS) : []);
      const oldCustom = saved.customColor as unknown;
      for (const id of TANK_ORDER) {
        const list = Array.isArray(oldPaints)
          ? (p.owned.includes(id) ? valid(oldPaints) : [])
          : valid((oldPaints as Record<string, unknown> | undefined)?.[id]);
        p.paints[id] = [DEFAULT_PAINT, ...list.filter((k) => k !== DEFAULT_PAINT)];
        const k = saved.paint?.[id];
        if (k && p.paints[id].includes(k)) p.paint[id] = k;
        const c = typeof oldCustom === 'string' ? oldCustom : (oldCustom as Record<string, unknown> | undefined)?.[id];
        if (typeof c === 'string' && !paintProblem(c)) p.customColor[id] = c;
      }
      if (saved.stats) {
        for (const k of Object.keys(p.stats) as (keyof Stats)[]) {
          const v = saved.stats[k];
          if (typeof v === 'number' && v >= 0) p.stats[k] = v;
        }
      }
      if (Array.isArray(saved.history)) p.history = saved.history.slice(0, HISTORY_MAX);
      if (saved.tips === true) p.tips = true;
    } catch {
      /* corrupt save: start fresh */
    }
  } else {
    // Carry over the best score from the first prototype
    const best = Number(read('sr.best') || 0);
    if (best > 0) p.stats.bestScore = best;
  }
  return p;
}

export function save(p: Profile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable: progress lasts for this session only */
  }
}

export function setUsername(p: Profile, name: string): boolean {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  if (clean.length < 3) return false;
  p.username = clean;
  return true;
}

export function specFor(p: Profile, id: TankId): TankSpec {
  return upgradedSpec(TANKS[id], p.upgrades[id]);
}

export function nextUpgradeCost(p: Profile, id: TankId, key: UpgradeKey): number | null {
  const lvl = p.upgrades[id][key];
  return lvl >= MAX_UPGRADE ? null : upgradeCost(TANKS[id], lvl);
}

export function buyTank(p: Profile, id: TankId): boolean {
  const price = TANKS[id].price;
  if (p.owned.includes(id) || p.coins < price) return false;
  p.coins -= price;
  p.owned.push(id);
  p.selected = id;
  return true;
}

export function buyUpgrade(p: Profile, id: TankId, key: UpgradeKey): boolean {
  const cost = nextUpgradeCost(p, id, key);
  if (cost === null || !p.owned.includes(id) || p.coins < cost) return false;
  p.coins -= cost;
  p.upgrades[id][key]++;
  return true;
}

// Returns true when the run set a new best score
export function recordRun(p: Profile, r: RunStats): boolean {
  const s = p.stats;
  // Records (best score, best wave) are for Survival runs only
  const survival = r.mode === 'survival';
  const isBest = survival && r.score > s.bestScore;
  s.battles++;
  if (r.won) s.wins++;
  s.kills += r.kills;
  if (survival) s.bestScore = Math.max(s.bestScore, r.score);
  s.totalScore += r.score;
  s.bestWave = Math.max(s.bestWave, r.wave);
  s.shots += r.shots;
  s.hits += r.hits;
  s.coinsEarned += r.coins;
  s.timePlayed += r.time;
  p.coins += r.coins;
  p.history.unshift({
    date: Date.now(), tank: r.tank, won: r.won, score: r.score, wave: r.wave,
    kills: r.kills, coins: r.coins, accuracy: r.accuracy, time: r.time, mode: r.mode, deaths: r.deaths,
  });
  p.history.length = Math.min(p.history.length, HISTORY_MAX);
  return isBest;
}

export function bundlePrice(kind: PowerKind, count: number): number {
  const full = POWERUPS[kind].price * count;
  return count >= BUNDLE.count ? Math.round((full * (1 - BUNDLE.discount)) / 5) * 5 : full;
}

export function buyPower(p: Profile, kind: PowerKind, count: number): boolean {
  const cost = bundlePrice(kind, count);
  if (p.coins < cost || p.inventory[kind] + count > INVENTORY_MAX) return false;
  p.coins -= cost;
  p.inventory[kind] += count;
  return true;
}

export function liveryFor(p: Profile, id: TankId): Livery {
  return livery(p.paint[id], p.customColor[id]);
}

// Buys the paint for this tank if it doesn't have it yet, then puts it on
export function applyPaint(p: Profile, id: TankId, paint: PaintId): boolean {
  if (!p.owned.includes(id)) return false;
  if (!p.paints[id].includes(paint)) {
    const price = PAINTS[paint].price;
    if (p.coins < price) return false;
    p.coins -= price;
    p.paints[id].push(paint);
  }
  p.paint[id] = paint;
  return true;
}

// Returns why the colour was refused, or null once it's set
export function setCustomColor(p: Profile, id: TankId, color: string): string | null {
  const problem = isHex(color) ? paintProblem(color) : 'Pick a colour';
  if (!problem) p.customColor[id] = color.toUpperCase();
  return problem;
}
