import {
  AMMO, AMMO_DROP_CHANCE, AMMO_DROP_LOW, AMMO_PICKUP, ENEMY, INVENTORY_MAX, MAX_AMMO, MILESTONE, POWERUP_CHANCE,
  POWERUP_MAX_DRY, POWERUPS, AP_MAGAZINE, magazineGap, POWER_ORDER, SHIELD_BLOCK, SPEED_BOOST, START_AMMO, TANKS, TIMED_POWERS, WAVE_COIN_BONUS,
  WORLD_H, WORLD_W, WRECK_WAVES, MATCH, BOT, BOT_NAMES, TEAMS, killLimit, ffaLimit,
  type AmmoType, type Inventory, type Mode, type PowerKind, type TankId, type TankSpec, type TimedPower,
} from './config';
import { IDLE, NO_ITEMS, Pilot, type Command } from './pilot';
import type { GameEvent, Sound } from './events';
import {
  COMMAND_HZ, SNAPSHOT_HZ, r1, r3,
  type EnemyState, type NetMode, type PackedCommand, type PilotState, type PlayerCard, type ToClient, type ToHost,
} from './net/protocol';
import { Pickups, type Pickup } from './pickups';
import { livery, PAINTS, PAINT_ORDER, type Livery } from './paints';
import { MAPS, mapForWave } from './maps';
import { World, type Block, type Tree, type View } from './world';
import { Tank } from './tank';
import { Brain } from './ai';
import { Effects, fxQuality } from './effects';
import { resolveHit, type Face } from './combat';
import type { Input } from './input';
import type { Stick, TouchControls } from './touch';
import { settings } from './settings';
import type { Hud } from './hud';
import type { Sfx } from './sfx';
import { clamp, TAU, wrapAngle, type Vec } from './util';

type State = 'menu' | 'playing' | 'paused' | 'over';

interface Shell {
  x: number;
  y: number;
  vx: number;
  vy: number;
  ammo: AmmoType;
  owner: Tank;
  traveled: number;
  alive: boolean;
}

interface Sighting {
  x: number;
  y: number;
  t: number;
}

export interface RunStats {
  mode: Mode;
  won: boolean;
  deaths: number;
  teams: [number, number] | null; // Team Deathmatch: your team's kills, theirs
  place: [number, number] | null; // free-for-all: your finishing place, out of how many
  tank: string;
  score: number;
  wave: number;
  kills: number;
  accuracy: number;
  time: number;
  coins: number;
  shots: number;
  hits: number;
  map: string;
}

export type Buff = TimedPower;

export interface MatchOptions {
  mode: Mode;
  teamSize: number; // Team Deathmatch: tanks per side, bots fill empty seats
  players?: number; // free-for-all: tanks in the match, bots fill empty seats
  map?: number; // battlefield (index into MAPS); random when left out or -1
  time?: number; // match length, s
  name: string;
  team?: string; // your side (Alpha unless a room put you elsewhere)
  humans?: { card: PlayerCard; team: string }[]; // hosting: the players who joined
}

const FACE_LABEL: Record<Face, string> = { front: 'front hit', rear: 'rear hit', left: 'side hit', right: 'side hit' };
const SIGHTING_TTL = 10;
const WRECK_LIFE = 4; // s a wreck stays before fading
const WRECK_FADE = 1; // s; gone 5 s after the kill, leaving a scorch mark
const SHIFT_OUT = 1.6; // s of fade to black before the map swaps
const SHIFT_IN = 1.4;
const AIM_REACH = 250;
// Screen pixels each HUD edge covers (phone layout and desktop layout)
const HUD_EDGE = { touch: { l: 20, r: 160, t: 56, b: 70 }, desk: { l: 0, r: 0, t: 70, b: 150 } }; // where the touch reticle sits ahead of the barrel

export class Game {
  state: State = 'menu';
  world = new World();
  mode: Mode = 'survival';
  // Everyone a person or bot drives; `me` is the one on this screen
  pilots: Pilot[] = [];
  me: Pilot | null = null;
  local: Command = IDLE; // this screen's controls on the last tick, for the practice range tips
  practice = false; // the practice range: targets that never move or shoot back, nothing earned
  enemies: Tank[] = []; // Survival AI
  wrecks: Tank[] = []; // pilots' destroyed tanks, left behind after a respawn
  match = { limit: 0, timeLeft: 0, score: { alpha: 0, bravo: 0 } as Record<string, number>, size: 0 };
  wave = 0;
  intermission = 0;
  elapsed = 0;
  pickups = new Pickups();
  mapIndex = 0;
  // Moving to the next battlefield: fade out, rebuild, fade in
  private shift: { t: number; to: number; swapped: boolean; seed: number } | null = null;
  private mapStart = 0; // waves rotate through the maps starting here
  seen = new Map<number, Sighting>();
  visible = new Set<number>();
  cam = { x: 0, y: 0 };
  zoom = 1;
  viewW = 0;
  viewH = 0;
  dpr = 1;
  touch: TouchControls | null = null;
  // Playing alone, running a match for other phones, or showing one another phone runs
  net: 'off' | 'host' | 'client' = 'off';
  private outbox: GameEvent[] = [];
  private sendClock = 0;
  private seed = 0;
  // Hosting: hands messages to the room (pilot id, or every phone when omitted)
  hostOut: ((msg: ToClient, to?: number) => void) | null = null;
  // Joined: hands messages to the host
  clientOut: ((msg: ToHost) => void) | null = null;
  // Joined: the host's last word on each pilot, which other tanks glide toward
  private netState = new Map<number, PilotState>();
  // Joined co-op: the host's AI tanks, by the host's id, and where they last were
  private netEnemies = new Map<number, { tank: Tank; st: EnemyState }>();
  private sentAmmo: AmmoType | null = null;
  private sentPower: PowerKind | null = null;
  onEnd: (s: RunStats) => void = () => {};

  private brains = new Map<number, Brain>();
  private shells: Shell[] = [];
  private fx = new Effects();
  // Screen shake as decaying trauma: shake grows with trauma², so light knocks barely move the
  // view and big ones punch. Summed sines instead of per-frame noise, so it rolls, not buzzes.
  private trauma = 0;
  private shakeT = 0;
  private dryKills = 0; // kills in a row without a power-up drop
  private deathTimer = 0;
  private menuT = 0;
  private smokeClock = 0;
  private ctx: CanvasRenderingContext2D;
  private maxDpr = 2; // lowered step by step on devices that can't keep up
  private slowTime = 0;
  private aimAngle = 0; // last turret heading asked for by the aim stick
  private reversing = false;
  // HUD buttons queue a shell switch or power-up for the next command
  private wantAmmo: AmmoType | null = null;
  private wantPower: PowerKind | null = null;

  constructor(private canvas: HTMLCanvasElement, private input: Input, private hud: Hud, private sfx: Sfx) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    // Phones with little memory start at a lower drawing resolution
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
    this.maxDpr = mem <= 2 ? 1 : mem <= 3 ? 1.5 : 2;
    fxQuality.lite = mem <= 2;
    this.resize();
    addEventListener('resize', () => this.resize());
    this.backdrop();
  }

  // The tank on this screen, and its pilot's kit, for the HUD
  get player(): Tank | null {
    return this.me?.tank ?? null;
  }

  get ammo(): Record<AmmoType, number> {
    return this.me?.ammo ?? START_AMMO;
  }

  get selected(): AmmoType {
    return this.me?.selected ?? 'AP';
  }

  set selected(a: AmmoType) {
    this.wantAmmo = a;
  }

  get buffs(): Record<Buff, number> {
    return this.me?.buffs ?? { reload: 0, shield: 0, speed: 0, scanner: 0 };
  }

  get inventory(): Inventory {
    return this.me?.inventory ?? NO_ITEMS;
  }

  // This screen's pilot's score, kills and coins for the battle
  get score(): number {
    return this.me?.score ?? 0;
  }

  set score(v: number) {
    if (this.me) this.me.score = v;
  }

  get kills(): number {
    return this.me?.kills ?? 0;
  }

  set kills(v: number) {
    if (this.me) this.me.kills = v;
  }

  get coins(): number {
    return this.me?.coins ?? 0;
  }

  set coins(v: number) {
    if (this.me) this.me.coins = v;
  }

  // Survival and Co-op Survival: a squad against AI waves
  get waves(): boolean {
    return this.mode === 'survival' || this.mode === 'coop';
  }

  private resize(): void {
    // Draw at the screen's real resolution (capped) so phones stay sharp
    this.dpr = Math.min(this.maxDpr, devicePixelRatio || 1);
    this.viewW = innerWidth;
    this.viewH = innerHeight;
    this.canvas.width = Math.round(innerWidth * this.dpr);
    this.canvas.height = Math.round(innerHeight * this.dpr);
    this.zoom = clamp(Math.min(this.viewW / 1500, this.viewH / 900), 0.55, 1.15);
  }

  // A fresh map with no tanks, panned slowly behind the menu
  private backdrop(): void {
    const biome = MAPS[Math.floor(Math.random() * MAPS.length)];
    this.world.keepDecals = false;
    this.world.generate((Math.random() * 1e9) | 0, { x: WORLD_W / 2, y: WORLD_H / 2 }, 0, biome);
    this.me = null;
    this.pilots = [];
    this.wrecks = [];
    this.enemies = [];
    this.shells = [];
    this.pickups.clear();
    this.fx = new Effects();
  }

  // Team Deathmatch or free-for-all: respawns and a kill target instead of waves
  get versus(): boolean {
    return this.mode === 'tdm' || this.mode === 'ffa';
  }

  // A new battle on this phone: alone (Survival, or a match vs bots), or hosting a
  // match for other phones. Returns the pilots made for the joining players, in order.
  start(spec: TankSpec, inventory: Inventory, paint: Livery, opts: MatchOptions): Pilot[] {
    this.mode = opts.mode;
    this.practice = false;
    this.net = opts.humans ? 'host' : 'off';
    const tdm = this.versus;
    const spawn = { x: WORLD_W / 2, y: WORLD_H / 2 };
    const pick = opts.map ?? -1;
    const chosen = pick >= 0 && pick < MAPS.length ? pick : Math.floor(Math.random() * MAPS.length);
    // Solo Survival always opens in Green Valley; co-op and matches use the host's pick
    this.mapStart = opts.mode === 'survival' ? 0 : chosen;
    this.mapIndex = this.mapStart;
    this.seed = (Math.random() * 1e9) | 0;
    this.world.generate(this.seed, spawn, tdm ? 0 : 220, MAPS[this.mapIndex]);
    this.world.track = this.net === 'host';
    this.world.keepDecals = !tdm;
    this.world.changes = [];
    // Survival and co-op: everyone is one squad, whatever side the room had them on
    const team = (t?: string) => (this.waves ? 'alpha' : t ?? 'alpha');
    this.me = new Pilot(opts.name, team(opts.team), 'local', spec, paint, inventory, spawn.x, spawn.y, -Math.PI / 2);
    this.pilots = [this.me];
    // Joining players bring their own tank, paint and power-ups
    const humans = (opts.humans ?? []).map(
      (h) => new Pilot(h.card.name, team(h.team), 'remote', h.card.spec, h.card.livery, { ...h.card.inventory }, 0, 0, 0),
    );
    this.pilots.push(...humans);
    if (tdm) this.setupMatch(opts);
    else this.placeSquad(spawn);
    this.begin();
    if (tdm) this.matchBanner();
    else if (opts.mode === 'coop') this.hud.showBanner('CO-OP SURVIVAL', `${this.pilots.length} tanks in the squad · first wave incoming`);
    else this.hud.showBanner('GET READY', 'First wave incoming');
    return humans;
  }

  // The practice range: the real battlefield and controls, with three targets parked
  // in front of you (facing you, side on and tail on) that never move or shoot back
  startPractice(spec: TankSpec, inventory: Inventory, paint: Livery, name: string): void {
    this.start(spec, inventory, paint, { mode: 'survival', teamSize: 1, name });
    this.practice = true;
    this.intermission = 0;
    this.placeTargets();
    this.hud.showBanner('PRACTICE RANGE', 'Nothing here shoots back');
  }

  private placeTargets(): void {
    const p = this.me!.tank;
    for (let i = 0; i < 3; i++) {
      const a = p.hull + (i - 1) * 0.7, d = 240;
      const e = new Tank(TANKS.hornet, 'enemy', p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, 0);
      this.world.resolveCircle(e, e.radius);
      const face = Math.atan2(p.y - e.y, p.x - e.x);
      e.hull = e.turret = face + [0, Math.PI / 2, Math.PI][i];
      this.enemies.push(e);
    }
  }

  // Destroyed targets come back a few seconds after the last one goes
  private updatePractice(dt: number): void {
    if (this.enemies.some((e) => e.alive)) return;
    if (this.intermission <= 0) {
      this.intermission = 3;
      return;
    }
    this.intermission -= dt;
    if (this.intermission > 0) return;
    this.clearOldWrecks();
    this.enemies = this.enemies.filter((e) => e.alive);
    this.placeTargets();
    this.ev({ k: 'feed', m: 'New targets', d: 'in front of you', g: '' });
  }

  private matchBanner(): void {
    const m = this.match;
    if (this.mode === 'ffa') this.hud.showBanner('FREE-FOR-ALL', `${this.pilots.length} tanks · first to ${m.limit} kills`);
    else this.hud.showBanner('TEAM DEATHMATCH', `${m.size} v ${m.size} · first to ${m.limit} kills`);
  }

  // Everything a new battle starts from, once the pilots are in place
  private begin(): void {
    const p = this.me!.tank;
    this.wrecks = [];
    this.aimAngle = p.turret;
    this.reversing = false;
    this.wantAmmo = null;
    this.wantPower = null;
    this.outbox = [];
    this.sendClock = 0;
    this.touch?.release();
    this.enemies = [];
    this.brains.clear();
    this.shells = [];
    this.fx = new Effects();
    this.shift = null;
    this.wave = 0;
    this.intermission = this.versus ? 0 : 2.5;
    this.elapsed = 0;
    this.score = 0;
    this.kills = 0;
    this.dryKills = 0;
    this.coins = 0;
    this.pickups.clear();
    this.trauma = 0;
    this.deathTimer = 0;
    this.seen.clear();
    this.visible.clear();
    this.cam.x = p.x - this.viewW / this.zoom / 2;
    this.cam.y = p.y - this.viewH / this.zoom / 2;
    this.hud.setup(p.spec, this.mode);
    this.hud.show(true);
    this.state = 'playing';
  }

  // Team Deathmatch: everyone at their team's base. Free-for-all: everyone on their
  // own side, spread around the map. Bots fill the empty seats either way.
  private setupMatch(opts: MatchOptions): void {
    const ffa = this.mode === 'ffa';
    const size = opts.teamSize;
    const total = Math.min(MATCH.maxPlayers, Math.max(this.pilots.length, opts.players ?? 6));
    this.match = {
      limit: ffa ? ffaLimit(total) : killLimit(size), timeLeft: opts.time ?? MATCH.time, score: { alpha: 0, bravo: 0 }, size,
    };
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    const paints = PAINT_ORDER.filter((id) => id !== 'custom');
    // Bots drive the same tanks the players brought (stock, no upgrades), or the light Hornet
    const pool: TankId[] = [...new Set(this.pilots.map((pl) => pl.spec.id)), 'hornet'];
    const addBot = (team: string) => {
      const spec = TANKS[pool[Math.floor(Math.random() * pool.length)]];
      const paint = livery(paints[Math.floor(Math.random() * paints.length)], PAINTS.custom.base);
      const bot = new Pilot(`${names.pop() ?? 'Bot'}`, team, 'bot', spec, paint, { ...NO_ITEMS }, 0, 0, 0);
      bot.bot = true;
      bot.brain = new Brain(BOT);
      bot.ammo = { AP: 999, HE: 0 };
      this.pilots.push(bot);
    };
    if (ffa) {
      while (this.pilots.length < total) addBot('');
      // Everyone is their own team
      for (const pl of this.pilots) pl.team = pl.tank.team = `p${pl.id}`;
    } else {
      for (const team of TEAMS) {
        const have = this.pilots.filter((pl) => pl.team === team).length;
        for (let i = have; i < size; i++) addBot(team);
      }
    }
    for (const pl of this.pilots) {
      const at = this.spawnFor(pl);
      pl.tank.x = at.x;
      pl.tank.y = at.y;
      pl.tank.hull = pl.tank.turret = at.angle;
    }
  }

  toMenu(): void {
    this.state = 'menu';
    this.hud.show(false);
    this.backdrop();
  }

  private allTanks(): Tank[] {
    return [...this.pilots.map((pl) => pl.tank), ...this.wrecks, ...this.enemies];
  }

  // Tanks on the other side from this pilot (Survival AI counts as the other side)
  private foes(of: Pilot): Tank[] {
    const out: Tank[] = [];
    for (const pl of this.pilots) if (pl.team !== of.team && pl.tank.alive) out.push(pl.tank);
    for (const e of this.enemies) if (e.alive) out.push(e);
    return out;
  }

  private get stick(): TouchControls | null {
    return this.input.touch ? this.touch : null;
  }

  // Where the player is aiming, in world space: the mouse, or a point ahead of the aim stick
  private aimPoint(): Vec {
    const p = this.player;
    if (this.stick && p) return { x: p.x + Math.cos(this.aimAngle) * AIM_REACH, y: p.y + Math.sin(this.aimAngle) * AIM_REACH };
    return { x: this.cam.x + this.input.mouse.x / this.zoom, y: this.cam.y + this.input.mouse.y / this.zoom };
  }

  // Thumb-stick driving: the tank turns toward the stick and drives that way.
  // Pulling back behind the tank reverses instead of turning all the way round.
  private stickDrive(p: Tank, s: Stick): { throttle: number; turn: number } {
    if (s.mag === 0) return { throttle: 0, turn: 0 };
    const diff = wrapAngle(Math.atan2(s.y, s.x) - p.hull);
    if (Math.abs(diff) > 2.4) this.reversing = true;
    else if (Math.abs(diff) < 1.4) this.reversing = false;
    const err = this.reversing ? wrapAngle(diff + Math.PI) : diff;
    const throttle = s.mag * Math.max(0, Math.cos(err)) * (this.reversing ? -1 : 1);
    return { throttle, turn: clamp(err * 2.5, -1, 1) };
  }

  // Slow frames for a few seconds drop the render resolution half a step (down to 1x)
  private watchFrameRate(dt: number): void {
    if (dt > 1 / 45) this.slowTime += dt;
    else this.slowTime = Math.max(0, this.slowTime - dt * 0.5);
    if (this.slowTime < 3 || (this.dpr <= 1 && fxQuality.lite)) return;
    this.slowTime = 0;
    // First lighter effects, then a lower drawing resolution
    if (!fxQuality.lite) {
      fxQuality.lite = true;
      return;
    }
    this.maxDpr = Math.max(1, this.dpr - 0.5);
    this.resize();
  }

  private volumeAt(x: number, y: number): number {
    const p = this.player;
    if (!p) return 0;
    return clamp(1 - Math.hypot(x - p.x, y - p.y) / 1500, 0.05, 1);
  }

  // ---- Update ----

  update(dt: number): void {
    if (this.state === 'menu') {
      this.menuT += dt;
      return;
    }
    if (this.net === 'client') {
      this.updateClient(dt);
      return;
    }
    const me = this.me;
    if (this.state !== 'playing' || !me) return;
    const p = me.tank;
    this.elapsed += dt;
    this.watchFrameRate(dt);

    const mine = (this.local = this.readLocal(me, dt));
    for (const pl of this.pilots) {
      const t = pl.tank;
      if (t.alive) {
        const cmd = pl === me ? mine : pl.control === 'bot' ? this.botCommand(pl, dt) : pl.pending;
        this.applyCommand(pl, cmd, dt);
      }
      t.tick(dt);
      this.updateMagazine(pl, dt);
      pl.spawnShield = Math.max(0, pl.spawnShield - dt);
    }

    for (const e of this.enemies) {
      e.tick(dt);
      if (!e.alive || this.practice) continue;
      const cmd = this.brains.get(e.id)!.think(e, this.nearestPilot(e.x, e.y) ?? p, this.world, dt);
      e.drive(dt, cmd.throttle, cmd.turn, this.world);
      if (cmd.fire) this.fire(e, 'AP');
    }

    this.separateTanks();
    this.updateShells(dt);
    this.updatePickups(dt);
    this.fx.update(dt);
    this.emitSmoke(dt);
    this.updateVisibility();
    this.pruneWrecks();

    if (this.practice) {
      this.updatePractice(dt);
    } else if (this.versus) {
      this.updateMatch(dt);
    } else {
      this.updateWaves(dt);
      if (!this.pilots.some((pl) => pl.tank.alive)) {
        if (this.deathTimer === 0) this.sfx.engineStop();
        this.deathTimer += dt;
        if (this.deathTimer > 2.2) this.end(false);
      }
    }
    this.updateCamera(dt, this.aimPoint());
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    this.shakeT += dt;
    this.hud.update(this, dt);
    if (this.net === 'host') {
      this.sendClock += dt;
      if (this.sendClock >= 1 / SNAPSHOT_HZ) this.sendSnapshot();
    }
  }

  // This screen's controls, turned into a command like any other pilot's
  private readLocal(me: Pilot, dt: number): Command {
    const inp = this.input, p = me.tank;
    let ammo = this.wantAmmo;
    let power = this.wantPower;
    this.wantAmmo = this.wantPower = null;
    if (inp.consume('1')) ammo = 'AP';
    if (inp.consume('2')) ammo = 'HE';
    if (inp.consume('q')) ammo = me.selected === 'AP' ? 'HE' : 'AP';
    for (const k of POWER_ORDER) if (inp.consume(POWERUPS[k].key)) power = k;

    const touch = this.stick;
    if (touch && touch.aim.mag > 0) {
      // Ease toward the stick: gentle near the centre, quicker out at the rim
      const want = Math.atan2(touch.aim.y, touch.aim.x);
      const k = 1 - Math.exp(-dt * (5 + 13 * touch.aim.mag) * settings.aimSpeed);
      this.aimAngle = wrapAngle(this.aimAngle + wrapAngle(want - this.aimAngle) * k);
    }
    if (!p.alive) return { ...IDLE, ammo };
    let throttle: number, turn: number;
    if (touch) ({ throttle, turn } = this.stickDrive(p, touch.move));
    else {
      throttle = (inp.down('w', 'arrowup') ? 1 : 0) - (inp.down('s', 'arrowdown') ? 1 : 0);
      turn = (inp.down('d', 'arrowright') ? 1 : 0) - (inp.down('a', 'arrowleft') ? 1 : 0);
    }
    const mw = this.aimPoint();
    // Mouse button or Space, or the aim stick pushed out to its rim
    const fire = touch ? touch.aim.mag >= settings.fireAt : inp.mouse.down || inp.down(' ');
    return { throttle, turn, aim: Math.atan2(mw.y - p.y, mw.x - p.x), fire, ammo, power };
  }

  // Bots hunt whoever on the other side is closest, preferring tanks they can see
  private botCommand(pl: Pilot, dt: number): Command {
    const t = pl.tank;
    pl.retarget -= dt;
    if (pl.retarget <= 0 || !pl.target?.alive) {
      pl.retarget = 0.6;
      pl.target = null;
      let best = Infinity;
      for (const f of this.foes(pl)) {
        let d = Math.hypot(f.x - t.x, f.y - t.y);
        if (!this.world.lineOfSight(t.x, t.y, f.x, f.y)) d += 600;
        if (d < best) {
          best = d;
          pl.target = f;
        }
      }
    }
    if (!pl.target) return IDLE;
    const c = pl.brain!.think(t, pl.target, this.world, dt);
    return { throttle: c.throttle, turn: c.turn, aim: null, fire: c.fire, ammo: null, power: null };
  }

  // The one place a command becomes tank movement, shell switches, power-ups and shots
  private applyCommand(pl: Pilot, cmd: Command, dt: number): void {
    const t = pl.tank;
    if (cmd.power) this.usePowerFor(pl, cmd.power);
    if (cmd.ammo && pl.ammo[cmd.ammo] > 0) pl.selected = cmd.ammo;
    const other: AmmoType = pl.selected === 'AP' ? 'HE' : 'AP';
    if (pl.ammo[pl.selected] === 0 && pl.ammo[other] > 0) pl.selected = other;
    if (pl.control === 'remote') {
      // A joined phone drives its own tank; take where it says it is
      const m = pl.move;
      if (m) {
        t.moveTo(m[0], m[1], m[2], m[4], this.world);
        this.world.resolveCircle(t, t.radius);
        t.turret = m[3];
      }
      // Shell switches and power-ups are one-offs
      pl.pending = { ...pl.pending, ammo: null, power: null };
    } else {
      t.drive(dt, cmd.throttle, cmd.turn, this.world);
    }
    if (pl === this.me) {
      this.sfx.engineUpdate(t.speed / t.spec.speed, Math.max(Math.abs(cmd.throttle), Math.abs(cmd.turn) * 0.6));
    }
    if (cmd.aim !== null) t.aim(cmd.aim, dt);
    const loaded = pl.selected === 'HE' || t.mag > 0;
    if (cmd.fire && loaded && t.reloadLeft <= 0 && pl.ammo[pl.selected] > 0) {
      pl.ammo[pl.selected]--;
      pl.shots++;
      this.fire(t, pl.selected, this.chamber(pl, pl.selected));
    }
  }

  private separateTanks(): void {
    const tanks = this.allTanks();
    for (let i = 0; i < tanks.length; i++) {
      for (let j = i + 1; j < tanks.length; j++) {
        const a = tanks[i], b = tanks[j];
        // Wrecks can be driven over, so loot under them is always reachable
        if (!a.alive || !b.alive) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const min = a.radius + b.radius;
        if (d >= min || d < 0.01) continue;
        const push = min - d;
        const ux = dx / d, uy = dy / d;
        const share = 0.5;
        if (a.alive) {
          a.x -= ux * push * share;
          a.y -= uy * push * share;
          this.world.resolveCircle(a, a.radius);
        }
        if (b.alive) {
          b.x += ux * push * share;
          b.y += uy * push * share;
          this.world.resolveCircle(b, b.radius);
        }
      }
    }
  }

  private emitSmoke(dt: number): void {
    this.smokeClock += dt;
    if (this.smokeClock < 0.12) return;
    this.smokeClock = 0;
    for (const t of this.allTanks()) {
      const burning = !t.alive && !t.fadeAt && this.elapsed - t.diedAt < 25;
      const damaged = t.alive && t.hp < t.spec.hp * 0.35;
      if (burning || damaged) this.fx.smoke(t.x + (Math.random() - 0.5) * 20, t.y + (Math.random() - 0.5) * 20);
      // A fresh wreck burns for a few seconds before it only smokes
      if (burning && this.elapsed - t.diedAt < 8) this.fx.flame(t.x + (Math.random() - 0.5) * 24, t.y + (Math.random() - 0.5) * 24);
    }
  }

  private updateVisibility(): void {
    const me = this.me!, p = me.tank;
    this.visible.clear();
    if (!p.alive) return;
    // Practice targets are never lost in the fog
    const scanning = me.buffs.scanner > 0 || this.practice;
    for (const e of this.foes(me)) {
      if (scanning || (Math.hypot(e.x - p.x, e.y - p.y) < p.spec.vision && this.world.lineOfSight(p.x, p.y, e.x, e.y))) {
        this.visible.add(e.id);
        this.seen.set(e.id, { x: e.x, y: e.y, t: this.elapsed });
      }
    }
  }

  private updateWaves(dt: number): void {
    const squad = this.pilots;
    if (this.intermission > 0) {
      this.intermission -= dt;
      if (this.shift) {
        const sh = this.shift;
        sh.t += dt;
        if (!sh.swapped && sh.t >= SHIFT_OUT) this.swapMap(sh.to);
        if (sh.t >= SHIFT_OUT + SHIFT_IN) this.shift = null;
      }
      if (this.intermission <= 0) this.spawnWave();
      return;
    }
    if (this.wave === 0 || !squad.some((pl) => pl.tank.alive) || this.enemies.some((e) => e.alive)) return;
    this.clearOldWrecks();
    const bonus = WAVE_COIN_BONUS * this.wave;
    const milestone = this.wave % MILESTONE.every === 0;
    for (const pl of squad) {
      const t = pl.tank;
      // Squadmates who went down come back beside someone still standing, half repaired
      if (!t.alive) this.revive(pl);
      else t.hp = Math.min(t.spec.hp, t.hp + t.spec.hp * 0.3);
      pl.ammo.AP = Math.min(MAX_AMMO.AP, pl.ammo.AP + 15);
      pl.ammo.HE = Math.min(MAX_AMMO.HE, pl.ammo.HE + 5);
      pl.coins += bonus + (milestone ? MILESTONE.coins : 0);
      if (milestone) pl.score += 100 * this.wave;
    }
    this.intermission = 6;
    this.ev({ k: 'snd', s: 'coin' });
    const back = squad.length > 1 ? ' · Downed tanks are back' : '';
    if (milestone) {
      this.ev({ k: 'snd', s: 'buy' });
      this.ev({ k: 'banner', t: `WAVE ${this.wave} SURVIVED`, s: `Milestone +${MILESTONE.coins + bonus} coins · Repairs +30% · Ammo resupplied${back}` });
    } else {
      this.ev({ k: 'banner', t: 'WAVE CLEAR', s: `Repairs +30% · Ammo resupplied · +${bonus} coins${back}` });
    }
    const next = (this.mapStart + mapForWave(this.wave + 1)) % MAPS.length;
    if (next !== this.mapIndex) {
      const seed = (Math.random() * 1e9) | 0;
      this.shift = { t: 0, to: next, swapped: false, seed };
      this.intermission = 9;
      this.ev({ k: 'shift', map: next, seed });
    }
  }

  // Back in the fight after a cleared wave, next to a squadmate who's still up
  private revive(pl: Pilot): void {
    const friend = this.pilots.find((o) => o.tank.alive) ?? pl;
    const rad = pl.spec.width * 0.55;
    let at = { x: friend.tank.x, y: friend.tank.y };
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * TAU, d = 90 + (k % 3) * 40;
      const x = friend.tank.x + Math.cos(a) * d, y = friend.tank.y + Math.sin(a) * d;
      if (x > rad && y > rad && x < WORLD_W - rad && y < WORLD_H - rad && this.world.circleFree(x, y, rad + 6)) {
        at = { x, y };
        break;
      }
    }
    this.wrecks.push(pl.tank);
    const ammo = { ...pl.ammo };
    pl.respawn(at.x, at.y, friend.tank.hull, ammo);
    pl.tank.hp = Math.round(pl.spec.hp * 0.5);
    pl.move = null;
    if (pl === this.me) this.aimAngle = pl.tank.turret;
  }

  // Rebuilds the battlefield under the fade; anything left on the ground is banked
  private swapMap(to: number): void {
    const sh = this.shift!;
    sh.swapped = true;
    // Anything left on the ground goes to whoever is nearest
    if (this.net !== 'client') {
      for (const k of this.pickups.list) {
        const pl = this.pilots.reduce((a, b) => (Math.hypot(b.tank.x - k.x, b.tank.y - k.y) < Math.hypot(a.tank.x - k.x, a.tank.y - k.y) ? b : a));
        this.collect(pl, k);
      }
    }
    this.pickups.clear();
    const spawn = { x: WORLD_W / 2, y: WORLD_H / 2 };
    this.mapIndex = to;
    this.world.generate(sh.seed, spawn, 220, MAPS[to]);
    this.world.decalWave = this.wave;
    this.placeSquad(spawn);
    this.wrecks = [];
    this.enemies = [];
    this.brains.clear();
    this.shells = [];
    this.fx = new Effects();
    this.seen.clear();
    this.visible.clear();
    this.cam.x = spawn.x - this.viewW / this.zoom / 2;
    this.cam.y = spawn.y - this.viewH / this.zoom / 2;
    this.clampCam();
    this.sfx.tab();
    this.hud.showBanner(MAPS[to].name.toUpperCase(), `New battlefield · ${MAPS[to].tagline}`);
  }

  // The squad, side by side around a point (the middle of a fresh map)
  private placeSquad(c: Vec): void {
    this.pilots.forEach((pl, i) => {
      const a = (i / Math.max(1, this.pilots.length)) * TAU - Math.PI / 2;
      const d = i === 0 ? 0 : 110;
      pl.tank.x = c.x + Math.cos(a) * d;
      pl.tank.y = c.y + Math.sin(a) * d;
      pl.tank.speed = 0;
      pl.tank.hull = pl.tank.turret = -Math.PI / 2;
      pl.move = null;
    });
  }

  // Tracks, craters and scorch marks last WRECK_WAVES waves, counting the one they came from
  private clearOldWrecks(): void {
    this.world.clearDecals(this.wave - WRECK_WAVES + 2);
  }

  // Wrecks burn for a while, fade, leave a scorch mark and are removed
  private pruneWrecks(): void {
    let gone = false;
    for (const e of [...this.enemies, ...this.wrecks]) {
      if (e.alive) continue;
      if (!e.fadeAt && this.elapsed - e.diedAt > WRECK_LIFE) {
        e.fadeAt = this.elapsed;
        this.world.scorch(e.x, e.y, e.hull, e.spec.length, e.spec.width);
      }
      if (e.fadeAt && this.elapsed - e.fadeAt > WRECK_FADE) gone = true;
    }
    if (!gone) return;
    const done = (e: Tank) => !e.alive && !!e.fadeAt && this.elapsed - e.fadeAt > WRECK_FADE;
    this.enemies = this.enemies.filter((e) => {
      if (done(e)) this.brains.delete(e.id);
      return !done(e);
    });
    this.wrecks = this.wrecks.filter((e) => !done(e));
  }

  private spawnWave(): void {
    this.wave++;
    this.world.decalWave = this.wave;
    // More players, more tanks (capped so phones keep up)
    const squad = this.pilots.length;
    const n = Math.min(24, Math.round(Math.min(2 + this.wave, 12) * (1 + 0.5 * (squad - 1))));
    // Past wave 10 enemies keep getting tougher so endless runs stay tense
    const tough = 1 + Math.max(0, this.wave - 10) * 0.06;
    for (let i = 0; i < n; i++) {
      const base = TANKS[this.pickKind(i)];
      const spec = tough > 1 ? { ...base, hp: Math.round(base.hp * tough) } : base;
      const pos = this.findSpawn(spec.width * 0.55);
      const t = this.nearestPilot(pos.x, pos.y);
      const e = new Tank(spec, 'enemy', pos.x, pos.y, t ? Math.atan2(t.y - pos.y, t.x - pos.x) : 0);
      this.enemies.push(e);
      this.brains.set(e.id, new Brain());
    }
    this.ev({ k: 'banner', t: `WAVE ${this.wave}`, s: `${n} enemy tanks inbound` });
  }

  private pickKind(i: number): TankId {
    const w = this.wave;
    if (w === 1) return 'hornet';
    if (w === 2) return i === 0 ? 'ridgeback' : 'hornet';
    const heavy = w >= 4 ? Math.min(0.35, 0.08 + (w - 4) * 0.05) : 0;
    const r = Math.random();
    if (r < heavy) return w >= 8 && Math.random() < 0.3 ? 'titan' : 'bulwark';
    if (r < heavy + 0.45) return w >= 6 && Math.random() < 0.3 ? 'lancer' : 'ridgeback';
    return 'hornet';
  }

  // ---- Hosting ----

  // Everything the joined phones need to draw this moment of the match
  private sendSnapshot(): void {
    this.sendClock = 0;
    const sc = this.match.score;
    const p: PilotState[] = this.pilots.map((pl) => {
      const t = pl.tank, b = pl.buffs, i = pl.inventory;
      return [
        pl.id, r1(t.x), r1(t.y), r3(t.hull), r3(t.turret), Math.round(t.speed), Math.round(t.hp), t.alive ? 1 : 0,
        pl.life, t.mag, t.magReload ? 1 : 0, r3(t.reloadLeft), r3(t.reloadTotal), r1(pl.spawnShield),
        r1(pl.respawnIn), pl.kills, pl.deaths, pl.score, pl.selected === 'AP' ? 0 : 1, pl.ammo.AP, pl.ammo.HE,
        r1(b.reload), r1(b.shield), r1(b.speed), r1(b.scanner),
        i.reload, i.shield, i.repair, i.speed, i.scanner, pl.coins,
      ];
    });
    this.hostOut?.({
      t: 's', e: r1(this.elapsed), tl: r1(this.match.timeLeft), sc: [sc.alpha, sc.bravo], p,
      sh: this.shells.map((s) => [r1(s.x), r1(s.y), Math.round(s.vx), Math.round(s.vy), s.ammo === 'HE' ? 1 : 0]),
      pk: this.pickups.list.map((k) => [k.kind, r1(k.x), r1(k.y), r1(this.elapsed - k.born)]),
      w: this.world.changes,
      ev: this.outbox,
      ...(this.waves
        ? {
            en: this.enemies.map((e): EnemyState => [
              e.id, e.spec.id, r1(e.x), r1(e.y), r3(e.hull), r3(e.turret), Math.round(e.hp), e.spec.hp, e.alive ? 1 : 0,
            ]),
            wv: [this.wave, r1(this.intermission)] as [number, number],
          }
        : {}),
    });
    this.outbox = [];
    this.world.changes = [];
  }

  // A joined phone's controls arrive here (by pilot id)
  remoteCommand(id: number, msg: Extract<ToHost, { t: 'cmd' }>): void {
    const pl = this.pilotById(id);
    if (!pl || pl.control !== 'remote') return;
    const [throttle, turn, aim, fire, ammo, power] = msg.c;
    // Keep any shell switch or power-up until the next tick uses it
    pl.pending = {
      throttle, turn, aim, fire: fire === 1,
      ammo: ammo || pl.pending.ammo, power: power || pl.pending.power,
    };
    // Position reports from before a respawn are stale, and so is one from before a
    // map change moved everyone (a jump no tank could drive)
    const far = Math.hypot(msg.m[0] - pl.tank.x, msg.m[1] - pl.tank.y) > 400;
    if (msg.l === pl.life && !far) pl.move = msg.m;
  }

  // A player left mid-match: a bot takes over their tank so the teams stay even
  remoteLeft(id: number): void {
    const pl = this.pilotById(id);
    if (!pl || pl.control !== 'remote') return;
    pl.control = 'bot';
    pl.bot = true;
    pl.brain = new Brain(BOT);
    pl.tune();
    pl.pending = IDLE;
    this.ev({ k: 'feed', m: `${pl.name} left`, d: 'a bot took over', g: '' });
    pl.name = `${pl.name} (bot)`;
  }

  // What every joining phone needs to build the same battle
  startMessage(you: number): Extract<ToClient, { t: 'start' }> {
    return {
      t: 'start', you, mode: this.mode as NetMode, seed: this.seed, map: this.mapIndex, size: this.match.size, limit: this.match.limit, time: this.match.timeLeft,
      pilots: this.pilots.map((pl) => ({
        id: pl.id, name: pl.name, team: pl.team, bot: pl.control === 'bot', spec: pl.spec, livery: pl.livery,
        x: pl.tank.x, y: pl.tank.y, a: pl.tank.hull,
      })),
    };
  }

  // ---- Joined ----

  // Build the battle another phone is running and take the seat it gave us
  startClient(msg: Extract<ToClient, { t: 'start' }>, inventory: Inventory): void {
    this.mode = msg.mode;
    this.net = 'client';
    this.mapIndex = msg.map;
    this.seed = msg.seed;
    this.world.generate(msg.seed, { x: WORLD_W / 2, y: WORLD_H / 2 }, 0, MAPS[msg.map]);
    this.world.track = false;
    this.world.keepDecals = false;
    this.pilots = msg.pilots.map((sp) => {
      const mine = sp.id === msg.you;
      const pl = new Pilot(sp.name, sp.team, mine ? 'local' : 'remote', sp.spec, sp.livery, mine ? inventory : { ...NO_ITEMS }, sp.x, sp.y, sp.a);
      pl.id = sp.id;
      pl.bot = sp.bot;
      return pl;
    });
    this.me = this.pilotById(msg.you) ?? this.pilots[0];
    this.match = { limit: msg.limit, timeLeft: msg.time, score: { alpha: 0, bravo: 0 }, size: msg.size };
    this.mapStart = msg.map;
    this.netState.clear();
    this.netEnemies.clear();
    this.sentAmmo = this.sentPower = null;
    this.begin();
    if (msg.mode === 'coop') this.hud.showBanner('CO-OP SURVIVAL', `${this.pilots.length} tanks in the squad · first wave incoming`);
    else this.matchBanner();
  }

  // Joined phones run no battle of their own: they drive their own tank, send
  // controls, and draw what the host reports
  private updateClient(dt: number): void {
    const me = this.me;
    if (this.state !== 'playing' || !me) return;
    const p = me.tank;
    this.elapsed += dt;
    this.watchFrameRate(dt);

    const cmd = (this.local = this.readLocal(me, dt));
    if (p.alive) {
      p.drive(dt, cmd.throttle, cmd.turn, this.world);
      if (cmd.aim !== null) p.aim(cmd.aim, dt);
      this.sfx.engineUpdate(p.speed / p.spec.speed, Math.max(Math.abs(cmd.throttle), Math.abs(cmd.turn) * 0.6));
    }
    this.sentAmmo = cmd.ammo ?? this.sentAmmo;
    this.sentPower = cmd.power ?? this.sentPower;
    this.sendClock += dt;
    if (this.sendClock >= 1 / COMMAND_HZ) {
      this.sendClock = 0;
      const c: PackedCommand = [
        r3(cmd.throttle), r3(cmd.turn), cmd.aim === null ? null : r3(cmd.aim), cmd.fire ? 1 : 0, this.sentAmmo ?? 0, this.sentPower ?? 0,
      ];
      this.clientOut?.({ t: 'cmd', c, m: [r1(p.x), r1(p.y), r3(p.hull), r3(p.turret), Math.round(p.speed)], l: me.life });
      this.sentAmmo = this.sentPower = null;
    }

    // Other tanks glide toward where the host last put them
    const k = 1 - Math.exp(-dt * 14);
    for (const pl of this.pilots) {
      const st = this.netState.get(pl.id);
      if (pl === me || !st) continue;
      const t = pl.tank;
      const far = Math.hypot(st[1] - t.x, st[2] - t.y) > 250;
      const x = far ? st[1] : t.x + (st[1] - t.x) * k;
      const y = far ? st[2] : t.y + (st[2] - t.y) * k;
      t.moveTo(x, y, t.hull + wrapAngle(st[3] - t.hull) * k, st[5], this.world);
      t.turret = wrapAngle(t.turret + wrapAngle(st[4] - t.turret) * k);
    }
    for (const { tank: t, st } of this.netEnemies.values()) {
      if (!t.alive) continue;
      const far = Math.hypot(st[2] - t.x, st[3] - t.y) > 250;
      t.moveTo(far ? st[2] : t.x + (st[2] - t.x) * k, far ? st[3] : t.y + (st[3] - t.y) * k, t.hull + wrapAngle(st[4] - t.hull) * k, 0, this.world);
      t.turret = wrapAngle(t.turret + wrapAngle(st[5] - t.turret) * k);
    }
    if (this.shift) {
      // Fading to the next battlefield along with the host
      const sh = this.shift;
      sh.t += dt;
      if (!sh.swapped && sh.t >= SHIFT_OUT) {
        this.swapMap(sh.to);
        this.netEnemies.clear();
      }
      if (sh.t >= SHIFT_OUT + SHIFT_IN) this.shift = null;
    }
    for (const s of this.shells) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    for (const pl of this.pilots) pl.tank.reloadLeft = Math.max(0, pl.tank.reloadLeft - dt * pl.tank.reloadRate);
    this.match.timeLeft = Math.max(0, this.match.timeLeft - dt);

    this.fx.update(dt);
    this.emitSmoke(dt);
    this.updateVisibility();
    this.pruneWrecks();
    this.updateCamera(dt, this.aimPoint());
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    this.shakeT += dt;
    this.hud.update(this, dt);
  }

  // The host's view of the match: positions, health, ammo, shells, drops and events
  applySnapshot(msg: Extract<ToClient, { t: 's' }>): void {
    if (this.net !== 'client' || this.state !== 'playing') return;
    const me = this.me!;
    for (const st of msg.p) {
      const pl = this.pilotById(st[0]);
      if (!pl) continue;
      this.netState.set(pl.id, st);
      if (st[8] !== pl.life) {
        // Respawned: the old hull stays as a wreck, the new tank starts at the base
        if (!pl.tank.alive) this.wrecks.push(pl.tank);
        pl.life = st[8];
        pl.tank = pl.makeTank(st[1], st[2], st[3]);
        pl.tank.turret = st[4];
        if (pl === me) this.aimAngle = st[4];
      }
      const t = pl.tank;
      if (t.alive && !st[7]) {
        t.alive = false;
        t.diedAt = this.elapsed;
        t.speed = 0;
      }
      t.hp = st[6];
      t.mag = st[9];
      t.magReload = st[10] === 1;
      t.reloadLeft = st[11];
      t.reloadTotal = st[12] || 1;
      pl.spawnShield = st[13];
      pl.respawnIn = st[14];
      pl.kills = st[15];
      pl.deaths = st[16];
      pl.score = st[17];
      pl.selected = st[18] ? 'HE' : 'AP';
      pl.ammo.AP = st[19];
      pl.ammo.HE = st[20];
      pl.buffs = { reload: st[21], shield: st[22], speed: st[23], scanner: st[24] };
      t.reloadRate = st[21] > 0 ? 2 : 1;
      if (pl === me) {
        // Write into the saved inventory so power-ups used or picked up stick
        const inv = me.inventory;
        inv.reload = st[25];
        inv.shield = st[26];
        inv.repair = st[27];
        inv.speed = st[28];
        inv.scanner = st[29];
      }
      pl.coins = st[30];
    }
    if (msg.wv) [this.wave, this.intermission] = msg.wv;
    if (msg.en) this.syncEnemies(msg.en);
    this.match.score = { alpha: msg.sc[0], bravo: msg.sc[1] };
    this.match.timeLeft = msg.tl;
    this.shells = msg.sh.map(([x, y, vx, vy, he]) => ({
      x, y, vx, vy, ammo: he ? 'HE' : 'AP', owner: me.tank, traveled: 0, alive: true,
    }));
    this.pickups.list = msg.pk.map(([kind, x, y, age]) => ({
      kind: kind as Pickup['kind'], value: 0, x, y, vx: 0, vy: 0, born: this.elapsed - age, alive: true,
    }));
    for (const w of msg.w) {
      if (w[0] === 'b') this.world.syncBlock(w[1], w[2], w[3]);
      else this.world.syncTree(w[1], w[2]);
    }
    for (const e of msg.ev) this.play(e);
  }

  // Co-op: AI tanks appear, move, burn out and disappear as the host reports them
  private syncEnemies(list: EnemyState[]): void {
    const live = new Set<number>();
    for (const st of list) {
      live.add(st[0]);
      let entry = this.netEnemies.get(st[0]);
      if (!entry) {
        const base = TANKS[st[1]];
        const t = new Tank(st[7] === base.hp ? base : { ...base, hp: st[7] }, 'enemy', st[2], st[3], st[4]);
        t.turret = st[5];
        entry = { tank: t, st };
        this.netEnemies.set(st[0], entry);
        this.enemies.push(t);
      }
      entry.st = st;
      const t = entry.tank;
      t.hp = st[6];
      if (t.alive && !st[8]) {
        t.alive = false;
        t.diedAt = this.elapsed;
        t.speed = 0;
      }
    }
    for (const [id, { tank }] of this.netEnemies) {
      if (live.has(id)) continue;
      this.netEnemies.delete(id);
      this.enemies = this.enemies.filter((e) => e !== tank);
    }
  }

  // The host called time: take the final scores and finish like any other match
  endFromHost(msg: Extract<ToClient, { t: 'end' }>): void {
    if (this.net !== 'client' || this.state !== 'playing') return;
    this.match.score = { alpha: msg.sc[0], bravo: msg.sc[1] };
    this.wave = msg.wave;
    for (const [id, kills, deaths, score, shots, hits, coins] of msg.r) {
      const pl = this.pilotById(id);
      if (!pl) continue;
      Object.assign(pl, { kills, deaths, score, shots, hits, coins });
    }
    this.end(this.waves ? false : this.iWon());
  }

  // The other phone went away mid-match
  connectionLost(): void {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    this.state = 'over';
    this.hud.show(false);
    this.sfx.engineStop();
  }

  // ---- Events ----

  // Something everyone in the match should see or hear: played here and, when
  // this phone runs a match for others, sent to them as well
  private ev(e: GameEvent): void {
    this.play(e);
    if (this.net === 'host') this.outbox.push(e);
  }

  // Shake the view; px is roughly how far a hit of that size throws it
  private kick(px: number): void {
    if (px > 0) this.trauma = Math.min(1, this.trauma + Math.sqrt(px / 16) * 0.8);
  }

  // Plays an event from this phone's point of view
  play(e: GameEvent): void {
    const myId = this.me?.id ?? -1;
    if (e.to && !e.to.includes(myId)) return;
    if (e.not && e.not.includes(myId)) return;
    const p = this.player;
    const near = (x: number, y: number, r: number) => (p ? Math.max(0, 1 - Math.hypot(p.x - x, p.y - y) / r) : 0);
    switch (e.k) {
      case 'fire': {
        this.fx.muzzle(e.x, e.y, e.a, e.w);
        this.sfx.fire(this.volumeAt(e.x, e.y), e.w);
        if (e.p === myId) this.kick(5);
        else {
          // A muzzle flash gives away a hidden tank's position
          const t = this.pilotById(e.p)?.tank;
          if (t && t.alive && !this.visible.has(t.id)) this.seen.set(t.id, { x: t.x, y: t.y, t: this.elapsed });
        }
        break;
      }
      case 'imp':
        this.fx.impact(e.x, e.y, e.m ?? (e.snd ? 'cover' : 'soft'));
        if (e.cr) this.world.crater(e.x, e.y, e.cr);
        if (e.snd) this.sfx.hit(this.volumeAt(e.x, e.y), e.m);
        break;
      case 'ric':
        this.fx.ricochet(e.x, e.y, e.a);
        this.sfx.ricochet(this.volumeAt(e.x, e.y));
        break;
      case 'boom':
        this.fx.explosion(e.x, e.y, 0.7);
        this.world.crater(e.x, e.y, 44);
        this.sfx.boom(this.volumeAt(e.x, e.y) * 0.6);
        this.kick(7 * near(e.x, e.y, 700));
        break;
      case 'kill':
        this.fx.explosion(e.x, e.y, 1.4);
        this.world.crater(e.x, e.y, 80);
        this.sfx.boom(this.volumeAt(e.x, e.y));
        this.kick(e.v === myId ? 16 : 9 * near(e.x, e.y, 900));
        break;
      case 'txt':
        this.fx.text(e.x, e.y, e.s, e.c);
        if (e.sh) this.kick(e.sh);
        break;
      case 'feed':
        this.hud.feed(e.m, e.d, e.g);
        break;
      case 'snd':
        this.sound(e.s);
        break;
      case 'face':
        if (p) p.lastHit = { face: e.f, t: this.elapsed };
        break;
      case 'banner':
        this.hud.showBanner(e.t, e.s);
        break;
      case 'shift':
        // The host fades itself; a joined phone follows along
        if (this.net === 'client') this.shift = { t: 0, to: e.map, swapped: false, seed: e.seed };
        break;
    }
  }

  private sound(s: Sound): void {
    if (s.startsWith('power:')) this.sfx.power(s.slice(6) as PowerKind);
    else if (s === 'ammoAP' || s === 'ammoHE') this.sfx.ammo(s === 'ammoAP' ? 'AP' : 'HE');
    else if (s === 'engineStop') this.sfx.engineStop();
    else this.sfx[s as 'coin' | 'buy' | 'item' | 'expire' | 'deny' | 'loaded' | 'drop']();
  }

  pilotById(id: number): Pilot | undefined {
    return this.pilots.find((pl) => pl.id === id);
  }

  // ---- Pickups ----

  private updatePickups(dt: number): void {
    for (const pl of this.pilots) {
      for (const b of TIMED_POWERS) {
        if (pl.buffs[b] <= 0) continue;
        pl.buffs[b] -= dt;
        if (pl.buffs[b] <= 0) {
          pl.buffs[b] = 0;
          this.ev({ k: 'snd', s: 'expire', to: [pl.id] });
          this.ev({ k: 'feed', m: `${POWERUPS[b].name} wore off`, d: '', g: '', to: [pl.id] });
        }
      }
      pl.tank.reloadRate = pl.buffs.reload > 0 ? 2 : 1;
      pl.tank.speedMul = (pl.control === 'bot' ? BOT.speed : 1) * (pl.buffs.speed > 0 ? SPEED_BOOST : 1);
    }
    // Anyone driving over a drop can take it; ammo only if their rack has room
    const grabbers = this.pilots.filter((pl) => pl.tank.alive && pl.control !== 'bot');
    const who = grabbers.map((pl) => ({
      x: pl.tank.x, y: pl.tank.y, reach: pl.tank.radius,
      canGrab: (k: Pickup) => (k.kind !== 'AP' && k.kind !== 'HE' ? true : pl.ammo[k.kind] < MAX_AMMO[k.kind]),
    }));
    for (const got of this.pickups.update(dt, this.elapsed, who)) this.collect(grabbers[got.by], got.pickup);
  }

  private collect(pl: Pilot, k: Pickup): void {
    const p = pl.tank, to = [pl.id];
    if (k.kind === 'coin') {
      pl.coins += k.value;
      this.ev({ k: 'snd', s: 'coin', to });
      this.ev({ k: 'txt', x: k.x, y: k.y - 14, s: `+${k.value}`, c: '#F0CB6A', to });
      return;
    }
    if (k.kind === 'AP' || k.kind === 'HE') {
      // Ammo is loaded on the spot, never stored
      const a = AMMO_PICKUP[k.kind];
      const got = Math.min(a.amount, MAX_AMMO[k.kind] - pl.ammo[k.kind]);
      pl.ammo[k.kind] += got;
      this.ev({ k: 'snd', s: k.kind === 'AP' ? 'ammoAP' : 'ammoHE', to });
      this.ev({ k: 'txt', x: p.x, y: p.y - 60, s: `+${got} ${k.kind}`, c: a.color, to });
      return;
    }
    const pw = POWERUPS[k.kind];
    // Bag full: use it on the spot instead of wasting it
    if (pl.inventory[k.kind] >= INVENTORY_MAX) {
      this.activate(pl, k.kind);
      return;
    }
    pl.inventory[k.kind]++;
    this.ev({ k: 'snd', s: 'item', to });
    this.ev({ k: 'txt', x: p.x, y: p.y - 60, s: `+1 ${pw.short}`, c: pw.color, to });
    const how = pl === this.me && !this.input.touch ? `press ${pw.key} to use` : 'tap its button to use';
    this.ev({ k: 'feed', m: `Picked up ${pw.name}`, d: how, g: '', to });
  }

  // Called from the HUD buttons: used on the next tick, like a hotkey
  usePower(k: PowerKind): void {
    if (this.state === 'playing') this.wantPower = k;
  }

  private usePowerFor(pl: Pilot, k: PowerKind): void {
    if (!pl.tank.alive) return;
    if (pl.inventory[k] <= 0 || !this.activate(pl, k)) {
      this.ev({ k: 'snd', s: 'deny', to: [pl.id] });
      return;
    }
    pl.inventory[k]--;
  }

  private activate(pl: Pilot, k: PowerKind): boolean {
    const p = pl.tank;
    const pw = POWERUPS[k];
    if (k === 'repair') {
      if (p.hp >= p.spec.hp) return false;
      p.hp = Math.min(p.spec.hp, p.hp + p.spec.hp * 0.25);
    } else {
      pl.buffs[k] = pw.duration;
    }
    this.ev({ k: 'snd', s: `power:${k}`, to: [pl.id] });
    this.ev({ k: 'txt', x: p.x, y: p.y - 60, s: pw.name.toUpperCase(), c: pw.color });
    return true;
  }

  // 1-in-3 chance, but never more than POWERUP_MAX_DRY kills in a row without one
  private rollPower(): PowerKind | null {
    if (this.dryKills < POWERUP_MAX_DRY && Math.random() > POWERUP_CHANCE) {
      this.dryKills++;
      return null;
    }
    this.dryKills = 0;
    return POWER_ORDER[Math.floor(Math.random() * POWER_ORDER.length)];
  }

  // Ammo crates turn up more often when the racks run low, mostly of the emptier type
  private rollAmmo(pl: Pilot): AmmoType | null {
    const ap = pl.ammo.AP / MAX_AMMO.AP, he = pl.ammo.HE / MAX_AMMO.HE;
    if (ap >= 1 && he >= 1) return null;
    const chance = Math.min(ap, he) < 0.35 ? AMMO_DROP_LOW : AMMO_DROP_CHANCE;
    if (Math.random() > chance) return null;
    if (ap >= 1) return 'HE';
    if (he >= 1) return 'AP';
    const lower: AmmoType = ap <= he ? 'AP' : 'HE';
    return Math.random() < 0.7 ? lower : lower === 'AP' ? 'HE' : 'AP';
  }


  // Somewhere along the map edge, well away from the player
  // The closest squad tank still in the fight (any tank if all are down)
  private nearestPilot(x: number, y: number): Tank | null {
    let best: Tank | null = null, d = Infinity;
    for (const pl of this.pilots) {
      const t = pl.tank;
      const dd = Math.hypot(t.x - x, t.y - y) + (t.alive ? 0 : 1e6);
      if (dd < d) {
        d = dd;
        best = t;
      }
    }
    return best;
  }

  private findSpawn(rad: number): Vec {
    const m = 90;
    for (let k = 0; k < 300; k++) {
      const side = Math.floor(Math.random() * 4);
      const x = side === 0 ? m : side === 1 ? WORLD_W - m : m + Math.random() * (WORLD_W - 2 * m);
      const y = side === 2 ? m : side === 3 ? WORLD_H - m : m + Math.random() * (WORLD_H - 2 * m);
      if (this.pilots.some((pl) => Math.hypot(x - pl.tank.x, y - pl.tank.y) < 750) || !this.world.circleFree(x, y, rad + 6)) continue;
      if (this.enemies.some((e) => Math.hypot(e.x - x, e.y - y) < 120)) continue;
      return { x, y };
    }
    return { x: m, y: m };
  }

  // A clear spot in this team's half, Alpha in the west and Bravo in the east,
  // facing the middle and away from any enemy tank
  private teamSpawn(team: string, rad: number): { x: number; y: number; angle: number } {
    const west = team === 'alpha';
    const m = 90;
    for (let k = 0; k < 400; k++) {
      const depth = k < 200 ? 380 : 700;
      const x = west ? m + Math.random() * depth : WORLD_W - m - Math.random() * depth;
      const y = m + Math.random() * (WORLD_H - 2 * m);
      if (!this.world.circleFree(x, y, rad + 8)) continue;
      if (this.pilots.some((pl) => pl.tank.alive && pl.tank.team !== team && Math.hypot(pl.tank.x - x, pl.tank.y - y) < 450)) continue;
      if (this.pilots.some((pl) => pl.tank.alive && Math.hypot(pl.tank.x - x, pl.tank.y - y) < 70)) continue;
      return { x, y, angle: west ? 0 : Math.PI };
    }
    return { x: west ? m : WORLD_W - m, y: WORLD_H / 2, angle: west ? 0 : Math.PI };
  }

  // Team Deathmatch: respawns, the clock and the kill target
  private updateMatch(dt: number): void {
    const me = this.me!;
    for (const pl of this.pilots) {
      if (pl.tank.alive) continue;
      pl.respawnIn -= dt;
      if (pl.respawnIn > 0) continue;
      // The burnt-out hull stays behind for a few seconds; the pilot gets a new tank
      this.wrecks.push(pl.tank);
      const at = this.spawnFor(pl);
      pl.respawn(at.x, at.y, at.angle, pl.control === 'bot' ? { AP: 999, HE: 0 } : START_AMMO);
      pl.spawnShield = MATCH.spawnShield;
      pl.move = null;
      if (pl === me) {
        this.deathTimer = 0;
        this.aimAngle = at.angle;
        this.ev({ k: 'feed', m: 'Back in the fight', d: 'spawn shield for 2 s', g: '', to: [me.id] });
      }
    }
    this.match.timeLeft = Math.max(0, this.match.timeLeft - dt);
    const sc = this.match.score;
    const top = Math.max(...this.pilots.map((pl) => pl.kills));
    const reached = this.mode === 'ffa' ? top >= this.match.limit : sc.alpha >= this.match.limit || sc.bravo >= this.match.limit;
    if (reached || this.match.timeLeft <= 0) this.end(this.iWon());
  }

  // Team Deathmatch: your team ahead. Free-for-all: more kills than anyone else.
  private iWon(): boolean {
    const me = this.me!;
    if (this.mode === 'ffa') return this.pilots.every((pl) => pl === me || pl.kills < me.kills);
    const sc = this.match.score;
    return sc[me.team] > sc[me.team === 'alpha' ? 'bravo' : 'alpha'];
  }

  // Where this pilot's tank (re)enters: their team's half, or anywhere in free-for-all
  private spawnFor(pl: Pilot): { x: number; y: number; angle: number } {
    const rad = pl.spec.width * 0.55;
    if (this.mode !== 'ffa') return this.teamSpawn(pl.team, rad);
    const m = 120;
    for (let k = 0; k < 400; k++) {
      const x = m + Math.random() * (WORLD_W - 2 * m), y = m + Math.random() * (WORLD_H - 2 * m);
      if (!this.world.circleFree(x, y, rad + 8)) continue;
      // Further from everyone at first, relaxing if the map is crowded
      const keep = k < 250 ? 650 : 350;
      if (this.pilots.some((o) => o !== pl && o.tank.alive && Math.hypot(o.tank.x - x, o.tank.y - y) < keep)) continue;
      return { x, y, angle: Math.atan2(WORLD_H / 2 - y, WORLD_W / 2 - x) };
    }
    return { x: WORLD_W / 2, y: WORLD_H / 2, angle: 0 };
  }

  // Free-for-all standings: your place, counting ties as sharing the higher place
  place(): [number, number] {
    const me = this.me!;
    return [1 + this.pilots.filter((pl) => pl.kills > me.kills).length, this.pilots.length];
  }

  // ---- Combat ----

  // How long until the player's next shot: a short gap inside an AP magazine,
  // a full reload after the last round or after any HE shell
  private chamber(pl: Pilot, ammo: AmmoType): number {
    const p = pl.tank;
    p.idle = 0;
    p.topUp = 0;
    if (ammo === 'HE') return p.spec.reload;
    p.mag--;
    if (p.mag > 0) return magazineGap(p.spec.reload);
    p.magReload = true;
    return p.spec.reload;
  }

  private updateMagazine(pl: Pilot, dt: number): void {
    const p = pl.tank;
    if (!p.alive) return;
    const room = Math.min(AP_MAGAZINE.size, pl.ammo.AP);
    p.mag = Math.min(p.mag, pl.ammo.AP);
    if (p.magReload) {
      if (p.reloadLeft > 0) return;
      p.magReload = false;
      p.mag = room;
      if (p.mag > 0) this.ev({ k: 'snd', s: 'loaded', to: [pl.id] });
      return;
    }
    if (p.reloadLeft > 0) return;
    // Empty with rounds in reserve (e.g. after picking up a crate): load a fresh magazine
    if (p.mag === 0 && room > 0) {
      p.magReload = true;
      p.reloadTotal = p.reloadLeft = p.spec.reload;
      return;
    }
    // A part-used magazine refills a round at a time while the gun is quiet
    p.idle += dt;
    if (p.mag >= room || p.idle < AP_MAGAZINE.idle) return;
    p.topUp += dt * p.reloadRate;
    if (p.topUp >= p.spec.reload / AP_MAGAZINE.size) {
      p.topUp = 0;
      p.mag++;
    }
  }

  private fire(t: Tank, ammo: AmmoType, reload?: number): void {
    const a = AMMO[ammo];
    const m = t.muzzle();
    this.shells.push({
      x: m.x, y: m.y,
      vx: Math.cos(t.turret) * a.speed, vy: Math.sin(t.turret) * a.speed,
      ammo, owner: t, traveled: 0, alive: true,
    });
    t.reloadTotal = reload ?? t.spec.reload * (t.team === 'enemy' ? ENEMY.reloadMul : 1);
    t.reloadLeft = t.reloadTotal;
    t.speed -= 25;
    // Gun weight shapes the sound: the Hornet cracks, the Titan booms
    const w = Math.round(clamp((t.spec.damage - 110) / 370, 0, 1) * 100) / 100;
    this.ev({ k: 'fire', x: m.x, y: m.y, a: t.turret, p: t.pilot?.id ?? 0, w });
    // A muzzle flash gives away a hidden Survival enemy (pilots are handled in play)
    if (!t.pilot && !this.visible.has(t.id)) this.seen.set(t.id, { x: t.x, y: t.y, t: this.elapsed });
  }

  private updateShells(dt: number): void {
    const tanks = this.allTanks();
    for (const s of this.shells) {
      const range = AMMO[s.ammo].range;
      const step = Math.hypot(s.vx, s.vy) * dt;
      const n = Math.max(1, Math.ceil(step / 8));
      const sx = (s.vx * dt) / n, sy = (s.vy * dt) / n;
      for (let i = 0; i < n && s.alive; i++) {
        s.x += sx;
        s.y += sy;
        s.traveled += step / n;
        if (s.x < 0 || s.y < 0 || s.x >= WORLD_W || s.y >= WORLD_H || s.traveled > range) {
          s.alive = false;
          if (s.ammo === 'HE') this.explode(s, null);
          break;
        }
        const b = this.world.blockAt(s.x, s.y);
        if (b) {
          this.hitBlock(s, b);
          break;
        }
        const tree = this.world.treeAt(s.x, s.y);
        if (tree) {
          this.hitTree(s, tree);
          break;
        }
        for (const t of tanks) {
          if (t === s.owner || (t.alive && t.team === s.owner.team)) continue;
          if (t.containsPoint(s.x, s.y, 2)) {
            this.hitTank(s, t);
            break;
          }
        }
      }
    }
    this.shells = this.shells.filter((s) => s.alive);
  }

  private hitBlock(s: Shell, b: Block): void {
    s.alive = false;
    const destroyed = this.world.damageBlock(b, AMMO[s.ammo].blockDmg);
    if (destroyed && s.owner.pilot) s.owner.pilot.score += 5;
    if (s.ammo === 'HE') this.explode(s, null);
    else this.ev({ k: 'imp', x: s.x, y: s.y, cr: 16, snd: 1 });
  }

  private hitTree(s: Shell, tree: Tree): void {
    s.alive = false;
    this.world.damageTree(tree, s.ammo === 'HE' ? 200 : 40);
    if (s.ammo === 'HE') this.explode(s, null);
    else this.ev({ k: 'imp', x: s.x, y: s.y });
  }

  private hitTank(s: Shell, t: Tank): void {
    s.alive = false;
    if (!t.alive) {
      if (s.ammo === 'HE') this.explode(s, null);
      else this.ev({ k: 'imp', x: s.x, y: s.y });
      return;
    }
    const res = resolveHit(s.x, s.y, s.vx, s.vy, s.ammo, s.owner, t);
    const shooter = s.owner.pilot, victim = t.pilot;
    // Pilot ids for texts only the shooter and the tank hit should see (0 = Survival AI)
    const sid = shooter?.id ?? 0, vid = victim?.id ?? 0;

    if (res.kind === 'ricochet') {
      this.ev({ k: 'ric', x: s.x, y: s.y, a: Math.atan2(-s.vy, -s.vx) });
      this.ev({ k: 'txt', x: s.x, y: s.y - 20, s: 'RICOCHET', c: '#D8D4C0', to: [sid, vid] });
    } else if (res.kind === 'nopen' && s.ammo === 'AP') {
      this.ev({ k: 'imp', x: s.x, y: s.y, snd: 1, m: 'nopen' });
      this.ev({ k: 'txt', x: s.x, y: s.y - 20, s: 'NO PEN', c: '#D8D4C0', to: [sid, vid] });
    } else {
      this.ev({ k: 'imp', x: s.x, y: s.y, snd: 1, m: 'pen' });
    }

    if (shooter && res.damage > 0) {
      shooter.hits++;
      const where = res.face === 'rear' ? ' REAR' : res.face === 'front' ? '' : ' SIDE';
      this.ev({ k: 'txt', x: t.x, y: t.y - 46, s: `-${res.damage}${where}`, c: res.kind === 'pen' ? '#F0CB6A' : '#FFB27A', to: [sid] });
    }
    if (victim) {
      this.ev({ k: 'face', f: res.face, to: [vid] });
      if (res.damage > 0) {
        const shielded = victim.buffs.shield > 0 || victim.spawnShield > 0;
        const shown = victim.spawnShield > 0 ? 0 : shielded ? Math.round(res.damage * (1 - SHIELD_BLOCK)) : res.damage;
        this.ev({ k: 'txt', x: t.x, y: t.y - 46, s: `-${shown}${shielded ? ' SHIELDED' : ''}`, c: shielded ? '#9AD4F2' : '#FF8A6A', sh: 10, to: [vid] });
      }
    }
    if (res.damage > 0) this.damage(t, res.damage, s.owner, res.face);
    if (s.ammo === 'HE') this.explode(s, t);
  }

  private explode(s: Shell, direct: Tank | null): void {
    const a = AMMO[s.ammo];
    const p = this.player!;
    this.ev({ k: 'boom', x: s.x, y: s.y });
    const broken = this.world.damageArea(s.x, s.y, a.splash, a.blockDmg * 0.6);
    if (s.owner.pilot) s.owner.pilot.score += broken * 5;
    for (const t of this.allTanks()) {
      if (!t.alive || t === direct || t.team === s.owner.team) continue;
      if (Math.hypot(t.x - s.x, t.y - s.y) < a.splash + t.radius) {
        const dmg = Math.round(s.owner.spec.damage * 0.15 * (s.owner.team === 'enemy' ? ENEMY.damageMul : s.owner.damageMul));
        this.damage(t, dmg, s.owner, null);
      }
    }
  }

  private damage(t: Tank, dmg: number, killer: Tank, face: Face | null): void {
    if (!t.alive) return;
    const pl = t.pilot;
    if (pl && pl.spawnShield > 0) return; // fresh spawns can't be spawn-killed
    if (pl && pl.buffs.shield > 0) dmg = Math.round(dmg * (1 - SHIELD_BLOCK));
    t.hp -= dmg;
    if (t.hp <= 0) this.kill(t, killer, face);
  }

  private kill(t: Tank, killer: Tank, face: Face | null): void {
    const p = this.player!;
    t.alive = false;
    t.hp = 0;
    t.speed = 0;
    t.diedAt = this.elapsed;
    t.diedWave = this.wave;
    this.ev({ k: 'kill', x: t.x, y: t.y, v: t.pilot?.id ?? 0 });
    this.seen.delete(t.id);
    this.visible.delete(t.id);
    if (this.versus) {
      this.killInMatch(t, killer, face);
      return;
    }
    if (t.team === 'enemy') {
      const by = killer.pilot;
      const power = this.rollPower();
      const ammo = this.rollAmmo(by ?? this.me!);
      // Practice pays nothing, but still shows what a kill can drop
      this.pickups.drop(t.x, t.y, this.practice ? 0 : t.spec.coins, power, ammo, this.elapsed);
      if (power) {
        this.ev({ k: 'snd', s: 'drop' });
        this.ev({ k: 'feed', m: `${POWERUPS[power].name} dropped`, d: 'drive over it to collect', g: '' });
      }
      if (by) {
        // Flanking pays
        const bonus = face === 'rear' ? 100 : face === 'left' || face === 'right' ? 50 : 0;
        const gain = t.spec.score + bonus;
        by.score += gain;
        by.kills++;
        this.ev({ k: 'feed', m: `Destroyed ${t.spec.name}`, d: face ? FACE_LABEL[face] : 'splash', g: `+${gain}`, to: [by.id] });
      }
    } else if (t.pilot) {
      const v = t.pilot;
      v.deaths++;
      this.ev({ k: 'snd', s: 'engineStop', to: [v.id] });
      const back = this.mode === 'coop' && this.pilots.some((pl) => pl.tank.alive);
      this.ev({ k: 'feed', m: 'Your tank was destroyed', d: back ? 'back when the wave is cleared' : `by ${killer.spec.name}`, g: '', to: [v.id] });
      this.ev({ k: 'feed', m: `${v.name} is down`, d: 'clear the wave to bring them back', g: '', not: [v.id] });
    }
  }

  // Team Deathmatch kill: team score, the kill feed, a respawn timer, maybe a drop
  private killInMatch(t: Tank, killer: Tank, face: Face | null): void {
    const victim = t.pilot!, by = killer.pilot;
    victim.deaths++;
    victim.respawnIn = MATCH.respawn;
    if (by && by.team !== victim.team) {
      by.kills++;
      const bonus = face === 'rear' ? 100 : face === 'left' || face === 'right' ? 50 : 0;
      by.score += 100 + bonus;
      this.match.score[by.team] = (this.match.score[by.team] ?? 0) + 1;
    }
    // The same kill reads differently for the killer, the victim and everyone else
    const bid = by?.id ?? 0;
    const gain = 100 + (face === 'rear' ? 100 : face === 'left' || face === 'right' ? 50 : 0);
    this.ev({ k: 'feed', m: `You destroyed ${victim.name}`, d: face ? FACE_LABEL[face] : 'splash', g: `+${gain}`, to: [bid] });
    this.ev({ k: 'snd', s: 'engineStop', to: [victim.id] });
    this.ev({ k: 'feed', m: `${by?.name ?? 'Someone'} destroyed you`, d: `respawning in ${MATCH.respawn} s`, g: '', to: [victim.id] });
    this.ev({ k: 'feed', m: `${by?.name ?? '?'} destroyed ${victim.name}`, d: '', g: '', not: [bid, victim.id] });
    // Sometimes leaves a crate or a power-up behind
    const ammo: AmmoType | null = Math.random() < MATCH.dropAmmo ? (Math.random() < 0.65 ? 'AP' : 'HE') : null;
    const power = Math.random() < MATCH.dropPower ? POWER_ORDER[Math.floor(Math.random() * POWER_ORDER.length)] : null;
    if (ammo || power) this.pickups.drop(t.x, t.y, 0, power, ammo, this.elapsed);
  }

  private end(won: boolean): void {
    if (this.state !== 'playing') return;
    if (this.net === 'host') {
      // Final scores to every phone; each works out its own pay
      this.sendSnapshot();
      const sc = this.match.score;
      this.hostOut?.({
        t: 'end', sc: [sc.alpha, sc.bravo], wave: this.wave,
        r: this.pilots.map((pl) => [pl.id, pl.kills, pl.deaths, pl.score, pl.shots, pl.hits, pl.coins]),
      });
    }
    this.state = 'over';
    this.hud.show(false);
    this.onEnd(this.stats(won));
  }

  // Leaving a Survival run mid-battle still counts and keeps the coins picked up;
  // leaving a team match early forfeits it with nothing paid
  forfeit(): RunStats | null {
    if ((this.state !== 'playing' && this.state !== 'paused') || !this.player) return null;
    if (this.versus || this.wave === 0 || this.practice) {
      this.state = 'over';
      return null;
    }
    this.state = 'over';
    return this.stats(false);
  }

  private stats(won: boolean): RunStats {
    const me = this.me!;
    const tdm = this.mode === 'tdm';
    if (this.versus) {
      // Match pay: per kill, plus a bonus for winning
      this.coins += me.kills * MATCH.coinsPerKill + (won ? MATCH.winCoins : MATCH.playCoins);
    }
    const other = me.team === 'alpha' ? 'bravo' : 'alpha';
    return {
      mode: this.mode,
      won,
      deaths: me.deaths,
      teams: tdm ? [this.match.score[me.team], this.match.score[other]] : null,
      place: this.mode === 'ffa' ? this.place() : null,
      tank: this.player!.spec.name,
      score: this.score,
      wave: this.wave,
      kills: this.kills,
      accuracy: me.shots ? me.hits / me.shots : 0,
      time: this.elapsed,
      coins: this.coins,
      shots: me.shots,
      hits: me.hits,
      map: this.world.biome.name,
    };
  }

  // ---- Camera ----

  private updateCamera(dt: number, mw: Vec): void {
    const p = this.player!;
    const vw = this.viewW / this.zoom, vh = this.viewH / this.zoom;
    // Lean the view toward where the player is aiming
    const tx = p.x + clamp((mw.x - p.x) * 0.22, -180, 180) - vw / 2;
    const ty = p.y + clamp((mw.y - p.y) * 0.22, -120, 120) - vh / 2;
    const k = 1 - Math.exp(-dt * 6);
    this.cam.x += (tx - this.cam.x) * k;
    this.cam.y += (ty - this.cam.y) * k;
    this.clampCam();
  }

  // In battle the view may run past the map edges by the size of the HUD on that
  // side, so a tank by the edge is never hidden under a panel or button
  private clampCam(): void {
    const z = this.zoom, vw = this.viewW / z, vh = this.viewH / z;
    const m = this.state === 'menu' ? { l: 0, r: 0, t: 0, b: 0 } : this.input.touch ? HUD_EDGE.touch : HUD_EDGE.desk;
    const l = m.l / z, r = m.r / z, t = m.t / z, b = m.b / z;
    this.cam.x = vw >= WORLD_W + l + r ? (WORLD_W - vw) / 2 : clamp(this.cam.x, -l, WORLD_W - vw + r);
    this.cam.y = vh >= WORLD_H + t + b ? (WORLD_H - vh) / 2 : clamp(this.cam.y, -t, WORLD_H - vh + b);
  }

  // ---- Render ----

  render(): void {
    const ctx = this.ctx, z = this.zoom, d = this.dpr;
    const screen = () => ctx.setTransform(d, 0, 0, d, 0, 0);
    screen();
    ctx.fillStyle = '#12150E';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    if (this.state === 'menu') {
      const vw = this.viewW / z, vh = this.viewH / z;
      this.cam.x = WORLD_W / 2 - vw / 2 + Math.sin(this.menuT * 0.06) * 500;
      this.cam.y = WORLD_H / 2 - vh / 2 + Math.cos(this.menuT * 0.045) * 300;
      this.clampCam();
    }

    const amp = 8 * this.trauma * this.trauma * settings.shake, st = this.shakeT * 30;
    const sx = amp * Math.sin(st * 1.7), sy = amp * Math.sin(st * 2.3 + 1);
    const worldTransform = () => ctx.setTransform(z * d, 0, 0, z * d, (-this.cam.x * z + sx) * d, (-this.cam.y * z + sy) * d);
    worldTransform();
    const view: View = { x: this.cam.x, y: this.cam.y, w: this.viewW / z, h: this.viewH / z };
    this.world.drawGround(ctx, view);
    this.fx.drawGround(ctx);
    this.world.drawBlocks(ctx, view);
    if (this.state !== 'menu') {
      // The map's edge, for when the view runs past it
      ctx.strokeStyle = 'rgba(227,179,65,0.35)';
      ctx.lineWidth = 4 / z;
      ctx.strokeRect(0, 0, WORLD_W, WORLD_H);
    }
    for (const e of [...this.enemies, ...this.wrecks]) {
      if (e.alive) continue;
      ctx.globalAlpha = e.fadeAt ? clamp(1 - (this.elapsed - e.fadeAt) / WRECK_FADE, 0, 1) : 1;
      e.draw(ctx);
    }
    ctx.globalAlpha = 1;
    this.world.drawTrees(ctx, view);

    const p = this.player;
    if (this.state === 'menu' || !p) return;

    // Pilots: yourself and your team always, the other side only when spotted
    const me = this.me!;
    for (const pl of this.pilots) {
      const t = pl.tank;
      if (pl !== me && t.alive && pl.team !== me.team && !this.visible.has(t.id)) continue;
      t.draw(ctx);
      if (!t.alive) continue;
      if (pl.buffs.speed > 0) this.drawSpeedTrail(ctx, t);
      if (pl.buffs.shield > 0 || pl.spawnShield > 0) this.drawShield(ctx, t, Math.max(pl.buffs.shield, pl.spawnShield));
      if (pl !== me) this.drawTag(ctx, pl, pl.team === me.team);
    }
    for (const e of this.enemies) {
      if (e.alive && this.visible.has(e.id)) {
        e.draw(ctx);
        this.drawEnemyBar(ctx, e);
      }
    }
    this.drawShells(ctx);
    this.fx.draw(ctx);

    // Fog of war: everything past the player's vision fades to dark
    screen();
    const px = (p.x - this.cam.x) * z + sx, py = (p.y - this.cam.y) * z + sy;
    const r = p.spec.vision * z;
    const fog = ctx.createRadialGradient(px, py, r * 0.78, px, py, r * 1.02);
    fog.addColorStop(0, 'rgba(8,10,6,0)');
    fog.addColorStop(1, 'rgba(8,10,6,0.82)');
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    this.drawSightings(ctx, sx, sy);
    if (p.alive && this.buffs.scanner > 0) this.drawScanner(ctx, px, py);

    worldTransform();
    // Above the fog so a drop is never lost in the dark
    this.pickups.draw(ctx, this.elapsed);
    this.fx.drawTexts(ctx);
    screen();
    if (this.state === 'playing' && p.alive) this.drawCrosshair(ctx);
    if (this.shift) {
      const t = this.shift.t;
      ctx.fillStyle = `rgba(8,10,6,${t < SHIFT_OUT ? t / SHIFT_OUT : Math.max(0, 1 - (t - SHIFT_OUT) / SHIFT_IN)})`;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }
  }

  private drawShield(ctx: CanvasRenderingContext2D, p: Tank, left: number): void {
    // Flicker as it runs out
    if (left < 2 && Math.floor(left * 10) % 2 === 0) return;
    const r = p.spec.length * 0.62 + Math.sin(this.elapsed * 6) * 2;
    const g = ctx.createRadialGradient(p.x, p.y, r * 0.6, p.x, p.y, r);
    g.addColorStop(0, 'rgba(93,183,232,0)');
    g.addColorStop(1, 'rgba(93,183,232,0.28)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(154,212,242,0.8)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 6]);
    ctx.lineDashOffset = -this.elapsed * 30;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawSpeedTrail(ctx: CanvasRenderingContext2D, p: Tank): void {
    if (Math.abs(p.speed) < 30) return;
    const back = p.speed > 0 ? p.hull + Math.PI : p.hull;
    const c = Math.cos(back), s = Math.sin(back);
    const ox = -s, oy = c; // sideways
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      const start = p.spec.length * 0.55 + ((this.elapsed * 300 + i * 40) % 30);
      const len = 18 + Math.abs(p.speed) * 0.08;
      const x = p.x + c * start + ox * i * p.spec.width * 0.32;
      const y = p.y + s * start + oy * i * p.spec.width * 0.32;
      ctx.strokeStyle = `rgba(79,214,196,${0.55 - Math.abs(i) * 0.15})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + c * len, y + s * len);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  // Radar sweep plus a pointer at the edge of the screen for each enemy out of view
  private drawScanner(ctx: CanvasRenderingContext2D, px: number, py: number): void {
    const z = this.zoom;
    const t = (this.elapsed * 0.9) % 1;
    const r = 60 + t * Math.max(this.viewW, this.viewH) * 0.7;
    ctx.strokeStyle = `rgba(180,140,242,${0.5 * (1 - t)})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.stroke();

    ctx.font = '700 11px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    const m = 40;
    for (const e of this.foes(this.me!)) {
      const ex = (e.x - this.cam.x) * z, ey = (e.y - this.cam.y) * z;
      if (ex > 0 && ey > 0 && ex < this.viewW && ey < this.viewH) continue;
      const a = Math.atan2(ey - py, ex - px);
      // Where the line from the player to the enemy leaves the screen
      const kx = Math.cos(a) > 0 ? (this.viewW - m - px) / Math.cos(a) : (m - px) / Math.cos(a);
      const ky = Math.sin(a) > 0 ? (this.viewH - m - py) / Math.sin(a) : (m - py) / Math.sin(a);
      const k = Math.min(Math.abs(kx), Math.abs(ky));
      const x = px + Math.cos(a) * k, y = py + Math.sin(a) * k;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = '#B48CF2';
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-6, -9);
      ctx.lineTo(-6, 9);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      const dist = Math.round(Math.hypot(e.x - this.player!.x, e.y - this.player!.y));
      ctx.fillStyle = '#D9C6FA';
      ctx.fillText(`${(e.pilot?.name ?? e.spec.name).toUpperCase()} ${dist} m`, x - Math.cos(a) * 62, y - Math.sin(a) * 26 + 4);
    }
  }

  // Name and health over another player's tank: blue for your team, orange for theirs
  private drawTag(ctx: CanvasRenderingContext2D, pl: Pilot, friend: boolean): void {
    const t = pl.tank;
    const w = 56, x = t.x - w / 2, y = t.y - t.spec.width * 0.5 - 22;
    const name = pl.name.toUpperCase();
    ctx.font = '700 11px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText(name, t.x + 1, y - 5);
    ctx.fillStyle = friend ? '#9AD4F2' : '#FFB27A';
    ctx.fillText(name, t.x, y - 6);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x, y, w, 5);
    ctx.fillStyle = friend ? '#5DB7E8' : '#F2843A';
    ctx.fillRect(x, y, (w * Math.max(0, t.hp)) / t.spec.hp, 5);
  }

  private drawEnemyBar(ctx: CanvasRenderingContext2D, e: Tank): void {
    const w = 56, x = e.x - w / 2, y = e.y - e.spec.width * 0.5 - 22;
    ctx.font = '700 11px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText(e.spec.name.toUpperCase(), e.x + 1, y - 5);
    ctx.fillStyle = '#FFB27A';
    ctx.fillText(e.spec.name.toUpperCase(), e.x, y - 6);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x, y, w, 5);
    ctx.fillStyle = '#F2843A';
    ctx.fillRect(x, y, (w * e.hp) / e.spec.hp, 5);
  }

  private drawShells(ctx: CanvasRenderingContext2D): void {
    ctx.lineCap = 'round';
    for (const s of this.shells) {
      ctx.strokeStyle = s.ammo === 'HE' ? '#FFB13B' : '#FFE08A';
      ctx.lineWidth = s.ammo === 'HE' ? 4 : 3;
      ctx.beginPath();
      ctx.moveTo(s.x - s.vx * 0.025, s.y - s.vy * 0.025);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  private drawSightings(ctx: CanvasRenderingContext2D, sx: number, sy: number): void {
    const z = this.zoom;
    ctx.save();
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.font = '600 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    for (const [id, s] of this.seen) {
      if (this.visible.has(id)) continue;
      const age = this.elapsed - s.t;
      if (age > SIGHTING_TTL) continue;
      const a = 1 - age / SIGHTING_TTL;
      const x = (s.x - this.cam.x) * z + sx, y = (s.y - this.cam.y) * z + sy;
      ctx.strokeStyle = `rgba(242,132,58,${a})`;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.strokeRect(-12, -12, 24, 24);
      ctx.restore();
      ctx.fillStyle = `rgba(255,178,122,${a})`;
      ctx.fillText(`LAST SEEN ${Math.floor(age)}s`, x, y + 32);
    }
    ctx.restore();
  }

  private drawCrosshair(ctx: CanvasRenderingContext2D): void {
    if (this.stick) {
      this.drawStickReticle(ctx);
      return;
    }
    const p = this.player!, z = this.zoom, m = this.input.mouse;
    // Gun marker: where the turret is actually pointing right now
    const mw = this.aimPoint();
    const d = Math.hypot(mw.x - p.x, mw.y - p.y);
    const gx = (p.x + Math.cos(p.turret) * d - this.cam.x) * z;
    const gy = (p.y + Math.sin(p.turret) * d - this.cam.y) * z;
    ctx.strokeStyle = 'rgba(242,238,223,0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(gx, gy, 5, 0, TAU);
    ctx.stroke();

    ctx.strokeStyle = '#F2EEDF';
    ctx.beginPath();
    ctx.arc(m.x, m.y, 11, 0, TAU);
    ctx.moveTo(m.x, m.y - 20); ctx.lineTo(m.x, m.y - 13);
    ctx.moveTo(m.x, m.y + 13); ctx.lineTo(m.x, m.y + 20);
    ctx.moveTo(m.x - 20, m.y); ctx.lineTo(m.x - 13, m.y);
    ctx.moveTo(m.x + 13, m.y); ctx.lineTo(m.x + 20, m.y);
    ctx.stroke();

    const prog = p.reloadLeft > 0 ? 1 - p.reloadLeft / p.reloadTotal : 1;
    ctx.strokeStyle = prog < 1 ? '#FFB27A' : '#E3B341';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(m.x, m.y, 16, -Math.PI / 2, -Math.PI / 2 + prog * TAU);
    ctx.stroke();
    ctx.fillStyle = '#E3B341';
    ctx.beginPath();
    ctx.arc(m.x, m.y, 2, 0, TAU);
    ctx.fill();
    if (this.selected === 'AP') this.drawMagPips(ctx, m.x, m.y + 30);
  }

  // Rounds left in the AP magazine, as a row of small shells under the reticle
  private drawMagPips(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    const p = this.player!, n = AP_MAGAZINE.size, w = 5, gap = 3;
    const x0 = x - (n * w + (n - 1) * gap) / 2;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = i < p.mag ? '#FFE08A' : 'rgba(242,238,223,0.22)';
      ctx.fillRect(x0 + i * (w + gap), y - 4, w, 8);
    }
  }

  // Touch aiming: a dotted sight line out of the barrel, a reticle at its end
  // with the reload ring, and a glow while the aim stick is held at the rim
  private drawStickReticle(ctx: CanvasRenderingContext2D): void {
    const p = this.player!, z = this.zoom;
    const m = p.muzzle();
    const cx = Math.cos(p.turret), cy = Math.sin(p.turret);
    const x0 = (m.x - this.cam.x) * z, y0 = (m.y - this.cam.y) * z;
    const x1 = (p.x + cx * AIM_REACH - this.cam.x) * z, y1 = (p.y + cy * AIM_REACH - this.cam.y) * z;
    const firing = this.touch!.aim.mag >= settings.fireAt;
    const prog = p.reloadLeft > 0 ? 1 - p.reloadLeft / p.reloadTotal : 1;
    ctx.save();
    ctx.setLineDash([3, 7]);
    ctx.lineCap = 'round';
    ctx.strokeStyle = firing ? 'rgba(255,178,122,0.75)' : 'rgba(242,238,223,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1 - cx * 14, y1 - cy * 14);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = firing ? '#FFB27A' : '#F2EEDF';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x1, y1, 10, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = prog < 1 ? '#FFB27A' : '#E3B341';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x1, y1, 15, -Math.PI / 2, -Math.PI / 2 + prog * TAU);
    ctx.stroke();
    if (this.selected === 'AP') this.drawMagPips(ctx, x1, y1 + 26);
    ctx.restore();
  }
}
