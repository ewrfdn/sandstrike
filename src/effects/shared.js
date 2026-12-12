/**
 * SANDSTRIKE // src/effects/shared.js
 * Shared constants, quality budgets, scratch math objects, and color helpers for VFX pools.
 */
import * as THREE from 'three';
import { clamp, lerp, rand, randInt, makeRNG, softSpriteTexture, canvasTexture } from '../utils.js';

export { clamp, lerp, rand, randInt, makeRNG, softSpriteTexture, canvasTexture };

// ---------------------------------------------------------------------------
// Constants / scratch
// ---------------------------------------------------------------------------

export const TAU = Math.PI * 2;
export const HALF_PI = Math.PI / 2;
export const EMPTY = Object.freeze({});

/** Hard pool sizes. Pre-allocated once at the ultra size; the active budget is
 *  gated by the quality preset so quality can change live without reallocating. */
export const MAX_DECALS = 96;
export const MAX_PROJECTED_SCORCHES = 24;
export const MAX_TRACERS = 56;
export const MAX_CASINGS = 48;
export const MAX_DEBRIS = 76;

/** Particle-system capacities (instances). These are upper bounds, not budgets. */
export const CAP_GLOW = 1300;
export const CAP_FIRE = 720;
export const CAP_SMOKE = 1120;
export const CAP_STAR = 64;
export const CAP_STAR_VM = 32;
export const CAP_CONE = 48;

export const QUALITY_PRESETS = {
  lowest: {
    density: 0.28,
    decals: 14,
    tracers: 8,
    casings: 6,
    debris: 10,
    rich: false,
  },
  low: {
    density: 0.45,
    decals: 26,
    tracers: 14,
    casings: 12,
    debris: 18,
    rich: false,
  },
  medium: {
    density: 0.62,
    decals: 40,
    tracers: 22,
    casings: 22,
    debris: 28,
    rich: false,
  },
  high: {
    density: 1.0,
    decals: 72,
    tracers: 42,
    casings: 38,
    debris: 46,
    rich: true,
  },
  ultra: {
    density: 1.34,
    decals: MAX_DECALS,
    tracers: MAX_TRACERS,
    casings: MAX_CASINGS,
    debris: MAX_DEBRIS,
    rich: true,
  },
};

// Module-level scratch objects: all effect code is synchronous on the main
// thread, so reusing these avoids per-frame garbage.
export const _vA = new THREE.Vector3();
export const _vB = new THREE.Vector3();
export const _vC = new THREE.Vector3();
export const _vD = new THREE.Vector3();
export const _qA = new THREE.Quaternion();
export const _qB = new THREE.Quaternion();
export const _qC = new THREE.Quaternion();
export const _m4 = new THREE.Matrix4();
export const _m4B = new THREE.Matrix4();
export const _nMat = new THREE.Matrix3();
export const _boxA = new THREE.Box3();
export const _boxB = new THREE.Box3();
export const _ray = new THREE.Raycaster();
export const _col = new THREE.Color();
export const _AXIS_X = new THREE.Vector3(1, 0, 0);
export const _AXIS_Y = new THREE.Vector3(0, 1, 0);
export const _AXIS_Z = new THREE.Vector3(0, 0, 1);
export const _DOWN = new THREE.Vector3(0, -1, 0);

export const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
export const num = (value, fallback) => (isNum(value) ? value : fallback);
export const isPoint = (v) => !!v && isNum(v.x) && isNum(v.y) && isNum(v.z);

/** Author colors as sRGB (like CSS) and convert for the linear-space renderer. */
export const srgbToLinear = (c) =>
  c <= 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
export const lin3 = (r, g, b) => [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];

// Normal-blended (unlit) particle colors, authored in sRGB and decoded once.
export const DUST_SAND = lin3(0.72, 0.6, 0.43);
export const DUST_SAND_DARK = lin3(0.46, 0.35, 0.21);
export const DUST_STONE = lin3(0.64, 0.58, 0.49);
export const SMOKE_DARK = lin3(0.37, 0.34, 0.3);
export const CHUNK_CHAR = lin3(0.3, 0.29, 0.28);
export const CHUNK_RUST = lin3(0.38, 0.28, 0.19);

export function smoothStep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Paint a texture with a plain 2D-context callback, independently of whether the
 * Lead-owned `canvasTexture` helper hands the callback a context or the canvas
 * itself (that utility's contract changed once during the build; this adapter
 * supports both).
 */
export function paintTexture(w, h, draw, opts) {
  return canvasTexture(
    w,
    h,
    (target, width, height) => {
      const ctx = target && typeof target.getContext === 'function' ? target.getContext('2d') : target;
      if (!ctx) return;
      draw(ctx, width, height);
    },
    opts,
  );
}

export function normalizeQuality(value) {
  return QUALITY_PRESETS[value] ? value : 'high';
}

export function hexToRgb(hex, out) {
  const value = isNum(hex) ? hex | 0 : 0xffffff;
  out[0] = ((value >> 16) & 0xff) / 255;
  out[1] = ((value >> 8) & 0xff) / 255;
  out[2] = (value & 0xff) / 255;
  return out;
}

