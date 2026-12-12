/**
 * COCONUT PALM — F2 (see ISLAND_ASSETS.md §2.1).
 *
 * An 8.5 m palm for island beaches and jungle clearings. Its two seeded variants
 * have ring-scarred trunks, feathered crowns, hanging old fronds and coconut clusters.
 *
 * Collision contract (NOT to change — `formats/v2.js#coconutPalmFootprint` mirrors it):
 *   - trunk centre line = `trunkDx/trunkDz` (the beach sweep towards +X);
 *   - trunk radius = `trunkR` (0.31 at the litter, 0.20 under the crown), two collision
 *     bands 0-2 m and 2-6.6 s. Both are kept byte-identical to the shipped palm.
 *
 * Rules honoured here: metres, +Y up, base on y=0 within ±0.05, fronds on the
 * `frondLush` material (`tropicalFrond` leaflet age atlas). The stem and fruits
 * use the dedicated coconutBark and coconutHusk materials.
 */
import * as THREE from 'three';
import { frondUV } from '../../../textures/tropical-frond.js';
import { makeInstanced, mergeGeometries, transformed, bakeVertexAO, TAU } from '../../core.js';
import { makeRNG, smoothstep } from '../../../utils.js';
import { COCONUT_SCARS_PER_TILE } from '../../../textures/coconut-bark.js';
import { isPreview, latheGeo, plateGeo } from '../detail.js';

export const meta = { id: 'coconut-palm', kind: 'world', group: 'flora', label: '椰子树 · COCONUT PALM' };

/** Preview builder (stage/WebUI): one hero palm (variant 0) on a sample layout. */
export function build(ctx) {
  // ry 0: the stage reports an axis-aligned extent, and a yaw-rotated palm would
  // report a much wider footprint than the crown actually has.
  island(ctx).coconutPalms = [{ x: 0, z: 0, ry: 0, s: 1 }];
  buildCoconutPalms(ctx, true);
}

/** Map assembly builder: instances every palm from ctx.data.layout. */
export function buildWorld(ctx) {
  buildCoconutPalms(ctx, false);
}

function island(ctx) {
  const L = ctx.data.layout;
  L.island = L.island || {};
  return L.island;
}

// ---------------------------------------------------------------------------
// measurements / skeleton (mirrored by the collision format: do not retune)
// ---------------------------------------------------------------------------

const TRUNK_H = 7.46; // trunk length before the crown collar (m)
const CROWN_Y = 7.34; // where the fronds fan out

/** Trunk centre-line: the classic beach palm sweep (leans out over the water). */
function trunkDx(y) {
  const t = Math.max(0, y) / TRUNK_H;
  return 1.24 * Math.pow(t, 1.62) + 0.04 * t;
}
function trunkDz(y) {
  const t = Math.max(0, y) / TRUNK_H;
  return 0.22 * Math.pow(t, 2.2);
}

/** Trunk radius: slightly swollen base, slim shaft under the crown. */
function trunkR(y) {
  const t = Math.max(0, y) / TRUNK_H;
  return (0.25 - 0.085 * t) * (1 + 0.24 * Math.pow(1 - t, 6));
}

// ---------------------------------------------------------------------------
// variants
// ---------------------------------------------------------------------------

/**
 * Two palms that share the collision-critical skeleton but read differently: frond
 * count / sweep, leaf-scar spacing, boot beard, coconut load and crown tilt.
 */
const PALM_VARIANTS = [
  {
    id: 'palm-a',
    seed: 0x9e11,
    fronds: 20,
    bandGap: 0.235, // leaf scars every ~23 cm
    boots: 9,
    trunkTags: 6,
    nuts: 7,
    dead: 2,
    crownTilt: 0.06,
    frondReach: 1.0,
    frondK: 1.0,
  },
  {
    id: 'palm-b',
    seed: 0x3fa5,
    fronds: 21,
    bandGap: 0.265,
    boots: 11,
    trunkTags: 4,
    nuts: 8,
    dead: 2,
    crownTilt: -0.08,
    frondReach: 1.06,
    frondK: 1.12,
  },
];

/**
 * How deep the trunk sinks below the model origin on map builds (metres). The island
 * beach props are instanced on the walkable surface, and the sand under a palm can sit
 * 0.5-1.2 m below the authored y; a buried skirt + basal roots means the palm can never
 * read as a floating cut cylinder (critic P0 c05-trunks-close).
 */
const BURIED = 1.9;

// ---------------------------------------------------------------------------
// local geometry kit (kept inside the model file: one model = one file)
// ---------------------------------------------------------------------------

const _m4 = new THREE.Matrix4();

/** Append a transformed copy of `geo` to a build list and release the source. */
function pushGeo(list, geo, matrix) {
  list.push(transformed(geo, matrix ?? _m4.identity()));
  geo.dispose();
}

/** Merge a build list into one geometry and release the temporary parts. */
function mergeList(list) {
  const merged = mergeGeometries(list);
  for (const g of list) g.dispose();
  list.length = 0;
  return merged;
}

/**
 * A complete circumference uses one texture tile at every height. Each shed
 * leaf occupies a row of the bark tile, so the coloured scar follows the
 * shallow lip around its whole circumference even as the trunk tapers.
 */
function trunkGeo(hi, variant, buried = 0) {
  const radial = hi ? 16 : 10;
  const rng = makeRNG(variant.seed ^ 0xb012);
  const gap = variant.bandGap;
  const tileRows = COCONUT_SCARS_PER_TILE;
  const rings = [];
  const addRing = (y, radius, row, groove = 0) => rings.push({ y, radius, v: row / tileRows, groove });
  if (buried > 0) {
    addRing(-buried, trunkR(0) * 1.32, -buried / gap);
    addRing(-buried * 0.3, trunkR(0) * 1.10, -buried * 0.3 / gap);
  }
  addRing(-0.04, trunkR(0) * 1.10, -0.04 / gap);
  const count = Math.round((TRUNK_H - 0.1) / gap);
  const spacing = Array.from({ length: count }, () => 0.78 + rng() * 0.44);
  const total = spacing.reduce((sum, width) => sum + width, 0);
  let y0 = 0.02;
  for (let b = 0; b < count; b++) {
    const span = (TRUNK_H - 0.10) * spacing[b] / total;
    const lip = 0.002 + rng() * 0.005;
    addRing(y0, trunkR(y0), b);
    const lipY = y0 + span * 0.14;
    addRing(lipY, trunkR(lipY) + lip, b + 0.14);
    const notchY = y0 + span * 0.25;
    addRing(notchY, trunkR(notchY) - lip * 0.47, b + 0.25, 1);
    const faceY = y0 + span * 0.38;
    addRing(faceY, trunkR(faceY), b + 0.38);
    y0 += span;
  }
  addRing(TRUNK_H, trunkR(TRUNK_H) * 0.86, count + (TRUNK_H - y0) / gap);

  const positions = [];
  const uv = [];
  const colors = [];
  const indices = [];
  const stride = radial + 1;
  const offsetU = rng();
  for (const [i, ring] of rings.entries()) {
    const crown = smoothstep(6.25, TRUNK_H, ring.y);
    const ground = smoothstep(-0.1, 1.2, ring.y);
    for (let j = 0; j <= radial; j++) {
      const u = j / radial;
      const a = u * TAU;
      // Leaf bases leave oblique, interrupted lines; the smooth changes in
      // inclination also keep adjacent sections of the bole attached.
      const lean = 0.022 * Math.sin(a + ring.y * 0.75 + offsetU * TAU)
        + 0.010 * Math.sin(2 * a - ring.y * 0.61);
      const y = ring.y + lean * smoothstep(0, 0.32, ring.y);
      const faceR = trunkR(ring.y);
      const wear = ring.y > 0 && ring.y < TRUNK_H ? 0.61 + 0.39 * Math.sin(a + Math.floor(ring.v * tileRows) * 1.7) : 1;
      const r = (faceR + (ring.radius - faceR) * wear) * (1 + 0.012 * Math.sin(3 * a + ring.y * 0.72));
      positions.push(trunkDx(y) + r * Math.cos(a), y, trunkDz(y) + r * Math.sin(a));
      uv.push(u + offsetU, ring.v);
      const tint = (0.83 + ground * 0.17) * (1 - ring.groove * 0.08);
      colors.push(tint * (1 - crown * 0.42), tint * (1 - crown * 0.49), tint * (1 - crown * 0.58));
      if (i < rings.length - 1 && j < radial) {
        const k = i * stride + j;
        indices.push(k, k + stride + 1, k + 1, k, k + stride, k + stride + 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // UVs split at the rear of the cylinder, but illumination is continuous.
  const normals = geo.attributes.normal;
  const left = new THREE.Vector3();
  const right = new THREE.Vector3();
  for (let k = 0; k < normals.count; k += stride) {
    left.fromBufferAttribute(normals, k).add(right.fromBufferAttribute(normals, k + radial)).normalize();
    normals.setXYZ(k, left.x, left.y, left.z);
    normals.setXYZ(k + radial, left.x, left.y, left.z);
  }
  return geo;
}

/** Dry leaf-base boots: the hanging "beard" under the crown collar. */
function addBoots(bark, rng, variant) {
  const count = variant.boots;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + rng() * 0.35;
    const y = TRUNK_H - 0.3 - rng() * 0.16;
    const r = trunkR(y);
    const drop = 0.3 + rng() * 0.22;
    const out = new THREE.Vector3(Math.cos(a) * 0.72, -1, Math.sin(a) * 0.72).normalize();
    const tan = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const nrm = new THREE.Vector3().crossVectors(out, tan).normalize();
    const m = new THREE.Matrix4().makeBasis(out, tan, nrm);
    m.setPosition(
      trunkDx(y) + Math.cos(a) * (r * 0.9 + 0.02),
      y - drop * 0.18,
      trunkDz(y) + Math.sin(a) * (r * 0.9 + 0.02)
    );
    pushGeo(bark, plateGeo(0.2 + rng() * 0.1, drop, 0.02, { bevel: 0.005, tile: 0.9 }), m);
  }
  // older boot scars lower down the trunk: small fibrous tags hugging the bark
  for (let i = 0; i < variant.trunkTags; i++) {
    const f = i / Math.max(1, variant.trunkTags - 1);
    const y = 1.2 + f * 5.0 + rng() * 0.1;
    const a = f * TAU * 2.2 + rng() * 0.6;
    const r = trunkR(y);
    const out = new THREE.Vector3(Math.cos(a) * 0.24, -1, Math.sin(a) * 0.24).normalize();
    const tan = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const nrm = new THREE.Vector3().crossVectors(out, tan).normalize();
    const m = new THREE.Matrix4().makeBasis(out, tan, nrm);
    m.setPosition(trunkDx(y) + Math.cos(a) * r * 0.98, y, trunkDz(y) + Math.sin(a) * r * 0.98);
    pushGeo(bark, plateGeo(0.09 + rng() * 0.04, 0.043, 0.009, { bevel: 0.003, tile: 0.9 }), m);
  }
}

/**
 * Generic tapered tube through a polyline (used for the basal roots; the trunk itself
 * uses the scar-ring sweep above). Normals are rebuilt from the swept surface.
 */
function rootTubeGeo(points, radiusAt, { radial = 4, tile = 1 } = {}) {
  const n = points.length;
  const stride = radial + 1;
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  const T = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  let vAcc = 0;
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    T.subVectors(b, a).normalize();
    if (i === 0) {
      N.set(0, 1, 0);
      if (Math.abs(T.dot(N)) > 0.92) N.set(1, 0, 0);
      N.addScaledVector(T, -N.dot(T)).normalize();
    } else {
      N.addScaledVector(T, -N.dot(T));
      if (N.lengthSq() < 1e-8) N.set(1, 0, 0).addScaledVector(T, -T.x);
      N.normalize();
    }
    B.crossVectors(T, N).normalize();
    if (i > 0) vAcc += points[i].distanceTo(points[i - 1]);
    const r = radiusAt(i / (n - 1));
    for (let j = 0; j <= radial; j++) {
      const ang = (j / radial) * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      tmp.copy(N).multiplyScalar(ca).addScaledVector(B, sa);
      pos.push(points[i].x + tmp.x * r, points[i].y + tmp.y * r, points[i].z + tmp.z * r);
      nor.push(tmp.x, tmp.y, tmp.z);
      // Roots sample the exposed fibres between two leaf scars.
      uv.push((j / radial) * ((TAU * r) / tile), (0.45 + vAcc / tile * 0.5) / COCONUT_SCARS_PER_TILE);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a0 = i * stride + j;
      const a1 = a0 + 1;
      const b0 = a0 + stride;
      const b1 = b0 + 1;
      idx.push(a0, a1, b1, a0, b1, b0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Short adventitious rootlets hug the basal swell and disappear into the sand. */
function addBaseRoots(list, rng, variant, buried = 0) {
  const count = 8;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * TAU + rng() * 0.42;
    const spread = 0.018 + rng() * 0.038;
    const ground = buried > 0 ? -0.10 - rng() * 0.12 : -0.037 + rng() * 0.004;
    const top = 0.08 + rng() * 0.13;
    const radius = 0.009 + rng() * 0.006;
    for (let j = 0; j < 3; j++) {
      const points = [];
      for (let k = 0; k <= 4; k++) {
        const t = k / 4;
        const y = top * (1 - j * 0.12) * (1 - t) + ground * t;
        const a = angle + j * 0.065 + 0.05 * Math.sin(t * 3 + i + j);
        const r = trunkR(y) * (0.98 + t * 0.13) + spread * t * t;
        points.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
      }
      pushGeo(list, rootTubeGeo(points, t => radius * (1 - 0.65 * t), { radial: 4 }));
    }
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rng() * 0.6;
    const h = 0.04 + rng() * 0.06;
    const r = trunkR(0) * (1.01 + rng() * 0.05);
    const points = [
      new THREE.Vector3(Math.cos(a) * r * 0.92, h, Math.sin(a) * r * 0.92),
      new THREE.Vector3(Math.cos(a) * r, 0.015, Math.sin(a) * r),
      new THREE.Vector3(Math.cos(a) * (r + 0.023), buried > 0 ? -0.13 : -0.037, Math.sin(a) * (r + 0.023)),
    ];
    pushGeo(list, rootTubeGeo(points, t => 0.009 * (1 - t * 0.6), { radial: 4 }));
  }
}

/** Crown collar: the fibrous mass the frond bases erupt from. */
function addCollar(bark, rng, variant) {
  const cx = trunkDx(CROWN_Y);
  const cz = trunkDz(CROWN_Y);
  pushGeo(
    bark,
    latheGeo(
      [
        [0.02, -0.14],
        [0.16, -0.11],
        [0.22, -0.02],
        [0.24, 0.11],
        [0.2, 0.24],
        [0.12, 0.33],
        [0.04, 0.38],
      ],
      { segments: 12, tile: 1.1 }
    ),
    new THREE.Matrix4().makeTranslation(cx, CROWN_Y - 0.07, cz)
  );
  // dry sheath flags poking out of the collar
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + rng() * 0.4;
    const y = CROWN_Y - 0.06 + rng() * 0.16;
    const out = new THREE.Vector3(Math.cos(a) * 0.9, 0.28, Math.sin(a) * 0.9).normalize();
    const tan = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    const nrm = new THREE.Vector3().crossVectors(out, tan).normalize();
    const m = new THREE.Matrix4().makeBasis(out, tan, nrm);
    m.setPosition(cx + Math.cos(a) * 0.2, y, cz + Math.sin(a) * 0.2);
    pushGeo(bark, plateGeo(0.18, 0.09, 0.016, { bevel: 0.005, tile: 0.9 }), m);
  }
}

const HUSK_TONES = [0x9c863e, 0x939445, 0xa97c3b, 0x9c904d, 0x83603b, 0x765638];

function tintHusk(nut, tone) {
  const pigment = new THREE.Color(tone);
  const normal = nut.attributes.normal;
  const colors = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) {
    const ny = normal.getY(i);
    // Weathered fibre gathers at the blossom end of the husk.
    const wear = Math.max(0, -ny) ** 3;
    colors[i * 3] = pigment.r * (1 - 0.27 * wear);
    colors[i * 3 + 1] = pigment.g * (1 - 0.41 * wear);
    colors[i * 3 + 2] = pigment.b * (1 - 0.37 * wear);
  }
  nut.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Coconut cluster tucked under the crown collar, hanging into view below the boots. */
function addCoconuts(nuts, rng, variant) {
  const cx = trunkDx(CROWN_Y);
  const cz = trunkDz(CROWN_Y);
  const count = variant.nuts;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + rng() * 0.5;
    const ring = i < 4 ? 0.28 : 0.2;
    const rr = ring + rng() * 0.1;
    const y = CROWN_Y - 0.5 - (i < 4 ? 0 : 0.16) - rng() * 0.12;
    const r = 0.108 + rng() * 0.026;
    const nut = new THREE.SphereGeometry(r, 8, 6);
    tintHusk(nut, HUSK_TONES[i % 4]);
    nut.scale(1, 1.16, 1);
    pushGeo(nuts, nut, new THREE.Matrix4().makeTranslation(cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr));
  }
  // a couple of older brown nuts hanging lower on the far side
  for (let i = 0; i < 2; i++) {
    const a = 2.4 + i * 0.5;
    const nut = new THREE.SphereGeometry(0.095, 7, 5);
    tintHusk(nut, HUSK_TONES[4 + i]);
    nut.scale(1, 1.1, 1);
    pushGeo(nuts, nut, new THREE.Matrix4().makeTranslation(cx + Math.cos(a) * 0.28, CROWN_Y - 0.74, cz + Math.sin(a) * 0.28));
  }
}

// ---------------------------------------------------------------------------
// pinnate fronds
// ---------------------------------------------------------------------------

/**
 * Point on a frond arc at normalised distance t.
 * The midrib leaves the crown at elevation `th0` and curls by `k` radians over the
 * whole arc length `len`; +X is radial, +Y up.
 */
function arcPoint(th0, k, len, t) {
  const a = th0 - k * t;
  const sag = len / k;
  return { x: sag * (Math.sin(th0) - Math.sin(a)), y: sag * (Math.cos(a) - Math.cos(th0)), angle: a };
}

/** Matrix that places a frond (built in local XY) on the crown at `yaw`. */
function frondMatrix(yaw, tilt) {
  return new THREE.Matrix4()
    .makeTranslation(trunkDx(CROWN_Y), CROWN_Y, trunkDz(CROWN_Y))
    .multiply(new THREE.Matrix4().makeRotationY(yaw))
    .multiply(new THREE.Matrix4().makeRotationZ(tilt));
}

/** Tapered tube following the frond arc (the rachis / leaf stem). */
function rachisGeo(th0, k, len, r0, r1, { segments = 5, radial = 5, stage = 1 } = {}) {
  const stride = radial + 1;
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segments; i++) {
    const t = (i / segments) * 0.97;
    const p = arcPoint(th0, k, len, t);
    const N = { x: -Math.sin(p.angle), y: Math.cos(p.angle) };
    const r = r0 + (r1 - r0) * (i / segments);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * TAU;
      const cx = N.x * Math.cos(a);
      const cy = N.y * Math.cos(a);
      const cz = Math.sin(a);
      pos.push(p.x + cx * r, p.y + cy * r, cz * r);
      nor.push(cx, cy, cz);
      uv.push(...frondUV(stage, 0, t, j / radial));
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a0 = i * stride + j;
      const a1 = a0 + 1;
      const b0 = a0 + stride;
      const b1 = b0 + 1;
      idx.push(a0, a1, b1, a0, b1, b0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  return geo;
}

/** Build both rows of pinnae on their rachis. Long, strongly curled blades
 * get a second bend in close-up. Distant blades retain the same tapered ends. */
function pinnateGeo(spec, rng, hi) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const center = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const up = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const widthAxis = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const outer = new THREE.Vector3();
  const edgeNormal = new THREE.Vector3();
  const dry = spec.stage === 3;
  const young = spec.stage === 0;
  const stations = spec.stations;

  for (let j = 0; j < stations; j++) {
    for (const side of [-1, 1]) {
      const first = young ? 0.035 : 0.065;
      const t = first + (0.975 - first) * ((j + 0.27 + rng() * 0.44) / stations);
      if (dry && rng() < 0.14) continue;
      const p = arcPoint(spec.th0, spec.k, spec.len, t);
      tangent.set(Math.cos(p.angle), Math.sin(p.angle), 0);
      up.set(-tangent.y, tangent.x, 0);
      const envelope = 0.14 + 0.86 * Math.sin(Math.PI * (0.08 + 0.91 * t)) ** 0.73;
      const length = spec.leafLen * envelope * (0.83 + 0.32 * rng());
      // New pinnae are still partly folded. Mature pairs open on either side
      // and the older blades buckle downward under their own weight.
      const spread = (dry ? 0.4 : young ? 0.66 : 0.91) * (0.82 + 0.32 * rng());
      const sweep = (dry ? 0.16 : young ? 0.70 : 0.35) + 0.23 * t + 0.14 * rng();
      const lift = (young ? 0.20 : 0.09) + rng() * 0.12;
      const drop = (dry ? 0.94 : young ? 0.18 : spec.drop) + rng() * 0.32;
      const width = spec.leafW * (hi ? 1 : 1.17) * (0.58 + envelope * 0.42) * (0.87 + rng() * 0.25);
      const roll = spec.roll + (rng() - 0.5) * 0.85;
      const stage = spec.stage === 2 && rng() < 0.09 ? 3 : spec.stage;
      const strip = 1 + Math.floor(rng() * 3);
      const firstVertex = positions.length / 3;
      const bladePoint = (s, halfWidth) => {
        // Sample the curved blade and its derivative. Both are in rachis local
        // space so changing the crown angle keeps the pinnae attached.
        center.set(p.x, p.y, 0)
          .addScaledVector(tangent, length * (sweep * s + 0.11 * s * s))
          .addScaledVector(up, length * lift * s);
        center.z += side * length * spread * (s - 0.13 * s * s);
        center.y -= length * drop * s * s;
        axis.copy(tangent).multiplyScalar(sweep + 0.22 * s).addScaledVector(up, lift);
        axis.z = side * spread * (1 - 0.26 * s);
        axis.y -= 2 * drop * s;
        axis.normalize();
        widthAxis.copy(tangent).multiplyScalar(side);
        widthAxis.addScaledVector(axis, -widthAxis.dot(axis)).normalize();
        widthAxis.applyAxisAngle(axis, roll + side * (0.20 + 0.27 * s));
        normal.crossVectors(axis, widthAxis).normalize();
        if (halfWidth === 0) {
          positions.push(center.x, center.y, center.z);
          normals.push(normal.x, normal.y, normal.z);
          uvs.push(...frondUV(stage, strip, s, 0.5));
        } else {
          for (const edge of [-1, 1]) {
            outer.copy(center).addScaledVector(widthAxis, halfWidth * edge);
            edgeNormal.copy(normal).addScaledVector(widthAxis, edge * 0.17).normalize();
            positions.push(outer.x, outer.y, outer.z);
            normals.push(edgeNormal.x, edgeNormal.y, edgeNormal.z);
            uvs.push(...frondUV(stage, strip, s, (edge + 1) * 0.5));
          }
        }
      };
      if (hi && (length * drop > 0.45 || (young && length > 0.5))) {
        bladePoint(0, 0);
        bladePoint(0.27, width * 0.47);
        bladePoint(0.65, width * 0.34);
        bladePoint(1, 0);
        indices.push(firstVertex, firstVertex + 1, firstVertex + 2,
          firstVertex + 1, firstVertex + 3, firstVertex + 2,
          firstVertex + 2, firstVertex + 3, firstVertex + 4,
          firstVertex + 3, firstVertex + 5, firstVertex + 4);
      } else {
        bladePoint(0, 0);
        bladePoint(0.39, width * 0.57);
        bladePoint(1, 0);
        indices.push(firstVertex, firstVertex + 1, firstVertex + 2,
          firstVertex + 1, firstVertex + 3, firstVertex + 2);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function frondSpecs(hi, variant) {
  const rng = makeRNG(variant.seed);
  const specs = [];
  // A palm produces successive leaves in a spiral. Adjacent ages point in
  // different directions and each older whorl falls a little lower.
  for (let i = 0; i < variant.fronds; i++) {
    const age = i / (variant.fronds - 1);
    const yaw = i * 2.39996 + (rng() - 0.5) * 0.3;
    const rise = 0.93 - 2.62 * age + (rng() - 0.5) * 0.30;
    const reach = (1.48 + 0.68 * Math.sin(Math.PI * (0.08 + age * 0.83)) + rng() * 0.22) * variant.frondReach;
    const k = (0.77 + 1.08 * age + rng() * 0.23) * variant.frondK;
    specs.push({
      yaw, k, th0: Math.atan2(rise, reach) + k * 0.5,
      len: Math.hypot(rise, reach) * k / (2 * Math.sin(k * 0.5)),
      stage: age < 0.09 ? 0 : age < 0.77 ? 1 : 2,
      roll: (rng() - 0.5) * 1.05, drop: 0.26 + 0.43 * rng() + age * 0.22,
      stations: hi ? 28 : 17,
      leafLen: 0.60 + 0.12 * rng(), leafW: 0.050 + 0.012 * rng(),
    });
  }
  for (let i = 0; i < 3; i++) {
    specs.push({
      yaw: 0.5 + i * 2.39996, th0: 1.34 - i * 0.12, k: 0.36 + i * 0.16,
      len: 1.21 + rng() * 0.16, stage: 0, roll: (rng() - 0.5) * 0.7,
      stations: hi ? 19 : 12, leafLen: 0.29 + i * 0.085, leafW: 0.039,
    });
  }
  for (let i = 0; i < variant.dead + (hi ? 1 : 0); i++) {
    specs.push({
      yaw: 0.9 + i * 2.39996 + rng() * 0.35, th0: -0.28 - i * 0.05,
      k: 1.22 + rng() * 0.4, len: 1.75 + rng() * 0.27, stage: 3,
      roll: (rng() - 0.5) * 0.62, stations: hi ? 23 : 13,
      leafLen: 0.50, leafW: 0.029, baseY: -0.20 - i * 0.055,
    });
  }
  return specs;
}

function addFrond(fronds, spec, rng, variant, hi) {
  const base = frondMatrix(spec.yaw, variant.crownTilt);
  base.elements[13] += spec.baseY ?? 0;
  const stem = rachisGeo(spec.th0, spec.k, spec.len, 0.022, 0.003,
    { segments: hi ? 6 : 5, radial: 3, stage: spec.stage });
  pushGeo(fronds, stem, base);
  pushGeo(fronds, pinnateGeo(spec, rng, hi), base);
}

// ---------------------------------------------------------------------------
// build one variant
// ---------------------------------------------------------------------------

function palmGeometry(hi, variant) {
  const rng = makeRNG(variant.seed ^ 0x5c0c);
  const wood = [];
  const fronds = [];
  const nuts = [];

  // map palms sink a 1.9 m skirt below the origin (they are planted on the walkable sand,
  // which can be well below the authored y); the stage hero must stay at exactly y = 0
  const buried = hi ? 0 : BURIED;
  pushGeo(wood, trunkGeo(hi, variant, buried));
  addBoots(wood, rng, variant);
  addBaseRoots(wood, rng, variant, buried);
  addCollar(wood, rng, variant);
  // Desiccated petiole bases under the crown retain their dark coir. The
  // exposed roots also carry more soil pigment than the sun-bleached shaft.
  for (const part of wood.slice(1)) {
    const pos = part.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const coir = smoothstep(TRUNK_H - 1.0, TRUNK_H - 0.4, pos.getY(i));
      const fibres = 0.91 + 0.09 * Math.sin(pos.getX(i) * 55 + pos.getZ(i) * 41);
      colors[i * 3] = fibres * (0.52 - 0.23 * coir);
      colors[i * 3 + 1] = fibres * (0.43 - 0.25 * coir);
      colors[i * 3 + 2] = fibres * (0.35 - 0.25 * coir);
    }
    part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  addCoconuts(nuts, rng, variant);

  for (const spec of frondSpecs(hi, variant)) addFrond(fronds, spec, rng, variant, hi);

  const bark = mergeList(wood);
  bakeVertexAO(bark, { ground: 4.2, floor: 0.94, noise: 0.03, seed: 21 });
  const coco = bakeVertexAO(mergeList(nuts), { ground: 5.0, floor: 0.82, noise: 0.06, seed: 23 });
  const frond = mergeList(fronds);

  // Stage hero: rest the lowest point on the ground plane so the model is exactly planted
  // (minY = 0). Map builds keep the buried skirt displaced below the origin.
  if (hi) {
    const geos = [bark, coco, frond].filter(Boolean);
    let minY = Infinity;
    for (const g of geos) {
      const pos = g.attributes.position;
      for (let i = 1; i < pos.array.length; i += 3) if (pos.array[i] < minY) minY = pos.array[i];
    }
    if (Number.isFinite(minY) && Math.abs(minY) > 1e-4) {
      for (const g of geos) g.translate(0, -minY, 0);
    }
  }
  return { bark, coco, frond };
}


// ---------------------------------------------------------------------------
// instancing
// ---------------------------------------------------------------------------

function buildCoconutPalms(ctx, preview) {
  // Island maps publish the walkable sand height; beach palms must sit on it or they read
  // as floating cut cylinders (critic P0 c05-trunks-close). Stage / outpost builds have no
  // ground sampler and keep the authored y.
  const ground = typeof ctx.groundHeight === 'function' ? ctx.groundHeight : null;
  const items = (island(ctx).coconutPalms || []).map((p) => ({
    x: p.x,
    z: p.z,
    y: (p.y ?? 0) + (ground ? ground(p.x, p.z) : 0),
    ry: p.ry ?? 0,
    s: p.s ?? 1,
  }));
  if (!items.length) return;
  const M = ctx.materials;
  const stage = preview || isPreview(ctx);
  const quality = ctx.quality || 'high';
  // low tiers keep one variant (draw calls), the higher tiers alternate two
  const variantCount = stage ? 1 : quality === 'lowest' || quality === 'low' ? 1 : 2;
  const lodHi = stage;

  for (let v = 0; v < variantCount; v++) {
    const variant = PALM_VARIANTS[v % PALM_VARIANTS.length];
    const geo = palmGeometry(lodHi, variant);
    const bucket = [];
    for (let i = v; i < items.length; i += variantCount) bucket.push(items[i]);
    if (!bucket.length) continue;
    const name = `coconut-palm-${v}`;
    const woodOpts = { seed: 47 + v * 17, castShadow: true };
    // the lowest tier drops the frond shadow map (matches the jungle-tree leaf policy)
    const frondOpts = { seed: 61 + v * 19, castShadow: quality !== 'lowest' };
    if (geo.bark) makeInstanced(ctx, geo.bark, M.coconutBark ?? M.barkTrop, bucket, `${name}-trunk`, 'wood', woodOpts);
    if (geo.coco) makeInstanced(ctx, geo.coco, M.coconutHusk, bucket, `${name}-nuts`, 'wood', woodOpts);
    if (geo.frond) makeInstanced(ctx, geo.frond, M.frondLush, bucket, `${name}-fronds`, 'fabric', frondOpts);
  }
}
