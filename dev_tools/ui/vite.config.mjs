/**
 * SANDSTRIKE // dev tools — Vite + React configuration.
 *
 * The dev tools are a standalone web app that lives beside `src/` and imports
 * the game's real builders directly (models, world, textures). Keeping them in
 * their own Vite app means the game itself never pays for React or the viewer
 * code — `src/main.js` and the shipping bundle are unchanged.
 *
 * Run from the repository root:
 *   npm run dev:tools      # http://127.0.0.1:5199/
 *   npm run build:tools    # static bundle -> dev_tools/ui/dist/
 *
 * The dev server also mounts the local map editor API (`dev_tools/server/index.mjs`)
 * at `/api/editor/*`, so "edit layout → SAVE" writes `src/config/maps/<id>/
 * placements.json` from the same origin (no CORS, one dev command).
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createEditorApi, API_PREFIX } from '../server/index.mjs';

const UI_DIR = fileURLToPath(new URL('.', import.meta.url));
const REPO_ROOT = resolve(UI_DIR, '../..');
// Same root the stand-alone server uses; tests / QA point this at a sandbox copy
// of the maps so the real `src/config/maps` is never touched (spec §6.4).
const MAPS_ROOT = process.env.MAP_EDITOR_MAPS_ROOT
  ? resolve(REPO_ROOT, process.env.MAP_EDITOR_MAPS_ROOT)
  : resolve(REPO_ROOT, 'src/config/maps');

/**
 * Mount the local map editor API on the Vite dev server and the preview server.
 *
 * - Same origin as the UI → no CORS, `npm run dev:tools` is still one process.
 * - `apply: 'serve'` marks the plugin dev/preview-only; `configureServer` and
 *   `configurePreviewServer` are server hooks that `vite build` never calls, so
 *   the static bundle in `dev_tools/ui/dist/` is byte-for-byte unaffected.
 * - The middleware only handles `/api/editor/*` and calls `next()` otherwise.
 */
function mapEditorApiPlugin() {
  const api = createEditorApi({ mapsRoot: MAPS_ROOT });
  const announce = (server) => {
    server.config.logger.info(`[map-editor-api] ${API_PREFIX} -> ${MAPS_ROOT}`);
    if (!existsSync(MAPS_ROOT)) {
      server.config.logger.warn(`[map-editor-api] maps root does not exist: ${MAPS_ROOT}`);
    }
  };
  return {
    name: 'sandstrike-map-editor-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(api);
      announce(server);
    },
    configurePreviewServer(server) {
      server.middlewares.use(api);
      announce(server);
    },
  };
}

// The disk cache can hold older revisions for servers still using them. Ship
// only the files referenced by the current manifest in the static editor.
function bakedAssetsPlugin() {
  return {
    name: 'sandstrike-baked-assets',
    apply: 'build',
    async generateBundle() {
      const path = resolve(REPO_ROOT, 'assets/baked/manifest.json');
      let manifest;
      try {
        manifest = JSON.parse(await readFile(path, 'utf8'));
      } catch {
        return;
      }
      this.emitFile({ type: 'asset', fileName: 'baked/manifest.json', source: JSON.stringify(manifest) });
      for (const target of Object.values(manifest.targets ?? {})) {
        for (const file of target.files ?? []) {
          const absolute = resolve(REPO_ROOT, file.path);
          if (existsSync(absolute)) {
            this.emitFile({ type: 'asset', fileName: file.path.slice('assets/'.length), source: await readFile(absolute) });
          }
        }
      }
    },
  };
}

export default defineConfig({
  root: UI_DIR,
  publicDir: resolve(REPO_ROOT, 'assets'),
  define: { __BAKED_DIR__: JSON.stringify('./baked/') },
  // Relative base so `dev_tools/ui/dist/` works when served from any sub-path
  // (e.g. a static file server or a future dev-tools server route).
  base: './',
  plugins: [mapEditorApiPlugin(), bakedAssetsPlugin(), react()],
  resolve: {
    // Three.js is a regular npm dependency now; Vite resolves "three" and
    // "three/addons/*" from node_modules like any other bare specifier.
  },
  server: {
    host: '127.0.0.1',
    port: 5199,
    strictPort: true,
    // The UI imports ../../../src and the npm-installed three at runtime.
    fs: { allow: [REPO_ROOT] },
    // `npm run qa:devtools` spawns this server itself and must not be reloaded
    // mid-run when another workstream saves a game source file it imports (a
    // full HMR reload disposes the viewer stages and invalidates the probe).
    ...(process.env.DEV_TOOLS_QA === '1' ? { hmr: false } : {}),
    // Editor / agent tooling writes files through short-lived atomic temp
    // directories next to the target (".App.jsx.<pid>.<uuid>.tmpdir/"). Watching
    // those races with their deletion and kills the whole dev server with EBUSY,
    // so ignore the pattern before chokidar subscribes.
    watch: {
      ignored: (filePath) => /\.tmpdir(?:[\\/]|$)/.test(filePath) || /\.tmp$/.test(filePath),
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 5199,
    strictPort: true,
  },
  build: {
    copyPublicDir: false,
    outDir: resolve(UI_DIR, 'dist'),
    emptyOutDir: true,
    target: 'chrome100',
    sourcemap: true,
    // The dev-tools bundle legitimately includes the real Three.js + world/model
    // builders (~1.9 MB), so the default 500 kB warning is noise here.
    chunkSizeWarningLimit: 2500,
  },
});
