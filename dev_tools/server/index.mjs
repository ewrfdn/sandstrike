/**
 * SANDSTRIKE // dev tools — local map editor API.
 *
 * The dev-tools UI (`dev_tools/ui/`, a Vite app) is a pure browser app: it can
 * read the game sources because they are served by Vite, but a browser cannot
 * write a repository file. This module is the only writer used by the map editor,
 * and it writes exactly two kinds of files (both inside the sandbox maps root):
 *
 *   src/config/maps/<mapId>/placements.json  (v1: editor-placed models)
 *   src/config/maps/<mapId>/edits.json       (v2: authored-object override layer)
 *
 * It is mounted same-origin as Vite middleware (`dev_tools/ui/vite.config.mjs`)
 * so the browser needs no CORS and `npm run dev:tools` remains one command. The
 * same middleware can also run as a stand-alone loopback server
 * (`npm run editor:server`).
 *
 * Design rules (see `dev_tools/MAP_EDITOR_SPEC.md` §4 and
 * `dev_tools/MAP_EDITOR_V2_SPEC.md` §5):
 *   - Node built-ins only, no new dependencies.
 *   - Loopback only (127.0.0.1); never a public service.
 *   - `/api/editor/*` only; every other path is passed to the next middleware.
 *   - `mapsRoot` is the single directory the API can resolve against, and every
 *     map id must be an existing directory containing a `map.json`; canonical
 *     paths are checked against the canonical root, so symlinks cannot escape.
 *   - Reads return normalised data; writes are validated, then committed with a
 *     temp file + rename in the destination directory (atomic on the same volume).
 *   - The serialised file is hand-written by `JSON.stringify(..., 2)` from objects
 *     whose keys were inserted in `model,x,y,z,ry,s` (placements) or
 *     `target,x,y,z,ry,s[,removed]` / `target,from,x,y,z,ry,s` (edits) order, plus a
 *     trailing "\n". This keeps the JSON files diff-friendly.
 *   - Only an explicit PUT writes. GET never creates the file.
 *   - `edits.json` targets are validated against the pristine map data: the map's
 *     `map.json` + declared parts are re-normalised with the real format adapter
 *     (`src/world/data/formats/v1.js|v2.js`) and enumerated with
 *     `src/world/data/editable.js` — the `edits` part itself is never applied here.
 *   - v2.1 `y` (height lift) is accepted for capabilities with `supports.height`
 *     (array categories; never `hero.*`) and cannot be combined with `removed:true`.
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
// Real map format adapters (pure data modules, no three/DOM). They normalise the raw
// map parts the same way the game does, so `edits.json` targets can be validated against
// the pristine authored layout. `editable.js` is imported lazily: only the edits routes
// need it, and the module is part of the v2 data-layer workstream.
import * as v1Format from '../../src/world/data/formats/v1.js';
import * as v2Format from '../../src/world/data/formats/v2.js';

/** Mount path handled by this middleware. Anything else calls `next()`. */
export const API_PREFIX = '/api/editor';
/** Default stand-alone port (Vite dev server is 5199; the API is mounted in it). */
export const DEFAULT_PORT = 5280;
/** Loopback only — the API can write repository files. */
export const SERVER_HOST = '127.0.0.1';

/** The single file the v1 editor is allowed to write. */
const PLACEMENT_FILE = 'placements.json';
/** The v2 authored-object override layer (`MAP_EDITOR_V2_SPEC.md` §2). */
const EDITS_FILE = 'edits.json';
/** A folder only counts as a map when this manifest exists. */
const MANIFEST_FILE = 'map.json';

const DEFAULT_VERSION = 1;
const MAX_PLACEMENTS = 2000;
const MAX_MODEL_LENGTH = 64;
/** v2 edits.json caps (a full 5000-entry override layer is still well below the body cap). */
const MAX_EDITS = 5000;
const MAX_EXTRAS = 500;
/** World-space bounds for x/z and the allowed uniform scale range. */
const COORD_MIN = -500;
const COORD_MAX = 500;
const SCALE_MIN = 0.05;
const SCALE_MAX = 10;
/**
 * v2.1 authored-object height: `y` in metres, relative to the original placement.
 * Mirrors `EDITABLE_HEIGHT_LIMITS` from `src/world/data/editable.js` (spec v2.1 §1).
 */
const HEIGHT_MIN = -20;
const HEIGHT_MAX = 200;
/** Serialised field order. Kept in one place so GET/PUT cannot drift. */
const PLACEMENT_FIELDS = Object.freeze(['model', 'x', 'y', 'z', 'ry', 's']);
const PLACEMENT_KEYS = new Set(PLACEMENT_FIELDS);
const PAYLOAD_KEYS = new Set(['version', 'placements']);
/** v2 edits.json field order (spec §2 / §2.1): edits override one instance, extras duplicate one. */
const EDIT_FIELDS = Object.freeze(['target', 'x', 'y', 'z', 'ry', 's', 'removed']);
const EXTRA_FIELDS = Object.freeze(['target', 'from', 'x', 'y', 'z', 'ry', 's']);
const EDIT_KEYS = new Set(EDIT_FIELDS);
const EXTRA_KEYS = new Set(EXTRA_FIELDS);
const EDITS_PAYLOAD_KEYS = new Set(['version', 'edits', 'extras']);
/** Category ids are dot-separated ASCII (`props.crates`, `island.flora.jungleTrees`). */
const CATEGORY_ID_RE = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
/** `target` of an edit: `<categoryId>:<originalIndex>`; no leading zeros (canonical form). */
const EDIT_TARGET_RE = /^([A-Za-z][A-Za-z0-9._-]{0,63}):(0|[1-9][0-9]*)$/;
/** Manifest `format` -> adapter `normalize()`. Mirrors `src/world/data/index.js`. */
const FORMAT_ADAPTERS = Object.freeze({
  [v1Format.FORMAT]: v1Format.normalize,
  [v2Format.FORMAT]: v2Format.normalize,
});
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

/* ------------------------------------------------------------------------- */
/* v2 edits.json validation                                                  */
/* ------------------------------------------------------------------------- */

/** Parse `"<categoryId>:<index>"`; returns null when the target is malformed. */
function parseEditTarget(target) {
  if (typeof target !== 'string') return null;
  const match = EDIT_TARGET_RE.exec(target);
  if (!match) return null;
  const index = Number(match[2]);
  if (!Number.isSafeInteger(index)) return null;
  return { categoryId: match[1], index };
}

/**
 * Validate + normalise one `edits` entry.
 *
 * An edit is a *patch*: any subset of `x,y,z,ry,s` plus an optional `removed` flag is
 * accepted, but at least one of them must be present (otherwise the entry is a no-op).
 * Range/support checks are split: this function only does format + generic numeric
 * ranges; `validateEditsAgainstMap()` applies per-category capabilities (including the
 * v2.1 `y` height gate and the `removed` + `y` conflict).
 *
 * @returns {{target: string, x?: number, y?: number, z?: number, ry?: number, s?: number, removed?: boolean} | null}
 */
function normalizeEditEntry(entry, index, issues, { rejectUnknownKeys }) {
  const issuesBefore = issues.length;
  const addIssue = (field, message) => issues.push({ index, field, message });

  if (!isPlainObject(entry)) {
    addIssue(null, 'edit must be a JSON object');
    return null;
  }
  if (rejectUnknownKeys) {
    for (const key of Object.keys(entry)) {
      if (!EDIT_KEYS.has(key)) addIssue(key, `unknown field "${key}"`);
    }
  }

  const target = entry.target;
  if (typeof target !== 'string' || target.length === 0) {
    addIssue('target', 'target must be a non-empty string');
  } else if (!parseEditTarget(target)) {
    addIssue('target', 'target must have the form "<categoryId>:<index>" (index a non-negative integer)');
  }

  const numbers = {};
  const readNumber = (field, { min = -Infinity, max = Infinity, required = false } = {}) => {
    const raw = entry[field];
    if (raw === undefined) {
      if (required) addIssue(field, `${field} is required`);
      return;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      addIssue(field, `${field} must be a finite number`);
      return;
    }
    if (raw < min || raw > max) {
      addIssue(field, `${field} must be within [${min}, ${max}]`);
      return;
    }
    numbers[field] = raw;
  };
  readNumber('x', { min: COORD_MIN, max: COORD_MAX });
  readNumber('y', { min: HEIGHT_MIN, max: HEIGHT_MAX });
  readNumber('z', { min: COORD_MIN, max: COORD_MAX });
  readNumber('ry');
  readNumber('s', { min: SCALE_MIN, max: SCALE_MAX });

  let removed;
  if (entry.removed !== undefined) {
    if (typeof entry.removed !== 'boolean') addIssue('removed', 'removed must be a boolean');
    else removed = entry.removed;
  }

  if (Object.keys(numbers).length === 0 && removed === undefined) {
    addIssue(null, 'edit must contain at least one of x, y, z, ry, s or removed');
  }
  if (issues.length > issuesBefore) return null;

  // Insert keys in serialisation order (target,x,y,z,ry,s,removed) — see serializeEdits().
  const normalized = { target };
  for (const field of ['x', 'y', 'z', 'ry', 's']) {
    if (field in numbers) normalized[field] = numbers[field];
  }
  if (removed !== undefined) normalized.removed = removed;
  return normalized;
}

/**
 * Validate + normalise one `extras` entry (a duplicated authored instance).
 *
 * `target` is the bare category id; `from` is the original instance index; `x`/`z` are
 * required (an extra needs a placement) while `y`/`ry`/`s` are optional patches.
 *
 * @returns {{target: string, from: number, x: number, y?: number, z: number, ry?: number, s?: number} | null}
 */
function normalizeExtraEntry(entry, index, issues, { rejectUnknownKeys }) {
  const issuesBefore = issues.length;
  const addIssue = (field, message) => issues.push({ index, field, message });

  if (!isPlainObject(entry)) {
    addIssue(null, 'extra must be a JSON object');
    return null;
  }
  if (rejectUnknownKeys) {
    for (const key of Object.keys(entry)) {
      if (!EXTRA_KEYS.has(key)) addIssue(key, `unknown field "${key}"`);
    }
  }

  const target = entry.target;
  if (typeof target !== 'string' || target.length === 0) {
    addIssue('target', 'target must be a non-empty string');
  } else if (target.includes(':') || !CATEGORY_ID_RE.test(target)) {
    addIssue('target', 'target must be a bare category id (no ":index")');
  }

  const from = entry.from;
  if (from === undefined) {
    addIssue('from', 'from is required');
  } else if (typeof from !== 'number' || !Number.isSafeInteger(from) || from < 0) {
    addIssue('from', 'from must be a non-negative integer');
  }

  const numbers = {};
  const readNumber = (field, { min = -Infinity, max = Infinity, required = false } = {}) => {
    const raw = entry[field];
    if (raw === undefined) {
      if (required) addIssue(field, `${field} is required`);
      return;
    }
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      addIssue(field, `${field} must be a finite number`);
      return;
    }
    if (raw < min || raw > max) {
      addIssue(field, `${field} must be within [${min}, ${max}]`);
      return;
    }
    numbers[field] = raw;
  };
  readNumber('x', { min: COORD_MIN, max: COORD_MAX, required: true });
  readNumber('y', { min: HEIGHT_MIN, max: HEIGHT_MAX });
  readNumber('z', { min: COORD_MIN, max: COORD_MAX, required: true });
  readNumber('ry');
  readNumber('s', { min: SCALE_MIN, max: SCALE_MAX });

  if (issues.length > issuesBefore) return null;

  // Insert keys in serialisation order (target,from,x,y,z,ry,s) — see serializeEdits().
  const normalized = { target, from };
  for (const field of ['x', 'y', 'z', 'ry', 's']) {
    if (field in numbers) normalized[field] = numbers[field];
  }
  return normalized;
}

/**
 * Validate a PUT body `{ version?, edits?, extras? }`.
 * @returns {{version: number, edits: object[], extras: object[]}}
 */
function validateEditsPayload(body) {
  if (!isPlainObject(body)) fail(400, 'BAD_BODY', 'request body must be a JSON object');

  const unknownBodyFields = Object.keys(body).filter((key) => !EDITS_PAYLOAD_KEYS.has(key));
  if (unknownBodyFields.length > 0) {
    fail(400, 'BAD_BODY', `unknown body field(s): ${unknownBodyFields.join(', ')}`);
  }
  if (body.version !== undefined && !(Number.isSafeInteger(body.version) && body.version > 0)) {
    fail(400, 'BAD_BODY', 'version must be a positive integer');
  }
  const version = body.version ?? DEFAULT_VERSION;

  const rawEdits = body.edits === undefined ? [] : body.edits;
  const rawExtras = body.extras === undefined ? [] : body.extras;
  if (!Array.isArray(rawEdits)) fail(400, 'BAD_EDITS', 'edits must be an array');
  if (rawEdits.length > MAX_EDITS) {
    fail(400, 'BAD_EDITS', `too many edits (${rawEdits.length} > ${MAX_EDITS})`, {
      issues: [{ index: null, field: 'edits', message: `at most ${MAX_EDITS} edits are allowed` }],
    });
  }
  if (!Array.isArray(rawExtras)) fail(400, 'BAD_EXTRAS', 'extras must be an array');
  if (rawExtras.length > MAX_EXTRAS) {
    fail(400, 'BAD_EXTRAS', `too many extras (${rawExtras.length} > ${MAX_EXTRAS})`, {
      issues: [{ index: null, field: 'extras', message: `at most ${MAX_EXTRAS} extras are allowed` }],
    });
  }

  const editIssues = [];
  const edits = [];
  for (let index = 0; index < rawEdits.length; index += 1) {
    const edit = normalizeEditEntry(rawEdits[index], index, editIssues, { rejectUnknownKeys: true });
    if (edit) edits.push(edit);
  }
  if (editIssues.length > 0) {
    fail(400, 'INVALID_EDITS', `invalid edits (${editIssues.length} issue${editIssues.length === 1 ? '' : 's'})`, limitedIssues(editIssues));
  }

  const extraIssues = [];
  const extras = [];
  for (let index = 0; index < rawExtras.length; index += 1) {
    const extra = normalizeExtraEntry(rawExtras[index], index, extraIssues, { rejectUnknownKeys: true });
    if (extra) extras.push(extra);
  }
  if (extraIssues.length > 0) {
    fail(400, 'INVALID_EXTRAS', `invalid extras (${extraIssues.length} issue${extraIssues.length === 1 ? '' : 's'})`, limitedIssues(extraIssues));
  }

  return { version, edits, extras };
}

function describeIndexRange(count) {
  return count > 0 ? `0..${count - 1}` : 'category has no objects';
}

/**
 * Semantic validation: every target must exist in the pristine map data for its
 * category/index, and the category must support every field the entry uses
 * (`supports.yaw/scale/remove/duplicate/height` from `src/world/data/editable.js`).
 *
 * v2.1 `y` policy: a height lift may be combined with x/z/ry/s patches, but not with
 * `removed: true` (a deleted object has no height) — rejected with an issue on `y`.
 * Only array categories support height; every `hero.*` category rejects `y`.
 *
 * @param {object[]} edits normalised edits entries
 * @param {object[]} extras normalised extras entries
 * @param {{categories: Map<string, {id: string, label: string, supports: object, count: number}>}} inventory
 */
function validateEditsAgainstMap(edits, extras, inventory) {
  const categories = inventory.categories;

  const editIssues = [];
  const seenTargets = new Set();
  edits.forEach((entry, index) => {
    const addIssue = (field, message) => editIssues.push({ index, field, message });
    const parsed = parseEditTarget(entry.target);
    if (!parsed) {
      addIssue('target', 'target must have the form "<categoryId>:<index>"');
      return;
    }
    const category = categories.get(parsed.categoryId);
    if (!category) {
      addIssue('target', `unknown editable category "${parsed.categoryId}" for this map`);
      return;
    }
    if (parsed.index >= category.count) {
      addIssue('target', `index ${parsed.index} is out of range for "${parsed.categoryId}" (${describeIndexRange(category.count)})`);
    }
    if ('ry' in entry && !category.supports?.yaw) {
      addIssue('ry', `"${parsed.categoryId}" does not support rotation (ry)`);
    }
    if ('s' in entry && !category.supports?.scale) {
      addIssue('s', `"${parsed.categoryId}" does not support scale (s)`);
    }
    if ('removed' in entry && !category.supports?.remove) {
      addIssue('removed', `"${parsed.categoryId}" does not support removal`);
    }
    if ('y' in entry) {
      if (!category.supports?.height) {
        addIssue('y', `"${parsed.categoryId}" does not support height (y)`);
      } else if (entry.removed === true) {
        addIssue('y', 'y cannot be combined with removed:true');
      }
    }
    if (seenTargets.has(entry.target)) {
      addIssue('target', `duplicate edit target "${entry.target}"`);
    }
    seenTargets.add(entry.target);
  });
  if (editIssues.length > 0) {
    fail(400, 'INVALID_EDITS', `invalid edits (${editIssues.length} issue${editIssues.length === 1 ? '' : 's'})`, limitedIssues(editIssues));
  }

  const extraIssues = [];
  extras.forEach((entry, index) => {
    const addIssue = (field, message) => extraIssues.push({ index, field, message });
    const category = categories.get(entry.target);
    if (!category) {
      addIssue('target', `unknown editable category "${entry.target}" for this map`);
      return;
    }
    if (!category.supports?.duplicate) {
      addIssue('target', `"${entry.target}" does not support duplicate`);
    }
    if (entry.from >= category.count) {
      addIssue('from', `from index ${entry.from} is out of range for "${entry.target}" (${describeIndexRange(category.count)})`);
    }
    if ('ry' in entry && !category.supports?.yaw) {
      addIssue('ry', `"${entry.target}" does not support rotation (ry)`);
    }
    if ('s' in entry && !category.supports?.scale) {
      addIssue('s', `"${entry.target}" does not support scale (s)`);
    }
    if ('y' in entry && !category.supports?.height) {
      addIssue('y', `"${entry.target}" does not support height (y)`);
    }
  });
  if (extraIssues.length > 0) {
    fail(400, 'INVALID_EXTRAS', `invalid extras (${extraIssues.length} issue${extraIssues.length === 1 ? '' : 's'})`, limitedIssues(extraIssues));
  }
}

/**
 * Parse `edits.json`. A missing file is a valid, empty override layer; a corrupt file is
 * a server-side data error (500) rather than silently "no edits" — the editor must not
 * overwrite a broken file with empty data.
 */
async function readEditsDocument(file) {
  let stats;
  try {
    stats = await fsp.lstat(file);
  } catch (err) {
    if (err.code === 'ENOENT') return { version: DEFAULT_VERSION, edits: [], extras: [], exists: false };
    throw err;
  }
  if (stats.isSymbolicLink()) fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} must not be a symlink`);
  if (!stats.isFile()) fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} must be a regular file`);

  const text = await fsp.readFile(file, 'utf8');
  let document;
  try {
    document = JSON.parse(text);
  } catch {
    fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} is not valid JSON`);
  }
  if (!isPlainObject(document)) fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} must contain a JSON object`);

  const rawEdits = document.edits === undefined ? [] : document.edits;
  const rawExtras = document.extras === undefined ? [] : document.extras;
  if (!Array.isArray(rawEdits)) fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} must contain an "edits" array`);
  if (!Array.isArray(rawExtras)) fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} must contain an "extras" array`);
  if (rawEdits.length > MAX_EDITS) {
    fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} has too many edits (${rawEdits.length} > ${MAX_EDITS})`);
  }
  if (rawExtras.length > MAX_EXTRAS) {
    fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} has too many extras (${rawExtras.length} > ${MAX_EXTRAS})`);
  }

  const version = Number.isSafeInteger(document.version) && document.version > 0 ? document.version : DEFAULT_VERSION;

  const editIssues = [];
  const edits = [];
  for (let index = 0; index < rawEdits.length; index += 1) {
    const edit = normalizeEditEntry(rawEdits[index], index, editIssues, { rejectUnknownKeys: false });
    if (edit) edits.push(edit);
  }
  if (editIssues.length > 0) {
    fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} contains invalid edits (${editIssues.length} issue${editIssues.length === 1 ? '' : 's'})`, limitedIssues(editIssues));
  }

  const extraIssues = [];
  const extras = [];
  for (let index = 0; index < rawExtras.length; index += 1) {
    const extra = normalizeExtraEntry(rawExtras[index], index, extraIssues, { rejectUnknownKeys: false });
    if (extra) extras.push(extra);
  }
  if (extraIssues.length > 0) {
    fail(500, 'BAD_EDITS_FILE', `${EDITS_FILE} contains invalid extras (${extraIssues.length} issue${extraIssues.length === 1 ? '' : 's'})`, limitedIssues(extraIssues));
  }

  return { version, edits, extras, exists: true };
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

/** Drop keys the entry does not have and re-insert them in the canonical order. */
function orderedEntry(entry, fields) {
  const ordered = {};
  for (const field of fields) {
    if (entry[field] !== undefined) ordered[field] = entry[field];
  }
  return ordered;
}

/**
 * Stable, diff-friendly `edits.json`: 2-space indent, `version, edits, extras` order,
 * edit keys `target,x,z,ry,s[,removed]`, extra keys `target,from,x,z,ry,s`, one "\n".
 */
function serializeEdits(version, edits, extras) {
  const document = {
    version,
    edits: edits.map((entry) => orderedEntry(entry, EDIT_FIELDS)),
    extras: extras.map((entry) => orderedEntry(entry, EXTRA_FIELDS)),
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
/* Pristine map inventory (for edits.json target validation)                 */
/* ------------------------------------------------------------------------- */

/** Lazily import the shared editable-object registry (v2 data layer, pure JS). */
let editableApiPromise = null;
function loadEditableApi() {
  editableApiPromise ??= import('../../src/world/data/editable.js');
  return editableApiPromise;
}

/**
 * Read the raw map parts declared in `map.json` so the format adapter can normalise the
 * pristine authored layout. `edits` (the override layer we are validating) and
 * `placements` (editor-placed models) are deliberately excluded: the former would shift
 * the very indices `edits.json` refers to, the latter is unrelated to authored objects.
 */
async function readMapParts(dir, manifest) {
  const parts = {};
  const declared = isPlainObject(manifest.parts) ? manifest.parts : {};
  for (const [name, reference] of Object.entries(declared)) {
    if (name === 'edits' || name === 'placements') continue;
    if (typeof reference !== 'string' || reference.length === 0) continue;
    const file = path.resolve(dir, reference);
    if (!isStrictlyInside(dir, file)) fail(500, 'BAD_MAP_DATA', `map part "${name}" escapes the map folder`);
    let text;
    try {
      text = await fsp.readFile(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw err;
    }
    try {
      parts[name] = JSON.parse(text);
    } catch {
      fail(500, 'BAD_MAP_DATA', `map part "${name}" is not valid JSON`);
    }
  }
  return parts;
}

/**
 * Enumerate the pristine authored objects of a map (normalised part data -> format
 * adapter -> `listEditableObjects()`), grouped per category so the edits routes can
 * check target existence, index ranges and per-category capabilities.
 *
 * @returns {Promise<{categories: Map<string, {id: string, label: string, supports: object, count: number}>}>}
 */
async function loadEditableInventory(dir, mapId) {
  const manifestPath = path.join(dir, MANIFEST_FILE);
  let manifest;
  try {
    manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8'));
  } catch {
    fail(500, 'BAD_MAP_DATA', `${MANIFEST_FILE} is not valid JSON`);
  }
  if (!isPlainObject(manifest)) fail(500, 'BAD_MAP_DATA', `${MANIFEST_FILE} must contain a JSON object`);

  const format = typeof manifest.format === 'string' ? manifest.format : v1Format.FORMAT;
  const normalize = FORMAT_ADAPTERS[format];
  if (!normalize) fail(500, 'BAD_MAP_DATA', `unsupported map format "${format}"`);

  const parts = await readMapParts(dir, manifest);
  let data;
  try {
    data = normalize({ id: mapId, manifest, parts });
  } catch (err) {
    fail(500, 'BAD_MAP_DATA', `map data could not be normalised: ${err.message}`);
  }

  let editable;
  try {
    editable = await loadEditableApi();
  } catch (err) {
    fail(500, 'BAD_MAP_DATA', `editable registry unavailable: ${err.message}`);
  }

  const formatTag = data.style === 'island' ? 'v2' : 'v1';
  const categories = new Map();
  for (const category of editable.EDITABLE_CATEGORIES ?? []) {
    if (category.format !== formatTag && category.format !== 'both') continue;
    categories.set(category.id, {
      id: category.id,
      label: typeof category.label === 'string' ? category.label : category.id,
      supports: { ...(category.supports ?? {}) },
      count: 0,
    });
  }

  let objects;
  try {
    objects = editable.listEditableObjects(data);
  } catch (err) {
    fail(500, 'BAD_MAP_DATA', `editable objects could not be enumerated: ${err.message}`);
  }
  for (const object of objects ?? []) {
    const category = categories.get(object?.categoryId);
    if (category) category.count += 1;
  }
  return { categories };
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

    // GET|PUT /api/editor/maps/:id/edits
    if (segments.length === 3 && segments[0] === 'maps' && segments[2] === 'edits') {
      assertMethod(req, ['GET', 'PUT'], res);
      const map = await resolveMap(root, segments[1]);
      const editsFile = path.join(map.dir, EDITS_FILE);
      const relativeFile = relativeFileFor(root, editsFile);

      if (req.method === 'GET') {
        const document = await readEditsDocument(editsFile);
        sendJson(res, 200, {
          ok: true,
          mapId: map.id,
          file: editsFile,
          relativeFile,
          version: document.version,
          edits: document.edits,
          extras: document.extras,
        });
        return;
      }

      // PUT: structure first (cheap, no disk map read), then target/capability validation
      // against the pristine map data, then the atomic write.
      const body = await readJsonBody(req);
      const { version, edits, extras } = validateEditsPayload(body);
      const inventory = await loadEditableInventory(map.dir, map.id);
      validateEditsAgainstMap(edits, extras, inventory);

      // Never follow a symlink / directory named edits.json (same rule as placements).
      let existing = null;
      try {
        existing = await fsp.lstat(editsFile);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
      if (existing && (!existing.isFile() || existing.isSymbolicLink())) {
        fail(400, 'BAD_TARGET', `${EDITS_FILE} exists but is not a regular file`);
      }

      const text = serializeEdits(version, edits, extras);
      await writeFileAtomic(editsFile, text);
      sendJson(res, 200, {
        ok: true,
        mapId: map.id,
        file: editsFile,
        relativeFile,
        count: edits.length,
        extras: extras.length,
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
