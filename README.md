# Steel Ridge

Top-down 2D tank combat in the browser. Survive endless waves of AI tanks by flanking, angling your armor, and picking the right shell.

## Run it

```bash
npm install
npm run dev        # then open http://localhost:5173
```

`npm run build` type-checks and writes a static build to `dist/` (serve it with `npm run preview`).

### Android

The Android app is a [Capacitor](https://capacitorjs.com) shell around the same build (`android/`, app ID `com.steelridge.game`). It runs full screen, locked to landscape, keeps the screen awake, and the back button pauses / backs out of pages before leaving the app.

Needs JDK 21 (pinned in `mise.toml`) and the Android SDK at `~/Android/Sdk` (`android/local.properties` points there).

```bash
npm run android:apk     # web build + sync + Gradle debug build
# APK: apk/SteelRidge-v<version>-debug.apk (version from package.json)
~/Android/Sdk/platform-tools/adb install -r apk/SteelRidge-v0.2.0-debug.apk
```

After changing web code, `npm run android:sync` copies it into the Android project. Icons and splash come from `assets/` (regenerate with `npx capacitor-assets generate --android`).

### Playtest

`npm run playtest` drives the real game in headless Chromium (the one installed on this machine; `CHROME=/path` picks another) and writes `playtest-results/report.txt` plus screenshots. Run one part with `npm run playtest -- ui` (or `soak`, `lan`, `fx`, `tips`):

- **ui**: every menu page and the battle HUD at four phone/tablet sizes; fails on page errors or anything spilling off the screen
- **soak**: fast-forwarded bot matches in every mode; fails on errors, tanks going NaN or leaving the map, runaway shells, matches that never end
- **lan**: a host and two joined tabs over BroadcastChannel; fails if they disagree on players, teams, scores or tank positions
- **fx**: screenshots of every battlefield effect, and a check that screen shake settles
- **tips**: a new player's first launch (the practice range) with real touches and keys; every tip must fit on screen and tick off when the player does it, practice must cost nothing, Next / Skip / reopening from How to play must work, and dev builds must send no play tracking

Dev shortcut: `http://localhost:5173/?play=medium` (or `light` / `heavy`) skips the menu. In dev builds the game object is on `window.game` for poking at state from the console.

## Controls

| Key | Action |
| --- | --- |
| W / S | Drive forward / reverse |
| A / D | Turn the hull |
| Mouse | Aim the turret |
| Click / Space | Fire |
| 1 / 2 / Q | AP / HE / toggle |
| Esc or P | Pause |
| M | Mute |

**On phones and tablets** the game switches to thumb sticks as soon as you touch the screen (a mouse switches it back):

| Touch | Action |
| --- | --- |
| Left stick | Drive: push the way you want to go; pull back behind the tank to reverse |
| Right stick | Aim the turret; push the knob out to the edge of the circle to fire |
| AP / HE buttons | Switch shells |
| Power-up buttons | Use a power-up |

The stick appears wherever your thumb lands on its half of the screen. Phones get a compact HUD and menus, go full screen in landscape, and show a "rotate your phone" prompt in portrait.

## Game modes

Pick the mode in the lobby, above the Battle button.

- **Survival**: endless AI waves (below). Best score and best wave records come from here.
- **Team Deathmatch** (vs bots for now): you on Alpha, bots fill both teams, 1 v 1 up to 7 v 7. First team to the kill target wins (10 for 1 v 1, +5 per extra tank a side, max 40), or the team ahead after 5 minutes. Dead tanks respawn at their base after 3 s with a 2 s spawn shield. Destroyed tanks sometimes drop ammo crates or power-ups. Pay: 15 coins per kill plus 100 for a win (25 otherwise); quitting early forfeits. Your own tank and upgrades count. Bots fire from the same 5-round AP magazine as you, at full damage.

Every tank a person or bot drives is a **pilot** (`src/pilot.ts`) with its own ammo, power-ups, kills and team, and is moved only by a `Command` (drive, aim, fire, switch shells, use a power-up). Your controls, the bots and (next) players on other phones all produce the same commands, so multiplayer plugs in where the bots are today.

## Playing over Wi-Fi

Pick **Wi-Fi** in the lobby and press Battle. One phone taps **Host a game**; the others tap **Join a game** and pick it from the list (or type the address the host shows). All phones must be on the same Wi-Fi, or on one phone's hotspot. Up to 15 players fit in a match; bots fill the empty seats.

In the waiting room the host picks:
- **Game**: Team DM (Alpha vs Bravo; players can switch sides) or **Free-for-all** (every tank for itself, spawning anywhere away from others; most kills wins, first to 8 + number of tanks, max 30).
- **Map**: Random, Green Valley, Dust Bowl, Frozen Pass or Ash City.
- **Time**: 3, 5, 8 or 10 minutes.
- **Tanks**: per side in Team DM (1–7, more only if real players need it), or in total in free-for-all (2–15).
Joined players see the choices but can't change them.

**Co-op Survival** (also picked in the room): every player on one squad against the AI waves, starting on the host's chosen map and rotating every 10 waves. Waves grow with the squad (+50% tanks per extra player, up to 24), and enemies go after the nearest player. A destroyed player is out until the wave is cleared, then comes back beside a squadmate at half health. The run ends when the whole squad is down. Everyone keeps the coins they pick up plus the wave bonuses. No bots, no clock.

How it works:
- The host's phone runs the match (`src/game.ts`, host mode) and sends every phone a snapshot 20 times a second: tanks, shells, drops, wall damage and events (shots, hits, kills, kill feed, sounds).
- Each joined phone drives its own tank locally so it responds instantly, and sends its controls and position 20 times a second. The host decides hits, damage, kills and respawns.
- Effects go through one event system (`src/events.ts`): the host plays them and sends them on, joined phones play the same events.
- Messages are JSON lines (`src/net/protocol.ts`); `src/net/room.ts` is the waiting room on both sides; `src/lanMenu.ts` is the Wi-Fi screen.
- Transport (`src/net/link.ts`): on Android the `SteelLan` plugin (`android/.../lan/`) uses TCP port 7350 for the game and UDP broadcasts on 7351 so games show up in the list. In a browser, tabs of the same browser can host and join each other (handy for testing).
- If a player leaves mid-match a bot takes over their tank. If the host leaves, the match ends for everyone. Pausing in a Wi-Fi match only opens the menu; the battle keeps going.

## Bots and the leaderboard

Match bots (Team DM and free-for-all) play a little below a person: they drive the same tanks the players brought (stock, no upgrades) or the light Hornet, move 12% slower, keep the normal turret speed (players get 1.6×), deal 15% less damage, take 1.1 s to react, aim with more wobble, only half-lead moving targets, and pause 0.9 s between shots instead of emptying a magazine. Tuning lives in `BOT` in `src/config.ts`.

The leaderboard (kills and deaths for everyone, split by team in Team DM, bots tagged) comes up while you wait to respawn; tap the score bar at the top to pin it open or close it.

## Robustness

- **Memory**: the map keeps one full-size ground canvas (clearing old scars repaints it from its seed plus the rubble/stump list); Team DM and free-for-all don't record track marks at all. Phones reporting ≤ 2 GB memory draw at 1× resolution, ≤ 3 GB at 1.5×, and any phone drops resolution if frames run slow.
- **Crashes**: if Android kills the game's web view (usually low memory), `MainActivity` restarts it instead of the app closing. Errors inside a frame are logged and skipped rather than freezing the game. The Wi-Fi plugin catches every error in its threads and callbacks.
- **Older phones**: the web build targets Chrome 87 / ES2020 (`vite.config.ts`), for older Android System WebViews.
- **Problem report**: Settings → Problem report shows the app version, phone memory, Android/WebView version and the last few errors (`sr.errors`), for screenshots when something goes wrong.

## Battlefield

Maps are 3200 × 2000. Roads are kept clear of walls, buildings and trees; single wall blocks with nothing beside them are removed; trees either clump together or leave a gap a tank fits through, and tanks brush past the leafy edge of a tree. In battle the camera can run past the map edge by the size of the HUD on that side (gold line marks the edge), so nobody can hide under the score panel, minimap or buttons. Player tanks (people and match bots) traverse their turrets 1.6× faster than Survival AI.

## Settings

The **Settings** tab (also **Controls** in the pause menu) tunes the thumb sticks: aim sensitivity, aim dead zone, fire point (how far to push before firing), drive dead zone, stick size and screen shake strength, with a practice pad to try them. Saved on the device (`sr.settings`).

## Progression

- Destroyed tanks drop coins (Hornet 10, Ridgeback 15, Lancer 20, Bulwark 25, Titan 40). Clearing wave N pays 5×N, and every 5th wave adds a 100-coin milestone. Past wave 10, enemy hulls get 6% tougher per wave.
- About 1 in 3 drops a power-up, which goes into your inventory: Fast Reload (2× reload, 15 s), Reinforced Shield (blocks 60%, 8 s), Repair Kit (+25% hull), Speed Boost (+45% speed, 10 s) or Scanner (reveals all enemies, 8 s). Use them in battle with keys 3–7 or the HUD buttons; unused ones are kept.
- Ammo crates (AP +10, HE +4) are battle-only: about 30% of kills drop one (65% when a rack is under 35%), loaded on the spot and never stored or sold.
- Paint jobs (Garage): 12 paints plus a custom colour, from solids to camo, digital, tiger stripes, hazard and gold. Each tank buys its own paints; unlocking one for a tank does not unlock it for the others. Custom colours too close to the enemy sand-brown, or dark enough to pass for a wreck, are refused (`paintProblem` in `src/paints.ts`).
- Maps rotate every 10 waves: Green Valley → Dust Bowl → Frozen Pass → Ash City → repeat (`src/maps.ts`). The screen fades, the map is rebuilt, and pickups left on the ground are banked.
- Wrecks can be driven over and disappear 5 s after the kill, leaving a scorch mark.
- Ranks page: current rank, kills to the next rank and to General, and the full ladder with insignia and avatar unlocks.
- Avatars (Profile → click your portrait): 12 military portraits, the later ones unlocked by rank (`src/avatars.ts`).
- Scorch marks, tracks and craters last 2 waves (the one they came from and the next), then clear away.
- Buy more power-ups on the Inventory page (bundles of 5 are 10% off; max 25 of each).
- Spend coins in the Garage to buy tanks or upgrade the ones you own. Prices live in `src/config.ts`.
- The profile is saved in the browser (`localStorage` key `sr.profile`) as one object, ready to move to a server account for multiplayer.

## How combat works

- Every tank has front, side and rear armor. A hit's face is worked out from where the shell strikes the hull.
- Effective armor = thickness ÷ cos(impact angle), so angled armor is thicker. AP shells hitting steeper than 70° ricochet.
- AP fires from a 5-round magazine: follow-up shots come quickly (about 0.45 s on the Ridgeback; the gap scales with the tank's reload, 0.35–0.8 s), then a full reload. A part-used magazine tops up a round at a time once the gun has been quiet for 1.2 s. HE is one shell per full reload. Enemies fire single shots.
- AP penetrates well but does nothing if it fails. HE penetrates poorly, still deals 35% damage when it doesn't get through, splashes nearby tanks, and smashes walls and trees.
- Rear hits deal +20% damage. Side and rear kills earn bonus points.
- Fog of war: you only see enemies inside your vision radius with a clear line of sight. Enemy muzzle flashes leave a "last seen" marker.

## Code map

| File | What it does |
| --- | --- |
| `src/config.ts` | Tank catalog and prices, upgrades, power-ups, ammo and balance numbers |
| `src/world.ts` | Map generation, collision, line of sight, destructible walls/trees, ground decals |
| `src/tank.ts` | Tank movement, turret, drawing |
| `src/combat.ts` | Armor angle and penetration maths |
| `src/ai.ts` | Enemy behaviour: hunt, orbit/flank, angle armor, lead shots |
| `src/game.ts` | Game loop, waves, shells, camera, rendering |
| `src/hud.ts` | DOM HUD and minimap |
| `src/effects.ts` | Muzzle blasts, impacts, explosions, scorch, smoke and floating text; lite mode for slow phones |
| `src/coach.ts` | Practice range walkthrough (first launch, and How to play): one tip at a time beside the control it's about; ticks off when the player does it |
| `src/mavuly.ts` | Mavuly Hackathon play tracking: session on launch, heartbeat every 45 s; production builds only |
| `src/garageFx.ts` | Garage animations (anime.js): upgrades, maxed upgrades, new tanks, coin counter |
| `src/sfx.ts` | Synthesised sound effects, engine sound, UI sounds, audio settings |
| `src/music.ts` | Procedural soundtrack: step sequencer with menu and battle themes, victory/defeat stingers |
| `src/icons.ts` | Line icon set and the rank ladder |
| `src/profile.ts` | Player profile: coins, owned tanks, upgrades, stats, history (save/load) |
| `src/menu.ts` | Home, Garage, Profile and How to play pages |
| `src/paints.ts` | Paint catalog, palettes, patterns and the enemy-colour check |
| `src/avatars.ts` | Military avatar portraits and their rank unlocks |
| `src/maps.ts` | Battlefield biomes and when they rotate |
| `src/pickups.ts` | Coin, power-up and ammo crate drops |
| `src/touch.ts` | Floating twin thumb sticks for phones |
| `src/pilot.ts` | Pilots (people and bots in a battle) and the `Command` every tank is driven by |
| `src/settings.ts` / `src/settingsPanel.ts` | Control settings and the Settings page / practice pad |
| `src/events.ts` | Effects and sounds every phone in a match plays |
| `src/net/` | Wi-Fi play: message formats, waiting room, phone/browser transports |
| `src/lanMenu.ts` | The Wi-Fi screen: host, join, waiting room |
| `android/app/src/main/java/com/steelridge/game/lan/` | Native networking (`LanCore`, desktop-testable) and its Capacitor plugin |
| `src/main.ts` | Screen flow, main loop |

## Credits

The battlefield effects adapt techniques from [pixelfx](https://github.com/patch-gg/pixelfx) (MIT, © 2026 Patch) and the [Sprite Fusion pixel art VFX](https://www.spritefusion.com/pixel-art-vfx) it builds on (MIT, © 2026 Hugo Duprez). Garage animations use [anime.js](https://animejs.com) (MIT).

## Roadmap

- [x] Phase 1: playable prototype (waves, armor, AP/HE, fog of war, destructible cover)
- [x] Phase 2a: profile, coins, tank shop (5 tanks), upgrades (armor/engine/gun/hull × 5), power-ups (Fast Reload, Shield, Repair), battle history
- [ ] Phase 2b: more maps, more game modes
- [ ] Mobile: touch controls and phone layout (done), Android APK via Capacitor, phone performance pass
- [x] Multiplayer groundwork: pilots, every tank driven by commands, Team Deathmatch vs bots
- [x] Wi-Fi multiplayer: Team Deathmatch, one phone hosts, 2–15 players, bots fill seats
- [x] Free-for-all and Co-op Survival over Wi-Fi
- [ ] Online multiplayer (relay server)
- [ ] Local Wi-Fi / hotspot multiplayer: one phone hosts, others join (no server)
- [ ] Online multiplayer: relay server and matchmaking
- [ ] Possible Gamio integration
