/**
 * VXR-7 — MP7-inspired compact tactical PDW / assault carbine viewmodel.
 *
 * Sculpted after modern military PDW architecture:
 *   - Monolithic chamfered upper receiver (45-deg beveled upper shoulders) with
 *     continuous full-length Picatinny rail & milled ventilated forend shroud
 *   - Short heavy cold-forged barrel, compact slotted flash hider & upper gas plug
 *   - Open-arch low-profile mini reflex sight + flip-up backup iron sights
 *   - Twin-ear rear T-charging handle nested between receiver latch blocks
 *   - Central ergonomic pistol grip with integrated extended stick magazine,
 *     tactical trigger guard, ambidextrous selector & ribbed vertical foregrip
 *   - Twin-rail retractable tactical stock with angled skeletal strut & bevelled pad
 *   - Understated satin anodized / parkerized gunmetal finish (cool-graphite bevel
 *     roll-off without mirror-chrome glare)
 *
 * Contract (CONTRACT §5):
 *   createVxr7Materials()                 procedural textures + satin PBR materials
 *   buildVxr7Weapon({ mats, muzzleLight }) bare weapon root + animated handles
 *   buildVxr7Hands({ mats })              gloved hands aligned to grip & forend
 *   buildVxr7Viewmodel({ scene, muzzleLight }) legacy held-rig wrapper
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { rand } from '../../utils.js';
import { buildGlovedHands } from './hands.js';
import {
  createAlloyMaterial,
  createMetalMaterial,
  createSoftPbr,
  createSteelPbr,
  dressSoft,
} from './pbr-detail.js';

/** Catalog / model-viewer metadata (CONTRACT §5). */
export const meta = {
  id: 'weapon-vxr7',
  weaponId: 'vxr7',
  kind: 'weapon',
  group: 'weapon',
  label: 'VXR-7 · 战术冲锋步枪',
  poses: ['bare', 'held'],
  defaultPose: 'bare',
  lift: true,
};

// ---------------------------------------------------------------------------
// Primitive helpers
// ---------------------------------------------------------------------------

function place(mesh, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

function add(parent, mesh, x, y, z, rx = 0, ry = 0, rz = 0) {
  place(mesh, x, y, z, rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

// ---------------------------------------------------------------------------
// Procedural textures (subtle matte-stippled polymer & low-contrast laser etch)
// ---------------------------------------------------------------------------

function makePolymerTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#25282c';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6400; i++) {
    const l = Math.random() > 0.5 ? 245 : 8;
    ctx.fillStyle = `rgba(${l},${l},${l},${rand(0.015, 0.055)})`;
    ctx.fillRect(rand(0, 256), rand(0, 256), rand(0.6, 1.8), rand(0.6, 1.8));
  }
  for (let i = 0; i < 10; i++) {
    ctx.strokeStyle = `rgba(220,230,240,${rand(0.015, 0.04)})`;
    ctx.beginPath();
    ctx.moveTo(rand(0, 256), rand(0, 256));
    ctx.lineTo(rand(0, 256), rand(0, 256));
    ctx.stroke();
  }
  return canvas;
}

/** Subtle satin-grey laser engraving for recessed receiver pockets (MW19 style). */
function makeEtchTexture(text = 'VXR-7', sub = 'FSS // 4.6×30') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = 'rgba(205,214,224,0.58)';
  ctx.font = '700 54px "Segoe UI", sans-serif';
  ctx.fillText(text, 16, 66);
  ctx.fillStyle = 'rgba(180,190,202,0.42)';
  ctx.fillRect(16, 78, 220, 3);
  ctx.font = '500 22px "Segoe UI", sans-serif';
  ctx.fillText(sub, 16, 110);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeFlashTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.translate(128, 128);
  const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 122);
  g.addColorStop(0, 'rgba(255,252,235,1)');
  g.addColorStop(0.22, 'rgba(255,214,132,.92)');
  g.addColorStop(0.55, 'rgba(255,140,48,.42)');
  g.addColorStop(1, 'rgba(255,95,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 124, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i / 6) * Math.PI * 2 + 0.25);
    const sg = ctx.createLinearGradient(0, 0, 124, 0);
    sg.addColorStop(0, 'rgba(255,235,175,.85)');
    sg.addColorStop(0.6, 'rgba(255,150,55,.32)');
    sg.addColorStop(1, 'rgba(255,100,25,0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(124, 0);
    ctx.lineTo(0, 10);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Materials (satin anodized tactical gunmetal & glass-filled polymer)
// ---------------------------------------------------------------------------

/**
 * Every material (and procedural texture) needed by the VXR-7 weapon mesh
 * and the gloved hands.  Tuned for restrained satin tactical gunmetal:
 * dark Type-III anodized chassis, cool satin milled shroud/rails, matte
 * cold-forged barrel, and deep stippled tactical polymer.
 */
export function createVxr7Materials() {
  const steelPbr = createSteelPbr({ seed: 7101, repeatX: 3, repeatY: 2, base: '#dce0e4', roughPeak: 0.46 });
  const softPbr = createSoftPbr({ seed: 7102, repeatX: 4, repeatY: 4, normalScale: 0.22 });

  const polymerCanvas = makePolymerTexture();
  const polymerMap = new THREE.CanvasTexture(polymerCanvas);
  polymerMap.colorSpace = THREE.SRGBColorSpace;
  polymerMap.wrapS = polymerMap.wrapT = THREE.RepeatWrapping;
  polymerMap.repeat.set(4, 4);
  polymerMap.anisotropy = 8;

  // 1. Satin milled gunmetal (chamfered forend shroud, recessed flank panels,
  //    sliding stock rails) — cool-neutral titanium sheen matching Image 2.
  const matSteel = createMetalMaterial(steelPbr, {
    tint: 0x8d9298, metalness: 0.9, roughness: 0.39, envMapIntensity: 1.08, normalScale: 0.08,
    clearcoat: 0.09, clearcoatRoughness: 0.32, edgeWear: 0.24, bareColor: 0xb2b8be, roughMin: 0.21,
  });
  // 2. Dark Type-III hard-anodized tactical charcoal-graphite (monolithic upper
  //    receiver, picatinny rail, open reflex hood, BUIS, rear charging housing).
  const matSteelDark = createMetalMaterial(steelPbr, {
    tint: 0x4f545a, metalness: 0.88, roughness: 0.45, envMapIntensity: 1.05, normalScale: 0.08,
    clearcoat: 0.1, clearcoatRoughness: 0.3, edgeWear: 0.26, bareColor: 0x8c9298, roughMin: 0.22,
  });
  // 3. Cold-forged parkerized barrel & flash hider steel.
  const matBarrel = createMetalMaterial(steelPbr, {
    tint: 0x4b5056, metalness: 0.9, roughness: 0.43, envMapIntensity: 1.04, normalScale: 0.08,
    clearcoat: 0.09, clearcoatRoughness: 0.32, edgeWear: 0.22, bareColor: 0x868c92, heatTint: 0.08, roughMin: 0.22,
  });
  // 4. Muted brushed stainless hardware (gas regulator plug, pins, optic cross-bolt).
  const matChrome = createMetalMaterial(steelPbr, {
    tint: 0xadb3b9, metalness: 0.94, roughness: 0.34, envMapIntensity: 1.08, normalScale: 0.07,
    clearcoat: 0.09, clearcoatRoughness: 0.28, edgeWear: 0.2, bareColor: 0xc8ced4, roughMin: 0.2,
  });
  // Matte tactical polymer & cavities (true dark neutral charcoal, zero brown cast)
  const matBlack = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x1a1c1f, map: polymerMap, metalness: 0.04, roughness: 0.72, envMapIntensity: 0.32,
  }), softPbr, { normalScale: 0.12 });
  const matPolymer = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x26292d, map: polymerMap, metalness: 0.06, roughness: 0.62, envMapIntensity: 0.42,
  }), softPbr, { normalScale: 0.15 });
  const matRubber = new THREE.MeshStandardMaterial({
    color: 0x181a1d, metalness: 0.02, roughness: 0.84, envMapIntensity: 0.25,
  });
  // Restrained anodized tactical bronze/amber selector accent
  const matAccent = createAlloyMaterial(steelPbr, {
    color: 0xb86d32, metalness: 0.82, roughness: 0.38, envMapIntensity: 1.0,
    clearcoat: 0.08, clearcoatRoughness: 0.34, edgeWear: 0.2, bareColor: 0xdcc0a0,
  });
  const matBrass = createAlloyMaterial(steelPbr, {
    color: 0xd8a852, metalness: 0.96, roughness: 0.34, envMapIntensity: 1.1,
    clearcoat: 0.1, clearcoatRoughness: 0.28, edgeWear: 0.2, bareColor: 0xeee0b8,
  });
  const matGlass = new THREE.MeshPhysicalMaterial({
    color: 0xb8dce8, metalness: 0, roughness: 0.12, transparent: true, opacity: 0.08,
    depthWrite: false, side: THREE.DoubleSide, clearcoat: 0.35, clearcoatRoughness: 0.1, envMapIntensity: 0.85,
  });
  const matGlove = new THREE.MeshStandardMaterial({
    color: 0x423a30, roughness: 0.92, metalness: 0.02,
  });
  const matGlovePalm = new THREE.MeshStandardMaterial({
    color: 0x504639, roughness: 0.88, metalness: 0.025,
  });
  const matGloveDark = new THREE.MeshStandardMaterial({
    color: 0x222422, roughness: 0.88, metalness: 0.06,
  });
  const matSleeve = new THREE.MeshStandardMaterial({
    color: 0x282b25, roughness: 0.96, metalness: 0,
  });

  matSteel.name = 'steel';
  matSteelDark.name = 'steelDark';
  matBarrel.name = 'barrel';
  matChrome.name = 'chrome';
  matBlack.name = 'black';
  matPolymer.name = 'polymer';
  matRubber.name = 'rubber';
  matAccent.name = 'accent';
  matBrass.name = 'brass';
  matGlass.name = 'glass';

  return {
    matSteel,
    matSteelDark,
    matBarrel,
    matChrome,
    matBlack,
    matPolymer,
    matRubber,
    matAccent,
    matBrass,
    matGlass,
    matGlove,
    matGlovePalm,
    matGloveDark,
    matSleeve,
  };
}

// ---------------------------------------------------------------------------
// Gloved hands (aligned cleanly to the MP7 central grip & forend)
// ---------------------------------------------------------------------------

const VXR7_HANDS = {
  // Right hand wraps the central MP7 pistol grip (z ≈ -0.01); muscular bent arm curves naturally outward-down
  right: {
    position: [0.028, -0.088, 0.016],
    rotation: [0.1, 0.34, 0.05],
    sleeve: {
      points: [
        [0.042, -0.122, 0.044],
        [0.120, -0.186, 0.185],
        [0.214, -0.268, 0.365],
        [0.256, -0.375, 0.645],
      ],
      rWrist: 0.046,
      rElbow: 0.062,
    },
  },
  // Left support hand firmly wraps the ribbed VERTICAL FOREGRIP (`(0, -0.108, -0.335)`),
  // with a thick muscular bent forearm curving outward-left to a clearly visible bent elbow!
  left: {
    gripStyle: 'vertical',
    position: [-0.029, -0.098, -0.326],
    rotation: [0.06, -0.20, -0.08],
    sleeve: {
      points: [
        [-0.052, -0.120, -0.290],
        [-0.160, -0.180, -0.188],
        [-0.264, -0.228, -0.036],
        [-0.312, -0.308, 0.285],
      ],
      rWrist: 0.045,
      rElbow: 0.062,
    },
  },
};

/**
 * Both gloved hands + forearm sleeves of the VXR-7 held pose, no weapon.
 */
export function buildVxr7Hands({ mats = createVxr7Materials() } = {}) {
  return buildGlovedHands({
    mats: {
      glove: mats.matGlove,
      glovePalm: mats.matGlovePalm,
      gloveDark: mats.matGloveDark,
      sleeve: mats.matSleeve,
      accent: mats.matAccent,
    },
    right: VXR7_HANDS.right,
    left: VXR7_HANDS.left,
  });
}

// ---------------------------------------------------------------------------
// Bare weapon (MP7 tactical PDW architecture)
// ---------------------------------------------------------------------------

/**
 * The complete MP7-styled VXR-7 without hands, in held-frame coordinates.
 *
 * @param {{ mats?: object, muzzleLight?: THREE.PointLight|null }} [opts]
 * @returns {{ root: THREE.Group, mats: object, bolt: THREE.Mesh,
 *            charging: THREE.Group, magazine: THREE.Group,
 *            spareMagazine: THREE.Group, trigger: THREE.Mesh,
 *            reticle: THREE.Mesh, sightLocal: THREE.Vector3,
 *            flashGroup: THREE.Group, flashMats: THREE.Material[],
 *            muzzleLocal: THREE.Vector3, muzzleLight: THREE.PointLight|null }}
 */
export function buildVxr7Weapon({ mats = createVxr7Materials(), muzzleLight = null } = {}) {
  const {
    matSteel, matSteelDark, matBarrel = matSteel, matChrome = matSteel,
    matBlack, matPolymer, matRubber, matAccent, matBrass, matGlass,
  } = mats;

  const root = new THREE.Group();
  root.name = 'weaponRoot';

  // ---- local primitive helpers (weapon space: muzzle -Z, up +Y, right +X) ----
  const RB = (w, h, d, mat, r = 0.006, seg = 2) => new THREE.Mesh(
    new RoundedBoxGeometry(w, h, d, seg, Math.max(0.0012, Math.min(r, Math.min(w, h, d) * 0.45))),
    mat,
  );
  const BOX = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  const CZ = (rFront, rRear, len, mat, seg = 18) => {
    const geo = new THREE.CylinderGeometry(rRear, rFront, len, seg, 1, false);
    geo.rotateX(Math.PI / 2);
    return new THREE.Mesh(geo, mat);
  };
  const CY = (rTop, rBot, h, mat, seg = 16) => new THREE.Mesh(
    new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, false),
    mat,
  );
  const RING = (R, r, mat, radial = 8, tubular = 18) => new THREE.Mesh(
    new THREE.TorusGeometry(R, r, radial, tubular),
    mat,
  );
  const HEXBOLT = (r = 0.0028, h = 0.0022, mat = matChrome) => new THREE.Mesh(
    new THREE.CylinderGeometry(r, r, h, 6, 1, false),
    mat,
  );

  /** Side silhouette extruded across X: `pts` are [z, y] in weapon space. */
  const PROF = (pts, width, mat, bevel = 0.004) => {
    const bevelSize = Math.max(0.0012, Math.min(bevel, width * 0.3));
    const shape = new THREE.Shape();
    pts.forEach(([z, y], i) => {
      if (i === 0) shape.moveTo(-z, y);
      else shape.lineTo(-z, y);
    });
    shape.closePath();
    const depth = Math.max(0.003, width - 2 * bevelSize);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelThickness: bevelSize, bevelSize, bevelSegments: 2, curveSegments: 2,
    });
    geo.translate(0, 0, -depth / 2);
    geo.rotateY(Math.PI / 2);
    return new THREE.Mesh(geo, mat);
  };

  /** Side silhouette with through-hole (trigger guard / stock lightening cutout). */
  const PROF_HOLE = (pts, holePts, width, mat, bevel = 0.003) => {
    const bevelSize = Math.max(0.0012, Math.min(bevel, width * 0.3));
    const toShape = (list) => {
      const shape = new THREE.Shape();
      list.forEach(([z, y], i) => (i === 0 ? shape.moveTo(-z, y) : shape.lineTo(-z, y)));
      shape.closePath();
      return shape;
    };
    const shape = toShape(pts);
    shape.holes.push(toShape(holePts));
    const depth = Math.max(0.003, width - 2 * bevelSize);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelThickness: bevelSize, bevelSize, bevelSegments: 2, curveSegments: 2,
    });
    geo.translate(0, 0, -depth / 2);
    geo.rotateY(Math.PI / 2);
    return new THREE.Mesh(geo, mat);
  };

  /**
   * Cross-section [x, y] extruded along Z (centered at z = 0).
   * Gives true 45-degree chamfered MP7 receiver shoulders & arched optic hood!
   */
  const ZPROF = (ptsXY, len, mat, bevel = 0.0035, holeXY = null) => {
    const bevelSize = Math.max(0.001, Math.min(bevel, len * 0.25));
    const toShape = (list) => {
      const shape = new THREE.Shape();
      list.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
      shape.closePath();
      return shape;
    };
    const shape = toShape(ptsXY);
    if (holeXY) shape.holes.push(toShape(holeXY));
    const depth = Math.max(0.002, len - 2 * bevelSize);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelThickness: bevelSize, bevelSize, bevelSegments: 2, curveSegments: 2,
    });
    geo.translate(0, 0, -depth / 2);
    return new THREE.Mesh(geo, mat);
  };

  // ==================== 1. MONOLITHIC CHAMFERED RECEIVER ====================
  // Iconic MP7 slab-sided cross-section with crisp 45-deg upper bevel shoulders
  // running continuously from the rear end-plate (z = +0.125) to muzzle cap (z = -0.46).
  const RECEIVER_XY = [
    [-0.020, 0.088],
    [0.020, 0.088],
    [0.036, 0.072],
    [0.036, 0.024],
    [0.031, 0.017],
    [0.031, -0.006],
    [0.021, -0.015],
    [-0.021, -0.015],
    [-0.031, -0.006],
    [-0.031, 0.017],
    [-0.036, 0.024],
    [-0.036, 0.072],
  ];
  add(root, ZPROF(RECEIVER_XY, 0.585, matSteelDark, 0.0035), 0, 0, -0.1675);

  // Rear receiver end-cap collar & reinforced stock-channel bulkhead
  const REAR_CAP_XY = [
    [-0.023, 0.090],
    [0.023, 0.090],
    [0.039, 0.074],
    [0.039, 0.008],
    [0.025, -0.008],
    [-0.025, -0.008],
    [-0.039, 0.008],
    [-0.039, 0.074],
  ];
  add(root, ZPROF(REAR_CAP_XY, 0.036, matSteelDark, 0.003), 0, 0, 0.118);

  // Milled satin forend heat-shroud wrapping the front 45-deg bevel shoulders
  // (signature cool-satin highlight panel with 4 horizontal vents from Image 2!)
  const SHROUD_XY = [
    [-0.021, 0.0895],
    [0.021, 0.0895],
    [0.0375, 0.073],
    [0.0375, 0.044],
    [0.0345, 0.041],
    [-0.0345, 0.041],
    [-0.0375, 0.044],
    [-0.0375, 0.073],
  ];
  add(root, ZPROF(SHROUD_XY, 0.225, matSteel, 0.0025), 0, 0, -0.335);
  // Four recessed horizontal cooling vents along both 45-deg chamfer faces
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const vz = -0.258 - i * 0.048;
      add(root, RB(0.005, 0.012, 0.034, matBlack, 0.001, 1), sx * 0.0312, 0.0795, vz, 0, 0, -sx * Math.PI * 0.25);
      // Lower vertical flank vent slot
      add(root, RB(0.004, 0.010, 0.030, matBlack, 0.001, 1), sx * 0.0376, 0.056, vz);
    }
    // Forend seam step & front retainer hex screw
    add(root, RB(0.0028, 0.058, 0.005, matBlack, 0.001, 1), sx * 0.0368, 0.046, -0.22);
    add(root, HEXBOLT(0.0028, 0.0025, matChrome), sx * 0.0372, 0.054, -0.435, 0, 0, Math.PI / 2);
  }

  // Front receiver muzzle bulkhead + recessed upper gas-piston regulator plug
  add(root, ZPROF(RECEIVER_XY, 0.018, matSteelDark, 0.0025), 0, 0, -0.458);
  add(root, CZ(0.009, 0.0095, 0.026, matChrome, 14), 0, 0.068, -0.468);
  add(root, RING(0.0095, 0.0018, matSteelDark, 6, 14), 0, 0.068, -0.462);
  add(root, CZ(0.005, 0.005, 0.006, matBlack, 10), 0, 0.068, -0.481);

  // ---- Mid-rear recessed flank pockets & horizontal stock slide channels ----
  for (const sx of [-1, 1]) {
    // Satin milled inner flank panel (catches soft bevel light like Image 2's FSS recess)
    add(root, RB(0.0036, 0.032, 0.212, matSteel, 0.0015, 1), sx * 0.0365, 0.054, -0.025);
    // Crisp dark milled border ribs framing the recessed pocket
    add(root, RB(0.005, 0.005, 0.224, matSteelDark, 0.001, 1), sx * 0.0376, 0.071, -0.025);
    add(root, RB(0.005, 0.005, 0.224, matSteelDark, 0.001, 1), sx * 0.0376, 0.037, -0.025);
    add(root, RB(0.005, 0.039, 0.007, matSteelDark, 0.001, 1), sx * 0.0376, 0.054, 0.084);
    add(root, RB(0.005, 0.039, 0.007, matSteelDark, 0.001, 1), sx * 0.0376, 0.054, -0.135);

    // Horizontal sliding-stock guide channel running along both receiver flanks
    add(root, RB(0.004, 0.013, 0.30, matBlack, 0.001, 1), sx * 0.0354, 0.023, -0.025);
    add(root, RB(0.005, 0.004, 0.30, matSteelDark, 0.001, 1), sx * 0.0366, 0.031, -0.025);
    add(root, RB(0.005, 0.004, 0.30, matSteelDark, 0.001, 1), sx * 0.0366, 0.015, -0.025);

    // Receiver takedown cross-pins & rear stock-rail guide latches
    add(root, CY(0.004, 0.004, 0.004, matChrome, 10), sx * 0.037, 0.045, 0.095, 0, 0, Math.PI / 2);
    add(root, CY(0.0038, 0.0038, 0.004, matChrome, 10), sx * 0.037, 0.005, 0.088, 0, 0, Math.PI / 2);
    add(root, CY(0.0038, 0.0038, 0.004, matChrome, 10), sx * 0.032, -0.003, -0.155, 0, 0, Math.PI / 2);
    // Rear textured release latch block on top-back flanks (Image 2 detail)
    add(root, RB(0.008, 0.014, 0.024, matSteelDark, 0.002, 1), sx * 0.038, 0.024, 0.116);
  }

  // Subtle low-contrast laser-etched markings inside the recessed side pockets
  const etchMatL = new THREE.MeshBasicMaterial({
    map: makeEtchTexture('VXR-7', 'FSS // 4.6×30'),
    transparent: true, depthWrite: false, toneMapped: false, opacity: 0.72,
  });
  add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.105, 0.026), etchMatL), -0.0386, 0.054, -0.005, 0, -Math.PI / 2, 0).renderOrder = 3;
  const etchMatR = new THREE.MeshBasicMaterial({
    map: makeEtchTexture('SN 07-421', 'SANDSTRIKE PDW'),
    transparent: true, depthWrite: false, toneMapped: false, opacity: 0.58,
  });
  add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.088, 0.022), etchMatR), 0.0386, 0.054, 0.025, 0, Math.PI / 2, 0).renderOrder = 3;

  // ---- Ejection port (right flank) + reciprocating bolt handle ----
  add(root, RB(0.006, 0.026, 0.072, matBlack, 0.001, 1), 0.0365, 0.053, -0.085);
  add(root, RB(0.005, 0.0045, 0.078, matSteelDark, 0.001, 1), 0.0378, 0.068, -0.085);
  add(root, RB(0.005, 0.0045, 0.078, matSteelDark, 0.001, 1), 0.0378, 0.038, -0.085);
  // Brass deflector boss right behind the ejection port
  add(root, RB(0.009, 0.018, 0.016, matSteelDark, 0.003, 1), 0.039, 0.053, -0.042, 0, 0, -0.25);

  const boltGeo = new THREE.BoxGeometry(0.012, 0.019, 0.056);
  const bolt = add(root, new THREE.Mesh(boltGeo, matChrome), 0.0315, 0.053, -0.086);
  add(bolt, RB(0.006, 0.010, 0.014, matSteelDark, 0.0015, 1), 0.005, 0, 0.016);

  // ==================== 2. FULL-LENGTH PICATINNY RAILS ======================
  // Top rail spine + 22 finely pitched dark anodized teeth
  add(root, RB(0.032, 0.009, 0.555, matSteelDark, 0.0025, 2), 0, 0.092, -0.17);
  for (let i = 0; i < 22; i++) {
    add(root, RB(0.035, 0.0065, 0.014, matSteelDark, 0.0012, 1), 0, 0.099, 0.092 - i * 0.0245);
  }
  // Short 3 / 9 o'clock forend Picatinny rails (Image 1 & Image 2)
  for (const sx of [-1, 1]) {
    add(root, RB(0.005, 0.016, 0.175, matSteelDark, 0.0015, 1), sx * 0.0375, 0.032, -0.34);
    for (let i = 0; i < 7; i++) {
      add(root, RB(0.0085, 0.013, 0.013, matSteelDark, 0.0012, 1), sx * 0.0405, 0.032, -0.268 - i * 0.024);
    }
  }
  // Bottom forend Picatinny rail for vertical foregrip
  add(root, RB(0.028, 0.007, 0.195, matSteelDark, 0.0015, 1), 0, -0.017, -0.34);
  for (let i = 0; i < 7; i++) {
    add(root, RB(0.031, 0.0055, 0.013, matSteelDark, 0.0012, 1), 0, -0.022, -0.265 - i * 0.024);
  }

  // ==================== 3. SHORT HEAVY BARREL & FLASH HIDER =================
  add(root, CZ(0.0115, 0.0128, 0.072, matBarrel, 18), 0, 0.040, -0.492);
  add(root, CZ(0.014, 0.014, 0.014, matSteel, 16), 0, 0.040, -0.464); // barrel shoulder nut
  // Compact ported tactical flash hider (Image 1 silhouette)
  add(root, CZ(0.0142, 0.0148, 0.068, matBarrel, 18), 0, 0.040, -0.556);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    add(
      root,
      RB(0.0045, 0.006, 0.032, matBlack, 0.001, 1),
      Math.cos(a) * 0.0132,
      0.040 + Math.sin(a) * 0.0132,
      -0.562,
      0, 0, a,
    );
  }
  add(root, RING(0.0122, 0.0022, matSteel, 6, 18), 0, 0.040, -0.589);
  add(root, new THREE.Mesh(new THREE.CircleGeometry(0.0105, 16), matBlack), 0, 0.040, -0.59, 0, Math.PI, 0);

  // ==================== 4. REAR TWIN-EAR T-CHARGING HANDLE ==================
  // Iconic MP7 rear latch nested between twin ribbed ears (Image 2 foreground!)
  const charge = new THREE.Group();
  charge.position.set(0, 0.084, 0.138);
  root.add(charge);
  // Center cross-bridge + internal rod extending into receiver
  add(charge, RB(0.056, 0.014, 0.015, matSteelDark, 0.003, 2), 0, 0, -0.002);
  add(charge, RB(0.018, 0.010, 0.064, matSteel, 0.002, 1), 0, -0.002, -0.038);
  // Twin flared serrated latch ears (left & right)
  for (const sx of [-1, 1]) {
    add(charge, RB(0.016, 0.018, 0.018, matSteelDark, 0.003, 2), sx * 0.026, 0.001, 0.001);
    for (let r = -1; r <= 1; r++) {
      add(charge, RB(0.0022, 0.014, 0.004, matBlack, 0.0008, 1), sx * 0.026 + r * 0.0042, 0.001, 0.0095);
    }
    // Satin top release detent catch
    add(charge, RB(0.011, 0.004, 0.010, matSteel, 0.001, 1), sx * 0.025, 0.010, -0.001);
  }

  // ==================== 5. FLIP-UP BUIS & OPEN-ARCH REFLEX ==================
  // Low-profile folding rear backup sight (behind the reflex optic)
  add(root, RB(0.034, 0.010, 0.024, matSteelDark, 0.002, 1), 0, 0.105, 0.072);
  for (const sx of [-1, 1]) {
    add(root, RB(0.006, 0.014, 0.020, matSteelDark, 0.0015, 1), sx * 0.013, 0.114, 0.074);
  }
  add(root, RING(0.0048, 0.0014, matSteel, 6, 12), 0, 0.116, 0.074);

  // Low-profile folding front backup sight at muzzle end of top rail
  add(root, RB(0.032, 0.010, 0.024, matSteelDark, 0.002, 1), 0, 0.105, -0.415);
  for (const sx of [-1, 1]) {
    add(root, RB(0.0045, 0.022, 0.012, matSteelDark, 0.0012, 1), sx * 0.010, 0.120, -0.415);
  }
  add(root, RB(0.0024, 0.016, 0.003, matChrome, 0.0008, 1), 0, 0.119, -0.416);

  // Open-arch mini reflex optic (sleek thin curved hood matching Image 2!)
  const optic = new THREE.Group();
  optic.position.set(0, 0.104, -0.012);
  root.add(optic);
  // Low-profile clamp deck & cross-bolt
  add(optic, RB(0.038, 0.015, 0.072, matSteelDark, 0.0035, 2), 0, 0.006, 0.0);
  add(optic, CY(0.0045, 0.0045, 0.044, matChrome, 10), 0, 0.002, 0.004, 0, 0, Math.PI / 2);
  add(optic, RB(0.007, 0.011, 0.022, matSteel, 0.002, 1), -0.020, 0.006, 0.012); // QD latch bar
  // Forward laser emitter housing block in front of lens
  add(optic, RB(0.034, 0.011, 0.026, matSteelDark, 0.003, 2), 0, 0.016, -0.021);
  add(optic, RB(0.026, 0.004, 0.020, matBlack, 0.001, 1), 0, 0.015, 0.008);
  // Thin sculpted curved U-arch protective hood (smooth G.I. Mini Reflex arch)
  const archOuter = [
    [-0.0185, 0.013],
    [0.0185, 0.013],
    [0.0185, 0.039],
    [0.0168, 0.0475],
    [0.0125, 0.0535],
    [0.006, 0.0568],
    [-0.006, 0.0568],
    [-0.0125, 0.0535],
    [-0.0168, 0.0475],
    [-0.0185, 0.039],
  ];
  const archInner = [
    [-0.0152, 0.016],
    [-0.0152, 0.0385],
    [-0.0136, 0.0452],
    [-0.010, 0.0502],
    [-0.0048, 0.053],
    [0.0048, 0.053],
    [0.010, 0.0502],
    [0.0136, 0.0452],
    [0.0152, 0.0385],
    [0.0152, 0.016],
  ];
  add(optic, ZPROF(archOuter, 0.026, matSteelDark, 0.0018, archInner), 0, 0, 0.006);
  // Subtle windage/elevation micro-screws
  add(optic, CY(0.0038, 0.0038, 0.004, matChrome, 10), 0.020, 0.012, -0.016, 0, 0, Math.PI / 2);
  add(optic, CY(0.0035, 0.0035, 0.004, matChrome, 10), 0.011, 0.022, -0.022);
  // Tinted anti-reflective reflex lens + crisp miniature dot reticle
  const lens = add(optic, new THREE.Mesh(new THREE.PlaneGeometry(0.031, 0.034), matGlass), 0, 0.034, 0.012);
  lens.renderOrder = 2;
  const reticle = add(optic, new THREE.Mesh(
    new THREE.CircleGeometry(0.0036, 18),
    new THREE.MeshBasicMaterial({
      color: 0xff622a, transparent: true, opacity: 0.96,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  ), 0, 0.034, 0.014);
  reticle.renderOrder = 4;
  const reticleRing = add(optic, new THREE.Mesh(
    new THREE.RingGeometry(0.0066, 0.0074, 24),
    new THREE.MeshBasicMaterial({
      color: 0xff924a, transparent: true, opacity: 0.36,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }),
  ), 0, 0.034, 0.0142);
  reticleRing.renderOrder = 4;
  const sightLocal = new THREE.Vector3(0, 0.104 + 0.034, -0.012 + 0.014);

  // ==================== 6. CENTRAL GRIP, TRIGGER & 60-RD MAG ================
  // Lower polymer receiver chassis + trigger guard extending forward (Image 1)
  add(root, PROF([
    [0.088, -0.004], [0.072, -0.024], [0.036, -0.034],
    [-0.175, -0.034], [-0.215, -0.016], [-0.215, -0.004],
  ], 0.056, matPolymer, 0.004), 0, 0, 0);

  // Trigger guard loop in front of the central pistol grip (z = -0.05 .. -0.17)
  add(root, PROF_HOLE([
    [-0.044, -0.030], [-0.174, -0.030], [-0.180, -0.048], [-0.168, -0.072],
    [-0.060, -0.076], [-0.042, -0.062],
  ], [
    [-0.056, -0.038], [-0.160, -0.038], [-0.165, -0.052], [-0.156, -0.064],
    [-0.064, -0.066], [-0.054, -0.054],
  ], 0.024, matPolymer, 0.0025), 0, 0, 0);
  // Curved tactical trigger blade (animated handle)
  const trigger = add(root, RB(0.007, 0.024, 0.008, matSteelDark, 0.0018, 1), 0, -0.049, -0.095, 0.18, 0, 0);
  add(trigger, RB(0.0055, 0.012, 0.005, matSteel, 0.0012, 1), 0, 0.006, 0.004);

  // Ambidextrous fire-selector paddles + bolt-catch lever above the grip
  for (const sx of [-1, 1]) {
    add(root, CY(0.0065, 0.0065, 0.008, matSteelDark, 12), sx * 0.031, -0.004, 0.012, 0, 0, Math.PI / 2);
    add(root, RB(0.0045, 0.009, 0.024, matSteel, 0.0012, 1), sx * 0.035, -0.004, 0.002, 0.14, 0, 0);
    // Tiny recessed fire-mode indicator dot
    add(root, RB(0.002, 0.0035, 0.0035, matAccent, 0.0006, 1), sx * 0.033, 0.006, 0.004);
  }
  // Paddle magazine release tucked right behind the trigger guard
  add(root, RB(0.028, 0.011, 0.016, matSteelDark, 0.002, 1), 0, -0.062, -0.046, -0.25, 0, 0);

  // Central MP7 ergonomic pistol grip (houses the stick magazine internally!)
  add(root, PROF([
    [-0.048, -0.024], [0.038, -0.024], [0.048, -0.056],
    [0.036, -0.150], [-0.028, -0.156], [-0.044, -0.088],
  ], 0.044, matPolymer, 0.0045), 0, 0, 0);
  // Textured stippled grip panels + backstrap overmold + flared magwell collar
  for (const sx of [-1, 1]) {
    add(root, RB(0.0035, 0.095, 0.052, matBlack, 0.0015, 1), sx * 0.0225, -0.092, 0.004, 0.08, 0, 0);
  }
  add(root, RB(0.032, 0.096, 0.012, matRubber, 0.004, 2), 0, -0.090, 0.040, 0.09, 0, 0);
  add(root, RB(0.048, 0.013, 0.072, matSteelDark, 0.0035, 2), 0, -0.152, 0.004, 0.08, 0, 0);

  // Integrated extended 60-round MP7 stick magazine (drops cleanly on reload!)
  const buildMagGeometry = (parent, showTopRounds) => {
    const body = add(parent, PROF([
      [-0.022, 0.055], [0.022, 0.055],
      [0.026, -0.055], [0.022, -0.138],
      [-0.020, -0.132], [-0.026, -0.050],
    ], 0.031, matPolymer, 0.003), 0, 0, 0);
    // Side reinforcement flutes & extended basepad
    for (const sx of [-1, 1]) {
      add(parent, RB(0.003, 0.115, 0.010, matBlack, 0.001, 1), sx * 0.0155, -0.068, 0.002);
      for (let i = 0; i < 3; i++) {
        add(parent, RB(0.0025, 0.004, 0.028, matSteelDark, 0.0008, 1), sx * 0.016, -0.042 - i * 0.032, 0.002);
      }
    }
    // Angled heavy polymer baseplate (Image 1 extended mag silhouette)
    add(parent, RB(0.036, 0.016, 0.052, matBlack, 0.004, 2), 0, -0.140, 0.001, 0.08, 0, 0);
    if (showTopRounds) {
      add(parent, RB(0.022, 0.007, 0.034, matBrass, 0.002, 1), 0, 0.053, 0.0);
    }
    return body;
  };
  const magGroup = new THREE.Group();
  magGroup.position.set(0, -0.148, 0.003);
  magGroup.rotation.x = -0.09;
  root.add(magGroup);
  const magMesh = buildMagGeometry(magGroup, true);
  magMesh.name = 'vxr7-magazine';

  const spare = new THREE.Group();
  spare.position.copy(magGroup.position);
  spare.rotation.copy(magGroup.rotation);
  buildMagGeometry(spare, true);
  spare.visible = false;
  root.add(spare);

  // ==================== 7. RIBBED VERTICAL FOREGRIP (IMAGE 1) ===============
  const foregrip = new THREE.Group();
  foregrip.position.set(0, -0.026, -0.335);
  root.add(foregrip);
  // Rail clamp mount + cross-bolt
  add(foregrip, RB(0.036, 0.018, 0.052, matSteelDark, 0.0035, 2), 0, 0.0, 0);
  add(foregrip, CY(0.0042, 0.0042, 0.042, matChrome, 10), 0, 0.0, 0, 0, 0, Math.PI / 2);
  // Tapered collar + ribbed vertical cylindrical handle
  add(foregrip, CY(0.0165, 0.0195, 0.018, matPolymer, 16), 0, -0.018, 0);
  add(foregrip, CY(0.0185, 0.0175, 0.118, matPolymer, 16), 0, -0.082, 0);
  for (let i = 0; i < 6; i++) {
    add(foregrip, RING(0.0182, 0.0022, matRubber, 6, 16), 0, -0.036 - i * 0.016, 0, Math.PI / 2, 0, 0);
  }
  // Rounded knurled bottom cap
  add(foregrip, CY(0.0175, 0.0155, 0.014, matBlack, 16), 0, -0.145, 0);

  // ==================== 8. COLLAPSIBLE TACTICAL STOCK (IMAGES 1 & 2) ========
  // Twin machined satin-steel guide rails sliding straight out of receiver channels
  for (const sx of [-1, 1]) {
    add(root, RB(0.0052, 0.010, 0.185, matSteel, 0.0014, 1), sx * 0.0315, 0.023, 0.205);
  }
  // Buffer adapter collar & top cheek tube (compact CQB profile)
  add(root, CZ(0.017, 0.018, 0.165, matSteelDark, 16), 0, 0.054, 0.215);
  add(root, RING(0.019, 0.0032, matSteel, 6, 18), 0, 0.054, 0.140);

  // Sculpted upper cheek rail + sleek chamfered buttpad + skeletal lower strut
  add(root, PROF([
    [0.160, 0.070], [0.305, 0.070], [0.318, 0.060],
    [0.318, 0.035], [0.160, 0.035],
  ], 0.038, matPolymer, 0.0045), 0, 0, 0);

  // Chamfered rear buttpad housing with Image 2's beveled profile & side pocket
  const BUTT_XY = [
    [-0.015, 0.068],
    [0.015, 0.068],
    [0.024, 0.054],
    [0.024, -0.036],
    [0.015, -0.048],
    [-0.015, -0.048],
    [-0.024, -0.036],
    [-0.024, 0.054],
  ];
  add(root, ZPROF(BUTT_XY, 0.048, matPolymer, 0.0035), 0, 0, 0.302);
  // Side recessed lightening pockets & QD sling socket
  for (const sx of [-1, 1]) {
    add(root, RB(0.0045, 0.044, 0.026, matBlack, 0.0018, 1), sx * 0.0228, 0.008, 0.302);
    add(root, RING(0.0072, 0.002, matSteel, 6, 12), sx * 0.024, 0.040, 0.300, 0, Math.PI / 2, 0);
  }
  // Angled lower skeletal support strut (Image 1 FSS CQB stock silhouette)
  add(root, PROF([
    [0.195, 0.035], [0.222, 0.035], [0.292, -0.038], [0.292, -0.050], [0.195, 0.016],
  ], 0.019, matPolymer, 0.0028), 0, 0, 0);
  // Ribbed rubber rear recoil pad
  add(root, RB(0.043, 0.106, 0.010, matRubber, 0.0035, 2), 0, 0.010, 0.328);
  for (let i = 0; i < 6; i++) {
    add(root, BOX(0.039, 0.0035, 0.0035, matBlack), 0, -0.034 + i * 0.017, 0.3335);
  }

  // ==================== 9. MUZZLE FLASH ASSEMBLY ============================
  const flashGroup = new THREE.Group();
  flashGroup.position.set(0, 0.040, -0.595);
  root.add(flashGroup);
  const flashTex = makeFlashTexture();
  const flashMats = [];

  const flashSpriteMat = new THREE.SpriteMaterial({
    map: flashTex, color: 0xffb45a, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, depthTest: false, toneMapped: false, opacity: 0,
  });
  flashMats.push(flashSpriteMat);
  const flashSprite = new THREE.Sprite(flashSpriteMat);
  flashSprite.scale.set(0.24, 0.24, 1);
  flashSprite.renderOrder = 5;
  flashSprite.frustumCulled = false;
  flashGroup.add(flashSprite);

  const coreMat = new THREE.SpriteMaterial({
    map: flashTex, color: 0xfff0c0, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, depthTest: false, toneMapped: false, opacity: 0,
  });
  flashMats.push(coreMat);
  const core = new THREE.Sprite(coreMat);
  core.scale.set(0.12, 0.12, 1);
  core.position.z = 0.01;
  core.renderOrder = 6;
  core.frustumCulled = false;
  flashGroup.add(core);

  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xffa14a, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, toneMapped: false, opacity: 0,
  });
  flashMats.push(coneMat);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.13, 8, 1, true), coneMat);
  cone.rotation.x = -Math.PI / 2;
  cone.position.z = -0.065;
  cone.renderOrder = 5;
  flashGroup.add(cone);

  const muzzleLocal = new THREE.Vector3(0, 0.040, -0.61);
  if (muzzleLight) {
    muzzleLight.position.set(0, 0, -0.02);
    flashGroup.add(muzzleLight);
  }

  return {
    root,
    mats,
    bolt,
    charging: charge,
    magazine: magGroup,
    spareMagazine: spare,
    trigger,
    reticle,
    sightLocal,
    flashGroup,
    flashMats,
    muzzleLocal,
    muzzleLight,
  };
}

// ---------------------------------------------------------------------------
// Held viewmodel (compatibility layer for WeaponSystem)
// ---------------------------------------------------------------------------

export function buildVxr7Viewmodel({ scene, muzzleLight } = {}) {
  if (!scene) throw new Error('[vxr7] buildVxr7Viewmodel requires a scene');
  if (!muzzleLight) throw new Error('[vxr7] buildVxr7Viewmodel requires a muzzleLight');

  const mats = createVxr7Materials();
  const gunRoot = new THREE.Group();
  scene.add(gunRoot);

  const gun = new THREE.Group();
  gun.scale.setScalar(0.62);
  gunRoot.add(gun);

  const weapon = buildVxr7Weapon({ mats, muzzleLight });
  gun.add(weapon.root);

  const hands = buildVxr7Hands({ mats });
  gun.add(hands.root);

  return {
    gunRoot,
    gun,
    ...mats,
    bolt: weapon.bolt,
    reticle: weapon.reticle,
    sightLocal: weapon.sightLocal,
    charging: weapon.charging,
    magazine: weapon.magazine,
    spareMagazine: weapon.spareMagazine,
    trigger: weapon.trigger,
    flashGroup: weapon.flashGroup,
    flashMats: weapon.flashMats,
    muzzleLocal: weapon.muzzleLocal,
    muzzleLight: weapon.muzzleLight,
    smokePuffs: [],
    weaponRoot: weapon.root,
    handsRoot: hands.root,
  };
}
