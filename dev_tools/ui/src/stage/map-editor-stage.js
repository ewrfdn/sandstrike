/**
 * SANDSTRIKE // DEV MAP EDITOR STAGE (v2: placements + authored original objects)
 *
 * Framework-free WebGL stage for the dev-tools MAP EDITOR (spec
 * `dev_tools/MAP_EDITOR_V2_SPEC.md` §6). It reuses the real map viewer stage
 * (`stage/map-stage.js`): the world is built through the same `createWorld()` path with
 * `{ skipPlacements: true, skipEdits: true, skipBuilders }` — every builder unit that owns
 * an editable category is skipped and rebuilt per instance by `stage/authored-layer.js`, so
 * original map objects (crate stacks, barrels, palms, buildings, island huts / trees /
 * rocks, ...) become selectable, movable, rotatable, scalable, removable, duplicable.
 *
 * Two memory-only overlay layers are edited until SAVE is the single write path:
 *   - placements.json : editor-placed props (`buildPlacementGroup`, v1 behaviour);
 *   - edits.json      : original-object overrides (move / yaw / scale / remove / duplicate)
 *                       via `PUT /api/editor/maps/:id/edits` (`editsDirty`).
 * `REVERT` re-reads both files from the server and rebuilds every group in place.
 *
 * v2.1 increment (`dev_tools/MAP_EDITOR_V2_1_SPEC.md`):
 *   - original objects accept an optional visual Y lift (`supports.height`, -20..200 m,
 *     pure visual: runtime collision / spawns stay at the original ground XZ);
 *   - `Ctrl/Cmd+D` quick-duplicates the current selection (placement OR original object,
 *     new copy selected, existing y/ry/s kept);
 *   - a forgiving Box3 picking fallback makes sparse / no-collision-volume objects
 *     (long shade, platform, flags, tree canopies) clickable and draggable even when the
 *     cursor misses their visible geometry — mesh hits keep priority, empty space still
 *     deselects.
 *
 * Interaction (left mouse button):
 *   - click a placement OR an original object   -> select (orange BoxHelper)
 *   - drag the selection                        -> move on the horizontal plane
 *   - drag empty space                          -> free-fly camera look (viewer)
 *   - click empty space                         -> deselect
 *   - Del / Backspace                           -> delete selection (original: if supported)
 *   - [ / ]                                     -> rotate 15° (original: if category supports yaw)
 *   - Ctrl/Cmd+D                                -> duplicate the selection next to itself
 *   - G                                         -> snap PLACEMENT to ground (authored keeps its lift)
 *   - Esc                                       -> cancel drag / deselect
 *   - Ctrl+S / Cmd+S                            -> save through the editor API
 * WASD/QE/Shift/R/wheel keep working (free-fly camera from map-stage.js).
 *
 * Automated tests / probes drive the controller published as `window.__mapEditor`
 * (normal AND `?automation=1` mode) — see `state()` at the bottom of this file.
 */
import * as THREE from 'three';
import { createMapStage } from './map-stage.js';
import {
  getPlaceableModels,
  buildPlacementGroup,
  disposePlacementGroup,
  sampleGroundHeight,
} from '../../../../src/world/shared/placements.js';
import {
  fetchPlacements,
  savePlacements,
  fetchEdits,
  saveEdits,
  roundPlacement,
} from '../api/editor-client.js';
import { listMaps, DEFAULT_MAP_ID } from '../../../../src/world/data/index.js';
import { EDITABLE_BUILDERS, editableCategoriesForFormat } from '../../../../src/world/data/editable.js';
import {
  listAuthoredRecords,
  buildAuthoredGroup,
  buildAuthoredDecoration,
  disposeAuthoredGroup,
  applyAuthoredTransform,
  sameAuthoredTransform,
  serialiseAuthoredEdits,
  summariseAuthoredRecord,
  authoredRecordEdited,
  authoredTrimRule,
  formatOfData,
} from './authored-layer.js';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------
/** Keyboard rotate step for `[` / `]` (15°). */
const ROTATE_STEP = Math.PI / 12;
/** Pointer travel (px) that turns a click into a drag. */
const DRAG_THRESHOLD_PX = 4;
/** Placement limits mirrored from src/world/shared/placements.js (spec §2). */
const PLACEMENT_MIN = -500;
const PLACEMENT_MAX = 500;
const SCALE_MIN = 0.05;
const SCALE_MAX = 10;
/** Authored-object lift limits (v2.1 spec §1): relative to the original ground placement. */
const HEIGHT_MIN = -20;
const HEIGHT_MAX = 200;
const DEFAULT_SCALE = 1;
/** Highlight colour (dev-tools "hot" orange). */
const SELECT_COLOR = 0xff8a3c;
const ROUND_POSITION = 3;
const ROUND_YAW = 4;
const ROUND_SCALE = 3;
/** Authored groups built per animation frame (keeps the progress bar responsive). */
const AUTHORED_BUILD_CHUNK = 8;
/** Offset applied when duplicating an authored object. */
const DUPLICATE_OFFSET = 0.8;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const messageOf = (error) => String((error && error.message) || error || 'unknown error');
const nextFrame = () => new Promise((resolve) => {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
  else setTimeout(resolve, 0);
});

/** Normalise an angle (radians) into (-PI, PI]; keeps the inspector slider sane. */
function normalizeAngle(value) {
  const twoPi = Math.PI * 2;
  let angle = value % twoPi;
  if (angle > Math.PI) angle -= twoPi;
  if (angle <= -Math.PI) angle += twoPi;
  return angle;
}

/** True when the event target is a text field (typing must never edit/deselect). */
function isTypingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable === true;
}

/** Five server fields only — what the API/placements.json accepts (spec §2). */
function serverShape(placement) {
  return {
    model: placement.model,
    x: placement.x,
    y: placement.y,
    z: placement.z,
    ry: placement.ry,
    s: placement.s,
  };
}

/** Valid numbers for a placement patch; undefined values mean "not provided". */
function sanitizePatch(patch) {
  if (!patch || typeof patch !== 'object') return {};
  const out = {};
  if (Object.prototype.hasOwnProperty.call(patch, 'x')) {
    const value = Number(patch.x);
    if (Number.isFinite(value)) out.x = round(clamp(value, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'y')) {
    const value = Number(patch.y);
    if (Number.isFinite(value)) out.y = round(clamp(value, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'z')) {
    const value = Number(patch.z);
    if (Number.isFinite(value)) out.z = round(clamp(value, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'ry')) {
    const value = Number(patch.ry);
    if (Number.isFinite(value)) out.ry = round(normalizeAngle(value), ROUND_YAW);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 's')) {
    const value = Number(patch.s);
    if (Number.isFinite(value)) out.s = round(clamp(value, SCALE_MIN, SCALE_MAX), ROUND_SCALE);
  }
  if (typeof patch.model === 'string' && patch.model.trim()) out.model = patch.model.trim();
  return out;
}

/**
 * Valid numbers for an authored-object patch, limited to the category capabilities:
 * `x/z` always, `ry` only when `supports.yaw`, `s` only when `supports.scale` and
 * `y` (v2.1 visual lift, -20..200 m) only when `supports.height`.
 */
function sanitizeAuthoredPatch(record, patch) {
  const out = {};
  if (!patch || typeof patch !== 'object' || !record) return out;
  const supports = record.supports || {};
  if (Object.prototype.hasOwnProperty.call(patch, 'x')) {
    const value = Number(patch.x);
    if (Number.isFinite(value)) out.x = round(clamp(value, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'y') && supports.height) {
    const value = Number(patch.y);
    if (Number.isFinite(value)) out.y = round(clamp(value, HEIGHT_MIN, HEIGHT_MAX), ROUND_POSITION);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'z')) {
    const value = Number(patch.z);
    if (Number.isFinite(value)) out.z = round(clamp(value, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
  }
  if (supports.yaw && Object.prototype.hasOwnProperty.call(patch, 'ry')) {
    const value = Number(patch.ry);
    if (Number.isFinite(value)) out.ry = round(value, ROUND_YAW);
  }
  if (supports.scale && Object.prototype.hasOwnProperty.call(patch, 's')) {
    const value = Number(patch.s);
    if (Number.isFinite(value)) out.s = round(clamp(value, SCALE_MIN, SCALE_MAX), ROUND_SCALE);
  }
  return out;
}

/** Stable comparison key for the selection union. */
function selectionKey(selection) {
  if (!selection) return 'none';
  return selection.kind === 'placement' ? `placement:${selection.index}` : `authored:${selection.id}`;
}

function sameSelection(a, b) {
  return selectionKey(a) === selectionKey(b);
}

/** Deep copy of a plain layout entry (extras own their copy of the source entry). */
function cloneEntry(entry) {
  if (Array.isArray(entry)) return entry.slice();
  if (entry && typeof entry === 'object') {
    if (typeof structuredClone === 'function') {
      try {
        return structuredClone(entry);
      } catch (error) {
        /* pure JSON — fall through */
      }
    }
    return JSON.parse(JSON.stringify(entry));
  }
  return entry;
}

/** Best-effort map format key ('v1' | 'v2') out of a manifest summary. */
function formatKeyOf(summary) {
  const format = typeof summary?.format === 'string' ? summary.format : '';
  if (format.endsWith('@2') || format === 'v2') return 'v2';
  if (format.endsWith('@1') || format === 'v1') return 'v1';
  return summary?.style === 'island' ? 'v2' : 'v1';
}

/**
 * Create the map editor stage (synchronous — the world build runs in the returned
 * controller's internal boot promise; `state().ready` flips when it is usable).
 *
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas canvas the renderer draws into
 * @param {string} [options.quality] one of src/world/shared/quality.js ids (default 'high')
 * @param {string} [options.mapId] registered map id to edit (default: world default)
 * @param {(progress:number, label:string)=>void} [options.onProgress]
 * @param {(error:Error)=>void} [options.onError] fatal boot / world errors
 * @param {(selection:{kind:'placement',index:number}|{kind:'authored',id:string}|null)=>void} [options.onSelectionChange]
 * @param {(placements:Array<object>)=>void} [options.onPlacementsChange] keyed placements
 * @param {(state:object)=>void} [options.onStatus] throttled (~5 Hz) status snapshot
 * @param {(result:{ok:boolean,data?:object,error?:Error})=>void} [options.onSaveResult]
 *        Save success/failure notification (the UI toast); `save()` still rejects
 *        on failure for programmatic callers.
 * @returns {object} editor controller (also exposed as `window.__mapEditor`)
 */
export function createMapEditorStage({
  canvas,
  quality = 'high',
  mapId,
  onProgress,
  onError,
  onSelectionChange,
  onPlacementsChange,
  onStatus,
  onSaveResult,
} = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new Error('[map-editor] createMapEditorStage requires a <canvas> element');
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------
  let disposed = false;
  let active = false;
  /**
   * True while the page is hidden (background tab / headless second page). The stage then
   * suspends rendering AND skips the rAF yields of the authored rebuild: a hidden page's
   * requestAnimationFrame is heavily throttled, so awaiting it 20+ times would stretch the
   * editor boot into minutes (observed as a dev-tools QA timeout with two editor pages).
   */
  let documentHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  let ready = false;
  let loading = false;
  let booting = false;
  let bootError = null;
  /** Boot phase timings (ms) — diagnostics for probes / the HUD. */
  let bootTimings = { worldMs: null, authoredMs: null, placementsMs: null };

  let mapStage = null;
  let mapIdValue = typeof mapId === 'string' ? mapId : null;
  let mapName = null;
  let mapStyle = null;
  let mapFormat = 'v1';

  /** @type {Array<{key:number, model:string, x:number, y:number, z:number, ry:number, s:number}>} */
  let placements = [];
  /** @type {Array<{key:number, group:THREE.Group|null}>} parallel to placements */
  let records = [];
  /** Selection union: `{kind:'placement',index}` | `{kind:'authored',id}` | null. */
  let selected = null;
  let placementsDirty = false;
  let editsDirty = false;
  let saving = false;
  let reverting = false;
  let lastSave = null;
  let lastSaveError = null;
  let nextKey = 1;

  // ------------------------------------------------------------------ authored
  /** @type {Array<object>} authored records (base layout objects then extras). */
  let authoredRecords = [];
  /** @type {Map<string, object>} id -> record. */
  let authoredById = new Map();
  /** @type {Map<string, {rule:object, count:number, group:THREE.Group}>} categoryId -> decoration. */
  const authoredDecoration = new Map();
  /** Next extra id suffix per category (kept monotonic so reset/duplicate never collide). */
  let extraSeq = new Map();
  let categoriesForMap = [];
  let categoryById = new Map();

  let models = [];
  try {
    models = getPlaceableModels().map((entry) => ({
      id: entry.id,
      label: entry.label || entry.id,
      group: entry.group || 'misc',
    }));
  } catch (error) {
    console.warn('[map-editor] placeable model catalog unavailable', error);
  }
  const modelById = new Map(models.map((entry) => [entry.id, entry]));

  // -------------------------------------------------------------------------
  // Callbacks — a UI exception must never break the editor
  // -------------------------------------------------------------------------
  function safeCall(callback, ...args) {
    if (typeof callback !== 'function') return;
    try {
      callback(...args);
    } catch (error) {
      /* viewer callbacks must never break the stage */
    }
  }

  function reportProgress(progress, label) {
    if (disposed) return;
    safeCall(onProgress, clamp(finite(progress, 0), 0, 1), typeof label === 'string' ? label : '');
  }

  function reportError(error) {
    if (disposed) return;
    safeCall(onError, error instanceof Error ? error : new Error(String(error)));
  }

  function reportStatus() {
    if (disposed) return;
    safeCall(onStatus, state());
  }

  function notifySelection() {
    if (disposed) return;
    const value = selected
      ? selected.kind === 'placement'
        ? { kind: 'placement', index: selected.index }
        : { kind: 'authored', id: selected.id }
      : null;
    safeCall(onSelectionChange, value);
  }

  function notifyPlacements() {
    if (disposed) return;
    safeCall(onPlacementsChange, placements.map((placement) => ({ ...placement })));
  }

  function notifySave(ok, payload) {
    if (disposed) return;
    safeCall(onSaveResult, ok ? { ok: true, data: payload } : { ok: false, error: payload });
  }

  // -------------------------------------------------------------------------
  // Scene access
  // -------------------------------------------------------------------------
  function scene() {
    return mapStage ? mapStage.debug.scene : null;
  }

  function world() {
    return mapStage ? mapStage.debug.world : null;
  }

  function worldCtx() {
    const current = world();
    return current && current.debug ? current.debug.ctx || null : null;
  }

  // -------------------------------------------------------------------------
  // Page visibility: a hidden dev-tools tab must not burn GPU/CPU, and its
  // requestAnimationFrame must never be awaited (it is throttled / paused).
  // -------------------------------------------------------------------------
  function applyStageActive() {
    if (mapStage) mapStage.setActive(active && !documentHidden);
  }

  function onVisibilityChange() {
    documentHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    applyStageActive();
  }

  /** Yield one animation frame while visible; a hidden page builds in one go. */
  async function yieldToFrame() {
    if (documentHidden || disposed) return;
    await nextFrame();
  }

  // -------------------------------------------------------------------------
  // Selection helpers / highlight (shared by placements and authored objects)
  // -------------------------------------------------------------------------
  let helper = null;
  let helperObject = null;

  function ensureHelper() {
    if (helper) return helper;
    const root = scene();
    if (!root) return null;
    helper = new THREE.BoxHelper(new THREE.Object3D(), SELECT_COLOR);
    helper.visible = false;
    helper.renderOrder = 999;
    if (helper.material) {
      helper.material.depthTest = false;
      helper.material.transparent = true;
      helper.material.opacity = 0.95;
    }
    root.add(helper);
    return helper;
  }

  function selectedPlacementIndex() {
    return selected && selected.kind === 'placement' ? selected.index : null;
  }

  function selectedAuthoredId() {
    return selected && selected.kind === 'authored' ? selected.id : null;
  }

  function selectionGroup() {
    if (!selected) return null;
    if (selected.kind === 'placement') {
      const record = records[selected.index];
      return record ? record.group : null;
    }
    const record = authoredById.get(selected.id);
    return record ? record.group : null;
  }

  function refreshHelper() {
    const group = selectionGroup();
    if (!group) {
      if (helper) helper.visible = false;
      helperObject = null;
      return;
    }
    const box = ensureHelper();
    if (!box) return;
    // Explicit box: real geometry when the group has any, otherwise the same anchor
    // interaction box the picker uses (three's BoxHelper would keep a stale outline).
    writeHelperBox(selectionBoxFor(group, helperBox));
    helperObject = group;
    box.visible = true;
  }

  function updateHelper() {
    if (!helper || !helper.visible || !helperObject) return;
    writeHelperBox(selectionBoxFor(helperObject, helperBox));
  }

  // -------------------------------------------------------------------------
  // Placement group lifecycle
  // -------------------------------------------------------------------------
  /** Origin of the placement group (bottom centre) as the file stores it. */
  function applyTransform(group, placement) {
    if (!group) return;
    group.position.set(placement.x, placement.y, placement.z);
    group.rotation.y = placement.ry;
    group.scale.setScalar(placement.s);
    group.updateMatrixWorld(true);
  }

  function buildGroup(placement) {
    const ctx = worldCtx();
    if (!ctx) return null;
    let group = null;
    try {
      group = buildPlacementGroup(ctx, serverShape(placement));
    } catch (error) {
      console.warn(`[map-editor] failed to build placement "${placement.model}"`, error);
      return null;
    }
    if (!group) return null;
    applyTransform(group, placement);
    group.userData = group.userData || {};
    group.userData.mapEditorPlacementKey = placement.key;
    const root = scene();
    if (root) root.add(group);
    return group;
  }

  function disposeRecord(record) {
    if (!record) return;
    if (helperObject && record.group === helperObject) helperObject = null;
    if (helper) helper.visible = false;
    const recordGroup = record.group;
    record.group = null;
    if (!recordGroup) return;
    try {
      disposePlacementGroup(recordGroup);
    } catch (error) {
      console.warn('[map-editor] disposePlacementGroup failed', error);
    }
    if (recordGroup.parent) recordGroup.parent.remove(recordGroup);
  }

  /** Build (or rebuild) every placement group from `placements`. */
  function rebuildGroups() {
    for (const record of records) disposeRecord(record);
    records = placements.map((placement) => ({ key: placement.key, group: buildGroup(placement) }));
    idx: {
      if (selected && selected.kind === 'placement' && !records[selected.index]) {
        selected = null;
        notifySelection();
      }
    }
    refreshHelper();
  }

  /** Replace the in-memory placements with a loaded list (no dirty flag change). */
  function adoptPlacements(list) {
    placements = (Array.isArray(list) ? list : []).map((entry) => {
      const normal = roundPlacement(entry);
      return { key: nextKey++, ...normal };
    });
    rebuildGroups();
  }

  function findIndexByKey(key) {
    if (typeof key !== 'number') return null;
    for (let i = 0; i < records.length; i++) {
      if (records[i] && records[i].key === key) return i;
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // rAF-throttled change notifications (keep React cheap while dragging)
  // -------------------------------------------------------------------------
  let changeRaf = 0;
  let placementsPending = false;

  function flushChangeNotifications() {
    if (placementsPending) {
      placementsPending = false;
      notifyPlacements();
    }
    reportStatus();
  }

  function scheduleChange({ placementsChanged = false } = {}) {
    if (placementsChanged) placementsPending = true;
    if (changeRaf || disposed) return;
    if (typeof requestAnimationFrame !== 'function') {
      changeRaf = setTimeout(() => {
        changeRaf = 0;
        flushChangeNotifications();
      }, 16);
      return;
    }
    changeRaf = requestAnimationFrame(() => {
      changeRaf = 0;
      flushChangeNotifications();
    });
  }

  function cancelScheduledChange() {
    if (!changeRaf) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(changeRaf);
    clearTimeout(changeRaf);
    changeRaf = 0;
  }

  // -------------------------------------------------------------------------
  // Authored-object lifecycle
  // -------------------------------------------------------------------------
  function authoredRecord(id) {
    return typeof id === 'string' ? authoredById.get(id) || null : null;
  }

  function countExtras(categoryId) {
    let count = 0;
    for (const record of authoredRecords) {
      if (record.extra && record.categoryId === categoryId) count += 1;
    }
    return count;
  }

  function trimOptionsFor(record) {
    const decoration = authoredDecoration.get(record.categoryId);
    if (!decoration) return null;
    return {
      meshName: decoration.rule.meshName,
      mode: decoration.rule.mode,
      count: decoration.count,
    };
  }

  function disposeAuthoredGroups() {
    for (const record of authoredRecords) {
      if (!record.group) continue;
      try {
        disposeAuthoredGroup(record.group);
      } catch (error) {
        console.warn('[map-editor] authored group dispose failed', error);
      }
      record.group = null;
    }
    authoredRecords = [];
    authoredById = new Map();
    extraSeq = new Map();
    if (helper) helper.visible = false;
    helperObject = null;
  }

  function disposeDecorationGroups() {
    for (const decoration of authoredDecoration.values()) {
      try {
        disposeAuthoredGroup(decoration.group);
      } catch (error) {
        console.warn('[map-editor] authored decoration dispose failed', error);
      }
    }
    authoredDecoration.clear();
  }

  /**
   * Build the static decoration groups of the categories whose builder appends
   * unconditional site props (v1 barrels / sacks). Runs once per map.
   */
  function buildDecorationGroups() {
    disposeDecorationGroups();
    if (mapFormat !== 'v1') return;
    const ctx = worldCtx();
    const root = scene();
    if (!ctx || !root) return;
    for (const category of categoriesForMap) {
      const rule = authoredTrimRule(category.id);
      if (!rule) continue;
      const decorated = buildAuthoredDecoration(ctx, category, rule);
      if (!decorated) continue;
      authoredDecoration.set(category.id, { rule, count: decorated.count, group: decorated.group });
      root.add(decorated.group);
    }
  }

  function setNextKeyFromRecords() {
    nextKey = 1;
    for (const record of records) {
      if (record && Number.isFinite(record.key) && record.key >= nextKey) nextKey = record.key + 1;
    }
  }

  /** Initialise the per-category extra-id counters from a freshly enumerated record list. */
  function resetExtraSequences() {
    extraSeq = new Map();
    for (const record of authoredRecords) {
      if (!record.extra) continue;
      const parsed = /:x(\d+)$/.exec(record.id);
      const ordinal = parsed ? Number(parsed[1]) : countExtras(record.categoryId);
      const current = extraSeq.get(record.categoryId) || 0;
      extraSeq.set(record.categoryId, Math.max(current, ordinal + 1));
    }
  }

  /**
   * (Re)enumerate authored records from the pristine layout + server edits payload and
   * build one live group per record.
   * @param {{edits?:object[], extras?:object[]}|null} payload
   * @param {{progressFrom?:number, progressTo?:number, label?:string}} [options]
   */
  async function rebuildAuthored(payload, options = {}) {
    const ctx = worldCtx();
    const root = scene();
    if (!ctx || !root) throw new Error('[map-editor] world is not ready');
    disposeAuthoredGroups();
    authoredRecords = listAuthoredRecords(ctx, payload);
    authoredById = new Map(authoredRecords.map((record) => [record.id, record]));
    resetExtraSequences();

    const total = authoredRecords.length;
    const progressFrom = finite(options.progressFrom, 0.9);
    const progressTo = finite(options.progressTo, 0.99);
    const label = typeof options.label === 'string' ? options.label : 'REBUILDING ORIGINAL OBJECTS';
    if (!total) {
      reportProgress(progressTo, 'EDITOR READY');
      return;
    }
    for (let i = 0; i < total; i++) {
      if (disposed) return;
      const record = authoredRecords[i];
      record.group = buildAuthoredGroup(ctx, record, {
        category: record.category,
        trim: trimOptionsFor(record),
      });
      if (record.group) root.add(record.group);
      if (i % AUTHORED_BUILD_CHUNK === AUTHORED_BUILD_CHUNK - 1 || i === total - 1) {
        const progress = progressFrom + ((i + 1) / total) * (progressTo - progressFrom);
        reportProgress(progress, `${label} ${i + 1}/${total}`);
        await yieldToFrame();
      }
    }
    refreshHelper();
  }

  /**
   * Fast REVERT path: reconcile the live groups with a freshly fetched edits payload.
   *
   * The base (original-layout) records never change for a loaded map, so their groups are
   * kept and only their overlay transform / removed flag is re-applied. Extras are rebuilt
   * (they are few). A full `rebuildAuthored()` would dispose ~190–257 groups and re-run the
   * model builders (~25 s); this keeps REVERT instant while staying authoritative.
   *
   * @param {{edits?:object[], extras?:object[]}|null} payload server edits payload
   */
  function reconcileAuthored(payload) {
    const ctx = worldCtx();
    const root = scene();
    if (!ctx || !root) throw new Error('[map-editor] world is not ready');
    const incoming = listAuthoredRecords(ctx, payload);
    const incomingBase = incoming.filter((record) => !record.extra);
    const incomingExtras = incoming.filter((record) => record.extra);

    const nextRecords = [];
    for (const record of incomingBase) {
      const existing = authoredById.get(record.id);
      if (existing && !existing.extra) {
        existing.removed = record.removed;
        existing.current = { ...record.current };
        if (!existing.group) {
          existing.group = buildAuthoredGroup(ctx, existing, {
            category: existing.category,
            trim: trimOptionsFor(existing),
          });
          if (existing.group) root.add(existing.group);
        } else {
          applyAuthoredTransform(existing.group, existing);
        }
        nextRecords.push(existing);
      } else {
        record.group = buildAuthoredGroup(ctx, record, {
          category: record.category,
          trim: trimOptionsFor(record),
        });
        if (record.group) root.add(record.group);
        nextRecords.push(record);
      }
    }
    // Dispose extras that are no longer in the server copy.
    for (const record of authoredRecords) {
      if (!record.extra) continue;
      if (record.group) {
        try {
          disposeAuthoredGroup(record.group);
        } catch (error) {
          console.warn('[map-editor] stale extra group dispose failed', error);
        }
        record.group = null;
      }
    }
    // Rebuild the extras that survive (they are per-duplicate, cheap in normal use).
    const nextExtras = [];
    for (const record of incomingExtras) {
      record.group = buildAuthoredGroup(ctx, record, {
        category: record.category,
        trim: trimOptionsFor(record),
      });
      if (record.group) root.add(record.group);
      nextExtras.push(record);
    }
    authoredRecords = [...nextRecords, ...nextExtras];
    authoredById = new Map(authoredRecords.map((record) => [record.id, record]));
    resetExtraSequences();
    if (selected && selected.kind === 'authored' && !authoredById.has(selected.id)) {
      selected = null;
      notifySelection();
    }
    refreshHelper();
  }

  function authoredCounts() {
    let extras = 0;
    let removed = 0;
    let edited = 0;
    for (const record of authoredRecords) {
      if (record.extra) extras += 1;
      if (record.removed) removed += 1;
      if (!record.extra && !record.removed && authoredRecordEdited(record)) edited += 1;
    }
    return {
      total: authoredRecords.length,
      editable: authoredRecords.length - extras,
      edited,
      removed,
      extras,
    };
  }

  /** @returns {Array<object>} UI-facing authored record summaries. */
  function getAuthored() {
    return authoredRecords.map(summariseAuthoredRecord);
  }

  /** @returns {{version:number, edits:object[], extras:object[]}} current in-memory overlay. */
  function getEdits() {
    return serialiseAuthoredEdits(authoredRecords);
  }

  function selectRecord(record) {
    if (!record) {
      selected = null;
      refreshHelper();
      notifySelection();
      reportStatus();
      return null;
    }
    selected = { kind: 'authored', id: record.id };
    refreshHelper();
    notifySelection();
    reportStatus();
    return summariseAuthoredRecord(record);
  }

  /** Select one authored object by id (probe/UI entry point). */
  function selectAuthored(id) {
    if (disposed) return null;
    const record = authoredRecord(id);
    if (!record) return select(null);
    return selectRecord(record);
  }

  /**
   * Partially update one authored object. Only provided fields change and only the
   * category-capability supported ones are applied (`ry` / `s`), exactly like the server
   * schema. Keeps the group transform, the BoxHelper and `editsDirty` in sync.
   */
  function updateAuthored(id, patch) {
    if (disposed) throw new Error('[map-editor] stage is disposed');
    const record = authoredRecord(id);
    if (!record) throw new Error(`[map-editor] updateAuthored: no authored object "${id}"`);
    if (record.removed) return null;
    if (record.extra && patch && patch.removed === true) return null;
    const clean = sanitizeAuthoredPatch(record, patch);
    let changed = false;
    for (const key of Object.keys(clean)) {
      if (record.current[key] !== clean[key]) {
        record.current[key] = clean[key];
        changed = true;
      }
    }
    if (!changed) return summariseAuthoredRecord(record);
    applyAuthoredTransform(record.group, record);
    if (selected && selected.kind === 'authored' && selected.id === record.id) {
      refreshHelper();
    }
    editsDirty = true;
    scheduleChange();
    return summariseAuthoredRecord(record);
  }

  /** Remove the extra-record + group of a duplicated authored object (memory only). */
  function discardExtraRecord(record) {
    if (!record || !record.extra) return false;
    if (record.group) {
      try {
        disposeAuthoredGroup(record.group);
      } catch (error) {
        console.warn('[map-editor] extra group dispose failed', error);
      }
      record.group = null;
    }
    const index = authoredRecords.indexOf(record);
    if (index >= 0) authoredRecords.splice(index, 1);
    authoredById.delete(record.id);
    if (selected && selected.kind === 'authored' && selected.id === record.id) {
      selected = null;
      refreshHelper();
      notifySelection();
    }
    editsDirty = true;
    return true;
  }

  /** Mark an original object removed (memory only; only categories that support it). */
  function removeAuthored(id) {
    if (disposed) return null;
    const record = authoredRecord(id);
    if (!record) return null;
    if (record.extra) {
      discardExtraRecord(record);
      scheduleChange();
      return null;
    }
    if (!record.supports || !record.supports.remove) return null;
    if (!record.removed) {
      record.removed = true;
      applyAuthoredTransform(record.group, record);
      editsDirty = true;
      if (selected && selected.kind === 'authored' && selected.id === record.id) refreshHelper();
      scheduleChange();
    }
    return summariseAuthoredRecord(record);
  }

  /**
   * Duplicate one authored object: a copy of the source entry becomes an `extra` record
   * (offset +0.8 m on X) with its own live group. Only categories with `supports.duplicate`.
   */
  function duplicateAuthored(id) {
    if (disposed) return null;
    const source = authoredRecord(id);
    if (!source) return null;
    if (source.removed) return null;
    if (!source.supports || !source.supports.duplicate) return null;
    const ctx = worldCtx();
    if (!ctx) return null;
    const category = source.category;
    const seq = extraSeq.get(source.categoryId) || 0;
    extraSeq.set(source.categoryId, seq + 1);
    const base = { ...source.base };
    const current = {
      x: round(clamp(source.current.x + DUPLICATE_OFFSET, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION),
      // v2.1: a duplicate keeps the source's visual lift (and yaw / scale) unchanged.
      y: finite(source.current.y, 0),
      z: round(clamp(source.current.z, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION),
      ry: finite(source.current.ry, base.ry),
      s: finite(source.current.s, base.s),
    };
    const record = {
      id: `${source.categoryId}:x${seq}`,
      categoryId: source.categoryId,
      category,
      index: source.index,
      from: source.index,
      label: source.label,
      labelEn: source.labelEn,
      entry: cloneEntry(source.entry),
      base,
      current,
      supports: source.supports,
      removed: false,
      extra: true,
      group: null,
    };
    record.group = buildAuthoredGroup(ctx, record, {
      category,
      trim: trimOptionsFor(record),
    });
    const root = scene();
    if (record.group && root) root.add(record.group);
    authoredRecords.push(record);
    authoredById.set(record.id, record);
    editsDirty = true;
    selected = { kind: 'authored', id: record.id };
    refreshHelper();
    notifySelection();
    scheduleChange();
    return summariseAuthoredRecord(record);
  }

  /**
   * Drop every in-memory change of one authored object (back to the original JSON) and
   * restore its base transform. For a duplicated object this deletes the extra.
   */
  function resetAuthored(id) {
    if (disposed) return null;
    const record = authoredRecord(id);
    if (!record) return null;
    if (record.extra) {
      discardExtraRecord(record);
      scheduleChange();
      return null;
    }
    const hadChanges = record.removed || !sameAuthoredTransform(record.current, record.base);
    record.removed = false;
    record.current = { ...record.base };
    applyAuthoredTransform(record.group, record);
    if (selected && selected.kind === 'authored' && selected.id === record.id) refreshHelper();
    if (hadChanges) {
      editsDirty = true;
      scheduleChange();
    }
    return summariseAuthoredRecord(record);
  }

  // -------------------------------------------------------------------------
  // Picking / ground rays
  // -------------------------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  /** World-space padding around a candidate group's Box3 for the forgiving pick path. */
  const PICK_BOX_PADDING = 0.1;
  /**
   * Fallback interactive box for a candidate group whose renderable Box3 is empty: a
   * 1.6 m box centred 0.9 m above the group anchor. A builder can legitimately emit no
   * geometry (quality tier trims everything, or a per-frame LOD manager that no world
   * update drives); such an object must still be selectable by its anchor, otherwise
   * "no collision volume" silently means "cannot be selected / removed in the editor".
   */
  const EMPTY_PICK_BOX_SIZE = 1.6;
  const EMPTY_PICK_BOX_LIFT = 0.9;
  const pickBox = new THREE.Box3();
  const pickBoxHit = new THREE.Vector3();
  const scratchVec = new THREE.Vector3();
  const scratchVec2 = new THREE.Vector3();
  const scratchPlane = new THREE.Plane();
  const CENTER_NDC = new THREE.Vector2(0, 0);
  /** Explicit world-space box driven into the selection BoxHelper (see `writeHelperBox`). */
  const helperBox = new THREE.Box3();

  /**
   * Fill `target` with the world-space box of `group`; an empty group falls back to the
   * small anchor interaction box so the object keeps a real pick volume (v2.1 §2).
   * @param {THREE.Object3D} group
   * @param {THREE.Box3} target
   * @returns {THREE.Box3} target
   */
  function selectionBoxFor(group, target) {
    target.setFromObject(group);
    if (!target.isEmpty()) return target;
    group.getWorldPosition(scratchVec);
    scratchVec.y += EMPTY_PICK_BOX_LIFT;
    return target.setFromCenterAndSize(scratchVec, scratchVec2.setScalar(EMPTY_PICK_BOX_SIZE));
  }

  /**
   * Write an explicit world-space Box3 into the selection BoxHelper's 8 corners.
   * `BoxHelper.setFromObject()` early-returns on an empty Box3, keeping a stale outline
   * from the previous selection — empty-bodied objects still need a readable highlight.
   * Corner order mirrors `THREE.BoxHelper.update()`.
   * @param {THREE.Box3} box
   */
  function writeHelperBox(box) {
    const position = helper && helper.geometry ? helper.geometry.attributes.position : null;
    if (!position) return;
    const min = box.min;
    const max = box.max;
    const array = position.array;
    array[0] = max.x; array[1] = max.y; array[2] = max.z;
    array[3] = min.x; array[4] = max.y; array[5] = max.z;
    array[6] = min.x; array[7] = min.y; array[8] = max.z;
    array[9] = max.x; array[10] = min.y; array[11] = max.z;
    array[12] = max.x; array[13] = max.y; array[14] = min.z;
    array[15] = min.x; array[16] = max.y; array[17] = min.z;
    array[18] = min.x; array[19] = min.y; array[20] = min.z;
    array[21] = max.x; array[22] = min.y; array[23] = min.z;
    position.needsUpdate = true;
    helper.geometry.computeBoundingSphere?.();
  }

  function updateRayFromEvent(event) {
    const camera = mapStage ? mapStage.debug.camera : null;
    if (!camera) return null;
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
    const width = rect ? rect.width : canvas.clientWidth || 1;
    const height = rect ? rect.height : canvas.clientHeight || 1;
    if (!(width > 0) || !(height > 0)) return null;
    const left = rect ? rect.left : 0;
    const top = rect ? rect.top : 0;
    pointerNdc.set(((event.clientX - left) / width) * 2 - 1, -(((event.clientY - top) / height) * 2 - 1));
    raycaster.setFromCamera(pointerNdc, camera);
    return camera;
  }

  /**
   * Hit-test both placement groups and authored-object groups.
   *
   * Fast path: a normal mesh raycast picks the visible geometry (unchanged v2 behaviour).
   * If that misses, a forgiving Box3 fallback (v2.1 spec §2) ray-intersects each candidate
   * group's world-space bounding box and returns the nearest one — sparse / no-collision
   * objects (`hero.aLongShade`, `hero.aPlatform`, flags, tree canopies) become clickable
   * and draggable instead of being unselectable. Tight padding keeps neighbouring objects
   * from stealing clicks, and truly empty space still returns null.
   *
   * @returns {{kind:'placement',index:number,point:THREE.Vector3|null}
   *   | {kind:'authored',id:string,point:THREE.Vector3|null} | null}
   */
  function pickTarget(event) {
    const camera = updateRayFromEvent(event);
    if (!camera) return null;
    /** @type {Array<{kind:'placement'|'authored', index?:number, id?:string, group:THREE.Group}>} */
    const candidates = [];
    for (let i = 0; i < records.length; i++) {
      const record = records[i];
      if (record && record.group) candidates.push({ kind: 'placement', index: i, group: record.group });
    }
    for (const record of authoredRecords) {
      if (record.group && !record.removed) candidates.push({ kind: 'authored', id: record.id, group: record.group });
    }
    if (!candidates.length) return null;
    let hits = [];
    try {
      hits = raycaster.intersectObjects(candidates.map((candidate) => candidate.group), true);
    } catch (error) {
      hits = [];
    }
    for (const hit of hits) {
      let node = hit.object;
      while (node && node.userData) {
        const placementKey = node.userData.mapEditorPlacementKey;
        if (placementKey !== undefined && placementKey !== null) {
          const index = findIndexByKey(placementKey);
          if (index !== null) {
            return { kind: 'placement', index, point: hit.point ? hit.point.clone() : null };
          }
        }
        const authoredId = node.userData.mapEditorAuthoredId;
        if (typeof authoredId === 'string' && authoredId) {
          const record = authoredRecord(authoredId);
          if (record && record.group) {
            return { kind: 'authored', id: authoredId, point: hit.point ? hit.point.clone() : null };
          }
        }
        node = node.parent;
      }
    }
    // ---------------------------------------------------- forgiving Box3 fallback
    let best = null;
    for (const candidate of candidates) {
      const group = candidate.group;
      if (!group) continue;
      try {
        group.updateWorldMatrix(true, true);
        pickBox.setFromObject(group);
      } catch (error) {
        continue;
      }
      if (pickBox.isEmpty()) {
        // No renderable geometry: anchor a small interactive box on the group origin so the
        // object stays selectable (and can be removed / reset) instead of being invisible
        // to the pointer. This path only runs when the mesh raycast missed the whole group.
        selectionBoxFor(group, pickBox);
      }
      pickBox.expandByScalar(PICK_BOX_PADDING);
      const point = raycaster.ray.intersectBox(pickBox, pickBoxHit);
      if (!point) continue;
      const distance = raycaster.ray.origin.distanceTo(point);
      if (!best || distance < best.distance) {
        best = { kind: candidate.kind, index: candidate.index, id: candidate.id, point: point.clone(), distance };
      }
    }
    if (!best) return null;
    return best.kind === 'placement'
      ? { kind: 'placement', index: best.index, point: best.point }
      : { kind: 'authored', id: best.id, point: best.point };
  }

  /** Intersect the pointer ray with the horizontal plane through `height`. */
  function planePoint(event, height) {
    const camera = updateRayFromEvent(event);
    if (!camera) return null;
    scratchPlane.setFromNormalAndCoplanarPoint(scratchVec.set(0, 1, 0), scratchVec2.set(0, height, 0));
    const hit = raycaster.ray.intersectPlane(scratchPlane, new THREE.Vector3());
    return hit || null;
  }

  /** Ground height at (x,z) — `world.groundHeight` on island maps, raycast else. */
  function groundHeightAt(x, z) {
    const current = world();
    if (!current) return 0;
    try {
      const height = sampleGroundHeight(current, x, z);
      return Number.isFinite(height) ? height : 0;
    } catch (error) {
      return 0;
    }
  }

  /**
   * Where the camera is looking on the ground — used as the spawn point for new
   * placements: raycast the crosshair against the terrain / collidable world
   * geometry, then fall back to the y=0 plane.
   * @returns {{x:number, z:number}}
   */
  function cameraGroundPoint() {
    const camera = mapStage ? mapStage.debug.camera : null;
    const current = world();
    if (camera) {
      raycaster.setFromCamera(CENTER_NDC, camera);
      const ctx = worldCtx();
      if (ctx && ctx.ground && ctx.ground.isObject3D) {
        const hit = raycaster.intersectObject(ctx.ground, false)[0];
        if (hit && hit.point) return { x: hit.point.x, z: hit.point.z };
      }
      if (current && Array.isArray(current.collideMeshes) && current.collideMeshes.length) {
        let hit = null;
        try {
          hit = raycaster.intersectObjects(current.collideMeshes, true)[0];
        } catch (error) {
          hit = null;
        }
        if (hit && hit.point) return { x: hit.point.x, z: hit.point.z };
      }
      scratchPlane.setFromNormalAndCoplanarPoint(scratchVec.set(0, 1, 0), scratchVec2.set(0, 0, 0));
      const planeHit = raycaster.ray.intersectPlane(scratchPlane, new THREE.Vector3());
      if (planeHit) return { x: planeHit.x, z: planeHit.z };
      // Camera is parallel to the ground: drop a point ~12 m ahead.
      camera.getWorldDirection(scratchVec);
      if (Math.abs(scratchVec.y) > 1e-4) {
        const distance = clamp((camera.position.y - 0) / -scratchVec.y, 1, 60);
        return { x: camera.position.x + scratchVec.x * distance, z: camera.position.z + scratchVec.z * distance };
      }
      return { x: camera.position.x + scratchVec.x * 12, z: camera.position.z + scratchVec.z * 12 };
    }
    return { x: 0, z: 0 };
  }

  /**
   * Ground point under an arbitrary screen position (drag-and-drop from the model
   * library): raycast the terrain / collidable geometry, then fall back to the
   * camera-centre point. Client coordinates come straight from a drop event.
   * @param {number} clientX
   * @param {number} clientY
   * @returns {{x:number, z:number}}
   */
  function groundPointAtScreen(clientX, clientY) {
    const camera = mapStage ? mapStage.debug.camera : null;
    if (!camera) return cameraGroundPoint();
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
    const width = rect ? rect.width : canvas.clientWidth || 1;
    const height = rect ? rect.height : canvas.clientHeight || 1;
    if (!(width > 0) || !(height > 0)) return cameraGroundPoint();
    const left = rect ? rect.left : 0;
    const top = rect ? rect.top : 0;
    pointerNdc.set(((clientX - left) / width) * 2 - 1, -(((clientY - top) / height) * 2 - 1));
    raycaster.setFromCamera(pointerNdc, camera);
    const current = world();
    const ctx = worldCtx();
    if (ctx && ctx.ground && ctx.ground.isObject3D) {
      const hit = raycaster.intersectObject(ctx.ground, false)[0];
      if (hit && hit.point) return { x: hit.point.x, z: hit.point.z };
    }
    if (current && Array.isArray(current.collideMeshes) && current.collideMeshes.length) {
      let hit = null;
      try {
        hit = raycaster.intersectObjects(current.collideMeshes, true)[0];
      } catch (error) {
        hit = null;
      }
      if (hit && hit.point) return { x: hit.point.x, z: hit.point.z };
    }
    scratchPlane.setFromNormalAndCoplanarPoint(scratchVec.set(0, 1, 0), scratchVec2.set(0, 0, 0));
    const planeHit = raycaster.ray.intersectPlane(scratchPlane, new THREE.Vector3());
    if (planeHit) return { x: planeHit.x, z: planeHit.z };
    return cameraGroundPoint();
  }

  // -------------------------------------------------------------------------
  // Public placement operations
  // -------------------------------------------------------------------------
  /**
   * Add a placement (ground-snapped, yaw 0, scale 1) and select it.
   * Without `point` it lands where the camera crosshair hits the ground; the
   * library drag-and-drop path passes the drop point explicitly.
   * Returns a copy of the new placement (`{model,x,y,z,ry,s}`).
   * @param {string} [modelId] placeable model id (defaults to the first catalog entry)
   * @param {{x:number,z:number}|null} [point] optional ground point in world metres
   */
  function addPlacement(modelId, point = null) {
    if (disposed || !ready) throw new Error('[map-editor] stage is not ready');
    const resolvedId = modelById.has(modelId) ? modelId : models.length ? models[0].id : null;
    if (!resolvedId) throw new Error('[map-editor] no placeable models available');
    const ground = point && Number.isFinite(point.x) && Number.isFinite(point.z) ? point : cameraGroundPoint();
    const x = round(clamp(ground.x, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
    const z = round(clamp(ground.z, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
    const placement = {
      key: nextKey++,
      model: resolvedId,
      x,
      y: round(groundHeightAt(x, z), ROUND_POSITION),
      z,
      ry: 0,
      s: DEFAULT_SCALE,
    };
    placements.push(placement);
    records.push({ key: placement.key, group: buildGroup(placement) });
    placementsDirty = true;
    selected = { kind: 'placement', index: placements.length - 1 };
    refreshHelper();
    notifySelection();
    scheduleChange({ placementsChanged: true });
    return serverShape(placement);
  }

  /**
   * Drag-and-drop entry point: place a model on the ground under a screen point
   * (the model library uses HTML5 drag & drop onto the viewport).
   * @param {string} modelId
   * @param {number} clientX viewport-relative drop x (client px)
   * @param {number} clientY viewport-relative drop y (client px)
   * @returns {{model:string,x:number,y:number,z:number,ry:number,s:number}}
   */
  function addPlacementAtScreen(modelId, clientX, clientY) {
    return addPlacement(modelId, groundPointAtScreen(clientX, clientY));
  }

  /**
   * Partially update a placement. Only provided `{x,y,z,ry,s[,model]}` fields
   * change; numbers are validated / clamped exactly like the server schema.
   * Keeps the THREE.Group transform, the selection BoxHelper and dirty state in sync.
   * @param {number} index placement index
   * @param {object} patch partial placement
   * @returns {{model:string,x:number,y:number,z:number,ry:number,s:number}} updated copy
   */
  function updatePlacement(index, patch) {
    if (disposed) throw new Error('[map-editor] stage is disposed');
    if (!Number.isInteger(index) || index < 0 || index >= placements.length) {
      throw new Error(`[map-editor] updatePlacement: no placement at index ${index}`);
    }
    const placement = placements[index];
    const clean = sanitizePatch(patch);
    let changed = false;
    let rebuild = false;

    if (clean.model && clean.model !== placement.model) {
      if (!modelById.has(clean.model)) {
        throw new Error(`[map-editor] updatePlacement: unknown model "${clean.model}"`);
      }
      placement.model = clean.model;
      changed = true;
      rebuild = true;
    }
    for (const field of ['x', 'y', 'z', 'ry', 's']) {
      if (clean[field] === undefined) continue;
      if (placement[field] !== clean[field]) {
        placement[field] = clean[field];
        changed = true;
      }
    }
    if (!changed) return serverShape(placement);

    const record = records[index];
    if (rebuild) {
      if (record) disposeRecord(record);
      const group = buildGroup(placement);
      records[index] = { key: placement.key, group };
    } else if (record && record.group) {
      applyTransform(record.group, placement);
    }
    if (selected && selected.kind === 'placement' && selected.index === index) refreshHelper();
    updateHelper();
    placementsDirty = true;
    scheduleChange({ placementsChanged: true });
    return serverShape(placement);
  }

  /** Convenience move used by tests/automation: `{x?, y?, z?}` partial move. */
  function movePlacement(index, position = {}) {
    const patch = {};
    if (Object.prototype.hasOwnProperty.call(position, 'x')) patch.x = position.x;
    if (Object.prototype.hasOwnProperty.call(position, 'y')) patch.y = position.y;
    if (Object.prototype.hasOwnProperty.call(position, 'z')) patch.z = position.z;
    return updatePlacement(index, patch);
  }

  /** Delete a placement; `null`/`undefined` deletes the current placement selection. */
  function removePlacement(index = selectedPlacementIndex()) {
    if (disposed) return null;
    const target = Number.isInteger(index) ? index : selectedPlacementIndex();
    if (!Number.isInteger(target) || target < 0 || target >= placements.length) return null;
    placements.splice(target, 1);
    disposeRecord(records[target]);
    records.splice(target, 1);
    if (selected && selected.kind === 'placement') {
      if (selected.index === target) selected = null;
      else if (selected.index > target) selected = { kind: 'placement', index: selected.index - 1 };
    }
    placementsDirty = true;
    refreshHelper();
    notifySelection();
    scheduleChange({ placementsChanged: true });
    return null;
  }

  /** Select a placement index (or null to clear); legacy numeric API. */
  function select(index) {
    if (disposed) return null;
    const next = Number.isInteger(index) && index >= 0 && index < placements.length ? index : null;
    const nextSelection = next === null ? null : { kind: 'placement', index: next };
    if (sameSelection(selected, nextSelection)) {
      refreshHelper();
      return selectedPlacementIndex();
    }
    selected = nextSelection;
    refreshHelper();
    notifySelection();
    reportStatus();
    return selectedPlacementIndex();
  }

  /** Ground-snap a placement (defaults to the selection) to `sampleGroundHeight`. */
  function snapPlacement(index = selectedPlacementIndex()) {
    const target = Number.isInteger(index) ? index : selectedPlacementIndex();
    if (!Number.isInteger(target) || !placements[target]) return null;
    const placement = placements[target];
    return updatePlacement(target, { y: round(groundHeightAt(placement.x, placement.z), ROUND_POSITION) });
  }

  /** Rotate a placement around Y by a delta in radians (default: selection). */
  function rotatePlacement(index = selectedPlacementIndex(), delta = ROTATE_STEP) {
    const target = Number.isInteger(index) ? index : selectedPlacementIndex();
    if (!Number.isInteger(target) || !placements[target]) return null;
    if (!Number.isFinite(delta)) return serverShape(placements[target]);
    return updatePlacement(target, { ry: placements[target].ry + delta });
  }

  /** Duplicate a placement (default: selection) slightly offset, and select it. */
  function duplicatePlacement(index = selectedPlacementIndex()) {
    if (disposed || !ready) return null;
    const target = Number.isInteger(index) ? index : selectedPlacementIndex();
    if (!Number.isInteger(target) || !placements[target]) return null;
    const source = placements[target];
    const placement = {
      key: nextKey++,
      model: source.model,
      x: round(clamp(source.x + 0.8, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION),
      y: source.y,
      z: source.z,
      ry: source.ry,
      s: source.s,
    };
    placements.push(placement);
    records.push({ key: placement.key, group: buildGroup(placement) });
    placementsDirty = true;
    selected = { kind: 'placement', index: placements.length - 1 };
    refreshHelper();
    notifySelection();
    scheduleChange({ placementsChanged: true });
    return serverShape(placement);
  }

  /** Five-field copies of every placement (the file/API shape). */
  function getPlacements() {
    return placements.map(serverShape);
  }

  function isDirty() {
    return placementsDirty || editsDirty;
  }

  // -------------------------------------------------------------------------
  // Save / revert (memory-only edits until save — spec §5.2 / §6.2)
  // -------------------------------------------------------------------------
  async function save() {
    if (disposed) throw new Error('[map-editor] stage is disposed');
    if (saving) throw new Error('[map-editor] save already in progress');
    if (!mapIdValue) throw new Error('[map-editor] no map loaded');
    saving = true;
    lastSaveError = null;
    reportStatus();
    try {
      const wantEdits = editsDirty;
      const wantPlacements = placementsDirty;
      let editsResult = null;
      let placementsResult = null;

      if (wantEdits) {
        editsResult = await saveEdits(mapIdValue, getEdits());
        editsDirty = false;
      }
      if (wantPlacements) {
        const payload = placements.map(roundPlacement);
        placementsResult = await savePlacements(mapIdValue, payload);
        // Adopt the rounded/serialised numbers so memory matches the file on disk.
        for (let i = 0; i < placements.length; i++) {
          Object.assign(placements[i], payload[i]);
          applyTransform(records[i] ? records[i].group : null, placements[i]);
        }
        placementsDirty = false;
      }
      refreshHelper();
      saving = false;
      lastSave = {
        edits: editsResult,
        placements: placementsResult,
        savedAt: new Date().toISOString(),
      };
      notifySave(true, { edits: editsResult, placements: placementsResult });
      notifyPlacements();
      reportStatus();
      return { edits: editsResult, placements: placementsResult };
    } catch (error) {
      saving = false;
      lastSaveError = messageOf(error);
      notifySave(false, error instanceof Error ? error : new Error(lastSaveError));
      reportStatus();
      throw error;
    }
  }

  async function revert() {
    if (disposed) throw new Error('[map-editor] stage is disposed');
    if (reverting) throw new Error('[map-editor] revert already in progress');
    if (!mapIdValue) throw new Error('[map-editor] no map loaded');
    reverting = true;
    cancelDrag();
    cancelScheduledChange();
    reportStatus();
    try {
      const [editsLoaded, placementsLoaded] = await Promise.all([
        fetchEdits(mapIdValue),
        fetchPlacements(mapIdValue),
      ]);
      if (disposed) throw new Error('[map-editor] stage is disposed');
      selected = null;
      adoptPlacements(placementsLoaded.placements);
      // Instant reconcile: base-object groups never change for one loaded map.
      reconcileAuthored(editsLoaded);
      placementsDirty = false;
      editsDirty = false;
      lastSaveError = null;
      refreshHelper();
      notifySelection();
      notifyPlacements();
      reportStatus();
      return {
        edits: editsLoaded.edits,
        extras: editsLoaded.extras,
        placements: placementsLoaded.placements,
      };
    } finally {
      reverting = false;
    }
  }

  // -------------------------------------------------------------------------
  // Pointer interaction (forwarded by map-stage.js interaction hooks)
  // -------------------------------------------------------------------------
  /**
   * @type {null|{pointerId:number, kind:'placement'|'authored', index?:number, id?:string,
   *   planeHeight:number, start:THREE.Vector3, startX:number, startZ:number,
   *   startClientX:number, startClientY:number, moved:boolean}}
   */
  let drag = null;
  /** @type {null|{pointerId:number, x:number, y:number}} */
  let pendingEmptyClick = null;

  function cancelDrag() {
    if (!drag) return;
    releasePointerCapture(drag.pointerId);
    drag = null;
    canvas.style.cursor = 'grab';
  }

  function releasePointerCapture(pointerId) {
    try {
      if (canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
    } catch (error) {
      /* best effort */
    }
  }

  function startDrag(event, hit) {
    const pointerId = event.pointerId;
    if (hit.kind === 'placement') {
      const placement = placements[hit.index];
      if (!placement) return false;
      const start = planePoint(event, placement.y);
      drag = {
        pointerId,
        kind: 'placement',
        index: hit.index,
        planeHeight: placement.y,
        start: start || new THREE.Vector3(placement.x, placement.y, placement.z),
        startX: placement.x,
        startZ: placement.z,
        startClientX: event.clientX,
        startClientY: event.clientY,
        moved: false,
      };
    } else {
      const record = authoredRecord(hit.id);
      if (!record || record.removed) return false;
      const start = planePoint(event, record.current.y);
      drag = {
        pointerId,
        kind: 'authored',
        id: record.id,
        planeHeight: record.current.y,
        start: start || new THREE.Vector3(record.current.x, record.current.y, record.current.z),
        startX: record.current.x,
        startZ: record.current.z,
        startClientX: event.clientX,
        startClientY: event.clientY,
        moved: false,
      };
    }
    try {
      canvas.setPointerCapture?.(pointerId);
    } catch (error) {
      /* best effort */
    }
    canvas.style.cursor = 'grabbing';
    return true;
  }

  function onPointerDown(event) {
    if (!active || disposed || !ready) return false;
    if (event.pointerType === 'mouse' && event.button !== 0) return false;
    if (isTypingTarget(event.target)) return false;
    const hit = pickTarget(event);
    if (hit) {
      if (hit.kind === 'placement') select(hit.index);
      else selectAuthored(hit.id);
      const started = startDrag(event, hit);
      return Boolean(started) || true; // swallow: no camera look for this gesture
    }
    // Empty space: remember the click so pointerup can deselect when it was not
    // a camera-look drag (the map stage handles the look itself).
    pendingEmptyClick = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    return false;
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return false;
    const point = planePoint(event, drag.planeHeight);
    if (!point) return true;
    const dx = point.x - drag.start.x;
    const dz = point.z - drag.start.z;
    const nextX = round(clamp(drag.startX + dx, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
    const nextZ = round(clamp(drag.startZ + dz, PLACEMENT_MIN, PLACEMENT_MAX), ROUND_POSITION);
    const screenTravel = Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY);
    if (screenTravel >= DRAG_THRESHOLD_PX) drag.moved = true;
    if (drag.kind === 'placement') {
      const placement = placements[drag.index];
      if (!placement) return true;
      if (placement.x === nextX && placement.z === nextZ) return true;
      updatePlacement(drag.index, { x: nextX, z: nextZ });
      return true;
    }
    const record = authoredRecord(drag.id);
    if (!record || record.removed) return true;
    if (record.current.x === nextX && record.current.z === nextZ) return true;
    updateAuthored(record.id, { x: nextX, z: nextZ });
    return true;
  }

  function onPointerUp(event) {
    if (drag && (typeof event.pointerId !== 'number' || event.pointerId === drag.pointerId)) {
      releasePointerCapture(drag.pointerId);
      drag = null;
      canvas.style.cursor = 'grab';
      return true;
    }
    if (pendingEmptyClick) {
      const pending = pendingEmptyClick;
      pendingEmptyClick = null;
      const travel = Math.hypot(event.clientX - pending.x, event.clientY - pending.y);
      if (travel < DRAG_THRESHOLD_PX) select(null);
    }
    return false;
  }

  function onDeactivate() {
    pendingEmptyClick = null;
    cancelDrag();
  }

  const interaction = {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onDeactivate,
  };

  // -------------------------------------------------------------------------
  // Keyboard shortcuts (Delete / [ ] / G / Esc / Ctrl+S / Ctrl+D)
  // -------------------------------------------------------------------------
  function onKeyDown(event) {
    if (!active || disposed) return;
    if (isTypingTarget(event.target)) return;
    const code = event.code || '';
    if ((event.ctrlKey || event.metaKey) && code === 'KeyS') {
      event.preventDefault?.();
      void save().catch(() => {
        /* the UI is informed through onSaveResult */
      });
      return;
    }
    if ((event.ctrlKey || event.metaKey) && code === 'KeyD') {
      // v2.1 spec §3: quick duplicate for the current selection (placement OR authored).
      event.preventDefault?.();
      if (selected && selected.kind === 'placement') {
        duplicatePlacement(selected.index);
      } else if (selected && selected.kind === 'authored') {
        const record = authoredRecord(selected.id);
        if (record && !record.removed && record.supports && record.supports.duplicate) {
          duplicateAuthored(record.id);
        }
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (code === 'Escape') {
      if (drag) cancelDrag();
      else select(null);
      event.preventDefault?.();
      return;
    }
    if (code === 'Delete' || code === 'Backspace') {
      if (selected && selected.kind === 'placement') {
        event.preventDefault?.();
        removePlacement(selected.index);
      } else if (selected && selected.kind === 'authored') {
        event.preventDefault?.();
        removeAuthored(selected.id);
      }
      return;
    }
    if (code === 'BracketLeft' || code === 'BracketRight') {
      event.preventDefault?.();
      const delta = code === 'BracketLeft' ? -ROTATE_STEP : ROTATE_STEP;
      const authored = selectedAuthoredId();
      if (authored) {
        const record = authoredRecord(authored);
        if (record && record.supports && record.supports.yaw && !record.removed) {
          updateAuthored(record.id, { ry: record.current.ry + delta });
        }
      } else {
        rotatePlacement(selectedPlacementIndex(), delta);
      }
      return;
    }
    if (code === 'KeyG') {
      event.preventDefault?.();
      if (!selectedAuthoredId()) snapPlacement(selectedPlacementIndex());
    }
  }

  function onWindowBlur() {
    pendingEmptyClick = null;
    cancelDrag();
  }

  // -------------------------------------------------------------------------
  // Map reference / boot: world (without editable builders) -> authored groups ->
  // placements from the API -> ready
  // -------------------------------------------------------------------------
  let bootPromise = null;

  /** Resolve the requested map id against the registry and read its format. */
  function resolveMapReference(requested) {
    let maps = [];
    try {
      maps = listMaps();
    } catch (error) {
      console.warn('[map-editor] map registry unavailable', error);
    }
    const known = new Map((Array.isArray(maps) ? maps : []).map((entry) => [entry.id, entry]));
    const wanted =
      typeof requested === 'string' && requested.trim() && known.has(requested.trim())
        ? requested.trim()
        : known.has(DEFAULT_MAP_ID)
          ? DEFAULT_MAP_ID
          : Array.isArray(maps) && maps.length
            ? maps[0].id
            : null;
    const manifest = wanted ? known.get(wanted) : null;
    return { id: wanted, format: typeof manifest?.format === 'string' ? manifest.format : '' };
  }

  /** Fetch edits; a missing v2 route degrades to "no edits" so v1 QA keeps working. */
  async function fetchEditsSafe(id) {
    try {
      return { ok: true, value: await fetchEdits(id) };
    } catch (error) {
      console.warn('[map-editor] edits API unavailable — starting with an empty overlay', error);
      return { ok: false, error };
    }
  }

  async function fetchPlacementsSafe(id) {
    try {
      return { ok: true, value: await fetchPlacements(id) };
    } catch (error) {
      return { ok: false, error };
    }
  }

  async function boot() {
    booting = true;
    loading = true;
    ready = false;
    bootError = null;
    reportProgress(0, 'PREPARING MAP');
    try {
      const reference = resolveMapReference(mapId);
      if (!reference.id) throw new Error('[map-editor] no registered map available');
      mapIdValue = reference.id;
      mapFormat = formatKeyOf({ format: reference.format });
      categoriesForMap = editableCategoriesForFormat(reference.format || reference.id);
      categoryById = new Map(categoriesForMap.map((category) => [category.id, category]));
      /** Builder units this stage rebuilds per instance (`EDITABLE_BUILDERS` is the universe). */
      const skipBuilders = new Set(
        categoriesForMap
          .map((category) => category.builder)
          .filter((builder) => typeof builder === 'string' && EDITABLE_BUILDERS.has(builder))
      );

      // Start the two API reads now — they overlap with the expensive world build.
      const collectionsPromise = Promise.all([
        fetchEditsSafe(reference.id),
        fetchPlacementsSafe(reference.id),
      ]);

      mapStage = createMapStage({
        canvas,
        quality,
        worldOptions: {
          skipPlacements: true,
          skipEdits: true,
          skipBuilders,
        },
        interaction,
        // Open (and R-reset) on a 45° overview of the whole map instead of the
        // player's eye-level spawn; editors start by looking at the layout.
        overview: { distanceFactor: 0.5, maxDistance: 160 },
        onProgress: (progress, label) => reportProgress(progress, label),
        onFrame: () => reportStatus(),
        onError: (error) => {
          if (disposed) return;
          bootError = messageOf(error);
          reportError(error);
          reportStatus();
        },
      });
      // Keep the render loop stopped for the whole boot: createWorld()/the authored
      // rebuild already yield frames, and rendering a half-built 500-call scene on a
      // software rasterizer doubled the boot time. The loading overlay covers the canvas.
      mapStage.setActive(false);

      reportProgress(0.02, 'BUILDING WORLD');
      const worldStartedAt = performance.now();
      const summary = await mapStage.loadMap(reference.id);
      bootTimings.worldMs = Math.round(performance.now() - worldStartedAt);
      if (disposed) return;
      mapIdValue = summary.id;
      mapName = summary.name || summary.id;
      mapStyle = summary.style || null;
      mapFormat = formatKeyOf(summary);
      categoriesForMap = editableCategoriesForFormat(summary.format || reference.format);
      categoryById = new Map(categoriesForMap.map((category) => [category.id, category]));
      const [editsResult, placementsResult] = await collectionsPromise;
      if (disposed) return;
      if (!placementsResult.ok) throw placementsResult.error;
      const editsPayload = editsResult.ok ? editsResult.value : { version: 1, edits: [], extras: [] };

      reportProgress(0.9, 'PREPARING ORIGINAL OBJECTS');
      const authoredStartedAt = performance.now();
      // Suspend the render loop while the ~190–260 authored groups are rebuilt: each
      // chunk yielded a frame before, and re-rendering the growing scene on a software
      // rasterizer dominated the boot time. Drawing resumes right after the build.
      if (mapStage) mapStage.setActive(false);
      try {
        buildDecorationGroups();
        await rebuildAuthored(editsPayload, {
          progressFrom: 0.9,
          progressTo: 0.99,
          label: 'REBUILDING ORIGINAL OBJECTS',
        });
      } finally {
        bootTimings.authoredMs = Math.round(performance.now() - authoredStartedAt);
      }
      if (disposed) return;

      reportProgress(0.995, 'LOADING PLACEMENTS');
      const placementsStartedAt = performance.now();
      adoptPlacements(placementsResult.value.placements);
      bootTimings.placementsMs = Math.round(performance.now() - placementsStartedAt);
      selected = null;
      placementsDirty = false;
      editsDirty = false;

      ready = true;
      loading = false;
      booting = false;
      applyStageActive();
      reportProgress(1, 'EDITOR READY');
      notifySelection();
      notifyPlacements();
      reportStatus();
    } catch (error) {
      if (disposed) return;
      booting = false;
      loading = false;
      ready = false;
      bootError = messageOf(error);
      reportError(error);
      reportStatus();
    }
  }

  // -------------------------------------------------------------------------
  // Public controls
  // -------------------------------------------------------------------------
  function setActive(next) {
    active = Boolean(next);
    applyStageActive();
    if (!active) {
      pendingEmptyClick = null;
      cancelDrag();
    }
    if (active) reportStatus();
  }

  function resize() {
    mapStage?.resize();
  }

  function setSpeed(value) {
    return mapStage ? mapStage.setSpeed(value) : null;
  }

  function resetCamera() {
    mapStage?.resetCamera();
    reportStatus();
  }

  /**
   * Switch the viewport look (delegated to the map stage: 'game' renders through
   * the shipping post stack, 'raw' bypasses it). Editors need both: GAME for
   * layout/colour judgement, RAW for geometry or pipeline debugging.
   * @param {'game'|'raw'} mode
   * @returns {'game'|'raw'|null} the applied mode (null before the stage exists)
   */
  function setLookMode(mode) {
    const applied = mapStage ? mapStage.setLookMode(mode) : null;
    reportStatus();
    return applied;
  }

  // -------------------------------------------------------------------------
  // State snapshot (HUD / automation probes) — spec §5.2 + §6.2 fields
  // -------------------------------------------------------------------------
  const cachedModels = models.map((entry) => ({
    id: entry.id,
    label: entry.label,
    group: entry.group,
  }));

  function state() {
    const stageState = mapStage ? mapStage.state() : null;
    const camera = mapStage ? mapStage.debug.camera : null;
    const position = camera ? camera.position : null;
    const selection = selected
      ? selected.kind === 'placement'
        ? { kind: 'placement', index: selected.index }
        : { kind: 'authored', id: selected.id }
      : null;
    return {
      ready,
      booting,
      loading,
      mapId: mapIdValue,
      mapName,
      mapFormat,
      style: mapStyle,
      // Placement layer (legacy contract)
      placements: getPlacements(),
      selectedIndex: selectedPlacementIndex(),
      // Selection union (v2)
      selected: selection,
      selectedAuthoredId: selectedAuthoredId(),
      // Memory overlay state
      dirty: isDirty(),
      placementsDirty,
      editsDirty,
      saving,
      reverting,
      calls: stageState ? stageState.calls : 0,
      triangles: stageState ? stageState.triangles : 0,
      fps: stageState ? stageState.fps : 0,
      lastSave,
      // HUD / automation extras
      models: cachedModels,
      /** Number of built placement groups (=== placements unless a build failed). */
      placementGroups: records.filter((record) => record && record.group).length,
      /** Authored-object counters (spec §6.2: total / editable / edited / removed / extras). */
      authored: authoredCounts(),
      /** Number of built authored groups (records whose builder failed do not count). */
      authoredGroups: authoredRecords.filter((record) => record && record.group).length,
      error: bootError,
      bootTimings: { ...bootTimings },
      lastSaveError,
      speed: stageState ? stageState.speed : null,
      /** How the viewport is imaged: 'game' (shipping post stack) | 'raw'. */
      look: stageState ? stageState.look : 'game',
      postfx: stageState ? Boolean(stageState.postfx) : false,
      position: position
        ? [round(position.x, 3), round(position.y, 3), round(position.z, 3)]
        : [0, 0, 0],
      yaw: stageState ? stageState.yaw : 0,
      pitch: stageState ? stageState.pitch : 0,
      active,
    };
  }

  // -------------------------------------------------------------------------
  // Teardown
  // -------------------------------------------------------------------------
  function dispose() {
    if (disposed) return;
    disposed = true;
    active = false;
    cancelScheduledChange();
    cancelDrag();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('blur', onWindowBlur);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
    disposeAuthoredGroups();
    disposeDecorationGroups();
    for (const record of records) disposeRecord(record);
    records = [];
    placements = [];
    if (helper) {
      if (helper.parent) helper.parent.remove(helper);
      try {
        helper.geometry?.dispose?.();
        helper.material?.dispose?.();
      } catch (error) {
        /* best effort */
      }
      helper = null;
    }
    if (mapStage) {
      try {
        mapStage.dispose();
      } catch (error) {
        console.warn('[map-editor] map stage dispose failed', error);
      }
      mapStage = null;
    }
    if (typeof window !== 'undefined' && window.__mapEditor === controller) {
      try {
        delete window.__mapEditor;
      } catch (error) {
        window.__mapEditor = null;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Controller
  // -------------------------------------------------------------------------
  const controller = {
    /** Placeable models: [{ id, label, group }] (MODEL_CATALOG world entries). */
    models: cachedModels,
    /** Last fatal boot / world error message (null when healthy); probe-friendly. */
    get bootError() {
      return bootError;
    },
    state,
    // ------------------------------------------------------------- placements
    addPlacement,
    addPlacementAtScreen,
    updatePlacement,
    movePlacement,
    removePlacement,
    duplicatePlacement,
    snapPlacement,
    rotatePlacement,
    select,
    getPlacements,
    // ------------------------------------------------------- authored objects
    /** UI-facing record summaries (`{id,categoryId,index,label,x,y,z,ry,s,supports,removed,extra,edited}`). */
    getAuthored,
    /** `{version, edits, extras}` the next PUT would write (also exposes pristine targets). */
    getEdits,
    selectAuthored,
    updateAuthored,
    removeAuthored,
    duplicateAuthored,
    resetAuthored,
    // -------------------------------------------------------------- lifecycle
    isDirty,
    save,
    revert,
    setActive,
    resize,
    setSpeed,
    setLookMode,
    resetCamera,
    dispose,
    debug: {
      get THREE() {
        return THREE;
      },
      get camera() {
        return mapStage ? mapStage.debug.camera : null;
      },
      get scene() {
        return scene();
      },
      get renderer() {
        return mapStage ? mapStage.debug.renderer : null;
      },
      get world() {
        return world();
      },
      get mapStage() {
        return mapStage;
      },
      get helper() {
        return helper;
      },
      get drag() {
        return drag;
      },
      get records() {
        return records;
      },
      get authoredRecords() {
        return authoredRecords;
      },
      get authoredDecoration() {
        return authoredDecoration;
      },
      get categories() {
        return categoriesForMap;
      },
      get skipBuilders() {
        return categoriesForMap
          .map((category) => category.builder)
          .filter((builder) => typeof builder === 'string' && EDITABLE_BUILDERS.has(builder));
      },
      /** Wait for the initial boot (tests can also poll `state().ready`). */
      get bootPromise() {
        return bootPromise;
      },
    },
  };

  // Exposed in both normal and automation modes (spec §5.2 / §6.2 automation contract).
  if (typeof window !== 'undefined') window.__mapEditor = controller;

  // Keyboard listeners attach immediately; `active` gates the shortcuts.
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('blur', onWindowBlur);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);

  bootPromise = boot();
  return controller;
}
