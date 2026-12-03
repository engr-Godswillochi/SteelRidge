// Line icons on a 24×24 grid, drawn with currentColor
const PATHS = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  garage: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  crate: '<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4"/><path d="M12 11v10"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 17.5v.01"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  sound: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 8.5a5 5 0 0 1 0 7"/><path d="M19 6a9 9 0 0 1 0 12"/>',
  off: '<path d="M3 3l18 18"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H4v1a4 4 0 0 0 4 4"/><path d="M16 6h4v1a4 4 0 0 1-4 4"/><path d="M12 13v4"/><path d="M8 21h8"/><path d="M9 17h6"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  heart: '<path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  side: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M12 3v18"/>',
  gauge: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  burst: '<path d="M12 2l2 6 6-2-3 5 5 3-6 1 1 6-5-4-5 4 1-6-6-1 5-3-3-5 6 2z"/>',
  pierce: '<path d="M4 20L20 4"/><path d="M20 4h-7"/><path d="M20 4v7"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  restart: '<path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v4h4"/>',
  exit: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h10"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  wave: '<path d="M3 17l4-4 4 3 5-6 5 4"/><path d="M3 21h18"/>',
  skull: '<path d="M12 3a8 8 0 0 0-5 14.2V20h10v-2.8A8 8 0 0 0 12 3z"/><circle cx="9" cy="11" r="1.6" fill="currentColor"/><circle cx="15" cy="11" r="1.6" fill="currentColor"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0"/><path d="M5.5 12.5a10 10 0 0 1 13 0"/><path d="M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19.5" r="1" fill="currentColor"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/><circle cx="12" cy="12" r="7"/>',
  chevron: '<path d="M5 14l7-5 7 5"/><path d="M5 19l7-5 7 5"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 20, cls = 'ico'): string {
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
}

export function iconEl(name: IconName, size = 20, cls = 'ico'): HTMLElement {
  const s = document.createElement('span');
  s.className = 'ico-wrap';
  s.innerHTML = icon(name, size, cls);
  return s;
}

// Ranks earned from total tanks destroyed
export const RANKS: [number, string][] = [
  [0, 'Recruit'], [10, 'Private'], [30, 'Corporal'], [60, 'Sergeant'], [120, 'Lieutenant'],
  [200, 'Captain'], [350, 'Major'], [600, 'Colonel'], [1000, 'General'],
];

export function rankFor(kills: number): { name: string; level: number; next: number | null; progress: number } {
  let i = 0;
  while (i + 1 < RANKS.length && kills >= RANKS[i + 1][0]) i++;
  const next = i + 1 < RANKS.length ? RANKS[i + 1][0] : null;
  const progress = next === null ? 1 : (kills - RANKS[i][0]) / (next - RANKS[i][0]);
  return { name: RANKS[i][1], level: i + 1, next, progress };
}

// Rank insignia: chevrons for enlisted, bars and a leaf for officers, stars at the top
export function insignia(level: number, size = 48): string {
  const gold = '#E3B341', dark = '#6B5418';
  const chev = (y: number) => `<path d="M12 ${y + 8}l20-10 20 10v6L32 ${y + 4}l-20 10z" fill="${gold}" stroke="${dark}" stroke-width="1.2"/>`;
  const bar = (x: number) => `<rect x="${x}" y="16" width="9" height="32" rx="1.5" fill="${gold}" stroke="${dark}" stroke-width="1.2"/>`;
  const star = (x: number, y: number, r: number) => {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
      pts.push(`${(x + Math.cos(a) * rr).toFixed(1)},${(y + Math.sin(a) * rr).toFixed(1)}`);
    }
    return `<polygon points="${pts.join(' ')}" fill="${gold}" stroke="${dark}" stroke-width="1"/>`;
  };
  let art = '';
  if (level === 1) art = `<rect x="16" y="29" width="32" height="6" rx="2" fill="${gold}" opacity="0.55"/>`;
  else if (level === 2) art = chev(26);
  else if (level === 3) art = chev(19) + chev(31);
  else if (level === 4) art = chev(13) + chev(25) + chev(37);
  else if (level === 5) art = bar(27.5);
  else if (level === 6) art = bar(20) + bar(35);
  else if (level === 7) art = `<path d="M32 10c12 8 14 22 0 44-14-22-12-36 0-44z" fill="${gold}" stroke="${dark}" stroke-width="1.2"/><path d="M32 16v34" stroke="${dark}" stroke-width="1.4"/>`;
  else if (level === 8) art = star(22, 32, 11) + star(42, 32, 11);
  else art = star(14, 26, 8) + star(32, 20, 8) + star(50, 26, 8) + star(32, 40, 8);
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true">${art}</svg>`;
}
