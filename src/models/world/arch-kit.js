/**
 * SANDSTRIKE // shared desert architectural masonry & joinery kit.
 *
 * Supplies reusable, physically-connected architectural sub-assemblies shared across
 * the modular desert buildings (`perimeter-wall`, `corner-tower`, `watchtower`,
 * `mid-wall`, `mid-gate`, `bazaar-shop`, `warehouse`, `low-wall`, `site-arch`):
 *
 *   - `bevelBox`: bevelled stone/timber/adobe trim block whose outer bounds equal (w,h,d)
 *   - `localPart`: helper emitting bevelled or plain boxes inside an arbitrary local frame
 *   - `addStonePlinth`: grounded stone plinth with bevelled water-table cap
 *   - `addPilaster`: full-height wall buttress (grounded stone base + plaster shaft + stone cap)
 *   - `addQuoinColumn`: grounded alternating sandstone corner quoins (zero floating gap)
 *   - `addSeatedCrenellations`: parapet merlons embedded 2 cm into the coping + bevelled caps
 *   - `addArrowSlit`: recessed stone-framed loophole / embrasure flush to the wall face
 *   - `addVigaRow`: projecting desert timber roof-beam ends with dark wall collars
 *   - `addArchTrim`: stone impost capitals, proud keystone and full-width bevelled arch cap
 *
 * Every assembly anchors strictly to its supporting surface (no floating merlons,
 * quoins, brackets or frames).
 */
import * as THREE from 'three';
import {
  boxBatch,
  boxGeometryWorldUV,
  faceRotation,
  matrixFor,
} from '../core.js';
import { cylGeo, emit, plateGeo, put } from './detail.js';

/** Bevelled masonry/timber block whose finished outer size equals exactly (w, h, d). */
export function bevelBox(
  ctx,
  key,
  x,
  y,
  z,
  w,
  h,
  d,
  { bevel = 0.024, tile = 2.0, rx = 0, ry = 0, rz = 0, uvOffset = null } = {},
) {
  const b = Math.max(0.004, Math.min(bevel, w * 0.22, h * 0.22, d * 0.22));
  const geo = plateGeo(w - 2 * b, h - 2 * b, d, { bevel: b, tile });
  put(ctx, key, geo, x, y, z, rx, ry, rz, uvOffset ? { uvOffset } : undefined);
}

/** Add a bevelled block resting on `y0` (occupies `[y0, y0 + h]`). */
export function baseBevelBox(ctx, key, x, z, w, h, d, opts = {}) {
  const y0 = opts.y0 ?? 0;
  bevelBox(ctx, key, x, y0 + h / 2, z, w, h, d, opts);
}

/**
 * Create a local-space emitter bound to a world `base` Matrix4.
 * Calling `p.bevel(...)` or `p.box(...)` places parts cleanly in wall/facade coordinates.
 */
export function makeLocalEmitter(ctx, base) {
  return {
    bevel(key, lx, ly, lz, w, h, d, { bevel = 0.018, tile = 1.8, rx = 0, ry = 0, rz = 0 } = {}) {
      const b = Math.max(0.003, Math.min(bevel, w * 0.24, h * 0.24, d * 0.24));
      const geo = plateGeo(w - 2 * b, h - 2 * b, d, { bevel: b, tile });
      const m = matrixFor(lx, ly, lz, rx, ry, rz);
      m.premultiply(base);
      emit(ctx, key, geo, m);
    },
    box(key, lx, ly, lz, w, h, d, { tile = 1.8, rx = 0, ry = 0, rz = 0 } = {}) {
      const geo = boxGeometryWorldUV(w, h, d, tile);
      const m = matrixFor(lx, ly, lz, rx, ry, rz);
      m.premultiply(base);
      emit(ctx, key, geo, m);
    },
    cyl(key, lx, ly, lz, rTop, rBottom, h, { radial = 8, tile = 1.4, rx = 0, ry = 0, rz = 0 } = {}) {
      const geo = cylGeo(rTop, rBottom, h, { radial, tile });
      const m = matrixFor(lx, ly, lz, rx, ry, rz);
      m.premultiply(base);
      emit(ctx, key, geo, m);
    },
  };
}

/**
 * Grounded stepped sandstone plinth (y = 0 .. h) topped with a bevelled water-table cap.
 * `extraW` / `extraD` specify how far the stone projects past the wall footprint.
 */
export function addStonePlinth(
  ctx,
  x,
  z,
  w,
  d,
  h = 1.15,
  { extraW = 0.24, extraD = 0.24, capH = 0.12, tile = 2.0, ry = 0 } = {},
) {
  const bodyH = Math.max(0.15, h - capH);
  boxBatch(ctx, 'stone', x, bodyH / 2, z, w + extraW, bodyH, d + extraD, { tile, ry });
  bevelBox(ctx, 'stoneDark', x, bodyH + capH / 2 - 0.01, z, w + extraW + 0.06, capH + 0.02, d + extraD + 0.06, {
    bevel: 0.022,
    tile: tile * 0.9,
    ry,
  });
}

/**
 * Full-height engaged fortress pilaster / wall buttress:
 *   - grounded stepped stone base (`0 .. plinthH + 0.06`) proud of the wall plinth
 *   - plaster shaft (`adobeLight`) seamlessly meeting base below and capital above
 *   - bevelled sandstone capital / corbel (`topY - 0.26 .. topY + 0.02`) supporting the coping
 */
export function addPilaster(
  ctx,
  {
    x,
    z,
    nx,
    nz,
    width = 1.04,
    protrude = 0.24,
    plinthH = 1.15,
    topY = 6.32,
    shaftKey = 'adobeLight',
  },
) {
  const ry = faceRotation(nx, nz);
  const base = matrixFor(x, 0, z, 0, ry, 0);
  const p = makeLocalEmitter(ctx, base);
  const embed = 0.08;
  const totalD = protrude + embed;
  const centerZ = protrude / 2 - embed / 2;

  // Grounded stone plinth base (stands 4 cm proud of wall plinth so no coplanar z-fight)
  const baseH = plinthH + 0.04;
  p.bevel('stone', 0, baseH / 2, centerZ + 0.02, width + 0.14, baseH, totalD + 0.06, { bevel: 0.02, tile: 1.9 });
  p.bevel('stoneDark', 0, baseH + 0.05, centerZ + 0.03, width + 0.20, 0.11, totalD + 0.10, { bevel: 0.02, tile: 1.8 });

  // Mid shaft cleanly spanning from base cap to capital underside
  const capH = 0.24;
  const shaftBot = baseH + 0.08;
  const shaftTop = topY - capH + 0.02;
  if (shaftTop > shaftBot + 0.1) {
    p.bevel(shaftKey, 0, (shaftBot + shaftTop) / 2, centerZ, width, shaftTop - shaftBot, totalD, {
      bevel: 0.018,
      tile: 2.3,
    });
  }

  // Stepped sandstone capital meeting the wall cornice
  p.bevel('stoneDark', 0, topY - capH * 0.62, centerZ + 0.02, width + 0.12, capH * 0.45, totalD + 0.06, {
    bevel: 0.018,
    tile: 1.8,
  });
  p.bevel('stone', 0, topY - capH * 0.18, centerZ + 0.04, width + 0.22, capH * 0.52, totalD + 0.10, {
    bevel: 0.02,
    tile: 1.8,
  });
}

/**
 * Grounded alternating sandstone corner quoins (long/short staggered courses).
 * Spans strictly from `y0` (default `0` or plinth top) up to `y1` with ZERO floating gap.
 */
export function addQuoinColumn(
  ctx,
  {
    cornerX,
    cornerZ,
    sx,
    sz,
    y0 = 0,
    y1 = 5.0,
    courseH = 0.46,
    longLen = 0.56,
    shortLen = 0.34,
    protrude = 0.09,
    key = 'stone',
    altKey = 'stoneDark',
  },
) {
  const span = y1 - y0;
  if (span <= 0.1) return;
  const count = Math.max(2, Math.round(span / courseH));
  const h = span / count;
  for (let i = 0; i < count; i++) {
    const even = i % 2 === 0;
    const wx = even ? longLen : shortLen;
    const wz = even ? shortLen : longLen;
    // Outer corner sits `protrude` past the adobe corner; block extends inward into wall
    const cx = cornerX + sx * (protrude - wx / 2);
    const cz = cornerZ + sz * (protrude - wz / 2);
    const cy = y0 + (i + 0.5) * h;
    bevelBox(ctx, i % 3 === 1 ? altKey : key, cx, cy, cz, wx, h - 0.008, wz, {
      bevel: 0.018,
      tile: 1.85,
    });
  }
}

/**
 * Seated parapet crenellations / battlements:
 * Every merlon starts 0.03 m INSIDE the supporting coping (`baseY - 0.03`) so it is
 * physically locked to the parapet and can never float, and carries a bevelled stone cap.
 */
export function addSeatedCrenellations(
  ctx,
  {
    axis = 'x',
    start,
    end,
    fixedCoord,
    baseY,
    step = 2.4,
    merlonLen = 1.38,
    merlonH = 0.62,
    merlonDepth = 0.62,
    capH = 0.11,
    bodyKey = 'adobe',
    capKey = 'stone',
    varyH = 0.04,
  },
) {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const span = hi - lo;
  if (span < merlonLen * 0.5) return;
  const count = Math.max(1, Math.floor(span / step) + 1);
  const actualStep = count > 1 ? span / (count - 1) : 0;
  const embed = 0.03;

  for (let i = 0; i < count; i++) {
    const pos = count > 1 ? lo + i * actualStep : (lo + hi) * 0.5;
    const h = merlonH + ((i % 3) - 1) * varyH;
    const bodyH = h - capH + embed;
    const bodyY = baseY - embed + bodyH / 2;
    const capY = baseY + h - capH / 2;
    const x = axis === 'x' ? pos : fixedCoord;
    const z = axis === 'x' ? fixedCoord : pos;
    const bw = axis === 'x' ? merlonLen : merlonDepth;
    const bd = axis === 'x' ? merlonDepth : merlonLen;
    bevelBox(ctx, bodyKey, x, bodyY, z, bw, bodyH, bd, { bevel: 0.018, tile: 2.0 });
    bevelBox(ctx, capKey, x, capY, z, bw + 0.08, capH, bd + 0.08, { bevel: 0.018, tile: 1.8 });
  }
}

/**
 * Stone-framed desert fortress arrow slit / loophole, flush-mounted to the wall face.
 * `(x, y, z)` lies directly on the wall surface; `(nx, nz)` is the outward wall normal.
 */
export function addArrowSlit(
  ctx,
  { x, y, z, nx, nz, slitW = 0.20, slitH = 0.96, frameW = 0.16, frameKey = 'stoneDark' },
) {
  const ry = faceRotation(nx, nz);
  const base = matrixFor(x, y, z, 0, ry, 0);
  const p = makeLocalEmitter(ctx, base);

  // Dark loophole core embedded slightly into wall face (zero air gap)
  p.box('dark', 0, 0, 0.006, slitW + 0.04, slitH + 0.02, 0.06, { tile: 1 });
  // Chamfered sandstone jambs flanking the opening
  for (const s of [-1, 1]) {
    p.bevel(frameKey, s * (slitW / 2 + frameW / 2), 0, 0.025, frameW, slitH + 0.04, 0.11, {
      bevel: 0.014,
      tile: 1.6,
    });
  }
  // Heavy sandstone sill & lintel
  const capW = slitW + frameW * 2 + 0.14;
  p.bevel('stone', 0, slitH / 2 + 0.09, 0.04, capW, 0.16, 0.16, { bevel: 0.016, tile: 1.6 });
  p.bevel('stone', 0, -(slitH / 2 + 0.08), 0.055, capW + 0.04, 0.14, 0.19, { bevel: 0.016, tile: 1.6 });
}

/**
 * Projecting desert adobe timber beam ends (vigas) along a wall face.
 * Runs along X (normal ±Z) or along Z (normal ±X), anchored inside the wall.
 */
export function addVigaRow(
  ctx,
  {
    axis = 'x',
    start,
    end,
    fixedFace,
    y,
    normalSign = 1,
    step = 1.65,
    radius = 0.075,
    protrude = 0.24,
    key = 'woodDark',
  },
) {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const span = hi - lo;
  if (span < 0.2) return;
  const count = Math.max(1, Math.floor(span / step) + 1);
  const actualStep = count > 1 ? span / (count - 1) : 0;
  const embed = 0.14;
  const len = protrude + embed;
  const offset = normalSign * (protrude / 2 - embed / 2);

  for (let i = 0; i < count; i++) {
    const pos = count > 1 ? lo + i * actualStep : (lo + hi) * 0.5;
    if (axis === 'x') {
      const geo = cylGeo(radius * 0.94, radius, len, { radial: 7, tile: 1.2 });
      put(ctx, key, geo, pos, y, fixedFace + offset, Math.PI / 2, 0, 0);
      // Small shadow collar ring flush to the plaster exit
      const collar = plateGeo(radius * 2.5, radius * 2.5, 0.03, { bevel: 0.006, tile: 1.0 });
      put(ctx, 'stoneDark', collar, pos, y, fixedFace + normalSign * 0.015);
    } else {
      const geo = cylGeo(radius * 0.94, radius, len, { radial: 7, tile: 1.2 });
      put(ctx, key, geo, fixedFace + offset, y, pos, 0, 0, Math.PI / 2);
      const collar = plateGeo(0.03, radius * 2.5, radius * 2.5, { bevel: 0.006, tile: 1.0 });
      put(ctx, 'stoneDark', collar, fixedFace + normalSign * 0.015, y, pos);
    }
  }
}

/**
 * Architectural stone trim for an extruded arch (impost blocks, keystone, cornice cap).
 * Operates in the arch's local frame (`a.x, a.y, a.z, a.rot`) so rotated arches match.
 */
export function addArchTrim(ctx, a, { withCap = true, withPlinths = false } = {}) {
  const span = a.span;
  const height = a.height;
  const depth = a.depth;
  const pierW = a.pierW ?? 0.3;
  const crown = a.crown ?? 0.35;
  const radius = Math.max(0.2, span / 2 - pierW);
  const springY = Math.max(0.6, height - radius);
  const key = a.style === 'adobe' ? 'adobeLight' : 'stone';
  const trimKey = a.style === 'adobe' ? 'stone' : 'stoneDark';
  const base = matrixFor(a.x, a.y ?? 0, a.z, 0, a.rot ?? 0, 0);
  const p = makeLocalEmitter(ctx, base);

  // Moulded impost capitals at the arch spring line on both piers
  if (pierW >= 0.16) {
    const off = span / 2 - pierW / 2;
    for (const s of [-1, 1]) {
      p.bevel(trimKey, s * off, springY, 0, pierW + 0.14, 0.18, depth + 0.14, { bevel: 0.018, tile: 1.7 });
      if (withPlinths) {
        p.bevel('stone', s * off, 0.24, 0, pierW + 0.28, 0.48, depth + 0.28, { bevel: 0.022, tile: 1.8 });
        p.bevel('stoneDark', s * off, 0.51, 0, pierW + 0.34, 0.10, depth + 0.34, { bevel: 0.016, tile: 1.7 });
      }
    }
  }

  // Proud keystone accent centred on the crown of the arch curve
  if (a.style !== 'adobe') {
    const ksH = Math.min(0.42, crown + 0.08);
    p.bevel(trimKey, 0, height + crown * 0.42, 0, 0.34, ksH, depth + 0.12, { bevel: 0.018, tile: 1.6 });
  }

  // Full-width bevelled cornice cap across the top of free-standing / portal arches
  if (withCap && a.style !== 'adobe') {
    const topY = height + crown;
    p.bevel(key, 0, topY + 0.10, 0, span + 0.22, 0.20, depth + 0.22, { bevel: 0.022, tile: 1.9 });
  }
}
