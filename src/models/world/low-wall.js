import { baseBox, boxBatch } from '../core.js';
import { makeRNG } from '../../utils.js';

export const meta = { id: 'low-wall', kind: 'world', group: 'architecture', label: '矮墙 · LOW COVER WALL' };

/** Preview builder (stage/WebUI): applies the stage layout, then builds the model. */
export function build(ctx) {
  ctx.data.layout.lowWalls = [{ x: 0, z: 0, w: 4.0, d: 0.7, h: 1.25, surface: 'stone' }];
  buildWorld(ctx);
}

/**
 * Map assembly builder: builds every instance from ctx.data.layout.
 * Moved verbatim from world.js buildLowWalls().
 *
 * A low wall is authored as an anchor `(x, z)` plus `w` / `d` / `h` and an optional Y
 * rotation `ry`. The v1 outpost/test-range entries carry no `ry` (built exactly as
 * before); the island map authors non-zero `ry` and the adapter's collision footprint
 * already rotates the AABB — the coping stones and rubble below are placed in wall-local
 * space and rotated around the anchor so the visual matches that footprint.
 */
export function buildWorld(ctx) {
  const L = ctx.data.layout;
  const rng = makeRNG(2024);
  for (const w of L.lowWalls) {
    const key = w.surface === 'stone' ? 'stone' : 'adobe';
    const ry = Number.isFinite(w.ry) ? w.ry : 0;
    const cos = Math.cos(ry);
    const sin = Math.sin(ry);
    /** Wall-local (lx, lz) -> world position, rotated around the anchor (three Y / YXZ). */
    const wx = (lx, lz) => w.x + lx * cos + lz * sin;
    const wz = (lx, lz) => w.z - lx * sin + lz * cos;

    baseBox(ctx, key, w.x, w.z, w.w, w.h - 0.18, w.d, { tile: w.surface === 'stone' ? 2.0 : 2.2, ry });
    // irregular coping stones along the top
    const along = w.w > w.d;
    const length = along ? w.w : w.d;
    const count = Math.max(2, Math.round(length / 0.72));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const off = -length / 2 + t * length;
      const cw = length / count - 0.05;
      const ch = 0.14 + rng() * 0.12;
      const lx = along ? off : 0;
      const lz = along ? 0 : off;
      boxBatch(
        ctx, key, wx(lx, lz), w.h - 0.18 + ch / 2, wz(lx, lz),
        along ? cw : w.d + 0.1, ch, along ? w.d + 0.1 : cw,
        { tile: 1.4, ry },
      );
    }
    // broken brick ends & rubble
    if (rng() > 0.4) {
      boxBatch(ctx, 'stone', wx(w.w / 2 + 0.25, 0), 0.16, wz(w.w / 2 + 0.25, 0), 0.4, 0.3, w.d * 0.8, { tile: 1.2, ry });
    }
    if (rng() > 0.5) {
      const lx = 0;
      const lz = along ? w.d / 2 + 0.55 : 0;
      ctx.req.decals.push({
        x: wx(lx, lz), y: 0.03, z: wz(lx, lz), rx: -Math.PI / 2, ry, cell: 'grime',
        w: 1.8, h: 1.8, opacity: 0.55,
      });
    }
  }
}
