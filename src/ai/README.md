# `src/ai` — enemy AI

`src/enemies.js` used to be a single 3,470-line module. It is now a barrel over
four modules; the public surface is unchanged (`EnemyManager`,
`createRobotPreview`).

```
src/ai/
  shared.js         tunables + helpers shared by the runtime
                    (TAU, WORLD_BOUNDS, wave rules, difficulty resolution,
                    waveMods, loot/drop constants, small math helpers)
  nav-grid.js       NavGrid: walkable grid built from the world colliders,
                    A* pathing, cell queries
  robot.js          Robot: one chassis instance — state machine
                    (spawn/idle/engage/reposition/telegraph/fire/death),
                    aim, burst timing, hit reaction, loot drop
  enemy-manager.js  EnemyManager: wave director — spawn order, budget,
                    difficulty modifiers, boss waves, alive tracking,
                    nav grids, player damage routing, events
  index.js          barrel
```

## Where to change what

| change | file |
|---|---|
| combat numbers (hp, per-shot damage) | `src/config/enemies.js` (`ENEMY_STATS`) |
| wave count / pacing / budget | `src/config/waves.js` |
| difficulty tiers | `src/config/difficulty.js` |
| fire pattern, ranges, rig, palette | `src/models/robots/<chassis>.js` |
| **behaviour**: how a robot moves, when it fires, reactions | `src/ai/robot.js` |
| **director**: who spawns, when, how many, boss rules | `src/ai/enemy-manager.js` |
| pathing | `src/ai/nav-grid.js` |
| shared tuning constants | `src/ai/shared.js` |

`src/enemies.js` stays as the entry point (and keeps the module docblock), so
consumers do not need to change:

```js
import { EnemyManager } from './enemies.js';
```

## Adding a chassis

1. Model module under `src/models/robots/` with its `def` (rig, palette, AI
   ranges, fire pattern).
2. Register it in `src/models/robots/index.js` and add `ENEMY_STATS` entry.
3. If it needs new behaviour, add it to the `Robot` state machine rather than
   branching inside `EnemyManager`.

## Known follow-up

The per-chassis AI profile (engage range, strafe weight, telegraph timings)
still lives both in `src/models/robots/*.def` and inline in `robot.js`. The next
extraction is `src/ai/profiles.js` holding one frozen profile per chassis, so a
balance pass touches one table instead of two files.
