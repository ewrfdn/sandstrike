/**
 * SANDSTRIKE // sandstorm protocol — world material library.
 *
 * Split verbatim out of src/world.js (createMaterials). Builds the shared
 * MeshStandardMaterial / ShaderMaterial set from the procedural texture library.
 * No map data is involved: one set of materials is shared by every world builder.
 */
import * as THREE from 'three';
import { stdMaterial } from '../../models/core.js';
import { applyFoliageFx, resetFoliageFx } from '../maps/island/foliage-fx.js';
import { applyAtmosphereFx } from './atmosphere-fx.js';
import { applyDesertMasonryFx } from './desert-masonry-fx.js';

// ---------------------------------------------------------------------------
// ART PASS 3 — aerial haze + world-space macro detail for the island material set.
// Only the ISLAND-specific materials are patched (legacy desert materials keep the
// stock three.js fog path, so outpost-07 renders exactly as before). The haze is
// directional (warm looking at the sun, cool away from it) and height-weighted
// (thick over the lagoon, thinner above the canopy); the macro detail samples one
// shared world-space noise texture so ground/stone tiles stop reading as wallpaper.
// ---------------------------------------------------------------------------
const ATM_FOG_ONLY = { name: 'island-haze' };
const ATM_DETAIL = {
  jungleGrass: { detail: true, macroScale: 1 / 21, mesoScale: 1 / 5.2, macroStrength: 0.52, roughStrength: 0.16, dapple: true, dappleStrength: 0.42, dappleScale: 0.46, colorA: [0.58, 0.63, 0.4], colorB: [1.22, 1.16, 0.95] },
  leafLitter: { detail: true, macroScale: 1 / 18, mesoScale: 1 / 4.6, macroStrength: 0.5, roughStrength: 0.18, dapple: true, dappleStrength: 0.44, dappleScale: 0.5, colorA: [0.61, 0.52, 0.39], colorB: [1.18, 1.08, 0.9] },
  beachSand: { detail: true, macroScale: 1 / 26, mesoScale: 1 / 7, macroStrength: 0.34, roughStrength: 0.1, colorA: [0.78, 0.73, 0.62], colorB: [1.14, 1.1, 1.02] },
  mud: { detail: true, macroScale: 1 / 14, mesoScale: 1 / 4, macroStrength: 0.46, roughStrength: 0.12, dapple: true, dappleStrength: 0.28, dappleScale: 0.4, colorA: [0.55, 0.47, 0.36], colorB: [1.08, 1.02, 0.88] },
  mossStone: { detail: true, macroScale: 1 / 17, mesoScale: 1 / 4.4, macroStrength: 0.4, crackStrength: 0.26, roughStrength: 0.22, roughFloor: 0.62, vertexClamp: 0.52, colorA: [0.62, 0.65, 0.55], colorB: [1.16, 1.14, 1.04] },
  ruinStone: { detail: true, macroScale: 1 / 19, mesoScale: 1 / 4.8, macroStrength: 0.34, crackStrength: 0.34, roughStrength: 0.24, roughFloor: 0.62, vertexClamp: 0.52, colorA: [0.66, 0.64, 0.58], colorB: [1.14, 1.12, 1.05] },
  ruinStoneDark: { detail: true, macroScale: 1 / 19, mesoScale: 1 / 4.8, macroStrength: 0.34, crackStrength: 0.34, roughStrength: 0.24, roughFloor: 0.62, vertexClamp: 0.52, colorA: [0.64, 0.62, 0.56], colorB: [1.12, 1.1, 1.03] },
  shoreRock: { detail: true, macroScale: 1 / 13, mesoScale: 1 / 3.6, macroStrength: 0.42, crackStrength: 0.3, roughStrength: 0.26, roughFloor: 0.58, vertexClamp: 0.5, colorA: [0.58, 0.59, 0.55], colorB: [1.18, 1.17, 1.12] },
  barkTrop: { detail: true, macroScale: 1 / 9, mesoScale: 1 / 3, macroStrength: 0.42, crackStrength: 0.3, roughStrength: 0.2, colorA: [0.62, 0.56, 0.48], colorB: [1.14, 1.1, 1.02] },
  barkMoss: { detail: true, macroScale: 1 / 9, mesoScale: 1 / 3, macroStrength: 0.42, crackStrength: 0.26, roughStrength: 0.2, colorA: [0.6, 0.62, 0.5], colorB: [1.14, 1.12, 0.98] },
  jungleBark: { detail: true, macroScale: 1 / 8, mesoScale: 1 / 2.7, macroStrength: 0.32, crackStrength: 0.13, colorA: [0.76, 0.75, 0.73], colorB: [1.13, 1.13, 1.12] },
  driftWood: { detail: true, macroScale: 1 / 8, mesoScale: 1 / 2.8, macroStrength: 0.34, crackStrength: 0.22, roughStrength: 0.18, colorA: [0.72, 0.71, 0.66], colorB: [1.12, 1.11, 1.06] },
  bamboo: { detail: true, macroScale: 1 / 7, mesoScale: 1 / 2.4, macroStrength: 0.3, crackStrength: 0.1, roughStrength: 0.16, colorA: [0.72, 0.72, 0.56], colorB: [1.12, 1.12, 1.0] },
  thatch: { detail: true, macroScale: 1 / 10, mesoScale: 1 / 3.2, macroStrength: 0.34, crackStrength: 0, roughStrength: 0.15, colorA: [0.66, 0.58, 0.44], colorB: [1.16, 1.1, 0.94] },
  thatchDark: { detail: true, macroScale: 1 / 10, mesoScale: 1 / 3.2, macroStrength: 0.32, crackStrength: 0, roughStrength: 0.15, colorA: [0.65, 0.57, 0.43], colorB: [1.14, 1.08, 0.92] },
  woven: { detail: true, macroScale: 1 / 8, mesoScale: 1 / 2.6, macroStrength: 0.28, crackStrength: 0, roughStrength: 0.14, colorA: [0.72, 0.64, 0.5], colorB: [1.12, 1.06, 0.92] },
  rope: { detail: true, macroScale: 1 / 8, mesoScale: 1 / 2.6, macroStrength: 0.26, crackStrength: 0, roughStrength: 0.14, colorA: [0.7, 0.62, 0.48], colorB: [1.12, 1.06, 0.92] },
};
const ATM_KEYS = [
  'jungleGrass', 'leafLitter', 'beachSand', 'mud', 'mossStone', 'ruinStone', 'ruinStoneDark', 'shoreRock',
  'barkTrop', 'barkMoss', 'jungleBark', 'coconutBark', 'coconutHusk', 'driftWood', 'bamboo', 'thatch', 'thatchDark', 'woven', 'rope',
  'fallenEndgrain', 'fallenMoss', 'fallenFungus',
  'broadleaf', 'broadleafDark', 'bananaLeaf', 'bananaStem', 'bushLeaf', 'understoryBlade', 'bambooCulm',
  'frondLush', 'canopy', 'canopyDark', 'canopyPale',
  'vegLeaf', 'vegLeafDark', 'vegLeafPale', 'vegLeafCanopy', 'grassBlade', 'grassBladeDry',
];
function apply_islandAtmosphere(M) {
  for (const key of ATM_KEYS) {
    const mat = M[key];
    if (!mat || !mat.isMeshStandardMaterial) continue;
    applyAtmosphereFx(mat, ATM_DETAIL[key] ?? ATM_FOG_ONLY);
  }
}

function createMaterials(tex) {
  resetFoliageFx();
  const M = {};
  M.sand = stdMaterial(tex.sand, { name: 'sand', vertexColors: true, envMapIntensity: 0.45, normalScale: 0.4 });
  M.sandDune = stdMaterial(tex.sand, { name: 'sandDune', vertexColors: true, color: 0xd8ba8e, envMapIntensity: 0.35, normalScale: 0.4 });
  M.sandDark = stdMaterial(tex.sand, { name: 'sandDark', vertexColors: true, color: 0xb38a5e, envMapIntensity: 0.3, normalScale: 0.35 });
  M.adobe = applyDesertMasonryFx(
    stdMaterial(tex.adobe, { name: 'adobe', vertexColors: true, envMapIntensity: 0.36, normalScale: 0.92 }),
    {
      macroScale: 1 / 15.5,
      mesoScale: 1 / 4.8,
      macroStrength: 0.25,
      streakStrength: 0.085,
      dustHeight: 1.25,
      dustStrength: 0.14,
      roughStrength: 0.14,
      roughFloor: 0.78,
      colorA: [0.87, 0.83, 0.77],
      colorB: [1.10, 1.08, 1.02],
    },
  );
  M.adobeLight = applyDesertMasonryFx(
    stdMaterial(tex.adobe, { name: 'adobeLight', vertexColors: true, color: 0xe6d3b3, envMapIntensity: 0.40, normalScale: 0.85 }),
    {
      macroScale: 1 / 14,
      mesoScale: 1 / 4.4,
      macroStrength: 0.20,
      streakStrength: 0.06,
      dustHeight: 1.1,
      dustStrength: 0.12,
      roughStrength: 0.12,
      roughFloor: 0.78,
      colorA: [0.90, 0.86, 0.80],
      colorB: [1.08, 1.06, 1.01],
    },
  );
  M.adobeDark = applyDesertMasonryFx(
    stdMaterial(tex.adobe, { name: 'adobeDark', color: 0x7a5e43, envMapIntensity: 0.22, normalScale: 0.8 }),
    {
      macroScale: 1 / 22,
      mesoScale: 1 / 7,
      macroStrength: 0.22,
      streakStrength: 0.04,
      dustHeight: 0,
      dustStrength: 0,
      roughStrength: 0.1,
      roughFloor: 0.82,
    },
  );
  M.stone = applyDesertMasonryFx(
    stdMaterial(tex.stone, { name: 'stone', vertexColors: true, envMapIntensity: 0.40, normalScale: 0.95 }),
    {
      macroScale: 1 / 13.5,
      mesoScale: 1 / 4.2,
      macroStrength: 0.22,
      streakStrength: 0.07,
      dustHeight: 0.95,
      dustStrength: 0.15,
      roughStrength: 0.16,
      roughFloor: 0.74,
      colorA: [0.88, 0.85, 0.80],
      colorB: [1.09, 1.07, 1.02],
    },
  );
  M.stoneDark = applyDesertMasonryFx(
    stdMaterial(tex.stone, { name: 'stoneDark', color: 0xb7ab97, vertexColors: true, envMapIntensity: 0.34, normalScale: 0.95 }),
    {
      macroScale: 1 / 12,
      mesoScale: 1 / 3.8,
      macroStrength: 0.18,
      streakStrength: 0.06,
      dustHeight: 0.85,
      dustStrength: 0.12,
      roughStrength: 0.15,
      roughFloor: 0.76,
      colorA: [0.88, 0.85, 0.80],
      colorB: [1.08, 1.06, 1.01],
    },
  );
  const rubbleTexture = tex.bedrock ?? tex.stone;
  M.rubbleStone = stdMaterial({
    map: rubbleTexture.isTexture ? rubbleTexture : rubbleTexture.map,
    normalMap: rubbleTexture.normalMap,
  }, {
    name: 'rubbleStone', color: 0xfffcf7, vertexColors: true,
    roughness: 1, metalness: 0, normalScale: 0.42, envMapIntensity: 0.18,
  });
  M.monumentStone = stdMaterial({
    map: rubbleTexture.isTexture ? rubbleTexture : rubbleTexture.map,
    normalMap: rubbleTexture.normalMap,
  }, {
    name: 'monumentStone', color: 0xf0e9db, vertexColors: true,
    roughness: 1, metalness: 0, normalScale: 0.48, envMapIntensity: 0.18,
  });
  M.paving = stdMaterial(tex.paving, { name: 'paving', envMapIntensity: 0.4 });
  M.wood = stdMaterial(tex.wood, { name: 'wood', vertexColors: true, envMapIntensity: 0.4 });
  M.woodDark = stdMaterial(tex.wood, { name: 'woodDark', color: 0x8f8378, vertexColors: true, envMapIntensity: 0.35 });
  M.crate = stdMaterial(tex.crate, { name: 'crate', envMapIntensity: 0.45 });
  M.metal = stdMaterial(tex.metal, { name: 'metal', envMapIntensity: 1.15 });
  M.metalDark = stdMaterial(tex.metal, { name: 'metalDark', color: 0x9a9484, envMapIntensity: 1.0 });
  M.rust = stdMaterial(tex.rust, { name: 'rust', envMapIntensity: 0.95 });
  M.fuelDrum = stdMaterial(tex.fuelDrum ?? tex.rust, {
    name: 'fuelDrum', normalScale: 0.70, envMapIntensity: 0.34,
  });
  M.sheet = stdMaterial(tex.sheet, { name: 'sheet', envMapIntensity: 1.15, side: THREE.DoubleSide });
  M.sandbag = stdMaterial(tex.sandbag, {
    name: 'sandbag', color: 0xf2e8d0, vertexColors: true, metalness: 0,
    roughness: 1, normalScale: 0.53, envMapIntensity: 0.12,
  });
  M.awning = stdMaterial(tex.cloth.awning, {
    name: 'awning', envMapIntensity: 0.3, side: THREE.DoubleSide, roughness: 1,
  });
  M.tarp = stdMaterial(tex.cloth.tarp, {
    name: 'tarp', envMapIntensity: 0.28, side: THREE.DoubleSide, roughness: 1,
  });
  M.shade = stdMaterial(tex.cloth.shade, {
    name: 'shade', envMapIntensity: 0.32, side: THREE.DoubleSide, roughness: 1, alphaTest: 0.12,
  });
  M.frond = stdMaterial(tex.frond, {
    color: 0xe8dfc4,
    name: 'frond', envMapIntensity: 0.3, side: THREE.DoubleSide, alphaTest: 0.42, roughness: 1,
  });
  M.bark = stdMaterial(tex.wood, { name: 'bark', color: 0x9c8466, vertexColors: true, envMapIntensity: 0.3 });
  M.palmTrunk = stdMaterial(tex.palmTrunk, { name: 'palmTrunk', envMapIntensity: 0.2 });
  M.rubber = stdMaterial(tex.rubber, { name: 'rubber', envMapIntensity: 0.25, roughness: 1 });
  M.tireRubber = stdMaterial(tex.tireRubber ?? tex.rubber, {
    name: 'tireRubber', roughness: 1, metalness: 0, envMapIntensity: 0.12, normalScale: 0.9,
  });
  M.tireRim = stdMaterial({ normalMap: tex.rust?.normalMap ?? tex.metal?.normalMap }, {
    name: 'tireRim', color: 0x68645d, metalness: 0.58, roughness: 0.81,
    normalScale: 0.55, envMapIntensity: 0.52,
  });
  M.bannerA = stdMaterial(tex.banners.a, {
    name: 'bannerA', envMapIntensity: 0.25, side: THREE.DoubleSide, alphaTest: 0.35, roughness: 1,
  });
  M.bannerB = stdMaterial(tex.banners.b, {
    name: 'bannerB', envMapIntensity: 0.25, side: THREE.DoubleSide, alphaTest: 0.35, roughness: 1,
  });
  M.bannerTitle = stdMaterial(tex.banners.title, {
    name: 'bannerTitle', envMapIntensity: 0.25, side: THREE.DoubleSide, alphaTest: 0.3, roughness: 1,
  });
  M.bannerWarn = stdMaterial(tex.banners.warn, {
    name: 'bannerWarn', envMapIntensity: 0.25, side: THREE.DoubleSide, alphaTest: 0.3, roughness: 1,
  });
  M.poster = stdMaterial({ map: tex.posterAtlas.texture }, {
    name: 'poster', envMapIntensity: 0.3, side: THREE.DoubleSide, alphaTest: 0.35, roughness: 1,
    polygonOffset: [-2, -2],
  });
  M.decal = stdMaterial({ map: tex.decalAtlas.texture }, {
    name: 'decal',
    color: 0xe8d7ba, envMapIntensity: 0.35, side: THREE.DoubleSide, transparent: true, depthWrite: false,
    roughness: 1, metalness: 0, polygonOffset: [-4, -4],
  });
  M.glass = new THREE.MeshStandardMaterial({
    name: 'glass', color: 0x16222b, metalness: 0.55, roughness: 0.12, transparent: true, opacity: 0.62,
    envMapIntensity: 2.0, depthWrite: false,
  });
  M.water = new THREE.MeshStandardMaterial({
    name: 'water', color: 0x0d1e22, metalness: 0.95, roughness: 0.08, envMapIntensity: 1.6,
  });
  M.glowWarm = new THREE.MeshStandardMaterial({
    name: 'glowWarm', color: 0x2a1a0a, emissive: 0xffa64d, emissiveIntensity: 3.4,
    roughness: 0.55, metalness: 0, envMapIntensity: 0.4,
  });
  M.glowCyan = new THREE.MeshStandardMaterial({
    name: 'glowCyan', color: 0x0a1a1e, emissive: 0x6fe8ff, emissiveIntensity: 3.6,
    roughness: 0.5, metalness: 0, envMapIntensity: 0.4,
  });
  M.coals = new THREE.MeshStandardMaterial({
    name: 'coals', color: 0x1a0a04, emissive: 0xff5a1f, emissiveIntensity: 2.6, roughness: 0.9, metalness: 0,
  });
  M.fireCoal = stdMaterial(tex.fireCoal ?? {}, {
    name: 'fireCoal', vertexColors: true, roughness: 0.98, metalness: 0,
    emissive: 0xffffff, emissiveIntensity: tex.fireCoal ? 1.9 : 0,
    envMapIntensity: 0.12, normalScale: 0.58,
  });
  M.fireCoal.emissiveMap = tex.fireCoal?.emissiveMap ?? null;
  M.fireIron = stdMaterial({ normalMap: tex.rust?.normalMap ?? tex.metal?.normalMap }, {
    name: 'fireIron', vertexColors: true, roughness: 0.74, metalness: 0.62,
    normalScale: 0.59, envMapIntensity: 0.66,
  });
  M.fireBark = stdMaterial(tex.tropicalBark ?? tex.wood, {
    name: 'fireBark', vertexColors: true, roughness: 1, metalness: 0,
    normalScale: 0.52, envMapIntensity: 0.15,
  });
  M.rock = stdMaterial(tex.stone, { name: 'rock', color: 0xc2a27c, envMapIntensity: 0.35 });
  M.dark = new THREE.MeshStandardMaterial({ name: 'dark', color: 0x1b1610, roughness: 1, metalness: 0, envMapIntensity: 0.15 });
  M.canvasDark = stdMaterial(tex.cloth.tarp, { name: 'canvasDark', color: 0x8a8a80, side: THREE.DoubleSide, envMapIntensity: 0.25 });

  // -------------------------------------------------------------------------
  // ISLAND / TROPICAL set (see ISLAND_ASSETS.md §5).
  // New tropical textures are registered by src/textures/island-flora.js and
  // src/textures/island-structure.js; every key below falls back to an existing
  // set with `??` so the stage and the outpost map keep rendering while the new
  // texture modules are being authored. Once `lib.<key>` exists the fallback is
  // never taken, so no wiring change is needed after delivery.
  // -------------------------------------------------------------------------
  M.jungleGrass = stdMaterial(tex.jungleGrass ?? tex.sand, {
    name: 'jungleGrass', vertexColors: true, envMapIntensity: 0.25, normalScale: 0.5,
  });
  M.leafLitter = stdMaterial(tex.leafLitter ?? tex.sand, {
    name: 'leafLitter', vertexColors: true, color: 0xd8ccb0, envMapIntensity: 0.22, normalScale: 0.5,
  });
  // Alpha-tested leaf cards: alphaTest is also read by the shadow depth material in
  // three r170, so canopy cards cast cut-out shadows instead of solid slabs.
  // The island atlas already carries its own painted green; tints stay near-white so
  // the material colour does not double-darken it (see ISLAND_ASSETS.md §5).
  M.broadleaf = stdMaterial(tex.broadleaf ?? tex.frond, {
    name: 'broadleaf', color: 0xdfebc5, envMapIntensity: 0.3, side: THREE.DoubleSide, alphaTest: 0.36, roughness: 1,
  });
  M.broadleafDark = stdMaterial(tex.broadleaf ?? tex.frond, {
    name: 'broadleafDark', color: 0xa8bd8b, envMapIntensity: 0.26, side: THREE.DoubleSide, alphaTest: 0.36, roughness: 1,
  });
  M.bananaLeaf = stdMaterial(tex.bananaLeaf, {
    name: 'bananaLeaf', vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.4,
    roughness: 1, metalness: 0, normalScale: 0.53, envMapIntensity: 0.13,
  });
  M.bananaStem = stdMaterial({}, {
    name: 'bananaStem', vertexColors: true, roughness: 0.93, metalness: 0, envMapIntensity: 0.14,
  });
  M.bushLeaf = stdMaterial(tex.broadleaf ?? tex.frond, {
    name: 'bushLeaf', vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.34,
    roughness: 1, metalness: 0, envMapIntensity: 0.10, normalScale: 0.42,
  });
  M.understoryBlade = stdMaterial(tex.understoryBlade ?? {}, {
    name: 'understoryBlade', vertexColors: true, side: THREE.DoubleSide,
    roughness: 0.96, metalness: 0, envMapIntensity: 0.16, normalScale: 0.38,
  });
  M.frondLush = stdMaterial(tex.tropicalFrond ?? tex.frond, {
    name: 'frondLush', envMapIntensity: 0.23, metalness: 0, roughness: 1, normalScale: 0.56,
    side: THREE.DoubleSide, alphaTest: 0.24,
  });
  // Canopy cluster atlas (lib.canopy): one card = a twig with 6-18 leaves, so the tree
  // crowns read dense at a fraction of the single-leaf card count. `canopyPale` is the
  // young sunlit flush used on the crown tops, `canopyDark` the shaded underside.
  M.canopy = stdMaterial(tex.canopy ?? tex.broadleaf ?? tex.frond, {
    name: 'canopy', color: 0xd8e8bc, envMapIntensity: 0.3, side: THREE.DoubleSide, alphaTest: 0.36, roughness: 0.92,
  });
  M.canopyDark = stdMaterial(tex.canopy ?? tex.broadleaf ?? tex.frond, {
    name: 'canopyDark', color: 0x9fb884, envMapIntensity: 0.24, side: THREE.DoubleSide, alphaTest: 0.36, roughness: 0.92,
  });
  M.canopyPale = stdMaterial(tex.canopy ?? tex.broadleaf ?? tex.frond, {
    name: 'canopyPale', color: 0xf0f4cc, envMapIntensity: 0.32, side: THREE.DoubleSide, alphaTest: 0.36, roughness: 0.92,
  });
  // Vertex-colour variants used by the procedural tree generator ONLY. They carry a
  // baked `color` attribute (r = canopy AO, g = wind flex, b = hue jitter) and therefore
  // MUST have vertexColors on — a geometry without a color attribute would render black.
  // Never assign these to understory models (use the M.canopy* set instead).
  M.vegLeaf = stdMaterial(tex.canopy ?? tex.broadleaf ?? tex.frond, {
    name: 'vegLeaf', vertexColors: true, color: 0xffffff, envMapIntensity: 0.3,
    side: THREE.DoubleSide, alphaTest: 0.32, roughness: 0.88,
  });
  M.vegLeafDark = stdMaterial(tex.canopy ?? tex.broadleaf ?? tex.frond, {
    name: 'vegLeafDark', vertexColors: true, color: 0x8fa877, envMapIntensity: 0.24,
    side: THREE.DoubleSide, alphaTest: 0.4, roughness: 1,
  });
  M.vegLeafPale = stdMaterial(tex.canopy ?? tex.broadleaf ?? tex.frond, {
    name: 'vegLeafPale', vertexColors: true, color: 0xf2f6d0, envMapIntensity: 0.32,
    side: THREE.DoubleSide, alphaTest: 0.4, roughness: 1,
  });
  M.thatch = stdMaterial(tex.thatch ?? tex.sandbag, {
    name: 'thatch', color: 0xfff4e0, envMapIntensity: 0.2, side: THREE.DoubleSide, roughness: 1,
  });
  // Ground-cover blade cards (lib.grassBlade): one card is a whole tuft of 15-24 blades.
  M.grassBlade = stdMaterial(tex.grassBlade ?? tex.broadleaf ?? tex.frond, {
    name: 'grassBlade', color: 0xe4f0c8, envMapIntensity: 0.28, side: THREE.DoubleSide, alphaTest: 0.35, roughness: 1,
  });
  M.grassBladeDry = stdMaterial(tex.grassBlade ?? tex.broadleaf ?? tex.frond, {
    name: 'grassBladeDry', color: 0xd8c9a2, envMapIntensity: 0.24, side: THREE.DoubleSide, alphaTest: 0.35, roughness: 1,
  });
  M.thatchDark = stdMaterial(tex.thatch ?? tex.sandbag, {
    name: 'thatchDark', color: 0xcbb693, envMapIntensity: 0.18, side: THREE.DoubleSide, roughness: 1,
  });
  M.barkTrop = stdMaterial(tex.tropicalBark ?? tex.wood, {
    name: 'barkTrop', vertexColors: true, envMapIntensity: 0.2,
  });
  M.barkMoss = stdMaterial(tex.tropicalBark ?? tex.wood, {
    name: 'barkMoss', vertexColors: true, color: 0xd2d8bc, envMapIntensity: 0.2,
  });
  const barkTexture = tex.tropicalBark ?? tex.wood;
  M.jungleBark = stdMaterial({ map: barkTexture.isTexture ? barkTexture : barkTexture.map, normalMap: barkTexture.normalMap }, {
    name: 'jungleBark', vertexColors: true, envMapIntensity: 0.12,
    roughness: 1, metalness: 0, normalScale: 0.45,
  });
  // Keep the fissure and grain detail while lifting the bark to a neutral gray.
  M.jungleBark.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', /* glsl */ `
      #include <map_fragment>
      float barkValue = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
      diffuseColor.rgb = ( 0.018 + 1.05 * pow( barkValue, 0.68 ) ) * vec3( 0.96, 0.99, 1.04 );
    `);
  };
  M.jungleBark.customProgramCacheKey = () => 'sandstrike-jungle-bark-v1';
  M.coconutBark = stdMaterial(tex.coconutBark ?? tex.palmTrunk, {
    name: 'coconutBark', vertexColors: true, metalness: 0, roughness: 1, normalScale: 0.72, envMapIntensity: 0.22,
  });
  // Fine longitudinal relief on the husk, with ripeness carried by each fruit's vertex colour.
  M.coconutHusk = stdMaterial(tex.coconutHusk ?? {}, {
    name: 'coconutHusk', vertexColors: true, metalness: 0, roughness: 0.86, normalScale: 0.62, envMapIntensity: 0.18,
  });
  M.bamboo = stdMaterial(tex.bamboo ?? tex.wood, {
    name: 'bamboo', envMapIntensity: 0.3, roughness: 0.85,
  });
  M.bambooCulm = stdMaterial(tex.bamboo ?? tex.wood, {
    name: 'bambooCulm', vertexColors: true, envMapIntensity: 0.15, roughness: 0.92, normalScale: 0.36,
  });
  M.mossStone = stdMaterial(tex.mossStone ?? tex.stone, {
    name: 'mossStone', vertexColors: true, envMapIntensity: 0.18,
  });
  M.fallenEndgrain = stdMaterial(tex.fallenWood?.end ?? tex.wood, {
    name: 'fallenEndgrain', vertexColors: true, metalness: 0, roughness: 1, normalScale: 0.52, envMapIntensity: 0.12,
  });
  M.fallenMoss = stdMaterial(tex.fallenWood?.moss ?? tex.jungleGrass ?? tex.sand, {
    name: 'fallenMoss', vertexColors: true, metalness: 0, roughness: 1, normalScale: 0.86, envMapIntensity: 0.10,
  });
  M.fallenFungus = stdMaterial({}, {
    name: 'fallenFungus', vertexColors: true, metalness: 0, roughness: 0.88, envMapIntensity: 0.12,
  });
  const bedrock = tex.bedrock ?? tex.mossStone ?? tex.stone;
  M.ruinStone = stdMaterial(bedrock, {
    name: 'ruinStone', color: 0xe4e0d2, vertexColors: true, envMapIntensity: 0.2,
  });
  // Second ruin key, painted on the SAME volcanic masonry texture instead of the desert
  // `stone` set. Audit pass-2 (D-05) found the ruins mixing `ruinStone` (moss-stone) with
  // the shared desert `stoneDark` — two unrelated stone textures side by side, which read
  // as a black/white checkerboard. Island ruins now use ruinStone + ruinStoneDark only.
  M.ruinStoneDark = stdMaterial(bedrock, {
    name: 'ruinStoneDark', color: 0xbfb6a4, vertexColors: true, envMapIntensity: 0.18,
  });
  M.shoreRock = stdMaterial(bedrock, {
    name: 'shoreRock', color: 0xc6c2b6, envMapIntensity: 0.2,
  });
  M.beachSand = stdMaterial(tex.beachSand ?? tex.sand, {
    name: 'beachSand', color: 0xf6eed6, vertexColors: true, envMapIntensity: 0.4, normalScale: 0.4,
  });
  M.woven = stdMaterial(tex.woven ?? tex.cloth.awning, {
    name: 'woven', color: 0xf2ddb8, envMapIntensity: 0.25, side: THREE.DoubleSide, roughness: 1,
  });
  M.rope = stdMaterial(tex.woven ?? tex.cloth.awning, {
    name: 'rope', color: 0xd8bc8c, envMapIntensity: 0.2, roughness: 1,
  });
  M.driftWood = stdMaterial(tex.wood, {
    name: 'driftWood', color: 0xb9b2a0, vertexColors: true, envMapIntensity: 0.25,
  });
  M.mud = stdMaterial(tex.leafLitter ?? tex.sand, {
    name: 'mud', color: 0x8c7458, vertexColors: true, envMapIntensity: 0.15, roughness: 1,
  });

  // --------------------------------------------------------------- foliage life
  // Wind sway + backlit transmission on the alpha-tested leaf materials only (see
  // src/world/foliage-fx.js). Canopy clusters get a stronger transmission than the
  // single-leaf cards; bark / thatch / stone are deliberately left untouched.
  applyFoliageFx(M.broadleaf, { wind: 0.13, glow: 0.40, tint: [1.45, 1.32, 0.66] });
  applyFoliageFx(M.broadleafDark, { wind: 0.11, glow: 0.28, tint: [1.28, 1.20, 0.60] });
  applyFoliageFx(M.bananaLeaf, { wind: 0.18, glow: 0.21, tint: [1.06, 1.17, 0.96] });
  applyFoliageFx(M.bushLeaf, {
    wind: 0.10, glow: 0.18, tint: [1.07, 1.10, 0.91], vertexPacked: true,
    ao: 0.78, hueA: [1.13, 1.10, 0.81], hueB: [0.87, 1.02, 1.03],
  });
  applyFoliageFx(M.understoryBlade, { wind: 0.095, glow: 0.16, tint: [1.10, 1.16, 0.94] });
  applyFoliageFx(M.frondLush, { wind: 0.17, glow: 0.16, tint: [1.15, 1.09, 0.82] });
  applyFoliageFx(M.canopy, { wind: 0.13, glow: 0.48, tint: [1.50, 1.34, 0.62] });
  applyFoliageFx(M.canopyDark, { wind: 0.11, glow: 0.28, tint: [1.26, 1.18, 0.56] });
  applyFoliageFx(M.canopyPale, { wind: 0.13, glow: 0.60, tint: [1.68, 1.52, 0.74] });
  applyFoliageFx(M.vegLeaf, { wind: 0.15, glow: 0.62, tint: [1.45, 1.34, 0.76], vertexPacked: true, ao: 1 });
  applyFoliageFx(M.vegLeafDark, { wind: 0.13, glow: 0.30, tint: [1.26, 1.18, 0.56], vertexPacked: true, ao: 1 });
  applyFoliageFx(M.vegLeafPale, { wind: 0.15, glow: 0.64, tint: [1.70, 1.54, 0.76], vertexPacked: true, ao: 1 });
  // The giant tree uses its own muted atlas and restrained backlighting.
  M.vegLeafCanopy = stdMaterial(tex.jungleCanopy ?? tex.canopy ?? tex.broadleaf ?? tex.frond, {
    name: 'vegLeafCanopy', vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.32,
    envMapIntensity: 0.10, roughness: 1, metalness: 0, normalScale: 0.32,
  });
  applyFoliageFx(M.vegLeafCanopy, {
    wind: 0.15, glow: 0.22, tint: [1.06, 1.12, 0.94], vertexPacked: true, ao: 0.84,
    hueA: [0.99, 1.04, 0.99], hueB: [0.89, 1.00, 1.04], canopy: true, rim: 0.035,
  });
  applyFoliageFx(M.grassBlade, { wind: 0.05, glow: 0.30, tint: [1.30, 1.30, 0.70] });
  applyFoliageFx(M.grassBladeDry, { wind: 0.045, glow: 0.22, tint: [1.22, 1.18, 0.66] });

  // ART PASS 3: aerial haze + world-space macro detail (island materials only).
  // Chained after the foliage injection so leaf cards also get the directional haze.
  apply_islandAtmosphere(M);

  return M;
}

export { createMaterials };
export default createMaterials;
