/**
 * SANDSTRIKE // island kit — hewn masonry geometry + stone tinting (ART PASS 3).
 *
 * The ruins used to be built from `plateGeo()` boxes: every stone had the same
 * rectangular silhouette, a sub-centimetre bevel and a perfectly flat face, so the
 * walls read as LEGO / cardboard masonry. This kit gives the ruin builders:
 *
 *  - `hewnBlockGeo()` — a chamfered ashlar block whose eight corners are warped
 *    independently (no two faces parallel), with a randomised taper / shear, optional
 *    knocked-off corner chips and a little surface roughness. Still cheap: ~80–160
 *    triangles depending on the bevel segment count.
 *  - `masonryTint()` — per-vertex albedo for that block: per-stone value jitter, warm /
 *    cool bias, mottle, edge + bottom darkening (fake joint AO) and — importantly — a
 *    strong darkening of the *chamfer band* itself. On the old blocks the 45° chamfer
 *    faces pointed at the sky, caught the cool hemisphere light and rendered as bright
 *    cyan lines along every course joint (critic P1-6); darkening that band in the
 *    vertex colour turns the highlight into a dark dressed edge.
 *  - `mortarGeo()` — a thin dark bead that fills the visible gap between two stones so
 *    no joint can ever show the bright background / sky through the wall.
 *  - `stoneTint()` — a generic tint callback for non-block pieces (rubble, roots, caps).
 *
 * No material / texture changes: everything rides on the shared `vertexColors: true`
 * stone materials (`ruinStone`, `ruinStoneDark`, `mossStone`, `mud`, `dark`).
 */
import * as THREE from 'three';
import { fbm3 } from './rock-sdf.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** 0…1 deterministic hash. */
export function hash01(n, salt = 0) {
  const v = Math.sin(n * 91.7 + salt * 311.7 + 17.3) * 43758.5453;
  return v - Math.floor(v);
}

function scaleUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geo;
}

// ---------------------------------------------------------------------------
// hewn ashlar block
// ---------------------------------------------------------------------------

/**
 * Chamfered stone block whose *outer* size is exactly w × h × d metres.
 *
 * @param {number} w width (x) @param {number} h height (y) @param {number} d depth (z)
 * @param {object} opts
 *   bevel   chamfer size (m) — 0.015…0.045 reads as dressed stone at 1–3 m
 *   seg     bevel segments (2 = two chamfer strips, more expensive but rounder)
 *   tile    texture tile size (m); UVs are scaled to world metres
 *   seed    deterministic shape seed
 *   warp    corner warp as a fraction of each half-extent (0.04 ≈ 4 %)
 *   chip    corner-chip probability 0…1
 *   rough   surface noise displacement (m)
 *   broken  0…1 extra fracture roughness (bigger chips / rougher faces)
 */
export function hewnBlockGeo(w, h, d, {
  bevel = 0.026,
  seg = 2,
  tile = 2.0,
  seed = 1,
  warp = 0.045,
  chip = 0.6,
  rough = 0.004,
  broken = 0,
} = {}) {
  const b = Math.max(0.0015, Math.min(bevel, w * 0.3, h * 0.3, d * 0.3));
  const shape = new THREE.Shape();
  const hw = Math.max(0.001, w / 2);
  const hh = Math.max(0.001, h / 2);
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();
  const depth = Math.max(0.002, d - 2 * b);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: Math.max(1, Math.min(3, seg)),
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth / 2);
  scaleUV(geo, 1 / tile, 1 / tile);

  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const n = pos.count;
  // --- affine irregularity: per-block taper / shear (no two faces parallel) -----
  const sx = (hash01(seed, 1) - 0.5) * 0.09;
  const sy = (hash01(seed, 2) - 0.5) * 0.09;
  const sz = (hash01(seed, 3) - 0.5) * 0.09;
  const shx = (hash01(seed, 4) - 0.5) * 0.07;
  const shz = (hash01(seed, 5) - 0.5) * 0.07;
  // --- 8 independently displaced corners (trapezoid-ish stones) ----------------
  const co = [];
  for (let i = 0; i < 8; i++) {
    co.push([
      (hash01(seed, 11 + i * 3) - 0.5) * 2 * warp * (w / 2),
      (hash01(seed, 12 + i * 3) - 0.5) * 2 * warp * (h / 2),
      (hash01(seed, 13 + i * 3) - 0.5) * 2 * warp * (d / 2),
    ]);
  }
  const chipDepth = (0.02 + hash01(seed, 31) * 0.035) * (1 + broken * 0.8);
  const chipCorner = Math.floor(hash01(seed, 32) * 8);
  const chipCorner2 = Math.floor(hash01(seed, 33) * 8);
  const chipR = Math.min(w, h, d) * (0.32 + hash01(seed, 34) * 0.26);
  const cx = new THREE.Vector3();
  const p = new THREE.Vector3();
  const nm = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(pos, i);
    const u = clamp(p.x / (w / 2), -1, 1);
    const v = clamp(p.y / (h / 2), -1, 1);
    const q = clamp(p.z / (d / 2), -1, 1);
    // trilinear blend of the 8 corner offsets
    const wsum = [];
    for (let c = 0; c < 8; c++) {
      const bx = c & 1 ? 1 : -1;
      const by = c & 2 ? 1 : -1;
      const bz = c & 4 ? 1 : -1;
      wsum.push(((1 + u * bx) / 2) * ((1 + v * by) / 2) * ((1 + q * bz) / 2));
    }
    let dx = 0;
    let dy = 0;
    let dz = 0;
    for (let c = 0; c < 8; c++) {
      dx += co[c][0] * wsum[c];
      dy += co[c][1] * wsum[c];
      dz += co[c][2] * wsum[c];
    }
    // affine taper / shear around the block centre
    dx += p.x * (1 + sx * v) - p.x;
    dy += p.y * (1 + sy * u) - p.y;
    dz += p.z * (1 + sz * u) - p.z;
    dx += shx * p.z;
    dz += shz * p.y;
    p.x += dx;
    p.y += dy;
    p.z += dz;
    // knocked-off corner: pull vertices inside a sphere toward the block centre
    for (const cc of chipCorner === chipCorner2 ? [chipCorner] : [chipCorner, chipCorner2]) {
      if (hash01(seed, 40 + cc) > chip) continue;
      const bx = cc & 1 ? 1 : -1;
      const by = cc & 2 ? 1 : -1;
      const bz = cc & 4 ? 1 : -1;
      cx.set(bx * (w / 2), by * (h / 2), bz * (d / 2));
      const dist = p.distanceTo(cx);
      if (dist > chipR) continue;
      const fall = 1 - smoothstep(0, chipR, dist);
      const k = chipDepth * fall * (0.6 + 0.4 * hash01(seed, 50 + cc));
      p.x -= (cx.x - 0) / (w * 0.5) * k;
      p.y -= (cx.y - 0) / (h * 0.5) * k;
      p.z -= (cx.z - 0) / (d * 0.5) * k;
    }
    // surface roughness along the original normal
    nm.fromBufferAttribute(nor, i);
    const r = rough * (1 + broken * 2.2);
    const f = r * fbm3(p.x * 9.5 + seed, p.y * 9.5, p.z * 9.5, 2, seed);
    p.x += nm.x * f;
    p.y += nm.y * f;
    p.z += nm.z * f;
    // keep the block exactly inside its nominal w × h × d box: the displaced corners
    // may otherwise poke out of the bbox and break the model's minY / size contract
    p.x = clamp(p.x, -w * 0.5, w * 0.5);
    p.y = clamp(p.y, -h * 0.5, h * 0.5);
    p.z = clamp(p.z, -d * 0.5, d * 0.5);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

/**
 * Bake the masonry tint straight into a geometry's `color` attribute.
 *
 * Written as an attribute pass (not a `gradientTint(fn)` callback) because the chamfer
 * detection needs the vertex *normals*: a chamfer face has two large normal components
 * (the 45° band between the block face and the side). That band is what caught the cool
 * hemisphere light and rendered as bright cyan lines along every course joint
 * (critic P1-6), so it is darkened hard here.
 *
 * @returns {THREE.BufferGeometry} the same geometry with a colour attribute
 */
export function applyMasonryTint(geo, { w = 0.5, h = 0.4, d = 0.5, seed = 1, base = [1, 1, 1], edge = 0.24, moss = 0.3 } = {}) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const n0 = hash01(seed, 61);
  const warm = (hash01(seed, 62) - 0.5) * 0.03;
  const value = 0.955 + n0 * 0.085;
  const mound = fbm3(seed * 1.7, seed * 0.3, seed * 2.1, 2, 7);
  const halfW = Math.max(1e-4, w * 0.5);
  const halfH = Math.max(1e-4, h * 0.5);
  const halfD = Math.max(1e-4, d * 0.5);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // chamfer detection from the face normal
    const ax = Math.abs(nor ? nor.getX(i) : 0);
    const ay = Math.abs(nor ? nor.getY(i) : 0);
    const az = Math.abs(nor ? nor.getZ(i) : 1);
    const sorted = [ax, ay, az].sort((a, b) => b - a);
    const chamfer = smoothstep(0.15, 0.5, Math.min(sorted[0], sorted[1]));
    // normalised position inside the block
    const u = Math.abs(x) / halfW;
    const v = Math.abs(y) / halfH;
    const q = Math.abs(z) / halfD;
    const edgeF = smoothstep(0.55, 1.0, Math.max(u, v, q));
    let ao = 1 - edge * edgeF;
    // each course is darker where it meets the one below (contact shadow)
    const yn = y / halfH;
    ao *= 0.86 + 0.14 * smoothstep(-1, 0.2, yn);
    if (yn > 0.72) ao *= 1.02; // sun-caught top edge
    // the chamfer band itself: kill the cool sky-lit highlight completely
    ao *= 1 - chamfer * 0.36;
    // mottle + grain
    const m = fbm3(x * 6.1, y * 6.1, z * 6.1, 2, seed + 3) * 0.5 + 0.5;
    const val = value * ao * (0.95 + m * 0.10);
    // slightly weathered wet base
    const wet = 0.94 + 0.06 * smoothstep(0.0, 1.2, y + halfH + mound * 0.1);
    // ---- moss / lichen: irregular, edge-driven patches (not a flat green wash) ----
    // A second, coarser noise field decides where growth takes hold: it is biased
    // upward (moss sits on ledges), biased downward near the damp block base and
    // thinned over the proud arrises, so the edges break up instead of tiling.
    const up = Math.max(0, (nor ? nor.getY(i) : 0.5));
    const patch = fbm3(x * 2.7 + seed * 0.71, y * 1.9, z * 2.7, 3, seed + 41) * 0.5 + 0.5;
    const damp = 0.55 + 0.45 * (1 - smoothstep(-0.2, 1.0, yn));
    const ramp = patch * (0.42 + up * 0.78) * damp * (0.7 + 0.3 * (1 - edgeF));
    const cover = smoothstep(0.46, 0.74, ramp) * moss;
    // growth is darker and greener than the stone; a few bright lichen flecks remain
    const lichen = smoothstep(0.78, 0.9, patch) * (1 - cover) * 0.5;
    const mossR = 0.56 + patch * 0.2;
    const mossG = 0.72 + patch * 0.12;
    const mossB = 0.36 + patch * 0.1;
    const r0 = val * base[0] * (1 + warm) * wet;
    const g0 = val * base[1] * (1 + warm * 0.15);
    const b0 = val * base[2] * (1 - warm) * (0.98 + 0.02 * wet);
    col[i * 3] = r0 * (1 - cover) * (1 + lichen * 0.12) + val * mossR * cover;
    col[i * 3 + 1] = g0 * (1 - cover) * (1 + lichen * 0.14) + val * mossG * cover;
    col[i * 3 + 2] = b0 * (1 - cover) * (1 + lichen * 0.1) + val * mossB * cover;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Thin dark mortar bead filling a joint: a chamfered ribbon of `len` metres. */
export function mortarGeo(len, hgt, thick, { seed = 1, tile = 1.2 } = {}) {
  const geo = hewnBlockGeo(len, hgt, thick, {
    bevel: Math.min(0.008, thick * 0.4),
    seg: 1,
    tile,
    seed,
    warp: 0.06,
    chip: 0.2,
    rough: 0.003,
  });
  return geo;
}

/** Generic per-vertex stone tint for rubble / caps / tubes (no chamfer band). */
export function stoneTint({ seed = 1, base = [1, 1, 1], ao = 0.3 } = {}) {
  const v0 = 0.9 + hash01(seed, 71) * 0.18;
  const warm = (hash01(seed, 72) - 0.5) * 0.06;
  return (x, y, z, nx, ny) => {
    const up = ny * 0.5 + 0.5;
    const a = 0.78 + 0.22 * Math.pow(up, 0.7) * (1 + ao * 0.4);
    const m = fbm3(x * 5.2, y * 5.2, z * 5.2, 2, seed + 5) * 0.5 + 0.5;
    const val = v0 * a * (0.9 + m * 0.2);
    return [val * base[0] * (1 + warm), val * base[1], val * base[2] * (1 - warm)];
  };
}

export { TAU };
