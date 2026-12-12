#!/usr/bin/env node
/**
 * SANDSTRIKE // deterministic offline bake.
 *
 * Generates the derived, code-authored assets that are too expensive to build on
 * every page load (tree impostor atlases, grass density/AO masks, ...). The
 * generators live in `tools/bake/targets/` and import the same `src/` code the
 * game uses, so a bake can never drift from the runtime layout.
 *
 *   node tools/bake/bake.mjs                 # bake every target
 *   node tools/bake/bake.mjs --only=smoke    # one target
 *   node tools/bake/bake.mjs --if-missing    # skip when the manifest is fresh
 *   node tools/bake/bake.mjs --check         # CI: fail when stale / missing
 *
 * Outputs `assets/baked/<target>/<input hash>/<file>` plus a manifest.
 * Freshness uses the version, parameters, generator sources and expected files.
 * Each machine can produce its own rendered bytes.
 *
 * The bake itself runs in headless Chrome (`bake.html`), because the future
 * impostor/mask targets need canvas + WebGL. Chrome resolution order:
 * `CHROME_PATH` env -> common Chrome/Edge install paths.
 */
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile, writeFile, mkdir, rename, rm, rmdir, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TARGETS } from './targets/index.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = resolve(ROOT, 'assets/baked');
const MANIFEST = join(OUT, 'manifest.json');

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const IF_MISSING = argv.includes('--if-missing');
const onlyArg = argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',').filter(Boolean)) : null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.bin': 'application/octet-stream',
};

/** Stable JSON so the input hash never depends on key insertion order. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function inputHash(target) {
  const hash = createHash('sha1').update(`${target.id}@${target.version}:${stableStringify(target.params ?? {})}`);
  for (const source of target.sources ?? []) {
    hash.update(source).update('\0').update(readFileSync(join(ROOT, source), 'utf8').replace(/\r\n/g, '\n'));
  }
  return hash.digest('hex');
}

function selected() {
  return TARGETS.filter((t) => !only || only.has(t.id));
}

async function readManifest() {
  try {
    return JSON.parse(await readFile(MANIFEST, 'utf8'));
  } catch {
    return null;
  }
}

function isFresh(target, entry, hash) {
  if (entry?.paramsHash !== hash || !Array.isArray(entry.files) || !entry.files.length) return false;
  const files = entry.files;
  if (target.outputs && !target.outputs.every((name) => files.some((f) => f?.key === `${target.id}/${name}`))) return false;
  return files.every((f) => {
    const info = typeof f?.path === 'string' && statSync(resolve(ROOT, f.path), { throwIfNoEntry: false });
    return info?.isFile() && f.bytes > 0 && info.size === f.bytes;
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    chromium.executablePath(),
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p)) || null;
}

async function startStaticServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const clean = normalize(join(ROOT, decodeURIComponent(url.pathname)));
      if (clean !== ROOT && !clean.startsWith(ROOT + sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const body = await readFile(clean);
      res.writeHead(200, {
        'Content-Type': MIME[extname(clean)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { server, port: server.address().port };
}

async function bake(targets) {
  const chrome = findChrome();
  if (!chrome) throw new Error('no Chrome/Edge found; set CHROME_PATH to a Chromium-based browser');

  const { server, port } = await startStaticServer();
  const browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-sandbox'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
    page.setDefaultTimeout(120_000);
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/tools/bake/bake.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__bakeReady === true, null, { timeout: 120_000 });
    const results = await page.evaluate((ids) => window.__runBake(ids), targets.map((t) => t.id));
    if (pageErrors.length) throw new Error(`bake page error: ${pageErrors.join(' | ')}`);
    return results;
  } finally {
    await browser.close();
    server.close();
  }
}

function formatBytes(n) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)} MB` : `${(n / 1024).toFixed(1)} KB`;
}

let targets = selected();
if (!targets.length) {
  console.error(`[bake] no target matched --only=${[...(only || [])].join(',')}`);
  process.exit(1);
}

const existing = await readManifest();
const hashes = new Map(targets.map((t) => [t.id, inputHash(t)]));
const stale = targets.filter((t) => !isFresh(t, existing?.targets?.[t.id], hashes.get(t.id)));

if (CHECK) {
  if (stale.length) {
    console.error(`[bake] stale targets: ${stale.map((t) => t.id).join(', ')} — run: npm run bake`);
    process.exit(1);
  }
  console.log(`[bake] up to date: ${targets.map((t) => t.id).join(', ')}`);
  process.exit(0);
}

if (IF_MISSING && !stale.length) {
  console.log(`[bake] up to date: ${targets.map((t) => t.id).join(', ')} (skip)`);
  process.exit(0);
}
if (IF_MISSING) targets = stale;

console.log(`\n  SANDSTRIKE // offline bake → ${OUT}`);
let results;
try {
  results = await bake(targets);
} catch (error) {
  if (IF_MISSING) {
    console.warn(`  ⚠ bake skipped: ${error.message}`);
    console.warn('    Available textures will be reused. Missing sets use the procedural fallback.');
    process.exit(0);
  }
  console.error(`  ✗ bake failed: ${error.message}`);
  process.exit(1);
}

await mkdir(OUT, { recursive: true });
const generatedAt = new Date().toISOString();
const entries = {};

async function atomicWrite(path, data) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, data);
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

for (const result of results) {
  const paramsHash = hashes.get(result.id);
  const dir = join(OUT, result.id, paramsHash);
  await mkdir(dir, { recursive: true });
  const entry = { version: result.version, paramsHash, generatedAt, files: [] };
  let total = 0;
  for (const file of result.files) {
    const bytes = Buffer.from(file.base64 || '', 'base64');
    const rel = `assets/baked/${result.id}/${paramsHash}/${file.name}`;
    await atomicWrite(resolve(ROOT, rel), bytes);
    entry.files.push({ path: rel, key: `${result.id}/${file.name}`, mime: file.mime, bytes: bytes.length });
    total += bytes.length;
  }
  entries[result.id] = entry;
  console.log(`  ├ ${result.id}  ${entry.files.length} file(s), ${formatBytes(total)}`);
}

// Only the short read/merge/rename needs a lock. Concurrent partial bakes may render independently.
const lock = `${MANIFEST}.lock`;
for (;;) {
  try {
    await mkdir(lock);
    break;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const info = await stat(lock).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 60_000) await rmdir(lock).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    else await new Promise((done) => setTimeout(done, 50));
  }
}
try {
  const latest = await readManifest();
  const manifest = { version: 1, generatedAt, targets: { ...latest?.targets, ...entries } };
  await atomicWrite(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
} finally {
  await rmdir(lock);
}
console.log(`  └ manifest ${MANIFEST}\n`);
