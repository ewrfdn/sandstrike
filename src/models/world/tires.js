import * as THREE from 'three';
import { TAU, makeInstanced, mergeGeometries } from '../core.js';
import { cylGeo, isPreview, latheGeo } from './detail.js';

export const meta = { id: 'tires', kind: 'world', group: 'clutter', label: '轮胎堆 · TIRE STACK' };

export function build(ctx) {
  buildTireFamily(ctx, true);
}

export function buildWorld(ctx) {
  buildTireFamily(ctx, false);
}

// Radius and axle offset in metres. V follows the same profile as tire-rubber.js.
// The outer diameter and stacking pitch preserve the authored map proportions.
const CASING_HALF = [
  [0.229, -0.086, 0.01],
  [0.230, -0.112, 0.04],
  [0.252, -0.127, 0.066],
  [0.302, -0.142, 0.102],
  [0.367, -0.151, 0.156],
  [0.422, -0.153, 0.201],
  [0.475, -0.141, 0.25],
  [0.512, -0.122, 0.29],
  [0.539, -0.086, 0.342],
  [0.547, -0.046, 0.395],
  [0.550, 0, 0.46],
];

const CASING_PROFILE = [
  ...CASING_HALF,
  ...CASING_HALF.slice(0, -1).reverse().map(([r, z, v]) => [r, -z, 0.92 - v]),
  // Two beads frame the open wheel hole. The liner recesses into the casing.
  [0.294, 0.110, 0.93],
  [0.418, 0.076, 0.95],
  [0.479, 0, 0.965],
  [0.418, -0.076, 0.98],
  [0.294, -0.110, 0.997],
  [0.229, -0.086, 1.01],
];

function casingGeometry(detailed) {
  const profile = detailed ? CASING_PROFILE
    : CASING_PROFILE.filter((_, i) => i % 2 === 0 || i === CASING_PROFILE.length - 1);
  const points = profile.map(([r, z]) => new THREE.Vector2(r, z));
  const geometry = new THREE.LatheGeometry(points, detailed ? 64 : 22);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, profile[i % profile.length][2]);
  // Lathe revolves around Y. The assembled wheel lies in XY with the axle on Z.
  return geometry.rotateX(Math.PI / 2);
}

function turnedSteel(profile, segments) {
  return latheGeo(profile, { segments, tile: 0.85 }).rotateX(Math.PI / 2);
}

/** The pressed dish has actual openings for air and the axle. */
function wheelDish(detailed) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, 0.216, 0, TAU, false);
  const axle = new THREE.Path();
  axle.absarc(0, 0, 0.047, 0, TAU, true);
  shape.holes.push(axle);
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    const vent = new THREE.Path();
    vent.absellipse(Math.cos(a) * 0.151, Math.sin(a) * 0.151, 0.020, 0.036, 0, TAU, true, a);
    shape.holes.push(vent);
  }

  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.017,
    bevelEnabled: detailed,
    bevelSize: 0.0025,
    bevelThickness: 0.0025,
    bevelSegments: 1,
    curveSegments: detailed ? 8 : 3,
  }).translate(0, 0, -0.081);
}

function rimGeometry(detailed) {
  const segments = detailed ? 40 : 18;
  const parts = [
    // Barrel and rolled flange lips. The steel seats inside the rubber bead.
    turnedSteel([
      [0.213, -0.119], [0.234, -0.119], [0.239, -0.112], [0.232, -0.101],
      [0.224, -0.077], [0.224, 0.077], [0.232, 0.101], [0.239, 0.112],
      [0.234, 0.119], [0.213, 0.118], [0.213, -0.119],
    ], segments),
    wheelDish(detailed),
  ];
  if (detailed) {
    parts.push(turnedSteel([
      [0.046, -0.083], [0.046, -0.102], [0.050, -0.108],
      [0.059, -0.105], [0.061, -0.082], [0.046, -0.083],
    ], segments));
    for (let i = 0; i < 5; i++) {
      const a = 0.17 + i * TAU / 5;
      parts.push(cylGeo(0.011, 0.013, 0.021, { radial: 6, tile: 0.54 })
        .rotateX(-Math.PI / 2)
        .translate(Math.cos(a) * 0.089, Math.sin(a) * 0.089, -0.092));
    }
  }
  // Lathe parts and the extruded vent faces need the same index format to merge.
  const nonIndexed = parts.map((part) => part.index ? part.toNonIndexed() : part);
  const rim = mergeGeometries(nonIndexed);
  for (const part of new Set([...parts, ...nonIndexed])) part.dispose();
  return rim;
}

function buildTireFamily(ctx, preview) {
  const tireItems = [];
  const rimItems = [];
  const stacks = preview ? [[0, 0, 4]] : (ctx.data.layout.tireStacks ?? []);
  stacks.forEach(([x, z, count], stack) => {
    for (let i = 0; i < count; i++) {
      const yaw = (stack * 1.13 + i * 1.94) % TAU;
      const shift = preview ? 0.025 * (i % 3) : 0;
      const tire = {
        x: x + Math.cos(yaw) * shift, y: 0.155 + i * 0.30, z: z + Math.sin(yaw) * shift,
        rx: Math.PI / 2, ry: yaw, rz: preview && i === count - 1 ? 0.032 : 0, s: 1,
      };
      tireItems.push(tire);
      if (i === count - 1 || (i + stack) % 3 === 1) rimItems.push(tire);
    }
  });
  if (!tireItems.length) return;

  const detailed = preview || isPreview(ctx);
  const M = ctx.materials;
  makeInstanced(ctx, casingGeometry(detailed), M.tireRubber ?? M.rubber, tireItems, 'tires', 'metal', { seed: 47 });
  makeInstanced(ctx, rimGeometry(detailed), M.tireRim ?? M.metalDark, rimItems, 'tire-rims', 'metal', { seed: 83 });
}
