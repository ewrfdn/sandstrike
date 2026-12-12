/**
 * SANDSTRIKE // modular fortified desert corner tower (`corner-tower`).
 *
 * Standalone previewable & placeable corner bastion module, also assembled at each
 * corner entry in `ctx.data.layout.towers` (`kind === 'corner'`) by `boundary.js`.
 *
 * Fixes & upgrades over the legacy corner-tower box stack:
 *   - Two-step grounded sandstone plinth + alternating stone corner quoins up the shaft.
 *   - Recessed stone-framed arrow slits on all four faces, positioned cleanly above the
 *     inward banner mount so nothing overlaps.
 *   - Machicolation stone corbels physically supporting the overhanging crown cornice.
 *   - Continuous parapet ring + properly seated corner and mid-face merlons with bevelled
 *     stone caps (no overhanging/floating corner blocks).
 *   - Wrought-iron lantern bracket with wall brace and banner crossbar.
 */
import { boxBatch, faceRotation, rodBetween } from '../core.js';
import {
  addArrowSlit,
  addQuoinColumn,
  addVigaRow,
  bevelBox,
} from './arch-kit.js';

export const meta = {
  id: 'corner-tower',
  kind: 'world',
  group: 'architecture',
  label: '城角箭塔 · CORNER TOWER',
};

export const DEFAULT_TOWER = Object.freeze({ x: 0, z: 0, w: 3.8, d: 3.8, h: 8.6, kind: 'corner' });

/**
 * Build ONE desert corner bastion tower.
 * `withBanner` / `withLantern` default true on map instances (using inward quadrant sign)
 * and place them on the `-Z` front face on the isolated stage preview.
 */
export function buildCornerTower(ctx, t, { withBanner = true, withLantern = true } = {}) {
  const { x, z, w, d, h } = t;
  const hw = w / 2;
  const hd = d / 2;
  const preview = ctx.stage === true || (x === 0 && z === 0);

  // 1. Two-step grounded sandstone plinth (y = 0 .. 1.38 m)
  bevelBox(ctx, 'stoneDark', x, 0.22, z, w + 0.44, 0.44, d + 0.44, { bevel: 0.024, tile: 2.0 });
  boxBatch(ctx, 'stone', x, 0.84, z, w + 0.28, 0.84, d + 0.28, { tile: 2.0 });
  bevelBox(ctx, 'stoneDark', x, 1.31, z, w + 0.38, 0.14, d + 0.38, { bevel: 0.022, tile: 1.9 });

  // 2. Main adobe tower shaft (y = 1.36 .. h - 0.18)
  const shaftBot = 1.36;
  const corniceBot = h - 0.16;
  const shaftH = corniceBot - shaftBot;
  boxBatch(ctx, 'adobe', x, shaftBot + shaftH / 2, z, w, shaftH, d, { tile: 2.4 });

  // 3. Alternating sandstone corner quoins cleanly spanning plinth cap to corbel belt
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addQuoinColumn(ctx, {
        cornerX: x + sx * hw,
        cornerZ: z + sz * hd,
        sx,
        sz,
        y0: 1.38,
        y1: h - 0.60,
        courseH: 0.50,
        longLen: 0.58,
        shortLen: 0.36,
        protrude: 0.08,
      });
    }
  }

  // 4. Mid-shaft bevelled stone belt course (breaks up the 8.6 m vertical tower mass)
  bevelBox(ctx, 'stoneDark', x, 4.78, z, w + 0.22, 0.20, d + 0.22, { bevel: 0.02, tile: 1.9 });

  // 5. Recessed stone-framed arrow slits on all 4 faces (high at y = 6.18 m, clear of banners)
  const slitY = Math.min(h - 2.35, 6.18);
  const faces = [
    { fx: x + hw, fz: z, nx: 1, nz: 0 },
    { fx: x - hw, fz: z, nx: -1, nz: 0 },
    { fx: x, fz: z + hd, nx: 0, nz: 1 },
    { fx: x, fz: z - hd, nx: 0, nz: -1 },
  ];
  for (const f of faces) {
    addArrowSlit(ctx, {
      x: f.fx,
      y: slitY,
      z: f.fz,
      nx: f.nx,
      nz: f.nz,
      slitW: 0.22,
      slitH: 1.08,
      frameW: 0.18,
    });
  }

  // 6. Projecting timber vigas beneath the machicolation corbels
  const vigaY = h - 0.84;
  for (const s of [-1, 1]) {
    addVigaRow(ctx, { axis: 'x', start: x - hw + 0.85, end: x + hw - 0.85, fixedFace: z + s * hd, y: vigaY, normalSign: s, step: 1.05, radius: 0.07, protrude: 0.22 });
    addVigaRow(ctx, { axis: 'z', start: z - hd + 0.85, end: z + hd - 0.85, fixedFace: x + s * hw, y: vigaY, normalSign: s, step: 1.05, radius: 0.07, protrude: 0.22 });
  }

  // 7. Machicolation stone corbels around all 4 sides supporting the overhanging crown
  const corbelY = h - 0.34;
  for (const s of [-1, 1]) {
    for (let i = -1; i <= 1; i++) {
      const off = i * (w * 0.30);
      bevelBox(ctx, 'stoneDark', x + off, corbelY, z + s * (hd + 0.11), 0.28, 0.36, 0.34, { bevel: 0.016, tile: 1.4 });
      bevelBox(ctx, 'stoneDark', x + s * (hw + 0.11), corbelY, z + off, 0.34, 0.36, 0.28, { bevel: 0.016, tile: 1.4 });
    }
  }

  // 8. Overhanging crown cornice + hollow four-sided parapet ring + recessed roof deck
  const crownW = w + 0.52;
  const crownD = d + 0.52;
  const corniceTop = h + 0.18;
  bevelBox(ctx, 'stone', x, (corniceBot + corniceTop) / 2, z, crownW, corniceTop - corniceBot, crownD, {
    bevel: 0.024,
    tile: 2.0,
  });

  const parapetH = 0.62;
  const parapetThick = 0.46;
  const parapetOuterW = w + 0.42;
  const parapetOuterD = d + 0.42;
  const parapetTop = corniceTop + parapetH;
  const copingH = 0.11;
  const copingTop = parapetTop + copingH;

  // Recessed stone roof floor inside parapet
  boxBatch(ctx, 'stoneDark', x, corniceTop + 0.04, z, parapetOuterW - parapetThick * 1.8, 0.08, parapetOuterD - parapetThick * 1.8, { tile: 2.0 });

  // Four continuous adobe parapet walls + bevelled sandstone coping slabs
  for (const s of [-1, 1]) {
    bevelBox(ctx, 'adobe', x, corniceTop + parapetH / 2 - 0.01, z + s * (parapetOuterD / 2 - parapetThick / 2), parapetOuterW, parapetH + 0.02, parapetThick, { bevel: 0.016, tile: 2.0 });
    bevelBox(ctx, 'stone', x, parapetTop + copingH / 2, z + s * (parapetOuterD / 2 - parapetThick / 2), parapetOuterW + 0.08, copingH, parapetThick + 0.08, { bevel: 0.016, tile: 1.8 });

    const sideLen = parapetOuterD - parapetThick * 2 + 0.04;
    bevelBox(ctx, 'adobe', x + s * (parapetOuterW / 2 - parapetThick / 2), corniceTop + parapetH / 2 - 0.01, z, parapetThick, parapetH + 0.02, sideLen, { bevel: 0.016, tile: 2.0 });
    bevelBox(ctx, 'stone', x + s * (parapetOuterW / 2 - parapetThick / 2), parapetTop + copingH / 2, z, parapetThick + 0.08, copingH, sideLen + 0.04, { bevel: 0.016, tile: 1.8 });
  }

  // 9. Seated corner turret merlons + mid-face merlons (embedded 3 cm into copingTop — ZERO float!)
  const merlonCornerSize = 0.88;
  const cornerMerlonH = 0.60;
  const cornerCapH = 0.11;
  const cornerOffX = parapetOuterW / 2 - merlonCornerSize / 2 + 0.02;
  const cornerOffZ = parapetOuterD / 2 - merlonCornerSize / 2 + 0.02;
  const embed = 0.03;

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const mx = x + sx * cornerOffX;
      const mz = z + sz * cornerOffZ;
      const bodyH = cornerMerlonH - cornerCapH + embed;
      bevelBox(ctx, 'adobe', mx, copingTop - embed + bodyH / 2, mz, merlonCornerSize, bodyH, merlonCornerSize, {
        bevel: 0.018,
        tile: 1.9,
      });
      bevelBox(ctx, 'stone', mx, copingTop + cornerMerlonH - cornerCapH / 2, mz, merlonCornerSize + 0.08, cornerCapH, merlonCornerSize + 0.08, {
        bevel: 0.018,
        tile: 1.7,
      });
    }
  }

  // Mid-face merlons centered between corner merlons
  const midH = 0.48;
  const midBodyH = midH - cornerCapH + embed;
  for (const s of [-1, 1]) {
    const mz = z + s * (parapetOuterD / 2 - parapetThick / 2);
    bevelBox(ctx, 'adobe', x, copingTop - embed + midBodyH / 2, mz, 0.84, midBodyH, parapetThick, { bevel: 0.016, tile: 1.9 });
    bevelBox(ctx, 'stone', x, copingTop + midH - cornerCapH / 2, mz, 0.92, cornerCapH, parapetThick + 0.08, { bevel: 0.016, tile: 1.7 });

    const mx = x + s * (parapetOuterW / 2 - parapetThick / 2);
    bevelBox(ctx, 'adobe', mx, copingTop - embed + midBodyH / 2, z, parapetThick, midBodyH, 0.84, { bevel: 0.016, tile: 1.9 });
    bevelBox(ctx, 'stone', mx, copingTop + midH - cornerCapH / 2, z, parapetThick + 0.08, cornerCapH, 0.92, { bevel: 0.016, tile: 1.7 });
  }

  // 10. Wrought-iron lantern bracket + banner crossbar on the inward face
  const inX = preview ? 0 : Math.sign(-x || 1);
  const inZ = preview ? -1 : Math.sign(-z || 1);

  if (withLantern) {
    if (preview) {
      const fz = z - hd;
      const lx = x + 1.05;
      bevelBox(ctx, 'metalDark', lx, 6.72, fz - 0.02, 0.14, 0.28, 0.04, { bevel: 0.004, tile: 0.8 });
      bevelBox(ctx, 'metalDark', lx, 6.80, fz - 0.22, 0.055, 0.055, 0.44, { bevel: 0.004, tile: 0.8 });
      rodBetween(ctx, 'metalDark', lx, 6.58, fz - 0.03, lx, 6.78, fz - 0.34, 0.02, 5);
      ctx.req.lanterns.push({ x: lx, y: 6.40, z: fz - 0.38, kind: 'warm', size: 0.28, hang: 6.78 });
    } else {
      const faceX = x + inX * hw;
      const lz = z + inZ * 1.15;
      bevelBox(ctx, 'metalDark', faceX + inX * 0.02, 6.72, lz, 0.04, 0.28, 0.14, { bevel: 0.004, tile: 0.8 });
      bevelBox(ctx, 'metalDark', faceX + inX * 0.22, 6.80, lz, 0.44, 0.055, 0.055, { bevel: 0.004, tile: 0.8 });
      rodBetween(ctx, 'metalDark', faceX + inX * 0.03, 6.58, lz, faceX + inX * 0.34, 6.78, lz, 0.02, 5);
      ctx.req.lanterns.push({ x: faceX + inX * 0.38, y: 6.40, z: lz, kind: 'warm', size: 0.28, hang: 6.78 });
    }
  }

  if (withBanner) {
    // Mounted below the mid-shaft stone belt (y = 4.55 top bar -> bottom y = 1.75), clear of arrow slits
    const bw = 1.9;
    const bh = 2.8;
    const barY = 4.56;
    if (preview) {
      const fz = z - hd - 0.09;
      bevelBox(ctx, 'metalDark', x, barY, fz, bw + 0.24, 0.06, 0.06, { bevel: 0.006, tile: 0.8 });
      for (const s of [-1, 1]) {
        bevelBox(ctx, 'metalDark', x + s * (bw / 2 + 0.04), barY, z - hd - 0.04, 0.06, 0.08, 0.14, { bevel: 0.004, tile: 0.8 });
      }
      ctx.req.banners.push({
        key: 'title',
        x,
        y: barY - bh / 2,
        z: fz - 0.01,
        ry: Math.PI,
        w: bw,
        h: bh,
        sway: 0.025,
        anchor: 'top',
      });
    } else {
      const fx = x + inX * (hw + 0.09);
      bevelBox(ctx, 'metalDark', fx, barY, z, 0.06, 0.06, bw + 0.24, { bevel: 0.006, tile: 0.8 });
      for (const s of [-1, 1]) {
        bevelBox(ctx, 'metalDark', x + inX * (hw + 0.04), barY, z + s * (bw / 2 + 0.04), 0.14, 0.08, 0.06, { bevel: 0.004, tile: 0.8 });
      }
      ctx.req.banners.push({
        key: 'title',
        x: fx + inX * 0.01,
        y: barY - bh / 2,
        z,
        ry: faceRotation(inX, 0),
        w: bw,
        h: bh,
        sway: 0.025,
        anchor: 'top',
      });
    }
  }
}

/** Preview builder (stage/WebUI & editor placements): one standalone fortified corner tower. */
export function build(ctx) {
  buildCornerTower(ctx, DEFAULT_TOWER, { withBanner: true, withLantern: true });
}

/** Map assembly builder: builds every corner tower in `ctx.data.layout.towers`. */
export function buildWorld(ctx) {
  for (const t of ctx.data.layout.towers ?? []) {
    if (t.kind !== 'corner') continue;
    buildCornerTower(ctx, t, { withBanner: true, withLantern: true });
  }
}
