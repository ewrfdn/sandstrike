/**
 * M-77 gatling — first-person weapon module (multi-weapon pass).
 *
 * Same contract as `vxr7.js` (CONTRACT §5):
 *   createMaterials()                    procedural textures/materials + glove set
 *   buildWeapon({ mats, muzzleLight })   bare receiver + rotating barrel cluster
 *   buildHands({ mats })                 gloved hands + forearms (hands.js)
 *
 * Weapon space = held frame: muzzle points -Z, +Y up, +X right; root children
 * use raw held-frame units (runtime applies the 0.60 heldScale).
 *
 * The six barrels live in the `barrels` group whose local -Z axis is the bore
 * axis (0, 0): `barrels.rotation.z` is the spin the WeaponSystem drives.  The
 * static receiver / front bearing / feed system wrap around it, so the spinning
 * cluster is visibly concentric and every barrel stays parallel to the bore.
 *
 * Handles returned by buildWeapon() — all null-safe for WeaponSystem:
 *   root, flashGroup, flashMats, muzzleLocal (0, 0, -1.02), magazine (ammo box
 *   group used by the reload animation), spareMagazine (hidden replacement box),
 *   bolt:null, charging:null, trigger, reticle, sightLocal, barrels,
 *   pump:null, rocket:null
 */
import * as THREE from 'three';
import {
  add, boltRow, box, CZ, HEXBOLT, PROF, PROF_HOLE, RING, rounded, TUBE,
  canvasTexture, createFlashRig, createGloveMaterials, makeCanvasTexture, makeFlashTexture,
  makeHazardTexture, makeLabelTexture, makePolymerTexture,
} from './artkit.js';
import { buildGlovedHands } from './hands.js';
import {
  createAlloyMaterial, createMetalMaterial, createSoftPbr, createSteelPbr, dressSoft,
} from './pbr-detail.js';

/** Catalog / model-viewer metadata (CONTRACT §5). */
export const meta = {
  id: 'weapon-gatling',
  weaponId: 'gatling',
  kind: 'weapon',
  group: 'weapon',
  label: 'M-77 · 6 管加特林机枪',
  poses: ['bare', 'held'],
  defaultPose: 'bare',
  lift: true,
};

/** Barrel cluster geometry constants (all in held-frame units). */
const CLUSTER_R = 0.058; // radius of the ring the six barrels sit on
const BARREL_R = 0.0155;
const BARREL_FRONT = -0.96; // muzzle face of the barrel tubes
const BARREL_BACK = -0.075; // buried inside the gearbox
const BARREL_LEN = BARREL_BACK - BARREL_FRONT;

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

/** Every material (and procedural texture) needed by the gun and its gloves. */
export function createMaterials() {
  // Multi-tier satin ordnance steel finishes: restrained matte-satin rotary
  // barrels, milled armour plates, dark parkerized gearbox, and brushed fasteners.
  const steelPbr = createSteelPbr({ seed: 7201, repeatX: 3, repeatY: 2, base: '#dce1e5', roughPeak: 0.46 });
  const softPbr = createSoftPbr({ seed: 7202, repeatX: 3, repeatY: 3, normalScale: 0.24 });
  const polymerMap = canvasTexture(makePolymerTexture({ base: '#393f37' }), { repeatX: 3, repeatY: 3 });
  const canvasMap = canvasTexture(makeCanvasTexture({ base: '#565941' }), { repeatX: 3, repeatY: 2 });
  const hazardTex = makeHazardTexture();

  const matBarrel = createMetalMaterial(steelPbr, {
    tint: 0x5d656d, metalness: 0.9, roughness: 0.4, clearcoat: 0.1, clearcoatRoughness: 0.32,
    envMapIntensity: 1.06, normalScale: 0.08, edgeWear: 0.22, bareColor: 0x9aa2aa, heatTint: 0.12, roughMin: 0.22,
  });
  // Dynamic barrel heat material: WeaponSystem ramps emissiveIntensity during
  // sustained 2400 RPM bursts so the spinning muzzle tips glow red-orange hot.
  const matBarrelHot = createMetalMaterial(steelPbr, {
    tint: 0x626870, metalness: 0.88, roughness: 0.38, clearcoat: 0.1, clearcoatRoughness: 0.3,
    envMapIntensity: 1.06, normalScale: 0.08, edgeWear: 0.22, bareColor: 0xa2aab2, heatTint: 0.18, roughMin: 0.22,
  });
  matBarrelHot.emissive = new THREE.Color(0xff420a);
  matBarrelHot.emissiveIntensity = 0;
  const matSteel = createMetalMaterial(steelPbr, {
    tint: 0x8d9298, metalness: 0.9, roughness: 0.42, clearcoat: 0.08, clearcoatRoughness: 0.34,
    envMapIntensity: 1.05, normalScale: 0.09, edgeWear: 0.24, bareColor: 0xb0b6bc, roughMin: 0.22,
  });
  const matSteelDark = createMetalMaterial(steelPbr, {
    tint: 0x54595f, metalness: 0.88, roughness: 0.46, clearcoat: 0.08, clearcoatRoughness: 0.34,
    envMapIntensity: 1.02, normalScale: 0.09, edgeWear: 0.24, bareColor: 0x8c9298, roughMin: 0.23,
  });
  const matChrome = createMetalMaterial(steelPbr, {
    tint: 0xb8c2cc, metalness: 0.94, roughness: 0.36, clearcoat: 0.08, clearcoatRoughness: 0.28,
    envMapIntensity: 1.08, normalScale: 0.07, edgeWear: 0.2, bareColor: 0xd0d9e2, roughMin: 0.2,
  });
  const matBlack = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x262a2d, map: polymerMap, metalness: 0.06, roughness: 0.7, envMapIntensity: 0.4,
  }), softPbr, { normalScale: 0.14 });
  const matPolymer = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x454b40, map: polymerMap, metalness: 0.05, roughness: 0.78, envMapIntensity: 0.34,
  }), softPbr, { normalScale: 0.16 });
  const matCanvas = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x83866a, map: canvasMap, metalness: 0.04, roughness: 0.9, envMapIntensity: 0.3,
  }), softPbr, { normalScale: 0.14 });
  const matRubber = new THREE.MeshStandardMaterial({ color: 0x1c1e20, metalness: 0.04, roughness: 0.92 });
  const matAccent = createAlloyMaterial(steelPbr, {
    color: 0xc46c26, metalness: 0.82, roughness: 0.38, clearcoat: 0.08, envMapIntensity: 1.02,
    bareColor: 0xdfc09a, heatTint: 0.1,
  });
  const matBrass = createAlloyMaterial(steelPbr, {
    color: 0xd8a852, metalness: 0.96, roughness: 0.34, clearcoat: 0.1, envMapIntensity: 1.1, bareColor: 0xeee0b8,
  });
  const matHazard = new THREE.MeshStandardMaterial({
    map: hazardTex, color: 0xb9b9b9, metalness: 0.18, roughness: 0.52, envMapIntensity: 0.6,
  });
  const matGlass = new THREE.MeshPhysicalMaterial({
    color: 0xcfe8f2, metalness: 0, roughness: 0.12, transparent: true, opacity: 0.1,
    depthWrite: false, side: THREE.DoubleSide, clearcoat: 0.5, envMapIntensity: 1.05,
  });
  const matGlow = new THREE.MeshBasicMaterial({
    color: 0xff8a2e, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false,
  });
  const matGlowSoft = new THREE.MeshBasicMaterial({
    color: 0xff9a4a, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  });

  matBarrel.name = 'barrel';
  matBarrelHot.name = 'barrelHot';
  matSteel.name = 'steel';
  matSteelDark.name = 'steelDark';
  matChrome.name = 'chrome';
  matBlack.name = 'black';
  matPolymer.name = 'polymer';
  matCanvas.name = 'canvas';
  matRubber.name = 'rubber';
  matAccent.name = 'accent';
  matBrass.name = 'brass';
  matHazard.name = 'hazard';
  matGlass.name = 'glass';
  matGlow.name = 'glow';
  matGlowSoft.name = 'glowSoft';

  return {
    matBarrel, matBarrelHot, matSteel, matSteelDark, matChrome, matBlack, matPolymer, matCanvas, matRubber, matAccent,
    matBrass, matHazard, matGlass, matGlow, matGlowSoft,
    ...createGloveMaterials({
      glove: 0x4c4636,
      palm: 0x695a41,
      dark: 0x23221c,
      sleeve: 0x2e2d23,
      gloveRoughness: 0.94,
    }),
  };
}

// ---------------------------------------------------------------------------
// Held-pose hand mounts
// ---------------------------------------------------------------------------

const GATLING_HANDS = {
  // Right hand wraps the pistol grip under the gearbox; curved muscular elbow
  right: {
    position: [0.042, -0.23, 0.288],
    rotation: [0.16, 0.32, 0.05],
    sleeve: {
      points: [
        [0.056, -0.268, 0.312],
        [0.145, -0.328, 0.448],
        [0.250, -0.415, 0.635],
        [0.288, -0.545, 0.885],
      ],
      rWrist: 0.048,
      rElbow: 0.066,
    },
  },
  // Left hand wraps the tall front grip housing under the barrel bearing with bent elbow
  left: {
    position: [-0.047, -0.158, -0.455],
    rotation: [0.02, 0.04, 0.12],
    sleeve: {
      points: [
        [-0.072, -0.192, -0.422],
        [-0.188, -0.275, -0.275],
        [-0.305, -0.378, -0.065],
        [-0.365, -0.525, 0.235],
      ],
      rWrist: 0.048,
      rElbow: 0.066,
    },
  },
};

/** Both gloved hands + forearm sleeves for the gatling held pose. */
export function buildHands({ mats = createMaterials() } = {}) {
  return buildGlovedHands({
    mats: {
      glove: mats.matGlove,
      glovePalm: mats.matGlovePalm,
      gloveDark: mats.matGloveDark,
      sleeve: mats.matSleeve,
      accent: mats.matAccent,
    },
    right: GATLING_HANDS.right,
    left: GATLING_HANDS.left,
  });
}

// ---------------------------------------------------------------------------
// Bare weapon
// ---------------------------------------------------------------------------

/**
 * Build the ammo box itself (also used for the hidden spare magazine).
 * @returns {THREE.Group}
 */
function buildAmmoBox(mats) {
  const { matPolymer, matSteelDark, matSteel, matChrome = matSteel, matBlack, matHazard, matBrass, matRubber, matAccent } = mats;
  const group = new THREE.Group();
  group.name = 'gatling-ammo-box';
  // body + lid
  add(group, rounded(0.16, 0.19, 0.22, matPolymer, 0.012, 2), 0, 0, 0);
  add(group, rounded(0.168, 0.028, 0.23, matSteelDark, 0.008, 2), 0, 0.105, 0);
  add(group, box(0.15, 0.012, 0.2, matBlack), 0, 0.092, 0);
  // outer hazard panel + stencil label
  const hazardPanel = add(group, new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.11), matHazard), 0.081, -0.02, 0, 0, Math.PI / 2, 0);
  hazardPanel.renderOrder = 2;
  const labelMat = new THREE.MeshBasicMaterial({
    map: makeLabelTexture('M-77', '7.62×51 // 200L', '#ff8a3c'),
    transparent: true, depthWrite: false, toneMapped: false, opacity: 0.78,
  });
  add(group, new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.03), labelMat), 0.0815, 0.06, 0.01, 0, Math.PI / 2, 0).renderOrder = 3;
  // latches, corner caps, carry strap on the lid
  for (const z of [-0.07, 0.07]) {
    add(group, box(0.014, 0.05, 0.03, matChrome), 0.083, 0.075, z);
    add(group, box(0.02, 0.016, 0.02, matAccent), 0.09, 0.085, z);
    add(group, box(0.012, 0.045, 0.026, matChrome), -0.083, 0.075, z);
  }
  add(group, box(0.06, 0.014, 0.026, matRubber), 0, 0.126, 0);
  // visible belt of rounds poking out of the top opening
  for (let i = 0; i < 3; i++) {
    add(group, new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.05, 10), matBrass), -0.04 + i * 0.04, 0.118, 0.055, 0.5, 0, Math.PI / 2);
  }
  return group;
}

/**
 * The complete M-77 without hands, in held-frame coordinates.
 *
 * @param {{ mats?: object, muzzleLight?: THREE.PointLight|null }} [opts]
 * @returns {{ root: THREE.Group, mats: object, flashGroup: THREE.Group,
 *            flashMats: THREE.Material[], muzzleLocal: THREE.Vector3,
 *            magazine: THREE.Group, spareMagazine: THREE.Group,
 *            bolt: null, charging: null, trigger: THREE.Mesh,
 *            reticle: THREE.Mesh, sightLocal: THREE.Vector3,
 *            barrels: THREE.Group, pump: null, rocket: null,
 *            muzzleLight: THREE.PointLight|null }}
 */
export function buildWeapon({ mats = createMaterials(), muzzleLight = null } = {}) {
  const {
    matBarrel = mats.matSteelDark, matBarrelHot = matBarrel, matSteel, matSteelDark, matChrome = matSteel,
    matBlack, matPolymer, matRubber, matAccent, matBrass, matGlass, matGlow, matGlowSoft, matCanvas,
  } = mats;

  const root = new THREE.Group();
  root.name = 'weaponRoot';

  // ========================= ROTATING BARREL CLUSTER =======================
  // Six exposed rotary barrels with high-contrast clamp spiders, asymmetric
  // spin-cue bands and dynamic heat-glowing muzzle sections (`matBarrelHot`).
  const barrels = new THREE.Group();
  barrels.name = 'barrels';
  root.add(barrels);
  const rearLen = 0.60;
  const frontHotLen = BARREL_LEN - rearLen;
  const barrelRearGeo = new THREE.CylinderGeometry(BARREL_R, BARREL_R, rearLen, 14, 1, false);
  barrelRearGeo.rotateX(Math.PI / 2);
  const barrelHotGeo = new THREE.CylinderGeometry(BARREL_R * 1.02, BARREL_R * 1.02, frontHotLen, 14, 1, false);
  barrelHotGeo.rotateX(Math.PI / 2);
  const barrelRearZ = BARREL_BACK - rearLen * 0.5;
  const barrelHotZ = BARREL_FRONT + frontHotLen * 0.5;
  const muzzleCollarGeo = new THREE.CylinderGeometry(0.0195, 0.019, 0.056, 14, 1, false);
  muzzleCollarGeo.rotateX(Math.PI / 2);
  const heatRingGeo = new THREE.TorusGeometry(0.0182, 0.0028, 6, 14);
  const indexBandGeo = new THREE.CylinderGeometry(0.0186, 0.0186, 0.058, 12, 1, false);
  indexBandGeo.rotateX(Math.PI / 2);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const x = Math.cos(a) * CLUSTER_R;
    const y = Math.sin(a) * CLUSTER_R;
    const barrelRear = new THREE.Mesh(barrelRearGeo, matBarrel);
    barrelRear.position.set(x, y, barrelRearZ);
    barrels.add(barrelRear);
    const barrelHot = new THREE.Mesh(barrelHotGeo, matBarrelHot);
    barrelHot.position.set(x, y, barrelHotZ);
    barrels.add(barrelHot);
    const collar = new THREE.Mesh(muzzleCollarGeo, matBarrelHot);
    collar.position.set(x, y, BARREL_FRONT + 0.018);
    barrels.add(collar);
    // Heat-dissipating collars along every barrel + bright asymmetric spin
    // index sleeves on opposing barrels (0 & 3) so rotation reads vividly.
    for (const z of [-0.36, -0.58]) {
      const ring = new THREE.Mesh(heatRingGeo, i % 3 === 0 ? matAccent : matChrome);
      ring.position.set(x, y, z);
      barrels.add(ring);
    }
    if (i === 0 || i === 3) {
      const band = new THREE.Mesh(indexBandGeo, matAccent);
      band.position.set(x, y, -0.47);
      barrels.add(band);
    }
  }
  // Machined rotary barrel-clamp spider discs + central drive axle
  for (const [z, r, thick, mat] of [
    [-0.25, 0.084, 0.022, matSteelDark],
    [-0.50, 0.086, 0.024, matSteel],
    [-0.78, 0.084, 0.024, matSteel],
  ]) {
    add(barrels, CZ(r, r, thick, mat, 22), 0, 0, z);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      add(barrels, HEXBOLT(0.0044, 0.0034, matChrome), Math.cos(a) * 0.066, Math.sin(a) * 0.066, z - thick * 0.52, Math.PI / 2, 0, 0);
      add(barrels, box(0.009, 0.016, thick + 0.006, i % 2 === 0 ? matChrome : matSteelDark),
        Math.cos(a) * (r + 0.002), Math.sin(a) * (r + 0.002), z, 0, 0, a);
    }
  }
  add(barrels, CZ(0.024, 0.024, 0.78, matBarrel, 14), 0, 0, -0.46);
  // High-contrast radial spin fins on the visible mid & rear clamp spiders
  add(barrels, box(0.016, 0.032, 0.032, matAccent), 0, 0.082, -0.50);
  add(barrels, box(0.016, 0.032, 0.032, matAccent), 0, -0.082, -0.50);
  add(barrels, box(0.014, 0.028, 0.028, matAccent), 0.080, 0, -0.78);
  add(barrels, box(0.014, 0.028, 0.028, matAccent), -0.080, 0, -0.78);

  // ============================ GEARBOX / RECEIVER ==========================
  // Streamlined low-profile M134 rotary motor housing so the shooter sees
  // cleanly over the housing straight down all six exposed spinning barrels.
  add(root, rounded(0.168, 0.184, 0.44, matSteelDark, 0.022, 2), 0, -0.012, 0.09);
  // Cylindrical upper electric-drive shroud + slim picatinny rail
  add(root, CZ(0.072, 0.074, 0.34, matSteel, 20), 0, 0.044, 0.07);
  add(root, rounded(0.046, 0.012, 0.19, matSteelDark, 0.004, 2), 0, 0.114, 0.01);
  for (let i = 0; i < 7; i++) {
    add(root, rounded(0.040, 0.009, 0.014, matSteel, 0.002, 1), 0, 0.122, 0.075 - i * 0.022);
  }
  // Rear motor end-cap + armored plate + status ring
  add(root, rounded(0.156, 0.162, 0.028, matSteel, 0.012, 2), 0, -0.010, 0.308);
  add(root, rounded(0.122, 0.124, 0.014, matSteelDark, 0.004, 1), 0, -0.008, 0.324);
  for (const [x, y] of [[-0.062, 0.052], [0.062, 0.052], [-0.062, -0.066], [0.062, -0.066]]) {
    add(root, HEXBOLT(0.005, 0.0038, matChrome), x, y, 0.328, 0, 0, 0);
  }
  // Side armour plates with vents + rivets
  for (const sx of [-1, 1]) {
    add(root, rounded(0.012, 0.132, 0.36, matSteel, 0.004, 1), sx * 0.086, -0.012, 0.065);
    for (let i = 0; i < 5; i++) {
      add(root, box(0.005, 0.010, 0.045, matBlack), sx * 0.093, 0.036, 0.18 - i * 0.058);
    }
    boltRow(root, matChrome, { x: 0.093, y: -0.052, z: -0.065, dz: 0.07, count: 4, side: sx, r: 0.0035 });
  }
  // Front rotary bulkhead collar (barrels emerge openly in full view!)
  add(root, rounded(0.182, 0.186, 0.046, matSteelDark, 0.016, 2), 0, -0.006, -0.145);
  add(root, RING(0.092, 0.011, matChrome, 8, 26), 0, 0, -0.170);

  // Open-top skeletal barrel cradle: twin lower-flank machined guide rods +
  // lower structural rail + open front bearing ring (zero top slab obstructing view!)
  for (const sx of [-1, 1]) {
    add(root, CZ(0.0085, 0.0085, 0.68, matSteel, 10), sx * 0.098, -0.036, -0.50);
    add(root, rounded(0.016, 0.022, 0.036, matSteelDark, 0.003, 1), sx * 0.098, -0.036, -0.18);
  }
  add(root, rounded(0.072, 0.034, 0.44, matSteelDark, 0.008, 2), 0, -0.102, -0.37);
  // Open front barrel bearing rings (low-profile lugs only on bottom/sides so top is unobstructed)
  add(root, RING(0.104, 0.011, matChrome, 8, 26), 0, 0, -0.68);
  add(root, RING(0.098, 0.009, matSteel, 8, 24), 0, 0, -0.86);
  for (const z of [-0.68, -0.86]) {
    add(root, rounded(0.064, 0.042, 0.038, matSteelDark, 0.005, 1), 0, -0.096, z);
    for (const sx of [-1, 1]) {
      add(root, rounded(0.018, 0.024, 0.032, matSteelDark, 0.003, 1), sx * 0.098, -0.036, z);
    }
  }
  add(root, box(0.046, 0.026, 0.34, matSteelDark), 0, -0.106, -0.73);

  // ============================== FRONT GRIP ================================
  // tall polymer grip housing the support hand clamps (left hand mount target)
  add(root, rounded(0.075, 0.115, 0.27, matPolymer, 0.012, 2), 0, -0.165, -0.455);
  add(root, rounded(0.082, 0.026, 0.285, matSteelDark, 0.008, 2), 0, -0.108, -0.455);
  add(root, rounded(0.077, 0.02, 0.27, matRubber, 0.006, 2), 0, -0.222, -0.455);
  for (let i = 0; i < 4; i++) {
    add(root, box(0.078, 0.008, 0.014, matBlack), 0, -0.15 - i * 0.022, -0.36);
  }
  add(root, box(0.006, 0.06, 0.02, matAccent), -0.039, -0.16, -0.4);
  add(root, box(0.006, 0.06, 0.02, matAccent), 0.039, -0.16, -0.4);

  // ============================= PISTOL GRIP ================================
  add(root, PROF([
    [0.22, -0.104], [0.308, -0.108], [0.325, -0.168], [0.312, -0.3],
    [0.278, -0.315], [0.248, -0.302], [0.246, -0.19], [0.216, -0.15],
  ], 0.056, matPolymer, 0.006), 0, 0, 0);
  add(root, box(0.05, 0.1, 0.014, matRubber), 0, -0.235, 0.303, -0.3, 0, 0);
  add(root, box(0.06, 0.02, 0.05, matSteelDark), 0, -0.32, 0.282, 0.08, 0, 0);
  for (let i = 0; i < 3; i++) {
    add(root, HEXBOLT(0.0028, 0.002, matChrome), 0.03, -0.19 - i * 0.036, 0.286 - i * 0.007, 0, 0, Math.PI / 2);
    add(root, HEXBOLT(0.0028, 0.002, matChrome), -0.03, -0.19 - i * 0.036, 0.286 - i * 0.007, 0, 0, Math.PI / 2);
  }
  // trigger housing, guard loop and trigger blade
  add(root, box(0.055, 0.075, 0.12, matSteelDark), 0, -0.13, 0.185);
  add(root, PROF_HOLE([
    [0.135, -0.152], [0.24, -0.152], [0.256, -0.186], [0.246, -0.232],
    [0.19, -0.246], [0.148, -0.232], [0.13, -0.198],
  ], [
    [0.15, -0.168], [0.228, -0.168], [0.238, -0.192], [0.228, -0.222], [0.166, -0.228], [0.148, -0.204],
  ], 0.032, matSteelDark, 0.003), 0, 0, 0);
  const trigger = add(root, rounded(0.01, 0.032, 0.011, matChrome, 0.002, 1), 0, -0.2, 0.19, 0.14);
  add(root, box(0.006, 0.03, 0.017, matAccent), 0.03, -0.15, 0.238, 0, 0, 0.2);

  // ============================ CARRYING HANDLE =============================
  // Sleek low-profile side-offset carry bar so the top sightline over all six
  // spinning rotary barrels stays completely clear from first-person view.
  for (const z of [0.09, 0.24]) {
    add(root, rounded(0.022, 0.058, 0.028, matSteel, 0.006, 2), 0.052, 0.118, z, 0, 0, -0.22);
  }
  add(root, rounded(0.036, 0.028, 0.20, matPolymer, 0.010, 2), 0.060, 0.156, 0.165);
  for (let i = 0; i < 5; i++) {
    add(root, box(0.038, 0.006, 0.01, matRubber), 0.060, 0.171, 0.088 + i * 0.038);
  }

  // ============================ REFLEX SIGHT ================================
  // Compact open-frame mini reflex optic mounted flush on the top rail (y=0.122)
  const sightZ = -0.01;
  add(root, rounded(0.042, 0.016, 0.11, matSteelDark, 0.004, 2), 0, 0.130, sightZ);
  add(root, rounded(0.048, 0.020, 0.086, matSteelDark, 0.006, 2), 0, 0.145, sightZ + 0.004);
  for (const sx of [-1, 1]) {
    add(root, rounded(0.005, 0.038, 0.078, matSteelDark, 0.002, 1), sx * 0.021, 0.168, sightZ + 0.004);
  }
  add(root, rounded(0.048, 0.009, 0.080, matSteel, 0.003, 2), 0, 0.189, sightZ + 0.004);
  add(root, box(0.036, 0.004, 0.072, matBlack), 0, 0.156, sightZ + 0.004);
  add(root, RING(0.016, 0.0028, matChrome, 8, 20), 0, 0.172, sightZ + 0.044);
  add(root, RING(0.016, 0.0028, matChrome, 8, 20), 0, 0.172, sightZ - 0.036);
  const lens = add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.038, 0.034), matGlass), 0, 0.172, sightZ + 0.042);
  lens.renderOrder = 2;
  const reticle = add(root, new THREE.Mesh(new THREE.CircleGeometry(0.0042, 20), matGlow), 0, 0.172, sightZ + 0.044);
  reticle.renderOrder = 4;
  add(root, new THREE.Mesh(new THREE.RingGeometry(0.0068, 0.0080, 24), matGlowSoft), 0, 0.172, sightZ + 0.0442).renderOrder = 4;
  add(root, new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.010, 10), matChrome), 0.027, 0.175, sightZ + 0.004, 0, 0, Math.PI / 2);
  const sightLocal = new THREE.Vector3(0, 0.172, sightZ + 0.042);

  // ============================ AMMO FEED SYSTEM ============================
  const magazine = new THREE.Group();
  magazine.name = 'gatling-magazine';
  magazine.position.set(0.152, -0.115, 0.0);
  root.add(magazine);
  magazine.add(buildAmmoBox(mats));
  // flexible feed chute from the box lid into the receiver feed port
  add(magazine, TUBE([
    [0.0, 0.11, 0.0],
    [-0.02, 0.118, -0.04],
    [-0.045, 0.12, -0.07],
    [-0.066, 0.115, -0.1],
  ], 0.03, matCanvas, 16, 8), 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    add(magazine, RING(0.031, 0.0035, matSteelDark, 6, 12), -0.014 - i * 0.017, 0.116 + i * 0.003, -0.025 - i * 0.026, 1.0, 0.25, 0);
  }
  // brass rounds peeking out of the chute
  for (let i = 0; i < 3; i++) {
    add(magazine, new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.04, 8), matBrass), -0.016 - i * 0.016, 0.114 + i * 0.003, -0.03 - i * 0.028, 0.9, 0.3, 0);
  }
  // mount bracket to the receiver flank
  add(magazine, box(0.09, 0.06, 0.11, matSteelDark), -0.085, 0.03, -0.055);
  add(magazine, box(0.02, 0.12, 0.12, matBlack), -0.125, -0.01, -0.05);
  // hidden spare magazine (reload animation; built once, shown only in animation)
  const spareMagazine = buildAmmoBox(mats);
  spareMagazine.name = 'gatling-spare-magazine';
  spareMagazine.position.set(0.152, -0.42, 0.0);
  spareMagazine.visible = false;
  root.add(spareMagazine);
  // ejection chute + brass deflector under the right flank
  add(root, box(0.05, 0.03, 0.1, matBlack), 0.09, -0.078, 0.0, 0, 0, -0.2);
  add(root, box(0.04, 0.04, 0.02, matSteelDark), 0.105, -0.064, -0.06, 0, 0, -0.3);

  // ============================ CABLES / GLOW / MARKS =======================
  // Power & drive cables routed cleanly along the lower-side structural rails
  add(root, TUBE([
    [0.082, -0.02, 0.04],
    [0.104, -0.032, -0.18],
    [0.104, -0.042, -0.44],
    [0.094, -0.044, -0.66],
  ], 0.007, matRubber, 18, 6), 0, 0, 0);
  add(root, TUBE([
    [-0.082, -0.02, 0.04],
    [-0.104, -0.032, -0.18],
    [-0.104, -0.042, -0.44],
    [-0.094, -0.044, -0.66],
  ], 0.0065, matRubber, 18, 6), 0, 0, 0);
  add(root, RING(0.020, 0.0032, matGlow, 8, 18), 0.095, 0.016, 0.14, 0, Math.PI / 2, 0);
  add(root, box(0.004, 0.005, 0.15, matGlowSoft), -0.095, 0.022, 0.06);
  const labelMat = new THREE.MeshBasicMaterial({
    map: makeLabelTexture('M-77', '2400 RPM // 6×7.62', '#ff8a3c'),
    transparent: true, depthWrite: false, toneMapped: false, opacity: 0.78,
  });
  add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.036), labelMat), -0.0955, -0.008, 0.09, 0, -Math.PI / 2, 0).renderOrder = 3;
  // heat-scorched muzzle crowns: recessed dark bore caps on each barrel front
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    add(barrels, new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.008, 10), matBlack),
      Math.cos(a) * CLUSTER_R, Math.sin(a) * CLUSTER_R, BARREL_FRONT - 0.008, Math.PI / 2, 0, 0);
  }

  // ============================ MUZZLE FLASH RIG ============================
  const muzzleLocal = new THREE.Vector3(0, 0, -1.04);
  const { flashGroup, flashMats } = createFlashRig({
    parent: root,
    muzzleLocal,
    muzzleLight,
    size: 1.75,
    color: 0xffb45a,
    coreColor: 0xfff0c0,
    coneColor: 0xffa14a,
    jets: 4,
    flashTex: makeFlashTexture(),
  });

  return {
    root,
    mats,
    barrelHeatMat: matBarrelHot,
    flashGroup,
    flashMats,
    muzzleLocal,
    magazine,
    spareMagazine,
    bolt: null,
    charging: null,
    trigger,
    reticle,
    sightLocal,
    barrels,
    pump: null,
    rocket: null,
    muzzleLight,
  };
}
