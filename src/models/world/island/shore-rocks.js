/**
 * S1 · SHORE ROCKS — wet volcanic reef outcrop with a carved tide pool (ISLAND_ASSETS.md §2.4).
 *
 * ART PASS 3 redesign. The old cluster was a pile of jittered icospheres, which read as
 * smooth grey potatoes. This version builds the reef the way the reference project builds
 * its organic rocks: a signed distance field (union of ellipsoids / capsules, wave-cut
 * strata grooves, sheared fracture cuts and fbm surface displacement) meshed with surface
 * nets — see `./rock-sdf.js`. The result is a cluster of wave-rounded volcanic masses with
 * real ledges, undercuts and crevices instead of round blobs:
 *
 *   1. a tall dark volcanic outcrop at the back-left, built from stacked strata slabs with
 *      a wave-cut notch at the tide line and a mossy crown,
 *   2. a pale limestone stack at the back-right, split by a sheared fracture face,
 *   3. a low wet shelf in the foreground with a genuine carved tide-pool basin (the water
 *      disc sits inside a subtracted bowl, not on a flat plate),
 *   4-6. smaller flanking boulders, chips, pebbles and barnacle crusts,
 *   plus the wet band (vertex colour darkening below the tide line), sand / silt patches,
 *   salt-grass tufts growing out of the cracks, seaweed and a little driftwood.
 *
 * Authoring notes
 *  - authored on the stage ground plane (y = 0); the model's lowest point is ≈ -0.02 m,
 *    the map places the whole cluster on the shoreline height,
 *  - all randomisation is driven by `makeRNG` seeds so the cluster is identical every build,
 *  - SDF detail resolution is finer in the isolated model stage (`ctx.stage`) than in the
 *    map build, so the in-game cost stays modest while the showcase/stage reads crisp,
 *  - vertex tints ride on the shared `ruinStone*` / `mossStone` / `mud` materials
 *    (all `vertexColors: true`), so no material definition changes are required.
 */
import * as THREE from 'three';
import { TAU, matrixFor } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import {
  cylGeo,
  sphereGeo,
  latheGeo,
  plateGeo,
  tubeGeo,
} from '../detail.js';
import { leafQuad } from './leaf-atlas.js';
import {
  rockMesh,
  partsSdf,
  grooveCut,
  noisySdf,
  cutPlane,
  sdEllipsoid,
  smax,
  fbm3,
  triCount,
} from './rock-sdf.js';

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function vcHash(n, salt = 0) {
  const v = Math.sin(n * 91.7 + salt * 311.7 + 17.3) * 43758.5453;
  return v - Math.floor(v);
}

/** Flat RGB tint written into a geometry's vertex-colour attribute. */
function paintTint(geo, r, g, b) {
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r;
    col[i * 3 + 1] = g;
    col[i * 3 + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Per-vertex tint from a callback `(x, y, z, i) => [r, g, b]` (wet bands, cracks). */
function gradientTint(geo, fn) {
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const c = fn(pos.getX(i), pos.getY(i), pos.getZ(i), i);
    col[i * 3] = c[0];
    col[i * 3 + 1] = c[1];
    col[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Deterministic per-piece albedo jitter: 0.90...1.08 value + a warm/cool bias. */
function tintAt(x, y, z, key) {
  const n = vcHash(x * 12.7 + y * 7.3 + z * 5.1, 41);
  const w = vcHash(z * 9.3 + x * 3.7 + y * 1.3, 42) - 0.5;
  const base = key === 'mossStone' ? 0.93 : key === 'ruinStoneDark' ? 0.97 : 1.0;
  const v = base * (0.9 + n * 0.18);
  const warm = w * 0.06;
  return [v * (1 + warm), v * (1 - warm * 0.2), v * (1 - warm)];
}

/** Ensure a vertex-tinted material key carries a colour attribute. */
function prepareTint(geo, x = 0, y = 0, z = 0, key = '', tint = null) {
  if (geo.attributes.color) return geo;
  if (tint) {
    if (typeof tint === 'function') gradientTint(geo, tint);
    else paintTint(geo, tint[0], tint[1], tint[2]);
  } else {
    paintTint(geo, ...tintAt(x, y, z, key));
  }
  return geo;
}

export const meta = { id: 'shore-rocks', kind: 'world', group: 'shore', label: '岸礁石群 · SHORE ROCKS' };

/** Height of the wet / dry transition line above the model base (m). */
const TIDE = 0.42;

// ---------------------------------------------------------------------------
// rock tinting
// ---------------------------------------------------------------------------

/**
 * Vertex tint for an SDF rock mass: broad mottle + up-facing light / underside shade
 * (fake cavity AO) + a dark wet band below the tide line with a ragged algae edge +
 * pale lichen flecks on the dry crowns. All values are ~0.4…1.1 multipliers on the
 * shared stone textures.
 *
 * @param {number[]} base dry albedo multiplier
 * @param {number} wet   brightness factor of fully soaked stone
 */
function rockTint(base, { wet = 0.5, seed = 0, moss = 0.0, cool = 0.05 } = {}) {
  const b0 = base[0];
  const b1 = base[1];
  const b2 = base[2];
  return (x, y, z, nx, ny, nz) => {
    // broad albedo mottle across the mass
    const m = fbm3(x * 1.15, y * 1.15, z * 1.15, 2, seed) * 0.5 + 0.5;
    let v = 0.8 + m * 0.26;
    // fake cavity AO from the surface normal: undersides / crevices fall off hard
    const up = ny * 0.5 + 0.5;
    v *= 0.66 + 0.34 * Math.pow(up, 0.55);
    // horizontal strata shadow bands (coarse albedo, matches the SDF strata ledges)
    v *= 1 - 0.06 * (Math.sin(y * 13.5 + seed) * 0.5 + 0.5);
    // ragged wet line: everything below the tide line is soaked dark
    const line = TIDE + fbm3(x * 2.4, 0.7, z * 2.4, 2, seed + 9) * 0.075;
    const wetT = smoothstep(line + 0.06, line - 0.16, y);
    v *= 1 - wetT * (1 - Math.max(0.45, wet));
    // a slightly darker algae band right at the waterline
    const band = Math.exp(-(((y - line) / 0.075) ** 2));
    v *= 1 - band * 0.1 * (0.4 + wetT * 0.6);
    // sun-bleached crowns
    v *= 1 + Math.max(0, y - 1.15) * 0.03;
    // pale lichen flecks on the dry up-facing stone
    const lic = fbm3(x * 4.6, y * 4.6, z * 4.6, 2, seed + 31);
    if (lic > 0.42 && wetT < 0.35) v *= 1 + (lic - 0.42) * 0.5;
    // mossy green push where the caller asked for it (crowns / north faces)
    let g = v * b1;
    let r = v * b0;
    let b = v * b2;
    if (moss > 0) {
      const mt = clamp((y - 0.9) / 1.2, 0, 1) * moss;
      g *= 1 + mt * 0.1;
      r *= 1 - mt * 0.12;
      b *= 1 - mt * 0.1;
    }
    // wet stone trends cooler
    r *= 1 - wetT * cool * 1.4;
    b *= 1 + wetT * cool;
    return [r, g, b];
  };
}

/** Moss clump tint (green-biased, dark at the edges, pale where it is thickest). */
function mossTint(seed) {
  return (x, y, z, nx, ny) => {
    const n = fbm3(x * 7.5, y * 7.5, z * 7.5, 2, seed) * 0.5 + 0.5;
    const up = Math.max(0, ny ? ny * 0.5 + 0.5 : 0.75);
    // moss is DARK and desaturated: vertex colours ride on top of the moss-stone
    // albedo, so anything near 1.0 blew out white under sun + bloom (critic P0).
    const v = Math.min(1, (0.68 + n * 0.34) * (0.7 + 0.3 * up)) * 0.5;
    // green-dominant, max channel stays <= 0.45 so it can never bloom into a white blob
    return [v * 0.52, v * 0.8, v * 0.36];
  };
}

// ---------------------------------------------------------------------------
// entry points
// ---------------------------------------------------------------------------

/** Stage preview: sample layout, then one hero cluster. */
export function build(ctx) {
  island(ctx).shoreRocks = [{ x: 0, y: 0, z: 0, ry: 0.15, s: 1 }];
  buildShoreRocks(ctx);
}

/** Map assembly: one cluster per `layout.island.shoreRocks` entry, no-op when absent. */
export function buildWorld(ctx) {
  buildShoreRocks(ctx);
}

function island(ctx) {
  const L = ctx.data.layout;
  L.island = L.island || {};
  return L.island;
}

function buildShoreRocks(ctx) {
  const items = island(ctx).shoreRocks || [];
  if (!items.length) return;
  for (let i = 0; i < items.length; i++) buildCluster(ctx, items[i], i);
}

/** Local-space placement helper: T * R * S, pre-multiplied by the instance transform. */
function placer(ctx, base) {
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const m = new THREE.Matrix4();
  return function add(key, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
    e.set(rx, ry, rz, 'YXZ');
    q.setFromEuler(e);
    v.set(x, y, z);
    s.set(sx, sy, sz);
    m.compose(v, q, s);
    m.premultiply(base);
    prepareTint(geo, x, y, z, key);
    ctx.batcher.add(key, geo, m);
    geo.dispose();
  };
}

/**
 * Irregular rock lathe: takes a turned profile and pushes the vertices in / out with a
 * deterministic noise so the "carved basin" does not read as a machined bowl.
 */
function roughLathe(profile, { segments = 26, seed = 1, amp = 0.09, tile = 1.4 } = {}) {
  const geo = latheGeo(profile, { segments, tile });
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const a = Math.atan2(v.z, v.x);
    const n =
      Math.sin(a * 3.0 + v.y * 7.3 + seed * 2.1) * 0.58 +
      Math.sin(a * 7.7 - v.y * 4.4 + seed * 1.7) * 0.3 +
      Math.sin(a * 13.1 + v.y * 9.1 + seed) * 0.12;
    const k = 1 + n * amp;
    pos.setXYZ(i, v.x * k, v.y + Math.sin(a * 4.3 + seed * 1.9) * 0.012, v.z * k);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// the cluster
// ---------------------------------------------------------------------------

function buildCluster(ctx, item, index) {
  const base = matrixFor(item.x, item.y ?? 0, item.z, 0, item.ry ?? 0, 0, item.s ?? 1);
  const add = placer(ctx, base);
  const rng = makeRNG(4100 + index * 137);
  const stage = ctx.stage === true;
  // SDF detail resolution: crisp in the isolated stage, cheaper in the map build.
  const V = stage ? 0.075 : 0.105;
  const Vsm = stage ? 0.055 : 0.082;

  /**
   * Build one SDF rock mass and place it. `parts` are in the mass's own local space,
   * shifted to (cx, 0, cz) in model space; grooves / cuts are authored local too.
   */
  const mass = (key, cx, cz, parts, {
    grooves = [],
    cuts = [],
    subs = [],
    noise = 0.085,
    noiseFreq = 1.5,
    seed = 1,
    tile = 1.05,
    k = 0.1,
    voxel = V,
    bottom = -0.02,
    wet = 0.5,
    base_tint = [1, 1, 1],
    moss = 0,
    cool = 0.05,
    noiseFine = 0.035,
    noiseFineFreq = 5.0,
    strata = null,
    ridge = null,
    flute = null,
  } = {}) => {
    let sdf = partsSdf(parts, k);
    // carved crevices: smooth-subtract elongated ellipsoids (rotated around Y)
    for (const s of subs) {
      const [scx, scy, scz] = s.c;
      const [srx, sry, srz] = s.r;
      const yaw = s.yaw || 0;
      const cy = Math.cos(-yaw);
      const sy = Math.sin(-yaw);
      const kk = s.k ?? 0.07;
      sdf = ((f) => (x, y, z) => {
        const lx = (x - scx) * cy - (z - scz) * sy;
        const lz = (x - scx) * sy + (z - scz) * cy;
        return smax(f(x, y, z), -sdEllipsoid(lx, y - scy, lz, srx, sry, srz), kk);
      })(sdf);
    }
    for (const g of grooves) sdf = grooveCut(sdf, g[0], g[1], g[2], g[3], { k: g[4] ?? 0.08 });
    for (const c of cuts) sdf = cutPlane(sdf, c[0], c[1], c[2], c[3]);
    sdf = noisySdf(sdf, { amp: noise, freq: noiseFreq, oct: 3, seed });
    // second, finer displacement octave: pitted / pocked rock surface
    if (noiseFine > 0) sdf = noisySdf(sdf, { amp: noiseFine, freq: noiseFineFreq, oct: 2, seed: seed + 77 });
    // horizontal strata bands: the layered-sediment ledges every sea rock has
    if (strata) {
      const [amp, freq, wob] = strata;
      const base2 = sdf;
      sdf = (x, y, z) => base2(x, y, z) +
        amp * Math.sin(y * freq + fbm3(x * 1.6, 0, z * 1.6, 2, seed + 21) * wob);
    }
    // sharp creases: ridged noise carves V-shaped fissures (|n| is 0 along the crease)
    if (ridge) {
      const [amp, freq] = ridge;
      const base2 = sdf;
      sdf = (x, y, z) => base2(x, y, z) +
        amp * (Math.abs(fbm3(x * freq, y * freq, z * freq, 2, seed + 43)) - 0.5) * 2;
    }
    // vertical wave-cut fluting: ribs running up the stack (the sea erodes a
    // stack into vertical grooves, which is what stops a smooth ellipsoid union
    // from reading as a bread loaf)
    if (flute) {
      const [famp, fcount] = flute;
      const base2 = sdf;
      sdf = (x, y, z) => base2(x, y, z) +
        famp * Math.sin(Math.atan2(z, x) * fcount + fbm3(x * 1.25, y * 2.6, z * 1.25, 2, seed + 61) * 2.4);
    }
    // shift local -> model space
    const world = (x, y, z) => sdf(x - cx, y, z - cz);
    // flat base cut (sits on the sand, never dips out of the minY contract)
    const ground = cutPlane(world, 0, -1, 0, -bottom);
    // collect bounds from the parts (local) so the sampling box always encloses the rock
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let maxY = -Infinity;
    for (const p of parts) {
      if (p.t === 'e') {
        const [px, py, pz] = p.c;
        minX = Math.min(minX, px - p.r[0]);
        maxX = Math.max(maxX, px + p.r[0]);
        minZ = Math.min(minZ, pz - p.r[2]);
        maxZ = Math.max(maxZ, pz + p.r[2]);
        maxY = Math.max(maxY, py + p.r[1]);
      } else {
        const [ax, ay, az] = p.a;
        const [bx, by, bz] = p.b;
        minX = Math.min(minX, ax - p.r, bx - p.r);
        maxX = Math.max(maxX, ax + p.r, bx + p.r);
        minZ = Math.min(minZ, az - p.r, bz - p.r);
        maxZ = Math.max(maxZ, az + p.r, bz + p.r);
        maxY = Math.max(maxY, ay + p.r, by + p.r);
      }
    }
    const pad = voxel * 2 + noise * 1.6;
    const bounds = {
      min: [cx + minX - pad, -0.1, cz + minZ - pad],
      max: [cx + maxX + pad, maxY + 0.25 + pad, cz + maxZ + pad],
    };
    const geo = rockMesh(ground, bounds, {
      voxel,
      tile,
      seed: seed * 17 + index * 7,
      color: rockTint(base_tint, { wet, seed: seed * 13 + 5, moss, cool }),
      margin: pad,
    });
    add(key, geo);
    return { tris: triCount(geo) };
  };

  // --------------------------------------------------------------------
  // A — tall dark volcanic sea stack (back-left): wide wave-cut base, strata
  // ledges, an angular main lobe and a sheared summit. Undercut scoops are
  // subtracted from the front-left / right flanks (the sea has eaten the foot).
  // --------------------------------------------------------------------
  mass('ruinStone', -1.18, 0.92, [
    { t: 'e', c: [-0.1, 0.28, 0.0], r: [1.5, 0.4, 0.95] },
    { t: 'e', c: [0.88, 0.34, 0.08], r: [0.56, 0.32, 0.5], yaw: 0.6 },
    { t: 'e', c: [0.0, 0.62, 0.0], r: [1.15, 0.2, 0.78], yaw: 0.2 },
    { t: 'e', c: [-0.05, 0.98, 0.02], r: [0.88, 0.34, 0.62], yaw: 0.45 },
    { t: 'e', c: [0.0, 1.52, 0.03], r: [0.72, 0.74, 0.56], yaw: 0.6 },
    { t: 'e', c: [0.12, 1.98, 0.0], r: [0.52, 0.36, 0.43], yaw: -0.4 },
    { t: 'e', c: [-0.98, 0.9, -0.05], r: [0.45, 0.4, 0.48], yaw: 1.1 },
    { t: 'e', c: [-0.2, 0.64, -0.62], r: [0.52, 0.42, 0.44], yaw: 0.5 },
    { t: 'e', c: [0.74, 1.06, 0.05], r: [0.38, 0.42, 0.42], yaw: -0.9 },
  ], {
    seed: 11,
    tile: 0.9,
    k: 0.042,
    wet: 0.42,
    base_tint: [0.55, 0.58, 0.65],
    moss: 0.45,
    subs: [
      // vertical chimney crevice splitting the front face of the summit
      { c: [0.3, 1.5, -0.55], r: [0.1, 0.8, 0.34], yaw: 0.35, k: 0.05 },
      // shallower crack down the left shoulder
      { c: [-0.9, 0.9, -0.5], r: [0.08, 0.62, 0.3], yaw: -0.45, k: 0.05 },
      // wave-cut undercut: big concave scoop out of the front-left foot
      { c: [-1.35, 0.4, -1.45], r: [1.55, 0.52, 1.05], k: 0.08 },
      // and a smaller scoop on the right flank
      { c: [1.72, 0.36, -0.55], r: [0.7, 0.46, 1.1], k: 0.08 },
      // deep fissure cracking the summit block open
      { c: [0.05, 1.9, -0.2], r: [0.07, 0.42, 0.42], yaw: 1.2, k: 0.04 },
    ],
    cuts: [
      // sheared / broken summit
      [0.18, 0.97, 0.02, 2.2],
      // broken facet on the front-right flank
      [0.6, 0.15, -0.78, 0.98],
      // flat fracture face on the left flank
      [-0.9, 0.1, -0.42, 1.55],
      // steep joint face split off the right shoulder
      [0.82, 0.42, 0.3, 1.28],
      // thin slab sheared off the front, leaving a standing edge
      [0.1, -0.15, -0.99, 0.86],
    ],
    noise: 0.145,
    noiseFreq: 1.6,
    noiseFine: 0.042,
    noiseFineFreq: 6.4,
    strata: [0.03, 13.5, 1.9],
    ridge: [0.05, 2.1],
    flute: [0.05, 9],
  });

  // --------------------------------------------------------------------
  // B — pale limestone stack (back-right), split by a sheared fracture:
  // two lobes with a steep crevasse between them; the outer top is cut by
  // a diagonal break plane and the outer flank is a sheer fracture face.
  // --------------------------------------------------------------------
  mass('ruinStone', 1.5, 1.05, [
    { t: 'e', c: [0.0, 0.26, 0.02], r: [0.92, 0.32, 0.7] },
    { t: 'e', c: [-0.18, 0.72, 0.03], r: [0.6, 0.46, 0.5], yaw: 0.3 },
    { t: 'e', c: [-0.25, 1.22, 0.0], r: [0.45, 0.4, 0.4], yaw: 0.7 },
    { t: 'e', c: [-0.3, 1.55, 0.0], r: [0.3, 0.18, 0.28], yaw: 1.1 },
    { t: 'e', c: [0.5, 0.62, 0.14], r: [0.44, 0.36, 0.42], yaw: -0.6 },
    { t: 'e', c: [0.55, 1.0, 0.08], r: [0.3, 0.26, 0.3], yaw: -1.0 },
    { t: 'e', c: [0.05, 0.28, -0.42], r: [0.42, 0.24, 0.34] },
  ], {
    seed: 21,
    tile: 0.85,
    k: 0.042,
    wet: 0.46,
    base_tint: [0.92, 0.88, 0.79],
    moss: 0.22,
    subs: [
      // deep crevasse between the inner and outer lobes
      { c: [0.15, 0.95, 0.05], r: [0.09, 0.85, 0.5], yaw: -0.2, k: 0.05 },
      // saddle: a notch bitten out of the top between the two peaks
      { c: [-0.05, 1.85, 0.0], r: [0.22, 0.45, 0.35], k: 0.06 },
    ],
    cuts: [
      // diagonal sheared top across the outer lobe
      [0.45, 0.88, 0, 1.5],
      // sheer vertical fracture face on the outer flank
      [1, 0, 0, 0.78],
      // broken facet across the front of the stack
      [-0.15, 0.25, -0.95, 0.62],
      // second, steeper break on the inner lobe
      [-0.6, 0.55, 0.2, 1.1],
    ],
    noise: 0.1,
    noiseFreq: 1.6,
    noiseFine: 0.036,
    noiseFineFreq: 6.2,
    strata: [0.024, 15.5, 1.7],
    ridge: [0.038, 2.5],
    flute: [0.036, 7],
  });

  // --------------------------------------------------------------------
  // C — low dark slab filling the gap between A and B (back-centre)
  // --------------------------------------------------------------------
  mass('ruinStone', -0.22, 1.78, [
    { t: 'e', c: [0, 0.2, 0], r: [0.62, 0.24, 0.4] },
    { t: 'e', c: [0.34, 0.36, 0.1], r: [0.34, 0.24, 0.3], yaw: 0.8 },
    { t: 'e', c: [-0.4, 0.26, -0.08], r: [0.3, 0.2, 0.26], yaw: -0.5 },
  ], {
    seed: 41, tile: 0.85, k: 0.04, wet: 0.42, base_tint: [0.67, 0.7, 0.77],
    noise: 0.07, noiseFreq: 2.2, noiseFine: 0.03, noiseFineFreq: 7.0,
    strata: [0.024, 15.5, 1.6], ridge: [0.036, 2.8], flute: [0.032, 8],
  });

  // --------------------------------------------------------------------
  // D — front-left wet volcanic boulder, E — front-right pale boulder
  // --------------------------------------------------------------------
  mass('ruinStone', -2.05, -1.32, [
    { t: 'e', c: [0, 0.3, 0], r: [0.46, 0.32, 0.4] },
    { t: 'e', c: [0.16, 0.5, 0.1], r: [0.3, 0.24, 0.26], yaw: 0.9 },
  ], {
    seed: 51, tile: 0.8, k: 0.04, wet: 0.42, base_tint: [0.63, 0.66, 0.72],
    noise: 0.07, noiseFreq: 2.3, noiseFine: 0.03, noiseFineFreq: 7.2, voxel: Vsm,
    flute: [0.026, 6],
  });

  mass('ruinStone', 2.16, -1.42, [
    { t: 'e', c: [0, 0.24, 0], r: [0.4, 0.26, 0.34] },
    { t: 'e', c: [-0.14, 0.42, 0.08], r: [0.24, 0.2, 0.22], yaw: -0.7 },
  ], {
    seed: 61, tile: 0.8, k: 0.04, wet: 0.46, base_tint: [0.84, 0.81, 0.74],
    noise: 0.06, noiseFreq: 2.5, noiseFine: 0.026, noiseFineFreq: 7.4, voxel: Vsm,
    flute: [0.022, 5],
  });

  // ------------------------------------------------------------------
  // tide pool bowl: subtracted from a dedicated low shelf (pool centre
  // PX/PZ in model space) so the basin walls are actual rock.
  // ------------------------------------------------------------------
  const PX = 0.92;
  const PZ = -0.66;
  {
    let sdf = partsSdf([
      { t: 'e', c: [0, 0.24, 0], r: [1.0, 0.26, 0.9] },
      { t: 'e', c: [0.0, 0.4, 0.58], r: [0.75, 0.26, 0.4] },
      { t: 'e', c: [-0.7, 0.36, -0.1], r: [0.4, 0.24, 0.6], yaw: 0.8 },
      { t: 'e', c: [0.72, 0.34, -0.05], r: [0.4, 0.24, 0.55], yaw: -0.6 },
      { t: 'e', c: [0.05, 0.22, -0.72], r: [0.62, 0.2, 0.3] },
    ], 0.06);
    // subtract the bowl (ellipsoid centred above the shelf top)
    const baseSdf = sdf;
    sdf = (x, y, z) => {
      const d = baseSdf(x, y, z);
      const bx = (x - 0.02) / 0.62;
      const by = (y - 0.68) / 0.46;
      const bz = (z - 0.0) / 0.55;
      const bowl = (Math.sqrt(bx * bx + by * by + bz * bz) - 1) * 0.45;
      // smooth subtract
      const k = 0.07;
      const h = Math.max(k - Math.abs(d + bowl), 0) / k;
      return Math.max(d, -bowl) + h * h * k * 0.25;
    };
    sdf = noisySdf(sdf, { amp: 0.045, freq: 2.2, oct: 3, seed: 33 });
    sdf = noisySdf(sdf, { amp: 0.018, freq: 6.2, oct: 2, seed: 34 });
    const world = (x, y, z) => sdf(x - PX, y, z - PZ);
    const ground = cutPlane(world, 0, -1, 0, 0.02);
    const pad = 0.16;
    const geo = rockMesh(ground, {
      min: [PX - 1.42, -0.1, PZ - 1.32],
      max: [PX + 1.42, 0.95, PZ + 1.32],
    }, {
      voxel: Vsm,
      tile: 0.7,
      seed: 71,
      color: rockTint([0.54, 0.57, 0.63], { wet: 0.42, seed: 77, cool: 0.06 }),
      margin: pad,
    });
    add('ruinStoneDark', geo);
  }

  // dark wet bottom of the pool bowl (a low slumped disc so the water has a bed)
  add('mud', roughLathe([
    [0.44, 0.24], [0.4, 0.21], [0.28, 0.19], [0.06, 0.18],
  ], { segments: 20, seed: 9, amp: 0.1 }), PX, 0, PZ);
  // the water itself: a shallow teal disc just under the rim. It used to be a very
  // dark tint on the dark mud texture, which read as a punched hole from a distance;
  // a paler wet-sand rim under it makes it read as a real tide pool.
  {
    const rim = new THREE.CircleGeometry(0.46, 26);
    paintTint(rim, 0.86, 0.83, 0.76);
    add('beachSand', rim, PX, 0.335, PZ, -Math.PI / 2, 0.3, 0);
    const water = new THREE.CircleGeometry(0.37, 24);
    const uv = water.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3.2, uv.getY(i) * 3.2);
    paintTint(water, 0.31, 0.43, 0.45);
    add('beachSand', water, PX, 0.35, PZ, -Math.PI / 2, 0.3, 0);
  }
  // a couple of algae strands drifting at the pool edge
  for (const [ax, az] of [[PX - 0.24, PZ + 0.26], [PX + 0.26, PZ - 0.1]]) {
    add('broadleafDark', leafQuad(0.24, 0.09, 'vine'), ax, 0.36, az, -Math.PI / 2, rng() * TAU, 0);
  }

  // ------------------------------------------------------------------
  // mossy crowns (SDF clumps so the edges are ragged, not pancakes)
  // ------------------------------------------------------------------
  // flat moss / lichen cushions draped over a rock crown — cheap ragged discs that
  // hug the surface instead of the old lumpy "pancakes".
  const mossClump = (x, y, z, r, seed, flat = 0.2) => {
    const geo = new THREE.IcosahedronGeometry(1, 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i);
      const py = p.getY(i);
      const pz = p.getZ(i);
      const n = 0.5 + (vcHash(i * 0.31 + seed, 2) * 0.5 + 0.5) * 0.95;
      p.setXYZ(i, px * r * n, py * r * flat * n, pz * r * 0.82 * n);
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
    // Tint with the real normals: gradientTint() only passes (x, y, z, index), so the
    // old call fed the vertex INDEX in as `ny` and produced enormous vertex colours —
    // the glowing white blobs seen around the shore rocks in game.
    const nor = geo.attributes.normal;
    const tint = mossTint(seed);
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const cc = tint(p.getX(i), p.getY(i), p.getZ(i), nor.getX(i), nor.getY(i));
      col[i * 3] = cc[0];
      col[i * 3 + 1] = cc[1];
      col[i * 3 + 2] = cc[2];
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    add('mossStone', geo, x, y - r * flat * 0.55, z, 0, vcHash(seed, 7) * TAU, 0);
  };
  // several small overlapping cushions per crown instead of one big disc: a single
  // flat ellipse sunk into the rock read as a dark crater from above.
  mossClump(-1.18, 2.26, 0.86, 0.24, 101, 0.3);
  mossClump(-0.86, 2.23, 0.98, 0.2, 111, 0.3);
  mossClump(-1.3, 2.21, 1.06, 0.16, 112, 0.3);
  mossClump(-1.7, 1.19, 0.55, 0.17, 102, 0.3);
  mossClump(-1.55, 1.15, 0.66, 0.13, 113, 0.3);
  mossClump(1.14, 1.67, 1.02, 0.19, 103, 0.3);
  mossClump(1.3, 1.63, 1.1, 0.14, 114, 0.3);
  mossClump(0.88, 0.71, -0.06, 0.17, 104, 0.3);
  mossClump(1.02, 0.69, -0.16, 0.12, 115, 0.3);
  mossClump(-0.22, 0.51, 1.78, 0.13, 105, 0.3);

  // ------------------------------------------------------------------
  // wet skirt: the old flat silt patches are gone — seen through the transparent
  // water they read as loose paper plates around the stack. The wet band in the
  // vertex colour grounds the rock instead.
  // small wet puddles on the sand just above the waterline
  for (const [px, pz, pr] of [[-0.3, -1.7, 0.2], [1.9, -0.15, 0.16], [-2.3, -0.6, 0.14]]) {
    const pud = new THREE.CircleGeometry(pr, 16);
    paintTint(pud, 0.42, 0.44, 0.44);
    add('mud', pud, px, 0.036, pz, -Math.PI / 2, 0, 0);
  }

  // ------------------------------------------------------------------
  // chips, pebbles and spalled blocks around the feet
  // ------------------------------------------------------------------
  for (let i = 0; i < 6; i++) {
    const a = vcHash(i, 61) * TAU;
    const rr = 0.9 + vcHash(i, 62) * 1.1;
    const s = 0.1 + vcHash(i, 63) * 0.14;
    chip(add, i % 2 ? 'ruinStoneDark' : 'ruinStone', Math.cos(a) * rr, -0.15 + Math.sin(a) * rr, s,
      i % 3 ? 1 : 2, 150 + i, stage && i < 2);
  }
  for (let i = 0; i < 7; i++) {
    const a = vcHash(i, 64) * TAU;
    const rr = 0.6 + vcHash(i, 65) * 1.3;
    const s = 0.045 + vcHash(i, 66) * 0.07;
    chip(add, i % 3 === 0 ? 'ruinStone' : 'ruinStoneDark', Math.cos(a) * rr, -0.4 + Math.sin(a) * rr, s, 0, 160 + i, false);
  }

  // ------------------------------------------------------------------
  // barnacle crusts + individual shells
  // ------------------------------------------------------------------
  const barnacle = (x, y, z, s = 1) => {
    add('ruinStone', cylGeo(0.007 * s, 0.028 * s, 0.02 * s, { radial: 4 }),
      x, y, z, (rng() - 0.5) * 0.5, rng() * TAU, (rng() - 0.5) * 0.5);
  };
  // crust clusters hugging the wet band of A and B
  for (let i = 0; i < 5; i++) {
    const a = 1.0 + i * 1.15;
    const bx = -1.15 + Math.cos(a) * 1.28;
    const bz = 0.9 + Math.sin(a) * 0.98;
    for (let k = 0; k < 4; k++) {
      add('ruinStone', sphereGeo(0.035 + rng() * 0.03, { segW: 6, segH: 5, tile: 1 }),
        bx + (rng() - 0.5) * 0.16, 0.16 + rng() * 0.26, bz + (rng() - 0.5) * 0.16,
        0, rng() * TAU, 0, 1, 0.5, 1);
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = 1.4 + i * 0.62;
    barnacle(-1.15 + Math.cos(a) * 1.33, 0.1 + rng() * 0.3, 0.9 + Math.sin(a) * 1.05, 0.9 + rng() * 0.6);
  }
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU + 0.4;
    barnacle(PX + Math.cos(a) * 0.82, 0.3 + rng() * 0.12, PZ + Math.sin(a) * 0.82, 0.8 + rng() * 0.4);
  }
  for (let i = 0; i < 4; i++) {
    const a = 2.2 + i * 0.7;
    barnacle(1.5 + Math.cos(a) * 0.86, 0.12 + rng() * 0.24, 1.05 + Math.sin(a) * 0.72, 0.8 + rng() * 0.4);
  }

  // ------------------------------------------------------------------
  // sedge / salt-grass tufts growing out of the cracks
  // ------------------------------------------------------------------
  const _v = new THREE.Vector3();
  const _e = new THREE.Euler();
  const _q = new THREE.Quaternion();
  const blade = (key, cell, x, y, z, len, wid, az, tilt) => {
    const rx = (rng() - 0.5) * 0.35;
    _e.set(rx, az, tilt, 'YXZ');
    _q.setFromEuler(_e);
    _v.set(-len * 0.46, 0, 0).applyQuaternion(_q);
    add(key, leafQuad(len, wid, cell, { bend: 0.05, droop: 0.07 }), x - _v.x, y - _v.y, z - _v.z, rx, az, tilt);
  };
  const tuft = (x, y, z, count, seed) => {
    const r = makeRNG(seed);
    for (let i = 0; i < count; i++) {
      const az = r() * TAU;
      const tilt = 1.02 + r() * 0.5;
      const len = 0.4 + r() * 0.55;
      blade(r() < 0.3 ? 'broadleaf' : 'broadleafDark', r() < 0.66 ? 'banana' : 'fern',
        x + (r() - 0.5) * 0.26, y, z + (r() - 0.5) * 0.26, len, 0.06 + r() * 0.06, az, tilt);
    }
  };
  tuft(-0.3, 0.1, -0.8, 11, 501);   // crack between the tall outcrop and the pool shelf
  tuft(1.95, 0.12, -0.9, 9, 502);   // beside the pool on the open sand
  tuft(0.35, 0.32, 1.42, 9, 503);   // crevice between the two back masses
  tuft(-2.5, 0.06, -0.6, 8, 504);   // behind the front-left boulder
  tuft(0.05, 0.62, 0.35, 6, 505);   // ledge crack high on the back mass
  tuft(1.42, 0.74, 0.35, 6, 506);   // crevice between the limestone lobes
  // a little beach morning-glory creeper spilling over the pool rim
  for (let i = 0; i < 6; i++) {
    const a = 3.1 + i * 0.34;
    add(i % 2 ? 'broadleaf' : 'broadleafDark', leafQuad(0.26 + rng() * 0.1, 0.18, 'broad'),
      PX + Math.cos(a) * 0.92, 0.5 + (rng() - 0.5) * 0.06, PZ + Math.sin(a) * 0.92,
      -1.2 + rng() * 0.3, a + Math.PI / 2, (rng() - 0.5) * 0.4);
  }

  // ------------------------------------------------------------------
  // seaweed washed against the wet rock band
  // ------------------------------------------------------------------
  for (let i = 0; i < 10; i++) {
    const a = 0.2 + rng() * TAU;
    add('broadleafDark', leafQuad(0.3 + rng() * 0.26, 0.09 + rng() * 0.05, 'vine'),
      -0.7 + Math.cos(a) * (1.0 + rng() * 0.9), 0.03 + rng() * 0.05, -0.3 + Math.sin(a) * (1.0 + rng() * 0.9),
      -Math.PI / 2 + (rng() - 0.5) * 0.25, rng() * TAU, (rng() - 0.5) * 0.3);
  }

  // ------------------------------------------------------------------
  // a couple of bleached driftwood splinters jammed between the stones
  // ------------------------------------------------------------------
  for (let i = 0; i < 2; i++) {
    const a = rng() * TAU;
    const rr = 1.0 + rng() * 0.8;
    add('driftWood', plateGeo(0.16 + rng() * 0.24, 0.05 + rng() * 0.04, 0.035, { bevel: 0.008, tile: 1 }),
      Math.cos(a) * rr, 0.03 + rng() * 0.025, -0.2 + Math.sin(a) * rr, (rng() - 0.5) * 0.25, rng() * TAU, (rng() - 0.5) * 0.2);
  }

  // ------------------------------------------------------------------
  // dry sand dust banked against the wet base (separates the two bands)
  // ------------------------------------------------------------------
  for (let i = 0; i < 4; i++) {
    const a = rng() * TAU;
    const rr = 0.9 + rng() * 0.9;
    add('beachSand', sphereGeo(0.16 + rng() * 0.12, { segW: 10, segH: 8, tile: 2.2 }),
      Math.cos(a) * rr, 0.02, -0.2 + Math.sin(a) * rr, 0, rng() * TAU, 0, 1, 0.2, 1);
  }

  // ------------------------------------------------------------------
  // small helpers used above
  // ------------------------------------------------------------------
  function patch(key, x, z, rx, rz, ry, seed) {
    // sunk below the waterline and shrunk: these are wet silt on the seabed around
    // the stack, not flat plates sitting on top of the sea surface.
    add(key, smoothPatch(rx * 0.55, rz * 0.55, seed), x, -0.05, z, 0, ry, 0);
  }

  /** Thin irregular ground patch (sand / wet silt / algae) — cheap flattened disc. */
  function smoothPatch(rx, rz, seed) {
    const geo = new THREE.IcosahedronGeometry(1, 2);
    const p = geo.attributes.position;
    const r = makeRNG(seed);
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i);
      const py = p.getY(i);
      const pz = p.getZ(i);
      const n = 0.78 + (vcHash(i * 0.37 + seed, 2) * 0.5 + 0.5) * 0.4;
      p.setXYZ(i, px * rx * n, py * 0.06 * n, pz * rz * n);
    }
    p.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingBox();
    geo.translate(0, -geo.boundingBox.min.y + 0.001, 0);
    void r;
    return geo;
  }

  /** Spalled chip / pebble: small SDF rock (or a cheap icosahedron in the map build). */
  function chip(addFn, key, x, z, r, detail, seed, useSdf) {
    if (useSdf) {
      const sdf = noisySdf(partsSdf([{ t: 'e', c: [0, 0, 0], r: [r, r * 0.62, r * 0.85] }], r * 0.3),
        { amp: r * 0.4, freq: 2.6 / Math.max(0.05, r), oct: 2, seed });
      const geo = rockMesh(sdf, { min: [-r * 1.6, -r, -r * 1.5], max: [r * 1.6, r, r * 1.5] }, {
        voxel: Math.max(0.035, r * 0.28), tile: 0.9, seed, margin: r * 0.3,
        color: rockTint([1, 1, 1], { wet: 0.45, seed, cool: 0.05 }),
      });
      geo.computeBoundingBox();
      addFn(key, geo, x, -geo.boundingBox.min.y + 0.005, z);
    } else {
      const g = sphereGeo(r, { segW: 7, segH: 5, tile: 0.9 });
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const jx = vcHash(i * 3.1 + seed, 1) - 0.5;
        const jy = vcHash(i * 5.7 + seed, 2) - 0.5;
        const jz = vcHash(i * 7.3 + seed, 3) - 0.5;
        p.setXYZ(i, p.getX(i) * (1 + jx * 0.5), p.getY(i) * 0.5 * (1 + jy * 0.5), p.getZ(i) * (1 + jz * 0.5));
      }
      p.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingBox();
      addFn(key, g, x, -g.boundingBox.min.y + 0.005, z, 0, vcHash(seed, 9) * TAU, 0);
    }
  }
}
