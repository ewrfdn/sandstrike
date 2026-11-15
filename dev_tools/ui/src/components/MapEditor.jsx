/**
 * SANDSTRIKE // DEV MAP EDITOR — React panel (v1: placement editing).
 *
 * Entered from the MAP VIEWER (`MapViewer` EDIT button / `?tab=editor&map=<id>`).
 * Layout:
 *   top toolbar   — back to viewer, map identity, dirty flag, REVERT, SAVE
 *   left sidebar  — placeable-model library + placed-objects list
 *   center        — the real 3D world (editor stage) + loading/status overlays
 *   right sidebar — property inspector for the selected placement
 *
 * All edits are memory-only until SAVE (PUT through `api/editor-client.js`);
 * REVERT discards local edits by re-reading the server copy. The stage owns all
 * THREE.js state and is framework-free (`stage/map-editor-stage.js`); this file
 * only owns React lifecycle + UI. `automation` renders the bare canvas and the
 * stage publishes `window.__mapEditor` in both modes for probes.
 *
 * Stable selectors (used by scripts/dev-tools-smoke.mjs):
 *   [data-testid="map-editor"]   root (normal mode)
 *   [data-testid="editor-save"]  SAVE button
 *   [data-testid="editor-revert"] REVERT button
 *   [data-testid="editor-back"]  back-to-viewer button
 *   [data-model="<id>"]          one model-library entry
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createMapEditorStage } from '../stage/map-editor-stage.js';
import './MapEditor.css';

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const POSITION_MIN = -500;
const POSITION_MAX = 500;
const SCALE_MIN = 0.05;
const SCALE_MAX = 10;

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
 * Numeric input that keeps a local draft while focused (so typing "-", "1."
 * etc. is possible) but follows the stage while not focused (drag updates).
 */
function NumericField({ value, min, max, step = 0.01, digits = 2, unit = '', ariaLabel, onCommit }) {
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
    <label className="mpe-field">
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
  const [selectedIndex, setSelectedIndex] = useState(null);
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
  const dragModelRef = useRef(null);
  const statusRef = useRef(null);

  const selectedPlacement = selectedIndex !== null ? placements[selectedIndex] || null : null;
  const dirty = Boolean(status && status.dirty) || false;
  const saving = saveBusy || Boolean(status && status.saving);
  const reverting = revertBusy || Boolean(status && status.reverting);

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
        onSelectionChange: (index) => {
          if (!aliveRef.current) return;
          setSelectedIndex(index);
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
        },
        onSaveResult: (result) => {
          if (!aliveRef.current) return;
          if (result.ok) {
            const data = result.data || {};
            setToast({
              kind: 'ok',
              text: `SAVED → ${data.relativeFile || 'placements.json'} · ${fmtInt(data.count)} placements · ${fmtInt(data.bytes)} B`,
            });
          } else {
            const error = result.error || {};
            const issues = Array.isArray(error.issues) && error.issues.length ? ` (${error.issues.join('; ')})` : '';
            setToast({ kind: 'err', text: `SAVE FAILED — ${messageOf(error)}${issues}` });
          }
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
    stage.setActive(activeRef.current);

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

  const handleSave = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage) return;
    setSaveBusy(true);
    try {
      await stage.save();
    } catch (error) {
      /* reported through onSaveResult (toast) */
    } finally {
      setSaveBusy(false);
    }
  }, []);

  const handleRevert = useCallback(async () => {
    const stage = stageRef.current;
    if (!stage) return;
    if (stage.isDirty()) {
      const confirmed = window.confirm('丢弃未保存的修改并从服务器重新加载？ / Discard unsaved changes and reload from disk?');
      if (!confirmed) return;
    }
    setRevertBusy(true);
    try {
      await stage.revert();
      setToast({ kind: 'ok', text: 'REVERTED — placements reloaded from server' });
    } catch (error) {
      setToast({ kind: 'err', text: `REVERT FAILED — ${messageOf(error)}` });
    } finally {
      setRevertBusy(false);
    }
  }, []);

  const handleExit = useCallback(() => {
    const stage = stageRef.current;
    if (stage && stage.isDirty()) {
      const confirmed = window.confirm('有未保存的修改，确定离开编辑器？ / Unsaved changes — leave the editor anyway?');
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
  const lastSaveLabel = snapshot.lastSave && snapshot.lastSave.relativeFile ? snapshot.lastSave.relativeFile : null;
  const busy = saving || reverting;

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
          <span className="mpe-title-sub">编辑布置 · PLACEMENTS</span>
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
          {lastSaveLabel && !dirty ? <span className="mpe-dirty-file" title={snapshot.lastSave.file}>{lastSaveLabel}</span> : null}
        </div>
        <button
          type="button"
          className="mpe-btn mpe-btn--revert"
          onClick={handleRevert}
          disabled={!dirty || busy || !snapshot.ready}
          data-testid="editor-revert"
          title="Discard in-memory edits and reload placements.json from the server"
        >
          REVERT
        </button>
        <button
          type="button"
          className="mpe-btn mpe-btn--save"
          onClick={handleSave}
          disabled={!dirty || busy || !snapshot.ready}
          data-testid="editor-save"
          title="Write placements.json through the local editor API (Ctrl+S)"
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
                <kbd>DEL</kbd> <span>删除 / DELETE</span>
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
            <Stat label="SELECTED">
              <span>{selectedIndex === null ? '—' : `#${selectedIndex + 1}`}</span>
            </Stat>
            <Stat label="SAVE STATE" warn={dirty}>
              <span>{dirty ? 'UNSAVED' : lastSaveLabel ? 'SAVED' : 'CLEAN'}</span>
            </Stat>
            {lastSaveLabel ? (
              <Stat label="LAST SAVE">
                <span title={snapshot.lastSave.file}>{lastSaveLabel}</span>
              </Stat>
            ) : null}
          </div>
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* Right: property inspector                                         */}
        {/* ---------------------------------------------------------------- */}
        <aside className="mpe-side mpe-side--right">
          <div className="mpe-section-label">
            INSPECTOR <span>{selectedPlacement ? `#${selectedIndex + 1}` : 'NONE'}</span>
          </div>

          {!selectedPlacement ? (
            <div className="mpe-inspector-empty">
              <div className="mpe-inspector-empty-title">未选中物体</div>
              <p>点击场景中的物体或左栏 PLACED 列表来选中。</p>
              <p className="mpe-dim">Click a placement in the scene (or the placed list) to edit its transform.</p>
              <ul className="mpe-inspector-tips">
                <li>点击模型库 → 在相机注视点放置</li>
                <li>拖拽物体 → 水平移动</li>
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
