export const WORLD_W = 3200;
export const WORLD_H = 2000;
export const CELL = 40;
export const GRID_W = WORLD_W / CELL;
export const GRID_H = WORLD_H / CELL;

// TankKind is the combat role the AI plays; TankId is a specific tank in the shop
export type TankKind = 'light' | 'medium' | 'heavy';
export type TankId = 'hornet' | 'ridgeback' | 'lancer' | 'bulwark' | 'titan';
// 'enemy' is the AI in Survival; players are on 'alpha' / 'bravo' (or their own team in free-for-all)
export type Team = string;
export type AmmoType = 'AP' | 'HE';

export interface TankSpec {
  id: TankId;
  kind: TankKind;
  name: string;
  cls: string;
  blurb: string;
  price: number; // coins; 0 = owned from the start
  upgradeMul: number; // scales upgrade prices
  hp: number;
  armor: { front: number; side: number; rear: number }; // mm
  speed: number; // px/s
  accel: number; // px/s²
  hullTurn: number; // rad/s
  turretTurn: number; // rad/s
  reload: number; // s
  damage: number;
  pen: number; // AP penetration, mm
  vision: number; // px
  length: number;
  width: number;
  barrel: number; // gun length as a share of hull length
  score: number;
  coins: number; // dropped when destroyed as an enemy
}

export const TANKS: Record<TankId, TankSpec> = {
  hornet: {
    id: 'hornet', kind: 'light', name: 'Hornet', cls: 'Light tank',
    blurb: 'Fast scout. Spots enemies early and hits them from the side or rear.',
    price: 400, upgradeMul: 0.8,
    hp: 650, armor: { front: 60, side: 40, rear: 20 },
    speed: 230, accel: 320, hullTurn: 2.6, turretTurn: 3.2,
    reload: 2.11, damage: 110, pen: 110, vision: 520,
    length: 80, width: 54, barrel: 0.62, score: 100, coins: 10,
  },
  ridgeback: {
    id: 'ridgeback', kind: 'medium', name: 'Ridgeback', cls: 'Medium tank',
    blurb: 'All-rounder. Holds a line, angles its armor well and trades evenly.',
    price: 0, upgradeMul: 1,
    hp: 1000, armor: { front: 120, side: 70, rear: 40 },
    speed: 175, accel: 240, hullTurn: 1.9, turretTurn: 2.2,
    reload: 3.17, damage: 220, pen: 170, vision: 440,
    length: 96, width: 64, barrel: 0.62, score: 200, coins: 15,
  },
  lancer: {
    id: 'lancer', kind: 'medium', name: 'Lancer', cls: 'Tank destroyer',
    blurb: 'Glass cannon. A long gun that punches through almost anything, but thin armor.',
    price: 1200, upgradeMul: 1.2,
    hp: 850, armor: { front: 90, side: 50, rear: 30 },
    speed: 190, accel: 260, hullTurn: 1.8, turretTurn: 1.7,
    reload: 4.05, damage: 340, pen: 260, vision: 500,
    length: 100, width: 60, barrel: 0.82, score: 250, coins: 20,
  },
  bulwark: {
    id: 'bulwark', kind: 'heavy', name: 'Bulwark', cls: 'Heavy tank',
    blurb: 'Slow fortress. Shrugs off frontal hits, flattens walls, hates flankers.',
    price: 1500, upgradeMul: 1.3,
    hp: 1500, armor: { front: 200, side: 120, rear: 60 },
    speed: 120, accel: 160, hullTurn: 1.3, turretTurn: 1.5,
    reload: 5.1, damage: 390, pen: 240, vision: 380,
    length: 112, width: 74, barrel: 0.62, score: 350, coins: 25,
  },
  titan: {
    id: 'titan', kind: 'heavy', name: 'Titan', cls: 'Super-heavy tank',
    blurb: 'A rolling bunker. Huge gun, huge armor, and very slow to turn.',
    price: 3000, upgradeMul: 1.6,
    hp: 2100, armor: { front: 250, side: 150, rear: 80 },
    speed: 100, accel: 130, hullTurn: 1.05, turretTurn: 1.2,
    reload: 5.63, damage: 480, pen: 290, vision: 360,
    length: 124, width: 82, barrel: 0.7, score: 500, coins: 40,
  },
};

export const TANK_ORDER: TankId[] = ['ridgeback', 'hornet', 'lancer', 'bulwark', 'titan'];
export const STARTER_TANK: TankId = 'ridgeback';
export const STARTING_COINS = 200;

// ---- Upgrades ----

export type UpgradeKey = 'armor' | 'engine' | 'gun' | 'hull';
export const UPGRADE_KEYS: UpgradeKey[] = ['armor', 'engine', 'gun', 'hull'];
export const MAX_UPGRADE = 5;
export const UPGRADE_COST = [120, 240, 400, 650, 1000]; // per level, before upgradeMul

export const UPGRADES: Record<UpgradeKey, { name: string; effect: string; per: number }> = {
  armor: { name: 'Armor', effect: 'armor', per: 0.08 },
  engine: { name: 'Engine', effect: 'top speed', per: 0.06 },
  gun: { name: 'Gun loader', effect: 'faster reload', per: 0.06 },
  hull: { name: 'Hull', effect: 'hit points', per: 0.08 },
};

export type Upgrades = Record<UpgradeKey, number>;

export function upgradeCost(spec: TankSpec, level: number): number {
  return Math.round((UPGRADE_COST[level] * spec.upgradeMul) / 10) * 10;
}

// The spec a player's tank actually fights with after upgrades
export function upgradedSpec(base: TankSpec, up: Upgrades): TankSpec {
  const a = 1 + UPGRADES.armor.per * up.armor;
  const e = 1 + UPGRADES.engine.per * up.engine;
  return {
    ...base,
    hp: Math.round(base.hp * (1 + UPGRADES.hull.per * up.hull)),
    armor: {
      front: Math.round(base.armor.front * a),
      side: Math.round(base.armor.side * a),
      rear: Math.round(base.armor.rear * a),
    },
    speed: base.speed * e,
    accel: base.accel * e,
    hullTurn: base.hullTurn * (1 + 0.04 * up.engine),
    reload: base.reload * (1 - UPGRADES.gun.per * up.gun),
  };
}

// ---- Pickups ----

export type PowerKind = 'reload' | 'shield' | 'repair' | 'speed' | 'scanner';
export type TimedPower = Exclude<PowerKind, 'repair'>;
export const POWER_ORDER: PowerKind[] = ['reload', 'shield', 'repair', 'speed', 'scanner'];
export const TIMED_POWERS: TimedPower[] = ['reload', 'shield', 'speed', 'scanner'];

export interface PowerSpec {
  name: string;
  short: string; // HUD label
  detail: string;
  duration: number; // s; 0 = instant
  color: string;
  price: number; // coins in the Inventory shop
  key: string; // hotkey in battle
}

export const POWERUPS: Record<PowerKind, PowerSpec> = {
  reload: { name: 'Fast Reload', short: 'RELOAD', detail: 'Your gun reloads twice as fast for 15 seconds.', duration: 15, color: '#F2843A', price: 80, key: '3' },
  shield: { name: 'Reinforced Shield', short: 'SHIELD', detail: 'Blocks 60% of incoming damage for 8 seconds.', duration: 8, color: '#5DB7E8', price: 100, key: '4' },
  repair: { name: 'Repair Kit', short: 'REPAIR', detail: 'Restores 25% of your hull straight away.', duration: 0, color: '#8FD18A', price: 60, key: '5' },
  speed: { name: 'Speed Boost', short: 'SPEED', detail: 'Your tank drives 45% faster for 10 seconds.', duration: 10, color: '#4FD6C4', price: 70, key: '6' },
  scanner: { name: 'Scanner', short: 'SCAN', detail: 'Reveals every enemy on the map for 8 seconds, even through fog.', duration: 8, color: '#B48CF2', price: 90, key: '7' },
};
export const SPEED_BOOST = 1.45;
export const INVENTORY_MAX = 25; // per power-up
export const BUNDLE = { count: 5, discount: 0.1 };

export type Inventory = Record<PowerKind, number>;
export const STARTER_INVENTORY: Inventory = { reload: 1, shield: 1, repair: 1, speed: 1, scanner: 1 };

export const POWERUP_CHANCE = 0.25;
export const POWERUP_MAX_DRY = 3; // the 4th kill in a row without a drop always drops one
export const SHIELD_BLOCK = 0.6;
export const PICKUP_TTL = 20; // s before a drop disappears
export const WAVE_COIN_BONUS = 5; // × wave number
// Waves never end; every few cleared waves pays a milestone bonus
export const MILESTONE = { every: 5, coins: 100 };

export interface AmmoSpec {
  speed: number;
  penMul: number;
  dmgMul: number;
  nonPenMul: number; // share of damage dealt when it fails to penetrate
  splash: number; // px
  blockDmg: number;
  range: number; // px
}

export const AMMO: Record<AmmoType, AmmoSpec> = {
  AP: { speed: 1500, penMul: 1, dmgMul: 1, nonPenMul: 0, splash: 0, blockDmg: 40, range: 1100 },
  HE: { speed: 1000, penMul: 0.4, dmgMul: 1.1, nonPenMul: 0.35, splash: 70, blockDmg: 140, range: 900 },
};

// Enemy handicaps so a lone player can survive a wave
// Player-driven tanks (people and match bots) traverse their turrets this much faster
export const PLAYER_TURRET = 1.6;

// Match bots (Team DM / free-for-all) play a bit below a person: slower, slower to
// react, less accurate, less damage, and they don't empty a magazine at once
export const BOT = { speed: 0.88, turret: 1, damage: 0.85, reaction: 1.1, spread: 0.12, lead: 0.5, shotGap: 0.9 };

export const ENEMY = { damageMul: 0.5, reloadMul: 1.35, spread: 0.06, reaction: 0.7 };

// ---- Team Deathmatch ----
export type Mode = 'survival' | 'tdm' | 'ffa' | 'coop';
export const TEAMS = ['alpha', 'bravo'] as const;
export const TEAM_NAME: Record<string, string> = { alpha: 'ALPHA', bravo: 'BRAVO' };
export const MATCH = {
  time: 300, // s
  respawn: 3, // s dead before driving back in
  spawnShield: 2, // s untouchable after a respawn
  maxPlayers: 15,
  minTeam: 1,
  maxTeam: 7, // per side when bots fill the teams
  coinsPerKill: 15,
  winCoins: 100,
  playCoins: 25,
  dropAmmo: 0.4, // chance a destroyed tank leaves an ammo crate
  dropPower: 0.25,
};
// First team to this many kills wins; bigger teams play to a higher target
export function killLimit(teamSize: number): number {
  return Math.min(40, 10 + 5 * (teamSize - 1));
}
// Free-for-all: more tanks, a higher target
export function ffaLimit(players: number): number {
  return Math.min(30, 8 + players);
}
export const BOT_NAMES = [
  'Viper', 'Hammer', 'Rook', 'Ghost', 'Bishop', 'Raven', 'Tusk', 'Cobra', 'Mako', 'Flint',
  'Jackal', 'Onyx', 'Sabre', 'Talon', 'Wolf', 'Brick', 'Echo', 'Fang',
];

// AP is fired from a 5-round magazine: quick follow-up shots, then a full reload.
// The gap between shots scales with the tank's reload, so light tanks fire faster.
// HE stays one shell per reload.
export const AP_MAGAZINE = { size: 5, gap: 0.14, minGap: 0.35, maxGap: 0.8, idle: 1.2 };

export function magazineGap(reload: number): number {
  return Math.min(AP_MAGAZINE.maxGap, Math.max(AP_MAGAZINE.minGap, reload * AP_MAGAZINE.gap));
}

export const START_AMMO: Record<AmmoType, number> = { AP: 30, HE: 10 };
export const MAX_AMMO: Record<AmmoType, number> = { AP: 40, HE: 14 };

// Ammo crates only drop in battle: picked up on the spot, never stored or sold
export const AMMO_PICKUP: Record<AmmoType, { name: string; amount: number; color: string }> = {
  AP: { name: 'AP Rounds', amount: 10, color: '#FFE08A' },
  HE: { name: 'HE Rounds', amount: 4, color: '#FF9A3B' },
};
export const AMMO_DROP_CHANCE = 0.3;
export const AMMO_DROP_LOW = 0.65; // chance when the player is running low
// Wrecks, tracks and craters from older waves are cleared away
export const WRECK_WAVES = 2;
