import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

// How phones find and talk to each other. On Android it's the SteelLan native plugin
// (TCP on the Wi-Fi or hotspot, with UDP broadcasts so games show up in a list).
// In a browser it's BroadcastChannel, which links tabs of the same browser: enough
// to try hosting and joining on one computer.

export interface GameInfo {
  addr: string; // what to connect to
  name: string; // "<host>'s game"
  players: number;
  max: number;
  open: boolean; // still in the room, not mid-match
  mode?: string; // 'tdm' or 'ffa'
}

export interface HostLink {
  // Starts listening; returns addresses other players can type in to join
  open(info: Omit<GameInfo, 'addr'>): Promise<string[]>;
  advertise(info: Omit<GameInfo, 'addr'>): void;
  onJoin: (peer: number) => void;
  onLeave: (peer: number) => void;
  onMessage: (peer: number, data: string) => void;
  send(peer: number, data: string): void;
  broadcast(data: string): void;
  close(): void;
}

export interface ClientLink {
  scan(found: (games: GameInfo[]) => void): void;
  stopScan(): void;
  connect(addr: string): Promise<void>;
  onMessage: (data: string) => void;
  onClose: () => void;
  send(data: string): void;
  close(): void;
}

export const native = Capacitor.isNativePlatform();

export function hostLink(): HostLink {
  return native ? new NativeHost() : new TabHost();
}

export function clientLink(): ClientLink {
  return native ? new NativeClient() : new TabClient();
}

// ---- Browser tabs (BroadcastChannel) ----

const DISCOVERY = 'sr-lan';
const STALE = 3500; // ms without a beacon before a game drops off the list

type TabMsg =
  | { type: 'beacon'; id: string; info: Omit<GameInfo, 'addr'> }
  | { type: 'join'; from: string }
  | { type: 'leave'; from: string }
  | { type: 'msg'; from: string; data: string }
  | { type: 'to'; to: string; data: string }
  | { type: 'all'; data: string }
  | { type: 'closed' };

const randomId = () => Math.random().toString(36).slice(2, 10);

class TabHost implements HostLink {
  onJoin: (peer: number) => void = () => {};
  onLeave: (peer: number) => void = () => {};
  onMessage: (peer: number, data: string) => void = () => {};
  private id = randomId();
  private disc = new BroadcastChannel(DISCOVERY);
  private room = new BroadcastChannel(`sr-room-${this.id}`);
  private peers = new Map<string, number>();
  private keys = new Map<number, string>();
  private next = 1;
  private info: Omit<GameInfo, 'addr'> | null = null;
  private timer = 0;

  async open(info: Omit<GameInfo, 'addr'>): Promise<string[]> {
    this.info = info;
    this.room.onmessage = (e: MessageEvent<TabMsg>) => {
      const m = e.data;
      if (m.type === 'join' && !this.peers.has(m.from)) {
        const peer = this.next++;
        this.peers.set(m.from, peer);
        this.keys.set(peer, m.from);
        this.onJoin(peer);
      } else if (m.type === 'leave') {
        const peer = this.peers.get(m.from);
        if (peer === undefined) return;
        this.peers.delete(m.from);
        this.keys.delete(peer);
        this.onLeave(peer);
      } else if (m.type === 'msg') {
        const peer = this.peers.get(m.from);
        if (peer !== undefined) this.onMessage(peer, m.data);
      }
    };
    const beacon = () => this.info && this.disc.postMessage({ type: 'beacon', id: this.id, info: this.info } satisfies TabMsg);
    beacon();
    this.timer = window.setInterval(beacon, 1000);
    return [`tab:${this.id}`];
  }

  advertise(info: Omit<GameInfo, 'addr'>): void {
    this.info = info;
  }

  send(peer: number, data: string): void {
    const to = this.keys.get(peer);
    if (to) this.room.postMessage({ type: 'to', to, data } satisfies TabMsg);
  }

  broadcast(data: string): void {
    this.room.postMessage({ type: 'all', data } satisfies TabMsg);
  }

  close(): void {
    clearInterval(this.timer);
    this.room.postMessage({ type: 'closed' } satisfies TabMsg);
    this.room.close();
    this.disc.close();
  }
}

class TabClient implements ClientLink {
  onMessage: (data: string) => void = () => {};
  onClose: () => void = () => {};
  private id = randomId();
  private disc: BroadcastChannel | null = null;
  private room: BroadcastChannel | null = null;
  private seen = new Map<string, { info: Omit<GameInfo, 'addr'>; at: number }>();
  private scanTimer = 0;

  scan(found: (games: GameInfo[]) => void): void {
    this.stopScan();
    this.disc = new BroadcastChannel(DISCOVERY);
    const report = () => {
      const now = Date.now();
      const games: GameInfo[] = [];
      for (const [id, g] of this.seen) {
        if (now - g.at > STALE) this.seen.delete(id);
        else games.push({ ...g.info, addr: `tab:${id}` });
      }
      found(games);
    };
    this.disc.onmessage = (e: MessageEvent<TabMsg>) => {
      if (e.data.type !== 'beacon') return;
      this.seen.set(e.data.id, { info: e.data.info, at: Date.now() });
      report();
    };
    this.scanTimer = window.setInterval(report, 1000);
  }

  stopScan(): void {
    clearInterval(this.scanTimer);
    this.disc?.close();
    this.disc = null;
  }

  async connect(addr: string): Promise<void> {
    const id = addr.replace(/^tab:/, '');
    this.room = new BroadcastChannel(`sr-room-${id}`);
    this.room.onmessage = (e: MessageEvent<TabMsg>) => {
      const m = e.data;
      if ((m.type === 'to' && m.to === this.id) || m.type === 'all') this.onMessage(m.data);
      else if (m.type === 'closed') this.onClose();
    };
    this.room.postMessage({ type: 'join', from: this.id } satisfies TabMsg);
  }

  send(data: string): void {
    this.room?.postMessage({ type: 'msg', from: this.id, data } satisfies TabMsg);
  }

  close(): void {
    this.room?.postMessage({ type: 'leave', from: this.id } satisfies TabMsg);
    this.room?.close();
    this.room = null;
    this.stopScan();
  }
}

// ---- Android (SteelLan plugin) ----

interface LanPlugin {
  host(o: { info: string }): Promise<{ addresses: string[] }>;
  advertise(o: { info: string }): Promise<void>;
  hostSend(o: { peer: number; data: string }): Promise<void>;
  hostBroadcast(o: { data: string }): Promise<void>;
  hostClose(): Promise<void>;
  scanStart(): Promise<void>;
  scanStop(): Promise<void>;
  connect(o: { host: string }): Promise<void>;
  send(o: { data: string }): Promise<void>;
  disconnect(): Promise<void>;
  addListener(event: 'peer', cb: (e: { peer: number; joined: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'messages', cb: (e: { items: { peer: number; data: string }[] }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'found', cb: (e: { addr: string; info: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'closed', cb: () => void): Promise<PluginListenerHandle>;
}

const Lan = registerPlugin<LanPlugin>('SteelLan');

class NativeHost implements HostLink {
  onJoin: (peer: number) => void = () => {};
  onLeave: (peer: number) => void = () => {};
  onMessage: (peer: number, data: string) => void = () => {};
  private handles: Promise<PluginListenerHandle>[] = [];

  async open(info: Omit<GameInfo, 'addr'>): Promise<string[]> {
    this.handles.push(
      Lan.addListener('peer', (e) => (e.joined ? this.onJoin(e.peer) : this.onLeave(e.peer))),
      // Messages arrive in small batches to keep the bridge to the game quiet
      Lan.addListener('messages', (e) => e.items.forEach((m) => this.onMessage(m.peer, m.data))),
    );
    const r = await Lan.host({ info: JSON.stringify(info) });
    return r.addresses;
  }

  advertise(info: Omit<GameInfo, 'addr'>): void {
    void Lan.advertise({ info: JSON.stringify(info) });
  }

  send(peer: number, data: string): void {
    void Lan.hostSend({ peer, data });
  }

  broadcast(data: string): void {
    void Lan.hostBroadcast({ data });
  }

  close(): void {
    void Lan.hostClose();
    this.handles.forEach((h) => void h.then((x) => x.remove()));
  }
}

class NativeClient implements ClientLink {
  onMessage: (data: string) => void = () => {};
  onClose: () => void = () => {};
  private handles: Promise<PluginListenerHandle>[] = [];
  private scanHandle: Promise<PluginListenerHandle> | null = null;
  private seen = new Map<string, { info: Omit<GameInfo, 'addr'>; at: number }>();
  private scanTimer = 0;

  scan(found: (games: GameInfo[]) => void): void {
    this.stopScan();
    const report = () => {
      const now = Date.now();
      const games: GameInfo[] = [];
      for (const [addr, g] of this.seen) {
        if (now - g.at > STALE) this.seen.delete(addr);
        else games.push({ ...g.info, addr });
      }
      found(games);
    };
    this.scanHandle = Lan.addListener('found', (e) => {
      try {
        this.seen.set(e.addr, { info: JSON.parse(e.info), at: Date.now() });
        report();
      } catch {
        /* someone else's broadcast */
      }
    });
    void Lan.scanStart();
    this.scanTimer = window.setInterval(report, 1000);
  }

  stopScan(): void {
    clearInterval(this.scanTimer);
    void this.scanHandle?.then((h) => h.remove());
    this.scanHandle = null;
    void Lan.scanStop();
  }

  async connect(addr: string): Promise<void> {
    this.handles.push(
      Lan.addListener('messages', (e) => e.items.forEach((m) => this.onMessage(m.data))),
      Lan.addListener('closed', () => this.onClose()),
    );
    await Lan.connect({ host: addr });
  }

  send(data: string): void {
    void Lan.send({ data });
  }

  close(): void {
    void Lan.disconnect();
    this.handles.forEach((h) => void h.then((x) => x.remove()));
    this.stopScan();
  }
}
