/**
 * SANDSTRIKE // modular wooden-top desert watchtower (`watchtower`).
 *
 * Standalone previewable & placeable lookout tower module, also assembled for
 * `ctx.data.layout.hero.watchtower` by `boundary.js`.
 *
 * Fixes every legacy structural defect:
 *   - Ladder stiles stand solidly on y = 0 (were floating 0.6 m off the ground), mount
 *     flush against the front (-Z) deck rim so they never clip through the overhanging
 *     floor, and fasten to the masonry via three pairs of iron standoff brackets.
 *   - Cantilevered timber deck is physically supported by 8 diagonal timber corbels
 *     bearing into stone wall pads.
 *   - All four parapet sides carry planked timber breastwork (leaving a centered hatch
 *     at the ladder head on -Z).
 *   - Canopy knee braces anchor directly from the continuous corner posts into the
 *     eaves ring beams (no floating diagonal sticks in mid-air).
 */
import { boxBatch, rodBetween } from '../core.js';
import {
  addArrowSlit,
  addQuoinColumn,
  addStonePlinth,
  bevelBox,
} from './arch-kit.js';

export const meta = {
  id: 'watchtower',
  kind: 'world',
  group: 'architecture',
  label: '瞭望塔 · WATCHTOWER',
};

export const DEFAULT_WATCHTOWER = Object.freeze({ x: 0, z: 0, w: 2.8, d: 2.8, h: 6.4 });

/** Build ONE desert watchtower from `{ x, z, w, d, h }`. */
export function buildWatchtower(ctx, wt) {
  const { x, z, w, d, h } = wt;
  const hw = w / 2;
  const hd = d / 2;

  // 1. Grounded stone plinth + adobe shaft + alternating corner quoins
  addStonePlinth(ctx, x, z, w, d, 1.04, { extraW: 0.24, extraD: 0.24, capH: 0.12 });
  const shaftBot = 1.02;
  const shaftH = h - shaftBot;
  boxBatch(ctx, 'adobe', x, shaftBot + shaftH / 2, z, w, shaftH, d, { tile: 2.4 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addQuoinColumn(ctx, {
        cornerX: x + sx * hw,
        cornerZ: z + sz * hd,
        sx,
        sz,
        y0: 1.04,
        y1: h - 0.16,
        courseH: 0.48,
        longLen: 0.46,
        shortLen: 0.30,
        protrude: 0.06,
      });
    }
  }
  // Stone header collar at the top of the adobe tower base
  bevelBox(ctx, 'stoneDark', x, h - 0.09, z, w + 0.18, 0.18, d + 0.18, { bevel: 0.018, tile: 1.8 });

  // Recessed arrow slits on the non-ladder faces (west, east, south)
  addArrowSlit(ctx, { x: x - hw, y: 4.15, z, nx: -1, nz: 0, slitW: 0.18, slitH: 0.86, frameW: 0.14 });
  addArrowSlit(ctx, { x: x + hw, y: 4.15, z, nx: 1, nz: 0, slitW: 0.18, slitH: 0.86, frameW: 0.14 });
  addArrowSlit(ctx, { x, y: 4.15, z: z + hd, nx: 0, nz: 1, slitW: 0.18, slitH: 0.86, frameW: 0.14 });

  // 2. Cantilevered timber deck (0.26 m overhang per side -> 3.32 × 3.32 m) + 8 corbels
  const overhang = 0.26;
  const deckW = w + overhang * 2;
  const deckD = d + overhang * 2;
  const deckTop = h + 0.28;
  const deckBot = h;
  const postOffX = deckW / 2 - 0.14;
  const postOffZ = deckD / 2 - 0.14;

  // Corbel struts bearing from stone wall pads up to the overhanging timber rim joists.
  // Offset ±0.88 keeps the north (-Z) corbels cleanly clear of the centered ladder.
  const corbelFootY = h - 0.68;
  for (const s of [-1, 1]) {
    for (const off of [-0.88, 0.88]) {
      bevelBox(ctx, 'stoneDark', x + s * (hw + 0.02), corbelFootY, z + off, 0.08, 0.16, 0.16, { bevel: 0.008, tile: 1.2 });
      rodBetween(ctx, 'woodDark', x + s * (hw - 0.02), corbelFootY, z + off, x + s * (deckW / 2 - 0.12), deckBot + 0.04, z + off, 0.06, 6);
      bevelBox(ctx, 'stoneDark', x + off, corbelFootY, z + s * (hd + 0.02), 0.16, 0.16, 0.08, { bevel: 0.008, tile: 1.2 });
      rodBetween(ctx, 'woodDark', x + off, corbelFootY, z + s * (hd - 0.02), x + off, deckBot + 0.04, z + s * (deckD / 2 - 0.12), 0.06, 6);
    }
  }

  // Floor joists + bevelled planked deck floor
  for (let i = 0; i < 4; i++) {
    const lz = -deckD / 2 + 0.22 + (i / 3) * (deckD - 0.44);
    bevelBox(ctx, 'woodDark', x, deckBot + 0.08, z + lz, deckW - 0.06, 0.14, 0.14, { bevel: 0.01, tile: 1.4 });
  }
  bevelBox(ctx, 'wood', x, deckBot + 0.21, z, deckW, 0.14, deckD, { bevel: 0.014, tile: 1.5 });

  // 3. Four continuous corner canopy posts standing solidly on the deck (deckTop -> eavesY)
  const canopyH = 2.28;
  const eavesY = deckTop + canopyH;
  for (const [ox, oz] of [[-postOffX, -postOffZ], [postOffX, -postOffZ], [-postOffX, postOffZ], [postOffX, postOffZ]]) {
    bevelBox(ctx, 'woodDark', x + ox, deckTop + canopyH / 2 - 0.02, z + oz, 0.15, canopyH + 0.04, 0.15, {
      bevel: 0.012,
      tile: 1.2,
    });
    bevelBox(ctx, 'metalDark', x + ox, deckTop + 0.07, z + oz, 0.19, 0.14, 0.19, { bevel: 0.006, tile: 0.8 });
  }

  // 4. Complete 4-sided timber defensive parapet (centered ladder hatch on front -Z face)
  const railH = 1.08;
  const railTopY = deckTop + railH;
  const boardH = 0.86;
  const boardY = deckTop + boardH / 2 + 0.04;
  for (const sx of [-1, 1]) {
    const px = x + sx * postOffX;
    bevelBox(ctx, 'wood', px, boardY, z, 0.09, boardH, deckD - 0.34, { bevel: 0.01, tile: 1.4 });
    bevelBox(ctx, 'woodDark', px, railTopY, z, 0.16, 0.10, deckD - 0.10, { bevel: 0.01, tile: 1.3 });
    bevelBox(ctx, 'woodDark', px, deckTop + 0.10, z, 0.12, 0.10, deckD - 0.30, { bevel: 0.008, tile: 1.2 });
  }
  // Back (+Z): full timber breastwork + handrail
  bevelBox(ctx, 'wood', x, boardY, z + postOffZ, deckW - 0.34, boardH, 0.09, { bevel: 0.01, tile: 1.4 });
  bevelBox(ctx, 'woodDark', x, railTopY, z + postOffZ, deckW - 0.10, 0.10, 0.16, { bevel: 0.01, tile: 1.3 });

  // Front (-Z): split symmetrically around centered 0.94 m ladder hatch ([-0.47, +0.47])
  const hatchHalf = 0.47;
  const sideSpan = postOffX - 0.07 - hatchHalf;
  if (sideSpan > 0.2) {
    for (const sx of [-1, 1]) {
      const cx = x + sx * (hatchHalf + sideSpan / 2);
      bevelBox(ctx, 'wood', cx, boardY, z - postOffZ, sideSpan, boardH, 0.09, { bevel: 0.01, tile: 1.4 });
      bevelBox(ctx, 'woodDark', cx, railTopY, z - postOffZ, sideSpan + 0.08, 0.10, 0.16, { bevel: 0.01, tile: 1.3 });
      bevelBox(ctx, 'woodDark', x + sx * hatchHalf, deckTop + railH / 2, z - postOffZ, 0.11, railH + 0.04, 0.11, {
        bevel: 0.008,
        tile: 1.2,
      });
    }
  }

  // 5. Canopy eaves ring frame + 8 properly anchored knee braces (post -> eaves beam)
  const beamY = eavesY - 0.07;
  for (const s of [-1, 1]) {
    bevelBox(ctx, 'wood', x + s * postOffX, beamY, z, 0.14, 0.14, deckD + 0.12, { bevel: 0.01, tile: 1.4 });
    bevelBox(ctx, 'wood', x, beamY, z + s * postOffZ, deckW + 0.12, 0.14, 0.14, { bevel: 0.01, tile: 1.4 });
  }
  bevelBox(ctx, 'woodDark', x, beamY + 0.04, z, deckW - 0.2, 0.10, 0.12, { bevel: 0.008, tile: 1.3 });

  const braceDrop = 0.60;
  const braceReach = 0.54;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = x + sx * postOffX;
      const pz = z + sz * postOffZ;
      rodBetween(ctx, 'woodDark', px, beamY - braceDrop, pz, px - sx * braceReach, beamY - 0.02, pz, 0.045, 6);
      rodBetween(ctx, 'woodDark', px, beamY - braceDrop, pz, px, beamY - 0.02, pz - sz * braceReach, 0.045, 6);
    }
  }

  // Striped canvas canopy resting directly on the eaves beams
  ctx.req.awnings.push({
    type: 'canopy',
    x,
    y: eavesY + 0.03,
    z,
    w: deckW + 0.44,
    d: deckD + 0.44,
    key: 'awning',
    pitch: 0,
    ry: 0,
    postH: deckTop,
    posts: [],
  });

  // 6. Grounded wooden ladder on front (-Z) face, flush against the deck rim (zero deck clip!)
  // Deck rim sits at z - hd - 0.26; ladder stiles sit at z - hd - 0.30 (outer edge 0.34 m < 0.35 m).
  const ladderZ = z - hd - overhang - 0.04;
  const ladderW = 0.76;
  const ladderH = deckTop + 0.52;
  const standoffLen = overhang + 0.06;
  for (const s of [-1, 1]) {
    const sx = x + s * (ladderW / 2);
    bevelBox(ctx, 'wood', sx, ladderH / 2, ladderZ, 0.08, ladderH, 0.08, { bevel: 0.008, tile: 1.2 });
    // Iron wall standoff brackets tying each stile directly into the masonry tower face
    for (const by of [1.65, 3.65, 5.55]) {
      bevelBox(ctx, 'metalDark', sx, by, z - hd - standoffLen / 2 + 0.02, 0.055, 0.055, standoffLen, {
        bevel: 0.004,
        tile: 0.7,
      });
    }
  }
  for (let ryPos = 0.34; ryPos <= deckTop - 0.14; ryPos += 0.38) {
    bevelBox(ctx, 'woodDark', x, ryPos, ladderZ, ladderW - 0.04, 0.055, 0.06, { bevel: 0.006, tile: 1.0 });
  }
}

/** Preview builder (stage/WebUI & editor placements): one standalone watchtower at origin. */
export function build(ctx) {
  buildWatchtower(ctx, DEFAULT_WATCHTOWER);
}

/** Map assembly builder: builds `ctx.data.layout.hero.watchtower`. */
export function buildWorld(ctx) {
  const wt = ctx.data?.layout?.hero?.watchtower;
  if (wt && wt.w > 0 && wt.d > 0 && wt.h > 0) buildWatchtower(ctx, wt);
}
