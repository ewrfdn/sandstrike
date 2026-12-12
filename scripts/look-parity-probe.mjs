/**
 * SANDSTRIKE // GAME-LOOK PARITY PROBE — `npm run qa:look`
 *
 * Why this exists: the dev tools build the real world through the same
 * `createWorld()` as the game, but the *image* used to be produced by a
 * hand-written `renderer.render()` call. That silently dropped bloom, sun
 * shafts, SSAO, the SandGrade colour grade, the sand normal-map polish and used
 * a different exposure / pixel-ratio cap — the map viewer and map editor looked
 * flat and over-saturated next to the shipping game.
 *
 * The renderer + post stack now come from `src/render/look.js`, shared by
 * `src/main.js` and `dev_tools/ui/src/stage/map-stage.js`. This probe boots both
 * sides and asserts the display chain is byte-identical in configuration:
 *
 *   - renderer: tone mapping, exposure, output colour space, shadow map type /
 *     enabled flag, internal pixel ratio (per-tier DPR cap);
 *   - post stack: pass ORDER, per-tier quality budget, AO state, grain amount;
 *   - dev tools only: `?look=raw` really bypasses the stack and GAME restores it,
 *     for both the map viewer (`__mapStage`) and the map editor (`__mapEditor`).
 *
 * Servers: the script starts `node serve.mjs` (game, port 8080) and the Vite dev
 * server (dev tools, port 5199) itself when they are not already reachable; set
 * GAME_URL / TOOLS_URL to reuse running ones. Requires local Chrome +
 * playwright-core (same contract as `npm run qa:devtools`).
 *
 * Output: `shots/look-parity.json`; exits 1 on any failed check / page error.
 *
 * Env:
 *   QUALITY=high            quality tier both sides render at
 *   MAP=outpost-07          map for the game + viewer pages (island-01 = heavy)
 *   GPU=1                   render on the real D3D11 device instead of SwiftShader
 *   LOOK_PROBE_SKIP_EDITOR=1  skip the (slow) map-editor page
 *   CHROME_PATH=...         Chrome/Edge executable
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const QUALITY = process.env.QUALITY || 'high';
const MAP_ID = process.env.MAP || 'outpost-07';
const GAME_PORT = Number(process.env.GAME_PORT || 8080);
const TOOLS_PORT = Number(process.env.TOOLS_PORT || 5199);
const GAME_URL = (process.env.GAME_URL || `http://127.0.0.1:${GAME_PORT}`).replace(/\/$/, '');
const TOOLS_URL = (process.env.TOOLS_URL || `http://127.0.0.1:${TOOLS_PORT}`).replace(/\/$/, '');
const SKIP_EDITOR = process.env.LOOK_PROBE_SKIP_EDITOR === '1';
const USE_GPU = process.env.GPU === '1';
const OUT = resolve('shots');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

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

if (!existsSync(CHROME)) {
  console.error(`[qa:look] Chrome not found: ${CHROME}\nSet CHROME_PATH to a Chrome/Edge executable.`);
  process.exit(1);
}
await mkdir(OUT, { recursive: true });

const result = {
  quality: QUALITY,
  map: MAP_ID,
  game: null,
  viewer: null,
  editor: null,
  checks: {},
  errors: [],
  startedAt: new Date().toISOString(),
};

function check(name, condition, detail = '') {
  result.checks[name] = { ok: Boolean(condition), detail };
  if (condition) console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    result.errors.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
  return Boolean(condition);
}

/** Same-value comparison that tolerates float noise (exposure, grain). */
const same = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;

/**
 * Canonical pass names. The dev tools load the addons through Vite's dep
 * optimizer (esbuild), which may prefix the class binding (`_UnrealBloomPass`),
 * so the constructor name alone is not a stable identifier across the two pages.
 */
const canonicalPasses = (passes) => (passes || []).map((name) => String(name).replace(/^_+/, ''));

// ---------------------------------------------------------------------------
// Server lifecycle
// ---------------------------------------------------------------------------
const children = [];
async function responds(url) {
  try {
    const response = await fetch(`${url}/`, { signal: AbortSignal.timeout(2500) });
    return response.ok;
  } catch (_) {
    return false;
  }
}

async function waitForServer(url, label, child) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (await responds(url)) return;
    if (child && child.exitCode !== null) throw new Error(`${label} exited early with code ${child.exitCode}`);
    await sleep(300);
  }
  throw new Error(`${label} did not respond at ${url} within 90s`);
}

async function ensureServers() {
  if (await responds(GAME_URL)) {
    console.log(`  · reusing game server at ${GAME_URL}`);
  } else {
    console.log(`  · starting game server on ${GAME_URL}`);
    const child = spawn(process.execPath, ['serve.mjs'], {
      env: { ...process.env, PORT: String(GAME_PORT), BROWSER: 'none' },
      stdio: 'ignore',
      windowsHide: true,
    });
    children.push(child);
    await waitForServer(GAME_URL, 'serve.mjs', child);
  }

  if (await responds(TOOLS_URL)) {
    console.log(`  · reusing dev tools server at ${TOOLS_URL}`);
  } else {
    const viteBin = resolve('node_modules/vite/bin/vite.js');
    if (!existsSync(viteBin)) throw new Error('vite is not installed — run `npm install` first');
    console.log(`  · starting Vite dev server on ${TOOLS_URL}`);
    const child = spawn(process.execPath, [viteBin, 'dev_tools/ui', '--port', String(TOOLS_PORT)], {
      // HMR off: a concurrent save in src/ must not reload the probed pages.
      env: { ...process.env, BROWSER: 'none', DEV_TOOLS_QA: '1' },
      stdio: 'ignore',
      windowsHide: true,
    });
    children.push(child);
    await waitForServer(TOOLS_URL, 'vite', child);
  }
}

// ---------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------
const pageErrors = [];
function watch(page, label) {
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(`[${label} console] ${message.text()}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`[${label} pageerror] ${error.message}`));
}

/** Read the display chain out of a dev-tools map stage (`__mapStage`). */
const STAGE_LOOK_SNAPSHOT = () => {
  const stage = window.__mapStage;
  const state = stage.state();
  const postfx = stage.debug.look;
  return {
    look: state.look,
    postfx: state.postfx,
    renderer: {
      toneMapping: stage.debug.renderer.toneMapping,
      exposure: stage.debug.renderer.toneMappingExposure,
      outputColorSpace: stage.debug.renderer.outputColorSpace,
      shadowMapType: stage.debug.renderer.shadowMap.type,
      shadows: stage.debug.renderer.shadowMap.enabled,
      pixelRatio: stage.debug.renderer.getPixelRatio(),
    },
    passes: postfx?.composer?.passes?.map((pass) => pass.constructor.name) || [],
    postfxQuality: postfx?.quality ?? null,
    aoActive: postfx?.ambientOcclusionActive ?? null,
    grain: postfx?.grainAmount ?? null,
    /** Live bloom strength (eye level = shipping value; overview = damped). */
    bloom: postfx?.bloom?.strength ?? null,
  };
};

let browser = null;

try {
  await ensureServers();
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: USE_GPU ? GPU_ARGS : SWIFTSHADER_ARGS,
  });

  // =========================================================================
  // 1) Shipping game — the reference display chain
  // =========================================================================
  console.log('\n[1] game (reference)');
  const gamePage = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  watch(gamePage, 'game');
  await gamePage.goto(
    `${GAME_URL}/?dev=1&quality=${QUALITY}&map=${encodeURIComponent(MAP_ID)}`,
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  await gamePage.waitForFunction(
    () => window.__sandstrike?.postfx || window.__sandstrikeApp?.state === 'fatal',
    null,
    { timeout: 300000 },
  );
  const game = await gamePage.evaluate(async () => {
    const s = window.__sandstrike;
    if (!s?.postfx) return { bootError: 'game booted without a post stack (__sandstrike.postfx missing)' };
    const snap = () => ({
      renderer: {
        toneMapping: s.renderer.toneMapping,
        exposure: s.renderer.toneMappingExposure,
        outputColorSpace: s.renderer.outputColorSpace,
        shadowMapType: s.renderer.shadowMap.type,
        shadows: s.renderer.shadowMap.enabled,
        pixelRatio: s.renderer.getPixelRatio(),
      },
      passes: s.postfx.composer?.passes?.map((pass) => pass.constructor.name) || [],
      postfxQuality: s.postfx.quality,
      aoActive: s.postfx.ambientOcclusionActive,
      grain: s.postfx.grainAmount,
      bloom: s.postfx.bloom ? s.postfx.bloom.strength : null,
    });
    const bootTier = snap();
    // Same live quality switch the SYSTEM CONFIG panel drives (applyQuality).
    s.setQuality('lowest');
    await new Promise((done) => setTimeout(done, 400));
    const lowestTier = snap();
    s.setQuality('high');
    return { ...bootTier, lowest: lowestTier, mapId: s.mapId, gameState: s.game?.state ?? null };
  });
  result.game = game;
  await gamePage.close();
  if (game.bootError) throw new Error(`game boot failed: ${game.bootError}`);

  game.passes = canonicalPasses(game.passes);
  game.lowest.passes = canonicalPasses(game.lowest.passes);
  const reference = game.passes.filter((name) => name !== 'ViewModelPass');
  const referenceLowest = game.lowest.passes.filter((name) => name !== 'ViewModelPass');
  console.log(`  · passes: ${reference.join(' -> ')}`);
  console.log(
    `  · exposure ${game.renderer.exposure} · shadow ${game.renderer.shadowMapType}/${game.renderer.shadows} · dpr ${game.renderer.pixelRatio}`,
  );
  console.log(`  · LOWEST passes: ${referenceLowest.join(' -> ')} · dpr ${game.lowest.renderer.pixelRatio}`);

  // =========================================================================
  // 2) Map viewer — must image the scene through the same chain
  // =========================================================================
  console.log('\n[2] map viewer (GAME LOOK)');
  const viewerPage = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  watch(viewerPage, 'viewer');
  await viewerPage.goto(
    `${TOOLS_URL}/?automation=1&tab=map&quality=${QUALITY}&map=${encodeURIComponent(MAP_ID)}`,
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  await viewerPage.waitForFunction(() => window.__mapStage?.state?.().ready === true, null, { timeout: 300000 });
  const viewer = await viewerPage.evaluate(STAGE_LOOK_SNAPSHOT);
  viewer.passes = canonicalPasses(viewer.passes);
  result.viewer = viewer;
  console.log(`  · passes: ${viewer.passes.join(' -> ')}`);

  check('viewer boots in GAME LOOK', viewer.look === 'game' && viewer.postfx === true, `look=${viewer.look} postfx=${viewer.postfx}`);
  check('viewer tone mapping matches the game', viewer.renderer.toneMapping === game.renderer.toneMapping, `${viewer.renderer.toneMapping} vs ${game.renderer.toneMapping}`);
  check('viewer exposure matches the game', same(viewer.renderer.exposure, game.renderer.exposure), `${viewer.renderer.exposure} vs ${game.renderer.exposure}`);
  check(
    'viewer output colour space matches the game',
    viewer.renderer.outputColorSpace === game.renderer.outputColorSpace,
    `${viewer.renderer.outputColorSpace} vs ${game.renderer.outputColorSpace}`,
  );
  check(
    'viewer shadow map type / switch match the game',
    viewer.renderer.shadowMapType === game.renderer.shadowMapType && viewer.renderer.shadows === game.renderer.shadows,
    `type ${viewer.renderer.shadowMapType}/${game.renderer.shadowMapType} · shadows ${viewer.renderer.shadows}/${game.renderer.shadows}`,
  );
  check(
    'viewer internal pixel ratio matches the game',
    same(viewer.renderer.pixelRatio, game.renderer.pixelRatio, 1e-6),
    `${viewer.renderer.pixelRatio} vs ${game.renderer.pixelRatio}`,
  );
  check(
    'viewer post stack pass order matches the game',
    viewer.passes.join(',') === reference.join(','),
    viewer.passes.join(' -> '),
  );
  check('viewer post stack quality tier matches the game', viewer.postfxQuality === game.postfxQuality, `${viewer.postfxQuality} vs ${game.postfxQuality}`);
  check('viewer ambient occlusion matches the game', viewer.aoActive === game.aoActive, `${viewer.aoActive} vs ${game.aoActive}`);
  check('viewer film grain matches the game', same(viewer.grain, game.grain, 1e-9), `${viewer.grain} vs ${game.grain}`);
  check(
    'viewer bloom strength matches the game at eye level (overview assist idle)',
    same(viewer.bloom, game.bloom, 1e-6),
    `${viewer.bloom} vs ${game.bloom}`,
  );

  // RAW must genuinely bypass the stack, GAME must restore it.
  const raw = await viewerPage.evaluate(() => {
    window.__mapStage.setLookMode('raw');
    return window.__mapStage.state();
  });
  check('viewer RAW mode disables the post stack', raw.look === 'raw' && raw.postfx === false, `look=${raw.look} postfx=${raw.postfx}`);
  const restored = await viewerPage.evaluate(() => {
    const stage = window.__mapStage;
    stage.setLookMode('game');
    const postfx = stage.debug.look;
    return {
      look: stage.state().look,
      postfx: stage.state().postfx,
      passes: postfx?.composer?.passes?.map((pass) => pass.constructor.name) || [],
    };
  });
  restored.passes = canonicalPasses(restored.passes);
  check(
    'viewer GAME mode restores the same chain',
    restored.postfx === true && restored.passes.join(',') === reference.join(','),
    restored.passes.join(' -> '),
  );

  // Live quality switch (LOWEST = no AO / bloom / rays, no shadow pass, DPR 0.55).
  const viewerLowest = await viewerPage.evaluate(async () => {
    const stage = window.__mapStage;
    stage.setQuality('lowest');
    await new Promise((done) => setTimeout(done, 400));
    const postfx = stage.debug.look;
    const snapshot = {
      renderer: {
        toneMapping: stage.debug.renderer.toneMapping,
        exposure: stage.debug.renderer.toneMappingExposure,
        outputColorSpace: stage.debug.renderer.outputColorSpace,
        shadowMapType: stage.debug.renderer.shadowMap.type,
        shadows: stage.debug.renderer.shadowMap.enabled,
        pixelRatio: stage.debug.renderer.getPixelRatio(),
      },
      passes: postfx?.composer?.passes?.map((pass) => pass.constructor.name) || [],
      postfxQuality: postfx?.quality ?? null,
      aoActive: postfx?.ambientOcclusionActive ?? null,
    };
    stage.setQuality('high');
    return snapshot;
  });
  viewerLowest.passes = canonicalPasses(viewerLowest.passes);
  result.viewerLowest = viewerLowest;
  check(
    'LOWEST tier: viewer passes match the game',
    viewerLowest.passes.join(',') === referenceLowest.join(','),
    viewerLowest.passes.join(' -> '),
  );
  check(
    'LOWEST tier: viewer renderer matches the game',
    viewerLowest.renderer.toneMapping === game.lowest.renderer.toneMapping &&
      same(viewerLowest.renderer.exposure, game.lowest.renderer.exposure) &&
      viewerLowest.renderer.shadows === game.lowest.renderer.shadows &&
      same(viewerLowest.renderer.pixelRatio, game.lowest.renderer.pixelRatio, 1e-6),
    `dpr ${viewerLowest.renderer.pixelRatio}/${game.lowest.renderer.pixelRatio} · shadows ${viewerLowest.renderer.shadows}/${game.lowest.renderer.shadows}`,
  );
  check(
    'LOWEST tier: viewer post stack drops AO/bloom/rays like the game',
    viewerLowest.postfxQuality === 'lowest' && viewerLowest.aoActive === game.lowest.aoActive,
    `quality ${viewerLowest.postfxQuality} · ao ${viewerLowest.aoActive}/${game.lowest.aoActive}`,
  );
  await viewerPage.close();

  // =========================================================================
  // 3) Map editor — same stage, delegated look switch
  // =========================================================================
  if (SKIP_EDITOR) {
    console.log('\n[3] map editor — skipped (LOOK_PROBE_SKIP_EDITOR=1)');
  } else {
    console.log('\n[3] map editor (GAME LOOK)');
    const editorPage = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    watch(editorPage, 'editor');
    await editorPage.goto(
      `${TOOLS_URL}/?automation=1&tab=editor&quality=${QUALITY}&map=outpost-07`,
      { waitUntil: 'domcontentloaded', timeout: 60000 },
    );
    await editorPage.waitForFunction(
      () => window.__mapEditor?.state?.().ready === true || window.__mapEditor?.bootError,
      null,
      { timeout: 420000 },
    );
    const editor = await editorPage.evaluate(() => {
      const controller = window.__mapEditor;
      const state = controller.state();
      const stage = controller.debug.mapStage;
      const postfx = stage?.debug?.look || null;
      return {
        bootError: controller.bootError,
        look: state.look,
        postfx: state.postfx,
        renderer: stage
          ? {
              toneMapping: stage.debug.renderer.toneMapping,
              exposure: stage.debug.renderer.toneMappingExposure,
              outputColorSpace: stage.debug.renderer.outputColorSpace,
              shadowMapType: stage.debug.renderer.shadowMap.type,
              shadows: stage.debug.renderer.shadowMap.enabled,
              pixelRatio: stage.debug.renderer.getPixelRatio(),
            }
          : null,
        passes: postfx?.composer?.passes?.map((pass) => pass.constructor.name) || [],
        postfxQuality: postfx?.quality ?? null,
        aoActive: postfx?.ambientOcclusionActive ?? null,
      };
    });
    result.editor = editor;
    editor.passes = canonicalPasses(editor.passes);
    if (editor.bootError) {
      result.errors.push(`editor boot error: ${editor.bootError}`);
      console.error(`  ✗ editor boot error — ${editor.bootError}`);
    }
    check('editor boots in GAME LOOK', editor.look === 'game' && editor.postfx === true, `look=${editor.look} postfx=${editor.postfx}`);
    check(
      'editor display chain matches the game',
      !!editor.renderer &&
        editor.renderer.toneMapping === game.renderer.toneMapping &&
        same(editor.renderer.exposure, game.renderer.exposure) &&
        editor.renderer.outputColorSpace === game.renderer.outputColorSpace &&
        editor.renderer.shadowMapType === game.renderer.shadowMapType &&
        editor.renderer.shadows === game.renderer.shadows,
      editor.renderer ? `exposure ${editor.renderer.exposure} · shadows ${editor.renderer.shadows} · dpr ${editor.renderer.pixelRatio}` : 'no stage',
    );
    check(
      'editor post stack pass order matches the game',
      editor.passes.join(',') === reference.join(','),
      editor.passes.join(' -> '),
    );

    const editorRaw = await editorPage.evaluate(() => {
      window.__mapEditor.setLookMode('raw');
      return window.__mapEditor.state();
    });
    check('editor RAW mode disables the post stack', editorRaw.look === 'raw' && editorRaw.postfx === false, `look=${editorRaw.look} postfx=${editorRaw.postfx}`);
    const editorBack = await editorPage.evaluate(() => {
      const applied = window.__mapEditor.setLookMode('game');
      const state = window.__mapEditor.state();
      return { applied, look: state.look, postfx: state.postfx };
    });
    check('editor GAME mode restores the post stack', editorBack.applied === 'game' && editorBack.postfx === true, `look=${editorBack.look} postfx=${editorBack.postfx}`);
    await editorPage.close();
  }
} catch (error) {
  result.errors.push(`fatal: ${error.message}`);
  console.error('  ✗', error.message);
} finally {
  if (browser) await browser.close().catch(() => {});
  for (const child of children) {
    try {
      child.kill();
    } catch (_) {
      /* best effort */
    }
  }
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------
if (pageErrors.length) {
  result.errors.push(...pageErrors);
  console.error('\npage errors:\n' + pageErrors.join('\n'));
}
const failed = Object.values(result.checks).filter((entry) => !entry.ok).length;
result.ok = failed === 0 && result.errors.length === 0;
result.finishedAt = new Date().toISOString();
await writeFile(resolve(OUT, 'look-parity.json'), JSON.stringify(result, null, 2), 'utf8');

console.log(`\nlook parity: ${result.ok ? 'OK' : 'FAILED'} — ${Object.keys(result.checks).length - failed}/${Object.keys(result.checks).length} checks`);
console.log(`summary -> shots/look-parity.json`);
process.exit(result.ok ? 0 : 1);
