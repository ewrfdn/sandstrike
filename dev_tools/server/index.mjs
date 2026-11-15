/**
 * SANDSTRIKE // dev tools — local map editor API.
 *
 * The dev-tools UI (`dev_tools/ui/`, a Vite app) is a pure browser app: it can
 * read the game sources because they are served by Vite, but a browser cannot
 * write a repository file. This module is the only writer used by the v1 map
 * editor, and it writes exactly one kind of file:
 *
 *   src/config/maps/<mapId>/placements.json
 *
 * It is mounted same-origin as Vite middleware (`dev_tools/ui/vite.config.mjs`)
 * so the browser needs no CORS and `npm run dev:tools` remains one command. The
 * same middleware can also run as a stand-alone loopback server
 * (`npm run editor:server`).
 *
 * Design rules (see `dev_tools/MAP_EDITOR_SPEC.md` §4):
 *   - Node built-ins only, no new dependencies.
 *   - Loopback only (127.0.0.1); never a public service.
 *   - `/api/editor/*` only; every other path is passed to the next middleware.
 *   - `mapsRoot` is the single directory the API can resolve against, and every
 *     map id must be an existing directory containing a `map.json`; canonical
 *     paths are checked against the canonical root, so symlinks cannot escape.
 *   - Reads return normalised data; writes are validated, then committed with a
 *     temp file + rename in the destination directory (atomic on the same volume).
 *   - The serialised file is hand-written by `JSON.stringify(..., 2)` from objects
 *     whose keys were inserted in `model,x,y,z,ry,s` order, plus a trailing "\n".
 *     This keeps `placements.json` diff-friendly.
 *   - Only an explicit PUT writes. GET never creates the file.
 *
 * Exports:
 *   createEditorApi({ mapsRoot })   -> connect-style middleware (req, res, next)
 *   startEditorServer({ port, mapsRoot }) -> Promise<{ server, port }>
 *   defaultMapsRoot()               -> <repo>/src/config/maps
 *   resolveMapsRoot(mapsRoot?)      -> absolute maps root (arg > env > default)
 *
 * Run stand-alone: `node dev_tools/server/index.mjs` (or `npm run editor:server`).
 */
import http from 'node:http';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Mount path handled by this middleware. Anything else calls `next()`. */
export const API_PREFIX = '/api/editor';
/** Default stand-alone port (Vite dev server is 5199; the API is mounted in it). */
export const DEFAULT_PORT = 5280;
/** Loopback only — the API can write repository files. */
export const SERVER_HOST = '127.0.0.1';

/** The single file the v1 editor is allowed to write. */
const PLACEMENT_FILE = 'placements.json';
/** A folder only counts as a map when this manifest exists. */
const MANIFEST_FILE = 'map.json';

const DEFAULT_VERSION = 1;
const MAX_PLACEMENTS = 2000;
const MAX_MODEL_LENGTH = 64;
/** World-space bounds for x/y/z and the allowed uniform scale range. */
const COORD_MIN = -500;
const COORD_MAX = 500;
const SCALE_MIN = 0.05;
const SCALE_MAX = 10;
/** Serialised field order. Kept in one place so GET/PUT cannot drift. */
const PLACEMENT_FIELDS = Object.freeze(['model', 'x', 'y', 'z', 'ry', 's']);
const PLACEMENT_KEYS = new Set(PLACEMENT_FIELDS);
const PAYLOAD_KEYS = new Set(['version', 'placements']);
/** A full 2000-placement file is ~300 kB; 1 MiB is a safe abuse cap. */
const MAX_BODY_BYTES = 1024 * 1024;
/** Reported issues are capped so a hostile/broken payload cannot balloon. */
const MAX_REPORTED_ISSUES = 100;
/** Map folder names: ASCII, no separators, no `..` (checked separately too). */
const MAP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Absolute default maps root, derived from this module's location. */
export function defaultMapsRoot() {
  return path.resolve(fileURLToPath(new URL('../..', import.meta.url)), 'src', 'config', 'maps');
}

/**
 * Resolve the maps root used by the API.
 * Precedence: explicit argument > `MAP_EDITOR_MAPS_ROOT` env > `<repo>/src/config/maps`.
 * Relative values resolve against the process working directory.
 */
export function resolveMapsRoot(mapsRoot) {
  const configured = mapsRoot ?? process.env.MAP_EDITOR_MAPS_ROOT ?? defaultMapsRoot();
  return path.resolve(configured);
}

/* ------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* ------------------------------------------------------------------------- */

class HttpError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} code   stable machine-readable code
   * @param {string} message human-readable message
   * @param {object} [extra] extra JSON fields (issues, allow, ...)
   */
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function fail(status, code, message, extra) {
  throw new HttpError(status, code, message, extra);
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when `target` is a strict child of `root` (lexical check, both absolute). */
function isStrictlyInside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** True when `target` is `root` or a child of it (lexical check, both absolute). */
function isInsideOrEqual(root, target) {
  return target === root || isStrictlyInside(root, target);
}

async function realpathOrNull(target) {
  try {
    return await fsp.realpath(target);
  } catch {
    return null;
  }
}

function relativeFileFor(mapsRoot, absoluteFile) {
  return path.relative(mapsRoot, absoluteFile).split(path.sep).join('/');
}

function sendJson(res, status, payload, headers = {}) {
  const text = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Length', Buffer.byteLength(text, 'utf8'));
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.end(text);
}

function methodNotAllowed(allowed) {
  return new HttpError(405, 'METHOD_NOT_ALLOWED', `method not allowed (allowed: ${allowed.join(', ')})`, {
    allow: allowed.join(', '),
  });
}

/* ------------------------------------------------------------------------- */
/* Validation / normalisation                                                 */
/* ------------------------------------------------------------------------- */

/**
 * Validate and normalise one placement entry.
 * `y`, `ry` and `s` are optional in the payload and fall back to their documented
 * defaults (0 / 0 / 1); `model`, `x` and `z` are required. Fields other than
 * `model,x,y,z,ry,s` are rejected for writes (`rejectUnknownKeys`) and ignored
 * when reading an existing file (forward compatibility with future parts).
 *
 * @returns {{model: string, x: number, y: number, z: number, ry: number, s: number} | null}
 */
function normalizePlacement(entry, index, issues, { rejectUnknownKeys }) {
  const issuesBefore = issues.length;
  const addIssue = (field, message) => issues.push({ index, field, message });

  if (!isPlainObject(entry)) {
    addIssue(null, 'placement must be a JSON object');
    return null;
  }

  if (rejectUnknownKeys) {
    for (const key of Object.keys(entry)) {
      if (!PLACEMENT_KEYS.has(key)) addIssue(key, `unknown field "${key}"`);
    }
  }

  const model = entry.model;
  if (typeof model !== 'string' || model.trim().length === 0) {
    addIssue('model', 'model must be a non-empty string');
  } else if (model.length > MAX_MODEL_LENGTH) {
    addIssue('model', `model must be at most ${MAX_MODEL_LENGTH} characters`);
  }

  const readNumber = (field, fallback, { required = false, min = -Infinity, max = Infinity } = {}) => {
    const raw = entry[field];
    if (raw === undefined) {
      if (required) addIssue(field, `${field} is required`);
      return required ? null : fallback;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      addIssue(field, `${field} must be a finite number`);
      return null;
    }
    if (raw < min || raw > max) {
      addIssue(field, `${field} must be within [${min}, ${max}]`);
      return null;
    }
    return raw;
  };

  const x = readNumber('x', null, { required: true, min: COORD_MIN, max: COORD_MAX });
  const y = readNumber('y', 0, { min: COORD_MIN, max: COORD_MAX });
  const z = readNumber('z', null, { required: true, min: COORD_MIN, max: COORD_MAX });
  const ry = readNumber('ry', 0);
  const s = readNumber('s', 1, { min: SCALE_MIN, max: SCALE_MAX });

  if (issues.length > issuesBefore) return null;
  // Insert keys in serialisation order (model,x,y,z,ry,s) — see serialize().
  return { model, x, y, z, ry, s };
}

function normalizePlacementList(rawList, { rejectUnknownKeys, issues }) {
  const normalized = [];
  for (let index = 0; index < rawList.length; index += 1) {
    const placement = normalizePlacement(rawList[index], index, issues, { rejectUnknownKeys });
    if (placement) normalized.push(placement);
  }
  return normalized;
}

function limitedIssues(issues) {
  return {
    issues: issues.slice(0, MAX_REPORTED_ISSUES),
    ...(issues.length > MAX_REPORTED_ISSUES ? { issuesTruncated: true } : {}),
  };
}

/**
 * Validate a PUT body `{ version?, placements }`.
 * @returns {{version: number, placements: object[]}}
 */
function validatePayload(body) {
  if (!isPlainObject(body)) fail(400, 'BAD_BODY', 'request body must be a JSON object');

  const unknownBodyFields = Object.keys(body).filter((key) => !PAYLOAD_KEYS.has(key));
  if (unknownBodyFields.length > 0) {
    fail(400, 'BAD_BODY', `unknown body field(s): ${unknownBodyFields.join(', ')}`);
  }
  if (body.version !== undefined && !(Number.isSafeInteger(body.version) && body.version > 0)) {
    fail(400, 'BAD_BODY', 'version must be a positive integer');
  }
  const version = body.version ?? DEFAULT_VERSION;

  const rawList = body.placements;
  if (!Array.isArray(rawList)) fail(400, 'BAD_PLACEMENTS', 'placements must be an array');
  if (rawList.length > MAX_PLACEMENTS) {
    fail(400, 'BAD_PLACEMENTS', `too many placements (${rawList.length} > ${MAX_PLACEMENTS})`, {
      issues: [{ index: null, field: 'placements', message: `at most ${MAX_PLACEMENTS} placements are allowed` }],
    });
  }

  const issues = [];
  const placements = normalizePlacementList(rawList, { rejectUnknownKeys: true, issues });
  if (issues.length > 0) {
    fail(400, 'INVALID_PLACEMENTS', `invalid placements (${issues.length} issue${issues.length === 1 ? '' : 's'})`, limitedIssues(issues));
  }
  return { version, placements };
}

/**
 * Parse `placements.json`. A missing file is a valid, empty document; a corrupt
 * file is a server-side data error (500) rather than silently "0 placements" —
 * the editor must not overwrite a broken file with empty data.
 */
async function readPlacementsDocument(file) {
  let stats;
  try {
    stats = await fsp.lstat(file);
  } catch (err) {
    if (err.code === 'ENOENT') return { version: DEFAULT_VERSION, placements: [], exists: false };
    throw err;
  }
  if (stats.isSymbolicLink()) fail(500, 'BAD_PLACEMENTS_FILE', `${PLACEMENT_FILE} must not be a symlink`);
  if (!stats.isFile()) fail(500, 'BAD_PLACEMENTS_FILE', `${PLACEMENT_FILE} must be a regular file`);

  const text = await fsp.readFile(file, 'utf8');
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    fail(500, 'BAD_PLACEMENTS_FILE', `${PLACEMENT_FILE} is not valid JSON`);
  }
  if (!isPlainObject(document)) fail(500, 'BAD_PLACEMENTS_FILE', `${PLACEMENT_FILE} must contain a JSON object`);

  const rawList = document.placements;
  if (!Array.isArray(rawList)) fail(500, 'BAD_PLACEMENTS_FILE', `${PLACEMENT_FILE} must contain a "placements" array`);
  if (rawList.length > MAX_PLACEMENTS) {
    fail(500, 'BAD_PLACEMENTS_FILE', `${PLACEMENT_FILE} has too many placements (${rawList.length} > ${MAX_PLACEMENTS})`);
  }

  const version = Number.isSafeInteger(document.version) && document.version > 0 ? document.version : DEFAULT_VERSION;
  const issues = [];
  const placements = normalizePlacementList(rawList, { rejectUnknownKeys: false, issues });
  if (issues.length > 0) {
    fail(500, 'BAD_PLACEMENTS_FILE', `${PLACEMENT_FILE} contains invalid placements (${issues.length} issue${issues.length === 1 ? '' : 's'})`, limitedIssues(issues));
  }
  return { version, placements, exists: true };
}

/* ------------------------------------------------------------------------- */
/* Serialisation / atomic write                                               */
/* ------------------------------------------------------------------------- */

/** Stable, diff-friendly representation: 2-space indent, fixed key order, "\n". */
function serializePlacements(version, placements) {
  const document = {
    version,
    placements: placements.map((placement) => ({
      model: placement.model,
      x: placement.x,
      y: placement.y,
      z: placement.z,
      ry: placement.ry,
      s: placement.s,
    })),
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

/**
 * Write a file atomically: temp file in the destination directory, fsync, rename.
 * The temp name `.placements.json.<pid>.<hex>.tmp` also matches the Vite watcher
 * ignore rule (`/\.tmp$/`) configured in `dev_tools/ui/vite.config.mjs`.
 */
async function writeFileAtomic(targetFile, content) {
  const directory = path.dirname(targetFile);
  const tempFile = path.join(
    directory,
    `.${path.basename(targetFile)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  let handle = null;
  try {
    handle = await fsp.open(tempFile, 'w');
    await handle.writeFile(content, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fsp.rename(tempFile, targetFile);
  } catch (err) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        /* already failing; the rm below is best-effort */
      }
    }
    try {
      await fsp.rm(tempFile, { force: true });
    } catch {
      /* best-effort cleanup */
    }
    throw err;
  }
}

/* ------------------------------------------------------------------------- */
/* Map discovery                                                              */
/* ------------------------------------------------------------------------- */

/**
 * Read an already-identified map directory.
 * Map ids are whitelisted (ASCII, no separators) so `path.resolve` cannot escape,
 * and the canonical directory is additionally required to stay under the
 * canonical maps root, so a symlinked map folder cannot point outside the repo.
 *
 * @returns {Promise<{id: string, dir: string, file: string}>}
 * @throws {HttpError} 400 invalid id / 404 unknown map
 */
async function resolveMap(mapsRoot, rawId) {
  let id;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    fail(400, 'BAD_MAP_ID', 'map id is not valid URL-encoded text');
  }
  if (typeof id !== 'string' || !MAP_ID_RE.test(id) || id.includes('..')) {
    fail(400, 'BAD_MAP_ID', 'map id may only contain letters, digits, dot, dash and underscore');
  }

  const dir = path.resolve(mapsRoot, id);
  if (!isStrictlyInside(mapsRoot, dir)) fail(400, 'BAD_MAP_ID', 'map id escapes the maps root');

  let stats;
  try {
    stats = await fsp.stat(dir);
  } catch {
    fail(404, 'UNKNOWN_MAP', `unknown map "${id}"`);
  }
  if (!stats.isDirectory()) fail(404, 'UNKNOWN_MAP', `unknown map "${id}"`);

  const manifestPath = path.join(dir, MANIFEST_FILE);
  try {
    const manifestStats = await fsp.stat(manifestPath);
    if (!manifestStats.isFile()) fail(404, 'UNKNOWN_MAP', `unknown map "${id}"`);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    fail(404, 'UNKNOWN_MAP', `unknown map "${id}"`);
  }

  const [realRoot, realDir] = await Promise.all([realpathOrNull(mapsRoot), realpathOrNull(dir)]);
  if (!realRoot || !realDir || !isStrictlyInside(realRoot, realDir)) {
    fail(404, 'UNKNOWN_MAP', `unknown map "${id}"`);
  }

  return { id, dir, file: path.join(dir, PLACEMENT_FILE) };
}

/** List map folders (directories containing a `map.json`), sorted by id. */
async function listMaps(mapsRoot) {
  let entries;
  try {
    entries = await fsp.readdir(mapsRoot, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') fail(500, 'MAPS_ROOT_MISSING', `maps root not found: ${mapsRoot}`);
    throw err;
  }

  const realRoot = await realpathOrNull(mapsRoot);
  const maps = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

    const dir = path.join(mapsRoot, entry.name);
    let stats;
    try {
      stats = await fsp.stat(dir);
    } catch {
      continue;
    }
    if (!stats.isDirectory()) continue;

    const manifestPath = path.join(dir, MANIFEST_FILE);
    let manifestStats;
    try {
      manifestStats = await fsp.stat(manifestPath);
    } catch {
      continue;
    }
    if (!manifestStats.isFile()) continue;

    if (realRoot) {
      const realDir = await realpathOrNull(dir);
      if (!realDir || !isStrictlyInside(realRoot, realDir)) continue;
    }

    let manifest = null;
    try {
      manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
    } catch {
      manifest = null;
    }
    maps.push({
      id: entry.name,
      name: typeof manifest?.name === 'string' && manifest.name.length > 0 ? manifest.name : entry.name,
      subtitle: typeof manifest?.subtitle === 'string' ? manifest.subtitle : '',
      format: typeof manifest?.format === 'string' ? manifest.format : '',
    });
  }
  maps.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return maps;
}

/* ------------------------------------------------------------------------- */
/* Request body                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Read and parse a JSON request body with a hard size cap.
 * Over-limit bodies are drained (so the 413 can actually reach the client).
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const cleanup = () => {
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('error', onError);
    };
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };

    const onData = (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.resume(); // drain without buffering
        settle(reject, new HttpError(413, 'BODY_TOO_LARGE', `request body exceeds ${MAX_BODY_BYTES} bytes`));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (settled) return;
      const text = Buffer.concat(chunks).toString('utf8');
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        settle(reject, new HttpError(400, 'BAD_JSON', 'request body is not valid JSON'));
        return;
      }
      settle(resolve, body);
    };
    const onError = (err) => settle(reject, err);

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

/* ------------------------------------------------------------------------- */
/* Routes                                                                     */
/* ------------------------------------------------------------------------- */

function assertMethod(req, allowed, res) {
  if (!allowed.includes(req.method)) {
    res.setHeader('Allow', allowed.join(', '));
    throw methodNotAllowed(allowed);
  }
}

/**
 * Create the connect-style editor API middleware.
 *
 * @param {{mapsRoot?: string}} [options] maps root; defaults to
 *   `MAP_EDITOR_MAPS_ROOT` or `<repo>/src/config/maps`.
 * @returns {(req: http.IncomingMessage, res: http.ServerResponse, next: (err?: unknown) => void) => void}
 */
export function createEditorApi({ mapsRoot } = {}) {
  const root = resolveMapsRoot(mapsRoot);

  async function route(req, res, segments) {
    // GET /api/editor/health
    if (segments.length === 1 && segments[0] === 'health') {
      assertMethod(req, ['GET'], res);
      sendJson(res, 200, { ok: true, mapsRoot: root });
      return;
    }

    // GET /api/editor/maps
    if (segments.length === 1 && segments[0] === 'maps') {
      assertMethod(req, ['GET'], res);
      sendJson(res, 200, { ok: true, maps: await listMaps(root) });
      return;
    }

    // GET|PUT /api/editor/maps/:id/placements
    if (segments.length === 3 && segments[0] === 'maps' && segments[2] === 'placements') {
      assertMethod(req, ['GET', 'PUT'], res);
      const map = await resolveMap(root, segments[1]);

      if (req.method === 'GET') {
        const document = await readPlacementsDocument(map.file);
        sendJson(res, 200, {
          ok: true,
          mapId: map.id,
          file: map.file,
          relativeFile: relativeFileFor(root, map.file),
          version: document.version,
          placements: document.placements,
        });
        return;
      }

      // PUT
      const body = await readJsonBody(req);
      const { version, placements } = validatePayload(body);

      // Never follow a symlink / directory named placements.json. The write itself
      // replaces the target via rename, so only a pre-existing regular file is valid.
      let existing = null;
      try {
        existing = await fsp.lstat(map.file);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      if (existing && (!existing.isFile() || existing.isSymbolicLink())) {
        fail(400, 'BAD_TARGET', `${PLACEMENT_FILE} exists but is not a regular file`);
      }

      const text = serializePlacements(version, placements);
      await writeFileAtomic(map.file, text);
      sendJson(res, 200, {
        ok: true,
        mapId: map.id,
        file: map.file,
        relativeFile: relativeFileFor(root, map.file),
        count: placements.length,
        bytes: Buffer.byteLength(text, 'utf8'),
      });
      return;
    }

    fail(404, 'NOT_FOUND', 'unknown editor API route');
  }

  return function editorApi(req, res, next) {
    let pathname;
    try {
      pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      sendJson(res, 400, { ok: false, error: 'invalid request URL', code: 'BAD_URL' });
      return;
    }

    const segments = pathname.split('/').filter(Boolean);
    if (segments[0] !== 'api' || segments[1] !== 'editor') {
      next();
      return;
    }

    route(req, res, segments.slice(2)).catch((err) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof HttpError) {
        const headers = {};
        if (typeof err.extra.allow === 'string') headers.Allow = err.extra.allow;
        const { allow, ...extra } = err.extra;
        sendJson(res, err.status, { ok: false, error: err.message, code: err.code, ...extra }, headers);
        return;
      }
      console.error('[map-editor-api] unexpected error:', err);
      sendJson(res, 500, { ok: false, error: 'internal editor API error', code: 'INTERNAL_ERROR' });
    });
  };
}

/**
 * Start the stand-alone loopback editor server.
 * `port: 0` picks an ephemeral port (used by tests/QA sandboxes).
 *
 * @param {{port?: number, mapsRoot?: string}} [options]
 * @returns {Promise<{server: http.Server, port: number}>}
 */
export async function startEditorServer({ port = DEFAULT_PORT, mapsRoot } = {}) {
  const root = resolveMapsRoot(mapsRoot);
  const api = createEditorApi({ mapsRoot: root });
  const server = http.createServer((req, res) => {
    api(req, res, () => {
      sendJson(res, 404, { ok: false, error: 'not found', code: 'NOT_FOUND' });
    });
  });

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const onListening = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      server.off('error', onError);
      server.off('listening', onListening);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, SERVER_HOST);
  });

  const address = server.address();
  const actualPort = address && typeof address === 'object' ? address.port : port;
  return { server, port: actualPort };
}

/* ------------------------------------------------------------------------- */
/* Stand-alone CLI: `node dev_tools/server/index.mjs`                         */
/* ------------------------------------------------------------------------- */

function isDirectlyExecuted() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectlyExecuted()) {
  startEditorServer()
    .then(({ server, port }) => {
      console.log(`[map-editor-api] listening on http://${SERVER_HOST}:${port}${API_PREFIX}`);
      console.log(`[map-editor-api] maps root: ${resolveMapsRoot()}`);
      const shutdown = () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 1500).unref();
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[map-editor-api] failed to start:', err.message);
      process.exitCode = 1;
    });
}
