/**
 * SANDSTRIKE // v2.1 lifted authored objects — runtime single-instance builder.
 *
 * The map editor can raise an *original* map object with an authored `y` (visual lift,
 * `MAP_EDITOR_V2_1_SPEC.md` §1). The data layer keeps the permanent override in
 * `edits.json`, applies the XZ/rotation/scale overrides before collision derivation and
 * then detaches the lifted instances into `data.lifted = [{ categoryId, entry, y }]` so the
 * regular batched world builders never see them twice.
 *
 * This module rebuilds exactly those instances, once each, as self-contained
 * `THREE.Group`s whose geometry keeps the entry's authored `x` / `z` / `ry` / `s`
 * (the real map builder's `buildWorld(ctx)` output) and whose parent wrapper applies the
 * visual lift with `position.y = y`. Consequences:
 *
 *   - the shipped world stays batched; only authored lifted objects pay a draw-call group;
 *   - the collision boxes / enemy spawns derived earlier stay grounded at the original XZ
 *     (the spec's "no floating colliders" rule);
 *   - an empty override layer changes nothing (`data.lifted` is empty ⇒ no groups / calls).
 *
 * The recipe mirrors the dev-tools authored layer (`dev_tools/ui/src/stage/
 * authored-layer.js`) but lives in the shipping runtime and never imports `dev_tools/`:
 * fresh `StaticBatcher` + request buckets + `ensureBatches`, the world's renderer /
 * textures / materials / quality shared (no GPU duplication), the map (non-stage) LOD, a
 * narrowed one-instance data clone, and the same unconditional-decoration trim rule for the
 * v1 `barrel` / `sacks` builders (those append site props that no data array owns).
 */
import * as THREE from 'three';
import { StaticBatcher } from './batcher.js';
import { ensureBatches } from '../maps/outpost/architecture.js';
import {
  buildCloths,
  buildDecalsAndPosters,
  buildLanterns,
  buildPracticalLights,
} from './dressing.js';
import { EDITABLE_HEIGHT_LIMITS, getEditableCategory } from '../data/editable.js';
import { HERO_KEYS, LAYOUT_ARRAY_KEYS } from '../data/formats/v1.js';
import * as crateModule from '../../models/world/crate.js';
import * as barrelModule from '../../models/world/barrel.js';
import * as sandbagModule from '../../models/world/sandbag.js';
import * as palmModule from '../../models/world/palm.js';
import * as tiresModule from '../../models/world/tires.js';
import * as sacksModule from '../../models/world/sacks.js';
import * as lampPostModule from '../../models/world/lamp-post.js';
import * as stallModule from '../../models/world/stall.js';
import * as bazaarShopModule from '../../models/world/bazaar-shop.js';
import * as warehouseModule from '../../models/world/warehouse.js';
import * as lowWallModule from '../../models/world/low-wall.js';
import * as siteArchModule from '../../models/world/site-arch.js';
import { ISLAND_MODELS } from '../../models/world/island/index.js';

// ---------------------------------------------------------------------------
// Builder table: category.builder -> game model module (the module owns buildWorld)
// ---------------------------------------------------------------------------
/** Legacy outpost / architecture model modules that own *array* editable categories. */
const DIRECT_MODULES = Object.freeze([
  crateModule,
  barrelModule,
  sandbagModule,
  palmModule,
  tiresModule,
  sacksModule,
  lampPostModule,
  stallModule,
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
 * Categories whose builder appends unconditional decoration instances that are NOT part of
 * the editable layout array (v1 `barrel` adds four site drums, v1 `sacks` adds four market
 * piles). The lifted instance must contain the authored entry only, so the decoration slice
 * is trimmed exactly like the editor's authored layer does.
 */
const DECORATION_TRIM_RULES = Object.freeze({
  'props.barrels': Object.freeze({ meshName: 'barrels', mode: 'suffix' }),
  'props.sackPiles': Object.freeze({ meshName: 'sacks', mode: 'prefix' }),
});

/** `userData` key holding the materials this lifted instance created itself. */
const MATERIALS_USERDATA = 'liftedMaterials';
/** `userData` key describing the source authored record. */
const LIFTED_USERDATA = 'lifted';

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const messageOf = (error) => String((error && error.message) || error || 'unknown error');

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
  if (isPlainObject(entry)) return clonePlain(entry);
  return entry;
}

/** Format key for a normalised map data object ('v1' | 'v2'). */
export function formatOfData(data) {
  const format = typeof data?.format === 'string' ? data.format : '';
  if (format.endsWith('@2') || format === 'v2') return 'v2';
  if (format.endsWith('@1') || format === 'v1') return 'v1';
  return data?.style === 'island' ? 'v2' : 'v1';
}

/** Resolve the game module that owns one category's `buildWorld(ctx)`. */
function resolveLiftedBuilder(category) {
  if (!category || typeof category !== 'object') return null;
  const builder = typeof category.builder === 'string' ? category.builder : '';
  if (!builder) return null;
  if (BUILDER_MODULES.has(builder)) return BUILDER_MODULES.get(builder);
  if (builder.startsWith('island:')) {
    const islandId = builder.slice('island:'.length);
    if (BUILDER_MODULES.has(islandId)) return BUILDER_MODULES.get(islandId);
  }
  return null;
}

// ---------------------------------------------------------------------------
// One-instance data clone / narrowing
// ---------------------------------------------------------------------------
/** Zero-value baseline for every v1/v2 hero singleton (target builders never read them). */
const ZERO_HERO = Object.freeze({
  well: { r: 2.1 },
  truck: { yaw: 0 },
  campfire: { ry: 0 },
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

function zeroHero() {
  const hero = {};
  for (const key of HERO_KEYS) {
    if (key === 'flagpoles') {
      hero[key] = [];
      continue;
    }
    const baseline = ZERO_HERO[key];
    hero[key] = baseline ? { x: 0, z: 0, ...cloneEntry(baseline) } : { x: 0, z: 0 };
  }
  return hero;
}

/** Resolve a `['island','huts']`-style dataPath to its parent object (creating it). */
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

/** Write the one target entry into the narrowed layout clone. */
function placeCategoryEntry(layout, category, entry) {
  const path = Array.isArray(category?.dataPath) ? category.dataPath : [];
  if (!path.length || entry === undefined || entry === null) return;
  const resolved = resolveParentPath(layout, path);
  if (!resolved) return;
  resolved.parent[resolved.key] = [cloneEntry(entry)];
}

/**
 * Build the narrowed single-instance `ctx.data` clone for one lifted authored entry:
 * every editable / non-editable layout array is emptied, hero singletons become a zero
 * baseline, the map-level dressing request lists are cleared and only the target entry is
 * written into its own `category.dataPath`. The clone keeps `id` / `format` / `style` /
 * `terrain` / `environment` so the target builder takes exactly the same code path as the
 * normal world build (map LOD, island keys, quality).
 *
 * @param {object} worldCtx live world build context (`world.debug.ctx`)
 * @param {object} category `EDITABLE_CATEGORIES` row
 * @param {object|number[]|null} entry lifted layout entry (`null` => decoration-only probe)
 * @returns {object} plain clone of the map data
 */
export function buildLiftedData(worldCtx, category, entry = null) {
  const source = isPlainObject(worldCtx?.data) ? worldCtx.data : {};
  const data = clonePlain(source);
  const layout = isPlainObject(data.layout) ? data.layout : (data.layout = {});

  // 1) Every v1 layout array is emptied (v2 maps carry the same empty bookkeeping keys).
  for (const key of LAYOUT_ARRAY_KEYS) layout[key] = [];

  // 2) v2 island placements (editable groups + non-editable understory lists).
  if (isPlainObject(layout.island)) {
    for (const key of Object.keys(layout.island)) layout.island[key] = [];
  }

  // 3) Hero singletons fall back to a zero baseline (no hero category supports height).
  layout.hero = zeroHero();

  // 4) Map-level dressing is site-wide decoration, not per-instance geometry.
  if (isPlainObject(data.dressing)) {
    data.dressing.decals = [];
    data.dressing.posters = [];
    data.dressing.banners = [];
    data.dressing.smoke = [];
    data.dressing.site = { lanterns: [], lights: [], decals: [] };
  }

  // 5) Only this record's entry survives.
  if (entry !== null && category) placeCategoryEntry(layout, category, entry);
  return data;
}

// ---------------------------------------------------------------------------
// Isolated build context (same shape as the world build ctx)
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

function makeLiftedCtx(worldCtx, data) {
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
    // Map LOD (not the showroom models), exactly like the batched world build.
    stage: false,
  };
  ensureBatches(ctx);
  return { ctx, group };
}

/** Materialise the cloth / decal / poster / lantern / practical requests of one build. */
function materialize(ctx, label) {
  const steps = [
    ['buildCloths', buildCloths],
    ['buildDecalsAndPosters', buildDecalsAndPosters],
    ['buildLanterns', buildLanterns],
    ['buildPracticalLights', buildPracticalLights],
  ];
  for (const [name, run] of steps) {
    try {
      run(ctx);
    } catch (error) {
      console.warn(`[lifted] ${name} failed for ${label}: ${messageOf(error)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Unconditional-decoration trimming (v1 barrel / sacks site props)
// ---------------------------------------------------------------------------
/** Rebuild one InstancedMesh keeping only a contiguous slice of its instances. */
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

/** Drop the unconditional decoration instances from a freshly built instance group. */
function trimDecorationInstances(root, rule, count) {
  if (!root || !rule || !(count > 0)) return false;
  const victims = [];
  root.traverse((obj) => {
    if (obj.isInstancedMesh && obj.name === rule.meshName) victims.push(obj);
  });
  let trimmed = false;
  for (const mesh of victims) {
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

/** Count the rule's decoration instances by building the category with no data entry. */
function decorationInstanceCount(worldCtx, category, rule, cache) {
  const cached = cache.get(category.id);
  if (cached !== undefined) return cached;
  let count = 0;
  const module = resolveLiftedBuilder(category);
  if (module && typeof module.buildWorld === 'function') {
    try {
      const data = buildLiftedData(worldCtx, category, null);
      const { ctx, group } = makeLiftedCtx(worldCtx, data);
      module.buildWorld(ctx);
      group.traverse((obj) => {
        if (obj.isInstancedMesh && obj.name === rule.meshName) count += obj.count;
      });
      disposeLiftedGroup(group);
    } catch (error) {
      console.warn(`[lifted] decoration probe failed for ${category.id}: ${messageOf(error)}`);
      count = 0;
    }
  }
  cache.set(category.id, count);
  return count;
}

// ---------------------------------------------------------------------------
// Materials / lifecycle
// ---------------------------------------------------------------------------
/** Remember the materials this instance created itself (lantern glow, ...). */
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

/**
 * Dispose one lifted wrapper group built by `buildLiftedGroups()`: free its geometries,
 * instanced buffers and instance-owned materials (world materials stay alive), then detach
 * it from its parent. Safe to call twice.
 *
 * @param {THREE.Group | null | undefined} group
 */
export function disposeLiftedGroup(group) {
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

// ---------------------------------------------------------------------------
// Public: build the runtime lifted groups
// ---------------------------------------------------------------------------
/**
 * Build the runtime groups for the `data.lifted` plan of a world build.
 *
 * Each returned wrapper Group holds one instance built by the map's own model builder at
 * the entry's authored `x` / `z` / `ry` / `s`, raised by `position.y = y`. The caller
 * (`createWorld()`) adds the groups to the scene and exposes them as
 * `world.liftedCount` / `world.liftedGroups`.
 *
 * Unknown categories / unsupported heights / unbuildable entries are skipped with a
 * warning (a stale edits file must never fail the world build).
 *
 * @param {object} worldCtx live world build context (`ctx` from `createWorld()`)
 * @param {Array<{categoryId:string, entry:object|number[], y:number}>} lifted
 * @returns {THREE.Group[]} wrapper groups in `data.lifted` order
 */
export function buildLiftedGroups(worldCtx, lifted) {
  const groups = [];
  if (!worldCtx || !Array.isArray(lifted) || lifted.length === 0) return groups;
  const format = formatOfData(worldCtx.data);
  const trimCache = new Map();
  for (const item of lifted) {
    if (!isPlainObject(item)) continue;
    const category = getEditableCategory(item.categoryId, format);
    if (!category) {
      console.warn(`[lifted] unknown editable category "${item.categoryId}" for ${format} — instance skipped`);
      continue;
    }
    if (category.supports?.height !== true) {
      console.warn(`[lifted] "${item.categoryId}" does not support height (y) — instance skipped`);
      continue;
    }
    const entry = item.entry;
    if (!isPlainObject(entry) && !Array.isArray(entry)) {
      console.warn(`[lifted] "${item.categoryId}" has no layout entry — instance skipped`);
      continue;
    }
    const y = clamp(finite(item.y, 0), EDITABLE_HEIGHT_LIMITS.min, EDITABLE_HEIGHT_LIMITS.max);
    const module = resolveLiftedBuilder(category);
    if (!module || typeof module.buildWorld !== 'function') {
      console.warn(`[lifted] no builder for category "${item.categoryId}" — instance skipped`);
      continue;
    }

    let built = null;
    try {
      const data = buildLiftedData(worldCtx, category, entry);
      const made = makeLiftedCtx(worldCtx, data);
      const ctx = made.ctx;
      built = made.group;
      try {
        module.buildWorld(ctx);
      } catch (error) {
        console.warn(`[lifted] builder failed for "${item.categoryId}": ${messageOf(error)}`);
        disposeLiftedGroup(built);
        continue;
      }
      materialize(ctx, item.categoryId);
      try {
        ctx.batcher.flush(built, worldCtx.materials, []);
      } catch (error) {
        console.warn(`[lifted] batcher flush failed for "${item.categoryId}": ${messageOf(error)}`);
      }
      const rule = DECORATION_TRIM_RULES[category.id];
      if (rule) {
        const count = decorationInstanceCount(worldCtx, category, rule, trimCache);
        if (count > 0) trimDecorationInstances(built, rule, count);
      }
    } catch (error) {
      console.warn(`[lifted] instance build failed for "${item.categoryId}": ${messageOf(error)}`);
      if (built) disposeLiftedGroup(built);
      continue;
    }

    built.name = `lifted-instance:${item.categoryId}`;
    const wrapper = new THREE.Group();
    wrapper.name = `lifted:${item.categoryId}`;
    wrapper.add(built);
    wrapper.position.set(0, y, 0);
    wrapper.userData = wrapper.userData || {};
    wrapper.userData[LIFTED_USERDATA] = {
      categoryId: item.categoryId,
      y,
      entry: cloneEntry(entry),
    };
    rememberOwnedMaterials(wrapper, worldCtx.materials);
    groups.push(wrapper);
  }
  return groups;
}
