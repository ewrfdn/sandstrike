#!/usr/bin/env node
/**
 * DEV TOOLS smoke test — verifies both viewers in the standalone Vite+React app.
 *
 *   npm run qa:devtools
 *   node scripts/dev-tools-smoke.mjs --quality=medium
 *   GPU=1 node scripts/dev-tools-smoke.mjs        # real D3D11 GPU instead of SwiftShader
 *   TOOLS_URL=http://127.0.0.1:5199 node scripts/dev-tools-smoke.mjs   # reuse a running server
 *
 * What it proves:
 *   1. `dev_tools/ui` boots (React shell + model stage + map stage) with 0 console
 *      errors / pageerrors and the expected `window.__stage` / `window.__mapStage`
 *      automation handles (contract used by scripts/model-shots.mjs).
 *   2. Model viewer: catalog lists models, a model builds, pose + preset view +
 *      2x2 contact sheet (`renderSheet`) work, draw calls > 0.
 *   3. Map viewer: the real map builds from src/config/maps via createWorld
 *      (draw calls / triangles > 0), the free-fly camera moves on WASD input, and
 *      switching maps rebuilds the scene without errors.
 *   4. Map editor: boots with the placeable model catalog, adds / moves / edits /
 *      removes placements in memory, SAVE writes placements.json through the local
 *      editor API (into a QA sandbox root — never the real src/config/maps), REVERT
 *      discards unsaved edits, and a reloaded map viewer renders the saved
 *      placements through the runtime placement layer.
 *   5. Map editor v2: the editor also enumerates the map's original models
 *      (editable registry), selects / moves / rotates / scales / removes /
 *      duplicates authored objects in memory, SAVE writes the edits.json override
 *      layer, REVERT restores both overlays, and a fresh editor load recovers the
 *      authored edits (with the pristine sandbox map data).
 *   6. Map editor v2.1: authored objects take a Y height (visual lift), the
 *      selected placement / original object can be quick-duplicated with Ctrl+D,
 *      and Y survives SAVE + a fresh editor load.
 *   7. Screenshots + a machine-readable summary land in shots/.
 *
 * The script starts its own Vite dev server on 127.0.0.1:5199 unless TOOLS_URL is
 * set (then it reuses that server). Requires local Chrome + playwright-core.
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const hit = argv.find((entry) => entry.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const QUALITY = flag('quality', 'medium');
const PORT = Number(flag('port', process.env.TOOLS_PORT || 5199)) || 5199;
const REUSE_SERVER = Boolean(process.env.TOOLS_URL);
const BASE = (process.env.TOOLS_URL || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const OUT = resolve('shots');
const MODEL_TIMEOUT = Number(flag('model-timeout', 240000));
const MAP_TIMEOUT = Number(flag('map-timeout', 420000));

if (!existsSync(CHROME)) {
  console.error(`[qa:devtools] Chrome not found: ${CHROME}\nSet CHROME_PATH to a Chrome/Edge executable.`);
  process.exit(1);
}
await mkdir(OUT, { recursive: true });

// ---------------------------------------------------------------------------
// Map-editor API sandbox: the editor's SAVE must never touch the real map
// sources during QA. The spawned Vite server gets MAP_EDITOR_MAPS_ROOT pointed
// at a scratch copy of the map folders (every JSON part, so the v2 edits API can
// validate targets against original data).
// ---------------------------------------------------------------------------
const MAPS_SRC = resolve('src/config/maps');
const EDITOR_SANDBOX = resolve('.scratch/devtools-qa/maps');
let editorSandboxReady = false;
const EDIT_PARTS = ['map.json', 'terrain.json', 'environment.json', 'architecture.json', 'props.json', 'dressing.json', 'spawns.json', 'placements.json', 'edits.json'];

async function prepareEditorSandbox() {
  await rm(EDITOR_SANDBOX, { recursive: true, force: true });
  await mkdir(EDITOR_SANDBOX, { recursive: true });
  if (!existsSync(MAPS_SRC)) return;
  for (const entry of await readdir(MAPS_SRC, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const srcDir = join(MAPS_SRC, entry.name);
    const mapManifest = join(srcDir, 'map.json');
    if (!existsSync(mapManifest)) continue;
    const destDir = join(EDITOR_SANDBOX, entry.name);
    await mkdir(destDir, { recursive: true });
    for (const part of EDIT_PARTS) {
      const source = join(srcDir, part);
      if (existsSync(source)) {
        await cp(source, join(destDir, part));
      } else if (part === 'placements.json') {
        await writeFile(join(destDir, part), '{\n  "version": 1,\n  "placements": []\n}\n', 'utf8');
      } else if (part === 'edits.json') {
        await writeFile(join(destDir, part), '{\n  "version": 1,\n  "edits": [],\n  "extras": []\n}\n', 'utf8');
      }
    }
  }
  editorSandboxReady = true;
}

async function readSandboxPlacements(mapId) {
  const file = join(EDITOR_SANDBOX, mapId, 'placements.json');
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    return Array.isArray(parsed.placements) ? parsed.placements : null;
  } catch (_) {
    return null;
  }
}

/** Read the v2 edits override file the editor SAVE writes (QA assertions). */
async function readSandboxEdits(mapId) {
  const file = join(EDITOR_SANDBOX, mapId, 'edits.json');
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8'));
    return {
      edits: Array.isArray(parsed.edits) ? parsed.edits : [],
      extras: Array.isArray(parsed.extras) ? parsed.extras : [],
    };
  } catch (_) {
    return null;
  }
}

const result = {
  base: BASE,
  quality: QUALITY,
  errors: [],
  checks: {},
  model: null,
  map: null,
  editor: null,
  editorSandbox: null,
  screenshots: {},
  startedAt: new Date().toISOString(),
};
const note = (message) => {
  result.errors.push(message);
  console.error('  ✗', message);
};
const ok = (message) => console.log('  ✓', message);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ---------------------------------------------------------------------------
// Vite dev server lifecycle
// ---------------------------------------------------------------------------
let viteChild = null;
let serverSpawned = false;
/** SAVE tests may only write when this script owns a sandboxed API server. */
let editorWriteEnabled = false;

async function serverResponds() {
  try {
    const response = await fetch(`${BASE}/`, { signal: AbortSignal.timeout(2500) });
    return response.ok;
  } catch (_) {
    return false;
  }
}

async function ensureServer() {
  if (await serverResponds()) {
    console.log(`  · reusing dev server at ${BASE}`);
    return;
  }
  if (REUSE_SERVER) {
    console.error(`[qa:devtools] TOOLS_URL=${BASE} is not reachable`);
    process.exit(1);
  }
  console.log(`  · starting Vite dev server on ${BASE}`);
  const viteBin = resolve('node_modules/vite/bin/vite.js');
  if (!existsSync(viteBin)) {
    console.error('[qa:devtools] vite is not installed — run `npm install` first');
    process.exit(1);
  }
  // Own server => own sandboxed map root, so editor SAVE never touches src/.
  await prepareEditorSandbox();
  editorWriteEnabled = editorSandboxReady;
  if (editorSandboxReady) result.editorSandbox = EDITOR_SANDBOX.replace(/\\/g, '/');
  viteChild = spawn(process.execPath, [viteBin, 'dev_tools/ui', '--port', String(PORT)], {
    // DEV_TOOLS_QA disables Vite HMR in the spawned server: another workstream
    // saving an imported game source file must not reload the page mid-probe.
    // MAP_EDITOR_MAPS_ROOT redirects editor SAVE writes into the QA sandbox.
    env: { ...process.env, BROWSER: 'none', DEV_TOOLS_QA: '1', MAP_EDITOR_MAPS_ROOT: EDITOR_SANDBOX },
    stdio: 'ignore',
    windowsHide: true,
  });
  serverSpawned = true;
  viteChild.on('error', (error) => console.error('[qa:devtools] vite spawn error', error));
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (await serverResponds()) return;
    if (viteChild.exitCode !== null) throw new Error(`vite exited early with code ${viteChild.exitCode}`);
    await sleep(300);
  }
  throw new Error('vite dev server did not respond within 60s');
}

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------
const USE_GPU = process.env.GPU === '1';
const GPU_ARGS = ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-sandbox'];
const SWIFTSHADER_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--enable-webgl',
  '--disable-gpu-sandbox',
  '--disable-dev-shm-usage',
];

let browser = null;
const pageErrors = [];
function watch(page, label) {
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(`[${label} console] ${message.text()}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`[${label} pageerror] ${error.message}`));
  page.on('requestfailed', (request) => {
    const url = request.url();
    if (/favicon\.ico$/.test(url)) return;
    pageErrors.push(`[${label} requestfailed] ${url} ${request.failure()?.errorText || ''}`);
  });
}

function check(name, condition, detail = '') {
  result.checks[name] = { ok: Boolean(condition), detail };
  if (condition) ok(`${name}${detail ? ` — ${detail}` : ''}`);
  else note(`${name}${detail ? ` — ${detail}` : ''}`);
  return Boolean(condition);
}

try {
  await ensureServer();
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: USE_GPU ? GPU_ARGS : SWIFTSHADER_ARGS,
  });

  // =========================================================================
  // 1) MODEL VIEWER (automation mode: canvas only + window.__stage)
  // =========================================================================
  console.log('\n[1] model viewer');
  const modelPage = await browser.newPage({ viewport: { width: 1200, height: 1200 }, deviceScaleFactor: 1 });
  watch(modelPage, 'model');
  const modelStarted = Date.now();
  await modelPage.goto(`${BASE}/?automation=1&tab=models&quality=${QUALITY}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await modelPage.waitForFunction(
    () => window.__stage?.ready === true || window.__stage?.bootError,
    null,
    { timeout: MODEL_TIMEOUT },
  );
  const modelBoot = await modelPage.evaluate(() => ({
    ready: window.__stage?.ready === true,
    bootError: window.__stage?.bootError || null,
    models: (window.__stage?.models || []).length,
    views: window.__stage?.views || [],
    canvas: (() => {
      const canvas = document.querySelector('canvas');
      return canvas ? { width: canvas.width, height: canvas.height } : null;
    })(),
  }));
  result.model = { bootMs: Date.now() - modelStarted, ...modelBoot };
  check('model stage boots', modelBoot.ready && !modelBoot.bootError, modelBoot.bootError || `ready in ${((Date.now() - modelStarted) / 1000).toFixed(1)}s`);
  check('model catalog is non-empty', modelBoot.models > 10, `${modelBoot.models} models`);
  check('model canvas has pixels', !!modelBoot.canvas && modelBoot.canvas.width > 0 && modelBoot.canvas.height > 0, JSON.stringify(modelBoot.canvas));

  if (modelBoot.ready) {
    const modelCheck = await modelPage.evaluate(async () => {
      const stage = window.__stage;
      // Exercise robots (poses) first, then a world prop (no poses).
      const robot = stage.models.find((model) => model.kind === 'robot');
      const worldProp = stage.models.find((model) => model.id === 'truck') || stage.models.find((model) => model.kind === 'world');
      const defaultView = 'three-quarter';
      const robotStats = robot ? await stage.show(robot.id) : null;
      if (robot && robot.poses?.length) stage.setPose(robot.poses[robot.poses.length - 1]);
      stage.setView('front');
      stage.render();
      const renderStats = stage.render();
      const orbit = stage.orbitState();
      const sheet = stage.renderSheet([
        { view: 'three-quarter' },
        { view: 'front' },
        { view: 'side' },
        { view: 'top' },
      ]);
      const worldStats = worldProp ? await stage.show(worldProp.id) : null;
      if (worldStats) {
        stage.setView(defaultView);
        stage.render();
      }
      return {
        robot: robotStats && { id: robotStats.id, tris: robotStats.triangles, size: robotStats.size, pose: robotStats.pose },
        poses: robot?.poses || [],
        world: worldStats && { id: worldStats.id, meshes: worldStats.meshes },
        orbit,
        sheet: sheet && { cells: sheet.cells, labels: sheet.labels },
        calls: renderStats?.calls ?? 0,
        triangles: renderStats?.triangles ?? 0,
        missingMaterials: stage.missingMaterials(),
      };
    });
    result.model.render = modelCheck;
    check('model builds with geometry', !!modelCheck.robot && modelCheck.robot.tris > 0, `${modelCheck.robot?.id} ${modelCheck.robot?.tris} tris`);
    check('model draw calls > 0', modelCheck.calls > 0, `${modelCheck.calls} calls / ${modelCheck.triangles} tris`);
    check('preset view applies (front -> az 180)', Math.round(modelCheck.orbit?.az || -1) === 180, `az=${modelCheck.orbit?.az} el=${modelCheck.orbit?.el}`);
    check('2x2 contact sheet renders 4 cells', modelCheck.sheet?.cells === 4 && modelCheck.sheet?.labels?.length === 4, JSON.stringify(modelCheck.sheet?.labels));
    check('world prop builds', !modelCheck.world || modelCheck.world.meshes > 0, JSON.stringify(modelCheck.world));
    check('no missing stage materials', (modelCheck.missingMaterials || []).length === 0, (modelCheck.missingMaterials || []).join(','));
    const modelShot = `${OUT}/devtools-01-model.png`;
    await modelPage.screenshot({ path: modelShot });
    result.screenshots.model = modelShot.replace(/\\/g, '/');
  }
  await modelPage.close();

  // =========================================================================
  // 2) MAP VIEWER (automation mode: canvas only + window.__mapStage)
  // =========================================================================
  console.log('\n[2] map viewer');
  const mapPage = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  watch(mapPage, 'map');
  const mapStarted = Date.now();
  await mapPage.goto(`${BASE}/?automation=1&tab=map&quality=${QUALITY}&map=outpost-07`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await mapPage.waitForFunction(
    () => window.__mapStage?.state?.().ready === true || window.__mapStage?.bootError,
    null,
    { timeout: MAP_TIMEOUT },
  );
  const mapBoot = await mapPage.evaluate(() => {
    const state = window.__mapStage?.state?.() || {};
    const canvas = document.querySelector('canvas');
    return {
      state,
      bootError: window.__mapStage?.bootError || null,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
      maps: (window.__mapStage?.maps || []).map((map) => map.id),
    };
  });
  result.map = { bootMs: Date.now() - mapStarted, ...mapBoot };
  check('map stage builds', !!mapBoot.state?.ready && !mapBoot.bootError, mapBoot.bootError || `${mapBoot.state?.mapId} in ${((Date.now() - mapStarted) / 1000).toFixed(1)}s`);
  check('map draw calls / triangles > 0', Number(mapBoot.state?.calls) > 0 && Number(mapBoot.state?.triangles) > 0, `${mapBoot.state?.calls} calls / ${mapBoot.state?.triangles} tris`);
  check('map registry available', (mapBoot.maps || []).length >= 2, (mapBoot.maps || []).join(','));
  check('map canvas has pixels', !!mapBoot.canvas && mapBoot.canvas.width > 0 && mapBoot.canvas.height > 0, JSON.stringify(mapBoot.canvas));

  if (mapBoot.state?.ready) {
    // Real keyboard input must move the free-fly camera. The full map is heavy
    // (300k+ triangles): on SwiftShader a single frame can take longer than a
    // short key hold, so hold the key until the camera actually moved instead of
    // sleeping a fixed amount.
    const before = await mapPage.evaluate(() => {
      const state = window.__mapStage.state();
      window.__moveBaseline = state.position;
      return state;
    });
    await mapPage.keyboard.down('w');
    let moved = false;
    try {
      await mapPage.waitForFunction(
        () => {
          const state = window.__mapStage?.state?.();
          const baseline = window.__moveBaseline;
          if (!state || !baseline) return false;
          const dx = state.position[0] - baseline[0];
          const dz = state.position[2] - baseline[2];
          return Math.hypot(dx, dz) > 0.05;
        },
        null,
        { timeout: 20000, polling: 250 },
      );
      moved = true;
    } catch (_) {
      /* asserted below */
    }
    await mapPage.keyboard.up('w');
    await sleep(150);
    const after = await mapPage.evaluate(() => window.__mapStage.state());
    const dx = after.position[0] - before.position[0];
    const dz = after.position[2] - before.position[2];
    const distance = Math.hypot(dx, dz);
    result.map.cameraMove = { before: before.position, after: after.position, moved: distance, observed: moved };
    check('free-fly camera moves on WASD', distance > 0.05, `moved ${distance.toFixed(2)} m`);

    // Look input: drag on the canvas changes yaw.
    const yawBefore = after.yaw;
    const box = await mapPage.locator('canvas').boundingBox();
    if (box) {
      await mapPage.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await mapPage.mouse.down();
      await mapPage.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 30, { steps: 6 });
      await mapPage.mouse.up();
      await sleep(150);
    }
    const afterLook = await mapPage.evaluate(() => window.__mapStage.state());
    result.map.cameraLook = { yawBefore, yawAfter: afterLook.yaw, pitchAfter: afterLook.pitch };
    check('pointer drag looks around', Math.abs(afterLook.yaw - yawBefore) > 0.01, `yaw ${yawBefore.toFixed(3)} -> ${afterLook.yaw.toFixed(3)}`);

    const mapShot = `${OUT}/devtools-02-map.png`;
    await mapPage.screenshot({ path: mapShot });
    result.screenshots.map = mapShot.replace(/\\/g, '/');

    // Map switching: rebuild the world for a second map (dispose -> createWorld).
    // Prefer island-01 when it exists: it is the heavy v2 map AND the only one with the
    // P2 tree LOD manager this suite regression-tests right below.
    const islandMap = (mapBoot.maps || []).includes('island-01') ? 'island-01' : null;
    const switchTarget = islandMap && islandMap !== mapBoot.state.mapId
      ? islandMap
      : (mapBoot.maps || []).find((id) => id !== mapBoot.state.mapId);
    if (switchTarget) {
      const switchStarted = Date.now();
      await mapPage.evaluate(async (mapId) => {
        await window.__mapStage.loadMap(mapId);
      }, switchTarget);
      const switched = await mapPage.evaluate(() => window.__mapStage.state());
      result.map.switched = { mapId: switched.mapId, ms: Date.now() - switchStarted };
      check('map switch rebuilds the world', switched.mapId === switchTarget && Number(switched.triangles) > 0, `${switched.mapId} in ${((Date.now() - switchStarted) / 1000).toFixed(1)}s`);
      const switchShot = `${OUT}/devtools-03-map-${switchTarget}.png`;
      await mapPage.screenshot({ path: switchShot });
      result.screenshots.mapSwitch = switchShot.replace(/\\/g, '/');

      // P2 tree LOD (island maps): `world.update(dt, time, camera)` must be driven with the
      // free-fly camera, or every jungle-tree instance stays in the constructor-primed L0
      // bucket (all trees full detail, no distance re-bucketing) — pre-P2.1 every layer was
      // `count 0`, which is also why the v2 editor could not pick those trees. Wait a few
      // animation frames, then require evidence of camera-driven re-bucketing (mid/far
      // layers populated), which the primed-L0 state cannot fake.
      if (switchTarget === islandMap) {
        const treeLod = await mapPage.evaluate(async () => {
          const raf = () => new Promise((done) => requestAnimationFrame(() => done()));
          await raf();
          await raf();
          await raf();
          const ctx = window.__mapStage?.debug?.world?.debug?.ctx || null;
          const lod = ctx?.islandTrees || null;
          if (!lod) return { hasLod: false };
          let near = 0;
          let totalVariants = 0;
          let mid = 0;
          let far = 0;
          for (const variant of lod.variants) {
            const inVariant = variant.nearBark.instanceMatrix?.count ?? 0;
            totalVariants += (variant.nearBark.instanceMatrix?.count ?? 0);
            near += variant.nearBark.count;
            mid += variant.midBark.count;
            far += variant.far ? variant.far.count : 0;
          }
          return { hasLod: true, variants: lod.variants.length, near, mid, far, visible: near + mid + far, totalVariants };
        });
        result.map.treeLod = treeLod;
        check(
          'island tree LOD re-buckets from the free-fly camera',
          treeLod.hasLod === true
            && treeLod.visible > 0
            && treeLod.near + treeLod.mid + treeLod.far <= treeLod.totalVariants
            && treeLod.mid + treeLod.far > 0,
          JSON.stringify(treeLod),
        );
      }
    }
  }
  await mapPage.close();

  // =========================================================================
  // 3) MAP EDITOR (automation mode: canvas only + window.__mapEditor)
  //    In-memory edit -> SAVE through the local API -> placements.json in the
  //    sandbox -> reload the map and prove the saved placements render in-world.
  // =========================================================================
  console.log('\n[3] map editor');
  const EDIT_MAP = 'outpost-07';
  const editorPage = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
  watch(editorPage, 'editor');
  const editorStarted = Date.now();
  await editorPage.goto(`${BASE}/?automation=1&tab=editor&map=${EDIT_MAP}&quality=${QUALITY}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await editorPage.waitForFunction(
    () => window.__mapEditor?.state?.()?.ready === true || window.__mapEditor?.bootError,
    null,
    { timeout: MAP_TIMEOUT },
  );
  const editorBoot = await editorPage.evaluate(() => {
    const state = window.__mapEditor?.state?.() || {};
    const canvas = document.querySelector('canvas');
    return {
      ready: state.ready === true,
      mapId: state.mapId,
      dirty: state.dirty,
      placements: Array.isArray(state.placements) ? state.placements.length : null,
      models: Array.isArray(state.models) ? state.models.length : null,
      bootError: window.__mapEditor?.bootError || null,
      canvas: canvas ? { width: canvas.width, height: canvas.height } : null,
    };
  });
  result.editor = { bootMs: Date.now() - editorStarted, boot: editorBoot };
  check('editor boots', editorBoot.ready && !editorBoot.bootError, editorBoot.bootError || `ready in ${((Date.now() - editorStarted) / 1000).toFixed(1)}s`);
  check('editor has placeable model catalog', Number(editorBoot.models) > 10, `${editorBoot.models} models`);
  check('editor starts clean (memory == source)', editorBoot.dirty === false && editorBoot.placements !== null, `${editorBoot.placements} placements, dirty=${editorBoot.dirty}`);
  check('editor canvas has pixels', !!editorBoot.canvas && editorBoot.canvas.width > 0 && editorBoot.canvas.height > 0, JSON.stringify(editorBoot.canvas));

  let savedPlacements = null;
  if (editorBoot.ready) {
    const editChecks = await editorPage.evaluate(async () => {
      const editor = window.__mapEditor;
      const out = { errors: [] };
      try {
        out.before = editor.state().placements.length;
        const models = (editor.state().models || []).map((model) => model.id);
        const modelId = models.includes('crate') ? 'crate' : models[0];
        out.modelId = modelId;
        await editor.addPlacement(modelId);
        out.afterAdd = editor.state().placements.length;
        out.dirtyAfterAdd = editor.state().dirty;
        const updated = editor.updatePlacement(0, { x: 2.5, y: 0, z: 3.5, ry: 0.5, s: 1.2 });
        out.updated = updated && { x: updated.x, y: updated.y, z: updated.z, ry: updated.ry, s: updated.s };
        editor.select(0);
        out.selected = editor.state().selectedIndex;
        out.groupCount = editor.state().placementGroups ?? null;
        await editor.addPlacement(modelId);
        out.afterSecond = editor.state().placements.length;
        editor.removePlacement(1);
        out.afterRemove = editor.state().placements.length;
        out.finalPlacements = editor.getPlacements().map((p) => ({ ...p }));
        out.dirtyBeforeSave = editor.state().dirty;

        // ------------------------------------------------------------- v2 authored
        // Original map objects must be individually editable through edits.json.
        const authored = editor.getAuthored();
        out.authoredTotal = authored.length;
        out.authoredCategories = [...new Set(authored.map((record) => record.categoryId))];
        const crate = authored.find((record) => record.categoryId === 'props.crates' && record.supports.scale);
        const tuple = authored.find((record) => record.categoryId === 'props.lampPosts');
        const hero = authored.find((record) => record.categoryId === 'hero.well');
        out.authoredPicked = { crate: crate?.id || null, tuple: tuple?.id || null, hero: hero?.id || null };
        if (crate) {
          editor.selectAuthored(crate.id);
          out.selectedAuthored = editor.state().selected;
          const moved = editor.updateAuthored(crate.id, { x: 4.5, z: 11.25, ry: 0.42, s: 0.9 });
          out.crateAfter = moved && { x: moved.x, z: moved.z, ry: moved.ry, s: moved.s };
          const lifted = editor.updateAuthored(crate.id, { y: 2.5 });
          out.crateY = lifted && lifted.y;
          const duplicate = editor.duplicateAuthored(crate.id);
          out.duplicate = duplicate && { id: duplicate.id, extra: duplicate.extra };
        }
        if (tuple) {
          // Tuple categories are move-only: yaw/scale must be ignored, X/Z applied.
          out.tupleAfterPatch = editor.updateAuthored(tuple.id, { ry: 1.2, x: -6.5 });
          out.tupleRemoved = editor.removeAuthored(tuple.id);
        }
        if (hero) out.heroAfter = editor.updateAuthored(hero.id, { x: 1.5, z: 7.5 });

        // v2.1 Ctrl+D quick duplicate: placement first, then an authored original.
        editor.select(0);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', ctrlKey: true, bubbles: true, cancelable: true }));
        out.placementsAfterCtrlD = editor.state().placements.length;
        out.ctrlDSelected = editor.state().selectedIndex;
        if (Number.isInteger(out.ctrlDSelected) && out.ctrlDSelected > 0) {
          editor.removePlacement(out.ctrlDSelected);
        }
        out.placementsAfterCtrlDCleanup = editor.state().placements.length;
        const barrel = authored.find((record) => record.categoryId === 'props.barrels' && record.supports.duplicate);
        if (barrel) {
          editor.selectAuthored(barrel.id);
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', ctrlKey: true, bubbles: true, cancelable: true }));
          out.extrasAfterCtrlD = editor.state().authored.extras;
          const extraBarrel = editor.getAuthored().find((record) => record.extra && record.categoryId === 'props.barrels');
          if (extraBarrel) editor.removeAuthored(extraBarrel.id);
          out.extrasAfterCtrlDCleanup = editor.state().authored.extras;
        }
        out.authoredState = editor.state().authored;
        out.authoredGroups = editor.state().authoredGroups;
        out.editsDirty = editor.state().editsDirty;
        out.getEdits = editor.getEdits();
      } catch (error) {
        out.errors.push(String((error && error.message) || error));
      }
      return out;
    });
    result.editor.edit = editChecks;
    check('editor adds a placement (memory only)', editChecks.afterAdd === editChecks.before + 1 && editChecks.dirtyAfterAdd === true, `${editChecks.before} -> ${editChecks.afterAdd}, dirty=${editChecks.dirtyAfterAdd}`);
    check('editor updates placement properties', !!editChecks.updated && editChecks.updated.x === 2.5 && editChecks.updated.ry === 0.5 && editChecks.updated.s === 1.2, JSON.stringify(editChecks.updated));
    check('editor selects + removes placements', editChecks.selected === 0 && editChecks.afterSecond === editChecks.afterAdd + 1 && editChecks.afterRemove === editChecks.afterAdd, `selected=${editChecks.selected} ${editChecks.afterAdd}/${editChecks.afterSecond}/${editChecks.afterRemove}`);
    check('editor reports no in-memory edit errors', editChecks.errors.length === 0, editChecks.errors.join('; '));
    // v2: original map objects (authored layer) are editable too.
    check(
      'editor enumerates original map objects',
      Number(editChecks.authoredTotal) > 150
        && editChecks.authoredCategories?.includes('props.crates')
        && editChecks.authoredCategories?.includes('props.lampPosts')
        && editChecks.authoredCategories?.includes('hero.well'),
      `${editChecks.authoredTotal} records / ${editChecks.authoredCategories?.length} categories`,
    );
    check('editor selects an original object', editChecks.selectedAuthored?.kind === 'authored' && editChecks.selectedAuthored?.id === editChecks.authoredPicked?.crate, JSON.stringify(editChecks.selectedAuthored));
    check(
      'editor moves/rotates/scales an original object',
      editChecks.crateAfter?.x === 4.5 && editChecks.crateAfter?.z === 11.25 && editChecks.crateAfter?.ry === 0.42 && editChecks.crateAfter?.s === 0.9,
      JSON.stringify(editChecks.crateAfter),
    );
    check('editor raises an original object (Y height)', editChecks.crateY === 2.5, `y=${editChecks.crateY}`);
    check(
      'Ctrl+D duplicates the selected placement next to it',
      editChecks.placementsAfterCtrlD === editChecks.afterRemove + 1
        && editChecks.ctrlDSelected === editChecks.afterRemove
        && editChecks.placementsAfterCtrlDCleanup === editChecks.afterRemove,
      `${editChecks.afterRemove} -> ${editChecks.placementsAfterCtrlD} (selected ${editChecks.ctrlDSelected}) -> ${editChecks.placementsAfterCtrlDCleanup}`,
    );
    check(
      'Ctrl+D duplicates the selected original object next to it',
      editChecks.extrasAfterCtrlD >= 2 && editChecks.extrasAfterCtrlDCleanup === 1,
      `extras ${editChecks.extrasAfterCtrlD} -> ${editChecks.extrasAfterCtrlDCleanup}`,
    );
    check('editor duplicates an original object', editChecks.duplicate?.extra === true && /:x\d+$/.test(editChecks.duplicate?.id || ''), JSON.stringify(editChecks.duplicate));
    check(
      'original-object capabilities are enforced (tuple ignores yaw, hero cannot delete)',
      editChecks.tupleAfterPatch?.ry === 0 && editChecks.tupleAfterPatch?.x === -6.5 && editChecks.tupleRemoved?.removed === true && !!editChecks.heroAfter?.id,
      JSON.stringify(editChecks.tupleAfterPatch) + JSON.stringify(editChecks.heroAfter),
    );
    check(
      'authored edits counters (edited / removed / extras)',
      editChecks.authoredState?.edited >= 1 && editChecks.authoredState?.removed >= 1 && editChecks.authoredState?.extras >= 1 && editChecks.editsDirty === true,
      JSON.stringify(editChecks.authoredState),
    );
    check(
      'authored overlay payload is serialisable',
      Array.isArray(editChecks.getEdits?.edits) && editChecks.getEdits.edits.length >= 2 && editChecks.getEdits.extras.length >= 1,
      JSON.stringify({ edits: editChecks.getEdits?.edits?.length, extras: editChecks.getEdits?.extras?.length }),
    );

    const editShot = `${OUT}/devtools-04-editor.png`;
    await editorPage.screenshot({ path: editShot });
    result.screenshots.editor = editShot.replace(/\\/g, '/');

    if (editorWriteEnabled) {
      const saveResult = await editorPage.evaluate(async () => {
        try {
          const saved = await window.__mapEditor.save();
          return { ok: true, saved: saved && JSON.parse(JSON.stringify(saved)) };
        } catch (error) {
          return { ok: false, error: String((error && error.message) || error) };
        }
      });
      result.editor.save = saveResult;
      check('editor SAVE succeeds', saveResult.ok === true, saveResult.ok ? JSON.stringify(saveResult.saved) : saveResult.error);
      savedPlacements = await readSandboxPlacements(EDIT_MAP);
      const savedFirst = savedPlacements && savedPlacements[0];
      check(
        'SAVE wrote placements.json to the map folder',
        Array.isArray(savedPlacements) && savedPlacements.length === editChecks.afterRemove && !!savedFirst
          && savedFirst.model === editChecks.modelId && savedFirst.x === 2.5 && savedFirst.z === 3.5
          && savedFirst.ry === 0.5 && savedFirst.s === 1.2,
        JSON.stringify(savedPlacements),
      );
      const afterSave = await editorPage.evaluate(() => window.__mapEditor.state());
      result.editor.afterSave = { dirty: afterSave.dirty, placements: afterSave.placements.length, lastSave: afterSave.lastSave || null };
      check('editor becomes clean after SAVE', afterSave.dirty === false && afterSave.placements.length === savedPlacements.length, `dirty=${afterSave.dirty}`);

      // v2: SAVE must also persist the authored-object overlay to edits.json.
      const savedEdits = await readSandboxEdits(EDIT_MAP);
      result.editor.savedEdits = savedEdits;
      const crateTarget = editChecks.authoredPicked?.crate;
      const tupleTarget = editChecks.authoredPicked?.tuple;
      const heroTarget = editChecks.authoredPicked?.hero;
      const savedCrate = savedEdits?.edits?.find((entry) => entry.target === crateTarget);
      const savedTuple = savedEdits?.edits?.find((entry) => entry.target === tupleTarget);
      const savedHero = savedEdits?.edits?.find((entry) => entry.target === heroTarget);
      const savedExtra = savedEdits?.extras?.find((entry) => entry.target === 'props.crates');
      check(
        'SAVE wrote edits.json to the map folder (move/rotate/scale/height)',
        !!savedCrate && savedCrate.x === 4.5 && savedCrate.z === 11.25 && savedCrate.ry === 0.42 && savedCrate.s === 0.9 && savedCrate.y === 2.5,
        JSON.stringify(savedCrate),
      );
      check('SAVE wrote the removed original object', !!savedTuple && savedTuple.removed === true, JSON.stringify(savedTuple));
      check(
        'SAVE wrote the duplicated original object as an extra',
        !!savedExtra && Number.isInteger(savedExtra.from) && savedExtra.x === 5.3 && savedExtra.z === 11.25,
        JSON.stringify(savedExtra),
      );
      check('SAVE wrote the hero move', !!savedHero && savedHero.x === 1.5 && savedHero.z === 7.5, JSON.stringify(savedHero));
      const savedCrateTarget = crateTarget;
      const savedHeroTarget = heroTarget;

      // Added-then-reverted edits must return to the saved snapshot.
      const revertCheck = await editorPage.evaluate(async (modelId) => {
        const editor = window.__mapEditor;
        await editor.addPlacement(modelId);
        const dirty = editor.state().dirty;
        await editor.revert();
        const state = editor.state();
        return { dirtyBefore: dirty, dirtyAfter: state.dirty, count: state.placements.length };
      }, editorBoot.models ? editChecks.modelId : 'crate');
      result.editor.revert = revertCheck;
      check('editor REVERT discards unsaved edits', revertCheck.dirtyBefore === true && revertCheck.dirtyAfter === false && revertCheck.count === (savedPlacements ? savedPlacements.length : 0), JSON.stringify(revertCheck));

      // Persistence round-trip: the browser world data is statically imported from
      // the real src/config/maps registry, so a sandboxed SAVE can't change the
      // rendered map. Instead, re-open the editor: it must load the saved
      // placements from placements.json through the API (round-trip proof), and
      // build one live group per placement.
      const persistedPage = await browser.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1 });
      watch(persistedPage, 'persisted-editor');
      await persistedPage.goto(`${BASE}/?automation=1&tab=editor&map=${EDIT_MAP}&quality=${QUALITY}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await persistedPage.waitForFunction(
        () => window.__mapEditor?.state?.()?.ready === true || window.__mapEditor?.bootError,
        null,
        { timeout: MAP_TIMEOUT },
      );
      const persisted = await persistedPage.evaluate(({ crateTarget, heroTarget }) => {
        const state = window.__mapEditor?.state?.() || {};
        const authored = window.__mapEditor?.getAuthored?.() || [];
        const crate = authored.find((record) => record.id === crateTarget);
        const hero = authored.find((record) => record.id === heroTarget);
        return {
          mapId: state.mapId,
          dirty: state.dirty,
          placementCount: Array.isArray(state.placements) ? state.placements.length : null,
          placementGroups: state.placementGroups ?? null,
          placements: Array.isArray(state.placements) ? state.placements : null,
          authored: state.authored || null,
          authoredGroups: state.authoredGroups ?? null,
          crate: crate ? { x: crate.x, y: crate.y, z: crate.z, ry: crate.ry, s: crate.s, removed: crate.removed } : null,
          hero: hero ? { x: hero.x, z: hero.z } : null,
        };
      }, { crateTarget: savedCrateTarget, heroTarget: savedHeroTarget });
      result.editor.persisted = persisted;
      const expected = savedPlacements ? savedPlacements.length : 0;
      const savedFirstPersisted = persisted.placements && persisted.placements[0];
      check(
        'SAVE round-trips through placements.json (fresh editor load)',
        expected > 0
          && persisted.mapId === EDIT_MAP
          && persisted.dirty === false
          && persisted.placementCount === expected
          && persisted.placementGroups === expected
          && !!savedFirstPersisted
          && savedFirstPersisted.model === editChecks.modelId
          && savedFirstPersisted.x === 2.5
          && savedFirstPersisted.z === 3.5,
        `expected ${expected}, loaded ${persisted.placementCount}, groups ${persisted.placementGroups}`,
      );
      result.editor.persistedAuthored = persisted.authored;
      check(
        'SAVE round-trips authored edits through edits.json (fresh editor load)',
        persisted.authored?.edited >= 1
          && persisted.authored?.removed >= 1
          && persisted.authored?.extras >= 1
          && persisted.crate?.x === 4.5
          && persisted.crate?.y === 2.5
          && persisted.crate?.z === 11.25
          && persisted.crate?.ry === 0.42
          && persisted.crate?.s === 0.9
          && persisted.hero?.x === 1.5
          && persisted.hero?.z === 7.5
          && persisted.authoredGroups > 0,
        JSON.stringify({ authored: persisted.authored, crate: persisted.crate, hero: persisted.hero, groups: persisted.authoredGroups }),
      );
      const persistedShot = `${OUT}/devtools-05-editor-saved.png`;
      await persistedPage.screenshot({ path: persistedShot });
      result.screenshots.editorSaved = persistedShot.replace(/\\/g, '/');
      await persistedPage.close();
    } else {
      console.log('  · SAVE persistence test skipped (no sandboxed editor server; reusing external dev server)');
    }
  }
  await editorPage.close();

  // =========================================================================
  // 3b) ISLAND EDITOR — jungle trees must keep a real pick box (v2.1 §2)
  //     Regression: an authored object rebuilt OUTSIDE the world update loop used to
  //     get a per-frame tree-LOD manager that never updates => empty group => empty
  //     Box3 => the tree could not be selected ("no collision box, cannot select").
  // =========================================================================
  const islandMapId = (mapBoot.maps || []).includes('island-01') ? 'island-01' : null;
  if (islandMapId && EDIT_MAP !== islandMapId) {
    console.log('\n[3b] island editor tree picking');
    const islandPage = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 1 });
    watch(islandPage, 'island-editor');
    const islandStarted = Date.now();
    await islandPage.goto(`${BASE}/?automation=1&tab=editor&map=${islandMapId}&quality=${QUALITY}`, {
      waitUntil: 'domcontentloaded',
      timeout: 60000,
    });
    await islandPage.waitForFunction(
      () => window.__mapEditor?.state?.()?.ready === true || window.__mapEditor?.bootError,
      null,
      { timeout: MAP_TIMEOUT },
    );
    const islandBoot = await islandPage.evaluate(() => {
      const editor = window.__mapEditor;
      const state = editor.state();
      const THREE = editor.debug.THREE;
      const camera = editor.debug.camera;
      const records = (editor.debug.authoredRecords || []).filter((record) => String(record.categoryId).includes('jungleTrees'));
      const rect = document.querySelector('canvas').getBoundingClientRect();
      let boxes = 0;
      let empty = 0;
      let pick = null;
      for (const record of records) {
        const group = record.group;
        if (!group) continue;
        group.updateWorldMatrix(true, true);
        const box = new THREE.Box3().setFromObject(group);
        if (box.isEmpty()) {
          empty++;
          continue;
        }
        boxes++;
        const center = box.getCenter(new THREE.Vector3());
        const ndc = center.clone().project(camera);
        if (Math.abs(ndc.x) > 0.6 || Math.abs(ndc.y) > 0.6 || ndc.z > 1) continue;
        const distance = camera.position.distanceTo(center);
        if (!pick || distance < pick.distance) {
          pick = {
            distance,
            x: Math.round(rect.left + ((ndc.x + 1) / 2) * rect.width),
            y: Math.round(rect.top + ((1 - ndc.y) / 2) * rect.height),
          };
        }
      }
      return {
        bootMs: 0,
        ready: state.ready === true,
        bootError: editor.bootError || null,
        mapId: state.mapId,
        trees: records.length,
        boxes,
        empty,
        pick: pick ? { x: pick.x, y: pick.y } : null,
      };
    });
    islandBoot.bootMs = Date.now() - islandStarted;
    result.islandEditor = islandBoot;
    check(
      'island editor boots with the authored tree layer',
      islandBoot.ready && !islandBoot.bootError && islandBoot.trees >= 10,
      islandBoot.bootError || `${islandBoot.trees} trees in ${(islandBoot.bootMs / 1000).toFixed(1)}s`,
    );
    check(
      'island authored trees have a non-empty pick box',
      islandBoot.trees > 0 && islandBoot.empty === 0 && islandBoot.boxes === islandBoot.trees,
      `${islandBoot.boxes}/${islandBoot.trees} boxes, ${islandBoot.empty} empty`,
    );
    if (islandBoot.pick) {
      await islandPage.mouse.click(islandBoot.pick.x, islandBoot.pick.y);
      await sleep(300);
      const selected = await islandPage.evaluate(() => window.__mapEditor.state().selected);
      result.islandEditor.selected = selected;
      check(
        'clicking an island jungle tree selects it',
        !!selected && selected.kind === 'authored' && String(selected.id).includes('jungleTrees'),
        JSON.stringify(selected),
      );
    } else {
      note('island editor: no jungle tree projected inside the viewport — click check skipped');
    }
    const islandShot = `${OUT}/devtools-06-island-editor.png`;
    await islandPage.screenshot({ path: islandShot });
    result.screenshots.islandEditor = islandShot.replace(/\\/g, '/');
    await islandPage.close();
  }

  // =========================================================================
  // 4) Errors
  // =========================================================================
  console.log('\n[4] console / page errors');
  if (pageErrors.length) {
    for (const error of pageErrors.slice(0, 20)) note(error);
    if (pageErrors.length > 20) note(`… and ${pageErrors.length - 20} more`);
  } else if (!result.errors.length) {
    ok('0 console error / pageerror / requestfailed');
  }
  result.pageErrors = pageErrors;
} catch (error) {
  note(error.stack || error.message || String(error));
} finally {
  try {
    await browser?.close();
  } catch (_) {
    /* best effort */
  }
  if (viteChild) {
    try {
      viteChild.kill();
    } catch (_) {
      /* best effort */
    }
  }
  if (editorSandboxReady) {
    try {
      await rm(EDITOR_SANDBOX, { recursive: true, force: true });
    } catch (_) {
      /* best effort */
    }
  }
  result.finishedAt = new Date().toISOString();
  result.ok = result.errors.length === 0;
  await writeFile(resolve(OUT, 'devtools-qa.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log(`\ndev tools QA: ${result.ok ? 'PASS' : `FAIL (${result.errors.length} error${result.errors.length === 1 ? '' : 's'})`}  →  shots/devtools-qa.json\n`);
  if (!result.ok) process.exitCode = 1;
}
