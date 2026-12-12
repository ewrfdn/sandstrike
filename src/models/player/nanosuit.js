/**
 * Full-body Nanosuit 2.0 armored human protagonist (`player-nanosuit`).
 *
 * Sculpted after Crysis Nanosuit 2.0 exosuit anatomy:
 *   - Heroic athletic proportions (~1.86 m tall, feet grounded cleanly at y = 0, facing -Z)
 *   - Braided carbon-fiber artificial muscle bundles (pectorals, radiating back
 *     latissimus fans, trapezius hood, 6-pack abs, multi-pod deltoids, biceps/triceps,
 *     quads/hamstrings/calves)
 *   - Segmented weathered brushed-titanium exosuit plating (8-vertebra articulated
 *     dorsal spine carapace, contoured helmet shell, elbow/forearm gauntlets,
 *     knuckle & phalanx finger caps, iliac hip wings, kneecaps, shin greaves)
 *   - Glowing metallic crimson-ruby swept tactical visor & amber inner conduits
 *   - Real weapon mounting under `handR.weaponSocket` (default `vxr7` MP7, also
 *     supports `shotgun`, `gatling`, `rpg`) with exact 2-bone analytical arm IK
 *     driving two-hand aiming AND multi-phase tactical reload choreography:
 *       mag release & pull -> fresh mag insertion -> charging-handle rack -> ready
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createNanosuitMaterials } from './materials.js';
import { getWeaponType } from '../weapons/index.js';

/** Catalog / Model Viewer metadata. */
export const meta = {
  id: 'player-nanosuit',
  kind: 'player',
  group: 'player',
  label: '主角 · 纳米装甲特战员',
  poses: ['idle', 'aim', 'reload', 'reload_out', 'reload_in', 'reload_rack', 'walk'],
  defaultPose: 'idle',
};

const ARM_UPPER_LEN = 0.30;
const ARM_FORE_LEN = 0.27;
const HAND_GRIP_OFFSET = 0.078; // closed-finger palm grip center distance past wrist pivot
const WEAPON_WORLD_SCALE = 0.76; // 1:1 human tactical PDW proportion

// Scratch math objects for zero-allocation IK & pose evaluation
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vU = new THREE.Vector3();
const _vV = new THREE.Vector3();
const _vW = new THREE.Vector3();
const _m4 = new THREE.Matrix4();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qC = new THREE.Quaternion();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Geometry sculpting helpers
// ---------------------------------------------------------------------------

function add(parent, mesh, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function rb(w, h, d, mat, r = 0.008, seg = 2) {
  const rad = Math.max(0.0015, Math.min(r, Math.min(w, h, d) * 0.45));
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, rad), mat);
}

function cyl(rTop, rBot, h, mat, seg = 14) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, false), mat);
}

function sphere(r, mat, sx = 1, sy = 1, sz = 1, ws = 16, hs = 12) {
  const geo = new THREE.SphereGeometry(r, ws, hs);
  if (sx !== 1 || sy !== 1 || sz !== 1) geo.scale(sx, sy, sz);
  return new THREE.Mesh(geo, mat);
}

/** Organic sculpted muscle bundle tapered smoothly along local Y. */
function muscleBundle(radius, length, mat, { sx = 1, sz = 1, topPinch = 0.42, botPinch = 0.46, seg = 16 } = {}) {
  const pts = [
    [0.002, -length * 0.5],
    [radius * botPinch, -length * 0.44],
    [radius * 0.86, -length * 0.24],
    [radius * 1.0, 0.0],
    [radius * 0.94, length * 0.24],
    [radius * topPinch, length * 0.44],
    [0.002, length * 0.5],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, seg);
  if (sx !== 1 || sz !== 1) geo.scale(sx, 1, sz);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Beveled polygonal armor plate extruded along local Z (centered). */
function armorPlate(ptsXY, thickness, mat, bevel = 0.005) {
  const b = Math.max(0.001, Math.min(bevel, thickness * 0.38));
  const shape = new THREE.Shape();
  ptsXY.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  shape.closePath();
  const depth = Math.max(0.002, thickness - b * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 2,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/**
 * Build one articulated Nanosuit gauntlet hand (`side`: -1 left, +1 right).
 * Local origin = wrist pivot; palm & fingers hang toward -Y, back of hand faces
 * outward (+X for right, -X for left), thumb faces -Z (forward when arm hangs).
 */
function buildNanoHand(side, mats) {
  const { matMuscle, matArmor, matArmorDark, matJoint, matAccent } = mats;
  const hand = new THREE.Group();
  hand.name = side < 0 ? 'handL' : 'handR';

  // Wrist actuator ball & inner palm core
  add(hand, sphere(0.036, matJoint, 0.9, 0.85, 1.05, 12, 10), 0, -0.005, 0);
  add(hand, rb(0.044, 0.072, 0.076, matJoint, 0.012, 2), 0, -0.048, -0.004);
  // Sculpted dorsal metacarpal titanium armor plate (matches reference back-of-hand shell!)
  add(hand, armorPlate([
    [-0.032, 0.032], [0.032, 0.032], [0.036, -0.022], [0.022, -0.038],
    [-0.022, -0.038], [-0.036, -0.022],
  ], 0.016, matArmor, 0.004), side * 0.022, -0.046, -0.004, 0, side * Math.PI * 0.5, 0);
  // Prominent titanium knuckle armor bar across the 4 knuckles
  add(hand, rb(0.018, 0.022, 0.076, matArmor, 0.006, 2), side * 0.022, -0.082, -0.005);
  // Micro amber status node on outer wrist ridge
  add(hand, rb(0.008, 0.012, 0.012, matAccent, 0.002, 1), side * 0.026, -0.024, 0.016);

  // Four curled armored fingers with bright titanium phalanx caps (reference image!)
  for (let i = 0; i < 4; i++) {
    const z = -0.028 + i * 0.0185;
    const lenScale = i === 1 ? 1.06 : i === 3 ? 0.86 : 0.98;
    // Proximal phalanx
    add(hand, cyl(0.0082, 0.0076, 0.034 * lenScale, matJoint, 8), side * 0.012, -0.098, z, 0, 0, -side * 0.42);
    add(hand, rb(0.013, 0.022 * lenScale, 0.014, matArmor, 0.0035, 1), side * 0.017, -0.098, z, 0, 0, -side * 0.42);
    // Mid phalanx curled inward toward palm
    add(hand, cyl(0.0072, 0.0066, 0.028 * lenScale, matJoint, 8), -side * 0.006, -0.114, z, 0, 0, -side * 1.25);
    add(hand, rb(0.012, 0.018 * lenScale, 0.013, matArmor, 0.003, 1), -side * 0.006, -0.118, z, 0, 0, -side * 1.25);
    // Distal fingertip pad
    add(hand, sphere(0.0068, matArmorDark, 1, 1, 1, 8, 6), -side * 0.021, -0.106, z);
  }

  // Opposable armored thumb curling forward & inward
  add(hand, muscleBundle(0.016, 0.044, matMuscle, { seg: 10 }), -side * 0.012, -0.056, -0.038, 0.45, 0, side * 0.25);
  add(hand, rb(0.014, 0.024, 0.016, matArmor, 0.004, 1), -side * 0.018, -0.076, -0.052, 0.65, 0, side * 0.38);
  add(hand, sphere(0.0085, matArmor, 1, 1.1, 1, 8, 6), -side * 0.024, -0.092, -0.058);

  return hand;
}

/** Build one heroic muscular arm (deltoid -> upper arm -> armored elbow/forearm -> gauntlet). */
function buildNanoArm(side, mats) {
  const { matMuscle, matMuscleDark, matArmor, matArmorDark, matJoint } = mats;
  const shoulder = new THREE.Group();
  shoulder.name = side < 0 ? 'shoulderL' : 'shoulderR';

  const upperArm = new THREE.Group();
  upperArm.name = side < 0 ? 'upperArmL' : 'upperArmR';
  shoulder.add(upperArm);

  // ---- Massive multi-pod Crysis deltoid (anterior / lateral / posterior muscle heads) ----
  add(upperArm, sphere(0.092, matMuscle, 1.06, 1.02, 1.12, 18, 14), side * 0.015, -0.012, 0.0);
  add(upperArm, muscleBundle(0.068, 0.145, matMuscle, { sx: 0.92, sz: 0.85 }), side * 0.022, -0.038, -0.038, 0.24, 0, -side * 0.18);
  add(upperArm, muscleBundle(0.072, 0.155, matMuscle, { sx: 0.94, sz: 0.88 }), side * 0.026, -0.038, 0.040, -0.22, 0, -side * 0.18);
  // Flush contoured dark-graphite acromion shoulder cap hugging the deltoid crown (no sticking fins!)
  add(upperArm, sphere(0.074, matArmorDark, 0.92, 0.32, 0.84, 16, 10), side * 0.004, 0.066, 0.002, 0.0, 0, -side * 0.26);

  // ---- Sculpted biceps & triceps carbon-fiber muscle bundles ----
  add(upperArm, muscleBundle(0.058, 0.245, matMuscle, { sx: 0.95, sz: 0.95 }), side * 0.006, -0.155, -0.020, 0.05, 0, 0);
  add(upperArm, muscleBundle(0.062, 0.255, matMuscle, { sx: 1.0, sz: 0.96 }), side * 0.012, -0.155, 0.026, -0.06, 0, 0);
  add(upperArm, muscleBundle(0.048, 0.22, matMuscleDark, { sx: 0.88, sz: 0.92 }), -side * 0.022, -0.158, 0.0);
  // Outer humeral graphite brace strip linking shoulder to elbow guard
  add(upperArm, rb(0.022, 0.14, 0.044, matArmorDark, 0.006, 2), side * 0.058, -0.175, 0.010);

  // ---- Forearm pivot (elbow at y = -ARM_UPPER_LEN) ----
  const forearm = new THREE.Group();
  forearm.name = side < 0 ? 'forearmL' : 'forearmR';
  forearm.position.set(0, -ARM_UPPER_LEN, 0);
  upperArm.add(forearm);

  // Elbow hinge sphere + iconic weathered brushed-titanium elbow guard (reference!)
  add(forearm, sphere(0.052, matJoint, 0.95, 0.95, 1.05, 14, 10), 0, 0.004, 0.004);
  add(forearm, armorPlate([
    [-0.042, 0.056], [0.042, 0.056], [0.056, 0.0], [0.044, -0.058],
    [0.0, -0.072], [-0.044, -0.058], [-0.056, 0.0],
  ], 0.028, matArmor, 0.007), side * 0.028, -0.018, 0.036, 0.22, side * 0.55, 0);
  add(forearm, rb(0.036, 0.068, 0.034, matArmor, 0.008, 2), side * 0.046, -0.016, 0.016, 0, 0, -side * 0.12);

  // Sculpted braided forearm muscle bundles (tapered toward wrist)
  add(forearm, muscleBundle(0.054, 0.245, matMuscle, { topPinch: 0.72, botPinch: 0.56 }), side * 0.006, -0.125, -0.010);
  add(forearm, muscleBundle(0.050, 0.235, matMuscle, { topPinch: 0.68, botPinch: 0.52 }), -side * 0.008, -0.128, 0.014);

  // Beveled brushed-titanium forearm gauntlet armor shell (reference outer plate!)
  add(forearm, armorPlate([
    [-0.034, 0.095], [0.034, 0.095], [0.042, 0.01], [0.028, -0.098],
    [-0.028, -0.098], [-0.042, 0.01],
  ], 0.022, matArmor, 0.006), side * 0.042, -0.145, 0.012, 0.06, side * Math.PI * 0.5, 0);
  // Dark graphite wrist actuator cuff
  add(forearm, cyl(0.040, 0.038, 0.048, matArmorDark, 14), 0, -0.245, 0);
  add(forearm, rb(0.022, 0.052, 0.046, matArmor, 0.005, 2), side * 0.032, -0.242, 0.006);

  // Hand pivot at wrist (y = -ARM_FORE_LEN)
  const hand = buildNanoHand(side, mats);
  hand.position.set(0, -ARM_FORE_LEN, 0);
  forearm.add(hand);

  return { shoulder, upperArm, forearm, hand };
}

/** Build one powerful armored leg (thigh -> knee -> shin greave -> tactical boot). */
function buildNanoLeg(side, mats) {
  const { matMuscle, matMuscleDark, matArmor, matArmorDark, matJoint, matAccent } = mats;
  const thigh = new THREE.Group();
  thigh.name = side < 0 ? 'thighL' : 'thighR';

  // Hip joint ball
  add(thigh, sphere(0.095, matMuscleDark, 1.0, 1.0, 1.04, 14, 10), 0, -0.01, 0);
  // Sculpted quadriceps (front), outer vastus sweep, and hamstrings (back)
  add(thigh, muscleBundle(0.090, 0.43, matMuscle, { sx: 0.96, sz: 1.02, topPinch: 0.78, botPinch: 0.58 }), side * 0.010, -0.215, -0.024);
  add(thigh, muscleBundle(0.086, 0.42, matMuscle, { sx: 0.92, sz: 0.96, topPinch: 0.76, botPinch: 0.54 }), side * 0.014, -0.215, 0.028);
  add(thigh, muscleBundle(0.068, 0.36, matMuscleDark, { sx: 0.85, sz: 0.9 }), -side * 0.034, -0.195, 0.004);
  // Subtle amber-orange inner-thigh nanotech conduit strip (matches reference bottom-center!)
  add(thigh, rb(0.014, 0.22, 0.026, matAccent, 0.005, 1), -side * 0.074, -0.21, 0.012, 0, 0, -side * 0.08);
  // Outer brushed-titanium thigh armor plate
  add(thigh, armorPlate([
    [-0.048, 0.14], [0.048, 0.14], [0.064, 0.01], [0.042, -0.14],
    [-0.042, -0.14], [-0.064, 0.01],
  ], 0.024, matArmor, 0.007), side * 0.082, -0.21, 0.002, 0, side * Math.PI * 0.5, side * 0.06);

  // ---- Shin / Knee pivot (y = -0.44 from hip -> y_world = 0.54) ----
  const shin = new THREE.Group();
  shin.name = side < 0 ? 'shinL' : 'shinR';
  shin.position.set(0, -0.44, 0);
  thigh.add(shin);

  // Articulated knee joint & heavy beveled titanium knee cap
  add(shin, sphere(0.062, matJoint, 0.96, 1.0, 1.02, 14, 10), 0, 0, 0);
  add(shin, armorPlate([
    [-0.044, 0.056], [0.044, 0.056], [0.058, 0.006], [0.042, -0.056],
    [0.0, -0.068], [-0.042, -0.056], [-0.058, 0.006],
  ], 0.030, matArmor, 0.008), 0, 0.004, -0.064, 0.06, 0, 0);

  // Sculpted muscular calf (gastrocnemius dual heads in back) + solid tibia core
  add(shin, muscleBundle(0.072, 0.41, matMuscle, { sx: 0.94, sz: 1.04, topPinch: 0.76, botPinch: 0.64 }), 0, -0.195, 0.020);
  add(shin, muscleBundle(0.058, 0.42, matMuscleDark, { topPinch: 0.76, botPinch: 0.72 }), 0, -0.215, -0.010);
  add(shin, cyl(0.044, 0.048, 0.14, matMuscleDark, 14), 0, -0.385, 0.004); // continuous ankle bridge into boot!

  // Segmented brushed-titanium shin greave (tucked flush against tibia) & outer calf brace
  add(shin, armorPlate([
    [-0.042, 0.142], [0.042, 0.142], [0.048, -0.02], [0.034, -0.142],
    [-0.034, -0.142], [-0.048, -0.02],
  ], 0.022, matArmor, 0.006), 0, -0.215, -0.046, -0.04, 0, 0);
  add(shin, rb(0.022, 0.24, 0.050, matArmorDark, 0.006, 2), side * 0.055, -0.21, 0.006);

  // ---- High-Top Armored Combat Boot (ankle pivot at y = -0.435 -> y_world = 0.105) ----
  const foot = new THREE.Group();
  foot.name = side < 0 ? 'footL' : 'footR';
  foot.position.set(0, -0.435, 0);
  shin.add(foot);

  // Seamless high-top armored ankle collar wrapping the lower tibia
  add(foot, cyl(0.050, 0.056, 0.072, matArmorDark, 14), 0, 0.004, 0.002);
  add(foot, rb(0.072, 0.052, 0.058, matArmor, 0.014, 2), 0, 0.006, -0.024, -0.18, 0, 0); // front ankle plate
  // Sculpted armored boot upper & sloped vamp (athletic tactical silhouette)
  add(foot, rb(0.102, 0.064, 0.215, matArmorDark, 0.022, 2), 0, -0.058, -0.036);
  add(foot, rb(0.090, 0.054, 0.132, matArmorDark, 0.020, 2), 0, -0.034, -0.068, 0.36, 0, 0);
  // Dark armored instep strap & brushed-titanium heel stabilizer
  add(foot, rb(0.098, 0.022, 0.078, matArmor, 0.007, 2), 0, -0.036, -0.072, 0.34, 0, 0);
  add(foot, rb(0.088, 0.066, 0.058, matArmorDark, 0.014, 2), 0, -0.050, 0.056, -0.12, 0, 0);
  add(foot, rb(0.064, 0.044, 0.026, matArmor, 0.008, 2), 0, -0.048, 0.076, -0.12, 0, 0);
  // Streamlined contoured armored toe guard (dark graphite with subtle titanium ridge)
  add(foot, sphere(0.052, matArmorDark, 0.96, 0.62, 1.24, 14, 10), 0, -0.066, -0.124);
  add(foot, rb(0.058, 0.018, 0.046, matArmor, 0.006, 2), 0, -0.054, -0.130, 0.28, 0, 0);
  // Contoured tactical rubber-armored lugged sole (bottom = -0.105 -> world y = 0.0!)
  add(foot, rb(0.110, 0.024, 0.252, matJoint, 0.008, 2), 0, -0.093, -0.040);

  return { thigh, shin, foot };
}

/** Build the streamlined Crysis Nanosuit 2.0 helmet (aerodynamic shell + angular V-swept crimson visor). */
function buildNanoHead(mats) {
  const { matMuscle, matArmor, matArmorDark, matJoint, matVisor } = mats;
  const head = new THREE.Group();
  head.name = 'head';

  // Sleek aerodynamic helmet cranium (athletic tapered front-to-back silhouette)
  add(head, sphere(0.102, matArmorDark, 0.86, 1.04, 1.12, 24, 18), 0, 0.108, 0.008);
  // Flush left & right brushed-titanium cranial shell halves framing the dark dorsal seam
  for (const sx of [-1, 1]) {
    add(head, sphere(0.101, matArmor, 0.44, 0.94, 1.02, 18, 14), sx * 0.046, 0.112, 0.012, 0, 0, -sx * 0.08);
    // Low-profile flush ear comms housing
    add(head, cyl(0.024, 0.026, 0.014, matArmor, 16), sx * 0.086, 0.090, 0.012, 0, 0, Math.PI / 2);
    add(head, cyl(0.012, 0.012, 0.018, matArmorDark, 12), sx * 0.088, 0.090, 0.012, 0, 0, Math.PI / 2);
    // Flush sculpted angular cheekbone & jaw plates tapering inward toward chin
    add(head, rb(0.022, 0.042, 0.084, matArmor, 0.008, 2), sx * 0.068, 0.060, -0.036, 0.22, sx * 0.34, sx * 0.14);
    add(head, rb(0.018, 0.030, 0.058, matArmorDark, 0.007, 2), sx * 0.050, 0.042, -0.066, 0.18, sx * 0.56, sx * 0.10);
  }

  // ---- AGGRESSIVE HAWK-BROW HOOD & ANGULAR V-SWEPT CRIMSON VISOR (Crysis Reference!) ----
  // Dark recessed eye-cavity backing behind visor
  add(head, sphere(0.092, matJoint, 0.88, 0.42, 0.96, 18, 10), 0, 0.098, -0.022, 0.12, 0, 0);
  // Two swept angular metallic crimson visor facets meeting in a crisp predatory V at the nose!
  for (const sx of [-1, 1]) {
    add(head, rb(0.056, 0.024, 0.014, matVisor, 0.005, 2), sx * 0.030, 0.098, -0.096, 0.14, -sx * 0.48, sx * 0.18);
    // Side temple visor wing wrapping sleekly back toward ear
    add(head, rb(0.036, 0.019, 0.012, matVisor, 0.004, 2), sx * 0.064, 0.103, -0.072, 0.10, -sx * 1.05, sx * 0.10);
    // Sloped dark brow hood overhanging each eye in an aggressive V angle
    add(head, rb(0.064, 0.020, 0.042, matArmorDark, 0.006, 2), sx * 0.032, 0.118, -0.086, 0.26, -sx * 0.44, sx * 0.22);
    // Titanium lower orbital cheek ridge framing under the crimson visor
    add(head, rb(0.052, 0.015, 0.026, matArmor, 0.005, 2), sx * 0.034, 0.078, -0.090, 0.14, -sx * 0.52, sx * 0.14);
  }
  // Sharp nose-bridge brow wedge
  add(head, rb(0.020, 0.026, 0.024, matArmorDark, 0.005, 2), 0, 0.102, -0.106, 0.24, 0, 0);

  // Compact dark-graphite angular respirator chin guard (matches Crysis reference!)
  add(head, rb(0.056, 0.038, 0.058, matArmorDark, 0.012, 2), 0, 0.044, -0.076, 0.22, 0, 0);
  add(head, rb(0.038, 0.024, 0.022, matJoint, 0.006, 2), 0, 0.038, -0.102, 0.18, 0, 0);
  for (let i = -1; i <= 1; i++) {
    add(head, rb(0.026, 0.0035, 0.008, matArmor, 0.001, 1), 0, 0.038 + i * 0.0065, -0.112);
  }
  // Flush sculpted nape / occipital armor curving smoothly down into the cervical spine
  add(head, rb(0.074, 0.068, 0.038, matArmorDark, 0.016, 2), 0, 0.062, 0.084, -0.32, 0, 0);
  add(head, rb(0.052, 0.058, 0.026, matArmor, 0.010, 2), 0, 0.056, 0.094, -0.34, 0, 0);
  add(head, muscleBundle(0.054, 0.105, matMuscle, { sx: 1.0, sz: 0.96 }), 0, 0.005, 0.012);

  return head;
}

// ---------------------------------------------------------------------------
// Analytical 2-bone left-arm IK solver (exact hand-to-foregrip / mag / latch)
// ---------------------------------------------------------------------------

/**
 * Solve exact 2-bone IK for the left arm (`shoulderL -> upperArmL -> forearmL -> handL`)
 * so `handL`'s grip center reaches `targetChestPos` (expressed in `chest` local space).
 */
function solveLeftArmIK(parts, targetChestPos, poleChestDir, handRoll = 0) {
  const { shoulderL, upperArmL, forearmL, handL } = parts;
  const L1 = ARM_UPPER_LEN;
  const L2 = ARM_FORE_LEN + HAND_GRIP_OFFSET;

  // Shoulder position in chest space
  const S = _vA.copy(shoulderL.position);
  const D = _vB.copy(targetChestPos).sub(S);
  const rawDist = D.length();
  const minD = Math.abs(L1 - L2) + 0.025;
  const maxD = L1 + L2 - 0.006;
  const dist = clamp(rawDist, minD, maxD);
  const u = _vU.copy(D).multiplyScalar(1 / Math.max(1e-5, rawDist));

  // Law of cosines for shoulder angle
  const cosA = clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // Build elbow bend direction `v` orthogonal to `u` along `poleChestDir`
  const v = _vV.copy(poleChestDir);
  v.addScaledVector(u, -v.dot(u));
  if (v.lengthSq() < 1e-6) v.set(-1, -0.5, 0.5);
  v.normalize();

  // Elbow world/chest position E = S + u * (cosA * L1) + v * (sinA * L1)
  const E = _vC.copy(S).addScaledVector(u, cosA * L1).addScaledVector(v, sinA * L1);

  // Build chest-space basis for upperArmL (bone points along local -Y, +Z toward back/elbow)
  const upperDir = _vD.copy(E).sub(S).normalize();
  const upperY = upperDir.clone().negate(); // local +Y points elbow -> shoulder
  const upperZ = _vW.copy(v);
  upperZ.addScaledVector(upperY, -upperZ.dot(upperY));
  if (upperZ.lengthSq() < 1e-6) upperZ.set(0, 0, 1);
  upperZ.normalize();
  const upperX = new THREE.Vector3().crossVectors(upperY, upperZ).normalize();
  upperZ.crossVectors(upperX, upperY).normalize();
  _m4.makeBasis(upperX, upperY, upperZ);
  _qA.setFromRotationMatrix(_m4);

  // Apply to upperArmL (shoulderL stays at identity so upperArmL quaternion IS chest-space)
  shoulderL.quaternion.identity();
  upperArmL.quaternion.copy(_qA);

  // Build chest-space basis for forearmL (bone points along local -Y from E to T)
  const foreDir = _vD.copy(targetChestPos).sub(E).normalize();
  const foreY = foreDir.clone().negate();
  const foreZ = _vW.copy(v);
  foreZ.addScaledVector(foreY, -foreZ.dot(foreY));
  if (foreZ.lengthSq() < 1e-6) foreZ.set(0, 0, 1);
  foreZ.normalize();
  const foreX = new THREE.Vector3().crossVectors(foreY, foreZ).normalize();
  foreZ.crossVectors(foreX, foreY).normalize();
  _m4.makeBasis(foreX, foreY, foreZ);
  _qB.setFromRotationMatrix(_m4);

  // Convert desired chest-space forearm orientation to upperArmL-local space
  _qC.copy(_qA).invert().multiply(_qB);
  forearmL.quaternion.copy(_qC);

  // Orient handL cleanly to grip the target
  handL.rotation.set(0.15, handRoll, 0.25);
}

// ---------------------------------------------------------------------------
// Full-body protagonist builder
// ---------------------------------------------------------------------------

/**
 * Build the complete articulated Nanosuit protagonist holding a real weapon.
 *
 * @param {{ mats?: object, weaponId?: string }} [opts]
 * @returns {{
 *   root: THREE.Group,
 *   parts: object,
 *   mats: object,
 *   weapon: object,
 *   weaponMats: object,
 *   weaponId: string,
 *   applyPose: (name?: string) => string,
 *   setReloadProgress: (t: number) => void,
 *   setWeapon: (weaponId: string) => void,
 *   dispose: () => void,
 * }}
 */
export function buildNanosuitProtagonist({ mats = createNanosuitMaterials(), weaponId = 'vxr7' } = {}) {
  const { matMuscle, matMuscleDark, matArmor, matArmorDark, matJoint, matAccent } = mats;

  const root = new THREE.Group();
  root.name = 'player-nanosuit';

  // ---- 1. Pelvis / Glutes / Iliac Hip Armor (pivot at y = 0.98) ----
  const pelvis = new THREE.Group();
  pelvis.name = 'pelvis';
  pelvis.position.set(0, 0.98, 0);
  root.add(pelvis);

  // Core pelvic block + sculpted athletic glutes (exact reference silhouette!)
  add(pelvis, rb(0.32, 0.16, 0.21, matMuscleDark, 0.05, 2), 0, 0.01, 0.005);
  for (const sx of [-1, 1]) {
    add(pelvis, sphere(0.102, matMuscle, 0.96, 1.06, 0.96, 16, 12), sx * 0.095, -0.025, 0.048);
    // Flared brushed-titanium iliac hip wing armor
    add(pelvis, armorPlate([
      [-0.072, 0.055], [0.072, 0.055], [0.088, -0.025], [0.048, -0.068],
      [-0.048, -0.068], [-0.088, -0.025],
    ], 0.026, matArmor, 0.007), sx * 0.162, 0.018, 0.008, 0, sx * Math.PI * 0.5, sx * 0.14);
  }
  // Armored front codpiece & sacrum rear clamp
  add(pelvis, armorPlate([
    [-0.068, 0.062], [0.068, 0.062], [0.050, -0.064], [0.0, -0.088], [-0.050, -0.064],
  ], 0.032, matArmorDark, 0.008), 0, -0.018, -0.104);
  add(pelvis, armorPlate([
    [-0.058, 0.068], [0.058, 0.068], [0.036, -0.052], [-0.036, -0.052],
  ], 0.026, matArmor, 0.007), 0, 0.022, 0.114);
  // Contoured pelvic armor belt & spare magazine pouch on left hip (no flat boxy ledge!)
  add(pelvis, sphere(0.175, matArmorDark, 1.02, 0.24, 0.72, 18, 10), 0, 0.078, 0.002);
  add(pelvis, rb(0.038, 0.096, 0.058, matArmorDark, 0.008, 2), -0.184, 0.045, -0.050);
  add(pelvis, rb(0.028, 0.020, 0.048, matArmor, 0.004, 1), -0.190, 0.070, -0.050);

  // ---- 2. Lower Spine / Sculpted Waist & Six-Pack Abdomen ----
  const spine = new THREE.Group();
  spine.name = 'spine';
  spine.position.set(0, 0.085, 0);
  pelvis.add(spine);

  // Smooth anatomical waist-to-ribcage organic core (eliminates flat horizontal cylinder cap!)
  add(spine, sphere(0.168, matMuscleDark, 0.94, 1.20, 0.74, 20, 14), 0, 0.145, 0.004);
  // Sculpted flat athletic myofiber abdominal armor pads (flush V-taper, not protruding spheres!)
  for (let row = 0; row < 3; row++) {
    const padW = 0.056 + row * 0.007;
    const xOff = 0.036 + row * 0.004;
    const zOff = -0.106 - row * 0.005;
    for (const sx of [-1, 1]) {
      add(spine, rb(padW, 0.052, 0.032, matMuscle, 0.013, 2), sx * xOff, 0.038 + row * 0.064, zOff, 0.06, -sx * 0.14, 0);
    }
  }
  // Dark armored linea alba center rib seam & side oblique muscle bands
  add(spine, rb(0.016, 0.195, 0.022, matArmorDark, 0.005, 1), 0, 0.105, -0.118);
  for (const sx of [-1, 1]) {
    add(spine, muscleBundle(0.054, 0.25, matMuscle, { sx: 0.72, sz: 1.08 }), sx * 0.128, 0.128, -0.014, 0, 0, -sx * 0.14);
    add(spine, muscleBundle(0.062, 0.26, matMuscle, { sx: 1.02, sz: 0.85 }), sx * 0.066, 0.130, 0.094, 0, 0, sx * 0.08);
  }
  // Lower 3 titanium dorsal spine vertebrae
  for (let i = 0; i < 3; i++) {
    const w = 0.044 + i * 0.006;
    add(spine, armorPlate([
      [-w, 0.024], [w, 0.024], [w * 0.72, -0.026], [-w * 0.72, -0.026],
    ], 0.026, matArmor, 0.006), 0, 0.036 + i * 0.068, 0.132 + i * 0.004, -0.06, 0, 0);
  }

  // ---- 3. Heroic Broad Chest, Radiating Back Muscle Fans & Upper Spine ----
  const chest = new THREE.Group();
  chest.name = 'chest';
  chest.position.set(0, 0.215, 0);
  spine.add(chest);

  // Core muscular ribcage volume
  add(chest, sphere(0.215, matMuscleDark, 1.08, 0.96, 0.72, 20, 16), 0, 0.18, 0.005);

  // Front sculpted pectoral muscle carapace + armored sternum plate
  for (const sx of [-1, 1]) {
    add(chest, sphere(0.115, matMuscle, 1.08, 0.84, 0.78, 16, 12), sx * 0.104, 0.215, -0.102, 0.1, -sx * 0.18, 0);
    // Clavicle / collarbone brushed-titanium armor bridge
    add(chest, rb(0.145, 0.042, 0.052, matArmor, 0.012, 2), sx * 0.118, 0.312, -0.088, 0.18, -sx * 0.24, sx * 0.18);
    // Dark tactical rib-cage frame strap under pectorals
    add(chest, rb(0.11, 0.030, 0.034, matArmorDark, 0.008, 2), sx * 0.112, 0.115, -0.132, 0.12, -sx * 0.22, -sx * 0.15);
  }
  add(chest, armorPlate([
    [-0.046, 0.095], [0.046, 0.095], [0.062, 0.01], [0.038, -0.095],
    [-0.038, -0.095], [-0.062, 0.01],
  ], 0.028, matArmor, 0.007), 0, 0.205, -0.158);
  // Subtle glowing amber nano core indicator in upper sternum recess
  add(chest, rb(0.024, 0.012, 0.010, matAccent, 0.003, 1), 0, 0.268, -0.170);

  // ---- HEROIC CRYSIS BACK: Broad Trapezius + Radiating Latissimus Muscle Fans ----
  // Trapezius hood sweeping from broad shoulders up into the neck collar
  for (const sx of [-1, 1]) {
    add(chest, muscleBundle(0.088, 0.24, matMuscle, { sx: 1.0, sz: 0.88 }), sx * 0.095, 0.315, 0.052, -0.22, 0, sx * 0.62);
    // Five layered radiating latissimus & rhomboid carbon-fiber muscle bundles (exact reference!)
    const latSpecs = [
      { y: 0.265, r: 0.066, len: 0.23, rz: 1.15, z: 0.112 },
      { y: 0.210, r: 0.064, len: 0.24, rz: 1.02, z: 0.120 },
      { y: 0.152, r: 0.058, len: 0.22, rz: 0.88, z: 0.118 },
      { y: 0.095, r: 0.052, len: 0.19, rz: 0.72, z: 0.110 },
      { y: 0.042, r: 0.046, len: 0.16, rz: 0.56, z: 0.102 },
    ];
    for (const l of latSpecs) {
      add(
        chest,
        muscleBundle(l.r, l.len, matMuscle, { sx: 0.82, sz: 0.68 }),
        sx * 0.118,
        l.y,
        l.z,
        -0.12,
        sx * 0.28,
        -sx * l.rz,
      );
    }
    // Scapula brushed-titanium wing clips bracketing the spine
    add(chest, armorPlate([
      [-0.042, 0.052], [0.042, 0.036], [0.032, -0.058], [-0.036, -0.042],
    ], 0.022, matArmor, 0.006), sx * 0.088, 0.245, 0.146, -0.14, sx * 0.34, -sx * 0.22);
  }

  // ---- Signature Upper 5 Brushed-Titanium Articulated Vertebrae (Reference Spine!) ----
  for (let i = 0; i < 5; i++) {
    const t = i / 4;
    const w = 0.056 + Math.sin(t * Math.PI) * 0.018;
    const y = 0.045 + i * 0.072;
    const z = 0.148 + Math.sin(t * Math.PI) * 0.022 - t * 0.025;
    add(chest, armorPlate([
      [-w, 0.028], [w, 0.028], [w * 0.76, -0.032], [0, -0.040], [-w * 0.76, -0.032],
    ], 0.030, matArmor, 0.007), 0, y, z, -0.14 + t * 0.34, 0, 0);
    // Dark spinal groove rivet between vertebrae
    add(chest, rb(0.032, 0.014, 0.016, matArmorDark, 0.004, 1), 0, y - 0.034, z - 0.006);
  }

  // ---- 4. Neck & Crysis Nanosuit Helmet ----
  const neck = new THREE.Group();
  neck.name = 'neck';
  neck.position.set(0, 0.355, -0.005);
  chest.add(neck);
  add(neck, cyl(0.062, 0.078, 0.095, matMuscle, 14), 0, 0.032, 0.008);
  add(neck, rb(0.068, 0.066, 0.032, matArmor, 0.008, 2), 0, 0.042, 0.066, 0.18, 0, 0);

  const head = buildNanoHead(mats);
  head.position.set(0, 0.065, -0.006);
  neck.add(head);

  // ---- 5. Muscular Armored Arms ----
  const leftArm = buildNanoArm(-1, mats);
  leftArm.shoulder.position.set(-0.272, 0.285, 0.012);
  chest.add(leftArm.shoulder);

  const rightArm = buildNanoArm(1, mats);
  rightArm.shoulder.position.set(0.272, 0.285, 0.012);
  chest.add(rightArm.shoulder);

  // ---- 6. Muscular Armored Legs ----
  const leftLeg = buildNanoLeg(-1, mats);
  leftLeg.thigh.position.set(-0.125, 0, 0);
  pelvis.add(leftLeg.thigh);

  const rightLeg = buildNanoLeg(1, mats);
  rightLeg.thigh.position.set(0.125, 0, 0);
  pelvis.add(rightLeg.thigh);

  // ---- 7. Real Weapon Socket & Left Palm Grip Anchor ----
  const weaponSocket = new THREE.Group();
  weaponSocket.name = 'weaponSocket';
  // Positioned right inside handR's closed fingers so the grip never detaches!
  weaponSocket.position.set(-0.014, -0.076, -0.022);
  rightArm.hand.add(weaponSocket);

  // Exact closed-finger grip center inside handL for millimeter-accurate IK & mag locking
  const handLGrip = new THREE.Object3D();
  handLGrip.name = 'handLGrip';
  handLGrip.position.set(0.012, -HAND_GRIP_OFFSET, -0.010);
  leftArm.hand.add(handLGrip);

  const parts = {
    pelvis,
    spine,
    chest,
    neck,
    head,
    shoulderL: leftArm.shoulder,
    upperArmL: leftArm.upperArm,
    forearmL: leftArm.forearm,
    handL: leftArm.hand,
    shoulderR: rightArm.shoulder,
    upperArmR: rightArm.upperArm,
    forearmR: rightArm.forearm,
    handR: rightArm.hand,
    thighL: leftLeg.thigh,
    shinL: leftLeg.shin,
    footL: leftLeg.foot,
    thighR: rightLeg.thigh,
    shinR: rightLeg.shin,
    footR: rightLeg.foot,
    weaponSocket,
  };

  // ---- Attach real weapon model (default VXR-7 MP7) ----
  let activeWeaponId = weaponId;
  let weaponMats = null;
  let weapon = null;
  let magBase = null;
  let spareBase = null;
  let chargeBase = null;
  let pumpBase = null;
  let rocketBase = null;

  const disposeWeapon = () => {
    if (!weapon) return;
    const geos = new Set();
    const wMats = new Set();
    const wTexs = new Set();
    weapon.root.traverse((obj) => {
      if (obj.geometry) geos.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
      for (const m of list) wMats.add(m);
    });
    if (weaponMats) for (const m of Object.values(weaponMats)) if (m) wMats.add(m);
    for (const m of wMats) {
      for (const k of Object.keys(m)) {
        if (m[k] && m[k].isTexture) wTexs.add(m[k]);
      }
    }
    weapon.root.removeFromParent();
    for (const g of geos) g.dispose();
    for (const t of wTexs) t.dispose();
    for (const m of wMats) m.dispose();
    weapon = null;
    weaponMats = null;
  };

  // Grip-anchor offset in raw weapon coordinates so each weapon sits naturally in handR
  const WEAPON_GRIP_ANCHOR = {
    vxr7: { pos: [0.0, 0.088, -0.008], foregrip: [0.0, -0.106, -0.335], scale: WEAPON_WORLD_SCALE },
    shotgun: { pos: [0.0, 0.115, -0.255], foregrip: [0.0, -0.032, -0.46], scale: 0.72 },
    gatling: { pos: [0.0, 0.215, -0.28], foregrip: [0.0, -0.155, -0.455], scale: 0.66 },
    rpg: { pos: [0.0, 0.11, -0.37], foregrip: [0.0, -0.095, -0.22], scale: 0.70 },
  };

  function mountWeapon(nextId = 'vxr7') {
    disposeWeapon();
    activeWeaponId = nextId;
    const type = getWeaponType(nextId);
    weaponMats = type.createMaterials();
    weapon = type.buildWeapon({ mats: weaponMats, muzzleLight: null });
    const cfg = WEAPON_GRIP_ANCHOR[type.id] || WEAPON_GRIP_ANCHOR.vxr7;
    weapon.root.scale.setScalar(cfg.scale);
    weapon.root.position.set(
      cfg.pos[0] * cfg.scale,
      cfg.pos[1] * cfg.scale,
      cfg.pos[2] * cfg.scale,
    );
    // Align weapon forward (-Z) cleanly along handR's grip forward (-Z)
    weapon.root.rotation.set(0, 0, 0);
    weaponSocket.add(weapon.root);

    magBase = weapon.magazine ? { pos: weapon.magazine.position.clone(), rot: weapon.magazine.rotation.clone() } : null;
    spareBase = weapon.spareMagazine ? { pos: weapon.spareMagazine.position.clone(), rot: weapon.spareMagazine.rotation.clone() } : null;
    chargeBase = weapon.charging ? { pos: weapon.charging.position.clone() } : null;
    pumpBase = weapon.pump ? { pos: weapon.pump.position.clone() } : null;
    rocketBase = weapon.rocket ? { pos: weapon.rocket.position.clone(), visible: weapon.rocket.visible } : null;
  }

  mountWeapon(weaponId);

  // ---- Pose reset & helper to map a weapon-local point into `chest` space ----
  function resetRig() {
    pelvis.position.set(0, 0.98, 0);
    pelvis.rotation.set(0, 0, 0);
    spine.rotation.set(0, 0, 0);
    chest.rotation.set(0, 0, 0);
    neck.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);

    leftArm.shoulder.rotation.set(0, 0, 0);
    leftArm.upperArm.rotation.set(0, 0, 0);
    leftArm.forearm.rotation.set(0, 0, 0);
    leftArm.hand.rotation.set(0, 0, 0);

    rightArm.shoulder.rotation.set(0, 0, 0);
    rightArm.upperArm.rotation.set(0, 0, 0);
    rightArm.forearm.rotation.set(0, 0, 0);
    rightArm.hand.rotation.set(0, 0, 0);

    weaponSocket.rotation.set(0, 0, 0);
    if (weapon?.magazine && magBase) {
      weapon.magazine.position.copy(magBase.pos);
      weapon.magazine.rotation.copy(magBase.rot);
      weapon.magazine.visible = true;
    }
    if (weapon?.spareMagazine && spareBase) {
      weapon.spareMagazine.position.copy(spareBase.pos);
      weapon.spareMagazine.rotation.copy(spareBase.rot);
      weapon.spareMagazine.visible = false;
    }
    if (weapon?.charging && chargeBase) {
      weapon.charging.position.copy(chargeBase.pos);
    }
    if (weapon?.pump && pumpBase) {
      weapon.pump.position.copy(pumpBase.pos);
    }
    if (weapon?.rocket && rocketBase) {
      weapon.rocket.position.copy(rocketBase.pos);
      weapon.rocket.visible = true;
    }

    leftLeg.thigh.rotation.set(0, 0, 0);
    leftLeg.shin.rotation.set(0, 0, 0);
    leftLeg.foot.rotation.set(0, 0, 0);
    rightLeg.thigh.rotation.set(0, 0, 0);
    rightLeg.shin.rotation.set(0, 0, 0);
    rightLeg.foot.rotation.set(0, 0, 0);
  }

  function weaponPointToChest(localPt, out = new THREE.Vector3()) {
    root.updateMatrixWorld(true);
    out.copy(localPt);
    weapon.root.localToWorld(out);
    chest.worldToLocal(out);
    return out;
  }

  // ---- Combat-Aim Base Posture (shared foundation for `aim` & `reload`) ----
  // Uses an authentic bladed right-handed rifle stance (left shoulder angled forward,
  // right arm tucked cleanly to sternum) so BOTH foregrip and magwell stay comfortably
  // inside left-arm IK reach with a natural bent elbow at every reload frame!
  function applyAimBase({ tiltGun = 0, liftGun = 0 } = {}) {
    pelvis.position.set(0, 0.945, 0);
    pelvis.rotation.set(0.04, -0.32, 0);
    spine.rotation.set(0.06, -0.07, 0);
    chest.rotation.set(0.05, -0.07, 0);
    // Counter-rotate head toward target (-Z); negative X tilts visor gently DOWN
    head.rotation.set(-0.06, 0.42, 0.04);

    // Athletic wide combat stance (feet firmly planted)
    leftLeg.thigh.rotation.set(0.30, 0.14, -0.06);
    leftLeg.shin.rotation.set(-0.32, 0, 0);
    leftLeg.foot.rotation.set(0.02, 0, 0.04);

    rightLeg.thigh.rotation.set(-0.24, -0.10, 0.08);
    rightLeg.shin.rotation.set(-0.18, 0, 0);
    rightLeg.foot.rotation.set(0.38, 0, -0.06);

    // Right arm braced: stock tucked into right shoulder pocket, lifted high enough
    // during reload that the magwell and magazine swap stay in clear open air!
    rightArm.upperArm.rotation.set(0.56 + liftGun * 0.16, 0.22 + tiltGun * 0.06, 0.16 - tiltGun * 0.06);
    rightArm.forearm.rotation.set(1.36 + liftGun * 0.06, 0.38 + tiltGun * 0.10, -0.32);
    rightArm.hand.rotation.set(-0.18, -0.14, -0.08);
    // Aim weapon forward along world -Z (compensating bladed torso yaw) + clear reload cant
    weaponSocket.rotation.set(-1.50 + liftGun * 0.18, 0.44 - tiltGun * 0.08, 0.08 + tiltGun * 0.44);
  }

  /**
   * Lock `magObj` directly onto `handLGrip`'s exact live world position so the
   * magazine rides inside `handL`'s closed fingers with 0.0 mm detachment!
   */
  const _wepWorldQ = new THREE.Quaternion();
  const _invWepQ = new THREE.Quaternion();
  const _handWorldQ = new THREE.Quaternion();
  const _magBaseQ = new THREE.Quaternion();
  const _magCarryQ = new THREE.Quaternion();
  const _palmWorld = new THREE.Vector3();
  const _palmInWep = new THREE.Vector3();
  const _gripOffWep = new THREE.Vector3();

  function snapMagToLeftHand(magObj, magLocalGrip, baseRotEuler, alignBlend = 1.0) {
    root.updateMatrixWorld(true);
    handLGrip.getWorldPosition(_palmWorld);
    weapon.root.getWorldQuaternion(_wepWorldQ);
    _invWepQ.copy(_wepWorldQ).invert();

    // Blend between seated magwell orientation (`alignBlend = 1`) and natural
    // tilted carry orientation (`alignBlend = 0`) while moving to/from hip pouch.
    _magBaseQ.setFromEuler(baseRotEuler);
    _magCarryQ.setFromEuler(new THREE.Euler(
      baseRotEuler.x - 0.36,
      baseRotEuler.y + 0.14,
      baseRotEuler.z - 0.28,
    ));
    magObj.quaternion.copy(_magCarryQ).slerp(_magBaseQ, clamp(alignBlend, 0, 1));

    // Place `magObj` in `weapon.root` local space so `magLocalGrip` == `_palmWorld`!
    _palmInWep.copy(_palmWorld);
    weapon.root.worldToLocal(_palmInWep);
    _gripOffWep.copy(magLocalGrip).applyQuaternion(magObj.quaternion);
    magObj.position.copy(_palmInWep).sub(_gripOffWep);
  }

  /**
   * Drive continuous full-body tactical reload animation at progress `t` in [0, 1].
   * Every frame keeps `handL` comfortably within anatomical arm reach AND snaps
   * the held magazine / spare magazine directly to `handLGrip` so the magazine
   * NEVER floats or detaches from the hand!
   */
  function setReloadProgress(tRaw) {
    const t = clamp(Number(tRaw) || 0, 0, 1);
    resetRig();

    // Smooth gun cant & visor glance DOWN toward the weapon during reload
    const cantIn = smoothstep(0.0, 0.12, t) * (1 - smoothstep(0.90, 1.0, t));
    const seatBump = Math.sin(smoothstep(0.70, 0.78, t) * Math.PI) * 0.26;
    applyAimBase({ tiltGun: cantIn, liftGun: cantIn * 0.42 + seatBump });
    // Keep head facing the weapon while pitching visor DOWN to watch the mag swap
    head.rotation.set(-0.22 * cantIn - 0.05, 0.42 - 0.10 * cantIn, 0.06 * cantIn);

    const cfg = WEAPON_GRIP_ANCHOR[activeWeaponId] || WEAPON_GRIP_ANCHOR.vxr7;
    const forePt = weaponPointToChest(new THREE.Vector3(...cfg.foregrip));
    // Left hip spare-magazine pouch in chest space (clearly below & beside waist)
    const pouchPt = new THREE.Vector3(-0.25, -0.21, -0.13);
    // Grip the lower shaft/baseplate so the upper mag stick & brass rounds stay clearly visible above the fist!
    const magLocalGrip = new THREE.Vector3(0.0, -0.112, 0.0);

    // Helper: read exact live chest-space position of any child part on the weapon
    const livePartInChest = (obj, localOff) => {
      root.updateMatrixWorld(true);
      const p = localOff.clone();
      obj.localToWorld(p);
      chest.worldToLocal(p);
      return p;
    };

    // Seated magazine grip point & exact downward magwell exit direction in chest space
    const magSeatedPt = weapon.magazine ? livePartInChest(weapon.magazine, magLocalGrip) : forePt.clone();
    const magTopPt = weapon.magazine ? livePartInChest(weapon.magazine, new THREE.Vector3(0, 0.02, 0)) : magSeatedPt.clone().add(new THREE.Vector3(0, 0.1, 0));
    const magExitDir = magSeatedPt.clone().sub(magTopPt).normalize();
    const magBelowPt = magSeatedPt.clone().addScaledVector(magExitDir, 0.20);
    const magAlignPt = magSeatedPt.clone().addScaledVector(magExitDir, 0.15);

    // Animate charging handle travel first so IK reads its live world position
    if (t >= 0.78 && t < 0.90 && weapon.charging && chargeBase) {
      const pull = Math.sin(smoothstep(0.78, 0.90, t) * Math.PI);
      weapon.charging.position.z = chargeBase.pos.z + pull * 0.085;
    }

    const chLocal = new THREE.Vector3(-0.028, 0.0, 0.0);
    const chPt = weapon.charging ? livePartInChest(weapon.charging, chLocal) : forePt.clone();

    // 1. Compute smooth, 100%-reachable chest-space trajectory for `handL`
    const handTarget = new THREE.Vector3();
    let handRoll = 0.0;

    if (t < 0.14) {
      // Release vertical foregrip -> reach onto seated magazine
      const k = smoothstep(0.0, 0.14, t);
      handTarget.lerpVectors(forePt, magSeatedPt, k);
      handRoll = 0.22 * k;
    } else if (t < 0.30) {
      // Pull empty magazine 20 cm straight down out of the MP7 grip into clear view!
      const k = smoothstep(0.14, 0.30, t);
      handTarget.lerpVectors(magSeatedPt, magBelowPt, k);
      handRoll = 0.22 + 0.12 * k;
    } else if (t < 0.44) {
      // Sweep empty magazine all the way down to the left hip dump pouch
      const k = smoothstep(0.30, 0.44, t);
      handTarget.lerpVectors(magBelowPt, pouchPt, k);
      handRoll = 0.34;
    } else if (t < 0.54) {
      // Swap magazines inside the left hip pouch (fresh mag drawn right at the hip!)
      const k = smoothstep(0.44, 0.54, t);
      handTarget.copy(pouchPt);
      handTarget.y -= Math.sin(k * Math.PI) * 0.04;
      handRoll = 0.32;
    } else if (t < 0.65) {
      // Bring fresh magazine up from left hip pouch to align beneath magwell
      const k = smoothstep(0.54, 0.65, t);
      handTarget.lerpVectors(pouchPt, magAlignPt, k);
      handRoll = 0.32 - 0.10 * k;
    } else if (t < 0.74) {
      // Drive fresh magazine straight UP into the grip magwell!
      const k = smoothstep(0.65, 0.74, t);
      handTarget.lerpVectors(magAlignPt, magSeatedPt, k);
      handRoll = 0.22;
    } else if (t < 0.80) {
      // Sweep hand from seated mag up to rear charging handle
      const k = smoothstep(0.74, 0.80, t);
      handTarget.lerpVectors(magSeatedPt, chPt, k);
      handRoll = 0.22 - 0.40 * k;
    } else if (t < 0.90) {
      // Grip and rack charging handle back & release!
      handTarget.copy(chPt);
      handRoll = -0.18;
    } else {
      // Return smoothly onto vertical foregrip
      const k = smoothstep(0.90, 1.0, t);
      handTarget.lerpVectors(chPt, forePt, k);
      handRoll = -0.18 * (1 - k);
    }

    // 2. Solve left-arm 2-bone IK FIRST so `handLGrip` reaches its exact pose
    solveLeftArmIK(parts, handTarget, new THREE.Vector3(-0.78, -0.58, 0.38), handRoll);

    // 3. Snap held magazine / spareMagazine 1:1 onto `handLGrip` — ZERO detachment!
    if (weapon.magazine && magBase) {
      if (t < 0.14 || t >= 0.74) {
        weapon.magazine.visible = true;
        weapon.magazine.position.copy(magBase.pos);
        weapon.magazine.rotation.copy(magBase.rot);
      } else if (t < 0.46) {
        weapon.magazine.visible = true;
        const align = 1 - smoothstep(0.28, 0.42, t);
        snapMagToLeftHand(weapon.magazine, magLocalGrip, magBase.rot, align);
      } else {
        weapon.magazine.visible = false;
      }
    }

    if (weapon.spareMagazine && spareBase) {
      if (t >= 0.49 && t < 0.74) {
        weapon.spareMagazine.visible = true;
        const align = smoothstep(0.58, 0.66, t);
        snapMagToLeftHand(weapon.spareMagazine, magLocalGrip, spareBase.rot, align);
      } else {
        weapon.spareMagazine.visible = false;
      }
    }

    root.updateMatrixWorld(true);
  }

  let currentPose = 'idle';

  function applyPose(name = 'idle') {
    resetRig();
    currentPose = name;

    if (name === 'idle') {
      // Iconic Crysis reference hero stance: broad shoulders, head glancing
      // slightly left-forward, right armored hand holding rifle low-ready!
      pelvis.position.set(0, 0.975, 0);
      pelvis.rotation.set(0, -0.14, 0);
      spine.rotation.set(0.03, 0.06, 0);
      chest.rotation.set(0.04, 0.14, 0);
      head.rotation.set(-0.04, -0.34, 0.04);

      leftLeg.thigh.rotation.set(0.08, 0.10, -0.06);
      leftLeg.shin.rotation.set(-0.10, 0, 0);
      leftLeg.foot.rotation.set(0.02, 0, 0.05);

      rightLeg.thigh.rotation.set(-0.10, -0.12, 0.07);
      rightLeg.shin.rotation.set(-0.08, 0, 0);
      rightLeg.foot.rotation.set(0.18, 0, -0.06);

      // Left muscular arm poised heroically at side (slightly flexed, clenched armored fist)
      leftArm.upperArm.rotation.set(-0.06, -0.10, -0.22);
      leftArm.forearm.rotation.set(0.32, 0.18, 0.08);
      leftArm.hand.rotation.set(0.08, 0.12, 0.10);

      // Right armored arm holds the MP7 low-ready at right side (reference pose!)
      rightArm.upperArm.rotation.set(0.10, 0.12, 0.20);
      rightArm.forearm.rotation.set(0.38, -0.06, -0.06);
      rightArm.hand.rotation.set(-0.08, 0.06, -0.05);
      weaponSocket.rotation.set(-0.62, 0.08, -0.04);
    } else if (name === 'aim') {
      applyAimBase({ tiltGun: 0, liftGun: 0 });
      const cfg = WEAPON_GRIP_ANCHOR[activeWeaponId] || WEAPON_GRIP_ANCHOR.vxr7;
      const forePt = weaponPointToChest(new THREE.Vector3(...cfg.foregrip));
      solveLeftArmIK(parts, forePt, new THREE.Vector3(-0.72, -0.62, 0.35), 0.05);
    } else if (name === 'reload_out') {
      setReloadProgress(0.30);
    } else if (name === 'reload_in') {
      setReloadProgress(0.62);
    } else if (name === 'reload_rack') {
      setReloadProgress(0.85);
    } else if (name === 'reload') {
      setReloadProgress(0.30);
    } else if (name === 'walk') {
      pelvis.position.set(0, 0.96, 0);
      pelvis.rotation.set(0.06, -0.10, -0.03);
      spine.rotation.set(0.07, -0.10, 0.02);
      chest.rotation.set(0.08, -0.12, 0.02);
      head.rotation.set(-0.08, 0.30, 0);

      leftLeg.thigh.rotation.set(0.46, 0, -0.03);
      leftLeg.shin.rotation.set(-0.32, 0, 0);
      leftLeg.foot.rotation.set(-0.10, 0, 0.03);

      rightLeg.thigh.rotation.set(-0.38, 0, 0.03);
      rightLeg.shin.rotation.set(-0.42, 0, 0);
      rightLeg.foot.rotation.set(0.34, 0, -0.03);

      // Combat low-ready weapon grip while striding (comfortably within left-arm reach)
      rightArm.upperArm.rotation.set(0.32, 0.24, 0.18);
      rightArm.forearm.rotation.set(1.24, 0.38, -0.34);
      rightArm.hand.rotation.set(-0.18, -0.14, -0.08);
      weaponSocket.rotation.set(-1.32, 0.44, 0.12);

      const cfg = WEAPON_GRIP_ANCHOR[activeWeaponId] || WEAPON_GRIP_ANCHOR.vxr7;
      const forePt = weaponPointToChest(new THREE.Vector3(...cfg.foregrip));
      solveLeftArmIK(parts, forePt, new THREE.Vector3(-0.74, -0.6, 0.36), 0.05);
    }

    root.updateMatrixWorld(true);
    return currentPose;
  }

  applyPose('idle');

  let disposed = false;
  return {
    root,
    parts,
    mats,
    get weapon() { return weapon; },
    get weaponMats() { return weaponMats; },
    get weaponId() { return activeWeaponId; },
    get pose() { return currentPose; },
    applyPose,
    setReloadProgress,
    setWeapon(nextId) {
      mountWeapon(nextId);
      applyPose(currentPose);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeWeapon();
      const geos = new Set();
      const ownMats = new Set();
      const ownTexs = new Set();
      root.traverse((obj) => {
        if (obj.geometry) geos.add(obj.geometry);
        const list = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
        for (const m of list) ownMats.add(m);
      });
      if (mats) for (const m of Object.values(mats)) if (m) ownMats.add(m);
      for (const m of ownMats) {
        for (const k of Object.keys(m)) {
          if (m[k] && m[k].isTexture) ownTexs.add(m[k]);
        }
      }
      for (const g of geos) g.dispose();
      for (const t of ownTexs) t.dispose();
      for (const m of ownMats) m.dispose();
      if (root.parent) root.parent.remove(root);
    },
  };
}
