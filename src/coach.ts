import type { Mode } from './config';
import type { Game } from './game';

// First-battle tips: one short hint at a time, pointing at the control it's about.
// Each tip moves on once the player does the thing, or after a while if they don't,
// so nobody gets stuck. Reads the game but never changes it, so it works on any phone
// in a Wi-Fi match too.

type Place = 'above' | 'below' | 'left' | 'center';

interface Tip {
  title: (touch: boolean) => string;
  sub: (touch: boolean, mode: Mode) => string;
  target: (touch: boolean) => string | null; // selector of what the tip points at
  place: (touch: boolean) => Place;
  done: (s: Watch) => boolean;
  min: number; // seconds on screen before it can move on
  max: number; // seconds before it moves on anyway
  thumb?: 'drag' | 'push'; // a ghost thumb showing the gesture on a stick
}

// What the player has done since the current tip came up
interface Watch {
  moved: number; // px driven
  fired: boolean;
  switched: boolean;
  powered: boolean;
}

const versus = (m: Mode) => m === 'tdm' || m === 'ffa';

const TIPS: Tip[] = [
  {
    title: (t) => (t ? 'Drag on the left to drive' : 'W A S D to drive'),
    sub: (t) => (t ? 'Push where you want to go · pull back to reverse' : 'W / S drive and reverse · A / D turn the hull'),
    target: (t) => (t ? '.stick.move' : null),
    place: (t) => (t ? 'above' : 'center'),
    done: (s) => s.moved > 160,
    min: 1.5, max: 14, thumb: 'drag',
  },
  {
    title: (t) => (t ? 'Drag on the right to aim' : 'Aim with the mouse'),
    sub: (t) => (t ? 'Push the knob out to the edge of the circle to fire' : 'Click or press Space to fire'),
    target: (t) => (t ? '.stick.aim' : null),
    place: (t) => (t ? 'above' : 'center'),
    done: (s) => s.fired,
    min: 1.5, max: 14, thumb: 'push',
  },
  {
    title: () => 'Hit their sides and rear',
    sub: () => 'Front armor is the thickest. Shells can bounce off it',
    target: () => null,
    place: () => 'center',
    done: () => false,
    min: 5, max: 5,
  },
  {
    title: () => 'AP or HE shells',
    sub: (t) => `AP punches through armor · HE splashes and reaches behind cover. ${t ? 'Tap' : 'Press 1 / 2 or Q'} to switch`,
    target: () => '#hud-ammo',
    place: (t) => (t ? 'left' : 'above'),
    done: (s) => s.switched,
    min: 2, max: 8,
  },
  {
    title: () => 'Power-ups',
    sub: (t) => `${t ? 'Tap one' : 'Click one or press its key'} to use it. Destroyed tanks drop more`,
    target: () => '#hud-items',
    place: () => 'above',
    done: (s) => s.powered,
    min: 2, max: 8,
  },
  {
    title: () => 'Your goal',
    sub: (t, m) =>
      versus(m)
        ? `First ${m === 'tdm' ? 'team' : 'tank'} to the kill limit wins. ${t ? 'Tap' : 'Click'} here for the scoreboard`
        : 'Survive the waves. Clearing one repairs your tank and pays coins',
    target: () => '#hud-wave',
    place: () => 'below',
    done: () => false,
    min: 5, max: 5,
  },
];

const WAIT = 1; // a moment to look around once the opening banner has gone
const GAP = 0.6; // pause between tips

export class Coach {
  private root: HTMLElement;
  private box: HTMLElement;
  private count: HTMLElement;
  private titleEl: HTMLElement;
  private subEl: HTMLElement;
  private ring: HTMLElement;
  private thumb: HTMLElement;
  private running = false;
  private mode: Mode = 'survival';
  private touch = false;
  private i = -1;
  private t = 0; // time on the current tip, or waiting before it
  private watch: Watch = { moved: 0, fired: false, switched: false, powered: false };
  private last: { x: number; y: number } | null = null;
  private target: HTMLElement | null = null;
  private banner = document.getElementById('banner')!;

  constructor(root: HTMLElement, private onFinish: () => void) {
    this.root = root;
    this.ring = el('div', 'coach-ring');
    this.thumb = el('div', 'coach-thumb');
    this.box = el('div', 'coach-box');
    this.count = el('div', 'coach-count');
    this.titleEl = el('div', 'coach-title');
    this.subEl = el('div', 'coach-sub');
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'coach-skip';
    skip.textContent = 'Skip tips';
    skip.addEventListener('click', () => this.finish());
    this.box.append(this.count, this.titleEl, this.subEl, skip);
    this.root.append(this.ring, this.thumb, this.box);
    this.root.setAttribute('role', 'status');
    this.root.setAttribute('aria-live', 'polite');
    this.root.hidden = true;
    addEventListener('resize', () => this.running && this.i >= 0 && this.place());
  }

  begin(mode: Mode, touch: boolean): void {
    this.running = true;
    this.mode = mode;
    this.touch = touch;
    this.i = -1;
    this.t = -WAIT + GAP;
    this.last = null;
    this.root.hidden = true;
  }

  stop(): void {
    this.running = false;
    this.root.hidden = true;
    this.highlight(null);
  }

  update(game: Game, touch: boolean, dt: number): void {
    if (!this.running) return;
    // Left the battle before the end: the tips come back next time
    if (game.state === 'menu' || game.state === 'over') return this.stop();
    const p = game.player;
    const live = game.state === 'playing' && !!p?.alive;
    this.root.classList.toggle('away', !live);
    if (!live || !p) {
      this.last = null;
      return;
    }
    if (touch !== this.touch) {
      this.touch = touch;
      if (this.i >= 0) this.show();
    }

    const cmd = game.local;
    if (this.last) this.watch.moved += Math.hypot(p.x - this.last.x, p.y - this.last.y);
    this.last = { x: p.x, y: p.y };
    if (cmd.fire) this.watch.fired = true;
    if (cmd.ammo) this.watch.switched = true;
    if (cmd.power) this.watch.powered = true;

    if (this.i < 0 || this.root.hidden) {
      // Waiting for the opening banner, or the gap between two tips; never on top of a banner
      if (!this.banner.hidden) return;
      this.t += dt;
      if (this.t >= GAP) this.next();
      return;
    }
    this.t += dt;
    const tip = TIPS[this.i];
    // A thumb already on the stick doesn't need the ring drawn round its old spot
    if (this.target?.classList.contains('stick')) this.ring.classList.toggle('off', this.target.classList.contains('held'));
    if (this.t >= tip.max || (this.t >= tip.min && tip.done(this.watch))) {
      this.root.hidden = true;
      this.highlight(null);
      this.t = 0;
    }
  }

  private next(): void {
    this.i++;
    if (this.i >= TIPS.length) return this.finish();
    this.t = 0;
    this.watch = { moved: 0, fired: false, switched: false, powered: false };
    this.show();
  }

  private finish(): void {
    this.stop();
    this.onFinish();
  }

  private show(): void {
    const tip = TIPS[this.i];
    this.count.textContent = `TIP ${this.i + 1} / ${TIPS.length}`;
    this.titleEl.textContent = tip.title(this.touch);
    this.subEl.textContent = tip.sub(this.touch, this.mode);
    this.thumb.className = `coach-thumb ${this.touch && tip.thumb ? tip.thumb : 'off'}`;
    this.root.hidden = false;
    // Restart the entrance animation
    this.box.classList.remove('enter');
    void this.box.offsetWidth;
    this.box.classList.add('enter');
    this.place();
  }

  private highlight(t: HTMLElement | null): void {
    this.target?.classList.remove('coach-target');
    this.target = t;
    t?.classList.add('coach-target');
  }

  // Puts the tip beside what it's about, kept on screen
  private place(): void {
    const tip = TIPS[this.i];
    const sel = tip.target(this.touch);
    const target = sel ? document.querySelector<HTMLElement>(sel) : null;
    const r = target && target.getClientRects().length ? target.getBoundingClientRect() : null;
    const where = r ? tip.place(this.touch) : 'center';
    this.highlight(r ? target : null);

    const bw = this.box.offsetWidth, bh = this.box.offsetHeight, gap = 14, m = 10;
    let x = innerWidth / 2 - bw / 2, y = innerHeight * 0.6;
    if (r) {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (where === 'above') [x, y] = [cx - bw / 2, r.top - gap - bh];
      else if (where === 'below') [x, y] = [cx - bw / 2, r.bottom + gap];
      else if (where === 'left') [x, y] = [r.left - gap - bw, cy - bh / 2];
    }
    x = Math.min(Math.max(x, m), innerWidth - bw - m);
    y = Math.min(Math.max(y, m), innerHeight - bh - m);
    this.box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;

    this.ring.classList.toggle('off', !r);
    this.ring.classList.toggle('round', !!target?.classList.contains('stick'));
    if (r) {
      const pad = 6;
      Object.assign(this.ring.style, {
        width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px`,
        transform: `translate(${r.left - pad}px, ${r.top - pad}px)`,
      });
      const size = this.thumb.offsetWidth || 34;
      this.thumb.style.setProperty('--x', `${r.left + r.width / 2 - size / 2}px`);
      this.thumb.style.setProperty('--y', `${r.top + r.height / 2 - size / 2}px`);
      this.thumb.style.setProperty('--reach', `${r.width / 2}px`);
    }
  }
}

function el(tag: string, cls: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}
