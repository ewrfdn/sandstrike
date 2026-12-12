/**
 * SANDSTRIKE // map data layer.
 *
 * `loadMap(id)` is the single entry point the world builders use to obtain the
 * authoritative level data (formerly the hard-coded `buildWorldData()` return value):
 *
 *   { id, name, subtitle, description, format,
 *     collisionBoxes, playerSpawn, enemySpawns, mapBounds, landmarks, warnings, placements,
 *     edits, lifted, layout, terrain, environment, dressing }
 *
 * `lifted` (v2.1) is the runtime visual-lift plan `[{ categoryId, entry, y }]`: those
 * authored instances were detached from `layout` after their grounded colliders / enemy
 * spawns were derived, and `src/world/lifted.js` rebuilds them raised by `y`.
 *
 * Output is plain structured-cloneable data (no functions, no three.js objects), so it
 * can be cached, diffed, dumped to JSON or cloned into per-build contexts.
 *
 * Map sources are registered in `src/config/maps/index.js`; each manifest declares its
 * `format`, and this module dispatches to the matching adapter in `./formats/`.
 * Pure data module: no `three`, no DOM — `node .scratch/maps-refactor/check-parity.mjs`
 * imports it directly.
 */
import { MAP_SOURCES, DEFAULT_MAP_ID } from '../../config/maps/index.js';
import { shoreProfile } from '../maps/island/island-shore.js';
import {
  MAP_FORMAT,
  MAP_FORMAT_ISLAND,
  MAP_FORMATS,
  PLACEMENT_LIMITS,
  check,
  deepClone,
  findImpureData,
  isFiniteNumber,
  isPlainObject,
  requireArray,
  requireColor,
  requireNumbers,
  requireObject,
  requireStrings,
} from './schema.js';
import * as v1 from './formats/v1.js';
import * as v2 from './formats/v2.js';
import { ISLAND_LAYOUT_KEYS } from './formats/v2.js';
import { EDITABLE_CATEGORIES, EDITABLE_HEIGHT_LIMITS, validateEditsShape } from './editable.js';

/** Registered adapters keyed by manifest `format`. Add a new format by importing its adapter. */
const ADAPTERS = Object.freeze({
  [v1.FORMAT]: v1.normalize,
  [v2.FORMAT]: v2.normalize,
});

export { MAP_FORMAT, MAP_FORMATS, DEFAULT_MAP_ID };

/**
 * List every registered map (cheap, manifest-level only).
 * @returns {Array<{id:string,name:string,subtitle:string,description:string,format:string,parts:string[]}>}
 */
export function listMaps() {
  return Object.keys(MAP_SOURCES).map((id) => {
    const source = MAP_SOURCES[id] ?? {};
    const manifest = isPlainObject(source.manifest) ? source.manifest : {};
    return {
      id,
      name: manifest.name ?? id,
      subtitle: manifest.subtitle ?? '',
      description: manifest.description ?? '',
      format: manifest.format ?? MAP_FORMAT,
      parts: Object.keys(source.parts ?? {}),
    };
  });
}

/**
 * Load and normalise one map by id.
 *
 * `edits.json` is a USER overlay on top of the authored map: validation of the base layout
 * contract (arrays / bounds / shore / spawns / warnings) runs on the PRISTINE
 * normalisation when a non-empty overlay is present, while the overlay itself is validated
 * structurally (`validateEditsForFormat` / `validateMapEdits`). A saved edit that moves an
 * authored object far away therefore still loads (the game must not refuse the map), while
 * a broken base part or a malformed overlay still throws.
 *
 * @param {string} [id] map id registered in `src/config/maps/index.js`
 * @param {{ includeEdits?: boolean }} [options] `includeEdits: false` loads the pristine
 *        authored layout (no `edits.json` overlay); the map editor uses that and applies
 *        its in-memory edits itself. Defaults to `true` (game behaviour).
 * @returns {object} normalised map data (pure, structured-cloneable; includes `edits`,
 *          `lifted` and the edited `layout`)
 * @throws {Error} when the id is unknown (message lists the available ids) or the map
 *                 is malformed / uses an unsupported `format`
 */
export function loadMap(id, options = {}) {
  const requested = id === undefined || id === null || id === '' ? DEFAULT_MAP_ID : String(id);
  const source = MAP_SOURCES[requested];
  if (!source) {
    const available = Object.keys(MAP_SOURCES);
    throw new Error(`[maps] unknown map id "${requested}". Available maps: ${available.join(', ')}`);
  }
  const manifest = source.manifest;
  if (!isPlainObject(manifest)) {
    throw new Error(`[maps] map "${requested}" has no manifest object (expected a map.json import)`);
  }
  const manifestId = manifest.id ?? requested;
  if (manifestId !== requested) {
    throw new Error(`[maps] map "${requested}": manifest id "${manifestId}" must equal the folder/registry id`);
  }
  const format = manifest.format ?? MAP_FORMAT;
  const normalize = ADAPTERS[format];
  if (!normalize) {
    throw new Error(
      `[maps] map "${requested}" uses unsupported format "${format}". Supported formats: ${Object.keys(ADAPTERS).join(', ')}`,
    );
  }

  // The editor loads the pristine layout (`includeEdits:false`) and overlays its own
  // in-memory edits; the game always includes the statically imported `edits.json`.
  const includeEdits = options?.includeEdits !== false;
  const rawEdits = includeEdits ? source.parts?.edits : undefined;
  const formatTag = editableFormatTag(format);

  // v2.1: the overlay is USER data on top of the authored map. Validate the overlay
  // document itself (shape / y capability / per-format category ids), but validate the
  // base layout contract (arrays / bounds / shore / spawn health / warnings) on the
  // PRISTINE normalisation: a saved edit may legitimately move an authored object far
  // away, and that must never make the map itself "invalid" (the game must still load it).
  const overlayValidation = includeEdits
    ? validateEditsForFormat(rawEdits, formatTag)
    : { ok: true, errors: [] };
  const parts = includeEdits ? source.parts : { ...source.parts, edits: undefined };
  const data = normalize({ id: requested, manifest: deepClone(manifest), parts });

  // Guard rails: pure data + well-formed normalised result.
  const impure = findImpureData(data);
  if (impure.length) {
    throw new Error(`[maps] map "${requested}" produced non-plain data:\n - ${impure.slice(0, 10).join('\n - ')}`);
  }

  const hasOverlay = includeEdits && (
    (Array.isArray(data.edits?.edits) && data.edits.edits.length > 0)
    || (Array.isArray(data.edits?.extras) && data.edits.extras.length > 0)
  );
  const validationErrors = [];
  if (hasOverlay) {
    const pristine = normalize({
      id: requested,
      manifest: deepClone(manifest),
      parts: { ...source.parts, edits: undefined },
    });
    validationErrors.push(...validateMapData(pristine).errors);
    validationErrors.push(...overlayValidation.errors);
    // Overlay plan checks on the edited normalisation: shape / category capability of the
    // normalised edits payload plus the `data.lifted` plan (the base layout was validated
    // on the pristine normalisation above, not on the edited one).
    validationErrors.push(...validateMapEdits(data).errors);
  } else {
    validationErrors.push(...overlayValidation.errors, ...validateMapData(data).errors);
  }
  const uniqueErrors = [...new Set(validationErrors)];
  if (uniqueErrors.length) {
    throw new Error(`[maps] map "${requested}" failed validation:\n - ${uniqueErrors.join('\n - ')}`);
  }
  return data;
}

/** `'v1' | 'v2'` editable-registry tag for a map format id (unknown formats → v1). */
export function editableFormatTag(format) {
  return format === MAP_FORMAT_ISLAND ? 'v2' : 'v1';
}

/**
 * Validate one `edits.json` payload for a map format: structure via `validateEditsShape()`
 * plus per-format editable-category gating. Accepts the raw part or the normalised
 * `{version,edits,extras}` object; `undefined` / `null` (missing part) is valid.
 *
 * @param {unknown} edits
 * @param {string} mapFormat `'v1' | 'v2'` (or a `sandstrike/map@N` id)
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateEditsForFormat(edits, mapFormat) {
  const errors = [];
  if (edits === undefined || edits === null) return { ok: true, errors };
  if (!requireObject(errors, edits, 'data.edits')) return { ok: false, errors };
  const shape = validateEditsShape(edits);
  for (const message of shape.errors) errors.push(`data.edits: ${message}`);
  if (shape.ok) {
    const tag = mapFormat === 'v2' || mapFormat === MAP_FORMAT_ISLAND ? 'v2' : 'v1';
    const allowed = new Set(
      EDITABLE_CATEGORIES.filter((entry) => entry.format === tag || entry.format === 'both').map((entry) => entry.id),
    );
    const checkCategory = (target, path) => {
      const categoryId = typeof target === 'string' ? target.split(':')[0].trim() : '';
      if (!categoryId) return; // malformed target already reported by validateEditsShape
      if (!allowed.has(categoryId)) errors.push(`${path}: "${categoryId}" is not editable on ${tag} maps`);
    };
    for (const [i, edit] of (edits.edits ?? []).entries()) checkCategory(edit?.target, `data.edits.edits[${i}].target`);
    for (const [i, extra] of (edits.extras ?? []).entries()) checkCategory(extra?.target, `data.edits.extras[${i}].target`);
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Validate the v2.1 overlay fields of a normalised map data object: the `data.edits`
 * document (shape + per-format category gating) and the `data.lifted` runtime plan
 * (category / capability / y range / entry shape). Does NOT validate the base layout —
 * `loadMap()` validates that on the pristine normalisation.
 *
 * @param {object} data normalised map data (`loadMap()` output shape)
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateMapEdits(data) {
  const errors = [];
  if (!isPlainObject(data)) return { ok: false, errors: ['data: expected an object'] };
  const mapFormat = data.format === MAP_FORMAT_ISLAND ? 'v2' : 'v1';
  errors.push(...validateEditsForFormat(data.edits, mapFormat).errors);

  if (data.lifted !== undefined) {
    const lifted = requireArray(errors, data.lifted, 'data.lifted');
    const allowed = new Set(
      EDITABLE_CATEGORIES.filter((entry) => entry.format === mapFormat || entry.format === 'both').map((entry) => entry.id),
    );
    for (const [i, item] of (Array.isArray(lifted) ? lifted.entries() : [])) {
      const path = `data.lifted[${i}]`;
      if (!isPlainObject(item)) {
        errors.push(`${path}: expected an object`);
        continue;
      }
      check(errors, typeof item.categoryId === 'string' && item.categoryId.length > 0, `${path}.categoryId: expected a non-empty string`);
      check(errors, isFiniteNumber(item.y), `${path}.y: expected a finite number`);
      if (isFiniteNumber(item.y)) {
        check(
          errors,
          item.y >= EDITABLE_HEIGHT_LIMITS.min && item.y <= EDITABLE_HEIGHT_LIMITS.max,
          `${path}.y: expected a number in [${EDITABLE_HEIGHT_LIMITS.min}, ${EDITABLE_HEIGHT_LIMITS.max}]`,
        );
      }
      if (!isPlainObject(item.entry) && !Array.isArray(item.entry)) errors.push(`${path}.entry: expected a layout entry object`);
      if (typeof item.categoryId === 'string') {
        if (!allowed.has(item.categoryId)) {
          errors.push(`${path}.categoryId: "${item.categoryId}" is not editable on ${mapFormat} maps`);
        } else {
          const category = EDITABLE_CATEGORIES.find((entry) => entry.id === item.categoryId && (entry.format === mapFormat || entry.format === 'both'));
          if (category && category.supports.height !== true) errors.push(`${path}.categoryId: "${item.categoryId}" does not support height (y)`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Validate a *normalised* map data object (the `loadMap()` output shape).
 * Returns `{ ok, errors }` instead of throwing so tooling can report every problem at once.
 *
 * @param {unknown} data
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateMapData(data) {
  const errors = [];
  if (!check(errors, isPlainObject(data), 'data: expected an object')) return { ok: false, errors };

  requireStrings(errors, data, 'data', ['id', 'name', 'format']);
  check(errors, typeof data.description === 'string', 'data.description: expected a string');
  check(errors, typeof data.subtitle === 'string', 'data.subtitle: expected a string');
  check(errors, MAP_FORMATS.includes(data.format), `data.format: unknown format ${JSON.stringify(data.format)}`);

  // ------------------------------------------------------------ world metadata
  const spawn = requireObject(errors, data.playerSpawn, 'data.playerSpawn');
  requireNumbers(errors, spawn, 'data.playerSpawn', ['x', 'y', 'z', 'yaw']);
  const bounds = requireObject(errors, data.mapBounds, 'data.mapBounds');
  requireNumbers(errors, bounds, 'data.mapBounds', ['minX', 'maxX', 'minZ', 'maxZ']);

  // ------------------------------------------------------------------ collision
  const boxes = requireArray(errors, data.collisionBoxes, 'data.collisionBoxes');
  boxes.forEach((box, i) => {
    const path = `data.collisionBoxes[${i}]`;
    if (!isPlainObject(box)) {
      errors.push(`${path}: expected an object`);
      return;
    }
    requireNumbers(errors, box, path, ['minX', 'maxX', 'minZ', 'maxZ', 'minY', 'maxY']);
    check(errors, typeof box.surface === 'string', `${path}.surface: expected a string`);
  });

  // --------------------------------------------------------------------- spawns
  const spawns = requireArray(errors, data.enemySpawns, 'data.enemySpawns');
  spawns.forEach((entry, i) => {
    const path = `data.enemySpawns[${i}]`;
    requireNumbers(errors, entry, path, ['x', 'y', 'z']);
    check(errors, typeof entry?.label === 'string', `${path}.label: expected a string`);
  });
  const landmarks = requireArray(errors, data.landmarks, 'data.landmarks');
  landmarks.forEach((entry, i) => {
    const path = `data.landmarks[${i}]`;
    requireNumbers(errors, entry, path, ['x', 'z']);
    check(errors, typeof entry?.name === 'string', `${path}.name: expected a string`);
  });
  const warnings = requireArray(errors, data.warnings, 'data.warnings');
  warnings.forEach((entry, i) => check(errors, typeof entry === 'string', `data.warnings[${i}]: expected a string`));

  // ---------------------------------------------------------------- placements
  // Editor-placed world props (`placements.json`): one model instance per entry.
  // Model ids are NOT resolved here — the data layer cannot import the model catalog in
  // Node; the editor UI / server validate ids against `getPlaceableModels()`.
  const placements = requireArray(errors, data.placements, 'data.placements');
  placements.forEach((entry, i) => {
    const path = `data.placements[${i}]`;
    if (!isPlainObject(entry)) {
      errors.push(`${path}: expected an object`);
      return;
    }
    check(errors, typeof entry.model === 'string' && entry.model.length > 0, `${path}.model: expected a non-empty string`);
    requireNumbers(errors, entry, path, ['x', 'y', 'z', 'ry', 's']);
    if (isFiniteNumber(entry.s)) {
      check(
        errors,
        entry.s >= PLACEMENT_LIMITS.minScale && entry.s <= PLACEMENT_LIMITS.maxScale,
        `${path}.s: expected a number in [${PLACEMENT_LIMITS.minScale}, ${PLACEMENT_LIMITS.maxScale}]`,
      );
    }
  });

  // ------------------------------------------------------- edits + lifted overlay
  // Map-editor override layer (`edits.json`) and its v2.1 visual-lift plan. Shape,
  // capabilities and per-map-format category ids are validated by the shared helper; the
  // BASE layout contract (arrays / bounds / shore / spawns) is validated below on whatever
  // layout this data object carries. `loadMap()` runs the base checks on the pristine
  // normalisation when a user overlay is present, so a saved edit can never make the
  // authored map fail its own contract.
  for (const message of validateMapEdits(data).errors) errors.push(message);

  // --------------------------------------------------------------------- layout
  if (data.style === 'island') {
    return validateIslandMapData(data, errors);
  }

  const layout = requireObject(errors, data.layout, 'data.layout');
  for (const key of v1.LAYOUT_ARRAY_KEYS) requireArray(errors, layout[key], `data.layout.${key}`);
  const hero = requireObject(errors, layout.hero, 'data.layout.hero');
  for (const key of v1.HERO_KEYS) {
    if (key === 'flagpoles') requireArray(errors, hero[key], 'data.layout.hero.flagpoles');
    else requireObject(errors, hero[key], `data.layout.hero.${key}`);
  }

  (layout.barrels ?? []).forEach((barrel, i) => requireNumbers(errors, barrel, `data.layout.barrels[${i}]`, ['x', 'z', 'yaw']));
  (layout.palms ?? []).forEach((palm, i) => requireNumbers(errors, palm, `data.layout.palms[${i}]`, ['x', 'z', 's', 'ry']));
  (layout.crates ?? []).forEach((crate, i) => requireNumbers(errors, crate, `data.layout.crates[${i}]`, ['x', 'z', 's', 'ry', 'stack']));
  (layout.looseCrates ?? []).forEach((crate, i) => requireNumbers(errors, crate, `data.layout.looseCrates[${i}]`, ['x', 'z', 'ry', 's']));
  (layout.stalls ?? []).forEach((stall, i) => requireNumbers(errors, stall, `data.layout.stalls[${i}]`, ['x', 'z', 'ry']));
  (layout.tireStacks ?? []).forEach((stack, i) => requireArray(errors, stack, `data.layout.tireStacks[${i}]`));
  (layout.sackPiles ?? []).forEach((pile, i) => requireArray(errors, pile, `data.layout.sackPiles[${i}]`));
  (layout.lampPosts ?? []).forEach((post, i) => requireArray(errors, post, `data.layout.lampPosts[${i}]`));
  (layout.sandbagRuns ?? []).forEach((run, i) => requireArray(errors, run, `data.layout.sandbagRuns[${i}]`));

  // -------------------------------------------------- builder-consumed JSON parts
  const terrain = requireObject(errors, data.terrain, 'data.terrain');
  requireObject(errors, terrain.ground, 'data.terrain.ground');
  requireObject(errors, terrain.paving, 'data.terrain.paving');
  requireObject(errors, terrain.dunes, 'data.terrain.dunes');
  requireObject(errors, terrain.mesas, 'data.terrain.mesas');
  requireObject(errors, terrain.skyline, 'data.terrain.skyline');
  requireObject(errors, terrain.haze, 'data.terrain.haze');
  requireColor(errors, terrain.haze?.color, 'data.terrain.haze.color');

  const environment = requireObject(errors, data.environment, 'data.environment');
  const sky = requireObject(errors, environment.sky, 'data.environment.sky');
  requireColor(errors, sky.sunColor, 'data.environment.sky.sunColor');
  check(errors, isFiniteNumber(environment.fog?.density), 'data.environment.fog.density: expected a number');
  requireColor(errors, environment.fog?.color, 'data.environment.fog.color');
  requireColor(errors, environment.background, 'data.environment.background');
  requireObject(errors, environment.lights, 'data.environment.lights');
  requireObject(errors, environment.lights?.sun, 'data.environment.lights.sun');
  requireColor(errors, environment.lights?.sun?.color, 'data.environment.lights.sun.color');

  const dressing = requireObject(errors, data.dressing, 'data.dressing');
  requireArray(errors, dressing.decals, 'data.dressing.decals');
  requireArray(errors, dressing.posters, 'data.dressing.posters');
  requireArray(errors, dressing.banners, 'data.dressing.banners');
  requireArray(errors, dressing.smoke, 'data.dressing.smoke');
  const site = requireObject(errors, dressing.site, 'data.dressing.site');
  requireArray(errors, site.lanterns, 'data.dressing.site.lanterns');
  requireArray(errors, site.lights, 'data.dressing.site.lights');
  requireArray(errors, site.decals, 'data.dressing.site.decals');
  for (const [i, light] of (site.lights ?? []).entries()) {
    requireColor(errors, light?.color, `data.dressing.site.lights[${i}].color`);
  }

  return { ok: errors.length === 0, errors };
}

/**
 * `sandstrike/map@2` (tropical island) validation.
 *
 * The island world has no walls/gates/hero props: it places the 25 island models plus a
 * few reused desert props, derives its colliders (see `formats/v2.js`) and swaps the
 * desert terrain for an island + ocean. Everything that still applies (bounds, spawn
 * safety, landmark placement, normalised environment) is checked by the shared part of
 * `validateMapData()`; this adds the island-specific shape checks.
 */
function validateIslandMapData(data, errors) {
  const layout = requireObject(errors, data.layout, 'data.layout');
  const island = requireObject(errors, layout.island, 'data.layout.island');
  for (const keys of Object.values(ISLAND_LAYOUT_KEYS)) {
    for (const key of keys) requireArray(errors, island[key], `data.layout.island.${key}`);
  }
  for (const key of ['crates', 'barrels', 'lowWalls', 'stalls']) requireArray(errors, layout[key], `data.layout.${key}`);
  requireObject(errors, layout.hero?.campfire, 'data.layout.hero.campfire');

  const terrain = requireObject(errors, data.terrain, 'data.terrain');
  const islandShape = requireObject(errors, terrain.island, 'data.terrain.island');
  const sea = requireObject(errors, terrain.sea, 'data.terrain.sea');
  for (const [object, path, fields] of [
    [islandShape, 'data.terrain.island', ['grassRadius', 'beachInner', 'landRadius']],
    [sea, 'data.terrain.sea', ['level', 'bedOuter', 'bedDrop']],
  ]) {
    for (const field of fields) check(errors, isFiniteNumber(object?.[field]), `${path}.${field}: expected a number`);
  }

  const environment = requireObject(errors, data.environment, 'data.environment');
  const sky = requireObject(errors, environment.sky, 'data.environment.sky');
  requireColor(errors, sky.sunColor, 'data.environment.sky.sunColor');
  check(errors, isFiniteNumber(environment.fog?.density), 'data.environment.fog.density: expected a number');
  requireColor(errors, environment.fog?.color, 'data.environment.fog.color');
  requireColor(errors, environment.background, 'data.environment.background');
  requireObject(errors, environment.lights, 'data.environment.lights');
  requireObject(errors, environment.lights?.sun, 'data.environment.lights.sun');
  requireColor(errors, environment.lights?.sun?.color, 'data.environment.lights.sun.color');

  // Every placement must still land near the island (jetties legitimately reach into the
  // water, so they get a larger radius allowance than the rest). The reef-ring collider is
  // gone; the playable edge is the wading guard from the shared shoreline profile
  // (`island-shore.js`), which is the only radius that has to contain the layout.
  if (isFiniteNumber(islandShape?.landRadius)) {
    const guardRadius = shoreProfile(terrain).guardRadius;
    for (const [group, keys] of Object.entries(ISLAND_LAYOUT_KEYS)) {
      for (const key of keys) {
        const allowance = key === 'jetties' ? guardRadius + 14 : group === 'shore' ? guardRadius + 8 : guardRadius + 6;
        for (const [index, item] of (Array.isArray(island[key]) ? island[key] : []).entries()) {
          if (!isPlainObject(item)) continue;
          const r = Math.hypot(item.x, item.z);
          if (r > allowance) {
            errors.push(`data.layout.island.${key}[${index}]: (${item.x}, ${item.z}) is outside the playable shore (r=${r.toFixed(1)}, allowance=${allowance.toFixed(1)})`);
          }
        }
      }
    }
  }

  check(errors, data.style === 'island', 'data.style: expected "island"');
  return { ok: errors.length === 0, errors };
}
