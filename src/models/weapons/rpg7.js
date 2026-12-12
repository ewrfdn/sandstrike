/**
 * RPG-7V2 single-use high-explosive rocket launcher — first-person weapon module.
 *
 * Same contract as `vxr7.js` / `shotgun.js` (CONTRACT §5), consumed by:
 *   - `src/models/weapons/preview.js`      dev stage BARE / HELD preview
 *   - `src/models/weapons/index.js`        WEAPON_TYPES registry + world pickups
 *   - `WeaponSystem` (src/weapons.js)      lazily built held rig, disposable rocket mode
 *
 *   createMaterials()                    procedural textures/materials + glove set
 *   buildWeapon({ mats, muzzleLight })   bare launcher + loaded PG-7VL warhead
 *   buildHands({ mats })                 armored Nanosuit hands + forearms (hands.js)
 *
 * Weapon space = held frame: muzzle points -Z, +Y up, +X right. Root children
 * use raw held-frame units (runtime applies the 0.62 heldScale).
 *
 * Authentic RPG-7V2 ergonomic architecture (matching real shoulder-fired layout):
 *   - Front-to-rear order matches real RPG-7 geometry so the launcher rests naturally
 *     over the operator's right shoulder with the venturi exhaust clearing behind:
 *       1. Loaded PG-7VL HE warhead (`rocket` handle) + muzzle reinforcing collar
 *       2. Folding front hooded iron sight near muzzle (`z = -0.48`)
 *       3. FRONT vertical firing pistol grip (`z = -0.275`): stamped steel firing box,
 *          trigger guard, curved trigger, rear hammer spur, safety & reddish bakelite
 *          grip panels — gripped by the RIGHT firing hand
 *       4. REAR vertical support grip (`z = -0.072`, close behind firing grip): sleek
 *          shorter bakelite support handle with steel collar — gripped by LEFT hand
 *       5. Rear folding ladder sight + left-mounted PGO-7V tubular optical sight
 *          mounted right above the rear grip (`sightLocal` centered in ocular tube)
 *       6. Long two-stage contoured reddish-walnut heat shield (`z = -0.01 .. +0.47`)
 *          covering the combustion swell & rear shoulder tube behind both grips
 *       7. Heat-blued flared venturi blast cone (`z = +0.47 .. +0.71`) clearing behind
 *          the right shoulder in both hip and ADS views
 */
import * as THREE from 'three';
import {
  add, box, cyl, CZ, HEXBOLT, PROF, PROF_HOLE, RING, rounded,
  canvasTexture, createFlashRig, createGloveMaterials, makeCanvasTexture,
  makeFlashTexture, makePolymerTexture, makeWoodTexture,
} from './artkit.js';
import { buildGlovedHands } from './hands.js';
import {
  createAlloyMaterial, createGunstockWoodMaterial, createMetalMaterial,
  createPaintedMetalMaterial, createSoftPbr, createSteelPbr, dressSoft,
} from './pbr-detail.js';

/** Catalog / model-viewer metadata (CONTRACT §5). */
export const meta = {
  id: 'weapon-rpg',
  weaponId: 'rpg',
  kind: 'weapon',
  group: 'weapon',
  label: 'RPG-7V2 · 核爆火箭筒',
  poses: ['bare', 'held'],
  defaultPose: 'bare',
  lift: true,
};

/** Launch-tube axis height in held-frame space. */
const BORE_Y = 0.024;

// ---------------------------------------------------------------------------
// Local geometry & stencil helpers (matching vxr7 / shotgun craftsmanship)
// ---------------------------------------------------------------------------

/** Smoothly beveled side-profile extrusion with uniform millimeter UV density. */
function smoothProf(pts, width, mat, bevel = 0.006, bevelSegments = 3, uvScale = 3.2) {
  const bevelSize = Math.max(0.0016, Math.min(bevel, width * 0.36));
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

/** Lathe profile around the -Z axis: entries are [radius, forwardOffset]. */
function lathe(profile, mat, seg = 28) {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0005, r), y));
  const geo = new THREE.LatheGeometry(pts, seg);
  geo.rotateX(-Math.PI / 2); // profile +Y → weapon forward (-Z)
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Subtle muted military stencil texture (weathered off-white / ochre). */
function makeStencilTexture(title, sub, ink = 'rgba(214,206,184,0.78)', accent = 'rgba(206,158,64,0.72)') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = ink;
  ctx.font = '700 44px "Consolas", "Segoe UI", monospace';
  ctx.fillText(title, 14, 54);
  ctx.fillStyle = accent;
  ctx.fillRect(14, 66, 230, 3);
  ctx.fillStyle = ink;
  ctx.font = '600 24px "Consolas", "Segoe UI", monospace';
  ctx.fillText(sub, 14, 102);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------------------------------------------------------------------------
// Materials — parkerized ordnance steel, Russian laminated walnut & bakelite
// ---------------------------------------------------------------------------

export function createMaterials() {
  const steelPbr = createSteelPbr({ seed: 7311, repeatX: 3, repeatY: 2, base: '#cfd5da', roughPeak: 0.54 });
  const softPbr = createSoftPbr({ seed: 7312, repeatX: 6, repeatY: 6, stipple: 0.55, normalScale: 0.06 });
  const polymerMap = canvasTexture(makePolymerTexture({ base: '#24292d', speckles: 4800 }), { repeatX: 5, repeatY: 5 });
  const oliveMap = canvasTexture(makeCanvasTexture({ base: '#49543a' }), { repeatX: 3, repeatY: 2 });
  const woodMap = canvasTexture(makeWoodTexture({ base: '#6e281b', light: '166,76,52', dark: '42,14,9' }), { repeatX: 2, repeatY: 2 });

  // Matte manganese-phosphate launch tube & stamped steel hardware
  const matSteelDark = createMetalMaterial(steelPbr, {
    tint: 0x363b40, metalness: 0.76, roughness: 0.55, clearcoat: 0.025, clearcoatRoughness: 0.44,
    envMapIntensity: 0.70, normalScale: 0.07, edgeWear: 0.18, bareColor: 0x707880, heatTint: 0.04, roughMin: 0.30,
  });
  // Slightly lighter brushed ordnance steel (sights, scope mount, fasteners, fins)
  const matSteel = createMetalMaterial(steelPbr, {
    tint: 0x606870, metalness: 0.85, roughness: 0.46, clearcoat: 0.04, clearcoatRoughness: 0.36,
    envMapIntensity: 0.82, normalScale: 0.06, edgeWear: 0.18, bareColor: 0x949ea8, roughMin: 0.24,
  });
  // Muted stainless hardware accents (screws, sight pins, turret rings)
  const matChrome = createMetalMaterial(steelPbr, {
    tint: 0x848e98, metalness: 0.90, roughness: 0.38, clearcoat: 0.04, clearcoatRoughness: 0.30,
    envMapIntensity: 0.88, normalScale: 0.05, edgeWear: 0.14, bareColor: 0xb0bac4, roughMin: 0.22,
  });
  // Heat-blued & exhaust-scorched gunmetal for the rear venturi nozzle
  const matExhaust = createMetalMaterial(steelPbr, {
    tint: 0x393836, metalness: 0.80, roughness: 0.50, clearcoat: 0.03, clearcoatRoughness: 0.42,
    envMapIntensity: 0.74, normalScale: 0.08, edgeWear: 0.22, bareColor: 0x7f7568, heatTint: 0.16, roughMin: 0.28,
  });
  // Dark parkerized-olive baked-enamel forward launch tube coat
  const matTube = createPaintedMetalMaterial(oliveMap, steelPbr, {
    color: 0x393f37, metalness: 0.46, roughness: 0.52, envMapIntensity: 0.68, clearcoat: 0.04, edgeWear: 0.22,
  });
  // Authentic military olive-sage PG-7V warhead paint
  const matWarhead = createPaintedMetalMaterial(oliveMap, steelPbr, {
    color: 0x5d6b47, metalness: 0.34, roughness: 0.48, envMapIntensity: 0.72, clearcoat: 0.05, edgeWear: 0.18,
  });
  // Subtle tactical yellow-ochre HE warhead identification band
  const matOrdnanceBand = createPaintedMetalMaterial(oliveMap, steelPbr, {
    color: 0xb98a2c, metalness: 0.26, roughness: 0.52, envMapIntensity: 0.54, clearcoat: 0.04, edgeWear: 0.16,
  });
  // Rich Russian reddish-walnut laminated heat shield & bakelite grip panels
  const matWood = createGunstockWoodMaterial(woodMap, {
    color: 0x7b2d1e, roughness: 0.52, clearcoat: 0.14, clearcoatRoughness: 0.36, envMapIntensity: 0.44,
  });
  const matWoodDark = createGunstockWoodMaterial(woodMap, {
    color: 0x521c12, roughness: 0.58, clearcoat: 0.10, clearcoatRoughness: 0.42, envMapIntensity: 0.36,
  });
  // Matte tactical polymer & vulcanized rubber (scope eyecup, inner cavities)
  const matPolymer = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x252a2e, map: polymerMap, metalness: 0.04, roughness: 0.78, envMapIntensity: 0.24,
  }), softPbr, { normalScale: 0.04 });
  const matBlack = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x111417, map: polymerMap, metalness: 0.03, roughness: 0.86, envMapIntensity: 0.16,
  }), softPbr, { normalScale: 0.03 });
  const matRubber = dressSoft(new THREE.MeshStandardMaterial({
    color: 0x131619, map: polymerMap, metalness: 0.02, roughness: 0.92, envMapIntensity: 0.14,
  }), softPbr, { normalScale: 0.04 });
  // Machined ordnance brass for piezoelectric warhead fuze probe
  const matBrass = createAlloyMaterial(steelPbr, {
    color: 0xc29542, metalness: 0.92, roughness: 0.34, clearcoat: 0.06, envMapIntensity: 0.92, bareColor: 0xe6cf9a,
  });
  // Restrained crimson-rust alloy accent (safety switch & scope illumination mark)
  const matAccent = createAlloyMaterial(steelPbr, {
    color: 0x9c3f24, metalness: 0.54, roughness: 0.46, clearcoat: 0.05, envMapIntensity: 0.66, bareColor: 0xc88266,
  });
  // Subtle tritium aiming dot for iron sights
  const matSightDot = new THREE.MeshStandardMaterial({
    color: 0xe8f4ea, emissive: 0x355c3e, emissiveIntensity: 0.5, metalness: 0.05, roughness: 0.25,
  });
  // Ultra-clear anti-reflective coated optical glass (crystal-clear ADS sight picture)
  const matGlass = new THREE.MeshPhysicalMaterial({
    color: 0xdff2f8, metalness: 0.0, roughness: 0.06, transparent: true, opacity: 0.045,
    depthWrite: false, side: THREE.DoubleSide, clearcoat: 0.12, envMapIntensity: 0.2,
  });
  // Illuminated amber PGO-7V reticle (faded in by WeaponSystem on ADS)
  const matGlow = new THREE.MeshBasicMaterial({
    color: 0xff8c2b, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false,
  });
  const matGlowSoft = new THREE.MeshBasicMaterial({
    color: 0xffa44c, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending,
    depthWrite: false, toneMapped: false,
  });

  matSteelDark.name = 'steelDark';
  matSteel.name = 'steel';
  matChrome.name = 'chrome';
  matExhaust.name = 'exhaust';
  matTube.name = 'tube';
  matWarhead.name = 'warhead';
  matOrdnanceBand.name = 'ordnanceBand';
  matWood.name = 'wood';
  matWoodDark.name = 'woodDark';
  matPolymer.name = 'polymer';
  matBlack.name = 'black';
  matRubber.name = 'rubber';
  matBrass.name = 'brass';
  matAccent.name = 'accent';
  matSightDot.name = 'sightDot';
  matGlass.name = 'glass';
  matGlow.name = 'glow';
  matGlowSoft.name = 'glowSoft';

  return {
    matSteelDark, matSteel, matChrome, matExhaust, matTube, matWarhead, matOrdnanceBand,
    matWood, matWoodDark, matPolymer, matBlack, matRubber, matBrass, matAccent,
    matSightDot, matGlass, matGlow, matGlowSoft,
    ...createGloveMaterials({
      glove: 0x3c3e3a,
      palm: 0x524c42,
      dark: 0x20221e,
      sleeve: 0x282a24,
    }),
  };
}

// ---------------------------------------------------------------------------
// Held-pose Nanosuit 2.0 hand mounts — authentic RPG-7 shoulder-fired posture!
//   - RIGHT hand reaches forward to the FRONT trigger pistol grip (z ≈ -0.275)
//   - LEFT hand grasps the REAR vertical support grip (z ≈ -0.072) right ahead
//     of the wooden shoulder heat shield
// ---------------------------------------------------------------------------

const RPG_HANDS = {
  // Right firing hand wraps the FRONT trigger pistol grip; right forearm bends
  // outward-right (+X) back toward the right shoulder under the heat shield
  right: {
    position: [0.023, -0.146, -0.260],
    rotation: [0.08, 0.24, 0.04],
    sleeve: {
      points: [
        [0.030, -0.156, -0.242],
        [0.128, -0.238, -0.052],
        [0.228, -0.332, 0.172],
        [0.285, -0.448, 0.432],
      ],
      rWrist: 0.041,
      rElbow: 0.056,
    },
  },
  // Left support hand wraps the REAR vertical support grip (close behind firing grip)
  left: {
    gripStyle: 'vertical',
    position: [-0.024, -0.118, -0.060],
    rotation: [0.06, -0.22, -0.04],
    sleeve: {
      points: [
        [-0.035, -0.130, -0.044],
        [-0.142, -0.224, 0.122],
        [-0.246, -0.322, 0.332],
        [-0.306, -0.438, 0.572],
      ],
      rWrist: 0.041,
      rElbow: 0.056,
    },
  },
};

/** Both armored Nanosuit hands + forearms for the RPG held pose. */
export function buildHands({ mats = createMaterials() } = {}) {
  return buildGlovedHands({
    mats: {
      glove: mats.matGlove,
      glovePalm: mats.matGlovePalm,
      gloveDark: mats.matGloveDark,
      sleeve: mats.matSleeve,
      accent: mats.matAccent,
    },
    right: RPG_HANDS.right,
    left: RPG_HANDS.left,
  });
}

// ---------------------------------------------------------------------------
// Bare launcher + loaded PG-7VL warhead
// ---------------------------------------------------------------------------

/**
 * The complete RPG-7V2 launcher without hands, in held-frame coordinates.
 *
 * @param {{ mats?: object, muzzleLight?: THREE.PointLight|null }} [opts]
 */
export function buildWeapon({ mats = createMaterials(), muzzleLight = null } = {}) {
  const {
    matSteelDark, matSteel, matChrome, matExhaust, matTube, matWarhead, matOrdnanceBand,
    matWood, matWoodDark, matPolymer, matBlack, matRubber, matBrass, matAccent,
    matSightDot, matGlass, matGlow, matGlowSoft,
  } = mats;

  const root = new THREE.Group();
  root.name = 'weaponRoot';

  // ============================== LAUNCH TUBE ================================
  // Seamless stepped steel RPG-7 launch tube (z = +0.475 .. -0.538):
  // slim forward barrel over the dual grips (z = -0.538 .. -0.01), combustion
  // chamber swell tucked beneath the rear wooden heat shield (z = 0.0 .. +0.30),
  // tapering cleanly into the rear venturi throat (z = +0.475).
  const mainTube = lathe([
    [0.039, -0.475], // rear venturi throat junction (z = +0.475)
    [0.042, -0.340],
    [0.052, -0.270], // rear of combustion swell (z = +0.270)
    [0.054, -0.045], // front of combustion swell (z = +0.045)
    [0.043, 0.015],  // step down to forward barrel (z = -0.015)
    [0.041, 0.480],  // forward barrel above both grips (z = -0.480)
    [0.046, 0.494],  // stepped muzzle reinforcing sleeve
    [0.047, 0.534],  // muzzle lip (z = -0.534)
    [0.040, 0.538],  // chamfered muzzle crown
    [0.035, 0.538],  // inner bore entry
  ], matSteelDark, 28);
  add(root, mainTube, 0, BORE_Y, 0);

  // Subtle baked-enamel finish sleeve along forward tube section
  add(root, CZ(0.0416, 0.0424, 0.440, matTube, 26), 0, BORE_Y, -0.255);

  // Machined muzzle protector ring + deep hollow inner bore
  add(root, RING(0.0442, 0.0038, matSteel, 8, 28), 0, BORE_Y, -0.535);
  add(root, CZ(0.035, 0.035, 0.16, matBlack, 24, true), 0, BORE_Y, -0.455);
  const bore = add(root, new THREE.Mesh(new THREE.CircleGeometry(0.0348, 24), matBlack), 0, BORE_Y, -0.378, 0, Math.PI, 0);
  bore.name = 'rpg-bore';
  // Indexing notch lug at top of muzzle mouth (locks PG-7 warhead orientation)
  add(root, rounded(0.011, 0.013, 0.022, matSteel, 0.002, 1), 0, BORE_Y + 0.047, -0.520);

  // Rear flared venturi blast cone (z = +0.475 .. +0.710) with crisp wide deflector flange.
  // Profile descends first to form a solid inward-facing inner cone wall, then ascends
  // for the outward-facing blast flange & cone exterior (watertight from every rear angle!).
  const venturi = lathe([
    [0.034, -0.500], // inner choked throat (descending y -> inward normals!)
    [0.044, -0.555],
    [0.062, -0.640],
    [0.072, -0.710], // inner cone lip (z = +0.710)
    [0.104, -0.710], // signature wide RPG-7 flat circular blast deflector flange
    [0.104, -0.698],
    [0.080, -0.688],
    [0.068, -0.640],
    [0.048, -0.550],
    [0.036, -0.500], // choked venturi throat
    [0.039, -0.475], // junction into main tube
  ], matExhaust, 30);
  add(root, venturi, 0, BORE_Y, 0);
  add(root, RING(0.1035, 0.0042, matSteelDark, 8, 30), 0, BORE_Y, 0.704);
  // Dark recessed throat plug deep inside the venturi choke
  add(root, new THREE.Mesh(new THREE.CircleGeometry(0.0355, 22), matBlack), 0, BORE_Y, 0.502);

  // ================== CONTOURED RUSSIAN WOODEN HEAT SHIELD ===================
  // Authentic two-stage RPG-7 wooden shoulder heat shield BEHIND both grips
  // (z = -0.005 .. +0.470): bulges smoothly over the combustion chamber swell
  // (z = +0.01 .. +0.28) then continues as the slim rear wooden wrap to the venturi!
  const woodShield = lathe([
    [0.047, -0.468], // rear end at venturi collar (z = +0.468)
    [0.049, -0.455],
    [0.049, -0.285], // slim rear wooden tube section
    [0.060, -0.245], // rear taper up onto combustion chamber
    [0.064, -0.145], // combustion chamber swell peak
    [0.063, -0.025], // forward shoulder of heat shield
    [0.052, 0.005],  // front collar right behind rear support grip (z = -0.005)
  ], matWood, 28);
  add(root, woodShield, 0, BORE_Y, 0);

  // Subtle longitudinal wood seam grooves along the bulbous heat shield
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    add(
      root,
      rounded(0.0055, 0.0032, 0.22, matWoodDark, 0.0012, 1),
      Math.cos(a) * 0.0625,
      BORE_Y + Math.sin(a) * 0.0625,
      0.135,
      0,
      0,
      a + Math.PI / 2,
    );
  }
  // Three stamped parkerized steel retaining bands clamping the wooden heat shield
  const bands = [
    { z: 0.004, r: 0.0565, w: 0.022 },
    { z: 0.278, r: 0.0535, w: 0.020 },
    { z: 0.465, r: 0.0495, w: 0.024 },
  ];
  for (const b of bands) {
    add(root, CZ(b.r, b.r, b.w, matSteelDark, 26), 0, BORE_Y, b.z);
    add(root, RING(b.r + 0.0008, 0.0018, matSteel, 6, 26), 0, BORE_Y, b.z - b.w * 0.45);
    add(root, RING(b.r + 0.0008, 0.0018, matSteel, 6, 26), 0, BORE_Y, b.z + b.w * 0.45);
    add(root, rounded(0.018, 0.014, 0.018, matSteelDark, 0.0025, 1), 0, BORE_Y - b.r - 0.002, b.z);
    add(root, HEXBOLT(0.0026, 0.0022, matChrome), 0.010, BORE_Y - b.r - 0.003, b.z, 0, 0, Math.PI / 2);
    add(root, HEXBOLT(0.0026, 0.0022, matChrome), -0.010, BORE_Y - b.r - 0.003, b.z, 0, 0, Math.PI / 2);
  }

  // Subtle low-contrast military stencils on forward steel barrel & rear venturi collar
  const labelMat = new THREE.MeshBasicMaterial({
    map: makeStencilTexture('RPG-7V2', '40MM // SINGLE-USE HE'),
    transparent: true, depthWrite: false, opacity: 0.56,
  });
  add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.125, 0.028), labelMat), 0.0428, BORE_Y + 0.006, -0.375, 0, Math.PI / 2, 0).renderOrder = 3;
  const warnMat = new THREE.MeshBasicMaterial({
    map: makeStencilTexture('BACKBLAST', 'CLEAR 15M REAR'),
    transparent: true, depthWrite: false, opacity: 0.48,
  });
  add(root, new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.026), warnMat), -0.0496, BORE_Y + 0.004, 0.375, 0, -Math.PI / 2, 0).renderOrder = 3;

  // ========================== FOLDING IRON SIGHTS ============================
  // 1. Tall Soviet folding front hooded iron sight near muzzle (z = -0.478)
  add(root, CZ(0.0455, 0.0455, 0.036, matSteelDark, 24), 0, BORE_Y, -0.478);
  add(root, rounded(0.022, 0.022, 0.040, matSteelDark, 0.003, 2), 0, BORE_Y + 0.050, -0.478);
  for (const sx of [-1, 1]) {
    add(root, PROF([
      [-0.494, BORE_Y + 0.056], [-0.490, BORE_Y + 0.118], [-0.474, BORE_Y + 0.120],
      [-0.464, BORE_Y + 0.104], [-0.462, BORE_Y + 0.056],
    ], 0.0038, matSteelDark, 0.0012), sx * 0.0102, 0, 0);
  }
  add(root, box(0.0032, 0.042, 0.0055, matSteel), 0, BORE_Y + 0.088, -0.478);
  add(root, box(0.0026, 0.0028, 0.0016, matSightDot), 0, BORE_Y + 0.106, -0.474);
  add(root, cyl(0.0026, 0.0026, 0.026, matChrome, 10), 0, BORE_Y + 0.060, -0.478, 0, 0, Math.PI / 2);

  // 2. Open folding rear range-ladder iron sight directly above rear grip (z = -0.072)
  //    True hollow ladder frame facing along Z (side uprights + range crossbars, open middle!)
  add(root, CZ(0.0465, 0.0465, 0.040, matSteelDark, 24), 0, BORE_Y, -0.072);
  add(root, rounded(0.024, 0.018, 0.040, matSteelDark, 0.003, 2), 0, BORE_Y + 0.050, -0.072);
  for (const sx of [-1, 1]) {
    add(root, rounded(0.0042, 0.060, 0.009, matSteelDark, 0.0012, 1), sx * 0.0095, BORE_Y + 0.086, -0.072);
  }
  add(root, box(0.022, 0.0042, 0.0085, matSteelDark), 0, BORE_Y + 0.114, -0.072);
  add(root, box(0.018, 0.0036, 0.007, matSteel), 0, BORE_Y + 0.092, -0.072);
  add(root, box(0.018, 0.0036, 0.007, matSteel), 0, BORE_Y + 0.074, -0.072);

  // ===================== SIDE-MOUNTED PGO-7V OPTICAL SCOPE ===================
  // Mounted cleanly on the authentic left-side dovetail bracket right above the
  // rear support grip (`z = -0.065`) so ADS puts the eye naturally at the ocular
  // while the wooden heat shield & venturi bell extend cleanly behind the shoulder!
  const SCOPE_X = -0.050;
  const SCOPE_Y = BORE_Y + 0.102;
  const SCOPE_Z = -0.055;

  // Left receiver dovetail rail & quick-detach throw lever (visible in reference photo!)
  add(root, rounded(0.015, 0.026, 0.118, matSteelDark, 0.003, 2), -0.046, BORE_Y + 0.014, -0.055);
  add(root, rounded(0.008, 0.012, 0.060, matSteel, 0.002, 1), -0.056, BORE_Y + 0.012, -0.048, 0.14, 0, 0);
  add(root, cyl(0.0046, 0.0046, 0.014, matChrome, 12), -0.055, BORE_Y + 0.016, -0.075, 0, 0, Math.PI / 2);

  // Swept machined aluminum scope arm bridging left dovetail up to PGO-7V tube
  add(root, smoothProf([
    [-0.098, BORE_Y + 0.018], [-0.010, BORE_Y + 0.018], [-0.024, SCOPE_Y - 0.018],
    [-0.078, SCOPE_Y - 0.018],
  ], 0.015, matSteelDark, 0.003, 2), -0.052, 0, 0);
  add(root, rounded(0.030, 0.014, 0.076, matSteelDark, 0.003, 2), -0.050, SCOPE_Y - 0.020, SCOPE_Z + 0.005);

  // PGO-7V main stepped cylindrical optical housing (wide clear inner bore)
  const scopeBody = lathe([
    [0.0235, -0.095], // ocular collar
    [0.0225, -0.055],
    [0.0205, -0.035], // central turret tube
    [0.0205, 0.045],
    [0.0245, 0.075],  // flared front objective bell
    [0.0255, 0.118],
    [0.0225, 0.122],  // front sunshade lip
  ], matSteelDark, 24);
  add(root, scopeBody, SCOPE_X, SCOPE_Y, SCOPE_Z);

  // Twin scope mounting rings & hex clamp screws
  for (const dz of [-0.026, 0.034]) {
    add(root, CZ(0.0225, 0.0225, 0.014, matSteel, 22), SCOPE_X, SCOPE_Y, SCOPE_Z + dz);
    add(root, HEXBOLT(0.0022, 0.002, matChrome), SCOPE_X - 0.021, SCOPE_Y + 0.010, SCOPE_Z + dz, 0, 0, Math.PI / 2);
  }
  // Knurled elevation & windage turret drums + illumination dial
  add(root, cyl(0.0082, 0.0086, 0.014, matSteel, 14), SCOPE_X, SCOPE_Y + 0.025, SCOPE_Z + 0.004);
  add(root, cyl(0.0068, 0.0068, 0.012, matSteel, 14), SCOPE_X - 0.024, SCOPE_Y, SCOPE_Z + 0.004, 0, 0, Math.PI / 2);
  add(root, cyl(0.0062, 0.0062, 0.005, matAccent, 14), SCOPE_X - 0.029, SCOPE_Y, SCOPE_Z + 0.004, 0, 0, Math.PI / 2);

  // Soft corrugated black rubber eyecup at the ocular end (z = SCOPE_Z + 0.095 .. +0.138)
  const eyecup = lathe([
    [0.0215, -0.138],
    [0.0250, -0.136],
    [0.0220, -0.126],
    [0.0245, -0.117],
    [0.0220, -0.106],
    [0.0235, -0.095],
  ], matRubber, 22);
  add(root, eyecup, SCOPE_X, SCOPE_Y, SCOPE_Z);

  // Clear objective glass + illuminated amber reticle (faded in on ADS)
  add(root, new THREE.Mesh(new THREE.CircleGeometry(0.021, 22), matGlass), SCOPE_X, SCOPE_Y, SCOPE_Z - 0.110, 0, Math.PI, 0).renderOrder = 2;
  const reticle = add(root, new THREE.Mesh(new THREE.CircleGeometry(0.0022, 18), matGlow), SCOPE_X, SCOPE_Y, SCOPE_Z + 0.094);
  reticle.renderOrder = 4;
  add(root, new THREE.Mesh(new THREE.RingGeometry(0.0062, 0.0072, 24), matGlowSoft), SCOPE_X, SCOPE_Y, SCOPE_Z + 0.0942).renderOrder = 4;
  const sightLocal = new THREE.Vector3(SCOPE_X, SCOPE_Y, SCOPE_Z + 0.094);

  // ============== DUAL FORWARD RPG-7 GRIPS (MATCHING REFERENCE) ==============
  // 1. FRONT FIRING / TRIGGER PISTOL GRIP (z = -0.355 .. -0.228) — RIGHT HAND!
  //    Stamped steel firing-mechanism housing clamped cleanly under forward tube
  add(root, CZ(0.0445, 0.0445, 0.030, matSteelDark, 24), 0, BORE_Y, -0.320);
  add(root, CZ(0.0445, 0.0445, 0.028, matSteelDark, 24), 0, BORE_Y, -0.252);
  add(root, rounded(0.036, 0.048, 0.118, matSteelDark, 0.004, 2), 0, -0.036, -0.288);
  // Flush assembly pins on firing mechanism receiver
  for (const [z, y] of [[-0.324, -0.038], [-0.256, -0.038], [-0.290, -0.024]]) {
    add(root, cyl(0.0030, 0.0030, 0.040, matChrome, 10), 0, y, z, 0, 0, Math.PI / 2);
  }
  // Cross-bolt manual safety button with subtle crimson-rust fire collar
  add(root, cyl(0.0052, 0.0052, 0.044, matSteel, 14), 0, -0.048, -0.246, 0, 0, Math.PI / 2);
  add(root, cyl(0.0054, 0.0054, 0.0032, matAccent, 14), -0.020, -0.048, -0.246, 0, 0, Math.PI / 2);

  // Signature RPG-7 exposed external cocking hammer spur behind firing housing
  add(root, PROF([
    [-0.244, -0.042], [-0.226, -0.056], [-0.214, -0.068],
    [-0.220, -0.076], [-0.236, -0.066], [-0.248, -0.058],
  ], 0.011, matSteel, 0.0018), 0, 0, 0);

  // Compact angular-rounded Soviet stamped steel trigger guard (`PROF_HOLE`)
  add(root, PROF_HOLE([
    [-0.358, -0.038], [-0.292, -0.038], [-0.290, -0.098], [-0.304, -0.106],
    [-0.344, -0.104], [-0.360, -0.082], [-0.360, -0.052],
  ], [
    [-0.348, -0.048], [-0.302, -0.048], [-0.301, -0.088], [-0.310, -0.096],
    [-0.338, -0.095], [-0.350, -0.078],
  ], 0.020, matSteelDark, 0.0022), 0, 0, 0);

  // Curved steel trigger (`trigger` handle pivots on launch)
  const trigger = new THREE.Group();
  trigger.name = 'trigger';
  trigger.position.set(0, -0.052, -0.320);
  root.add(trigger);
  add(trigger, rounded(0.0064, 0.018, 0.0060, matSteel, 0.0016, 1), 0, -0.010, 0.002, 0.22);
  add(trigger, rounded(0.0060, 0.014, 0.0056, matSteel, 0.0015, 1), 0, -0.022, -0.003, -0.20);

  // Iconic straight-vertical Soviet RPG-7 Bakelite firing pistol grip (z = -0.302 .. -0.244)
  // Dark steel grip core frame + reddish-brown bakelite side grip panels + retention screw
  add(root, smoothProf([
    [-0.302, -0.056], [-0.244, -0.056], [-0.240, -0.115], [-0.242, -0.208],
    [-0.252, -0.218], [-0.292, -0.218], [-0.302, -0.208], [-0.304, -0.115],
  ], 0.034, matSteelDark, 0.004, 2), 0, 0, 0);
  // Sculpted reddish-brown bakelite / varnished wood grip scales on both flanks
  add(root, smoothProf([
    [-0.299, -0.068], [-0.247, -0.068], [-0.244, -0.204], [-0.253, -0.213],
    [-0.291, -0.213], [-0.299, -0.204],
  ], 0.041, matWood, 0.0055, 3), 0, 0, 0);
  // Subtle recessed bakelite grip panel screw & bottom steel butt plate
  add(root, cyl(0.0042, 0.0042, 0.043, matSteel, 12), 0, -0.138, -0.273, 0, 0, Math.PI / 2);
  add(root, rounded(0.038, 0.010, 0.062, matSteelDark, 0.0025, 1), 0, -0.216, -0.272);

  // 2. REAR VERTICAL SUPPORT GRIP (z = -0.106 .. -0.042) — LEFT SUPPORT HAND!
  //    Directly in front of the wooden heat shield, slightly shorter & sleeker
  //    with NO trigger guard (exact RPG-7V2 reference geometry!)
  add(root, rounded(0.038, 0.030, 0.068, matSteelDark, 0.004, 2), 0, -0.026, -0.072);
  // Curved forward-flared metal neck collar transitioning cleanly into handle
  add(root, smoothProf([
    [-0.108, -0.034], [-0.040, -0.034], [-0.044, -0.062], [-0.098, -0.062],
  ], 0.038, matWoodDark, 0.004, 2), 0, 0, 0);
  // Smooth straight-vertical reddish-brown bakelite support handle (y = -0.056 .. -0.178)
  add(root, smoothProf([
    [-0.096, -0.054], [-0.048, -0.054], [-0.046, -0.168], [-0.056, -0.180],
    [-0.088, -0.180], [-0.098, -0.168],
  ], 0.037, matWood, 0.006, 3), 0, 0, 0);
  // Subtle steel fastener pin & smooth rounded heel cap
  add(root, cyl(0.0036, 0.0036, 0.039, matSteel, 12), 0, -0.114, -0.072, 0, 0, Math.PI / 2);
  add(root, rounded(0.034, 0.008, 0.050, matSteelDark, 0.0025, 1), 0, -0.179, -0.072);

  // Compact sling swivel eyes mounted cleanly on the tube collars (no floating strap noodle)
  add(root, RING(0.011, 0.0028, matSteel, 6, 16), 0.045, BORE_Y - 0.020, -0.415, 0, Math.PI / 2, 0);
  add(root, RING(0.011, 0.0028, matSteel, 6, 16), 0.048, BORE_Y - 0.020, 0.455, 0, Math.PI / 2, 0);

  // ======================== LOADED PG-7VL HE WARHEAD =========================
  // Exposed as `rocket` handle: hidden by WeaponSystem on the exact launch frame
  // so the player watches the round fire out of the open tube mouth.
  const rocket = new THREE.Group();
  rocket.name = 'rpg-rocket';
  root.add(rocket);

  const ROCKET_Z = -0.525; // seated flush into the muzzle collar (zero gap!)

  // 1. Booster motor neck & rear turbine nozzle (seated into the muzzle bore)
  const boosterNeck = lathe([
    [0.031, -0.090], // tucked cleanly inside the hollow tube mouth
    [0.033, -0.020],
    [0.037, 0.015],
    [0.051, 0.050],  // rear taper into HE warhead body
  ], matSteelDark, 24);
  add(rocket, boosterNeck, 0, BORE_Y, ROCKET_Z);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    add(
      rocket,
      cyl(0.0040, 0.0040, 0.010, matBlack, 8),
      Math.cos(a) * 0.035,
      BORE_Y + Math.sin(a) * 0.035,
      ROCKET_Z - 0.012,
      Math.PI / 2,
      0,
      a,
    );
  }

  // 2. Sculpted PG-7VL high-explosive warhead body (sleek olive-sage proportions)
  const warheadBody = lathe([
    [0.050, 0.045],
    [0.068, 0.088],
    [0.077, 0.145],
    [0.079, 0.210],
    [0.078, 0.275],
    [0.074, 0.320],
  ], matWarhead, 28);
  add(rocket, warheadBody, 0, BORE_Y, ROCKET_Z);

  // Tactical yellow-ochre HE-AT ordnance band + machined steel crimp rings
  add(rocket, CZ(0.0794, 0.0792, 0.022, matOrdnanceBand, 28), 0, BORE_Y, ROCKET_Z - 0.228);
  add(rocket, RING(0.0785, 0.0026, matSteelDark, 6, 28), 0, BORE_Y, ROCKET_Z - 0.142);
  add(rocket, RING(0.0765, 0.0028, matSteel, 6, 28), 0, BORE_Y, ROCKET_Z - 0.312);

  // 3. Ballistic ogive nose cone (matched olive-sage warhead finish + dark fuze collar)
  const noseCone = lathe([
    [0.074, 0.318],
    [0.069, 0.365],
    [0.056, 0.430],
    [0.038, 0.495],
    [0.021, 0.545],
    [0.012, 0.578],
  ], matWarhead, 26);
  add(rocket, noseCone, 0, BORE_Y, ROCKET_Z);

  // 4. Piezoelectric standoff impact fuze probe (machined brass + steel collar)
  add(rocket, CZ(0.0135, 0.0135, 0.018, matSteel, 16), 0, BORE_Y, ROCKET_Z - 0.584);
  const fuzeProbe = lathe([
    [0.011, 0.592],
    [0.0095, 0.628],
    [0.012, 0.642],
    [0.0095, 0.662],
    [0.006, 0.676],
    [0.001, 0.680],
  ], matBrass, 16);
  add(rocket, fuzeProbe, 0, BORE_Y, ROCKET_Z);

  // 5. Four crisp folded stabilizer fins tucked cleanly along the rear warhead taper
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(0.115, 0);
  finShape.lineTo(0.108, 0.016);
  finShape.lineTo(0.078, 0.044);
  finShape.lineTo(0.026, 0.036);
  finShape.lineTo(0, 0.014);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.0045, bevelEnabled: false, curveSegments: 1,
  });
  finGeo.translate(0, 0, -0.00225);
  finGeo.rotateY(Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const fin = new THREE.Mesh(finGeo, matSteel);
    fin.position.set(0, BORE_Y, ROCKET_Z - 0.015);
    fin.rotation.z = a;
    fin.translateY(0.056);
    rocket.add(fin);
  }

  // Subtle ordnance stencils along the warhead flanks
  const warheadLabelMat = new THREE.MeshBasicMaterial({
    map: makeStencilTexture('PG-7VL', 'HE-AT // HIGH YIELD'),
    transparent: true, depthWrite: false, opacity: 0.60,
  });
  add(rocket, new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.028), warheadLabelMat), 0.0796, BORE_Y + 0.004, ROCKET_Z - 0.185, 0, Math.PI / 2, 0).renderOrder = 3;
  add(rocket, new THREE.Mesh(new THREE.PlaneGeometry(0.115, 0.028), warheadLabelMat), -0.0796, BORE_Y + 0.004, ROCKET_Z - 0.185, 0, -Math.PI / 2, 0).renderOrder = 3;

  // ============================ MUZZLE FLASH RIG ============================
  const muzzleLocal = new THREE.Vector3(0, BORE_Y, -0.58);
  const { flashGroup, flashMats } = createFlashRig({
    parent: root,
    muzzleLocal,
    muzzleLight,
    size: 2.35,
    color: 0xffb85c,
    coreColor: 0xfff6dc,
    coneColor: 0xff9238,
    jets: 4,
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
    reticle,
    sightLocal,
    barrels: null,
    pump: null,
    rocket,
    muzzleLight,
  };
}
