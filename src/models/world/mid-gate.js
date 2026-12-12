/**
 * SANDSTRIKE // modular central gatehouse (`mid-gate`).
 *
 * Standalone previewable & placeable desert fortified gatehouse, also assembled into
 * the dividing wall by `mid-wall.js`.
 *
 * Fixes every legacy connection issue:
 *   - Gatehouse battlements & corner merlons are embedded 3 cm into the stone cornice
 *     and spaced so they never overlap or float.
 *   - Wrought-iron door straps stand 2 cm proud of the 0.14 m timber leaves (previously
 *     0.04 m wide and completely buried inside the wood) with real jamb hinge pintles.
 *   - Title banner hangs from a horizontal iron bar cleanly above the 3.0 m open doors
 *     (no door/banner clipping) and below the MID GATE sign.
 *   - Flanking lanterns hang from bolted iron wall brackets rather than floating.
 *   - Flagpole seats into a stone/iron roof socket pedestal.
 */
import {
  addArchMesh,
  boxBatch,
  cylinderBatch,
  makeSign,
  rodBetween,
} from '../core.js';
import {
  addArrowSlit,
  addSeatedCrenellations,
  bevelBox,
} from './arch-kit.js';

export const meta = {
  id: 'mid-gate',
  kind: 'world',
  group: 'architecture',
  label: '中门城楼 · MID GATE',
};

/** Build the central gatehouse (piers, arch, upper bastion, open doors, banners, lanterns). */
export function buildMidGate(ctx) {
  const L = ctx.data.layout;
  const piers = L.gatePiers ?? [];
  const gateZ = piers[0]?.z ?? -8.5;

  // 1. Stone gate piers framing the central doorway (grounded stepped base + moulded capital)
  for (const p of piers) {
    bevelBox(ctx, 'stoneDark', p.x, 0.42, p.z, p.w + 0.22, 0.84, p.d + 0.22, { bevel: 0.022, tile: 1.8 });
    bevelBox(ctx, 'stone', p.x, 0.89, p.z, p.w + 0.26, 0.12, p.d + 0.26, { bevel: 0.018, tile: 1.7 });
    boxBatch(ctx, 'stone', p.x, 0.92 + (p.h - 1.32) / 2, p.z, p.w, p.h - 1.32, p.d, { tile: 1.85 });
    bevelBox(ctx, 'stoneDark', p.x, p.h - 0.32, p.z, p.w + 0.14, 0.20, p.d + 0.14, { bevel: 0.018, tile: 1.7 });
    bevelBox(ctx, 'stone', p.x, p.h - 0.10, p.z, p.w + 0.22, 0.24, p.d + 0.22, { bevel: 0.02, tile: 1.8 });
  }

  // Central MID GATE archway (if authored in layout.arches)
  for (const a of L.arches ?? []) {
    if (a.label === 'MID GATE') addArchMesh(ctx, { ...a, noCap: true });
  }

  // 2. Gatehouse upper body above the doorway (y = 4.24 .. 7.36 m)
  const bodyBot = 4.24;
  const bodyTop = 7.36;
  const bodyW = 9.4;
  const bodyD = 2.0;
  boxBatch(ctx, 'adobe', 0, (bodyBot + bodyTop) / 2, gateZ, bodyW, bodyTop - bodyBot, bodyD, { tile: 2.35 });

  // Corner sandstone quoins along the upper gatehouse corners
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bevelBox(ctx, 'stone', sx * (bodyW / 2 - 0.22), (bodyBot + bodyTop) / 2, gateZ + sz * (bodyD / 2 - 0.22), 0.50, bodyTop - bodyBot - 0.04, 0.50, {
        bevel: 0.018,
        tile: 1.85,
      });
    }
  }

  // Machicolation stone corbels & overhanging parapet gallery on the plaza (+Z) face
  const corbelZ = gateZ + bodyD / 2 + 0.04;
  for (let cx = -4.1; cx <= 4.15; cx += 0.82) {
    bevelBox(ctx, 'stoneDark', cx, 4.02, corbelZ + 0.08, 0.28, 0.44, 0.44, { bevel: 0.016, tile: 1.4 });
  }
  bevelBox(ctx, 'adobeLight', 0, 4.46, corbelZ + 0.04, bodyW + 0.12, 0.44, 0.66, { bevel: 0.018, tile: 2.0 });

  // Recessed stone-framed embrasure slits on BOTH south (plaza) and north (site) faces
  for (const sx of [-1, 1]) {
    addArrowSlit(ctx, {
      x: sx * 3.15,
      y: 6.18,
      z: gateZ + bodyD / 2,
      nx: 0,
      nz: 1,
      slitW: 0.20,
      slitH: 0.92,
      frameW: 0.15,
    });
    addArrowSlit(ctx, {
      x: sx * 2.55,
      y: 6.18,
      z: gateZ - bodyD / 2,
      nx: 0,
      nz: -1,
      slitW: 0.20,
      slitH: 0.92,
      frameW: 0.15,
    });
  }
  // North-face stone stringcourse tying the upper gatehouse visually to the flanking walls
  bevelBox(ctx, 'stoneDark', 0, 4.46, gateZ - bodyD / 2 - 0.04, bodyW + 0.08, 0.18, 0.14, { bevel: 0.014, tile: 1.85 });

  // Overhanging bevelled sandstone top cornice (y = 7.34 .. 7.64 m)
  const corniceTop = 7.64;
  bevelBox(ctx, 'stoneDark', 0, 7.28, gateZ, bodyW + 0.18, 0.14, bodyD + 0.20, { bevel: 0.016, tile: 1.8 });
  bevelBox(ctx, 'stone', 0, 7.49, gateZ, bodyW + 0.36, 0.30, bodyD + 0.36, { bevel: 0.022, tile: 2.0 });

  // 3. Seated corner turret merlons + inner battlements (embedded 3 cm into corniceTop — ZERO overlap/float!)
  const embed = 0.03;
  for (const s of [-1, 1]) {
    const mx = s * 4.05;
    bevelBox(ctx, 'adobe', mx, corniceTop - embed + 0.41, gateZ, 1.32, 0.82, 2.06, { bevel: 0.02, tile: 1.9 });
    bevelBox(ctx, 'stone', mx, corniceTop + 0.84, gateZ, 1.42, 0.12, 2.16, { bevel: 0.018, tile: 1.8 });
  }
  addSeatedCrenellations(ctx, {
    axis: 'x',
    start: -2.45,
    end: 2.45,
    fixedCoord: gateZ + 0.68,
    baseY: corniceTop,
    step: 1.63,
    merlonLen: 1.04,
    merlonH: 0.60,
    merlonDepth: 0.56,
    capH: 0.10,
    varyH: 0.02,
  });
  addSeatedCrenellations(ctx, {
    axis: 'x',
    start: -2.45,
    end: 2.45,
    fixedCoord: gateZ - 0.68,
    baseY: corniceTop,
    step: 1.63,
    merlonLen: 1.04,
    merlonH: 0.56,
    merlonDepth: 0.52,
    capH: 0.10,
    varyH: 0.02,
  });

  // 4. Flagpole mounted in a grounded roof socket pedestal
  bevelBox(ctx, 'stoneDark', 3.15, corniceTop + 0.16, gateZ, 0.46, 0.36, 0.46, { bevel: 0.016, tile: 1.4 });
  bevelBox(ctx, 'metalDark', 3.15, corniceTop + 0.38, gateZ, 0.24, 0.12, 0.24, { bevel: 0.008, tile: 0.8 });
  cylinderBatch(ctx, 'wood', 3.15, corniceTop + 1.85, gateZ, 0.068, 0.095, 3.6, 8);
  ctx.req.flags.push({ x: 3.15, y: corniceTop + 3.55, z: gateZ, w: 1.8, h: 1.15, ry: Math.PI / 2, key: 'warn', phase: 1.7 });

  // 5. Heavy timber gate doors thrown open 90° against the jambs — proud iron straps & real hinges!
  for (const s of [-1, 1]) {
    const leafX = s * 1.82;
    const leafZ = gateZ + 1.77; // -6.73
    // Main planked timber door leaf
    bevelBox(ctx, 'wood', leafX, 1.50, leafZ, 0.14, 3.0, 1.86, { bevel: 0.014, tile: 1.6 });
    // Timber perimeter frame stiles standing slightly proud
    bevelBox(ctx, 'woodDark', leafX, 1.50, leafZ - 0.85, 0.165, 2.94, 0.12, { bevel: 0.008, tile: 1.3 });
    bevelBox(ctx, 'woodDark', leafX, 1.50, leafZ + 0.85, 0.165, 2.94, 0.12, { bevel: 0.008, tile: 1.3 });
    bevelBox(ctx, 'woodDark', leafX, 2.91, leafZ, 0.165, 0.14, 1.82, { bevel: 0.008, tile: 1.3 });
    bevelBox(ctx, 'woodDark', leafX, 0.11, leafZ, 0.165, 0.16, 1.82, { bevel: 0.008, tile: 1.3 });
    // PROUD wrought-iron reinforcement bands across BOTH faces (width 0.18 > 0.14 wood!)
    for (const bandY of [0.58, 1.52, 2.46]) {
      bevelBox(ctx, 'rust', leafX, bandY, leafZ, 0.18, 0.11, 1.76, { bevel: 0.006, tile: 1.1 });
    }
    // Heavy forged hinge pintles anchoring the leaf directly into the stone pier jamb
    for (const hy of [0.58, 2.46]) {
      bevelBox(ctx, 'metalDark', leafX + s * 0.06, hy, gateZ + 0.90, 0.26, 0.16, 0.28, { bevel: 0.008, tile: 0.8 });
    }
    // Forged pull handle on the inward face at the free edge
    bevelBox(ctx, 'metalDark', leafX - s * 0.09, 1.44, leafZ + 0.68, 0.05, 0.28, 0.08, { bevel: 0.005, tile: 0.6 });
  }

  // 6. Framed MID GATE sign + SANDSTRIKE banner on iron hanging bar (cleanly ABOVE the 3.0 m doors!)
  bevelBox(ctx, 'woodDark', 0, 6.32, gateZ + bodyD / 2 + 0.03, 3.24, 1.28, 0.08, { bevel: 0.01, tile: 1.3 });
  makeSign(ctx, {
    text: 'MID GATE',
    sub: '中 门',
    x: 0,
    y: 6.32,
    z: gateZ + bodyD / 2 + 0.076,
    ry: 0,
    w: 3.1,
    h: 1.16,
    seed: 91,
    tilt: 0,
  });
  const barY = 5.30;
  const barZ = gateZ + bodyD / 2 + 0.42;
  bevelBox(ctx, 'metalDark', 0, barY, barZ, 5.1, 0.07, 0.07, { bevel: 0.006, tile: 0.8 });
  for (const s of [-1, 1]) {
    bevelBox(ctx, 'metalDark', s * 2.35, barY, gateZ + bodyD / 2 + 0.20, 0.07, 0.07, 0.46, { bevel: 0.006, tile: 0.8 });
    rodBetween(ctx, 'metalDark', s * 2.35, barY - 0.34, gateZ + bodyD / 2 + 0.02, s * 2.35, barY, barZ - 0.04, 0.022, 5);
  }
  ctx.req.banners.push({
    key: 'title',
    x: 0,
    y: barY - 1.0,
    z: barZ + 0.01,
    ry: 0,
    w: 4.8,
    h: 1.98,
    sway: 0.022,
    anchor: 'top',
  });

  // 7. Flanking gate lanterns on bolted wrought-iron wall brackets (ZERO floating lanterns!)
  for (const s of [-1, 1]) {
    const lx = s * 2.08;
    const wallZ = gateZ + 0.90;
    bevelBox(ctx, 'metalDark', lx, 3.68, wallZ + 0.16, 0.055, 0.055, 0.38, { bevel: 0.004, tile: 0.8 });
    rodBetween(ctx, 'metalDark', lx, 3.44, wallZ + 0.02, lx, 3.66, wallZ + 0.30, 0.018, 5);
    ctx.req.lanterns.push({ x: lx, y: 3.32, z: wallZ + 0.32, kind: 'warm', size: 0.30, hang: 3.66 });
    ctx.req.lights.push({ x: lx, y: 3.2, z: wallZ + 0.55, color: 0xffa050, intensity: 9, distance: 9, kind: 'flicker' });
  }

  // 8. Grounded threshold flagstones + painted approach chevrons
  bevelBox(ctx, 'stone', 0, 0.045, gateZ, 4.4, 0.09, 2.35, { bevel: 0.014, tile: 1.65 });
  for (const [cx, cell] of [[-3.6, 'chevrons'], [3.6, 'chevrons']]) {
    ctx.req.decals.push({ x: cx, y: 0.035, z: gateZ + 2.1, rx: -Math.PI / 2, ry: 0, cell, w: 2.2, h: 2.2, opacity: 0.85 });
  }
}

/** Preview builder (stage/WebUI & editor placements): standalone gatehouse centered at origin. */
export function build(ctx) {
  ctx.stagePick = 'gate';
  ctx.data.layout.walls = [];
  const origGate = (ctx.data.layout.arches ?? []).find((a) => a.label === 'MID GATE');
  const gateZ = ctx.data.layout.gatePiers?.[0]?.z ?? -8.5;
  // Re-center gate piers & arch to z = 0 so placement origin matches the gatehouse footprint
  for (const p of ctx.data.layout.gatePiers ?? []) p.z -= gateZ;
  ctx.data.layout.arches = origGate ? [{ ...origGate, z: origGate.z - gateZ }] : [];
  buildMidGate(ctx);
}

/** Map assembly builder: builds the gatehouse at its map coordinates. */
export function buildWorld(ctx) {
  buildMidGate(ctx);
}
