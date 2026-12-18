# Last Sundown

A procedural 3D frontier Western game built with **Three.js** and **Vite**. Ride across a desert valley of sandstone mesas, pine forests, and winding rivers; take on story chapters and outlaw bounties; duel at high noon; and upgrade your gear in Dustwater.

---

## Features

- **Procedural Frontier World**: 2000m × 2000m valley with terraced sandstone mesas, rivers, bridges, pine & cottonwood forests, instanced desert flora, and three settlements (**Dustwater**, **Copper Pass**, and **Hollow Rock**).
- **Dynamic Atmosphere & Time of Day**: Physically based sky & PMREM environment lighting, golden-hour/sundown transitions, dynamic weather (`Clear`, `Overcast`, `Rain`, `Thunderstorm`, `Dust storm`), wet ground puddles, and dusk/storm window & lantern glow.
- **Grounded Movement & Horseback Physics**:
  - Smooth acceleration, braking, and turn-inertia curves on foot and on horseback.
  - Terrain-normal pitch and roll alignment, uphill speed penalties, and turn banking at trot/canter/gallop.
  - Smoothly blended gaits (`Walk`, `Trot`, `Canter`, `Gallop`), stamina management, and surface-aware audio (`dirt`, `grass`, `rock`, `water`).
  - Critically-damped third-person spring camera with gallop FOV widening and building/terrain collision clamping.
- **Ballistic Gunplay & High-Noon Duels**:
  - Three detailed 3D weapons (**Single-Action Revolver**, **Lever-Action Rifle**, **Double-Barrel Shotgun**) with muzzle velocity, air drag, gravity drop, recoil climb, aim sway, muzzle flash/smoke puffs, and hitstop.
  - **Steady Hand** slow-motion target marking (`Q`) and cinematic **High-Noon Duels**.
- **Story, Bounties, Shops & Law**:
  - 3-chapter story arc culminating in a showdown with Silas Crane, plus side jobs and procedural wanted-poster bounties (bring targets in dead or alive).
  - Town shops (**Gunsmith**, **Doctor**, **Livery Stable**, **Tailor**) for weapons, upgrades, outfits, horse coats, and repeatable supplies.
  - Wanted stars, deputies, bribery, and paying off bounties at the Sheriff's office, with `localStorage` autosave and manual save.
- **Scalable Performance & Low-Memory Mode**:
  - Live `Esc` Settings menu with **Low / Med / High** presets (`256×256` / `360×360` / `640×640` terrain, `512px` / `1024px` / `2048px` runtime-downscaled textures & shadow maps, direct framebuffer rendering on Low, and on-demand post-processing) plus live audio volume control.

---

## Controls

| Action | Key / Input |
|---|---|
| Move / Steer | `W` `A` `S` `D` |
| Sprint / Gallop | `Shift` |
| Cycle Cruise Gait (Mounted) | `C` |
| Mount / Dismount / Interact / Talk | `E` |
| Whistle for Horse | `H` |
| Aim | `Right Mouse` or `F` |
| Shoot | `Left Click` |
| Reload | `R` |
| Steady Hand (Slow-Mo Mark) | Hold `Q` while aiming |
| Switch Weapons | `1` `2` `3` |
| Toggle Auto-Aim | `T` |
| World Map / Journal | `M` / `I` |
| Bribe Deputy | `B` |
| Cycle Weather / Time of Day | `K` / `[` `]` |
| Toggle Ambient Occlusion / FPS | `O` / `F3` |
| Pause & Settings | `Esc` |

---

## Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+ recommended)

### Run Locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173/` in your browser.

### Build & Preview

```bash
npm run build
npm run preview
```

Optional URL parameters:
- `?q=low` | `?q=med` | `?q=high` — Force a graphics preset on load
- `?aa=0` — Disable WebGL antialiasing
- `?bench=1` — Run the automated spot benchmark (`src/bench.js`)

---

## Tech Stack

- [Three.js](https://threejs.org/) (`0.187.0`) — WebGL2 rendering, custom GLSL shaders, procedural geometry & skeletal animation
- [Vite](https://vite.dev/) (`8.4.0`) — Dev server & production bundler
- Web Audio API — Procedural wind, gunshots, canyon reverb, spatial river/town ambience, and CC0 Foley samples

---

## Credits & License

- Third-party CC0 assets are listed in [CREDITS.md](CREDITS.md).
- Source code is licensed under the [MIT License](LICENSE).
