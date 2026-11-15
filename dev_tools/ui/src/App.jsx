/**
 * SANDSTRIKE // DEV TOOLS — application shell.
 *
 * A standalone Vite + React app that lives beside `src/` and imports the game's
 * real builders directly. It deliberately does NOT ship with the game: the
 * shipping bundle is still `src/main.js`, so React and all viewer code stay in
 * the dev-tools build only.
 *
 * Tabs:
 *   models  — per-model preview studio (catalog from src/models/index.js)
 *   map     — the real map rendered through src/world/index.js with a free-fly camera
 *   editor  — v1 map editor (placements only), entered from the map viewer
 *
 * URL parameters:
 *   ?tab=models|map|editor  active view (`editor` opens the map editor directly)
 *   ?quality=<q>      medium | high | ultra (default high)
 *   ?automation=1     full-bleed viewer, no dev chrome (used by scripts/*-probe)
 *   ?m=<modelId>      model viewer deep link
 *   ?map=<mapId>      map viewer / map editor deep link
 *   ?game=<url>       override the "GAME ↗" link (default http://127.0.0.1:8080/index.html?dev)
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import ModelViewer from './components/ModelViewer.jsx';
import MapViewer from './components/MapViewer.jsx';
import MapEditor from './components/MapEditor.jsx';

const QUALITIES = ['medium', 'high', 'ultra'];

const TABS = [
  { id: 'models', label: 'MODEL VIEWER', cn: '模型查看' },
  { id: 'map', label: 'MAP VIEWER', cn: '地图查看' },
];

const isTab = (value) => TABS.some((tab) => tab.id === value);

/** Keep the URL in sync without adding history entries. */
function syncUrl(tab, mapId) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    if (mapId) url.searchParams.set('map', mapId);
    window.history.replaceState(null, '', url);
  } catch (error) {
    /* file:// / sandboxed contexts may reject replaceState — the app still works */
  }
}

export default function App() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const automation = params.get('automation') === '1';
  const quality = QUALITIES.includes(params.get('quality')) ? params.get('quality') : 'high';
  const requestedTab = params.get('tab');
  const requestedMap = params.get('map');
  const editorRequested = requestedTab === 'editor';
  const initialTab = editorRequested ? 'editor' : isTab(requestedTab) ? requestedTab : 'models';
  const gameUrl = params.get('game') || 'http://127.0.0.1:8080/index.html?dev';

  const [tab, setTab] = useState(initialTab);
  // Which map the editor edits (null = editor closed). Deep links may omit ?map=
  // and the editor stage then falls back to the world's default map.
  const [editorMapId, setEditorMapId] = useState(editorRequested ? requestedMap || null : null);
  // The map world is expensive to build, so mount it lazily on first visit and
  // then keep it alive (hidden) so tab switches don't rebuild the whole map.
  const [mapMounted, setMapMounted] = useState(initialTab === 'map');
  // Bumped when leaving the editor so the viewer rebuilds the world and shows
  // the placements that were just saved (spec §6.2).
  const [viewerReloadToken, setViewerReloadToken] = useState(0);

  useEffect(() => {
    if (automation) return undefined;
    document.title = `SANDSTRIKE // DEV TOOLS — ${
      tab === 'editor' ? 'EDITOR' : tab === 'map' ? 'MAP' : 'MODEL'
    }`;
    return undefined;
  }, [tab, automation]);

  useEffect(() => {
    window.__devTools = {
      get tab() { return tab; },
      get quality() { return quality; },
      get automation() { return automation; },
      get editorMapId() { return editorMapId; },
      show(nextTab) { if (isTab(nextTab)) activate(nextTab); },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, quality, automation, editorMapId]);

  function activate(nextTab) {
    if (nextTab === 'map') setMapMounted(true);
    setTab(nextTab);
    if (automation) return;
    syncUrl(nextTab, null);
  }

  /** Map viewer -> editor (button / programmatic). */
  const enterEditor = useCallback(
    (mapId) => {
      if (!mapId) return;
      setEditorMapId(mapId);
      setTab('editor');
      if (!automation) syncUrl('editor', mapId);
    },
    [automation]
  );

  /** Editor -> viewer; force a world rebuild so saved placements show up. */
  const exitEditor = useCallback(() => {
    setEditorMapId(null);
    setMapMounted(true);
    setTab('map');
    setViewerReloadToken((token) => token + 1);
    if (!automation) syncUrl('map', editorMapId || requestedMap || null);
  }, [automation, editorMapId, requestedMap]);

  if (automation) {
    // Automation harnesses (scripts/model-shots.mjs, scripts/dev-tools-smoke.mjs)
    // get a raw full-viewport canvas; the viewers still expose window.__stage /
    // window.__mapStage / window.__mapEditor so the existing probe API keeps working.
    return (
      <div className="automation-root">
        {tab === 'editor' ? (
          <MapEditor mapId={editorMapId} quality={quality} automation onExit={() => {}} />
        ) : tab === 'map' ? (
          <MapViewer active quality={quality} automation />
        ) : (
          <ModelViewer active quality={quality} automation />
        )}
      </div>
    );
  }

  // Editing is a full-page mode with its own toolbar (and its own back button).
  if (tab === 'editor') {
    return (
      <MapEditor
        key={editorMapId || 'default-map'}
        mapId={editorMapId}
        active
        quality={quality}
        onExit={exitEditor}
      />
    );
  }

  return (
    <div className="dev-app">
      <header className="dev-head">
        <div className="dev-brand" aria-label="SANDSTRIKE dev tools">
          <span className="dev-brand-main">SANDSTRIKE</span>
          <span className="dev-brand-split">//</span>
          <span className="dev-brand-sub">DEV TOOLS</span>
          <span className="dev-badge">DEV ONLY</span>
        </div>
        <nav className="dev-tabs" role="tablist" aria-label="dev tools views">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`dev-tab${tab === item.id ? ' on' : ''}`}
              onClick={() => activate(item.id)}
            >
              <span className="dev-tab-label">{item.label}</span>
              <span className="dev-tab-cn">{item.cn}</span>
            </button>
          ))}
        </nav>
        <div className="dev-head-right">
          <span className="dev-quality" title="dev tools render quality (?quality=medium|high|ultra)">QUALITY {quality.toUpperCase()}</span>
          <a className="dev-link" href={gameUrl} target="_blank" rel="noopener noreferrer">GAME ↗</a>
        </div>
      </header>
      <main className="dev-main">
        <section className="viewer-pane" data-active={tab === 'models' ? '1' : undefined} aria-hidden={tab !== 'models'}>
          <ModelViewer active={tab === 'models'} quality={quality} />
        </section>
        {mapMounted ? (
          <section className="viewer-pane" data-active={tab === 'map' ? '1' : undefined} aria-hidden={tab !== 'map'}>
            <MapViewer
              active={tab === 'map'}
              quality={quality}
              onEdit={enterEditor}
              reloadToken={viewerReloadToken}
            />
          </section>
        ) : null}
      </main>
    </div>
  );
}
