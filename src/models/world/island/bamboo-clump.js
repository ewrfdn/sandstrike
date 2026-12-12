/**
 * A clumping bamboo with bowed culms of several ages. Branches emerge at
 * the nodes and carry sprays of individually curved, narrow leaves.
 */
import * as THREE from 'three';
import { makeInstanced, matrixFor, TAU } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import { cylGeo } from '../detail.js';
import { addBlade, addPart, mergeParts } from './understory-detail.js';

export const meta = { id: 'bamboo-clump', kind: 'world', group: 'flora', label: '竹丛 · BAMBOO CLUMP' };

// Root X/Z, height, lean direction, bow distance, base radius, nodes and age.
const CULMS = [
  [-0.42, 0.19, 4.65, 2.88, 0.71, 0.054, 9, 0.19],
  [-0.14, -0.36, 5.41, 1.72, 0.71, 0.061, 10, 0.32],
  [0.45, -0.10, 5.64, 6.00, 0.62, 0.062, 10, 0.12],
  [0.30, 0.44, 4.08, 5.02, 0.59, 0.047, 8, 0.57],
  [-0.26, 0.30, 5.78, 3.83, 0.48, 0.065, 11, 0.06],
  [0.10, 0.03, 5.93, 0.65, 0.34, 0.063, 11, 0.45],
  [-0.54, -0.28, 3.46, 2.40, 0.60, 0.043, 7, 0.24],
];
const LEAVES = [0x60854b, 0x6d9253, 0x7c9955, 0x628956, 0x8ea658].map(hex => new THREE.Color(hex));
const SHEATH = new THREE.Color(0xa18a57);
const UP = new THREE.Vector3(0, 1, 0);
const IDENTITY = new THREE.Matrix4();

export function build(ctx) {
  buildClumps(ctx, [{ x: 0, y: 0, z: 0, ry: 0.32, s: 1 }], true);
}

export function buildWorld(ctx) {
  const items = (ctx.data.layout.island?.bambooClumps ?? []).map(p => ({
    x: p.x, y: p.y ?? 0, z: p.z, rx: p.rx, ry: p.ry, rz: p.rz, s: p.s,
  }));
  buildClumps(ctx, items, ctx.stage === true);
}

function pointFrom(base, yaw, reach, rise) {
  return new THREE.Vector3(base.x + Math.cos(yaw) * reach, base.y + rise, base.z - Math.sin(yaw) * reach);
}

function addTwig(wood, start, end, r0, r1, color, radial = 4) {
  const axis = new THREE.Vector3().subVectors(end, start);
  const len = axis.length();
  const rotation = new THREE.Quaternion().setFromUnitVectors(UP, axis.divideScalar(len));
  const geo = cylGeo(r1, r0, len, { radial, open: true, tile: 0.58 });
  const colors = [];
  for (let i = 0; i < geo.attributes.position.count; i++) colors.push(color.r, color.g, color.b);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  addPart(wood, geo, new THREE.Matrix4().makeRotationFromQuaternion(rotation).setPosition(start.clone().lerp(end, 0.5)));
}

/** A continuous tube with raised collars and one texture internode per geometric interval. */
function addCulm(wood, at, radius, nodes, phase, color, detailed) {
  const radial = detailed ? 7 : 6;
  const rings = [[0, 1, 0]];
  for (let i = 1; i < nodes; i++) {
    const t = (i / nodes) ** 1.12;
    // The map keeps the node tint and normal detail on the atlas with one ring per node.
    if (detailed) rings.push([t - 0.005, 1, i - 0.055]);
    rings.push([t, detailed ? 1.095 : 1, i]);
    if (detailed) rings.push([t + 0.004, 1.016, i + 0.045]);
  }
  rings.push([1, 0.55, nodes - 0.24]);
  const pos = [];
  const uv = [];
  const tint = [];
  const idx = [];
  const stride = radial + 1;
  for (const [t, collar, textureNode] of rings) {
    const center = at(t);
    const r = radius * (1 - 0.65 * t) * collar;
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * TAU;
      const irregular = 1 + 0.023 * Math.cos(a * 3 + phase);
      pos.push(center.x + Math.cos(a) * r * irregular, center.y, center.z + Math.sin(a) * r * irregular);
      // The shared bamboo atlas paints four node bands per texture repeat.
      uv.push(j / radial + phase / TAU, textureNode / 4);
      const shade = (0.78 + 0.22 * Math.min(t * 5, 1)) * (0.95 + 0.05 * Math.cos(a + phase));
      tint.push(color.r * shade, color.g * shade, color.b * shade);
    }
  }
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * stride + j;
      const b = a + stride;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(tint, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const normals = geo.attributes.normal;
  const seam = new THREE.Vector3();
  for (let i = 0; i < rings.length; i++) {
    const a = i * stride;
    const b = a + radial;
    seam.set(normals.getX(a) + normals.getX(b), normals.getY(a) + normals.getY(b),
      normals.getZ(a) + normals.getZ(b)).normalize();
    normals.setXYZ(a, seam.x, seam.y, seam.z);
    normals.setXYZ(b, seam.x, seam.y, seam.z);
  }
  addPart(wood, geo, IDENTITY);
}

function addBranch(wood, leaves, rng, base, yaw, reach, count, color, preview) {
  const elbow = pointFrom(base, yaw, reach * 0.53, 0.12 + rng() * 0.12);
  const tip = pointFrom(elbow, yaw + (rng() - 0.5) * 0.6, reach * 0.47, (rng() - 0.5) * 0.15);
  addTwig(wood, base, elbow, 0.013, 0.008, color, 3);
  addTwig(wood, elbow, tip, 0.008, 0.002, color, 3);
  for (const side of [-1, 1]) {
    const heading = yaw + side * (0.51 + rng() * 0.4);
    const root = side === -1 ? elbow : elbow.clone().lerp(tip, 0.68);
    const end = pointFrom(root, heading, reach * (0.40 + rng() * 0.25), -0.045 - rng() * 0.11);
    addTwig(wood, root, end, 0.005, 0.0014, color, 3);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.85) / count;
      const node = root.clone().lerp(end, t);
      const a = heading + (i % 2 ? side : -side) * (0.52 + rng() * 0.96);
      const length = (0.17 + rng() * 0.13) * (1 - 0.20 * t);
      const leafColor = LEAVES[Math.floor(rng() * LEAVES.length)];
      addBlade(leaves, node.x, node.y, node.z, a, {
        length, width: length * (0.21 + rng() * 0.14), lift: 0.25 + rng() * 0.56,
        bend: 0.50 + rng() * 0.57, color: leafColor, roll: (rng() - 0.5) * 1.76,
        twist: (rng() - 0.5) * 1.3, sweep: (rng() - 0.5) * 0.79,
        steps: preview && i % 2 === 0 ? 3 : 2,
      });
    }
  }
}

function buildClumps(ctx, items, preview) {
  if (!items.length) return;
  const rng = makeRNG(9137);
  const wood = [];
  const leaves = [];
  const count = ctx.quality === 'lowest' ? 3 : ctx.quality === 'low' ? 4 : preview ? 6 : 5;
  for (const [index, spec] of CULMS.slice(0, preview ? 7 : 5).entries()) {
    const [x, z, h, yaw, bow, radius, nodes, age] = spec;
    const color = new THREE.Color().setRGB(0.49 + age * 0.57, 0.83 - age * 0.03, 0.47 - age * 0.19);
    const base = new THREE.Vector3(x, -0.021, z);
    const at = t => pointFrom(base, yaw, bow * t * t, h * t);
    const sections = preview ? nodes : nodes - 2;
    addCulm(wood, at, radius, sections, yaw, color, preview);
    const branchNodes = [sections - 1, sections - 2, sections - 3, sections - 4];
    for (const [i, node] of branchNodes.slice(0, preview || index % 2 === 0 ? 4 : 3).entries()) {
      const t = (node / sections) ** 1.12;
      const heading = yaw + (i % 2 === 0 ? 1 : -1) * (0.37 + rng() * 1.32);
      addBranch(wood, leaves, rng, at(t), heading, (0.43 + rng() * 0.39) * (0.72 + i * 0.11), count, color, preview);
    }
    addBranch(wood, leaves, rng, at(0.965), yaw + 0.7, 0.23 + rng() * 0.17, count - 1, color, false);
    for (let i = 0; i < 2; i++) {
      addBlade(leaves, x, 0.11 + i * 0.11, z, yaw + i * 2.2, {
        length: 0.105 + rng() * 0.075, width: 0.055, lift: 1.04, bend: 1.45, color: SHEATH, steps: 3,
      });
    }
  }
  const spent = new THREE.Color(0xab986b);
  addTwig(wood, new THREE.Vector3(-0.82, 0.034, 0.36), new THREE.Vector3(0.52, 0.087, 0.62), 0.048, 0.034, spent, 7);
  addTwig(wood, new THREE.Vector3(0.31, -0.02, 0.59), new THREE.Vector3(0.36, 0.26, 0.61), 0.058, 0.002, spent, 6);
  for (let i = 0; i < 12; i++) {
    const yaw = rng() * TAU;
    const r = 0.15 + rng() * 0.54;
    addBlade(leaves, Math.cos(yaw) * r, 0.012, Math.sin(yaw) * r, rng() * TAU, {
      length: 0.14 + rng() * 0.13, width: 0.035, lift: 0.42, bend: 0.39, color: SHEATH, steps: 2,
    });
  }
  const opts = { seed: 511, castShadow: true };
  makeInstanced(ctx, mergeParts(wood), ctx.materials.bambooCulm, items, 'bamboo-clump-culms', 'wood', opts);
  makeInstanced(ctx, mergeParts(leaves), ctx.materials.understoryBlade, items, 'bamboo-clump-leaves', 'fabric', opts);
}
