/**
 * SANDSTRIKE // DEV MAP EDITOR — React panel (v1 placements + v2 authored objects).
 *
 * Entered from the MAP VIEWER (`MapViewer` EDIT button / `?tab=editor&map=<id>`).
 * Layout:
 *   top toolbar   — back to viewer, map identity, dirty flag, REVERT, SAVE
 *   left sidebar  — placeable-model library + placed list + ORIGINAL OBJECTS summary
 *   center        — the real 3D world (editor stage) + loading/status overlays
 *   right sidebar — property inspector: placement / authored original object / empty
 *
 * v2 authored objects (spec MAP_EDITOR_V2_SPEC §6.3): the map's own props /
 * architecture can be selected, moved (X/Z), rotated / scaled when the category
 * supports it, deleted or duplicated. Those changes live in a new `edits.json`
 * override layer — the original props/architecture JSON is never rewritten.
 * The stage (`stage/map-editor-stage.js`) owns all THREE.js state + the edit
 * overlay; this file only renders the union selection and calls the controller.
 *
 * Placement changes are memory-only until SAVE; REVERT discards both overlays by
 * re-reading the server copy. `automation` renders the bare canvas and the stage
 * publishes `window.__mapEditor` in both modes for probes.
 *
 * Stable selectors (used by scripts/dev-tools-smoke.mjs):
 *   [data-testid="map-editor"]          root (normal mode)
 *   [data-testid="editor-save"]         SAVE button
 *   [data-testid="editor-revert"]       REVERT button
 *   [data-testid="editor-back"]         back-to-viewer button
 *   [data-testid="editor-authored-inspector"]  ORIGINAL inspector (selected original object)
 *   [data-authored-id="<id>"]           ORIGINAL OBJECTS changed-list row
 *   [data-model="<id>"]                 one model-library entry
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createMapEditorStage } from '../stage/map-editor-stage.js';
import { resolveInitialLookMode } from '../stage/map-stage.js';
import './MapEditor.css';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const POSITION_MIN = -500;
const POSITION_MAX = 500;
const SCALE_MIN = 0.05;
const SCALE_MAX = 10;
/** v2.1: authored-object visual lift range (spec MAP_EDITOR_V2_1_SPEC §1). */
const AUTHORED_Y_MIN = -20;
const AUTHORED_Y_MAX = 200;

const messageOf = (error) => String((error && error.message) || error || 'unknown error');
const fmt = (value, digits = 2) => (Number.isFinite(value) ? Number(value).toFixed(digits) : '—');
const fmtInt = (value) => (Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '—');
const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** yaw in radians -> inspector degrees in (-180, 180]. */
function yawDegrees(ry) {
  if (!Number.isFinite(ry)) return 0;
  let deg = (ry * RAD_TO_DEG) % 360;
  if (deg > 180) deg -= 360;
  if (deg <= -180) deg += 360;
  return round(deg, 2);
}

/**
 * Normalise the stage's selection union (spec §6.2):
 * `{kind:'placement', index}` | `{kind:'authored', id}` | null.
 * Legacy numeric values are still accepted for safety (pre-v2 stage builds).
 */
function normalizeSelection(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? { kind: 'placement', index: value } : null;
  }
  if (!value || typeof value !== 'object') return null;
  if (value.kind === 'placement' && Number.isInteger(value.index)) {
    return { kind: 'placement', index: value.index };
  }
  if (value.kind === 'authored' && typeof value.id === 'string' && value.id) {
    return { kind: 'authored', id: value.id };
  }
  return null;
}

/** Stable key for a selection union (used to skip redundant React updates). */
function selectionKey(selection) {
  if (!selection) return 'none';
  return selection.kind === 'placement' ? `placement:${selection.index}` : `authored:${selection.id}`;
}

/** Authored record with unsaved overlay changes (moved/rotated/scaled/removed/copy). */
function isAuthoredChanged(record) {
  if (!record) return false;
  return record.edited === true || record.removed === true || record.extra === true;
}

/** Compact signature of a changed-authored row (avoids 5 Hz React churn). */
function authoredRecordSignature(record) {
  if (!record) return '';
  return [
    record.id,
    record.removed ? 'r' : '',
    record.extra ? 'x' : '',
    record.edited ? 'e' : '',
    fmt(record.x, 3),
    fmt(record.z, 3),
    fmt(record.ry, 4),
    fmt(record.s, 3),
  ].join(':');
}

/** Short human status label for an authored record row. */
function authoredStatusLabel(record) {
  if (record.removed) return 'REMOVED';
  if (record.extra) return 'EXTRA';
  return 'EDITED';
}

/**
 * Numeric input that keeps a local draft while focused (so typing "-", "1."
 * etc. is possible) but follows the stage while not focused (drag updates).
 * `disabled` is used by the v2 authored inspector for unsupported capabilities.
 */
function NumericField({
  value,
  min,
  max,
  step = 0.01,
  digits = 2,
  unit = '',
  ariaLabel,
  onCommit,
  disabled = false,
  title = undefined,
}) {
  const [draft, setDraft] = useState(() => fmt(value, digits));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (focusedRef.current) return;
    setDraft(fmt(value, digits));
  }, [value, digits]);

  const commit = useCallback(
    (text) => {
      setDraft(text);
      const numeric = Number(text);
      if (text.trim() === '' || !Number.isFinite(numeric)) return;
      const clamped = min !== undefined || max !== undefined ? clamp(numeric, min ?? -Infinity, max ?? Infinity) : numeric;
      onCommit(round(clamped, digits));
    },
    [digits, max, min, onCommit]
  );

  return (
    <label className={`mpe-field${disabled ? ' is-disabled' : ''}`} title={title}>
      <span className="mpe-field-label">{ariaLabel}</span>
      <span className="mpe-field-input">
        <input
          type="number"
          className="mpe-input mpe-input--num"
          value={draft}
          min={min}
          max={max}
          step={step}
          inputMode="decimal"
          aria-label={ariaLabel}
          disabled={disabled}
          title={title}
          onFocus={() => {
            focusedRef.current = true;
          }}
          onBlur={() => {
            focusedRef.current = false;
            setDraft(fmt(value, digits));
          }}
          onChange={(event) => commit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
        {unit ? <span className="mpe-field-unit">{unit}</span> : null}
      </span>
    </label>
  );
}

/** One row of the bottom status bar. */
function Stat({ label, children, warn = false, testId }) {
  return (
    <span className={`mpe-stat${warn ? ' is-warn' : ''}`} data-testid={testId}>
      <b>{label}</b>
      {children}
    </span>
  );
}

export default function MapEditor({ mapId = null, active = true, quality = 'high', automation = false, onExit }) {
  const canvasRef = useRef(null);
  const stageRef = useRef(null);
  const aliveRef = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  const [models, setModels] = useState([]);
  const [placements, setPlacements] = useState([]);
  /** Stage selection union: `{kind:'placement',index}` | `{kind:'authored',id}` | null. */
  const [selected, setSelected] = useState(null);
  // ORIGINAL OBJECTS (v2): the full authored-record list stays in a ref for cheap
  // lookups; only the changed subset / selected record are mirrored into state.
  const [changedAuthored, setChangedAuthored] = useState([]);
  const [selectedAuthored, setSelectedAuthored] = useState(null);
  // ORIGINAL OBJECTS list: only the objects that are still IN the merged map are listed by
  // default; objects this overlay removes are tucked behind a collapsed "REMOVED" folder so
  // the sidebar mirrors what the map actually shows (they can still be restored with ×).
  const [showRemovedAuthored, setShowRemovedAuthored] = useState(false);
  const [status, setStatus] = useState(null);
  const [progress, setProgress] = useState(null);
  const [bootError, setBootError] = useState(null);
  const [toast, setToast] = useState(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [revertBusy, setRevertBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState('all');
  // Drag & drop from the model library into the viewport (adds at the drop point).
  const [dragModelId, setDragModelId] = useState(null);
  const [dropActive, setDropActive] = useState(false);
  // How the viewport is imaged: 'game' = shipping post stack (default), 'raw' = ungraded.
  const [lookMode, setLookMode] = useState(resolveInitialLookMode);
  const lookModeRef = useRef(lookMode);
  lookModeRef.current = lookMode;
  const dragModelRef = useRef(null);
  const statusRef = useRef(null);
  /** Latest selection (readable from stage callbacks without stale closures). */
  const selectedRef = useRef(null);
  selectedRef.current = selected;
  const authoredStoreRef = useRef({ all: [], changedSig: '', selectedSig: '' });
  /** True once the stage reported a save result for the current save attempt. */
  const saveNotifiedRef = useRef(false);

  const selectedIndex = selected && selected.kind === 'placement' ? selected.index : null;
  const selectedAuthoredId = selected && selected.kind === 'authored' ? selected.id : null;
  const selectedPlacement = selectedIndex !== null ? placements[selectedIndex] || null : null;
  const authoredCounts = (status && status.authored) || {};
  const dirty = Boolean(status && status.dirty) || false;
  const saving = saveBusy || Boolean(status && status.saving);
  const reverting = revertBusy || Boolean(status && status.reverting);

  /**
   * Refresh the ORIGINAL OBJECTS mirrors from the stage (called from the ~5 Hz
   * status tick + selection/edit/save handlers). Compact signatures mean the
   * changed list and the selected record only re-render when they really change
   * (dragging an authored object updates the stage at pointer rate).
   */
  const refreshAuthored = useCallback(() => {
    const stage = stageRef.current;
    const store = authoredStoreRef.current;
    let all = [];
    if (stage && typeof stage.getAuthored === 'function') {
      try {
        all = stage.getAuthored() || [];
      } catch (error) {
        all = [];
      }
    }
    store.all = all;

    const changed = all.filter(isAuthoredChanged);
    const changedSig = changed.map(authoredRecordSignature).join('||');
    if (changedSig !== store.changedSig) {
      store.changedSig = changedSig;
      setChangedAuthored(changed);
    }

    const current = selectedRef.current;
    if (current && current.kind === 'authored') {
      const record = all.find((entry) => entry.id === current.id) || null;
      const signature = record ? authoredRecordSignature(record) : 'missing';
      if (signature !== store.selectedSig) {
        store.selectedSig = signature;
        setSelectedAuthored(record);
      }
    } else if (store.selectedSig !== '') {
      store.selectedSig = '';
      setSelectedAuthored(null);
    }
  }, []);

  /**
   * Toast text for a save result. v2: `{edits:<PUT payload|null>, placements:<PUT payload|null>}`;
   * legacy v1 flat payload (`{relativeFile,count}`) is still accepted.
   */
  const buildSaveToast = useCallback((data) => {
    if (!data || typeof data !== 'object') return 'SAVED — no changes';
    const parts = [];
    if (data.edits && typeof data.edits === 'object') {
      const extras = Number.isFinite(data.edits.extras) && data.edits.extras > 0
        ? ` (+${fmtInt(data.edits.extras)} extras)`
        : '';
      parts.push(`${data.edits.relativeFile || 'edits.json'} · ${fmtInt(data.edits.count)} edits${extras}`);
    }
    if (data.placements && typeof data.placements === 'object') {
      parts.push(`${data.placements.relativeFile || 'placements.json'} · ${fmtInt(data.placements.count)} placements`);
    }
    if (!parts.length && typeof data.relativeFile === 'string') {
      parts.push(`${data.relativeFile} · ${fmtInt(data.count)} placements`);
    }
    return parts.length ? `SAVED → ${parts.join('   +   ')}` : 'SAVED — no changes';
  }, []);

  // -------------------------------------------------------------------------
  // Stage lifecycle — one renderer per mounted canvas, recreated on retry.
  // -------------------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    aliveRef.current = true;
    setBootError(null);
    setProgress({ value: 0, label: 'PREPARING EDITOR' });

    let stage = null;
    try {
      stage = createMapEditorStage({
        canvas,
        quality,
        mapId,
        onProgress: (value, label) => {
          if (!aliveRef.current) return;
          setProgress({ value, label });
        },
        onError: (error) => {
          if (!aliveRef.current) return;
          setBootError(messageOf(error));
          setProgress(null);
        },
        onSelectionChange: (nextSelection) => {
          if (!aliveRef.current) return;
          const normalized = normalizeSelection(nextSelection);
          if (selectionKey(selectedRef.current) !== selectionKey(normalized)) {
            selectedRef.current = normalized;
            setSelected(normalized);
          }
          refreshAuthored();
        },
        onPlacementsChange: (nextPlacements) => {
          if (!aliveRef.current) return;
          setPlacements(nextPlacements);
        },
        onStatus: (snapshot) => {
          if (!aliveRef.current) return;
          statusRef.current = snapshot;
          setStatus(snapshot);
          if (snapshot.ready && !snapshot.loading) setProgress(null);
          // The stage keeps `state().selected` authoritative (keyboard delete /
          // revert / programmatic selection); mirror it when the callback missed it.
          if (snapshot.selected !== undefined) {
            const normalized = normalizeSelection(snapshot.selected);
            if (selectionKey(selectedRef.current) !== selectionKey(normalized)) {
              selectedRef.current = normalized;
              setSelected(normalized);
            }
          }
          refreshAuthored();
        },
        onSaveResult: (result) => {
          if (!aliveRef.current) return;
          saveNotifiedRef.current = true;
          if (result.ok) {
            setToast({ kind: 'ok', text: buildSaveToast(result.data) });
          } else {
            const error = result.error || {};
            const issues = Array.isArray(error.issues) && error.issues.length ? ` (${error.issues.join('; ')})` : '';
            setToast({ kind: 'err', text: `SAVE FAILED — ${messageOf(error)}${issues}` });
          }
          refreshAuthored();
        },
      });
    } catch (error) {
      console.error('[map-editor] failed to create editor stage', error);
      setBootError(messageOf(error));
      setProgress(null);
      aliveRef.current = false;
      return undefined;
    }

    stageRef.current = stage;
    setModels(Array.isArray(stage.models) ? stage.models : []);
    refreshAuthored();
    stage.setActive(activeRef.current);
    // Bootstrap the viewport look (the world is built later; the stage applies the
    // mode to the pipeline as soon as the world exists).
    stage.setLookMode?.(lookModeRef.current);

    return () => {
      aliveRef.current = false;
      stageRef.current = null;
      stage.dispose();
    };
    // Retry re-creates the whole stage; quality/mapId are fixed for a mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapId, quality, attempt]);

  // `active` is pushed separately so it never re-creates the WebGL stage.
  useEffect(() => {
    stageRef.current?.setActive(active);
  }, [active]);

  // LOOK toggle: GAME renders through src/render/look.js exactly like the game.
  useEffect(() => {
    stageRef.current?.setLookMode?.(lookMode);
  }, [lookMode]);

  // Warn before a browser-level navigation with unsaved edits (dev-only page).
  useEffect(() => {
    if (automation) return undefined;
    const onBeforeUnload = (event) => {
      const stage = stageRef.current;
      if (!stage || !stage.isDirty()) return undefined;
      event.preventDefault();
      event.returnValue = '';
      return '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [automation]);

  // Auto-dismiss the success toast (errors stay until dismissed / next action).
  useEffect(() => {
    if (!toast || toast.kind !== 'ok') return undefined;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // -------------------------------------------------------------------------
  // Derived library data
  // -------------------------------------------------------------------------
  const groups = useMemo(() => {
    const counts = new Map();
    for (const model of models) counts.set(model.group, (counts.get(model.group) || 0) + 1);
    return Array.from(counts.entries()).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  }, [models]);

  const filteredModels = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return models.filter((model) => {
      if (groupFilter !== 'all' && model.group !== groupFilter) return false;
      if (!needle) return true;
      return (
        String(model.id).toLowerCase().includes(needle) ||
        String(model.label || '').toLowerCase().includes(needle) ||
        String(model.group || '').toLowerCase().includes(needle)
      );
    });
  }, [models, query, groupFilter]);

  const labelOf = useCallback(
    (modelId) => {
      const entry = models.find((model) => model.id === modelId);
      return entry ? entry.label || entry.id : modelId;
    },
    [models]
  );

  // -------------------------------------------------------------------------
  // UI actions (all mutations go through the stage controller)
  // -------------------------------------------------------------------------
  const addModel = useCallback((modelId) => {
    const stage = stageRef.current;
    if (!stage) return;
    try {
      stage.addPlacement(modelId);
      setToast(null);
    } catch (error) {
      setToast({ kind: 'err', text: `ADD FAILED — ${messageOf(error)}` });
    }
  }, []);

  const selectPlacement = useCallback((index) => {
    stageRef.current?.select(index);
  }, []);

  // -------------------------------------------------------------------------
  // Drag & drop: library item -> viewport ground point (adds + selects there).
  // -------------------------------------------------------------------------
  const startLibraryDrag = useCallback((event, modelId) => {
    if (!modelId) return;
    dragModelRef.current = modelId;
    setDragModelId(modelId);
    try {
      event.dataTransfer.setData('application/x-sandstrike-model', modelId);
      event.dataTransfer.setData('text/plain', modelId);
      event.dataTransfer.effectAllowed = 'copy';
    } catch (_) {
      /* older browsers may not allow custom types; the ref fallback still works */
    }
  }, []);

  const endLibraryDrag = useCallback(() => {
    dragModelRef.current = null;
    setDragModelId(null);
    setDropActive(false);
  }, []);

  const handleStageDragOver = useCallback((event) => {
    if (!dragModelRef.current || !statusRef.current?.ready) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropActive((value) => (value ? value : true));
  }, []);

  const handleStageDragLeave = useCallback((event) => {
    const next = event.relatedTarget;
    if (next && event.currentTarget && event.currentTarget.contains(next)) return;
    setDropActive(false);
  }, []);

  const handleStageDrop = useCallback((event) => {
    const modelId = dragModelRef.current
      || event.dataTransfer.getData('application/x-sandstrike-model')
      || event.dataTransfer.getData('text/plain');
    if (!modelId) return;
    event.preventDefault();
    endLibraryDrag();
    const stage = stageRef.current;
    if (!stage) return;
    try {
      stage.addPlacementAtScreen(modelId, event.clientX, event.clientY);
      setToast(null);
    } catch (error) {
      setToast({ kind: 'err', text: `DROP FAILED — ${messageOf(error)}` });
    }
  }, [endLibraryDrag]);

  const removePlacement = useCallback((index) => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.removePlacement(index);
  }, []);

  const updatePlacement = useCallback((index, patch) => {
    const stage = stageRef.current;
    if (!stage || index === null) return;
    try {
      stage.updatePlacement(index, patch);
    } catch (error) {
      setToast({ kind: 'err', text: `UPDATE FAILED — ${messageOf(error)}` });
    }
  }, []);

  // -------------------------------------------------------------------------
  // v2 authored-object actions (ORIGINAL MAP OBJECTS — edits.json overlay)
  // -------------------------------------------------------------------------
  const selectAuthored = useCallback((id) => {
    const stage = stageRef.current;
    if (!stage || !id) return;
    try {
      if (typeof stage.selectAuthored === 'function') stage.selectAuthored(id);
    } catch (error) {
      setToast({ kind: 'err', text: `SELECT FAILED — ${messageOf(error)}` });
    }
  }, []);

  const updateAuthored = useCallback((id, patch) => {
    const stage = stageRef.current;
    if (!stage || !id) return;
    try {
      stage.updateAuthored?.(id, patch);
    } catch (error) {
      setToast({ kind: 'err', text: `UPDATE FAILED — ${messageOf(error)}` });
    }
    refreshAuthored();
  }, [refreshAuthored]);

  const removeAuthored = useCallback((id) => {
    const stage = stageRef.current;
    if (!stage || !id) return;
    try {
      stage.removeAuthored?.(id);
    } catch (error) {
      setToast({ kind: 'err', text: `DELETE FAILED — ${messageOf(error)}` });
    }
    refreshAuthored();
  }, [refreshAuthored]);

  const duplicateAuthored = useCallback((id) => {
    const stage = stageRef.current;
    if (!stage || !id) return;
    try {
      stage.duplicateAuthored?.(id);
    } catch (error) {
      setToast({ kind: 'err', text: `DUPLICATE FAILED — ${messageOf(error)}` });
    }
    refreshAuthored();
  }, [refreshAuthored]);

  /** Drop every in-memory edit for one authored target (back to the original JSON). */
  const resetAuthored = useCallback((id) => {
    const stage = stageRef.current;
    if (!stage || !id) return;
    try {
      if (typeof stage.resetAuthored === 'function') stage.resetAuthored(id);
      else if (typeof stage.updateAuthored === 'function') stage.updateAuthored(id, { reset: true });
      refreshAuthored();
    } catch (error) {
      setToast({ kind: 'err', text: `RESET FAILED — ${messageOf(error)}` });
    }
  }, [refreshAuthored]);

  const handleSave = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage) return;
    saveNotifiedRef.current = false;
    setSaveBusy(true);
    try {
      const result = await stage.save();
      // The stage normally reports through onSaveResult; synthesize the toast when
      // the controller resolves without that callback (keeps both contracts working).
      if (!saveNotifiedRef.current && result) {
        setToast({ kind: 'ok', text: buildSaveToast(result) });
      }
    } catch (error) {
      if (!saveNotifiedRef.current) {
        setToast({ kind: 'err', text: `SAVE FAILED — ${messageOf(error)}` });
      }
    } finally {
      setSaveBusy(false);
      refreshAuthored();
    }
  }, [buildSaveToast, refreshAuthored]);

  const handleRevert = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (stage.isDirty()) {
      const confirmed = window.confirm(
        '丢弃未保存的修改（放置物 + 原有对象覆盖）并从服务器重新加载？ / Discard unsaved placements AND original-object edits, then reload from disk?'
      );
      if (!confirmed) return;
    }
    setRevertBusy(true);
    try {
      await stage.revert();
      setToast({ kind: 'ok', text: 'REVERTED — placements + original-object edits reloaded from server' });
      refreshAuthored();
    } catch (error) {
      setToast({ kind: 'err', text: `REVERT FAILED — ${messageOf(error)}` });
    } finally {
      setRevertBusy(false);
    }
  }, [refreshAuthored]);

  const handleExit = useCallback(() => {
    const stage = stageRef.current;
    if (stage && stage.isDirty()) {
      const confirmed = window.confirm(
        '有未保存的修改（放置物 + 原有对象覆盖），确定离开编辑器？ / Unsaved placements and original-object edits — leave the editor anyway?'
      );
      if (!confirmed) return;
    }
    onExit?.();
  }, [onExit]);

  const retryBoot = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  // -------------------------------------------------------------------------
  // Automation mode: bare full-bleed canvas; window.__mapEditor drives the test.
  // -------------------------------------------------------------------------
  if (automation) {
    return <canvas ref={canvasRef} className="mpe-canvas mpe-canvas--auto" aria-label="Map editor viewport" />;
  }

  const snapshot = status || {};
  const position = Array.isArray(snapshot.position) ? snapshot.position : [0, 0, 0];
  const placementCount = placements.length;
  const yawDeg = selectedPlacement ? yawDegrees(selectedPlacement.ry) : 0;
  const loadPercent = progress ? Math.round(clamp(progress.value, 0, 1) * 100) : 0;
  const bootFailed = Boolean(bootError) && !snapshot.ready;
  const busy = saving || reverting;

  // v2 authored-object state (state().authored = { total, editable, edited, removed, extras }).
  const authoredTotal = Number.isFinite(authoredCounts.total) ? authoredCounts.total : 0;
  const authoredEdited = Number.isFinite(authoredCounts.edited) ? authoredCounts.edited : 0;
  const authoredRemoved = Number.isFinite(authoredCounts.removed) ? authoredCounts.removed : 0;
  const authoredExtras = Number.isFinite(authoredCounts.extras) ? authoredCounts.extras : 0;
  const authoredRecord = selectedAuthored
    || (selectedAuthoredId ? changedAuthored.find((record) => record.id === selectedAuthoredId) || null : null);
  // Sidebar mirror of the merged map: edited / extra copies are shown, removed objects only
  // behind the collapsed REMOVED folder (they no longer exist in the map the editor renders).
  const mergedAuthored = changedAuthored.filter((record) => !record.removed);
  const removedAuthored = changedAuthored.filter((record) => record.removed);
  const authoredSupports = (authoredRecord && authoredRecord.supports) || {};
  const authoredIsRemoved = Boolean(authoredRecord && authoredRecord.removed);
  const authoredCanReset = Boolean(authoredRecord && isAuthoredChanged(authoredRecord));
  // v2.1 height/lift (spec MAP_EDITOR_V2_1_SPEC §1): visual-only Y offset.
  const authoredHeightSupported = Boolean(authoredSupports.height);
  const authoredY = authoredRecord && Number.isFinite(authoredRecord.y) ? authoredRecord.y : 0;

  // `state().lastSave` is v2 `{edits, placements, savedAt}`; v1 flat payloads are
  // still rendered so old probes/deep links keep working.
  const lastSaveLabel = (() => {
    const last = snapshot.lastSave;
    if (!last || typeof last !== 'object') return null;
    if (typeof last.relativeFile === 'string' && last.relativeFile) return last.relativeFile;
    const files = [];
    if (last.edits && last.edits.relativeFile) files.push(last.edits.relativeFile);
    if (last.placements && last.placements.relativeFile) files.push(last.placements.relativeFile);
    return files.length ? files.join(' + ') : null;
  })();
  const lastSaveTitle = (() => {
    const last = snapshot.lastSave;
    if (!last || typeof last !== 'object') return '';
    if (typeof last.file === 'string') return last.file;
    const files = [];
    if (last.edits && last.edits.file) files.push(last.edits.file);
    if (last.placements && last.placements.file) files.push(last.placements.file);
    return files.join('\n');
  })();
  const selectedStatusLabel = selected
    ? selected.kind === 'placement'
      ? `PLACEMENT #${selectedIndex + 1}`
      : 'ORIGINAL'
    : '—';

  /**
   * One ORIGINAL OBJECTS row. Shared by the merged list and the collapsed REMOVED folder so
   * both keep the same select / reset behaviour.
   * @param {object} record authored summary from `stage.getAuthored()`
   */
  const renderAuthoredRow = (record) => {
    const active = selected && selected.kind === 'authored' && selected.id === record.id;
    return (
      <li key={record.id}>
        <button
          type="button"
          className={`mpe-authored-row${active ? ' on' : ''}${record.removed ? ' is-removed' : ''}`}
          onClick={() => selectAuthored(record.id)}
          title={`${record.label || record.categoryId} · ${record.id}`}
          data-authored-id={record.id}
          data-authored-status={authoredStatusLabel(record)}
        >
          <span className="mpe-authored-row-status">{authoredStatusLabel(record)}</span>
          <span className="mpe-authored-row-text">
            <span className="mpe-authored-row-name">{record.label || record.categoryId}</span>
            <span className="mpe-authored-row-cat">{record.categoryId}</span>
          </span>
          <span className="mpe-authored-row-pos">
            {record.supports?.height && Math.abs(Number(record.y) || 0) > 1e-6
              ? `x ${fmt(record.x, 1)} · y ${fmt(record.y, 1)} · z ${fmt(record.z, 1)}`
              : `x ${fmt(record.x, 1)} · z ${fmt(record.z, 1)}`}
          </span>
          <span
            className="mpe-placed-del"
            role="button"
            tabIndex={-1}
            aria-label={`Reset ${record.id}`}
            title="RESET THIS OBJECT — drop the in-memory edit for this original object"
            onClick={(event) => {
              event.stopPropagation();
              resetAuthored(record.id);
            }}
          >
            ×
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="mpe" data-testid="map-editor">
      {/* ------------------------------------------------------------------ */}
      {/* Toolbar                                                             */}
      {/* ------------------------------------------------------------------ */}
      <header className="mpe-top">
        <button type="button" className="mpe-btn mpe-btn--back" onClick={handleExit} data-testid="editor-back">
          <span aria-hidden="true">←</span> 返回查看器 <span className="mpe-btn-sub">BACK</span>
        </button>
        <div className="mpe-title">
          <span className="mpe-title-main">MAP EDITOR</span>
          <span className="mpe-title-sub">编辑布置 · PLACEMENTS + EDITS</span>
        </div>
        <div className="mpe-identity">
          <div className="mpe-identity-name">{snapshot.mapName || '—'}</div>
          <div className="mpe-identity-meta">
            <span>{snapshot.mapId || mapId || '—'}</span>
            {snapshot.style ? <span className="mpe-identity-style">{String(snapshot.style).toUpperCase()}</span> : null}
          </div>
        </div>
        <div className="mpe-top-spacer" />
        <div className={`mpe-dirty${dirty ? ' is-dirty' : ''}`} data-testid="editor-dirty">
          <span className="mpe-dirty-dot" aria-hidden="true" />
          <span>{dirty ? 'UNSAVED' : 'SAVED'}</span>
          {lastSaveLabel && !dirty ? <span className="mpe-dirty-file" title={lastSaveTitle}>{lastSaveLabel}</span> : null}
        </div>
        <button
          type="button"
          className={`mpe-btn mpe-btn--look${lookMode === 'game' ? ' is-on' : ''}`}
          onClick={() => setLookMode((mode) => (mode === 'game' ? 'raw' : 'game'))}
          disabled={!snapshot.ready}
          aria-pressed={lookMode === 'game'}
          data-testid="editor-look"
          title="GAME = 与游戏同一条后期管线（bloom / 太阳光柱 / SSAO / 调色）；RAW = 直出无后期，仅用于调试"
        >
          LOOK <span className="mpe-btn-sub">{lookMode === 'game' ? 'GAME' : 'RAW'}</span>
        </button>
        <button
          type="button"
          className="mpe-btn mpe-btn--revert"
          onClick={handleRevert}
          disabled={!dirty || busy || !snapshot.ready}
          data-testid="editor-revert"
          title="Discard in-memory edits and reload placements.json + edits.json from the server"
        >
          REVERT
        </button>
        <button
          type="button"
          className="mpe-btn mpe-btn--save"
          onClick={handleSave}
          disabled={!dirty || busy || !snapshot.ready}
          data-testid="editor-save"
          title="Write placements.json and edits.json through the local editor API (Ctrl+S)"
        >
          {saving ? 'SAVING…' : 'SAVE'}
          <kbd>Ctrl+S</kbd>
        </button>
      </header>

      <div className="mpe-body">
        {/* ---------------------------------------------------------------- */}
        {/* Left: model library + placed list                                 */}
        {/* ---------------------------------------------------------------- */}
        <aside className="mpe-side mpe-side--left">
          <section className="mpe-section">
            <div className="mpe-section-label">
              MODEL LIBRARY <span>{models.length}</span>
            </div>
            <input
              type="search"
              className="mpe-input mpe-search"
              placeholder="搜索模型 / search models…"
              value={query}
              aria-label="Search placeable models"
              onChange={(event) => setQuery(event.target.value)}
            />
            <div className="mpe-lib-hint">
              <span>点击放置 / CLICK</span>
              <span>拖拽到场景落点 / DRAG &amp; DROP</span>
            </div>
            <div className="mpe-chips" role="group" aria-label="Model groups">
              <button
                type="button"
                className={`mpe-chip${groupFilter === 'all' ? ' on' : ''}`}
                onClick={() => setGroupFilter('all')}
              >
                ALL <span>{models.length}</span>
              </button>
              {groups.map(([group, count]) => (
                <button
                  key={group}
                  type="button"
                  className={`mpe-chip${groupFilter === group ? ' on' : ''}`}
                  onClick={() => setGroupFilter(group)}
                >
                  {String(group || 'misc').toUpperCase()} <span>{count}</span>
                </button>
              ))}
            </div>
            <div className="mpe-models">
              {filteredModels.length === 0 ? (
                <div className="mpe-empty">NO MODELS MATCH</div>
              ) : (
                filteredModels.map((model) => {
                  const placedCount = placements.filter((placement) => placement.model === model.id).length;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      className="mpe-model"
                      data-model={model.id}
                      title={`${model.label || model.id} · ${model.group} — click to place at the camera crosshair, or drag it into the scene`}
                      draggable={Boolean(snapshot.ready)}
                      onDragStart={(event) => startLibraryDrag(event, model.id)}
                      onDragEnd={endLibraryDrag}
                      onClick={() => {
                        if (dragModelRef.current) return;
                        addModel(model.id);
                      }}
                      disabled={!snapshot.ready}
                    >
                      <span className="mpe-model-name">{model.label || model.id}</span>
                      <span className="mpe-model-meta">
                        <span className="mpe-model-id">{model.id}</span>
                        {placedCount > 0 ? <span className="mpe-model-count">×{placedCount}</span> : null}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>

          <section className="mpe-section mpe-section--placed">
            <div className="mpe-section-label">
              PLACED <span>{placementCount}</span>
            </div>
            {placementCount === 0 ? (
              <div className="mpe-empty mpe-empty--placed">
                EMPTY — 点击或拖拽上方模型到场景放置第一个物体
                <br />
                Click a model above, or drag it into the scene to place it.
              </div>
            ) : (
              <ul className="mpe-placed">
                {placements.map((placement, index) => (
                  <li key={placement.key}>
                    <button
                      type="button"
                      className={`mpe-placed-row${index === selectedIndex ? ' on' : ''}`}
                      onClick={() => selectPlacement(index)}
                      title={`${placement.model} @ (${fmt(placement.x)}, ${fmt(placement.y)}, ${fmt(placement.z)})`}
                      data-placed-index={index}
                    >
                      <span className="mpe-placed-index">{String(index + 1).padStart(2, '0')}</span>
                      <span className="mpe-placed-name">{labelOf(placement.model)}</span>
                      <span className="mpe-placed-pos">
                        {fmt(placement.x, 1)} / {fmt(placement.z, 1)}
                      </span>
                      <span
                        className="mpe-placed-del"
                        role="button"
                        tabIndex={-1}
                        aria-label={`Delete ${placement.model}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          removePlacement(index);
                        }}
                      >
                        ×
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* -------------------------------------------------------------- */}
          {/* ORIGINAL OBJECTS — v2 authored-object override summary          */}
          {/* -------------------------------------------------------------- */}
          <section className="mpe-section mpe-section--authored" data-testid="editor-authored-section">
            <div className="mpe-section-label">
              ORIGINAL OBJECTS <span>{fmtInt(authoredTotal)}</span>
            </div>
            <div className="mpe-authored-summary">
              <span className="mpe-authored-stat">
                <b>TOTAL</b>
                <span>{fmtInt(authoredTotal)}</span>
              </span>
              <span className="mpe-authored-stat is-edited">
                <b>EDITED</b>
                <span>{fmtInt(authoredEdited)}</span>
              </span>
              <span className="mpe-authored-stat is-removed">
                <b>REMOVED</b>
                <span>{fmtInt(authoredRemoved)}</span>
              </span>
              <span className="mpe-authored-stat is-extra">
                <b>EXTRAS</b>
                <span>{fmtInt(authoredExtras)}</span>
              </span>
            </div>
            {changedAuthored.length === 0 ? (
              <div className="mpe-empty mpe-authored-empty" data-testid="editor-authored-empty">
                点击地图上的原有模型即可编辑
                <br />
                Click an original map model in the scene to edit it.
              </div>
            ) : (
              <>
                {mergedAuthored.length > 0 ? (
                  <ul className="mpe-authored-list" data-testid="editor-authored-list">
                    {mergedAuthored.map((record) => renderAuthoredRow(record))}
                  </ul>
                ) : (
                  <div className="mpe-empty mpe-authored-empty" data-testid="editor-authored-empty">
                    当前地图里没有被修改的原有对象
                    <br />
                    No edited original model is present in the map right now.
                  </div>
                )}
                {removedAuthored.length > 0 ? (
                  <div className="mpe-authored-removed-group">
                    <button
                      type="button"
                      className="mpe-authored-removed-toggle"
                      aria-expanded={showRemovedAuthored}
                      onClick={() => setShowRemovedAuthored((value) => !value)}
                      title="已从地图中移除的对象（列表默认只显示当前地图里仍存在的对象）"
                      data-testid="editor-authored-removed-toggle"
                    >
                      <span className="mpe-authored-row-status is-removed">REMOVED</span>
                      <span className="mpe-authored-removed-toggle-text">
                        {showRemovedAuthored ? '▾' : '▸'} 已移除对象 {fmtInt(removedAuthored.length)}
                      </span>
                      <span className="mpe-dim">{showRemovedAuthored ? '收起' : '展开 / 可恢复'}</span>
                    </button>
                    {showRemovedAuthored ? (
                      <ul
                        className="mpe-authored-list mpe-authored-list--removed"
                        data-testid="editor-authored-removed-list"
                      >
                        {removedAuthored.map((record) => renderAuthoredRow(record))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
            <div className="mpe-authored-note">
              原始 JSON 不变 · 覆盖层写入 <b>edits.json</b>
              <br />
              <span className="mpe-dim">Original props/architecture JSON stays untouched.</span>
            </div>
          </section>

          <section className="mpe-section mpe-hints">
            <div className="mpe-section-label">SHORTCUTS</div>
            <ul>
              <li>
                <kbd>DRAG</kbd> <span>移动选中 / MOVE</span>
              </li>
              <li>
                <kbd>DRAG ∅</kbd> <span>环视 / LOOK</span>
              </li>
              <li>
                <kbd>[ ]</kbd> <span>旋转 15° / ROTATE</span>
              </li>
              <li>
                <kbd>G</kbd> <span>落地 / GROUND SNAP</span>
              </li>
              <li>
                <kbd>DEL</kbd> <span>删除 / DELETE（原有对象亦可）</span>
              </li>
              <li>
                <kbd>CTRL+D</kbd> <span>快速复制 / DUPLICATE（放置物 + 原有对象）</span>
              </li>
              <li>
                <kbd>ESC</kbd> <span>取消选中 / DESELECT</span>
              </li>
              <li>
                <kbd>R</kbd> <span>复位相机 / RESET CAM</span>
              </li>
              <li>
                <kbd>W A S D</kbd> <span>飞行 / FLY</span>
              </li>
            </ul>
            <div className="mpe-hints-note">
              点击地图上的原有模型 = 选中编辑 · YAW/SCALE/Y 视类别支持
              <br />
              Click an original map model to edit it (edits.json overlay).
            </div>
          </section>
        </aside>

        {/* ---------------------------------------------------------------- */}
        {/* Center: canvas + overlays                                         */}
        {/* ---------------------------------------------------------------- */}
        <div
          className={`mpe-stage${dropActive ? ' is-drop-target' : ''}`}
          onDragOver={handleStageDragOver}
          onDragLeave={handleStageDragLeave}
          onDrop={handleStageDrop}
        >
          <canvas ref={canvasRef} className="mpe-canvas" aria-label="Map editor viewport" />
          <div className="mpe-cross" aria-hidden="true" />

          {dragModelId ? (
            <div className="mpe-drop-hint" data-testid="editor-drop-hint">
              <span className="mpe-drop-hint-icon" aria-hidden="true">＋</span>
              <span className="mpe-drop-hint-text">
                松开鼠标放置 · DROP TO PLACE
                <b>{labelOf(dragModelId)}</b>
              </span>
            </div>
          ) : null}

          {progress && !bootFailed ? (
            <div className="mpe-progress" role="status" aria-live="polite">
              <div className="mpe-progress-card">
                <div className="mpe-progress-label">{progress.label || 'BUILDING WORLD'}</div>
                <div className="mpe-progress-bar">
                  <div className="mpe-progress-fill" style={{ width: `${loadPercent}%` }} />
                </div>
                <div className="mpe-progress-pct">{loadPercent}%</div>
              </div>
            </div>
          ) : null}

          {bootFailed ? (
            <div className="mpe-fatal" role="alert" data-testid="editor-fatal">
              <div className="mpe-fatal-head">EDITOR FAILED TO START</div>
              <div className="mpe-fatal-msg">{bootError}</div>
              <div className="mpe-fatal-hint">
                确认 Vite 开发服务器带编辑器 API（npm run dev:tools），并且地图 / placements.json 可读取。
                <br />
                The editor API is mounted by dev_tools/server via the Vite plugin — start with `npm run dev:tools`.
              </div>
              <button type="button" className="mpe-btn" onClick={retryBoot}>
                RETRY
              </button>
            </div>
          ) : null}

          {toast ? (
            <div className={`mpe-toast${toast.kind === 'err' ? ' is-err' : ''}`} role="status" data-testid="editor-toast">
              <span className="mpe-toast-text">{toast.text}</span>
              <button type="button" className="mpe-toast-close" onClick={() => setToast(null)} aria-label="Dismiss message">
                ×
              </button>
            </div>
          ) : null}

          <div className="mpe-status" role="status" aria-live="off">
            <Stat label="POS">
              <span>X {fmt(position[0])}</span>
              <span>Y {fmt(position[1])}</span>
              <span>Z {fmt(position[2])}</span>
            </Stat>
            <Stat label="FPS" warn={Number.isFinite(snapshot.fps) && snapshot.fps < 30}>
              <span>{Number.isFinite(snapshot.fps) ? Math.round(snapshot.fps) : '—'}</span>
            </Stat>
            <Stat label="CALLS">
              <span>{fmtInt(snapshot.calls)}</span>
            </Stat>
            <Stat label="TRIS">
              <span>{fmtInt(snapshot.triangles)}</span>
            </Stat>
            <Stat label="PLACEMENTS" testId="editor-placement-count">
              <span>{placementCount}</span>
            </Stat>
            <Stat label="ORIGINAL" testId="editor-authored-count">
              <span>{fmtInt(authoredTotal)}</span>
            </Stat>
            <Stat
              label="EDITED"
              warn={authoredEdited + authoredRemoved + authoredExtras > 0}
              testId="editor-edited-count"
            >
              <span>{fmtInt(authoredEdited)}</span>
            </Stat>
            <Stat label="REMOVED">
              <span>{fmtInt(authoredRemoved)}</span>
            </Stat>
            <Stat label="SELECTED">
              <span>{selectedStatusLabel}</span>
            </Stat>
            <Stat label="SAVE STATE" warn={dirty}>
              <span>{dirty ? 'UNSAVED' : lastSaveLabel ? 'SAVED' : 'CLEAN'}</span>
            </Stat>
            {lastSaveLabel ? (
              <Stat label="LAST SAVE">
                <span title={lastSaveTitle}>{lastSaveLabel}</span>
              </Stat>
            ) : null}
          </div>
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* Right: property inspector                                         */}
        {/* ---------------------------------------------------------------- */}
        <aside className="mpe-side mpe-side--right">
          <div className="mpe-section-label">
            INSPECTOR{' '}
            <span>{selected ? (selected.kind === 'placement' ? `#${selectedIndex + 1}` : 'ORIGINAL') : 'NONE'}</span>
          </div>

          {selected && selected.kind === 'authored' ? (
            !authoredRecord ? (
              <div className="mpe-inspector-empty" data-testid="editor-authored-inspector">
                <div className="mpe-inspector-empty-title">ORIGINAL OBJECT</div>
                <p className="mpe-dim">加载原有对象信息… / Loading original-object record…</p>
              </div>
            ) : (
              <div
                className="mpe-authored-inspector"
                data-testid="editor-authored-inspector"
                data-authored-id={authoredRecord.id}
                data-authored-category={authoredRecord.categoryId}
                data-authored-height={authoredHeightSupported ? '1' : '0'}
                data-authored-y={authoredY}
                data-authored-supports={[
                  authoredSupports.height ? 'height' : '',
                  authoredSupports.yaw ? 'yaw' : '',
                  authoredSupports.scale ? 'scale' : '',
                  authoredSupports.remove ? 'remove' : '',
                  authoredSupports.duplicate ? 'duplicate' : '',
                ]
                  .filter(Boolean)
                  .join(',')}
              >
                <div className="mpe-authored-head">
                  <span className="mpe-authored-badge">ORIGINAL</span>
                  {authoredRecord.extra ? <span className="mpe-authored-badge is-extra">EXTRA COPY</span> : null}
                  {authoredIsRemoved ? <span className="mpe-authored-badge is-removed">REMOVED</span> : null}
                  {authoredRecord.edited && !authoredIsRemoved ? (
                    <span className="mpe-authored-badge is-edited">EDITED</span>
                  ) : null}
                </div>

                <div className="mpe-inspector-model">
                  <div className="mpe-inspector-label">ORIGINAL MAP OBJECT</div>
                  <div className="mpe-inspector-model-name">{authoredRecord.label || authoredRecord.categoryId}</div>
                  <div className="mpe-inspector-model-id">
                    {authoredRecord.categoryId} · idx {authoredRecord.index}
                    {authoredRecord.extra
                      ? ` · extra of #${Number.isFinite(authoredRecord.from) ? authoredRecord.from : authoredRecord.index}`
                      : ''}
                  </div>
                </div>

                {authoredIsRemoved ? (
                  <div className="mpe-authored-removed-note">
                    内存中已删除（未保存）· RESET THIS OBJECT 可恢复
                    <br />
                    <span className="mpe-dim">Marked REMOVED in the in-memory overlay — RESET restores it.</span>
                  </div>
                ) : null}

                <div className="mpe-vector-grid mpe-vector-grid--3">
                  <NumericField
                    key={`authored-x-${authoredRecord.id}`}
                    value={authoredRecord.x}
                    min={POSITION_MIN}
                    max={POSITION_MAX}
                    digits={3}
                    step={0.1}
                    unit="m"
                    ariaLabel="X"
                    disabled={authoredIsRemoved}
                    title={authoredIsRemoved ? '已删除的对象不可移动 · removed objects cannot be moved' : '世界坐标 X / world X'}
                    onCommit={(value) => updateAuthored(authoredRecord.id, { x: value })}
                  />
                  <NumericField
                    key={`authored-y-${authoredRecord.id}`}
                    value={authoredY}
                    min={AUTHORED_Y_MIN}
                    max={AUTHORED_Y_MAX}
                    digits={3}
                    step={0.1}
                    unit="m"
                    ariaLabel="Y"
                    disabled={!authoredHeightSupported || authoredIsRemoved}
                    title={
                      !authoredHeightSupported
                        ? '该类别不支持高度 / Y is not supported for this category'
                        : authoredIsRemoved
                          ? '已删除的对象不可移动 · removed objects cannot be moved'
                          : 'Y = 视觉抬升（碰撞仍在原地）/ visual lift only — collision stays at ground XZ'
                    }
                    onCommit={(value) => updateAuthored(authoredRecord.id, { y: value })}
                  />
                  <NumericField
                    key={`authored-z-${authoredRecord.id}`}
                    value={authoredRecord.z}
                    min={POSITION_MIN}
                    max={POSITION_MAX}
                    digits={3}
                    step={0.1}
                    unit="m"
                    ariaLabel="Z"
                    disabled={authoredIsRemoved}
                    title={authoredIsRemoved ? '已删除的对象不可移动 · removed objects cannot be moved' : '世界坐标 Z / world Z'}
                    onCommit={(value) => updateAuthored(authoredRecord.id, { z: value })}
                  />
                </div>
                {authoredHeightSupported ? (
                  <div className="mpe-authored-lift-note" data-testid="editor-authored-lift-note">
                    Y = 视觉抬升（碰撞仍在原地）
                    <br />
                    <span className="mpe-dim">Visual lift only — collision stays at ground XZ.</span>
                  </div>
                ) : null}

                <div className={`mpe-slider-field${!authoredSupports.yaw ? ' is-unsupported' : ''}`}>
                  <div className="mpe-slider-head">
                    <span className="mpe-inspector-label">YAW</span>
                    <span className="mpe-slider-val">
                      {authoredSupports.yaw ? `${fmt(yawDegrees(authoredRecord.ry), 1)}°` : 'UNSUPPORTED'}
                    </span>
                  </div>
                  <div className="mpe-slider-row">
                    <input
                      type="range"
                      className="mpe-slider"
                      min={-180}
                      max={180}
                      step={1}
                      value={yawDegrees(authoredRecord.ry)}
                      aria-label="Yaw"
                      disabled={!authoredSupports.yaw || authoredIsRemoved}
                      title={
                        !authoredSupports.yaw
                          ? '该类别不支持旋转 / YAW is not supported for this category'
                          : authoredIsRemoved
                            ? '已删除的对象不可旋转 / removed objects cannot be rotated'
                            : '绕 Y 轴旋转 / yaw'
                      }
                      onChange={(event) =>
                        updateAuthored(authoredRecord.id, { ry: Number(event.target.value) * DEG_TO_RAD })
                      }
                    />
                    <NumericField
                      key={`authored-ry-${authoredRecord.id}`}
                      value={yawDegrees(authoredRecord.ry)}
                      min={-180}
                      max={180}
                      digits={1}
                      step={1}
                      unit="°"
                      ariaLabel="Yaw"
                      disabled={!authoredSupports.yaw || authoredIsRemoved}
                      title={
                        !authoredSupports.yaw
                          ? '该类别不支持旋转 / YAW is not supported for this category'
                          : authoredIsRemoved
                            ? '已删除的对象不可旋转 / removed objects cannot be rotated'
                            : '绕 Y 轴旋转 / yaw'
                      }
                      onCommit={(value) => updateAuthored(authoredRecord.id, { ry: value * DEG_TO_RAD })}
                    />
                  </div>
                  {!authoredSupports.yaw ? (
                    <div className="mpe-authored-unsupported">
                      该类别仅支持移动 / move-only category
                    </div>
                  ) : null}
                </div>

                <div className={`mpe-slider-field${!authoredSupports.scale ? ' is-unsupported' : ''}`}>
                  <div className="mpe-slider-head">
                    <span className="mpe-inspector-label">SCALE</span>
                    <span className="mpe-slider-val">
                      {authoredSupports.scale ? `×${fmt(authoredRecord.s, 2)}` : 'UNSUPPORTED'}
                    </span>
                  </div>
                  <div className="mpe-slider-row">
                    <input
                      type="range"
                      className="mpe-slider"
                      min={SCALE_MIN}
                      max={SCALE_MAX}
                      step={0.05}
                      value={clamp(authoredRecord.s, SCALE_MIN, SCALE_MAX)}
                      aria-label="Scale"
                      disabled={!authoredSupports.scale || authoredIsRemoved}
                      title={
                        !authoredSupports.scale
                          ? '该类别不支持缩放 / SCALE is not supported for this category'
                          : authoredIsRemoved
                            ? '已删除的对象不可缩放 / removed objects cannot be scaled'
                            : '均匀缩放 / uniform scale'
                      }
                      onChange={(event) => updateAuthored(authoredRecord.id, { s: Number(event.target.value) })}
                    />
                    <NumericField
                      key={`authored-s-${authoredRecord.id}`}
                      value={authoredRecord.s}
                      min={SCALE_MIN}
                      max={SCALE_MAX}
                      digits={2}
                      step={0.05}
                      ariaLabel="Scale"
                      disabled={!authoredSupports.scale || authoredIsRemoved}
                      title={
                        !authoredSupports.scale
                          ? '该类别不支持缩放 / SCALE is not supported for this category'
                          : authoredIsRemoved
                            ? '已删除的对象不可缩放 / removed objects cannot be scaled'
                            : '均匀缩放 / uniform scale'
                      }
                      onCommit={(value) => updateAuthored(authoredRecord.id, { s: value })}
                    />
                  </div>
                  {!authoredSupports.scale ? (
                    <div className="mpe-authored-unsupported">
                      该类别不支持缩放 / scale unsupported for {authoredRecord.categoryId}
                    </div>
                  ) : null}
                </div>

                <div className="mpe-actions mpe-authored-actions">
                  <button
                    type="button"
                    className="mpe-btn mpe-btn--reset"
                    onClick={() => resetAuthored(authoredRecord.id)}
                    disabled={!authoredCanReset}
                    data-testid="editor-authored-reset"
                    title={
                      authoredCanReset
                        ? '清除该对象的覆盖修改，恢复原始 JSON 数据 / Drop this object’s in-memory override'
                        : '该对象没有可重置的修改 / No overlay edit to reset'
                    }
                  >
                    RESET THIS OBJECT
                  </button>
                  <button
                    type="button"
                    className="mpe-btn"
                    onClick={() => duplicateAuthored(authoredRecord.id)}
                    disabled={!authoredSupports.duplicate || authoredIsRemoved}
                    data-testid="editor-authored-duplicate"
                    title={
                      !authoredSupports.duplicate
                        ? '该类别不支持复制 / duplicate unsupported'
                        : authoredIsRemoved
                          ? '先重置删除再复制 / reset the removal first'
                          : '复制这个原有对象 / duplicate this original object (Ctrl+D)'
                    }
                  >
                    DUPLICATE <kbd>CTRL+D</kbd>
                  </button>
                  <button
                    type="button"
                    className="mpe-btn mpe-btn--danger"
                    onClick={() => removeAuthored(authoredRecord.id)}
                    disabled={!authoredSupports.remove || authoredIsRemoved}
                    data-testid="editor-authored-delete"
                    title={
                      !authoredSupports.remove
                        ? '该类别不可删除（hero 对象） / remove unsupported'
                        : authoredIsRemoved
                          ? '已经标记删除 / already removed'
                          : '删除这个原有对象（覆盖层，原 JSON 不变）/ remove this original object'
                    }
                  >
                    DELETE <kbd>DEL</kbd>
                  </button>
                </div>

                <div className="mpe-authored-note mpe-authored-foot">
                  修改保存到 <b>edits.json</b> 覆盖层 · 原始 props/architecture JSON 不改
                  <br />
                  <span className="mpe-dim">
                    Changes save to edits.json — the original map JSON is never rewritten. Collision boxes follow at
                    runtime.
                  </span>
                </div>
              </div>
            )
          ) : !selectedPlacement ? (
            <div className="mpe-inspector-empty">
              <div className="mpe-inspector-empty-title">未选中物体</div>
              <p>点击场景中的放置物或原有地图模型，或左栏列表来选中。</p>
              <p className="mpe-dim">
                Click a placement OR an original map model in the scene (or the lists on the left) to edit it.
              </p>
              <ul className="mpe-inspector-tips">
                <li>点击模型库 → 在相机注视点放置</li>
                <li>点击/拖拽原有模型 → 编辑原地图对象（edits.json 覆盖层）</li>
                <li>空白处拖拽 → 环视相机</li>
              </ul>
            </div>
          ) : (
            <>
              <div className="mpe-inspector-model">
                <div className="mpe-inspector-label">MODEL</div>
                <div className="mpe-inspector-model-name">{labelOf(selectedPlacement.model)}</div>
                <div className="mpe-inspector-model-id">{selectedPlacement.model}</div>
              </div>

              <div className="mpe-vector-grid">
                <NumericField
                  key={`x-${selectedPlacement.key}`}
                  value={selectedPlacement.x}
                  min={POSITION_MIN}
                  max={POSITION_MAX}
                  digits={3}
                  step={0.1}
                  unit="m"
                  ariaLabel="X"
                  onCommit={(value) => updatePlacement(selectedIndex, { x: value })}
                />
                <NumericField
                  key={`y-${selectedPlacement.key}`}
                  value={selectedPlacement.y}
                  min={POSITION_MIN}
                  max={POSITION_MAX}
                  digits={3}
                  step={0.1}
                  unit="m"
                  ariaLabel="Y"
                  onCommit={(value) => updatePlacement(selectedIndex, { y: value })}
                />
                <NumericField
                  key={`z-${selectedPlacement.key}`}
                  value={selectedPlacement.z}
                  min={POSITION_MIN}
                  max={POSITION_MAX}
                  digits={3}
                  step={0.1}
                  unit="m"
                  ariaLabel="Z"
                  onCommit={(value) => updatePlacement(selectedIndex, { z: value })}
                />
              </div>

              <div className="mpe-slider-field">
                <div className="mpe-slider-head">
                  <span className="mpe-inspector-label">YAW</span>
                  <span className="mpe-slider-val">{fmt(yawDeg, 1)}°</span>
                </div>
                <div className="mpe-slider-row">
                  <input
                    type="range"
                    className="mpe-slider"
                    min={-180}
                    max={180}
                    step={1}
                    value={yawDeg}
                    aria-label="Yaw"
                    onChange={(event) => updatePlacement(selectedIndex, { ry: Number(event.target.value) * DEG_TO_RAD })}
                  />
                  <NumericField
                    key={`ry-${selectedPlacement.key}`}
                    value={yawDeg}
                    min={-180}
                    max={180}
                    digits={1}
                    step={1}
                    unit="°"
                    ariaLabel="Yaw"
                    onCommit={(value) => updatePlacement(selectedIndex, { ry: value * DEG_TO_RAD })}
                  />
                </div>
              </div>

              <div className="mpe-slider-field">
                <div className="mpe-slider-head">
                  <span className="mpe-inspector-label">SCALE</span>
                  <span className="mpe-slider-val">×{fmt(selectedPlacement.s, 2)}</span>
                </div>
                <div className="mpe-slider-row">
                  <input
                    type="range"
                    className="mpe-slider"
                    min={SCALE_MIN}
                    max={SCALE_MAX}
                    step={0.05}
                    value={clamp(selectedPlacement.s, SCALE_MIN, SCALE_MAX)}
                    aria-label="Scale"
                    onChange={(event) => updatePlacement(selectedIndex, { s: Number(event.target.value) })}
                  />
                  <NumericField
                    key={`s-${selectedPlacement.key}`}
                    value={selectedPlacement.s}
                    min={SCALE_MIN}
                    max={SCALE_MAX}
                    digits={2}
                    step={0.05}
                    ariaLabel="Scale"
                    onCommit={(value) => updatePlacement(selectedIndex, { s: value })}
                  />
                </div>
              </div>

              <div className="mpe-actions">
                <button
                  type="button"
                  className="mpe-btn"
                  onClick={() => stageRef.current?.snapPlacement(selectedIndex)}
                  title="Snap Y to the sampled ground height (G)"
                >
                  GROUND SNAP <kbd>G</kbd>
                </button>
                <button
                  type="button"
                  className="mpe-btn"
                  onClick={() => stageRef.current?.duplicatePlacement(selectedIndex)}
                  title="Duplicate the selected placement"
                >
                  DUPLICATE
                </button>
                <button
                  type="button"
                  className="mpe-btn mpe-btn--danger"
                  onClick={() => removePlacement(selectedIndex)}
                  title="Delete the selected placement (Delete)"
                >
                  DELETE <kbd>DEL</kbd>
                </button>
              </div>

              <div className="mpe-inspector-foot">
                修改先保存在内存中 · 点 SAVE 才写入
                <br />
                <span className="mpe-dim">Edits stay in memory until you press SAVE.</span>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
