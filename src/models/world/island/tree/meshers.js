/**
 * PROCEDURAL TREE KIT // meshers.
 *
 * Two accumulators, exactly two material buckets per tree (wood + leaves):
 *
 *  - {@link BarkAccum}: tree bark as swept ring meshes around every skeleton branch
 *    (parallel-transported frames, GT `BarkAccum.addBranch:130-220`), with a continuous
 *    root flare, branching surface roots and liana tubes. Vertex colour carries baked AO / moss tint and
 *    is consumed by `M.barkTrop` (`vertexColors:true`).
 *
 *  - {@link LeafAccum}: alpha cards with an optional centre seam for curved sprays.
 *    `M.vegLeaf` reads the vertex colour as
 *    `r = canopy AO, g = wind flex, b = hue jitter` (see gt-techniques §3.3).
 *
 * Both outputs are ordinary BufferGeometries with `position/normal/uv/color`, so they
 * survive `makeInstanced` and the foliage customDepthMaterial unchanged.
 */
import * as THREE from 'three';
import { sampleBranchAt, trunkDisp } from './skeleton.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// small vector scratch
// ---------------------------------------------------------------------------
const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _b = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _prev = new THREE.Vector3();

/** Parallel-transported frames along a polyline (no Frenet flips on straight runs). */
function framesOf(points) {
  const count = points.length;
  const T = new Array(count);
  const N = new Array(count);
  const B = new Array(count);
  for (let i = 0; i < count; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(count - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(b, a);
    if (t.lengthSq() < 1e-12) t.copy(UP);
    T[i] = t.normalize();
  }
  const n0 = Math.abs(T[0].dot(UP)) > 0.92 ? new THREE.Vector3(1, 0, 0) : UP.clone();
  n0.addScaledVector(T[0], -n0.dot(T[0])).normalize();
  N[0] = n0;
  for (let i = 1; i < count; i++) {
    const n = N[i - 1].clone();
    n.addScaledVector(T[i], -n.dot(T[i]));
    if (n.lengthSq() < 1e-8) {
      n.set(0, 1, 0).addScaledVector(T[i], -T[i].y);
      if (n.lengthSq() < 1e-8) n.set(1, 0, 0);
    }
    N[i] = n.normalize();
  }
  for (let i = 0; i < count; i++) B[i] = new THREE.Vector3().crossVectors(T[i], N[i]).normalize();
  return { T, N, B };
}

/** Indexed accumulator that keeps positions/normals/uvs/colours in flat arrays. */
class IndexedAccum {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
  }

  vertex(x, y, z, nx, ny, nz, u, v, cr, cg, cb) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.uv.push(u, v);
    this.col.push(cr, cg, cb);
    return this.pos.length / 3 - 1;
  }

  tri(a, b, c) {
    this.idx.push(a, b, c);
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  build(name = 'accum') {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.idx.length) geo.setIndex(this.idx);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    geo.name = name;
    return geo;
  }
}

// ---------------------------------------------------------------------------
// wood
// ---------------------------------------------------------------------------

const _col = [1, 1, 1];

/**
 * Wood accumulator.
 *
 * @param {(p: THREE.Vector3, pd: number, n: THREE.Vector3, out: number[]) => void} colorFn
 *        per-vertex colour writer; use it to bake AO / moss (see build-variant.js).
 */
export class BarkAccum {
  constructor(colorFn) {
    this.acc = new IndexedAccum();
    this.colorFn = colorFn || null;
  }

  _paint(p, pd, nx, ny, nz) {
    _col[0] = 1;
    _col[1] = 1;
    _col[2] = 1;
    if (this.colorFn) {
      _n.set(nx, ny, nz);
      this.colorFn(p, pd, _n, _col);
    }
    return _col;
  }

  /**
   * Sweep one branch.
   *
   * @param {object} branch skeleton branch (`pts`, `rads`, `pd`)
   * @param {object} [opts]
   *   - `radial` ring segments (default: auto from radius, GT `clamp(4+48r,3,16)`)
   *   - `tile` bark texture tile in metres (default 1.35)
   *   - `stride` take every Nth skeleton point (map LOD)
   */
  addBranch(branch, opts = {}) {
    const pts = branch.pts;
    const last = pts.length - 1;
    const stride = Math.max(1, opts.stride || 1);
    const rings = [];
    for (let i = 0; i <= last; i += stride) rings.push(i);
    if (rings[rings.length - 1] !== last) rings.push(last);
    if (rings.length < 2) return;

    const sub = rings.map((i) => pts[i]);
    const { T, N, B } = framesOf(sub);
    const radial = opts.radial || Math.max(3, Math.min(16, Math.round(4 + branch.rads[0] * 48)));
    const tile = opts.tile ?? 1.35;
    const uSpan = TAU * Math.max(0.01, branch.rads[0] * 0.7) / tile;
    const base = this.acc.vertexCount;
    const ringRadii = rings.map(i => Math.max(opts.minR ?? 0.004, branch.rads[i]));

    for (let k = 0; k < rings.length; k++) {
      const i = rings[k];
      const p = pts[i];
      const rBase = ringRadii[k];
      // radius slope for the normal (cylinder-ish around the tangent)
      const rPrev = k > 0 ? ringRadii[k - 1] : rBase;
      const rNext = k < rings.length - 1 ? ringRadii[k + 1] : rBase;
      const prevIndex = rings[Math.max(0, k - 1)];
      const nextIndex = rings[Math.min(k + 1, rings.length - 1)];
      const slope = (rNext - rPrev) / Math.max(0.001, branch.pd[nextIndex] - branch.pd[prevIndex]);
      const vAcc = branch.pd[i] / tile;
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * TAU;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        _dir.copy(N[k]).multiplyScalar(ca).addScaledVector(B[k], sa);
        const x = p.x + _dir.x * rBase;
        const y = p.y + _dir.y * rBase;
        const z = p.z + _dir.z * rBase;
        _n.copy(_dir).addScaledVector(T[k], -slope).normalize();
        const c = this._paint(p, branch.pd[i], _n.x, _n.y, _n.z);
        this.acc.vertex(x, y, z, _n.x, _n.y, _n.z, (j / radial) * uSpan, vAcc, c[0], c[1], c[2]);
      }
    }
    const stride1 = radial + 1;
    for (let k = 0; k < rings.length - 1; k++) {
      for (let j = 0; j < radial; j++) {
        const a0 = base + k * stride1 + j;
        const a1 = a0 + 1;
        const b0 = a0 + stride1;
        const b1 = b0 + 1;
        this.acc.tri(a0, a1, b0);
        this.acc.tri(a1, b1, b0);
      }
    }
  }

  /**
   * Simple tube along a free polyline (lianas, aerial roots, coiled creepers).
   * @param {THREE.Vector3[]} points
   * @param {number|((t:number)=>number)} radius base radius or radius(t01)
   * @param {{radial?: number, tile?: number, pd0?: number}} [opts]
   */
  addTube(points, radius, opts = {}) {
    const n = points.length;
    if (n < 2) return;
    const pd = [opts.pd0 || 0];
    let acc = pd[0];
    for (let i = 1; i < n; i++) {
      acc += points[i].distanceTo(points[i - 1]);
      pd.push(acc);
    }
    const rads = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      rads.push(typeof radius === 'function' ? radius(t) : radius);
    }
    this.addBranch({ pts: points, rads, pd }, opts);
  }

  /** Grow the buttresses out of the same rings as the bole; y=0 is the soil line. */
  addTrunk(trunk, roots, spec, stride) {
    // Sample the steep profile near the soil independently of the skeleton LOD.
    const stations = [];
    for (const y of [-0.035, 0.02, 0.10, 0.24, 0.48, 0.8, 1.2]) {
      const i = trunk.pts.findIndex(p => p.y >= y);
      const a = trunk.pts[i - 1], b = trunk.pts[i];
      const t = (y - a.y) / (b.y - a.y);
      stations.push(sampleBranchAt(trunk, THREE.MathUtils.lerp(trunk.arc[i - 1], trunk.arc[i], t)));
    }
    for (let i = 1; i < trunk.pts.length; i++) {
      if (trunk.pts[i].y > 1.2 && (i % stride === 0 || i === trunk.pts.length - 1)) {
        stations.push({ p: trunk.pts[i], r: trunk.rads[i], pd: trunk.pd[i] });
      }
    }

    // Follow each ridge as it bends outwards. Sample its shoulders closely enough
    // to keep a rounded edge even when viewed along the root at ground level.
    const lanes = [0, 0.09, 0.28, 0.5, 0.72, 0.91];
    const rows = stations.map(({ p, r, pd }) => {
      const ring = [];
      for (let i = 0; i < roots.length; i++) {
        const root = roots[i], next = roots[(i + 1) % roots.length];
        const height = Math.max(0, p.y + 0.035);
        const reach = Math.max(0, 1 - Math.sqrt(height / (root.h * 1.5))) ** 2;
        const nextReach = Math.max(0, 1 - Math.sqrt(height / (next.h * 1.5))) ** 2;
        const start = root.az + root.curve * reach;
        const gap = THREE.MathUtils.euclideanModulo(next.az + next.curve * nextReach - start, TAU);
        for (const t of lanes) {
          const angle = start + gap * t;
          const near = t <= 0.5 ? root : next;
          const spread = near.thick * 1.6;
          const offset = gap * Math.min(t, 1 - t) / spread;
          const ridge = Math.exp(-offset * offset) * near.out * (t <= 0.5 ? reach : nextReach);
          const radius = r * trunkDisp(angle, pd / spec.trunkH, spec.trunk) + ridge;
          ring.push(new THREE.Vector3(p.x + Math.cos(angle) * radius, p.y, p.z + Math.sin(angle) * radius));
        }
      }
      return ring;
    });

    const base = this.acc.vertexCount;
    const count = rows[0].length;
    const barkV = new Array(count).fill(trunk.len / 1.3);
    // Measure V down each ridge so the bark grain follows the root into the soil.
    for (let i = rows.length - 1; i >= 0; i--) {
      const row = rows[i];
      const above = rows[Math.min(rows.length - 1, i + 1)];
      const below = rows[Math.max(0, i - 1)];
      for (let j = 0; j <= count; j++) {
        const k = j % count;
        const p = row[k];
        if (j < count) barkV[k] -= p.distanceTo(above[k]) / 1.3;
        _t.subVectors(above[k], below[k]);
        _b.subVectors(row[(k + 1) % count], row[(k + count - 1) % count]);
        _n.crossVectors(_t, _b).normalize();
        const c = this._paint(p, stations[i].pd, _n.x, _n.y, _n.z);
        this.acc.vertex(p.x, p.y, p.z, _n.x, _n.y, _n.z, 2 * j / count, barkV[k], ...c);
      }
      if (i === rows.length - 1) continue;
      const lower = base + (rows.length - 1 - i) * (count + 1);
      for (let j = 0; j < count; j++) {
        const lo = lower + j, hi = lo - count - 1;
        this.acc.tri(lo, hi, lo + 1);
        this.acc.tri(lo + 1, hi, hi + 1);
      }
    }
  }

  /** Moss cushion: jittered icosahedron, flat shaded. */
  addRock(center, radius, { seed = 1, flatten = 0.62, tile = 1.5, detail = 0 } = {}) {
    const geo = new THREE.IcosahedronGeometry(radius, detail);
    const pos = geo.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = Math.sin(v.x * 37.1 + v.y * 17.7 + v.z * 11.3 + seed * 7.3) * 43758.5453;
      const j = 0.76 + (n - Math.floor(n)) * 0.46;
      v.multiplyScalar(j);
      v.y *= flatten;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    const p = geo.attributes.position;
    const nr = geo.attributes.normal;
    const base = this.acc.vertexCount;
    for (let i = 0; i < p.count; i++) {
      const x = center.x + p.getX(i);
      const y = center.y + p.getY(i);
      const z = center.z + p.getZ(i);
      const nx = nr.getX(i);
      const ny = nr.getY(i);
      const nz = nr.getZ(i);
      const u = (Math.atan2(p.getZ(i), p.getX(i)) / TAU + 0.5) * ((radius * TAU) / tile);
      const vv = ((p.getY(i) / (radius || 1)) * 0.5 + 0.5) * ((radius * 2) / tile);
      const pp = new THREE.Vector3(x, y, z);
      const c = this._paint(pp, y, nx, ny, nz);
      this.acc.vertex(x, y, z, nx, ny, nz, u, vv, c[0], c[1], c[2]);
    }
    for (let i = 0; i < p.count; i += 3) this.acc.tri(base + i, base + i + 1, base + i + 2);
    geo.dispose();
  }

  build(name = 'tree-wood') {
    return this.acc.build(name);
  }
}

// ---------------------------------------------------------------------------
// leaves
// ---------------------------------------------------------------------------

/**
 * Alpha-card accumulator. A curved card splits into two strips along its length.
 *
 * Colour contract (read by M.vegLeaf's shader patch):
 *   r = canopy AO (0.25..1), g = wind flex (0..1), b = hue jitter (0..1).
 */
export class LeafAccum {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
    this.col = [];
    this.thick = [];
    this.cards = 0;
  }

  /**
   * Add one card.
   *
   * @param {THREE.Vector3} base centre of the card
   * @param {THREE.Vector3} X half-length axis (base -> tip is +X)
   * @param {THREE.Vector3} Y half-width axis
   * @param {THREE.Vector3} Z card normal
   * @param {number} w full length (m)
   * @param {number} h full width (m)
   * @param {{u0:number,v0:number,u1:number,v1:number}} rect atlas cell
   * @param {number} ao canopy ambient occlusion 0.25..1
   * @param {number} flex wind flex 0..1
   * @param {number} hue colour jitter 0..1
   * @param {{aoTop?:number, aoBottom?:number, sag?:number, thickness?:number}} [opts]
   *   `sag` offsets the middle of the card along Z, in metres.
   */
  card(base, X, Y, Z, w, h, rect, ao, flex, hue, opts = {}) {
    const hx = w * 0.5;
    const hy = h * 0.5;
    const aoTop = ao * (opts.aoTop ?? 1.055);
    const aoBottom = ao * (opts.aoBottom ?? 0.955);
    const sag = opts.sag ?? 0;
    const thickness = opts.thickness ?? 0.75;
    const { u0, u1, v0, v1 } = rect;
    const px = base.x;
    const py = base.y;
    const pz = base.z;
    const Xx = X.x, Xy = X.y, Xz = X.z;
    const Yx = Y.x, Yy = Y.y, Yz = Y.z;
    const Zx = Z.x, Zy = Z.y, Zz = Z.z;

    const vertex = (u, v) => {
      const along = 2 * u - 1;
      const sx = hx * along;
      const sy = hy * (2 * v - 1);
      const bz = sag * (1 - along * along);
      this.pos.push(
        px + Xx * sx + Yx * sy + Zx * bz,
        py + Xy * sx + Yy * sy + Zy * bz,
        pz + Xz * sx + Yz * sy + Zz * bz
      );
      const slope = 2 * sag * along / hx;
      const invLength = 1 / Math.hypot(1, slope);
      this.nor.push((Zx + Xx * slope) * invLength, (Zy + Xy * slope) * invLength, (Zz + Xz * slope) * invLength);
      this.uv.push(u0 + (u1 - u0) * u, v0 + (v1 - v0) * v);
      this.col.push(v ? aoTop : aoBottom, flex, hue);
      this.thick.push(thickness);
    };
    const strips = sag ? 2 : 1;
    for (let i = 0; i < strips; i++) {
      const left = i / strips, right = (i + 1) / strips;
      vertex(left, 0);
      vertex(right, 0);
      vertex(right, 1);
      vertex(left, 0);
      vertex(right, 1);
      vertex(left, 1);
    }
    this.cards++;
  }

  build(name = 'tree-leaves') {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('aThickness', new THREE.Float32BufferAttribute(this.thick, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    geo.name = name;
    return geo;
  }
}
