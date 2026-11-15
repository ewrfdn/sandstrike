/**
 * SANDSTRIKE // map editor API test.
 *
 * Pure Node (no Playwright, no extra dependencies): starts the editor server from
 * `dev_tools/server/index.mjs` on an ephemeral port against a throw-away sandbox
 * under `.scratch/map-editor-api-test/<uuid>/`, then exercises the HTTP contract
 * from `dev_tools/MAP_EDITOR_SPEC.md` §4 and `dev_tools/MAP_EDITOR_V2_SPEC.md` §5:
 *
 *   - discovery (health, maps list, manifest metadata, folder filtering)
 *   - reading `placements.json` (missing → []; existing → normalised values)
 *   - saving placements (payload validation, exact stable file bytes, no temp
 *     leftovers, round-trip GET, overwrite, version passthrough)
 *   - v2 `edits.json`: GET missing → empty arrays without creating the file,
 *     PUT overrides/removals/duplicates, exact stable bytes and key order,
 *     round-trip GET, overwrite of an existing/corrupt file
 *   - v2 edits validation: unknown category, out-of-range/non-integer index,
 *     unsupported yaw/scale/remove per category (lampPosts / barrels / hero),
 *     duplicate targets, duplicate-unsupported extras, numeric ranges, unknown
 *     fields, body shape/limits, malformed/oversized bodies (each failure leaves
 *     the previous file byte-identical)
 *   - corrupt `edits.json` → 500 BAD_EDITS_FILE (never silently "empty")
 *   - unknown maps, path-traversal attempts (must not create files outside the
 *     maps root), 405s, unknown routes, non-API pass-through
 *   - `MAP_EDITOR_MAPS_ROOT` override
 *
 * The sandbox maps are realistic copies of the real `src/config/maps/outpost-07`
 * (v1) / `island-01` (v2) parts, because the edits API validates every target
 * against the pristine map data via the real format adapters + editable registry.
 * The real `src/config/maps` is never written: the server under test always gets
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
/** Real maps copied into the sandbox (never modified) to give the edits API real data. */
const REAL_MAPS_ROOT = path.join(REPO_ROOT, 'src', 'config', 'maps');

const ALPHA_ID = 'alpha-01';
const BETA_ID = 'beta-02';
const ALPHA_PATH = `/api/editor/maps/${ALPHA_ID}/placements`;
const BETA_PATH = `/api/editor/maps/${BETA_ID}/placements`;
const ALPHA_EDITS_PATH = `/api/editor/maps/${ALPHA_ID}/edits`;
const BETA_EDITS_PATH = `/api/editor/maps/${BETA_ID}/edits`;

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

/**
 * Assert the error body carries an `issues` array. `field` may be a field name to match,
 * `null` to only require a non-empty array, or `undefined` to skip the issue check.
 */
function assertIssuesInclude(response, field) {
  if (field === undefined) return;
  const issues = response.json?.issues;
  assert.ok(Array.isArray(issues) && issues.length > 0, `expected a non-empty issues array — ${response.text}`);
  if (field === null) return;
  assert.ok(
    issues.some((issue) => issue && issue.field === field),
    `expected an issue for field "${field}" — ${response.text}`,
  );
}

/** Assert the given quoted field names appear once, in exactly this order. */
function assertFieldOrder(block, fields) {
  const positions = fields.map((field) => block.indexOf(field));
  assert.ok(positions.every((position) => position >= 0), `missing field in: ${block}`);
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), `field order must be ${fields.join(',')}`);
  assert.equal(new Set(positions).size, fields.length, 'fields must be unique');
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

const readJsonFile = async (target) => JSON.parse(await fsp.readFile(target, 'utf8'));

/* ------------------------------------------------------------------------- */
/* Sandbox                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Copy one real map's authoring parts (map.json + terrain/environment/architecture/
 * props/dressing/spawns) into the sandbox, rewriting only the manifest identity.
 * `placements.json` / `edits.json` are intentionally not copied: the edit API
 * validates `edits.json` targets against the pristine map data, and several tests
 * start from "file missing".
 */
async function copyRealisticMap(sourceId, targetDir, overrides) {
  const sourceDir = path.join(REAL_MAPS_ROOT, sourceId);
  const manifest = await readJsonFile(path.join(sourceDir, 'map.json'));
  const parts = manifest.parts && typeof manifest.parts === 'object' ? manifest.parts : {};
  const copied = [];
  for (const [part, reference] of Object.entries(parts)) {
    if (part === 'placements' || part === 'edits') continue;
    if (typeof reference !== 'string' || reference.length === 0) continue;
    try {
      await fsp.copyFile(path.join(sourceDir, reference), path.join(targetDir, reference));
      copied.push(reference);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
  // Keep the declared `edits` / `placements` part references in the manifest: the server
  // must tolerate declared parts whose files do not exist (they are never fed to the
  // format adapter for target enumeration), and GET/PUT on those routes is independent.
  const sandboxManifest = { ...manifest, ...overrides };
  await fsp.writeFile(path.join(targetDir, 'map.json'), `${JSON.stringify(sandboxManifest, null, 2)}\n`, 'utf8');
  return { manifest: sandboxManifest, copied };
}

async function createSandbox() {
  const sandbox = path.join(SCRATCH_ROOT, crypto.randomUUID());
  const mapsRoot = path.join(sandbox, 'maps');
  const alphaDir = path.join(mapsRoot, ALPHA_ID);
  const betaDir = path.join(mapsRoot, BETA_ID);
  const notAMapDir = path.join(mapsRoot, 'not-a-map');

  await fsp.mkdir(alphaDir, { recursive: true });
  await fsp.mkdir(betaDir, { recursive: true });
  await fsp.mkdir(notAMapDir, { recursive: true });

  // alpha-01: realistic `sandstrike/map@1` copy of outpost-07 — no placements.json /
  // edits.json, so both "missing file" contracts are exercised on it.
  const alphaCopy = await copyRealisticMap('outpost-07', alphaDir, { id: ALPHA_ID, name: 'ALPHA ONE', subtitle: 'sandbox map' });
  // beta-02: realistic `sandstrike/map@2` copy of island-01 + an existing authored
  // placements file (overwrite target).
  await copyRealisticMap('island-01', betaDir, { id: BETA_ID, name: 'BETA TWO', subtitle: 'existing placements' });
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

  // Authoritative original counts straight from the copied authoring JSON: the edit API
  // indexes into the ORIGINAL layout order, so these are the valid index ranges.
  const alphaProps = await readJsonFile(path.join(alphaDir, 'props.json'));
  const betaProps = await readJsonFile(path.join(betaDir, 'props.json'));
  const betaArchitecture = await readJsonFile(path.join(betaDir, 'architecture.json'));
  const counts = {
    crates: alphaProps.crates.length,
    looseCrates: alphaProps.looseCrates.length,
    barrels: alphaProps.barrels.length,
    lampPosts: alphaProps.lampPosts.length,
    islandJungleTrees: betaProps.flora.jungleTrees.length,
    islandBambooClumps: betaProps.flora.bambooClumps.length,
    islandHuts: betaArchitecture.village.huts.length,
    islandCanoes: betaArchitecture.shore.canoes.length,
    islandReuseCrates: betaProps.reuse.crates.length,
  };

  return { sandbox, mapsRoot, alphaDir, betaDir, notAMapDir, counts, alphaAuthoringFiles: alphaCopy.copied };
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

  const alphaEditsFile = path.join(sandboxInfo.alphaDir, 'edits.json');
  const betaEditsFile = path.join(sandboxInfo.betaDir, 'edits.json');

  // ---------------------------------------------------------------- v1 edits
  // Deliberately unordered payload keys prove the server re-serialises entries in the
  // canonical order (edits target,x,y,z,ry,s[,removed] / extras target,from,x,y,z,ry,s).
  // `y` (v2.1 height lift) is included on a crate edit and a crate extra; barrels /
  // hero.truck stay y-less to prove requests that omit it keep working.
  const alphaEditsPayload = {
    version: 1,
    edits: [
      { target: 'props.crates:3', ry: 0.5, y: 2.5, z: -3.5, s: 1.25, x: 1.25 },
      { target: 'props.barrels:0', z: 6, x: -4, ry: 2.5 }, // barrels: yaw yes, scale no
      { target: 'props.looseCrates:0', removed: true },
      { target: 'props.lampPosts:2', y: -1.5, x: 12, z: -8 }, // move-only tuple category
      { target: 'hero.truck:0', ry: 0.75 }, // hero truck supports yaw, never height
    ],
    extras: [
      { target: 'props.crates', ry: 0.25, from: 3, y: -2.25, s: 1.5, x: 5, z: 8 },
      { from: 1, target: 'props.looseCrates', x: 2, z: -2, ry: 0, s: 1 },
    ],
  };
  const alphaExpectedEdits = {
    version: 1,
    edits: [
      { target: 'props.crates:3', x: 1.25, y: 2.5, z: -3.5, ry: 0.5, s: 1.25 },
      { target: 'props.barrels:0', x: -4, z: 6, ry: 2.5 },
      { target: 'props.looseCrates:0', removed: true },
      { target: 'props.lampPosts:2', x: 12, y: -1.5, z: -8 },
      { target: 'hero.truck:0', ry: 0.75 },
    ],
    extras: [
      { target: 'props.crates', from: 3, x: 5, y: -2.25, z: 8, ry: 0.25, s: 1.5 },
      { target: 'props.looseCrates', from: 1, x: 2, z: -2, ry: 0, s: 1 },
    ],
  };
  const alphaExpectedEditsText = `${JSON.stringify(alphaExpectedEdits, null, 2)}\n`;
  const alphaExpectedEditsBytes = Buffer.from(alphaExpectedEditsText, 'utf8');

  // ---------------------------------------------------------------- v2 edits
  // Island categories all support yaw+scale+remove+duplicate+height; hero.campfire is
  // move-only (no height).
  const betaEditsPayload = {
    version: 1,
    edits: [
      { target: 'island.flora.jungleTrees:0', s: 2, ry: 1.25, y: 6.5, x: 12.5, z: -7.5 },
      { target: 'island.village.huts:0', ry: -0.5, x: 3, z: 4 },
      { target: 'island.shore.canoes:0', removed: true },
      { target: 'reuse.crates:0', ry: 0.25, s: 0.75, x: 0, z: 0 },
    ],
    extras: [
      { target: 'island.flora.bambooClumps', from: 0, y: 3.75, x: -10, z: 4, ry: 0.5, s: 1.25 },
      { target: 'reuse.crates', from: 1, x: 6, z: -6, ry: 0, s: 1 },
    ],
  };
  const betaExpectedEdits = {
    version: 1,
    edits: [
      { target: 'island.flora.jungleTrees:0', x: 12.5, y: 6.5, z: -7.5, ry: 1.25, s: 2 },
      { target: 'island.village.huts:0', x: 3, z: 4, ry: -0.5 },
      { target: 'island.shore.canoes:0', removed: true },
      { target: 'reuse.crates:0', x: 0, z: 0, ry: 0.25, s: 0.75 },
    ],
    extras: [
      { target: 'island.flora.bambooClumps', from: 0, x: -10, y: 3.75, z: 4, ry: 0.5, s: 1.25 },
      { target: 'reuse.crates', from: 1, x: 6, z: -6, ry: 0, s: 1 },
    ],
  };
  const betaExpectedEditsText = `${JSON.stringify(betaExpectedEdits, null, 2)}\n`;
  const betaExpectedEditsBytes = Buffer.from(betaExpectedEditsText, 'utf8');
  const emptyEditsText = `${JSON.stringify({ version: 1, edits: [], extras: [] }, null, 2)}\n`;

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
      assert.deepEqual(alpha, { id: ALPHA_ID, name: 'ALPHA ONE', subtitle: 'sandbox map', format: 'sandstrike/map@1' });
      assert.deepEqual(beta, { id: BETA_ID, name: 'BETA TWO', subtitle: 'existing placements', format: 'sandstrike/map@2' });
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
      const expected = [...sandboxInfo.alphaAuthoringFiles, 'map.json', 'placements.json'].sort();
      assert.deepEqual(entries, expected, `unexpected files: ${fmt(entries)}`);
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

    await check('failed PUTs never touched the saved placements file', async () => {
      assert.equal(await fsp.readFile(alphaPlacementsFile, 'utf8'), validAlphaTextAfterSave);
      const entries = (await fsp.readdir(sandboxInfo.alphaDir)).sort();
      assert.deepEqual(entries.filter((entry) => entry.endsWith('.tmp')), [], `unexpected temp files: ${fmt(entries)}`);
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
    section('[6] edits.json: reading and saving (v2 override layer)');
    /* --------------------------------------------------------------- */

    const counts = sandboxInfo.counts;

    await check('GET missing edits.json → empty arrays, version 1', async () => {
      const response = await request(ALPHA_EDITS_PATH);
      assertStatus(response, 200, 'GET missing edits');
      assert.deepEqual(response.json, {
        ok: true,
        mapId: ALPHA_ID,
        file: alphaEditsFile,
        relativeFile: `${ALPHA_ID}/edits.json`,
        version: 1,
        edits: [],
        extras: [],
      });
    });

    await check('GET missing edits.json does not create the file', async () => {
      await assert.rejects(fileBytes(alphaEditsFile), /ENOENT/, 'GET must never create edits.json');
    });

    await check('PUT edits with an unknown target is rejected before creating the file', async () => {
      const response = await request(ALPHA_EDITS_PATH, {
        method: 'PUT',
        body: { edits: [{ target: 'props.nope:0', x: 1, z: 2 }] },
      });
      assertStatus(response, 400, 'PUT unknown edits target');
      assertErrorBody(response, 'INVALID_EDITS');
      assertIssuesInclude(response, 'target');
      await assert.rejects(fileBytes(alphaEditsFile), /ENOENT/, 'a rejected PUT must not create edits.json');
    });

    await check('PUT valid v1 edits → ok metadata (count/extras/bytes)', async () => {
      const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: alphaEditsPayload });
      assertStatus(response, 200, 'PUT valid edits');
      assert.deepEqual(response.json, {
        ok: true,
        mapId: ALPHA_ID,
        file: alphaEditsFile,
        relativeFile: `${ALPHA_ID}/edits.json`,
        count: 5,
        extras: 2,
        bytes: alphaExpectedEditsBytes.length,
      });
    });

    await check('written edits.json is byte-stable (2-space, canonical key order, one newline)', async () => {
      const actual = await fileBytes(alphaEditsFile);
      assert.deepEqual(actual, alphaExpectedEditsBytes, `unexpected file bytes:\n${actual.toString('utf8')}`);
      const text = actual.toString('utf8');
      assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'), 'file must end with exactly one newline');
      assert.ok(
        text.startsWith('{\n  "version": 1,\n  "edits": [\n'),
        `unexpected top-level order/formatting:\n${text.slice(0, 80)}`,
      );
      const editsBlock = text.slice(text.indexOf('"edits"'), text.indexOf('"extras"'));
      assertFieldOrder(editsBlock, ['"target"', '"x"', '"y"', '"z"', '"ry"', '"s"']);
      const extrasBlock = text.slice(text.indexOf('"extras"'));
      assertFieldOrder(extrasBlock, ['"target"', '"from"', '"x"', '"y"', '"z"', '"ry"', '"s"']);
      // Pure-removal entries carry no transform fields: `{ target, removed }`.
      assert.ok(
        /"target": "props\.looseCrates:0",\s*\n\s*"removed": true/.test(text),
        `removal entry key order should be target,removed:\n${text}`,
      );
    });

    await check('saving edits.json created exactly one file, no temp leftovers', async () => {
      const entries = (await fsp.readdir(sandboxInfo.alphaDir)).sort();
      const expected = [...sandboxInfo.alphaAuthoringFiles, 'edits.json', 'map.json', 'placements.json'].sort();
      assert.deepEqual(entries, expected, `unexpected files after edits PUT: ${fmt(entries)}`);
      assert.deepEqual(entries.filter((entry) => entry.endsWith('.tmp')), [], 'atomic temp files must be renamed away');
    });

    await check('GET edits.json round-trip matches the saved override layer', async () => {
      const response = await request(ALPHA_EDITS_PATH);
      assertStatus(response, 200, 'GET edits round-trip');
      assert.deepEqual(response.json, {
        ok: true,
        mapId: ALPHA_ID,
        file: alphaEditsFile,
        relativeFile: `${ALPHA_ID}/edits.json`,
        version: 1,
        edits: alphaExpectedEdits.edits,
        extras: alphaExpectedEdits.extras,
      });
    });

    await check('saving edits.json never touches placements.json', async () => {
      assert.equal(await fsp.readFile(alphaPlacementsFile, 'utf8'), validAlphaTextAfterSave);
    });

    await check('PUT valid v2 (island) edits → ok metadata', async () => {
      const response = await request(BETA_EDITS_PATH, { method: 'PUT', body: betaEditsPayload });
      assertStatus(response, 200, 'PUT valid island edits');
      assert.deepEqual(response.json, {
        ok: true,
        mapId: BETA_ID,
        file: betaEditsFile,
        relativeFile: `${BETA_ID}/edits.json`,
        count: 4,
        extras: 2,
        bytes: betaExpectedEditsBytes.length,
      });
    });

    await check('written island edits.json is byte-stable', async () => {
      const actual = await fileBytes(betaEditsFile);
      assert.deepEqual(actual, betaExpectedEditsBytes, `unexpected file bytes:\n${actual.toString('utf8')}`);
    });

    await check('GET v2 edits.json round-trip matches', async () => {
      const response = await request(BETA_EDITS_PATH);
      assertStatus(response, 200, 'GET island edits round-trip');
      assert.deepEqual(response.json.edits, betaExpectedEdits.edits);
      assert.deepEqual(response.json.extras, betaExpectedEdits.extras);
    });

    /* --------------------------------------------------------------- */
    section('[7] edits validation (400, file untouched)');
    /* --------------------------------------------------------------- */

    const validAlphaEditsTextAfterSave = await fsp.readFile(alphaEditsFile, 'utf8');
    const validBetaEditsTextAfterSave = await fsp.readFile(betaEditsFile, 'utf8');
    const validAlphaPlacementsTextAfterSave = await fsp.readFile(alphaPlacementsFile, 'utf8');

    const invalidEditPayloads = [
      // ------------------------------------------------- target resolution
      ['unknown category', { edits: [{ target: 'props.nope:0', x: 0, z: 0 }] }, 'INVALID_EDITS', 'target'],
      ['non-editable architecture array', { edits: [{ target: 'architecture.walls:0', x: 0, z: 0 }] }, 'INVALID_EDITS', 'target'],
      [
        'index at category length',
        { edits: [{ target: `props.crates:${counts.crates}`, x: 0, z: 0 }] },
        'INVALID_EDITS',
        'target',
      ],
      ['non-integer index', { edits: [{ target: 'props.crates:1.5', x: 0, z: 0 }] }, 'INVALID_EDITS', 'target'],
      ['negative index', { edits: [{ target: 'props.crates:-1', x: 0, z: 0 }] }, 'INVALID_EDITS', 'target'],
      ['target without index', { edits: [{ target: 'props.crates', x: 0, z: 0 }] }, 'INVALID_EDITS', 'target'],
      ['non-string target', { edits: [{ target: 12, x: 0, z: 0 }] }, 'INVALID_EDITS', 'target'],
      ['duplicate edit target', {
        edits: [{ target: 'props.crates:1', x: 0, z: 0 }, { target: 'props.crates:1', x: 1, z: 1 }],
      }, 'INVALID_EDITS', 'target'],
      // --------------------------------------------------- capabilites
      ['unsupported yaw on lamp post', { edits: [{ target: 'props.lampPosts:0', ry: 0.5 }] }, 'INVALID_EDITS', 'ry'],
      ['unsupported scale on barrel', { edits: [{ target: 'props.barrels:0', s: 2 }] }, 'INVALID_EDITS', 's'],
      ['removal of a hero prop', { edits: [{ target: 'hero.well:0', removed: true }] }, 'INVALID_EDITS', 'removed'],
      ['yaw on a move-only hero prop', { edits: [{ target: 'hero.well:0', ry: 1 }] }, 'INVALID_EDITS', 'ry'],
      // ----------------------------------------------------- field shapes
      ['unknown edit field', { edits: [{ target: 'props.crates:0', x: 0, z: 0, height: 1 }] }, 'INVALID_EDITS', 'height'],
      ['edit with no fields', { edits: [{ target: 'props.crates:0' }] }, 'INVALID_EDITS', null],
      ['edit that is not an object', { edits: [[]] }, 'INVALID_EDITS', null],
      ['x above +500', { edits: [{ target: 'props.crates:0', x: 500.001, z: 0 }] }, 'INVALID_EDITS', 'x'],
      ['z below -500', { edits: [{ target: 'props.crates:0', x: 0, z: -501 }] }, 'INVALID_EDITS', 'z'],
      ['scale below 0.05', { edits: [{ target: 'props.crates:0', x: 0, z: 0, s: 0.01 }] }, 'INVALID_EDITS', 's'],
      ['scale above 10', { edits: [{ target: 'props.crates:0', x: 0, z: 0, s: 10.01 }] }, 'INVALID_EDITS', 's'],
      ['non-finite yaw', { edits: [{ target: 'props.crates:0', ry: null }] }, 'INVALID_EDITS', 'ry'],
      ['removed not boolean', { edits: [{ target: 'props.looseCrates:0', removed: 'yes' }] }, 'INVALID_EDITS', 'removed'],
      // --------------------------------------------------------- extras
      ['extras not an array', { extras: {} }, 'BAD_EXTRAS', undefined],
      ['unknown extras category', { extras: [{ target: 'props.nope', from: 0, x: 0, z: 0 }] }, 'INVALID_EXTRAS', 'target'],
      ['duplicate-unsupported hero extras', { extras: [{ target: 'hero.well', from: 0, x: 0, z: 0 }] }, 'INVALID_EXTRAS', 'target'],
      [
        'extras from at category length',
        { extras: [{ target: 'props.crates', from: counts.crates, x: 0, z: 0 }] },
        'INVALID_EXTRAS',
        'from',
      ],
      ['extras from negative', { extras: [{ target: 'props.crates', from: -1, x: 0, z: 0 }] }, 'INVALID_EXTRAS', 'from'],
      ['extras from non-integer', { extras: [{ target: 'props.crates', from: 1.5, x: 0, z: 0 }] }, 'INVALID_EXTRAS', 'from'],
      ['extras target with index', { extras: [{ target: 'props.crates:0', from: 0, x: 0, z: 0 }] }, 'INVALID_EXTRAS', 'target'],
      ['extras missing x', { extras: [{ target: 'props.crates', from: 0, z: 0 }] }, 'INVALID_EXTRAS', 'x'],
      ['extras missing z', { extras: [{ target: 'props.crates', from: 0, x: 0 }] }, 'INVALID_EXTRAS', 'z'],
      [
        'extras unsupported yaw on lamp post',
        { extras: [{ target: 'props.lampPosts', from: 0, x: 0, z: 0, ry: 1 }] },
        'INVALID_EXTRAS',
        'ry',
      ],
      ['extras unknown field', { extras: [{ target: 'props.crates', from: 0, x: 0, z: 0, height: 1 }] }, 'INVALID_EXTRAS', 'height'],
      // ----------------------------------------------------- body shape
      ['edits not an array', { edits: 'nope' }, 'BAD_EDITS', undefined],
      [
        'too many edits (5001)',
        { edits: Array.from({ length: 5001 }, () => ({ target: 'props.crates:0', x: 0, z: 0 })) },
        'BAD_EDITS',
        null,
      ],
      [
        'too many extras (501)',
        { extras: Array.from({ length: 501 }, () => ({ target: 'props.crates', from: 0, x: 0, z: 0 })) },
        'BAD_EXTRAS',
        null,
      ],
      ['unknown body field', { edits: [], extras: [], mapId: ALPHA_ID }, 'BAD_BODY', undefined],
      ['non-integer version', { version: 'one', edits: [] }, 'BAD_BODY', undefined],
      ['body that is not an object', [], 'BAD_BODY', undefined],
    ];

    for (const [name, payload, expectedCode, expectedField] of invalidEditPayloads) {
      await check(`PUT edits rejects ${name}`, async () => {
        const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: payload });
        assertStatus(response, 400, `PUT edits ${name}`);
        assertErrorBody(response, expectedCode);
        assertIssuesInclude(response, expectedField);
      });
    }

    const invalidIslandEditPayloads = [
      ['removal of the island hero campfire', { edits: [{ target: 'hero.campfire:0', removed: true }] }, 'INVALID_EDITS', 'removed'],
      [
        'duplicate-unsupported island hero campfire',
        { extras: [{ target: 'hero.campfire', from: 0, x: 0, z: 0 }] },
        'INVALID_EXTRAS',
        'target',
      ],
      [
        'island index at category length',
        { edits: [{ target: 'island.ruins.ruinTowers:1', x: 0, z: 0 }] },
        'INVALID_EDITS',
        'target',
      ],
      ['unsupported scale on island barrels', { edits: [{ target: 'reuse.barrels:0', s: 1.5 }] }, 'INVALID_EDITS', 's'],
      ['v1-only category on a v2 map', { edits: [{ target: 'props.crates:0', x: 0, z: 0 }] }, 'INVALID_EDITS', 'target'],
    ];

    for (const [name, payload, expectedCode, expectedField] of invalidIslandEditPayloads) {
      await check(`PUT island edits rejects ${name}`, async () => {
        const response = await request(BETA_EDITS_PATH, { method: 'PUT', body: payload });
        assertStatus(response, 400, `PUT island edits ${name}`);
        assertErrorBody(response, expectedCode);
        assertIssuesInclude(response, expectedField);
      });
    }

    await check('PUT edits rejects malformed JSON body (400 BAD_JSON)', async () => {
      const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: '{ "edits": [' });
      assertStatus(response, 400, 'PUT edits malformed JSON');
      assertErrorBody(response, 'BAD_JSON');
    });

    await check('PUT edits rejects an empty request body (400 BAD_JSON)', async () => {
      const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: '' });
      assertStatus(response, 400, 'PUT edits empty body');
      assertErrorBody(response, 'BAD_JSON');
    });

    await check('PUT edits rejects a whitespace-only body (400 BAD_JSON)', async () => {
      const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: '   \n ' });
      assertStatus(response, 400, 'PUT edits blank body');
      assertErrorBody(response, 'BAD_JSON');
    });

    await check('PUT edits rejects oversized body (413) instead of buffering it', async () => {
      const response = await request(ALPHA_EDITS_PATH, {
        method: 'PUT',
        body: JSON.stringify({ edits: [], padding: 'x'.repeat(1200 * 1024) }),
      });
      assertStatus(response, 413, 'PUT edits oversized body');
      assertErrorBody(response, 'BODY_TOO_LARGE');
    });

    await check('failed edits PUTs left both files byte-identical', async () => {
      assert.equal(await fsp.readFile(alphaEditsFile, 'utf8'), validAlphaEditsTextAfterSave);
      assert.equal(await fsp.readFile(betaEditsFile, 'utf8'), validBetaEditsTextAfterSave);
      assert.equal(await fsp.readFile(alphaPlacementsFile, 'utf8'), validAlphaPlacementsTextAfterSave);
      for (const dir of [sandboxInfo.alphaDir, sandboxInfo.betaDir]) {
        const leftovers = (await fsp.readdir(dir)).filter((entry) => entry.endsWith('.tmp'));
        assert.deepEqual(leftovers, [], `atomic temp files must be cleaned up in ${dir}`);
      }
    });

    /* --------------------------------------------------------------- */
    section('[8] edits.json corruption and security');
    /* --------------------------------------------------------------- */

    const restoreAlphaEdits = () => fsp.writeFile(alphaEditsFile, validAlphaEditsTextAfterSave, 'utf8');

    await check('corrupt edits.json (invalid JSON) → 500 BAD_EDITS_FILE', async () => {
      await fsp.writeFile(alphaEditsFile, '{ "edits": [', 'utf8');
      try {
        const response = await request(ALPHA_EDITS_PATH);
        assertStatus(response, 500, 'GET corrupt edits JSON');
        assertErrorBody(response, 'BAD_EDITS_FILE');
      } finally {
        await restoreAlphaEdits();
      }
    });

    await check('edits.json with a non-array "edits" → 500 BAD_EDITS_FILE', async () => {
      await fsp.writeFile(alphaEditsFile, `${JSON.stringify({ version: 1, edits: {}, extras: [] }, null, 2)}\n`, 'utf8');
      try {
        const response = await request(ALPHA_EDITS_PATH);
        assertStatus(response, 500, 'GET edits with non-array edits');
        assertErrorBody(response, 'BAD_EDITS_FILE');
      } finally {
        await restoreAlphaEdits();
      }
    });

    await check('edits.json with an invalid entry → 500 BAD_EDITS_FILE + issues', async () => {
      await fsp.writeFile(
        alphaEditsFile,
        `${JSON.stringify({ version: 1, edits: [{ target: 'props.crates:0', x: 'nope' }], extras: [] }, null, 2)}\n`,
        'utf8',
      );
      try {
        const response = await request(ALPHA_EDITS_PATH);
        assertStatus(response, 500, 'GET edits with invalid entry');
        assertErrorBody(response, 'BAD_EDITS_FILE');
        assertIssuesInclude(response, 'x');
      } finally {
        await restoreAlphaEdits();
      }
    });

    await check('edits.json must be a regular file (directory → 500 BAD_EDITS_FILE)', async () => {
      const backup = path.join(sandboxInfo.sandbox, 'edits-backup.json');
      await fsp.rename(alphaEditsFile, backup);
      try {
        await fsp.mkdir(alphaEditsFile);
        const response = await request(ALPHA_EDITS_PATH);
        assertStatus(response, 500, 'GET edits directory');
        assertErrorBody(response, 'BAD_EDITS_FILE');
      } finally {
        await fsp.rmdir(alphaEditsFile).catch(() => {});
        await fsp.rename(backup, alphaEditsFile);
      }
    });

    await check('restored edits.json still round-trips', async () => {
      const response = await request(ALPHA_EDITS_PATH);
      assertStatus(response, 200, 'GET restored edits');
      assert.deepEqual(response.json.edits, alphaExpectedEdits.edits);
      assert.deepEqual(response.json.extras, alphaExpectedEdits.extras);
    });

    await check('GET/PUT unknown map edits → 404 UNKNOWN_MAP', async () => {
      const getResponse = await request('/api/editor/maps/no-such-map/edits');
      assertStatus(getResponse, 404, 'GET unknown map edits');
      assertErrorBody(getResponse, 'UNKNOWN_MAP');
      const putResponse = await request('/api/editor/maps/no-such-map/edits', { method: 'PUT', body: { edits: [] } });
      assertStatus(putResponse, 404, 'PUT unknown map edits');
      assertErrorBody(putResponse, 'UNKNOWN_MAP');
    });

    await check('edits path traversal GET/PUT → 400 BAD_MAP_ID, nothing written outside', async () => {
      const traversal = `/api/editor/maps/${encodeURIComponent('../escape')}/edits`;
      const getResponse = await request(traversal);
      assertStatus(getResponse, 400, 'edits traversal GET');
      assertErrorBody(getResponse, 'BAD_MAP_ID');
      const putResponse = await request(traversal, { method: 'PUT', body: { edits: [] } });
      assertStatus(putResponse, 400, 'edits traversal PUT');
      assertErrorBody(putResponse, 'BAD_MAP_ID');
      await assert.rejects(
        fileBytes(path.join(sandboxInfo.sandbox, 'escape', 'edits.json')),
        /ENOENT/,
        'traversal PUT must not write outside the maps root',
      );
    });

    await check('edits path traversal via backslash → 400 BAD_MAP_ID', async () => {
      const response = await request('/api/editor/maps/..%5Cescape/edits');
      assertStatus(response, 400, 'edits backslash traversal');
      assertErrorBody(response, 'BAD_MAP_ID');
    });

    await check('POST/DELETE edits → 405 with Allow: GET, PUT', async () => {
      const post = await request(ALPHA_EDITS_PATH, { method: 'POST', body: {} });
      assertStatus(post, 405, 'POST edits');
      assertErrorBody(post, 'METHOD_NOT_ALLOWED');
      assert.equal(post.headers.get('allow'), 'GET, PUT');
      const del = await request(ALPHA_EDITS_PATH, { method: 'DELETE' });
      assertStatus(del, 405, 'DELETE edits');
      assertErrorBody(del, 'METHOD_NOT_ALLOWED');
      assert.equal(del.headers.get('allow'), 'GET, PUT');
    });

    await check('PUT edits with no edits/extras writes an empty override layer', async () => {
      const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: {} });
      assertStatus(response, 200, 'PUT empty edits');
      assert.deepEqual(response.json, {
        ok: true,
        mapId: ALPHA_ID,
        file: alphaEditsFile,
        relativeFile: `${ALPHA_ID}/edits.json`,
        count: 0,
        extras: 0,
        bytes: Buffer.byteLength(emptyEditsText, 'utf8'),
      });
      assert.equal(await fsp.readFile(alphaEditsFile, 'utf8'), emptyEditsText);
      const roundTrip = await request(ALPHA_EDITS_PATH);
      assertStatus(roundTrip, 200, 'GET empty edits');
      assert.deepEqual(roundTrip.json.edits, []);
      assert.deepEqual(roundTrip.json.extras, []);
    });

    await check('PUT edits accepts the last valid original index', async () => {
      const response = await request(ALPHA_EDITS_PATH, {
        method: 'PUT',
        body: { edits: [{ target: `props.crates:${counts.crates - 1}`, x: 0, z: 0 }] },
      });
      assertStatus(response, 200, 'PUT max-index edit');
      assert.equal(response.json.count, 1);
      const written = JSON.parse(await fsp.readFile(alphaEditsFile, 'utf8'));
      assert.equal(written.edits[0].target, `props.crates:${counts.crates - 1}`);
    });

    await check('final edits.json has no temp leftovers and no stray files', async () => {
      const entries = (await fsp.readdir(sandboxInfo.alphaDir)).sort();
      assert.deepEqual(entries.filter((entry) => entry.endsWith('.tmp')), [], `unexpected temp files: ${fmt(entries)}`);
      assert.ok(entries.includes('edits.json'));
      assert.ok(entries.includes('map.json'));
      assert.ok(entries.includes('placements.json'));
    });

    /* --------------------------------------------------------------- */
    section('[9] v2.1 edits y (height) field');
    /* --------------------------------------------------------------- */

    // y = visual height lift in metres, range [-20, 200], only for `supports.height`
    // categories (all array categories; never hero.*). Serialised between x and z.
    const yPayload = {
      version: 1,
      edits: [
        { target: 'props.crates:0', y: -20 },
        { target: 'props.crates:1', y: 200 },
        { target: 'props.lampPosts:0', z: 2, y: 12.5, x: 1 },
      ],
      extras: [{ target: 'props.crates', from: 2, x: 4, y: -2.5, z: 5 }],
    };
    const yExpected = {
      version: 1,
      edits: [
        { target: 'props.crates:0', y: -20 },
        { target: 'props.crates:1', y: 200 },
        { target: 'props.lampPosts:0', x: 1, y: 12.5, z: 2 },
      ],
      extras: [{ target: 'props.crates', from: 2, x: 4, y: -2.5, z: 5 }],
    };
    const yExpectedText = `${JSON.stringify(yExpected, null, 2)}\n`;

    await check('PUT edits accepts y at both range boundaries (v1 edit + extra) → exact bytes', async () => {
      const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: yPayload });
      assertStatus(response, 200, 'PUT edits with y');
      assert.equal(response.json.count, 3);
      assert.equal(response.json.extras, 1);
      const actual = await fsp.readFile(alphaEditsFile, 'utf8');
      assert.equal(actual, yExpectedText, `unexpected y serialisation:\n${actual}`);
      // Per-entry key order: edit target,x,y,z...; extra target,from,x,y,z,...
      const editEntry = actual.slice(actual.indexOf('"target": "props.lampPosts:0"'));
      assertFieldOrder(editEntry, ['"target"', '"x"', '"y"', '"z"']);
      const extraEntry = actual.slice(actual.indexOf('"target": "props.crates",'));
      assertFieldOrder(extraEntry, ['"target"', '"from"', '"x"', '"y"', '"z"']);
    });

    await check('GET round-trips stored y values as-is', async () => {
      const response = await request(ALPHA_EDITS_PATH);
      assertStatus(response, 200, 'GET edits with y');
      assert.deepEqual(response.json.edits, yExpected.edits);
      assert.deepEqual(response.json.extras, yExpected.extras);
    });

    await check('PUT edits without y writes no y field (backwards compatible)', async () => {
      const response = await request(ALPHA_EDITS_PATH, {
        method: 'PUT',
        body: { edits: [{ target: 'props.crates:4', x: 1, z: 2 }] },
      });
      assertStatus(response, 200, 'PUT edits without y');
      const text = await fsp.readFile(alphaEditsFile, 'utf8');
      assert.ok(!text.includes('"y":'), `y must only be written when provided:\n${text}`);
      const roundTrip = await request(ALPHA_EDITS_PATH);
      assert.deepEqual(roundTrip.json.edits, [{ target: 'props.crates:4', x: 1, z: 2 }]);
    });

    await check('PUT edits accepts a y-only patch and round-trips it (canonical bytes)', async () => {
      const response = await request(ALPHA_EDITS_PATH, {
        method: 'PUT',
        body: { edits: [{ target: 'props.crates:5', y: 4.5 }] },
      });
      assertStatus(response, 200, 'PUT y-only edit');
      const expected = `${JSON.stringify({ version: 1, edits: [{ target: 'props.crates:5', y: 4.5 }], extras: [] }, null, 2)}\n`;
      assert.equal(await fsp.readFile(alphaEditsFile, 'utf8'), expected);
      const roundTrip = await request(ALPHA_EDITS_PATH);
      assert.deepEqual(roundTrip.json.edits, [{ target: 'props.crates:5', y: 4.5 }]);
    });

    await check('PUT edits accepts y combined with removed:false', async () => {
      const response = await request(ALPHA_EDITS_PATH, {
        method: 'PUT',
        body: { edits: [{ target: 'props.crates:2', x: 0, y: 1.5, z: 0, removed: false }] },
      });
      assertStatus(response, 200, 'PUT edits y + removed:false');
      const written = await readJsonFile(alphaEditsFile);
      assert.deepEqual(written.edits, [{ target: 'props.crates:2', x: 0, y: 1.5, z: 0, removed: false }]);
    });

    const alphaEditsTextAfterYValid = await fsp.readFile(alphaEditsFile, 'utf8');

    const invalidYPayloads = [
      ['y on a hero prop (well)', { edits: [{ target: 'hero.well:0', y: 1 }] }, 'INVALID_EDITS', 'y'],
      ['y on a yaw-capable hero prop (truck)', { edits: [{ target: 'hero.truck:0', y: 1 }] }, 'INVALID_EDITS', 'y'],
      ['y on the flagpole array', { edits: [{ target: 'hero.flagpoles:0', y: 1 }] }, 'INVALID_EDITS', 'y'],
      ['y below -20', { edits: [{ target: 'props.crates:0', y: -21 }] }, 'INVALID_EDITS', 'y'],
      ['y above +200', { edits: [{ target: 'props.crates:0', y: 201 }] }, 'INVALID_EDITS', 'y'],
      ['y as a string', { edits: [{ target: 'props.crates:0', y: '2' }] }, 'INVALID_EDITS', 'y'],
      ['y as null', { edits: [{ target: 'props.crates:0', y: null }] }, 'INVALID_EDITS', 'y'],
      [
        'y combined with removed:true',
        { edits: [{ target: 'props.crates:2', removed: true, y: 1 }] },
        'INVALID_EDITS',
        'y',
        /cannot be combined with removed/,
      ],
      ['y on a duplicate-unsupported hero extra', { extras: [{ target: 'hero.well', from: 0, x: 0, y: 1, z: 0 }] }, 'INVALID_EXTRAS', 'y'],
    ];

    for (const [name, payload, expectedCode, expectedField, messageRe] of invalidYPayloads) {
      await check(`PUT edits rejects ${name}`, async () => {
        const response = await request(ALPHA_EDITS_PATH, { method: 'PUT', body: payload });
        assertStatus(response, 400, `PUT edits ${name}`);
        assertErrorBody(response, expectedCode);
        assertIssuesInclude(response, expectedField);
        if (messageRe) {
          assert.ok(
            response.json.issues.some((issue) => issue && messageRe.test(issue.message)),
            `expected an issue matching ${messageRe} — ${response.text}`,
          );
        }
      });
    }

    await check('failed y PUTs left the edits file byte-identical', async () => {
      assert.equal(await fsp.readFile(alphaEditsFile, 'utf8'), alphaEditsTextAfterYValid);
    });

    await check('PUT island edits accepts y on an island edit and an extra', async () => {
      const response = await request(BETA_EDITS_PATH, {
        method: 'PUT',
        body: {
          version: 1,
          edits: [
            { target: 'island.flora.jungleTrees:1', y: 2.5 },
            { target: 'reuse.lowWalls:0', y: -3 },
          ],
          extras: [{ target: 'island.village.fences', from: 1, x: 0, y: 1.5, z: 0 }],
        },
      });
      assertStatus(response, 200, 'PUT island edits with y');
      const roundTrip = await request(BETA_EDITS_PATH);
      assertStatus(roundTrip, 200, 'GET island edits with y');
      assert.deepEqual(roundTrip.json.edits, [
        { target: 'island.flora.jungleTrees:1', y: 2.5 },
        { target: 'reuse.lowWalls:0', y: -3 },
      ]);
      assert.deepEqual(roundTrip.json.extras, [{ target: 'island.village.fences', from: 1, x: 0, y: 1.5, z: 0 }]);
    });

    await check('PUT island edits rejects y on the v2 hero campfire', async () => {
      const response = await request(BETA_EDITS_PATH, {
        method: 'PUT',
        body: { edits: [{ target: 'hero.campfire:0', y: 1 }] },
      });
      assertStatus(response, 400, 'PUT island hero y');
      assertErrorBody(response, 'INVALID_EDITS');
      assertIssuesInclude(response, 'y');
    });

    /* --------------------------------------------------------------- */
    section('[10] configuration');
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
