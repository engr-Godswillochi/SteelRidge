import { MATCH, TEAMS } from '../config';
import type { Game, MatchOptions } from '../game';
import type { Pilot } from '../pilot';
import type { ClientLink, HostLink } from './link';
import { PROTOCOL, type PlayerCard, type RoomOptions, type RoomPlayer, type ToClient, type ToHost } from './protocol';

interface Seat {
  key: number; // connection number, 0 = this phone
  card: PlayerCard;
  team: string;
}

export const MATCH_TIMES = [180, 300, 480, 600];

// The waiting room on the hosting phone: players join and pick sides, the host picks
// the game type, map, length and number of tanks, then starts the match for everyone.
// Bots fill whatever seats are left.
export class HostRoom {
  seats: Seat[];
  opts: RoomOptions = { mode: 'tdm', map: -1, time: 300, size: 3, players: 6 };
  inMatch = false;
  addresses: string[] = [];
  onChange: () => void = () => {};
  private pilotOf = new Map<number, number>(); // connection -> pilot id
  private pending = new Set<number>(); // connected, not yet said hello

  constructor(
    private link: HostLink,
    private game: Game,
    private me: PlayerCard,
    private begin: (opts: MatchOptions) => Pilot[],
  ) {
    this.seats = [{ key: 0, card: me, team: 'alpha' }];
  }

  get title(): string {
    return `${this.me.name}'s game`;
  }

  async open(): Promise<void> {
    this.link.onJoin = (peer) => this.pending.add(peer);
    this.link.onLeave = (peer) => this.left(peer);
    this.link.onMessage = (peer, data) => {
      try {
        this.receive(peer, JSON.parse(data) as ToHost);
      } catch {
        /* not one of ours */
      }
    };
    this.addresses = await this.link.open(this.info());
    this.onChange();
  }

  private info() {
    return { name: this.title, players: this.seats.length, max: MATCH.maxPlayers, open: !this.inMatch, mode: this.opts.mode };
  }

  private send(peer: number, msg: ToClient): void {
    this.link.send(peer, JSON.stringify(msg));
  }

  private receive(peer: number, msg: ToHost): void {
    if (msg.t === 'hello') {
      this.pending.delete(peer);
      if (msg.v !== PROTOCOL) return this.send(peer, { t: 'refused', why: 'This game is on a different version. Install the same app on both phones.' });
      if (this.inMatch) return this.send(peer, { t: 'refused', why: 'That match has already started. Join when it ends.' });
      if (this.seats.length >= MATCH.maxPlayers) return this.send(peer, { t: 'refused', why: `That game is full (${MATCH.maxPlayers} players).` });
      if (this.seats.some((s) => s.key === peer)) return;
      this.seats.push({ key: peer, card: msg.card, team: this.smallerTeam() });
      this.changed();
    } else if (msg.t === 'team') {
      const seat = this.seats.find((s) => s.key === peer);
      if (seat && !this.inMatch && this.opts.mode === 'tdm') {
        seat.team = seat.team === 'alpha' ? 'bravo' : 'alpha';
        this.changed();
      }
    } else if (msg.t === 'cmd') {
      const id = this.pilotOf.get(peer);
      if (this.inMatch && id !== undefined) this.game.remoteCommand(id, msg);
    } else if (msg.t === 'bye') {
      this.left(peer);
    }
  }

  private left(peer: number): void {
    this.pending.delete(peer);
    const i = this.seats.findIndex((s) => s.key === peer);
    if (i < 0) return;
    this.seats.splice(i, 1);
    const id = this.pilotOf.get(peer);
    if (this.inMatch && id !== undefined) this.game.remoteLeft(id);
    this.pilotOf.delete(peer);
    this.changed();
  }

  private smallerTeam(): string {
    const n = (t: string) => this.seats.filter((s) => s.team === t).length;
    return n('bravo') < n('alpha') ? 'bravo' : 'alpha';
  }

  // Tanks per side can't be fewer than the bigger team of real players
  get minSize(): number {
    return Math.max(MATCH.minTeam, ...TEAMS.map((t) => this.seats.filter((s) => s.team === t).length));
  }

  // Free-for-all can't have fewer tanks than real players
  get minPlayers(): number {
    return Math.max(2, this.seats.length);
  }

  // Change one of the host's picks, keeping the numbers within what fits
  set<K extends keyof RoomOptions>(key: K, value: RoomOptions[K]): void {
    this.opts[key] = value;
    this.changed();
  }

  setSize(n: number): void {
    // Bots fill up to 7 a side; only real players can push a side past that
    this.set('size', Math.max(this.minSize, Math.min(MATCH.maxTeam, n)));
  }

  setPlayers(n: number): void {
    this.set('players', Math.max(this.minPlayers, Math.min(MATCH.maxPlayers, n)));
  }

  switchMyTeam(): void {
    const me = this.seats[0];
    me.team = me.team === 'alpha' ? 'bravo' : 'alpha';
    this.changed();
  }

  players(): RoomPlayer[] {
    return this.seats.map((s) => ({ key: s.key, name: s.card.name, team: s.team, tank: s.card.spec.name }));
  }

  private changed(): void {
    const o = this.opts;
    o.size = Math.max(o.size, this.minSize);
    o.players = Math.max(o.players, this.minPlayers);
    const players = this.players();
    for (const s of this.seats) {
      if (s.key !== 0) this.send(s.key, { t: 'room', you: s.key, title: this.title, opts: { ...o }, players });
    }
    this.link.advertise(this.info());
    this.onChange();
  }

  start(): void {
    const guests = this.seats.filter((s) => s.key !== 0);
    // Messages for one pilot go to that player's connection; the rest go to everyone
    const peerOf = new Map<number, number>();
    this.game.hostOut = (msg, to) => {
      const data = JSON.stringify(msg);
      if (to === undefined) this.link.broadcast(data);
      else {
        const peer = peerOf.get(to);
        if (peer !== undefined) this.link.send(peer, data);
      }
    };
    const o = this.opts;
    const pilots = this.begin({
      mode: o.mode, teamSize: Math.max(o.size, this.minSize), players: Math.max(o.players, this.minPlayers),
      map: o.map, time: o.time, name: this.me.name, team: this.seats[0].team,
      humans: guests.map((g) => ({ card: g.card, team: g.team })),
    });
    this.pilotOf.clear();
    guests.forEach((g, i) => {
      this.pilotOf.set(g.key, pilots[i].id);
      peerOf.set(pilots[i].id, g.key);
      this.send(g.key, this.game.startMessage(pilots[i].id));
    });
    this.inMatch = true;
    this.link.advertise(this.info());
  }

  // Back to the room after a match, with everyone still connected
  matchOver(): void {
    this.inMatch = false;
    this.pilotOf.clear();
    this.changed();
  }

  close(): void {
    this.link.broadcast(JSON.stringify({ t: 'closed' } satisfies ToClient));
    this.link.close();
    this.game.hostOut = null;
  }
}

// A joining phone: connects, waits in the room, then plays what the host runs
export class ClientRoom {
  room: Extract<ToClient, { t: 'room' }> | null = null;
  inMatch = false;
  onChange: () => void = () => {};
  onStart: (msg: Extract<ToClient, { t: 'start' }>) => void = () => {};
  onRefused: (why: string) => void = () => {};
  onClosed: () => void = () => {};
  private timer = 0;

  constructor(
    private link: ClientLink,
    private game: Game,
    private card: PlayerCard,
  ) {}

  async join(addr: string): Promise<void> {
    this.link.onMessage = (data) => {
      try {
        this.receive(JSON.parse(data) as ToClient);
      } catch {
        /* not one of ours */
      }
    };
    this.link.onClose = () => this.closed();
    // A game that never answers is gone or unreachable
    this.timer = window.setTimeout(() => {
      if (!this.room) this.refused('No answer from that game. Check you are on the same Wi-Fi or hotspot.');
    }, 6000);
    await this.link.connect(addr);
    this.send({ t: 'hello', v: PROTOCOL, card: this.card });
  }

  private send(msg: ToHost): void {
    this.link.send(JSON.stringify(msg));
  }

  private receive(msg: ToClient): void {
    if (msg.t === 'room') {
      clearTimeout(this.timer);
      this.room = msg;
      if (this.inMatch && this.game.state !== 'playing') this.inMatch = false;
      this.onChange();
    } else if (msg.t === 'start') {
      this.inMatch = true;
      this.game.clientOut = (m) => this.send(m);
      this.onStart(msg);
    } else if (msg.t === 's') {
      this.game.applySnapshot(msg);
    } else if (msg.t === 'end') {
      this.game.endFromHost(msg);
      this.inMatch = false;
    } else if (msg.t === 'refused') {
      this.refused(msg.why);
    } else if (msg.t === 'closed') {
      this.closed();
    }
  }

  private refused(why: string): void {
    clearTimeout(this.timer);
    this.link.close();
    this.onRefused(why);
  }

  private closed(): void {
    clearTimeout(this.timer);
    this.game.clientOut = null;
    this.onClosed();
  }

  switchTeam(): void {
    this.send({ t: 'team' });
  }

  leave(): void {
    clearTimeout(this.timer);
    this.send({ t: 'bye' });
    this.link.close();
    this.game.clientOut = null;
  }
}
