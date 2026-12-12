/**
 * Browser side of the offline bake harness (loaded by `bake.mjs` in headless
 * Chrome). Targets are plain modules under `./targets/`; each one returns raw
 * file bytes, which are base64-encoded here and written by the Node CLI.
 *
 * Keep this file dependency-free: it is the bridge between Node and Chrome.
 */
import { TARGETS } from './targets/index.mjs';

const status = document.getElementById('status');
const setStatus = (text) => {
  if (status) status.textContent = text;
};

function toBase64(bytes) {
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

window.__runBake = async (ids) => {
  const results = [];
  for (const id of ids) {
    const target = TARGETS.find((t) => t.id === id);
    if (!target) throw new Error(`unknown bake target: ${id}`);
    setStatus(`baking ${id}...`);
    const files = await target.build(target.params ?? {});
    results.push({
      id,
      version: target.version,
      params: target.params ?? {},
      files: (files || []).map((file) => ({
        name: file.name,
        mime: file.mime || 'application/octet-stream',
        base64: toBase64(file.bytes),
      })),
    });
  }
  setStatus('done');
  return results;
};

window.__bakeReady = true;
