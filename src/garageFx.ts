import { animate, createTimeline, stagger, utils } from 'animejs';

// Garage celebrations: upgrades, maxed upgrades, new tanks and coin counters.
// All of it runs on elements the menu has just rebuilt, so nothing here keeps state.

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Counts a number up or down inside an element
export function countTo(el: HTMLElement, from: number, to: number, format: (n: number) => string, duration = 600): void {
  if (from === to || reduced()) {
    el.textContent = format(to);
    return;
  }
  const o = { v: from };
  el.textContent = format(from);
  animate(o, { v: to, duration, ease: 'outCubic', onUpdate: () => (el.textContent = format(o.v)) });
}

// Grows a stat bar from its old width to its new one, with a bright sweep along it
export function growBar(fill: HTMLElement, fromPct: number, toPct: number, delay = 0): void {
  if (reduced()) return;
  fill.style.width = `${fromPct}%`;
  animate(fill, {
    width: [`${fromPct}%`, `${toPct}%`],
    filter: ['brightness(1)', 'brightness(1.8)', 'brightness(1)'],
    duration: 700,
    delay,
    ease: 'outQuart',
  });
}

// Sparks thrown out from the middle of an element
function sparks(host: HTMLElement, n: number, gold: boolean): void {
  const box = host.getBoundingClientRect();
  const dots: HTMLElement[] = [];
  for (let i = 0; i < n; i++) {
    const d = document.createElement('span');
    d.className = gold ? 'fx-spark gold' : 'fx-spark';
    host.append(d);
    dots.push(d);
  }
  const reach = Math.max(box.width, box.height) * 0.55;
  animate(dots, {
    x: () => utils.random(-reach, reach),
    y: () => utils.random(-reach * 0.8, reach * 0.5),
    scale: { from: 1.4, to: 0.2 },
    opacity: { from: 1, to: 0 },
    duration: () => utils.random(500, 900),
    delay: stagger(8),
    ease: 'outExpo',
    onComplete: () => dots.forEach((d) => d.remove()),
  });
}

// Text that rises off an element and fades: "+8% ARMOR"
function floatText(host: HTMLElement, text: string, cls = ''): void {
  const t = document.createElement('span');
  t.className = `fx-float ${cls}`;
  t.textContent = text;
  host.append(t);
  animate(t, {
    y: { from: 10, to: -46 },
    opacity: [{ from: 0, to: 1, duration: 160 }, { to: 1, duration: 520 }, { to: 0, duration: 420 }],
    scale: [{ from: 0.6, to: 1.1, duration: 220, ease: 'outBack' }, { to: 1, duration: 300 }],
    ease: 'outCubic',
    onComplete: () => t.remove(),
  });
}

// The tank preview flashes and kicks, like a crew bolting on a new part
function kick(preview: HTMLElement, hard: boolean): void {
  const flash = document.createElement('span');
  flash.className = 'fx-flash';
  preview.append(flash);
  animate(flash, { opacity: { from: hard ? 0.9 : 0.6, to: 0 }, duration: hard ? 700 : 450, ease: 'outQuad', onComplete: () => flash.remove() });
  const canvas = preview.querySelector('canvas');
  if (canvas)
    animate(canvas, {
      x: hard ? [0, -7, 6, -4, 3, 0] : [0, -4, 3, -1, 0],
      scale: [1, hard ? 1.08 : 1.04, 1],
      duration: hard ? 520 : 380,
      ease: 'outQuad',
    });
}

export function upgradeFx(o: { preview: HTMLElement; row: HTMLElement; label: string; maxed: boolean }): void {
  const pip = o.row.querySelectorAll<HTMLElement>('.pip.on');
  const newPip = pip[pip.length - 1];
  if (reduced()) {
    if (newPip) animate(newPip, { opacity: [0, 1], duration: 300 });
    return;
  }
  kick(o.preview, o.maxed);
  sparks(o.preview, o.maxed ? 28 : 14, o.maxed);
  floatText(o.preview, o.label, o.maxed ? 'gold' : '');
  if (newPip)
    animate(newPip, {
      scale: [{ from: 0, to: 1.6, duration: 220, ease: 'outBack' }, { to: 1, duration: 260 }],
      boxShadow: ['0 0 0 rgba(240,203,106,0)', '0 0 14px rgba(240,203,106,1)', '0 0 0 rgba(240,203,106,0)'],
      duration: 700,
    });
  const bg = getComputedStyle(o.row).backgroundColor;
  animate(o.row, {
    backgroundColor: ['rgba(227,179,65,0.3)', bg],
    duration: 900,
    ease: 'outQuad',
    onComplete: () => (o.row.style.backgroundColor = ''),
  });

  if (o.maxed) {
    // Every pip lights in a wave, then a MAXED stamp slams onto the row
    animate(pip, { filter: ['brightness(1)', 'brightness(2.2)', 'brightness(1)'], duration: 500, delay: stagger(60, { start: 250 }) });
    const stamp = document.createElement('span');
    stamp.className = 'fx-stamp';
    stamp.textContent = 'MAXED';
    o.row.append(stamp);
    createTimeline({ onComplete: () => stamp.remove() })
      .add(stamp, { scale: { from: 3, to: 1 }, opacity: { from: 0, to: 1 }, rotate: { from: -24, to: -8 }, duration: 320, ease: 'inQuad' }, 300)
      .add(o.row, { x: [0, -5, 4, -2, 0], duration: 260, ease: 'outQuad' }, 620)
      .add(stamp, { opacity: 0, scale: 1.15, duration: 400, ease: 'inQuad' }, 1500);
  }
}

// A newly bought tank rolls into the preview and its stats fill in one by one
export function tankBoughtFx(o: { preview: HTMLElement; fills: HTMLElement[] }): void {
  if (reduced()) return;
  const canvas = o.preview.querySelector('canvas');
  if (canvas) animate(canvas, { x: { from: -160, to: 0 }, opacity: { from: 0, to: 1 }, duration: 750, ease: 'outBack(1.2)' });
  sparks(o.preview, 30, true);
  floatText(o.preview, 'NEW TANK', 'gold');
  animate(o.fills, {
    width: { from: '0%' }, // to each bar's own width
    duration: 600,
    delay: stagger(70, { start: 350 }),
    ease: 'outQuart',
  });
}
