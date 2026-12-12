/**
 * SANDSTRIKE // 沙暴协议 — src/effects.js
 *
 * Pooled, allocation-light combat VFX entry point.
 *
 * The implementation is modularised under `src/effects/`:
 *   - `src/effects/shared.js`                — constants, quality tiers, scratch math, color helpers
 *   - `src/effects/textures.js`              — procedural Canvas2D sprite & decal textures
 *   - `src/effects/pools/billboard-pool.js`  — instanced HDR billboard particles
 *   - `src/effects/pools/tracer-pool.js`     — view-aligned HDR bullet tracers
 *   - `src/effects/pools/decal-pool.js`      — bullet decals + surface-clipped blast scorches
 *   - `src/effects/pools/chunk-pool.js`      — tumbling debris chunks & brass casings
 *   - `src/effects/pools/ring-beam-pool.js`  — shockwave rings & teleport energy beams
 *   - `src/effects/pools/nuclear-pool.js`    — 3D nuclear shockwave + mushroom cloud rig
 *   - `src/effects/base-weapon-effect.js`    — reusable BaseWeaponEffect class for weapon composition
 *   - `src/effects/index.js`                 — `Effects` coordinator class
 *
 * Re-exported here so existing imports of `src/effects.js` stay 100% compatible.
 */
export { Effects, BaseWeaponEffect } from './effects/index.js';
