import * as THREE from 'three';
import { matrixFor, boxGeometryWorldUV, boxBatch } from '../core.js';
import { makeRNG } from '../../utils.js';

export const meta = { id: 'stall', kind: 'world', group: 'hero', label: '集市摊位 · MARKET STALL' };

/** Preview builder (stage/WebUI): applies the stage layout, then builds the model. */
export function build(ctx) {
  ctx.data.layout.stalls = [{ x: 0, z: 0, ry: 0 }];
  buildWorld(ctx);
}

/**
 * Map assembly builder: builds every instance from ctx.data.layout.
 *
 * Each stall is authored with an anchor `(x, z)` plus a Y rotation `ry` (v1 defaults are
 * all 0; the island map authors non-zero yaw). Every part is placed in stall-local space
 * and then rotated around the anchor, so the visual matches the rotated collision
 * footprint derived by the format adapter (`islandCollisionBoxes` rotates stall AABBs).
 * With `ry = 0` (every v1 outpost/test-range stall) the matrices are numerically
 * identical to the old unrotated builder — default visuals are unchanged.
 */
export function buildWorld(ctx) {
  const L = ctx.data.layout;
  const rng = makeRNG(661);
  for (const s of L.stalls) {
    const ry = Number.isFinite(s.ry) ? s.ry : 0;
    const cos = Math.cos(ry);
    const sin = Math.sin(ry);
    /** Stall-local (lx, lz) -> world position, rotated around the anchor (YXZ / three Y). */
    const wx = (lx, lz) => s.x + lx * cos + lz * sin;
    const wz = (lx, lz) => s.z - lx * sin + lz * cos;

    // counter + front panel
    boxBatch(ctx, 'wood', s.x, 0.55, s.z, 2.9, 0.14, 1.2, { tile: 1.5, ry });
    boxBatch(ctx, 'wood', wx(0, 0.55), 0.28, wz(0, 0.55), 2.9, 0.55, 0.1, { tile: 1.4, ry });
    boxBatch(ctx, 'wood', s.x, 0.3, s.z, 2.7, 0.42, 0.9, { tile: 1.5, ry });
    // posts
    for (const [lx, lz] of [[-1.55, -1.45], [1.55, -1.45], [-1.55, 1.45], [1.55, 1.45]]) {
      boxBatch(ctx, 'wood', wx(lx, lz), 1.3, wz(lx, lz), 0.13, 2.6, 0.13, { tile: 1.1, ry });
    }
    // cross beam + awning: flat cloth resting on the 2.60 m post tops / 2.62 m beam
    // (the old 0.3 rad pitch buried the front edge 0.34 m under the beam)
    boxBatch(ctx, 'wood', wx(0, 1.45), 2.56, wz(0, 1.45), 3.2, 0.12, 0.12, { tile: 1.3, ry });
    ctx.req.awnings.push({
      type: 'awning', x: s.x, y: 2.64, z: s.z, ry, w: 3.3, d: 3.0, key: 'awning', pitch: 0,
    });
    // goods
    for (let i = 0; i < 4; i++) {
      const lx = -1.0 + i * 0.62;
      const kind = i % 3;
      if (kind === 0) {
        const jar = new THREE.CylinderGeometry(0.13, 0.1, 0.3, 8);
        ctx.batcher.add('rust', jar, matrixFor(wx(lx, -0.1), 0.74, wz(lx, -0.1)));
        jar.dispose();
      } else if (kind === 1) {
        const basket = new THREE.CylinderGeometry(0.16, 0.13, 0.16, 8, 1, true);
        ctx.batcher.add('wood', basket, matrixFor(wx(lx, 0.12), 0.72, wz(lx, 0.12)));
        basket.dispose();
      } else {
        const g = boxGeometryWorldUV(0.3, 0.22, 0.24, 1);
        ctx.batcher.add('wood', g, matrixFor(wx(lx, 0), 0.74, wz(lx, 0), 0, ry + rng() * 0.5));
        g.dispose();
      }
    }
    // hanging rugs / posters on the back posts
    ctx.req.posters.push({
      x: wx(-1.45, -1.5), y: 1.8, z: wz(-1.45, -1.5), ry: Math.PI + ry,
      cell: 'travel', w: 1.0, h: 1.7,
    });
    ctx.req.lanterns.push({ x: wx(1.55, 1.45), y: 2.35, z: wz(1.55, 1.45), kind: 'warm', size: 0.24, hang: 2.5 });
  }
  // awnings posts hold the cloth — flagged in cloth pass by type
}
