/**
 * SANDSTRIKE // editor placements — data-driven world props (MAP_EDITOR_SPEC §3).
 *
 * One entry of a map's `placements.json` part is one model instance placed by the map
 * editor (`{ model, x, y, z, ry, s }`, see §2 of the spec). This module is shared by the
 * shipping game and the dev-tools map editor:
 *
 *   - `createWorld()` builds every map placement through `buildPlacements(ctx)`;
 *   - the editor rebuilds the same placement through `buildPlacementGroup(worldCtx, p)`
 *     for live editing, so the editor preview and the game render through one recipe.
 *
 * The recipe is the isolated model-stage one (`dev_tools/ui/src/stage/model-stage.js`):
 * the catalog entry is built in a fresh stage context (world textures / materials /
 * renderer shared, `stage: true`, fresh `StaticBatcher` + request buckets) and its
 * batches are flushed into a single THREE.Group. Runtime placements deliberately stay
 * separate groups (not merged into the world batcher) so future editor versions can
 * address them individually. v1 placements are visual-only: no collision, no map-audit
 * footprints, no nav-grid entries.
 *
 * Data layer stays pure (`src/world/data/**` never imports this module); the placement
 * defaults / limits live in `src/world/data/schema.js` and are re-exported here.
 */
import * as THREE from 'three';
import { StaticBatcher } from './batcher.js';
import { ensureBatches } from '../maps/outpost/architecture.js';
import { buildCloths, buildDecalsAndPosters, buildLanterns, buildPracticalLights } from './dressing.js';
import { MODEL_CATALOG } from '../../models/index.js';
import { PLACEMENT_DEFAULTS, PLACEMENT_LIMITS, PLACEMENT_KEYS, isFiniteNumber, isPlainObject } from '../data/schema.js';

export { PLACEMENT_DEFAULTS, PLACEMENT_LIMITS, PLACEMENT_KEYS };

// ---------------------------------------------------------------------------
// Placement values (runtime-normalised form of one placements.json entry)
// ---------------------------------------------------------------------------
//
// `buildPlacementGroup()` is deliberately forgiving: `y` / `ry` / `s` may be omitted
// (the data contract defaults them), and `s` is clamped into PLACEMENT_LIMITS. Entries
// that cannot be built at all (missing model, non-finite x/z) resolve to `null` so the
// runtime skips them and the editor can reject the call.

/** Model-space placement resolved from a raw placements.json entry (or null). */
function resolvePlacement(raw) {
  if (!isPlainObject(raw)) return null;
  const model = typeof raw.model === 'string' && raw.model.length > 0 ? raw.model : null;
  if (!model) return null;
  if (!isFiniteNumber(raw.x) || !isFiniteNumber(raw.z)) return null;
  const y = raw.y === undefined ? PLACEMENT_DEFAULTS.y : raw.y;
  const ry = raw.ry === undefined ? PLACEMENT_DEFAULTS.ry : raw.ry;
  const s = raw.s === undefined ? PLACEMENT_DEFAULTS.s : raw.s;
  if (!isFiniteNumber(y) || !isFiniteNumber(ry) || !isFiniteNumber(s)) return null;
  return {
    model,
    x: raw.x,
    y,
    z: raw.z,
    ry,
    s: Math.min(PLACEMENT_LIMITS.maxScale, Math.max(PLACEMENT_LIMITS.minScale, s)),
  };
}

/** Placeable catalog entry lookup: `kind === 'world'` with a standalone `build()`. */
function findPlaceableEntry(id) {
  return MODEL_CATALOG.find((entry) => (
    entry && entry.id === id && entry.kind === 'world' && typeof entry.build === 'function'
  )) || null;
}

/** Fresh copy of the map data (model builders mutate `ctx.data.layout` with sample items). */
function cloneMapData(data) {
  const source = data && typeof data === 'object' ? data : {};
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(source);
    } catch (error) {
      /* fall through to the JSON copy (map data is pure JSON) */
    }
  }
  return JSON.parse(JSON.stringify(source));
}

// ===========================================================================
// PUBLIC API — catalog / ground sampling
// ===========================================================================

/**
 * Models the editor may place: `MODEL_CATALOG` entries with `kind === 'world'` and a
 * standalone `build(ctx)` (robots / weapons / loot previews are not placeable).
 *
 * @returns {Array<{ id: string, label: string, group: string, kind: string }>}
 */
export function getPlaceableModels() {
  return MODEL_CATALOG
    .filter((entry) => entry && entry.kind === 'world' && typeof entry.build === 'function')
    .map((entry) => ({ id: entry.id, label: entry.label, group: entry.group, kind: entry.kind }));
}

const _groundRaycaster = new THREE.Raycaster();
const _groundOrigin = new THREE.Vector3();
const _groundDirection = new THREE.Vector3(0, -1, 0);
const GROUND_RAY_START_Y = 500;
const GROUND_RAY_LENGTH = 1000;

/**
 * Ground height at a world position.
 *
 * Island maps publish `world.groundHeight(x, z)` (the walkable sand height); every other
 * map falls back to a downward raycast against the single `ctx.ground` terrain mesh, and
 * finally to 0. Used by the editor's GROUND SNAP and `addPlacement()`.
 *
 * @param {object} world `createWorld()` result
 * @param {number} x
 * @param {number} z
 * @returns {number}
 */
export function sampleGroundHeight(world, x, z) {
  if (!world) return 0;
  const px = Number(x);
  const pz = Number(z);
  if (!Number.isFinite(px) || !Number.isFinite(pz)) return 0;
  if (typeof world.groundHeight === 'function') {
    try {
      const height = world.groundHeight(px, pz);
      if (Number.isFinite(height)) return height;
    } catch (error) {
      /* fall back to the raycast when a map's height probe fails */
    }
  }
  const ground = world.debug && world.debug.ctx ? world.debug.ctx.ground : null;
  if (!ground || ground.isObject3D !== true) return 0;
  _groundOrigin.set(px, GROUND_RAY_START_Y, pz);
  _groundRaycaster.set(_groundOrigin, _groundDirection);
  _groundRaycaster.near = 0;
  _groundRaycaster.far = GROUND_RAY_LENGTH;
  const hit = _groundRaycaster.intersectObject(ground, false)[0];
  return hit && Number.isFinite(hit.point.y) ? hit.point.y : 0;
}

// ===========================================================================
// PUBLIC API — building / disposing placement instances
// ===========================================================================

/** Request buckets every world model builder may queue cloth / decal / light work in. */
function emptyRequests() {
  return {
    banners: [], awnings: [], sails: [], flags: [], decals: [], posters: [], lanterns: [], lights: [], smoke: [],
  };
}

/**
 * Fresh isolated build context for ONE placement (same shape as the model stage's
 * `makeCtx()`): shares the world's textures / materials / renderer / quality so no GPU
 * resource is duplicated, while batches, request buckets and scene are per-placement.
 */
function makePlacementCtx(worldCtx) {
  const group = new THREE.Group();
  const ctx = {
    scene: group,
    renderer: worldCtx.renderer,
    quality: worldCtx.quality,
    data: cloneMapData(worldCtx.data),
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
    stage: true,
  };
  ensureBatches(ctx);
  return { ctx, group };
}

/** Materialise the cloth / decal / poster / lantern / practical requests queued by `build()`. */
function materialize(ctx) {
  buildCloths(ctx);
  buildDecalsAndPosters(ctx);
  buildLanterns(ctx);
  buildPracticalLights(ctx);
}

/**
 * Remember the materials this placement created itself (lantern glow shader, ...) so
 * `disposePlacementGroup()` can free them without touching the world's shared materials.
 */
function rememberOwnedMaterials(group, ctx, worldMaterials) {
  const shared = new Set(Object.values(worldMaterials || {}));
  const owned = new Set();
  group.traverse((obj) => {
    if (!obj.material) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      if (material && !shared.has(material)) owned.add(material);
    }
  });
  group.userData.placementMaterials = Array.from(owned);
}

/**
 * Build ONE model instance from a placements.json entry as a self-contained THREE.Group
 * (model bottom at `group.position.y`, then `ry` / `s` applied). The group is NOT added to
 * any scene — callers own it (`buildPlacements()` adds it to the world scene, the editor
 * adds it to its editing group).
 *
 * Returns `null` (and warns) for unknown / non-placeable model ids and unbuildable entries
 * so callers can skip corrupt data instead of failing the whole world build.
 *
 * @param {object} worldCtx `createWorld()` build context (needs tex / materials / renderer / quality / data)
 * @param {{model:string,x:number,y?:number,z:number,ry?:number,s?:number}} placement
 * @returns {THREE.Group | null}
 */
export function buildPlacementGroup(worldCtx, placement) {
  if (!worldCtx) return null;
  const resolved = resolvePlacement(placement);
  if (!resolved) {
    if (placement && typeof placement.model === 'string') {
      console.warn(`[placements] invalid placement for model "${placement.model}" — skipped`);
    }
    return null;
  }
  const entry = findPlaceableEntry(resolved.model);
  if (!entry) {
    console.warn(`[placements] unknown / non-placeable model id "${resolved.model}" — skipped`);
    return null;
  }
  const made = makePlacementCtx(worldCtx);
  const { ctx, group } = made;
  // Same world-model recipe as the dev model stage: preview build -> materialise queued
  // cloth/decal/light requests -> flush the static batches into this placement's group.
  entry.build(ctx);
  materialize(ctx);
  ctx.batcher.flush(group, worldCtx.materials, []);
  group.name = `placement:${resolved.model}`;
  group.position.set(resolved.x, resolved.y, resolved.z);
  group.rotation.y = resolved.ry;
  group.scale.setScalar(resolved.s);
  group.userData.placement = resolved;
  rememberOwnedMaterials(group, ctx, worldCtx.materials);
  return group;
}

/**
 * Dispose one placement group built by `buildPlacementGroup()`: free its geometries, the
 * materials it created itself (world materials are shared and stay alive) and detach it
 * from its parent. Safe to call twice.
 *
 * @param {THREE.Group | null | undefined} group
 */
export function disposePlacementGroup(group) {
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
  const owned = Array.isArray(group.userData && group.userData.placementMaterials)
    ? group.userData.placementMaterials
    : [];
  for (const material of owned) {
    try {
      material.dispose();
    } catch (error) {
      /* already disposed */
    }
  }
  group.userData.placementMaterials = null;
  if (group.parent) group.parent.remove(group);
}

/**
 * `createWorld()` entry point: build every `ctx.data.placements` entry into `ctx.scene`.
 *
 * No-op (empty result) when the map has no placements or when `ctx.options.skipPlacements`
 * is set — the dev map editor builds placements itself through `buildPlacementGroup()`.
 * Runtime placements are NOT registered in the world batcher / collision set (v1 is
 * visual-only); they are scene children, so the existing world teardown (`ctx.worldObjects`)
 * disposes them with the rest of the map.
 *
 * @param {object} ctx world build context (`createWorld()` ctx)
 * @returns {{ count: number, groups: THREE.Group[] }}
 */
export function buildPlacements(ctx) {
  const groups = [];
  if (!ctx || !ctx.scene) {
    return { count: 0, groups };
  }
  if (ctx.options && ctx.options.skipPlacements) {
    ctx.placementGroups = groups;
    ctx.placementCount = 0;
    return { count: 0, groups };
  }
  const placements = Array.isArray(ctx.data && ctx.data.placements) ? ctx.data.placements : [];
  for (const placement of placements) {
    const group = buildPlacementGroup(ctx, placement);
    if (!group) continue;
    ctx.scene.add(group);
    groups.push(group);
  }
  ctx.placementGroups = groups;
  ctx.placementCount = groups.length;
  return { count: groups.length, groups };
}
