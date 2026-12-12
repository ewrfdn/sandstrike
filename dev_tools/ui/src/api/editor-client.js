/**
 * SANDSTRIKE // DEV TOOLS — map editor API client.
 *
 * Thin `fetch` wrapper around the same-origin editor API that
 * `dev_tools/server/index.mjs` mounts into the Vite dev / preview server
 * (spec §4). The editor UI never touches the filesystem itself:
 *
 *   GET  /api/editor/health                     -> { ok, mapsRoot }
 *   GET  /api/editor/maps                       -> { maps: [{ id, name, subtitle, format }] }
 *   GET  /api/editor/maps/:id/placements        -> { ok, mapId, file, relativeFile, version, placements }
 *   PUT  /api/editor/maps/:id/placements        -> { ok, mapId, file, relativeFile, count, bytes }
 *   GET  /api/editor/maps/:id/edits             -> { ok, mapId, file, relativeFile, version, edits, extras }
 *   PUT  /api/editor/maps/:id/edits             -> { ok, mapId, file, relativeFile, count, extras, bytes }
 *
 * Everything is same-origin (no CORS, no host/port configuration in the UI).
 * Failures reject with `Error` whose `message` is the server's message and whose
 * extra fields (`status`, `issues`, `payload`) are kept for the UI to display.
 *
 * Placement payload shape (shared with src/world/shared/placements.js and the spec §2):
 *   { model: string, x: number, y: number, z: number, ry: number, s: number }
 *
 * v2 edits payload (spec MAP_EDITOR_V2_SPEC §2):
 *   edits:  [{ target: '<categoryId>:<index>', x, y, z, ry, s, removed }]
 *   extras: [{ target: '<categoryId>', from: <index>, x, y, z, ry, s }]
 *
 * `y` is the optional v2.1 visual height lift (metres, -20..200) — only categories
 * with `supports.height` accept it (hero objects stay move-only).
 */

const API_BASE = '/api/editor';

/** Field order the server writes/serialises; also the only accepted keys. */
export const PLACEMENT_FIELDS = Object.freeze(['model', 'x', 'y', 'z', 'ry', 's']);

/** Numeric transform keys a v2 edit/extras entry may carry (`y` = height lift). */
export const EDIT_TRANSFORM_FIELDS = Object.freeze(['x', 'y', 'z', 'ry', 's']);

/** Read a JSON body defensively (a crashed server may answer HTML). */
async function readPayload(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    return { ok: false, error: text.slice(0, 400) };
  }
}

/** Human-readable, server-authored error message (never "Failed to fetch"). */
function errorOf(response, payload, fallback) {
  const message =
    (payload && typeof payload.error === 'string' && payload.error) ||
    (payload && typeof payload.message === 'string' && payload.message) ||
    fallback ||
    `request failed (HTTP ${response.status})`;
  const error = new Error(message);
  error.status = response.status;
  error.payload = payload || null;
  if (payload && Array.isArray(payload.issues)) error.issues = payload.issues.slice();
  return error;
}

/**
 * Low-level JSON request helper.
 * @param {string} path path below /api/editor (leading slash optional)
 * @param {{method?: string, body?: unknown}} [options]
 * @returns {Promise<any>}
 */
export async function requestEditorApi(path, { method = 'GET', body } = {}) {
  const suffix = String(path || '').startsWith('/') ? path : `/${path}`;
  const init = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${API_BASE}${suffix}`, init);
  } catch (networkError) {
    // fetch() only rejects for network/DNS/CORS-level failures; anything else
    // comes back as a response with a JSON error body.
    const error = new Error(
      `editor API unreachable — is the dev server running with the editor plugin? (${networkError.message})`
    );
    error.cause = networkError;
    throw error;
  }
  const payload = await readPayload(response);
  if (!response.ok || !payload || payload.ok === false) {
    throw errorOf(response, payload);
  }
  return payload;
}

/** Normalise one placement to exactly the five server fields (numbers finite). */
export function normalizePlacement(placement) {
  const source = placement || {};
  const num = (value, fallback) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return {
    model: typeof source.model === 'string' ? source.model : String(source.model || ''),
    x: num(source.x, 0),
    y: num(source.y, 0),
    z: num(source.z, 0),
    ry: num(source.ry, 0),
    s: num(source.s, 1),
  };
}

/** Round for stable diffs / readable JSON (sub-millimetre precision is plenty). */
export function roundPlacement(placement) {
  const normal = normalizePlacement(placement);
  const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;
  return {
    model: normal.model,
    x: round(normal.x, 3),
    y: round(normal.y, 3),
    z: round(normal.z, 3),
    ry: round(normal.ry, 4),
    s: round(normal.s, 3),
  };
}

/** Map editor map list (id / name / subtitle / format), from the server scan. */
export async function fetchMaps() {
  const payload = await requestEditorApi('/maps');
  return Array.isArray(payload.maps) ? payload.maps : [];
}

/** Server health + the maps root currently served (handy in error messages). */
export async function fetchHealth() {
  return requestEditorApi('/health');
}

/**
 * Load a map's placements file.
 * @param {string} mapId
 * @returns {Promise<{mapId:string, file:string, relativeFile:string, version:number, placements:Array<object>}>}
 */
export async function fetchPlacements(mapId) {
  if (!mapId) throw new Error('fetchPlacements(mapId): mapId is required');
  const payload = await requestEditorApi(`/maps/${encodeURIComponent(mapId)}/placements`);
  return {
    mapId: payload.mapId || mapId,
    file: payload.file || '',
    relativeFile: payload.relativeFile || '',
    version: Number.isFinite(payload.version) ? payload.version : 1,
    placements: Array.isArray(payload.placements) ? payload.placements : [],
  };
}

/**
 * Save the map's placements (the only write the v1 editor performs).
 * Extra client-only fields (React `key`s) are stripped here, so the server only
 * ever sees `model,x,y,z,ry,s` — its strict schema rejects anything else.
 * @param {string} mapId
 * @param {Array<object>} placements
 */
export async function savePlacements(mapId, placements) {
  if (!mapId) throw new Error('savePlacements(mapId, placements): mapId is required');
  const body = {
    version: 1,
    placements: (Array.isArray(placements) ? placements : []).map(roundPlacement),
  };
  return requestEditorApi(`/maps/${encodeURIComponent(mapId)}/placements`, { method: 'PUT', body });
}

// ---------------------------------------------------------------------------
// v2: authored-object edits (edits.json override layer)
// ---------------------------------------------------------------------------

const roundNumber = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Normalise one `{target, x?, z?, ry?, s?, removed?}` edit for the strict server
 * schema: only transform fields that were actually provided are sent (hero /
 * tuple categories deliberately reject unsupported fields).
 * @param {{target:string, x?:number, z?:number, ry?:number, s?:number, removed?:boolean}} edit
 * @returns {object}
 */
export function normalizeEdit(edit) {
  const source = edit || {};
  const out = { target: typeof source.target === 'string' ? source.target : '' };
  for (const field of EDIT_TRANSFORM_FIELDS) {
    const value = source[field];
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[field] = field === 'ry' ? roundNumber(value, 4) : roundNumber(value, 3);
    }
  }
  if (source.removed === true) out.removed = true;
  return out;
}

/**
 * Normalise one duplicate (`extra`) for the strict server schema.
 * @param {{target:string, from:number, x?:number, y?:number, z?:number, ry?:number, s?:number}} extra
 */
export function normalizeExtra(extra) {
  const source = extra || {};
  const out = {
    target: typeof source.target === 'string' ? source.target : '',
    from: Number.isInteger(source.from) ? source.from : 0,
  };
  for (const field of EDIT_TRANSFORM_FIELDS) {
    const value = source[field];
    if (typeof value === 'number' && Number.isFinite(value)) {
      out[field] = field === 'ry' ? roundNumber(value, 4) : roundNumber(value, 3);
    }
  }
  return out;
}

/**
 * Load a map's edits.json override layer.
 * @param {string} mapId
 * @returns {Promise<{mapId:string, file:string, relativeFile:string, version:number, edits:Array<object>, extras:Array<object>}>}
 */
export async function fetchEdits(mapId) {
  if (!mapId) throw new Error('fetchEdits(mapId): mapId is required');
  const payload = await requestEditorApi(`/maps/${encodeURIComponent(mapId)}/edits`);
  return {
    mapId: payload.mapId || mapId,
    file: payload.file || '',
    relativeFile: payload.relativeFile || '',
    version: Number.isFinite(payload.version) ? payload.version : 1,
    edits: Array.isArray(payload.edits) ? payload.edits : [],
    extras: Array.isArray(payload.extras) ? payload.extras : [],
  };
}

/**
 * Save the map's edits.json override layer (v2 authored-object changes).
 * @param {string} mapId
 * @param {{edits?:Array<object>, extras?:Array<object>}} payload
 */
export async function saveEdits(mapId, payload) {
  if (!mapId) throw new Error('saveEdits(mapId, payload): mapId is required');
  const body = {
    version: 1,
    edits: (Array.isArray(payload?.edits) ? payload.edits : []).map(normalizeEdit),
    extras: (Array.isArray(payload?.extras) ? payload.extras : []).map(normalizeExtra),
  };
  return requestEditorApi(`/maps/${encodeURIComponent(mapId)}/edits`, { method: 'PUT', body });
}
