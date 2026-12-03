import { START_AMMO, AP_MAGAZINE, BOT, PLAYER_TURRET, type AmmoType, type Inventory, type PowerKind, type TankSpec, type TimedPower } from './config';
import type { Livery } from './paints';
import { Tank } from './tank';
import type { Brain } from './ai';

// What a pilot asks its tank to do for one tick. Every tank a person or bot drives
// goes through one of these, which is also what a phone will send over the network.
export interface Command {
  throttle: number; // -1..1
  turn: number; // -1..1
  aim: number | null; // turret heading wanted, or null to leave it
  fire: boolean;
  ammo: AmmoType | null; // switch shells
  power: PowerKind | null; // use a power-up
}

export const IDLE: Command = { throttle: 0, turn: 0, aim: null, fire: false, ammo: null, power: null };

export type Control = 'local' | 'bot' | 'remote';

export const NO_ITEMS: Inventory = { reload: 0, shield: 0, repair: 0, speed: 0, scanner: 0 };

// A person or bot in a battle: their tank plus everything that belongs to them
// rather than to the tank (shells, power-ups, score), so it carries across respawns.
export class Pilot {
  static seq = 1;
  // Ids are handed out by whoever runs the match, so every phone agrees on them
  id = Pilot.seq++;
  tank: Tank;
  ammo: Record<AmmoType, number> = { ...START_AMMO };
  selected: AmmoType = 'AP';
  buffs: Record<TimedPower, number> = { reload: 0, shield: 0, speed: 0, scanner: 0 };
  bot = false; // a bot, as far as the scoreboard is concerned (also on joined phones)
  kills = 0;
  deaths = 0;
  score = 0;
  coins = 0; // picked up and earned this battle
  shots = 0;
  hits = 0;
  life = 0; // goes up on every respawn, so other phones know to jump to the new spawn
  respawnIn = 0; // seconds until back in the fight, while dead
  spawnShield = 0; // seconds of protection after a respawn
  brain: Brain | null = null;
  pending: Command = IDLE; // latest command from a remote player
  move: [x: number, y: number, hull: number, turret: number, speed: number] | null = null; // where they say their tank is
  target: Tank | null = null; // bots: who they're hunting
  retarget = 0;

  constructor(
    public name: string,
    public team: string,
    public control: Control,
    public spec: TankSpec,
    public livery: Livery,
    public inventory: Inventory,
    x: number,
    y: number,
    angle: number,
  ) {
    this.tank = this.makeTank(x, y, angle);
  }

  // A fresh tank at a spawn point, fully loaded
  makeTank(x: number, y: number, angle: number): Tank {
    const t = new Tank(this.spec, this.team, x, y, angle);
    t.livery = this.livery;
    t.pilot = this;
    this.tune(t);
    t.mag = Math.min(AP_MAGAZINE.size, this.ammo.AP);
    return t;
  }

  // Bots get their handicap; people get the quick player turret
  tune(t: Tank = this.tank): void {
    const bot = this.control === 'bot';
    t.turretMul = bot ? BOT.turret : PLAYER_TURRET;
    t.damageMul = bot ? BOT.damage : 1;
  }

  respawn(x: number, y: number, angle: number, ammo: Record<AmmoType, number>): void {
    this.ammo = { ...ammo };
    this.selected = 'AP';
    this.buffs = { reload: 0, shield: 0, speed: 0, scanner: 0 };
    this.tank = this.makeTank(x, y, angle);
    this.life++;
  }
}
