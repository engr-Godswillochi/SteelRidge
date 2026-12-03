// A short log of errors on this device, so a problem on a friend's phone can be read
// off the Settings page later. Kept small and never allowed to throw itself.

const KEY = 'sr.errors';
const MAX = 8;

export interface ErrorEntry {
  t: number; // ms since epoch
  msg: string;
}

export function readErrors(): ErrorEntry[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]') as ErrorEntry[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function recordError(e: unknown, where = ''): void {
  try {
    const text = e instanceof Error ? `${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join('\n')}` : String(e);
    const list = readErrors();
    // The same error every frame shouldn't push everything else out
    if (list[0]?.msg.startsWith(`${where}${text}`.slice(0, 80))) return;
    list.unshift({ t: Date.now(), msg: `${where}${text}`.slice(0, 600) });
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* nowhere to write it */
  }
}

export function clearErrors(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}

addEventListener('error', (e) => recordError(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => recordError(e.reason, 'promise: '));
