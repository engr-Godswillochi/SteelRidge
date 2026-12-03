import { AMMO, ENEMY, type TankKind } from './config';

// How sharp a bot is: how long it needs to see you before firing, aim wobble,
// how much it leads a moving target (0..1), and a pause between its shots
export interface Skill {
  reaction: number;
  spread: number;
  lead: number;
  shotGap: number;
}

const SURVIVAL: Skill = { reaction: ENEMY.reaction, spread: ENEMY.spread, lead: 1, shotGap: 0 };
import type { Tank } from './tank';
import type { World } from './world';
import { clamp, wrapAngle } from './util';

export interface Command {
  throttle: number;
  turn: number;
  fire: boolean;
}

// How close each class likes to fight from
const ENGAGE: Record<TankKind, number> = { light: 360, medium: 480, heavy: 560 };
const PROBES = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.4, -2.4];

export class Brain {
  private lastKnown: { x: number; y: number } | null = null;
  private seenFor = 0;
  private strafe = Math.random() < 0.5 ? 1 : -1;
  private strafeTimer = 2 + Math.random() * 3;
  private hunt = { x: 0, y: 0 };
  private huntTimer = 0;
  private reverse = 0;
  private stuckClock = 0;
  private stuckX = 0;
  private stuckY = 0;
  private aimError = 0;
  private cool = 0;

  constructor(private skill: Skill = SURVIVAL) {}

  think(me: Tank, player: Tank, world: World, dt: number): Command {
    const cmd: Command = { throttle: 0, turn: 0, fire: false };
    const dx = player.x - me.x, dy = player.y - me.y;
    const d = Math.hypot(dx, dy);
    const sees = player.alive && d < me.spec.vision && world.lineOfSight(me.x, me.y, player.x, player.y);
    if (sees) {
      this.lastKnown = { x: player.x, y: player.y };
      this.seenFor += dt;
    } else {
      this.seenFor = 0;
    }

    this.strafeTimer -= dt;
    if (this.strafeTimer <= 0) {
      this.strafe *= -1;
      this.strafeTimer = 3 + Math.random() * 3;
    }

    // Pick where to go
    const engage = ENGAGE[me.spec.kind];
    let tx: number, ty: number;
    let hold = false;
    if (sees && d < engage) {
      if (me.spec.kind === 'heavy') {
        hold = true;
        tx = me.x;
        ty = me.y;
      } else {
        // Circle the player; lights swing wide to reach the flanks
        const orbit = me.spec.kind === 'light' ? 0.9 : 0.45;
        const away = Math.atan2(-dy, -dx) + this.strafe * orbit;
        tx = player.x + Math.cos(away) * engage * 0.8;
        ty = player.y + Math.sin(away) * engage * 0.8;
      }
    } else if (this.lastKnown) {
      tx = this.lastKnown.x;
      ty = this.lastKnown.y;
      if (Math.hypot(tx - me.x, ty - me.y) < 60) this.lastKnown = null;
    } else {
      this.huntTimer -= dt;
      if (this.huntTimer <= 0) {
        this.huntTimer = 4;
        this.hunt = { x: player.x + (Math.random() - 0.5) * 500, y: player.y + (Math.random() - 0.5) * 500 };
      }
      tx = this.hunt.x;
      ty = this.hunt.y;
    }

    // Drive there
    if (this.reverse > 0) {
      this.reverse -= dt;
      cmd.throttle = -0.8;
      cmd.turn = this.strafe;
    } else if (hold || Math.hypot(tx - me.x, ty - me.y) < 40) {
      // Stand still and angle the hull so shots hit at a slant
      const want = Math.atan2(dy, dx) + this.strafe * 0.35;
      cmd.turn = clamp(wrapAngle(want - me.hull) * 3, -1, 1);
    } else {
      const want = this.steer(me, world, Math.atan2(ty - me.y, tx - me.x));
      const diff = wrapAngle(want - me.hull);
      cmd.turn = clamp(diff * 3, -1, 1);
      cmd.throttle = Math.cos(diff) > 0.6 ? 1 : 0.25;
      this.stuckClock += dt;
      if (this.stuckClock > 1) {
        if (Math.hypot(me.x - this.stuckX, me.y - this.stuckY) < 15) {
          this.reverse = 0.9;
          this.strafe *= -1;
        }
        this.stuckClock = 0;
        this.stuckX = me.x;
        this.stuckY = me.y;
      }
    }

    // Aim and shoot
    this.cool -= dt;
    if (sees) {
      const t = (d / AMMO.AP.speed) * this.skill.lead;
      const px = player.x + Math.cos(player.hull) * player.speed * t;
      const py = player.y + Math.sin(player.hull) * player.speed * t;
      const aim = Math.atan2(py - me.y, px - me.x) + this.aimError;
      me.aim(aim, dt);
      if (this.seenFor > this.skill.reaction && this.cool <= 0 && me.reloadLeft <= 0 && Math.abs(wrapAngle(aim - me.turret)) < 0.05) {
        cmd.fire = true;
        this.cool = this.skill.shotGap;
        this.aimError = (Math.random() - 0.5) * 2 * this.skill.spread;
      }
    } else {
      const look = this.lastKnown ? Math.atan2(this.lastKnown.y - me.y, this.lastKnown.x - me.x) : me.hull;
      me.aim(look, dt);
    }
    return cmd;
  }

  // Feel ahead and veer around walls and trees
  private steer(me: Tank, world: World, angle: number): number {
    const reach = me.radius + 50;
    for (const o of PROBES) {
      const a = angle + o * this.strafe;
      const c = Math.cos(a), s = Math.sin(a);
      if (!world.solidAt(me.x + c * reach, me.y + s * reach) && !world.solidAt(me.x + c * reach * 0.5, me.y + s * reach * 0.5)) {
        return a;
      }
    }
    return angle;
  }
}
