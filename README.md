# Cosmic Carnival — 3D Arcade Zone

A cross-platform 3D carnival arcade featuring **Galactic Swarm (Hardcore 3D Space Shooter)** and **Cosmic Ping Pong (3D Spin Table Tennis)**, built with Three.js (bundled offline in `lib/three.min.js`) and procedural Web Audio API sound effects. Works out of the box on **Linux** and **Windows** in any modern browser.

## How to Play (Linux & Windows)

- **Direct launch**: Double-click `index.html` (or open it in Chrome, Firefox, Edge, or Brave).
- **Linux**: Run `./play.sh`
- **Windows**: Double-click `play.bat`

## Controls

- `W A S D` or `Arrow Keys` (or **Mouse** in Ping Pong) — Move ship / paddle
- `Space` or `Left Click` — Fire lasers (hold) / Power Smash in Ping Pong
- `F` — Cycle Ping Pong CPU difficulty (`EASY` / `NORMAL` / `HARD` / `PRO 94`)
- `P` or `Esc` — Pause / Resume / Switch Arcade Booth
- `M` — Mute / Unmute sound
- `R` — Restart (on Game Over)
- `RESET HI-SCORE` button — Clear saved high scores on the Cartridge Menu or Game Over screen

## Arcade Zone Minigames

### 1. Galactic Swarm (Hard Mode Space Shooter)
- **Realistic Motion & Flight Physics**: Inertial thruster acceleration, aerodynamic drag, 3D roll/pitch/yaw banking, recoil kick, quadratic-Bézier curved enemy entry arcs, spring-damped hit knockback, and turn-rate limited homing missiles.
- **Hardcore Enemy Formations & Timers**: Uses `Timer` nodes (`spawnTimer` & `diveTimer`) and 7 strategic spawn points to deploy Purple Space Moths, Golden Crowned Scarabs, Comet Wasps, Royal Cruisers, and the Hive Queen Boss (every 5th level) with predictive lead-aimed shots and multi-ship dive attacks.
- **Weapons & Power-Ups**: Fires central **Golden Hyper-Beams** + twin **Curving Pink Homing Missiles**, plus `SPREAD`, `RAPID`, `SHIELD` (2-hit barrier), and `REPAIR` pickups.

### 2. Cosmic Pong 94 (3D Spin Table Tennis)
- **3D Ball Physics**: True 3D gravity bounce (`y` height + table shadow), net collision deflection, and **Magnus curve spin** (`spinX` / `spinZ`) imparted by paddle movement.
- **Power Smash & Pro CPU AI**: Time `Space` or `Left Click` for high-speed topspin smashes. First to 7 points (win by 2) clears the round and unlocks faster, sharper AI opponents.
