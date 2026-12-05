// Automated playtest: drives the real game in headless Chromium and reports what broke.
//
//   npm run playtest              everything
//   npm run playtest -- ui        just the screen-size checks (also: soak, lan, fx, tips)
//
// ui    every menu page and the battle HUD at real phone sizes: screenshots, page errors,
//       anything spilling off the screen
// soak  fast-forwarded bot matches in every mode: errors, tanks leaving the map or going NaN,
//       runaway shells/particles, matches that never end, time per frame
// lan   a host and two joined tabs over BroadcastChannel (the browser stand-in for Wi-Fi):
//       everyone must agree on who's in the match, the scores and where the tanks are
// fx    screenshots of every battlefield effect, for a look by eye
// tips  a new player's first launch: the practice range, with real touches and keys; each tip
//       fits on screen and ticks off when the player does it; Next, Skip and reopening work
//
// Results land in playtest-results/ (report.txt and screenshots). Exit code 1 if anything failed.
// Uses the Chromium already on this machine; set CHROME=/path/to/chrome to pick another.

import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'playtest-results';
const PORT = 5199;
const URL = `http://localhost:${PORT}/`;
const WORLD = { w: 3200, h: 2000 };
const PHONES = [
  { name: 'small-phone', width: 740, height: 360 },
  { name: 'pixel', width: 851, height: 393 },
  { name: 'big-phone', width: 915, height: 412 },
  { name: 'tablet', width: 1280, height: 800 },
];
const PAGES = ['home', 'garage', 'inventory', 'profile', 'ranks', 'settings', 'help'];

const only = process.argv[2];
const results = [];
const log = (ok, name, detail = '') => {
  results.push({ ok, name, detail });
  console.log(`${ok ? '  ok ' : 'FAIL '} ${name}${detail ? `  ${detail}` : ''}`);
};

function chrome() {
  const found = [process.env.CHROME, '/usr/bin/chromium', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser'].find((p) => p && existsSync(p));
  if (!found) throw new Error('No Chromium found. Set CHROME=/path/to/chrome.');
  return found;
}

// A phone-shaped page with a fresh profile and enough coins to see every screen
// (a returning player unless fresh, so the first-launch practice range is skipped)
async function phone(browser, size, context, { fresh = false } = {}) {
  const ctx = context ?? (await browser.newContext({ viewport: size, isMobile: size.width < 1000, hasTouch: true, deviceScaleFactor: 1 }));
  const page = await ctx.newPage();
  if (!fresh) await page.addInitScript(() => localStorage.getItem('sr.profile') || localStorage.setItem('sr.profile', '{"version":1,"tips":true}'));
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && page.errors.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && page.errors.push(`${r.status()} ${r.url().replace(URL, '/')}`));
  await page.goto(URL);
  return page;
}

async function toMenu(page) {
  await page.click('#start');
  await page.waitForSelector('#menu:not([hidden])');
}

async function selectMode(page, mode) {
  await page.click(`.tab[data-page=home]`);
  await page.click(`.mode-opt[data-mode=${mode}]`);
}

// Visible elements poking past the right or bottom of the screen, outside anything that scrolls
async function spills(page) {
  return page.evaluate(() => {
    const W = innerWidth, H = innerHeight, out = [];
    const scrolls = (el) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden)/.test(s.overflowX + s.overflowY) && p !== document.body && p !== document.documentElement) return true;
      }
      return false;
    };
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[hidden]') || getComputedStyle(el).visibility === 'hidden') continue;
      if ((r.right > W + 1 || r.left < -1 || r.bottom > H + 1) && !scrolls(el)) {
        const id = el.id ? `#${el.id}` : '';
        const cls = typeof el.className === 'string' && el.className ? `.${el.className.split(' ')[0]}` : '';
        out.push(`${el.tagName.toLowerCase()}${id}${cls}`);
      }
    }
    return [...new Set(out)].slice(0, 6);
  });
}

// Runs the match for `seconds` of game time as fast as the page allows, checking it as it goes
async function fastForward(page, seconds, keepAlive = false) {
  return page.evaluate(({ seconds, WORLD, keepAlive }) => {
    const g = window.game, dt = 1 / 60, problems = [];
    let frames = 0, ms = 0, ended = false, maxShells = 0, maxFx = 0;
    const prevEnd = g.onEnd;
    g.onEnd = (s) => {
      ended = true;
      prevEnd(s);
    };
    for (let i = 0; i < seconds * 60 && g.state === 'playing'; i++) {
      const t0 = performance.now();
      g.update(dt);
      if (i % 6 === 0) g.render();
      ms += performance.now() - t0;
      frames++;
      // Nobody's at the controls in a test: keep the player topped up so the match plays out
      if (keepAlive && g.me.tank.alive) g.me.tank.hp = g.me.tank.spec.hp;
      if (i % 60 === 0) {
        const tanks = [...g.pilots.map((p) => p.tank), ...g.enemies];
        for (const t of tanks) {
          if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.hp)) problems.push(`tank ${t.id} has a non-number position or hp`);
          else if (t.alive && (t.x < -50 || t.y < -50 || t.x > WORLD.w + 50 || t.y > WORLD.h + 50)) problems.push(`tank ${t.id} left the map at ${Math.round(t.x)},${Math.round(t.y)}`);
          if (t.hp > t.spec.hp + 1) problems.push(`tank ${t.id} has more hp than its max`);
        }
        maxShells = Math.max(maxShells, g.shells.length);
        maxFx = Math.max(maxFx, g.fx.ps.length);
      }
    }
    g.onEnd = prevEnd;
    const kills = g.pilots.reduce((n, p) => n + (p.kills ?? 0), 0);
    return { seconds: frames / 60, frames, msPerFrame: ms / frames, ended: ended || g.state === 'over', problems: [...new Set(problems)].slice(0, 5), maxShells, maxFx, kills, wave: g.wave, pilots: g.pilots.length };
  }, { seconds, WORLD, keepAlive });
}

// ---- ui ----

async function uiChecks(browser) {
  console.log('\nScreens at phone sizes');
  for (const size of PHONES) {
    const page = await phone(browser, size);
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('sr.profile') || '{"version":1}');
      p.coins = 50000;
      localStorage.setItem('sr.profile', JSON.stringify(p));
    });
    await page.reload();
    await toMenu(page);
    const dir = join(OUT, 'ui', size.name);
    mkdirSync(dir, { recursive: true });
    const bad = [];
    for (const name of PAGES) {
      await page.click(`.tab[data-page=${name}]`);
      await page.waitForTimeout(150);
      await page.screenshot({ path: join(dir, `${name}.png`) });
      const s = await spills(page);
      if (s.length) bad.push(`${name}: ${s.join(', ')}`);
    }
    // The battle HUD, a few seconds into a match
    await selectMode(page, 'tdm');
    await page.click('#deploy');
    await page.waitForFunction(() => window.game?.state === 'playing');
    await fastForward(page, 3);
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(dir, 'battle.png') });
    const hud = await spills(page);
    if (hud.length) bad.push(`battle: ${hud.join(', ')}`);
    log(!bad.length, `screens fit on ${size.name} (${size.width}x${size.height})`, bad.join(' | '));
    log(!page.errors.length, `no page errors on ${size.name}`, page.errors.slice(0, 3).join(' | '));
    await page.context().close();
  }
}

// ---- soak ----

async function soak(browser) {
  console.log('\nBot matches, fast-forwarded');
  const runs = [
    { name: 'Team Deathmatch 7v7', opts: { mode: 'tdm', teamSize: 7, time: 120 }, seconds: 130, mustEnd: true },
    { name: 'Free-for-all, 15 tanks', opts: { mode: 'ffa', teamSize: 1, players: 15, time: 120 }, seconds: 130, mustEnd: true },
    { name: 'Survival', opts: { mode: 'survival', teamSize: 1 }, seconds: 150, mustEnd: false },
    { name: 'Co-op Survival', opts: { mode: 'coop', teamSize: 1 }, seconds: 150, mustEnd: false },
  ];
  const page = await phone(browser, PHONES[2]);
  await toMenu(page);
  await selectMode(page, 'tdm');
  await page.click('#deploy');
  await page.waitForFunction(() => window.game?.state === 'playing');
  for (const run of runs) {
    page.errors.length = 0;
    const started = await page.evaluate((opts) => {
      const g = window.game, me = g.me.tank;
      try {
        g.start(me.spec, { ...window.profile.inventory }, me.livery, { name: 'Playtest', ...opts });
        return g.state === 'playing' ? '' : `state is ${g.state}`;
      } catch (e) {
        return String(e);
      }
    }, run.opts);
    if (started) {
      log(false, `${run.name} starts`, started);
      continue;
    }
    const r = await fastForward(page, run.seconds, true);
    const issues = [...r.problems];
    if (!run.mustEnd && r.seconds < run.seconds - 1) issues.push(`stopped after ${Math.round(r.seconds)}s`);
    if (run.mustEnd && !r.ended) issues.push(`still running after ${run.seconds}s of a ${run.opts.time}s match`);
    if (r.maxShells > 400) issues.push(`${r.maxShells} shells in flight`);
    if (page.errors.length) issues.push(...page.errors.slice(0, 3));
    if (r.kills === 0 && run.opts.mode !== 'survival' && run.opts.mode !== 'coop') issues.push('nobody scored a kill');
    const what = run.opts.mode === 'survival' || run.opts.mode === 'coop' ? `reached wave ${r.wave}` : `${r.kills} kills`;
    log(!issues.length, `${run.name}: ${what}, ${r.msPerFrame.toFixed(1)} ms/frame, peak ${r.maxFx} particles`, issues.join(' | '));
  }
  await page.context().close();
}

// ---- lan ----

async function lanSync(browser) {
  console.log('\nWi-Fi play: one host, two joined (browser tabs)');
  const ctx = await browser.newContext({ viewport: PHONES[2], isMobile: true, hasTouch: true });
  const pages = [];
  for (let i = 0; i < 3; i++) {
    const p = await phone(browser, PHONES[2], ctx);
    await toMenu(p);
    await selectMode(p, 'wifi');
    await p.click('#deploy');
    await p.fill('#lan-name', `Tester${i + 1}`);
    pages.push(p);
  }
  const [host, ...guests] = pages;
  await host.click('#lan-host');
  await host.waitForSelector('#lan-room:not([hidden])');
  for (const g of guests) {
    await g.click('#lan-join');
    await g.waitForSelector('.lan-game', { timeout: 8000 });
    await g.click('.lan-game');
    await g.waitForSelector('#lan-room:not([hidden])');
  }
  await host.waitForTimeout(800);
  await host.click('#lan-start');
  try {
    await Promise.all(pages.map((p) => p.waitForFunction(() => window.game?.state === 'playing', null, { timeout: 8000 })));
  } catch {
    log(false, 'match starts on all three', pages.map((p, i) => `tab ${i + 1}: ${p.errors.slice(0, 1).join('') || 'no start'}`).join(' | '));
    await ctx.close();
    return;
  }
  log(true, 'match starts on all three');
  // Let it play in real time (the tabs talk through real messages), then compare views
  await host.waitForTimeout(12000);
  // Every tab records the tanks every 50 ms for 3 s, on the same clock. A guest draws tanks a
  // little in the past (smooth interpolation), so each guest sample is matched to the closest
  // host sample from up to 400 ms earlier.
  const record = (p) =>
    p.evaluate(
      () =>
        new Promise((done) => {
          const g = window.game, out = [];
          const id = setInterval(() => {
            out.push({ at: Date.now(), tanks: g.pilots.map((pl) => ({ name: pl.name, x: pl.tank.x, y: pl.tank.y, alive: pl.tank.alive })) });
          }, 50);
          setTimeout(() => {
            clearInterval(id);
            done({ samples: out, pilots: g.pilots.map((pl) => ({ name: pl.name, team: pl.team, kills: pl.kills, deaths: pl.deaths })) });
          }, 3000);
        }),
    );
  const [hv, ...gvs] = await Promise.all(pages.map(record));
  guests.forEach((_, i) => {
    const gv = gvs[i], issues = [];
    const names = (v) => v.pilots.map((p) => p.name).sort().join(',');
    if (names(hv) !== names(gv)) issues.push(`players differ: host [${names(hv)}] vs guest [${names(gv)}]`);
    for (const h of hv.pilots) {
      const g = gv.pilots.find((p) => p.name === h.name);
      if (!g) continue;
      if (h.team !== g.team) issues.push(`${h.name} on ${h.team} for host, ${g.team} for guest`);
      if (Math.abs(h.kills - g.kills) > 1 || Math.abs(h.deaths - g.deaths) > 1) issues.push(`${h.name} K/D ${h.kills}/${h.deaths} vs ${g.kills}/${g.deaths}`);
    }
    // Typical gap per tank (median over the samples), so one respawn or late packet doesn't fail it
    const gaps = new Map();
    for (const gs of gv.samples) {
      const near = hv.samples.filter((hs) => hs.at <= gs.at + 50 && hs.at >= gs.at - 400);
      for (const t of gs.tanks) {
        if (!t.alive) continue;
        let best = Infinity;
        for (const hs of near) {
          const h = hs.tanks.find((x) => x.name === t.name);
          if (h?.alive) best = Math.min(best, Math.hypot(h.x - t.x, h.y - t.y));
        }
        if (best < Infinity) gaps.set(t.name, [...(gaps.get(t.name) ?? []), best]);
      }
    }
    let worst = 0;
    for (const [name, list] of gaps) {
      const med = list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
      worst = Math.max(worst, med);
      if (med > 40) issues.push(`${name} is typically ${Math.round(med)} px off`);
    }
    log(!issues.length, `guest ${i + 1} agrees with the host (${hv.pilots.length} tanks, worst typical gap ${Math.round(worst)} px)`, [...new Set(issues)].slice(0, 4).join(' | '));
  });
  pages.forEach((p, i) => log(!p.errors.length, `no errors in tab ${i + 1}`, p.errors.slice(0, 3).join(' | ')));
  await ctx.close();
}

// ---- fx ----

async function fxShots(browser) {
  console.log('\nEffects (screenshots to look at)');
  const page = await phone(browser, { width: 900, height: 520 });
  await toMenu(page);
  await selectMode(page, 'tdm');
  await page.click('#deploy');
  await page.waitForFunction(() => window.game?.state === 'playing');
  const dir = join(OUT, 'fx');
  mkdirSync(dir, { recursive: true });
  const shots = [
    ['muzzle-light', 'g.fx.muzzle(x - 60, y, 0, 0)', [0.03, 0.25]],
    ['muzzle-heavy', 'g.fx.muzzle(x - 60, y, 0, 1)', [0.03, 0.25]],
    ['hit-penetration', "g.fx.impact(x, y, 'pen')", [0.03, 0.3]],
    ['hit-bounced', "g.fx.impact(x, y, 'nopen')", [0.03, 0.2]],
    ['hit-cover', "g.fx.impact(x, y, 'cover')", [0.05, 0.4]],
    ['ricochet', 'g.fx.ricochet(x, y, -0.6)', [0.03, 0.15]],
    ['he-burst', 'g.fx.explosion(x, y, 0.7)', [0.05, 0.3, 1.2]],
    ['tank-destroyed', 'g.fx.explosion(x, y, 1.4)', [0.05, 0.4, 1.5, 3.5]],
  ];
  for (const [name, call, times] of shots) {
    await page.evaluate((call) => {
      const g = window.game;
      // Fresh effects, the view parked on open ground next to the player, nothing else moving
      g.fx = new g.fx.constructor();
      g.state = 'paused-for-test';
      // Just ahead of the player, inside its line of sight (the fog would darken anything further)
      const x = g.me.tank.x + 140, y = g.me.tank.y;
      document.getElementById('banner')?.setAttribute('hidden', '');
      new Function('g', 'x', 'y', call)(g, x, y);
    }, call);
    let t = 0;
    for (const at of times) {
      await page.evaluate((steps) => {
        const g = window.game;
        for (let i = 0; i < steps; i++) g.fx.update(1 / 60);
        g.render();
      }, Math.round((at - t) * 60));
      t = at;
      await page.screenshot({ path: join(dir, `${name}-${at.toFixed(2)}s.png`) });
    }
    await page.evaluate(() => (window.game.state = 'playing'));
  }
  // Screen shake must settle: two big hits back to back, then the view is still within a second
  const settled = await page.evaluate(() => {
    const g = window.game;
    g.kick(16);
    g.kick(16);
    const peak = g.trauma;
    for (let i = 0; i < 60; i++) g.update(1 / 60);
    return { peak, after: g.trauma };
  });
  log(settled.peak === 1 && settled.after === 0, 'screen shake peaks and settles within a second', `peak ${settled.peak.toFixed(2)}, after 1 s ${settled.after.toFixed(2)}`);
  log(!page.errors.length, `effects render without errors (${shots.length} effects)`, page.errors.slice(0, 3).join(' | '));
  await page.context().close();
}

// ---- tips ----

const TIP_COUNT = 6;

// Waits for practice tip n, then checks its box is fully on screen and screenshots it
async function tipUp(page, n, dir) {
  await page.waitForFunction((n) => document.querySelector('#coach:not([hidden]) .coach-count')?.textContent?.startsWith(`PRACTICE ${n} `), n, { timeout: 20000 });
  await page.waitForTimeout(400); // entrance animation
  await page.screenshot({ path: join(dir, `tip-${n}.png`) });
  return page.evaluate(() => {
    const r = document.querySelector('.coach-box').getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight ? '' : `box at ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  });
}

// A brand-new player: first launch goes straight to the practice range
async function newPlayer(browser, size, touch) {
  const ctx = await browser.newContext({ viewport: size, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1 });
  const page = await phone(browser, size, ctx, { fresh: true });
  // Taps on a phone, clicks on a laptop: a mouse click switches the game to desktop controls
  page.press = (sel) => (touch ? page.tap(sel) : page.click(sel));
  await page.press('#start');
  await page.waitForFunction(() => window.game?.state === 'playing' && window.game.practice);
  return { ctx, page };
}

const wallet = (page) => page.evaluate(() => ({ coins: window.profile.coins, items: JSON.stringify(window.profile.inventory) }));

async function practiceRun(browser, size, touch) {
  const { ctx, page } = await newPlayer(browser, size, touch);
  const dir = join(OUT, 'tips', size.name);
  mkdirSync(dir, { recursive: true });
  const before = await wallet(page);
  const { width: w, height: h } = size;
  const cdp = touch ? await ctx.newCDPSession(page) : null;
  const finger = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  // A thumb drag on one side of the screen, held for a while
  const drag = async (x0, y0, x1, y1, hold) => {
    await finger('touchStart', [[x0, y0]]);
    for (let i = 1; i <= 6; i++) {
      await finger('touchMove', [[x0 + ((x1 - x0) * i) / 6, y0 + ((y1 - y0) * i) / 6]]);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(hold);
    await finger('touchEnd', []);
  };
  // Swing off to the left, keeping the targets in view
  const drive = async () => {
    if (touch) return drag(150, h - 110, 70, h - 110, 1500);
    await page.keyboard.down('a');
    await page.keyboard.down('w');
    await page.waitForTimeout(1500);
    await page.keyboard.up('w');
    await page.keyboard.up('a');
  };
  // Aim at the nearest target still standing, like a player would
  const shoot = async () => {
    const t = await page.evaluate(() => {
      const g = window.game, p = g.player;
      const clear = (e) => g.world.lineOfSight(p.x, p.y, e.x, e.y) ? 0 : 1e4;
      const e = g.enemies.filter((e) => e.alive).sort((a, b) => clear(a) + Math.hypot(a.x - p.x, a.y - p.y) - clear(b) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      const a = Math.atan2(e.y - p.y, e.x - p.x);
      // On screen: a little way out from the tank toward the target, clear of the HUD panels
      const px = (p.x - g.cam.x) * g.zoom, py = (p.y - g.cam.y) * g.zoom;
      return { dx: Math.cos(a), dy: Math.sin(a), sx: px + Math.cos(a) * 150, sy: py + Math.sin(a) * 150 };
    });
    if (touch) return drag(w - 220, h - 110, w - 220 + t.dx * 90, h - 110 + t.dy * 90, 1600);
    await page.mouse.move(t.sx, t.sy);
    await page.mouse.down();
    await page.waitForTimeout(1600);
    await page.mouse.up();
  };
  const bad = [];
  const t0 = Date.now(), at = [];
  const fits = async (n) => {
    const b = await tipUp(page, n, dir);
    at.push(((Date.now() - t0) / 1000).toFixed(1));
    if (b) bad.push(`tip ${n}: ${b}`);
  };
  await fits(1);
  await drive();
  await fits(2);
  await shoot();
  await fits(3);
  await shoot();
  await fits(4);
  await page.press('#ammo-he');
  await fits(5);
  await page.press('.item-btn');
  await fits(6);
  await page.press('.coach-next');
  await page.waitForSelector('#menu:not([hidden])', { timeout: 5000 });
  const secs = (Date.now() - t0) / 1000;
  const after = await wallet(page);
  const saw = await page.evaluate(() => JSON.parse(localStorage.getItem('sr.profile') || '{}').tips);
  log(!bad.length, `practice tips fit on ${size.name} (${size.width}x${size.height}${touch ? ', touch' : ', keyboard'})`, bad.join(' | '));
  log(secs < 30, `each tip ticks off when the player does it on ${size.name}`, `${secs.toFixed(1)} s for all ${TIP_COUNT}; tips up at ${at.join(', ')} s`);
  log(saw === true && before.coins === after.coins && before.items === after.items, `practice ends in the menu, costs nothing and isn't shown again on ${size.name}`, `${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  log(!page.errors.length, `no page errors in practice on ${size.name}`, page.errors.slice(0, 3).join(' | '));
  await ctx.close();
}

async function tips(browser) {
  console.log('\nPractice range (first launch)');
  for (const size of [PHONES[0], PHONES[1], PHONES[3]]) await practiceRun(browser, size, true);
  await practiceRun(browser, { name: 'laptop', width: 1366, height: 768 }, false);

  // Someone who'd rather read: Next all the way through
  {
    const { ctx, page } = await newPlayer(browser, PHONES[2], true);
    for (let n = 1; n <= TIP_COUNT; n++) {
      await tipUp(page, n, join(OUT, 'tips'));
      await page.tap('.coach-next');
    }
    const menu = await page.waitForSelector('#menu:not([hidden])', { timeout: 5000 }).then(() => true, () => false);
    log(menu, 'Next walks through every tip to the menu');
    await ctx.close();
  }
  // Skip goes straight to the menu; How to play opens the range again
  {
    const { ctx, page } = await newPlayer(browser, PHONES[2], true);
    await page.waitForSelector('#coach:not([hidden]) .coach-skip', { timeout: 15000 });
    await page.tap('.coach-skip');
    const menu = await page.waitForSelector('#menu:not([hidden])', { timeout: 5000 }).then(() => true, () => false);
    log(menu, 'Skip practice goes to the menu');
    await page.tap('.tab[data-page=help]');
    await page.tap('#replay-tips');
    const back = await page.waitForFunction(() => window.game.practice && !document.querySelector('#coach').hidden, null, { timeout: 15000 }).then(() => true, () => false);
    log(back, 'How to play opens the practice range again');
    log(!page.errors.length, 'no page errors skipping or reopening practice', page.errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
  // Play tracking stays off in dev builds and the playtest
  {
    const page = await phone(browser, PHONES[1]);
    const calls = [];
    page.on('request', (r) => r.url().includes('mavuly.com') && calls.push(r.url()));
    await page.reload();
    await page.waitForTimeout(1500);
    log(!calls.length, 'no play tracking from dev builds', calls.join(' '));
    await page.context().close();
  }
}

// ---- run ----

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const server = await createServer({ server: { port: PORT, strictPort: true }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ executablePath: chrome(), args: ['--autoplay-policy=no-user-gesture-required'] });
const suites = { ui: uiChecks, soak, lan: lanSync, fx: fxShots, tips };
try {
  for (const [name, run] of Object.entries(suites)) {
    if (only && only !== name) continue;
    try {
      await run(browser);
    } catch (e) {
      log(false, `${name} crashed`, String(e).split('\n')[0]);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
const failed = results.filter((r) => !r.ok);
const report = results.map((r) => `${r.ok ? 'ok  ' : 'FAIL'}  ${r.name}${r.detail ? `\n      ${r.detail}` : ''}`).join('\n');
writeFileSync(join(OUT, 'report.txt'), `${report}\n\n${results.length - failed.length} passed, ${failed.length} failed\n`);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed. Report and screenshots in ${OUT}/`);
process.exit(failed.length ? 1 : 0);
