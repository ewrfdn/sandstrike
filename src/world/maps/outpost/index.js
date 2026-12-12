/**
 * outpost-07 / test-range --desert outpost map module.
 *
 * The two desert maps share one builder chain and differ only by map data
 * (`data/index.js` resolves the JSON): dunes, the walled compound, the bazaar
 * dressing and the dust field. The world facade calls `buildOutpostMap` after
 * the shared environment is ready.
 */

import { buildGroundAndTerrain } from './terrain.js';
import { buildArchitecture } from './architecture.js';
import { buildProps } from './props.js';
import { buildSiteDressing, buildCloths, buildDecalsAndPosters, buildLanterns, buildPracticalLights } from '../../shared/dressing.js';
import { buildDust, buildSmoke } from '../../shared/ambience.js';
import { applyOutpostLook } from './look.js';

/**
 * @param {object} ctx world build context (see createWorld)
 * @param {{report: Function, nextFrame: Function}} host progress hooks
 */
export async function buildOutpostMap(ctx, { report, nextFrame }) {
  applyOutpostLook(ctx);
  report(0.6, 'SCULPTING DUNES');
  buildGroundAndTerrain(ctx);
  await nextFrame();

  report(0.68, 'RAISING WALLS & GATES');
  buildArchitecture(ctx);
  await nextFrame();

  report(0.77, 'DRESSING THE OUTPOST');
  buildProps(ctx);
  buildSiteDressing(ctx);
  await nextFrame();

  report(0.85, 'HANGING CLOTH & STENCILS');
  buildCloths(ctx);
  buildDecalsAndPosters(ctx);
  buildLanterns(ctx);
  buildPracticalLights(ctx);
  buildDust(ctx);
  buildSmoke(ctx);
  await nextFrame();
}
