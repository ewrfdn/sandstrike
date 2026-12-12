/**
 * SANDSTRIKE // modular desert bazaar shop building (`bazaar-shop`).
 *
 * Standalone previewable & editable architectural module; also assembled for every
 * `ctx.data.layout.buildings` record (plus `shopPass` connecting arches) on
 * `outpost-07` and `test-range`.
 *
 * Architectural & structural fixes over the legacy builder:
 *   - Corner quoins are now grounded alternating dressed sandstone courses seated
 *     strictly on the stepped plinth (previously floating 0.30 m off the ground as
 *     1.0 × 1.0 m blocks that poked 0.40 m into the shop archway).
 *   - Storefront awning rear edge meets the facade wall ledger cleanly (zero air gap),
 *     framed by under-cloth rafters, front eaves bar, and two angled timber struts
 *     anchored to stone wall corbels at y = 1.94 m (above head height, zero ground posts).
 *   - Plaza facade layout is completely conflict-free: ground door -> awning ledger ->
 *     upper shuttered windows + centered framed BAZAAR/SUPPLY sign (no door/window/
 *     awning/sign overlaps on either 1-row or 2-row shops).
 *   - Street windows adapt to building depth (`d = 8.2` vs `d = 4.6`) so they never
 *     overhang building corners, and posters sit inside clear masonry bands.
 *   - Roof parapet carries bevelled stone coping; water tank sits on a full 4-legged
 *     cross-braced timber stand with hoops & down-pipe instead of two stub sticks.
 *   - Isolated preview (`build`) no longer spawns a colliding `addArchMesh` inside the shop.
 */
import {
  addArchMesh,
  addDoor,
  addWindow,
  baseBox,
  makeSign,
  rodBetween,
} from '../core.js';
import {
  addQuoinColumn,
  addVigaRow,
  bevelBox,
} from './arch-kit.js';
import { cylGeo, put, torusGeo } from './detail.js';

export const meta = {
  id: 'bazaar-shop',
  kind: 'world',
  group: 'architecture',
  label: '集市店铺 · BAZAAR SHOP',
};

/** Build ONE desert bazaar shop house from `{ x, z, w, d, h, rows }`. */
export function buildBazaarShop(ctx, b) {
  const hw = b.w / 2;
  const hd = b.d / 2;
  const plazaSign = b.x > 0 ? -1 : 1; // plaza-facing normal along X
  const streetSign = -plazaSign;
  const wallX = b.x + plazaSign * hw;
  const streetX = b.x + streetSign * hw;

  // 1. Main adobe body resting on y = 0
  baseBox(ctx, 'adobe', b.x, b.z, b.w, b.h, b.d, { tile: 2.5 });

  // 2. Stepped sandstone podium plinth (y = 0 .. 0.88), notched cleanly around plaza door
  const plinthH = 0.88;
  const plinthBodyH = 0.78;
  const plinthCapH = 0.12;
  const extraW = 0.18; // 9 cm proud per side
  const extraD = 0.14; // 7 cm proud per end (clean against shopPass arches)
  const plinthW = b.w + extraW;
  const plinthD = b.d + extraD;
  const doorGap = 1.72;
  const sideD = Math.max(0.3, (plinthD - doorGap) / 2);

  for (const s of [-1, 1]) {
    const cz = b.z + s * (doorGap / 2 + sideD / 2);
    baseBox(ctx, 'stone', b.x, cz, plinthW, plinthBodyH, sideD, { tile: 2.0 });
    bevelBox(ctx, 'stoneDark', b.x, plinthBodyH + plinthCapH / 2 - 0.01, cz, plinthW + 0.05, plinthCapH, sideD + 0.04, {
      bevel: 0.018,
      tile: 1.85,
    });
  }
  // Street-side half of plinth behind the notched doorway (keeps street plinth continuous)
  const backW = b.w + extraW / 2 - 0.02;
  const backX = b.x - plazaSign * (extraW / 4 + 0.01);
  baseBox(ctx, 'stone', backX, b.z, backW, plinthBodyH, doorGap, { tile: 2.0 });
  bevelBox(ctx, 'stoneDark', backX, plinthBodyH + plinthCapH / 2 - 0.01, b.z, backW + 0.04, plinthCapH, doorGap + 0.02, {
    bevel: 0.018,
    tile: 1.85,
  });

  // 3. Grounded alternating sandstone corner quoins (plinth top -> cornice underside)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addQuoinColumn(ctx, {
        cornerX: b.x + sx * hw,
        cornerZ: b.z + sz * hd,
        sx,
        sz,
        y0: plinthH - 0.01,
        y1: b.h - 0.06,
        courseH: 0.46,
        longLen: 0.46,
        shortLen: 0.28,
        protrude: 0.065,
      });
    }
  }

  // 4. Mid-level dressed stone belt course on street & gable ends (aligns with awning ledger)
  if (b.h >= 4.6) {
    bevelBox(ctx, 'stoneDark', b.x - plazaSign * 0.03, 2.72, b.z, b.w + 0.04, 0.12, b.d + 0.10, {
      bevel: 0.014,
      tile: 1.9,
    });
  }

  // Projecting desert timber roof vigas below the cornice on both long facades
  const vigaInset = Math.min(0.95, hd * 0.34);
  if (b.d > 2.4) {
    addVigaRow(ctx, {
      axis: 'z',
      start: b.z - hd + vigaInset,
      end: b.z + hd - vigaInset,
      fixedFace: wallX,
      y: b.h - 0.25,
      normalSign: plazaSign,
      step: 1.55,
      radius: 0.065,
      protrude: 0.21,
    });
    addVigaRow(ctx, {
      axis: 'z',
      start: b.z - hd + vigaInset,
      end: b.z + hd - vigaInset,
      fixedFace: streetX,
      y: b.h - 0.25,
      normalSign: streetSign,
      step: 1.55,
      radius: 0.065,
      protrude: 0.21,
    });
  }

  // 5. Plaza storefront: grounded door + supported striped awning + conflict-free windows & sign
  const doorFaceX = wallX + plazaSign * 0.006;
  addDoor(ctx, { x: doorFaceX, y: 1.13, z: b.z, nx: plazaSign, nz: 0, w: 1.24, h: 2.20 });

  // Storefront awning physically anchored to wall ledger + front eaves bar + angled wall struts
  const awningW = Math.min(b.d - 1.3, 3.8);
  const awningD = 1.44;
  const pitch = -0.26; // negative pitch keeps high edge at wall, low edge with valance outward
  const halfHoriz = Math.cos(pitch) * awningD / 2;
  const halfVert = Math.sin(-pitch) * awningD / 2;
  const rearY = 2.74;
  const awningY = rearY - halfVert;
  const frontY = awningY - halfVert;
  const awningX = wallX + plazaSign * halfHoriz;
  const frontX = wallX + plazaSign * (halfHoriz * 2);

  // Wall ledger beam carrying the awning's high edge flush into the masonry
  bevelBox(ctx, 'woodDark', wallX + plazaSign * 0.055, rearY - 0.075, b.z, 0.13, 0.15, awningW + 0.22, {
    bevel: 0.01,
    tile: 1.4,
  });
  // Front timber eaves bar directly beneath the cloth fold (behind the hanging valance)
  bevelBox(ctx, 'wood', frontX - plazaSign * 0.055, frontY - 0.045, b.z, 0.09, 0.09, awningW + 0.06, {
    bevel: 0.008,
    tile: 1.3,
  });
  // Three sloped under-cloth rafters + two outer angled knee struts (clear of central doorway!)
  const strutHalfZ = awningW / 2 - 0.16;
  for (const dz of [-strutHalfZ, 0, strutHalfZ]) {
    rodBetween(
      ctx,
      'woodDark',
      wallX + plazaSign * 0.05,
      rearY - 0.05,
      b.z + dz,
      frontX - plazaSign * 0.055,
      frontY - 0.045,
      b.z + dz,
      0.036,
      6,
    );
  }
  for (const dz of [-strutHalfZ, strutHalfZ]) {
    // Stone wall corbel pad at y = 1.94 m (above player height -> zero collision issue)
    bevelBox(ctx, 'stoneDark', wallX + plazaSign * 0.065, 1.94, b.z + dz, 0.15, 0.16, 0.14, {
      bevel: 0.01,
      tile: 1.2,
    });
    rodBetween(
      ctx,
      'wood',
      wallX + plazaSign * 0.06,
      1.95,
      b.z + dz,
      frontX - plazaSign * 0.10,
      frontY - 0.05,
      b.z + dz,
      0.042,
      6,
    );
  }
  ctx.req.awnings.push({
    type: 'awning',
    x: awningX,
    y: awningY,
    z: b.z,
    ry: plazaSign > 0 ? -Math.PI / 2 : Math.PI / 2,
    w: awningW,
    d: awningD,
    key: 'awning',
    pitch,
  });

  // Plaza upper windows, ground display windows & framed shop sign
  const signRy = plazaSign > 0 ? Math.PI / 2 : -Math.PI / 2;
  const signText = b.x > 0 ? 'BAZAAR' : 'SUPPLY';
  const signSub = b.x > 0 ? '东 市' : '军 需';
  if (b.h >= 4.8 && b.d >= 6.5) {
    // 2-row shop: two upper shuttered windows flanking the framed sign + two lower barred display windows
    for (const s of [-1, 1]) {
      addWindow(ctx, {
        x: doorFaceX,
        y: 3.84,
        z: b.z + s * 2.45,
        nx: plazaSign,
        nz: 0,
        w: 0.88,
        h: 1.00,
        shutters: true,
      });
      addWindow(ctx, {
        x: doorFaceX,
        y: 1.66,
        z: b.z + s * 2.78,
        nx: plazaSign,
        nz: 0,
        w: 0.76,
        h: 0.82,
        shutters: false,
        bars: true,
      });
    }
    bevelBox(ctx, 'woodDark', wallX + plazaSign * 0.035, 3.88, b.z, 0.08, 0.98, 2.16, { bevel: 0.01, tile: 1.4 });
    makeSign(ctx, {
      text: signText,
      sub: signSub,
      x: wallX + plazaSign * 0.082,
      y: 3.88,
      z: b.z,
      ry: signRy,
      w: 2.04,
      h: 0.88,
      seed: 120 + Math.round(b.x),
    });
  } else {
    // Compact 1-row shop: framed sign flanked by two barred clerestory windows (zero overlap!)
    bevelBox(ctx, 'woodDark', wallX + plazaSign * 0.035, 3.48, b.z, 0.08, 0.90, 1.94, { bevel: 0.01, tile: 1.4 });
    makeSign(ctx, {
      text: signText,
      sub: signSub,
      x: wallX + plazaSign * 0.082,
      y: 3.48,
      z: b.z,
      ry: signRy,
      w: 1.82,
      h: 0.80,
      seed: 120 + Math.round(b.x),
    });
    if (b.d >= 4.2) {
      for (const s of [-1, 1]) {
        addWindow(ctx, {
          x: doorFaceX,
          y: 3.48,
          z: b.z + s * 1.48,
          nx: plazaSign,
          nz: 0,
          w: 0.46,
          h: 0.58,
          shutters: false,
          bars: true,
        });
      }
    }
  }

  // 6. Street-side facade (dimension-safe windows & clear-band posters)
  const streetFaceX = streetX + streetSign * 0.006;
  const posterRy = streetSign > 0 ? Math.PI / 2 : -Math.PI / 2;
  if (b.d >= 6.5) {
    for (const s of [-1, 1]) {
      addWindow(ctx, {
        x: streetFaceX,
        y: 3.68,
        z: b.z + s * 2.05,
        nx: streetSign,
        nz: 0,
        w: 0.76,
        h: 0.96,
        shutters: true,
      });
    }
    addWindow(ctx, {
      x: streetFaceX,
      y: 1.72,
      z: b.z,
      nx: streetSign,
      nz: 0,
      w: 0.76,
      h: 0.82,
      shutters: false,
      bars: true,
    });
    ctx.req.posters.push(
      { x: streetX + streetSign * 0.025, y: 1.78, z: b.z - 2.05, ry: posterRy, cell: 'ammo', w: 0.90, h: 1.48 },
      { x: streetX + streetSign * 0.025, y: 1.78, z: b.z + 2.05, ry: posterRy, cell: 'travel', w: 0.90, h: 1.48 },
    );
  } else {
    addWindow(ctx, {
      x: streetFaceX,
      y: 3.34,
      z: b.z,
      nx: streetSign,
      nz: 0,
      w: 0.76,
      h: 0.90,
      shutters: true,
    });
    ctx.req.posters.push({
      x: streetX + streetSign * 0.025,
      y: 1.76,
      z: b.z - 0.95,
      ry: posterRy,
      cell: 'ammo',
      w: 0.86,
      h: 1.44,
    });
  }

  // 7. Rooftop cornice, 4-sided adobe parapet with stone coping, & grounded rooftop utilities
  const roofY = b.h + 0.14;
  bevelBox(ctx, 'stoneDark', b.x, b.h - 0.04, b.z, b.w + 0.14, 0.12, b.d + 0.14, { bevel: 0.016, tile: 1.9 });
  bevelBox(ctx, 'stone', b.x, b.h + 0.08, b.z, b.w + 0.24, 0.14, b.d + 0.24, { bevel: 0.02, tile: 2.0 });

  const paraH = 0.60;
  const paraT = 0.28;
  const paraMidY = roofY + paraH / 2 - 0.02;
  const copeY = roofY + paraH + 0.03;
  for (const s of [-1, 1]) {
    const px = b.x + s * (hw - paraT / 2);
    bevelBox(ctx, 'adobe', px, paraMidY, b.z, paraT, paraH, b.d - 0.04, { bevel: 0.014, tile: 1.9 });
    bevelBox(ctx, 'stone', px, copeY, b.z, paraT + 0.08, 0.11, b.d + 0.08, { bevel: 0.016, tile: 1.8 });
    const pz = b.z + s * (hd - paraT / 2);
    bevelBox(ctx, 'adobe', b.x, paraMidY, pz, b.w - paraT * 2 + 0.02, paraH, paraT, { bevel: 0.014, tile: 1.9 });
    bevelBox(ctx, 'stone', b.x, copeY, pz, b.w - paraT * 2 + 0.04, 0.11, paraT + 0.08, { bevel: 0.016, tile: 1.8 });
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      bevelBox(ctx, 'stoneDark', b.x + sx * (hw - paraT / 2), copeY + 0.03, b.z + sz * (hd - paraT / 2), 0.38, 0.14, 0.38, {
        bevel: 0.014,
        tile: 1.6,
      });
    }
  }

  // Rooftop water tank (4-legged braced timber frame + hooped tank + down-pipe) & louvered vent
  if (b.h > 4.6) {
    const tx = b.x + streetSign * 1.15;
    const tz = b.z + 1.65;
    const standH = 0.72;
    const legOff = 0.40;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        bevelBox(ctx, 'woodDark', tx + sx * legOff, roofY + standH / 2, tz + sz * legOff, 0.11, standH + 0.04, 0.11, {
          bevel: 0.008,
          tile: 1.1,
        });
      }
      rodBetween(ctx, 'wood', tx - legOff, roofY + 0.12, tz + sx * legOff, tx + legOff, roofY + standH - 0.06, tz + sx * legOff, 0.032, 5);
      rodBetween(ctx, 'wood', tx + sx * legOff, roofY + 0.12, tz - legOff, tx + sx * legOff, roofY + standH - 0.06, tz + legOff, 0.032, 5);
    }
    const deckY = roofY + standH + 0.05;
    bevelBox(ctx, 'wood', tx, deckY, tz, 1.06, 0.10, 1.06, { bevel: 0.01, tile: 1.3 });

    const tankR = 0.54;
    const tankH = 1.24;
    const tankBot = deckY + 0.04;
    put(ctx, 'rust', cylGeo(tankR, tankR, tankH, { radial: 14, tile: 1.6 }), tx, tankBot + tankH / 2, tz);
    for (const hy of [tankBot + 0.24, tankBot + tankH - 0.24]) {
      put(ctx, 'metalDark', torusGeo(tankR + 0.012, 0.024, { radialSeg: 6, tubularSeg: 14 }), tx, hy, tz, Math.PI / 2, 0, 0);
    }
    put(ctx, 'metalDark', cylGeo(tankR * 0.78, tankR + 0.03, 0.12, { radial: 14, tile: 1.4 }), tx, tankBot + tankH + 0.05, tz);
    put(ctx, 'metalDark', cylGeo(0.14, 0.15, 0.10, { radial: 8, tile: 1.0 }), tx, tankBot + tankH + 0.14, tz);
    // Vertical outlet pipe descending cleanly into roof slab
    put(ctx, 'metalDark', cylGeo(0.05, 0.05, standH + 0.14, { radial: 8, tile: 1.2 }), tx - streetSign * 0.22, roofY + (standH + 0.14) / 2, tz);

    // Grounded roof ventilation cupola
    const vx = b.x - streetSign * 1.35;
    const vz = b.z - 1.45;
    bevelBox(ctx, 'stoneDark', vx, roofY + 0.08, vz, 1.02, 0.16, 0.74, { bevel: 0.012, tile: 1.4 });
    bevelBox(ctx, 'metalDark', vx, roofY + 0.38, vz, 0.88, 0.46, 0.60, { bevel: 0.012, tile: 1.2 });
    bevelBox(ctx, 'sheet', vx, roofY + 0.65, vz, 1.02, 0.09, 0.74, { bevel: 0.008, tile: 1.3 });
  }
}

/** Preview builder (stage/WebUI & editor placements): one clean standalone 2-row shop at origin. */
export function build(ctx) {
  buildBazaarShop(ctx, { x: 0, z: 0, w: 5.6, d: 8.2, h: 5.2, style: 'shop', rows: 2 });
}

/** Map assembly builder: builds every shop in `layout.buildings` plus `shopPass` connecting arches. */
export function buildWorld(ctx) {
  const L = ctx.data.layout;
  for (const b of L.buildings ?? []) {
    buildBazaarShop(ctx, b);
  }
  for (const a of L.arches ?? []) {
    if (a.kind !== 'shopPass') continue;
    addArchMesh(ctx, a);
    const topY = (a.y ?? 0) + a.height + (a.crown ?? 0.35);
    bevelBox(ctx, 'stone', a.x, topY + 0.09, a.z, a.depth + 0.18, 0.18, a.span + 0.14, {
      bevel: 0.018,
      tile: 1.9,
    });
  }
}
