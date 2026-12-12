/**
 * Fallen rainforest trunk with a recessed fracture, torn buttress roots
 * and moss that follows the bark. The bole stays close to the collision footprint.
 */
import * as THREE from 'three';
import { makeInstanced, TAU } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import { addBlade, addPart, mergeParts } from './understory-detail.js';

export const meta = { id: 'fallen-log', kind: 'world', group: 'flora', label: '倒木 · FALLEN LOG' };

const LENGTH = 4.53;
const RADIAL = 24;
const LAYERS = [0.28, 0.57, 0.82, 1];
const IDENTITY = new THREE.Matrix4();
const FUNGUS = [0x67493b, 0x8c7058, 0xa78964, 0xcbb18c].map(hex => new THREE.Color(hex));
const FERN_GREEN = new THREE.Color(0x638052);
const LITTER = new THREE.Color(0x80654c);

export function build(ctx) {
  buildLogs(ctx, [{ x: 0, y: 0, z: 0, ry: 0.10, s: 1 }], true);
}

export function buildWorld(ctx) {
  const items = (ctx.data.layout.island?.fallenLogs ?? []).map(p => ({
    x: p.x, y: p.y ?? 0, z: p.z, rx: p.rx, ry: p.ry, rz: p.rz, s: p.s,
  }));
  buildLogs(ctx, items, ctx.stage === true);
}

function makeSurface(positions, uv, colors, triangles) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}

function center(t) {
  return new THREE.Vector3(-2.29 + LENGTH * t, 0.245 + 0.073 * t + 0.035 * Math.sin(Math.PI * t),
    0.12 * Math.sin(t * Math.PI * 1.16));
}

function surface(t, a, lift = 0) {
  const c = center(t);
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const butt = Math.max(0, (t - 0.74) / 0.26) ** 1.4;
  const swell = butt * (0.028 + 0.059 * Math.sin(a * 3 + 0.9) ** 2);
  const r = (0.244 + 0.077 * t) * (1 + 0.045 * Math.sin(a * 5 + t * 14) + 0.028 * Math.sin(a * 11 - t * 6))
    + swell + lift;
  const broken = 0.086 * Math.sin(a * 5 + 0.3) + 0.052 * Math.cos(a * 9 - 0.7);
  const torn = 0.08 * Math.sin(a * 4 + 0.8) + 0.06 * Math.cos(a * 7);
  return new THREE.Vector3(c.x + broken * Math.max(0, 1 - t * 9) ** 2 + torn * butt, c.y + r * sa, c.z + r * ca);
}

function addBole(parts) {
  const pos = [];
  const tex = [];
  const colors = [];
  const triangles = [];
  const steps = 22;
  const stride = RADIAL + 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    for (let j = 0; j <= RADIAL; j++) {
      const a = j / RADIAL * TAU;
      const p = surface(t, a);
      pos.push(p.x, p.y, p.z);
      tex.push(j / RADIAL, (p.x + 2.29) / 1.43);
      const shade = 0.60 + 0.28 * THREE.MathUtils.smoothstep(p.y, -0.045, 0.62) + 0.055 * Math.sin(a * 6 + t * 48);
      colors.push(shade * 0.92, shade, shade * 0.89);
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < RADIAL; j++) {
      const a = i * stride + j;
      const b = a + stride;
      triangles.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geometry = makeSurface(pos, tex, colors, triangles);
  const normals = geometry.attributes.normal;
  const seam = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const a = i * stride;
    const b = a + RADIAL;
    seam.set(normals.getX(a) + normals.getX(b), normals.getY(a) + normals.getY(b),
      normals.getZ(a) + normals.getZ(b)).normalize();
    normals.setXYZ(a, seam.x, seam.y, seam.z);
    normals.setXYZ(b, seam.x, seam.y, seam.z);
  }
  addPart(parts, geometry, IDENTITY);
}

function addFracture(parts, t) {
  const c = center(t);
  const back = t === 1;
  const pos = [c.x + (back ? -0.044 : 0.094), c.y - 0.025, c.z + 0.006];
  const tex = [0.49, 0.47];
  const colors = back ? [0.24, 0.20, 0.15] : [0.58, 0.52, 0.41];
  const triangles = [];
  for (const r of LAYERS) {
    for (let j = 0; j < RADIAL; j++) {
      const a = j * TAU / RADIAL;
      const p = surface(t, a);
      const rim = THREE.MathUtils.smoothstep(r, back ? 0.28 : 0.54, 1);
      const recess = (1 - r) * (back ? -0.09 : 0.091 + 0.024 * Math.sin(a * 3));
      pos.push(THREE.MathUtils.lerp(c.x, p.x, rim) + recess,
        THREE.MathUtils.lerp(c.y - 0.025, p.y, r), THREE.MathUtils.lerp(c.z + 0.006, p.z, r));
      tex.push(0.49 + Math.cos(a) * r * 0.46, 0.47 + Math.sin(a) * r * 0.44);
      const shade = back ? 0.31 + r * 0.18 : 0.55 + r * 0.42;
      const strip = 0.92 + 0.08 * Math.sin(a * 7 + 1.2);
      colors.push(shade * strip, shade * 0.93 * strip, shade * 0.83 * strip);
    }
  }
  appendRings(triangles, RADIAL, LAYERS.length, back);
  addPart(parts, makeSurface(pos, tex, colors, triangles), IDENTITY);
}

function appendRings(indices, sides, rings, reverse = false) {
  const face = (a, b, c) => indices.push(a, reverse ? c : b, reverse ? b : c);
  for (let j = 0; j < sides; j++) face(0, 1 + j, 1 + (j + 1) % sides);
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides;
      const a = 1 + i * sides;
      const b = a + sides;
      face(a + j, b + j, a + k);
      face(a + k, b + j, b + k);
    }
  }
}

function addTaperedWood(parts, path, baseRadius, tipRadius, phase, steps, capped = false) {
  const curve = new THREE.CatmullRomCurve3(path, false, 'centripetal');
  const frame = curve.computeFrenetFrames(steps, false);
  const radial = 7;
  const pos = [];
  const tex = [];
  const colors = [];
  const triangles = [];
  const len = curve.getLength();
  const stride = radial + 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const c = curve.getPointAt(t);
    for (let j = 0; j <= radial; j++) {
      const a = j / radial * TAU;
      const r = (baseRadius * (1 - t) ** 1.18 + tipRadius * t) * (1 + 0.19 * Math.sin(a * 3 + phase + t * 5));
      const p = c.clone().addScaledVector(frame.normals[i], r * Math.cos(a)).addScaledVector(frame.binormals[i], r * Math.sin(a));
      if (capped && i === steps) p.addScaledVector(frame.tangents[i], r * Math.sin(a * 3 + phase) * 0.82);
      pos.push(p.x, p.y, p.z);
      tex.push(j / radial + phase / TAU, t * len / 0.68);
      const shade = 0.68 + 0.27 * THREE.MathUtils.smoothstep(p.y, 0, 0.86);
      colors.push(shade, shade * 0.94, shade * 0.87);
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * stride + j;
      const b = a + stride;
      triangles.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  if (capped) {
    const tip = pos.length / 3;
    pos.push(...path.at(-1).toArray());
    tex.push(0.5, len / 0.68 + 0.03);
    colors.push(0.64, 0.54, 0.48);
    const ring = steps * stride;
    for (let j = 0; j < radial; j++) triangles.push(ring + j, ring + j + 1, tip);
  }
  addPart(parts, makeSurface(pos, tex, colors, triangles), IDENTITY);
}

function addRoots(wood, rng, preview) {
  const patterns = [
    [0.14, 0.78, 0.10], [0.69, 0.71, 0.68], [1.26, 0.31, 0.92],
    [2.15, 0.48, 0.78], [2.94, 0.77, 0.09], [4.0, 0.66, 0.018], [5.56, 0.49, 0.044],
  ];
  for (const [a, reach, tipY] of patterns) {
    const start = surface(0.84 + rng() * 0.06, a, -0.06);
    const shoulder = surface(0.97, a + (rng() - 0.5) * 0.26, 0.055);
    const end = new THREE.Vector3(2.34 + rng() * 0.28, tipY, Math.cos(a) * reach);
    const knee = shoulder.clone().lerp(end, 0.49).add(new THREE.Vector3(0.14, 0.035 + rng() * 0.11, 0));
    addTaperedWood(wood, [start, shoulder, knee, end], 0.115 + rng() * 0.046, 0.006, a, preview ? 6 : 5);
    if (Math.sin(a) > 0.5 || a < 0.3) {
      const fork = shoulder.clone().lerp(knee, 0.43);
      const thread = end.clone().add(new THREE.Vector3(-0.14, -0.02, Math.cos(a + 0.22) * 0.24));
      addTaperedWood(wood, [fork, fork.clone().lerp(thread, 0.51).add(new THREE.Vector3(0.10, 0.06, 0)), thread],
        0.043, 0.003, a + 0.6, 4);
    }
  }
}

function addStumps(wood) {
  for (const [t, a, height] of [[0.60, 1.30, 0.56], [0.39, 0.67, 0.26], [0.78, 2.20, 0.18]]) {
    const start = surface(t, a, -0.067);
    const elbow = surface(t + 0.014, a, 0.037);
    const end = elbow.clone().add(new THREE.Vector3(0.14, height, 0.07 * Math.cos(a)));
    addTaperedWood(wood, [start, elbow, end], 0.104 - t * 0.026, 0.024, a, 5, true);
  }
}

function addMossPatch(parts, rng, t0, a0, dt, da) {
  const sides = 12;
  const pos = [];
  const tex = [];
  const colors = [];
  const triangles = [];
  const edges = Array.from({ length: sides }, () => 0.61 + rng() * 0.48);
  const put = (t, a, r) => {
    const p = surface(t, a, -0.008 + (1 - r) * 0.039);
    pos.push(p.x, p.y, p.z);
    tex.push(p.x * 2.3, a * 0.83);
    const shade = (0.49 + (1 - r) * 0.31) * (0.90 + rng() * 0.17);
    colors.push(shade, shade, shade * 0.88);
  };
  put(t0, a0, 0);
  for (const r of [0.36, 0.71, 1]) {
    for (let j = 0; j < sides; j++) {
      const a = j * TAU / sides;
      const radius = r * edges[j];
      put(t0 + Math.cos(a) * dt * radius, a0 + Math.sin(a) * da * radius, r);
    }
  }
  appendRings(triangles, sides, 3);
  addPart(parts, makeSurface(pos, tex, colors, triangles), IDENTITY);
}

function addMoss(parts, rng, count) {
  const colonies = [
    [0.19, 1.23, 0.095, 0.57], [0.32, 0.69, 0.087, 0.43], [0.48, 1.56, 0.13, 0.54],
    [0.67, 0.58, 0.12, 0.53], [0.79, 1.72, 0.083, 0.62], [0.89, 0.96, 0.066, 0.44],
    [0.44, 2.37, 0.06, 0.27], [0.18, 0.48, 0.04, 0.22], [0.73, 2.14, 0.055, 0.28],
    [0.57, 0.35, 0.032, 0.23], [0.28, 1.91, 0.056, 0.23],
  ];
  for (const [t, a, width, depth] of colonies.slice(0, count)) addMossPatch(parts, rng, t, a, width, depth);
}

function addShelf(parts, rng, t, a, radius) {
  const c = surface(t, a, -0.015);
  const direction = Math.sign(Math.cos(a));
  const pos = [];
  const tex = [];
  const colors = [];
  const triangles = [];
  const sectors = 8;
  const widths = [0.09, 0.49, 0.80, 1, 0.77, 0.37];
  const heights = [0.014, 0.025, 0.018, 0.006, -0.008, -0.009];
  const outline = Array.from({ length: sectors + 1 }, () => 0.88 + rng() * 0.24);
  for (let i = 0; i < widths.length; i++) {
    const color = FUNGUS[[0, 1, 2, 3, 3, 2][i]];
    for (let j = 0; j <= sectors; j++) {
      const theta = (j / sectors - 0.5) * Math.PI * 1.16;
      const r = radius * widths[i] * outline[j];
      const dx = Math.sin(theta) * r;
      const dz = Math.cos(theta) * r * 0.87;
      pos.push(c.x + dx, c.y + heights[i] - Math.abs(dx) * 0.10, c.z + direction * dz);
      tex.push(0.5 + dx / radius, dz / radius);
      colors.push(color.r, color.g, color.b);
    }
  }
  for (let i = 0; i < widths.length - 1; i++) {
    for (let j = 0; j < sectors; j++) {
      const a0 = i * (sectors + 1) + j;
      const b = a0 + sectors + 1;
      if (direction > 0) triangles.push(a0, b, a0 + 1, a0 + 1, b, b + 1);
      else triangles.push(a0, a0 + 1, b, a0 + 1, b + 1, b);
    }
  }
  addPart(parts, makeSurface(pos, tex, colors, triangles), IDENTITY);
}

function addUndergrowth(leaves, rng) {
  for (const [t, a] of [[0.20, 1.27], [0.52, 1.39], [0.79, 1.26]]) {
    const p = surface(t, a, 0.008);
    for (let i = 0; i < 4; i++) {
      const length = 0.06 + rng() * 0.09;
      addBlade(leaves, p.x, p.y, p.z, i * 2.39996 + rng() * 0.52, {
        length, width: length * 0.55, lift: 0.65 + rng() * 0.55, bend: 0.70,
        roll: (rng() - 0.5) * 0.61, color: FERN_GREEN,
      });
    }
  }
  for (let i = 0; i < 12; i++) {
    addBlade(leaves, (rng() - 0.5) * 3.8, 0.007, (rng() - 0.5) * 1.2, rng() * TAU, {
      length: 0.09 + rng() * 0.12, width: 0.030 + rng() * 0.04, lift: 0.28, bend: 0.29,
      roll: (rng() - 0.5) * 0.35, color: LITTER, steps: 2,
    });
  }
}

function buildLogs(ctx, items, preview) {
  if (!items.length) return;
  const rng = makeRNG(5231);
  const wood = [];
  const fracture = [];
  const moss = [];
  const fungus = [];
  const leaves = [];
  addBole(wood);
  addRoots(wood, rng, preview);
  addStumps(wood);
  addFracture(fracture, 0);
  addFracture(fracture, 1);
  addMoss(moss, rng, ctx.quality === 'lowest' ? 6 : ctx.quality === 'low' || !preview ? 8 : 11);
  for (const [t, a, r] of [[0.24, 0.21, 0.15], [0.26, 0.06, 0.12], [0.22, -0.12, 0.079],
    [0.68, 0.37, 0.13], [0.69, 0.14, 0.092], [0.67, -0.10, 0.057]]) addShelf(fungus, rng, t, a, r);
  addUndergrowth(leaves, rng);
  const M = ctx.materials;
  const opts = { seed: 711, castShadow: true };
  makeInstanced(ctx, mergeParts(wood), M.barkTrop, items, 'fallen-log-bole', 'wood', opts);
  makeInstanced(ctx, mergeParts(fracture), M.fallenEndgrain, items, 'fallen-log-broken-core', 'wood', opts);
  makeInstanced(ctx, mergeParts(moss), M.fallenMoss, items, 'fallen-log-moss', 'wood', opts);
  makeInstanced(ctx, mergeParts(fungus), M.fallenFungus, items, 'fallen-log-fungi', 'wood', opts);
  makeInstanced(ctx, mergeParts(leaves), M.understoryBlade, items, 'fallen-log-epiphytes', 'fabric', opts);
}
