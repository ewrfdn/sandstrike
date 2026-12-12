/**
 * Bake target registry.
 *
 * A target is a plain object:
 *   id       stable folder name under assets/baked/
 *   version  bump when the generator changes (forces a rebake)
 *   params   small, JSON-serialisable; hashed into the manifest
 *   build    async (params) => [{ name, mime, bytes }]  (runs in Chrome)
 *
 * Keep the module browser-safe: `bake.mjs` imports it in Node to read the
 * params/version without executing `build()`.
 */
import { smokeTarget } from './smoke.mjs';
import { materialTargets } from './materials.mjs';

export const TARGETS = [smokeTarget, ...materialTargets];

export default TARGETS;
