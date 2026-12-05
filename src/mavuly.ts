// Mavuly Hackathon play tracking: a session when the game opens, then a heartbeat
// every 45 s while it's on screen. Only real builds report (never the dev server or
// the playtest), and it never gets in the way: no network, no tracking, same game.

const API = 'https://api.mavuly.com/api/v1/hackathon/sdk';
const APP_KEY = 'pk_live_bac8c4e111f79bb996a8be74534e1a1c'; // public by design
const BEAT_MS = 45_000;
const DEVICE = 'sr.device';

interface Reply {
  sessionId?: string;
  status?: string;
}

// The same id on every launch, so one phone counts as one player
function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE);
    if (!id) {
      id = crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(DEVICE, id);
    }
    return id;
  } catch {
    return 'no-storage';
  }
}

// null: couldn't reach the server. Otherwise what it said (status 'error' on a refusal)
async function post(path: string, body: object): Promise<Reply | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    const res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: stop.signal,
    });
    if (!res.ok) return { status: 'error' };
    return (await res.json()) as Reply;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function startTracking(): void {
  if (!import.meta.env.PROD || navigator.webdriver) return;
  let session: string | null = null;
  let starting = false;

  const start = async () => {
    if (starting) return;
    starting = true;
    const r = await post('/session-start', { appKey: APP_KEY, deviceId: deviceId() });
    session = r?.status === 'ok' && r.sessionId ? r.sessionId : null;
    starting = false;
  };

  const beat = async () => {
    if (document.hidden) return; // in the background: not playing
    if (!session) return void start();
    const r = await post('/heartbeat', { sessionId: session });
    // Refused (say the session timed out): start a fresh one. Offline: keep it and try again
    if (r && r.status !== 'ok') session = null;
  };

  void start();
  setInterval(() => void beat(), BEAT_MS);
  // Back from the background: pick up straight away rather than at the next beat
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void beat();
  });
}
