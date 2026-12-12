/**
 * SANDSTRIKE // modular dividing mid-wall (`mid-wall`).
 *
 * Standalone previewable & placeable desert inner curtain-wall module, also used as
 * the map assembly entry point for the mid-wall segments, central gatehouse (`mid-gate.js`)
 * and flanking portal arches (`A LONG`, `B TUNNEL`).
 *
 * Fixes the legacy mid-wall defects:
 *   - Crenellations embed 3 cm into the top stone coping (fixes the 36 cm floating gap).
 *   - Engaged pilasters on both faces stand on grounded stone bases and terminate in
 *     stone capitals supporting the top cornice.
 *   - Projecting timber vigas and bevelled stone plinth/coping caps enrich the masonry.
 */
import {
  addArchMesh,
  boxBatch,
  makeSign,
} from '../core.js';
import {
  addPilaster,
  addSeatedCrenellations,
  addStonePlinth,
  addVigaRow,
  bevelBox,
} from './arch-kit.js';
import { buildMidGate } from './mid-gate.js';

export const meta = {
  id: 'mid-wall',
  kind: 'world',
  group: 'architecture',
  label: '中段城墙 · MID WALL',
};

export const DEFAULT_MID_WALL = Object.freeze({ x: 0, z: 0, w: 6.4, d: 1.4, h: 4.4 });

/** Build ONE modular dividing wall segment from `{ x, z, w, d, h }`. */
export function buildMidWallSegment(ctx, w) {
  const plinthH = 1.02;
  const corniceBot = w.h - 0.24;
  const copingTop = w.h + 0.08;

  // 1. Grounded sandstone plinth + water-table cap
  addStonePlinth(ctx, w.x, w.z, w.w, w.d, plinthH, { extraW: 0.02, extraD: 0.26, capH: 0.11, tile: 2.0 });

  // 2. Main adobe wall body spanning cleanly from plinth top to cornice underside
  const wallBot = plinthH - 0.02;
  const wallH = corniceBot - wallBot + 0.04;
  boxBatch(ctx, 'adobe', w.x, wallBot + wallH / 2, w.z, w.w, wallH, w.d, { tile: 2.5 });

  // 3. Lower corbel strip + continuous bevelled stone coping cornice
  bevelBox(ctx, 'stoneDark', w.x, corniceBot - 0.03, w.z, w.w + 0.02, 0.12, w.d + 0.22, { bevel: 0.016, tile: 1.9 });
  bevelBox(ctx, 'stone', w.x, (corniceBot + copingTop) / 2, w.z, w.w + 0.04, copingTop - corniceBot, w.d + 0.32, {
    bevel: 0.02,
    tile: 2.0,
  });

  // 4. Engaged full-height pilasters on both faces (grounded base -> plaster shaft -> stone capital)
  const pilasterStep = 4.4;
  const startX = w.x - w.w / 2 + 2.0;
  const endX = w.x + w.w / 2 - 2.0;
  const count = Math.max(1, Math.floor((endX - startX) / pilasterStep) + 1);
  const pilasterXs = [];
  for (let i = 0; i < count; i++) {
    const px = count > 1 ? startX + (i / (count - 1)) * (endX - startX) : w.x;
    pilasterXs.push(px);
    for (const s of [-1, 1]) {
      addPilaster(ctx, {
        x: px,
        z: w.z + s * (w.d / 2),
        nx: 0,
        nz: s,
        width: 0.86,
        protrude: 0.20,
        plinthH,
        topY: corniceBot + 0.02,
      });
    }
  }

  // 5. Timber roof vigas inside each clean bay between pilasters (never poking through a pilaster)
  const bayEdges = [w.x - w.w / 2, ...pilasterXs, w.x + w.w / 2];
  for (let i = 0; i < bayEdges.length - 1; i++) {
    const lo = bayEdges[i] + (i === 0 ? 0.55 : 0.72);
    const hi = bayEdges[i + 1] - (i === bayEdges.length - 2 ? 0.55 : 0.72);
    if (hi < lo + 0.1) continue;
    for (const s of [-1, 1]) {
      addVigaRow(ctx, {
        axis: 'x',
        start: lo,
        end: hi,
        fixedFace: w.z + s * (w.d / 2),
        y: corniceBot - 0.34,
        normalSign: s,
        step: 1.55,
        radius: 0.065,
        protrude: 0.20,
      });
    }
  }

  // 6. Properly seated parapet crenellations along the courtyard side (embedded 3 cm -> ZERO float!)
  addSeatedCrenellations(ctx, {
    axis: 'x',
    start: w.x - w.w / 2 + 0.85,
    end: w.x + w.w / 2 - 0.85,
    fixedCoord: w.z - 0.24,
    baseY: copingTop,
    step: 2.25,
    merlonLen: 1.28,
    merlonH: 0.56,
    merlonDepth: 0.58,
    capH: 0.10,
    varyH: 0.03,
  });
}

/** Map assembly: dividing walls + central gatehouse + flanking portal arches & signage. */
export function buildMidWall(ctx) {
  const L = ctx.data.layout;
  for (const w of L.walls ?? []) {
    buildMidWallSegment(ctx, w);
  }

  buildMidGate(ctx);

  // Inner-wall posters on the plaza face (only during full map build)
  if (ctx.stagePick !== 'gate') {
    for (const x of [-7.2, 7.0]) {
      ctx.req.posters.push({ x, y: 2.25, z: -7.72, ry: 0, cell: 'sector', w: 1.0, h: 1.85 });
    }
  }

  // Side portal arches (A LONG & B TUNNEL) + grounded masonry parapet headers & flush signs
  for (const a of L.arches ?? []) {
    if (a.kind === 'shopPass' || a.label === 'MID GATE') continue;
    addArchMesh(ctx, a);
    const topY = (a.y ?? 0) + a.height + (a.crown ?? 0.35) + 0.18;
    // Solid parapet header masonry above the side portal arch so the lane sign bolts cleanly to wall
    bevelBox(ctx, 'adobe', a.x, topY + 0.44, a.z, a.span + 0.02, 0.90, a.depth - 0.12, { bevel: 0.016, tile: 2.2 });
    bevelBox(ctx, 'stone', a.x, topY + 0.95, a.z, a.span + 0.22, 0.14, a.depth + 0.10, { bevel: 0.018, tile: 1.9 });
    if (ctx.stagePick !== 'gate' && (a.label === 'A LONG' || a.label === 'B TUNNEL')) {
      const signY = topY + 0.46;
      const faceZ = a.z + (a.depth - 0.12) / 2;
      const isA = a.label === 'A LONG';
      const sw = isA ? 2.6 : 2.85;
      bevelBox(ctx, 'woodDark', a.x, signY, faceZ + 0.035, sw + 0.14, 0.86, 0.08, { bevel: 0.01, tile: 1.3 });
      makeSign(ctx, {
        text: a.label,
        sub: isA ? '长 道' : '隧 道',
        x: a.x,
        y: signY,
        z: faceZ + 0.082,
        ry: 0,
        w: sw,
        h: 0.76,
        seed: isA ? 92 : 93,
        accent: isA ? '#8f3b2a' : '#2f6470',
      });
    }
  }
}

/** Preview builder (stage/WebUI & editor placements): one standalone 6.4 m modular mid-wall bay. */
export function build(ctx) {
  buildMidWallSegment(ctx, DEFAULT_MID_WALL);
}

/** Alias kept for the per-model contract (map assembly entry point). */
export function buildWorld(ctx) {
  buildMidWall(ctx);
}
