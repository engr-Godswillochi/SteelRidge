import type { Game } from './game';

// The practice range walkthrough: one tip at a time, pointing at the control it's
// about. A tip ticks itself off when the player does what it says; Next moves on
// for anyone who'd rather read. Reads the game but never changes it.

type Place = 'above' | 'below' | 'left' | 'center';

interface Tip {
  title: (touch: boolean) => string;
  sub: (touch: boolean) => string;
  target: (touch: boolean) => string | null; // selector of what the tip points at
  place: (touch: boolean) => Place;
  done: ((s: Watch) => boolean) | null; // null: read it and press the button
  ring?: false; // the target only places the tip; nothing to point at
  thumb?: 'drag' | 'push'; // a ghost thumb showing the gesture on a stick
}

// What the player has done since the current tip came up
interface Watch {
  moved: number; // px driven
  fired: boolean;
  hits: number;
  switched: boolean;
  powered: boolean;
}

const TIPS: Tip[] = [
  {
    title: (t) => (t ? 'Drag on the left to drive' : 'W A S D to drive'),
    sub: (t) => (t ? 'Push where you want to go · pull back to reverse' : 'W / S drive and reverse · A / D turn the hull'),
    target: (t) => (t ? '.stick.move' : null),
    place: (t) => (t ? 'above' : 'center'),
    done: (s) => s.moved > 160,
    thumb: 'drag',
  },
  {
    title: (t) => (t ? 'Drag on the right to aim' : 'Aim with the mouse'),
    sub: (t) => (t ? 'Push the knob out to the edge of the circle to fire' : 'Click or press Space to fire'),
    target: (t) => (t ? '.stick.aim' : null),
    place: (t) => (t ? 'above' : 'center'),
    done: (s) => s.fired,
    thumb: 'push',
  },
  {
    title: () => 'Hit their sides and rear',
    sub: () => 'Front armor is the thickest and shells can bounce off it. These targets face you, side on and tail on: try each',
    target: () => '#hud-tank',
    place: () => 'below',
    ring: false,
    done: (s) => s.hits >= 1,
  },
  {
    title: () => 'AP or HE shells',
    sub: (t) => `AP punches through armor · HE splashes and reaches behind cover. ${t ? 'Tap' : 'Press 1 / 2 or Q'} to switch`,
    target: () => '#hud-ammo',
    place: (t) => (t ? 'left' : 'above'),
    done: (s) => s.switched,
  },
  {
    title: () => 'Power-ups',
    sub: (t) => `${t ? 'Tap one' : 'Click one or press its key'} to use it. Destroyed tanks sometimes drop more: drive over them`,
    target: () => '#hud-items',
    place: () => 'above',
    done: (s) => s.powered,
  },
  {
    title: () => "You're ready",
    sub: () => 'Survive the waves, or beat bots and friends in Team Deathmatch and Free-for-all. Destroyed tanks pay coins for upgrades in the Garage',
    target: () => '#hud-tank',
    place: () => 'below',
    ring: false,
    done: null,
  },
];

const WAIT = 0.6; // a moment to look around once the opening banner has gone
const CHEER = 0.9; // how long a ticked-off tip stays up before the next one

export class Coach {
  private root: HTMLElement;
  private box: HTMLElement;
  private count: HTMLElement;
  private titleEl: HTMLElement;
  private subEl: HTMLElement;
  private nextBtn: HTMLButtonElement;
  private ring: HTMLElement;
  private thumb: HTMLElement;
  private running = false;
  private touch = false;
  private i = -1;
  private t = 0;
  private ticked = -1; // seconds since the current tip was done, or -1
  private watch: Watch = { moved: 0, fired: false, hits: 0, switched: false, powered: false };
  private last: { x: number; y: number; hits: number } | null = null;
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
    const skip = button('coach-skip', 'Skip practice', () => this.finish());
    this.nextBtn = button('coach-next', 'NEXT', () => this.advance());
    const row = el('div', 'coach-row');
    row.append(skip, this.nextBtn);
    this.box.append(this.count, this.titleEl, this.subEl, row);
    this.root.append(this.ring, this.thumb, this.box);
    this.root.setAttribute('role', 'status');
    this.root.setAttribute('aria-live', 'polite');
    this.root.hidden = true;
    addEventListener('resize', () => this.running && this.i >= 0 && this.place());
  }

  begin(touch: boolean): void {
    this.running = true;
    this.touch = touch;
    this.i = -1;
    this.t = 0;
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
    if (game.state === 'menu' || game.state === 'over') return this.stop();
    const me = game.me, p = game.player;
    const live = game.state === 'playing' && !!me && !!p?.alive;
    this.root.classList.toggle('away', !live);
    if (!live || !me || !p) {
      this.last = null;
      return;
    }
    if (touch !== this.touch) {
      this.touch = touch;
      if (this.i >= 0) this.show();
    }

    const cmd = game.local;
    if (this.last) {
      this.watch.moved += Math.hypot(p.x - this.last.x, p.y - this.last.y);
      this.watch.hits += Math.max(0, me.hits - this.last.hits);
    }
    this.last = { x: p.x, y: p.y, hits: me.hits };
    if (cmd.fire) this.watch.fired = true;
    if (cmd.ammo) this.watch.switched = true;
    if (cmd.power) this.watch.powered = true;

    if (this.i < 0) {
      // Let the opening banner finish first
      if (!this.banner.hidden) return;
      this.t += dt;
      if (this.t >= WAIT) this.advance();
      return;
    }
    const tip = TIPS[this.i];
    // A thumb already on the stick doesn't need the ring drawn round its old spot
    if (this.target?.classList.contains('stick')) this.ring.classList.toggle('off', this.target.classList.contains('held'));
    if (this.ticked >= 0) {
      this.ticked += dt;
      if (this.ticked >= CHEER) this.advance();
    } else if (tip.done?.(this.watch)) {
      this.ticked = 0;
      this.box.classList.add('ticked');
      this.count.textContent = `${this.count.textContent} · DONE`;
    }
  }

  private advance(): void {
    this.i++;
    if (this.i >= TIPS.length) return this.finish();
    this.ticked = -1;
    this.watch = { moved: 0, fired: false, hits: 0, switched: false, powered: false };
    this.show();
  }

  private finish(): void {
    this.stop();
    this.onFinish();
  }

  private show(): void {
    const tip = TIPS[this.i];
    const lastTip = this.i === TIPS.length - 1;
    this.count.textContent = `PRACTICE ${this.i + 1} / ${TIPS.length}`;
    this.titleEl.textContent = tip.title(this.touch);
    this.subEl.textContent = tip.sub(this.touch);
    this.nextBtn.textContent = lastTip ? 'START PLAYING' : 'NEXT';
    this.box.classList.toggle('last', lastTip);
    this.box.classList.remove('ticked');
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
    const ring = !!r && tip.ring !== false;
    this.highlight(ring ? target : null);

    const bw = this.box.offsetWidth, bh = this.box.offsetHeight, gap = 14, m = 10;
    let x = innerWidth / 2 - bw / 2, y = innerHeight * 0.58;
    if (r) {
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (where === 'above') [x, y] = [cx - bw / 2, r.top - gap - bh];
      else if (where === 'below') [x, y] = [ring ? cx - bw / 2 : r.left, r.bottom + (ring ? gap : 8)];
      else if (where === 'left') [x, y] = [r.left - gap - bw, cy - bh / 2];
    }
    x = Math.min(Math.max(x, m), innerWidth - bw - m);
    y = Math.min(Math.max(y, m), innerHeight - bh - m);
    this.box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;

    this.ring.classList.toggle('off', !ring);
    this.ring.classList.toggle('round', !!target?.classList.contains('stick'));
    if (r && ring) {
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

function button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}
