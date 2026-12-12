/**
 * SANDSTRIKE // modular desert industrial warehouse block (`warehouse`).
 *
 * Standalone previewable & editable architectural module; also assembled for every
 * `ctx.data.layout.blocks` record on `outpost-07`.
 *
 * Structural & visual fixes over the legacy builder:
 *   - Windows adapt to block depth (`d >= 3.6` -> 2 windows, `d < 3.6` -> 1 centered
 *     window) so the 2.5 m annex blocks never have windows hanging off into the passage.
 *   - Roof layers are properly stacked: wall-plate cornice -> courtyard masonry parapet
 *     with stone coping -> timber rafters spanning X -> corrugated steel roof sheet
 *     resting cleanly ON TOP of rafters with flashing & lane eaves fascia (zero rafters
 *     poking through metal sheets; parapet seated on masonry, not corrugated steel).
 *   - Courtyard drainpipe is wall-clamped via 4 bolted iron collars, begins at a roof
 *     rainwater hopper box, and discharges through an angled spout onto a grounded stone
 *     splash block (zero wall gap, zero ground float).
 *   - Double steel loading doors sit on a grounded stone apron with overhead sliding
 *     track rail, roller hangers, stiffening ribs, and non-overlapping flanking windows.
 *   - Passageway portal (`b.door`) adds dressed jambs, heavy lintel, timber ceiling
 *     soffit beams, and a solid masonry header bridge so the A LONG / B TUNNEL signs
 *     mount flush on BOTH faces of solid masonry instead of floating in thin air.
 */
import {
  addWindow,
  baseBox,
  boxBatch,
  makeSign,
  rodBetween,
} from '../core.js';
import {
  addQuoinColumn,
  addStonePlinth,
  bevelBox,
} from './arch-kit.js';
import { cylGeo, put } from './detail.js';

export const meta = {
  id: 'warehouse',
  kind: 'world',
  group: 'architecture',
  label: '仓库块 · WAREHOUSE BLOCK',
};

/** Build ONE desert warehouse block (plus optional passage portal `b.door`). */
export function buildWarehouseBlock(ctx, b) {
  const hw = b.w / 2;
  const hd = b.d / 2;
  const courtyardFace = b.x > 0 ? -1 : 1;
  const laneFace = -courtyardFace;
  const cfWallX = b.x + courtyardFace * hw;
  const lfWallX = b.x + laneFace * hw;
  const cfX = cfWallX + courtyardFace * 0.006;
  const lfX = lfWallX + laneFace * 0.006;

  // 1. Main adobe body + grounded stepped stone plinth + corner sandstone quoins
  baseBox(ctx, 'adobe', b.x, b.z, b.w, b.h, b.d, { tile: 2.6 });
  addStonePlinth(ctx, b.x, b.z, b.w, b.d, 0.90, { extraW: 0.22, extraD: 0.14, capH: 0.12 });

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addQuoinColumn(ctx, {
        cornerX: b.x + sx * hw,
        cornerZ: b.z + sz * hd,
        sx,
        sz,
        y0: 0.89,
        y1: b.h - 0.08,
        courseH: 0.48,
        longLen: 0.42,
        shortLen: 0.26,
        protrude: 0.075,
      });
    }
  }

  // 2. Properly stacked roof assembly (wall plate -> parapet & rafters -> corrugated sheet)
  bevelBox(ctx, 'stoneDark', b.x, b.h - 0.02, b.z, b.w + 0.20, 0.16, b.d + 0.18, { bevel: 0.016, tile: 1.9 });

  // Courtyard-side masonry parapet seated directly on the courtyard wall edge
  const paraT = 0.30;
  const paraH = 0.66;
  const paraX = b.x + courtyardFace * (hw - paraT / 2);
  bevelBox(ctx, 'adobe', paraX, b.h + 0.06 + paraH / 2, b.z, paraT, paraH, b.d + 0.06, { bevel: 0.014, tile: 1.9 });
  bevelBox(ctx, 'stone', paraX, b.h + 0.06 + paraH + 0.05, b.z, paraT + 0.08, 0.11, b.d + 0.14, {
    bevel: 0.016,
    tile: 1.8,
  });

  // Timber rafters running across X (from parapet inner face to lane eaves overhang)
  const roofInnerX = b.x + courtyardFace * (hw - paraT);
  const roofOuterX = b.x + laneFace * (hw + 0.36);
  const roofMidX = (roofInnerX + roofOuterX) * 0.5;
  const roofSpanX = Math.abs(roofOuterX - roofInnerX);
  const rafterCount = b.d >= 3.5 ? 4 : 3;
  const rafterSpanZ = Math.max(0.6, b.d - 0.54);
  for (let i = 0; i < rafterCount; i++) {
    const rz = b.z - rafterSpanZ / 2 + (rafterCount > 1 ? (i / (rafterCount - 1)) * rafterSpanZ : 0);
    bevelBox(ctx, 'woodDark', roofMidX, b.h + 0.14, rz, roofSpanX - 0.06, 0.16, 0.13, { bevel: 0.01, tile: 1.4 });
  }
  // Lane-side eaves fascia board closing the rafter tails
  bevelBox(ctx, 'wood', roofOuterX - laneFace * 0.04, b.h + 0.15, b.z, 0.08, 0.18, b.d + 0.24, {
    bevel: 0.008,
    tile: 1.4,
  });
  // Corrugated steel roof deck seated STRICTLY ON TOP of the rafters (y = b.h + 0.22 .. 0.31)
  boxBatch(ctx, 'sheet', roofMidX, b.h + 0.265, b.z, roofSpanX + 0.08, 0.09, b.d + 0.28, { tile: 1.65 });
  // Metal parapet flashing sealing the joint between corrugated sheet and courtyard parapet
  bevelBox(ctx, 'metalDark', roofInnerX + laneFace * 0.05, b.h + 0.33, b.z, 0.12, 0.12, b.d + 0.20, {
    bevel: 0.006,
    tile: 1.1,
  });

  // 3. Courtyard facade: dimension-safe barred windows, wall-clamped drainpipe & clear-band poster
  const cfPosterRy = courtyardFace > 0 ? Math.PI / 2 : -Math.PI / 2;
  if (b.d >= 3.6) {
    for (const s of [-1, 1]) {
      addWindow(ctx, {
        x: cfX,
        y: 3.58,
        z: b.z + s * 1.08,
        nx: courtyardFace,
        nz: 0,
        w: 0.72,
        h: 0.92,
        shutters: false,
        bars: true,
      });
    }

    // Wall-clamped rainwater drainpipe running continuously from roof hopper to stone splash block
    const pipeX = cfWallX + courtyardFace * 0.105;
    const pipeZ = b.z;
    // Rainwater collector hopper box bolted directly below the parapet scupper
    bevelBox(ctx, 'metalDark', cfWallX + courtyardFace * 0.13, b.h - 0.04, pipeZ, 0.26, 0.26, 0.30, {
      bevel: 0.01,
      tile: 1.0,
    });
    // Vertical pipe shaft (0.24 -> hopper bottom)
    const pipeBot = 0.24;
    const pipeTop = b.h - 0.14;
    const pipeLen = Math.max(0.5, pipeTop - pipeBot);
    put(ctx, 'rust', cylGeo(0.072, 0.072, pipeLen, { radial: 10, tile: 1.5 }), pipeX, pipeBot + pipeLen / 2, pipeZ);
    // Bolted iron wall clamp brackets anchoring pipe firmly to masonry
    for (const cy of [1.05, 2.20, 3.35, 4.45]) {
      if (cy >= pipeTop - 0.12) continue;
      bevelBox(ctx, 'metalDark', cfWallX + courtyardFace * 0.06, cy, pipeZ, 0.14, 0.065, 0.19, {
        bevel: 0.005,
        tile: 0.8,
      });
    }
    // Discharge kick-out elbow + grounded stone splash block (y = 0..0.09)
    rodBetween(ctx, 'rust', pipeX, pipeBot + 0.04, pipeZ, pipeX + courtyardFace * 0.11, 0.11, pipeZ, 0.072, 8);
    bevelBox(ctx, 'stoneDark', pipeX + courtyardFace * 0.07, 0.045, pipeZ, 0.30, 0.09, 0.34, {
      bevel: 0.01,
      tile: 1.2,
    });

    // Hostile poster cleanly inside the clear northern masonry bay (never touches passage or drainpipe)
    ctx.req.posters.push({
      x: cfWallX + courtyardFace * 0.024,
      y: 1.85,
      z: b.z + 1.05,
      ry: cfPosterRy,
      cell: 'hostile',
      w: 0.92,
      h: 1.56,
    });
  } else {
    // Compact annex block (d = 2.5): single centered barred window (zero corner overhang!)
    addWindow(ctx, {
      x: cfX,
      y: 3.58,
      z: b.z,
      nx: courtyardFace,
      nz: 0,
      w: 0.76,
      h: 0.92,
      shutters: false,
      bars: true,
    });
  }

  // 4. Lane facade: industrial sliding loading doors, framed lane sign & non-overlapping windows
  const signY = Math.min(b.h - 0.78, 4.22);
  const lfSignRy = laneFace > 0 ? Math.PI / 2 : -Math.PI / 2;
  if (b.d > 3.2) {
    const doubleW = 2.56;
    const doorH = 2.94;
    // Grounded stone loading apron / threshold (y = 0 .. 0.10)
    bevelBox(ctx, 'stoneDark', lfWallX + laneFace * 0.12, 0.05, b.z, 0.28, 0.10, doubleW + 0.46, {
      bevel: 0.012,
      tile: 1.6,
    });
    // Heavy industrial rust steel door frame jambs + lintel
    for (const s of [-1, 1]) {
      bevelBox(ctx, 'rust', lfWallX + laneFace * 0.055, doorH / 2 + 0.05, b.z + s * (doubleW / 2 + 0.09), 0.16, doorH + 0.10, 0.18, {
        bevel: 0.01,
        tile: 1.5,
      });
    }
    bevelBox(ctx, 'rust', lfWallX + laneFace * 0.065, doorH + 0.13, b.z, 0.18, 0.20, doubleW + 0.40, {
      bevel: 0.012,
      tile: 1.5,
    });
    // Overhead steel sliding track rail + wall mounting brackets + door roller carriages
    const railY = doorH + 0.28;
    bevelBox(ctx, 'metalDark', lfWallX + laneFace * 0.13, railY, b.z, 0.08, 0.09, doubleW + 0.74, {
      bevel: 0.006,
      tile: 1.2,
    });
    for (const dz of [-doubleW / 2 - 0.22, -doubleW / 4, doubleW / 4, doubleW / 2 + 0.22]) {
      bevelBox(ctx, 'metalDark', lfWallX + laneFace * 0.06, railY, b.z + dz, 0.14, 0.07, 0.07, { bevel: 0.004, tile: 0.8 });
    }
    // Dark interior recess behind doors (2 cm behind leaves -> zero z-fighting)
    boxBatch(ctx, 'dark', lfWallX + laneFace * 0.025, doorH / 2 + 0.04, b.z, 0.06, doorH - 0.04, doubleW - 0.06, { tile: 1 });
    // Twin ribbed steel sliding door leaves + roller straps + pull handles
    const leafW = doubleW / 2 - 0.04;
    for (const s of [-1, 1]) {
      const lz = b.z + s * (doubleW / 4);
      bevelBox(ctx, 'metal', lfWallX + laneFace * 0.095, doorH / 2 + 0.05, lz, 0.08, doorH - 0.08, leafW, {
        bevel: 0.008,
        tile: 1.5,
      });
      // Horizontal stiffening ribs across each steel leaf
      for (const ry of [0.65, 1.52, 2.38]) {
        bevelBox(ctx, 'metalDark', lfWallX + laneFace * 0.142, ry, lz, 0.032, 0.08, leafW - 0.06, {
          bevel: 0.004,
          tile: 1.0,
        });
      }
      // Roller hanger straps tying top of each leaf to overhead sliding track
      for (const hOff of [-leafW * 0.32, leafW * 0.32]) {
        bevelBox(ctx, 'metalDark', lfWallX + laneFace * 0.142, doorH + 0.06, lz + hOff, 0.03, 0.44, 0.07, {
          bevel: 0.004,
          tile: 0.8,
        });
      }
      // Heavy vertical pull bar near center seam
      bevelBox(ctx, 'rust', lfWallX + laneFace * 0.165, 1.38, b.z + s * 0.14, 0.05, 0.32, 0.045, {
        bevel: 0.004,
        tile: 0.7,
      });
    }

    // Framed lane sign centered cleanly above the loading door track
    const accent = b.lane === 'A LONG' ? '#8f3b2a' : '#2f6470';
    bevelBox(ctx, 'metalDark', lfWallX + laneFace * 0.035, signY, b.z, 0.08, 0.88, 1.78, { bevel: 0.01, tile: 1.2 });
    makeSign(ctx, {
      text: b.lane,
      sub: b.lane === 'A LONG' ? '长 道 / A' : '隧 道 / B',
      x: lfWallX + laneFace * 0.082,
      y: signY,
      z: b.z,
      ry: lfSignRy,
      w: 1.66,
      h: 0.78,
      seed: b.x > 0 ? 141 : 142,
      accent,
    });
    // Compact flanking barred windows cleanly clear of the framed sign
    if (b.d >= 3.8) {
      for (const s of [-1, 1]) {
        addWindow(ctx, {
          x: lfX,
          y: signY,
          z: b.z + s * 1.40,
          nx: laneFace,
          nz: 0,
          w: 0.44,
          h: 0.62,
          shutters: false,
          bars: true,
        });
      }
    }
  } else {
    // Compact annex lane face (d = 2.5): single centered barred high window
    addWindow(ctx, {
      x: lfX,
      y: Math.min(b.h - 0.96, 4.04),
      z: b.z,
      nx: laneFace,
      nz: 0,
      w: 0.76,
      h: 0.90,
      shutters: false,
      bars: true,
    });
  }

  // 5. Walk-through passage portal & masonry header bridge (`b.door`)
  if (b.door) {
    const d = b.door;
    // Dressed stone passage jambs standing 4 cm proud of both adobe passage walls (zero z-fight!)
    for (const s of [-1, 1]) {
      const jz = d.z + s * (d.w / 2 + 0.08);
      bevelBox(ctx, 'stone', b.x, d.h / 2, jz, b.w + 0.16, d.h, 0.24, { bevel: 0.018, tile: 1.85 });
      // Grounded jamb base plinth & impost capital supporting the stone lintel
      bevelBox(ctx, 'stoneDark', b.x, 0.26, jz, b.w + 0.26, 0.52, 0.30, { bevel: 0.018, tile: 1.75 });
      bevelBox(ctx, 'stoneDark', b.x, d.h - 0.10, jz, b.w + 0.26, 0.20, 0.30, { bevel: 0.016, tile: 1.75 });
    }
    // Timber ceiling soffit beams visible inside the walk-through passage
    for (const bx of [-1.8, 0, 1.8]) {
      bevelBox(ctx, 'woodDark', b.x + bx, d.h - 0.06, d.z, 0.20, 0.14, d.w + 0.08, { bevel: 0.01, tile: 1.4 });
    }
    // Heavy bevelled stone lintel spanning the passage
    const lintelH = 0.48;
    bevelBox(ctx, 'stone', b.x, d.h + lintelH / 2, d.z, b.w + 0.28, lintelH, d.w + 0.50, {
      bevel: 0.02,
      tile: 1.9,
    });
    // Solid masonry parapet header bridge above lintel so signs mount flush on solid stone/adobe!
    const headerBot = d.h + lintelH - 0.02;
    const headerH = 1.04;
    const headerTop = headerBot + headerH;
    bevelBox(ctx, 'adobe', b.x, headerBot + headerH / 2, d.z, b.w - 0.02, headerH, d.w + 0.14, {
      bevel: 0.016,
      tile: 2.2,
    });
    bevelBox(ctx, 'stone', b.x, headerTop + 0.06, d.z, b.w + 0.20, 0.14, d.w + 0.30, {
      bevel: 0.018,
      tile: 1.85,
    });

    // Double-sided passage header signs bolted flush to BOTH courtyard & lane faces of the bridge!
    const signCenterY = headerBot + headerH * 0.52;
    const subText = b.lane === 'A LONG' ? 'A 长 道' : 'B 隧 道';
    const accent = b.lane === 'A LONG' ? '#8f3b2a' : '#2f6470';
    for (const faceSign of [courtyardFace, laneFace]) {
      const fx = b.x + faceSign * (b.w / 2);
      bevelBox(ctx, 'woodDark', fx + faceSign * 0.02, signCenterY, d.z, 0.08, 0.96, 2.52, {
        bevel: 0.01,
        tile: 1.3,
      });
      makeSign(ctx, {
        text: b.lane,
        sub: subText,
        x: fx + faceSign * 0.068,
        y: signCenterY,
        z: d.z,
        ry: faceSign > 0 ? Math.PI / 2 : -Math.PI / 2,
        w: 2.40,
        h: 0.86,
        seed: 150 + Math.round(b.x) + (faceSign > 0 ? 1 : 0),
        accent,
      });
    }
  }
}

/** Preview builder (stage/WebUI & editor placements): one standalone warehouse block at origin. */
export function build(ctx) {
  buildWarehouseBlock(ctx, { x: 0, z: 0, w: 5.5, d: 4.0, h: 5.4, lane: 'A LONG', door: null });
}

/** Map assembly builder: builds every instance from `ctx.data.layout.blocks`. */
export function buildWorld(ctx) {
  const L = ctx.data.layout;
  for (const b of L.blocks ?? []) {
    buildWarehouseBlock(ctx, b);
  }
}
