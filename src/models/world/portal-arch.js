/**
 * SANDSTRIKE // modular stone portal arch (`portal-arch`).
 *
 * Standalone previewable & placeable desert stone portal archway with dressed pier
 * plinths, impost capitals, proud keystone, and bevelled cornice cap.
 */
import { addArchMesh, matrixFor } from '../core.js';
import { makeLocalEmitter } from './arch-kit.js';

export const meta = {
  id: 'portal-arch',
  kind: 'world',
  group: 'architecture',
  label: '中门侧拱 · PORTAL ARCH',
};

/** Preview builder (stage/WebUI & editor placements): one grounded stone portal arch at origin. */
export function build(ctx) {
  const a = { x: 0, z: 0, span: 6.0, height: 4.4, depth: 1.6, pierW: 0.3, rot: 0, style: 'stone' };
  addArchMesh(ctx, a);
  const base = matrixFor(0, 0, 0, 0, 0, 0);
  const p = makeLocalEmitter(ctx, base);
  const off = a.span / 2 - a.pierW / 2;
  for (const s of [-1, 1]) {
    p.bevel('stone', s * off, 0.22, 0, a.pierW + 0.24, 0.44, a.depth + 0.24, { bevel: 0.02, tile: 1.8 });
    p.bevel('stoneDark', s * off, 0.48, 0, a.pierW + 0.30, 0.10, a.depth + 0.30, { bevel: 0.016, tile: 1.7 });
  }
}

/**
 * Map assembly: catalog-only model — map portal arches are emitted by `mid-wall.js`
 * (`buildMidWall`) from `ctx.data.layout.arches` (`arch.kind !== 'shopPass'`).
 */
export function buildWorld(ctx) {
  void ctx;
}
