/**
 * SANDSTRIKE // modular desert low cover wall (`low-wall`).
 *
 * Grounded stepped masonry footing, bevelled wall core, end-cap quoins, individually
 * bevelled coping slabs with subtle height jitter, and low grounded rubble chunks
 * (< 0.28 m tall so they never trigger horizontal cover/collider mismatches).
 *
 * Honours optional Y rotation `w.ry` (used on `island-01`) via local-space emission.
 */
import { matrixFor } from '../core.js';
import { makeRNG } from '../../utils.js';
import { makeLocalEmitter } from './arch-kit.js';

export const meta = {
  id: 'low-wall',
  kind: 'world',
  group: 'architecture',
  label: '矮墙 · LOW COVER WALL',
};

/** Build ONE low cover wall in its local `(w.x, 0, w.z, w.ry)` frame. */
export function buildLowWall(ctx, w, rng) {
  const isStone = w.surface === 'stone';
  const bodyKey = isStone ? 'stone' : 'adobe';
  const trimKey = isStone ? 'stoneDark' : 'stone';
  const ry = Number.isFinite(w.ry) ? w.ry : 0;
  const base = matrixFor(w.x, 0, w.z, 0, ry, 0);
  const p = makeLocalEmitter(ctx, base);

  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const wx = (lx, lz) => w.x + lx * cos + lz * sin;
  const wz = (lx, lz) => w.z - lx * sin + lz * cos;

  const along = w.w >= w.d;
  const length = along ? w.w : w.d;
  const thick = along ? w.d : w.w;

  // 1. Grounded stepped stone footing (y = 0 .. 0.24)
  const footH = Math.min(0.24, w.h * 0.25);
  p.bevel(trimKey, 0, footH / 2, 0, w.w + 0.08, footH, w.d + 0.08, { bevel: 0.016, tile: 1.8 });

  // 2. Main bevelled wall core rising cleanly from footing to coping bed
  const copeBedY = Math.max(footH + 0.12, w.h - 0.17);
  const coreH = copeBedY - footH + 0.02;
  p.bevel(bodyKey, 0, footH - 0.01 + coreH / 2, 0, w.w, coreH, w.d, {
    bevel: 0.018,
    tile: isStone ? 2.0 : 2.2,
  });

  // 3. Dressed end-cap corner quoins tying both wall ends together
  const endLen = Math.min(0.32, length * 0.18);
  for (const s of [-1, 1]) {
    const endOff = s * (length / 2 - endLen / 2 + 0.01);
    const ex = along ? endOff : 0;
    const ez = along ? 0 : endOff;
    p.bevel(
      trimKey,
      ex,
      footH + coreH / 2,
      ez,
      along ? endLen : thick + 0.05,
      coreH - 0.02,
      along ? thick + 0.05 : endLen,
      { bevel: 0.015, tile: 1.75 },
    );
  }

  // 4. Individually bevelled sandstone coping slabs along top (seated 2 cm into core)
  const count = Math.max(2, Math.round(length / 0.78));
  const segLen = length / count;
  for (let i = 0; i < count; i++) {
    const off = -length / 2 + (i + 0.5) * segLen;
    const cw = segLen - 0.04;
    const ch = 0.16 + rng() * 0.07;
    const lx = along ? off : 0;
    const lz = along ? 0 : off;
    const capKey = i % 3 === 1 ? trimKey : 'stone';
    p.bevel(
      capKey,
      lx,
      copeBedY - 0.015 + ch / 2,
      lz,
      along ? cw : thick + 0.10,
      ch,
      along ? thick + 0.10 : cw,
      { bevel: 0.018, tile: 1.55 },
    );
  }

  // 5. Low grounded rubble stones at wall end (height <= 0.24 m -> strictly grounded & non-blocking)
  if (rng() > 0.35) {
    const rH = 0.18 + rng() * 0.06;
    const endSign = rng() > 0.5 ? 1 : -1;
    const rxOff = along ? endSign * (w.w / 2 + 0.20) : 0;
    const rzOff = along ? 0 : endSign * (w.d / 2 + 0.20);
    p.bevel('stoneDark', rxOff, rH / 2, rzOff, 0.34, rH, Math.min(0.46, thick * 0.72), {
      bevel: 0.018,
      tile: 1.2,
      ry: (rng() - 0.5) * 0.28,
    });
  }

  if (rng() > 0.5) {
    const lx = 0;
    const lz = along ? w.d / 2 + 0.52 : 0;
    ctx.req.decals.push({
      x: wx(lx, lz),
      y: 0.03,
      z: wz(lx, lz),
      rx: -Math.PI / 2,
      ry,
      cell: 'grime',
      w: 1.8,
      h: 1.8,
      opacity: 0.52,
    });
  }
}

/** Preview builder (stage/WebUI & editor placements): one standalone stone low wall at origin. */
export function build(ctx) {
  buildLowWall(ctx, { x: 0, z: 0, w: 4.0, d: 0.7, h: 1.25, surface: 'stone' }, makeRNG(2024));
}

/** Map assembly builder: builds every instance from `ctx.data.layout.lowWalls`. */
export function buildWorld(ctx) {
  const L = ctx.data.layout;
  const rng = makeRNG(2024);
  for (const w of L.lowWalls ?? []) {
    buildLowWall(ctx, w, rng);
  }
}
