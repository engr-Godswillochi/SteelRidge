import { AMMO, ENEMY, type AmmoType } from './config';
import type { Tank } from './tank';
import { rand } from './util';

export type Face = 'front' | 'rear' | 'left' | 'right';

export interface HitResult {
  kind: 'pen' | 'ricochet' | 'nopen';
  damage: number;
  face: Face;
}

// Shells steeper than this (from the armor's normal) always bounce off when AP
const RICOCHET_COS = Math.cos((70 * Math.PI) / 180);

// Works out which face was struck, how thick the armor is at that angle,
// and whether the shell gets through.
export function resolveHit(px: number, py: number, vx: number, vy: number, ammo: AmmoType, shooter: Tank, target: Tank): HitResult {
  const a = AMMO[ammo];
  const fx = Math.cos(target.hull), fy = Math.sin(target.hull);
  const rx = -fy, ry = fx;
  const dx = px - target.x, dy = py - target.y;
  const lx = dx * fx + dy * fy;
  const ly = dx * rx + dy * ry;
  const hl = target.spec.length / 2, hw = target.spec.width / 2;

  let face: Face;
  let nx: number, ny: number;
  if (Math.abs(lx) / hl > Math.abs(ly) / hw) {
    face = lx > 0 ? 'front' : 'rear';
    nx = lx > 0 ? fx : -fx;
    ny = lx > 0 ? fy : -fy;
  } else {
    face = ly > 0 ? 'right' : 'left';
    nx = ly > 0 ? rx : -rx;
    ny = ly > 0 ? ry : -ry;
  }

  const speed = Math.hypot(vx, vy);
  const cosInc = Math.max(0.05, -(vx * nx + vy * ny) / speed);
  const armor = face === 'front' ? target.spec.armor.front : face === 'rear' ? target.spec.armor.rear : target.spec.armor.side;
  const base = shooter.spec.damage * a.dmgMul * (shooter.team === 'enemy' ? ENEMY.damageMul : shooter.damageMul);

  if (ammo === 'AP' && cosInc < RICOCHET_COS) return { kind: 'ricochet', damage: 0, face };

  const effective = Math.min(armor / cosInc, armor * 3);
  const pen = shooter.spec.pen * a.penMul * rand(0.9, 1.1);
  if (pen >= effective) {
    return { kind: 'pen', damage: Math.round(base * rand(0.85, 1.15) * (face === 'rear' ? 1.2 : 1)), face };
  }
  return { kind: 'nopen', damage: Math.round(base * a.nonPenMul), face };
}
