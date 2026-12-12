import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TAU, makeInstanced } from '../core.js';
import { makeRNG } from '../../utils.js';

export const meta = { id: 'sacks', kind: 'world', group: 'clutter', label: '麻袋堆 · SACK PILE' };

/** Preview builder (stage/WebUI): applies the stage layout, then builds the model. */
export function build(ctx) {
  buildSackFamily(ctx, true);
}

/** Map assembly builder: builds every instance from ctx.data.layout. */
export function buildWorld(ctx) {
  buildSackFamily(ctx, false);
}

// Fill rises from a broad contact patch into the gathered mouth. Each section
// gives its elevation and its radius across the width and depth of the sack.
const PROFILE = [
  [0, 0.205, 0.145], [0.018, 0.264, 0.169], [0.058, 0.295, 0.199],
  [0.15, 0.305, 0.206], [0.31, 0.313, 0.202], [0.47, 0.283, 0.185],
  [0.60, 0.238, 0.166], [0.71, 0.175, 0.125], [0.80, 0.124, 0.091],
  [0.878, 0.082, 0.069], [0.91, 0.079, 0.067], [0.952, 0.109, 0.088],
  [0.992, 0.073, 0.058], [1.004, 0.016, 0.018],
];

const CORD = new THREE.Color(0xb6956d);
const MOUTH = new THREE.Vector3(0.034, 0.898, -0.015);

function makeSackBody(detail) {
  const radial = detail ? 18 : 12;
  // The closely spaced vertices on the split line carry the side seam.
  const angles = [0, 0.06, ...Array.from({ length: radial - 1 }, (_, i) => (i + 1) / radial * TAU), TAU - 0.06, TAU];
  const pos = [], uv = [], color = [], index = [];
  for (const [height, radiusX, radiusZ] of PROFILE) {
    const h = THREE.MathUtils.smoothstep(height, 0.52, 0.9);
    const neck = THREE.MathUtils.smoothstep(height, 0.63, 0.93);
    const rim = THREE.MathUtils.smoothstep(height, 0.918, 1.004);
    const skirt = Math.max(0, 1 - Math.abs(height - 0.1) / 0.15);
    for (const angle of angles) {
      const cu = Math.cos(angle), su = Math.sin(angle);
      const seam = 1 - Math.min(1, Math.min(angle, TAU - angle) / 0.06);
      const pleat = Math.cos(7 * angle + height * 4.4);
      const fold = 0.048 * Math.cos(angle * 3 - height * 9)
        + 0.058 * skirt * Math.sin(angle * 5 + height * 12.6)
        + (h * 0.13 + rim * 0.1) * pleat;
      const distend = 1 + fold + seam * 0.018 * (1 - neck);
      const x = Math.sign(cu) * Math.pow(Math.abs(cu), 0.82) * radiusX * distend + MOUTH.x * neck;
      const y = height + rim * (Math.cos(angle * 4 + 0.7) * 0.013 + pleat * 0.009);
      const z = Math.sign(su) * Math.pow(Math.abs(su), 0.83) * radiusZ * distend + MOUTH.z * neck;
      const shade = 0.86 + Math.min(0.10, height * 0.7) + fold * 0.4 - seam * 0.17 * (1 - neck);
      pos.push(x, y, z);
      uv.push(0.08 + angle / TAU * 3.2, y / 0.53);
      color.push(shade, shade * 0.99, shade * 0.96);
    }
  }
  const row = angles.length;
  for (let i = 0; i < PROFILE.length - 1; i++) {
    for (let j = 0; j < row - 1; j++) {
      const a = i * row + j;
      index.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  for (const i of [0, PROFILE.length - 1]) {
    const top = i > 0;
    const center = pos.length / 3;
    pos.push(top ? MOUTH.x : 0, PROFILE[i][0], top ? MOUTH.z : 0);
    uv.push(0.04, PROFILE[i][0] / 0.53);
    color.push(0.72, 0.71, 0.69);
    for (let j = 0; j < row - 1; j++) {
      const a = i * row + j;
      if (top) index.push(center, a + 1, a);
      else index.push(center, a, a + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** Retain a single fabric material while tinting the jute cord. */
function paintPart(geo, tint, uRepeat, vRepeat) {
  const uv = geo.attributes.uv;
  const colors = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * uRepeat, uv.getY(i) * vRepeat);
    tint.toArray(colors, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function makeSackTie(detail) {
  const parts = [];
  const ringSegments = detail ? 18 : 12;
  const cordSegments = detail ? 5 : 4;
  for (const [height, tilt] of [[-0.010, -0.07], [0.010, 0.04]]) {
    const band = new THREE.TorusGeometry(0.085, 0.0105, cordSegments, ringSegments);
    band.rotateX(Math.PI / 2 + tilt);
    band.scale(1.05, 1, 0.89);
    band.translate(MOUTH.x, MOUTH.y + height, MOUTH.z);
    parts.push(paintPart(band, CORD, 1.08, 0.14));
  }
  const knot = new THREE.SphereGeometry(0.030, detail ? 8 : 6, detail ? 6 : 4);
  knot.scale(1.15, 0.78, 0.84);
  knot.translate(MOUTH.x + 0.031, MOUTH.y + 0.005, MOUTH.z - 0.079);
  parts.push(paintPart(knot, CORD, 0.36, 0.18));
  const start = new THREE.Vector3(MOUTH.x + 0.033, MOUTH.y, MOUTH.z - 0.082);
  for (const [offset, length] of [[-0.041, 0.112], [0.043, 0.075]]) {
    const path = new THREE.QuadraticBezierCurve3(
      start,
      start.clone().add(new THREE.Vector3(offset * 0.83, -length * 0.25, -0.022)),
      start.clone().add(new THREE.Vector3(offset, -length, 0.018)),
    );
    parts.push(paintPart(new THREE.TubeGeometry(path, detail ? 5 : 3, 0.009, cordSegments, false), CORD, 0.35, 0.14));
  }
  return parts;
}

/** Folded fabric flaps overlap the gathered mouth without forming a rigid collar. */
function makeSackFlaps(detail) {
  const fabric = new THREE.Color(0xf1e9dc);
  return [[0.18, 0.086, 0.112, 1.85], [2.43, 0.077, 0.089, 2.35]].map(([angle, width, length, tilt]) => {
    const flap = new THREE.SphereGeometry(1, detail ? 10 : 6, detail ? 7 : 4);
    const pos = flap.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const x = pos.getX(i);
      pos.setXYZ(i, x * width * (1 - 0.30 * Math.max(0, y)), y * length,
        pos.getZ(i) * 0.021 + 0.017 * x * x + 0.012 * y * x);
    }
    flap.computeVertexNormals();
    flap.rotateX(tilt);
    flap.rotateY(angle);
    flap.translate(MOUTH.x + Math.sin(angle) * 0.049, 0.984, MOUTH.z + Math.cos(angle) * 0.049);
    return paintPart(flap, fabric, 0.57, 0.46);
  });
}

function makeSackGeometry(detail) {
  const parts = [makeSackBody(detail), ...makeSackTie(detail), ...makeSackFlaps(detail)];
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

// ---------------------------------------------------------------------------
// Pile layout
// ---------------------------------------------------------------------------

const _gv = new THREE.Vector3();
const _gq = new THREE.Quaternion();
const _ge = new THREE.Euler();

/**
 * Drop/raise every item so the lowest transformed sack vertex touches y = 0.
 * Items flagged `rest: true` sit on other sacks and are left alone.
 */
function groundItems(geo, items) {
  const pos = geo.attributes.position;
  const stride = 1;
  for (const it of items) {
    if (it.rest) continue;
    _ge.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0, 'YXZ');
    _gq.setFromEuler(_ge);
    const s = it.s ?? 1;
    let minY = Infinity;
    for (let i = 0; i < pos.count; i += stride) {
      _gv.set(pos.getX(i) * s, pos.getY(i) * s, pos.getZ(i) * s).applyQuaternion(_gq);
      if (_gv.y < minY) minY = _gv.y;
    }
    if (Number.isFinite(minY)) it.y = -minY;
  }
}

/**
 * A believable pile: a leaning base row of upright sacks with one or two sacks laid
 * across their shoulders on top. Every ground-contact sack sits on y = 0.
 * Returns makeInstanced items (x/y/z + rx/ry/rz/s).
 */
function pileItems(cx, cz, count, rng) {
  const items = [];
  const topCount = count >= 4 ? Math.max(2, Math.round(count * 0.34)) : 1;
  const baseCount = Math.max(1, count - topCount);
  const spacing = 0.66;
  for (let i = 0; i < baseCount; i++) {
    const t = baseCount === 1 ? 0 : i / (baseCount - 1) - 0.5;
    const s = 0.90 + rng() * 0.16;
    // lean the row inwards so the sacks prop each other up
    const lean = t * 0.34 + (rng() - 0.5) * 0.08;
    const rx = -0.09 - rng() * 0.06;
    const rz = lean;
    const tilt = Math.hypot(rx, rz);
    items.push({
      x: cx + t * spacing * Math.max(1, baseCount - 1) + (rng() - 0.5) * 0.05,
      y: 0.25 * s * Math.sin(tilt) + 0.004,
      z: cz + (rng() - 0.5) * 0.16 + (i % 2 === 0 ? 0.05 : -0.05),
      rx, ry: (rng() - 0.5) * 0.22, rz,
      s,
    });
  }
  for (let i = 0; i < topCount; i++) {
    const s = 0.88 + rng() * 0.12;
    // laid across the shoulders of the base row, roughly along the short axis
    const ry = Math.PI / 2 + (rng() - 0.5) * 0.55;
    const gy = 0.47 + i * 0.36;
    // offset the butt end so the sack's centre sits over the pile
    const dirX = Math.sin(ry);
    const dirZ = Math.cos(ry);
    items.push({
      x: cx - dirX * 0.50 * s + (rng() - 0.5) * 0.10,
      y: gy + 0.215 * s,
      z: cz - dirZ * 0.50 * s + (rng() - 0.5) * 0.10,
      rx: Math.PI / 2 + (rng() - 0.5) * 0.12, ry, rz: (rng() - 0.5) * 0.10,
      s,
      rest: true,
    });
  }
  return items;
}

/** Hand-composed 7-sack preview pile so the silhouette reads from every view. */
function previewPile() {
  const items = [];
  // leaning base row
  for (let i = 0; i < 3; i++) {
    const t = i - 1;
    const s = 0.92 + i * 0.05;
    const rz = t * 0.30;
    const rx = -0.10 - (i % 2) * 0.04;
    items.push({
      x: t * 0.62,
      y: 0.25 * s * Math.sin(Math.hypot(rx, rz)) + 0.004,
      z: 0.02 + (i % 2) * 0.06,
      rx, ry: -0.06 + i * 0.05, rz,
      s,
    });
  }
  // a sack laid across the shoulders
  items.push({ x: -0.44, y: 0.67, z: -0.18, rx: Math.PI / 2 + 0.10, ry: Math.PI / 2 - 0.18, rz: 0.06, s: 1.0, rest: true });
  items.push({ x: -0.49, y: 1.015, z: 0.14, rx: Math.PI / 2 - 0.12, ry: Math.PI / 2 + 0.22, rz: -0.04, s: 0.94, rest: true });
  // two more leaning sacks flanking the pile (show the standing silhouette)
  items.push({ x: -0.86, y: 0.02, z: -0.34, rx: -0.04, ry: 0.62, rz: -0.20, s: 0.9 });
  items.push({ x: 0.88, y: 0.02, z: -0.30, rx: -0.05, ry: -0.55, rz: 0.18, s: 0.93 });
  return items;
}

function buildSackFamily(ctx, preview) {
  const L = ctx.data.layout;
  const M = ctx.materials;
  const sackGeo = makeSackGeometry(ctx.stage === true);
  const sackItems = [];
  const sackRng = makeRNG(881);
  if (preview) {
    sackItems.push(...previewPile());
  } else {
    // market / street piles: same four placements and counts as before
    for (const [cx, cz, n] of [[10.2, 14.2, 5], [-10.2, 14.2, 4], [10.2, 5.0, 3], [-10.2, 5.0, 5]]) {
      sackItems.push(...pileItems(cx, cz, n, sackRng));
    }
    // bomb-site piles (the tight heaps with matching small colliders)
    for (const [cx, cz] of L.sackPiles) {
      sackItems.push(...pileItems(cx, cz, 3, sackRng));
    }
  }
  groundItems(sackGeo, sackItems);
  makeInstanced(ctx, sackGeo, M.sandbag, sackItems, 'sacks', 'fabric', { seed: 48 });
}

