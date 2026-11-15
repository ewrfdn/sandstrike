/**
 * SANDSTRIKE // map editor API test.
 *
 * Pure Node (no Playwright, no extra dependencies): starts the editor server from
 * `dev_tools/server/index.mjs` on an ephemeral port against a throw-away sandbox
 * under `.scratch/map-editor-api-test/<uuid>/`, then exercises the HTTP contract
 * from `dev_tools/MAP_EDITOR_SPEC.md` §4:
 *
 *   - discovery (health, maps list, manifest metadata, folder filtering)
 *   - reading `placements.json` (missing → []; existing → normalised values)
 *   - saving (payload validation, exact stable file bytes, no temp leftovers,
 *     round-trip GET, overwrite, version passthrough)
 *   - validation failures (model / coordinates / scale / rotation / unknown field
 *     / array shape / >2000 entries / body shape / malformed JSON)
 *   - unknown maps, path-traversal attempts (must not create files outside the
 *     maps root), 405s, unknown routes, non-API pass-through
 *   - `MAP_EDITOR_MAPS_ROOT` override
 *
 * The real `src/config/maps` is never touched: the server under test always gets
 * an explicit sandbox `mapsRoot` (the env override test points at the sandbox too).
 *
 * Run from the repository root:
 *   node scripts/map-editor-api-test.mjs
 *   npm run qa:editor-api
 *
 * Exit code: 0 when every check passes, 1 otherwise.
 */
import http from 'node:http';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createEditorApi, startEditorServer } from '../dev_tools/server/index.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRATCH_ROOT = path.join(REPO_ROOT, '.scratch', 'map-editor-api-test');

const ALPHA_ID = 'alpha-01';
const BETA_ID = 'beta-02';
const ALPHA_PATH = `/api/editor/maps/${ALPHA_ID}/placements`;
const BETA_PATH = `/api/editor/maps/${BETA_ID}/placements`;

let baseUrl = '';
let checksPassed = 0;
let checksFailed = 0;
let cleanupFailed = false;

const fmt = (value) => JSON.stringify(value);

/* ------------------------------------------------------------------------- */
/* Test harness                                                              */
/* ------------------------------------------------------------------------- */

function section(title) {
  console.log(`\n${title}`);
}

/** Run one named check; print PASS/FAIL and keep going. */
async function check(name, fn) {
  try {
    await fn();
    checksPassed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    checksFailed += 1;
    const detail = err && err.message ? err.message : String(err);
    console.log(`  FAIL  ${name}`);
    console.log(`        ${detail.replace(/\n/g, '\n        ')}`);
  }
}

function assertStatus(response, expected, label) {
  const bodyPreview = response.text.length > 400 ? `${response.text.slice(0, 400)}…` : response.text;
  assert.equal(response.status, expected, `${label}: expected HTTP ${expected}, got ${response.status} — ${bodyPreview}`);
}

function assertErrorBody(response, expectedCode) {
  assert.ok(response.json && typeof response.json === 'object', 'error response must be JSON');
  assert.equal(response.json.ok, false, `error body must have ok:false — ${response.text}`);
  assert.equal(typeof response.json.error, 'string', 'error body must have a string error');
  assert.ok(response.json.error.length > 0, 'error message must not be empty');
  if (expectedCode) assert.equal(response.json.code, expectedCode, `error code should be ${expectedCode} — ${response.text}`);
}

/** Minimal fetch wrapper that also returns parsed JSON. */
async function request(pathname, { method = 'GET', body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
    if (!Object.keys(init.headers).some((key) => key.toLowerCase() === 'content-type')) {
      init.headers['content-type'] = 'application/json';
    }
  }
  const response = await fetch(`${baseUrl}${pathname}`, init);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, text, json };
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server || !server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

const fileBytes = (target) => fsp.readFile(target);

/* ------------------------------------------------------------------------- */
/* Sandbox                                                                   */
/* ------------------------------------------------------------------------- */

async function createSandbox() {
  const sandbox = path.join(SCRATCH_ROOT, crypto.randomUUID());
  const mapsRoot = path.join(sandbox, 'maps');
  const alphaDir = path.join(mapsRoot, ALPHA_ID);
  const betaDir = path.join(mapsRoot, BETA_ID);
  const notAMapDir = path.join(mapsRoot, 'not-a-map');

  await fsp.mkdir(alphaDir, { recursive: true });
  await fsp.mkdir(betaDir, { recursive: true });
  await fsp.mkdir(notAMapDir, { recursive: true });

  // alpha-01: manifest only — `placements.json` is intentionally missing.
  await fsp.writeFile(
    path.join(alphaDir, 'map.json'),
    `${JSON.stringify({ format: 'sandstrike/map@2', id: ALPHA_ID, name: 'ALPHA ONE', subtitle: 'sandbox map' }, null, 2)}\n`,
    'utf8',
  );
  // beta-02: manifest + an existing authored placements file (overwrite target).
  await fsp.writeFile(
    path.join(betaDir, 'map.json'),
    `${JSON.stringify({ format: 'sandstrike/map@1', id: BETA_ID, name: 'BETA TWO', subtitle: 'existing placements' }, null, 2)}\n`,
    'utf8',
  );
  await fsp.writeFile(
    path.join(betaDir, 'placements.json'),
    `${JSON.stringify(
      { version: 1, placements: [{ model: 'crate', x: 1.5, y: 0, z: -2.25, ry: 0.5, s: 1.5 }] },
      null,
      2,
    )}\n`,
    'utf8',
  );
  // Folder without map.json: must not show up in GET /maps.
  await fsp.writeFile(path.join(notAMapDir, 'terrain.json'), '{}\n', 'utf8');

  return { sandbox, mapsRoot, alphaDir, betaDir, notAMapDir };
}

/* ------------------------------------------------------------------------- */
/* Main                                                                      */
/* ------------------------------------------------------------------------- */

async function main() {
  console.log('SANDSTRIKE // map editor API test');
  const sandboxInfo = await createSandbox();
  console.log(`sandbox: ${sandboxInfo.sandbox}`);

  const alphaPlacementsFile = path.join(sandboxInfo.alphaDir, 'placements.json');
  const betaPlacementsFile = path.join(sandboxInfo.betaDir, 'placements.json');

  // Payload used for the main alpha SAVE: barrel omits y/ry/s on purpose to
  // prove the server fills documented defaults (0 / 0 / 1).
  const alphaPayloadPlacements = [
    { model: 'crate', x: -2.6, y: 0, z: 23.4, ry: 0.2, s: 1 },
    { model: 'barrel', x: 4, z: -9.5 },
  ];
  const alphaExpectedPlacements = [
    { model: 'crate', x: -2.6, y: 0, z: 23.4, ry: 0.2, s: 1 },
    { model: 'barrel', x: 4, y: 0, z: -9.5, ry: 0, s: 1 },
  ];
  const alphaExpectedText = `${JSON.stringify({ version: 1, placements: alphaExpectedPlacements }, null, 2)}\n`;
  const alphaExpectedBytes = Buffer.from(alphaExpectedText, 'utf8');

  const betaInitialPlacements = [{ model: 'crate', x: 1.5, y: 0, z: -2.25, ry: 0.5, s: 1.5 }];
  const betaOverwritePlacements = [{ model: 'tower', x: 10, y: 2, z: 10, ry: -0.5, s: 0.5 }];

  let server = null;
  try {
    const started = await startEditorServer({ port: 0, mapsRoot: sandboxInfo.mapsRoot });
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}`;
    console.log(`server:  ${baseUrl} (ephemeral port)`);

    /* --------------------------------------------------------------- */
    section('[1] server / discovery');
    /* --------------------------------------------------------------- */

    await check('server binds 127.0.0.1 only', async () => {
      const address = server.address();
      assert.ok(address && typeof address === 'object', 'server must have an address');
      assert.equal(address.address, '127.0.0.1');
      assert.equal(typeof address.port, 'number');
      assert.ok(address.port > 0);
    });

    await check('GET /api/editor/health → ok + absolute mapsRoot', async () => {
      const response = await request('/api/editor/health');
      assertStatus(response, 200, 'health');
      assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.json.ok, true);
      assert.equal(response.json.mapsRoot, sandboxInfo.mapsRoot);
    });

    await check('GET /api/editor/maps → sorted ids, only folders with map.json', async () => {
      const response = await request('/api/editor/maps');
      assertStatus(response, 200, 'maps list');
      assert.equal(response.json.ok, true);
      assert.ok(Array.isArray(response.json.maps), 'maps must be an array');
      assert.deepEqual(
        response.json.maps.map((map) => map.id),
        [ALPHA_ID, BETA_ID],
        `unexpected map ids: ${fmt(response.json.maps)}`,
      );
    });

    await check('GET /api/editor/maps → manifest metadata (name/subtitle/format)', async () => {
      const response = await request('/api/editor/maps');
      const alpha = response.json.maps.find((map) => map.id === ALPHA_ID);
      const beta = response.json.maps.find((map) => map.id === BETA_ID);
      assert.deepEqual(alpha, { id: ALPHA_ID, name: 'ALPHA ONE', subtitle: 'sandbox map', format: 'sandstrike/map@2' });
      assert.deepEqual(beta, { id: BETA_ID, name: 'BETA TWO', subtitle: 'existing placements', format: 'sandstrike/map@1' });
    });

    /* --------------------------------------------------------------- */
    section('[2] reading placements.json');
    /* --------------------------------------------------------------- */

    await check('GET missing placements → [] with version 1', async () => {
      const response = await request(ALPHA_PATH);
      assertStatus(response, 200, 'GET missing placements');
      assert.deepEqual(response.json, {
        ok: true,
        mapId: ALPHA_ID,
        file: alphaPlacementsFile,
        relativeFile: `${ALPHA_ID}/placements.json`,
        version: 1,
        placements: [],
      });
    });

    await check('GET missing placements does not create the file', async () => {
      await assert.rejects(fileBytes(alphaPlacementsFile), /ENOENT/, 'GET must never create placements.json');
    });

    await check('GET existing placements → stored values + version', async () => {
      const response = await request(BETA_PATH);
      assertStatus(response, 200, 'GET existing placements');
      assert.equal(response.json.ok, true);
      assert.equal(response.json.mapId, BETA_ID);
      assert.equal(response.json.file, betaPlacementsFile);
      assert.equal(response.json.relativeFile, `${BETA_ID}/placements.json`);
      assert.equal(response.json.version, 1);
      assert.deepEqual(response.json.placements, betaInitialPlacements);
    });

    /* --------------------------------------------------------------- */
    section('[3] saving placements.json');
    /* --------------------------------------------------------------- */

    await check('PUT valid placements → ok metadata (count/bytes/file)', async () => {
      const response = await request(ALPHA_PATH, {
        method: 'PUT',
        body: { version: 1, placements: alphaPayloadPlacements },
      });
      assertStatus(response, 200, 'PUT valid');
      assert.equal(response.json.ok, true);
      assert.equal(response.json.mapId, ALPHA_ID);
      assert.equal(response.json.file, alphaPlacementsFile);
      assert.equal(response.json.relativeFile, `${ALPHA_ID}/placements.json`);
      assert.equal(response.json.count, 2);
      assert.equal(response.json.bytes, alphaExpectedBytes.length);
    });

    await check('PUT created exactly one placements.json, no temp leftovers', async () => {
      const entries = (await fsp.readdir(sandboxInfo.alphaDir)).sort();
      assert.deepEqual(entries, ['map.json', 'placements.json'], `unexpected files: ${fmt(entries)}`);
      assert.deepEqual(entries.filter((entry) => entry.endsWith('.tmp')), [], 'atomic temp files must be renamed away');
    });

    await check('written file bytes match stable serialisation', async () => {
      const actual = await fileBytes(alphaPlacementsFile);
      assert.deepEqual(actual, alphaExpectedBytes, `unexpected file bytes:\n${actual.toString('utf8')}`);
      const text = actual.toString('utf8');
      assert.ok(text.endsWith('\n'), 'file must end with a newline');
      assert.ok(!text.endsWith('\n\n'), 'file must end with exactly one newline');
      assert.ok(
        text.startsWith('{\n  "version": 1,\n  "placements": [\n'),
        `unexpected top-level formatting:\n${text.slice(0, 80)}`,
      );
    });

    await check('written file keeps field order model,x,y,z,ry,s', async () => {
      const text = await fsp.readFile(alphaPlacementsFile, 'utf8');
      const firstEntry = text.slice(text.indexOf('"placements"'));
      const fields = ['"model"', '"x"', '"y"', '"z"', '"ry"', '"s"'];
      const positions = fields.map((field) => firstEntry.indexOf(field));
      assert.ok(positions.every((position) => position >= 0), `missing placement field in: ${firstEntry}`);
      const sorted = [...positions].sort((a, b) => a - b);
      assert.deepEqual(positions, sorted, `field order must be ${fields.join(',')} — got ${fmt(positions)}`);
      assert.equal(new Set(positions).size, fields.length, 'placement fields must be unique');
    });

    await check('GET round-trip matches saved placements (defaults filled in)', async () => {
      const response = await request(ALPHA_PATH);
      assertStatus(response, 200, 'GET round-trip');
      assert.equal(response.json.version, 1);
      assert.deepEqual(response.json.placements, alphaExpectedPlacements);
    });

    await check('PUT overwrites existing placements.json (beta, version passthrough)', async () => {
      const response = await request(BETA_PATH, {
        method: 'PUT',
        body: { version: 2, placements: betaOverwritePlacements },
      });
      assertStatus(response, 200, 'PUT overwrite');
      assert.equal(response.json.count, 1);
      const written = JSON.parse(await fsp.readFile(betaPlacementsFile, 'utf8'));
      assert.equal(written.version, 2);
      assert.deepEqual(written.placements, betaOverwritePlacements);
      const roundTrip = await request(BETA_PATH);
      assertStatus(roundTrip, 200, 'GET after overwrite');
      assert.equal(roundTrip.json.version, 2);
      assert.deepEqual(roundTrip.json.placements, betaOverwritePlacements);
    });

    /* --------------------------------------------------------------- */
    section('[4] payload validation (400, file untouched)');
    /* --------------------------------------------------------------- */

    const validAlphaTextAfterSave = await fsp.readFile(alphaPlacementsFile, 'utf8');

    const invalidPayloads = [
      ['missing model', { placements: [{ x: 0, z: 0 }] }],
      ['blank model', { placements: [{ model: '   ', x: 0, z: 0 }] }],
      ['non-string model', { placements: [{ model: 12, x: 0, z: 0 }] }],
      ['model longer than 64 chars', { placements: [{ model: 'm'.repeat(65), x: 0, z: 0 }] }],
      ['missing x', { placements: [{ model: 'crate', z: 0 }] }],
      ['null x (JSON cannot express NaN)', { placements: [{ model: 'crate', x: null, z: 0 }] }],
      ['x above +500', { placements: [{ model: 'crate', x: 500.001, z: 0 }] }],
      ['z below -500', { placements: [{ model: 'crate', x: 0, z: -501 }] }],
      ['y out of range', { placements: [{ model: 'crate', x: 0, y: 900, z: 0 }] }],
      ['scale below 0.05', { placements: [{ model: 'crate', x: 0, z: 0, s: 0.01 }] }],
      ['scale above 10', { placements: [{ model: 'crate', x: 0, z: 0, s: 10.01 }] }],
      ['non-finite ry', { placements: [{ model: 'crate', x: 0, z: 0, ry: null }] }],
      ['unknown placement field', { placements: [{ model: 'crate', x: 0, y: 0, z: 0, ry: 0, s: 1, scale: 2 }] }],
      ['placement that is not an object', { placements: [[]] }],
      ['placements that is not an array', { placements: 'nope' }],
      ['too many placements (2001)', { placements: Array.from({ length: 2001 }, () => ({ model: 'crate', x: 0, z: 0 })) }],
      ['unknown body field', { version: 1, placements: [], mapId: ALPHA_ID }],
      ['non-integer version', { version: 'one', placements: [] }],
      ['body that is not an object', []],
    ];

    for (const [name, payload] of invalidPayloads) {
      await check(`PUT rejects ${name}`, async () => {
        const response = await request(ALPHA_PATH, { method: 'PUT', body: payload });
        assertStatus(response, 400, `PUT ${name}`);
        assertErrorBody(response);
      });
    }

    await check('PUT rejects malformed JSON body (400 BAD_JSON)', async () => {
      const response = await request(ALPHA_PATH, { method: 'PUT', body: '{"placements": [' });
      assertStatus(response, 400, 'PUT malformed JSON');
      assertErrorBody(response, 'BAD_JSON');
    });

    await check('PUT rejects oversized body (413) instead of buffering it', async () => {
      const response = await request(ALPHA_PATH, {
        method: 'PUT',
        body: JSON.stringify({ placements: [], padding: 'x'.repeat(1200 * 1024) }),
      });
      assertStatus(response, 413, 'PUT oversized body');
      assertErrorBody(response, 'BODY_TOO_LARGE');
    });

    await check('failed PUTs never touched the saved file', async () => {
      assert.equal(await fsp.readFile(alphaPlacementsFile, 'utf8'), validAlphaTextAfterSave);
      const entries = (await fsp.readdir(sandboxInfo.alphaDir)).sort();
      assert.deepEqual(entries, ['map.json', 'placements.json'], `unexpected files after invalid PUTs: ${fmt(entries)}`);
    });

    /* --------------------------------------------------------------- */
    section('[5] errors and security');
    /* --------------------------------------------------------------- */

    await check('GET unknown map → 404 UNKNOWN_MAP', async () => {
      const response = await request('/api/editor/maps/no-such-map/placements');
      assertStatus(response, 404, 'GET unknown map');
      assertErrorBody(response, 'UNKNOWN_MAP');
    });

    await check('PUT unknown map → 404 UNKNOWN_MAP', async () => {
      const response = await request('/api/editor/maps/no-such-map/placements', {
        method: 'PUT',
        body: { placements: [] },
      });
      assertStatus(response, 404, 'PUT unknown map');
      assertErrorBody(response, 'UNKNOWN_MAP');
    });

    await check('path traversal GET (../) → 400 BAD_MAP_ID', async () => {
      const response = await request(`/api/editor/maps/${encodeURIComponent('../escape')}/placements`);
      assertStatus(response, 400, 'traversal GET');
      assertErrorBody(response, 'BAD_MAP_ID');
    });

    await check('path traversal PUT (../) is rejected and creates no file outside mapsRoot', async () => {
      const response = await request(`/api/editor/maps/${encodeURIComponent('../escape')}/placements`, {
        method: 'PUT',
        body: { placements: [{ model: 'crate', x: 0, z: 0 }] },
      });
      assertStatus(response, 400, 'traversal PUT');
      assertErrorBody(response, 'BAD_MAP_ID');
      await assert.rejects(
        fileBytes(path.join(sandboxInfo.sandbox, 'escape', 'placements.json')),
        /ENOENT/,
        'traversal PUT must not write outside the maps root',
      );
    });

    await check('path traversal via backslash → 400 BAD_MAP_ID', async () => {
      const response = await request('/api/editor/maps/..%5Cescape/placements');
      assertStatus(response, 400, 'backslash traversal GET');
      assertErrorBody(response, 'BAD_MAP_ID');
    });

    await check('absolute-path map id → 400 BAD_MAP_ID', async () => {
      const response = await request(`/api/editor/maps/${encodeURIComponent('C:\\Windows')}/placements`);
      assertStatus(response, 400, 'absolute path id');
      assertErrorBody(response, 'BAD_MAP_ID');
    });

    await check('dot-dot map id is rejected (400, or 404 after URL normalisation)', async () => {
      // WHATWG URL parsing collapses `..` / `%2e%2e` path segments before routing,
      // so this request can surface as "unknown route" (404) instead of a bad id.
      // Either way it is a JSON 4xx rejection, never a map lookup.
      const response = await request('/api/editor/maps/%2e%2e/placements');
      assert.ok([400, 404].includes(response.status), `expected a 4xx rejection, got ${response.status}`);
      assertErrorBody(response);
    });

    await check('POST /api/editor/maps → 405 with Allow header', async () => {
      const response = await request('/api/editor/maps', { method: 'POST', body: {} });
      assertStatus(response, 405, 'POST maps');
      assertErrorBody(response, 'METHOD_NOT_ALLOWED');
      assert.equal(response.headers.get('allow'), 'GET');
    });

    await check('DELETE placements → 405 with Allow: GET, PUT', async () => {
      const response = await request(ALPHA_PATH, { method: 'DELETE' });
      assertStatus(response, 405, 'DELETE placements');
      assertErrorBody(response, 'METHOD_NOT_ALLOWED');
      assert.equal(response.headers.get('allow'), 'GET, PUT');
    });

    await check('PUT /api/editor/health → 405 with Allow: GET', async () => {
      const response = await request('/api/editor/health', { method: 'PUT', body: {} });
      assertStatus(response, 405, 'PUT health');
      assertErrorBody(response, 'METHOD_NOT_ALLOWED');
      assert.equal(response.headers.get('allow'), 'GET');
    });

    await check('unknown /api/editor route → 404 JSON', async () => {
      const response = await request('/api/editor/maps/alpha-01');
      assertStatus(response, 404, 'unknown route');
      assertErrorBody(response, 'NOT_FOUND');
    });

    await check('non-API path calls next() (middleware composition)', async () => {
      const api = createEditorApi({ mapsRoot: sandboxInfo.mapsRoot });
      const probe = http.createServer((req, res) => {
        api(req, res, () => {
          res.statusCode = 200;
          res.setHeader('content-type', 'text/plain');
          res.end('next-called');
        });
      });
      await new Promise((resolve, reject) => {
        probe.once('error', reject);
        probe.listen(0, '127.0.0.1', resolve);
      });
      try {
        const probePort = probe.address().port;
        const passthrough = await fetch(`http://127.0.0.1:${probePort}/index.html`);
        assert.equal(passthrough.status, 200);
        assert.equal(await passthrough.text(), 'next-called');
        const health = await fetch(`http://127.0.0.1:${probePort}/api/editor/health`);
        assert.equal(health.status, 200);
        assert.equal((await health.json()).ok, true);
      } finally {
        await closeServer(probe);
      }
    });

    /* --------------------------------------------------------------- */
    section('[6] configuration');
    /* --------------------------------------------------------------- */

    await check('MAP_EDITOR_MAPS_ROOT overrides the default maps root', async () => {
      const previous = process.env.MAP_EDITOR_MAPS_ROOT;
      process.env.MAP_EDITOR_MAPS_ROOT = sandboxInfo.mapsRoot;
      let envServer = null;
      try {
        const started = await startEditorServer({ port: 0 });
        envServer = started.server;
        const response = await fetch(`http://127.0.0.1:${started.port}/api/editor/health`);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.ok, true);
        assert.equal(body.mapsRoot, sandboxInfo.mapsRoot);
      } finally {
        if (previous === undefined) delete process.env.MAP_EDITOR_MAPS_ROOT;
        else process.env.MAP_EDITOR_MAPS_ROOT = previous;
        await closeServer(envServer);
      }
    });
  } finally {
    if (server) await closeServer(server);
    try {
      await fsp.rm(sandboxInfo.sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      // Best-effort: remove the shared parent when no concurrent run is using it.
      try {
        await fsp.rmdir(SCRATCH_ROOT);
      } catch {
        /* not empty or already gone — fine */
      }
      console.log('\nsandbox cleaned up');
    } catch (err) {
      cleanupFailed = true;
      console.log(`\nWARN sandbox cleanup failed: ${err.message}`);
    }
  }

  const total = checksPassed + checksFailed;
  console.log(`\n${checksPassed}/${total} checks passed${checksFailed > 0 ? `, ${checksFailed} failed` : ''}`);
  if (checksFailed === 0 && !cleanupFailed) {
    console.log('RESULT: PASS');
    process.exitCode = 0;
  } else {
    console.log('RESULT: FAIL');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\nRESULT: FAIL — test harness crashed');
  console.error(err);
  process.exitCode = 1;
});
