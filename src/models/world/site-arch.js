/**
 * SANDSTRIKE // modular bomb-site ceremonial stone arch (`site-arch`).
 *
 * Fixes legacy defects:
 *   - Arch extrusion now uses world-scaled stone UVs with zero ground-bury protrusion
 *     below y = 0, plus dressed impost capitals, proud keystone, and bevelled top cornice.
 *   - Stepped pier plinths align in arch-local space (`a.rot`).
 *   - Hanging A SITE / B SITE sign sits directly beneath the arch soffit inside a
 *     double-sided steel frame suspended by two wrought-iron rods anchored into the stone
 *     arch curve (previously floated 0.62 m in front of the arch with no hangers).
 */
import * as THREE from 'three';
import { addArchMesh, makeSign, matrixFor } from '../core.js';
import { makeLocalEmitter } from './arch-kit.js';

export const meta = {
  id: 'site-arch',
  kind: 'world',
  group: 'architecture',
  label: 'A点拱门 · SITE ARCH',
};

const DEFAULT_SITE_ARCH = Object.freeze({
  x: 0,
  z: 0,
  span: 6.2,
  height: 5.6,
  depth: 1.1,
  pierW: 0.55,
  rot: 0,
  solidPiers: true,
  style: 'stone',
  cell: 'A',
  label: 'ALPHA ARCH',
});

/** Build ONE ceremonial site archway + physically suspended double-sided site sign. */
export function buildSiteArch(ctx, a) {
  addArchMesh(ctx, a);

  const rot = a.rot ?? 0;
  const y0 = a.y ?? 0;
  const pierW = a.pierW ?? 0.55;
  const radius = Math.max(0.4, a.span / 2 - pierW);
  const springY = Math.max(0.6, a.height - radius);
  const base = matrixFor(a.x, y0, a.z, 0, rot, 0);
  const p = makeLocalEmitter(ctx, base);

  // 1. Grounded stepped stone base plinths for both free-standing piers (stay within 0.25 m of pier)
  const off = a.span / 2 - pierW / 2;
  for (const s of [-1, 1]) {
    p.bevel('stone', s * off, 0.21, 0, pierW + 0.36, 0.42, a.depth + 0.36, { bevel: 0.02, tile: 1.75 });
    p.bevel('stoneDark', s * off, 0.46, 0, pierW + 0.42, 0.10, a.depth + 0.42, { bevel: 0.016, tile: 1.7 });
  }

  // 2. Double-sided framed site sign suspended cleanly from the arch soffit by two iron rods
  const signW = Math.min(2.3, radius * 1.4);
  const signH = 0.94;
  const signY = a.height - 1.05;
  const signTop = signY + signH / 2;
  p.bevel('metalDark', 0, signY, 0, signW + 0.14, signH + 0.12, 0.09, { bevel: 0.012, tile: 1.2 });

  const rodOffX = Math.min(signW * 0.38, radius * 0.65);
  const soffitY = springY + Math.sqrt(Math.max(0.04, radius * radius - rodOffX * rodOffX));
  const rodTop = soffitY + 0.06; // embed 6 cm into arch stone voussoirs
  const rodBot = signTop - 0.02;
  const rodLen = Math.max(0.15, rodTop - rodBot);
  for (const s of [-1, 1]) {
    // Iron suspension rod + top soffit anchor plate + lower sign clevis
    p.cyl('metalDark', s * rodOffX, rodBot + rodLen / 2, 0, 0.028, 0.028, rodLen, { radial: 8, tile: 1.0 });
    p.bevel('rust', s * rodOffX, soffitY - 0.01, 0, 0.14, 0.06, 0.14, { bevel: 0.008, tile: 0.8 });
    p.bevel('rust', s * rodOffX, signTop + 0.04, 0, 0.10, 0.10, 0.13, { bevel: 0.008, tile: 0.8 });
  }

  // Front (+Z) and back (-Z) painted metal plates on the frame
  const text = a.cell === 'A' ? 'A SITE' : 'B SITE';
  const sub = a.cell === 'A' ? 'A 点 · 阿 尔 法' : 'B 点 · 布 拉 沃';
  const accent = a.cell === 'A' ? '#8f3b2a' : '#2f6470';
  const seedBase = a.cell === 'A' ? 181 : 182;
  const localPos = new THREE.Vector3();
  for (const dir of [1, -1]) {
    localPos.set(0, signY, dir * 0.052).applyMatrix4(base);
    makeSign(ctx, {
      text,
      sub,
      x: localPos.x,
      y: localPos.y,
      z: localPos.z,
      ry: rot + (dir < 0 ? Math.PI : 0),
      w: signW,
      h: signH,
      seed: seedBase + (dir < 0 ? 10 : 0),
      accent,
    });
  }
}

/** Preview builder (stage/WebUI & editor placements): centered at origin. */
export function build(ctx) {
  const src = ctx.data?.layout?.siteArches?.[0] ?? DEFAULT_SITE_ARCH;
  buildSiteArch(ctx, { ...src, x: 0, z: 0, rot: 0 });
}

/** Map assembly builder: builds every instance from `ctx.data.layout.siteArches`. */
export function buildWorld(ctx) {
  const L = ctx.data.layout;
  for (const a of L.siteArches ?? []) {
    buildSiteArch(ctx, a);
  }
}
