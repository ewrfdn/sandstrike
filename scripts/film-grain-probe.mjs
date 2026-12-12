/**
 * SANDSTRIKE // 沙暴协议 — configurable FILM GRAIN independent black-box probe.
 * ---------------------------------------------------------------------------
 * Verifies the persisted, per-tier film-grain amount against the public contract
 * implemented in src/postfx.js + src/ui/* + src/main.js:
 *
 *   localStorage  sandstrike.settings.v1 { grain: 0..2 }  (1 = tier default)
 *   menu+pause    [data-settings][data-settings-scope] FILM GRAIN row:
 *                 input[data-set="grain"] min=0 max=200 step=1 default 100 (%)
 *                 [data-value="grain"] readout
 *   postfx.grainLevel / postfx.grainAmount / postfx.setGrain(level) (clamp 0..2)
 *   postfx.grainOverride QA pin (null = follow, 0 = deterministic screenshots)
 *   __sandstrike.setFilmGrain(level) (dev=1 only) syncs UI store + PostFX
 *   ui:settings event detail includes `grain`
 *
 * Black box only: real DOM input events + documented dev hooks; no product import
 * and no source modification. A failing product assertion is reported, never fixed.
 *
 * Usage:   node scripts/film-grain-probe.mjs [baseUrl]
 * Default: http://127.0.0.1:8080 — a running `node serve.mjs` is reused untouched;
 *          when unreachable the probe starts/stops its own server (GRAIN_PROBE_PORT,
 *          fallback GRAIN_PROBE_FALLBACK_PORT).
 * Output:  shots/film-grain-probe.json + shots/grain-*.png
 * Exit:    0 pass; 1 assertion failure; 2 boot/crash; 3 watchdog
 * Env:     CHROME_PATH, GRAIN_PROBE_URL, GRAIN_PROBE_PORT (8080),
 *          GRAIN_PROBE_FALLBACK_PORT (8093), GRAIN_PROBE_QUERY
 *          (dev=1&quality=high&touch=0&gamepad=0), GRAIN_PROBE_GPU=0 (SwiftShader;
 *          hardware D3D11 is default), GRAIN_PROBE_BOOT_TIMEOUT (300000),
 *          GRAIN_PROBE_TOTAL_TIMEOUT (900000).
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT_DIR = resolve(ROOT, 'shots');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ARG_URL = (process.argv[2] || process.env.GRAIN_PROBE_URL || '').replace(/\/+$/, '');
const PREFERRED_PORT = Number(process.env.GRAIN_PROBE_PORT || 8080);
const FALLBACK_PORT = Number(process.env.GRAIN_PROBE_FALLBACK_PORT || 8093);
let BASE_URL = ARG_URL || `http://127.0.0.1:${PREFERRED_PORT}`;
const QUERY = process.env.GRAIN_PROBE_QUERY || 'dev=1&quality=high&touch=0&gamepad=0';
const VIEW = { width: 1280, height: 720 };
const USE_GPU = process.env.GRAIN_PROBE_GPU !== '0';
const EPS = 1e-9;
const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const BOOT_TIMEOUT = num(process.env.GRAIN_PROBE_BOOT_TIMEOUT, 300000);
const TOTAL_TIMEOUT = num(process.env.GRAIN_PROBE_TOTAL_TIMEOUT, 900000);
const SHOT_NAMES = ['grain-menu-100.png', 'grain-pause-24.png', 'grain-reload-24.png'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (v, d = 9) => (Number.isFinite(v) ? +v.toFixed(d) : v);
const near = (a, b, eps = EPS) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const pageUrl = () => `${BASE_URL}/?${QUERY}`;

// Assertion registry: every id must be recorded or it is reported as not reached.
const EXPECTED = [
  ['grain-ui-contract', '两个 SYSTEM CONFIG 都有 FILM GRAIN 行（range 0/200/1 默认 100 + 读数）'],
  ['grain-hooks', 'postfx.grainLevel/grainAmount/setGrain/grainOverride + __sandstrike.setFilmGrain + ui.setFilmGrain'],
  ['grain-default', '空 localStorage 启动：grain=1、双面板 100、grainAmount = 当前档位默认'],
  ['grain-slider-menu-live', '菜单滑杆真实 input：ui.settings.grain / localStorage / grainAmount 实时更新'],
  ['grain-panels-sync', '菜单滑杆改动镜像到暂停面板滑杆 + 读数'],
  ['grain-ui-settings-event', 'ui:settings 事件 detail 含 grain 且与滑杆一致'],
  ['grain-zero', '设为 0：grainAmount 与 uGrain uniform 均为 0'],
  ['grain-double', '设为 200：grainAmount = 2 × 档位默认（浮动容差）'],
  ['grain-devhook-set', '__sandstrike.setFilmGrain(0.5)：返回有效量，UI/存储/渲染器同步'],
  ['grain-clamp', 'postfx.setGrain 与 __sandstrike.setFilmGrain 夹紧到 0..2'],
  ['grain-override', 'postfx.grainOverride 优先于玩家系数（0 = 冻结颗粒）'],
  ['grain-quality-factor', 'HIGH→LOWEST→HIGH：玩家系数不变，有效量按档位默认缩放'],
  ['grain-pause-panel', '暂停面板真实 input：24% 同步 uGrain、菜单镜像、localStorage'],
  ['grain-persist-reload', 'reload 后保留 24%：UI/双面板/grainAmount/localStorage 一致'],
  ['grain-screenshots', '3 张设置面板截图写入 shots/ 且大小正常'],
  ['grain-no-console-errors', '全程零 console error / pageerror'],
];

const results = [];
const recorded = new Set();
const screenshots = [];
const consoleLog = [];
const consoleErrors = [];
const pageErrors = [];
const stageErrors = [];
const notes = [];
const measurements = { tierDefaults: {} };
let browser = null;
let context = null;
let page = null;
let serverProc = null;
let stageName = 'boot';
const T0 = Date.now();

function record(id, pass, detail = {}, noteText = '') {
  if (recorded.has(id)) return results.find((r) => r.id === id);
  recorded.add(id);
  const row = { id, name: (EXPECTED.find(([k]) => k === id) || [id, id])[1], status: pass ? 'PASS' : 'FAIL', pass: !!pass, detail };
  if (noteText) row.note = noteText;
  results.push(row);
  console.log(`[${row.status}] ${id}${noteText ? ' :: ' + noteText : ''}`);
  return row;
}
const note = (text) => { notes.push(text); console.log(`[note] ${text}`); };

async function shot(name) {
  const path = resolve(OUT_DIR, name);
  try {
    await page.screenshot({ path });
    const info = await stat(path);
    screenshots.push({ name: `shots/${name}`, bytes: info.size });
    console.log(`[shot] shots/${name} (${info.size} bytes)`);
  } catch (error) {
    stageErrors.push({ kind: 'screenshot', name, error: String(error?.message || error) });
  }
}

// --- static server: reuse a running one, otherwise own a child process -----------
async function urlRespondsOk(url) {
  try { return (await fetch(`${url}/`, { redirect: 'manual', signal: AbortSignal.timeout(2500) })).ok; } catch { return false; }
}
async function startServer(port) {
  const proc = spawn(process.execPath, [resolve(ROOT, 'serve.mjs')], {
    cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const log = [];
  proc.stdout.on('data', (c) => log.push(String(c).trim()));
  proc.stderr.on('data', (c) => log.push('[stderr] ' + String(c).trim()));
  let exit = null;
  proc.once('exit', (code, signal) => { exit = { code, signal }; });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (exit) throw new Error(`serve.mjs exited early (${exit.code}/${exit.signal}); log: ${log.join(' | ')}`);
    if (await urlRespondsOk(url)) { serverProc = proc; note(`[server] own static server on ${url} (pid ${proc.pid})`); return url; }
    await sleep(250);
  }
  try { proc.kill(); } catch { /* best effort */ }
  throw new Error(`serve.mjs did not answer ${url} in 20s; log: ${log.join(' | ')}`);
}
async function stopServer() {
  const proc = serverProc;
  serverProc = null;
  if (!proc) return;
  try { proc.kill(); } catch { /* gone */ }
  await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(2500)]);
  try { if (proc.exitCode === null) proc.kill('SIGKILL'); } catch { /* best effort */ }
  note('[server] own static server stopped');
}
async function ensureServer() {
  if (await urlRespondsOk(BASE_URL)) { note(`[server] reusing running server ${BASE_URL} (untouched)`); measurements.baseUrl = BASE_URL; return; }
  if (ARG_URL) throw new Error(`explicit base URL ${BASE_URL} is not reachable`);
  for (const port of [...new Set([PREFERRED_PORT, FALLBACK_PORT])]) {
    try { BASE_URL = await startServer(port); measurements.baseUrl = BASE_URL; return; } catch (e) { note(`[server] :${port} unavailable (${e.message})`); }
  }
  throw new Error('no static server available');
}

// --- browser / boot helpers ----------------------------------------------------
async function launchBrowser() {
  const gpu = ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-sandbox'];
  const sw = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-sandbox'];
  browser = await chromium.launch({
    executablePath: CHROME, headless: true,
    args: [...(USE_GPU ? gpu : sw), '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars'],
  });
  context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('console', (m) => {
    const entry = { atMs: Date.now() - T0, stage: stageName, type: m.type(), text: String(m.text() || '').slice(0, 2000) };
    if (consoleLog.length < 600) consoleLog.push(entry);
    if (entry.type === 'error') { if (consoleErrors.length < 60) consoleErrors.push(entry); console.error(`[console.error @${stageName}] ${entry.text}`); }
  });
  page.on('pageerror', (e) => {
    if (pageErrors.length < 30) pageErrors.push({ atMs: Date.now() - T0, stage: stageName, text: String(e?.message || e).slice(0, 2000) });
    console.error(`[pageerror @${stageName}] ${e?.message || e}`);
  });
  note(`[browser] headless Chrome (${USE_GPU ? 'ANGLE/D3D11' : 'SwiftShader'}, ${VIEW.width}x${VIEW.height})`);
}
async function closeBrowser() {
  try { await context?.close(); } catch { /* ignore */ }
  try { await browser?.close(); } catch { /* ignore */ }
  browser = null; context = null;
}
async function waitLoaded(label) {
  const start = Date.now();
  let last = null;
  let lastLog = -1;
  while (Date.now() - start < BOOT_TIMEOUT) {
    last = await page.evaluate(() => {
      const app = window.__sandstrikeApp;
      return {
        loaded: !!(app && app.loaded), state: app ? app.state : null, hasDev: !!window.__sandstrike,
        fatal: !!document.querySelector('.fatal-screen'), pct: (document.querySelector('[data-load-pct]') || {}).textContent || null,
      };
    }).catch((e) => ({ evalError: String(e?.message || e) }));
    const elapsed = Date.now() - start;
    if (last.loaded) return { ...last, tookMs: elapsed };
    if (last.fatal) throw new Error(`fatal boot screen (${label}); pageerrors: ${pageErrors.map((e) => e.text).slice(0, 3).join(' | ') || 'none'}`);
    if (elapsed - lastLog >= 10000) { lastLog = elapsed; console.log(`[boot:${label}] ${(elapsed / 1000).toFixed(0)}s state=${last.state} pct=${last.pct}`); }
    await sleep(400);
  }
  throw new Error(`boot timeout after ${BOOT_TIMEOUT}ms (${label}); last=${JSON.stringify(last)}`);
}
async function bootPage(label) {
  const t = Date.now();
  await page.goto(pageUrl(), { waitUntil: 'domcontentloaded', timeout: 90000 });
  const loaded = await waitLoaded(label);
  await sleep(1200);
  return { label, ms: Date.now() - t, ...loaded };
}
async function reloadPage(label) {
  const t = Date.now();
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  const loaded = await waitLoaded(label);
  await sleep(1200);
  return { label, ms: Date.now() - t, ...loaded };
}
async function waitFor(description, fn, arg = null, timeout = 15000) {
  try { await page.waitForFunction(fn, arg, { timeout, polling: 120 }); return true; } catch (e) {
    throw new Error(`waitFor "${description}" timed out (${String(e?.message || e).split('\n')[0]})`);
  }
}
async function pageClick(scopeSelector, targetSelector) {
  const result = await page.evaluate(({ scope, target }) => {
    const scopeEl = scope ? document.querySelector(scope) : document;
    if (!scopeEl) return { clicked: false, reason: `scope ${scope} missing` };
    const visible = Array.from(scopeEl.querySelectorAll(target)).find((el) => {
      if (!el.isConnected || el.disabled) return false;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 1 && r.height > 1 && style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity || '1') > 0.05;
    });
    if (!visible) return { clicked: false, reason: `no visible ${target} inside ${scope || 'document'}` };
    visible.click();
    return { clicked: true };
  }, { scope: scopeSelector, target: targetSelector }).catch((e) => ({ clicked: false, reason: String(e?.message || e) }));
  await sleep(250);
  return result;
}
async function openSettings(scope) {
  const already = await page.evaluate((s) => !!document.querySelector(`[data-settings-scope="${s}"].is-open`), scope).catch(() => false);
  if (already) return { already: true };
  const clicked = await pageClick(`.screen--${scope === 'menu' ? 'menu' : 'pause'}`, '[data-action="focus-settings"]');
  if (!clicked.clicked) throw new Error(`could not open ${scope} settings: ${clicked.reason}`);
  await waitFor(`${scope} settings open`, (s) => !!document.querySelector(`[data-settings-scope="${s}"].is-open`), scope, 10000);
  return clicked;
}
async function closeSettings(scope) {
  const isOpen = await page.evaluate((s) => !!document.querySelector(`[data-settings-scope="${s}"].is-open`), scope).catch(() => false);
  if (!isOpen) return { already: true };
  const clicked = await pageClick(`[data-settings][data-settings-scope="${scope}"].is-open`, '[data-action="settings-close"]');
  if (!clicked.clicked) throw new Error(`could not close ${scope} settings: ${clicked.reason}`);
  await waitFor(`${scope} settings closed`, (s) => !document.querySelector(`[data-settings-scope="${s}"].is-open`), scope, 10000);
  return clicked;
}
/**
 * While a SYSTEM CONFIG overlay is open main.js holds the canvas (holdCanvas), so
 * postfx.update()/render are skipped and uGrain only refreshes after the overlay
 * closes. Assert the live renderer value by polling the uniform until the resumed
 * render loop has written it (intended hold-canvas behaviour, never a failure).
 */
async function waitUniformMatches(label, expected, timeout = 15000) {
  await waitFor(label, ({ expected: target }) => {
    const p = window.__sandstrike && window.__sandstrike.postfx;
    if (!p) return false;
    const u = p.grade && p.grade.uniforms && p.grade.uniforms.uGrain;
    return !!u && Math.abs(u.value - target) <= 1e-9;
  }, { expected }, timeout);
}
/** Close any open settings overlay and wait for the canvas/render loop to resume. */
async function resumeCanvas(scope) {
  await closeSettings(scope);
  await sleep(200);
}

// --- self-contained page-side functions ----------------------------------------
function pageReadState() {
  const s = window.__sandstrike || null;
  const p = s && s.postfx ? s.postfx : null;
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem('sandstrike.settings.v1') || 'null'); } catch { stored = 'unreadable'; }
  const scopeState = (scope) => {
    const root = document.querySelector(`[data-settings][data-settings-scope="${scope}"]`);
    const input = root ? root.querySelector('input[data-set="grain"]') : null;
    const readout = root ? root.querySelector('[data-value="grain"]') : null;
    const row = input ? input.closest('.set-row') : null;
    const label = row ? row.querySelector('.set-label') : null;
    return {
      overlay: !!root, open: !!(root && root.classList.contains('is-open')), input: !!input, readout: !!readout,
      min: input ? input.getAttribute('min') : null, max: input ? input.getAttribute('max') : null,
      step: input ? input.getAttribute('step') : null, value: input ? input.value : null,
      readoutText: readout ? String(readout.textContent || '').trim() : null,
      labelText: label ? String(label.textContent || '').replace(/\s+/g, ' ').trim() : null,
    };
  };
  let uniform = null;
  try {
    const u = p && p.grade && p.grade.uniforms && p.grade.uniforms.uGrain;
    uniform = u ? u.value : null;
  } catch { uniform = 'unreadable'; }
  return {
    state: s ? s.state : null, quality: s ? s.quality : null,
    settingsGrain: s && s.ui && s.ui.settings ? s.ui.settings.grain : undefined,
    hasPostfx: !!p, hasDevHook: !!(s && typeof s.setFilmGrain === 'function'),
    hasUiHook: !!(s && s.ui && typeof s.ui.setFilmGrain === 'function'),
    postfx: p ? {
      hasLevel: Number.isFinite(p.grainLevel), hasAmount: Number.isFinite(p.grainAmount),
      hasSetGrain: typeof p.setGrain === 'function', hasOverride: 'grainOverride' in p,
      level: p.grainLevel, amount: p.grainAmount, override: p.grainOverride,
    } : null,
    uniform, stored, menu: scopeState('menu'), pause: scopeState('pause'),
    grainEvents: Array.isArray(window.__grainProbeEvents) ? window.__grainProbeEvents.slice(-6) : null,
  };
}
function pageInstallEventTap() {
  const s = window.__sandstrike;
  window.__grainProbeEvents = [];
  if (!s || !s.bus || typeof s.bus.addEventListener !== 'function') return { ok: false, reason: 'dev bus missing' };
  s.bus.addEventListener('ui:settings', (event) => {
    const detail = (event && event.detail) || {};
    window.__grainProbeEvents.push({ grain: detail.grain, at: Math.round(performance.now()) });
    if (window.__grainProbeEvents.length > 40) window.__grainProbeEvents.shift();
  });
  return { ok: true };
}
/** Drive the shipped slider like a user drag: value + bubbling input event. */
function pageSetGrainSlider({ scope, percent }) {
  const root = document.querySelector(`[data-settings][data-settings-scope="${scope}"]`);
  if (!root) return { ok: false, reason: `overlay "${scope}" missing` };
  const input = root.querySelector('input[data-set="grain"]');
  if (!input) return { ok: false, reason: `grain slider missing in "${scope}"` };
  input.focus();
  input.value = String(percent);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return { ok: true, value: input.value };
}
/** Read the current uGrain uniform without forcing a render (hold-canvas aware). */
function pageReadUniform() {
  const p = window.__sandstrike && window.__sandstrike.postfx;
  if (!p) return { ok: false, reason: 'postfx missing' };
  const u = p.grade && p.grade.uniforms && p.grade.uniforms.uGrain;
  return { ok: true, uniform: u ? u.value : null, amount: p.grainAmount, level: p.grainLevel };
}
/** Set the factor through a chosen public path (dev hook or postfx) + optional override. */
function pageSetGrainLevel({ level, override, via }) {
  const s = window.__sandstrike;
  const p = s && s.postfx;
  if (!p) return { ok: false, reason: 'postfx missing' };
  if (override !== undefined) p.grainOverride = override;
  let returned;
  let used = 'dev-hook';
  try {
    if (via === 'postfx' || typeof s.setFilmGrain !== 'function') { used = 'postfx'; returned = p.setGrain(level); } else { returned = s.setFilmGrain(level); }
  } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  const u = p.grade && p.grade.uniforms && p.grade.uniforms.uGrain;
  return { ok: true, used, returned, level: p.grainLevel, amount: p.grainAmount, uniform: u ? u.value : null, override: p.grainOverride };
}

// --- node-side wrappers --------------------------------------------------------
async function readState(label = '') {
  const state = await page.evaluate(pageReadState).catch((e) => ({ evalError: String(e?.message || e) }));
  if (label) note(`[state:${label}] q=${state.quality} level=${state.postfx?.level} amount=${round(state.postfx?.amount)} uniform=${round(state.uniform)} ui=${state.settingsGrain} menu=${state.menu?.value}/${state.menu?.readoutText} pause=${state.pause?.value}/${state.pause?.readoutText} stored=${JSON.stringify(state.stored)}`);
  return state;
}
async function setSlider(scope, percent) {
  const r = await page.evaluate(pageSetGrainSlider, { scope, percent }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (!r.ok) throw new Error(`could not set ${scope} grain slider to ${percent}: ${r.reason || r.error}`);
  await sleep(260);
  return r;
}
const readUniform = () => page.evaluate(pageReadUniform).catch((e) => ({ ok: false, error: String(e?.message || e) }));
async function setGrainLevel(level, { override, via = 'dev-hook' } = {}) {
  const r = await page.evaluate(pageSetGrainLevel, { level, override, via }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  await sleep(220);
  return r;
}
async function setQuality(tier) {
  const r = await page.evaluate((value) => {
    const s = window.__sandstrike;
    if (!s || typeof s.setQuality !== 'function') return { ok: false, reason: 'setQuality missing' };
    const quality = s.setQuality(value);
    // Keep ui.settings.quality in sync like the real RENDER QUALITY buttons do:
    // the performance dev hook alone leaves the store stale, and the next
    // ui:settings grain emit would re-apply the stale tier from the UI store.
    const ui = s.ui && typeof s.ui.setQuality === 'function' ? s.ui.setQuality(value) : undefined;
    return { ok: true, quality, uiQuality: ui ?? s.quality };
  }, tier).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  await sleep(700);
  return r;
}
const resetOverride = () => page.evaluate(() => {
  const p = window.__sandstrike && window.__sandstrike.postfx;
  if (p) p.grainOverride = null;
}).catch(() => {});

// --- phases --------------------------------------------------------------------
async function hooksChecks() {
  const boot = await readState('boot');
  measurements.bootState = boot;
  const ok = !!(boot.hasPostfx && boot.postfx?.hasLevel && boot.postfx?.hasAmount && boot.postfx?.hasSetGrain && boot.postfx?.hasOverride && boot.hasDevHook && boot.hasUiHook && boot.settingsGrain !== undefined);
  record('grain-hooks', ok, { postfx: boot.postfx, hasDevHook: boot.hasDevHook, hasUiHook: boot.hasUiHook, settingsGrain: boot.settingsGrain });
  measurements.eventTap = await page.evaluate(pageInstallEventTap).catch((e) => ({ ok: false, reason: String(e?.message || e) }));

  // Tier defaults are measured, not hard-coded: amount at factor 1 per tier.
  await resetOverride();
  const high = await setGrainLevel(1, { override: null });
  const baseHigh = (await readState('tier-high')).postfx?.amount;
  await setQuality('lowest');
  await setGrainLevel(1, { override: null });
  const baseLowest = (await readState('tier-lowest')).postfx?.amount;
  await setQuality('high');
  await setGrainLevel(1, { override: null });
  const baseHighAgain = (await readState('tier-high-again')).postfx?.amount;
  measurements.tierDefaults = { high: baseHigh, lowest: baseLowest, highAgain: baseHighAgain, setterHigh: high };
  note(`[tiers] measured grain defaults: HIGH=${baseHigh} LOWEST=${baseLowest} HIGH=${baseHighAgain}`);
  if (!(baseHigh > 0) || !(baseLowest > 0) || !near(baseHigh, baseHighAgain, 1e-12)) throw new Error(`unusable per-tier grain defaults: ${JSON.stringify(measurements.tierDefaults)}`);
}

async function uiContractChecks() {
  const state = await readState('ui-contract');
  const good = (row) => !!(row.overlay && row.input && row.readout && row.min === '0' && row.max === '200' && row.step === '1' && row.value === '100' && row.readoutText === '100' && /film grain/i.test(row.labelText || ''));
  const menuOk = good(state.menu);
  const pauseOk = good(state.pause);
  record('grain-ui-contract', menuOk && pauseOk, { menu: state.menu, pause: state.pause });

  await openSettings('menu');
  const opened = await readState('menu-open');
  await shot('grain-menu-100.png');
  const baseHigh = measurements.tierDefaults.high;
  const storedOk = opened.stored === null || opened.stored === 'unreadable' || (opened.stored && (opened.stored.grain === undefined || opened.stored.grain === 1));
  const panelPass = !!(opened.menu.open && opened.settingsGrain === 1 && opened.postfx?.level === 1 && near(opened.postfx?.amount, baseHigh)
    && opened.menu.value === '100' && opened.menu.readoutText === '100' && opened.pause.value === '100' && opened.pause.readoutText === '100' && storedOk);
  // uGrain is only written by the render loop, which main.js holds while the
  // overlay is open: assert it once the canvas resumes (intended behaviour).
  await resumeCanvas('menu');
  await waitUniformMatches('menu closed → uGrain = tier default', baseHigh);
  const resumed = await readState('default-resumed');
  record('grain-default', panelPass && near(resumed.uniform, baseHigh), {
    settingsGrain: opened.settingsGrain, level: opened.postfx?.level, amount: round(opened.postfx?.amount),
    uniformAfterResume: round(resumed.uniform), tierDefault: round(baseHigh), menu: opened.menu, pause: opened.pause, stored: opened.stored,
  });
}

async function liveSliderChecks() {
  const baseHigh = measurements.tierDefaults.high;
  await resetOverride();
  await openSettings('menu');
  await setSlider('menu', 37);
  const state = await readState('slider-37');
  const expected = baseHigh * 0.37;
  const storedOk = !!(state.stored && near(state.stored.grain, 0.37));
  // "Live" while the panel is open = store + grainAmount; uGrain follows the
  // render loop, which main.js holds until the overlay closes.
  const liveWhileOpen = !!(near(state.settingsGrain, 0.37) && near(state.postfx?.level, 0.37) && near(state.postfx?.amount, expected) && storedOk);
  await resumeCanvas('menu');
  await waitUniformMatches('menu closed → uGrain = 37%', expected);
  const resumed = await readState('after-close-37');
  record('grain-slider-menu-live', liveWhileOpen && near(resumed.uniform, expected), {
    settingsGrain: state.settingsGrain, level: state.postfx?.level, amount: round(state.postfx?.amount),
    uniformAfterResume: round(resumed.uniform), expected: round(expected), stored: state.stored,
  });
  record('grain-panels-sync', !!(state.menu.value === '37' && state.menu.readoutText === '37' && state.pause.value === '37' && state.pause.readoutText === '37'), { menu: state.menu, pause: state.pause });
  record('grain-ui-settings-event', !!(Array.isArray(state.grainEvents) && state.grainEvents.some((e) => e && near(e.grain, 0.37))), { grainEvents: state.grainEvents, eventTap: measurements.eventTap });
}

async function zeroDoubleChecks() {
  const baseHigh = measurements.tierDefaults.high;
  await openSettings('menu');
  await setSlider('menu', 0);
  const zero = await readState('slider-0');
  await resumeCanvas('menu');
  await waitUniformMatches('menu closed → uGrain = 0', 0);
  const zeroResumed = await readState('after-close-0');
  record('grain-zero', !!(zero.postfx?.level === 0 && zero.postfx?.amount === 0 && near(zeroResumed.uniform, 0)
    && zero.menu.readoutText === '0' && zero.pause.readoutText === '0' && zero.stored && zero.stored.grain === 0), {
    level: zero.postfx?.level, amount: zero.postfx?.amount, uniformAfterResume: round(zeroResumed.uniform),
    readouts: [zero.menu.readoutText, zero.pause.readoutText], stored: zero.stored,
  });

  await openSettings('menu');
  await setSlider('menu', 200);
  const dbl = await readState('slider-200');
  const expected = baseHigh * 2;
  await resumeCanvas('menu');
  await waitUniformMatches('menu closed → uGrain = 2 × tier default', expected);
  const dblResumed = await readState('after-close-200');
  record('grain-double', !!(near(dbl.postfx?.level, 2) && near(dbl.postfx?.amount, expected)
    && near(dblResumed.uniform, expected) && dbl.menu.readoutText === '200' && dbl.pause.readoutText === '200' && dbl.stored && near(dbl.stored.grain, 2)), {
    level: dbl.postfx?.level, amount: round(dbl.postfx?.amount), uniformAfterResume: round(dblResumed.uniform),
    tierDefault: round(baseHigh), expectedDouble: round(expected), readouts: [dbl.menu.readoutText, dbl.pause.readoutText], stored: dbl.stored,
  });
}

async function devHookChecks() {
  const baseHigh = measurements.tierDefaults.high;
  await resetOverride();
  const hook = await setGrainLevel(0.5, { override: null });
  await waitUniformMatches('uGrain = 0.5 × tier default', baseHigh * 0.5);
  const hookUni = await readUniform();
  const state = await readState('devhook-0.5');
  const expected = baseHigh * 0.5;
  record('grain-devhook-set', !!(hook.ok && hook.used === 'dev-hook' && near(hook.returned, expected) && near(state.settingsGrain, 0.5)
    && near(state.postfx?.level, 0.5) && near(state.postfx?.amount, expected) && near(hookUni.uniform, expected)
    && state.menu.value === '50' && state.menu.readoutText === '50' && state.pause.value === '50' && state.pause.readoutText === '50' && state.stored && near(state.stored.grain, 0.5)), {
    returned: round(hook.returned), expected: round(expected), settingsGrain: state.settingsGrain, level: state.postfx?.level,
    uniform: round(hookUni.uniform), uniformNote: 'canvas active (no settings overlay) → render loop writes uGrain', stored: state.stored,
  });

  const over = await setGrainLevel(9, { override: null, via: 'postfx' });
  const under = await setGrainLevel(-5, { override: null, via: 'postfx' });
  const hookOver = await setGrainLevel(7, { override: null });
  await waitUniformMatches('uGrain = clamped max (2 × tier default)', baseHigh * 2);
  const clamped = await readState('clamp');
  record('grain-clamp', !!(over.ok && over.level === 2 && near(over.returned, baseHigh * 2) && under.ok && under.level === 0 && under.returned === 0
    && hookOver.ok && hookOver.level === 2 && near(hookOver.returned, baseHigh * 2) && near(clamped.settingsGrain, 2) && clamped.stored && near(clamped.stored.grain, 2)), {
    over: { level: over.level, returned: round(over.returned) }, under: { level: under.level, returned: under.returned },
    hookOver: { level: hookOver.level, returned: round(hookOver.returned) }, settingsGrain: clamped.settingsGrain, stored: clamped.stored,
  });

  await setGrainLevel(1, { override: null });
  // QA override precedence is a PostFX concern: use the direct postfx path so the
  // UI store stays at factor 1 and the assertion isolates the renderer behaviour.
  const pinned = await setGrainLevel(2, { override: 0.123, via: 'postfx' });
  await waitUniformMatches('uGrain = override 0.123', 0.123);
  const pinnedUni = await readUniform();
  const pinnedState = await readState('override-0.123');
  const zeroed = await setGrainLevel(2, { override: 0, via: 'postfx' });
  await waitUniformMatches('uGrain = override 0', 0);
  const zeroedUni = await readUniform();
  const restored = await setGrainLevel(2, { override: null, via: 'postfx' });
  await waitUniformMatches('uGrain = factor 2 after override cleared', baseHigh * 2);
  const restoredUni = await readUniform();
  const restoredState = await readState('override-null');
  record('grain-override', !!(pinned.ok && pinned.level === 2 && near(pinned.amount, 0.123) && near(pinnedUni.uniform, 0.123)
    && zeroed.ok && zeroed.amount === 0 && near(zeroedUni.uniform, 0)
    && restored.ok && restored.override === null && near(restored.amount, baseHigh * 2) && near(restoredUni.uniform, baseHigh * 2)
    && near(pinnedState.settingsGrain, 1) && near(restoredState.settingsGrain, 1)), {
    pinned: { level: pinned.level, amount: round(pinned.amount), uniformAfterFrame: round(pinnedUni.uniform) },
    zeroed: { amount: zeroed.amount, uniformAfterFrame: round(zeroedUni.uniform) },
    restored: { override: restored.override, amount: round(restored.amount), uniformAfterFrame: round(restoredUni.uniform) },
    expectedRestored: round(baseHigh * 2), settingsGrain: pinnedState.settingsGrain,
  });
  await resetOverride();
}

async function qualityFactorChecks() {
  const { high: baseHigh, lowest: baseLowest } = measurements.tierDefaults;
  await resetOverride();
  await openSettings('menu');
  await setSlider('menu', 150);
  await resumeCanvas('menu');
  await waitUniformMatches('factor 1.5 @HIGH → uGrain = 1.5 × HIGH default', baseHigh * 1.5);
  const atHigh = await readState('factor-high');
  await setQuality('lowest');
  await waitUniformMatches('factor 1.5 @LOWEST → uGrain = 1.5 × LOWEST default', baseLowest * 1.5);
  const atLowest = await readState('factor-lowest');
  await setQuality('high');
  await waitUniformMatches('factor 1.5 back @HIGH → uGrain = 1.5 × HIGH default', baseHigh * 1.5);
  const again = await readState('factor-high-again');
  const ok = !!(near(atHigh.postfx?.level, 1.5) && near(atHigh.postfx?.amount, baseHigh * 1.5) && near(atHigh.uniform, baseHigh * 1.5) && atHigh.stored && near(atHigh.stored.grain, 1.5) && atHigh.menu.value === '150'
    && near(atLowest.postfx?.level, 1.5) && near(atLowest.postfx?.amount, baseLowest * 1.5) && near(atLowest.uniform, baseLowest * 1.5) && atLowest.stored && near(atLowest.stored.grain, 1.5) && atLowest.menu.value === '150'
    && near(again.postfx?.level, 1.5) && near(again.postfx?.amount, baseHigh * 1.5) && near(again.uniform, baseHigh * 1.5) && again.menu.value === '150');
  record('grain-quality-factor', ok, {
    factor: 1.5, tierDefaults: { high: round(baseHigh), lowest: round(baseLowest) }, note: 'uGrain read after each quality rebuild while the canvas is active',
    high: { level: atHigh.postfx?.level, amount: round(atHigh.postfx?.amount), uniform: round(atHigh.uniform), expected: round(baseHigh * 1.5) },
    lowest: { level: atLowest.postfx?.level, amount: round(atLowest.postfx?.amount), uniform: round(atLowest.uniform), expected: round(baseLowest * 1.5) },
    highAgain: { level: again.postfx?.level, amount: round(again.postfx?.amount), uniform: round(again.uniform), expected: round(baseHigh * 1.5) },
    stored: again.stored,
  });
}

async function pausePanelChecks() {
  const baseHigh = measurements.tierDefaults.high;
  await resetOverride();
  const enter = await page.evaluate(() => {
    const s = window.__sandstrike;
    if (!s) return { ok: false, reason: 'dev hooks missing' };
    try { s.player.godMode = true; } catch { /* best effort */ }
    try { s.start(); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
    return { ok: true, state: s.state };
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (!enter.ok) throw new Error(`could not enter gameplay: ${enter.reason || enter.error}`);
  await waitFor('game playing', () => window.__sandstrike?.state === 'playing', null, 60000);
  await sleep(900);
  const paused = await page.evaluate(() => {
    const s = window.__sandstrike;
    try { s.player.godMode = true; } catch { /* best effort */ }
    try { s.pause(); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
    return { ok: true, state: s.state };
  }).catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (!paused.ok) throw new Error(`could not pause the run: ${paused.error}`);
  await waitFor('game paused', () => window.__sandstrike?.state === 'paused', null, 20000);
  await waitFor('pause screen active', () => !!document.querySelector('.screen--pause.is-active'), null, 15000);
  await sleep(400);
  measurements.pauseEnter = { enter, paused };

  await openSettings('pause');
  const before = await readState('pause-open');
  const mirrored = before.menu.value === '150' && before.pause.value === '150' && before.menu.readoutText === '150' && before.pause.readoutText === '150';
  await setSlider('pause', 24);
  const state = await readState('pause-slider-24');
  const expected = baseHigh * 0.24;
  await shot('grain-pause-24.png');
  // Close the overlay: the paused render loop resumes and writes uGrain again.
  await resumeCanvas('pause');
  await waitUniformMatches('paused + settings closed → uGrain = 24%', expected);
  const resumed = await readState('pause-after-close');
  const ok = !!(state.pause.open && state.pause.input && state.pause.min === '0' && state.pause.max === '200' && state.pause.step === '1' && mirrored
    && near(state.settingsGrain, 0.24) && near(state.postfx?.level, 0.24) && near(state.postfx?.amount, expected)
    && near(resumed.uniform, expected)
    && state.menu.value === '24' && state.menu.readoutText === '24' && state.pause.readoutText === '24' && state.stored && near(state.stored.grain, 0.24));
  record('grain-pause-panel', ok, {
    pauseOpen: state.pause.open, mirroredBeforeChange: mirrored, settingsGrain: state.settingsGrain, level: state.postfx?.level,
    amount: round(state.postfx?.amount), uniformAfterClose: round(resumed.uniform), expected: round(expected), menu: state.menu, pause: state.pause, stored: state.stored,
  });
}

async function persistenceChecks() {
  const baseHigh = measurements.tierDefaults.high;
  await resetOverride();
  measurements.reload = await reloadPage('reload');
  measurements.eventTapAfterReload = await page.evaluate(pageInstallEventTap).catch((e) => ({ ok: false, reason: String(e?.message || e) }));
  // Fresh boot on the menu: no overlay is open, so the render loop writes uGrain.
  await waitUniformMatches('reload menu → uGrain = 24%', baseHigh * 0.24);
  const state = await readState('after-reload');
  const expected = baseHigh * 0.24;
  const ok = !!(state.state === 'menu' && near(state.settingsGrain, 0.24) && near(state.postfx?.level, 0.24) && near(state.postfx?.amount, expected) && near(state.uniform, expected)
    && state.menu.value === '24' && state.menu.readoutText === '24' && state.pause.value === '24' && state.pause.readoutText === '24' && state.stored && near(state.stored.grain, 0.24));
  await openSettings('menu');
  await shot('grain-reload-24.png');
  record('grain-persist-reload', ok, {
    state: state.state, quality: state.quality, settingsGrain: state.settingsGrain, level: state.postfx?.level,
    amount: round(state.postfx?.amount), uniform: round(state.uniform), expected: round(expected), menu: state.menu, pause: state.pause, stored: state.stored, reloadMs: measurements.reload.ms,
  });
}

async function finalChecks() {
  const present = [];
  const missing = [];
  for (const name of SHOT_NAMES) {
    const info = await stat(resolve(OUT_DIR, name)).catch(() => null);
    if (info && info.isFile() && info.size > 2000) present.push({ name: `shots/${name}`, bytes: info.size });
    else missing.push(name);
  }
  record('grain-screenshots', missing.length === 0, { present, missing, expected: SHOT_NAMES });
  const warnings = consoleLog.filter((e) => e.type === 'warning').length;
  const errors = consoleErrors.length + pageErrors.length;
  record('grain-no-console-errors', errors === 0, {
    consoleErrorCount: consoleErrors.length, pageErrorCount: pageErrors.length, warningCount: warnings,
    consoleErrors: consoleErrors.slice(0, 10), pageErrors: pageErrors.slice(0, 6),
  }, errors === 0 ? `${warnings} warning(s) only` : `${errors} error/pageerror event(s)`);
}

async function guarded(label, fn) {
  const t = Date.now();
  stageName = label;
  try { await fn(); } catch (e) {
    stageErrors.push({ stage: label, error: String(e?.stack || e) });
    console.error(`[stage-fail] ${label}: ${String(e?.message || e)}`);
  }
  measurements.stageTimings = { ...(measurements.stageTimings || {}), [label]: Date.now() - t };
}

async function run() {
  await mkdir(OUT_DIR, { recursive: true });
  await ensureServer();
  note(`[probe] page ${pageUrl()}`);
  await launchBrowser();
  await guarded('boot', async () => {
    measurements.boot = await bootPage('boot#1');
    note(`[boot] loaded in ${measurements.boot.ms}ms (state=${measurements.boot.state}, devHooks=${measurements.boot.hasDev})`);
    if (!measurements.boot.loaded) throw new Error('boot did not reach loaded');
  });
  if (!measurements.boot?.loaded) throw new Error('boot failed — cannot continue');
  await guarded('hooks', hooksChecks);
  await guarded('ui-contract', uiContractChecks);
  await guarded('live-slider', liveSliderChecks);
  await guarded('zero-double', zeroDoubleChecks);
  await guarded('dev-hook', devHookChecks);
  await guarded('quality-factor', qualityFactorChecks);
  await guarded('pause-panel', pausePanelChecks);
  await guarded('persistence', persistenceChecks);
  await guarded('final', finalChecks);
}

function summarize() {
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log('\n============== FILM GRAIN PROBE SUMMARY ==============');
  for (const [id, name] of EXPECTED) {
    const row = results.find((r) => r.id === id);
    console.log(`[${row ? row.status : 'MISS'}] ${id.padEnd(26)} ${name}`);
  }
  console.log('-----------------------------------------------------');
  console.log(`assertions:  ${passed}/${EXPECTED.length} passed, ${failed} failed, ${EXPECTED.length - passed - failed} not reached`);
  console.log(`report:      shots/film-grain-probe.json`);
  console.log(`screenshots: ${screenshots.length} file(s) under shots/ (grain-*.png)`);
  console.log(`duration:    ${((Date.now() - T0) / 1000).toFixed(1)}s`);
  for (const e of stageErrors) console.log(`  - stage ${e.stage}: ${String(e.error).split('\n')[0]}`);
  for (const e of consoleErrors.slice(0, 8)) console.log(`  - [console @${e.stage}] ${e.text}`);
  for (const e of pageErrors.slice(0, 5)) console.log(`  - [pageerror @${e.stage}] ${e.text}`);
  console.log('=====================================================\n');
}

async function writeReport() {
  for (const [id] of EXPECTED) if (!recorded.has(id)) record(id, false, { reason: 'not reached — run aborted or an earlier phase failed' });
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  const report = {
    probe: 'film-grain-probe', version: 1,
    contract: 'film grain ([data-set="grain"] 0..200% in both SYSTEM CONFIG overlays / sandstrike.settings.v1.grain 0..2 / postfx.grainLevel|grainAmount|setGrain / grainOverride / __sandstrike.setFilmGrain / ui:settings.grain)',
    startedAt: new Date(T0).toISOString(), finishedAt: new Date().toISOString(), durationMs: Date.now() - T0,
    ok: failed === 0, baseUrl: BASE_URL, pageUrl: pageUrl(), viewport: VIEW, chrome: CHROME,
    renderer: USE_GPU ? 'ANGLE/D3D11' : 'SwiftShader',
    measurements, summary: { total: EXPECTED.length, passed, failed }, results, screenshots, stageErrors, notes,
    console: {
      errorCount: consoleErrors.length, pageErrorCount: pageErrors.length, warningCount: consoleLog.filter((e) => e.type === 'warning').length,
      errors: consoleErrors.slice(0, 30), pageErrors: pageErrors.slice(0, 20), sample: consoleLog.slice(-40),
    },
  };
  await writeFile(resolve(OUT_DIR, 'film-grain-probe.json'), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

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
  try { await stopServer(); } catch (e) { console.error('[server] stop failed:', String(e?.message || e)); }
  try {
    const report = await writeReport();
    summarize();
    if (report.summary.failed > 0 && exitCode === 0) exitCode = 1;
  } catch (e) {
    console.error('[report] failed to write shots/film-grain-probe.json:', String(e?.message || e));
    if (exitCode === 0) exitCode = 2;
  }
}
process.exitCode = exitCode;
