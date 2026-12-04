// Player control settings, kept on the device. One shared object: the touch sticks
// and the game read it live, so changes apply without restarting a battle.

const KEY = 'sr.settings';
// Version 2 made aiming quicker by default; older saves get the new aim values
const VERSION = 2;

export interface Settings {
  aimSpeed: number; // how quickly the turret follows the aim stick (higher is quicker)
  aimDead: number; // aim stick dead centre, as a fraction of its travel
  fireAt: number; // how far the aim knob must go before it fires
  moveDead: number; // drive stick dead centre
  stickSize: number; // stick scale (1 = 112 px circle)
  shake: number; // screen shake strength, 0 = off
}

export const DEFAULT_SETTINGS: Settings = { aimSpeed: 1.6, aimDead: 0.25, fireAt: 0.9, moveDead: 0.18, stickSize: 1, shake: 1 };

// Slider ranges for the Settings page
export const LIMITS: Record<keyof Settings, { min: number; max: number; step: number }> = {
  aimSpeed: { min: 0.4, max: 3, step: 0.05 },
  aimDead: { min: 0.1, max: 0.55, step: 0.01 },
  fireAt: { min: 0.7, max: 1, step: 0.01 },
  moveDead: { min: 0.05, max: 0.4, step: 0.01 },
  stickSize: { min: 0.8, max: 1.35, step: 0.05 },
  shake: { min: 0, max: 1, step: 0.05 },
};

function loadSettings(): Settings {
  const s = { ...DEFAULT_SETTINGS };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Record<keyof Settings | 'v', unknown>>;
    if (raw.v !== VERSION) {
      delete raw.aimSpeed;
      delete raw.aimDead;
    }
    for (const k of Object.keys(s) as (keyof Settings)[]) {
      const v = raw[k];
      if (typeof v === 'number' && Number.isFinite(v)) s[k] = Math.min(LIMITS[k].max, Math.max(LIMITS[k].min, v));
    }
  } catch {
    /* defaults */
  }
  return s;
}

export const settings: Settings = loadSettings();

export function saveSettings(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...settings, v: VERSION }));
  } catch {
    /* not saved */
  }
}

export function resetSettings(): void {
  Object.assign(settings, DEFAULT_SETTINGS);
  saveSettings();
}
