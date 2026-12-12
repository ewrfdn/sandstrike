/**
 * SANDSTRIKE // 沙暴协议
 * src/enemies.js — hostile robot chassis, squad AI, combat and the fifteen-wave director.
 *
 * Owner: boss-waves.  Public contract: see .scratch/features/CONTRACT.md (§7).
 *
 * Exports:
 *   class EnemyManager {
 *     constructor({ scene, world, effects, audio, getPlayer, quality,
 *                   stageId, difficulty, getOwnedWeapons })
 *     raycastTargets   // THREE.Object3D[] — hitbox meshes, userData.robot + userData.zone
 *     state            // { wave, totalWaves, alive, remaining, betweenWaves, stageId, difficulty }
 *     start() reset() update(dt, elapsed) damage(object, amount, opts) dispose()
 *     setStage(stageId) setDifficulty(idOrObject) getStage() getDifficulty()
 *     damageArea(center, radius, amount, opts)   // RPG splash → falloff damage
 *     spawnBoss()      // dev/QA: materialise the SIEGE WARDEN immediately
 *     debugKillAll()   // QA helper: instantly clears the active wave
 *   }
 *
 * Wave compositions are NOT hardcoded here anymore: src/config/waves.js owns the
 * stage wave list + the boss-wave rule (every 5th wave spawns ROBOT_TYPES.boss
 * and strips the warlord). Difficulty (src/config/difficulty.js) only scales
 * enemy hp at spawn and the damage robots deal to the player.
 *
 * Everything is built from procedural primitives (shared geometries, merged per material),
 * navigated with an A* grid derived from world.collisionBoxes, and animated procedurally.
 * No DOM, no async, no allocations in the per-frame hot paths beyond tiny bus payloads.
 */

// EnemyManager now lives in src/ai/enemy-manager.js; re-exported here so existing
// imports of src/enemies.js keep working after the AI split.
export { EnemyManager } from './ai/enemy-manager.js';

/* ================================================================== *
 *  5. DEV — isolated chassis previews (moved to src/models/robots/preview.js)
 * ================================================================== */

// Re-exported so existing imports of `createRobotPreview` from src/enemies.js
// (the model stage / automation) keep working after the model split.
export { createRobotPreview } from './models/robots/index.js';
