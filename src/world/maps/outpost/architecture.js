/**
 * SANDSTRIKE // sandstorm protocol — static architecture assembly.
 *
 * Split verbatim out of src/world.js (ensureBatches / buildTunnel /
 * buildArchitecture). The per-model builders live under src/models/world/ and
 * read their layout from `ctx.data.layout`; only the B-tunnel dressing below
 * (roof panels, timber beams/posts, parapet, portal headers, hanging cloth,
 * stencils) stays here because it composes the corridor around `tunnelArches`.
 *
 * Map editor v2: the editable architecture builders honour `ctx.options.skipBuilders`
 * (the editor rebuilds those instances itself); the fixed procedural structures
 * (`buildBoundary` / `buildMidWall` / `buildColonnade` / `buildTunnel`) always build.
 */
import { addArchMesh, baseBox, boxBatch, makeSign } from '../../../models/core.js';
import { bevelBox } from '../../../models/world/arch-kit.js';
import { ensureBatches } from '../../shared/batches.js';
import { buildBoundary } from '../../../models/world/boundary.js';
import { buildMidWall } from '../../../models/world/mid-wall.js';
import { buildWorld as buildBazaarRows } from '../../../models/world/bazaar-shop.js';
import { buildWorld as buildWarehouseBlocks } from '../../../models/world/warehouse.js';
import { buildWorld as buildLowWalls } from '../../../models/world/low-wall.js';
import { buildColonnade } from '../../../models/world/pillar.js';
import { buildWorld as buildSiteArches } from '../../../models/world/site-arch.js';

// ------------------------------------------------------------------ B tunnel

function buildTunnel(ctx) {
  const L = ctx.data.layout;
  const arches = L.tunnelArches ?? [];
  if (arches.length === 0) return;

  // Arch tops sit flat at y = height (3.6) + crown (0.35) = 3.95 m.
  // Stack the structure in true architectural order so nothing slices an arch:
  //   1. Stone arcade arches (`noCap: true` so caps do not poke through the roof)
  //   2. Timber cross-beams seated directly ON TOP of the 3.95 m stone crowns (3.95..4.17)
  //   3. Non-overlapping corrugated steel roof bays resting ON TOP of beams (4.17..4.27)
  //   4. Low adobe roof parapets with stone coping along east/west tunnel edges
  const archTopY = 3.95;
  const beamH = 0.22;
  const beamY = archTopY + beamH / 2; // 4.06
  const roofBotY = archTopY + beamH; // 4.17
  const roofH = 0.10;
  const roofY = roofBotY + roofH / 2; // 4.22

  // 1. Stone tunnel arches + grounded pier base plinths
  for (const a of arches) {
    addArchMesh(ctx, { ...a, noCap: true });
    const off = a.span / 2 - (a.pierW ?? 0.22) / 2;
    for (const s of [-1, 1]) {
      bevelBox(ctx, 'stoneDark', a.x + s * off, 0.18, a.z, (a.pierW ?? 0.22) + 0.16, 0.36, a.depth + 0.16, {
        bevel: 0.015,
        tile: 1.75,
      });
    }
  }

  // 2. Overhead timber cross-beams + wall support posts rising cleanly to beam underside
  for (const z of [-10.6, -13.4, -16.2, -19.0]) {
    bevelBox(ctx, 'woodDark', -27.0, beamY, z, 11.86, beamH, 0.26, { bevel: 0.012, tile: 1.4 });
    for (const x of [-32.82, -21.16]) {
      baseBox(ctx, 'wood', x, z, 0.22, archTopY, 0.22, { tile: 1.2 });
    }
  }
  // Longitudinal timber purlins bridging the four cross-beams
  for (const x of [-32.1, -27.1, -22.1]) {
    bevelBox(ctx, 'wood', x, beamY + 0.03, -14.8, 0.16, 0.16, 9.2, { bevel: 0.008, tile: 1.4 });
  }

  // 3. Contiguous non-overlapping corrugated roof bays (4 × 2.38 m = 9.52 m, z ∈ [-19.56, -10.04])
  for (const z of [-11.23, -13.61, -15.99, -18.37]) {
    boxBatch(ctx, 'sheet', -27.0, roofY, z, 11.7, roofH, 2.38, { tile: 1.6 });
  }

  // 4. Side parapet curbs + bevelled stone coping seated on roof edges
  for (const x of [-32.65, -21.35]) {
    bevelBox(ctx, 'adobe', x, roofBotY + roofH + 0.19, -14.8, 0.30, 0.40, 9.56, { bevel: 0.014, tile: 1.8 });
    bevelBox(ctx, 'stone', x, roofBotY + roofH + 0.43, -14.8, 0.38, 0.10, 9.64, { bevel: 0.014, tile: 1.75 });
  }

  // 5. Portal header fascias & flush-mounted signs (bolted cleanly onto masonry above the 3.6 m arch!)
  // South portal (z = -10.6, depth 0.8 -> south face at -10.20) & North portal (z = -19.0 -> north face at -19.40)
  for (const pz of [-10.20, -19.40]) {
    bevelBox(ctx, 'stone', -27.0, archTopY + 0.34, pz, 11.82, 0.68, 0.26, { bevel: 0.018, tile: 1.85 });
    bevelBox(ctx, 'stoneDark', -27.0, archTopY + 0.72, pz, 11.96, 0.11, 0.34, { bevel: 0.014, tile: 1.75 });
  }
  const signY = archTopY + 0.34; // 4.29 m -> centered right on the 0.68 m portal stone fascia!
  // South entrance sign facing +Z (towards players approaching from mid / spawn)
  bevelBox(ctx, 'woodDark', -24.2, signY, -10.04, 2.46, 0.80, 0.08, { bevel: 0.008, tile: 1.3 });
  makeSign(ctx, {
    text: 'B TUNNEL',
    sub: '西 隧 道',
    x: -24.2,
    y: signY,
    z: -9.99,
    ry: 0,
    w: 2.34,
    h: 0.70,
    seed: 171,
    accent: '#2f6470',
  });
  // North exit sign facing -Z (towards B site) + interior header sign facing +Z (towards players exiting north)
  bevelBox(ctx, 'woodDark', -24.2, signY, -19.56, 2.30, 0.80, 0.08, { bevel: 0.008, tile: 1.3 });
  makeSign(ctx, {
    text: 'B SITE',
    sub: 'B 点',
    x: -24.2,
    y: signY,
    z: -19.61,
    ry: Math.PI,
    w: 2.18,
    h: 0.70,
    seed: 172,
    accent: '#2f6470',
  });

  // 6. Hanging lanterns suspended directly from the roof/purlins (`hang = roofBotY`)
  for (const [x, z, flick] of [[-27, -11.8, 1], [-27, -15.2, 0], [-24.6, -18.4, 1], [-29.6, -11.8, 0]]) {
    ctx.req.lanterns.push({ x, y: 3.15, z, kind: 'warm', size: 0.34, hang: roofBotY });
    if (flick) ctx.req.lights.push({ x, y: 2.95, z, color: 0xff9a44, intensity: 13, distance: 13, kind: 'flicker' });
  }

  // 7. Cloth strips hanging cleanly from the overhead purlins (`y = roofBotY - 0.02`, hem at 2.45 m)
  for (const [x, z] of [[-31.2, -12.4], [-22.8, -15.8], [-30.4, -18.2]]) {
    ctx.req.awnings.push({ type: 'strip', x, y: roofBotY - 0.02, z, w: 1.15, d: 1.7, key: 'awning', ry: 0.1, pitch: 0, strip: true });
  }

  // 8. Wall stencils along tunnel inner walls
  for (const [x, z, cell] of [[-32.9, -12.6, 'tracks'], [-21.1, -16.2, 'tag'], [-32.9, -17.2, 'num07']]) {
    ctx.req.decals.push({ x, y: 1.6, z, rx: 0, ry: Math.PI / 2, cell, w: 1.6, h: 1.6, opacity: 0.75 });
  }
}

/**
 * True when the map editor asked `createWorld({ skipBuilders })` to rebuild this builder
 * unit itself. Absent / empty option -> false, i.e. the historical build order is intact.
 */
function isSkipped(ctx, unit) {
  const set = ctx?.options?.skipBuilders;
  return !!set && typeof set.has === 'function' && set.has(unit);
}

function buildArchitecture(ctx) {
  ensureBatches(ctx);
  buildBoundary(ctx);
  buildMidWall(ctx);
  if (!isSkipped(ctx, 'bazaar-shop')) buildBazaarRows(ctx);
  if (!isSkipped(ctx, 'warehouse')) buildWarehouseBlocks(ctx);
  if (!isSkipped(ctx, 'low-wall')) buildLowWalls(ctx);
  buildColonnade(ctx);
  buildTunnel(ctx);
  if (!isSkipped(ctx, 'site-arch')) buildSiteArches(ctx);
}

export { ensureBatches, buildTunnel, buildArchitecture };
export default buildArchitecture;
