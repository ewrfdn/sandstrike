/**
 * src/ai/shared.js — imports, config constants and micro helpers extracted
 * verbatim from src/enemies.js (pure code move; no behaviour changes).
 * Every top-level binding is exported so the sibling ai/* modules can recreate
 * the original single-module scope with `import * as Shared` + destructuring.
 */
import * as THREE from 'three';
import { emit } from '../bus.js';
import { clamp, lerp, damp, dampAngle, angleDelta, rand, randInt, choice, smoothstep } from '../utils.js';
import { clampToGuard } from '../world/maps/island/island-shore.js';
import { CONFIG } from '../config/index.js';
import { DEFAULT_STAGE_ID } from '../config/stages.js';
import { DEFAULT_DIFFICULTY_ID, getDifficulty } from '../config/difficulty.js';
import { WAVE_RULES, expandComposition, resolveWave, wavesForStage } from '../config/waves.js';
import { WEAPON_ORDER, getWeaponStats } from '../config/weapons.js';
import {
  ROBOT_TYPES,
  TYPE_KEYS,
  buildRobotRig,
  createRobotBaseMaterials,
  disposeRobotBaseMaterials,
  createRigMaterialSet,
  createUnitGeos,
  disposeUnitGeos,
} from '../models/robots/index.js';
import {
  LOOT_KINDS,
  LOOT_KIND_MODULES,
  createLootGeometries,
  createLootMaterials,
} from '../models/loot/index.js';
import { createWeaponPickup, getWeaponType } from '../models/weapons/index.js';

/** Re-exported so the ai/* modules can destructure the original module scope. */
export {
  THREE,
  emit,
  clamp,
  lerp,
  damp,
  dampAngle,
  angleDelta,
  rand,
  randInt,
  choice,
  smoothstep,
  clampToGuard,
  CONFIG,
  DEFAULT_STAGE_ID,
  DEFAULT_DIFFICULTY_ID,
  getDifficulty,
  WAVE_RULES,
  expandComposition,
  resolveWave,
  wavesForStage,
  WEAPON_ORDER,
  getWeaponStats,
  ROBOT_TYPES,
  TYPE_KEYS,
  buildRobotRig,
  createRobotBaseMaterials,
  disposeRobotBaseMaterials,
  createRigMaterialSet,
  createUnitGeos,
  disposeUnitGeos,
  LOOT_KINDS,
  LOOT_KIND_MODULES,
  createLootGeometries,
  createLootMaterials,
  createWeaponPickup,
  getWeaponType,
};

/* ================================================================== *
 *  0. Constants & micro helpers
 * ================================================================== */

export const TAU = Math.PI * 2;
export const WORLD_BOUNDS = (CONFIG.world && CONFIG.world.bounds) || { minX: -34, maxX: 34, minZ: -34, maxZ: 34 };
export const TOTAL_WAVES = (WAVE_RULES && WAVE_RULES.total) || (CONFIG.waves && CONFIG.waves.total) || 15;
export const BETWEEN_TIME = (CONFIG.waves && CONFIG.waves.betweenTime) || 6.5;
export const FIRST_DELAY = (CONFIG.waves && CONFIG.waves.firstDelay) || 2.2;
export const HEADSHOT_MULT = (CONFIG.weapon && CONFIG.weapon.headshotMultiplier) || 2.3;
export const LIMB_MULT = (CONFIG.weapon && CONFIG.weapon.limbMultiplier) || 0.72;
/** Independent bonus-drop table (chances/effects live in config.js). */
export const LOOT = CONFIG.loot || {};

/** Weapon drops: hard cap of live drops on the ground and their idle lifetime. */
export const WEAPON_DROP_LIMIT = 4;
export const WEAPON_DROP_LIFETIME = 90;
/** Player must get this close to a dropped weapon for it to be collected. */
export const WEAPON_DROP_PICKUP_RADIUS = 2.0;
/** Boss weapon drop roll knobs (config-driven; see CONFIG.loot in config/game.js). */
export const BOSS_DROP_CHANCE = typeof LOOT.bossWeaponDropChance === 'number' ? LOOT.bossWeaponDropChance : 0.05;
export const BOSS_DROP_COUNT = typeof LOOT.bossWeaponDropCount === 'number' ? LOOT.bossWeaponDropCount : 1;

export const IS_DEV = (() => {
  try {
    return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('dev');
  } catch (_) {
    return false;
  }
})();

export const _TMP = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  v4: new THREE.Vector3(),
  v5: new THREE.Vector3(),
  v6: new THREE.Vector3(),
  q1: new THREE.Quaternion(),
  q2: new THREE.Quaternion(),
  e1: new THREE.Euler(),
  m1: new THREE.Matrix4(),
};

export const UP = new THREE.Vector3(0, 1, 0);
export const EMPTY_ARRAY = [];

/** Safe call into a dependency that may be missing / not implemented yet. */
export function callOptional(target, method, ...args) {
  if (!target) return undefined;
  const fn = target[method];
  if (typeof fn !== 'function') return undefined;
  try {
    return fn.apply(target, args);
  } catch (_) {
    return undefined;
  }
}

/** Copy a THREE.Vector3-like or plain {x,y,z} into a target Vector3. */
export function copyVec(target, src) {
  if (src && typeof src.x === 'number') target.set(src.x, src.y || 0, src.z || 0);
  else target.set(0, 0, 0);
  return target;
}

export const dist2D = (ax, az, bx, bz) => Math.hypot(bx - ax, bz - az);

/** Yaw (three.js convention: yaw 0 faces -Z) that looks from (fx,fz) toward (tx,tz). */
export function yawToPoint(fx, fz, tx, tz) {
  return Math.atan2(-(tx - fx), -(tz - fz));
}

export function easeOutCubic(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

export function easeInCubic(t) {
  t = clamp(t, 0, 1);
  return t * t * t;
}

/* ================================================================== *
 *  Robot model definitions — one module per chassis in src/models/robots/.
 * ================================================================== */

/* ================================================================== *
 *  1. Wave script — authored in src/config/waves.js (read-only config)
 * ================================================================== */

export function waveMods(wave) {
  const k = clamp(wave - 1, 0, TOTAL_WAVES - 1);
  return {
    hp: 1 + 0.035 * k,
    speed: 1 + 0.025 * k,
    acc: 1 + 0.04 * k,
    dmg: 1 + 0.032 * k,
    cooldown: 1 - 0.04 * k,
    telegraph: 1 - 0.035 * k,
    tokens: clamp(2 + Math.floor((wave - 1) / 4), 2, 6),
  };
}

/** True for the SIEGE WARDEN (or any future chassis flagged `boss: true`). */
export function isBossDef(def) {
  return !!(def && (def.boss === true || def.key === 'boss'));
}

/** "SIEGE WARDEN // 攻城督军" → { en: 'SIEGE WARDEN', cn: '攻城督军' }. */
export function splitDisplayName(def) {
  const raw = String((def && (def.displayName || def.name)) || 'BOSS');
  const parts = raw.split('//');
  const en = (parts[0] || raw).trim() || 'BOSS';
  const cn = (parts[1] || '').trim() || en;
  return { en, cn };
}

/**
 * Localised boss notice text derived from the chassis display name (no hardcoded
 * boss strings in the director):
 *   spawn → "SIEGE WARDEN DEPLOYED // 攻城督军降临"
 *   kill  → "SIEGE WARDEN DESTROYED // 攻城督军击破"
 */
export function bossNotice(def, kind) {
  const { en, cn } = splitDisplayName(def);
  return kind === 'spawn' ? `${en} DEPLOYED // ${cn}降临` : `${en} DESTROYED // ${cn}击破`;
}

/** In-place Fisher–Yates shuffle (wave start only, not a hot path). */
export function shuffleInPlace(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }
  return list;
}

/**
 * Turn a resolved wave composition (`{ comp, label, boss, ... }` from
 * config/waves.js `resolveWave`) into a spawn order:
 *   normal — lights shuffled up front, heavies/warlords at the back
 *   boss   — boss chassis LAST (the director adds WAVE_RULES.bossSpawnDelay)
 * Unknown chassis keys are ignored defensively.
 */
export function buildSpawnOrder(resolved) {
  const keys = expandComposition((resolved && resolved.comp) || {});
  const lights = [];
  const heavies = [];
  const bosses = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const def = ROBOT_TYPES[key];
    if (!def) continue;
    if (isBossDef(def)) bosses.push(key);
    else if (key === 'heavy' || key === 'warlord') heavies.push(key);
    else lights.push(key);
  }
  shuffleInPlace(lights);
  return {
    normal: lights.concat(heavies),
    boss: bosses,
    total: lights.length + heavies.length + bosses.length,
  };
}

/**
 * Normalise a difficulty argument: config id string, config tier object, or a
 * custom `{ id, hpMul, dmgMul }` patch. Always returns a tier object with
 * numeric hpMul/dmgMul.
 */
export function resolveDifficultyTier(value) {
  const fallback = getDifficulty(DEFAULT_DIFFICULTY_ID);
  if (value == null) return fallback;
  if (typeof value === 'string') return getDifficulty(value);
  if (typeof value === 'object') {
    const tier = getDifficulty(value.id || value.difficulty || DEFAULT_DIFFICULTY_ID);
    const hpMul = typeof value.hpMul === 'number' && isFinite(value.hpMul) ? value.hpMul : tier.hpMul;
    const dmgMul = typeof value.dmgMul === 'number' && isFinite(value.dmgMul) ? value.dmgMul : tier.dmgMul;
    if (hpMul === tier.hpMul && dmgMul === tier.dmgMul && (value.id || value.difficulty) === tier.id) return tier;
    return { ...tier, hpMul, dmgMul, id: tier.id };
  }
  return fallback;
}
