// Fonts ship with the game so it works offline (Latin glyphs only, to stay small)
import '@fontsource/chakra-petch/latin-500.css';
import '@fontsource/chakra-petch/latin-600.css';
import '@fontsource/chakra-petch/latin-700.css';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import './style.css';
import { recordError } from './errors';
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { TANKS, type TankId } from './config';
import { Game, type RunStats } from './game';
import { Hud, ordinal } from './hud';
import { Input } from './input';
import { Menu } from './menu';
import { icon } from './icons';
import { liveryFor, load, recordRun, save, setUsername, specFor } from './profile';
import { Sfx } from './sfx';
import { TouchControls } from './touch';
import { SettingsPanel } from './settingsPanel';
import { LanMenu } from './lanMenu';
import { Coach } from './coach';
import { startTracking } from './mavuly';

const $ = (id: string) => document.getElementById(id)!;

const canvas = $('game') as HTMLCanvasElement;
const input = new Input(canvas);
const sfx = new Sfx();
const profile = load();
const hud = new Hud(
  (a) => {
    if (game.ammo[a] > 0) game.selected = a;
  },
  (k) => game.usePower(k),
);
const game = new Game(canvas, input, hud, sfx);
const touch = new TouchControls($('touch'));
// The practice range walkthrough; finishing or skipping it goes on to the menu
const coach = new Coach($('coach'), () => toMenu());
game.touch = touch;
document.body.classList.toggle('touch', input.touch);
const startLabel = () => ($('start').textContent = input.touch ? 'TAP TO START' : 'CLICK TO START');
startLabel();
input.onMode = (on) => {
  document.body.classList.toggle('touch', on);
  touch.release();
  startLabel();
};
const menu = new Menu(profile, sfx);
if (import.meta.env.DEV) Object.assign(window, { game, profile });

const screens = { splash: $('splash'), menu: $('menu'), lan: $('lan'), pause: $('pause'), controls: $('controls'), over: $('over') };
function show(name: keyof typeof screens | null): void {
  for (const k of Object.keys(screens) as (keyof typeof screens)[]) screens[k].hidden = k !== name;
  document.body.classList.toggle('in-game', name === null);
}

// ---- Flow ----

// On phones, go full screen and hold landscape (an installed app does this itself)
function goFullscreen(): void {
  if (!input.touch || document.fullscreenElement || Capacitor.isNativePlatform()) return;
  const el = document.documentElement;
  el.requestFullscreen?.({ navigationUI: 'hide' })
    .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
    .catch(() => {});
}

function intoBattle(): void {
  sfx.unlock();
  goFullscreen();
  sfx.duck(false);
  sfx.playMusic('battle');
  show(null);
  $('restart').hidden = game.net !== 'off';
}

// The practice range: shown once on a new player's first launch, and from How to play.
// Power-ups used here are on the house.
function practice(): void {
  profile.tips = true;
  save(profile);
  game.startPractice(specFor(profile, profile.selected), { ...profile.inventory }, liveryFor(profile, profile.selected), profile.username);
  intoBattle();
  $('restart').hidden = true;
  coach.begin(input.touch);
}

function deploy(): void {
  if (menu.mode === 'wifi') {
    sfx.unlock();
    lan.open();
    return;
  }
  game.start(specFor(profile, profile.selected), profile.inventory, liveryFor(profile, profile.selected), {
    mode: menu.mode,
    teamSize: menu.teamSize,
    name: profile.username,
  });
  intoBattle();
}

// Playing with other phones: who you are, and what happens when a match starts
const lan = new LanMenu(game, {
  card: () => ({
    name: profile.username,
    tank: profile.selected,
    spec: specFor(profile, profile.selected),
    livery: liveryFor(profile, profile.selected),
    inventory: { ...profile.inventory },
  }),
  name: () => profile.username,
  rename: (name) => {
    if (!setUsername(profile, name)) return false;
    save(profile);
    menu.render();
    return true;
  },
  show: () => {
    sfx.playMusic('menu');
    show('lan');
  },
  toMenu: () => {
    show('menu');
    menu.go('home');
  },
  begin: (opts) => {
    const humans = game.start(specFor(profile, profile.selected), profile.inventory, liveryFor(profile, profile.selected), opts);
    intoBattle();
    return humans;
  },
  joined: (msg) => {
    game.startClient(msg, profile.inventory);
    intoBattle();
  },
  lost: () => {
    game.connectionLost();
    save(profile);
  },
});

// Title screen: the first click also unlocks audio
function startGame(): void {
  sfx.unlock();
  goFullscreen();
  sfx.click();
  if (!profile.tips) return practice();
  sfx.playMusic('menu');
  show('menu');
  menu.render();
}

// Battles left early still count, and keep the coins picked up
function recordForfeit(): void {
  const run = game.forfeit();
  if (!run) return;
  recordRun(profile, run);
  save(profile);
}

function pause(): void {
  if (game.state !== 'playing' || !screens.pause.hidden || !screens.controls.hidden) return;
  // A match with other phones keeps running while you look at the menu
  if (game.net !== 'off') {
    touch.release();
    show('pause');
    return;
  }
  game.state = 'paused';
  touch.release();
  sfx.duck(true);
  show('pause');
  ($('resume') as HTMLButtonElement).focus();
}

function resume(): void {
  if (game.net !== 'off' && game.state === 'playing') {
    show(null);
    return;
  }
  if (game.state !== 'paused') return;
  game.state = 'playing';
  sfx.duck(false);
  show(null);
}

function toMenu(): void {
  if (lan.active) lan.leave();
  recordForfeit();
  game.toMenu();
  sfx.engineStop();
  sfx.duck(false);
  sfx.playMusic('menu');
  show('menu');
  menu.go('home');
}

function updateSoundLabel(): void {
  for (const id of ['music', 'music-toggle']) $(id).classList.toggle('off', !sfx.musicOn);
  for (const id of ['sound', 'sfx-toggle']) $(id).classList.toggle('off', !sfx.sfxOn);
  $('music').setAttribute('aria-pressed', String(sfx.musicOn));
  $('sound').setAttribute('aria-pressed', String(sfx.sfxOn));
}

function toggleMusic(): void {
  sfx.setMusic(!sfx.musicOn);
  updateSoundLabel();
}

function toggleSfx(): void {
  sfx.setSfx(!sfx.sfxOn);
  updateSoundLabel();
}

game.onEnd = (s: RunStats) => {
  const prevWave = profile.stats.bestWave;
  const isBest = recordRun(profile, s);
  save(profile);
  sfx.engineStop();
  const waveLabel = $('stat-wave').previousElementSibling!;
  if (s.mode === 'ffa' && s.place) {
    const [place, of] = s.place;
    sfx.stinger(s.won ? 'victory' : 'defeat');
    $('over-title').textContent = s.won ? 'VICTORY' : `${ordinal(place)} PLACE`;
    $('over-emblem').innerHTML = icon(s.won ? 'trophy' : 'target', 56);
    $('over').classList.toggle('won', s.won);
    $('over-sub').textContent = `${ordinal(place)} of ${of} · free-for-all · ${s.map}`;
    waveLabel.textContent = 'Deaths';
    $('stat-wave').textContent = String(s.deaths);
  } else if (s.mode === 'coop') {
    sfx.stinger('defeat');
    $('over-title').textContent = 'SQUAD DOWN';
    $('over-emblem').innerHTML = icon('skull', 56);
    $('over').classList.remove('won');
    $('over-sub').textContent = `Your squad reached wave ${s.wave} · ${s.map}`;
    waveLabel.textContent = 'Wave';
    $('stat-wave').textContent = String(s.wave);
  } else if (s.mode === 'tdm' && s.teams) {
    const [us, them] = s.teams;
    const draw = us === them;
    sfx.stinger(s.won ? 'victory' : 'defeat');
    $('over-title').textContent = s.won ? 'VICTORY' : draw ? 'DRAW' : 'DEFEAT';
    $('over-emblem').innerHTML = icon(s.won ? 'trophy' : 'flag', 56);
    $('over').classList.toggle('won', s.won);
    $('over-sub').textContent = `Your team ${us} : ${them} · ${s.map}`;
    waveLabel.textContent = 'Deaths';
    $('stat-wave').textContent = String(s.deaths);
  } else {
    // Waves are endless, so a run is a win when it beats a personal record
    const record = isBest || s.wave > prevWave;
    sfx.stinger(record ? 'victory' : 'defeat');
    $('over-title').textContent = record ? 'NEW RECORD' : 'TANK DESTROYED';
    $('over-emblem').innerHTML = icon(record ? 'trophy' : 'skull', 56);
    $('over').classList.toggle('won', record);
    $('over-sub').textContent =
      s.wave > prevWave ? `Best wave yet: ${s.wave}` : isBest ? 'New best score!' : `${s.tank} · reached wave ${s.wave} in ${s.map}`;
    waveLabel.textContent = 'Wave';
    $('stat-wave').textContent = String(s.wave);
  }
  $('stat-score').textContent = s.score.toLocaleString('en-US');
  $('stat-kills').textContent = String(s.kills);
  $('stat-acc').textContent = `${Math.round(s.accuracy * 100)}%`;
  $('stat-time').textContent = `${Math.floor(s.time / 60)}m ${Math.floor(s.time % 60)}s`;
  // Count the coin reward up
  const counter = $('stat-coins');
  const t0 = performance.now();
  const tick = () => {
    const k = Math.min(1, (performance.now() - t0) / 900);
    counter.textContent = `+${Math.round(s.coins * k)}`;
    if (k < 1) requestAnimationFrame(tick);
  };
  tick();
  if (s.coins > 0) setTimeout(() => sfx.coin(), 400);
  show('over');
  ($('retry') as HTMLButtonElement).focus();
};

$('deploy').addEventListener('click', deploy);
$('pause-btn').addEventListener('click', pause);
$('resume').addEventListener('click', resume);
$('restart').addEventListener('click', () => {
  recordForfeit();
  deploy();
});
$('quit').addEventListener('click', toMenu);
$('replay-tips').addEventListener('click', practice);
// Tuning the sticks mid-battle: the pause menu swaps to the controls panel
const pausePanel = new SettingsPanel($('controls-panel'), () => touch.reset());
$('controls-btn').addEventListener('click', () => {
  show('controls');
  pausePanel.show();
});
$('controls-back').addEventListener('click', () => {
  show('pause');
  ($('resume') as HTMLButtonElement).focus();
});
// After a Wi-Fi match everyone is still connected: back to the room for another
$('retry').addEventListener('click', () => (lan.active ? lan.backToRoom() : deploy()));
$('to-menu').addEventListener('click', toMenu);
$('over-garage').addEventListener('click', () => {
  toMenu();
  menu.go('garage');
});
$('start').addEventListener('click', startGame);
$('sound').addEventListener('click', toggleSfx);
$('sfx-toggle').addEventListener('click', toggleSfx);
$('music').addEventListener('click', toggleMusic);
$('music-toggle').addEventListener('click', toggleMusic);

// Every button clicks; hovering ticks quietly
let hovered: Element | null = null;
document.addEventListener('pointerdown', (e) => {
  const b = (e.target as Element).closest('button');
  if (!b) return;
  if (b.disabled) sfx.deny();
  else sfx.click();
});
document.addEventListener('pointerover', (e) => {
  if (e.pointerType !== 'mouse') return;
  const b = (e.target as Element).closest('button:not(:disabled)');
  if (b && b !== hovered) sfx.hover();
  hovered = b;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
  // Silence everything while the app is in the background
  sfx.suspend(document.hidden);
});

// Android back button: pause, back out of pages, and only then leave the app
if (Capacitor.isNativePlatform()) {
  void App.addListener('backButton', () => {
    if (!screens.controls.hidden) show('pause');
    else if (!screens.pause.hidden) resume();
    else if (game.state === 'playing') pause();
    else if (!screens.over.hidden) toMenu();
    else if (!screens.lan.hidden) ($('lan-back') as HTMLButtonElement).click();
    else if (!screens.menu.hidden && menu.page !== 'home') menu.go('home');
    else void App.exitApp();
  });
}

updateSoundLabel();
show('splash');
startTracking();
menu.render();

// Dev shortcut: ?play=<tank id> skips the menu (uses your upgrades if you own it)
const quick = new URLSearchParams(location.search).get('play');
if (quick && quick in TANKS) {
  if (profile.owned.includes(quick as TankId)) profile.selected = quick as TankId;
  sfx.unlock();
  sfx.playMusic('battle');
  show(null);
  game.start(specFor(profile, quick as TankId), profile.inventory, liveryFor(profile, quick as TankId), {
    mode: new URLSearchParams(location.search).get('mode') === 'tdm' ? 'tdm' : 'survival',
    teamSize: 3,
    name: profile.username,
  });
}

// ---- Loop ----

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (input.consume('escape') || input.consume('p')) {
    if (!screens.pause.hidden) resume();
    else if (game.state === 'playing') pause();
  }
  if (input.consume('m')) {
    // M mutes everything; pressed again it brings both back
    const on = !(sfx.sfxOn || sfx.musicOn);
    sfx.setSfx(on);
    sfx.setMusic(on);
    updateSoundLabel();
  }
  if (!screens.splash.hidden && (input.consume('enter') || input.consume(' '))) startGame();
  // One bad frame is logged and skipped rather than freezing the game for good
  try {
    game.update(dt);
    coach.update(game, input.touch, dt);
    if (game.state === 'menu') menu.tick(dt);
    game.render();
  } catch (e) {
    recordError(e, 'frame: ');
  }
  input.endFrame();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
