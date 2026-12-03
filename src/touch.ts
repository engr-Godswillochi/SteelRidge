// Twin thumb sticks for phones, Mini Militia style: the left stick drives, the
// right stick aims, and pushing the knob out to the edge of its circle fires.
// Dead zones, the fire point and the stick size come from the player's settings.

import { settings } from './settings';

const BASE_RADIUS = 56; // how far the knob travels at size 1, in CSS pixels
const radius = () => BASE_RADIUS * settings.stickSize;

export interface Stick {
  x: number; // -1..1, already scaled by mag
  y: number;
  mag: number; // 0..1
  active: boolean;
}

class Thumb {
  id: number | null = null;
  state: Stick = { x: 0, y: 0, mag: 0, active: false };
  private ox = 0;
  private oy = 0;
  readonly base: HTMLElement;
  private knob: HTMLElement;

  constructor(
    parent: HTMLElement,
    cls: string,
    private fires: boolean,
    private rest: () => { x: number; y: number },
  ) {
    this.base = document.createElement('div');
    this.base.className = `stick ${cls}`;
    this.knob = document.createElement('div');
    this.knob.className = 'knob';
    this.base.append(this.knob);
    parent.append(this.base);
  }

  begin(e: PointerEvent): void {
    this.id = e.pointerId;
    // Float the stick to wherever the thumb landed, kept fully on screen
    const r = radius();
    this.ox = Math.min(Math.max(e.clientX, r + 8), innerWidth - r - 8);
    this.oy = Math.min(Math.max(e.clientY, r + 8), innerHeight - r - 8);
    this.base.classList.add('held');
    this.move(e);
  }

  move(e: PointerEvent): void {
    const dx = e.clientX - this.ox, dy = e.clientY - this.oy;
    const d = Math.hypot(dx, dy), r = radius();
    const k = d > r ? r / d : 1;
    const mag = Math.min(1, d / r);
    const live = mag > (this.fires ? settings.aimDead : settings.moveDead);
    this.state = {
      x: live ? (dx / (d || 1)) * mag : 0,
      y: live ? (dy / (d || 1)) * mag : 0,
      mag: live ? mag : 0,
      active: true,
    };
    this.place(this.ox, this.oy, dx * k, dy * k);
    if (this.fires) this.base.classList.toggle('firing', mag >= settings.fireAt);
  }

  end(): void {
    this.id = null;
    this.state = { x: 0, y: 0, mag: 0, active: false };
    this.base.classList.remove('held', 'firing');
    this.reset();
  }

  reset(): void {
    const r = this.rest();
    this.place(r.x, r.y, 0, 0);
  }

  private place(x: number, y: number, kx: number, ky: number): void {
    const r = radius();
    this.base.style.setProperty('--size', String(settings.stickSize));
    this.base.style.transform = `translate(${x - r}px, ${y - r}px)`;
    this.knob.style.transform = `translate(${kx}px, ${ky}px)`;
  }
}

export class TouchControls {
  readonly layer: HTMLElement;
  private left: Thumb;
  private right: Thumb;

  constructor(layer: HTMLElement) {
    this.layer = layer;
    // Notches and rounded corners: the probe is padded by the safe-area insets
    const probe = layer.querySelector<HTMLElement>('.safe-probe')!;
    const inset = (side: 'left' | 'right') =>
      parseFloat(getComputedStyle(probe)[side === 'left' ? 'paddingLeft' : 'paddingRight']) || 0;
    this.left = new Thumb(layer, 'move', false, () => ({ x: inset('left') + 54 + radius(), y: innerHeight - 44 - radius() }));
    this.right = new Thumb(layer, 'aim', true, () => ({ x: innerWidth - inset('right') - 134 - radius(), y: innerHeight - 44 - radius() }));

    layer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const thumb = e.clientX < innerWidth / 2 ? this.left : this.right;
      if (thumb.id !== null) return;
      layer.setPointerCapture(e.pointerId);
      thumb.begin(e);
    });
    layer.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.left.id) this.left.move(e);
      else if (e.pointerId === this.right.id) this.right.move(e);
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId === this.left.id) this.left.end();
      else if (e.pointerId === this.right.id) this.right.end();
    };
    layer.addEventListener('pointerup', up);
    layer.addEventListener('pointercancel', up);
    addEventListener('resize', () => this.reset());
    this.reset();
  }

  get move(): Stick {
    return this.left.state;
  }

  get aim(): Stick {
    return this.right.state;
  }

  // Drop both thumbs, e.g. when the game pauses; also picks up a new stick size
  release(): void {
    if (this.left.id !== null) this.left.end();
    if (this.right.id !== null) this.right.end();
    this.reset();
  }

  // Resting positions follow the stick size so a bigger stick still fits on screen
  reset(): void {
    this.left.reset();
    this.right.reset();
  }
}
