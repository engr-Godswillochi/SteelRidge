import { DEFAULT_SETTINGS, LIMITS, resetSettings, saveSettings, settings, type Settings } from './settings';
import { TAU, wrapAngle } from './util';

interface Row {
  key: keyof Settings;
  name: string;
  detail: string;
  show: (v: number) => string;
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

const ROWS: Row[] = [
  { key: 'aimSpeed', name: 'Aim sensitivity', detail: 'How quickly the turret follows the aim stick', show: pct },
  { key: 'aimDead', name: 'Aim dead zone', detail: 'Thumb movement near the centre of the aim stick that is ignored', show: pct },
  { key: 'fireAt', name: 'Fire point', detail: 'How far you push the aim knob before the gun fires', show: pct },
  { key: 'moveDead', name: 'Drive dead zone', detail: 'Thumb movement near the centre of the drive stick that is ignored', show: pct },
  { key: 'stickSize', name: 'Stick size', detail: 'Size of both thumb sticks', show: pct },
  { key: 'shake', name: 'Screen shake', detail: 'How much the view shakes when you fire, get hit or something blows up nearby', show: (v) => (v === 0 ? 'Off' : pct(v)) },
];

// The controls settings: sliders plus a practice pad that uses the live values.
// Used on the Settings page and from the pause menu.
export class SettingsPanel {
  private pad: HTMLCanvasElement;
  private inputs = new Map<keyof Settings, { input: HTMLInputElement; value: HTMLElement }>();
  private knob = { x: 0, y: 0, held: false };
  private turret = -Math.PI / 2;
  private flash = 0;
  private last = 0;
  private running = false;

  constructor(root: HTMLElement, private onChange: () => void = () => {}) {
    root.classList.add('controls-panel');
    const practice = el('div', 'practice');
    this.pad = document.createElement('canvas');
    this.pad.className = 'practice-pad';
    this.pad.width = 560;
    this.pad.height = 300;
    this.pad.setAttribute('aria-label', 'Practice pad: drag inside the circle to try the aim stick');
    practice.append(this.pad, el('p', 'muted small practice-hint', 'Drag inside the circle to try the aim stick. The turret on the right follows it; push to the orange ring to fire.'));

    const list = el('div', 'setting-rows');
    for (const r of ROWS) {
      const lim = LIMITS[r.key];
      const row = el('label', 'setting-row');
      const text = el('span', 'setting-text');
      text.append(el('strong', '', r.name), el('span', 'muted small', r.detail));
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(lim.min);
      input.max = String(lim.max);
      input.step = String(lim.step);
      const value = el('span', 'setting-value', '');
      input.addEventListener('input', () => {
        settings[r.key] = Number(input.value);
        value.textContent = r.show(settings[r.key]);
        saveSettings();
        this.onChange();
      });
      row.append(text, input, value);
      list.append(row);
      this.inputs.set(r.key, { input, value });
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'btn reset-btn';
    reset.textContent = 'RESET TO DEFAULTS';
    reset.addEventListener('click', () => {
      resetSettings();
      this.sync();
      this.onChange();
    });
    list.append(reset);
    root.append(practice, list);

    this.pad.addEventListener('pointerdown', (e) => {
      this.pad.setPointerCapture(e.pointerId);
      this.knob.held = true;
      this.track(e);
    });
    this.pad.addEventListener('pointermove', (e) => this.knob.held && this.track(e));
    const up = () => {
      this.knob = { x: 0, y: 0, held: false };
    };
    this.pad.addEventListener('pointerup', up);
    this.pad.addEventListener('pointercancel', up);
    this.sync();
  }

  // Refresh the sliders from the saved values and start the practice pad
  show(): void {
    this.sync();
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  private sync(): void {
    for (const r of ROWS) {
      const it = this.inputs.get(r.key)!;
      it.input.value = String(settings[r.key]);
      it.value.textContent = r.show(settings[r.key]);
      it.input.title = `Default ${r.show(DEFAULT_SETTINGS[r.key])}`;
    }
  }

  // Pad geometry in canvas pixels: the stick on the left, the turret on the right
  private get stick() {
    const r = 56 * settings.stickSize * (this.pad.height / 300) * 1.25;
    return { cx: this.pad.width * 0.3, cy: this.pad.height / 2, r };
  }

  private track(e: PointerEvent): void {
    const box = this.pad.getBoundingClientRect();
    const sx = this.pad.width / box.width, sy = this.pad.height / box.height;
    const s = this.stick;
    let dx = (e.clientX - box.left) * sx - s.cx, dy = (e.clientY - box.top) * sy - s.cy;
    const d = Math.hypot(dx, dy);
    if (d > s.r) {
      dx *= s.r / d;
      dy *= s.r / d;
    }
    this.knob.x = dx / s.r;
    this.knob.y = dy / s.r;
  }

  private frame(now: number): void {
    // Stop when the panel is no longer on screen
    if (!this.pad.isConnected || this.pad.offsetParent === null) {
      this.running = false;
      return;
    }
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const mag = Math.hypot(this.knob.x, this.knob.y);
    if (this.knob.held && mag > settings.aimDead) {
      // Same easing the battle uses
      const want = Math.atan2(this.knob.y, this.knob.x);
      const k = 1 - Math.exp(-dt * (5 + 13 * mag) * settings.aimSpeed);
      this.turret = wrapAngle(this.turret + wrapAngle(want - this.turret) * k);
    }
    const firing = this.knob.held && mag >= settings.fireAt;
    if (firing && this.flash <= 0) this.flash = 0.5;
    this.flash = Math.max(0, this.flash - dt);
    this.draw(mag, firing);
    requestAnimationFrame((t) => this.frame(t));
  }

  private draw(mag: number, firing: boolean): void {
    const c = this.pad.getContext('2d')!;
    const W = this.pad.width, H = this.pad.height;
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#161a11';
    c.fillRect(0, 0, W, H);
    const s = this.stick;
    const ring = (r: number, stroke: string, dash: number[] = [], width = 2) => {
      c.setLineDash(dash);
      c.strokeStyle = stroke;
      c.lineWidth = width;
      c.beginPath();
      c.arc(s.cx, s.cy, r, 0, TAU);
      c.stroke();
      c.setLineDash([]);
    };
    c.fillStyle = 'rgba(14,17,10,0.6)';
    c.beginPath();
    c.arc(s.cx, s.cy, s.r, 0, TAU);
    c.fill();
    ring(s.r, firing ? '#F2843A' : 'rgba(227,179,65,0.6)', [], 3);
    ring(s.r * settings.aimDead, 'rgba(242,238,223,0.35)', [4, 5]);
    ring(s.r * settings.fireAt, 'rgba(242,132,58,0.7)', [6, 5]);
    const kr = 26 * settings.stickSize * 1.25;
    c.fillStyle = firing ? '#F2843A' : mag > settings.aimDead ? '#E3B341' : 'rgba(233,228,210,0.7)';
    c.beginPath();
    c.arc(s.cx + this.knob.x * s.r, s.cy + this.knob.y * s.r, kr, 0, TAU);
    c.fill();

    // Turret
    const tx = W * 0.76, ty = H / 2;
    c.save();
    c.translate(tx, ty);
    c.fillStyle = '#2A2E22';
    c.fillRect(-46, -36, 92, 72);
    c.fillStyle = '#6B7A3A';
    c.fillRect(-40, -30, 80, 60);
    c.rotate(this.turret);
    c.fillStyle = '#4F5A2B';
    c.fillRect(10, -6, 70, 12);
    c.fillStyle = '#7A8A44';
    c.beginPath();
    c.arc(0, 0, 24, 0, TAU);
    c.fill();
    if (this.flash > 0.3) {
      c.fillStyle = '#FFE08A';
      c.beginPath();
      c.arc(88, 0, 12, 0, TAU);
      c.fill();
    }
    c.restore();
    c.font = '700 20px "Chakra Petch", sans-serif';
    c.textAlign = 'center';
    c.fillStyle = firing ? '#FFB27A' : 'rgba(185,182,160,0.8)';
    c.fillText(firing ? 'FIRING' : mag > settings.aimDead ? 'AIMING' : 'IDLE', tx, H - 22);
  }
}

function el(tag: string, cls: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
