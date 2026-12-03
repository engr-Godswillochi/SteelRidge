// Military portraits for the player profile, drawn as inline SVG on a 64×64 grid.
// The better ones unlock as the player climbs the ranks.

export type AvatarId =
  | 'grunt' | 'crew' | 'beret' | 'armor' | 'gasmask' | 'sniper'
  | 'shells' | 'scout' | 'officer' | 'reaper' | 'eagle' | 'general';

export interface AvatarSpec {
  name: string;
  rank: number; // rank level that unlocks it (1 = from the start)
  bg: [string, string];
  art: string;
}

const SKIN = '#D6A475';
const INK = '#1B1E15';
const GOLD = '#E3B341';

const shoulders = (c: string) => `<path d="M8 64c2-12 12-17 24-17s22 5 24 17z" fill="${c}"/>`;
const neck = `<rect x="27" y="40" width="10" height="9" fill="${SKIN}"/><rect x="27" y="45" width="10" height="3" fill="rgba(0,0,0,.15)"/>`;
const face = (eyesY = 35) =>
  `<ellipse cx="32" cy="33" rx="11" ry="12" fill="${SKIN}"/>` +
  `<circle cx="27.5" cy="${eyesY}" r="1.5" fill="${INK}"/><circle cx="36.5" cy="${eyesY}" r="1.5" fill="${INK}"/>` +
  `<path d="M28.5 ${eyesY + 6}h7" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`;
const collar = (c: string) => `<path d="M24 47l8 7 8-7" fill="none" stroke="${c}" stroke-width="2.5"/>`;
const star = (x: number, y: number, r: number, c = GOLD) => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    pts.push(`${(x + Math.cos(a) * rr).toFixed(1)},${(y + Math.sin(a) * rr).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${c}"/>`;
};

export const AVATARS: Record<AvatarId, AvatarSpec> = {
  grunt: {
    name: 'Rifleman', rank: 1, bg: ['#5C6B3A', '#2E3820'],
    art: shoulders('#4D5A2C') + collar('#3A4421') + neck + face() +
      `<path d="M17 31c0-15 30-15 30 0l3 1v3H14v-3z" fill="#56662F"/>` +
      `<path d="M21 24h22M19 28h26" stroke="#3F4B21" stroke-width="1.2"/>` +
      `<path d="M21 34q1 9 7 11M43 34q-1 9-7 11" fill="none" stroke="#3B2E1E" stroke-width="1.6"/>`,
  },
  crew: {
    name: 'Tank Crew', rank: 1, bg: ['#4A5560', '#22282E'],
    art: shoulders('#3B3F35') + neck + face() +
      `<path d="M19 31c0-16 26-16 26 0z" fill="#3A3328"/>` +
      `<path d="M26 18v13M32 16v15M38 18v13" stroke="#2A251D" stroke-width="1.6"/>` +
      `<rect x="14" y="28" width="6" height="12" rx="2.5" fill="#2A251D"/><rect x="44" y="28" width="6" height="12" rx="2.5" fill="#2A251D"/>` +
      `<path d="M17 39q2 8 11 7" fill="none" stroke="#2A251D" stroke-width="1.8"/><circle cx="28.5" cy="46" r="1.8" fill="#2A251D"/>` +
      `<circle cx="27" cy="23" r="3.6" fill="#7FB4CF" stroke="${INK}" stroke-width="1.4"/><circle cx="37" cy="23" r="3.6" fill="#7FB4CF" stroke="${INK}" stroke-width="1.4"/>`,
  },
  beret: {
    name: 'Commando', rank: 1, bg: ['#6E2A2C', '#341416'],
    art: shoulders('#4F5A2E') + collar('#3B4421') + neck + face(36) +
      `<ellipse cx="33" cy="24" rx="15" ry="6.5" transform="rotate(-10 33 24)" fill="#7A1E22"/>` +
      `<path d="M19 28q13 3 26-2" fill="none" stroke="#4A1013" stroke-width="2.4"/>` +
      star(23, 25, 3.4),
  },
  armor: {
    name: 'Steel Fist', rank: 1, bg: ['#3E4A2A', '#1B2112'],
    art: `<rect x="10" y="38" width="44" height="12" rx="5" fill="#2A2E22"/>` +
      `<g fill="#45493A">${[16, 24, 32, 40, 48].map((x) => `<circle cx="${x}" cy="44" r="3.2"/>`).join('')}</g>` +
      `<path d="M13 38l4-8h30l4 8z" fill="#7D8C48"/><rect x="21" y="21" width="20" height="10" rx="3" fill="#8C9B52"/>` +
      `<rect x="40" y="24" width="18" height="3.4" fill="#5B6833"/><rect x="25" y="17" width="6" height="4" rx="1" fill="#5B6833"/>` +
      star(32, 56, 4.5),
  },
  gasmask: {
    name: 'Gas Mask', rank: 2, bg: ['#4D5A4A', '#232A21'],
    art: shoulders('#3D4535') + neck +
      `<path d="M18 30c0-17 28-17 28 0v8c0 7-6 11-14 11s-14-4-14-11z" fill="#3B3F33"/>` +
      `<circle cx="26" cy="30" r="5.2" fill="#9CC7B6" stroke="${INK}" stroke-width="2"/><circle cx="38" cy="30" r="5.2" fill="#9CC7B6" stroke="${INK}" stroke-width="2"/>` +
      `<path d="M24 28l3-2M36 28l3-2" stroke="#E8F3EE" stroke-width="1.2" stroke-linecap="round"/>` +
      `<circle cx="32" cy="44" r="6.5" fill="#5A5F4E" stroke="${INK}" stroke-width="1.5"/>` +
      `<path d="M28 44h8M29 41h6M29 47h6" stroke="${INK}" stroke-width="1.2"/>`,
  },
  sniper: {
    name: 'Sniper', rank: 3, bg: ['#3F5A36', '#1C2A18'],
    art: shoulders('#4A5A2E') + neck + face(36) +
      `<path d="M23 34l3 2M38 36l3-2M25 39l2 1M37 40l2-1" stroke="#3F5A2A" stroke-width="2.2" stroke-linecap="round"/>` +
      `<ellipse cx="32" cy="26" rx="20" ry="5" fill="#5E6B3A"/><path d="M21 26c0-12 22-12 22 0z" fill="#6B7A42"/>` +
      `<path d="M21 23h22" stroke="#465226" stroke-width="2"/>` +
      `<path d="M14 26l-3 4M50 26l3 4M20 21l-4-2M44 21l4-2" stroke="#55662F" stroke-width="2" stroke-linecap="round"/>`,
  },
  shells: {
    name: 'Gunner', rank: 3, bg: ['#5A4A26', '#2A2312'],
    art: `<g transform="rotate(-35 32 32)"><rect x="28" y="14" width="8" height="34" fill="#C9A24A"/><path d="M28 14q4-12 8 0z" fill="#D8DCCF"/><rect x="27" y="46" width="10" height="3" fill="#8C6A1C"/></g>` +
      `<g transform="rotate(35 32 32)"><rect x="28" y="14" width="8" height="34" fill="#C9A24A"/><path d="M28 14q4-12 8 0z" fill="#D8DCCF"/><rect x="27" y="46" width="10" height="3" fill="#8C6A1C"/></g>` +
      `<circle cx="32" cy="34" r="9" fill="#2A2312" stroke="${GOLD}" stroke-width="2"/>` + star(32, 34, 6),
  },
  scout: {
    name: 'Recon', rank: 4, bg: ['#4C5866', '#20262E'],
    art: shoulders('#55606B') + `<path d="M22 46q10 6 20 0l2 5q-12 6-24 0z" fill="#8E3B2E"/>` + neck + face() +
      `<path d="M17 31c0-15 30-15 30 0l3 1v3H14v-3z" fill="#5D6670"/>` +
      `<path d="M16 26h32" stroke="#2A2E34" stroke-width="3"/>` +
      `<rect x="21" y="21" width="9" height="7" rx="3" fill="#E3A94A" stroke="${INK}" stroke-width="1.5"/><rect x="34" y="21" width="9" height="7" rx="3" fill="#E3A94A" stroke="${INK}" stroke-width="1.5"/>`,
  },
  officer: {
    name: 'Officer', rank: 5, bg: ['#2F4058', '#141C28'],
    art: shoulders('#3A4528') + `<path d="M20 50h6v4h-6zM38 50h6v4h-6z" fill="${GOLD}"/>` + collar('#2A3220') + neck + face(36) +
      `<ellipse cx="32" cy="20" rx="17" ry="6.5" fill="#33402A"/><rect x="18" y="20" width="28" height="7" fill="#2A3320"/>` +
      `<path d="M18 27q14 6 28 0v2q-14 7-28 0z" fill="${INK}"/><rect x="18" y="22" width="28" height="2" fill="#8E2B2B"/>` +
      `<circle cx="32" cy="18" r="3.4" fill="${GOLD}"/>`,
  },
  reaper: {
    name: 'Reaper', rank: 6, bg: ['#3A3A3A', '#121212'],
    art: shoulders('#2A2A26') +
      `<ellipse cx="32" cy="31" rx="13" ry="13" fill="#E9E4D2"/><rect x="25" y="40" width="14" height="8" rx="2" fill="#E9E4D2"/>` +
      `<ellipse cx="27" cy="33" rx="3.6" ry="4" fill="${INK}"/><ellipse cx="37" cy="33" rx="3.6" ry="4" fill="${INK}"/>` +
      `<path d="M32 37l-2 4h4z" fill="${INK}"/><path d="M28 43v5M32 43v5M36 43v5" stroke="#9A9585" stroke-width="1.2"/>` +
      `<path d="M17 29c0-15 30-15 30 0l3 1v3H14v-3z" fill="#4A5428"/>` +
      `<path d="M14 54l36 0" stroke="#8E2B2B" stroke-width="3"/>`,
  },
  eagle: {
    name: 'Iron Eagle', rank: 7, bg: ['#24324A', '#0E1420'],
    art: `<path d="M32 30C24 20 12 18 4 22c6 1 10 4 12 7-5-1-9 0-11 2 6 0 10 2 13 5-3 0-5 1-6 3 7-1 13 1 20 5z" fill="${GOLD}"/>` +
      `<path d="M32 30c8-10 20-12 28-8-6 1-10 4-12 7 5-1 9 0 11 2-6 0-10 2-13 5 3 0 5 1 6 3-7-1-13 1-20 5z" fill="${GOLD}"/>` +
      `<path d="M27 30q5-10 10 0v12l-5 8-5-8z" fill="#C9A23A"/><circle cx="32" cy="26" r="5.5" fill="#E9E4D2"/>` +
      `<path d="M35 26l4 1.5-4 1z" fill="${GOLD}"/><circle cx="33" cy="25" r="1" fill="${INK}"/>` + star(32, 38, 4.5, '#24324A'),
  },
  general: {
    name: 'General', rank: 9, bg: ['#6A5420', '#2A200A'],
    art: shoulders('#2F3A24') + `<g>${star(17, 55, 3)}${star(23, 53, 3)}${star(41, 53, 3)}${star(47, 55, 3)}</g>` +
      collar('#8E2B2B') + neck + face(36) + `<path d="M26 39q6-3 12 0q-6 3-12 0z" fill="#8C8070"/>` +
      `<ellipse cx="32" cy="20" rx="18" ry="7" fill="#2F3A24"/><rect x="17" y="20" width="30" height="7" fill="#25301C"/>` +
      `<path d="M17 27q15 7 30 0v2q-15 8-30 0z" fill="${INK}"/>` +
      `<path d="M19 28q6 3 11 3M45 28q-6 3-11 3" fill="none" stroke="${GOLD}" stroke-width="1.6"/>` +
      `<rect x="17" y="22" width="30" height="2" fill="${GOLD}"/>` + star(32, 17, 4),
  },
};

export const AVATAR_ORDER = Object.keys(AVATARS) as AvatarId[];
export const DEFAULT_AVATAR: AvatarId = 'grunt';

export function avatarSvg(id: AvatarId): string {
  const a = AVATARS[id];
  const g = `av-${id}`;
  return `<svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true"><defs><radialGradient id="${g}" cx="50%" cy="35%" r="70%"><stop offset="0" stop-color="${a.bg[0]}"/><stop offset="1" stop-color="${a.bg[1]}"/></radialGradient><clipPath id="${g}-c"><circle cx="32" cy="32" r="32"/></clipPath></defs><g clip-path="url(#${g}-c)"><rect width="64" height="64" fill="url(#${g})"/>${a.art}</g></svg>`;
}
