import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { TAU, makeInstanced, matrixFor, mergeGeometries } from '../core.js';
import { makeRNG, lerp } from '../../utils.js';

export const meta = { id: 'rubble', kind: 'world', group: 'clutter', label: '碎石堆 · RUBBLE' };

const MAP_SPOTS = [
  [-31.5, 20.0, 8], [31.4, 12.0, 6], [-30.8, 6.0, 7], [30.6, 2.0, 5],
  [-16.0, -29.5, 10], [16.5, -29.8, 11], [-10.5, 19.5, 6], [11.5, 19.0, 6],
  [22.0, -20.5, 7], [-22.5, -20.8, 8], [-11.5, -25.5, 7], [12.0, -17.0, 6],
  [-28.0, -30.5, 9], [28.5, -30.4, 9], [-25.0, 22.0, 6], [25.0, -31.0, 6],
];

// Each ring supplies a height, a radius and a sideways shift. The inset rings
// break the corners, while the tilted upper face leaves a broad fracture plane.
const PROFILES = {
  block: { sides: 6, rings: [[-0.5, 0.75, 0], [-0.32, 1, 0], [0.29, 0.95, 0.03], [0.5, 0.73, 0.08]], rake: 0.14 },
  slab: { sides: 7, rings: [[-0.5, 0.84, -0.02], [-0.29, 1, 0], [0.27, 0.98, 0.02], [0.5, 0.82, 0.04]], rake: 0.22 },
  wedge: { sides: 5, rings: [[-0.5, 0.82, -0.08], [-0.24, 1, -0.02], [0.21, 0.81, 0.13], [0.5, 0.52, 0.27]], rake: 0.40 },
  chip: { sides: 5, rings: [[-0.5, 0.70, 0], [-0.18, 1, 0.02], [0.5, 0.63, 0.16]], rake: 0.32 },
};

// Footing rocks, leaning slabs and smaller pieces wedged across the crown.
const CORE = [
  { form: 'block', at: [-0.24, 0.13], size: [0.60, 0.37, 0.47], turn: -0.35, pitch: 0.10 },
  { form: 'block', at: [0.18, 0.15], size: [0.55, 0.30, 0.44], turn: 0.76, pitch: -0.08 },
  { form: 'wedge', at: [-0.49, 0.02], size: [0.37, 0.26, 0.34], turn: 2.50, roll: 0.16 },
  { form: 'slab', at: [-0.08, -0.19], size: [0.60, 0.14, 0.37], turn: 0.24, pitch: 0.15, roll: -0.14, lift: 0.03 },
  { form: 'wedge', at: [0.34, -0.13], size: [0.37, 0.18, 0.28], turn: 0.71, pitch: -0.08 },
  { form: 'block', at: [-0.01, 0.36], size: [0.39, 0.22, 0.27], turn: -1.10, roll: 0.12 },
  { form: 'slab', at: [-0.17, 0.12], size: [0.58, 0.11, 0.40], turn: -0.51, pitch: 0.26, roll: 0.29, lift: 0.225 },
  { form: 'wedge', at: [0.135, 0.21], size: [0.34, 0.20, 0.28], turn: 2.15, pitch: 0.06, roll: -0.35, lift: 0.185 },
  { form: 'slab', at: [-0.31, -0.10], size: [0.34, 0.10, 0.23], turn: -0.63, pitch: 0.35, roll: -0.23, lift: 0.13 },
];

const STONE_TONES = [0xf2dfc8, 0xf3eee1, 0xcdd0c7, 0xd5c1ac, 0xe2ddcf, 0xe8e8dc]
  .map((hex) => new THREE.Color(hex));

function fragment(rng, form, [width, height, depth]) {
  const { sides, rings, rake } = PROFILES[form];
  const phase = rng() * 0.48;
  const slopeX = (rng() - 0.5) * rake * 2;
  const slopeZ = (rng() - 0.5) * rake * 1.7;
  const perimeter = Array.from({ length: sides }, (_, i) => {
    const az = phase + (i + (rng() - 0.5) * 0.41) / sides * TAU;
    const radius = 0.84 + rng() * 0.24;
    return [Math.cos(az) * radius, Math.sin(az) * radius];
  });
  const points = [];
  for (const [level, radius, shear] of rings) {
    const heightTurn = level + 0.5;
    const shiftZ = (rng() - 0.5) * 0.13;
    for (const [x, z] of perimeter) {
      points.push(new THREE.Vector3(
        (x * radius + shear) * width * 0.5,
        (level + (x * slopeX + z * slopeZ) * heightTurn) * height,
        (z * radius + shiftZ) * depth * 0.5,
      ));
    }
  }
  const geometry = new ConvexGeometry(points);
  geometry.computeBoundingBox();
  return geometry;
}

/** Project each face in metres and bake a slight dust-darkening toward the ground. */
function finishFragment(geometry, rng) {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const bounds = geometry.boundingBox;
  const height = bounds.max.y - bounds.min.y;
  const tone = STONE_TONES[Math.floor(rng() * STONE_TONES.length)];
  const uOffset = rng();
  const vOffset = rng();
  const tile = 1.15;
  const uv = new Float32Array(p.count * 2);
  const color = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i));
    const horizontal = ny >= nx && ny >= nz;
    uv[2 * i] = uOffset + (horizontal || nz >= nx ? x : z) / tile;
    uv[2 * i + 1] = vOffset + (horizontal ? z : y) / tile;
    const heightFactor = (y - bounds.min.y) / height;
    const shade = 0.74 + 0.20 * Math.min(1, heightFactor * 2) + 0.08 * Math.max(0, n.getY(i));
    color[3 * i] = tone.r * shade;
    color[3 * i + 1] = tone.g * shade;
    color[3 * i + 2] = tone.b * shade;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
}

function buildPileGeometry(detail) {
  const rng = makeRNG(71852);
  const parts = [];
  const add = ({ form, at: [x, z], size, turn = 0, pitch = 0, roll = 0, lift = 0 }) => {
    const geometry = fragment(rng, form, size);
    geometry.applyMatrix4(matrixFor(x, 0, z, pitch, turn, roll));
    // Reserve a shallow contact patch below the surface, even on tilted fragments.
    const bury = Math.min(0.017, size[1] * 0.23);
    geometry.translate(0, lift - geometry.boundingBox.min.y - bury, 0);
    finishFragment(geometry, rng);
    parts.push(geometry);
  };
  for (const rock of CORE) add(rock);

  // Large fragments lodge against the main pile; progressively smaller debris
  // spreads past the foot along the open front and right sides.
  const apronCount = detail ? 24 : 14;
  const gravelCount = detail ? 32 : 13;
  for (let i = 0; i < apronCount + gravelCount; i++) {
    const gravel = i >= apronCount;
    const az = rng() * TAU;
    const r = gravel ? lerp(0.76, 1.13, rng()) : lerp(0.55, 0.84, rng());
    const s = gravel ? lerp(0.025, 0.092, rng()) : lerp(0.092, 0.245, rng());
    const spread = 1 + Math.max(0, Math.cos(az)) * 0.16 + Math.max(0, -Math.sin(az)) * 0.20;
    add({
      form: gravel || i % 4 === 2 ? 'chip' : i % 3 === 0 ? 'wedge' : 'slab',
      at: [0.78 * Math.cos(az) * r * spread, 0.56 * Math.sin(az) * r * spread + 0.055],
      size: [s, s * lerp(0.30, 0.70, rng()), s * lerp(0.55, 1.04, rng())],
      turn: rng() * TAU,
      pitch: (rng() - 0.5) * 0.58,
      roll: (rng() - 0.5) * 0.60,
    });
  }

  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return geometry;
}

/** Catalogue and manually placed asset. */
export function build(ctx) {
  makeInstanced(ctx, buildPileGeometry(ctx.stage === true), ctx.materials.rubbleStone,
    [{ x: 0, y: 0, z: 0 }], 'rubble', 'stone', { seed: 46 });
}

/** Low-cost loose stones for the existing outpost dressing patches. */
export function buildWorld(ctx) {
  const geometry = fragment(makeRNG(11), 'chip', [0.42, 0.24, 0.39]);
  finishFragment(geometry, makeRNG(8381));
  const points = geometry.attributes.position;
  const rotation = new THREE.Euler();
  const point = new THREE.Vector3();
  const rng = makeRNG(551);
  const items = [];
  for (const [cx, cz, count] of MAP_SPOTS) {
    for (let i = 0; i < count; i++) {
      const x = cx + (rng() - 0.5) * 3.6;
      const rise = rng();
      const z = cz + (rng() - 0.5) * 3.0;
      const ry = rng() * TAU;
      const rx = (rng() - 0.5) * 0.3;
      const s = 0.4 + rng() * 1.2;
      const sy = s * (0.86 + rise * 0.26);
      rotation.set(rx, ry, 0, 'YXZ');
      let lowest = Infinity;
      for (let k = 0; k < points.count; k++) {
        point.set(points.getX(k) * s, points.getY(k) * sy, points.getZ(k) * s).applyEuler(rotation);
        lowest = Math.min(lowest, point.y);
      }
      items.push({ x, y: -lowest - 0.014 * s, z, rx, ry, sx: s, sy, sz: s });
    }
  }
  makeInstanced(ctx, geometry, ctx.materials.rubbleStone,
    items, 'rubble', 'stone', { seed: 46, castShadow: false });
}
