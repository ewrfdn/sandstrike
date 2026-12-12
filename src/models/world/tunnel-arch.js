/**
 * SANDSTRIKE // modular B-tunnel arcade arch bay (`tunnel-arch`).
 *
 * Standalone previewable & placeable desert tunnel arch centered at origin, complete
 * with dressed pier plinths, impost blocks, keystone, and an overhead timber roof
 * girder resting cleanly ON TOP of the stone crown (never slicing the arch curve).
 */
import { addArchMesh, matrixFor } from '../core.js';
import { makeLocalEmitter } from './arch-kit.js';

export const meta = {
  id: 'tunnel-arch',
  kind: 'world',
  group: 'architecture',
  label: '隧道拱 · TUNNEL ARCH',
};

const DEFAULT_TUNNEL_ARCH = Object.freeze({
  x: 0,
  z: 0,
  span: 5.6,
  height: 3.6,
  depth: 0.8,
  pierW: 0.22,
  rot: 0,
  style: 'stone',
});

/** Preview builder (stage/WebUI & editor placements): one grounded tunnel arch bay at origin. */
export function build(ctx) {
  const src = ctx.data?.layout?.tunnelArches?.[0] ?? DEFAULT_TUNNEL_ARCH;
  const a = { ...src, x: 0, z: 0, rot: 0, noCap: true };
  addArchMesh(ctx, a);
  const p = makeLocalEmitter(ctx, matrixFor(0, 0, 0, 0, 0, 0));
  const off = a.span / 2 - (a.pierW ?? 0.22) / 2;
  for (const s of [-1, 1]) {
    p.bevel('stoneDark', s * off, 0.19, 0, (a.pierW ?? 0.22) + 0.18, 0.38, a.depth + 0.18, {
      bevel: 0.016,
      tile: 1.75,
    });
  }
  // Overhead timber girder seated directly on the flat arch top (y = height + crown)
  const topY = a.height + (a.crown ?? 0.35);
  p.bevel('woodDark', 0, topY + 0.11, 0, a.span + 0.24, 0.22, 0.28, { bevel: 0.012, tile: 1.4 });
}

/**
 * Map assembly: catalog-only model — map tunnel arches are emitted by `architecture.js`
 * (`buildTunnel`) from `ctx.data.layout.tunnelArches`.
 */
export function buildWorld(ctx) {
  void ctx;
}
