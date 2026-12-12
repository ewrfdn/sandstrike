/**
 * SANDSTRIKE // tropical island prop assembly.
 *
 * The island map does not use the outpost builders (`buildArchitecture` / `buildProps` /
 * dressing): instead it instantiates the 25 island assets from `layout.island.*` and a
 * handful of reused desert props for the village set-dressing. Collision is already part
 * of `ctx.data.collisionBoxes` (derived by `formats/v2.js`), so nothing here registers
 * colliders — this pass is purely geometry.
 *
 * Map editor v2: `createWorld({ skipBuilders })` lists the units the editor rebuilds one
 * instance at a time. Island model builders are keyed `island:<meta.id>`; reused desert
 * props use the shared builder ids (`crate` / `barrel` / `low-wall` / `stall` /
 * `campfire`). With no option every model builds exactly like before.
 */
import { ISLAND_MODELS } from '../../../models/world/island/index.js';
import { buildWorld as buildCrates } from '../../../models/world/crate.js';
import { buildWorld as buildBarrels } from '../../../models/world/barrel.js';
import { buildWorld as buildLowWalls } from '../../../models/world/low-wall.js';
import { buildWorld as buildStalls } from '../../../models/world/stall.js';
import { buildWorld as buildCampfire } from '../../../models/world/campfire.js';

/** Reused outpost props that read the v1 layout keys the island adapter feeds them. */
const REUSED_PROPS = [
  ['crates', buildCrates, 'crate'],
  ['barrels', buildBarrels, 'barrel'],
  ['lowWalls', buildLowWalls, 'low-wall'],
  ['stalls', buildStalls, 'stall'],
  ['campfire', buildCampfire, 'campfire'],
];

/**
 * True when the map editor asked `createWorld({ skipBuilders })` to rebuild this builder
 * unit itself. Absent / empty option -> false, i.e. the historical build order is intact.
 */
function isSkipped(ctx, unit) {
  const set = ctx?.options?.skipBuilders;
  return !!set && typeof set.has === 'function' && set.has(unit);
}

/**
 * Build every static island prop.
 * @param {object} ctx world build context (see createWorld in src/world/index.js)
 */
export function buildIslandProps(ctx) {
  const layout = ctx.data?.layout ?? {};
  const island = layout.island ?? {};

  let models = 0;
  for (const entry of ISLAND_MODELS) {
    const builder = entry?.module?.buildWorld;
    if (typeof builder !== 'function') continue;
    const modelId = entry.module.meta?.id;
    // Editable island models are addressed as `island:<meta.id>` (see EDITABLE_BUILDERS).
    if (modelId && isSkipped(ctx, `island:${modelId}`)) continue;
    try {
      builder(ctx);
      models++;
    } catch (error) {
      console.warn(`[world] island builder failed (${modelId ?? 'unknown'}):`, error);
    }
  }

  for (const [key, builder, unit] of REUSED_PROPS) {
    if (isSkipped(ctx, unit)) continue;
    const list = key === 'campfire' ? layout.hero?.campfire : layout[key];
    // `campfire` is a singleton object (`layout.hero.campfire`); the other reused props
    // are placement arrays. v2 map-editor fidelity: the authored island campfire must
    // actually be built (the editor exposes `hero.campfire` as an editable object and
    // rebuilds it per instance), so an object counts as one item here.
    const hasItems = key === 'campfire'
      ? !!list && typeof list === 'object'
      : Array.isArray(list) && list.length > 0;
    if (!hasItems) continue;
    try {
      builder(ctx);
    } catch (error) {
      console.warn(`[world] reused prop builder failed (${key}):`, error);
    }
  }

  ctx.islandPropCount = Object.values(island).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
  ctx.islandModelBuilders = models;
}

export default buildIslandProps;
