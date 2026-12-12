/**
 * SANDSTRIKE // A-site wooden watch platform (`a-platform`).
 *
 * Fixes legacy structural defects:
 *   - Under-deck diagonal X-braces now connect directly into the actual corner posts
 *     (`±(p.w / 2 - 0.2)`) instead of terminating 0.20 m short in mid-air.
 *   - Signal lantern hangs from a dedicated timber davit arm bolted onto the south
 *     parapet jamb post instead of hanging from empty space over the ladder hatch gap.
 */
import * as THREE from 'three';
import { baseBox, boxBatch, matrixFor, rodBetween } from '../core.js';
import { bevelBox } from './arch-kit.js';

export const meta = {
  id: 'a-platform',
  kind: 'world',
  group: 'hero',
  label: 'A点瞭望台 · WATCH PLATFORM',
};

/** Preview builder (stage/WebUI): builds the platform. */
export function build(ctx) {
  buildWorld(ctx);
}

/** Map assembly builder: builds `ctx.data.layout.hero.aPlatform`. */
export function buildWorld(ctx) {
  const p = ctx.data.layout.hero.aPlatform;
  const legX = p.w / 2 - 0.2;
  const legZ = p.d / 2 - 0.2;

  // 1. Four corner legs matching collision boxes, seated on bevelled stone pads
  for (const [ox, oz] of [[-legX, -legZ], [legX, -legZ], [-legX, legZ], [legX, legZ]]) {
    const lx = p.x + ox;
    const lz = p.z + oz;
    bevelBox(ctx, 'stone', lx, 0.12, lz, 0.36, 0.24, 0.36, { bevel: 0.016, tile: 0.95 });
    baseBox(ctx, 'wood', lx, lz, 0.28, p.h - 0.02, 0.28, { tile: 1.1 });
  }

  // 2. Deck slab + perimeter ledger beams & under-deck X-braces bolted directly into the corner legs
  bevelBox(ctx, 'wood', p.x, p.h + 0.10, p.z, p.w, 0.22, p.d, { bevel: 0.014, tile: 1.5 });
  for (const s of [-1, 1]) {
    // True corner-to-corner X-braces above head height (y = 2.22 .. p.h - 0.04)
    for (const t of [-1, 1]) {
      rodBetween(
        ctx,
        'woodDark',
        p.x + s * legX,
        2.22,
        p.z + t * legZ,
        p.x - s * legX,
        p.h - 0.04,
        p.z + t * legZ,
        0.048,
        5,
      );
    }
    // Side rim joists spanning full distance between corner legs
    boxBatch(ctx, 'woodDark', p.x + s * legX, p.h - 0.09, p.z, 0.14, 0.14, legZ * 2, { tile: 1.1 });
    boxBatch(ctx, 'woodDark', p.x, p.h - 0.09, p.z + s * legZ, legX * 2, 0.14, 0.14, { tile: 1.1 });
  }
  boxBatch(ctx, 'woodDark', p.x, p.h - 0.09, p.z, legX * 2, 0.12, 0.12, { tile: 1.1 });

  // 3. Planked railings (south face has a 1.0 m hatch gap where the ladder lands)
  for (const s of [-1, 1]) {
    boxBatch(ctx, 'wood', p.x + s * (p.w / 2 - 0.1), p.h + 0.75, p.z, 0.12, 1.1, p.d, { tile: 1.2 });
    const zr = p.z + s * (p.d / 2 - 0.1);
    if (s < 0) {
      for (const q of [-1, 1]) {
        const segW = p.w / 2 - 0.5;
        boxBatch(ctx, 'wood', p.x + q * (segW / 2 + 0.5), p.h + 0.75, zr, segW, 1.1, 0.12, { tile: 1.2 });
        boxBatch(ctx, 'woodDark', p.x + q * (segW / 2 + 0.5), p.h + 1.25, zr, segW + 0.04, 0.10, 0.14, { tile: 1.2 });
        // Hatch jamb post seated cleanly on deck
        bevelBox(ctx, 'woodDark', p.x + q * 0.5, p.h + 0.76, zr, 0.12, 1.14, 0.14, { bevel: 0.008, tile: 1.1 });
      }
    } else {
      boxBatch(ctx, 'wood', p.x, p.h + 0.75, zr, p.w, 1.1, 0.12, { tile: 1.2 });
      boxBatch(ctx, 'woodDark', p.x, p.h + 1.25, zr, p.w + 0.04, 0.10, 0.14, { tile: 1.2 });
    }
    boxBatch(ctx, 'woodDark', p.x + s * (p.w / 2 - 0.1), p.h + 1.25, p.z, 0.14, 0.10, p.d + 0.04, { tile: 1.2 });
  }

  // 4. Grounded wooden ladder against the south face
  for (const s of [-1, 1]) {
    boxBatch(ctx, 'wood', p.x + s * 0.45, (p.h + 0.14) / 2, p.z - p.d / 2 - 0.05, 0.1, p.h + 0.14, 0.1, { tile: 1.1 });
  }
  for (let i = 0; i < 7; i++) {
    boxBatch(ctx, 'woodDark', p.x, 0.42 + i * 0.41, p.z - p.d / 2 - 0.05, 0.9, 0.065, 0.065, { tile: 1 });
  }

  // 5. Sandbags seated on the north deck parapet
  for (let i = 0; i < 3; i++) {
    const bag = new THREE.SphereGeometry(0.34, 7, 4);
    ctx.batcher.add(
      'tarp',
      bag,
      matrixFor(p.x - 0.7 + i * 0.62, p.h + 0.3, p.z + p.d / 2 - 0.35, 0, i * 1.1, 0, 1, 0.42, 0.62),
    );
    bag.dispose();
  }

  // 6. A-site signal lamp hung from a real timber gallows bracket on the east hatch jamb post
  const postX = p.x + 0.5;
  const railZ = p.z - p.d / 2 + 0.1;
  const gallowsTop = p.h + 1.56;
  bevelBox(ctx, 'woodDark', postX, p.h + 1.38, railZ, 0.10, 0.42, 0.10, { bevel: 0.006, tile: 1.1 });
  bevelBox(ctx, 'woodDark', postX - 0.24, gallowsTop, railZ, 0.58, 0.08, 0.08, { bevel: 0.006, tile: 1.1 });
  rodBetween(ctx, 'metalDark', postX - 0.02, p.h + 1.24, railZ, postX - 0.34, gallowsTop - 0.02, railZ, 0.022, 5);
  ctx.req.lanterns.push({ x: postX - 0.44, y: gallowsTop - 0.28, z: railZ, kind: 'warm', size: 0.22, hang: gallowsTop - 0.02 });
  ctx.req.lights.push({ x: p.x, y: p.h + 1.2, z: p.z, color: 0xffa050, intensity: 5, distance: 8, kind: 'accent' });
}
