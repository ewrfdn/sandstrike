/**
 * BROADLEAF BUSH — F6 (see ISLAND_ASSETS.md §2.1).
 * Woody stems divide low and carry alternate, curved leaves along their shoots.
 * The workbench and map use the same seeded branching pattern at different leaf densities.
 */
import * as THREE from 'three';
import { makeInstanced, matrixFor, transformed, mergeGeometries, bakeVertexAO, TAU } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import { cylGeo } from '../detail.js';
import { leafCellUV, grassQuad } from './leaf-atlas.js';

export const meta = { id: 'broadleaf-bush', kind: 'world', group: 'flora', label: '阔叶灌木 · BROADLEAF BUSH' };

const UP = new THREE.Vector3(0, 1, 0);
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const BLADE_UV = leafCellUV('broad');

// Azimuth, horizontal reach and height of each main stem in radians/metres.
const STEMS = [
  [0.09, 0.66, 0.82],
  [0.81, 0.49, 1.24],
  [1.61, 0.61, 1.01],
  [2.44, 0.67, 0.86],
  [3.24, 0.42, 1.35],
  [3.98, 0.61, 0.98],
  [4.82, 0.48, 1.18],
  [5.59, 0.65, 0.76],
];
const SHOOT_NODES = [0.21, 0.51, 0.77, 1];
const PREVIEW_BLADE_ROWS = [[0, 0.62], [0.27, 1], [0.65, 1], [1, 0.56]];
const WORLD_BLADE_ROWS = [[0, 0.77], [0.49, 1], [1, 0.72]];

export function build(ctx) {
  buildBroadleafBushes(ctx, [{ x: 0, y: 0, z: 0, ry: 0.22, s: 1 }], true);
}

export function buildWorld(ctx) {
  const items = (ctx.data.layout.island?.bushes ?? []).map((p) => ({
    x: p.x, y: p.y ?? 0, z: p.z, rx: p.rx, ry: p.ry, rz: p.rz, s: p.s,
  }));
  buildBroadleafBushes(ctx, items, ctx.stage === true);
}

function push(parts, geometry, matrix) {
  parts.push(transformed(geometry, matrix));
  geometry.dispose();
}

function merge(parts) {
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return geometry;
}

function rod(parts, start, end, radius, tipRadius, radial) {
  const axis = new THREE.Vector3().subVectors(end, start);
  const length = axis.length();
  const center = new THREE.Vector3().lerpVectors(start, end, 0.5);
  const rotation = new THREE.Quaternion().setFromUnitVectors(UP, axis.divideScalar(length));
  push(parts, cylGeo(tipRadius, radius, length, { radial, tile: 0.32, open: true }),
    new THREE.Matrix4().compose(center, rotation, UNIT_SCALE));
}

function stepFrom(origin, yaw, reach, rise) {
  return new THREE.Vector3(origin.x + Math.cos(yaw) * reach, origin.y + rise, origin.z - Math.sin(yaw) * reach);
}

/** Creased blade with a curved midrib and a changing roll from petiole to tip. */
function leafBlade(length, width, rows, { lift, bend, roll, twist, cup, sweep, shade, flex, hue }) {
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const { u0, u1, v0, v1 } = BLADE_UV;
  const petioleU = THREE.MathUtils.lerp(u0, u1, 0.046);
  for (const [t, span] of rows) {
    const angle = roll + twist * t;
    const arch = length * t * (lift - bend * t);
    const midribZ = width * sweep * t * t;
    for (const side of [-1, 0, 1]) {
      const across = side * span;
      const offset = width * across * 0.5;
      const crease = Math.abs(offset) * cup * Math.sin(Math.PI * t);
      positions.push(length * t, arch + Math.sin(angle) * offset - crease, midribZ + Math.cos(angle) * offset);
      uvs.push(THREE.MathUtils.lerp(petioleU, u1, t), THREE.MathUtils.lerp(v0, v1, 0.5 + across * 0.5));
      // The foliage shader interprets RGB as occlusion, wind flex and hue.
      colors.push(shade * (0.83 + 0.17 * t), flex, hue);
    }
  }
  for (let row = 0; row < rows.length - 1; row++) {
    for (let column = 0; column < 2; column++) {
      const a = row * 3 + column;
      const b = a + 3;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function growShoot(parts, start, yaw, reach, rise, { rng, density, rows, outer }) {
  const elbow = stepFrom(start, yaw, reach * 0.52, rise * 0.64);
  const tip = stepFrom(start, yaw + (rng() - 0.5) * 0.32, reach, rise);
  rod(parts.wood, start, elbow, 0.013, 0.008, 3);
  rod(parts.wood, elbow, tip, 0.008, 0.0025, 3);

  const count = Math.round(density + rng() - 0.5);
  const firstSide = rng() < 0.5 ? -1 : 1;
  for (let i = 0; i < count; i++) {
    const terminal = i === count - 1;
    const t = terminal ? 1 : (i + 0.72 + rng() * 0.14) / (count - 0.18);
    const base = new THREE.Vector3();
    if (t < 0.52) base.lerpVectors(start, elbow, t / 0.52);
    else base.lerpVectors(elbow, tip, (t - 0.52) / 0.48);
    const side = i % 2 === 0 ? firstSide : -firstSide;
    const heading = yaw + (terminal ? (rng() - 0.5) * 0.7 : side * (0.73 + rng() * 0.82));
    const length = (0.25 + rng() * 0.16) * (terminal ? 0.90 : 1);
    const width = length * (0.55 + rng() * 0.40);
    const young = terminal && outer && rng() < 0.65;
    const shade = (young ? 0.97 : 0.77 + rng() * 0.22) * (0.78 + 0.22 * t);
    const blade = leafBlade(length, width, rows, {
      lift: (rng() - 0.29) * 0.83 + (young ? 0.19 : 0),
      bend: 0.25 + rng() * 0.60,
      roll: (rng() - 0.5) * 1.31,
      twist: (rng() - 0.5) * 1.13,
      cup: 0.14 + rng() * 0.28,
      sweep: (rng() - 0.5) * 0.33,
      shade, flex: young ? 0.93 : 0.43 + 0.40 * t,
      hue: young ? 0.12 + rng() * 0.22 : 0.35 + rng() * 0.64,
    });
    push(parts.leaf, blade, matrixFor(base.x, base.y, base.z, 0, heading, 0));
  }
}

function buildCrown(parts, preview, qualityScale) {
  const rng = makeRNG(7717);
  const rows = preview ? PREVIEW_BLADE_ROWS : WORLD_BLADE_ROWS;
  const density = (preview ? 6 : 3) * qualityScale;
  for (const [azimuth, reach, height] of STEMS) {
    const yaw = azimuth + (rng() - 0.5) * 0.22;
    const root = stepFrom(new THREE.Vector3(0.015, -0.018, -0.025), yaw, 0.02 + rng() * 0.04, 0);
    const elbow = stepFrom(root, yaw + 0.24, reach * 0.45, 0.27 + height * 0.16);
    const shoulder = stepFrom(root, yaw, reach, height);
    const radius = 0.023 + rng() * 0.010;
    rod(parts.wood, root, elbow, radius, radius * 0.72, 4);
    rod(parts.wood, elbow, shoulder, radius * 0.72, 0.011, 4);
    const firstSide = rng() < 0.5 ? -1 : 1;
    for (const [i, node] of SHOOT_NODES.entries()) {
      const outer = i >= 2;
      const start = new THREE.Vector3().lerpVectors(elbow, shoulder, node);
      const side = i % 2 === 0 ? firstSide : -firstSide;
      const angle = yaw + (node === 1 ? (rng() - 0.5) * 0.74 : side * (0.67 + rng() * 0.78));
      const twigReach = (0.23 + rng() * 0.18) * (1.11 - node * 0.34);
      const rise = (rng() - 0.40) * 0.24 + node * 0.12;
      growShoot(parts, start, angle, twigReach, rise, {
        rng: makeRNG(Math.floor(rng() * 0xffffffff)), density, rows, outer,
      });
    }
  }
}

/** Raised midrib and curled tip give the litter a shadow without a soil decal. */
function deadLeafGeometry(length, width) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, length * 0.44, 0, -width * 0.5, length * 0.44, 0.014, 0,
    length * 0.49, 0.004, width * 0.5, length, 0.009, 0,
  ], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0.5, 0.44, 0, 0.44, 0.5, 0.49, 1, 1, 0.5], 2));
  geometry.setIndex([0, 2, 1, 0, 3, 2, 2, 4, 1, 2, 3, 4]);
  geometry.computeVertexNormals();
  return geometry;
}

function buildGroundCover(parts, qualityScale) {
  const rng = makeRNG(7763);
  for (let i = 0; i < 9; i++) {
    const yaw = rng() * TAU;
    const reach = 0.13 + rng() * 0.52;
    push(parts.dead, deadLeafGeometry(0.076 + rng() * 0.062, 0.036 + rng() * 0.023),
      matrixFor(Math.cos(yaw) * reach, 0.006, Math.sin(yaw) * reach, 0, rng() * TAU, 0));
  }
  const count = Math.round(5 * qualityScale);
  for (let i = 0; i < count; i++) {
    const yaw = (i / count) * TAU + rng() * 0.8;
    const reach = 0.23 + rng() * 0.3;
    push(parts.grass, grassQuad(0.24 + rng() * 0.14, 0.15 + rng() * 0.09, i === 0 ? 'cover' : 'tuft', {
      bend: 0.02, lean: (rng() - 0.5) * 0.05,
    }), matrixFor(Math.cos(yaw) * reach, -0.018, Math.sin(yaw) * reach, 0, rng() * TAU, 0));
  }
}

function buildBroadleafBushes(ctx, items, preview) {
  if (!items.length) return;
  const { materials: M, quality } = ctx;
  const qualityScale = quality === 'lowest' ? 0.60 : quality === 'low' ? 0.75 : 1;
  const parts = { wood: [], leaf: [], dead: [], grass: [] };
  buildCrown(parts, preview, qualityScale);
  buildGroundCover(parts, qualityScale);

  const wood = bakeVertexAO(merge(parts.wood), { ground: 1.7, floor: 0.55, noise: 0.08, seed: 37 });
  const dead = bakeVertexAO(merge(parts.dead), { ground: 0.5, floor: 0.66, noise: 0.08, seed: 41 });
  const opts = { seed: 611, castShadow: true };
  makeInstanced(ctx, wood, M.barkTrop, items, 'broadleaf-bush-twigs', 'wood', opts);
  makeInstanced(ctx, merge(parts.leaf), M.bushLeaf, items, 'broadleaf-bush-leaves', 'fabric', opts);
  makeInstanced(ctx, dead, M.leafLitter, items, 'broadleaf-bush-dead-leaves', 'sand', opts);
  makeInstanced(ctx, merge(parts.grass), M.grassBlade, items, 'broadleaf-bush-ground-cover', 'fabric', opts);
}
