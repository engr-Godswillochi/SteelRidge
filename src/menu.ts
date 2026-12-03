import {
  BUNDLE, INVENTORY_MAX, MATCH, MAX_UPGRADE, POWERUPS, POWER_ORDER, TANKS, TANK_ORDER, UPGRADES, UPGRADE_KEYS, killLimit,
  type Mode, type PowerKind, type TankId, type TankSpec, type UpgradeKey,
} from './config';
import { drawPower } from './pickups';
import {
  applyPaint, bundlePrice, buyPower, buyTank, buyUpgrade, liveryFor, nextUpgradeCost, save, setCustomColor, setUsername,
  specFor, type Profile,
} from './profile';
import { PAINTS, PAINT_ORDER, drawPattern, livery, paletteFor, type Livery, type PaintId } from './paints';
import { Tank } from './tank';
import { icon, iconEl, insignia, rankFor, RANKS, type IconName } from './icons';
import { AVATARS, AVATAR_ORDER, avatarSvg } from './avatars';
import type { Sfx } from './sfx';
import { SettingsPanel } from './settingsPanel';
import { clearErrors, readErrors } from './errors';
import { countTo, growBar, tankBoughtFx, upgradeFx } from './garageFx';

export type Page = 'home' | 'garage' | 'inventory' | 'profile' | 'ranks' | 'settings' | 'help';

const $ = (id: string) => document.getElementById(id)!;
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const COIN_SVG =
  '<svg class="coin-ico" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="#B8862A"/><circle cx="10" cy="10" r="7" fill="#F0CB6A"/><rect x="9" y="5.5" width="2" height="9" rx="1" fill="#B8862A"/></svg>';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function coinLabel(n: number): HTMLSpanElement {
  const s = el('span', 'coin-label');
  s.innerHTML = COIN_SVG;
  s.append(fmt(n));
  return s;
}

// Draws a tank on a small canvas, using the same artwork as the battlefield
function preview(canvas: HTMLCanvasElement, spec: TankSpec, locked: boolean, paint?: Livery): void {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const t = new Tank(spec, 'player', 0, 0, -0.18);
  if (paint) t.livery = paint;
  t.turret = -0.42;
  // Fit hull plus gun, with every tank drawn at its true relative size
  const reach = 62 + 124 * 0.82; // largest rear overhang + longest gun
  const scale = Math.min(canvas.width / (reach * 1.08), canvas.height / (82 * 1.5));
  ctx.save();
  ctx.translate(canvas.width * 0.42, canvas.height / 2 + 4 * scale);
  ctx.scale(scale, scale);
  if (locked) ctx.filter = 'grayscale(0.85) brightness(0.6)';
  t.draw(ctx);
  ctx.restore();
}

// A paint chip: base colour with its pattern
function swatch(lv: Livery): HTMLCanvasElement {
  const c = el('canvas', 'swatch-chip');
  c.width = 56;
  c.height = 36;
  const ctx = c.getContext('2d')!;
  ctx.beginPath();
  ctx.roundRect(1, 1, 54, 34, 6);
  ctx.fillStyle = lv.base;
  ctx.fill();
  ctx.save();
  ctx.clip();
  drawPattern(ctx, lv, 1, 1, 54, 34, 5);
  ctx.restore();
  ctx.strokeStyle = paletteFor(lv.base).edge;
  ctx.lineWidth = 2;
  ctx.stroke();
  return c;
}

function powerIcon(k: PowerKind, size: number): HTMLCanvasElement {
  const c = el('canvas', 'power-icon');
  c.width = c.height = 40;
  c.style.width = c.style.height = `${size}px`;
  drawPower(c.getContext('2d')!, k, 20, 20, 0, false);
  return c;
}

const UPGRADE_ICON: Record<UpgradeKey, IconName> = { armor: 'shield', engine: 'gauge', gun: 'clock', hull: 'heart' };

function upgradeTotal(p: Profile, id: TankId): number {
  return UPGRADE_KEYS.reduce((n, k) => n + p.upgrades[id][k], 0);
}

function ago(ms: number): string {
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function duration(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m ${Math.floor(s % 60)}s`;
}

const LOBBY_KEY = 'sr.lobby';

// What the Battle button does: play alone, or open the Wi-Fi screen
export type LobbyMode = Mode | 'wifi';

export class Menu {
  page: Page = 'home';
  // Battle choice in the lobby, remembered on this device
  mode: LobbyMode = 'survival';
  teamSize = 3;
  private inspect: TankId;
  private show: { tank: Tank; t: number } | null = null;
  // Coins before the last purchase, so the balance can count down to the new total
  private coinsBefore: number | null = null;
  // A celebration for the garage to play once it has redrawn
  private garageFx: { k: 'upgrade'; key: UpgradeKey; prev: TankSpec } | { k: 'tank' } | null = null;
  private showCtx = ($('showcase') as HTMLCanvasElement).getContext('2d')!;
  private settingsPanel = new SettingsPanel($('settings-panel'));

  constructor(private profile: Profile, private sfx: Sfx) {
    this.inspect = profile.selected;
    // Swap <i data-icon> placeholders for real icons
    document.querySelectorAll<HTMLElement>('i[data-icon]').forEach((i) => {
      i.outerHTML = icon(i.dataset.icon as IconName, Number(i.dataset.size || 20));
    });
    document.querySelectorAll<HTMLElement>('[data-page]').forEach((b) =>
      b.addEventListener('click', () => {
        if (b.dataset.page !== this.page) this.sfx.tab();
        this.go(b.dataset.page as Page);
      }),
    );
    try {
      const saved = JSON.parse(localStorage.getItem(LOBBY_KEY) || '{}') as { mode?: unknown; teamSize?: unknown };
      if (saved.mode === 'tdm' || saved.mode === 'survival' || saved.mode === 'wifi') this.mode = saved.mode;
      if (typeof saved.teamSize === 'number') this.teamSize = Math.min(MATCH.maxTeam, Math.max(MATCH.minTeam, Math.round(saved.teamSize)));
    } catch {
      /* defaults */
    }
    document.querySelectorAll<HTMLButtonElement>('.mode-opt').forEach((b) =>
      b.addEventListener('click', () => {
        this.mode = b.dataset.mode as LobbyMode;
        this.saveLobby();
        this.renderMode();
      }),
    );
    $('diag-clear').addEventListener('click', () => {
      clearErrors();
      this.renderDiag();
    });
    $('size-minus').addEventListener('click', () => this.setTeamSize(this.teamSize - 1));
    $('size-plus').addEventListener('click', () => this.setTeamSize(this.teamSize + 1));
    $('prev-tank').addEventListener('click', () => this.cycleTank(-1));
    $('next-tank').addEventListener('click', () => this.cycleTank(1));

    const toRanks = () => {
      this.sfx.tab();
      this.go('ranks');
    };
    $('rank-card').addEventListener('click', toRanks);
    $('rank-card').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') toRanks();
    });
    $('profile-rank').addEventListener('click', toRanks);
    $('profile-avatar').addEventListener('click', () => {
      const picker = $('avatar-picker');
      picker.hidden = !picker.hidden;
    });
    $('name-edit').addEventListener('click', () => this.editName(true));
    $('name-cancel').addEventListener('click', () => this.editName(false));
    const saveName = () => {
      const ok = setUsername(this.profile, ($('name-input') as HTMLInputElement).value);
      $('name-error').hidden = ok;
      if (!ok) return;
      save(this.profile);
      this.editName(false);
      this.render();
    };
    $('name-form').addEventListener('submit', (e) => {
      e.preventDefault();
      saveName();
    });
    // Phones often close the keyboard without pressing Save: keep the new name anyway
    $('name-input').addEventListener('change', () => !$('name-form').hidden && saveName());
  }

  private cycleTank(dir: number): void {
    const owned = TANK_ORDER.filter((id) => this.profile.owned.includes(id));
    const i = owned.indexOf(this.profile.selected);
    this.profile.selected = owned[(i + dir + owned.length) % owned.length];
    save(this.profile);
    this.show = null;
    this.render();
  }

  // Spins the lobby tank on its platform; called every frame while the menu is up
  tick(dt: number): void {
    if (this.page !== 'home' || $('menu').hidden) return;
    const c = this.showCtx, W = c.canvas.width, H = c.canvas.height;
    const spec = specFor(this.profile, this.profile.selected);
    if (!this.show || this.show.tank.spec.id !== spec.id) this.show = { tank: new Tank(spec, 'player', 0, 0, 0), t: 0 };
    const sh = this.show, t = (sh.t += dt);
    sh.tank.livery = liveryFor(this.profile, this.profile.selected);
    sh.tank.hull = -Math.PI / 2 + t * 0.25;
    sh.tank.turret = sh.tank.hull + Math.sin(t * 0.9) * 0.7;

    c.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2 + 10;
    // Platform: glowing disc with a turning dashed ring
    const glow = c.createRadialGradient(cx, cy, 20, cx, cy, 220);
    glow.addColorStop(0, 'rgba(227,179,65,0.22)');
    glow.addColorStop(1, 'rgba(227,179,65,0)');
    c.fillStyle = glow;
    c.fillRect(0, 0, W, H);
    c.save();
    c.translate(cx, cy);
    c.scale(1, 0.92);
    c.fillStyle = 'rgba(20,24,15,0.85)';
    c.strokeStyle = 'rgba(227,179,65,0.55)';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(0, 0, 175, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.setLineDash([14, 10]);
    c.lineDashOffset = -t * 20;
    c.strokeStyle = 'rgba(227,179,65,0.3)';
    c.beginPath();
    c.arc(0, 0, 195, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + t * 0.1;
      c.fillStyle = 'rgba(227,179,65,0.5)';
      c.fillRect(Math.cos(a) * 160 - 3, Math.sin(a) * 160 - 3, 6, 6);
    }
    c.restore();
    const scale = 2.3 * Math.min(1, 112 / spec.length);
    c.save();
    c.translate(cx, cy);
    c.scale(scale, scale);
    sh.tank.draw(c);
    c.restore();
  }

  go(page: Page): void {
    this.page = page;
    if (page === 'garage') this.inspect = this.profile.selected;
    this.render();
    $('menu').scrollTop = 0;
  }

  render(): void {
    for (const id of ['home', 'garage', 'inventory', 'profile', 'ranks', 'settings', 'help'] as Page[]) $(`page-${id}`).hidden = id !== this.page;
    document.querySelectorAll<HTMLElement>('.tab').forEach((t) => {
      if (t.dataset.page === this.page) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    const p = this.profile;
    if (this.coinsBefore !== null) countTo($('coin-balance'), this.coinsBefore, p.coins, fmt);
    else $('coin-balance').textContent = fmt(p.coins);
    this.coinsBefore = null;
    $('user-name').textContent = p.username;
    $('user-avatar').innerHTML = avatarSvg(p.avatar);
    $('user-rank').textContent = rankFor(p.stats.kills).name;
    if (this.page === 'home') this.renderHome();
    if (this.page === 'garage') this.renderGarage();
    if (this.page === 'inventory') this.renderInventory();
    if (this.page === 'profile') this.renderProfile();
    if (this.page === 'ranks') this.renderRanks();
    if (this.page === 'settings') {
      this.settingsPanel.show();
      this.renderDiag();
    }
  }

  // ---- Home ----

  private saveLobby(): void {
    try {
      localStorage.setItem(LOBBY_KEY, JSON.stringify({ mode: this.mode, teamSize: this.teamSize }));
    } catch {
      /* not saved */
    }
  }

  private setTeamSize(n: number): void {
    this.teamSize = Math.min(MATCH.maxTeam, Math.max(MATCH.minTeam, n));
    this.saveLobby();
    this.renderMode();
  }

  private renderMode(): void {
    document.querySelectorAll<HTMLButtonElement>('.mode-opt').forEach((b) => {
      const on = b.dataset.mode === this.mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    const tdm = this.mode === 'tdm';
    $('team-size-row').hidden = !tdm;
    $('team-size').textContent = `${this.teamSize} v ${this.teamSize}`;
    ($('size-minus') as HTMLButtonElement).disabled = this.teamSize <= MATCH.minTeam;
    ($('size-plus') as HTMLButtonElement).disabled = this.teamSize >= MATCH.maxTeam;
    $('battle-sub').textContent =
      this.mode === 'wifi' ? 'with friends nearby' : tdm ? `vs bots · first to ${killLimit(this.teamSize)}` : 'endless waves · survive';
  }

  private renderHome(): void {
    this.renderMode();
    const p = this.profile, id = p.selected, spec = specFor(p, id);
    $('home-tank-name').textContent = spec.name.toUpperCase();
    $('home-tank-cls').textContent = spec.cls;
    const multi = p.owned.length > 1;
    ($('prev-tank') as HTMLButtonElement).hidden = !multi;
    ($('next-tank') as HTMLButtonElement).hidden = !multi;

    // One star per 4 upgrade levels
    const ups = upgradeTotal(p, id);
    const stars = $('home-tank-ups');
    stars.replaceChildren();
    for (let i = 0; i < 5; i++) stars.append(iconEl('star', 16, i < Math.ceil(ups / 4) ? 'ico on' : 'ico'));

    const quick: [IconName, string, string][] = [
      ['heart', fmt(spec.hp), 'Hit points'],
      ['shield', `${spec.armor.front}`, 'Front armor (mm)'],
      ['gauge', `${Math.round(spec.speed / 3.6)}`, 'Top speed (km/h)'],
      ['clock', `${spec.reload.toFixed(1)}s`, 'Reload'],
      ['burst', `${spec.damage}`, 'Damage'],
    ];
    const qs = $('home-tank-stats');
    qs.replaceChildren();
    for (const [ic, v, label] of quick) {
      const d = el('span', 'quick-stat');
      d.title = label;
      d.append(iconEl(ic, 18), el('b', '', v));
      qs.append(d);
    }

    const r = rankFor(p.stats.kills);
    $('rank-level').textContent = String(r.level);
    $('rank-name').textContent = r.name.toUpperCase();
    $('rank-fill').style.width = `${r.progress * 100}%`;
    $('rank-next').textContent = r.next === null ? 'Highest rank' : `${r.next - p.stats.kills} kills to ${rankFor(r.next).name}`;

    $('home-best').textContent = fmt(p.stats.bestScore);
    $('home-kills').textContent = fmt(p.stats.kills);
    $('home-battles').textContent = fmt(p.stats.battles);
    $('home-wave').textContent = fmt(p.stats.bestWave);

    const items = $('home-items');
    items.replaceChildren();
    for (const k of POWER_ORDER) {
      const tile = el('button', 'loadout-tile');
      tile.type = 'button';
      tile.title = `${POWERUPS[k].name} · key ${POWERUPS[k].key}`;
      tile.style.setProperty('--c', POWERUPS[k].color);
      tile.append(powerIcon(k, 30), el('span', 'loadout-n', `×${p.inventory[k]}`));
      if (p.inventory[k] === 0) tile.classList.add('empty');
      tile.addEventListener('click', () => this.go('inventory'));
      items.append(tile);
    }
    const more = el('button', 'loadout-tile add');
    more.type = 'button';
    more.title = 'Buy power-ups';
    more.append(el('span', 'plus', '+'));
    more.addEventListener('click', () => this.go('inventory'));
    items.append(more);

    const last = p.history[0];
    const lc = $('home-last');
    lc.replaceChildren();
    lc.hidden = !last;
    if (last) {
      lc.classList.toggle('win', last.won);
      lc.append(
        iconEl(last.won ? 'trophy' : 'skull', 18),
        el('span', 'last-res', last.won ? 'VICTORY' : last.mode === 'tdm' || last.mode === 'ffa' ? 'DEFEAT' : `WAVE ${last.wave}`),
        el('span', 'muted', `${last.kills} kills`),
        el('span', 'coin-text', `+${last.coins}`),
      );
    }
  }

  // ---- Garage ----

  private renderGarage(): void {
    const p = this.profile;
    const list = $('garage-list');
    list.replaceChildren();
    for (const id of TANK_ORDER) {
      const base = TANKS[id];
      const owned = p.owned.includes(id);
      const b = el('button', 'garage-item');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(id === this.inspect));
      const c = el('canvas');
      c.width = 120;
      c.height = 90;
      preview(c, specFor(p, id), !owned, liveryFor(p, id));
      const info = el('span', 'garage-item-info');
      info.append(el('span', 'tank-card-name', base.name.toUpperCase()), el('span', 'tank-card-cls', base.cls));
      const status = el('span', 'garage-status');
      if (id === p.selected) status.append(el('span', 'badge sel', 'SELECTED'));
      else if (owned) status.append(el('span', 'badge', 'OWNED'));
      else status.append(coinLabel(base.price));
      info.append(status);
      b.append(c, info);
      b.addEventListener('click', () => {
        this.inspect = id;
        this.renderGarage();
      });
      list.append(b);
    }
    this.renderDetail();
  }

  private renderDetail(): void {
    const p = this.profile, id = this.inspect, base = TANKS[id], spec = specFor(p, id);
    const owned = p.owned.includes(id);
    const d = $('garage-detail');
    d.replaceChildren();

    const head = el('div', 'detail-head');
    const c = el('canvas');
    c.width = 220;
    c.height = 170;
    preview(c, spec, !owned, owned ? liveryFor(p, id) : undefined);
    const stage = el('div', 'detail-preview');
    stage.append(c);
    const title = el('div', 'detail-title');
    title.append(el('h3', 'detail-name', base.name.toUpperCase()), el('span', 'tank-card-cls', base.cls), el('p', 'small muted', base.blurb));

    const action = el('div', 'detail-action');
    if (!owned) {
      const can = p.coins >= base.price;
      const buy = el('button', 'btn primary');
      buy.type = 'button';
      buy.append(`BUY · `, coinLabel(base.price));
      buy.disabled = !can;
      buy.addEventListener('click', () => {
        const before = p.coins;
        if (buyTank(p, id)) {
          this.sfx.unlock();
          this.sfx.newTank();
          this.coinsBefore = before;
          this.garageFx = { k: 'tank' };
          save(p);
          this.render();
        }
      });
      action.append(buy);
      if (!can) action.append(el('span', 'small muted', `You need ${fmt(base.price - p.coins)} more coins.`));
    } else if (p.selected === id) {
      const b = el('button', 'btn', 'SELECTED');
      b.type = 'button';
      b.disabled = true;
      action.append(b);
    } else {
      const b = el('button', 'btn primary', 'USE THIS TANK');
      b.type = 'button';
      b.addEventListener('click', () => {
        p.selected = id;
        save(p);
        this.render();
      });
      action.append(b);
    }
    title.append(action);
    head.append(stage, title);
    d.append(head);

    // Stats, upgraded value against the best any tank has
    const stats = el('div', 'detail-stats');
    // Each row reads its value from a spec, so an upgrade can animate old against new
    const rows: [IconName, string, (s: TankSpec) => number, number, (n: number) => string][] = [
      ['heart', 'Hit points', (s) => s.hp, 2700, fmt],
      ['shield', 'Front armor', (s) => s.armor.front, 360, (n) => `${Math.round(n)} mm`],
      ['side', 'Side armor', (s) => s.armor.side, 220, (n) => `${Math.round(n)} mm`],
      ['gauge', 'Top speed', (s) => s.speed, 300, (n) => `${Math.round(n / 3.6)} km/h`],
      ['clock', 'Reload', (s) => 1 / s.reload, 1 / 1.5, (n) => `${(1 / n).toFixed(1)} s`],
      ['burst', 'Damage', (s) => s.damage, 480, (n) => String(Math.round(n))],
      ['pierce', 'Penetration', (s) => s.pen, 290, (n) => `${Math.round(n)} mm`],
      ['eye', 'Vision', (s) => s.vision, 520, (n) => `${Math.round(n)} m`],
    ];
    const fx = this.garageFx;
    this.garageFx = null;
    const fills: HTMLElement[] = [];
    rows.forEach(([ic, name, get, max, label], i) => {
      const v = get(spec), pct = (n: number) => Math.min(100, (n / max) * 100);
      const r = el('div', 'stat-row');
      r.title = name;
      const bar = el('div', 'bar thin');
      const f = el('div', 'fill sand');
      f.style.width = `${pct(v)}%`;
      bar.append(f);
      fills.push(f);
      const num = el('span', 'small strong', label(v));
      r.append(iconEl(ic, 18), bar, num);
      stats.append(r);
      if (fx?.k === 'upgrade') {
        const old = get(fx.prev);
        if (Math.abs(old - v) > 1e-9) {
          growBar(f, pct(old), pct(v), 150 + i * 40);
          countTo(num, old, v, label, 700);
          r.classList.add('stat-up');
        }
      }
    });
    d.append(stats);

    const ups = el('div', 'upgrades');
    ups.append(el('h4', 'section-label', 'Upgrades'));
    if (!owned) ups.append(el('p', 'small muted', 'Buy this tank to upgrade it.'));
    const upRows = new Map<UpgradeKey, HTMLElement>();
    for (const key of UPGRADE_KEYS) {
      const row = this.upgradeRow(id, key, owned);
      upRows.set(key, row);
      ups.append(row);
    }
    d.append(ups);
    if (owned) d.append(this.paintShop(id));

    if (fx?.k === 'tank') tankBoughtFx({ preview: stage, fills });
    if (fx?.k === 'upgrade') {
      const u = UPGRADES[fx.key];
      upgradeFx({
        preview: stage,
        row: upRows.get(fx.key)!,
        label: `+${Math.round(u.per * 100)}% ${u.name.toUpperCase()}`,
        maxed: p.upgrades[id][fx.key] >= MAX_UPGRADE,
      });
    }
  }

  private paintShop(id: TankId): HTMLElement {
    const p = this.profile;
    const wrap = el('div', 'paints');
    const head = el('h4', 'section-label');
    head.append(iconEl('edit', 16), 'Paint job');
    wrap.append(head, el('p', 'small muted', `Paints are bought for the ${TANKS[id].name} only. Each tank unlocks its own. Enemy sand-brown is off limits.`));
    const grid = el('div', 'paint-grid');
    for (const k of PAINT_ORDER) {
      const spec = PAINTS[k], have = p.paints[id].includes(k), on = p.paint[id] === k;
      const b = el('button', `paint-swatch${on ? ' on' : ''}${have ? '' : ' locked'}`);
      b.type = 'button';
      b.title = spec.name;
      b.append(swatch(livery(k, p.customColor[id])), el('span', 'paint-name', spec.name));
      if (on) b.append(el('span', 'paint-tag', 'ON'));
      else if (have) b.append(el('span', 'paint-tag muted', 'OWNED'));
      else {
        const price = coinLabel(spec.price);
        if (p.coins < spec.price) b.classList.add('short');
        b.append(price);
      }
      b.addEventListener('click', () => {
        this.sfx.unlock();
        if (on) return;
        const before = p.coins;
        if (applyPaint(p, id, k)) {
          this.coinsBefore = before;
          if (have) this.sfx.tab();
          else this.sfx.buy();
          save(p);
          this.render();
        } else {
          this.sfx.deny();
          b.classList.remove('shake');
          void b.offsetWidth;
          b.classList.add('shake');
        }
      });
      grid.append(b);
    }
    wrap.append(grid);

    if (p.paints[id].includes('custom')) {
      const row = el('div', 'custom-paint');
      const input = el('input');
      input.type = 'color';
      input.value = p.customColor[id];
      input.setAttribute('aria-label', 'Custom paint colour');
      const msg = el('span', 'small muted', 'Pick any colour for the Custom paint.');
      input.addEventListener('change', () => {
        const problem = setCustomColor(p, id, input.value);
        if (problem) {
          this.sfx.deny();
          msg.textContent = problem;
          msg.className = 'small error';
          input.value = p.customColor[id];
          return;
        }
        if (p.paint[id] !== 'custom') applyPaint(p, id, 'custom');
        this.sfx.tab();
        save(p);
        this.render();
      });
      row.append(input, msg);
      wrap.append(row);
    }
    return wrap;
  }

  private upgradeRow(id: TankId, key: UpgradeKey, owned: boolean): HTMLElement {
    const p = this.profile, u = UPGRADES[key], lvl = p.upgrades[id][key];
    const r = el('div', 'upgrade-row');
    const name = el('div', 'upgrade-name');
    name.append(el('strong', '', u.name), el('span', 'small muted', `+${Math.round(u.per * 100)}% ${u.effect}`));
    r.append(iconEl(UPGRADE_ICON[key], 22, 'ico up-ico'));
    const pips = el('div', 'pips');
    pips.setAttribute('aria-label', `Level ${lvl} of ${MAX_UPGRADE}`);
    for (let i = 0; i < MAX_UPGRADE; i++) pips.append(el('span', i < lvl ? 'pip on' : 'pip'));
    const cost = nextUpgradeCost(p, id, key);
    const b = el('button', 'btn upgrade-btn');
    b.type = 'button';
    if (cost === null) {
      b.textContent = 'MAX';
      b.disabled = true;
    } else {
      b.append(coinLabel(cost));
      b.disabled = !owned;
      if (owned && p.coins < cost) b.classList.add('short');
      b.setAttribute('aria-label', `Upgrade ${u.name} for ${cost} coins`);
      b.addEventListener('click', () => {
        this.sfx.unlock();
        const prev = specFor(p, id), before = p.coins;
        if (buyUpgrade(p, id, key)) {
          this.sfx.upgrade(p.upgrades[id][key] >= MAX_UPGRADE);
          this.coinsBefore = before;
          this.garageFx = { k: 'upgrade', key, prev };
          save(p);
          this.render();
        } else {
          this.sfx.deny();
          b.classList.remove('shake');
          void b.offsetWidth;
          b.classList.add('shake');
        }
      });
    }
    r.append(name, pips, b);
    return r;
  }

  // ---- Inventory ----

  private renderInventory(): void {
    const p = this.profile;
    const grid = $('inv-grid');
    grid.replaceChildren();
    for (const k of POWER_ORDER) {
      const pw = POWERUPS[k], n = p.inventory[k];
      const card = el('div', 'inv-card');
      card.style.setProperty('--c', pw.color);
      const head = el('div', 'inv-head');
      const title = el('div', 'inv-title');
      title.append(el('strong', 'inv-name', pw.name), el('span', 'small muted', document.body.classList.contains('touch') ? 'Tap its button in battle' : `Key ${pw.key} in battle`));
      head.append(powerIcon(k, 56), title);
      const owned = el('div', 'inv-owned');
      owned.append(el('span', 'label', 'OWNED'), el('span', 'inv-count', String(n)), el('span', 'small muted', `/ ${INVENTORY_MAX}`));
      head.append(owned);
      card.append(head, el('p', 'small muted inv-detail', pw.detail));

      const buys = el('div', 'inv-buys');
      for (const count of [1, BUNDLE.count]) {
        const cost = bundlePrice(k, count);
        const b = el('button', count === 1 ? 'btn inv-btn' : 'btn inv-btn bundle');
        b.type = 'button';
        b.append(`BUY ${count} · `, coinLabel(cost));
        if (count > 1) b.append(el('span', 'save-tag', `−${Math.round(BUNDLE.discount * 100)}%`));
        const full = n + count > INVENTORY_MAX;
        b.disabled = full;
        if (!full && p.coins < cost) b.classList.add('short');
        b.setAttribute('aria-label', `Buy ${count} ${pw.name} for ${cost} coins`);
        b.addEventListener('click', () => this.purchase(k, count, b));
        buys.append(b);
      }
      card.append(buys);
      if (n >= INVENTORY_MAX) card.append(el('span', 'small muted', 'Full. Use some in battle first.'));
      grid.append(card);
    }
  }

  private purchase(k: PowerKind, count: number, b: HTMLElement): void {
    this.sfx.unlock();
    const before = this.profile.coins;
    if (buyPower(this.profile, k, count)) {
      this.coinsBefore = before;
      this.sfx.buy();
      save(this.profile);
      this.render();
      return;
    }
    this.sfx.deny();
    b.classList.remove('shake');
    void b.offsetWidth;
    b.classList.add('shake');
  }

  // Errors this device has logged, plus what it is, for sending to whoever fixes things
  private renderDiag(): void {
    const errs = readErrors();
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    $('diag-info').textContent = `Steel Ridge ${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'} · ${mem ? `${mem} GB memory · ` : ''}${navigator.userAgent.match(/Android [\d.]+|Chrome\/[\d.]+/g)?.join(' · ') ?? navigator.userAgent.slice(0, 80)}`;
    $('diag-errors').textContent = errs.length
      ? errs.map((e) => `${new Date(e.t).toLocaleString()}\n${e.msg}`).join('\n\n')
      : 'No errors logged.';
    ($('diag-clear') as HTMLButtonElement).hidden = !errs.length;
  }

  // ---- Profile ----

  private editName(on: boolean): void {
    $('name-view').hidden = on;
    $('name-form').hidden = !on;
    $('name-error').hidden = true;
    if (on) {
      const input = $('name-input') as HTMLInputElement;
      input.value = this.profile.username;
      input.focus();
      input.select();
    }
  }

  private renderProfile(): void {
    const p = this.profile, s = p.stats;
    $('profile-name').textContent = p.username;
    const av = $('profile-avatar');
    av.innerHTML = avatarSvg(p.avatar);
    av.append(iconEl('edit', 14, 'ico avatar-edit'));

    const r = rankFor(s.kills);
    $('profile-rank').replaceChildren(iconEl('chevron', 18), el('span', '', `${r.name} · rank ${r.level}`));
    $('profile-rank-fill').style.width = `${r.progress * 100}%`;
    $('profile-rank-next').textContent = r.next === null ? 'Highest rank reached' : `${r.next - s.kills} kills to ${rankFor(r.next).name}`;

    const hero: [IconName, string, string][] = [
      ['skull', 'Tanks destroyed', fmt(s.kills)],
      ['trophy', 'Best score', fmt(s.bestScore)],
      ['wave', 'Best wave', s.bestWave ? fmt(s.bestWave) : '—'],
    ];
    const heroEl = $('profile-hero');
    heroEl.replaceChildren();
    for (const [ic, k, v] of hero) {
      const d = el('div', 'hero-stat');
      d.append(iconEl(ic, 22), el('dd', '', v), el('dt', '', k));
      heroEl.append(d);
    }

    this.renderAvatars();

    const tiles: [IconName, string, string][] = [
      ['flag', 'Battles', fmt(s.battles)],
      ['target', 'Accuracy', s.shots ? `${Math.round((s.hits / s.shots) * 100)}%` : '—'],
      ['burst', 'Total score', fmt(s.totalScore)],
      ['crate', 'Coins earned', fmt(s.coinsEarned)],
      ['garage', 'Tanks owned', `${p.owned.length} / ${TANK_ORDER.length}`],
      ['clock', 'Time in battle', duration(s.timePlayed)],
    ];
    const grid = $('profile-stats');
    grid.replaceChildren();
    for (const [ic, k, v] of tiles) {
      const d = el('div', 'stat-card');
      const txt = el('div', 'stat-card-text');
      txt.append(el('dd', '', v), el('dt', '', k));
      d.append(iconEl(ic, 22, 'ico stat-card-ico'), txt);
      grid.append(d);
    }

    const body = $('history-body');
    body.replaceChildren();
    for (const m of p.history) {
      const tr = el('tr');
      const res = el('td', m.won ? 'win' : 'loss');
      const match = m.mode === 'tdm' || m.mode === 'ffa';
      const coop = m.mode === 'coop';
      res.append(iconEl(m.won ? 'trophy' : 'skull', 16), m.won ? ' Victory' : match ? ' Defeat' : ' Destroyed');
      tr.append(
        el('td', 'muted', ago(m.date)), el('td', '', m.tank), res,
        el('td', '', m.mode === 'tdm' ? 'Team DM' : m.mode === 'ffa' ? 'Free-for-all' : coop ? `Co-op ${m.wave}` : String(m.wave)),
        el('td', '', String(m.kills)), el('td', '', fmt(m.score)), el('td', 'coin-text', `+${m.coins}`),
      );
      body.append(tr);
    }
    $('history-empty').hidden = p.history.length > 0;
    (body.closest('.table-wrap') as HTMLElement).hidden = p.history.length === 0;
  }

  private renderAvatars(): void {
    const p = this.profile, level = rankFor(p.stats.kills).level;
    const grid = $('avatar-grid');
    grid.replaceChildren();
    for (const id of AVATAR_ORDER) {
      const a = AVATARS[id], open = level >= a.rank, on = p.avatar === id;
      const b = el('button', `avatar-option${on ? ' on' : ''}${open ? '' : ' locked'}`);
      b.type = 'button';
      const pic = el('span', 'avatar-pic');
      pic.innerHTML = avatarSvg(id);
      if (!open) pic.append(iconEl('lock', 18, 'ico avatar-lock'));
      b.append(pic, el('span', 'avatar-name', a.name), el('span', 'avatar-req', open ? (on ? 'EQUIPPED' : 'UNLOCKED') : RANKS[a.rank - 1][1]));
      b.title = open ? a.name : `Reach ${RANKS[a.rank - 1][1]} to unlock`;
      b.addEventListener('click', () => {
        if (!open) {
          this.sfx.deny();
          return;
        }
        p.avatar = id;
        save(p);
        this.sfx.tab();
        this.render();
      });
      grid.append(b);
    }
  }

  // ---- Ranks ----

  private renderRanks(): void {
    const kills = this.profile.stats.kills, r = rankFor(kills);
    const top = RANKS[RANKS.length - 1];
    const toTop = Math.max(0, top[0] - kills);

    const sum = $('ranks-summary');
    sum.replaceChildren();
    const badge = el('span', 'ranks-insignia');
    badge.innerHTML = insignia(r.level, 84);
    const info = el('div', 'ranks-info');
    info.append(el('span', 'ranks-label', 'CURRENT RANK'), el('h3', 'ranks-name', r.name.toUpperCase()));
    const line = el('p', 'muted');
    line.textContent = r.next === null
      ? `${fmt(kills)} tanks destroyed. You've reached the top rank.`
      : `${fmt(kills)} tanks destroyed · ${fmt(r.next - kills)} more to ${rankFor(r.next).name}`;
    info.append(line);
    const goal = el('div', 'ranks-goal');
    const bar = el('div', 'bar');
    const fill = el('div', 'fill sand');
    fill.style.width = `${Math.min(100, (kills / top[0]) * 100)}%`;
    bar.append(fill);
    goal.append(
      el('div', 'ranks-goal-head', ''),
      bar,
    );
    const head = goal.firstElementChild as HTMLElement;
    head.append(el('span', '', `Road to ${top[1]}`), el('strong', '', toTop ? `${fmt(toTop)} kills to go` : 'Complete'));
    info.append(goal);
    sum.append(badge, info);

    const ladder = $('rank-ladder');
    ladder.replaceChildren();
    for (let i = RANKS.length - 1; i >= 0; i--) {
      const [need, name] = RANKS[i], level = i + 1;
      const state = level < r.level ? 'done' : level === r.level ? 'current' : 'locked';
      const li = el('li', `rank-step ${state}`);
      const ins = el('span', 'step-insignia');
      ins.innerHTML = insignia(level, 52);
      const main = el('div', 'step-main');
      const title = el('div', 'step-title');
      title.append(el('strong', '', name), el('span', 'step-req', need === 0 ? 'Starting rank' : `${fmt(need)} kills`));
      main.append(title);
      if (state === 'current' && r.next !== null) {
        const b = el('div', 'bar thin');
        const f = el('div', 'fill sand');
        f.style.width = `${r.progress * 100}%`;
        b.append(f);
        main.append(b, el('span', 'small muted', `${fmt(kills - need)} / ${fmt(r.next - need)} kills to the next rank`));
      }
      const unlocks = AVATAR_ORDER.filter((a) => AVATARS[a].rank === level);
      if (unlocks.length) {
        const u = el('div', 'step-unlocks');
        u.append(el('span', 'tiny muted', 'UNLOCKS'));
        for (const a of unlocks) {
          const pic = el('span', 'step-avatar');
          pic.title = `${AVATARS[a].name} avatar`;
          pic.innerHTML = avatarSvg(a);
          u.append(pic);
        }
        main.append(u);
      }
      const status = el('span', 'step-status');
      if (state === 'done') status.append(iconEl('check', 18), 'Earned');
      else if (state === 'current') status.append(iconEl('chevron', 18), 'Current');
      else status.append(iconEl('lock', 16), `${fmt(need - kills)} to go`);
      li.append(ins, main, status);
      ladder.append(li);
    }
  }
}
