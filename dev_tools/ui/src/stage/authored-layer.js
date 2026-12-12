/**
 * SANDSTRIKE // DEV MAP EDITOR — authored-object layer (v2, spec MAP_EDITOR_V2_SPEC §6.1).
 *
 * The map editor can edit the *original* objects of a map (crate stacks, barrels, palms,
 * buildings, island huts / trees / rocks, ...) through an `edits.json` override layer
 * instead of rewriting the authoring JSON. The runtime applies that layer on load
 * (`src/world/data/editable.js` -> `applyLayoutEdits()`), while the editor keeps the
 * pristine layout and rebuilds one live THREE.Group per editable object so it can be
 * selected / moved / rotated / scaled / removed / duplicated in place.
 *
 * This module owns the "one original instance -> one isolated group" recipe:
 *
 *   1. `listAuthoredRecords(worldCtx, edits)` enumerates `listEditableObjects(ctx.data)`
 *      (pristine layout) and overlays the server edits / extras into editable records:
 *        { id, categoryId, category, index, label, entry, base, current, supports,
 *          removed, extra, from, group }
 *   2. `buildAuthoredGroup(worldCtx, record, options)` builds ONE isolated copy of that
 *      instance with the map's real builder (`buildWorld(ctx)`), exactly like
 *      `src/world/shared/placements.js` builds one placement. The build context is fresh
 *      (StaticBatcher + request buckets) but shares the world's renderer / textures /
 *      materials / quality, so no GPU resource is duplicated. The built geometry keeps
 *      the object's base transform (what the layout says); the returned wrapper Group
 *      carries `current ∘ base⁻¹`, so the editor can move the object without rebuilding
 *      it and the original geometry is still byte-for-byte the runtime one.
 *   3. `applyAuthoredTransform()` keeps the wrapper in sync, `disposeAuthoredGroup()`
 *      frees everything (revert / dispose).
 *
 * v2.1 (MAP_EDITOR_V2_1_SPEC §1): records carry an optional visual height lift —
 * `base.y` is always 0 (the original ground placement) while `current.y` comes from the
 * edits overlay (`y`, -20..200 m) and is applied to the wrapper group; the serialiser
 * writes `y` back only for categories whose `supports.height` allows it (hero objects
 * stay move-only). The lift is purely visual in the game: runtime collision / spawns
 * remain at the original ground XZ.
 *
 * Single-instance data clone rules (§6.1): every editable dataPath is emptied, hero
 * singletons fall back to a zero baseline, all v2 `layout.island.*` keys are cleared and
 * `ctx.data.dressing` request lists are emptied (so a per-instance `buildCloths()` never
 * re-adds map-level banners / flagpole cloth); then only the target entry is written into
 * its own dataPath. Builders run with `ctx.stage === false` so the map (not the showroom)
 * LOD is used and the editor scene matches the game.
 *
 * Two v1 builders append unconditional site decoration that is not part of any editable
 * category: `barrel` adds four pre-placed drums on the outpost map and `sacks` adds four
 * market piles. Their instance lists interleave with the editable array, so the affected
 * categories carry a small trim rule (`AUTHORED_TRIM_RULES`): the decoration-only build
 * gives the count and the per-instance build drops those entries, while
 * `buildAuthoredDecoration()` builds the decoration once as a static (non-selectable)
 * group so the editor scene still matches the game.
 *
 * Every category in `EDITABLE_CATEGORIES` has a builder here (see `AUTHORED_BUILDERS`);
 * an unknown category only warns and resolves to `null` — it never throws the boot.
 */
import * as THREE from 'three';
import {
  EDITABLE_BUILDERS,
  editableCategoriesForFormat,
  getEditableCategory,
  listEditableObjects,
} from '../../../../src/world/data/editable.js';
import { StaticBatcher } from '../../../../src/world/shared/batcher.js';
import { ensureBatches } from '../../../../src/world/shared/batches.js';
import {
  buildCloths,
  buildDecalsAndPosters,
  buildLanterns,
  buildPracticalLights,
} from '../../../../src/world/shared/dressing.js';
import * as crateModule from '../../../../src/models/world/crate.js';
import * as barrelModule from '../../../../src/models/world/barrel.js';
import * as sandbagModule from '../../../../src/models/world/sandbag.js';
import * as palmModule from '../../../../src/models/world/palm.js';
import * as tiresModule from '../../../../src/models/world/tires.js';
import * as sacksModule from '../../../../src/models/world/sacks.js';
import * as lampPostModule from '../../../../src/models/world/lamp-post.js';
import * as flagpoleModule from '../../../../src/models/world/flagpole.js';
import * as aLongShadeModule from '../../../../src/models/world/a-long-shade.js';
import * as wellModule from '../../../../src/models/world/well.js';
import * as truckModule from '../../../../src/models/world/truck.js';
import * as stallModule from '../../../../src/models/world/stall.js';
import * as windmillModule from '../../../../src/models/world/windmill.js';
import * as radarModule from '../../../../src/models/world/radar.js';
import * as campfireModule from '../../../../src/models/world/campfire.js';
import * as aPlatformModule from '../../../../src/models/world/a-platform.js';
import * as bWreckModule from '../../../../src/models/world/b-wreck.js';
import * as bazaarShopModule from '../../../../src/models/world/bazaar-shop.js';
import * as warehouseModule from '../../../../src/models/world/warehouse.js';
import * as lowWallModule from '../../../../src/models/world/low-wall.js';
import * as siteArchModule from '../../../../src/models/world/site-arch.js';
import { ISLAND_MODELS } from '../../../../src/models/world/island/index.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const AUTHORED_ID_USERDATA = 'mapEditorAuthoredId';
const DECORATION_USERDATA = 'mapEditorAuthoredDecoration';
const MATERIALS_USERDATA = 'mapEditorAuthoredMaterials';
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const POSITION_LIMIT = 500;
const SCALE_MIN = 0.05;
const SCALE_MAX = 10;
/** Authored-object lift (v2.1): relative to the original ground placement, metres. */
const HEIGHT_MIN = -20;
const HEIGHT_MAX = 200;
const ROUND_POSITION = 3;
const ROUND_YAW = 4;
const ROUND_SCALE = 3;
const TRANSFORM_EPSILON = 1e-6;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const messageOf = (error) => String((error && error.message) || error || 'unknown error');

// ---------------------------------------------------------------------------
// Builder table: category.builder -> game model module (the module owns `buildWorld`)
// ---------------------------------------------------------------------------
/** Legacy outpost / architecture model modules (their `meta.id` === the builder unit). */
const DIRECT_MODULES = Object.freeze([
  crateModule,
  barrelModule,
  sandbagModule,
  palmModule,
  tiresModule,
  sacksModule,
  lampPostModule,
  flagpoleModule,
  aLongShadeModule,
  wellModule,
  truckModule,
  stallModule,
  windmillModule,
  radarModule,
  campfireModule,
  aPlatformModule,
  bWreckModule,
  bazaarShopModule,
  warehouseModule,
  lowWallModule,
  siteArchModule,
]);

/** builder unit id / island model id -> module. */
const BUILDER_MODULES = new Map();
for (const module of DIRECT_MODULES) {
  const id = module?.meta?.id;
  if (typeof id === 'string' && id) BUILDER_MODULES.set(id, module);
}
for (const entry of ISLAND_MODELS) {
  const module = entry?.module;
  const id = module?.meta?.id;
  if (typeof id === 'string' && id) BUILDER_MODULES.set(id, module);
}

/**
 * Fallback resolver table (category id -> builder unit) for stale / hand-written
 * registries: the category id is stable API, so it is the safest second key.
 */
const CATEGORY_FALLBACK_BUILDERS = new Map([
  ['props.crates', 'crate'],
  ['props.looseCrates', 'crate'],
  ['props.barrels', 'barrel'],
  ['props.palms', 'palm'],
  ['props.sandbagRuns', 'sandbag'],
  ['props.lampPosts', 'lamp-post'],
  ['props.tireStacks', 'tires'],
  ['props.sackPiles', 'sacks'],
  ['architecture.buildings', 'bazaar-shop'],
  ['architecture.blocks', 'warehouse'],
  ['architecture.lowWalls', 'low-wall'],
  ['architecture.siteArches', 'site-arch'],
  ['architecture.stalls', 'stall'],
  ['hero.well', 'well'],
  ['hero.truck', 'truck'],
  ['hero.campfire', 'campfire'],
  ['hero.windmill', 'windmill'],
  ['hero.radar', 'radar'],
  ['hero.aLongShade', 'a-long-shade'],
  ['hero.aPlatform', 'a-platform'],
  ['hero.bWreck', 'b-wreck'],
  ['hero.flagpoles', 'flagpole'],
  ['island.flora.jungleTrees', 'jungle-tree'],
  ['island.flora.coconutPalms', 'coconut-palm'],
  ['island.flora.bananaPlants', 'banana-plant'],
  ['island.flora.bambooClumps', 'bamboo-clump'],
  ['island.flora.fallenLogs', 'fallen-log'],
  ['island.village.huts', 'thatch-hut'],
  ['island.village.hutRuins', 'hut-ruin'],
  ['island.village.fences', 'bamboo-fence'],
  ['island.village.dryingRacks', 'drying-rack'],
  ['island.village.walkways', 'village-walkway'],
  ['island.village.totems', 'spirit-totem'],
  ['island.ruins.ruinWalls', 'ruin-wall'],
  ['island.ruins.ruinArches', 'ruin-arch'],
  ['island.ruins.ruinTowers', 'ruin-tower'],
  ['island.ruins.ruinIdols', 'ruin-idol'],
  ['island.ruins.ruinColumns', 'ruin-column'],
  ['island.shore.shoreRocks', 'shore-rocks'],
  ['island.shore.jetties', 'jetty'],
  ['island.shore.canoes', 'dugout-canoe'],
  ['island.shore.driftwood', 'driftwood'],
  ['island.shore.wrecks', 'wreck-boat'],
  ['reuse.crates', 'crate'],
  ['reuse.barrels', 'barrel'],
  ['reuse.lowWalls', 'low-wall'],
  ['reuse.stalls', 'stall'],
]);

/** `dataPath` last key -> builder unit (third fallback, offline registries only). */
const DATA_PATH_FALLBACK_BUILDERS = new Map([
  ['crates', 'crate'],
  ['looseCrates', 'crate'],
  ['barrels', 'barrel'],
  ['palms', 'palm'],
  ['sandbagRuns', 'sandbag'],
  ['lampPosts', 'lamp-post'],
  ['tireStacks', 'tires'],
  ['sackPiles', 'sacks'],
  ['buildings', 'bazaar-shop'],
  ['blocks', 'warehouse'],
  ['lowWalls', 'low-wall'],
  ['siteArches', 'site-arch'],
  ['stalls', 'stall'],
  ['well', 'well'],
  ['truck', 'truck'],
  ['campfire', 'campfire'],
  ['windmill', 'windmill'],
  ['radar', 'radar'],
  ['aLongShade', 'a-long-shade'],
  ['aPlatform', 'a-platform'],
  ['bWreck', 'b-wreck'],
  ['flagpoles', 'flagpole'],
  ['jungleTrees', 'jungle-tree'],
  ['coconutPalms', 'coconut-palm'],
  ['bananaPlants', 'banana-plant'],
  ['bambooClumps', 'bamboo-clump'],
  ['fallenLogs', 'fallen-log'],
  ['huts', 'thatch-hut'],
  ['hutRuins', 'hut-ruin'],
  ['fences', 'bamboo-fence'],
  ['dryingRacks', 'drying-rack'],
  ['walkways', 'village-walkway'],
  ['totems', 'spirit-totem'],
  ['ruinWalls', 'ruin-wall'],
  ['ruinArches', 'ruin-arch'],
  ['ruinTowers', 'ruin-tower'],
  ['ruinIdols', 'ruin-idol'],
  ['ruinColumns', 'ruin-column'],
  ['shoreRocks', 'shore-rocks'],
  ['jetties', 'jetty'],
  ['canoes', 'dugout-canoe'],
  ['driftwood', 'driftwood'],
  ['wrecks', 'wreck-boat'],
]);

/**
 * Categories whose builder appends unconditional decoration instances that are NOT part
 * of the editable layout array (v1 only; `buildWorld` interleaves them with the data).
 * The instance build keeps only the target entry; the decoration is rebuilt once as a
 * static group (`buildAuthoredDecoration`).
 */
export const AUTHORED_TRIM_RULES = Object.freeze({
  /** `barrel.js` pushes four site drums AFTER the layout drums. */
  'props.barrels': Object.freeze({ meshName: 'barrels', mode: 'suffix' }),
  /** `sacks.js` pushes four market piles BEFORE the layout `sackPiles`. */
  'props.sackPiles': Object.freeze({ meshName: 'sacks', mode: 'prefix' }),
});

/** Human-readable builder coverage table (reporting / diagnostics). */
export const AUTHORED_BUILDERS = (() => {
  const table = {};
  for (const format of ['v1', 'v2']) {
    for (const category of editableCategoriesForFormat(format)) {
      const resolved = resolveAuthoredBuilder(category);
      table[category.id] = {
        format,
        builder: category.builder,
        module: resolved ? resolved.meta.id : null,
        trim: AUTHORED_TRIM_RULES[category.id] ? AUTHORED_TRIM_RULES[category.id].mode : null,
      };
    }
  }
  return Object.freeze(table);
})();

/**
 * Resolve the game module that owns one category's `buildWorld(ctx)`.
 * @param {object|null} category `EDITABLE_CATEGORIES` row
 * @returns {object|null} model module namespace
 */
export function resolveAuthoredBuilder(category) {
  if (!category || typeof category !== 'object') return null;
  const builder = typeof category.builder === 'string' ? category.builder : '';
  if (builder) {
    if (BUILDER_MODULES.has(builder)) return BUILDER_MODULES.get(builder);
    if (builder.startsWith('island:')) {
      const islandId = builder.slice('island:'.length);
      if (BUILDER_MODULES.has(islandId)) return BUILDER_MODULES.get(islandId);
    }
  }
  const byCategory = CATEGORY_FALLBACK_BUILDERS.get(category.id);
  if (byCategory && BUILDER_MODULES.has(byCategory)) return BUILDER_MODULES.get(byCategory);
  const path = Array.isArray(category.dataPath) ? category.dataPath : [];
  const last = path[path.length - 1];
  const byPath = last ? DATA_PATH_FALLBACK_BUILDERS.get(last) : null;
  if (byPath && BUILDER_MODULES.has(byPath)) return BUILDER_MODULES.get(byPath);
  return null;
}

/** Every builder unit id the editor supports (== `EDITABLE_BUILDERS` from the data layer). */
export function listAuthoredBuilders() {
  return new Set(EDITABLE_BUILDERS);
}

// ---------------------------------------------------------------------------
// Data clone / narrowing
// ---------------------------------------------------------------------------
function clonePlain(value) {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch (error) {
      /* map data is pure JSON — fall through to the JSON copy */
    }
  }
  return JSON.parse(JSON.stringify(value));
}

function cloneEntry(entry) {
  if (Array.isArray(entry)) return entry.slice();
  if (entry && typeof entry === 'object') return clonePlain(entry);
  return entry;
}

/** Zero-value baseline for the v1/v2 hero singletons (never read for the target key). */
const ZERO_HERO = Object.freeze({
  well: { r: 2.1 },
  truck: { yaw: 0 },
  campfire: {},
  flagpoles: [],
  windmill: {},
  watchtower: { w: 0, d: 0, h: 0 },
  radar: {},
  monument: {},
  aLongShade: { zs: [] },
  aPlatform: { w: 0, d: 0, h: 0 },
  bWreck: {},
  cartPlaza: { w: 0, d: 0 },
  aLongCart: { w: 0, d: 0 },
});

/** Format key for a normalised map data object ('v1' | 'v2'). */
export function formatOfData(data) {
  const format = typeof data?.format === 'string' ? data.format : '';
  if (format.endsWith('@2') || format === 'v2') return 'v2';
  if (format.endsWith('@1') || format === 'v1') return 'v1';
  return data?.style === 'island' ? 'v2' : 'v1';
}

/** Resolve a `['island','huts']`-style dataPath to its parent object. */
function resolveParentPath(layout, dataPath) {
  let cursor = layout;
  for (let i = 0; i < dataPath.length - 1; i++) {
    const key = dataPath[i];
    if (!cursor || typeof cursor !== 'object') return null;
    if (!cursor[key] || typeof cursor[key] !== 'object') cursor[key] = {};
    cursor = cursor[key];
  }
  return { parent: cursor, key: dataPath[dataPath.length - 1] };
}

/** Empty one category slot in the narrowed layout clone. */
function clearCategorySlot(layout, category) {
  const path = Array.isArray(category?.dataPath) ? category.dataPath : [];
  if (!path.length) return;
  const resolved = resolveParentPath(layout, path);
  if (!resolved) return;
  const { parent, key } = resolved;
  if (path[0] === 'hero' && path.length === 2) {
    if (key === 'flagpoles') {
      parent[key] = [];
      return;
    }
    const baseline = ZERO_HERO[key];
    parent[key] = baseline ? { x: 0, z: 0, ...cloneEntry(baseline) } : { x: 0, z: 0 };
    return;
  }
  parent[key] = [];
}

/** Write the one target entry into the narrowed layout clone. */
function placeCategoryEntry(layout, category, entry) {
  const path = Array.isArray(category?.dataPath) ? category.dataPath : [];
  if (!path.length || entry === undefined || entry === null) return;
  const resolved = resolveParentPath(layout, path);
  if (!resolved) return;
  const { parent, key } = resolved;
  const value = cloneEntry(entry);
  if (path[0] === 'hero' && path.length === 2) {
    parent[key] = key === 'flagpoles' ? [value] : value;
    return;
  }
  parent[key] = [value];
}

/**
 * Build the narrowed single-instance `ctx.data` clone for one authored record.
 *
 * Rules (§6.1): every editable category dataPath is emptied (hero singletons become a
 * zero baseline), all v2 `layout.island.*` keys become `[]`, the map-level dressing
 * request lists are emptied and only `entry` is written back into its own category slot.
 *
 * @param {object} worldCtx live world build context (`world.debug.ctx`)
 * @param {object} category `EDITABLE_CATEGORIES` row
 * @param {object|number[]|null} entry layout entry to build (null => decoration-only)
 * @returns {object} plain clone of the map data
 */
export function buildAuthoredData(worldCtx, category, entry = null) {
  const source = worldCtx && worldCtx.data ? worldCtx.data : {};
  const data = clonePlain(source);
  const layout = data.layout && typeof data.layout === 'object' ? data.layout : {};
  data.layout = layout;

  // 1) Empty every editable slot (of the map's own format).
  const format = formatOfData(data);
  for (const other of editableCategoriesForFormat(format)) clearCategorySlot(layout, other);

  // 2) v2: clear every island key (including non-editable understory lists) so a single
  //    island model builder can never emit its neighbours.
  if (layout.island && typeof layout.island === 'object') {
    for (const key of Object.keys(layout.island)) layout.island[key] = [];
  }

  // 3) Map-level dressing requests are site-wide decoration, not per-instance geometry.
  if (data.dressing && typeof data.dressing === 'object') {
    data.dressing.decals = [];
    data.dressing.posters = [];
    data.dressing.banners = [];
    data.dressing.smoke = [];
    data.dressing.site = { lanterns: [], lights: [], decals: [] };
  }

  // 4) Only this record's entry survives.
  if (entry !== null && category) placeCategoryEntry(layout, category, entry);
  return data;
}

// ---------------------------------------------------------------------------
// Isolated build context (same shape as src/world/shared/placements.js `makePlacementCtx`)
// ---------------------------------------------------------------------------
function emptyRequests() {
  return {
    banners: [],
    awnings: [],
    sails: [],
    flags: [],
    decals: [],
    posters: [],
    lanterns: [],
    lights: [],
    smoke: [],
  };
}

/**
 * Fresh isolated build context for ONE authored object: shares the world's renderer /
 * textures / materials / quality (no GPU resource duplication) while batches, request
 * buckets and the scene group are per-instance. `stage` stays `false` so the builders use
 * the map LOD (visual parity with the shipping world) instead of the showroom models.
 *
 * `isolated` / `isolatedIndex` tell builders that this context is a ONE-STATIC-INSTANCE
 * build that lives outside `world.update()`: builders with a per-frame manager (e.g.
 * `jungle-tree`'s P2 `JungleTreeLod`) must build plain static geometry instead, and can
 * use the original layout index to keep the map's `index % variants` split. Without it a
 * builder that defers its instances to a per-frame update emits an empty group, which the
 * editor then cannot box-pick ("no collision box -> cannot select").
 *
 * @param {object} worldCtx live world build context
 * @param {object} data narrowed single-instance map data
 * @param {{isolatedIndex?:number}} [options]
 */
function makeAuthoredCtx(worldCtx, data, options = {}) {
  const group = new THREE.Group();
  const ctx = {
    scene: group,
    renderer: worldCtx.renderer,
    quality: worldCtx.quality,
    data,
    tex: worldCtx.tex,
    materials: worldCtx.materials,
    textures: [],
    objects: [],
    disposables: [],
    materialsCustom: [],
    collideMeshes: [],
    lights: [],
    flickers: [],
    cloths: [],
    animated: [],
    req: emptyRequests(),
    batcher: new StaticBatcher(),
    sky: null,
    skyMaterial: null,
    sun: null,
    hemi: null,
    glowPoints: null,
    dust: null,
    smoke: null,
    pmremTarget: null,
    worldObjects: [],
    disposed: false,
    stage: false,
    isolated: true,
    isolatedIndex: Number.isFinite(options.isolatedIndex) ? Number(options.isolatedIndex) : 0,
  };
  ensureBatches(ctx);
  return { ctx, group };
}

/** Materialise the cloth / decal / poster / lantern / practical requests of one build. */
function materialize(ctx) {
  try {
    buildCloths(ctx);
  } catch (error) {
    console.warn('[authored-layer] buildCloths failed for an authored instance', error);
  }
  try {
    buildDecalsAndPosters(ctx);
  } catch (error) {
    console.warn('[authored-layer] buildDecalsAndPosters failed for an authored instance', error);
  }
  try {
    buildLanterns(ctx);
  } catch (error) {
    console.warn('[authored-layer] buildLanterns failed for an authored instance', error);
  }
  try {
    buildPracticalLights(ctx);
  } catch (error) {
    console.warn('[authored-layer] buildPracticalLights failed for an authored instance', error);
  }
}

/**
 * Remember the materials this instance created itself (lantern glow shader, ...) so the
 * disposal helper can free them without touching the world's shared materials.
 */
function rememberOwnedMaterials(root, worldMaterials) {
  const shared = new Set(Object.values(worldMaterials || {}));
  const owned = new Set();
  root.traverse((obj) => {
    if (!obj.material) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      if (material && !shared.has(material)) owned.add(material);
    }
  });
  root.userData = root.userData || {};
  root.userData[MATERIALS_USERDATA] = Array.from(owned);
}

// ---------------------------------------------------------------------------
// Unconditional-decoration trimming (barrel / sacks site props, v1 only)
// ---------------------------------------------------------------------------
/**
 * Rebuild one InstancedMesh keeping only a contiguous slice of its instances.
 * The instance/decoration split is contiguous (prefix or suffix) in the affected
 * builders, so dropping a slice restores "only the data entry" geometry.
 */
function sliceInstancedMesh(mesh, start, count) {
  const total = mesh.count;
  const keep = Math.max(0, Math.min(count, total - start));
  if (keep <= 0) return null;
  const copy = new THREE.InstancedMesh(mesh.geometry, mesh.material, keep);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  for (let i = 0; i < keep; i++) {
    mesh.getMatrixAt(start + i, matrix);
    copy.setMatrixAt(i, matrix);
    if (mesh.instanceColor) {
      mesh.getColorAt(start + i, color);
      copy.setColorAt(i, color);
    }
  }
  copy.instanceMatrix.needsUpdate = true;
  if (copy.instanceColor) copy.instanceColor.needsUpdate = true;
  copy.name = mesh.name;
  copy.castShadow = mesh.castShadow;
  copy.receiveShadow = mesh.receiveShadow;
  copy.matrixAutoUpdate = false;
  copy.updateMatrix();
  copy.userData = { ...(mesh.userData || {}) };
  return copy;
}

/**
 * Drop the unconditional decoration instances from a freshly built instance group.
 * @param {THREE.Group} root instance group
 * @param {{meshName:string, mode:'prefix'|'suffix'}} rule trim rule
 * @param {number} count number of decoration instances to drop
 * @returns {boolean} true when something was trimmed
 */
function trimDecorationInstances(root, rule, count) {
  if (!root || !rule || !(count > 0)) return false;
  const victims = [];
  root.traverse((obj) => {
    if (obj.isInstancedMesh && obj.name === rule.meshName) victims.push(obj);
  });
  let trimmed = false;
  for (const mesh of victims) {
    // prefix: decoration occupies [0,count) -> keep the tail; suffix: keep the head.
    const start = rule.mode === 'prefix' ? count : 0;
    const keep = mesh.count - count;
    const copy = sliceInstancedMesh(mesh, start, keep);
    const parent = mesh.parent;
    if (!parent) continue;
    if (copy) parent.add(copy);
    parent.remove(mesh);
    try {
      mesh.dispose();
    } catch (error) {
      /* instance buffers already released */
    }
    trimmed = true;
  }
  return trimmed;
}

/** Count the instances of the rule's mesh inside a decoration group. */
function countRuleInstances(root, rule) {
  if (!root || !rule) return 0;
  let count = 0;
  root.traverse((obj) => {
    if (obj.isInstancedMesh && obj.name === rule.meshName) count += obj.count;
  });
  return count;
}

// ---------------------------------------------------------------------------
// Group transform helpers
// ---------------------------------------------------------------------------
/** Set `object` to the inverse of the record's base transform (so the wrapper can move it). */
export function applyBaseInverseTransform(object, base) {
  if (!object) return;
  const scale = finite(base?.s, 1) || 1;
  const inverseScale = 1 / scale;
  const inverseYaw = -finite(base?.ry, 0);
  object.position.set(-finite(base?.x, 0), -finite(base?.y, 0), -finite(base?.z, 0));
  object.position.applyAxisAngle(Y_AXIS, inverseYaw).multiplyScalar(inverseScale);
  object.rotation.set(0, inverseYaw, 0);
  object.scale.setScalar(inverseScale);
  object.updateMatrix();
}

/** Apply the record's live transform to its wrapper group (+ hidden when removed). */
export function applyAuthoredTransform(group, record) {
  if (!group || !record) return;
  const current = record.current || record.base || { x: 0, y: 0, z: 0, ry: 0, s: 1 };
  group.position.set(finite(current.x, 0), finite(current.y, 0), finite(current.z, 0));
  group.rotation.set(0, finite(current.ry, 0), 0);
  group.scale.setScalar(finite(current.s, 1) || 1);
  group.visible = !record.removed;
  group.updateMatrixWorld(true);
}

/** True when two editable transforms are effectively identical. */
export function sameAuthoredTransform(a, b) {
  if (!a || !b) return false;
  return (
    Math.abs(finite(a.x, 0) - finite(b.x, 0)) <= TRANSFORM_EPSILON &&
    Math.abs(finite(a.y, 0) - finite(b.y, 0)) <= TRANSFORM_EPSILON &&
    Math.abs(finite(a.z, 0) - finite(b.z, 0)) <= TRANSFORM_EPSILON &&
    Math.abs(finite(a.ry, 0) - finite(b.ry, 0)) <= TRANSFORM_EPSILON &&
    Math.abs(finite(a.s, 1) - finite(b.s, 1)) <= TRANSFORM_EPSILON
  );
}

// ---------------------------------------------------------------------------
// Public: group lifecycle
// ---------------------------------------------------------------------------
/**
 * Dispose one authored wrapper group built by `buildAuthoredGroup()`: free its
 * geometries / instanced buffers / instance-owned materials and detach it. Safe twice.
 */
export function disposeAuthoredGroup(group) {
  if (!group) return;
  const geometries = new Set();
  const instanced = [];
  group.traverse((obj) => {
    if (obj.isInstancedMesh) instanced.push(obj);
    if (obj.geometry) geometries.add(obj.geometry);
  });
  for (const mesh of instanced) {
    try {
      mesh.dispose();
    } catch (error) {
      /* already disposed */
    }
  }
  for (const geometry of geometries) {
    try {
      geometry.dispose();
    } catch (error) {
      /* already disposed */
    }
  }
  const owned = Array.isArray(group.userData && group.userData[MATERIALS_USERDATA])
    ? group.userData[MATERIALS_USERDATA]
    : [];
  for (const material of owned) {
    try {
      material.dispose();
    } catch (error) {
      /* already disposed */
    }
  }
  if (group.userData) group.userData[MATERIALS_USERDATA] = null;
  if (group.parent) group.parent.remove(group);
}

/**
 * Build the isolated THREE.Group for one authored record.
 *
 * The built geometry keeps the record's ORIGINAL (base) transform — what the layout /
 * authoring JSON says. A wrapper Group carries `current ∘ base⁻¹` (delta transform), so
 * moving / rotating / scaling the record never rebuilds the model. The wrapper is tagged
 * with `userData.mapEditorAuthoredId` for picking.
 *
 * @param {object} worldCtx live world build context
 * @param {object} record record from `listAuthoredRecords()` (or an extra record)
 * @param {{trim?: {meshName:string, mode:'prefix'|'suffix', count:number}|null,
 *   category?: object|null}} [options]
 * @returns {THREE.Group|null}
 */
export function buildAuthoredGroup(worldCtx, record, options = {}) {
  if (!worldCtx || !record) return null;
  const category = options.category || record.category || null;
  const module = resolveAuthoredBuilder(category);
  if (!module) {
    console.warn(`[authored-layer] no builder for category "${record.categoryId}" — instance skipped`);
    return null;
  }
  if (typeof module.buildWorld !== 'function') {
    console.warn(`[authored-layer] module for "${record.categoryId}" has no buildWorld() — instance skipped`);
    return null;
  }

  let data = null;
  try {
    data = buildAuthoredData(worldCtx, category, record.entry);
  } catch (error) {
    console.warn(`[authored-layer] data clone failed for "${record.id}"`, error);
    return null;
  }
  const made = makeAuthoredCtx(worldCtx, data, { isolatedIndex: record.index });
  const { ctx, group: built } = made;

  try {
    module.buildWorld(ctx);
  } catch (error) {
    console.warn(`[authored-layer] builder failed for "${record.id}" (${record.categoryId})`, error);
    try {
      disposeAuthoredGroup(built);
    } catch (disposeError) {
      /* best effort */
    }
    return null;
  }
  materialize(ctx);
  try {
    ctx.batcher.flush(built, worldCtx.materials, []);
  } catch (error) {
    console.warn(`[authored-layer] batcher flush failed for "${record.id}"`, error);
  }

  // v1 barrel / sacks: drop the unconditional site decoration from this instance.
  if (options.trim && options.trim.count > 0) {
    trimDecorationInstances(built, options.trim, options.trim.count);
  }

  built.name = `authored-instance:${record.id}`;
  const wrapper = new THREE.Group();
  wrapper.name = `authored:${record.id}`;
  wrapper.userData = wrapper.userData || {};
  wrapper.userData[AUTHORED_ID_USERDATA] = record.id;
  wrapper.add(built);
  applyBaseInverseTransform(built, record.base);
  applyAuthoredTransform(wrapper, record);
  rememberOwnedMaterials(wrapper, worldCtx.materials);
  return wrapper;
}

/**
 * Build the static (non-selectable) decoration group of a category whose builder appends
 * unconditional site props (`AUTHORED_TRIM_RULES`). This restores the extra drums / sacks
 * that the normal world build produces but no editable data array owns.
 *
 * @param {object} worldCtx live world build context
 * @param {object} category `EDITABLE_CATEGORIES` row
 * @param {{meshName:string, mode:'prefix'|'suffix'}} rule trim rule
 * @returns {{group: THREE.Group, count: number}|null}
 */
export function buildAuthoredDecoration(worldCtx, category, rule) {
  if (!worldCtx || !category || !rule) return null;
  const module = resolveAuthoredBuilder(category);
  if (!module || typeof module.buildWorld !== 'function') return null;
  let data = null;
  try {
    data = buildAuthoredData(worldCtx, category, null);
  } catch (error) {
    console.warn('[authored-layer] decoration data clone failed', error);
    return null;
  }
  const { ctx, group } = makeAuthoredCtx(worldCtx, data);
  try {
    module.buildWorld(ctx);
  } catch (error) {
    console.warn(`[authored-layer] decoration build failed for "${category.id}"`, error);
    disposeAuthoredGroup(group);
    return null;
  }
  const count = countRuleInstances(group, rule);
  if (!(count > 0)) {
    disposeAuthoredGroup(group);
    return null;
  }
  materialize(ctx);
  try {
    ctx.batcher.flush(group, worldCtx.materials, []);
  } catch (error) {
    console.warn(`[authored-layer] decoration flush failed for "${category.id}"`, error);
  }
  const wrapper = new THREE.Group();
  wrapper.name = `authored-decoration:${category.id}`;
  wrapper.userData = wrapper.userData || {};
  wrapper.userData[DECORATION_USERDATA] = category.id;
  wrapper.add(group);
  rememberOwnedMaterials(wrapper, worldCtx.materials);
  return { group: wrapper, count };
}

/** Trim rule of a category id (`{meshName, mode}` or null). */
export function authoredTrimRule(categoryId) {
  return AUTHORED_TRIM_RULES[categoryId] || null;
}

// ---------------------------------------------------------------------------
// Public: records
// ---------------------------------------------------------------------------
/** Parse an edits target (`"props.crates:3"`); null when malformed. */
function parseTarget(target) {
  if (typeof target !== 'string') return null;
  const match = /^([A-Za-z0-9_.-]+):(\d+)$/.exec(target.trim());
  return match ? { categoryId: match[1], index: Number(match[2]) } : null;
}

/** Keep only finite / clamped numbers for one authored patch, honouring capabilities. */
function normalisePatch(record, patch) {
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  if (Object.prototype.hasOwnProperty.call(patch, 'x')) {
    const value = Number(patch.x);
    if (Number.isFinite(value)) out.x = round(clamp(value, -POSITION_LIMIT, POSITION_LIMIT), ROUND_POSITION);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'z')) {
    const value = Number(patch.z);
    if (Number.isFinite(value)) out.z = round(clamp(value, -POSITION_LIMIT, POSITION_LIMIT), ROUND_POSITION);
  }
  if (record?.supports?.yaw && Object.prototype.hasOwnProperty.call(patch, 'ry')) {
    const value = Number(patch.ry);
    if (Number.isFinite(value)) out.ry = round(value, ROUND_YAW);
  }
  if (record?.supports?.scale && Object.prototype.hasOwnProperty.call(patch, 's')) {
    const value = Number(patch.s);
    if (Number.isFinite(value)) out.s = round(clamp(value, SCALE_MIN, SCALE_MAX), ROUND_SCALE);
  }
  // v2.1: Y is a relative visual lift, only for categories that build array entries.
  if (record?.supports?.height && Object.prototype.hasOwnProperty.call(patch, 'y')) {
    const value = Number(patch.y);
    if (Number.isFinite(value)) out.y = round(clamp(value, HEIGHT_MIN, HEIGHT_MAX), ROUND_POSITION);
  }
  return out;
}

/**
 * Enumerate every editable original object of a loaded map and overlay the server
 * `edits.json` payload (overrides / removals / extras).
 *
 * @param {object} worldCtx live world build context (uses `worldCtx.data`, the pristine layout)
 * @param {{edits?:object[], extras?:object[]}|null} [edits] server edits payload
 * @returns {Array<object>} authored records (base records in layout order, extras appended)
 */
export function listAuthoredRecords(worldCtx, edits = null) {
  const data = worldCtx && worldCtx.data ? worldCtx.data : null;
  if (!data) return [];
  const format = formatOfData(data);
  const categories = new Map(editableCategoriesForFormat(format).map((entry) => [entry.id, entry]));
  const objects = listEditableObjects(data);
  const records = [];
  const byId = new Map();

  for (const object of objects) {
    const category = categories.get(object.categoryId) || null;
    // v2.1: base.y is always 0 — Y is a purely visual lift relative to the original
    // ground placement (the runtime keeps collision/spawns at the un-lifted XZ). Any
    // authored `y` comes from the edits/extras overlay below.
    const base = {
      x: finite(object.x, 0),
      y: 0,
      z: finite(object.z, 0),
      ry: finite(object.ry, 0),
      s: finite(object.s, 1),
    };
    const record = {
      id: object.id,
      categoryId: object.categoryId,
      category,
      index: object.index,
      label: object.label || object.categoryId,
      labelEn: object.labelEn || '',
      entry: object.entry,
      base,
      current: { ...base },
      supports: object.supports || { yaw: false, scale: false, remove: false, duplicate: false },
      removed: false,
      extra: false,
      from: null,
      group: null,
    };
    records.push(record);
    byId.set(record.id, record);
  }

  // ------------------------------------------------------------------ overrides
  const payload = edits && typeof edits === 'object' ? edits : {};
  const editList = Array.isArray(payload.edits) ? payload.edits : [];
  for (const edit of editList) {
    if (!edit || typeof edit !== 'object') continue;
    const parsed = parseTarget(edit.target);
    if (!parsed) {
      console.warn(`[authored-layer] malformed edit target "${edit.target}" — ignored`);
      continue;
    }
    const record = byId.get(`${parsed.categoryId}:${parsed.index}`);
    if (!record) {
      console.warn(`[authored-layer] edit target "${edit.target}" does not exist in this map — ignored`);
      continue;
    }
    if (edit.removed === true) {
      if (record.supports.remove) record.removed = true;
      continue;
    }
    const patch = normalisePatch(record, edit);
    for (const key of Object.keys(patch)) record.current[key] = patch[key];
  }

  // --------------------------------------------------------------------- extras
  const extraList = Array.isArray(payload.extras) ? payload.extras : [];
  const extraOrdinal = new Map();
  for (const extra of extraList) {
    if (!extra || typeof extra !== 'object') continue;
    const categoryId = typeof extra.target === 'string' ? extra.target.trim() : '';
    const category = categories.get(categoryId) || null;
    if (!category) {
      console.warn(`[authored-layer] extra target category "${categoryId}" is unknown for this map — ignored`);
      continue;
    }
    if (!category.supports?.duplicate) continue;
    if (!Number.isInteger(extra.from) || extra.from < 0) continue;
    const source = byId.get(`${categoryId}:${extra.from}`);
    if (!source || !source.entry) continue;
    const ordinal = extraOrdinal.get(categoryId) || 0;
    extraOrdinal.set(categoryId, ordinal + 1);
    const base = { ...source.base };
    const record = {
      id: `${categoryId}:x${ordinal}`,
      categoryId,
      category,
      index: source.index,
      from: source.index,
      label: source.label,
      labelEn: source.labelEn,
      entry: cloneEntry(source.entry),
      base,
      current: { ...base },
      supports: source.supports,
      removed: false,
      extra: true,
      group: null,
    };
    const patch = normalisePatch(record, extra);
    for (const key of Object.keys(patch)) record.current[key] = patch[key];
    records.push(record);
    byId.set(record.id, record);
  }

  return records;
}

/** True when the record carries live overlay changes (transform diff / removed / extra). */
export function authoredRecordEdited(record) {
  if (!record) return false;
  if (record.removed) return false;
  if (record.extra) return true;
  return !sameAuthoredTransform(record.current, record.base);
}

/** UI-facing summary of one authored record (no THREE.js objects / live entries). */
export function summariseAuthoredRecord(record) {
  if (!record) return null;
  return {
    id: record.id,
    categoryId: record.categoryId,
    index: record.index,
    from: record.from,
    label: record.label,
    labelEn: record.labelEn,
    x: round(finite(record.current?.x, 0), ROUND_POSITION),
    y: round(finite(record.current?.y, 0), ROUND_POSITION),
    z: round(finite(record.current?.z, 0), ROUND_POSITION),
    ry: round(finite(record.current?.ry, 0), ROUND_YAW),
    s: round(finite(record.current?.s, 1), ROUND_SCALE),
    supports: { ...(record.supports || {}) },
    removed: record.removed === true,
    extra: record.extra === true,
    edited: authoredRecordEdited(record),
  };
}

/**
 * Serialise the in-memory overlay into the `edits.json` / API payload shape:
 * `{ version: 1, edits: [{target,x,z,ry?,s?,y?,removed?}],
 *    extras: [{target,from,x,z,ry?,s?,y?}] }`.
 * `ry` / `s` / `y` are only emitted for categories whose `supports` allow them (the
 * server rejects unsupported fields). `y` (v2.1) is emitted when the category supports
 * height and the object is actually lifted (non-zero), so an empty overlay stays empty
 * and the payload round-trips `{x,y,z,ry,s}`.
 *
 * @param {Array<object>} records authored records
 * @returns {{version:number, edits:object[], extras:object[]}}
 */
export function serialiseAuthoredEdits(records) {
  const list = Array.isArray(records) ? records : [];
  const edits = [];
  const extras = [];
  const heightOf = (record, supports) => {
    if (!supports.height) return null;
    const y = round(finite(record.current?.y, 0), ROUND_POSITION);
    return y !== 0 ? y : null;
  };
  for (const record of list) {
    if (!record) continue;
    const supports = record.supports || {};
    if (record.extra) {
      const entry = { target: record.categoryId, from: record.index };
      entry.x = round(finite(record.current?.x, 0), ROUND_POSITION);
      entry.z = round(finite(record.current?.z, 0), ROUND_POSITION);
      const y = heightOf(record, supports);
      if (y !== null) entry.y = y;
      if (supports.yaw) entry.ry = round(finite(record.current?.ry, 0), ROUND_YAW);
      if (supports.scale) entry.s = round(finite(record.current?.s, 1), ROUND_SCALE);
      extras.push(entry);
      continue;
    }
    if (record.removed) {
      edits.push({ target: record.id, removed: true });
      continue;
    }
    if (!authoredRecordEdited(record)) continue;
    const edit = { target: record.id };
    edit.x = round(finite(record.current?.x, 0), ROUND_POSITION);
    edit.z = round(finite(record.current?.z, 0), ROUND_POSITION);
    const y = heightOf(record, supports);
    if (y !== null) edit.y = y;
    if (supports.yaw) edit.ry = round(finite(record.current?.ry, 0), ROUND_YAW);
    if (supports.scale) edit.s = round(finite(record.current?.s, 1), ROUND_SCALE);
    edits.push(edit);
  }
  return { version: 1, edits, extras };
}

export { getEditableCategory, messageOf };
