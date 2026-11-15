/**
 * SANDSTRIKE // DEV MAP EDITOR STAGE
 *
 * Framework-free WebGL stage for the dev-tools MAP EDITOR (v1: placement
 * editing only — spec `dev_tools/MAP_EDITOR_SPEC.md` §5). It reuses the real
 * map viewer stage (`stage/map-stage.js`): the world is built through the same
 * `createWorld()` path with `{ skipPlacements: true }`, then every placement is
 * instantiated with `buildPlacementGroup()` from `src/world/placements.js` — the
 * exact builder the game/runtime uses, so the editor is WYSIWYG.
 *
 * Edits live in memory only; `save()` is the single write path (PUT through
 * `api/editor-client.js`). `revert()` re-reads the server copy and discards the
 * in-memory state.
 *
 * Interaction (left mouse button):
 *   - click a placement                        -> select (orange BoxHelper)
 *   - drag a placement                         -> move on the horizontal plane
 *   - drag empty space                         -> free-fly camera look (viewer)
 *   - click empty space                        -> deselect
 *   - Del / Backspace                          -> delete the selection
 *   - [ / ]                                    -> rotate 15°
 *   - G                                        -> snap to ground
 *   - Esc                                      -> cancel drag / deselect
 *   - Ctrl+S / Cmd+S                           -> save through the editor API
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
} from '../../../../src/world/placements.js';
import { fetchPlacements, savePlacements, roundPlacement } from '../api/editor-client.js';

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------
/** Keyboard rotate step for `[` / `]` (15°). */
const ROTATE_STEP = Math.PI / 12;
/** Pointer travel (px) that turns a click into a drag. */
const DRAG_THRESHOLD_PX = 4;
/** Placement limits mirrored from src/world/placements.js (spec §2). */
const PLACEMENT_MIN = -500;
const PLACEMENT_MAX = 500;
const SCALE_MIN = 0.05;
const SCALE_MAX = 10;
const DEFAULT_SCALE = 1;
/** Highlight colour (dev-tools "hot" orange). */
const SELECT_COLOR = 0xff8a3c;
const ROUND_POSITION = 3;
const ROUND_YAW = 4;
const ROUND_SCALE = 3;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const finite = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const messageOf = (error) => String((error && error.message) || error || 'unknown error');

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
 * Create the map editor stage (synchronous — the world build runs in the returned
 * controller's internal boot promise; `state().ready` flips when it is usable).
 *
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas canvas the renderer draws into
 * @param {string} [options.quality] one of src/world/quality.js ids (default 'high')
 * @param {string} [options.mapId] registered map id to edit (default: world default)
 * @param {(progress:number, label:string)=>void} [options.onProgress]
 * @param {(error:Error)=>void} [options.onError] fatal boot / world errors
 * @param {(index:number|null)=>void} [options.onSelectionChange]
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
  let ready = false;
  let loading = false;
  let booting = false;
  let bootError = null;

  let mapStage = null;
  let mapIdValue = typeof mapId === 'string' ? mapId : null;
  let mapName = null;
  let mapStyle = null;

  /** @type {Array<{key:number, model:string, x:number, y:number, z:number, ry:number, s:number}>} */
  let placements = [];
  /** @type {Array<{key:number, group:THREE.Group|null}>} parallel to placements */
  let records = [];
  let selectedIndex = null;
  let dirty = false;
  let saving = false;
  let reverting = false;
  let lastSave = null;
  let lastSaveError = null;
  let nextKey = 1;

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
    safeCall(onSelectionChange, selectedIndex);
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
  // Selection highlight (BoxHelper around the selected placement group)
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

  function refreshHelper() {
    if (selectedIndex === null) {
      if (helper) helper.visible = false;
      helperObject = null;
      return;
    }
    const record = records[selectedIndex];
    const group = record ? record.group : null;
    if (!group) {
      if (helper) helper.visible = false;
      helperObject = null;
      return;
    }
    const box = ensureHelper();
    if (!box) return;
    box.setFromObject(group);
    helperObject = group;
    box.visible = true;
  }

  function updateHelper() {
    if (!helper || !helper.visible || !helperObject) return;
    helper.setFromObject(helperObject);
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
    if (selectedIndex !== null && !records[selectedIndex]) {
      selectedIndex = null;
      notifySelection();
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
  // rAF-throttled placements-changed callback (keep React cheap while dragging)
  // -------------------------------------------------------------------------
  let placementsRaf = 0;
  let placementsPending = false;

  function flushPlacementsChange() {
    if (!placementsPending) return;
    placementsPending = false;
    notifyPlacements();
  }

  function schedulePlacementsChange() {
    placementsPending = true;
    if (placementsRaf || disposed) return;
    if (typeof requestAnimationFrame !== 'function') {
      placementsRaf = setTimeout(() => {
        placementsRaf = 0;
        flushPlacementsChange();
        reportStatus();
      }, 16);
      return;
    }
    placementsRaf = requestAnimationFrame(() => {
      placementsRaf = 0;
      flushPlacementsChange();
      reportStatus();
    });
  }

  function cancelScheduledChange() {
    if (!placementsRaf) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(placementsRaf);
    clearTimeout(placementsRaf);
    placementsRaf = 0;
  }

  // -------------------------------------------------------------------------
  // Picking / ground rays
  // -------------------------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  const scratchVec = new THREE.Vector3();
  const scratchVec2 = new THREE.Vector3();
  const scratchPlane = new THREE.Plane();
  const CENTER_NDC = new THREE.Vector2(0, 0);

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
   * Hit-test the placements (not the rest of the world).
   * @returns {{index:number, point:THREE.Vector3}|null}
   */
  function pickPlacement(event) {
    const camera = updateRayFromEvent(event);
    if (!camera) return null;
    const groups = records.map((record) => record.group).filter(Boolean);
    if (!groups.length) return null;
    let hits = [];
    try {
      hits = raycaster.intersectObjects(groups, true);
    } catch (error) {
      return null;
    }
    if (!hits.length) return null;
    let node = hits[0].object;
    while (node && (node.userData === undefined || node.userData.mapEditorPlacementKey === undefined)) {
      node = node.parent;
    }
    if (!node) return null;
    const index = findIndexByKey(node.userData.mapEditorPlacementKey);
    if (index === null) return null;
    return { index, point: hits[0].point ? hits[0].point.clone() : null };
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
    dirty = true;
    selectedIndex = placements.length - 1;
    refreshHelper();
    notifySelection();
    schedulePlacementsChange();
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
   * Keeps the THREE.Group transform, the selection BoxHelper and `dirty` in sync.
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
    if (index === selectedIndex) refreshHelper();
    updateHelper();
    dirty = true;
    schedulePlacementsChange();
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

  /** Delete a placement; `null`/`undefined` deletes the current selection. */
  function removePlacement(index = selectedIndex) {
    if (disposed) return null;
    const target = Number.isInteger(index) ? index : selectedIndex;
    if (!Number.isInteger(target) || target < 0 || target >= placements.length) return null;
    const [removed] = placements.splice(target, 1);
    disposeRecord(records[target]);
    records.splice(target, 1);
    if (selectedIndex !== null) {
      if (selectedIndex === target) selectedIndex = null;
      else if (selectedIndex > target) selectedIndex -= 1;
    }
    dirty = true;
    refreshHelper();
    notifySelection();
    schedulePlacementsChange();
    return removed ? serverShape(removed) : null;
  }

  /** Select a placement index (or null to clear). */
  function select(index) {
    if (disposed) return null;
    const next = Number.isInteger(index) && index >= 0 && index < placements.length ? index : null;
    if (next === selectedIndex) {
      refreshHelper();
      return selectedIndex;
    }
    selectedIndex = next;
    refreshHelper();
    notifySelection();
    reportStatus();
    return selectedIndex;
  }

  /** Ground-snap a placement (defaults to the selection) to `sampleGroundHeight`. */
  function snapPlacement(index = selectedIndex) {
    const target = Number.isInteger(index) ? index : selectedIndex;
    if (!Number.isInteger(target) || !placements[target]) return null;
    const placement = placements[target];
    return updatePlacement(target, { y: round(groundHeightAt(placement.x, placement.z), ROUND_POSITION) });
  }

  /** Rotate a placement around Y by a delta in radians (default: selection). */
  function rotatePlacement(index = selectedIndex, delta = ROTATE_STEP) {
    const target = Number.isInteger(index) ? index : selectedIndex;
    if (!Number.isInteger(target) || !placements[target]) return null;
    if (!Number.isFinite(delta)) return serverShape(placements[target]);
    return updatePlacement(target, { ry: placements[target].ry + delta });
  }

  /** Duplicate a placement (default: selection) slightly offset, and select it. */
  function duplicatePlacement(index = selectedIndex) {
    if (disposed || !ready) return null;
    const target = Number.isInteger(index) ? index : selectedIndex;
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
    dirty = true;
    selectedIndex = placements.length - 1;
    refreshHelper();
    notifySelection();
    schedulePlacementsChange();
    return serverShape(placement);
  }

  /** Five-field copies of every placement (the file/API shape). */
  function getPlacements() {
    return placements.map(serverShape);
  }

  function isDirty() {
    return dirty;
  }

  // -------------------------------------------------------------------------
  // Save / revert (memory-only edits until save — spec §5.2)
  // -------------------------------------------------------------------------
  async function save() {
    if (disposed) throw new Error('[map-editor] stage is disposed');
    if (saving) throw new Error('[map-editor] save already in progress');
    if (!mapIdValue) throw new Error('[map-editor] no map loaded');
    saving = true;
    lastSaveError = null;
    reportStatus();
    try {
      const payload = placements.map(roundPlacement);
      const result = await savePlacements(mapIdValue, payload);
      // Adopt the rounded/serialised numbers so memory matches the file on disk.
      for (let i = 0; i < placements.length; i++) {
        Object.assign(placements[i], payload[i]);
        applyTransform(records[i] ? records[i].group : null, placements[i]);
      }
      refreshHelper();
      dirty = false;
      saving = false;
      lastSave = {
        file: typeof result.file === 'string' ? result.file : '',
        relativeFile: typeof result.relativeFile === 'string' ? result.relativeFile : '',
        count: Number.isFinite(result.count) ? result.count : placements.length,
        bytes: Number.isFinite(result.bytes) ? result.bytes : 0,
        savedAt: new Date().toISOString(),
      };
      notifySave(true, { ...result, at: lastSave.savedAt });
      notifyPlacements();
      reportStatus();
      return result;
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
    reportStatus();
    try {
      const loaded = await fetchPlacements(mapIdValue);
      cancelScheduledChange();
      selectedIndex = null;
      adoptPlacements(loaded.placements);
      dirty = false;
      lastSaveError = null;
      notifySelection();
      notifyPlacements();
      reportStatus();
      return getPlacements();
    } finally {
      reverting = false;
    }
  }

  // -------------------------------------------------------------------------
  // Pointer interaction (forwarded by map-stage.js interaction hooks)
  // -------------------------------------------------------------------------
  /** @type {null|{pointerId:number, index:number, planeHeight:number, start:THREE.Vector3, startX:number, startZ:number, startClientX:number, startClientY:number, moved:boolean}} */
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

  function onPointerDown(event) {
    if (!active || disposed || !ready) return false;
    if (event.pointerType === 'mouse' && event.button !== 0) return false;
    if (isTypingTarget(event.target)) return false;
    const hit = pickPlacement(event);
    if (hit) {
      select(hit.index);
      const placement = placements[hit.index];
      if (!placement) return true;
      const start = planePoint(event, placement.y);
      drag = {
        pointerId: event.pointerId,
        index: hit.index,
        planeHeight: placement.y,
        start: start || new THREE.Vector3(placement.x, placement.y, placement.z),
        startX: placement.x,
        startZ: placement.z,
        startClientX: event.clientX,
        startClientY: event.clientY,
        moved: false,
      };
      try {
        canvas.setPointerCapture?.(event.pointerId);
      } catch (error) {
        /* best effort */
      }
      canvas.style.cursor = 'grabbing';
      return true; // swallow: no camera look for this gesture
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
    const placement = placements[drag.index];
    if (!placement) return true;
    const screenTravel = Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY);
    if (screenTravel >= DRAG_THRESHOLD_PX) drag.moved = true;
    if (placement.x === nextX && placement.z === nextZ) return true;
    updatePlacement(drag.index, { x: nextX, z: nextZ });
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
  // Keyboard shortcuts (Delete / [ ] / G / Esc / Ctrl+S)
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
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (code === 'Escape') {
      if (drag) cancelDrag();
      else select(null);
      event.preventDefault?.();
      return;
    }
    if (code === 'Delete' || code === 'Backspace') {
      if (selectedIndex !== null) {
        event.preventDefault?.();
        removePlacement(selectedIndex);
      }
      return;
    }
    if (code === 'BracketLeft') {
      event.preventDefault?.();
      rotatePlacement(selectedIndex, -ROTATE_STEP);
      return;
    }
    if (code === 'BracketRight') {
      event.preventDefault?.();
      rotatePlacement(selectedIndex, ROTATE_STEP);
      return;
    }
    if (code === 'KeyG') {
      event.preventDefault?.();
      snapPlacement(selectedIndex);
    }
  }

  function onWindowBlur() {
    pendingEmptyClick = null;
    cancelDrag();
  }

  // -------------------------------------------------------------------------
  // Boot: world (without placements) -> placements from the API -> groups
  // -------------------------------------------------------------------------
  let bootPromise = null;

  async function boot() {
    booting = true;
    loading = true;
    ready = false;
    bootError = null;
    reportProgress(0, 'PREPARING MAP');
    try {
      mapStage = createMapStage({
        canvas,
        quality,
        worldOptions: { skipPlacements: true },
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
      mapStage.setActive(active);

      reportProgress(0.02, 'BUILDING WORLD');
      const summary = await mapStage.loadMap(mapId);
      if (disposed) return;
      mapIdValue = summary.id;
      mapName = summary.name || summary.id;
      mapStyle = summary.style || null;
      mapStage.setActive(active);

      reportProgress(0.97, 'LOADING PLACEMENTS');
      const loaded = await fetchPlacements(mapIdValue);
      if (disposed) return;
      adoptPlacements(loaded.placements);
      dirty = false;
      selectedIndex = null;

      ready = true;
      loading = false;
      booting = false;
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
    if (mapStage) mapStage.setActive(active);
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

  // -------------------------------------------------------------------------
  // State snapshot (HUD / automation probes) — spec §5.2 fields + extras
  // -------------------------------------------------------------------------
  let cachedModels = models.map((entry) => ({
    id: entry.id,
    label: entry.label,
    group: entry.group,
  }));

  function state() {
    const stageState = mapStage ? mapStage.state() : null;
    const camera = mapStage ? mapStage.debug.camera : null;
    const position = camera ? camera.position : null;
    return {
      ready,
      booting,
      loading,
      mapId: mapIdValue,
      mapName,
      style: mapStyle,
      // Spec §5.2 fields
      placements: getPlacements(),
      selectedIndex,
      dirty,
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
      error: bootError,
      lastSaveError,
      speed: stageState ? stageState.speed : null,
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
    isDirty,
    save,
    revert,
    setActive,
    resize,
    setSpeed,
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
      /** Wait for the initial boot (tests can also poll `state().ready`). */
      get bootPromise() {
        return bootPromise;
      },
    },
  };

  // Exposed in both normal and automation modes (spec §5.2 / automation contract).
  if (typeof window !== 'undefined') window.__mapEditor = controller;

  // Keyboard listeners attach immediately; `active` gates the shortcuts.
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('blur', onWindowBlur);

  bootPromise = boot();
  return controller;
}
