/**
 * SANDSTRIKE // editable map-object registry (map editor v2 data layer).
 *
 * The map editor can select *original* map objects (crates, barrels, palms, buildings,
 * huts, ruins, ...) and move / rotate / scale / duplicate / delete them. Nothing is
 * rewritten in the authoring JSON: the editor stores an override layer in a new
 * `edits.json` part (`{ version, edits, extras }`), and the data adapters call
 * `applyLayoutEdits(layout, data.edits, format)` after the layout is constructed and
 * **before** collision / enemy-spawn derivation, so moved / removed / duplicated objects
 * drag their colliders along with them.
 *
 * This module is the single shared registry + pure data helper surface used by:
 *   - `src/world/data/formats/v1.js` / `v2.js`  (apply edits at load time)
 *   - `src/world/data/index.js`                (validate `data.edits` structure)
 *   - `dev_tools/server/index.mjs`             (validate PUT targets/enumeration)
 *   - `dev_tools/ui/src/stage/authored-layer.js` (build one isolated instance per record)
 *
 * It is deliberately free of `three` / DOM imports: importable from plain Node.
 *
 * Edit target grammar (also enforced by `validateEditsShape`):
 *   - `edits[i].target` = `"<categoryId>:<index>"`, index into the ORIGINAL normalised
 *     layout array (the order produced by the adapter before edits were applied).
 *   - `extras[i].target` = `"<categoryId>"` (an array category) + `from` = original index;
 *     the source entry is copied (pre-edit snapshot) and the extra overrides are applied.
 *
 * Supported override fields (per §3 capability table):
 *   - `x`, `z`   every category (tuple categories write indices `[0]` / `[1]`)
 *   - `y`        only categories with `supports.height` (v2.1: a pure VISUAL vertical
 *                lift relative to the original ground placement; XZ colliders and enemy
 *                spawns are derived before the lifted entry is detached from the layout)
 *   - `ry`       only categories with `supports.yaw` (barrels/truck store it as `yaw`)
 *   - `s`        only categories with `supports.scale`
 *   - `removed`  only categories with `supports.remove`
 *   - `extras`   only categories with `supports.duplicate`
 *
 * v2.1 lifted objects: `applyLayoutEdits()` returns `{ layout, lifted }` instead of only the
 * layout. `lifted` is `[{ categoryId, entry, y }]`; the adapters derive collision / spawns
 * with those entries still present and only then call `detachLiftedLayoutObjects()` so the
 * regular builders skip them and `src/world/lifted.js` rebuilds them as raised groups.
 */

import { deepClone, isFiniteNumber, isPlainObject } from './schema.js';

/** Format ids whose layout shapes the registry describes. */
const V1_FORMAT = 'sandstrike/map@1';
const V2_FORMAT = 'sandstrike/map@2';

/** v2.1 authored-object height lift limits (metres, relative to the ground placement). */
export const EDITABLE_HEIGHT_LIMITS = Object.freeze({ min: -20, max: 200 });
const HEIGHT_MIN = EDITABLE_HEIGHT_LIMITS.min;
const HEIGHT_MAX = EDITABLE_HEIGHT_LIMITS.max;

/** `<categoryId>:<index>` edit target. */
const TARGET_RE = /^([A-Za-z0-9_.-]+):(\d+)$/;
/** `[a-zA-Z0-9_.-]` category id (extras target). */
const CATEGORY_ID_RE = /^[A-Za-z0-9_.-]+$/;

/** Fields an `edits[]` entry may carry (§2: x/y/z/ry/s/removed). */
export const EDITABLE_EDIT_KEYS = Object.freeze(['target', 'x', 'y', 'z', 'ry', 's', 'removed']);
/** Fields an `extras[]` entry may carry (source index + transform overrides). */
export const EDITABLE_EXTRA_KEYS = Object.freeze(['target', 'from', 'x', 'y', 'z', 'ry', 's']);

// --------------------------------------------------------------- capability sets

/** Supports yaw/scale/remove/duplicate/height unless overridden; array rows lift. */
function caps(overrides = {}) {
  return Object.freeze({ yaw: false, scale: false, remove: true, duplicate: true, height: true, ...overrides });
}

/** Hero / singleton categories: move-only, never removable / duplicable / liftable. */
function heroCaps(overrides = {}) {
  return Object.freeze({ yaw: false, scale: false, remove: false, duplicate: false, height: false, ...overrides });
}

/** Freeze one registry row (public API objects must not be mutated by consumers). */
function category(id, label, labelEn, spec) {
  return Object.freeze({
    id,
    label,
    labelEn,
    format: spec.format,
    /** Source part key the JSON authority lives in (`map.json.parts.<part>`). */
    part: spec.part,
    /** Path into the raw part JSON (last element is the array key it enumerates). */
    sourcePath: Object.freeze(spec.sourcePath.slice()),
    /** Optional fixed index inside `sourcePath` (singletons only, e.g. reuse.campfires[0]). */
    sourceIndex: spec.sourceIndex,
    /** Path into the normalised `data.layout`. */
    dataPath: Object.freeze(spec.dataPath.slice()),
    /** Entry shape in the normalised layout: `'object'` or `'tuple'`. */
    shape: spec.shape ?? 'object',
    /** `createWorld({ skipBuilders })` unit id that builds these instances. */
    builder: spec.builder,
    /** Capability flags consumed by the editor UI / server / this module. */
    supports: spec.supports,
  });
}

// ===========================================================================
// v1 categories (outpost-07 / test-range) — spec §3 "v1 类别"
// ===========================================================================

const V1_CATEGORIES = Object.freeze([
  // ------------------------------------------------------------- props (clutter)
  category('props.crates', '木箱堆', 'CRATE STACK', {
    format: 'v1', part: 'props', sourcePath: ['crates'], dataPath: ['crates'],
    builder: 'crate', supports: caps({ yaw: true, scale: true }),
  }),
  category('props.looseCrates', '散置木箱', 'LOOSE CRATE', {
    format: 'v1', part: 'props', sourcePath: ['looseCrates'], dataPath: ['looseCrates'],
    builder: 'crate', supports: caps({ yaw: true, scale: true }),
  }),
  category('props.barrels', '油桶', 'FUEL DRUM', {
    format: 'v1', part: 'props', sourcePath: ['barrels'], dataPath: ['barrels'],
    builder: 'barrel', supports: caps({ yaw: true }),
  }),
  category('props.palms', '棕榈树', 'PALM', {
    format: 'v1', part: 'props', sourcePath: ['palms'], dataPath: ['palms'],
    builder: 'palm', supports: caps({ yaw: true, scale: true }),
  }),
  category('props.sandbagRuns', '沙袋墙', 'SANDBAG RUN', {
    format: 'v1', part: 'props', sourcePath: ['sandbagRuns'], dataPath: ['sandbagRuns'],
    shape: 'tuple', builder: 'sandbag', supports: caps(),
  }),
  category('props.lampPosts', '路灯', 'LAMP POST', {
    format: 'v1', part: 'props', sourcePath: ['lampPosts'], dataPath: ['lampPosts'],
    shape: 'tuple', builder: 'lamp-post', supports: caps(),
  }),
  category('props.tireStacks', '轮胎堆', 'TIRE STACK', {
    format: 'v1', part: 'props', sourcePath: ['tireStacks'], dataPath: ['tireStacks'],
    shape: 'tuple', builder: 'tires', supports: caps(),
  }),
  category('props.sackPiles', '麻袋堆', 'SACK PILE', {
    format: 'v1', part: 'props', sourcePath: ['sackPiles'], dataPath: ['sackPiles'],
    shape: 'tuple', builder: 'sacks', supports: caps(),
  }),
  // ---------------------------------------------------------- architecture
  category('architecture.buildings', '集市店铺', 'BAZAAR SHOP', {
    format: 'v1', part: 'architecture', sourcePath: ['buildings'], dataPath: ['buildings'],
    builder: 'bazaar-shop', supports: caps(),
  }),
  category('architecture.blocks', '仓库块', 'WAREHOUSE BLOCK', {
    format: 'v1', part: 'architecture', sourcePath: ['blocks'], dataPath: ['blocks'],
    builder: 'warehouse', supports: caps(),
  }),
  category('architecture.lowWalls', '矮墙', 'LOW COVER WALL', {
    format: 'v1', part: 'architecture', sourcePath: ['lowWalls'], dataPath: ['lowWalls'],
    builder: 'low-wall', supports: caps(),
  }),
  category('architecture.siteArches', 'A点拱门', 'SITE ARCH', {
    format: 'v1', part: 'architecture', sourcePath: ['siteArches'], dataPath: ['siteArches'],
    builder: 'site-arch', supports: caps(),
  }),
  category('architecture.stalls', '集市摊位', 'MARKET STALL', {
    format: 'v1', part: 'architecture', sourcePath: ['stalls'], dataPath: ['stalls'],
    builder: 'stall', supports: caps({ yaw: true }),
  }),
  // ---------------------------------------------------------------- hero props
  // One singleton object each (`layout.hero.<key>`); move-only, no remove / duplicate.
  category('hero.well', '水井', 'WELL', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'well'], dataPath: ['hero', 'well'],
    builder: 'well', supports: heroCaps(),
  }),
  category('hero.truck', '卡车', 'CARGO TRUCK', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'truck'], dataPath: ['hero', 'truck'],
    builder: 'truck', supports: heroCaps({ yaw: true }),
  }),
  category('hero.campfire', '篝火', 'CAMPFIRE', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'campfire'], dataPath: ['hero', 'campfire'],
    builder: 'campfire', supports: heroCaps(),
  }),
  category('hero.windmill', '风车', 'WINDMILL', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'windmill'], dataPath: ['hero', 'windmill'],
    builder: 'windmill', supports: heroCaps(),
  }),
  category('hero.radar', '雷达塔', 'RADAR MAST', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'radar'], dataPath: ['hero', 'radar'],
    builder: 'radar', supports: heroCaps(),
  }),
  category('hero.aLongShade', 'A长道遮阳', 'A-LONG SHADE', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'aLongShade'], dataPath: ['hero', 'aLongShade'],
    builder: 'a-long-shade', supports: heroCaps(),
  }),
  category('hero.aPlatform', 'A点瞭望台', 'WATCH PLATFORM', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'aPlatform'], dataPath: ['hero', 'aPlatform'],
    builder: 'a-platform', supports: heroCaps(),
  }),
  category('hero.bWreck', 'B点残骸', 'WRECK', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'bWreck'], dataPath: ['hero', 'bWreck'],
    builder: 'b-wreck', supports: heroCaps(),
  }),
  category('hero.flagpoles', '旗杆', 'FLAGPOLE', {
    format: 'v1', part: 'props', sourcePath: ['hero', 'flagpoles'], dataPath: ['hero', 'flagpoles'],
    builder: 'flagpole', supports: heroCaps(),
  }),
]);

// ===========================================================================
// v2 categories (island-01) — spec §3 "v2 类别"
// ===========================================================================

/** One tropical-island placement category (flora / village / ruins / shore). */
function islandCategory(group, key, label, labelEn, builder) {
  const part = group === 'flora' ? 'props' : 'architecture';
  return category(`island.${group}.${key}`, label, labelEn, {
    format: 'v2',
    part,
    sourcePath: [group, key],
    dataPath: ['island', key],
    builder,
    supports: caps({ yaw: true, scale: true }),
  });
}

const V2_CATEGORIES = Object.freeze([
  // ------------------------------------------------------------------- flora
  islandCategory('flora', 'jungleTrees', '雨林巨树', 'JUNGLE TREE', 'island:jungle-tree'),
  islandCategory('flora', 'coconutPalms', '椰子树', 'COCONUT PALM', 'island:coconut-palm'),
  islandCategory('flora', 'bananaPlants', '芭蕉丛', 'BANANA PLANT', 'island:banana-plant'),
  islandCategory('flora', 'bambooClumps', '竹丛', 'BAMBOO CLUMP', 'island:bamboo-clump'),
  islandCategory('flora', 'fallenLogs', '倒木', 'FALLEN LOG', 'island:fallen-log'),
  // ----------------------------------------------------------------- village
  islandCategory('village', 'huts', '茅草干栏屋', 'THATCH HUT', 'island:thatch-hut'),
  islandCategory('village', 'hutRuins', '破败茅屋', 'HUT RUIN', 'island:hut-ruin'),
  islandCategory('village', 'fences', '竹篱', 'BAMBOO FENCE', 'island:bamboo-fence'),
  islandCategory('village', 'dryingRacks', '晾晒架', 'DRYING RACK', 'island:drying-rack'),
  islandCategory('village', 'walkways', '村中栈道', 'WALKWAY', 'island:village-walkway'),
  islandCategory('village', 'totems', '木雕图腾', 'SPIRIT TOTEM', 'island:spirit-totem'),
  // ------------------------------------------------------------------- ruins
  islandCategory('ruins', 'ruinWalls', '遗迹残墙', 'RUIN WALL', 'island:ruin-wall'),
  islandCategory('ruins', 'ruinArches', '遗迹拱门', 'RUIN ARCH', 'island:ruin-arch'),
  islandCategory('ruins', 'ruinTowers', '崩塌石塔', 'RUIN TOWER', 'island:ruin-tower'),
  islandCategory('ruins', 'ruinIdols', '断裂石像', 'RUIN IDOL', 'island:ruin-idol'),
  islandCategory('ruins', 'ruinColumns', '断裂石柱', 'RUIN COLUMN', 'island:ruin-column'),
  // ------------------------------------------------------------------- shore
  islandCategory('shore', 'shoreRocks', '岸礁石群', 'SHORE ROCKS', 'island:shore-rocks'),
  islandCategory('shore', 'jetties', '木栈桥', 'JETTY', 'island:jetty'),
  islandCategory('shore', 'canoes', '独木舟', 'DUGOUT CANOE', 'island:dugout-canoe'),
  islandCategory('shore', 'driftwood', '浮木', 'DRIFTWOOD', 'island:driftwood'),
  islandCategory('shore', 'wrecks', '沉船残骸', 'WRECK BOAT', 'island:wreck-boat'),
  // ------------------------------------------------- reused desert props (v2)
  category('reuse.crates', '木箱堆', 'CRATE STACK', {
    format: 'v2', part: 'props', sourcePath: ['reuse', 'crates'], dataPath: ['crates'],
    builder: 'crate', supports: caps({ yaw: true, scale: true }),
  }),
  category('reuse.barrels', '油桶', 'FUEL DRUM', {
    format: 'v2', part: 'props', sourcePath: ['reuse', 'barrels'], dataPath: ['barrels'],
    builder: 'barrel', supports: caps({ yaw: true }),
  }),
  category('reuse.lowWalls', '矮墙', 'LOW COVER WALL', {
    format: 'v2', part: 'props', sourcePath: ['reuse', 'lowWalls'], dataPath: ['lowWalls'],
    builder: 'low-wall', supports: caps({ yaw: true }),
  }),
  category('reuse.stalls', '集市摊位', 'MARKET STALL', {
    format: 'v2', part: 'props', sourcePath: ['reuse', 'stalls'], dataPath: ['stalls'],
    builder: 'stall', supports: caps({ yaw: true }),
  }),
  // Reuse campfires: only the first entry becomes the island's hero campfire.
  category('hero.campfire', '篝火', 'CAMPFIRE', {
    format: 'v2', part: 'props', sourcePath: ['reuse', 'campfires'], sourceIndex: 0,
    dataPath: ['hero', 'campfire'], builder: 'campfire', supports: heroCaps(),
  }),
]);

/**
 * Every category the map editor can address, in spec §3 table order
 * (22 × v1 then 26 × v2). Rows are frozen; `format` picks the map flavour.
 */
export const EDITABLE_CATEGORIES = Object.freeze([...V1_CATEGORIES, ...V2_CATEGORIES]);

/**
 * Every `createWorld({ skipBuilders })` unit the editor may rebuild itself.
 * Fixed / procedural geometry (boundary, tunnel, colonnade, pipeline, loose lumber,
 * grass/fern/vine understory, ...) is intentionally absent — those builders always run.
 */
export const EDITABLE_BUILDERS = new Set(EDITABLE_CATEGORIES.map((entry) => entry.builder));

// ===========================================================================
// format helpers
// ===========================================================================

/** `'sandstrike/map@1'` / `'v1'` -> `'v1'`, `'sandstrike/map@2'` / `'v2'` -> `'v2'`, else null. */
function canonicalFormat(format) {
  if (format === V1_FORMAT || format === 'v1') return 'v1';
  if (format === V2_FORMAT || format === 'v2') return 'v2';
  return null;
}

/** Category rows that apply to one map format (`'both'` rows match everything). */
export function editableCategoriesForFormat(format) {
  const target = canonicalFormat(format);
  if (!target) return EDITABLE_CATEGORIES.slice();
  return EDITABLE_CATEGORIES.filter((entry) => entry.format === target || entry.format === 'both');
}

/**
 * Look up one category id for a map format. Prefer passing the format: the same id can
 * exist for both flavours (`hero.campfire` is the only such id in v2).
 * @param {string} categoryId
 * @param {string} [format]
 * @returns {object|null}
 */
export function getEditableCategory(categoryId, format) {
  const list = editableCategoriesForFormat(format);
  return list.find((entry) => entry.id === categoryId) ?? null;
}

/** Map-format string for a normalised `ctx.data` object (island style falls back to v2). */
function formatForData(data) {
  return canonicalFormat(data?.format) ?? (data?.style === 'island' ? 'v2' : 'v1');
}

// ===========================================================================
// edits normalisation / validation
// ===========================================================================

/**
 * Normalise an `edits.json` part (or the already-normalised `data.edits`) into a fresh
 * `{ version, edits, extras }` object. Missing / malformed parts become empty lists so the
 * runtime always has a stable shape; `validateMapData()` reports structural problems.
 * @param {unknown} raw
 * @returns {{ version: number, edits: object[], extras: object[] }}
 */
export function normalizeEdits(raw) {
  const source = Array.isArray(raw) ? { edits: raw } : isPlainObject(raw) ? raw : {};
  return {
    version: isFiniteNumber(source.version) ? source.version : 1,
    edits: Array.isArray(source.edits) ? deepClone(source.edits) : [],
    extras: Array.isArray(source.extras) ? deepClone(source.extras) : [],
  };
}

/** Parse an edit target (`"props.crates:3"`). Returns null when malformed. */
function parseTarget(target) {
  if (typeof target !== 'string') return null;
  const match = TARGET_RE.exec(target.trim());
  if (!match) return null;
  return { categoryId: match[1], index: Number(match[2]) };
}

/** Parse an extras target (`"props.crates"`). Returns null when malformed. */
function parseCategoryId(target) {
  if (typeof target !== 'string') return null;
  const value = target.trim();
  return CATEGORY_ID_RE.test(value) ? value : null;
}

function categoryKnown(categoryId) {
  return EDITABLE_CATEGORIES.some((entry) => entry.id === categoryId);
}

/**
 * `supports.height` lookup by category id (format-agnostic: ids are shared per format and
 * only `hero.campfire` exists in both registries, always without height support).
 */
function categorySupportsHeight(categoryId) {
  const category = EDITABLE_CATEGORIES.find((entry) => entry.id === categoryId);
  return category ? category.supports.height === true : false;
}

/** v2.1: validate an optional `y` height lift (finite / range / capability). */
function validateHeightField(entry, path, errors, categoryId) {
  if (entry.y === undefined) return;
  if (!isFiniteNumber(entry.y)) {
    errors.push(`${path}.y: expected a finite number`);
    return;
  }
  if (entry.y < HEIGHT_MIN || entry.y > HEIGHT_MAX) {
    errors.push(`${path}.y: expected a number in [${HEIGHT_MIN}, ${HEIGHT_MAX}]`);
    return;
  }
  if (categoryId && !categorySupportsHeight(categoryId)) {
    errors.push(`${path}.y: "${categoryId}" does not support height (y)`);
  }
}

function validateEditEntry(entry, path, errors) {
  if (!isPlainObject(entry)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  for (const key of Object.keys(entry)) {
    if (!EDITABLE_EDIT_KEYS.includes(key)) errors.push(`${path}.${key}: unknown field`);
  }
  const parsed = parseTarget(entry.target);
  if (!parsed) errors.push(`${path}.target: expected a string like "<categoryId>:<index>"`);
  else if (!categoryKnown(parsed.categoryId)) errors.push(`${path}.target: unknown editable category "${parsed.categoryId}"`);
  validateHeightField(entry, path, errors, parsed?.categoryId);

  let overrides = entry.y !== undefined ? 1 : 0;
  for (const key of ['x', 'z', 'ry', 's']) {
    if (entry[key] === undefined) continue;
    overrides++;
    if (!isFiniteNumber(entry[key])) errors.push(`${path}.${key}: expected a finite number`);
  }
  if (entry.removed !== undefined) {
    overrides++;
    if (typeof entry.removed !== 'boolean') errors.push(`${path}.removed: expected a boolean`);
    else if (entry.removed === true && entry.y !== undefined) errors.push(`${path}.y: y cannot be combined with removed:true`);
  }
  if (!overrides) errors.push(`${path}: expected at least one of x, y, z, ry, s, removed`);
}

function validateExtraEntry(entry, path, errors) {
  if (!isPlainObject(entry)) {
    errors.push(`${path}: expected an object`);
    return;
  }
  for (const key of Object.keys(entry)) {
    if (!EDITABLE_EXTRA_KEYS.includes(key)) errors.push(`${path}.${key}: unknown field`);
  }
  const categoryId = parseCategoryId(entry.target);
  if (!categoryId) errors.push(`${path}.target: expected an editable category id (no ":index")`);
  else if (!categoryKnown(categoryId)) errors.push(`${path}.target: unknown editable category "${categoryId}"`);
  validateHeightField(entry, path, errors, categoryId);

  if (!Number.isInteger(entry.from) || entry.from < 0) {
    errors.push(`${path}.from: expected a non-negative integer (original layout index)`);
  }
  for (const key of ['x', 'z', 'ry', 's']) {
    if (entry[key] !== undefined && !isFiniteNumber(entry[key])) errors.push(`${path}.${key}: expected a finite number`);
  }
}

/**
 * Structural validation of an `edits.json` payload (`{ version, edits, extras }`).
 *
 * Structure-only: it does not resolve category/index/ability against a specific map
 * (the server enumerates the source parts for that; `validateMapData()` additionally
 * checks that every id belongs to the map format). Returns `{ ok, errors }` so callers can
 * report every problem at once; `undefined` / `null` (missing part) is valid.
 *
 * @param {unknown} edits
 * @returns {{ ok: boolean, errors: string[] }}
 */
export function validateEditsShape(edits) {
  const errors = [];
  if (edits === undefined || edits === null) return { ok: true, errors };
  if (!isPlainObject(edits)) {
    return { ok: false, errors: ['edits: expected an object like { version, edits, extras }'] };
  }
  for (const key of Object.keys(edits)) {
    if (!['version', 'edits', 'extras'].includes(key)) errors.push(`edits.${key}: unknown field`);
  }
  if (edits.version !== undefined && !(Number.isInteger(edits.version) && edits.version >= 1)) {
    errors.push('edits.version: expected a positive integer');
  }
  if (edits.edits !== undefined && !Array.isArray(edits.edits)) {
    errors.push('edits.edits: expected an array');
  } else if (Array.isArray(edits.edits)) {
    edits.edits.forEach((entry, index) => validateEditEntry(entry, `edits.edits[${index}]`, errors));
  }
  if (edits.extras !== undefined && !Array.isArray(edits.extras)) {
    errors.push('edits.extras: expected an array');
  } else if (Array.isArray(edits.extras)) {
    edits.extras.forEach((entry, index) => validateExtraEntry(entry, `edits.extras[${index}]`, errors));
  }
  return { ok: errors.length === 0, errors };
}

// ===========================================================================
// transform read / write
// ===========================================================================

const identityTransform = () => ({ x: 0, y: 0, z: 0, ry: 0, s: 1 });

/**
 * Read the editable transform of one layout entry.
 * Tuple entries expose `x` / `z` from `[0]` / `[1]`; rotation / scale capabilities do not
 * exist for tuple categories, so `y` / `ry` / `s` fall back to the map's defaults.
 *
 * @param {object} category registry row
 * @param {object|number[]} entry normalised layout entry
 * @returns {{ x:number, y:number, z:number, ry:number, s:number }}
 */
export function readEditableTransform(category, entry) {
  if (!category) return identityTransform();
  if (category.shape === 'tuple') {
    const tuple = Array.isArray(entry) ? entry : [];
    return {
      x: isFiniteNumber(tuple[0]) ? tuple[0] : 0,
      y: 0,
      z: isFiniteNumber(tuple[1]) ? tuple[1] : 0,
      ry: 0,
      s: 1,
    };
  }
  const source = isPlainObject(entry) ? entry : {};
  const ry = isFiniteNumber(source.ry) ? source.ry : isFiniteNumber(source.yaw) ? source.yaw : 0;
  return {
    x: isFiniteNumber(source.x) ? source.x : 0,
    y: isFiniteNumber(source.y) ? source.y : 0,
    z: isFiniteNumber(source.z) ? source.z : 0,
    ry,
    s: isFiniteNumber(source.s) ? source.s : 1,
  };
}

/** Write the yaw into the field the builder actually reads (`ry`, or `yaw` for barrels/truck). */
function storeYaw(entry, ry) {
  if (isFiniteNumber(entry.yaw) && !isFiniteNumber(entry.ry)) entry.yaw = ry;
  else entry.ry = ry;
}

/**
 * Return a copy of `entry` with the *supported* override fields applied.
 * Unsupported capabilities are silently ignored (the server / `validateEditsShape`
 * reject them before they reach the runtime; the runtime stays forgiving).
 *
 * v2.1 note: `y` is a *runtime visual lift*, not a field of the authoring format — it is
 * deliberately not written here. `applyLayoutEdits()` collects it in its `lifted` plan and
 * `src/world/lifted.js` applies it to the per-instance parent group instead.
 *
 * @param {object} category registry row
 * @param {object|number[]} entry normalised layout entry
 * @param {{x?:number,z?:number,ry?:number,s?:number,y?:number}} patch
 * @returns {object|number[]} copy
 */
export function writeEditableTransform(category, entry, patch = {}) {
  if (!category) return entry;
  const source = patch && typeof patch === 'object' ? patch : {};
  if (category.shape === 'tuple') {
    const tuple = Array.isArray(entry) ? entry.slice() : [0, 0];
    if (isFiniteNumber(source.x)) tuple[0] = source.x;
    if (isFiniteNumber(source.z)) tuple[1] = source.z;
    return tuple;
  }
  const next = isPlainObject(entry) ? { ...entry } : {};
  if (isFiniteNumber(source.x)) next.x = source.x;
  if (isFiniteNumber(source.z)) next.z = source.z;
  if (category.supports?.yaw && isFiniteNumber(source.ry)) storeYaw(next, source.ry);
  if (category.supports?.scale && isFiniteNumber(source.s)) next.s = source.s;
  return next;
}

// ===========================================================================
// enumeration
// ===========================================================================

/** Resolve a `dataPath` against the normalised layout. */
function resolveDataPath(layout, dataPath) {
  let cursor = layout;
  for (const key of dataPath) {
    if (!isPlainObject(cursor)) return undefined;
    cursor = cursor[key];
  }
  return cursor;
}

/** Resolve the live layout container one category edits. */
function resolveSlot(layout, category) {
  const value = resolveDataPath(layout, category.dataPath);
  if (Array.isArray(value)) return { value, isArray: true };
  if (isPlainObject(value)) return { value, isArray: false };
  return null;
}

function makeRecord(category, index, entry) {
  const transform = readEditableTransform(category, entry);
  return {
    id: `${category.id}:${index}`,
    categoryId: category.id,
    index,
    entry,
    x: transform.x,
    y: transform.y,
    z: transform.z,
    ry: transform.ry,
    s: transform.s,
    supports: category.supports,
    label: category.label,
    labelEn: category.labelEn,
    format: category.format,
  };
}

/**
 * Enumerate every editable original object of one normalised map (`loadMap()` output).
 *
 * `entry` is the live layout entry (do not mutate it) — it is what
 * `writeEditableTransform` / the editor's single-instance builders consume. The caller may
 * ignore it. Indexes are the ORIGINAL normalised order; ids are `"<categoryId>:<index>"`
 * (singleton hero objects use index `0`).
 *
 * @param {object} data normalised ctx.data (formats/v1.js | formats/v2.js output)
 * @returns {Array<{ id:string, categoryId:string, index:number, entry:object,
 *   x:number, y:number, z:number, ry:number, s:number, supports:object,
 *   label:string, labelEn:string, format:string }>}
 */
export function listEditableObjects(data) {
  const out = [];
  if (!isPlainObject(data?.layout)) return out;
  const format = formatForData(data);
  for (const category of editableCategoriesForFormat(format)) {
    const slot = resolveSlot(data.layout, category);
    if (!slot) continue;
    if (slot.isArray) {
      for (let index = 0; index < slot.value.length; index++) {
        const entry = slot.value[index];
        if (!isPlainObject(entry) && !Array.isArray(entry)) continue;
        out.push(makeRecord(category, index, entry));
      }
    } else {
      out.push(makeRecord(category, 0, slot.value));
    }
  }
  return out;
}

// ===========================================================================
// runtime apply
// ===========================================================================

/** Deep-copy one layout entry for the extras source snapshot. */
function snapshotEntry(entry) {
  return Array.isArray(entry) ? entry.slice() : isPlainObject(entry) ? deepClone(entry) : entry;
}

/**
 * Apply an `edits.json` overlay to a normalised `layout` **in place** (call after layout
 * construction, before collision / spawn derivation so colliders follow the edits).
 *
 * Semantics:
 *   - object edits write the supported override fields; tuple edits write `[0]` / `[1]`;
 *   - `removed: true` splices the entry out (descending original indexes per array);
 *   - extras append a copy of the pre-edit source entry (original `from` index) with the
 *     extra's transform overrides on top;
 *   - every target index refers to the original normalised order, never to an array that
 *     has already been spliced / extended;
 *   - v2.1 `y`: entries with a finite `y` on a `supports.height` category are collected in
 *     the returned `lifted` list. `y` is NOT written into the layout entry (the authoring
 *     format has no such field); the entry stays at its ground XZ so collision derivation
 *     sees it, and the adapter detaches it afterwards via `detachLiftedLayoutObjects()`.
 *     Extras with `y` are appended to the layout first and collected too, so a removed /
 *     lifted clone still contributes its (grounded) collider once;
 *   - unknown categories / out-of-range indexes / unsupported capabilities are ignored
 *     (the server validates writes; the game must never crash on a stale edits file).
 *
 * @param {object} layout normalised layout from the matching format adapter
 * @param {object} edits `{ version, edits, extras }` (raw or normalised)
 * @param {string} [format] map format id (`sandstrike/map@1|@2`); inferred from the layout
 * @returns {{ layout: object, lifted: Array<{categoryId:string, entry:object|number[], y:number}> }}
 *          the same layout object (mutated) plus the v2.1 visual-lift plan
 */
export function applyLayoutEdits(layout, edits, format) {
  if (!isPlainObject(layout)) return { layout, lifted: [] };
  const normalized = normalizeEdits(edits);
  const lifted = [];
  if (!normalized.edits.length && !normalized.extras.length) return { layout, lifted };

  const mapFormat = canonicalFormat(format) ?? (isPlainObject(layout.island) ? 'v2' : 'v1');
  const categories = new Map(editableCategoriesForFormat(mapFormat).map((entry) => [entry.id, entry]));

  // Resolve every live container once; also snapshot the original entries for extras.
  const slots = new Map();
  const originals = new Map();
  for (const category of categories.values()) {
    const slot = resolveSlot(layout, category);
    if (!slot) continue;
    slots.set(category.id, slot);
    originals.set(category.id, slot.isArray ? slot.value.map(snapshotEntry) : snapshotEntry(slot.value));
  }

  // ------------------------------------------------------- 1. overrides / removals
  const removals = new Map();
  /** Original-order lift requests: original index is resolved to a live entry after removals. */
  const pendingLifts = new Map();
  for (const edit of normalized.edits) {
    if (!isPlainObject(edit)) continue;
    const parsed = parseTarget(edit.target);
    if (!parsed) continue;
    const category = categories.get(parsed.categoryId);
    if (!category) continue;
    const slot = slots.get(category.id);
    if (!slot) continue;

    if (!slot.isArray) {
      // Singleton hero object: only index 0 exists; it cannot be removed / duplicated and
      // `supports.height` is false for every hero row, so `y` is ignored.
      if (parsed.index !== 0 || edit.removed === true) continue;
      const next = writeEditableTransform(category, slot.value, edit);
      for (const key of Object.keys(next)) slot.value[key] = next[key];
      continue;
    }

    const current = slot.value[parsed.index];
    if (!isPlainObject(current) && !Array.isArray(current)) continue;
    if (edit.removed === true) {
      if (!category.supports?.remove) continue;
      let indexes = removals.get(category.id);
      if (!indexes) {
        indexes = new Set();
        removals.set(category.id, indexes);
      }
      indexes.add(parsed.index);
      continue;
    }
    slot.value[parsed.index] = writeEditableTransform(category, current, edit);
    if (isFiniteNumber(edit.y) && category.supports?.height) {
      pendingLifts.set(`${category.id}:${parsed.index}`, {
        categoryId: category.id,
        index: parsed.index,
        y: edit.y,
      });
    }
  }

  // ------------------------------------------------------------------- 2. extras
  /** Extras are appended; their (lifted) copies are stable references for the detach pass. */
  const extraLifts = [];
  for (const extra of normalized.extras) {
    if (!isPlainObject(extra)) continue;
    const categoryId = parseCategoryId(extra.target);
    if (!categoryId) continue;
    const category = categories.get(categoryId);
    if (!category || !category.supports?.duplicate) continue;
    const slot = slots.get(categoryId);
    if (!slot?.isArray) continue;
    if (!Number.isInteger(extra.from) || extra.from < 0) continue;
    const snapshot = originals.get(categoryId);
    const source = Array.isArray(snapshot) ? snapshot[extra.from] : undefined;
    if (source === undefined || source === null) continue;
    const appended = writeEditableTransform(category, source, extra);
    slot.value.push(appended);
    if (isFiniteNumber(extra.y) && category.supports?.height) {
      extraLifts.push({ categoryId, entry: appended, y: extra.y });
    }
  }

  // ----------------------------------------------------------------- 3. removals
  for (const [categoryId, indexes] of removals) {
    const slot = slots.get(categoryId);
    if (!slot?.isArray) continue;
    const descending = [...indexes].sort((a, b) => b - a);
    for (const index of descending) slot.value.splice(index, 1);
  }

  // ------------------------------------------- 4. resolve original-index lift entries
  // Removal splices shift the live array; an original index that was itself removed wins
  // (it is gone), otherwise it lands at `index - (#removed indexes below it)`.
  const originalLifts = [];
  for (const lift of pendingLifts.values()) {
    const slot = slots.get(lift.categoryId);
    if (!slot?.isArray) continue;
    const removed = removals.get(lift.categoryId);
    if (removed?.has(lift.index)) continue;
    let below = 0;
    if (removed) for (const index of removed) if (index < lift.index) below++;
    const entry = slot.value[lift.index - below];
    if (!isPlainObject(entry) && !Array.isArray(entry)) continue;
    originalLifts.push({ categoryId: lift.categoryId, entry, y: lift.y });
  }
  lifted.push(...originalLifts, ...extraLifts);

  return { layout, lifted };
}

/**
 * Remove every lifted entry from its layout array (v2.1) **after** collision / enemy-spawn
 * derivation, so the regular world builders skip those instances and
 * `src/world/lifted.js` builds them once as raised per-instance groups.
 *
 * Entries are removed by reference (not by index), so earlier removals / splices cannot
 * mis-target an object; tuple entries and duplicates are supported. Every lifted category
 * is an array row (`supports.height` is false for all hero singletons), so no singleton
 * handling is needed. Returns the same `lifted` list (entries included) for the runtime.
 *
 * @param {object} layout mutated layout returned by `applyLayoutEdits()`
 * @param {Array<{categoryId:string, entry:object|number[], y:number}>} lifted
 * @returns {Array<{categoryId:string, entry:object|number[], y:number}>}
 */
export function detachLiftedLayoutObjects(layout, lifted) {
  const list = Array.isArray(lifted) ? lifted : [];
  if (!isPlainObject(layout) || list.length === 0) return list;
  const format = isPlainObject(layout.island) ? 'v2' : 'v1';
  const categories = new Map(editableCategoriesForFormat(format).map((entry) => [entry.id, entry]));
  for (const item of list) {
    if (!isPlainObject(item) || typeof item.categoryId !== 'string') continue;
    const category = categories.get(item.categoryId);
    if (!category || item.entry === undefined || item.entry === null) continue;
    const slot = resolveSlot(layout, category);
    if (!slot?.isArray) continue;
    const index = slot.value.indexOf(item.entry);
    if (index >= 0) slot.value.splice(index, 1);
  }
  return list;
}

export default {
  EDITABLE_CATEGORIES,
  EDITABLE_BUILDERS,
  EDITABLE_HEIGHT_LIMITS,
  listEditableObjects,
  readEditableTransform,
  writeEditableTransform,
  applyLayoutEdits,
  detachLiftedLayoutObjects,
  validateEditsShape,
  normalizeEdits,
};
