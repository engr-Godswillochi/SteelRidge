import type { AmmoType, Inventory, PowerKind, TankId, TankSpec } from '../config';

import type { GameEvent } from '../events';
import type { Livery } from '../paints';
import type { WorldChange } from '../world';

// Messages between the phone running a match (host) and the phones joining it.
// One JSON object per message. Bump PROTOCOL when the shapes change, so phones
// with different builds refuse each other instead of misbehaving.
export const PROTOCOL = 3;
export const SNAPSHOT_HZ = 20;
export const COMMAND_HZ = 20;

export type NetMode = 'tdm' | 'ffa' | 'coop';

// What the host picked in the room
export interface RoomOptions {
  mode: NetMode;
  map: number; // -1 = random
  time: number; // s
  size: number; // Team DM: tanks per side
  players: number; // free-for-all: tanks in the match
}

// Who a player is and what they bring: their own tank, upgrades, paint and power-ups
export interface PlayerCard {
  name: string;
  tank: TankId;
  spec: TankSpec;
  livery: Livery;
  inventory: Inventory;
}

export interface RoomPlayer {
  key: number; // the host's connection number for this player (0 = the host)
  name: string;
  team: string;
  tank: string;
}

export interface StartPilot {
  id: number;
  name: string;
  team: string;
  bot: boolean;
  spec: TankSpec;
  livery: Livery;
  x: number;
  y: number;
  a: number;
}

// Packed command: throttle, turn, aim (or null), fire, shell switch, power-up
export type PackedCommand = [number, number, number | null, 0 | 1, AmmoType | 0, PowerKind | 0];

// A joining phone drives its own tank locally and reports where it is
export type Move = [x: number, y: number, hull: number, turret: number, speed: number];

export type PilotState = [
  id: number, x: number, y: number, hull: number, turret: number, speed: number, hp: number, alive: 0 | 1,
  life: number, mag: number, magReload: 0 | 1, reloadLeft: number, reloadTotal: number, spawnShield: number,
  respawnIn: number, kills: number, deaths: number, score: number, selected: 0 | 1, ap: number, he: number,
  bReload: number, bShield: number, bSpeed: number, bScanner: number,
  iReload: number, iShield: number, iRepair: number, iSpeed: number, iScanner: number, coins: number,
];

// Co-op: an AI tank, by the host's id for it
export type EnemyState = [id: number, spec: TankId, x: number, y: number, hull: number, turret: number, hp: number, maxHp: number, alive: 0 | 1];

export type ToHost =
  | { t: 'hello'; v: number; card: PlayerCard }
  | { t: 'cmd'; c: PackedCommand; m: Move; l: number }
  | { t: 'team' } // ask to switch sides in the room
  | { t: 'bye' };

export type ToClient =
  | { t: 'room'; you: number; title: string; opts: RoomOptions; players: RoomPlayer[] }
  | { t: 'refused'; why: string }
  | {
      t: 'start'; you: number; mode: NetMode; seed: number; map: number; size: number; limit: number; time: number;
      pilots: StartPilot[];
    }
  | {
      t: 's'; e: number; tl: number; sc: [number, number]; p: PilotState[];
      sh: [number, number, number, number, 0 | 1][]; pk: [string, number, number, number][];
      w: WorldChange[]; ev: GameEvent[];
      en?: EnemyState[]; wv?: [wave: number, intermission: number]; // co-op only
    }
  | {
      t: 'end'; sc: [number, number]; wave: number;
      r: [id: number, kills: number, deaths: number, score: number, shots: number, hits: number, coins: number][];
    }
  | { t: 'closed' };

export const r1 = (v: number) => Math.round(v * 10) / 10;
export const r3 = (v: number) => Math.round(v * 1000) / 1000;
