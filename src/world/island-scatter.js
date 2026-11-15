/**
 * SANDSTRIKE // ATOLL-09 procedural ground scatter.
 *
 * ART PASS 3 (scatter-forge): the island floor used to read as an empty stage — a
 * painted lawn with ~280 hand-placed grass tufts and a handful of ferns, while the
 * reference project covers every walkable square metre with instanced blades, leaf
 * litter, pebbles, twigs, mushrooms and beach wrack.
 *
 * This module sprinkles that detail procedurally at world build time, on top of the
 * authored `layout.island` flora:
 *
 *   - GRASS CLUMPS      crossed `lib.grassBlade` cards (one card = a whole tuft) +
 *                       a flat `cover` patch at the root, tinted per instance;
 *   - DRY SEDGE         straw `tuftDry` cards at the trail edges / dry sand apron;
 *   - UNDERSTORY        fern rosette cards + broadleaf weeds + 2 canopy sprigs, dense
 *                       under the tree crowns (same atlas cells as the hero models);
 *   - LEAF LITTER       low irregular drifts on the jungle floor and the beach wrack
 *                       line (opaque `leafLitter`, planar UVs, tinted per instance);
 *   - FALLEN LEAVES     flat `lib.canopy` dry cards lying in the litter;
 *   - PEBBLES           low-poly volcanic pebbles in moss-stone material;
 *   - TWIGS             broken branch rods on the bark batch;
 *   - MUSHROOMS         small thatch-material mushroom clusters.
 *
 * DESIGN RULES (see ISLAND_ASSETS.md §5 / PLAN.md §6)
 *   1. Every instance is planted on the walkable surface: `ctx.groundHeight(x, z)`
 *      (the shared shore profile) with its base sunk a few cm into the soil, so no
 *      card floats and nothing pokes through the water. Beach-only types additionally
 *      require dry sand (height above the sea level).
 *   2. Nothing is placed inside a collision box (huts / ruins / crates / tree trunks),
 *      within 3.5 m of the player spawn, on the trodden trails, or inside the authored
 *      flora feet — scatter must never fight the gameplay layout.
 *   3. Deterministic: one fixed-seed RNG stream + jittered-grid sampling (even coverage,
 *      no clumps of "random hot spots").
 *   4. Cheap: one InstancedMesh per material group (~9 draw calls), no shadow casting,
 *      ~300k triangles at `high`; every group is wrapped in a THREE.LOD whose far level
 *      keeps only every third instance (the overview cameras render the sparse level).
 *   5. Quality tiers scale both the instance counts and the cards per asset, so
 *      lowest/low stay well inside their budget.
 *
 * There is no per-frame CPU cost: the LOD switch is three.js' own LOD.update().
 */
import * as THREE from 'three';
import { makeRNG } from '../utils.js';
import {
  TAU,
  matrixFor,
  mergeGeometries,
  transformed,
} from '../models/core.js';
import { cylGeo, sphereGeo, rockGeo } from '../models/world/detail.js';
import { grassCellUV, leafCellUV, canopyCellUV } from '../models/world/island/leaf-atlas.js';

// ---------------------------------------------------------------------------
// tuning
// ---------------------------------------------------------------------------

/** Instance-count multiplier per quality tier. */
const COUNT_SCALE = { lowest: 0.3, low: 0.45, medium: 0.66, high: 1, ultra: 1.18 };
/** Cards-per-asset multiplier per quality tier (the topology is identical). */
const CARD_SCALE = { lowest: 0.5, low: 0.68, medium: 0.84, high: 1, ultra: 1.12 };

/** High-tier instance counts per scatter family (before the quality multiplier). */
const TARGET = {
  grass: 11200,
  dry: 1100,
  understory: 1450,
  litter: 1350,
  leafCards: 820,
  pebbles: 760,
  twigs: 620,
  mushrooms: 240,
  beachGrass: 560,
  beachWrack: 820,
  beachPebbles: 460,
  driftChips: 260,
  fallenFronds: 130,
};

const SCATTER_SEED = 731_117;

/** The ground plate is authored at y = 0 inside the grass rim; the shore profile drives the sand. */
const GROUND_PLATE_RADIUS = 44.2;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const mix = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// deterministic noise (independent from the terrain builder's stream)
// ---------------------------------------------------------------------------

function hash2(x, y) {
  let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise2(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return mix(mix(a, b, u), mix(c, d, u), v);
}

function fbm(x, y) {
  return noise2(x, y) * 0.52 + noise2(x * 2.07 + 13.7, y * 2.07 - 4.1) * 0.3 + noise2(x * 4.3 - 7.3, y * 4.3 + 9.1) * 0.18;
}

// ---------------------------------------------------------------------------
// geometry helpers (self-contained: the scatter is the only consumer)
// ---------------------------------------------------------------------------

function push(list, geo, matrix) {
  list.push(transformed(geo, matrix));
  geo.dispose();
}

function merge(list) {
  const merged = mergeGeometries(list);
  for (const g of list) g.dispose();
  return merged;
}

function paint(geo, fn) {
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

/**
 * One standing alpha card grown along +Y, base on y = 0, width along X, facing +Z.
 * `rows` segments give it a soft bow/lean; `cols` is kept at 1 (the painted atlas
 * already supplies the silhouette detail — 4 triangles per card).
 */
function cardGeo(w, h, rect, { rows = 2, bend = 0, lean = 0 } = {}) {
  const { u0, v0, u1, v1 } = rect;
  const pos = new Float32Array((rows + 1) * 2 * 3);
  const nor = new Float32Array((rows + 1) * 2 * 3);
  const uv = new Float32Array((rows + 1) * 2 * 2);
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    for (let j = 0; j < 2; j++) {
      const vi = i * 2 + j;
      const s = j; // 0 / 1 across
      pos[vi * 3] = (s - 0.5) * w;
      pos[vi * 3 + 1] = t * h;
      pos[vi * 3 + 2] = Math.sin(t * Math.PI) * bend + lean * t * t;
      nor[vi * 3] = 0;
      nor[vi * 3 + 1] = 0;
      nor[vi * 3 + 2] = 1;
      uv[vi * 2] = u0 + (u1 - u0) * s;
      uv[vi * 2 + 1] = v0 + (v1 - v0) * t;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const index = [];
  for (let i = 0; i < rows; i++) {
    const a = i * 2;
    index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** A flat, slightly domed card lying on the ground (2 triangles), atlas cell samplers. */
function flatCardGeo(w, d, rect, { dome = 0.02, uvTile = 0 } = {}) {
  const pos = new Float32Array(4 * 3);
  const nor = new Float32Array(4 * 3);
  const uv = new Float32Array(4 * 2);
  const hw = w * 0.5;
  const hd = d * 0.5;
  const pts = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  for (let i = 0; i < 4; i++) {
    const [x, z] = pts[i];
    pos[i * 3] = x;
    pos[i * 3 + 1] = dome * (1 - (x / hw) * (x / hw)) * (1 - (z / hd) * (z / hd));
    pos[i * 3 + 2] = z;
    nor[i * 3] = 0;
    nor[i * 3 + 1] = 1;
    nor[i * 3 + 2] = 0;
    if (uvTile > 0) {
      uv[i * 2] = x / uvTile;
      uv[i * 2 + 1] = z / uvTile;
    } else {
      uv[i * 2] = i === 0 || i === 3 ? rect.u0 : rect.u1;
      uv[i * 2 + 1] = i < 2 ? rect.v0 : rect.v1;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // NOTE: winding must be CCW seen from +Y (the opaque leaf-litter material is FrontSide).
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  return geo;
}

function rodGeo(list, ax, ay, az, bx, by, bz, r0, r1 = r0, radial = 3) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-3) return;
  const geo = cylGeo(r1, r0, len, { radial, open: true, tile: 0.8 });
  const dir = new THREE.Vector3(dx, dy, dz).multiplyScalar(1 / len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  push(list, geo, new THREE.Matrix4().compose(
    new THREE.Vector3(ax + dx * 0.5, ay + dy * 0.5, az + dz * 0.5), q, new THREE.Vector3(1, 1, 1),
  ));
}

// ---------------------------------------------------------------------------
// geometry variants — one merged geometry per material group
// ---------------------------------------------------------------------------

const GRASS_RECT = { tuft: grassCellUV('tuft'), tuftTall: grassCellUV('tuftTall'), tuftDry: grassCellUV('tuftDry'), cover: grassCellUV('cover') };
const FERN_RECT = leafCellUV('fern');
const BROAD_RECT = leafCellUV('broad');
const VINE_RECT = leafCellUV('vine');
const CANOPY_SPRIG = canopyCellUV('sprig');
const CANOPY_SPRAY = canopyCellUV('spray');
const CANOPY_DRY = canopyCellUV('dry');

/** Crossed ground-cover cards + a flat moss patch. high = 2 cards / 10 triangles. */
function grassClumpGeo(rng, cards) {
  const list = [];
  const n = Math.max(2, Math.round(cards));
  const cells = ['tuft', 'tuftTall', 'tuft'];
  for (let i = 0; i < n; i++) {
    const cell = cells[i % cells.length];
    const tall = cell === 'tuftTall';
    const w = (tall ? 0.36 : 0.5) + rng() * (tall ? 0.16 : 0.24);
    const h = (tall ? 0.66 : 0.4) + rng() * (tall ? 0.34 : 0.28);
    // two crossed planes + a jog: a clump that still reads from every yaw without
    // spending a third full card (the painted atlas carries the silhouette detail)
    const yaw = (i / n) * Math.PI + (i === 1 ? 0.35 : 0) + rng() * 0.7;
    const x = (rng() - 0.5) * 0.22;
    const z = (rng() - 0.5) * 0.22;
    push(list, cardGeo(w, h, GRASS_RECT[cell], { rows: 2, bend: 0.02 + rng() * 0.04, lean: (rng() - 0.5) * 0.06 }),
      matrixFor(x, -0.012, z, 0, yaw, 0));
  }
  // flat grass mat at the root: small, mostly hidden under the blades, so the clump
  // reads as rooted in the soil instead of a card sheet glued onto it
  push(list, flatCardGeo(0.34 + rng() * 0.12, 0.28 + rng() * 0.1, GRASS_RECT.tuft, { dome: 0.025 }),
    matrixFor((rng() - 0.5) * 0.1, -0.014, (rng() - 0.5) * 0.1, 0, rng() * TAU, 0));
  return merge(list);
}

/** Straw sedge: 2 dry cards + a low dry cover patch, high = 10 triangles. */
function dryClumpGeo(rng, cards) {
  const list = [];
  const n = Math.max(2, Math.round(cards));
  for (let i = 0; i < n; i++) {
    const cell = i === 0 ? 'tuftTall' : 'tuftDry';
    const w = 0.3 + rng() * 0.2;
    const h = (cell === 'tuftTall' ? 0.55 : 0.34) + rng() * 0.28;
    push(list, cardGeo(w, h, GRASS_RECT[cell], { rows: 2, bend: 0.02 + rng() * 0.02, lean: (rng() - 0.5) * 0.07 }),
      matrixFor((rng() - 0.5) * 0.16, -0.012, (rng() - 0.5) * 0.16, 0, (i / n) * Math.PI + rng(), 0));
  }
  // dense low mat at the root (the 'tuft' cell viewed from above reads as a grass clump,
  // where the dry cell's radial straw tip pattern looked like a starfish on the sand)
  push(list, flatCardGeo(0.4, 0.34, GRASS_RECT.tuft, { dome: 0.015 }),
    matrixFor(0, -0.006, 0, 0, rng() * TAU, 0));
  return merge(list);
}

/** Fern rosette + broadleaf weeds: high = 5 cards / 20 triangles. */
function understoryGeo(rng, cards) {
  const list = [];
  const fernN = Math.max(3, Math.round(cards * 0.8));
  for (let i = 0; i < fernN; i++) {
    const a = (i / fernN) * TAU + rng() * 0.5;
    const tilt = 0.42 + rng() * 0.66; // 0 = vertical, PI/2 = flat
    const len = 0.4 + rng() * 0.32;
    const wid = len * (1.15 + rng() * 0.35);
    const cell = rng() < 0.18 ? 'broad' : 'fern';
    const rect = cell === 'fern' ? FERN_RECT : BROAD_RECT;
    push(list, cardGeo(wid, len, rect, { rows: 2, bend: 0.02 + rng() * 0.04, lean: (rng() - 0.5) * 0.06 }),
      matrixFor(Math.cos(a) * 0.05, 0.02, Math.sin(a) * 0.05, tilt, -a + Math.PI * 0.5, (rng() - 0.5) * 0.25));
  }
  // weeds: taller broadleaf cards pushing out of the rosette
  const weedN = Math.max(1, Math.round(cards * 0.2));
  for (let i = 0; i < weedN; i++) {
    const a = rng() * TAU;
    const h = 0.3 + rng() * 0.24;
    push(list, cardGeo(0.24 + rng() * 0.12, h, rng() < 0.5 ? BROAD_RECT : VINE_RECT, { rows: 2, bend: -0.02, lean: (rng() - 0.5) * 0.1 }),
      matrixFor(Math.cos(a) * 0.12, 0.0, Math.sin(a) * 0.12, (rng() - 0.5) * 0.5, rng() * TAU, 0));
  }
  return merge(list);
}

/** Two canopy sprigs above the rosette (depth between the fern cards). */
function understoryCanopyGeo(rng) {
  const list = [];
  for (let i = 0; i < 2; i++) {
    const a = rng() * TAU;
    const w = 0.22 + rng() * 0.12;
    const h = 0.2 + rng() * 0.1;
    push(list, cardGeo(w, h, i === 0 ? CANOPY_SPRIG : CANOPY_SPRAY, { rows: 2, bend: 0.02, lean: 0.02 }),
      matrixFor(Math.cos(a) * 0.1, 0.16 + rng() * 0.12, Math.sin(a) * 0.1, (rng() - 0.5) * 1.5, rng() * TAU, 0));
  }
  return merge(list);
}

/** Soft-edged leaf-litter drift: four overlapping flat `dry` canopy cards (8 triangles).
 *  Alpha-cut leaf clusters instead of an opaque polygon, so the drift has no hard dark
 *  silhouette on the floor (the previous opaque fan read as a black hole / plate). */
function litterDriftGeo(rng) {
  const list = [];
  for (let i = 0; i < 4; i++) {
    const w = 0.24 + rng() * 0.18;
    const d = w * (0.55 + rng() * 0.3);
    push(list, flatCardGeo(w, d, CANOPY_DRY, { dome: 0.018 }),
      matrixFor((rng() - 0.5) * 0.3, 0.008 + i * 0.003, (rng() - 0.5) * 0.3,
        (rng() - 0.5) * 0.12, rng() * TAU, (rng() - 0.5) * 0.12));
  }
  return merge(list);
}

/** Fallen leaf clusters: three flat `dry` canopy cards lying in the litter (6 triangles). */
function leafCardsGeo(rng) {
  const list = [];
  for (let i = 0; i < 3; i++) {
    const w = 0.13 + rng() * 0.11;
    const h = w * (0.8 + rng() * 0.3);
    push(list, flatCardGeo(w, h, rng() < 0.5 ? CANOPY_DRY : CANOPY_SPRAY, { dome: 0.012 }),
      matrixFor((rng() - 0.5) * 0.24, 0.012 + i * 0.004, (rng() - 0.5) * 0.24, 0, rng() * TAU, 0));
  }
  return merge(list);
}

/** One low-poly volcanic pebble (20 triangles; the instance scale does the rest). */
function pebbleGeo(rng) {
  const list = [];
  const r = 0.075 + rng() * 0.06;
  const geo = rockGeo(r, { detail: 0, seed: 31, flatten: 0.42, tile: 0.55 });
  push(list, geo, matrixFor(0, r * 0.2, 0, 0, rng() * TAU, 0));
  return paint(
    merge(list),
    (x, y, z) => {
      const up = clamp(y / 0.14, 0, 1);
      const shade = 0.68 + up * 0.28 + (hash2(Math.round(x * 111), Math.round(z * 111)) - 0.5) * 0.1;
      return [shade * 0.95, shade * 0.99, shade * 0.9];
    },
  );
}

/** Sun-bleached coral rubble for the beach (same rock shape, pale vertex paint). */
function beachPebbleGeo(rng) {
  const list = [];
  const r = 0.06 + rng() * 0.06;
  const geo = rockGeo(r, { detail: 0, seed: 37, flatten: 0.4, tile: 0.5 });
  push(list, geo, matrixFor(0, r * 0.16, 0, 0, rng() * TAU, 0));
  return paint(
    merge(list),
    (x, y, z) => {
      const up = clamp(y / 0.12, 0, 1);
      const grain = (hash2(Math.round(x * 143), Math.round(z * 143)) - 0.5) * 0.12;
      const shade = 0.72 + up * 0.22 + grain;
      return [shade * 1.0, shade * 0.98, shade * 0.92];
    },
  );
}

/** Bleached driftwood chip: two little rods (12 triangles) on the driftWood batch. */
function driftChipGeo(rng) {
  const list = [];
  // a single bleached stick, laid off-axis: two crossed rods read as an "X" glyph
  const a = rng() * TAU;
  const l = 0.18 + rng() * 0.3;
  const x = (rng() - 0.5) * 0.12;
  const z = (rng() - 0.5) * 0.12;
  rodGeo(list,
    x - Math.cos(a) * l * 0.5, 0.012 + rng() * 0.015, z - Math.sin(a) * l * 0.5,
    x + Math.cos(a) * l * 0.5, 0.02 + rng() * 0.02, z + Math.sin(a) * l * 0.5,
    0.014 + rng() * 0.01, 0.006 + rng() * 0.004, 3);
  return paint(merge(list), (x, y) => {
    const shade = 0.82 + clamp(y / 0.05, 0, 1) * 0.16;
    return [shade * 1.02, shade, shade * 0.92];
  });
}

/** Buttress-root flare: four tapered roots radiating out of a trunk base (24 triangles). */
function rootFlareGeo(rng) {
  const list = [];
  const n = 4;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rng() * 0.5;
    const len = 0.32 + rng() * 0.34;
    const r0 = 0.05 + rng() * 0.03;
    rodGeo(list,
      Math.cos(a) * 0.05, 0.1 + rng() * 0.05, Math.sin(a) * 0.05,
      Math.cos(a) * len, 0.008, Math.sin(a) * len,
      r0, 0.008, 3);
  }
  return paint(merge(list), (x, y) => {
    const up = clamp(y / 0.14, 0, 1);
    const shade = 0.6 + up * 0.26;
    return [shade * 0.98, shade * 0.94, shade * 0.82];
  });
}

/** Fallen palm frond lying on the sand (three flat dry canopy cards, 6 triangles). */
function fallenFrondGeo(rng) {
  const list = [];
  for (let i = 0; i < 3; i++) {
    const w = 0.58 + rng() * 0.4;
    const d = 0.42 + rng() * 0.24;
    push(list, flatCardGeo(w, d, CANOPY_DRY, { dome: 0.03 }),
      matrixFor((rng() - 0.5) * 0.5, 0.006 + i * 0.004, (rng() - 0.5) * 0.5,
        (rng() - 0.5) * 0.3, rng() * TAU, 0));
  }
  return merge(list);
}

/** Dry straw / seaweed mat for the tide line: three flat grass cards (6 triangles). */
function wrackGeo(rng) {
  const list = [];
  for (let i = 0; i < 3; i++) {
    const cell = i === 1 ? 'tuft' : 'tuftDry';
    const w = 0.34 + rng() * 0.22;
    const d = 0.2 + rng() * 0.14;
    push(list, flatCardGeo(w, d, GRASS_RECT[cell], { dome: 0.018 }),
      matrixFor((rng() - 0.5) * 0.26, 0.004 + i * 0.003, (rng() - 0.5) * 0.26,
        (rng() - 0.5) * 0.35, rng() * TAU, 0));
  }
  return merge(list);
}

/** Broken twig: one main stick + a short branch stub at its end (12 triangles).
 *  Deliberately never two crossed rods: a crossed pair read as an "X"/black cross
 *  glyph on the grass in the round-3 critic pass. */
function twigGeo(rng) {
  const list = [];
  const a = rng() * TAU;
  const l = 0.24 + rng() * 0.34;
  const x = (rng() - 0.5) * 0.1;
  const z = (rng() - 0.5) * 0.1;
  rodGeo(list,
    x - Math.cos(a) * l * 0.5, 0.012 + rng() * 0.02, z - Math.sin(a) * l * 0.5,
    x + Math.cos(a) * l * 0.5, 0.01 + rng() * 0.025, z + Math.sin(a) * l * 0.5,
    0.014 + rng() * 0.012, 0.005 + rng() * 0.004, 3);
  const ba = a + 0.45 + rng() * 0.5;
  rodGeo(list,
    x + Math.cos(a) * l * 0.45, 0.014 + rng() * 0.01, z + Math.sin(a) * l * 0.45,
    x + Math.cos(ba) * l * 0.2, 0.012, z + Math.sin(ba) * l * 0.2,
    0.009, 0.004, 3);
  return paint(merge(list), (x, y) => {
    const shade = 0.82 + clamp(y / 0.05, 0, 1) * 0.2;
    return [shade * 1.04, shade, shade * 0.84];
  });
}

/** Two mushroom caps + stems (28 triangles). */
function mushroomGeo(rng) {
  const list = [];
  for (let i = 0; i < 2; i++) {
    const x = (rng() - 0.5) * 0.22;
    const z = (rng() - 0.5) * 0.22;
    const capR = 0.026 + rng() * 0.022;
    const stemH = 0.036 + rng() * 0.032;
    push(list, cylGeo(capR * 0.26, capR * 0.34, stemH, { radial: 3, open: true, tile: 0.4 }),
      matrixFor(x, stemH * 0.5, z, 0, 0, 0));
    const cap = sphereGeo(capR, { segW: 4, segH: 2, tile: 0.3 });
    cap.scale(1, 0.5, 1);
    push(list, cap, matrixFor(x, stemH, z, 0, rng() * TAU, 0));
  }
  return merge(list);
}

// ---------------------------------------------------------------------------
// placement machinery
// ---------------------------------------------------------------------------

/** Grid-bucket lookup of everything scatter must not spawn inside. */
function buildOccupancy(ctx) {
  const res = 0.5;
  const half = 72;
  const n = Math.ceil((half * 2) / res);
  const ox = -half;
  const oz = -half;
  const hard = new Uint8Array(n * n);
  const trail = new Uint8Array(n * n);
  const index = (x, z) => {
    const gx = clamp(Math.floor((x - ox) / res), 0, n - 1);
    const gz = clamp(Math.floor((z - oz) / res), 0, n - 1);
    return gz * n + gx;
  };
  const mark = (x, z, radius, grid) => {
    const gx0 = Math.max(0, Math.floor((x - radius - ox) / res));
    const gx1 = Math.min(n - 1, Math.ceil((x + radius - ox) / res));
    const gz0 = Math.max(0, Math.floor((z - radius - oz) / res));
    const gz1 = Math.min(n - 1, Math.ceil((z + radius - oz) / res));
    for (let gz = gz0; gz <= gz1; gz++) {
      const wz = oz + (gz + 0.5) * res;
      const dz = wz - z;
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = ox + (gx + 0.5) * res;
        const dx = wx - x;
        if (dx * dx + dz * dz > radius * radius) continue;
        grid[gz * n + gx] = 1;
      }
    }
  };
  const markBox = (b, inflate) => {
    const minX = b.minX - inflate;
    const maxX = b.maxX + inflate;
    const minZ = b.minZ - inflate;
    const maxZ = b.maxZ + inflate;
    const gx0 = Math.max(0, Math.floor((minX - ox) / res));
    const gx1 = Math.min(n - 1, Math.ceil((maxX - ox) / res));
    const gz0 = Math.max(0, Math.floor((minZ - oz) / res));
    const gz1 = Math.min(n - 1, Math.ceil((maxZ - oz) / res));
    for (let gz = gz0; gz <= gz1; gz++) {
      for (let gx = gx0; gx <= gx1; gx++) hard[gz * n + gx] = 1;
    }
  };

  // 1) collision volumes: buildings / ruins / crates / trunks. Elevated walkways and
  //    jetties are skipped (their underside keeps its ground cover).
  const boxes = Array.isArray(ctx.data?.collisionBoxes) ? ctx.data.collisionBoxes : [];
  for (const b of boxes) {
    if (!b || !(b.maxY - b.minY > 0.2) || b.minY > 0.35) continue;
    markBox(b, 0.3);
  }
  // 2) authored flora feet: keep the hero plants clear so the small cover does not grow
  //    through them, but leave a soft ring around every clump.
  const island = ctx.data?.layout?.island ?? {};
  const foot = (list, radius, factor = 1) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) continue;
      mark(item.x, item.z, radius * (item.s ?? 1) * factor, hard);
    }
  };
  foot(island.fernClumps, 0.55);
  foot(island.bushes, 0.5);
  foot(island.bananaPlants, 0.7);
  foot(island.bambooClumps, 0.8);
  foot(island.fallenLogs, 1.0);
  foot(island.grassTufts, 0.32);
  foot(island.shoreRocks, 1.1);
  foot(island.driftwood, 1.1);
  foot(island.crates, 0.4);
  foot(island.barrels, 0.3);

  // 3) trodden trails: hard no-grow on the path itself, thinned shoulder band.
  const landmarks = Array.isArray(ctx.data?.landmarks) ? ctx.data.landmarks : [];
  const byName = new Map(landmarks.map((l) => [String(l.name ?? '').toUpperCase(), l]));
  const spawn = ctx.data?.playerSpawn;
  const chains = [['CAMP', 'VILLAGE', 'HEART'], ['VILLAGE', 'JETTY'], ['HEART', 'TEMPLE'], ['HEART', 'WRECK'], ['VILLAGE', 'NORTH BEACH'], ['CAMP', 'WEST SHORE']];
  const trails = [];
  for (const names of chains) {
    const pts = [];
    if (spawn) pts.push([spawn.x, spawn.z]);
    for (const name of names) {
      const l = byName.get(name);
      if (l && Number.isFinite(l.x) && Number.isFinite(l.z)) pts.push([l.x, l.z]);
    }
    if (pts.length >= 2) trails.push(pts);
  }
  for (const pts of trails) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.ceil(len / 0.4));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const x = mix(ax, bx, t);
        const z = mix(az, bz, t);
        mark(x, z, 0.95, hard); // walkable centre line
        mark(x, z, 2.6, trail); // trampled shoulder -> thinner scatter
      }
    }
  }
  // 4) spawn apron: keep the beach landing pad clean.
  if (spawn) mark(spawn.x, spawn.z, 3.6, hard);

  // 5) shade field: the tree crowns (same sources as the terrain litter bake).
  const shadeRes = 1;
  const shadeN = Math.ceil((half * 2) / shadeRes);
  const shade = new Float32Array(shadeN * shadeN);
  const spots = [];
  const addSpots = (list, radius, weight) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) continue;
      spots.push({ x: item.x, z: item.z, r: radius * (item.s ?? 1), w: weight });
    }
  };
  addSpots(island.jungleTrees, 5.4, 0.62);
  addSpots(island.coconutPalms, 3.4, 0.4);
  addSpots(island.bushes, 1.7, 0.3);
  addSpots(island.bambooClumps, 2.0, 0.22);
  addSpots(island.fallenLogs, 1.6, 0.2);
  // trunk feet of the big trees, used to weld a buttress-root flare to each one
  const treeSpots = [];
  const addTreeSpots = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) continue;
      treeSpots.push({ x: item.x, z: item.z, ry: item.ry ?? 0, s: item.s ?? 1 });
    }
  };
  addTreeSpots(island.jungleTrees);
  addTreeSpots(island.coconutPalms);
  for (const s of spots) {
    const gx0 = Math.max(0, Math.floor((s.x - s.r + half) / shadeRes));
    const gx1 = Math.min(shadeN - 1, Math.ceil((s.x + s.r + half) / shadeRes));
    const gz0 = Math.max(0, Math.floor((s.z - s.r + half) / shadeRes));
    const gz1 = Math.min(shadeN - 1, Math.ceil((s.z + s.r + half) / shadeRes));
    for (let gz = gz0; gz <= gz1; gz++) {
      const wz = -half + (gz + 0.5) * shadeRes;
      const dz = wz - s.z;
      for (let gx = gx0; gx <= gx1; gx++) {
        const wx = -half + (gx + 0.5) * shadeRes;
        const dx = wx - s.x;
        const d2 = dx * dx + dz * dz;
        if (d2 > s.r * s.r) continue;
        const k = 1 - Math.sqrt(d2) / s.r;
        const idx = gz * shadeN + gx;
        shade[idx] = Math.min(1, shade[idx] + k * s.w);
      }
    }
  }

  return {
    treeSpots,
    blocked(x, z) {
      return hard[index(x, z)] !== 0;
    },
    onTrail(x, z) {
      return trail[index(x, z)] !== 0;
    },
    shade(x, z) {
      const gx = clamp(Math.floor((x + half) / shadeRes), 0, shadeN - 1);
      const gz = clamp(Math.floor((z + half) / shadeRes), 0, shadeN - 1);
      return shade[gz * shadeN + gx];
    },
  };
}

/**
 * Blue-ish noise: one or two candidates per cell at fully random positions inside it,
 * then accept them with a global weight scale so the total matches `target`. Two draws
 * per cell break up the visible lattice/rows that a single jittered-grid point produces
 * once 10k+ cards are on screen (art-critic round 2, "scatter sits in rows").
 */
function candidatePass(occ, rng, { step, target, weightOf, allow }) {
  if (target <= 0) return [];
  const half = 68;
  const cells = [];
  let weightSum = 0;
  const start = -half - step * 0.5;
  for (let z = start; z < half; z += step) {
    for (let x = start; x < half; x += step) {
      const draws = rng() < 0.45 ? 2 : 1;
      for (let d = 0; d < draws; d++) {
        const px = x + rng() * step;
        const pz = z + rng() * step;
        if (!allow(px, pz)) continue;
        if (occ.blocked(px, pz)) continue;
        const w = weightOf(px, pz);
        if (w <= 0.001) continue;
        cells.push(px, pz, w);
        weightSum += w;
      }
    }
  }
  if (!cells.length || weightSum <= 0) return [];
  const scale = Math.min(1, target / weightSum);
  const out = [];
  for (let i = 0; i < cells.length; i += 3) {
    if (rng() >= cells[i + 2] * scale) continue;
    out.push([cells[i], cells[i + 1]]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// instance helpers
// ---------------------------------------------------------------------------

/** Build one InstancedMesh (no shadow casting, no collision) from a placement list. */
function instancedMesh(geo, material, items, name, { far = false, farScale = 1 } = {}) {
  if (!items.length || !geo) return null;
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  mesh.name = name;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const tint = new THREE.Color();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    pos.set(it.x, it.y, it.z);
    e.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0, 'YXZ');
    q.setFromEuler(e);
    const s = (it.s ?? 1) * (far ? farScale : 1);
    scl.set(s * (it.sx ?? 1), s * (it.sy ?? 1), s * (it.sz ?? 1));
    m.compose(pos, q, scl);
    mesh.setMatrixAt(i, m);
    const shade = it.tint ?? (0.8 + (hash2(i * 17 + 3, i * 29 + 7) - 0.5) * 0.3);
    tint.setRGB(
      shade * (it.warm ?? 1),
      shade * (it.green ?? 1),
      shade * (it.cool ?? 1),
    );
    mesh.setColorAt(i, tint);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.userData.collide = false;
  return mesh;
}

/** Random (hash-based) thinned copy: keeps spatial coverage but never a lattice stripe.
 *  A plain stride kept every n-th grid cell, which read as regular rows in the far LOD. */
function thin(items, stride) {
  if (stride <= 1) return items.slice();
  const out = [];
  for (let i = 0; i < items.length; i++) {
    if (hash2(i * 7 + 11, i * 13 + 5) > 1 / stride) continue;
    out.push(items[i]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// main builder
// ---------------------------------------------------------------------------

/**
 * Sprinkle the ground-cover scatter over the island terrain.
 * Called once from `createWorld()` after the authored island props are built.
 *
 * @param {object} ctx live world build context (`src/world/index.js`)
 */
export function buildIslandScatter(ctx) {
  if (!ctx || ctx.disposed) return;
  const groundHeight = ctx.groundHeight;
  const profile = ctx.shoreProfile;
  if (typeof groundHeight !== 'function' || !profile) return;
  if (!ctx.data || ctx.data.style !== 'island') return;

  const quality = ctx.quality || 'high';
  const countScale = COUNT_SCALE[quality] ?? 1;
  const cardScale = CARD_SCALE[quality] ?? 1;
  const target = (key) => Math.round((TARGET[key] ?? 0) * countScale);
  const fullDetail = quality === 'medium' || quality === 'high' || quality === 'ultra';

  const rng = makeRNG(SCATTER_SEED);
  const occ = buildOccupancy(ctx);
  const level = profile.level;

  // Surface height used by the scatter: the grass plate is authored flat at y = 0,
  // the beach/lagoon rings follow the shore profile.
  const surfaceY = (x, z) => {
    const gh = groundHeight(x, z);
    if (Math.hypot(x, z) < GROUND_PLATE_RADIUS) return Math.max(0, gh);
    return gh;
  };

  // Irregular grass rim (same idea as the terrain builder's lobes): the grass zone ends
  // where the sand apron begins, with a wobbly natural border.
  const SLOPE = 'slope';
  const BEACH = 'beach';
  const isGrassXZ = (x, z) => {
    const r = Math.hypot(x, z);
    const angle = Math.atan2(x, z);
    const limit = 42.2 + (fbm(Math.cos(angle) * 1.55 + 2.7, Math.sin(angle) * 1.55 - 3.4) - 0.5) * 4.6;
    if (r >= limit) return false;
    // the grass plate is authored flat (y = 0) and the profile agrees to within ~1 cm;
    // reject only if the sampled surface is somehow below the beach break
    return groundHeight(x, z) > -0.12;
  };

  const classify = (x, z) => {
    const r = Math.hypot(x, z);
    const angle = Math.atan2(x, z);
    if (isGrassXZ(x, z)) return 'grass';
    const waterline = profile.waterlineAt(angle);
    if (r > waterline - 1.1) return 'water';
    // dry beach only: the damp/wet band and everything below stays clear of plants
    const above = groundHeight(x, z) - level;
    if (above < 0.045) return 'water';
    return r < waterline - 2.2 ? BEACH : SLOPE;
  };

  const pick = (min, max) => min + rng() * (max - min);
  const tintOf = (warm, green, cool, spread = 0.34) => ({
    tint: 1 - spread * 0.5 + rng() * spread,
    warm, green, cool,
  });

  // ---------------------------------------------------------------- grass clumps
  const grassDensity = (x, z) => {
    const shade = occ.shade(x, z);
    const trail = occ.onTrail(x, z) ? 0.28 : 1;
    // two noise octaves: broad meadow patches + tight thickets/bare gaps, so the clumps
    // clump instead of carpeting the floor at a constant rate
    const patch = 0.3 + fbm(x * 0.115 + 4.1, z * 0.115 - 7.2) * 1.15;
    const thicket = 0.45 + clamp((fbm(x * 0.46 - 12.8, z * 0.46 + 6.6) - 0.42) * 3.4, 0, 1) * 1.5;
    return patch * thicket * (1 - shade * 0.38) * trail;
  };
  const grass = candidatePass(occ, rng, {
    step: 0.48,
    target: target('grass'),
    weightOf: grassDensity,
    allow: (x, z) => isGrassXZ(x, z),
  }).map(([x, z]) => {
    const y = surfaceY(x, z);
    const shade = occ.shade(x, z);
    return {
      x, z, y: y - (0.04 + rng() * 0.025), ry: rng() * TAU,
      rx: (rng() - 0.5) * 0.12, rz: (rng() - 0.5) * 0.12,
      s: pick(0.7, 1.7), sy: pick(0.7, 1.32),
      tint: 0.96 - shade * 0.18 + rng() * 0.24,
      green: 1.02 + rng() * 0.06, warm: 0.99 + rng() * 0.08,
    };
  });

  // ---------------------------------------------------------------- dry sedge
  const dry = candidatePass(occ, rng, {
    step: 1.35,
    target: target('dry'),
    weightOf: (x, z) => {
      const r = Math.hypot(x, z);
      const rim = clamp((r - 30) / 14, 0, 1);
      const patch = 0.3 + fbm(x * 0.16 - 8.2, z * 0.16 + 2.4) * 0.9;
      return (0.28 + rim * 0.9) * patch * (occ.onTrail(x, z) ? 1.25 : 1);
    },
    allow: (x, z) => {
      const cls = classify(x, z);
      if (cls === 'grass') return Math.hypot(x, z) > 30;
      return cls === SLOPE;
    },
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) - (0.03 + rng() * 0.02), ry: rng() * TAU,
    rx: (rng() - 0.5) * 0.14, rz: (rng() - 0.5) * 0.14,
    s: pick(0.78, 1.35), sy: pick(0.85, 1.22),
    tint: 1.04 + rng() * 0.3, warm: 1.1, green: 0.99, cool: 0.9,
  }));

  // ------------------------------------------------------- beach grass / sedge
  const beachGrass = candidatePass(occ, rng, {
    step: 1.15,
    target: target('beachGrass'),
    weightOf: (x, z) => {
      const r = Math.hypot(x, z);
      const angle = Math.atan2(x, z);
      const dune = profile.waterlineAt(angle);
      // dune grass grows in a band just past the jungle rim, thinning fast seaward;
      // a low-frequency mask keeps it in patches instead of an evenly spaced row
      const band = clamp(1 - Math.abs(r - 46.6) / 4.0, 0, 1);
      const patch = clamp((fbm(x * 0.17 + 21.4, z * 0.17 - 8.3) - 0.36) * 2.6, 0, 1);
      return (0.05 + band * (0.5 + patch * 2.1)) * (r > dune - 2.4 ? 0.3 : 1);
    },
    allow: (x, z) => {
      const cls = classify(x, z);
      return cls === SLOPE || cls === BEACH;
    },
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) - 0.035, ry: rng() * TAU,
    rx: (rng() - 0.5) * 0.18, rz: (rng() - 0.5) * 0.18,
    s: pick(0.55, 1.35), sy: pick(0.7, 1.2),
    tint: 1.06 + rng() * 0.3, warm: 1.14, green: 0.98, cool: 0.84,
  }));
  for (const item of beachGrass) dry.push(item);

  // ---------------------------------------------------------------- understory ferns
  const understory = candidatePass(occ, rng, {
    step: 0.8,
    target: target('understory'),
    weightOf: (x, z) => {
      const shade = occ.shade(x, z);
      const patch = 0.3 + fbm(x * 0.17 + 11.3, z * 0.17 - 6.1) * 0.8;
      const trail = occ.onTrail(x, z) ? 0.15 : 1;
      return (0.24 + shade * 2.1) * patch * trail;
    },
    allow: (x, z) => isGrassXZ(x, z),
  }).map(([x, z]) => {
    const y = surfaceY(x, z);
    const shade = occ.shade(x, z);
    return {
      x, z, y: y - 0.03, ry: rng() * TAU,
      rx: (rng() - 0.5) * 0.08, rz: (rng() - 0.5) * 0.08,
      s: pick(0.7, 1.35), sy: pick(0.85, 1.15),
      tint: 0.92 - shade * 0.22 + rng() * 0.2,
      green: 1.02, warm: 0.98, cool: 0.96,
    };
  });

  // ---------------------------------------------------------------- leaf litter
  // Jungle floor only: on the bright beach an opaque dark patch reads as a hard black
  // shard (sky-forge P1-10), so the beach drift line uses the pale straw wrack instead.
  const litter = candidatePass(occ, rng, {
    step: 0.75,
    target: target('litter'),
    weightOf: (x, z) => {
      const shade = occ.shade(x, z);
      const patch = 0.16 + fbm(x * 0.13 - 4.4, z * 0.13 + 8.8) * 0.9;
      // leaf drifts collect along the trodden shoulders — cheap story detail
      const shoulder = occ.onTrail(x, z) ? 1.7 : 1;
      return (0.34 + shade * 2.2) * patch * shoulder;
    },
    allow: (x, z) => classify(x, z) === 'grass',
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) + 0.004 + rng() * 0.008, ry: rng() * TAU,
    s: pick(0.7, 1.5), sy: pick(0.85, 1.2),
    // warm brown litter, never near-black: the canopy atlas is fairly dark already
    tint: 1.42 + rng() * 0.4, warm: 1.3, green: 0.94, cool: 0.72,
  }));

  // ------------------------------------------------------------- fallen leaf cards
  const leafCards = fullDetail
    ? candidatePass(occ, rng, {
      step: 1.15,
      target: target('leafCards'),
      weightOf: (x, z) => 0.24 + occ.shade(x, z) * 1.8 + fbm(x * 0.19 + 1.1, z * 0.19 - 9.4) * 0.5,
      allow: (x, z) => classify(x, z) === 'grass',
    }).map(([x, z]) => ({
      x, z, y: surfaceY(x, z) + 0.008, ry: rng() * TAU,
      s: pick(0.7, 1.35), sy: pick(0.8, 1.2),
      tint: 1.45 + rng() * 0.36, warm: 1.28, green: 0.94, cool: 0.72,
    }))
    : [];

  // ---------------------------------------------------------------- pebbles
  // Forest pebbles keep the dark moss-stone material; the beach rubble gets its own
  // pale coral-sand batch (a dark volcanic shard on white sand is what read as a
  // "black sticker" in the critic pass).
  const pebbles = candidatePass(occ, rng, {
    step: 1.6,
    target: target('pebbles'),
    weightOf: (x, z) => 0.22 + occ.shade(x, z) * 0.4 + fbm(x * 0.2 - 3.1, z * 0.2 + 7.7) * 0.7,
    allow: (x, z) => classify(x, z) === 'grass',
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) - 0.01, ry: rng() * TAU,
    rx: (rng() - 0.5) * 0.2, rz: (rng() - 0.5) * 0.2,
    s: pick(0.55, 1.35), sy: pick(0.7, 1.1),
    tint: 0.72 + rng() * 0.34, warm: 0.96, green: 1.0, cool: 0.88,
  }));

  const beachPebbles = candidatePass(occ, rng, {
    step: 1.35,
    target: target('beachPebbles'),
    weightOf: (x, z) => {
      const r = Math.hypot(x, z);
      const angle = Math.atan2(x, z);
      const shore = profile.waterlineAt(angle);
      // gravel drifts (low-frequency patches), heaviest on the damp band near the water
      const cluster = clamp((fbm(x * 0.21 + 12.7, z * 0.21 - 5.4) - 0.38) * 2.6, 0, 1);
      const band = clamp(1 - Math.abs(r - (shore - 2.2)) / 4.5, 0, 1);
      return (0.05 + cluster * band * 1.6);
    },
    allow: (x, z) => {
      const cls = classify(x, z);
      return cls === BEACH || cls === SLOPE;
    },
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) - 0.008, ry: rng() * TAU,
    rx: (rng() - 0.5) * 0.18, rz: (rng() - 0.5) * 0.18,
    s: pick(0.4, 1.1), sy: pick(0.6, 1.0),
    tint: 1.06 + rng() * 0.24, warm: 1.05, green: 1.0, cool: 0.98,
  }));

  // ---------------------------------------------------------------- twigs
  const twigs = candidatePass(occ, rng, {
    step: 1.45,
    target: target('twigs'),
    weightOf: (x, z) => 0.18 + occ.shade(x, z) * 1.8 + fbm(x * 0.22 + 6.6, z * 0.22 - 1.2) * 0.55,
    allow: (x, z) => classify(x, z) === 'grass',
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) + 0.002, ry: rng() * TAU,
    rx: (rng() - 0.5) * 0.24, rz: (rng() - 0.5) * 0.24,
    s: pick(0.7, 1.3), sy: pick(0.8, 1.2),
    tint: 0.98 + rng() * 0.3, warm: 1.12, green: 1.0, cool: 0.82,
  }));

  // ---------------------------------------------------------------- mushrooms
  const mushrooms = fullDetail
    ? candidatePass(occ, rng, {
      step: 2.4,
      target: target('mushrooms'),
      weightOf: (x, z) => 0.08 + occ.shade(x, z) * 1.5 + fbm(x * 0.28 + 2.2, z * 0.28 + 5.5) * 0.6,
      allow: (x, z) => classify(x, z) === 'grass',
    }).map(([x, z]) => ({
      x, z, y: surfaceY(x, z) + 0.004, ry: rng() * TAU,
      s: pick(0.62, 1.1), sy: pick(0.85, 1.15),
      tint: 0.78 + rng() * 0.34, warm: 1.0, green: 0.98, cool: 0.9,
    }))
    : [];

  // ---------------------------------------------------------------- beach wrack
  // Pale dry straw mats + bleached driftwood chips at the tide line. Both keep a soft
  // alpha silhouette (grass-blade atlas / thin rods), never an opaque dark polygon on
  // the white sand; they also gather into patches (drift lines) by a low-frequency mask.
  const wrack = candidatePass(occ, rng, {
    step: 0.75,
    target: target('beachWrack'),
    weightOf: (x, z) => {
      const r = Math.hypot(x, z);
      const angle = Math.atan2(x, z);
      const shore = clamp(1 - Math.abs(r - (profile.waterlineAt(angle) - 1.0)) / 2.6, 0, 1);
      const drift = clamp((fbm(x * 0.18 + 9.1, z * 0.18 - 3.3) - 0.4) * 2.8, 0, 1);
      return (0.03 + shore * (0.5 + drift * 1.8));
    },
    allow: (x, z) => {
      const cls = classify(x, z);
      return cls === SLOPE || cls === BEACH;
    },
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) + 0.004, ry: rng() * TAU,
    s: pick(0.8, 1.9), sy: pick(0.85, 1.2),
    // dry palm fronds / seaweed at the tide line: sun-bleached, never black
    tint: 1.12 + rng() * 0.24, warm: 1.12, green: 0.97, cool: 0.86,
  }));

  // driftwood chips: bleached little sticks half-buried in the sand near the wrack
  const driftChips = candidatePass(occ, rng, {
    step: 1.9,
    target: target('driftChips'),
    weightOf: (x, z) => {
      const r = Math.hypot(x, z);
      const angle = Math.atan2(x, z);
      const shore = clamp(1 - Math.abs(r - (profile.waterlineAt(angle) - 2.6)) / 4.0, 0, 1);
      const drift = clamp((fbm(x * 0.23 - 2.7, z * 0.23 + 6.2) - 0.44) * 3.0, 0, 1);
      return 0.04 + shore * (0.3 + drift * 1.5);
    },
    allow: (x, z) => {
      const cls = classify(x, z);
      return cls === BEACH || cls === SLOPE;
    },
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) - 0.004, ry: rng() * TAU,
    rx: (rng() - 0.5) * 0.3, rz: (rng() - 0.5) * 0.3,
    s: pick(0.8, 1.6), sy: pick(0.8, 1.1),
    tint: 1.1 + rng() * 0.14, warm: 1.05, green: 1.0, cool: 0.95,
  }));

  // fallen palm fronds lying on the dry sand, mostly near the wrack line
  const fronds = candidatePass(occ, rng, {
    step: 2.6,
    target: target('fallenFronds'),
    weightOf: (x, z) => {
      const r = Math.hypot(x, z);
      const angle = Math.atan2(x, z);
      const band = clamp(1 - Math.abs(r - (profile.waterlineAt(angle) - 3.4)) / 5.0, 0, 1);
      const drift = clamp((fbm(x * 0.19 + 4.4, z * 0.19 + 11.2) - 0.42) * 2.8, 0, 1);
      return 0.03 + band * (0.25 + drift * 1.3);
    },
    allow: (x, z) => {
      const cls = classify(x, z);
      return cls === BEACH || cls === SLOPE;
    },
  }).map(([x, z]) => ({
    x, z, y: surfaceY(x, z) + 0.006, ry: rng() * TAU,
    rx: (rng() - 0.5) * 0.22, rz: (rng() - 0.5) * 0.22,
    s: pick(0.7, 1.5), sy: pick(0.85, 1.15),
    tint: 1.12 + rng() * 0.26, warm: 1.16, green: 0.95, cool: 0.84,
  }));

  // buttress roots welding the big trunks to the floor (hidden inside the trunk base)
  const rootFlares = [];
  for (const spot of occ.treeSpots) {
    const n = fullDetail ? (rng() < 0.45 ? 2 : 1) : 1;
    for (let i = 0; i < n; i++) {
      const a = rng() * TAU;
      const dist = 0.03 + rng() * 0.14;
      const x = spot.x + Math.cos(a) * dist;
      const z = spot.z + Math.sin(a) * dist;
      const y = surfaceY(x, z);
      if (classify(x, z) === 'water') continue; // never weld a root into water
      rootFlares.push({
        x, z, y: y - 0.015, ry: rng() * TAU,
        s: (0.8 + rng() * 0.6) * clamp(spot.s ?? 1, 0.8, 1.3), sy: 0.9 + rng() * 0.2,
        tint: 1.06 + rng() * 0.22, warm: 1.0, green: 0.94, cool: 0.82,
      });
    }
  }

  // ---------------------------------------------------------------- assemble
  const geoGrass = grassClumpGeo(rng, 1.1 + cardScale * 1.0);
  const geoDry = dryClumpGeo(rng, 2);
  const geoUnderstory = understoryGeo(rng, 4.2 + cardScale * 1.0);
  const geoUnderCanopy = understoryCanopyGeo(rng);
  const geoLitter = litterDriftGeo(rng);
  const geoLeafCards = leafCardsGeo(rng);
  const geoPebble = pebbleGeo(rng);
  const geoBeachPebble = beachPebbleGeo(rng);
  const geoTwig = twigGeo(rng);
  const geoDrift = driftChipGeo(rng);
  const geoRoot = rootFlareGeo(rng);
  const geoFrond = fallenFrondGeo(rng);
  const geoMushroom = mushroomGeo(rng);
  const geoWrack = wrackGeo(rng);

  const M = ctx.materials;
  // One THREE.LOD per material group (a LOD's levels are mutually exclusive, so a single
  // LOD cannot host ten families). All of them hang under one plain Group at the origin,
  // so the per-family near/far switch is still driven by three.js' own LOD.update().
  const root = new THREE.Group();
  root.name = 'island-ground-scatter';
  const groups = [
    [geoGrass, M.grassBlade, grass, 'scatter-grass', 2, 1.22],
    [geoDry, M.grassBladeDry, dry, 'scatter-dry-sedge', 2, 1.22],
    [geoUnderstory, M.broadleaf, understory, 'scatter-understory', 2, 1.2],
    [geoUnderCanopy, M.canopy, understory, 'scatter-understory-canopy', 2, 1.2],
    [geoLitter, M.canopy, litter, 'scatter-litter', 2, 1.18],
    [geoLeafCards, M.canopyDark, leafCards, 'scatter-fallen-leaves', 2, 1.15],
    [geoPebble, M.mossStone, pebbles, 'scatter-pebbles', 2, 1.2],
    [geoBeachPebble, M.beachSand, beachPebbles, 'scatter-beach-rubble', 2, 1.2],
    [geoTwig, M.barkMoss, twigs, 'scatter-twigs', 2, 1.2],
    [geoDrift, M.driftWood, driftChips, 'scatter-driftwood-chips', 2, 1.2],
    [geoRoot, M.barkMoss, rootFlares, 'scatter-root-flares', 2, 1.15],
    [geoFrond, M.canopyDark, fronds, 'scatter-fallen-fronds', 2, 1.15],
    [geoMushroom, M.thatch, mushrooms, 'scatter-mushrooms', 2, 1.1],
    [geoWrack, M.grassBladeDry, wrack, 'scatter-beach-wrack', 2, 1.15],
  ];
  const counts = {};
  const lods = [];
  let total = 0;
  for (const [geo, material, items, name, stride, farScale] of groups) {
    if (!geo || !items.length) continue;
    const near = instancedMesh(geo, material, items, `${name}-near`);
    const far = instancedMesh(geo, material, thin(items, stride), `${name}-far`, { far: true, farScale });
    if (!near) continue;
    const lod = new THREE.LOD();
    lod.name = `${name}-lod`;
    lod.addLevel(near, 0, 0.1);
    if (far) lod.addLevel(far, 78, 0.1);
    root.add(lod);
    lods.push(lod);
    counts[name] = items.length;
    total += items.length;
    ctx.disposables.push(geo);
  }
  const scatter = {
    root,
    lods,
    counts,
    totalInstances: total,
    quality,
    /** Samples the debug contract: heights/triangles QA'd from the Playwright driver. */
    probes: {
      grass: grass.length,
      dry: dry.length,
      understory: understory.length,
      litter: litter.length,
      pebbles: pebbles.length,
      beachPebbles: beachPebbles.length,
      twigs: twigs.length,
      driftChips: driftChips.length,
      rootFlares: rootFlares.length,
      fronds: fronds.length,
      mushrooms: mushrooms.length,
      wrack: wrack.length,
      waterline: profile.waterline,
      level,
    },
  };
  ctx.scene.add(root);
  ctx.objects.push(root);
  ctx.islandScatter = scatter;
  // Dev/QA handle (read-only) — used by the art-pass screenshot harness.
  if (typeof window !== 'undefined') window.__islandScatter = scatter;
}

export default buildIslandScatter;
