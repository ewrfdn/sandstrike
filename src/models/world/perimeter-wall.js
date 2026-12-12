/**
 * SANDSTRIKE // modular outer perimeter wall bay (`perimeter-wall`).
 *
 * Standalone previewable & placeable 8 m desert fortress curtain-wall module, also used
 * by `boundary.js` (`buildWallRun`) to assemble the four enclosing walls of any desert
 * map (`outpost-07`, `test-range`) dynamically from `ctx.data.layout.boundary`.
 *
 * Fixes the legacy boundary defects:
 *   - Battlements / crenellations are embedded 3 cm into the stone coping (no 28 cm float).
 *   - Engaged pilasters sit solidly on grounded stone plinth bases and terminate in stone
 *     capitals meeting the top cornice (no floating bottoms or awkward top gaps).
 *   - Arrow slits are recessed stone-framed embrasures (never flat floating black boxes)
 *     and automatically omit bays occupied by staging signs or hanging site banners.
 */
import { boxBatch, boxGeometryWorldUV, matrixFor } from '../core.js';
import {
  addArrowSlit,
  addPilaster,
  addSeatedCrenellations,
  addStonePlinth,
  addVigaRow,
  bevelBox,
  makeLocalEmitter,
} from './arch-kit.js';

export const meta = {
  id: 'perimeter-wall',
  kind: 'world',
  group: 'architecture',
  label: '外围城墙 · PERIMETER WALL',
};

/** Default single-bay preview dimensions (metres). */
export const DEFAULT_BAY = Object.freeze({ len: 8.0, h: 6.6, d: 1.2 });

/**
 * Build ONE modular desert fortress wall bay in local coordinates transformed by
 * `(x, 0, z, ry)`. Local convention: bay runs along X (`-len/2 .. +len/2`),
 * inward courtyard face points toward `-Z`, outer desert face toward `+Z`.
 */
export function buildPerimeterWallBay(
  ctx,
  {
    x = 0,
    z = 0,
    ry = 0,
    len = DEFAULT_BAY.len,
    h = DEFAULT_BAY.h,
    d = DEFAULT_BAY.d,
    leftPilaster = true,
    rightPilaster = true,
    hasSlit = true,
    hasCrenels = true,
    plinthH = 1.16,
  } = {},
) {
  const base = matrixFor(x, 0, z, 0, ry, 0);
  const p = makeLocalEmitter(ctx, base);
  const cos = Math.cos(ry);
  const sin = Math.sin(ry);
  const toWorld = (lx, lz) => ({ x: x + lx * cos + lz * sin, z: z - lx * sin + lz * cos });
  const inNx = -sin;
  const inNz = -cos;

  const corniceBot = h - 0.30;
  const copingTop = h + 0.04;

  // 1. Grounded sandstone plinth + bevelled water-table cap (y = 0 .. plinthH)
  const plinthBodyH = plinthH - 0.12;
  p.box('stone', 0, plinthBodyH / 2, 0, len + 0.02, plinthBodyH, d + 0.28, { tile: 2.05 });
  p.bevel('stoneDark', 0, plinthBodyH + 0.06, 0, len + 0.04, 0.14, d + 0.34, { bevel: 0.02, tile: 1.9 });

  // 2. Main hand-troweled adobe curtain wall (embedded 2 cm into plinth & cornice -> zero seam)
  const wallBot = plinthH - 0.02;
  const wallH = corniceBot - wallBot + 0.04;
  p.box('adobe', 0, wallBot + wallH / 2, 0, len + 0.01, wallH, d, { tile: 2.6 });

  // 3. Mid-height subtle horizontal relief belt course on the inward face
  const beltY = Math.min(3.32, h * 0.5);
  p.bevel('adobeLight', 0, beltY, -(d / 2 + 0.015), len - 0.04, 0.14, 0.07, { bevel: 0.014, tile: 2.2 });

  // 4. Lower stone corbel strip + continuous bevelled stone coping cornice
  p.bevel('stoneDark', 0, corniceBot - 0.04, 0, len + 0.02, 0.14, d + 0.22, { bevel: 0.018, tile: 1.9 });
  p.bevel('stone', 0, (corniceBot + copingTop) / 2, 0, len + 0.04, copingTop - corniceBot, d + 0.34, {
    bevel: 0.022,
    tile: 2.0,
  });

  // 5. Engaged full-height pilasters (grounded stone base -> plaster shaft -> stone capital)
  const pilasterSlots = [];
  if (leftPilaster) pilasterSlots.push(-len / 2);
  if (rightPilaster) pilasterSlots.push(len / 2);
  for (const lx of pilasterSlots) {
    const wp = toWorld(lx, -d / 2);
    addPilaster(ctx, {
      x: wp.x,
      z: wp.z,
      nx: inNx,
      nz: inNz,
      width: 1.02,
      protrude: 0.22,
      plinthH,
      topY: corniceBot + 0.02,
    });
  }

  // 6. Recessed stone-framed arrow slit centered in the bay
  if (hasSlit && len >= 3.2) {
    const wp = toWorld(0, -d / 2);
    addArrowSlit(ctx, {
      x: wp.x,
      y: Math.max(plinthH + 1.5, h - 2.05),
      z: wp.z,
      nx: inNx,
      nz: inNz,
      slitW: 0.20,
      slitH: 0.96,
      frameW: 0.16,
    });
  }

  // 7. Projecting desert timber roof vigas just under the cornice
  if (len >= 3.0) {
    const inset = 1.25;
    const count = Math.max(2, Math.round((len - inset * 2) / 1.75) + 1);
    const vigaY = corniceBot - 0.38;
    const vigaLen = 0.34;
    for (let i = 0; i < count; i++) {
      const t = count > 1 ? i / (count - 1) : 0.5;
      const lx = -len / 2 + inset + t * (len - inset * 2);
      p.cyl('woodDark', lx, vigaY, -(d / 2 + 0.06), 0.072, 0.076, vigaLen, {
        radial: 7,
        tile: 1.2,
        rx: Math.PI / 2,
      });
      p.bevel('stoneDark', lx, vigaY, -(d / 2 + 0.015), 0.19, 0.19, 0.03, { bevel: 0.006, tile: 1.0 });
    }
  }

  // 8. Properly seated battlements / crenellations (embedded 3 cm into copingTop -> ZERO float!)
  if (hasCrenels && len >= 2.0) {
    const step = 2.4;
    const count = Math.max(1, Math.round(len / step));
    const actualStep = len / count;
    const merlonW = Math.min(1.42, actualStep * 0.56);
    const merlonD = 0.62;
    const merlonZ = -(d / 2 - merlonD / 2 - 0.06);
    const embed = 0.03;
    for (let i = 0; i < count; i++) {
      const lx = -len / 2 + (i + 0.5) * actualStep;
      const mh = 0.60 + ((i % 3) - 1) * 0.035;
      const capH = 0.11;
      const bodyH = mh - capH + embed;
      p.bevel('adobe', lx, copingTop - embed + bodyH / 2, merlonZ, merlonW, bodyH, merlonD, {
        bevel: 0.018,
        tile: 2.0,
      });
      p.bevel('stone', lx, copingTop + mh - capH / 2, merlonZ, merlonW + 0.08, capH, merlonD + 0.08, {
        bevel: 0.018,
        tile: 1.8,
      });
    }
  }
}

/**
 * Assemble one full perimeter wall run from `ctx.data.layout.boundary` out of modular bays.
 * Works dynamically for any map size (`outpost-07` 68.4 m walls, `test-range` 44.4 m walls).
 */
export function buildWallRun(ctx, b, { clearSignPositions = [] } = {}) {
  const horizontal = b.w > b.d;
  const totalLen = horizontal ? b.w : b.d;
  const thickness = horizontal ? b.d : b.w;
  const h = b.h;
  const plinthH = 1.16;

  // Determine wall-local yaw so local -Z always points INWARD toward the playable arena.
  // South wall (z > 0): inward is -Z -> ry = 0
  // North wall (z < 0): inward is +Z -> ry = PI
  // East wall  (x > 0): inward is -X -> ry = PI/2
  // West wall  (x < 0): inward is +X -> ry = -PI/2
  const ry = horizontal
    ? (b.z >= 0 ? 0 : Math.PI)
    : (b.x >= 0 ? Math.PI / 2 : -Math.PI / 2);

  // Corner towers overlap the wall ends by ~3.8 m on each side; keep modular bays strictly
  // inside the visible clear span and fill the short end-tucks seamlessly into the towers.
  const towerMargin = Math.min(3.8, totalLen * 0.15);
  const clearSpan = Math.max(8, totalLen - towerMargin * 2);
  // Pick an odd bay count near 8 m pitch so the central bay aligns on x=0 / z=0.
  let bayCount = Math.max(1, Math.round(clearSpan / 8.0));
  if (bayCount > 1 && bayCount % 2 === 0) bayCount -= 1;
  const bayLen = clearSpan / bayCount;
  const halfClear = clearSpan / 2;

  const isOccluded = (wx, wz) => clearSignPositions.some(
    (s) => Math.hypot(wx - s.x, wz - s.z) < (s.radius ?? 2.6),
  );

  // Modular main bays (shared pilasters emitted once per joint)
  for (let i = 0; i < bayCount; i++) {
    const along = -halfClear + (i + 0.5) * bayLen;
    const wx = horizontal ? b.x + along : b.x;
    const wz = horizontal ? b.z : b.z + along;
    const inwardX = horizontal ? wx : b.x - Math.sign(b.x || 1) * (thickness / 2);
    const inwardZ = horizontal ? b.z - Math.sign(b.z || 1) * (thickness / 2) : wz;
    buildPerimeterWallBay(ctx, {
      x: wx,
      z: wz,
      ry,
      len: bayLen,
      h,
      d: thickness,
      leftPilaster: true,
      rightPilaster: i === bayCount - 1,
      hasSlit: !isOccluded(inwardX, inwardZ),
      hasCrenels: true,
      plinthH,
    });
  }

  // Short end-join sections tucking cleanly behind/into the corner towers (solid backdrop + coping)
  const endLen = (totalLen - clearSpan) / 2;
  if (endLen > 0.2) {
    for (const side of [-1, 1]) {
      const along = side * (halfClear + endLen / 2);
      const wx = horizontal ? b.x + along : b.x;
      const wz = horizontal ? b.z : b.z + along;
      const ew = horizontal ? endLen + 0.04 : thickness;
      const ed = horizontal ? thickness : endLen + 0.04;
      addStonePlinth(ctx, wx, wz, ew, ed, plinthH, {
        extraW: horizontal ? 0 : 0.28,
        extraD: horizontal ? 0.28 : 0,
      });
      const wallBot = plinthH - 0.02;
      const wallH = h - 0.30 - wallBot + 0.04;
      boxBatch(ctx, 'adobe', wx, wallBot + wallH / 2, wz, ew, wallH, ed, { tile: 2.6 });
      bevelBox(ctx, 'stone', wx, h - 0.13, wz, horizontal ? ew : thickness + 0.34, 0.34, horizontal ? thickness + 0.34 : ed, {
        bevel: 0.02,
        tile: 2.0,
      });
    }
  }
}

/** Preview builder (stage/WebUI & editor placements): one standalone 8 m modular bay. */
export function build(ctx) {
  buildPerimeterWallBay(ctx, {
    x: 0,
    z: 0,
    ry: 0,
    len: DEFAULT_BAY.len,
    h: DEFAULT_BAY.h,
    d: DEFAULT_BAY.d,
    leftPilaster: true,
    rightPilaster: true,
    hasSlit: true,
    hasCrenels: true,
  });
}

/** Map assembly builder: builds every wall in `ctx.data.layout.boundary`. */
export function buildWorld(ctx) {
  for (const b of ctx.data.layout.boundary ?? []) {
    buildWallRun(ctx, b);
  }
}
