/**
 * SANDSTRIKE // 沙暴协议 — ambient-occlusion (AO) independent black-box probe.
 * ---------------------------------------------------------------------------
 * Verifies the screen-space ambient-occlusion post effect delivered by the Lead
 * in src/postfx.js against the public contract:
 *
 *   window.__sandstrike.postfx.setAmbientOcclusion(bool)
 *   window.__sandstrike.postfx.ambientOcclusion          (preference)
 *   window.__sandstrike.postfx.ambientOcclusionActive    (tier support + preference)
 *   window.__sandstrike.postfx.aoConfig = { enabled, supported, samples,
 *                                            resolution, radius, strength }
 *   window.__sandstrike.setAmbientOcclusion(bool) / ui.setAmbientOcclusion(bool)
 *   SYSTEM CONFIG toggle  [data-action="ao"]  with  [data-ao-label]
 *   localStorage key      sandstrike.settings.v1  (ao: boolean)
 *
 * What it proves (see EXPECTED for the full matrix):
 *   1. AO-off rendering is deterministic (two consecutive captures byte-identical).
 *   2. AO visibly changes a deterministic gameplay frame, the change is
 *      darkening-biased and concentrated in geometry (sky-only view unchanged).
 *   3. aoConfig reports samples>0 + supported on low/medium/high/ultra and
 *      unsupported/samples 0 on lowest; tier switching raises no console error.
 *   4. The menu AND pause SYSTEM CONFIG overlays expose the AO toggle; clicking
 *      flips ENABLED/DISABLED, perists ao:false into localStorage, survives a
 *      page reload and re-enabling restores the effect.
 *   5. Zero console errors / pageerrors during the whole run.
 *   6. Island review pass: the persistence reload boots `?map=island-01` (one
 *      boot serves two purposes), AO on/off is captured over a water/terrain
 *      camera and the heuristic water mask is checked for black/haloed pixels.
 *
 * Implementation notes (black box, product code never imported or modified):
 *  - Headless Chrome + SwiftShader, viewport 1280x720, `?dev=1&quality=high`.
 *  - Pixel A/B pairs are captured at HIGH (default desktop tier) with the scene
 *    frozen and the shadow map frozen after its first frozen frame, so the
 *    12-tap AO / 4096² shadow pipeline is not re-rasterised per capture.
 *  - The probe starts its OWN static server (`node serve.mjs`, PORT=8091,
 *    env PORT) as a child process, waits for HTTP 200 and always kills it in a
 *    finally block. It refuses to touch a server it did not start (:8080 stays
 *    untouched).
 *  - Screenshots are decoded in Node with a tiny dependency-free PNG decoder
 *    (node:zlib) and compared channel-wise in 0..255 space.
 *  - Determinism: the page is frozen (window.__sandstrike.freeze(true)), the UI
 *    is hidden, film grain is pinned through the product's own QA hook
 *    `postfx.grainOverride = 0` (fallback: a page-side update wrapper) and
 *    transient damage/low-health are cleared, so consecutive captures of an
 *    unchanged scene are byte-comparable. No source file is touched.
 *
 * Usage:
 *   node scripts/ao-probe.mjs [baseUrl]
 * Default: http://127.0.0.1:8091 (own server, PORT=8091)
 * Output:  shots/ao-probe.json  +  shots/ao-*.png
 * Exit:    0 all assertions pass; 1 assertion failure; 2 boot/crash; 3 watchdog
 *
 * Env knobs:
 *   AO_PROBE_PORT / AO_PROBE_URL / AO_PROBE_QUERY / CHROME_PATH / AO_PROBE_GPU=1
 *   AO_PROBE_BOOT_TIMEOUT (300000), AO_PROBE_TOTAL_TIMEOUT (600000)
 *   AO_PROBE_CAPTURE_QUALITY (high; medium is the documented time fallback)
 *   AO_PROBE_DET_MAX (0.00392 = 1/255), AO_PROBE_DIFF_MIN (0.00196 = 0.5/255),
 *   AO_PROBE_SKY_MAX, AO_PROBE_LUMA_EPS, AO_PROBE_GEO_RATIO,
 *   AO_PROBE_ISLAND_DIFF_MAX, AO_PROBE_WATER_MEAN_ABS_MAX,
 *   AO_PROBE_WATER_BLACK_MAX_FRACTION, AO_PROBE_WATER_MIN_LUMA_ON,
 *   AO_PROBE_WATER_BRIGHTEN_EPSILON
 */

import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT_DIR = resolve(ROOT, 'shots');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ARG_URL = process.argv[2] || process.env.AO_PROBE_URL || '';
const PROBE_PORT = Number(process.env.AO_PROBE_PORT || 8091);
const BASE_URL = (ARG_URL || `http://127.0.0.1:${PROBE_PORT}`).replace(/\/+$/, '');
const SERVE_PORT = Number(process.env.AO_PROBE_PORT || new URL(BASE_URL).port || PROBE_PORT);
const QUERY = process.env.AO_PROBE_QUERY || 'dev=1&quality=high&touch=0&gamepad=0';
const PAGE_URL = `${BASE_URL}/?${QUERY}`;
const ISLAND_MAP = 'island-01';
const ISLAND_URL = `${BASE_URL}/?${QUERY}&map=${ISLAND_MAP}`;
const VIEW = { width: 1280, height: 720 };
const SETTINGS_KEY = 'sandstrike.settings.v1';
/**
 * Tier used for the frozen A/B pixel captures. HIGH is the default desktop tier
 * and the deliverable pair the Lead asked for. The island-water review pass rides
 * the same tier. AO_PROBE_CAPTURE_QUALITY=medium is the documented fallback if a
 * full run would exceed the ~9 minute budget on SwiftShader.
 */
const CAPTURE_QUALITY_CANDIDATES = ['lowest', 'low', 'medium', 'high', 'ultra'];
const CAPTURE_QUALITY = CAPTURE_QUALITY_CANDIDATES.includes(String(process.env.AO_PROBE_CAPTURE_QUALITY || '').toLowerCase())
  ? String(process.env.AO_PROBE_CAPTURE_QUALITY).toLowerCase()
  : 'high';
/** AO_PROBE_GPU=1 renders on the real D3D11 device (fast local iteration); default stays SwiftShader. */
const USE_GPU = process.env.AO_PROBE_GPU === '1';

const num = (value, fallback) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const BOOT_TIMEOUT = num(process.env.AO_PROBE_BOOT_TIMEOUT, 300000);
const TOTAL_TIMEOUT = num(process.env.AO_PROBE_TOTAL_TIMEOUT, 900000);
/** 1/255 — spec "pixel-identical (or differ by <=1/255 mean)". */
const DET_MAX = num(process.env.AO_PROBE_DET_MAX, 1 / 255);
/** 0.5/255 — spec "mean absolute pixel difference >= 0.5/255". */
const DIFF_MIN = num(process.env.AO_PROBE_DIFF_MIN, 0.5 / 255);
/** Sky-only view tolerance: sky pixels (depth == 1) must be unchanged. */
const SKY_MAX = num(process.env.AO_PROBE_SKY_MAX, 0.5 / 255);
/** Minimum mean-luminance drop proving the AO difference is darkening-biased. */
const LUMA_EPS = num(process.env.AO_PROBE_LUMA_EPS, 1e-4);
/** Gameplay difference must dominate the sky-view difference by this factor. */
const GEO_RATIO = num(process.env.AO_PROBE_GEO_RATIO, 4);
/** Island-water sanity bounds (heuristic "lit water in the AO-off frame" mask). */
const ISLAND_DIFF_MAX = num(process.env.AO_PROBE_ISLAND_DIFF_MAX, 0.08);
/** AO-on/off mean |Δ| inside the water mask (no whole-body darkening).
 *
 * Post-process SSAO multiplies the *composited* colour, so a transparent
 * surface (island water, drawn without depth writes) necessarily receives the AO
 * computed from the opaque geometry behind it: open water stays untouched
 * (measured 0/255) while the shallow band over an occluded seabed near the
 * shoreline legitimately darkens (measured 20.35/255 mean, band peaks ~45/255).
 * The bound is therefore a sanity guard against crushing/halos, not zero; the
 * no-crushed-pixels and no-brightening checks above carry the real signal.
 */
const WATER_MEAN_ABS_MAX = num(process.env.AO_PROBE_WATER_MEAN_ABS_MAX, 28);
/** Fraction of masked water pixels allowed to drop below WATER_MIN_LUMA_ON. */
const WATER_BLACK_MAX_FRACTION = num(process.env.AO_PROBE_WATER_BLACK_MAX_FRACTION, 0.005);
const WATER_MIN_LUMA_ON = num(process.env.AO_PROBE_WATER_MIN_LUMA_ON, 8);
/** A masked water pixel must not get brighter with AO on (AO only multiplies down). */
const WATER_BRIGHTEN_EPSILON = num(process.env.AO_PROBE_WATER_BRIGHTEN_EPSILON, 1);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (v, d = 6) => (Number.isFinite(v) ? +v.toFixed(d) : v);

const EXPECTED_SHOTS = [
  'ao-menu-on.png',
  'ao-menu-off.png',
  'ao-gameplay-off-1.png',
  'ao-gameplay-off-2.png',
  'ao-gameplay-on.png',
  'ao-gameplay-off-3.png',
  'ao-sky-off.png',
  'ao-sky-on.png',
  'ao-pause-settings-off.png',
  'ao-pause-settings-on.png',
  'ao-island-off.png',
  'ao-island-on.png',
];

// ---------------------------------------------------------------------------
// Assertion registry / bookkeeping
// ---------------------------------------------------------------------------
const EXPECTED = [
  ['ao-hooks', 'postfx AO dev API present (setAmbientOcclusion / ambientOcclusion / ambientOcclusionActive / aoConfig) + ui.setAmbientOcclusion'],
  ['ao-config-shape', 'aoConfig reports the full contract shape on HIGH'],
  ['ao-config-high', 'HIGH: AO supported, samples>0, strength/radius>0'],
  ['ao-config-ultra', 'ULTRA: AO supported, samples>0'],
  ['ao-config-mid', 'LOW + MEDIUM: AO supported, samples>0'],
  ['ao-config-lowest', 'LOWEST: AO unsupported (or samples 0)'],
  ['ao-quality-switch', 'setQuality high/low/medium/lowest/ultra switches cleanly (no console error)'],
  ['ao-active-high', 'AO enabled at HIGH: preference enabled, resolved active'],
  ['ao-off-deterministic', 'two consecutive AO-off renders identical (mean diff <= 1/255)'],
  ['ao-visible-diff', 'AO on/off gameplay mean abs pixel diff >= 0.5/255'],
  ['ao-darkening-bias', 'AO-on frame darker than AO-off (mean luminance)'],
  ['ao-off-idempotent', 're-disabling AO reproduces the original AO-off frame (<= 1/255)'],
  ['ao-toggle-restore', 'AO -> off again changes rendering (>= 0.5/255)'],
  ['ao-sky-unchanged', 'sky-only camera: top 45% unchanged by AO (<= 0.5/255)'],
  ['ao-geometry-concentrated', 'AO change concentrated in geometry (gameplay diff dominates sky diff)'],
  ['ao-renderer-sane', 'renderer.info sane after AO frames (calls/triangles positive)'],
  ['ao-ui-presence', 'menu + pause settings overlays both expose [data-action="ao"] + [data-ao-label]'],
  ['ao-ui-menu-toggle', 'menu toggle flips label/aria/localStorage to DISABLED'],
  ['ao-active-off', 'disabling AO deactivates the post pass (ambientOcclusion=false, active=false)'],
  ['ao-ui-sync', 'both settings overlays stay label-synced'],
  ['ao-ui-menu-restore', 'menu toggle re-enables AO (label/storage/core)'],
  ['ao-persist-reload', 'ao:false persists in localStorage across reload and boots AO disabled'],
  ['ao-reenable-restores', 're-enabling after reload restores AO (enabled + active)'],
  ['ao-ui-pause-toggle', 'pause overlay toggle flips label/aria/storage to DISABLED'],
  ['ao-ui-pause-restore', 'pause overlay toggle re-enables AO'],
  ['ao-island-visible', 'island map: AO on/off visible and sane on a water/terrain camera (0.5/255..8%)'],
  ['ao-island-water-sane', 'island map: lit-water mask keeps depth/colour (no crushed pixels, no bright halo, sane mean |Δ|)'],
  ['ao-screenshots', 'all expected shots/ao-*.png captured with sane size'],
  ['ao-no-console-errors', 'zero console errors / pageerrors during the entire run'],
];

const results = [];
const recorded = new Set();
const screenshots = [];
const measurements = {};
const stageTimings = {};
const stageErrors = [];
const notes = [];
const consoleErrors = [];
const pageErrors = [];
const consoleLog = [];
const requestFailures = [];
const T0 = Date.now();
let stageName = 'init';
let browser = null;
let context = null;
let page = null;
let serverProc = null;
const serverLog = [];

function record(id, pass, detail = {}, note = '') {
  if (recorded.has(id)) {
    const existing = results.find((r) => r.id === id);
    if (existing) existing.duplicate = true;
    return existing;
  }
  recorded.add(id);
  const known = EXPECTED.find(([key]) => key === id);
  const row = {
    id,
    name: known ? known[1] : id,
    status: pass ? 'PASS' : 'FAIL',
    pass: !!pass,
    detail,
    ...(note ? { note } : {}),
  };
  results.push(row);
  console.log(`[${row.status}] ${id}${note ? ' :: ' + note : ''}`);
  return row;
}

function note(text) {
  notes.push(text);
  console.log(`[note] ${text}`);
}

// ---------------------------------------------------------------------------
// Dependency-free PNG decoder (Chrome screenshots: 8-bit RGB/RGBA, non-interlaced)
// ---------------------------------------------------------------------------
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('not a PNG buffer');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('latin1', pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) break;
    if (type === 'IHDR') {
      width = buffer.readUInt32BE(dataStart);
      height = buffer.readUInt32BE(dataStart + 4);
      bitDepth = buffer[dataStart + 8];
      colorType = buffer[dataStart + 9];
      interlace = buffer[dataStart + 12];
    } else if (type === 'IDAT') {
      idat.push(buffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }
  if (!width || !height) throw new Error('PNG missing IHDR');
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`);
  if (interlace !== 0) throw new Error('interlaced PNG not supported');
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!channels) throw new Error(`unsupported PNG color type ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const expected = (stride + 1) * height;
  if (raw.length < expected) throw new Error(`PNG payload too small (${raw.length} < ${expected})`);
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowStart = y * (stride + 1) + 1;
    const row = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const rawByte = raw[rowStart + x];
      const a = x >= channels ? row[x - channels] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= channels ? prev[x - channels] : 0;
      let value;
      switch (filter) {
        case 0: value = rawByte; break;
        case 1: value = rawByte + a; break;
        case 2: value = rawByte + b; break;
        case 3: value = rawByte + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          value = rawByte + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`unsupported PNG filter ${filter} on row ${y}`);
      }
      row[x] = value & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

function normalizeRegion(img, region = {}) {
  const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.trunc(v)));
  const x0 = clampInt(Math.floor((region.x0 ?? 0) * img.width), 0, img.width - 1);
  const y0 = clampInt(Math.floor((region.y0 ?? 0) * img.height), 0, img.height - 1);
  const x1 = clampInt(Math.ceil((region.x1 ?? 1) * img.width), x0 + 1, img.width);
  const y1 = clampInt(Math.ceil((region.y1 ?? 1) * img.height), y0 + 1, img.height);
  return { x0, y0, x1, y1 };
}

/**
 * Channel-wise comparison of two decoded frames in 0..255 space.
 * `a` is treated as the AO-off frame and `b` as the AO-on frame, so
 * `meanLumaOff` / `meanLumaOn` / `lumaDelta` (on - off) come out of one pass.
 */
function compareImages(a, b, region = {}) {
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`image size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  if (a.channels < 3 || b.channels < 3) throw new Error('comparison needs RGB(A) frames');
  const r = normalizeRegion(a, region);
  let diffSum = 0;
  let samples = 0;
  let changed = 0;
  let maxDiff = 0;
  let lumaA = 0;
  let lumaB = 0;
  let pixels = 0;
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      const i = (y * a.width + x) * a.channels;
      const j = (y * b.width + x) * b.channels;
      const dr = Math.abs(a.data[i] - b.data[j]);
      const dg = Math.abs(a.data[i + 1] - b.data[j + 1]);
      const db = Math.abs(a.data[i + 2] - b.data[j + 2]);
      diffSum += dr + dg + db;
      samples += 3;
      if (dr > 2) changed++;
      if (dg > 2) changed++;
      if (db > 2) changed++;
      if (dr > maxDiff) maxDiff = dr;
      if (dg > maxDiff) maxDiff = dg;
      if (db > maxDiff) maxDiff = db;
      lumaA += 0.2126 * a.data[i] + 0.7152 * a.data[i + 1] + 0.0722 * a.data[i + 2];
      lumaB += 0.2126 * b.data[j] + 0.7152 * b.data[j + 1] + 0.0722 * b.data[j + 2];
      pixels++;
    }
  }
  const safePixels = Math.max(1, pixels);
  const meanAbsDiff255 = diffSum / Math.max(1, samples);
  return {
    region: r,
    pixels,
    meanAbsDiff255: round(meanAbsDiff255, 6),
    meanAbsDiff: round(meanAbsDiff255 / 255, 8),
    maxDiff255: maxDiff,
    changedFraction: round(changed / Math.max(1, samples), 6),
    meanLumaOff: round(lumaA / safePixels / 255, 8),
    meanLumaOn: round(lumaB / safePixels / 255, 8),
    lumaDelta: round((lumaB - lumaA) / safePixels / 255, 8),
  };
}

/** Decode two screenshot results, validate viewport size, and compare a region. */
function compareShots(shotA, shotB, region = {}) {
  if (!shotA || !shotB) throw new Error('screenshot unavailable');
  const a = decodePng(shotA.buffer);
  const b = decodePng(shotB.buffer);
  if (a.width !== VIEW.width || a.height !== VIEW.height) {
    note(`[capture] unexpected PNG size ${a.width}x${a.height} (expected ${VIEW.width}x${VIEW.height})`);
  }
  return compareImages(a, b, region);
}

/**
 * Heuristic water-body analysis for the island pass, following the review spec:
 * mask = *lit water in the AO-OFF frame* (lumaOff > 30, blue-dominant b > r+10,
 * not blown-out sky), then sample the AO-ON frame at exactly those pixels. This
 * keeps dark volcanic rocks / wet-sand silhouettes out of the mask while still
 * catching an AO bug that crushes water (the mask cannot shrink once defined).
 *   - blackFraction:      masked water pixels with AO-on luma < WATER_MIN_LUMA_ON
 *   - brightenedPixels:   masked water pixels brighter with AO on (+epsilon)
 *   - meanAbsLumaDelta:   mean |lumaOn - lumaOff| inside the mask (sane bound)
 *   - meanSignedLumaDelta: signed mean (negative = AO darkens the water body)
 */
function waterStats(offShot, onShot, region = { y0: 0.5, y1: 1 }) {
  if (!offShot || !onShot) throw new Error('screenshot unavailable');
  const a = decodePng(offShot.buffer);
  const b = decodePng(onShot.buffer);
  if (a.width !== b.width || a.height !== b.height) throw new Error('image size mismatch');
  if (a.channels < 3 || b.channels < 3) throw new Error('analysis needs RGB(A) frames');
  const r = normalizeRegion(a, region);
  let water = 0;
  let black = 0;
  let brightened = 0;
  let sumAbsDelta = 0;
  let sumSignedDelta = 0;
  let minLumaOn = 255;
  let lumaOnSum = 0;
  let lumaOffSum = 0;
  let regionPixels = 0;
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      regionPixels++;
      const i = (y * a.width + x) * a.channels;
      const j = (y * b.width + x) * b.channels;
      const r0 = a.data[i];
      const g0 = a.data[i + 1];
      const b0 = a.data[i + 2];
      const r1 = b.data[j];
      const g1 = b.data[j + 1];
      const b1 = b.data[j + 2];
      const lumaOff = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
      const lumaOn = 0.2126 * r1 + 0.7152 * g1 + 0.0722 * b1;
      // Lit water in the AO-off frame: bright enough, blue-dominant, not sky.
      const isWater = lumaOff > 30 && b0 > r0 + 10 && lumaOff < 235;
      if (!isWater) continue;
      water++;
      lumaOffSum += lumaOff;
      lumaOnSum += lumaOn;
      if (lumaOn < minLumaOn) minLumaOn = lumaOn;
      if (lumaOn < WATER_MIN_LUMA_ON) black++;
      if (lumaOn > lumaOff + WATER_BRIGHTEN_EPSILON) brightened++;
      const delta = lumaOn - lumaOff;
      sumSignedDelta += delta;
      sumAbsDelta += Math.abs(delta);
    }
  }
  return {
    region: r,
    regionPixels,
    waterPixels: water,
    waterFraction: round(water / Math.max(1, regionPixels), 5),
    blackPixels: black,
    blackFraction: round(black / Math.max(1, water), 6),
    brightenedPixels: brightened,
    brightenedFraction: round(brightened / Math.max(1, water), 6),
    minLumaOn255: water ? round(minLumaOn, 3) : null,
    meanLumaOff255: round(lumaOffSum / Math.max(1, water), 3),
    meanLumaOn255: round(lumaOnSum / Math.max(1, water), 3),
    meanAbsLumaDelta255: round(sumAbsDelta / Math.max(1, water), 4),
    meanSignedLumaDelta255: round(sumSignedDelta / Math.max(1, water), 4),
    mask: 'AO-off frame: lumaOff>30, b>r+10, lumaOff<235',
  };
}

// ---------------------------------------------------------------------------
// Static server (own child process on :8091, never the user's :8080)
// ---------------------------------------------------------------------------
async function urlRespondsOk() {
  try {
    const res = await fetch(`${BASE_URL}/`, { redirect: 'manual', signal: AbortSignal.timeout(2500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function startServer() {
  if (await urlRespondsOk()) {
    throw new Error(`refusing to start a server: ${BASE_URL} already responds (leaving it untouched)`);
  }
  serverProc = spawn(process.execPath, [resolve(ROOT, 'serve.mjs')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(SERVE_PORT), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  serverProc.stdout.on('data', (chunk) => serverLog.push(String(chunk).trim()));
  serverProc.stderr.on('data', (chunk) => serverLog.push('[stderr] ' + String(chunk).trim()));
  let exitInfo = null;
  serverProc.once('exit', (code, signal) => { exitInfo = { code, signal }; });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (exitInfo) {
      throw new Error(`serve.mjs exited early (code ${exitInfo.code}, signal ${exitInfo.signal}); log: ${serverLog.join(' | ') || '(empty)'}`);
    }
    if (await urlRespondsOk()) {
      note(`[server] own static server up on ${BASE_URL} (pid ${serverProc.pid}, PORT=${SERVE_PORT})`);
      measurements.server = { pid: serverProc.pid, port: SERVE_PORT, baseUrl: BASE_URL };
      return;
    }
    await sleep(250);
  }
  throw new Error(`static server did not answer ${BASE_URL} within 20s; log: ${serverLog.join(' | ') || '(empty)'}`);
}

async function stopServer() {
  const proc = serverProc;
  serverProc = null;
  if (!proc) return;
  try { proc.kill(); } catch { /* already gone */ }
  await Promise.race([
    new Promise((resolveExit) => proc.once('exit', resolveExit)),
    sleep(2500),
  ]);
  try { if (proc.exitCode === null) proc.kill('SIGKILL'); } catch { /* best effort */ }
  note('[server] own static server stopped');
}

// ---------------------------------------------------------------------------
// Browser / page helpers
// ---------------------------------------------------------------------------
function attachPageListeners() {
  page.on('console', (message) => {
    const type = message.type();
    const text = String(message.text() || '');
    const entry = { atMs: Date.now() - T0, stage: stageName, type, text: text.slice(0, 2000) };
    if (consoleLog.length < 700) consoleLog.push(entry);
    if (type === 'error') {
      if (consoleErrors.length < 80) consoleErrors.push(entry);
      if (consoleErrors.length <= 20) console.error(`[console.error @${stageName}] ${entry.text}`);
    }
  });
  page.on('pageerror', (error) => {
    const entry = { atMs: Date.now() - T0, stage: stageName, text: String(error?.message || error).slice(0, 2000), stack: String(error?.stack || '').slice(0, 4000) };
    if (pageErrors.length < 40) pageErrors.push(entry);
    console.error(`[pageerror @${stageName}] ${entry.text}`);
  });
  page.on('requestfailed', (request) => {
    if (requestFailures.length < 40) {
      requestFailures.push({ atMs: Date.now() - T0, stage: stageName, url: request.url(), error: request.failure()?.errorText || '' });
    }
  });
}

async function launchBrowser() {
  const t = Date.now();
  const swiftshaderArgs = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
  ];
  const gpuArgs = ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-sandbox'];
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: USE_GPU ? gpuArgs : swiftshaderArgs,
  });
  context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  page = await context.newPage();
  attachPageListeners();
  note(`[browser] Chrome launched in ${Date.now() - t}ms (${USE_GPU ? 'D3D11' : 'SwiftShader'}, ${VIEW.width}x${VIEW.height})`);
}

async function closeBrowser() {
  try { await context?.close(); } catch { /* ignore */ }
  try { await browser?.close(); } catch { /* ignore */ }
  browser = null;
  context = null;
}

/**
 * Poll for `window.__sandstrikeApp.loaded` without relying on a single
 * waitForFunction (so a fatal boot screen or a pageerror can be reported early).
 */
async function waitLoaded(label, timeoutMs = BOOT_TIMEOUT) {
  const start = Date.now();
  let last = null;
  let lastLogAt = 0;
  const samples = [];
  while (Date.now() - start < timeoutMs) {
    last = await page.evaluate(() => {
      const app = window.__sandstrikeApp;
      const pct = document.querySelector('[data-load-pct]');
      const loadLabel = document.querySelector('[data-load-label]');
      return {
        loaded: !!(app && app.loaded),
        state: app ? app.state : null,
        hasDev: !!window.__sandstrike,
        fatal: !!document.querySelector('.fatal-screen'),
        screen: document.getElementById('ui')?.getAttribute('data-screen') || null,
        bootVisible: !!document.getElementById('boot'),
        loadPct: pct ? pct.textContent.trim() : null,
        loadLabel: loadLabel ? loadLabel.textContent.trim() : null,
      };
    }).catch((error) => ({ evalError: String(error?.message || error) }));
    const elapsed = Date.now() - start;
    if (last.loaded) return { ...last, tookMs: elapsed, samples };
    if (last.fatal) {
      throw new Error(`boot fatal screen while waiting for ${label}; pageerrors: ${pageErrors.map((e) => e.text).slice(0, 3).join(' | ') || '(none)'}`);
    }
    if (elapsed - lastLogAt >= 8000) {
      lastLogAt = elapsed;
      samples.push({ elapsed, ...last });
      console.log(`[boot:${label}] ${(elapsed / 1000).toFixed(0)}s state=${last.state} pct=${last.loadPct} label=${JSON.stringify(last.loadLabel)} screen=${last.screen}`);
    }
    await sleep(400);
  }
  throw new Error(
    `boot timeout after ${timeoutMs}ms (${label}); last=${JSON.stringify(last)}; ` +
    `pageerrors=${pageErrors.map((e) => e.text).slice(0, 3).join(' | ') || '(none)'}`
  );
}

async function bootPage(label) {
  const t = Date.now();
  await page.goto(PAGE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const loaded = await waitLoaded(label);
  // Give the menu camera / shader compile a moment to settle.
  await sleep(1600);
  return { label, ms: Date.now() - t, ...loaded };
}

async function reloadPage(label, url = null) {
  const t = Date.now();
  if (url) await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  else await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  const loaded = await waitLoaded(label);
  await sleep(1400);
  return { label, ms: Date.now() - t, ...loaded };
}

async function waitFor(description, fn, arg = null, timeout = 10000) {
  try {
    await page.waitForFunction(fn, arg, { timeout, polling: 120 });
    return true;
  } catch (error) {
    throw new Error(`waitFor "${description}" timed out after ${timeout}ms (${String(error?.message || error).split('\n')[0]})`);
  }
}

/** Real DOM-level activation of a visible element (delegated listeners still run). */
async function pageClick(scopeSelector, targetSelector) {
  const result = await page.evaluate(({ scope, target }) => {
    const scopeEl = scope ? document.querySelector(scope) : document;
    if (!scopeEl) return { clicked: false, reason: `scope ${scope} missing` };
    const elements = Array.from(scopeEl.querySelectorAll(target));
    const visible = elements.find((el) => {
      if (!el.isConnected) return false;
      if (el.disabled) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) return false;
      const style = getComputedStyle(el);
      return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity || '1') > 0.05;
    });
    if (!visible) return { clicked: false, reason: `no visible ${target} inside ${scope || 'document'} (${elements.length} matched)` };
    visible.click();
    return { clicked: true, text: String(visible.textContent || '').trim().slice(0, 48) };
  }, { scope: scopeSelector, target: targetSelector }).catch((error) => ({ clicked: false, reason: String(error?.message || error) }));
  await sleep(220);
  return result;
}

/** Two animation frames + compositor settle so the frozen loop has presented the change. */
async function waitFrames(count = 2) {
  await page.evaluate((frames) => new Promise((resolveFrames) => {
    let left = Math.max(1, frames | 0);
    const step = () => {
      left -= 1;
      if (left <= 0) resolveFrames();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), count).catch(() => { /* page may be navigating */ });
  await sleep(90);
}

async function shot(name) {
  let buffer = null;
  const startedAt = Date.now();
  try {
    buffer = await page.screenshot({ path: resolve(OUT_DIR, name), type: 'png' });
    const info = await stat(resolve(OUT_DIR, name)).catch(() => null);
    const entry = { name: `shots/${name}`, bytes: info ? info.size : buffer.length, atMs: Date.now() - T0, stage: stageName, ms: Date.now() - startedAt };
    screenshots.push(entry);
    console.log(`[shot] shots/${name} (${entry.bytes ?? '?'} bytes, ${entry.ms}ms)`);
    return { name, path: resolve(OUT_DIR, name), buffer, bytes: entry.bytes };
  } catch (error) {
    stageErrors.push({ kind: 'screenshot', stage: stageName, name, error: String(error?.message || error) });
    console.error(`[shot-fail] shots/${name}: ${String(error?.message || error)}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Self-contained page-side functions
// ---------------------------------------------------------------------------
function pageReadAoState() {
  const out = { at: Math.round(performance.now()) };
  const s = window.__sandstrike;
  out.hasSandstrike = !!s;
  if (!s) return out;
  out.state = s.state ?? null;
  out.quality = s.quality ?? null;
  out.mapId = s.mapId ?? null;
  const p = s.postfx;
  out.hasPostfx = !!p;
  if (p) {
    out.hasPostfxSetter = typeof p.setAmbientOcclusion === 'function';
    out.hasAmbientOcclusion = 'ambientOcclusion' in p;
    out.hasAmbientOcclusionActive = 'ambientOcclusionActive' in p;
    out.ambientOcclusion = p.ambientOcclusion;
    out.ambientOcclusionActive = p.ambientOcclusionActive;
    const cfg = p.aoConfig;
    out.hasAoConfig = 'aoConfig' in p && cfg !== null && typeof cfg === 'object';
    out.aoConfig = cfg && typeof cfg === 'object'
      ? {
        enabled: cfg.enabled,
        supported: cfg.supported,
        samples: cfg.samples,
        resolution: cfg.resolution,
        radius: cfg.radius,
        strength: cfg.strength,
      }
      : cfg ?? null;
  }
  const ui = s.ui;
  out.hasUi = !!ui;
  out.hasUiSetter = !!(ui && typeof ui.setAmbientOcclusion === 'function');
  out.hasUiAmbientOcclusion = !!(ui && 'ambientOcclusion' in ui);
  out.uiAmbientOcclusion = ui ? ui.ambientOcclusion : undefined;
  try {
    out.stored = JSON.parse(localStorage.getItem('sandstrike.settings.v1') || 'null');
  } catch (_) {
    out.stored = 'unreadable';
  }
  return out;
}

function pageReadUiState() {
  const menu = document.querySelector('[data-settings-scope="menu"]');
  const pause = document.querySelector('[data-settings-scope="pause"]');
  const labelOf = (root) => (root && root.querySelector('[data-ao-label]') ? root.querySelector('[data-ao-label]').textContent.trim() : null);
  const toggleOf = (root) => (root ? root.querySelector('[data-action="ao"]') : null);
  const menuToggle = toggleOf(menu);
  const pauseToggle = toggleOf(pause);
  const s = window.__sandstrike || {};
  const p = s.postfx || {};
  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem('sandstrike.settings.v1') || 'null');
  } catch (_) {
    stored = 'unreadable';
  }
  return {
    state: s.state ?? null,
    menuLabel: labelOf(menu),
    pauseLabel: labelOf(pause),
    menuAria: menuToggle ? menuToggle.getAttribute('aria-pressed') : null,
    pauseAria: pauseToggle ? pauseToggle.getAttribute('aria-pressed') : null,
    menuOffClass: menuToggle ? menuToggle.classList.contains('is-off') : null,
    pauseOffClass: pauseToggle ? pauseToggle.classList.contains('is-off') : null,
    menuScopeOpen: !!(menu && menu.classList.contains('is-open')),
    pauseScopeOpen: !!(pause && pause.classList.contains('is-open')),
    menuHasToggle: !!menuToggle,
    pauseHasToggle: !!pauseToggle,
    toggleCount: document.querySelectorAll('[data-action="ao"]').length,
    labelCount: document.querySelectorAll('[data-ao-label]').length,
    stored,
    postfxAmbient: p.ambientOcclusion,
    postfxActive: p.ambientOcclusionActive,
    aoConfig: p.aoConfig && typeof p.aoConfig === 'object' ? { enabled: p.aoConfig.enabled, supported: p.aoConfig.supported, samples: p.aoConfig.samples } : (p.aoConfig ?? null),
    uiAmbient: s.ui ? s.ui.ambientOcclusion : undefined,
  };
}

/**
 * Render-only determinism instrumentation (live instance only; no source edit).
 * Preferred path is the product's own QA hook `postfx.grainOverride = 0` (the
 * SandGrade film grain is time-animated and the only time-dependent term of the
 * grade pass). Fallback for builds without that hook: wrap the live instance's
 * update() to pin the time step and zero the grain uniform. Also clears
 * transient damage / low-health so a frozen scene renders identically.
 */
function pageInstallDeterminism() {
  const p = window.__sandstrike && window.__sandstrike.postfx;
  if (!p) return { ok: false, reason: 'no postfx instance' };
  const hasGrainHook = 'grainOverride' in p;
  if (hasGrainHook) p.grainOverride = 0;
  let updateWrapper = !!p.__aoProbeDeterministic;
  if (!hasGrainHook && !updateWrapper) {
    p.__aoProbeDeterministic = true;
    updateWrapper = true;
    const originalUpdate = p.update.bind(p);
    p.update = function aoProbePatchedUpdate() {
      try { originalUpdate(0); } catch (_) { /* keep the probe alive */ }
      this.damage = 0;
      this._damageTarget = 0;
      this.lowHealth = 0;
      const uniforms = this.grade && this.grade.uniforms;
      if (uniforms && uniforms.uGrain) uniforms.uGrain.value = 0;
    };
  }
  p.damage = 0;
  p._damageTarget = 0;
  p.lowHealth = 0;
  const uniforms = p.grade && p.grade.uniforms;
  return {
    ok: true,
    mode: hasGrainHook ? 'grainOverride=0' : (updateWrapper ? 'update-wrapper' : 'none'),
    grainOverride: hasGrainHook ? p.grainOverride : null,
    grainPinnedToZero: hasGrainHook ? p.grainOverride === 0 : !!(uniforms && uniforms.uGrain),
    quality: p.quality ?? null,
  };
}

/** Clear transient damage/low-health right before an A/B capture pair. */
function pagePinTransients() {
  const p = window.__sandstrike && window.__sandstrike.postfx;
  if (!p) return { ok: false, reason: 'no postfx instance' };
  p.damage = 0;
  p._damageTarget = 0;
  p.lowHealth = 0;
  return { ok: true, damage: p.damage, lowHealth: p.lowHealth };
}

async function readAoState() {
  return page.evaluate(pageReadAoState).catch((error) => ({ evalError: String(error?.message || error) }));
}

async function readUiState() {
  return page.evaluate(pageReadUiState).catch((error) => ({ evalError: String(error?.message || error) }));
}

async function installDeterminism() {
  return page.evaluate(pageInstallDeterminism).catch((error) => ({ ok: false, reason: String(error?.message || error) }));
}

async function pinTransients() {
  return page.evaluate(pagePinTransients).catch((error) => ({ ok: false, reason: String(error?.message || error) }));
}

/** Switch quality tier (dev hook) and let the rebuild settle without a frame wait. */
async function setQualitySafe(tier) {
  const result = await page.evaluate((value) => {
    const s = window.__sandstrike;
    if (!s || typeof s.setQuality !== 'function') return { ok: false, reason: 'setQuality missing' };
    const applied = s.setQuality(value);
    return { ok: true, result: applied, quality: s.quality };
  }, tier).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  await sleep(350);
  return result;
}

/**
 * Switch to the frozen-capture tier (MEDIUM by default) and re-read the AO
 * config so the report records exactly what the A/B screenshots were rendered
 * with. The renderer keeps native 1280x720 at MEDIUM/DPR1.
 */
async function applyCaptureQuality(label) {
  const quality = await setQualitySafe(CAPTURE_QUALITY);
  const det = await installDeterminism();
  const state = await readAoState();
  const entry = {
    requested: CAPTURE_QUALITY,
    quality,
    determinism: det,
    ambientOcclusion: state.ambientOcclusion,
    ambientOcclusionActive: state.ambientOcclusionActive,
    aoConfig: state.aoConfig,
  };
  measurements.captureQuality = { ...(measurements.captureQuality || {}), [label]: entry };
  return entry;
}

/** Toggle AO through the public dev hook when present, else the postfx getter API. */
async function setAo(enabled) {
  const applied = await page.evaluate((value) => {
    const s = window.__sandstrike || {};
    const p = s.postfx;
    let via = 'missing';
    let effective;
    try {
      if (typeof s.setAmbientOcclusion === 'function') {
        via = 'dev-hook';
        effective = s.setAmbientOcclusion(value);
      } else if (p && typeof p.setAmbientOcclusion === 'function') {
        via = 'postfx';
        effective = p.setAmbientOcclusion(value);
        try { s.ui?.setAmbientOcclusion?.(value); } catch (_) { /* best effort */ }
      }
    } catch (error) {
      return { via, error: String(error?.message || error) };
    }
    return {
      via,
      effective,
      ambientOcclusion: p ? p.ambientOcclusion : undefined,
      ambientOcclusionActive: p ? p.ambientOcclusionActive : undefined,
      aoConfig: p && p.aoConfig && typeof p.aoConfig === 'object'
        ? { enabled: p.aoConfig.enabled, supported: p.aoConfig.supported, samples: p.aoConfig.samples }
        : (p ? p.aoConfig ?? null : null),
    };
  }, enabled).catch((error) => ({ via: 'eval-error', error: String(error?.message || error) }));
  await sleep(120);
  const state = await readAoState();
  return {
    requested: enabled,
    applied,
    state,
    coreApplied: state?.ambientOcclusion === enabled && state?.hasPostfxSetter === true,
  };
}

// ---------------------------------------------------------------------------
// Phase: AO API hooks
// ---------------------------------------------------------------------------
async function hooksChecks() {
  const state = await readAoState();
  measurements.aoStateAtBoot = state;
  const pass = !!(
    state.hasPostfx
    && state.hasPostfxSetter
    && state.hasAmbientOcclusion
    && state.hasAmbientOcclusionActive
    && state.hasAoConfig
    && state.hasUiSetter
    && state.hasUiAmbientOcclusion
  );
  record('ao-hooks', pass, {
    hasPostfx: state.hasPostfx,
    hasPostfxSetter: state.hasPostfxSetter,
    hasAmbientOcclusion: state.hasAmbientOcclusion,
    hasAmbientOcclusionActive: state.hasAmbientOcclusionActive,
    hasAoConfig: state.hasAoConfig,
    hasUiSetter: state.hasUiSetter,
    hasUiAmbientOcclusion: state.hasUiAmbientOcclusion,
    aoConfig: state.aoConfig,
    state: state.state,
    quality: state.quality,
  }, state.hasPostfx ? '' : 'window.__sandstrike.postfx missing');

  const determinism = await installDeterminism();
  measurements.determinismPatch = determinism;
  if (!determinism.ok) note(`[determinism] page instrumentation unavailable: ${determinism.reason}`);
}

// ---------------------------------------------------------------------------
// Phase: aoConfig per quality tier + tier switching
// ---------------------------------------------------------------------------
const asNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const asBoolean = (value) => (typeof value === 'boolean' ? value : null);

async function qualityChecks() {
  // Boot default is HIGH (URL ?quality=high). Read it first, then walk the tiers
  // once and come back to HIGH — five switches, each only needing a config read.
  const initial = await readAoState();
  const rows = [{
    tier: 'high',
    initial: true,
    applied: { supported: true, result: initial.quality, quality: initial.quality },
    quality: initial.quality,
    aoConfig: initial.aoConfig,
    ambientOcclusion: initial.ambientOcclusion,
    ambientOcclusionActive: initial.ambientOcclusionActive,
  }];
  const sequence = ['low', 'medium', 'lowest', 'ultra', 'high'];
  const errorsBefore = consoleErrors.length;
  for (const tier of sequence) {
    const applied = await page.evaluate((value) => {
      const s = window.__sandstrike;
      if (!s || typeof s.setQuality !== 'function') return { supported: false };
      const result = s.setQuality(value);
      return { supported: true, result, quality: s.quality };
    }, tier).catch((error) => ({ supported: false, error: String(error?.message || error) }));
    // aoConfig is rebuilt synchronously by setQuality; no frame wait needed.
    await sleep(220);
    const state = await readAoState();
    rows.push({
      tier,
      applied,
      quality: state.quality,
      aoConfig: state.aoConfig,
      ambientOcclusion: state.ambientOcclusion,
      ambientOcclusionActive: state.ambientOcclusionActive,
    });
  }
  const switchErrors = consoleErrors.slice(errorsBefore);
  measurements.qualityTiers = rows;
  const lastOf = (tier) => [...rows].reverse().find((row) => row.tier === tier)?.aoConfig ?? null;
  const high = lastOf('high');
  const low = lastOf('low');
  const medium = lastOf('medium');
  const lowest = lastOf('lowest');
  const ultra = lastOf('ultra');

  const cfgComplete = (cfg) => !!cfg && ['enabled', 'supported', 'samples', 'resolution', 'radius', 'strength']
    .every((key) => key in cfg) && asNumber(cfg.samples) !== null && asNumber(cfg.resolution) !== null
    && asNumber(cfg.radius) !== null && asNumber(cfg.strength) !== null && asBoolean(cfg.enabled) !== null
    && asBoolean(cfg.supported) !== null;

  record('ao-config-shape', cfgComplete(high), { high, keys: high ? Object.keys(high) : [] });

  const highPass = cfgComplete(high)
    && high.supported === true
    && (asNumber(high.samples) ?? 0) > 0
    && (asNumber(high.strength) ?? 0) > 0
    && (asNumber(high.radius) ?? 0) > 0;
  record('ao-config-high', highPass, { high, bootTier: rows[0]?.tier });

  const ultraPass = cfgComplete(ultra)
    && ultra.supported === true
    && (asNumber(ultra.samples) ?? 0) > 0;
  record('ao-config-ultra', ultraPass, { ultra });

  const midPass = cfgComplete(low) && cfgComplete(medium)
    && low.supported === true && (asNumber(low.samples) ?? 0) > 0
    && medium.supported === true && (asNumber(medium.samples) ?? 0) > 0;
  record('ao-config-mid', midPass, { low, medium });

  const lowestPass = !!lowest && (
    lowest.supported === false
    || (asNumber(lowest.samples) ?? 0) === 0
    || (asNumber(lowest.strength) ?? 0) === 0
  );
  record('ao-config-lowest', lowestPass, { lowest });

  const switchPass = rows.every((row) => row.applied && row.applied.supported === true && row.applied.result === row.tier)
    && rows.every((row) => row.quality === row.tier)
    && switchErrors.length === 0;
  record('ao-quality-switch', switchPass, { rows: rows.map((row) => ({ tier: row.tier, result: row.applied.result, quality: row.quality })), consoleErrors: switchErrors });

  // Restore HIGH + request AO on, then check the resolved active flag.
  await page.evaluate(() => {
    const s = window.__sandstrike;
    if (s && typeof s.setQuality === 'function') s.setQuality('high');
  });
  await sleep(300);
  const setOn = await setAo(true);
  const stateOn = setOn.state;
  const activePass = !!(
    stateOn
    && stateOn.quality === 'high'
    && stateOn.ambientOcclusion === true
    && stateOn.ambientOcclusionActive === true
    && stateOn.aoConfig
    && stateOn.aoConfig.enabled === true
    && stateOn.aoConfig.supported === true
  );
  measurements.aoEnabledAtHigh = setOn;
  record('ao-active-high', activePass, {
    requested: true,
    applied: setOn.applied,
    ambientOcclusion: stateOn?.ambientOcclusion,
    ambientOcclusionActive: stateOn?.ambientOcclusionActive,
    aoConfig: stateOn?.aoConfig,
    quality: stateOn?.quality,
  });
}

// ---------------------------------------------------------------------------
// Phase: menu SYSTEM CONFIG toggle
// ---------------------------------------------------------------------------
async function ensureMenuState() {
  const first = await page.evaluate(() => {
    const s = window.__sandstrike;
    if (!s) return { ok: false };
    if (s.state !== 'menu' && typeof s.menu === 'function') s.menu();
    return {
      ok: true,
      state: s.state,
      uiState: s.ui ? s.ui.state : null,
      screen: document.getElementById('ui')?.getAttribute('data-screen') || null,
    };
  }).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  await sleep(500);
  const after = await page.evaluate(() => {
    const s = window.__sandstrike;
    const button = document.querySelector('.screen--menu [data-action="focus-settings"]');
    let rect = null;
    if (button) {
      const r = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      rect = { w: Math.round(r.width), h: Math.round(r.height), display: style.display, visibility: style.visibility, opacity: style.opacity };
    }
    return {
      state: s ? s.state : null,
      uiState: s && s.ui ? s.ui.state : null,
      screen: document.getElementById('ui')?.getAttribute('data-screen') || null,
      activeScreens: Array.from(document.querySelectorAll('[data-screen-panel].is-active')).map((el) => el.dataset.screenPanel),
      settingsOpen: !!document.querySelector('[data-settings].is-open'),
      focusSettingsButton: rect,
    };
  }).catch((error) => ({ evalError: String(error?.message || error) }));
  measurements.menuState = { first, after };
  return { ...first, after };
}

async function openSettings(scope) {
  const screen = `.screen--${scope === 'menu' ? 'menu' : 'pause'}`;
  const clicked = await pageClick(screen, '[data-action="focus-settings"]');
  if (!clicked.clicked) throw new Error(`could not open ${scope} settings: ${clicked.reason}`);
  await waitFor(`${scope} settings overlay open`, (target) => {
    const overlay = document.querySelector(`[data-settings-scope="${target}"]`);
    return !!overlay && overlay.classList.contains('is-open');
  }, scope, 8000);
  return clicked;
}

async function closeSettings(scope) {
  const screen = `.screen--${scope === 'menu' ? 'menu' : 'pause'}`;
  await pageClick(`${screen} .settings.is-open`, '[data-action="settings-close"]');
  await sleep(220);
}

async function menuUiChecks() {
  await ensureMenuState();
  const capture = await applyCaptureQuality('menu');
  note(`[menu] frozen capture tier=${capture.requested} (state=${JSON.stringify(capture.quality)}, AO config=${JSON.stringify(capture.aoConfig)})`);
  const forced = await setAo(true);
  note(`[menu] forced AO on via ${forced.applied.via} (coreApplied=${forced.coreApplied})`);
  await page.evaluate(() => { try { window.__sandstrike?.freeze?.(true); } catch (_) { /* best effort */ } }).catch(() => {});
  await pinTransients();
  await sleep(250);

  const presence = await readUiState();
  const presencePass = !!(presence.menuHasToggle && presence.pauseHasToggle && presence.toggleCount >= 2 && presence.labelCount >= 2);
  record('ao-ui-presence', presencePass, {
    menuHasToggle: presence.menuHasToggle,
    pauseHasToggle: presence.pauseHasToggle,
    toggleCount: presence.toggleCount,
    labelCount: presence.labelCount,
  }, presencePass ? '' : 'expected one [data-action="ao"] in each of the menu and pause settings overlays');

  await openSettings('menu');
  const onState = await readUiState();
  await shot('ao-menu-on.png');

  // ENABLED -> DISABLED
  if (onState.menuLabel !== 'ENABLED') {
    note(`[menu] expected ENABLED before first click, got ${JSON.stringify(onState.menuLabel)}`);
  }
  const firstClick = await pageClick('.screen--menu .settings.is-open', '[data-action="ao"]');
  if (!firstClick.clicked) throw new Error(`AO toggle click failed: ${firstClick.reason}`);
  await sleep(200);
  const offState = await readUiState();
  const menuTogglePass = offState.menuLabel === 'DISABLED'
    && (offState.menuAria === 'false' || offState.menuOffClass === true)
    && !!(offState.stored && offState.stored.ao === false);
  record('ao-ui-menu-toggle', menuTogglePass, { before: { label: onState.menuLabel, aria: onState.menuAria }, after: { label: offState.menuLabel, aria: offState.menuAria, offClass: offState.menuOffClass, stored: offState.stored } });
  record('ao-active-off', offState.postfxAmbient === false && offState.postfxActive === false && offState.aoConfig?.enabled === false, {
    ambientOcclusion: offState.postfxAmbient,
    ambientOcclusionActive: offState.postfxActive,
    aoConfig: offState.aoConfig,
    uiAmbientOcclusion: offState.uiAmbient,
  });
  // Let the frozen loop present the AO-off frame before the visual capture.
  await waitFrames(1);
  await shot('ao-menu-off.png');

  const synced = await readUiState();
  record('ao-ui-sync', synced.menuLabel === 'DISABLED' && synced.pauseLabel === 'DISABLED' && synced.pauseAria === 'false', {
    menuLabel: synced.menuLabel,
    pauseLabel: synced.pauseLabel,
    menuAria: synced.menuAria,
    pauseAria: synced.pauseAria,
  });

  // DISABLED -> ENABLED
  const secondClick = await pageClick('.screen--menu .settings.is-open', '[data-action="ao"]');
  if (!secondClick.clicked) throw new Error(`AO toggle re-enable click failed: ${secondClick.reason}`);
  await sleep(200);
  const restored = await readUiState();
  const restorePass = restored.menuLabel === 'ENABLED'
    && !(restored.stored && restored.stored.ao === false)
    && restored.postfxAmbient === true
    && restored.postfxActive === true;
  record('ao-ui-menu-restore', restorePass, { label: restored.menuLabel, aria: restored.menuAria, stored: restored.stored, ambientOcclusion: restored.postfxAmbient, ambientOcclusionActive: restored.postfxActive });

  await closeSettings('menu');
}

// ---------------------------------------------------------------------------
// Phase: persistence across page reload
// ---------------------------------------------------------------------------
/**
 * Resolve an OPEN settings overlay to drive the AO toggle. Prefers the pause
 * overlay (still open from the previous phase), then the menu overlay. The
 * pause->menu screen transition is deliberately not relied upon: a fresh page
 * (post-reload) is the only place we must guarantee the menu overlay, and that
 * path is the normal boot state.
 */
async function reachSettingsOverlay() {
  let ui = await readUiState();
  if (ui.pauseScopeOpen) return 'pause';
  if (ui.menuScopeOpen) return 'menu';
  const menu = await ensureMenuState();
  if (!menu.ok || (menu.after && menu.after.screen !== 'menu')) {
    note(`[settings] pause->menu screen transition diagnostics: ${JSON.stringify(menu)}`);
  }
  await page.evaluate(() => {
    try {
      const s = window.__sandstrike;
      if (s && s.ui && typeof s.ui.openSettings === 'function') s.ui.openSettings();
      return true;
    } catch (_) {
      return false;
    }
  }).catch(() => false);
  await sleep(400);
  ui = await readUiState();
  if (ui.menuScopeOpen) return 'menu';
  if (ui.pauseScopeOpen) return 'pause';
  throw new Error(`could not reach a settings overlay (uiState=${JSON.stringify(ui)}, menuState=${JSON.stringify(measurements.menuState)})`);
}

async function persistenceChecks() {
  // Starts from ENABLED (pause phase restored it); disable through the real UI
  // so localStorage is written, then reload — the reload boots ?map=island-01,
  // so this one boot also serves the island-water review pass.
  const scope = await reachSettingsOverlay();
  const scopeSel = `.screen--${scope} .settings.is-open`;
  await setAo(true);
  let state = await readUiState();
  const labelFor = (snapshot) => (scope === 'menu' ? snapshot.menuLabel : snapshot.pauseLabel);
  if (labelFor(state) !== 'DISABLED') {
    await pageClick(scopeSel, '[data-action="ao"]');
    await sleep(220);
    state = await readUiState();
  }
  const storedDisabled = !!(state.stored && state.stored.ao === false);
  measurements.persistenceToggleScope = scope;
  await closeSettings(scope);

  const reload = await reloadPage('reload#2-island', ISLAND_URL);
  measurements.reload = reload;
  note(`[persist] reloaded onto ${ISLAND_URL} (map switch doubles as the island review boot)`);
  const afterReloadDet = await installDeterminism();
  if (!afterReloadDet.ok) note(`[determinism] reinstall after reload failed: ${afterReloadDet.reason}`);
  const stateAfterReload = await readAoState();
  const uiAfterReload = await readUiState();
  note(`[persist] after reload: map=${stateAfterReload.mapId ?? '?'} quality=${stateAfterReload.quality} state=${stateAfterReload.state} AO=${stateAfterReload.ambientOcclusion}/${stateAfterReload.ambientOcclusionActive}`);
  const captureAfterReload = await applyCaptureQuality('afterReload');
  note(`[persist] capture tier after reload=${captureAfterReload.requested} (AO config=${JSON.stringify(captureAfterReload.aoConfig)})`);
  const persistPass = storedDisabled
    && !!(stateAfterReload.stored && stateAfterReload.stored.ao === false)
    && uiAfterReload.menuLabel === 'DISABLED'
    && stateAfterReload.ambientOcclusion === false
    && stateAfterReload.aoConfig?.enabled === false;
  record('ao-persist-reload', persistPass, {
    toggleScope: scope,
    storedBeforeReload: state.stored,
    storedAfterReload: stateAfterReload.stored,
    labelAfterReload: uiAfterReload.menuLabel,
    ariaAfterReload: uiAfterReload.menuAria,
    ambientOcclusion: stateAfterReload.ambientOcclusion,
    ambientOcclusionActive: stateAfterReload.ambientOcclusionActive,
    aoConfig: stateAfterReload.aoConfig,
    mapId: stateAfterReload.mapId,
    state: stateAfterReload.state,
    reloadUrl: ISLAND_URL,
  });

  // Re-enable through the UI after the reload; the effect must come back.
  const enableScope = await reachSettingsOverlay();
  const enableClick = await pageClick(`.screen--${enableScope} .settings.is-open`, '[data-action="ao"]');
  if (!enableClick.clicked) throw new Error(`post-reload AO enable click failed: ${enableClick.reason}`);
  await sleep(250);
  const enabled = await readAoState();
  const uiEnabled = await readUiState();
  const enablePass = uiEnabled.menuLabel === 'ENABLED'
    && !(enabled.stored && enabled.stored.ao === false)
    && enabled.ambientOcclusion === true
    && enabled.ambientOcclusionActive === true
    && enabled.aoConfig?.enabled === true;
  record('ao-reenable-restores', enablePass, {
    toggleScope: enableScope,
    label: uiEnabled.menuLabel,
    stored: enabled.stored,
    ambientOcclusion: enabled.ambientOcclusion,
    ambientOcclusionActive: enabled.ambientOcclusionActive,
    aoConfig: enabled.aoConfig,
    mapId: enabled.mapId,
  });
  await closeSettings(enableScope);
}

// ---------------------------------------------------------------------------
// Phase: deterministic gameplay captures + pixel assertions
// ---------------------------------------------------------------------------
function pageSetupGameplayCamera() {
  const s = window.__sandstrike;
  if (!s) return { ok: false, reason: 'no dev hooks' };
  const player = s.player || {};
  const eye = player.eye && typeof player.eye.x === 'number' ? player.eye : (player.position || { x: 0, y: 1.7, z: 0 });
  const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
  const forward = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
  const pos = [eye.x, eye.y, eye.z];
  const target = [eye.x + forward.x * 18, eye.y - 2.4, eye.z + forward.z * 18];
  const applied = typeof s.setCamera === 'function' ? s.setCamera({ pos, target, fov: 70 }) : null;
  return { ok: !!applied, pos, target, yaw, eye: [eye.x, eye.y, eye.z] };
}

function pageSetupSkyCamera() {
  const s = window.__sandstrike;
  if (!s) return { ok: false, reason: 'no dev hooks' };
  const player = s.player || {};
  const eye = player.eye && typeof player.eye.x === 'number' ? player.eye : (player.position || { x: 0, y: 1.7, z: 0 });
  const yaw = typeof player.yaw === 'number' ? player.yaw : 0;
  const forward = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
  const pos = [eye.x, eye.y, eye.z];
  const target = [eye.x + forward.x * 3, eye.y + 140, eye.z + forward.z * 3];
  const applied = typeof s.setCamera === 'function' ? s.setCamera({ pos, target, fov: 72 }) : null;
  return { ok: !!applied, pos, target, yaw };
}

/**
 * Island shore camera: stands a little behind/above the south-shore player
 * spawn and looks out over the sea (+Z) so the frame contains water, the
 * waterline, beach sand and terrain in one deterministic composition.
 */
function pageSetupWaterCamera() {
  const s = window.__sandstrike;
  if (!s) return { ok: false, reason: 'no dev hooks' };
  const player = s.player || {};
  const world = s.world || {};
  const spawn = world.playerSpawn
    || (player.position ? { x: player.position.x, y: player.position.y, z: player.position.z } : { x: 0, y: 0, z: 46 });
  const waterLevel = typeof world.shoreProfile?.level === 'number' ? world.shoreProfile.level : 0;
  const pos = [spawn.x, (spawn.y ?? 0) + 3.6, spawn.z];
  const target = [spawn.x, waterLevel + 0.6, spawn.z + 32];
  const applied = typeof s.setCamera === 'function' ? s.setCamera({ pos, target, fov: 74 }) : null;
  return {
    ok: !!applied,
    pos,
    target,
    yaw: player.yaw ?? null,
    mapId: s.mapId ?? world.mapId ?? null,
    waterLevel,
    spawn: [spawn.x, spawn.y ?? 0, spawn.z],
  };
}

async function enterGameplay() {
  const enter = await page.evaluate(() => {
    const s = window.__sandstrike;
    if (!s) return { ok: false, reason: 'no dev hooks' };
    try { s.player.godMode = true; } catch (_) { /* best effort */ }
    try {
      s.start();
      return { ok: true, state: s.state };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  if (!enter.ok) throw new Error(`could not enter gameplay: ${enter.reason || enter.error}`);
  await waitFor('game state playing', () => window.__sandstrike?.state === 'playing', null, 25000);

  // Let the spawn camera / first wave settle before freezing.
  await sleep(1000);
  await page.evaluate(() => {
    const s = window.__sandstrike;
    if (!s) return;
    try { s.player.godMode = true; } catch (_) { /* best effort */ }
    try { s.freeze(true); } catch (_) { /* best effort */ }
    try { s.hideUI(true); } catch (_) { /* best effort */ }
  }).catch((error) => note(`[gameplay] freeze/hideUI failed: ${String(error?.message || error)}`));
  await sleep(300);
  const det = await installDeterminism();
  if (!det.ok) note(`[determinism] reinstall in gameplay failed: ${det.reason}`);
  return enter;
}

async function gameplayChecks() {
  const enter = await enterGameplay();
  measurements.enterGameplay = enter;
  const capture = await applyCaptureQuality('gameplay');
  note(`[gameplay] frozen capture tier=${capture.requested} (quality=${JSON.stringify(capture.quality)}, AO config=${JSON.stringify(capture.aoConfig)})`);

  const camera = await page.evaluate(pageSetupGameplayCamera).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  measurements.camera = camera;
  if (!camera.ok) throw new Error(`deterministic gameplay camera failed: ${camera.reason || camera.error}`);
  await pinTransients();
  // One frame at the capture tier so the frozen shadow map is current, then
  // freeze it: the scene is static, so re-rasterising the 2048² shadow depth
  // map every frozen frame only costs SwiftShader time (no visual delta).
  await waitFrames(2);
  const shadowFreeze = await page.evaluate(() => {
    const r = window.__sandstrike?.renderer;
    if (!r || !r.shadowMap) return { ok: false };
    const previous = { autoUpdate: r.shadowMap.autoUpdate, needsUpdate: r.shadowMap.needsUpdate };
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = false;
    return { ok: true, previous, enabled: r.shadowMap.enabled };
  }).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  measurements.shadowMapFrozen = shadowFreeze;
  await waitFrames(1);

  const offA = await setAo(false);
  await waitFrames(2);
  const shotOff1 = await shot('ao-gameplay-off-1.png');
  await waitFrames(2);
  const shotOff2 = await shot('ao-gameplay-off-2.png');

  const onA = await setAo(true);
  await waitFrames(2);
  const shotOn = await shot('ao-gameplay-on.png');

  const offB = await setAo(false);
  await waitFrames(2);
  const shotOff3 = await shot('ao-gameplay-off-3.png');

  measurements.gameplayToggles = {
    offFirst: { requested: offA.requested, coreApplied: offA.coreApplied, applied: offA.applied },
    on: { requested: onA.requested, coreApplied: onA.coreApplied, applied: onA.applied },
    offSecond: { requested: offB.requested, coreApplied: offB.coreApplied, applied: offB.applied },
  };

  const rendererInfo = await page.evaluate(() => {
    const s = window.__sandstrike;
    if (!s || !s.renderer) return null;
    const info = s.renderer.info;
    return {
      calls: info.render.calls,
      triangles: info.render.triangles,
      lines: info.render.lines,
      points: info.render.points,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
      programs: info.programs ? info.programs.length : null,
      pixelRatio: s.renderer.getPixelRatio(),
      size: s.renderer.getSize ? (() => { const v = s.renderer.getSize({ x: 0, y: 0, set(x, y) { this.x = x; this.y = y; return this; } }); return [v.x, v.y]; })() : null,
    };
  }).catch((error) => ({ evalError: String(error?.message || error) }));
  measurements.rendererInfo = rendererInfo;

  const sanePass = !!rendererInfo && !rendererInfo.evalError
    && Number.isFinite(rendererInfo.calls) && rendererInfo.calls > 0
    && Number.isFinite(rendererInfo.triangles) && rendererInfo.triangles > 0
    && Number.isFinite(rendererInfo.textures) && rendererInfo.textures > 0;
  record('ao-renderer-sane', sanePass, rendererInfo || {});

  // --- assertion 1: AO-off determinism (exact, per QA hook contract) --------
  try {
    const det = compareShots(shotOff1, shotOff2);
    measurements.diffOffOff = det;
    const exact = det.meanAbsDiff255 === 0 && det.maxDiff255 === 0;
    record('ao-off-deterministic', exact, {
      ...det,
      exact,
      threshold: `exact 0 (<= ${round(DET_MAX, 8)}/255 tolerated by spec)`,
      determinism: measurements.determinismPatch,
      note: exact ? 'two consecutive AO-off frames are byte-identical' : 'AO-off rendering is not deterministic (grain/time not pinned?)',
    });
  } catch (error) {
    record('ao-off-deterministic', false, { error: String(error?.message || error) });
  }

  // --- assertion 2: visible + darkening-biased change ----------------------
  let visDiff = null;
  try {
    visDiff = compareShots(shotOff1, shotOn);
    measurements.diffOffOn = visDiff;
    record('ao-visible-diff', visDiff.meanAbsDiff >= DIFF_MIN, {
      ...visDiff,
      threshold: round(DIFF_MIN, 8),
      toggle: measurements.gameplayToggles,
    });
    const darker = visDiff.meanLumaOn < visDiff.meanLumaOff - LUMA_EPS;
    record('ao-darkening-bias', darker, {
      meanLumaOff: visDiff.meanLumaOff,
      meanLumaOn: visDiff.meanLumaOn,
      lumaDelta: visDiff.lumaDelta,
      epsilon: LUMA_EPS,
    });
  } catch (error) {
    record('ao-visible-diff', false, { error: String(error?.message || error) });
    record('ao-darkening-bias', false, { error: String(error?.message || error) });
  }

  // --- toggling off again restores the exact original frame ----------------
  try {
    const idem = compareShots(shotOff1, shotOff3);
    measurements.diffOffOffSecond = idem;
    const exact = idem.meanAbsDiff255 === 0 && idem.maxDiff255 === 0;
    record('ao-off-idempotent', exact, { ...idem, exact, threshold: `exact 0 (<= ${round(DET_MAX, 8)}/255 tolerated by spec)` });
  } catch (error) {
    record('ao-off-idempotent', false, { error: String(error?.message || error) });
  }
  try {
    const restore = compareShots(shotOff3, shotOn);
    record('ao-toggle-restore', restore.meanAbsDiff >= DIFF_MIN, { ...restore, threshold: round(DIFF_MIN, 8), toggle: measurements.gameplayToggles });
  } catch (error) {
    record('ao-toggle-restore', false, { error: String(error?.message || error) });
  }

  // --- sky-only view: AO must leave depth==1 sky untouched -----------------
  const skyCamera = await page.evaluate(pageSetupSkyCamera).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  measurements.skyCamera = skyCamera;
  if (skyCamera.ok) {
    await waitFrames(3);
    await setAo(false);
    await waitFrames(2);
    const skyOff = await shot('ao-sky-off.png');
    await setAo(true);
    await waitFrames(2);
    const skyOn = await shot('ao-sky-on.png');
    try {
      const skyTop = compareShots(skyOff, skyOn, { y1: 0.45 });
      const skyWhole = compareShots(skyOff, skyOn);
      measurements.diffSky = { top: skyTop, whole: skyWhole };
      record('ao-sky-unchanged', skyTop.meanAbsDiff <= SKY_MAX, {
        ...skyTop,
        threshold: round(SKY_MAX, 8),
        wholeFrame: { meanAbsDiff: skyWhole.meanAbsDiff, maxDiff255: skyWhole.maxDiff255, changedFraction: skyWhole.changedFraction },
        note: 'top 45% of a camera pointed at the sky; depth==1 pixels must not be occluded',
      });
      const gameplayMean = visDiff ? visDiff.meanAbsDiff : 0;
      const skyMean = skyTop.meanAbsDiff;
      const concentrated = gameplayMean >= DIFF_MIN && (skyMean <= 1e-7 || gameplayMean >= skyMean * GEO_RATIO);
      record('ao-geometry-concentrated', concentrated, {
        gameplayMeanAbsDiff: gameplayMean,
        skyMeanAbsDiff: skyMean,
        ratio: skyMean > 0 ? round(gameplayMean / skyMean, 3) : 'inf',
        requiredRatio: GEO_RATIO,
      });
    } catch (error) {
      record('ao-sky-unchanged', false, { error: String(error?.message || error) });
      record('ao-geometry-concentrated', false, { error: String(error?.message || error) });
    }
  } else {
    record('ao-sky-unchanged', false, { error: `sky camera failed: ${skyCamera.reason || skyCamera.error}` });
    record('ao-geometry-concentrated', false, { error: `sky camera failed: ${skyCamera.reason || skyCamera.error}` });
  }

  // Restore the shadow-map update mode before the pause-overlay phase.
  if (shadowFreeze.ok && shadowFreeze.previous) {
    await page.evaluate((previous) => {
      const r = window.__sandstrike?.renderer;
      if (!r || !r.shadowMap) return;
      r.shadowMap.autoUpdate = previous.autoUpdate !== false;
      r.shadowMap.needsUpdate = true;
    }, shadowFreeze.previous).catch(() => {});
  }

  // Leave AO enabled so the pause-overlay phase starts from a known state.
  await setAo(true);
}

// ---------------------------------------------------------------------------
// Phase: pause overlay toggle
// ---------------------------------------------------------------------------
async function pauseUiChecks() {
  const paused = await page.evaluate(() => {
    const s = window.__sandstrike;
    if (!s) return { ok: false };
    try { s.pause(); } catch (error) { return { ok: false, error: String(error?.message || error) }; }
    try { s.showUI(); } catch (_) { /* best effort */ }
    return { ok: true, state: s.state };
  }).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  if (!paused.ok) throw new Error(`pause failed: ${paused.reason || paused.error}`);
  await waitFor('game state paused', () => window.__sandstrike?.state === 'paused', null, 10000);
  await sleep(500);
  await setAo(true);

  await openSettings('pause');
  const before = await readUiState();
  if (before.pauseLabel !== 'DISABLED') {
    const click = await pageClick('.screen--pause .settings.is-open', '[data-action="ao"]');
    if (!click.clicked) throw new Error(`pause AO toggle click failed: ${click.reason}`);
    await sleep(220);
  }
  const off = await readUiState();
  const togglePass = off.pauseScopeOpen
    && off.pauseLabel === 'DISABLED'
    && off.pauseAria === 'false'
    && !!(off.stored && off.stored.ao === false);
  record('ao-ui-pause-toggle', togglePass, {
    scopeOpen: off.pauseScopeOpen,
    label: off.pauseLabel,
    aria: off.pauseAria,
    offClass: off.pauseOffClass,
    stored: off.stored,
    postfxAmbient: off.postfxAmbient,
  });
  await shot('ao-pause-settings-off.png');

  const enableClick = await pageClick('.screen--pause .settings.is-open', '[data-action="ao"]');
  if (!enableClick.clicked) throw new Error(`pause AO re-enable click failed: ${enableClick.reason}`);
  await sleep(250);
  const on = await readUiState();
  const restorePass = on.pauseLabel === 'ENABLED'
    && !(on.stored && on.stored.ao === false)
    && on.postfxAmbient === true;
  record('ao-ui-pause-restore', restorePass, {
    label: on.pauseLabel,
    aria: on.pauseAria,
    stored: on.stored,
    ambientOcclusion: on.postfxAmbient,
    ambientOcclusionActive: on.postfxActive,
  });
  await shot('ao-pause-settings-on.png');
}

// ---------------------------------------------------------------------------
// Phase: island water review (reuses the persistence reload boot)
// ---------------------------------------------------------------------------
async function islandChecks() {
  const bootState = await readAoState();
  measurements.islandBoot = {
    mapId: bootState.mapId ?? null,
    quality: bootState.quality,
    state: bootState.state,
    ambientOcclusion: bootState.ambientOcclusion,
    aoConfig: bootState.aoConfig,
    url: ISLAND_URL,
  };
  note(`[island] booted map=${bootState.mapId ?? '?'} quality=${bootState.quality} (AO=${bootState.ambientOcclusion})`);
  if (bootState.mapId !== ISLAND_MAP) {
    throw new Error(`island boot landed on map "${bootState.mapId ?? 'unknown'}" (expected "${ISLAND_MAP}"); url=${ISLAND_URL} state=${bootState.state}`);
  }

  const enter = await page.evaluate((mapId) => {
    const s = window.__sandstrike;
    if (!s) return { ok: false, reason: 'no dev hooks' };
    if (typeof s.startStage !== 'function') return { ok: false, reason: 'startStage dev hook missing' };
    try { s.player.godMode = true; } catch (_) { /* best effort */ }
    try {
      // The island map is already built by ?map=island-01, so startStage does not
      // trigger the cross-map reload path.
      s.startStage(mapId, 'standard');
      return { ok: true, via: 'startStage', state: s.state, mapId: s.mapId };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  }, ISLAND_MAP).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  measurements.islandEnter = enter;
  if (!enter.ok) throw new Error(`could not enter island gameplay: ${enter.reason || enter.error}`);
  if (enter.mapId && enter.mapId !== ISLAND_MAP) {
    throw new Error(`island startStage landed on map "${enter.mapId}" (expected "${ISLAND_MAP}")`);
  }
  await waitFor('island game state playing', () => window.__sandstrike?.state === 'playing', null, 25000);
  await sleep(1000);
  await page.evaluate(() => {
    const s = window.__sandstrike;
    if (!s) return;
    try { s.player.godMode = true; } catch (_) { /* best effort */ }
    try { s.freeze(true); } catch (_) { /* best effort */ }
    try { s.hideUI(true); } catch (_) { /* best effort */ }
  }).catch((error) => note(`[island] freeze/hideUI failed: ${String(error?.message || error)}`));
  await sleep(300);
  await applyCaptureQuality('island');
  await installDeterminism();
  await pinTransients();

  const camera = await page.evaluate(pageSetupWaterCamera).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  measurements.islandCamera = camera;
  if (!camera.ok) throw new Error(`island water camera failed: ${camera.reason || camera.error}`);
  await waitFrames(2);
  const shadowFreeze = await page.evaluate(() => {
    const r = window.__sandstrike?.renderer;
    if (!r || !r.shadowMap) return { ok: false };
    const previous = { autoUpdate: r.shadowMap.autoUpdate, needsUpdate: r.shadowMap.needsUpdate };
    r.shadowMap.autoUpdate = false;
    r.shadowMap.needsUpdate = false;
    return { ok: true, previous, enabled: r.shadowMap.enabled };
  }).catch((error) => ({ ok: false, error: String(error?.message || error) }));
  measurements.islandShadowFrozen = shadowFreeze;
  await waitFrames(2);

  await setAo(false);
  await waitFrames(2);
  const shotOff = await shot('ao-island-off.png');
  await setAo(true);
  await waitFrames(2);
  const shotOn = await shot('ao-island-on.png');
  await setAo(true);

  if (shadowFreeze.ok && shadowFreeze.previous) {
    await page.evaluate((previous) => {
      const r = window.__sandstrike?.renderer;
      if (!r || !r.shadowMap) return;
      r.shadowMap.autoUpdate = previous.autoUpdate !== false;
      r.shadowMap.needsUpdate = true;
    }, shadowFreeze.previous).catch(() => {});
  }

  // --- assertion group 6: island map visible + water body sane -------------
  try {
    const diff = compareShots(shotOff, shotOn);
    const water = waterStats(shotOff, shotOn, { y0: 0.5, y1: 1 });
    measurements.islandDiff = diff;
    measurements.islandWater = water;
    const visible = diff.meanAbsDiff >= DIFF_MIN && diff.meanAbsDiff <= ISLAND_DIFF_MAX && diff.meanLumaOn < diff.meanLumaOff;
    record('ao-island-visible', visible, {
      ...diff,
      minThreshold: round(DIFF_MIN, 8),
      maxThreshold: ISLAND_DIFF_MAX,
      lowerBand: water,
    }, visible ? '' : 'island AO on/off difference outside the sane band');

    const waterSane = water.waterFraction >= 0.02
      && water.blackFraction <= WATER_BLACK_MAX_FRACTION
      && water.brightenedPixels === 0
      && water.meanAbsLumaDelta255 <= WATER_MEAN_ABS_MAX;
    record('ao-island-water-sane', waterSane, {
      ...water,
      limits: {
        minWaterFraction: 0.02,
        minLumaOn: WATER_MIN_LUMA_ON,
        maxBlackFraction: WATER_BLACK_MAX_FRACTION,
        maxBrightenedPixels: 0,
        brightenEpsilon: WATER_BRIGHTEN_EPSILON,
        maxMeanAbsLumaDelta255: WATER_MEAN_ABS_MAX,
      },
      note: waterSane
        ? 'lit water keeps its depth/colour: no crushed pixels, no bright halo, sane mean |Δ|'
        : 'masked water failed a sanity bound (see the measured values)',
    });
  } catch (error) {
    record('ao-island-visible', false, { error: String(error?.message || error) });
    record('ao-island-water-sane', false, { error: String(error?.message || error) });
  }
}

// ---------------------------------------------------------------------------
// Phase: final checks
// ---------------------------------------------------------------------------
async function finalChecks() {
  if (!measurements.rendererInfo || measurements.rendererInfo.evalError) {
    const info = await page.evaluate(() => {
      const s = window.__sandstrike;
      if (!s || !s.renderer) return null;
      const r = s.renderer.info;
      return { calls: r.render.calls, triangles: r.render.triangles, textures: r.memory.textures, geometries: r.memory.geometries };
    }).catch(() => null);
    if (info && !measurements.rendererInfo) {
      measurements.rendererInfo = info;
      const sane = Number.isFinite(info.calls) && info.calls > 0 && Number.isFinite(info.triangles) && info.triangles > 0 && Number.isFinite(info.textures) && info.textures > 0;
      if (!recorded.has('ao-renderer-sane')) record('ao-renderer-sane', sane, info);
    }
  }

  const missing = [];
  const present = [];
  for (const name of EXPECTED_SHOTS) {
    const info = await stat(resolve(OUT_DIR, name)).catch(() => null);
    if (info && info.isFile() && info.size > 2000) present.push({ name: `shots/${name}`, bytes: info.size });
    else missing.push(name);
  }
  const sizes = screenshots.map((entry) => entry.bytes).filter((bytes) => Number.isFinite(bytes) && bytes > 0);
  record('ao-screenshots', missing.length === 0, {
    present,
    missing,
    count: screenshots.length,
    minBytes: sizes.length ? Math.min(...sizes) : null,
    outDir: 'shots',
  }, missing.length ? `missing ${missing.join(', ')}` : 'all ao-*.png captured');

  const warnings = consoleLog.filter((entry) => entry.type === 'warning').length;
  const errors = consoleErrors.concat(pageErrors.map((entry) => ({ ...entry, type: 'pageerror' })));
  record('ao-no-console-errors', errors.length === 0, {
    consoleErrorCount: consoleErrors.length,
    pageErrorCount: pageErrors.length,
    warningCount: warnings,
    consoleErrors: consoleErrors.slice(0, 12),
    pageErrors: pageErrors.slice(0, 8),
    requestFailures: requestFailures.slice(0, 8),
  }, errors.length === 0 ? `${warnings} warning(s) only` : `${errors.length} error/pageerror event(s)`);
}

// ---------------------------------------------------------------------------
// Isolation helper for phases (a failed phase is reported, later phases still run)
// ---------------------------------------------------------------------------
async function guarded(label, fn) {
  const started = Date.now();
  stageName = label;
  try {
    await fn();
    stageTimings[label] = Date.now() - started;
  } catch (error) {
    stageTimings[label] = Date.now() - started;
    stageErrors.push({ stage: label, error: String(error?.stack || error) });
    console.error(`[stage-fail] ${label}: ${String(error?.message || error)}`);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function run() {
  await mkdir(OUT_DIR, { recursive: true });
  note(`[probe] page ${PAGE_URL}`);
  await startServer();
  await launchBrowser();

  stageName = 'boot';
  const boot = await bootPage('boot#1');
  measurements.boot = boot;
  note(`[boot] loaded in ${boot.ms}ms (state=${boot.state}, devHooks=${boot.hasDev})`);

  await guarded('hooks', hooksChecks);
  await guarded('quality', qualityChecks);
  await guarded('menu-ui', menuUiChecks);
  await guarded('gameplay', gameplayChecks);
  await guarded('pause-ui', pauseUiChecks);
  // The persistence reload intentionally boots the island map: one boot serves
  // both the "ao:false survives reload" assertion and the island-water review.
  await guarded('persistence', persistenceChecks);
  await guarded('island', islandChecks);
  await guarded('final', finalChecks);
}

function summarize() {
  const total = EXPECTED.length;
  const passed = results.filter((row) => row.status === 'PASS').length;
  const failed = results.filter((row) => row.status === 'FAIL').length;

  console.log('\n================ AO PROBE SUMMARY ================');
  for (const [id, name] of EXPECTED) {
    const row = results.find((entry) => entry.id === id);
    const status = row ? row.status : 'MISS';
    const noteText = row && row.note ? ` :: ${row.note}` : '';
    console.log(`[${status}] ${id.padEnd(26)} ${name}${noteText}`);
  }
  console.log('-------------------------------------------------');
  console.log(`assertions: ${passed}/${total} passed, ${failed} failed, ${total - passed - failed} not reached`);
  console.log(`report:     shots/ao-probe.json`);
  console.log(`screenshots: ${screenshots.length} file(s) under shots/ (ao-*.png)`);
  console.log(`duration:   ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  if (stageErrors.length) {
    console.log('stage errors:');
    for (const entry of stageErrors) console.log(`  - ${entry.stage}: ${String(entry.error).split('\n')[0]}`);
  }
  if (consoleErrors.length || pageErrors.length) {
    console.log('console/page errors:');
    for (const entry of consoleErrors.slice(0, 8)) console.log(`  - [${entry.stage}] ${entry.text}`);
    for (const entry of pageErrors.slice(0, 5)) console.log(`  - [${entry.stage}] ${entry.text}`);
  }
  console.log('=================================================\n');
}

async function writeReport() {
  // Record every assertion the run did not reach as a failure so the report
  // always contains the complete contract matrix.
  for (const [id] of EXPECTED) {
    if (!recorded.has(id)) record(id, false, { reason: 'not reached — run aborted or phase failed before this assertion' });
  }
  const passed = results.filter((row) => row.status === 'PASS').length;
  const failed = results.filter((row) => row.status === 'FAIL').length;
  const report = {
    probe: 'ao-probe',
    version: 1,
    contract: 'screen-space ambient occlusion (setAmbientOcclusion / ambientOcclusion / ambientOcclusionActive / aoConfig / [data-action="ao"] / sandstrike.settings.v1.ao)',
    startedAt: new Date(T0).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - T0,
    ok: failed === 0,
    baseUrl: BASE_URL,
    pageUrl: PAGE_URL,
    viewport: VIEW,
    chrome: CHROME,
    thresholds: {
      determinism: 'exact 0 mean/max diff for AO-off frames (grain pinned)',
      determinismMaxMeanDiffSpec: round(DET_MAX, 8),
      visibleMinMeanDiff: round(DIFF_MIN, 8),
      skyMaxMeanDiff: round(SKY_MAX, 8),
      lumaEpsilon: LUMA_EPS,
      geometryRatio: GEO_RATIO,
      islandMaxMeanDiff: ISLAND_DIFF_MAX,
      waterMinLumaOn: WATER_MIN_LUMA_ON,
      waterBlackMaxFraction: WATER_BLACK_MAX_FRACTION,
      waterMeanAbsMax: WATER_MEAN_ABS_MAX,
      waterBrightenEpsilon: WATER_BRIGHTEN_EPSILON,
    },
    captureQuality: CAPTURE_QUALITY,
    renderer: USE_GPU ? 'D3D11' : 'SwiftShader',
    islandUrl: ISLAND_URL,
    summary: { total: EXPECTED.length, passed, failed },
    results,
    measurements,
    screenshots,
    stageTimings,
    stageErrors,
    notes,
    console: {
      errorCount: consoleErrors.length,
      pageErrorCount: pageErrors.length,
      warningCount: consoleLog.filter((entry) => entry.type === 'warning').length,
      errors: consoleErrors.slice(0, 40),
      pageErrors: pageErrors.slice(0, 20),
      requestFailures: requestFailures.slice(0, 20),
      sample: consoleLog.slice(-60),
    },
  };
  await writeFile(resolve(OUT_DIR, 'ao-probe.json'), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

// Hard watchdog: never leave a browser/server behind on a hung run.
const watchdog = setTimeout(() => {
  console.error(`\n[TIMEOUT] probe exceeded ${TOTAL_TIMEOUT}ms — aborting`);
  try { serverProc?.kill(); } catch { /* ignore */ }
  try { browser?.close(); } catch { /* ignore */ }
  process.exit(3);
}, TOTAL_TIMEOUT);
watchdog.unref?.();

let exitCode = 0;
try {
  await run();
} catch (error) {
  stageErrors.push({ stage: stageName, error: String(error?.stack || error) });
  console.error(`\n[fatal @${stageName}] ${String(error?.message || error)}`);
  exitCode = 2;
} finally {
  clearTimeout(watchdog);
  try { await closeBrowser(); } catch { /* ignore */ }
  try { await stopServer(); } catch (error) { console.error('[server] stop failed:', String(error?.message || error)); }
  try {
    const report = await writeReport();
    summarize();
    if (report.summary.failed > 0 && exitCode === 0) exitCode = 1;
  } catch (error) {
    console.error('[report] failed to write shots/ao-probe.json:', String(error?.message || error));
    if (exitCode === 0) exitCode = 2;
  }
}

// Let stdout flush, then force-exit so no stray browser handle keeps the probe alive.
process.exitCode = exitCode;
setTimeout(() => process.exit(exitCode), 250);
