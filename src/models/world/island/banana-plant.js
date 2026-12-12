/**
 * A banana clump with overlapping leaf sheaths, curved blade surfaces and a
 * hanging inflorescence. The preview and map use the same seeded plant layout.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeInstanced, matrixFor, TAU } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import { latheGeo } from '../detail.js';
import { leafCellUV } from './leaf-atlas.js';

export const meta = { id: 'banana-plant', kind: 'world', group: 'flora', label: '芭蕉丛 · BANANA PLANT' };

const STEMS = [
  { x: -0.21, z: 0.18, h: 2.08, lean: 0.24, yaw: 1.75, radius: 0.135, count: 7 },
  { x: 0.39, z: 0.09, h: 1.69, lean: 0.27, yaw: 0.39, radius: 0.108, count: 6 },
  { x: -0.33, z: -0.36, h: 1.18, lean: 0.19, yaw: 2.52, radius: 0.077, count: 4 },
  { x: 0.41, z: -0.52, h: 0.55, lean: 0.11, yaw: 1.14, radius: 0.044, count: 3 },
];
const BLADE_UV = {
  intact: leafCellUV('broad'),
  torn: leafCellUV('banana'),
  young: leafCellUV('fern'),
  dry: leafCellUV('vine'),
};
const PALETTE = {
  sheathBase: new THREE.Color(0x8c805b),
  sheathTop: new THREE.Color(0xa2b371),
  petiole: new THREE.Color(0x789851),
  rib: new THREE.Color(0x9db772),
  peduncle: new THREE.Color(0x798d51),
  fruitBase: new THREE.Color(0x7b9950),
  fruitTip: new THREE.Color(0x9fb368),
  budTip: new THREE.Color(0x50203b),
  budBase: new THREE.Color(0x913f5e),
};
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const mix = THREE.MathUtils.lerp;

function pushTube(parts, samples, sides, colorAt, flatten = 1) {
  const positions = [];
  const color = [];
  const uv = [];
  const index = [];
  const last = samples.length - 1;
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  for (let row = 0; row <= last; row++) {
    const { point, radius } = samples[row];
    tangent.subVectors(samples[Math.min(last, row + 1)].point, samples[Math.max(0, row - 1)].point).normalize();
    if (!row) normal.copy(Math.abs(tangent.y) < 0.8 ? UP : RIGHT);
    normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
    binormal.crossVectors(tangent, normal);
    for (let side = 0; side < sides; side++) {
      const az = side / sides * TAU;
      const r = radius * Math.cos(az) * flatten;
      const b = radius * Math.sin(az);
      positions.push(
        point.x + normal.x * r + binormal.x * b,
        point.y + normal.y * r + binormal.y * b,
        point.z + normal.z * r + binormal.z * b,
      );
      const tint = colorAt(row / last, az);
      tint.toArray(color, color.length);
      uv.push(side / sides, row / last);
      if (row === last) continue;
      const a = row * sides + side;
      const next = row * sides + (side + 1) % sides;
      index.push(a, next, a + sides, next, next + sides, a + sides);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  parts.push(geo);
}

function stemPoint(stem, t) {
  const lean = stem.lean * t ** 1.7;
  return new THREE.Vector3(
    stem.x + Math.cos(stem.yaw) * lean,
    mix(-0.028, stem.h, t),
    stem.z - Math.sin(stem.yaw) * lean,
  );
}

const SHEATHS = [
  [0, 1.09], [0.08, 1], [0.28, 0.79], [0.305, 0.85], [0.54, 0.68],
  [0.565, 0.73], [0.75, 0.58], [0.775, 0.62], [0.94, 0.47], [1, 0.25],
];

function addStem(parts, stem, detail) {
  const samples = SHEATHS.map(([t, radius]) => ({ point: stemPoint(stem, t), radius: radius * stem.radius }));
  const tint = new THREE.Color();
  pushTube(parts, samples, detail ? 9 : 7, (t, az) => {
    const fiber = Math.sin(az * 4 + stem.yaw + t * 1.8) * 0.1 + Math.sin(az * 7 - t * 2.2) * 0.04;
    const seam = (Math.cos(az + t * 3.8 + stem.yaw) * 0.5 + 0.5) ** 9;
    return tint.copy(PALETTE.sheathBase).lerp(PALETTE.sheathTop, t * 0.9)
      .multiplyScalar(0.76 + t * 0.25 + fiber - 0.17 * seam);
  });
}

/** An arc in the blade's lengthwise plane, with a sideways bend toward the tip. */
function bladePoint(leaf, t) {
  const a = leaf.pitch - leaf.bend * t;
  const r = leaf.length / leaf.bend;
  return new THREE.Vector3(
    r * (Math.sin(leaf.pitch) - Math.sin(a)),
    r * (Math.cos(a) - Math.cos(leaf.pitch)),
    leaf.sweep * t * t,
  );
}

function addBlade(parts, base, yaw, leaf) {
  const { width, rows, cols, roll, twist, fold, cell, value } = leaf;
  const { u0, v0, u1, v1 } = BLADE_UV[cell];
  const positions = [];
  const uv = [];
  const color = [];
  const indices = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    const point = bladePoint(leaf, t);
    const angle = leaf.pitch - leaf.bend * t;
    const rotation = roll + twist * t;
    const height = (0.83 + 0.17 * Math.sin(Math.PI * t)) * width * 0.5;
    const normalX = -Math.sin(angle);
    const normalY = Math.cos(angle);
    for (let j = 0; j < cols; j++) {
      const v = j / (cols - 1);
      const across = v * 2 - 1;
      const span = across * height;
      const rise = Math.sin(rotation) * span - fold * height * Math.abs(across) ** 1.35;
      positions.push(
        point.x + normalX * rise,
        point.y + normalY * rise,
        point.z + Math.cos(rotation) * span,
      );
      uv.push(mix(u0, u1, t), mix(v0, v1, v));
      const shade = value * (0.83 + 0.17 * t) * (1 - 0.055 * Math.abs(across));
      color.push(shade, shade, shade);
      if (i === rows || j === cols - 1) continue;
      const a = i * cols + j;
      const b = a + cols;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const transform = matrixFor(base.x, base.y, base.z, 0, yaw, 0);
  parts.push(geometry.applyMatrix4(transform));
  return transform;
}

function ribSample(leaf, t, radius, transform) {
  const angle = leaf.pitch - leaf.bend * t;
  const clearance = radius * 0.91 + 0.002;
  const point = bladePoint(leaf, t);
  point.x += clearance * Math.sin(angle);
  point.y -= clearance * Math.cos(angle);
  return { point: point.applyMatrix4(transform), radius };
}

function addLeaf(parts, stem, rng, spec, detail) {
  const { t, yaw, length, width, pitch, bend, cell } = spec;
  const sample = stemPoint(stem, t);
  const forward = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const root = sample.clone().addScaledVector(forward, stem.radius * 0.26);
  const petiole = spec.petiole ?? 0.095 + length * 0.17;
  const base = root.clone().addScaledVector(forward, petiole);
  base.y += spec.rise ?? petiole * (0.26 + 0.60 * Math.sin(pitch));
  const leaf = {
    length, width, pitch, bend, cell,
    roll: (rng() - 0.5) * 0.75,
    twist: (rng() - 0.5) * 1.05,
    sweep: (rng() - 0.5) * 0.38 * length,
    fold: spec.fold ?? 0.18 + rng() * 0.20,
    value: 0.78 + rng() * 0.28,
    rows: detail ? 8 : 5,
    cols: detail && width > 0.28 ? 5 : 3,
  };
  const transform = addBlade(parts.leaves, base, yaw, leaf);
  const middle = root.clone().lerp(base, 0.48);
  middle.y -= petiole * 0.10;
  const radius = Math.min(0.027, width * 0.064);
  const samples = [
    { point: root, radius: radius * 1.12 },
    { point: middle, radius: radius * 0.75 },
    ribSample(leaf, 0, radius * 0.48, transform),
  ];
  // Sample every other blade row. The chords lie under the arched surface.
  const end = Math.ceil(leaf.rows * 0.33) * 2;
  for (let i = 2; i <= end; i += 2) {
    samples.push(ribSample(leaf, i / leaf.rows, radius * mix(0.48, 0.045, i / end), transform));
  }
  const tint = new THREE.Color();
  pushTube(parts.stems, samples, detail ? 5 : 4, (t) =>
    tint.copy(PALETTE.petiole).lerp(PALETTE.rib, t * 0.66), 0.72);
}

function addFruit(parts, stem, detail) {
  const root = stemPoint(stem, 0.91);
  const axis = root.clone().add(new THREE.Vector3(0.13, -0.13, -0.43));
  const tip = axis.clone().add(new THREE.Vector3(0.025, -0.49, -0.07));
  pushTube(parts, [
    { point: root, radius: 0.035 },
    { point: root.clone().lerp(axis, 0.58).addScaledVector(UP, 0.045), radius: 0.029 },
    { point: axis, radius: 0.024 },
    { point: tip, radius: 0.014 },
  ], 6, () => PALETTE.peduncle);
  const tint = new THREE.Color();
  for (let row = 0; row < 2; row++) {
    const ring = axis.clone().lerp(tip, 0.28 + row * 0.23);
    const count = (detail ? 6 : 5) - row;
    for (let i = 0; i < count; i++) {
      const az = i / count * TAU + row * 0.55;
      const direction = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
      const length = (row ? 0.155 : 0.195) * (0.93 + Math.sin(i * 3.8) * 0.085);
      const samples = [
        { point: ring.clone().addScaledVector(direction, 0.017), radius: 0.012 },
        { point: ring.clone().addScaledVector(direction, length * 0.44).addScaledVector(UP, -0.032), radius: 0.023 },
        { point: ring.clone().addScaledVector(direction, length * 0.83).addScaledVector(UP, 0.006), radius: 0.019 },
        { point: ring.clone().addScaledVector(direction, length).addScaledVector(UP, 0.061), radius: 0.005 },
      ];
      pushTube(parts, samples, detail ? 6 : 4, (t) =>
        tint.copy(PALETTE.fruitBase).lerp(PALETTE.fruitTip, Math.sin(t * Math.PI) * 0.72));
    }
  }

  // The overlapping maroon bracts cradle a tapered hanging bud.
  const bud = latheGeo([
    [0, 0], [0.034, 0.032], [0.077, 0.096], [0.091, 0.147], [0.080, 0.154],
    [0.073, 0.197], [0.059, 0.202], [0.031, 0.239], [0.015, 0.255], [0, 0.255],
  ], { segments: detail ? 10 : 7 });
  const pos = bud.attributes.position;
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const height = pos.getY(i) / 0.255;
    const grain = Math.sin(4 * Math.atan2(pos.getZ(i), pos.getX(i))) * 0.075;
    tint.copy(PALETTE.budTip).lerp(PALETTE.budBase, Math.sin(Math.PI * height * 0.72))
      .multiplyScalar(0.88 + grain);
    tint.toArray(colors, colors.length);
  }
  bud.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  parts.push(bud.applyMatrix4(matrixFor(tip.x, tip.y - 0.251, tip.z - 0.042, 0.16, 0, -0.08)));
}

function mergeParts(parts) {
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function bananaClumpGeometry(detail, quality) {
  const parts = { stems: [], leaves: [] };
  const rng = makeRNG(4177);
  const light = !detail && (quality === 'low' || quality === 'lowest');
  for (const [index, stem] of STEMS.entries()) {
    addStem(parts.stems, stem, detail);
    for (let i = 0; i < stem.count; i++) {
      const age = i / (stem.count - 1);
      const length = (0.40 + stem.h * 0.42) * (0.75 + 0.30 * Math.sin(age * Math.PI * 0.86)) * (0.91 + rng() * 0.18);
      const leaf = {
        t: mix(0.70, 0.981, age),
        yaw: stem.yaw + i * 2.399 + (rng() - 0.5) * 0.28,
        length,
        width: length * (0.42 + rng() * 0.10),
        pitch: mix(0.46, 1.19, age) + (rng() - 0.5) * 0.24,
        bend: mix(1.78, 1.08, age) + (rng() - 0.5) * 0.27,
        cell: i < 2 ? 'torn' : age > 0.8 ? 'young' : rng() < 0.5 ? 'torn' : 'intact',
      };
      // Keep the same seed stream and canopy outline when the lower tiers skip interior blades.
      const leafRng = makeRNG(Math.floor(rng() * 0xffffffff) || 1);
      if (light && i === 1 && index < 3) continue;
      addLeaf(parts, stem, leafRng, leaf, detail);
    }
    if (index < 3) {
      addLeaf(parts, stem, rng, {
        t: 0.99, yaw: stem.yaw + 0.4, length: 0.42 + stem.h * 0.14, width: 0.14,
        pitch: 1.35, bend: 0.44, petiole: 0.075, rise: 0.10, cell: 'young', fold: 0.9,
      }, detail);
    }
    if (index < 2) {
      addLeaf(parts, stem, rng, {
        t: 0.58, yaw: stem.yaw - 0.75, length: 0.65 + stem.h * 0.07, width: 0.27,
        pitch: -0.28, bend: 1.1, petiole: 0.17, rise: -0.07, cell: 'dry', fold: 0.63,
      }, detail);
    }
  }
  addFruit(parts.stems, STEMS[0], detail);
  return { stems: mergeParts(parts.stems), leaves: mergeParts(parts.leaves) };
}

export function build(ctx) {
  const layout = ctx.data.layout;
  layout.island ??= {};
  layout.island.bananaPlants = [{ x: 0, z: 0, ry: 0.35, s: 1 }];
  buildWorld(ctx, true);
}

export function buildWorld(ctx, preview = false) {
  const items = (ctx.data.layout.island?.bananaPlants ?? []).map((p) => ({ ...p, y: p.y ?? 0, s: p.s ?? 1 }));
  if (!items.length) return;
  const geo = bananaClumpGeometry(preview || ctx.stage === true, ctx.quality);
  makeInstanced(ctx, geo.stems, ctx.materials.bananaStem, items, 'banana-plant-stems', 'wood', { seed: 311 });
  makeInstanced(ctx, geo.leaves, ctx.materials.bananaLeaf, items, 'banana-plant-leaves', 'fabric', { seed: 311 });
}
