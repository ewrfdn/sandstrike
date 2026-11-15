/**
 * SANDSTRIKE // island kit — SDF rock field + naive surface nets mesher.
 *
 * ART PASS 3: the shore cluster used to be a pile of jittered icosahedra, which reads as
 * smooth grey potatoes. Real volcanic reef rock is made of *stacked* forms — wave-cut
 * ledges, rounded lobes, strata grooves, undercuts and sheared fracture faces — and the
 * only practical way to author that procedurally is a signed distance field meshed with
 * surface nets (the technique the reference project uses for its whale fluke / reef
 * chunks, see `abyssal-garden/source/src/math.js` `surfaceNets()` and `world.js`
 * `meshFluke()` / `meshChunk()`).
 *
 * Everything here is pure geometry: no textures, no materials, no external deps. The
 * mesher returns a non-indexed `THREE.BufferGeometry` with smooth field-gradient normals,
 * seam-corrected spherical UVs and an optional per-vertex colour attribute so the wet
 * band / moss / lichen tinting rides on the shared stone materials (which are
 * `vertexColors: true`).
 *
 * Authoring conventions: metres, +Y up, deterministic for a given seed.
 */
import * as THREE from 'three';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// ---------------------------------------------------------------------------
// deterministic value noise / fbm (no external libs)
// ---------------------------------------------------------------------------

function hash3(ix, iy, iz, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^
    Math.imul(iz | 0, 1274126177) ^ Math.imul((seed | 0) + 1, 2654435761);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth 3D value noise in -1…1. */
export function noise3(x, y, z, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = fz * fz * (3 - 2 * fz);
  const a = hash3(ix, iy, iz, seed);
  const b = hash3(ix + 1, iy, iz, seed);
  const c = hash3(ix, iy + 1, iz, seed);
  const d = hash3(ix + 1, iy + 1, iz, seed);
  const e = hash3(ix, iy, iz + 1, seed);
  const f = hash3(ix + 1, iy, iz + 1, seed);
  const g = hash3(ix, iy + 1, iz + 1, seed);
  const h = hash3(ix + 1, iy + 1, iz + 1, seed);
  const ab = a + (b - a) * u;
  const cd = c + (d - c) * u;
  const ef = e + (f - e) * u;
  const gh = g + (h - g) * u;
  const lo = ab + (cd - ab) * v;
  const hi = ef + (gh - ef) * v;
  return (lo + (hi - lo) * w) * 2 - 1;
}

/** Layered fbm in -1…1 (2–4 octaves is plenty for rock). */
export function fbm3(x, y, z, oct = 3, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    sum += amp * noise3(x * f, y * f, z * f, seed + i * 131);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

// ---------------------------------------------------------------------------
// SDF primitives (iq-style, negative inside)
// ---------------------------------------------------------------------------

/** Approximate distance to an axis-aligned ellipsoid (optionally pre-rotated). */
export function sdEllipsoid(x, y, z, rx, ry, rz) {
  const ax = x / rx;
  const ay = y / ry;
  const az = z / rz;
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az);
  const bx = ax / rx;
  const by = ay / ry;
  const bz = az / rz;
  const k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  if (k1 < 1e-7) return -Math.min(rx, ry, rz);
  return (k0 * (k0 - 1)) / k1;
}

/** Capsule between (ax,ay,az) and (bx,by,bz), radius r. */
export function sdCapsule(x, y, z, ax, ay, az, bx, by, bz, r) {
  const pax = x - ax;
  const pay = y - ay;
  const paz = z - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const den = bax * bax + bay * bay + baz * baz;
  const h = den > 1e-9 ? clamp((pax * bax + pay * bay + paz * baz) / den, 0, 1) : 0;
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

/** Rounded box, half-extents (bx,by,bz), corner radius r. */
export function sdRoundBox(x, y, z, bx, by, bz, r = 0) {
  const qx = Math.abs(x) - bx + r;
  const qy = Math.abs(y) - by + r;
  const qz = Math.abs(z) - bz + r;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  const oz = qz > 0 ? qz : 0;
  const outside = Math.sqrt(ox * ox + oy * oy + oz * oz);
  const qmax = Math.max(qx, qy, qz);
  return outside + Math.min(qmax, 0) - r;
}

/** Smooth union (k = blend radius in metres). */
export function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Smooth subtraction: `a` minus `b`. */
export function smax(a, b, k) {
  return -smin(-a, -b, k);
}

/** Half-space "cut": keeps the side where n·(p - c) < 0 (a flat sheared face). */
export function cutPlane(sdf, nx, ny, nz, c) {
  return (x, y, z) => Math.max(sdf(x, y, z), nx * x + ny * y + nz * z - c);
}

/** Add fbm displacement to a distance field (rock surface roughness / lumps). */
export function noisySdf(sdf, { amp = 0.07, freq = 1.6, oct = 3, seed = 0 } = {}) {
  return (x, y, z) => sdf(x, y, z) + fbm3(x * freq, y * freq, z * freq, oct, seed) * amp;
}

/**
 * Union of ellipsoid / capsule parts, smoothly blended. Parts are plain objects:
 *   { t: 'e', c: [x,y,z], r: [rx,ry,rz], yaw?: number }
 *   { t: 'c', a: [x,y,z], b: [x,y,z], r: number, yaw?: number }
 * Yaw rotates the part around +Y before evaluating.
 */
export function partsSdf(parts, k = 0.1) {
  const list = parts.map((p) => {
    const yaw = p.yaw || 0;
    const cy = Math.cos(-yaw);
    const sy = Math.sin(-yaw);
    return { p, cy, sy };
  });
  return (x, y, z) => {
    let d = 1e9;
    for (const { p, cy, sy } of list) {
      const lx = x * cy - z * sy;
      const lz = x * sy + z * cy;
      let e;
      if (p.t === 'e') {
        const [c0, c1, c2] = p.c;
        e = sdEllipsoid(lx - c0, y - c1, lz - c2, p.r[0], p.r[1], p.r[2]);
      } else {
        const [a0, a1, a2] = p.a;
        const [b0, b1, b2] = p.b;
        e = sdCapsule(lx, y, lz, a0, a1, a2, b0, b1, b2, p.r);
      }
      d = smin(d, e, k);
    }
    return d;
  };
}

/** Groove cut: subtracts a thin horizontal rounded slab (wave-cut notch / strata band). */
export function grooveCut(sdf, y0, halfH, rx, rz, { k = 0.09 } = {}) {
  return (x, y, z) => smax(sdf(x, y, z), -sdRoundBox(x, y - y0, z, rx, halfH, rz, 0.05), k);
}

// ---------------------------------------------------------------------------
// naive surface nets (naive in the reference-project sense: one vertex per
// surface cell, quad-per-edge; copied/adapted from abyssal-garden math.js)
// ---------------------------------------------------------------------------

/**
 * Mesh a scalar field. `D[i] > 0` = inside. Dims are grid-node counts.
 * Returns grid-space positions + triangle indices.
 */
export function surfaceNets(D, nx, ny, nz) {
  let pos = new Float32Array(1 << 18);
  let nv = 0;
  let idx = new Uint32Array(1 << 19);
  let ni = 0;
  const sl = nx * ny;
  let cur = new Int32Array(sl);
  let prev = new Int32Array(sl);
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      let i0 = nx * (y + ny * z);
      for (let x = 0; x < nx - 1; x++, i0++) {
        const d0 = D[i0];
        const d1 = D[i0 + 1];
        const d2 = D[i0 + nx];
        const d3 = D[i0 + nx + 1];
        const d4 = D[i0 + sl];
        const d5 = D[i0 + sl + 1];
        const d6 = D[i0 + sl + nx];
        const d7 = D[i0 + sl + nx + 1];
        const m = (d0 > 0) | ((d1 > 0) << 1) | ((d2 > 0) << 2) | ((d3 > 0) << 3) |
          ((d4 > 0) << 4) | ((d5 > 0) << 5) | ((d6 > 0) << 6) | ((d7 > 0) << 7);
        if (m === 0 || m === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        let t;
        if ((d0 > 0) !== (d1 > 0)) { t = d0 / (d0 - d1); sx += t; n++; }
        if ((d2 > 0) !== (d3 > 0)) { t = d2 / (d2 - d3); sx += t; sy += 1; n++; }
        if ((d4 > 0) !== (d5 > 0)) { t = d4 / (d4 - d5); sx += t; sz += 1; n++; }
        if ((d6 > 0) !== (d7 > 0)) { t = d6 / (d6 - d7); sx += t; sy += 1; sz += 1; n++; }
        if ((d0 > 0) !== (d2 > 0)) { t = d0 / (d0 - d2); sy += t; n++; }
        if ((d1 > 0) !== (d3 > 0)) { t = d1 / (d1 - d3); sy += t; sx += 1; n++; }
        if ((d4 > 0) !== (d6 > 0)) { t = d4 / (d4 - d6); sy += t; sz += 1; n++; }
        if ((d5 > 0) !== (d7 > 0)) { t = d5 / (d5 - d7); sy += t; sx += 1; sz += 1; n++; }
        if ((d0 > 0) !== (d4 > 0)) { t = d0 / (d0 - d4); sz += t; n++; }
        if ((d1 > 0) !== (d5 > 0)) { t = d1 / (d1 - d5); sz += t; sx += 1; n++; }
        if ((d2 > 0) !== (d6 > 0)) { t = d2 / (d2 - d6); sz += t; sy += 1; n++; }
        if ((d3 > 0) !== (d7 > 0)) { t = d3 / (d3 - d7); sz += t; sx += 1; sy += 1; n++; }
        if (nv * 3 + 3 > pos.length) { const p2 = new Float32Array(pos.length * 2); p2.set(pos); pos = p2; }
        const vi = nv++;
        pos[vi * 3] = x + sx / n;
        pos[vi * 3 + 1] = y + sy / n;
        pos[vi * 3 + 2] = z + sz / n;
        const ci = x + nx * y;
        cur[ci] = vi;
        if (ni + 18 > idx.length) { const i2 = new Uint32Array(idx.length * 2); i2.set(idx); idx = i2; }
        const s0 = d0 > 0;
        let a;
        let b;
        let c;
        let d;
        if ((d1 > 0) !== s0 && y > 0 && z > 0) {
          a = vi; b = cur[ci - nx]; c = prev[ci - nx]; d = prev[ci];
          if (s0) { idx[ni++] = a; idx[ni++] = b; idx[ni++] = c; idx[ni++] = a; idx[ni++] = c; idx[ni++] = d; }
          else { idx[ni++] = a; idx[ni++] = c; idx[ni++] = b; idx[ni++] = a; idx[ni++] = d; idx[ni++] = c; }
        }
        if ((d2 > 0) !== s0 && x > 0 && z > 0) {
          a = vi; b = prev[ci]; c = prev[ci - 1]; d = cur[ci - 1];
          if (s0) { idx[ni++] = a; idx[ni++] = b; idx[ni++] = c; idx[ni++] = a; idx[ni++] = c; idx[ni++] = d; }
          else { idx[ni++] = a; idx[ni++] = c; idx[ni++] = b; idx[ni++] = a; idx[ni++] = d; idx[ni++] = c; }
        }
        if ((d4 > 0) !== s0 && x > 0 && y > 0) {
          a = vi; b = cur[ci - 1]; c = cur[ci - 1 - nx]; d = cur[ci - nx];
          if (s0) { idx[ni++] = a; idx[ni++] = b; idx[ni++] = c; idx[ni++] = a; idx[ni++] = c; idx[ni++] = d; }
          else { idx[ni++] = a; idx[ni++] = c; idx[ni++] = b; idx[ni++] = a; idx[ni++] = d; idx[ni++] = c; }
        }
      }
    }
    const tmp = cur;
    cur = prev;
    prev = tmp;
  }
  return { pos: pos.subarray(0, nv * 3), idx: idx.subarray(0, ni), nv, ni };
}

/** Trilinear sampler over the scalar grid (grid coordinates). */
export function sampler3(D, nx, ny, nz) {
  return (x, y, z) => {
    x = clamp(x, 0, nx - 1.001);
    y = clamp(y, 0, ny - 1.001);
    z = clamp(z, 0, nz - 1.001);
    const ix = x | 0;
    const iy = y | 0;
    const iz = z | 0;
    const fx = x - ix;
    const fy = y - iy;
    const fz = z - iz;
    const i = ix + nx * (iy + ny * iz);
    const sl = nx * ny;
    const a = D[i] + (D[i + 1] - D[i]) * fx;
    const b = D[i + nx] + (D[i + nx + 1] - D[i + nx]) * fx;
    const c = D[i + sl] + (D[i + sl + 1] - D[i + sl]) * fx;
    const d = D[i + sl + nx] + (D[i + sl + nx + 1] - D[i + sl + nx]) * fx;
    const lo = a + (b - a) * fy;
    const hi = c + (d - c) * fy;
    return lo + (hi - lo) * fz;
  };
}

/**
 * Sample an SDF into a grid, mesh it with surface nets and return a rendering
 * BufferGeometry (non-indexed) ready for the static batcher.
 *
 * @param {(x:number,y:number,z:number)=>number} sdf signed distance, negative inside
 * @param {{min:number[], max:number[]}} bounds world-space AABB of the sampling box
 * @param {object} opts
 *   voxel   grid cell size in metres (detail knob)
 *   tile    texture tile size in metres (UV scale)
 *   seed    UV / colour noise seed
 *   uvOffset [u,v]
 *   color   (x,y,z,nx,ny,nz)=>[r,g,b] per-vertex tint (optional)
 *   margin  extra sampling margin in metres (default: 2 voxels + surface noise)
 */
export function rockMesh(sdf, bounds, {
  voxel = 0.07,
  tile = 1.0,
  seed = 0,
  uvOffset = [0, 0],
  color = null,
  margin = null,
} = {}) {
  const mar = margin === null ? voxel * 2.5 : margin;
  const ox = bounds.min[0] - mar;
  const oy = bounds.min[1] - mar;
  const oz = bounds.min[2] - mar;
  const nx = Math.max(3, Math.ceil((bounds.max[0] - bounds.min[0] + mar * 2) / voxel) + 1);
  const ny = Math.max(3, Math.ceil((bounds.max[1] - bounds.min[1] + mar * 2) / voxel) + 1);
  const nz = Math.max(3, Math.ceil((bounds.max[2] - bounds.min[2] + mar * 2) / voxel) + 1);
  const total = nx * ny * nz;
  if (total > 4_000_000) throw new Error(`rockMesh grid too large: ${nx}x${ny}x${nz}`);
  const D = new Float32Array(total);
  let i = 0;
  for (let z = 0; z < nz; z++) {
    const wz = oz + z * voxel;
    for (let y = 0; y < ny; y++) {
      const wy = oy + y * voxel;
      for (let x = 0; x < nx; x++, i++) D[i] = -sdf(ox + x * voxel, wy, wz);
    }
  }
  const sn = surfaceNets(D, nx, ny, nz);
  const smp = sampler3(D, nx, ny, nz);
  const nv = sn.nv;
  // field-gradient normals (smooth, no facet noise) + seam-corrected spherical UVs
  const P = new Float32Array(nv * 3);
  const N = new Float32Array(nv * 3);
  const e = 0.75;
  let minY = Infinity;
  let maxY = -Infinity;
  let cx = 0;
  let cz = 0;
  for (let k = 0; k < nv; k++) {
    const gx = sn.pos[k * 3];
    const gy = sn.pos[k * 3 + 1];
    const gz = sn.pos[k * 3 + 2];
    const wx = ox + gx * voxel;
    const wy = oy + gy * voxel;
    const wz = oz + gz * voxel;
    P[k * 3] = wx;
    P[k * 3 + 1] = wy;
    P[k * 3 + 2] = wz;
    let ax = smp(gx - e, gy, gz) - smp(gx + e, gy, gz);
    let ay = smp(gx, gy - e, gz) - smp(gx, gy + e, gz);
    let az = smp(gx, gy, gz - e) - smp(gx, gy, gz + e);
    const inv = 1 / (Math.hypot(ax, ay, az) || 1);
    N[k * 3] = ax * inv;
    N[k * 3 + 1] = ay * inv;
    N[k * 3 + 2] = az * inv;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
    cx += wx;
    cz += wz;
  }
  const turns = 1;
  const vOff = hash3(seed, 17, 3, 7);
  return buildNonIndexed(sn, P, N, null, {
    color,
    tile,
    seed,
    vOff,
    uvOffset,
  });
}

/**
 * Emit the surface-nets triangles as a non-indexed BufferGeometry.
 *
 * UVs use a *dominant-axis box projection* picked per triangle from its face normal:
 * stone textures are isotropic organics, so the projection switch at ~45° is invisible,
 * while it completely avoids the radial "pole pinch" streaking a spherical unwrap puts
 * on every rock crown.
 */
function buildNonIndexed(sn, P, N, uv, { color, tile, seed, vOff, uvOffset }) {
  const tri = sn.ni / 3;
  const pos = new Float32Array(tri * 9);
  const nor = new Float32Array(tri * 9);
  const uvs = new Float32Array(tri * 6);
  const col = color ? new Float32Array(tri * 9) : null;
  const cache = new Map();
  const invTile = 1 / Math.max(0.05, tile);
  const uOff = hash3(seed, 5, 9, 11) * 7;
  let o = 0;
  for (let t = 0; t < tri; t++) {
    const ia = sn.idx[t * 3];
    const ib = sn.idx[t * 3 + 1];
    const ic = sn.idx[t * 3 + 2];
    const ax = N[ia * 3] + N[ib * 3] + N[ic * 3];
    const ay = N[ia * 3 + 1] + N[ib * 3 + 1] + N[ic * 3 + 1];
    const az = N[ia * 3 + 2] + N[ib * 3 + 2] + N[ic * 3 + 2];
    const qx = Math.abs(ax);
    const qy = Math.abs(ay);
    const qz = Math.abs(az);
    // projection plane: 0 = X-dominant (use Z,Y), 1 = Y-dominant (X,Z), 2 = Z-dominant (X,Y)
    const plane = qy >= qx && qy >= qz ? 1 : qx >= qz ? 0 : 2;
    const ids = [ia, ib, ic];
    for (let q = 0; q < 3; q++) {
      const id = ids[q];
      const px = P[id * 3];
      const py = P[id * 3 + 1];
      const pz = P[id * 3 + 2];
      pos[o] = px;
      pos[o + 1] = py;
      pos[o + 2] = pz;
      nor[o] = N[id * 3];
      nor[o + 1] = N[id * 3 + 1];
      nor[o + 2] = N[id * 3 + 2];
      let u;
      let v;
      if (plane === 1) {
        u = px * invTile;
        v = pz * invTile;
      } else if (plane === 0) {
        u = pz * invTile;
        v = py * invTile;
      } else {
        u = px * invTile;
        v = py * invTile;
      }
      uvs[(o / 3) * 2] = u + uOff + vOff + uvOffset[0];
      uvs[(o / 3) * 2 + 1] = v + vOff + uvOffset[1];
      if (col) {
        let c = cache.get(id);
        if (!c) {
          c = color(px, py, pz, N[id * 3], N[id * 3 + 1], N[id * 3 + 2]);
          cache.set(id, c);
        }
        col[o] = c[0];
        col[o + 1] = c[1];
        col[o + 2] = c[2];
      }
      o += 3;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (col) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/** Triangle count of a non-indexed geometry. */
export function triCount(geo) {
  return geo.attributes.position.count / 3;
}
