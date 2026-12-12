/**
 * Two woodland fern rosettes under a small tree fern. Every frond has its
 * own arch, rachis and alternating pinnae. New growth rises from the crown.
 */
import * as THREE from 'three';
import { bakeVertexAO, makeInstanced, matrixFor, TAU } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import { cylGeo, tubeGeo } from '../detail.js';
import { addBlade, addPart, mergeParts } from './understory-detail.js';

export const meta = { id: 'fern-clump', kind: 'world', group: 'flora', label: '蕨类丛 · FERN CLUMP' };

const MATURE = [0x557843, 0x658745, 0x6d904d, 0x557f52, 0x789954].map(hex => new THREE.Color(hex));
const YOUNG = new THREE.Color(0x93aa5e);
const STEM = new THREE.Color(0x919456);
const CROZIER = new THREE.Color(0x8d9d55);

export function build(ctx) {
  buildFerns(ctx, [{ x: 0, y: 0, z: 0, ry: 0.18, s: 1 }], true);
}

export function buildWorld(ctx) {
  const items = (ctx.data.layout.island?.fernClumps ?? []).map(p => ({
    x: p.x, y: p.y ?? 0, z: p.z, rx: p.rx, ry: p.ry, rz: p.rz, s: p.s,
  }));
  buildFerns(ctx, items, ctx.stage === true);
}

function addFrond(leaves, rng, x, y, z, yaw, { reach, rise, sag, pairs, young, detailed }) {
  const ax = Math.cos(yaw);
  const az = -Math.sin(yaw);
  const color = young ? YOUNG : MATURE[Math.floor(rng() * MATURE.length)];
  const rachisSteps = 4;
  const heightAt = t => {
    // Leaflet roots land on the tessellated rachis, including between its vertices.
    const left = Math.floor(t * rachisSteps) / rachisSteps;
    const right = left + 1 / rachisSteps;
    return y + THREE.MathUtils.lerp(left * (rise - sag * left), right * (rise - sag * right), (t - left) * rachisSteps);
  };
  addBlade(leaves, x, y, z, yaw, {
    length: reach, width: reach * 0.024, lift: rise / reach, bend: sag / reach,
    color: STEM, fold: 0.58, steps: rachisSteps,
  });
  for (let i = 0; i < pairs; i++) {
    for (const side of [-1, 1]) {
      const t = 0.21 + (i + (side > 0 ? 0.35 : 0)) * 0.70 / pairs;
      const profile = Math.pow(Math.sin((t * 0.96 + 0.10) * Math.PI), 0.80);
      const length = reach * (0.13 + profile * 0.18) * (0.88 + rng() * 0.25);
      addBlade(leaves, x + ax * reach * t, heightAt(t), z + az * reach * t,
        yaw + side * (1.31 - t * 0.55 + (rng() - 0.5) * 0.34), {
          length, width: length * (0.22 + rng() * 0.13), lift: 0.27 + rng() * 0.28,
          bend: 0.54 + rng() * 0.32, color, roll: side * 0.18 + (rng() - 0.5) * 0.47,
          twist: (rng() - 0.5) * 0.8, sweep: side * 0.48, belly: 0.38 + t * 0.17,
          steps: detailed && (i === 1 || i === 2) ? 3 : 2,
        });
    }
  }
  addBlade(leaves, x + ax * reach * 0.88, heightAt(0.88), z + az * reach * 0.88, yaw, {
    length: reach * 0.16, width: reach * 0.041, lift: (rise - sag * 1.76) / reach,
    bend: 0.24, color, steps: 2,
  });
}

function addRosette(leaves, rng, x, y, z, size, count, pairs, detailed, elevated = false) {
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996 + (rng() - 0.5) * 0.68;
    const f = i / count;
    const reach = (0.91 - f * 0.42 + rng() * 0.19) * size;
    const rise = (0.68 + f * 0.49 + rng() * 0.16) * size;
    const sag = (elevated ? 0.87 - f * 0.48 : 0.50 - f * 0.25) * size;
    addFrond(leaves, rng, x + Math.cos(a) * 0.037, y, z - Math.sin(a) * 0.037, a,
      { reach, rise, sag, pairs, young: f > 0.8, detailed });
  }
}

function addCrozier(leaves, x, y, z, yaw, height) {
  const positions = [new THREE.Vector3(x, y, z)];
  const ax = Math.cos(yaw);
  const az = Math.sin(yaw);
  const radius = height * 0.13;
  for (let i = 0; i <= 7; i++) {
    const t = i / 7;
    const angle = Math.PI * (1 + t * 1.68);
    const r = radius * (1 - t * 0.70);
    const offset = radius + Math.cos(angle) * r;
    positions.push(new THREE.Vector3(x + ax * offset, y + height - Math.sin(angle) * r, z + az * offset));
  }
  const curve = new THREE.CatmullRomCurve3(positions);
  // Sample the coil densely without spending most segments on the long, bare stalk.
  curve.getPointAt = (t, out) => curve.getPoint(t, out);
  curve.getTangentAt = (t, out) => curve.getTangent(t, out);
  const geo = new THREE.TubeGeometry(curve, 12, height * 0.018, 4);
  const colors = [];
  for (let i = 0; i < geo.attributes.position.count; i++) colors.push(CROZIER.r, CROZIER.g, CROZIER.b);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  addPart(leaves, geo, new THREE.Matrix4());
}

function addTreeFern(wood, leaves, rng, count, pairs, detailed) {
  const x = 0.24;
  const z = -0.24;
  const h = 0.87;
  const lean = 0.12;
  const path = [
    new THREE.Vector3(x, -0.025, z),
    new THREE.Vector3(x + 0.04, h * 0.44, z - 0.04),
    new THREE.Vector3(x + lean, h, z - 0.07),
  ];
  addPart(wood, tubeGeo(path, 0.053, { tubularSeg: 7, radialSeg: 7, tile: 0.42 }), new THREE.Matrix4());
  for (let i = 0; i < 14; i++) {
    const t = 0.21 + i * 0.054;
    const a = i * 2.39996;
    const centerX = x + lean * t;
    const centerZ = z - 0.07 * t;
    const radius = 0.048 + rng() * 0.011;
    const length = 0.027 + rng() * 0.037;
    addPart(wood, cylGeo(0.002, 0.009, length, { radial: 4, tile: 0.24, open: true }),
      matrixFor(centerX + Math.cos(a) * radius, h * t, centerZ + Math.sin(a) * radius, -0.55, -a, 0.48));
  }
  addRosette(leaves, rng, x + lean, h, z - 0.07, 0.86, count, pairs, detailed, true);
  addCrozier(leaves, x + lean, h, z - 0.07, 2.15, 0.28);
}

function buildFerns(ctx, items, preview) {
  if (!items.length) return;
  const rng = makeRNG(6123);
  const leaves = [];
  const wood = [];
  const scale = ctx.quality === 'lowest' ? 0.64 : ctx.quality === 'low' ? 0.8 : 1;
  const pairs = Math.round(7 * scale);
  addRosette(leaves, rng, -0.28, 0.018, 0.14, 0.84, Math.round((preview ? 10 : 9) * scale), pairs, preview);
  addRosette(leaves, rng, 0.38, 0.018, 0.19, 0.63, Math.round((preview ? 8 : 6) * scale), pairs - 1, preview);
  addTreeFern(wood, leaves, rng, Math.round((preview ? 11 : 10) * scale), pairs, preview);
  addCrozier(leaves, -0.29, 0.012, 0.12, 0.65, 0.45);
  addCrozier(leaves, 0.34, 0.012, 0.21, 4.6, 0.31);

  const bark = bakeVertexAO(mergeParts(wood), { ground: 1.3, floor: 0.58, seed: 13 });
  makeInstanced(ctx, bark, ctx.materials.barkMoss, items, 'fern-clump-treefern', 'wood', { seed: 421, castShadow: true });
  makeInstanced(ctx, mergeParts(leaves), ctx.materials.understoryBlade, items, 'fern-clump-fronds', 'fabric', {
    seed: 421,
    castShadow: false,
    collide: false,
  });
}
