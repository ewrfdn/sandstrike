/**
 * SANDSTRIKE // world lighting adapter.
 *
 * The rig itself (sun / hemisphere / ambient / bounce, fog, background, shadow
 * configuration) is an engine capability now: see `src/core/render/lighting.js`.
 * This file only resolves the map's `environment` block and the quality tier's
 * shadow budget, then publishes the result on the build context.
 */
import { QUALITY_SETTINGS } from './quality.js';
import { createLighting } from '../../core/render/lighting.js';

export function buildLights(ctx) {
  const q = QUALITY_SETTINGS[ctx.quality] ?? QUALITY_SETTINGS.high;
  const rig = createLighting({
    scene: ctx.scene,
    environment: ctx.data?.environment,
    shadowMap: q.shadowMap,
  });
  ctx.sun = rig.sun;
  ctx.hemi = rig.hemi;
  ctx.ambient = rig.ambient;
  ctx.bounce = rig.bounce;
  ctx.lights = rig.lights;
  ctx.lighting = rig;
  ctx.shadowSystem = rig.shadow;
  return rig.sun;
}

export default buildLights;
