/**
 * SG-12 tactical pump shotgun — Benelli M4 / M1014-inspired first-person weapon module.
 *
 * Same contract as `vxr7.js` (CONTRACT §5):
 *   createMaterials()                    procedural textures/materials + glove set
 *   buildWeapon({ mats, muzzleLight })   bare tactical shotgun with `pump` group
 *   buildHands({ mats })                 armored hands + forearms (hands.js)
 *
 * Weapon space = held frame: muzzle points -Z, +Y up, +X right; root children
 * use raw held-frame units (runtime applies the 0.62 heldScale).
 *
 * Architecture sculpted after the tactical M4 / M1014 reference silhouette:
 *   - Matte parkerized heavy cylindrical barrel (no vent rib) with deep hollow bore
 *   - Low-profile protected winged ramp front sight with center blade & tritium dot
 *   - Under-barrel magazine tube, knurled retainer nut, barrel clamp & front sling plate
 *   - Contoured ribbed polymer pump forend (`pump` group, slides +Z cleanly across
 *     the exposed magazine tube gap with concealed dual steel action bars)
 *   - Sleek low-profile chamfered receiver with 32° sloped rear transition, left-side
 *     pins & micro serial etch, right-side ejection port / bolt carrier / tactical
 *     knurled charging handle / bolt release, and underside loading port + lifter
 *   - Swept winged rear ghost-ring tactical sight (hollow aperture level with front post)
 *   - Compact rounded trigger guard, matte steel curved trigger, cross-bolt safety
 *   - Ergonomic 21°-swept horizontal-ribbed tactical pistol grip with curved beavertail
 *   - Collapsible/telescoping skeletonized tactical stock: 12.2° sloped cylindrical
 *     buffer tube, telescoping outer sleeve + push-button lock boss, sleek curved-belly
 *     wedge cheek rest, open rear sling/lightening window, and thick canted rubber pad
 *
 * Handles returned by buildWeapon() — all null-safe for WeaponSystem:
 *   root, flashGroup, flashMats, muzzleLocal (0, 0.02, -0.88), magazine:null,
 *   spareMagazine:null, bolt:null, charging:null, trigger, reticle:null,
 *   sightLocal (ghost-ring aperture), barrels:null, pump, rocket:null
 */
import * as THREE from 'three';
import {
  add, box, cyl, CZ, HEXBOLT, PROF, PROF_HOLE, RING, rounded,
  canvasTexture, createFlashRig, createGloveMaterials, makeFlashTexture, makePolymerTexture,
} from './artkit.js';
import { buildGlovedHands } from './hands.js';
import {
  createAlloyMaterial, createMetalMaterial, createSoftPbr, createSteelPbr, dressSoft,
} from './pbr-detail.js';

/** Catalog / model-viewer metadata (CONTRACT §5). */
export const meta = {
  id: 'weapon-shotgun',
  weaponId: 'shotgun',
  kind: 'weapon',
  group: 'weapon',
  label: 'SG-12 · 12 号泵动霰弹枪',
  poses: ['bare', 'held'],
  defaultPose: 'bare',
  lift: true,
};

// ---------------------------------------------------------------------------
// Local geometry helper: smooth multi-segment beveled polymer extrusion
// ---------------------------------------------------------------------------

/**
 * Smoothly beveled side-profile extrusion for injection-molded polymer & rubber
 * furniture (cheek rest, contoured forend, tactical pistol grip, recoil buttpad).
 * Rescales extruded UVs into consistent millimeter density so fine micro-stipple
 * never stretches into coarse blotches.
 */
function smoothProf(pts, width, mat, bevel = 0.008, bevelSegments = 3, uvScale = 3.5) {
  const bevelSize = Math.max(0.0018, Math.min(bevel, width * 0.36));
  const shape = new THREE.Shape();
  pts.forEach(([z, y], i) => {
    if (i === 0) shape.moveTo(-z, y);
    else shape.lineTo(-z, y);
  });
  shape.closePath();
  const depth = Math.max(0.004, width - 2 * bevelSize);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments,
    curveSegments: 2,
  });
  geo.translate(0, 0, -depth / 2);
  geo.rotateY(Math.PI / 2);
  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
    }
    uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// ---------------------------------------------------------------------------
// Subtle laser-etched receiver serial strip (low-contrast satin silver)
// ---------------------------------------------------------------------------

function makeSerialEtchTexture(text = 'SG-12 // 12GA 3" MAG', serial = 'SN 1014-8842') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 96);
  ctx.fillStyle = 'rgba(206, 214, 222, 0.48)';
  ctx.font = '600 28px "Consolas", "Segoe UI", monospace';
  ctx.fillText(text, 10, 38);
  ctx.fillStyle = 'rgba(188, 198, 208, 0.38)';
  ctx.font = '500 24px "Consolas", "Segoe UI", monospace';
  ctx.fillText(serial, 10, 76);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeMicroDotsTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 32);
  ctx.fillStyle = 'rgba(208, 216, 224, 0.50)';
  ctx.font = '700 19px "Consolas", monospace';
  ctx.fillText('M1014-04471', 8, 23);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------------------------------------------------------------------------
// Materials — cool-slate military parkerized gunmetal & matte tactical polymer
// ---------------------------------------------------------------------------

/** Every material (and procedural texture) needed by the shotgun and gloves. */
export function createMaterials() {
  const steelPbr = createSteelPbr({ seed: 7401, repeatX: 3, repeatY: 2, base: '#d0d7df', roughPeak: 0.54 });
  const softPbr = createSoftPbr({ seed: 7402, repeatX: 8, repeatY: 8, stipple: 0.55, normalScale: 0.06 });
  const polymerMap = canvasTexture(makePolymerTexture({ base: '#252b31', speckles: 4800 }), { repeatX: 6, repeatY: 6 });

  // Matte-satin parkerized cold-forged barrel & magazine tube steel (cool slate)
  const matBarrel = createMetalMaterial(steelPbr, {
    tint: 0x3b4249, metalness: 0.78, roughness: 0.54, clearcoat: 0.03, clearcoatRoughness: 0.42,
    envMapIntensity: 0.72, normalScale: 0.06, edgeWear: 0.14, bareColor: 0x707a84, heatTint: 0.03, roughMin: 0.32,
  });
  // Matte manganese-phosphate / Type-III anodized receiver, sights, buffer tube & clamp
  const matSteelDark = createMetalMaterial(steelPbr, {
    tint: 0x414850, metalness: 0.68, roughness: 0.60, clearcoat: 0.015, clearcoatRoughness: 0.48,
    envMapIntensity: 0.62, normalScale: 0.06, edgeWear: 0.16, bareColor: 0x76808a, roughMin: 0.34,
  });
  // Slightly lighter satin machined steel (bolt carrier, lifter, pins, knurling)
  const matSteel = createMetalMaterial(steelPbr, {
    tint: 0x626b74, metalness: 0.84, roughness: 0.46, clearcoat: 0.04, clearcoatRoughness: 0.36,
    envMapIntensity: 0.80, normalScale: 0.06, edgeWear: 0.16, bareColor: 0x949ea8, roughMin: 0.26,
  });
  // Muted stainless hardware accents (micro pins, sight screws)
  const matChrome = createMetalMaterial(steelPbr, {
    tint: 0x7e8790, metalness: 0.88, roughness: 0.40, clearcoat: 0.04, clearcoatRoughness: 0.34,
    envMapIntensity: 0.84, normalScale: 0.05, edgeWear: 0.14, bareColor: 0xaab4be, roughMin: 0.24,
  });
  // Smooth matte cool-charcoal glass-filled nylon polymer (forend, cheek rest, stock frame)
  const matPolymer = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x2a3036, map: polymerMap, metalness: 0.04, roughness: 0.78, envMapIntensity: 0.24,
  }), softPbr, { normalScale: 0.04 });
  // Deep matte charcoal-black polymer & recessed pockets (rib valleys, stock rail, bore)
  const matBlack = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x13161a, map: polymerMap, metalness: 0.03, roughness: 0.84, envMapIntensity: 0.18,
  }), softPbr, { normalScale: 0.035 });
  // Matte vulcanized tactical jet-black rubber (pistol grip overmold, ribs, recoil buttpad)
  const matRubber = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x121518, map: polymerMap, metalness: 0.02, roughness: 0.90, envMapIntensity: 0.16,
  }), softPbr, { normalScale: 0.05 });
  // Restrained dark gunmetal alloy accent (kept for hands.js compatibility + subtle safety band)
  const matAccent = createAlloyMaterial(steelPbr, {
    color: 0x6e2b25, metalness: 0.45, roughness: 0.50, clearcoat: 0.04, envMapIntensity: 0.6, bareColor: 0x945852,
  });
  // Crisp off-white / pale tritium 3-dot aiming reference for iron sights
  const matSightDot = new THREE.MeshStandardMaterial({
    color: 0xe8f2ea, emissive: 0x2d4636, emissiveIntensity: 0.45, metalness: 0.05, roughness: 0.28,
  });

  matBarrel.name = 'barrel';
  matSteelDark.name = 'steelDark';
  matSteel.name = 'steel';
  matChrome.name = 'chrome';
  matPolymer.name = 'polymer';
  matBlack.name = 'black';
  matRubber.name = 'rubber';
  matAccent.name = 'accent';
  matSightDot.name = 'sightDot';

  return {
    matBarrel, matSteelDark, matSteel, matChrome, matPolymer, matBlack, matRubber, matAccent, matSightDot,
    ...createGloveMaterials({
      glove: 0x3b3e42,
      palm: 0x484b50,
      dark: 0x1f2225,
      sleeve: 0x26292d,
      gloveRoughness: 0.90,
    }),
  };
}

// ---------------------------------------------------------------------------
// Held-pose hand mounts (aligned cleanly to ribbed pistol grip & pump forend)
// ---------------------------------------------------------------------------

const SHOTGUN_HANDS = {
  // Right hand grips the 21°-swept tactical pistol grip below the beavertail tang
  right: {
    position: [0.024, -0.155, 0.220],
    rotation: [0.28, 0.28, 0.04],
    sleeve: {
      points: [
        [0.033, -0.172, 0.236],
        [0.094, -0.292, 0.402],
        [0.166, -0.434, 0.620],
        [0.218, -0.566, 0.835],
      ],
      rWrist: 0.040,
      rElbow: 0.054,
    },
  },
  // Left hand grips the ribbed polymer pump forend (rides pump.position.z on cycle)
  left: {
    position: [-0.042, -0.055, -0.530],
    rotation: [0.03, 0.04, -0.22],
    sleeve: {
      points: [
        [-0.056, -0.072, -0.504],
        [-0.142, -0.220, -0.314],
        [-0.230, -0.386, -0.064],
        [-0.294, -0.566, 0.194],
      ],
      rWrist: 0.040,
      rElbow: 0.054,
    },
  },
};

/** Both armored Nanosuit hands + forearms for the SG-12 held pose. */
export function buildHands({ mats = createMaterials() } = {}) {
  return buildGlovedHands({
    mats: {
      glove: mats.matGlove,
      glovePalm: mats.matGlovePalm,
      gloveDark: mats.matGloveDark,
      sleeve: mats.matSleeve,
      accent: mats.matAccent,
    },
    right: SHOTGUN_HANDS.right,
    left: SHOTGUN_HANDS.left,
  });
}

// ---------------------------------------------------------------------------
// Bare weapon — Benelli M4 / M1014 tactical silhouette
// ---------------------------------------------------------------------------

const BORE_Y = 0.020;
const MAG_Y = -0.024;
const STOCK_TILT = 0.213; // ~12.2° downward slope along +Z matching reference buffer tube

/**
 * The complete tactical shotgun without hands, in held-frame coordinates.
 *
 * @param {{ mats?: object, muzzleLight?: THREE.PointLight|null }} [opts]
 */
export function buildWeapon({ mats = createMaterials(), muzzleLight = null } = {}) {
  const {
    matBarrel, matSteelDark, matSteel, matChrome, matPolymer, matBlack, matRubber, matAccent, matSightDot,
  } = mats;

  const root = new THREE.Group();
  root.name = 'weaponRoot';

  // ================================ BARREL ==================================
  // Heavy smooth parkerized tactical barrel (z -0.870 .. -0.175, seated into receiver)
  add(root, CZ(0.0184, 0.0195, 0.695, matBarrel, 24), 0, BORE_Y, -0.5225);
  // Subtle muzzle choke crown step + recessed hollow 12-gauge bore liner
  add(root, CZ(0.0176, 0.0185, 0.010, matBarrel, 24), 0, BORE_Y, -0.869);
  add(root, RING(0.0156, 0.0024, matSteelDark, 8, 24), 0, BORE_Y, -0.871);
  // Hollow dark inner bore wall (open cylinder + recessed inner backing disc)
  add(root, CZ(0.0136, 0.0136, 0.055, matBlack, 20, true), 0, BORE_Y, -0.844);
  const bore = add(root, new THREE.Mesh(new THREE.CircleGeometry(0.0135, 20), matBlack), 0, BORE_Y, -0.818, 0, Math.PI, 0);
  bore.name = 'shotgun-bore';
  // Barrel-to-receiver seating collar & stepped gas-ring shoulder
  add(root, CZ(0.0214, 0.0218, 0.022, matSteelDark, 22), 0, BORE_Y, -0.198);

  // ======================== FRONT WINGED RAMP SIGHT =========================
  // Sleek low-profile Benelli M4 barrel clamp & angled ramp front sight (peak y = 0.065)
  add(root, CZ(0.0204, 0.0206, 0.084, matSteelDark, 22), 0, BORE_Y, -0.804);
  add(root, PROF([
    [-0.844, 0.032], [-0.842, 0.044], [-0.808, 0.044],
    [-0.744, 0.036], [-0.744, 0.030], [-0.844, 0.030],
  ], 0.020, matSteelDark, 0.0018), 0, 0, 0);
  // Crisp angular twin protective winged sight ears flanking the central blade
  for (const sx of [-1, 1]) {
    add(root, PROF([
      [-0.841, 0.040], [-0.835, 0.064], [-0.818, 0.065],
      [-0.802, 0.058], [-0.768, 0.044], [-0.752, 0.038], [-0.841, 0.038],
    ], 0.0036, matSteelDark, 0.0012), sx * 0.0092, 0, 0);
  }
  // Center front sight blade (tip at y = 0.065, dead level with rear ghost-ring center!)
  add(root, box(0.0032, 0.022, 0.0085, matSteelDark), 0, 0.054, -0.824);
  // Subtle white/tritium front aiming dot on shooter-facing (+Z) blade face
  add(root, box(0.0026, 0.0028, 0.0014, matSightDot), 0, 0.0615, -0.819);
  // Transverse sight mounting roll pin
  add(root, cyl(0.0022, 0.0022, 0.022, matSteel, 10), 0, 0.040, -0.822, 0, 0, Math.PI / 2);

  // ======================== UNDER-BARREL MAGAZINE TUBE ======================
  // Main magazine tube (z -0.798 .. -0.175, tucked cleanly beneath barrel)
  add(root, CZ(0.0170, 0.0170, 0.625, matBarrel, 22), 0, MAG_Y, -0.487);
  // Smooth stepped magazine extension nose cap (z -0.828 .. -0.786)
  add(root, CZ(0.0156, 0.0166, 0.042, matSteelDark, 22), 0, MAG_Y, -0.807);
  add(root, RING(0.0148, 0.0016, matSteelDark, 6, 20), 0, MAG_Y, -0.827);
  add(root, CZ(0.0055, 0.0055, 0.004, matBlack, 14), 0, MAG_Y, -0.828);
  // Knurled magazine retainer nut / collar (z -0.786 .. -0.734)
  add(root, CZ(0.0204, 0.0204, 0.048, matSteelDark, 22), 0, MAG_Y, -0.761);
  add(root, CZ(0.0188, 0.0204, 0.006, matSteelDark, 22), 0, MAG_Y, -0.787);
  add(root, CZ(0.0204, 0.0188, 0.006, matSteelDark, 22), 0, MAG_Y, -0.735);
  // Crisp longitudinal knurling ribs around magazine retainer nut
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    add(
      root,
      box(0.0020, 0.0020, 0.038, matSteel),
      Math.cos(a) * 0.0202,
      MAG_Y + Math.sin(a) * 0.0202,
      -0.761,
      0,
      0,
      a,
    );
  }
  // Front barrel-to-magazine clamp & gas collar (z -0.742)
  add(root, CZ(0.0210, 0.0210, 0.022, matSteelDark, 22), 0, BORE_Y, -0.742);
  add(root, rounded(0.020, 0.052, 0.022, matSteelDark, 0.004, 2), 0, (BORE_Y + MAG_Y) * 0.5, -0.742);
  add(root, cyl(0.0032, 0.0032, 0.024, matSteel, 10), 0, -0.002, -0.742, 0, 0, Math.PI / 2);
  // Compact hanging front tactical sling swivel bracket (exact reference tab silhouette)
  add(root, rounded(0.009, 0.016, 0.013, matSteelDark, 0.002, 1), 0, -0.047, -0.744);
  add(root, PROF_HOLE([
    [-0.750, -0.051], [-0.738, -0.051], [-0.736, -0.084],
    [-0.743, -0.091], [-0.749, -0.087], [-0.752, -0.070],
  ], [
    [-0.747, -0.060], [-0.741, -0.060], [-0.740, -0.081], [-0.746, -0.081],
  ], 0.010, matSteelDark, 0.0016), 0, 0, 0);
  add(root, cyl(0.0024, 0.0024, 0.013, matSteel, 10), 0, -0.053, -0.744, 0, 0, Math.PI / 2);

  // Mid-gap upper gas-piston / barrel lug rail visible between forend and receiver
  add(root, rounded(0.022, 0.015, 0.165, matSteelDark, 0.0035, 2), 0, -0.002, -0.280);
  add(root, CZ(0.0202, 0.0202, 0.016, matSteelDark, 20), 0, MAG_Y, -0.204);

  // ============================ PUMP / FOREND ===============================
  // Own group at root origin: WeaponSystem slides pump.position.z (+0.075 max).
  // Gap to receiver front (-0.200) is 0.155 units -> zero clipping throughout cycle.
  const pump = new THREE.Group();
  pump.name = 'pump';
  root.add(pump);

  // Front tapered collar meeting the knurled mag nut cleanly (z -0.718 .. -0.682)
  add(pump, CZ(0.0214, 0.0252, 0.036, matPolymer, 22), 0, MAG_Y, -0.700);
  add(pump, CZ(0.0220, 0.0220, 0.008, matSteelDark, 22), 0, MAG_Y, -0.720);

  // Main contoured Benelli M4 forend silhouette (smooth beveled polymer + raised rear shelf)
  add(pump, smoothProf([
    [-0.688, -0.008], [-0.674, 0.003], [-0.448, 0.003], [-0.428, 0.014],
    [-0.358, 0.014], [-0.355, 0.005], [-0.355, -0.054], [-0.368, -0.062],
    [-0.672, -0.061], [-0.688, -0.050],
  ], 0.060, matPolymer, 0.008, 3), 0, 0, 0);

  // Ergonomic rounded lower-mid body belly
  add(pump, rounded(0.064, 0.043, 0.318, matPolymer, 0.014, 3), 0, -0.034, -0.520);
  // Smooth flared rear handguard cuff / hand-stop collar (z -0.434 .. -0.355)
  add(pump, rounded(0.067, 0.057, 0.078, matPolymer, 0.011, 3), 0, -0.026, -0.395);
  // Longitudinal upper cheek index ledge above the ribbed grip zone
  for (const sx of [-1, 1]) {
    add(pump, rounded(0.007, 0.011, 0.244, matPolymer, 0.0025, 2), sx * 0.0305, -0.005, -0.556);
    add(pump, box(0.003, 0.0035, 0.238, matBlack), sx * 0.0322, -0.0125, -0.556);
  }
  // 26 high-density vertical ribbed traction grooves wrapping sides & underside
  const RIB_COUNT = 26;
  for (let i = 0; i < RIB_COUNT; i++) {
    const z = -0.668 + i * 0.0091;
    add(pump, rounded(0.0685, 0.041, 0.0046, matRubber, 0.0014, 1), 0, -0.0365, z);
  }
  // Concealed dual steel slide action bars anchored inside receiver during full stroke
  for (const sx of [-1, 1]) {
    add(pump, box(0.0055, 0.0085, 0.255, matSteelDark), sx * 0.0185, MAG_Y, -0.252);
  }

  // =============================== RECEIVER =================================
  // Sleek low-profile Benelli M4 receiver with 32° sloped rear transition
  add(root, PROF([
    [-0.200, 0.044], [-0.193, 0.049], [0.120, 0.049],
    [0.226, -0.016], [0.228, -0.042], [0.214, -0.054],
    [-0.194, -0.054], [-0.200, -0.048],
  ], 0.062, matSteelDark, 0.0045), 0, 0, 0);

  // Narrower upper beveled shoulder deck (gently crowned matte top roll-off)
  add(root, smoothProf([
    [-0.194, 0.032], [-0.189, 0.051], [0.118, 0.051],
    [0.218, -0.013], [0.216, -0.022], [-0.194, 0.024],
  ], 0.048, matSteelDark, 0.007, 3, 2.0), 0, 0, 0);

  // Front receiver step collar where barrel enters
  add(root, rounded(0.058, 0.092, 0.012, matSteelDark, 0.004, 2), 0, -0.003, -0.198);

  // Left-side receiver micro-details (matching reference view)
  add(root, box(0.0018, 0.0024, 0.345, matBlack), -0.0312, -0.041, -0.020);
  // Three flush precision cross-pins (two trigger-housing pins + rear upper pin)
  for (const [z, y, r] of [[0.024, -0.028, 0.0036], [0.116, -0.028, 0.0036], [0.114, 0.024, 0.0040]]) {
    add(root, cyl(r, r, 0.0642, matSteel, 14), 0, y, z, 0, 0, Math.PI / 2);
  }
  // Subtle low-contrast silver serial number etch on lower rear left receiver
  const serialLeftMat = new THREE.MeshBasicMaterial({
    map: makeMicroDotsTexture(),
    transparent: true, depthWrite: false, opacity: 0.46,
  });
  add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.088, 0.012), serialLeftMat), -0.0316, -0.047, 0.072, 0, -Math.PI / 2, 0).renderOrder = 3;

  // Right-side receiver details (ejection port, bolt carrier, tactical charging handle, bolt release)
  add(root, box(0.005, 0.030, 0.124, matBlack), 0.0298, 0.011, -0.040);
  add(root, rounded(0.006, 0.0045, 0.130, matSteelDark, 0.0015, 1), 0.031, 0.0275, -0.040);
  add(root, rounded(0.006, 0.0045, 0.130, matSteelDark, 0.0015, 1), 0.031, -0.0055, -0.040);
  // Satin machined steel bolt carrier inside ejection port
  add(root, rounded(0.010, 0.023, 0.114, matSteel, 0.002, 1), 0.0275, 0.011, -0.040);
  add(root, box(0.003, 0.0045, 0.070, matSteelDark), 0.0315, 0.015, -0.050);
  // Classic Benelli M4 oversized knurled cylindrical tactical charging handle
  add(root, cyl(0.0046, 0.0046, 0.018, matSteel, 12), 0.037, 0.009, -0.046, 0, 0, Math.PI / 2);
  add(root, cyl(0.0076, 0.0072, 0.026, matSteelDark, 16), 0.054, 0.009, -0.046, 0, 0, Math.PI / 2);
  add(root, RING(0.0076, 0.0011, matSteel, 6, 16), 0.047, 0.009, -0.046, 0, Math.PI / 2, 0);
  add(root, RING(0.0076, 0.0011, matSteel, 6, 16), 0.058, 0.009, -0.046, 0, Math.PI / 2, 0);
  // Oversized round tactical bolt release button below ejection port
  add(root, cyl(0.0080, 0.0086, 0.0065, matSteelDark, 16), 0.0325, -0.025, -0.072, 0, 0, Math.PI / 2);
  add(root, cyl(0.0054, 0.0054, 0.0078, matSteel, 14), 0.0332, -0.025, -0.072, 0, 0, Math.PI / 2);
  // Subtle right-side model laser etch
  const etchRightMat = new THREE.MeshBasicMaterial({
    map: makeSerialEtchTexture('SG-12 // 12GA 3" MAG', 'M4 TACTICAL'),
    transparent: true, depthWrite: false, opacity: 0.38,
  });
  add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.105, 0.020), etchRightMat), 0.0316, -0.024, 0.062, 0, Math.PI / 2, 0).renderOrder = 3;

  // Underside loading port recess + brushed steel shell elevator / lifter fork
  add(root, box(0.036, 0.007, 0.136, matBlack), 0, -0.0535, -0.078);
  add(root, rounded(0.028, 0.006, 0.120, matSteel, 0.002, 1), 0, -0.0515, -0.074, 0.045, 0, 0);

  // ============================= REAR GHOST RING ============================
  // Low stepped receiver sight saddle (z +0.026 .. +0.122)
  add(root, rounded(0.030, 0.010, 0.096, matSteelDark, 0.0022, 2), 0, 0.053, 0.074);
  add(root, rounded(0.026, 0.007, 0.056, matSteelDark, 0.002, 2), 0, 0.058, 0.092);
  add(root, HEXBOLT(0.0028, 0.0022, matChrome), 0, 0.059, 0.042);
  // Swept curved protective ghost-ring sight ears (matching Benelli M4 profile)
  for (const sx of [-1, 1]) {
    add(root, PROF([
      [0.042, 0.054], [0.074, 0.063], [0.095, 0.080], [0.107, 0.085],
      [0.118, 0.084], [0.123, 0.076], [0.123, 0.053],
    ], 0.0040, matSteelDark, 0.0014), sx * 0.0140, 0, 0);
  }
  // Hollow ghost-ring aperture centered at y = 0.065 (DEAD LEVEL with front sight blade!)
  add(root, box(0.007, 0.009, 0.006, matSteelDark), 0, 0.055, 0.108);
  add(root, RING(0.0105, 0.0022, matSteelDark, 8, 22), 0, 0.065, 0.108);
  // Subtle dual rear aiming reference dots flanking the ghost-ring aperture (+Z face)
  for (const sx of [-1, 1]) {
    add(root, box(0.0022, 0.0022, 0.0014, matSightDot), sx * 0.0105, 0.065, 0.1104);
  }
  // Right-side windage adjustment drum
  add(root, cyl(0.0052, 0.0052, 0.008, matSteel, 14), 0.018, 0.062, 0.104, 0, 0, Math.PI / 2);
  const sightLocal = new THREE.Vector3(0, 0.065, 0.108);

  // ========================= TRIGGER GROUP & GRIP ===========================
  // Trigger housing deck tucked under rear receiver
  add(root, rounded(0.036, 0.022, 0.144, matPolymer, 0.004, 2), 0, -0.057, 0.078);
  // Compact rounded tactical trigger guard loop (PROF_HOLE)
  add(root, PROF_HOLE([
    [0.005, -0.050], [0.150, -0.050], [0.150, -0.086], [0.132, -0.099],
    [0.052, -0.099], [0.025, -0.086], [0.005, -0.060],
  ], [
    [0.028, -0.060], [0.132, -0.060], [0.132, -0.082],
    [0.118, -0.090], [0.058, -0.090], [0.036, -0.080],
  ], 0.024, matPolymer, 0.0025), 0, 0, 0);

  // Curved matte steel tactical trigger (`trigger` handle pivots on fire)
  const trigger = new THREE.Group();
  trigger.name = 'trigger';
  trigger.position.set(0, -0.060, 0.098);
  root.add(trigger);
  add(trigger, rounded(0.0068, 0.016, 0.0062, matSteelDark, 0.0016, 1), 0, -0.008, 0.002, 0.22);
  add(trigger, rounded(0.0066, 0.014, 0.0058, matSteelDark, 0.0016, 1), 0, -0.020, -0.002, -0.20);

  // Cross-bolt tactical safety behind trigger guard (stealth dark steel on left; subtle fire ring on right)
  add(root, cyl(0.0050, 0.0050, 0.038, matSteelDark, 14), 0, -0.069, 0.132, 0, 0, Math.PI / 2);
  add(root, cyl(0.0052, 0.0052, 0.0028, matAccent, 14), 0.0180, -0.069, 0.132, 0, 0, Math.PI / 2);

  // Benelli M4 tactical pistol grip: 21° ergonomic sweep, crisp beavertail spur & deep horizontal ribs
  add(root, smoothProf([
    [0.144, -0.046], [0.246, -0.046], [0.284, -0.074], [0.288, -0.086],
    [0.252, -0.091], [0.236, -0.104], [0.278, -0.210], [0.266, -0.225],
    [0.178, -0.239], [0.168, -0.230], [0.180, -0.214], [0.156, -0.104],
    [0.144, -0.084],
  ], 0.042, matRubber, 0.007, 3), 0, 0, 0);
  // Upper polymer receiver-to-grip mounting saddle collar
  add(root, rounded(0.048, 0.036, 0.098, matPolymer, 0.007, 2), 0, -0.064, 0.194);
  // 12 crisp deeply-grooved horizontal traction ribs wrapping front & flanks of pistol grip
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const y = -0.106 - t * 0.108;
    const z = 0.197 + t * 0.037;
    const depth = 0.073 + Math.sin(t * Math.PI) * 0.007;
    add(root, rounded(0.0465, 0.0048, depth, matPolymer, 0.0015, 1), 0, y, z, 0.19, 0, 0);
  }
  // Subtle rounded polymer baseplate cap at grip heel
  add(root, rounded(0.039, 0.009, 0.086, matPolymer, 0.003, 1), 0, -0.231, 0.224, 0.18, 0, 0);

  // ==================== COLLAPSIBLE TACTICAL STOCK ==========================
  // 1. Sloped cylindrical steel recoil / buffer tube (12.2° downward toward buttpad)
  //    Runs from inside rear receiver tail (0, -0.032, +0.200) to (0, -0.128, +0.644)
  const tubeLen = 0.456;
  const tubeCenterZ = 0.200 + Math.cos(STOCK_TILT) * (tubeLen * 0.5);
  const tubeCenterY = -0.032 - Math.sin(STOCK_TILT) * (tubeLen * 0.5);
  add(root, CZ(0.0170, 0.0170, tubeLen, matSteelDark, 22), 0, tubeCenterY, tubeCenterZ, STOCK_TILT, 0, 0);
  // Receiver rear stock-tube nut / mounting boss
  add(root, CZ(0.0216, 0.0200, 0.024, matSteelDark, 20), 0, -0.038, 0.228, STOCK_TILT, 0, 0);

  // 2. Telescoping stock outer polymer sleeve wrapping rear 62% of buffer tube
  const sleeveLen = 0.276;
  const sleeveStart = 0.166; // starts at z ≈ +0.362, leaving clean exposed buffer tube gap
  const sleeveMid = sleeveStart + sleeveLen * 0.5;
  const sleeveZ = 0.200 + Math.cos(STOCK_TILT) * sleeveMid;
  const sleeveY = -0.032 - Math.sin(STOCK_TILT) * sleeveMid;
  add(root, CZ(0.0218, 0.0230, sleeveLen, matBlack, 20), 0, sleeveY, sleeveZ, STOCK_TILT, 0, 0);
  // Front stepped bevel collar of telescoping sleeve
  const sleeveFrontZ = 0.200 + Math.cos(STOCK_TILT) * sleeveStart;
  const sleeveFrontY = -0.032 - Math.sin(STOCK_TILT) * sleeveStart;
  add(root, CZ(0.0196, 0.0220, 0.012, matSteelDark, 20), 0, sleeveFrontY, sleeveFrontZ, STOCK_TILT, 0, 0);

  // 3. Lower telescoping rail + rear buttstock spine & sling window (clean matte black frame)
  add(root, PROF_HOLE([
    [0.362, -0.072], [0.626, -0.038], [0.646, -0.040], [0.630, -0.232],
    [0.614, -0.226], [0.562, -0.152], [0.364, -0.104], [0.360, -0.086],
  ], [
    [0.548, -0.128], [0.614, -0.138], [0.606, -0.192], [0.570, -0.150],
  ], 0.028, matBlack, 0.0028), 0, 0, 0);

  // Sleek lower guide rail rib along the telescoping underside
  const railLen = 0.206;
  const railMid = 0.274;
  const railZ = 0.200 + Math.cos(STOCK_TILT) * railMid;
  const railY = -0.032 - Math.sin(STOCK_TILT) * railMid - 0.022;
  add(root, rounded(0.033, 0.016, railLen, matBlack, 0.003, 2), 0, railY, railZ, STOCK_TILT, 0, 0);
  // Vertical sling slot bar inside the rear skeletal window
  add(root, rounded(0.020, 0.044, 0.006, matSteelDark, 0.002, 1), 0, -0.158, 0.598, 0.14, 0, 0);

  // 4. Benelli M4 rectangular side position-lock latch housing & push-button
  const latchT = 0.266;
  const latchZ = 0.200 + Math.cos(STOCK_TILT) * latchT;
  const latchY = -0.032 - Math.sin(STOCK_TILT) * latchT - 0.006;
  add(root, rounded(0.046, 0.034, 0.030, matPolymer, 0.0035, 2), 0, latchY, latchZ, STOCK_TILT, 0, 0);
  add(root, rounded(0.048, 0.016, 0.018, matBlack, 0.0025, 1), 0, latchY - 0.006, latchZ, STOCK_TILT, 0, 0);
  add(root, cyl(0.0068, 0.0068, 0.052, matSteelDark, 14), 0, latchY - 0.005, latchZ, 0, 0, Math.PI / 2);
  add(root, cyl(0.0046, 0.0046, 0.054, matSteel, 12), 0, latchY - 0.005, latchZ, 0, 0, Math.PI / 2);
  // Recessed locking track plate just behind latch
  add(root, rounded(0.036, 0.012, 0.090, matSteelDark, 0.0025, 1), 0, latchY - 0.018, latchZ + 0.056, STOCK_TILT, 0, 0);

  // 5. Sleek single-piece curved-belly wedge cheek rest (comb) — arched polymer dome!
  //    Pointed front nose floats cleanly over buffer tube; rounded dome top eliminates
  //    any flat specular plank, and curved lower lobe hugs the tube cleanly above rail.
  add(root, smoothProf([
    [0.326, -0.002], [0.478, -0.015], [0.624, -0.035], [0.630, -0.046],
    [0.622, -0.098], [0.592, -0.114], [0.544, -0.111], [0.492, -0.091],
    [0.454, -0.063], [0.414, -0.038], [0.364, -0.020], [0.326, -0.010],
  ], 0.048, matPolymer, 0.0165, 5, 4.0), 0, 0, 0);

  // 6. Thick canted vulcanized rubber recoil buttpad + polymer backing plate
  add(root, smoothProf([
    [0.622, -0.033], [0.646, -0.036], [0.628, -0.236], [0.608, -0.230],
  ], 0.045, matBlack, 0.004, 2), 0, 0, 0);
  add(root, smoothProf([
    [0.640, -0.034], [0.686, -0.042], [0.682, -0.088], [0.668, -0.180],
    [0.658, -0.236], [0.646, -0.244], [0.622, -0.238], [0.628, -0.178],
    [0.638, -0.095],
  ], 0.049, matRubber, 0.007, 3), 0, 0, 0);
  // Subtle horizontal shock-absorption ribs on the rear face of the rubber buttpad
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const y = -0.062 - t * 0.150;
    const z = 0.682 - t * 0.026;
    add(root, rounded(0.043, 0.0065, 0.0075, matBlack, 0.002, 1), 0, y, z, 0.16, 0, 0);
  }

  // ============================ MUZZLE FLASH RIG ============================
  const muzzleLocal = new THREE.Vector3(0, BORE_Y, -0.88);
  const { flashGroup, flashMats } = createFlashRig({
    parent: root,
    muzzleLocal,
    muzzleLight,
    size: 1.15,
    color: 0xffb45a,
    coreColor: 0xfff0c0,
    coneColor: 0xffa14a,
    jets: 2,
    flashTex: makeFlashTexture(),
  });

  return {
    root,
    mats,
    flashGroup,
    flashMats,
    muzzleLocal,
    magazine: null,
    spareMagazine: null,
    bolt: null,
    charging: null,
    trigger,
    reticle: null,
    sightLocal,
    barrels: null,
    pump,
    rocket: null,
    muzzleLight,
  };
}
