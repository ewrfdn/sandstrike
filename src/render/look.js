/**
 * SANDSTRIKE // sandstorm protocol — the ONE game-look definition.
 *
 * Everything that decides how the shipping scene is *imaged* lives here, so the
 * game (`src/main.js`) and the dev tools (`dev_tools/ui/src/stage/map-stage.js`)
 * cannot drift apart:
 *
 *   - renderer construction options (stencil/alpha/antialias/power preference),
 *   - colour pipeline (ACES tone mapping, sRGB output, exposure),
 *   - shadow-map type / explicit shadow switch,
 *   - the player-selected render resolution (quality-independent; the dev
 *     tools keep their own per-tier preview caps),
 *   - the cinematic post stack (`src/postfx.js`: HDR MSAA -> SSAO -> bloom ->
 *     sun shafts -> SandGrade -> ACES output) with individual effect switches,
 *   - the material polish the shipping build applies after `createWorld()`.
 *
 * The dev tools build the SAME world through the SAME `createWorld()`, so as long
 * as both sides render it through `configureRendererLook()` + `createGameLook()`
 * the editor / map viewer shows exactly what the player sees. Anything new that
 * changes the image must be added here (or in `src/postfx.js`), never in
 * `src/main.js` alone.
 *
 * `src/postfx.js` still owns the passes themselves; this module only decides
 * *when* and *with which* settings they run.
 */
import * as THREE from 'three';
import { PostFX } from '../postfx.js';
import {
  PIXEL_CAP_DESKTOP,
  PIXEL_CAP_TOUCH,
  RESOLUTION_CEILING,
  RESOLUTION_FLOOR,
} from '../config/video.js';

/**
 * Legacy per-tier DPR caps. The game no longer derives its resolution from the
 * quality tier (see RESOLUTION in SYSTEM CONFIG); these remain the dev-tools
 * preview caps and the migration baseline in `src/config/video.js`.
 */
export { PIXEL_CAP_DESKTOP, PIXEL_CAP_TOUCH };

/** Absolute pixel-ratio floor so the cheapest tier still renders (and stays readable). */
export const PIXEL_RATIO_FLOOR = 0.5;

/**
 * The display chain of the shipping game. `toneMappingExposure` is the *only*
 * exposure knob: `OutputPass` applies it after the grade pass, so the dev tools
 * must not multiply anything else in (an ACES tone map applied twice is visibly
 * flatter and darker).
 */
export const LOOK = Object.freeze({
  /** Constructor options for `THREE.WebGLRenderer` (identical in game + dev tools). */
  rendererOptions: Object.freeze({
    antialias: true,
    powerPreference: 'high-performance',
    stencil: false,
    alpha: false,
  }),
  toneMapping: THREE.ACESFilmicToneMapping,
  toneMappingExposure: 1.03,
  outputColorSpace: THREE.SRGBColorSpace,
  shadowMapType: THREE.PCFShadowMap,
  /** Default film-grain factor the dev tools boot with (the game reads saved settings). */
  grain: 1,
});

/** Resolve a requested quality id to a known tier (unknown ids fall back to high). */
export function normalizeLookQuality(quality) {
  return PIXEL_CAP_DESKTOP[quality] ? quality : 'high';
}

/**
 * Base pixel ratio of a tier: the DPR cap, ignoring the touch adaptive scale.
 * @param {string} quality quality id (`src/world/quality.js`)
 * @param {{touch?:boolean, dpr?:number}} [options]
 * @returns {number}
 */
export function basePixelRatio(quality, { touch = false, dpr } = {}) {
  const caps = touch ? PIXEL_CAP_TOUCH : PIXEL_CAP_DESKTOP;
  const devicePixelRatio = Number.isFinite(dpr) ? dpr : (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1;
  return Math.min(devicePixelRatio, caps[normalizeLookQuality(quality)] ?? 1.0);
}

/**
 * Effective pixel ratio: tier cap × adaptive render scale, never below the floor.
 * @param {string} quality quality id
 * @param {{touch?:boolean, dpr?:number, scale?:number}} [options]
 * @returns {number}
 */
export function pixelRatio(quality, { touch = false, dpr, scale = 1 } = {}) {
  const adaptive = Number.isFinite(scale) ? Math.max(0, scale) : 1;
  return Math.max(PIXEL_RATIO_FLOOR, basePixelRatio(quality, { touch, dpr }) * adaptive);
}

/**
 * Effective pixel ratio for a player-selected render resolution. This is the
 * game's only resolution path now: quality never changes it. `scale` is the
 * SYSTEM CONFIG ladder (0.5 … 2.0, 1 = 1:1 with the CSS viewport), optionally
 * multiplied by the touch adaptive scale.
 *
 * @param {number} resolution render scale (50-200%)
 * @param {{scale?:number}} [options] adaptive multiplier (touch dynamic resolution)
 * @returns {number}
 */
export function resolutionPixelRatio(resolution, { scale = 1 } = {}) {
  const requested = Number(resolution);
  const base = Number.isFinite(requested) ? requested : 1;
  const adaptive = Number.isFinite(scale) ? Math.max(0, scale) : 1;
  return Math.min(
    RESOLUTION_CEILING,
    Math.max(RESOLUTION_FLOOR, base * adaptive)
  );
}

/**
 * Apply the shipping colour pipeline + shadow budget to a renderer. Idempotent:
 * the game calls it at boot and on every quality change, the dev tools at stage
 * construction and on their quality switch.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {{quality?:string, shadows?:boolean}} [options]
 * @returns {THREE.WebGLRenderer}
 */
export function configureRendererLook(renderer, { quality = 'high', shadows } = {}) {
  renderer.outputColorSpace = LOOK.outputColorSpace;
  renderer.toneMapping = LOOK.toneMapping;
  renderer.toneMappingExposure = LOOK.toneMappingExposure;
  renderer.shadowMap.type = LOOK.shadowMapType;
  // Shadows are an explicit player preference now. Without one, the quality
  // tier still supplies the legacy default (LOWEST = off) for the dev tools.
  const shadowsEnabled = typeof shadows === 'boolean'
    ? shadows
    : normalizeLookQuality(quality) !== 'lowest';
  if (renderer.shadowMap.enabled !== shadowsEnabled) {
    renderer.shadowMap.enabled = shadowsEnabled;
    if (shadowsEnabled) renderer.shadowMap.needsUpdate = true;
  }
  return renderer;
}

/**
 * Build the game's post stack (bloom + sun shafts + SSAO + SandGrade + ACES) and
 * apply the default player preferences.
 *
 * Callers render through `postfx.render(dt)` instead of `renderer.render()`;
 * `postfx.update(dt)` keeps camera matrices / sun projection / grain time in sync.
 *
 * IMPORTANT: the sun-shaft pass resolves `scene.getObjectByName('sun')` on its
 * first update and caches the result, so this must be created *after*
 * `createWorld()` has added the sun (the game does it in its boot sequence, the
 * dev tools after each map build).
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.Scene} scene
 * @param {THREE.Camera} camera
 * @param {{quality?:string, viewModel?:object|null, effects?:object|null, mapStyle?:string|null}} [options]
 *        `viewModel` only in the game (the held weapon is composited inside the
 *        HDR chain); the dev tools always pass null. `effects` is the decoupled
 *        switch state. `mapStyle` selects the map's colour grade (`outpost` /
 *        `island`), so a desert and an atoll do not share one white balance.
 * @returns {PostFX}
 */
export function createGameLook(renderer, scene, camera, { quality = 'high', viewModel = null, effects = null, mapStyle = null } = {}) {
  const postfx = new PostFX(renderer, scene, camera, {
    quality: normalizeLookQuality(quality),
    viewModel,
    antialiasing: effects?.antialiasing,
  });
  postfx.setGrain(LOOK.grain);
  // The game passes its persisted switches; the dev tools omit them and keep
  // PostFX's quality-tier defaults (matching the old bundles).
  if (effects) postfx.setEffects(effects);
  // Per-map white balance: the desert outpost is warm/yellow, the atoll keeps
  // only a restrained blue cast (see GRADE_PROFILES in src/postfx.js).
  if (mapStyle) postfx.setMapStyle(mapStyle);
  return postfx;
}

/**
 * Material polish the shipping build applies after `createWorld()`: the close-up
 * sand normal tiling reads as corduroy at grazing angles, so soften it hard while
 * keeping the fine wind texture. The dev tools reuse the exact same pass — without
 * it the editor's ground highlights do not match the game's.
 *
 * @param {THREE.Scene} scene
 */
export function polishSceneForGameLook(scene) {
  if (!scene || typeof scene.traverse !== 'function') return;
  try {
    scene.traverse((object) => {
      const materials = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
      for (const material of materials) {
        if (!material?.normalMap || !material.name) continue;
        if (/^sand(Dune|Dark)?$/.test(material.name) && material.normalScale) {
          material.normalScale.setScalar(0.06);
          material.needsUpdate = true;
        }
      }
    });
  } catch (error) {
    console.warn('[look] sand material polish skipped', error);
  }
}

/** Introspection for QA probes / HUD: what the look chain currently is. */
export function describeLook(renderer) {
  return {
    toneMapping: renderer?.toneMapping ?? null,
    exposure: renderer?.toneMappingExposure ?? null,
    outputColorSpace: renderer?.outputColorSpace ?? null,
    shadowMapType: renderer?.shadowMap?.type ?? null,
    shadows: !!renderer?.shadowMap?.enabled,
    pixelRatio: renderer?.getPixelRatio ? renderer.getPixelRatio() : null,
    postfxExposure: LOOK.toneMappingExposure,
  };
}

export default LOOK;
