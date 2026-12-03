import { MATCH, ffaLimit, killLimit } from './config';
import { MAPS } from './maps';
import type { Game, MatchOptions } from './game';
import type { Pilot } from './pilot';
import { clientLink, hostLink, type GameInfo } from './net/link';
import type { PlayerCard, RoomOptions, RoomPlayer, ToClient } from './net/protocol';
import { ClientRoom, HostRoom, MATCH_TIMES } from './net/room';

const $ = (id: string) => document.getElementById(id)!;

type View = 'choose' | 'find' | 'room';

export interface LanHooks {
  card: () => PlayerCard; // this player's name, tank, paint and power-ups
  name: () => string;
  rename: (name: string) => boolean; // false if the name isn't allowed
  show: () => void; // bring up the Wi-Fi screen
  toMenu: () => void; // back to the main menu
  begin: (opts: MatchOptions) => Pilot[]; // hosting: start the battle on this phone
  joined: (msg: Extract<ToClient, { t: 'start' }>) => void; // joined: the host started
  lost: () => void; // the other side went away mid-match
}

// The Wi-Fi screen: host or join, the list of games nearby, and the waiting room
export class LanMenu {
  host: HostRoom | null = null;
  client: ClientRoom | null = null;
  private finder: ReturnType<typeof clientLink> | null = null;
  private view: View = 'choose';

  constructor(private game: Game, private hooks: LanHooks) {
    $('lan-host').addEventListener('click', () => this.saveName() && void this.startHosting());
    $('lan-join').addEventListener('click', () => this.saveName() && this.findGames());
    $('lan-name').addEventListener('change', () => this.saveName());
    $('lan-back').addEventListener('click', () => this.back());
    $('lan-manual').addEventListener('submit', (e) => {
      e.preventDefault();
      const addr = ($('lan-addr') as HTMLInputElement).value.trim();
      if (addr) void this.joinGame(addr);
    });
    $('lan-switch').addEventListener('click', () => {
      if (this.host) this.host.switchMyTeam();
      else this.client?.switchTeam();
    });
    // One stepper: tanks per side in Team DM, tanks in total in free-for-all
    const step = (d: number) => {
      const h = this.host;
      if (!h) return;
      if (h.opts.mode === 'ffa') h.setPlayers(h.opts.players + d);
      else h.setSize(h.opts.size + d);
    };
    $('lan-size-minus').addEventListener('click', () => step(-1));
    $('lan-size-plus').addEventListener('click', () => step(1));
    $('lan-start').addEventListener('click', () => this.host?.start());
  }

  // In a room or a match with other phones
  get active(): boolean {
    return !!(this.host || this.client);
  }

  // The name box on the Wi-Fi screen saves straight into the profile
  private saveName(): boolean {
    const input = $('lan-name') as HTMLInputElement;
    if (input.value.trim() === this.hooks.name()) return true;
    if (this.hooks.rename(input.value)) {
      input.value = this.hooks.name();
      this.error('');
      return true;
    }
    this.error('Names need at least 3 characters.');
    return false;
  }

  open(): void {
    ($('lan-name') as HTMLInputElement).value = this.hooks.name();
    this.error('');
    this.setView(this.active ? 'room' : 'choose');
    this.hooks.show();
  }

  // After a match: everyone is still connected, so go back to the room
  backToRoom(): void {
    this.host?.matchOver();
    this.open();
  }

  private setView(v: View): void {
    this.view = v;
    $('lan-choose').hidden = v !== 'choose';
    $('lan-find').hidden = v !== 'find';
    $('lan-room').hidden = v !== 'room';
    $('lan-back-text').textContent = v === 'room' ? 'LEAVE' : 'BACK';
    $('lan-title-text').textContent = v === 'room' ? (this.host?.title ?? this.client?.room?.title ?? 'JOINING…').toUpperCase() : 'PLAY OVER WI-FI';
    if (v === 'room') this.renderRoom();
  }

  private error(msg: string): void {
    $('lan-error').textContent = msg;
    $('lan-error').hidden = !msg;
  }

  private back(): void {
    if (this.view === 'room') this.leave();
    else if (this.view === 'find') {
      this.stopFinding();
      this.setView('choose');
    } else this.hooks.toMenu();
  }

  // Leave the room or match; a host leaving closes the game for everyone
  leave(): void {
    this.host?.close();
    this.client?.leave();
    this.host = null;
    this.client = null;
    this.game.net = 'off';
    this.setView('choose');
  }

  // ---- Hosting ----

  private async startHosting(): Promise<void> {
    this.error('');
    const room = new HostRoom(hostLink(), this.game, this.hooks.card(), (opts) => this.hooks.begin(opts));
    room.onChange = () => this.view === 'room' && this.renderRoom();
    try {
      await room.open();
    } catch {
      this.error("Couldn't open a game. Turn on Wi-Fi or your hotspot and try again.");
      return;
    }
    this.host = room;
    this.setView('room');
  }

  // ---- Joining ----

  private findGames(): void {
    this.error('');
    this.setView('find');
    this.renderGames([]);
    this.finder = clientLink();
    this.finder.scan((games) => this.renderGames(games));
  }

  private stopFinding(): void {
    this.finder?.stopScan();
    this.finder = null;
  }

  private renderGames(games: GameInfo[]): void {
    const list = $('lan-games');
    list.replaceChildren();
    $('lan-searching').hidden = games.length > 0;
    for (const g of games) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lan-game';
      b.disabled = !g.open || g.players >= g.max;
      const name = document.createElement('strong');
      name.textContent = g.name;
      const meta = document.createElement('span');
      meta.className = 'muted small';
      const kind = g.mode === 'ffa' ? 'Free-for-all' : g.mode === 'coop' ? 'Co-op Survival' : 'Team DM';
      meta.textContent = !g.open ? 'match in progress' : `${kind} · ${g.players} / ${g.max} players`;
      b.append(name, meta);
      b.addEventListener('click', () => void this.joinGame(g.addr));
      list.append(b);
    }
  }

  private async joinGame(addr: string): Promise<void> {
    this.error('');
    const link = this.finder ?? clientLink();
    this.finder?.stopScan();
    this.finder = null;
    const room = new ClientRoom(link, this.game, this.hooks.card());
    room.onChange = () => this.view === 'room' && this.renderRoom();
    room.onStart = (msg) => this.hooks.joined(msg);
    room.onRefused = (why) => {
      this.client = null;
      this.setView('find');
      this.findGames();
      this.error(why);
    };
    room.onClosed = () => {
      const midMatch = this.game.net === 'client' && this.game.state === 'playing';
      this.client = null;
      this.game.net = 'off';
      if (midMatch) this.hooks.lost();
      this.open();
      this.error('The host closed the game.');
    };
    this.client = room;
    this.setView('room');
    try {
      await room.join(addr);
    } catch {
      this.client = null;
      this.findGames();
      this.error("Couldn't reach that address. Check it and that you're on the same Wi-Fi.");
    }
  }

  // ---- Room ----

  // A row of choices; the host can tap them, joined players just see the pick
  private chips<T>(id: string, items: [T, string][], current: T, pick: ((v: T) => void) | null): void {
    const box = $(id);
    box.replaceChildren();
    for (const [v, label] of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = label;
      b.classList.toggle('on', v === current);
      b.disabled = !pick && v !== current;
      if (pick) b.addEventListener('click', () => pick(v));
      else b.tabIndex = -1;
      box.append(b);
    }
  }

  private renderRoom(): void {
    const host = this.host;
    const players: RoomPlayer[] = host?.players() ?? this.client?.room?.players ?? [];
    const myKey = host ? 0 : this.client?.room?.you ?? -1;
    const o: RoomOptions = host?.opts ?? this.client?.room?.opts ?? { mode: 'tdm', map: -1, time: 300, size: 3, players: 6 };
    const ffa = o.mode === 'ffa';
    const coop = o.mode === 'coop';
    const set = <K extends keyof RoomOptions>(k: K) => (host ? (v: RoomOptions[K]) => host.set(k, v) : null);

    this.chips('opt-mode', [['tdm', 'Team DM'], ['ffa', 'Free-for-all'], ['coop', 'Co-op Survival']], o.mode, set('mode'));
    this.chips('opt-map', [[-1, 'Random'], ...MAPS.map((m, i): [number, string] => [i, m.name])], o.map, set('map'));
    // Co-op is endless and humans only: no clock, no bots
    $('opt-time-row').hidden = $('opt-size-row').hidden = coop;
    this.chips('opt-time', MATCH_TIMES.map((t): [number, string] => [t, `${t / 60} min`]), o.time, set('time'));
    $('lan-size').textContent = ffa ? `${o.players} tanks` : `${o.size} v ${o.size}`;
    $('lan-size-note').textContent = `bots fill empty seats · first to ${ffa ? ffaLimit(o.players) : killLimit(o.size)} kills`;
    ($('lan-size-minus') as HTMLButtonElement).hidden = ($('lan-size-plus') as HTMLButtonElement).hidden = !host;
    if (host) {
      ($('lan-size-minus') as HTMLButtonElement).disabled = ffa ? o.players <= host.minPlayers : o.size <= host.minSize;
      ($('lan-size-plus') as HTMLButtonElement).disabled = ffa
        ? o.players >= MATCH.maxPlayers
        : o.size >= Math.max(MATCH.maxTeam, host.minSize);
    }

    const row = (p: RoomPlayer) => {
      const li = document.createElement('li');
      li.classList.toggle('me', p.key === myKey);
      const n = document.createElement('strong');
      n.textContent = p.name + (p.key === 0 ? ' (host)' : '');
      const t = document.createElement('span');
      t.className = 'muted small';
      t.textContent = p.tank;
      li.append(n, t);
      return li;
    };
    const bots = (n: number) => {
      const li = document.createElement('li');
      li.className = 'bots';
      li.textContent = `+ ${n} bot${n === 1 ? '' : 's'}`;
      return li;
    };
    $('lan-teams').hidden = ffa || coop;
    $('lan-ffa').hidden = !ffa && !coop;
    $('lan-all-title').textContent = coop ? 'YOUR SQUAD · VS AI WAVES' : 'EVERY TANK FOR ITSELF';
    if (ffa || coop) {
      const ul = $('lan-all');
      ul.replaceChildren(...players.map(row));
      if (ffa && o.players > players.length) ul.append(bots(o.players - players.length));
    } else {
      for (const team of ['alpha', 'bravo']) {
        const ul = $(`lan-${team}`);
        const mine = players.filter((p) => p.team === team);
        ul.replaceChildren(...mine.map(row));
        if (o.size > mine.length) ul.append(bots(o.size - mine.length));
      }
    }

    const joined = players.length;
    $('lan-status').textContent = host
      ? joined < 2
        ? 'Waiting for players to join… you can also start now against bots.'
        : `${joined} players in. Start when everyone's ready.`
      : this.client?.room
        ? `Waiting for the host to start… (${joined} players)`
        : 'Connecting…';
    $('lan-switch').hidden = ffa || coop;
    $('lan-start').hidden = !host;
    const addrs = host?.addresses.filter((a) => !a.startsWith('tab:')) ?? [];
    $('lan-addresses').textContent = addrs.length ? `If your game doesn't show up for friends, they can type: ${addrs.join(' or ')}` : '';
    $('lan-title-text').textContent = (host?.title ?? this.client?.room?.title ?? 'JOINING…').toUpperCase();
  }
}
