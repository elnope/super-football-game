# Next Generation Web Football 2026

A playable 3D 11v11 browser football simulation built with **TypeScript, Three.js, Vite, and Web Audio API**, inspired by **eFootball 2026** broadcast presentation and **FC Online** classic keyboard controls.

## Quick Start

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (default: `http://localhost:5173`).

To create a deployable production bundle:

```bash
npm run build
npm run preview
```

> **Note on Standalone Playable Build:** This release also includes a zero-dependency standalone HTML build (`next-gen-web-football-2026.html`) that runs directly in any modern WebGL browser without a build step, accounts, or backend servers.

---

## FC Online Classic Keyboard Controls (Rebindable)

All keys can be rebound inside **Menu → Controls** and persist via `localStorage`. Arrow keys and `F1–F4` are intercepted with `preventDefault()` so the page never scrolls during gameplay.

### Movement
| Key | Action |
| :--- | :--- |
| `Arrow Up / Down / Left / Right` | 8-way / diagonal movement |
| `E` | Sprint |
| `C` | Close control / shield ball |

### Attacking (Hold to charge power bar, release to kick)
| Key | Action |
| :--- | :--- |
| `S` | Short ground pass |
| `W` | Through ball into open space |
| `A` | Lofted pass / cross |
| `D` | Normal shot |
| `Z + D` | Finesse shot (strong Magnus curved trajectory) |
| `Q + D` | Chip shot |
| `C + D` | Outside-foot (trivela) shot |
| `Q + W` | Lofted through ball |
| `Q + S` | Pass and move (one-two) |
| `Q` | Trigger teammate forward run |
| `Shift + Arrows` | Directional skill move burst |

### Defending
| Key | Action |
| :--- | :--- |
| `S` | Switch controlled player |
| `Shift + Arrows` | Directional player switch |
| `D` | Contextual standing tackle / pressure |
| `A` | Sliding tackle |
| `Q` | Second-man pressure |
| `W` | Goalkeeper rush |
| `C` | Jockey |
| `C + E` | Fast jockey |
| `D + E` | Sprint pressure |

### Match & Camera
| Key | Action |
| :--- | :--- |
| `Escape` | Pause / Resume (or Skip Replay) |
| `F1 / F2 / F3 / F4` | Tactical presets (Balanced, Attacking, Counter, Defensive) |
| `V` | Cycle camera (Broadcast, Wide Tactical, Stadium, Player Follow) |

---

## Architecture

The engine enforces a clean separation of concerns with a **fixed 60 Hz simulation timestep** (`1/60 s` accumulator) decoupled from `requestAnimationFrame` rendering:

- **`src/types/game.ts`** — Shared interfaces for 18 player attributes, 23 animation states, match phases, formations, and replay frames.
- **`src/data/formations.ts` & `src/data/teams.ts`** — 4 tactical formations (`4-3-3`, `4-2-3-1`, `4-4-2`, `3-5-2`) and 4 original fictional clubs (44 unique players with distinct heights, appearances, kits, shirt numbers, and 18 gameplay-driving attributes).
- **`src/physics/BallPhysics.ts`** — 240 Hz sub-stepped Continuous Collision Detection (4 substeps per 60 Hz tick) with gravity, bounce restitution, grass rolling resistance, aerodynamic drag, spin decay, Magnus curve force (`k * (ω × v)`), goalpost/crossbar deflections, goal-line crossing detection, and net ripple impulses.
- **`src/input/InputManager.ts`** — Contextual FC Online input resolver preventing modifier collisions (e.g., `Z + D` resolves exclusively to finesse shot without firing a normal shot), charge-on-hold power meter, focus-loss reset, and full key rebinding.
- **`src/ai/TacticalAI.ts`** — Formation-disciplined 11v11 AI across 3 difficulty tiers (`Amateur`, `Professional`, `Legend`) with passing-lane evaluation, overlapping fullbacks, offside-line awareness, 1–2 player pressing, and goalkeeper tracking/diving/catching/parrying/rushing/distribution.
- **`src/sim/MatchEngine.ts`** — Complete 105 × 68 m match rules (2 halves, clock, kickoffs, goals, throw-ins, corners, goal kicks, free kicks, penalties, offside, fouls, yellow/red cards, half-time/full-time, match statistics, 4-second snapshot replay ring buffer, and Free Training mode).
- **`src/render/HumanoidRig.ts` & `src/render/StadiumRenderer.ts`** — Hierarchical 15-part articulated humanoid 3D footballers with procedural canvas jersey numbers, cross-faded skeletal animation blending across 23 states, mowed grass pitch, 3D goals with animated nets, 4-sided stadium stands, single-draw-call `InstancedMesh` animated crowd, floodlights, 4 cameras, and `Low / Medium / High / Ultra` graphics presets.
- **`src/audio/AudioEngine.ts`** — Dynamic Web Audio API synthesizer (kicks, footsteps, referee whistle, excitement-reactive stadium crowd bed, goal roar, goalpost clang, menu clicks).

---

## Donor Repository Audit & License Compliance

Before writing code, all seven referenced repositories and playable demos were evaluated:

| Reference | Verification Status | License | Decision |
| :--- | :--- | :--- | :--- |
| [acherm/fifacher](https://github.com/acherm/fifacher) | Public repo & live demo verified | **No `LICENSE` file** (All Rights Reserved) | **Architectural reference only** (adopted fixed-timestep decoupled sim, Magnus physics, single-draw-call `InstancedMesh` crowd, damped broadcast camera pattern). Zero code copied. |
| [modelence/open-soccer](https://github.com/modelence/open-soccer) | Public repo verified | **No `LICENSE` file** (All Rights Reserved) | **Gameplay/control reference only** (FC Online-aligned keyboard bindings, charge-on-hold power bar, 11v11 set-piece ruleset, practice mode). Zero code copied. |
| [Colhodm/FIFA](https://colhodm.github.io/FIFA/) | Live demo verified; repo unindexed | Unverified | **Feature reference only** (4 formations, quality presets, camera modes). Zero code copied. |
| [coco3271/nova-football-26](https://coco3271.github.io/nova-football-26/) | Live demo verified; repo unindexed | Unverified | **Feature reference only** (3 AI tiers, finesse/chip/skill moves, replays, Match Centre stats). Zero code copied. |
| `kendrekaran/striker-3d`, `hatef-dev/football-Threejs-Chatgpt`, `hellosafwaan/fifa` | Not found / inaccessible | Unverified | Not used. |

Because none of the referenced repositories publish an explicit OSI-approved open-source license, **Next Generation Web Football 2026** is implemented cleanly from scratch as original code so it has zero licensing encumbrances.

---

## Automated Acceptance Tests & Measured Performance

Verified in headless Chromium (`1280×720`) against all mandatory acceptance criteria:

- **22-player 11v11 simulation**: Verified (`totalPlayers: 22`, kickoff → playing → half-time → 2nd half → full-time → rematch reset).
- **FC Online movement & stamina**: Verified (`3.66 m` covered in `0.5 s` sprint burst; stamina decreases dynamically).
- **Finesse shot Magnus curve & single-action disambiguation**: Verified (`Z+D` fires `1` shot with `33.84 rad/s` spin producing `-3.722 m/s` lateral velocity bend).
- **Passing, switching, GK saves, goals & restarts**: Verified (`short_pass` selects aligned forward target, `S` switches defender reliably, GK saves incoming shot, goal increments scoreboard & enters celebration/replay, sideline exit triggers `throw_in`).
- **Tactical formation discipline & collision safety**: Over 300 live AI ticks (`5 s`), outfield formation spread measured `22.3 m` with minimum inter-player separation `2.89 m` (zero clumping or overlap).
- **Simulation performance**: `300` fixed 60 Hz ticks completed in `53.5 ms` (**`0.178 ms/tick`** average CPU budget, leaving `>16.4 ms` per frame for WebGL rendering at 60 FPS).
- **Console errors**: `0` critical/severe JavaScript errors.

---

## Known Limitations

- **Procedural Humanoid Rigs vs. External GLTF/GLB Mocap**: To guarantee zero external asset failures and instant browser startup without a CDN asset server, footballers use articulated 15-part Three.js hierarchical humanoid rigs with cross-faded procedural skeletal animations rather than downloaded `.glb` motion-capture files.
- **No Online Multiplayer**: The initial release is 100% client-side (11v11 vs. AI + Free Training) with no account or backend requirement.
- **Visual Parity**: While styled after modern sports broadcasts (mowed turf stripes, tiered stadium, instanced crowd, floodlights, broadcast camera, eFootball-style HUD), browser WebGL procedural rendering does not claim photorealistic console parity with native eFootball 2026.
