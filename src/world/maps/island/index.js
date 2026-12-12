/**
 * island-01 --tropical atoll map module.
 *
 * Every step that only exists because this map is an island lives here: the
 * shore profile, the jungle scatter, the lagoon water, the haze banks. The
 * world facade (`src/world/index.js`) owns the shared pipeline (textures,
 * materials, sky, lights, batching, placements) and calls `buildIslandMap`
 * once the environment is ready.
 */

import { ensureBatches } from '../../shared/batches.js';
import { buildSiteDressing, buildLanterns, buildPracticalLights } from '../../shared/dressing.js';
import { buildSmoke } from '../../shared/ambience.js';
import { buildIslandTerrain } from './island-terrain.js';
import { buildIslandProps } from './island-props.js';
import { buildIslandScatter } from './island-scatter.js';
import { buildIslandWater } from './island-water.js';
import { buildIslandAmbience } from './island-ambience.js';

/**
 * @param {object} ctx world build context (see createWorld)
 * @param {{report: Function, nextFrame: Function}} host progress hooks
 */
export async function buildIslandMap(ctx, { report, nextFrame }) {
  report(0.6, 'SHAPING THE ATOLL');
  buildIslandTerrain(ctx);
  await nextFrame();

  report(0.69, 'RAISING THE VILLAGE & RUINS');
  ensureBatches(ctx);
  buildIslandProps(ctx);
  buildIslandScatter(ctx);
  await nextFrame();

  report(0.8, 'FILLING THE LAGOON');
  buildIslandWater(ctx);
  buildIslandAmbience(ctx);
  await nextFrame();

  report(0.87, 'LIGHTING THE CAMPFIRES');
  buildSiteDressing(ctx);
  buildLanterns(ctx);
  buildPracticalLights(ctx);
  buildSmoke(ctx);
  await nextFrame();
}
