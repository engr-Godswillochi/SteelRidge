import { AP_MAGAZINE, TEAM_NAME, CELL, GRID_H, GRID_W, POWERUPS, POWER_ORDER, WORLD_H, WORLD_W, type PowerKind, type TankSpec } from './config';
import { drawPower, pickupColor } from './pickups';
import type { Face } from './combat';
import type { Game } from './game';

const $ = (id: string) => document.getElementById(id)!;
const FACES: Face[] = ['front', 'rear', 'left', 'right'];

function mmss(t: number): string {
  const s = Math.floor(t);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'TH' : ['TH', 'ST', 'ND', 'RD'][n % 10] ?? 'TH';
  return `${n}${s}`;
}

export class Hud {
  private root = $('hud');
  private hpFill = $('hp-fill');
  private hpText = $('hp-text');
  private waveText = $('wave-text');
  private waveSub = $('wave-sub');
  private score = $('score');
  private runCoins = $('run-coins');
  private feedEl = $('feed');
  private banner = $('banner');
  private bannerTitle = $('banner-title');
  private bannerSub = $('banner-sub');
  private apBtn = $('ammo-ap');
  private heBtn = $('ammo-he');
  private apCount = $('ap-count');
  private heCount = $('he-count');
  private reloadFill = $('reload-fill');
  private reloadLabel = $('reload-label');
  private magPips: HTMLElement[] = [];
  private mini = $('minimap') as HTMLCanvasElement;
  private miniCtx = this.mini.getContext('2d')!;
  private miniBase = document.createElement('canvas');
  private miniVersion = -1;
  private bannerTimer = 0;
  // Leaderboard: up while you wait to respawn, or when pinned by tapping the score bar
  private board = $('scoreboard');
  private boardPinned = false;
  private boardKey = '';
  private text = new Map<HTMLElement, string>();

  private items = new Map<PowerKind, { btn: HTMLButtonElement; count: HTMLElement; time: HTMLElement; fill: HTMLElement }>();

  constructor(onAmmo: (a: 'AP' | 'HE') => void, onPower: (k: PowerKind) => void) {
    this.miniBase.width = this.mini.width;
    this.miniBase.height = this.mini.height;
    this.apBtn.addEventListener('click', () => onAmmo('AP'));
    this.heBtn.addEventListener('click', () => onAmmo('HE'));
    this.buildItems(onPower);
    $('hud-wave').addEventListener('click', () => (this.boardPinned = !this.boardPinned));
    // Opened from the score bar: a tap anywhere closes it again
    this.board.addEventListener('click', () => (this.boardPinned = false));
    const mag = $('ap-mag');
    for (let i = 0; i < AP_MAGAZINE.size; i++) mag.append((this.magPips[i] = document.createElement('span')));
  }

  private buildItems(onPower: (k: PowerKind) => void): void {
    const bar = $('hud-items');
    for (const k of POWER_ORDER) {
      const pw = POWERUPS[k];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'item-btn';
      btn.style.setProperty('--c', pw.color);
      btn.title = `${pw.name} (${pw.key}): ${pw.detail}`;
      btn.setAttribute('aria-label', `${pw.name}, key ${pw.key}`);
      const icon = document.createElement('canvas');
      icon.width = icon.height = 40;
      drawPower(icon.getContext('2d')!, k, 20, 20, 0, false);
      const key = document.createElement('span');
      key.className = 'item-key';
      key.textContent = pw.key;
      const count = document.createElement('span');
      count.className = 'item-count';
      const time = document.createElement('span');
      time.className = 'item-time';
      const track = document.createElement('span');
      track.className = 'item-track';
      const fill = document.createElement('span');
      fill.className = 'item-fill';
      track.append(fill);
      btn.append(icon, key, count, time, track);
      // Keep focus on the game so Space doesn't press this button again
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => onPower(k));
      bar.append(btn);
      this.items.set(k, { btn, count, time, fill });
    }
  }

  // Only touch the DOM when the text actually changes
  private set(el: HTMLElement, value: string): void {
    if (this.text.get(el) === value) return;
    el.textContent = value;
    this.text.set(el, value);
  }

  setup(spec: TankSpec, mode: string): void {
    // Coins only drop in Survival
    $('hud-coins').hidden = mode !== 'survival' && mode !== 'coop';
    this.set($('tank-name'), spec.name.toUpperCase());
    this.set($('tank-cls'), spec.cls);
    this.set($('armor-front-val'), `${spec.armor.front} mm`);
    this.set($('armor-side-val'), `${spec.armor.side} mm`);
    this.set($('armor-rear-val'), `${spec.armor.rear} mm`);
    $('armor-front').setAttribute('stroke-width', String(2 + spec.armor.front / 30));
    $('armor-rear').setAttribute('stroke-width', String(2 + spec.armor.rear / 30));
    $('armor-left').setAttribute('stroke-width', String(2 + spec.armor.side / 30));
    $('armor-right').setAttribute('stroke-width', String(2 + spec.armor.side / 30));
    this.feedEl.replaceChildren();
    this.miniVersion = -1;
  }

  show(on: boolean): void {
    this.root.hidden = !on;
    this.boardPinned = false;
    this.board.hidden = true;
    if (!on) this.banner.hidden = true;
  }

  showBanner(title: string, sub: string): void {
    this.bannerTitle.textContent = title;
    this.bannerSub.textContent = sub;
    this.banner.hidden = false;
    this.banner.classList.remove('show');
    void this.banner.offsetWidth; // restart the CSS animation
    this.banner.classList.add('show');
    this.bannerTimer = 2.6;
  }

  feed(main: string, detail: string, gain: string): void {
    const item = document.createElement('div');
    item.className = 'feed-item';
    const strong = document.createElement('span');
    strong.className = 'feed-main';
    strong.textContent = main;
    item.append(strong);
    if (detail) item.append(` · ${detail}`);
    if (gain) {
      const g = document.createElement('span');
      g.className = 'feed-gain';
      g.textContent = ` ${gain}`;
      item.append(g);
    }
    this.feedEl.prepend(item);
    while (this.feedEl.children.length > 4) this.feedEl.lastElementChild!.remove();
    setTimeout(() => item.classList.add('fade'), 4500);
    setTimeout(() => item.remove(), 5200);
  }

  update(g: Game, dt: number): void {
    const p = g.player;
    if (!p) return;

    const pct = Math.max(0, p.hp / p.spec.hp);
    this.hpFill.style.width = `${pct * 100}%`;
    this.hpFill.classList.toggle('low', pct < 0.35);
    this.set(this.hpText, `${Math.max(0, Math.ceil(p.hp))} / ${p.spec.hp}`);

    if (g.mode === 'ffa') {
      // Your place and kills, and who's leading
      const me = g.me!;
      const [place] = g.place();
      const leader = g.pilots.reduce((a, b) => (b.kills > a.kills ? b : a));
      this.set(this.waveText, `${ordinal(place)} · ${me.kills} KILL${me.kills === 1 ? '' : 'S'}`);
      this.set(
        this.waveSub,
        `${leader === me ? 'You lead' : `${leader.name} leads with ${leader.kills}`} · first to ${g.match.limit} · ${mmss(g.match.timeLeft)} left`,
      );
    } else if (g.mode === 'tdm') {
      // Your team first: "ALPHA 7 : 4 BRAVO"
      const mine = g.me!.team, theirs = mine === 'alpha' ? 'bravo' : 'alpha';
      const sc = g.match.score;
      this.set(this.waveText, `${TEAM_NAME[mine]} ${sc[mine]} : ${sc[theirs]} ${TEAM_NAME[theirs]}`);
      this.set(this.waveSub, `First to ${g.match.limit} · ${mmss(g.match.timeLeft)} left · K ${g.me!.kills} / D ${g.me!.deaths}`);
    } else {
      const left = g.enemies.filter((e) => e.alive).length;
      // Co-op: how much of the squad is still standing
      const up = g.pilots.filter((p) => p.tank.alive).length;
      const squad = g.mode === 'coop' ? ` · squad ${up}/${g.pilots.length}` : '';
      if (g.practice) {
        this.set(this.waveText, 'PRACTICE RANGE');
        this.set(this.waveSub, `${left} target${left === 1 ? '' : 's'} · nothing shoots back`);
      } else {
        this.set(this.waveText, g.wave === 0 ? 'GET READY' : `WAVE ${g.wave}`);
        this.set(
          this.waveSub,
          `${g.world.biome.name} · ${g.intermission > 0 ? `next wave in ${Math.ceil(g.intermission)}s` : `${left} enemies left`}${squad} · ${mmss(g.elapsed)}`,
        );
      }
    }
    this.set(this.score, g.score.toLocaleString('en-US'));
    this.set(this.runCoins, g.coins.toLocaleString('en-US'));

    for (const [k, it] of this.items) {
      const n = g.inventory[k];
      const left = k === 'repair' ? 0 : g.buffs[k];
      this.set(it.count, `×${n}`);
      this.set(it.time, left > 0 ? `${Math.ceil(left)}s` : '');
      it.fill.style.width = left > 0 ? `${(left / POWERUPS[k].duration) * 100}%` : '0%';
      it.btn.classList.toggle('active', left > 0);
      it.btn.classList.toggle('empty', n === 0 && left <= 0);
    }

    this.set(this.apCount, String(g.ammo.AP));
    this.set(this.heCount, String(g.ammo.HE));
    this.apBtn.classList.toggle('selected', g.selected === 'AP');
    this.heBtn.classList.toggle('selected', g.selected === 'HE');
    this.apBtn.classList.toggle('empty', g.ammo.AP === 0);
    this.heBtn.classList.toggle('empty', g.ammo.HE === 0);
    this.apBtn.setAttribute('aria-pressed', String(g.selected === 'AP'));
    this.heBtn.setAttribute('aria-pressed', String(g.selected === 'HE'));

    for (let i = 0; i < this.magPips.length; i++) this.magPips[i].classList.toggle('on', i < p.mag);
    // The short gaps inside an AP magazine don't count as reloading
    const reloading = p.reloadLeft > 0 && p.reloadTotal >= p.spec.reload;
    this.reloadFill.style.width = `${(reloading ? 1 - p.reloadLeft / p.reloadTotal : 1) * 100}%`;
    this.apBtn.classList.toggle('reloading', p.magReload);
    this.set(this.reloadLabel, reloading ? 'RELOADING' : 'READY');
    this.reloadLabel.classList.toggle('busy', reloading);

    for (const f of FACES) {
      const hit = !!p.lastHit && p.lastHit.face === f && g.elapsed - p.lastHit.t < 0.7;
      $(`armor-${f}`).classList.toggle('hit', hit);
    }

    this.updateBoard(g);

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.banner.hidden = true;
    }
    this.drawMinimap(g);
  }

  // Everyone's kills and deaths, best first; Team DM splits it by team
  private updateBoard(g: Game): void {
    const me = g.me!;
    const dead = !me.tank.alive;
    const show = (g.versus || g.mode === 'coop') && (dead || this.boardPinned);
    this.board.hidden = !show;
    this.root.classList.toggle('board-up', show);
    if (!show) return;
    const head = !dead ? 'LEADERBOARD' : g.mode === 'coop' ? 'DESTROYED · BACK WHEN THE WAVE IS CLEARED' : `DESTROYED · BACK IN ${Math.max(1, Math.ceil(me.respawnIn))}`;
    const ranked = [...g.pilots].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || b.score - a.score);
    const key = head + ranked.map((p) => `${p.id}:${p.kills}:${p.deaths}:${p.tank.alive}`).join(',') + g.match.score.alpha + g.match.score.bravo;
    if (key === this.boardKey) return;
    this.boardKey = key;
    this.set($('sb-head'), head);
    $('sb-head').classList.toggle('dead', dead);
    this.board.classList.toggle('dead', dead);
    this.set($('sb-hint'), dead ? 'Tap the score bar any time to see this' : 'Tap anywhere to close');
    // Team DM: the match score, big, your side first
    const score = $('sb-score');
    score.hidden = g.mode !== 'tdm';
    if (g.mode === 'tdm') {
      const mine = me.team, theirs = mine === 'alpha' ? 'bravo' : 'alpha';
      score.innerHTML = '';
      const a = document.createElement('span'), vs = document.createElement('span'), b = document.createElement('span');
      a.className = 'friends';
      a.textContent = `${TEAM_NAME[mine]} ${g.match.score[mine]}`;
      vs.textContent = ':';
      b.className = 'foes';
      b.textContent = `${g.match.score[theirs]} ${TEAM_NAME[theirs]}`;
      score.append(a, vs, b);
    }

    const table = (title: string | null, list: typeof ranked, cls: string) => {
      const box = document.createElement('div');
      box.className = `sb-table ${cls}`;
      if (title) {
        const h = document.createElement('p');
        h.className = 'sb-title';
        h.textContent = title;
        box.append(h);
      }
      const hdr = document.createElement('div');
      hdr.className = 'sb-row sb-cols';
      hdr.innerHTML = '<span>#</span><span>Player</span><span>Kills</span><span>Deaths</span><span>Score</span>';
      box.append(hdr);
      list.forEach((p, i) => {
        const row = document.createElement('div');
        row.className = 'sb-row';
        row.classList.toggle('me', p === me);
        row.classList.toggle('down', !p.tank.alive);
        const name = document.createElement('span');
        name.className = 'sb-name';
        name.textContent = p.name;
        if (p.bot) {
          const tag = document.createElement('em');
          tag.textContent = 'BOT';
          name.append(tag);
        }
        const cell = (v: string | number) => {
          const c = document.createElement('span');
          c.textContent = String(v);
          return c;
        };
        row.append(cell(i + 1), name, cell(p.kills), cell(p.deaths), cell(p.score.toLocaleString('en-US')));
        box.append(row);
      });
      return box;
    };
    const body = $('sb-body');
    if (g.mode === 'tdm') {
      const mine = me.team, theirs = mine === 'alpha' ? 'bravo' : 'alpha';
      body.replaceChildren(
        table(`${TEAM_NAME[mine]} ${g.match.score[mine]}`, ranked.filter((p) => p.team === mine), 'friends'),
        table(`${TEAM_NAME[theirs]} ${g.match.score[theirs]}`, ranked.filter((p) => p.team === theirs), 'foes'),
      );
    } else {
      body.replaceChildren(table(null, ranked, 'all'));
    }
    body.classList.toggle('two', g.mode === 'tdm' || ranked.length > 8);
    if (g.mode === 'ffa' && ranked.length > 8) {
      // Split a long free-for-all list into two columns
      const all = body.firstElementChild as HTMLElement;
      const rows = [...all.querySelectorAll('.sb-row:not(.sb-cols)')];
      const second = table(null, [], 'all');
      rows.slice(Math.ceil(rows.length / 2)).forEach((r) => second.append(r));
      body.append(second);
    }
  }

  private drawMinimap(g: Game): void {
    const ctx = this.miniCtx, W = this.mini.width, H = this.mini.height;
    const sx = W / WORLD_W, sy = H / WORLD_H;
    if (g.world.version !== this.miniVersion) {
      this.miniVersion = g.world.version;
      const b = this.miniBase.getContext('2d')!;
      const bi = g.world.biome;
      b.fillStyle = bi.mini.ground;
      b.fillRect(0, 0, W, H);
      for (let gy = 0; gy < GRID_H; gy++) {
        for (let gx = 0; gx < GRID_W; gx++) {
          const block = g.world.grid[gy * GRID_W + gx];
          if (!block) continue;
          b.fillStyle = block.kind === 'wall' ? bi.wall.fill : bi.building.fill;
          b.fillRect(gx * CELL * sx, gy * CELL * sy, CELL * sx + 0.5, CELL * sy + 0.5);
        }
      }
      b.fillStyle = bi.mini.tree;
      for (const t of g.world.trees) {
        if (!t.alive) continue;
        b.beginPath();
        b.arc(t.x * sx, t.y * sy, Math.max(1.2, t.r * sx), 0, Math.PI * 2);
        b.fill();
      }
    }
    ctx.drawImage(this.miniBase, 0, 0);

    const p = g.player!;
    ctx.strokeStyle = 'rgba(233,228,210,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(g.cam.x * sx, g.cam.y * sy, (g.viewW / g.zoom) * sx, (g.viewH / g.zoom) * sy);
    ctx.strokeStyle = 'rgba(93,183,232,0.55)';
    ctx.beginPath();
    ctx.arc(p.x * sx, p.y * sy, p.spec.vision * sx, 0, Math.PI * 2);
    ctx.stroke();

    for (const e of g.enemies) {
      if (e.alive) continue;
      ctx.fillStyle = '#6E6C60';
      ctx.fillRect(e.x * sx - 2, e.y * sy - 2, 4, 4);
    }
    const diamond = (x: number, y: number, s: number) => {
      ctx.beginPath();
      ctx.moveTo(x, y - s);
      ctx.lineTo(x + s, y);
      ctx.lineTo(x, y + s);
      ctx.lineTo(x - s, y);
      ctx.closePath();
    };
    for (const [id, s] of g.seen) {
      if (g.visible.has(id) || g.elapsed - s.t > 10) continue;
      ctx.strokeStyle = '#F2843A';
      ctx.lineWidth = 1.5;
      diamond(s.x * sx, s.y * sy, 4);
      ctx.stroke();
    }
    for (const k of g.pickups.list) {
      if (k.kind === 'coin') {
        ctx.fillStyle = '#F0CB6A';
        ctx.fillRect(k.x * sx - 1.5, k.y * sy - 1.5, 3, 3);
        continue;
      }
      ctx.fillStyle = ctx.strokeStyle = pickupColor(k.kind);
      ctx.lineWidth = 1.5;
      ctx.fillRect(k.x * sx - 3, k.y * sy - 3, 6, 6);
      ctx.beginPath();
      ctx.arc(k.x * sx, k.y * sy, 5 + (g.elapsed * 6) % 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#F2843A';
    for (const e of g.enemies) {
      if (!e.alive || !g.visible.has(e.id)) continue;
      diamond(e.x * sx, e.y * sy, 4);
      ctx.fill();
    }
    // Other players: teammates always, the other side when spotted
    for (const pl of g.pilots) {
      const t = pl.tank;
      if (pl === g.me || !t.alive) continue;
      const friend = pl.team === g.me!.team;
      if (!friend && !g.visible.has(t.id)) continue;
      ctx.fillStyle = friend ? '#9AD4F2' : '#F2843A';
      if (friend) {
        ctx.beginPath();
        ctx.arc(t.x * sx, t.y * sy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        diamond(t.x * sx, t.y * sy, 4);
        ctx.fill();
      }
    }

    ctx.save();
    ctx.translate(p.x * sx, p.y * sy);
    ctx.rotate(p.hull);
    ctx.fillStyle = p.alive ? '#5DB7E8' : '#6E6C60';
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-4, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
