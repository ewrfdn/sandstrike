/**
 * Crysis-style Nanosuit 2.0 first-person armored hands & muscular bent arms.
 *
 * Builds organically sculpted, thick carbon-fiber muscle forearms + elbows +
 * upper-arm biceps lofted seamlessly along a Catmull-Rom curve (zero rigid
 * pipe kinks), wrapped with weathered brushed-titanium beveled forearm
 * gauntlets, elbow carapace guards, wrist actuator collars with amber status
 * LEDs, metallic dorsal hand shells, titanium knuckle bars, and segmented
 * armored fingers matching `src/models/player/nanosuit.js`.
 *
 * Supports two anatomical left-hand grip styles via `left.gripStyle`:
 *   - `'vertical'` : full fist wrap around a vertical tactical foregrip (VXR-7 MP7)
 *   - `'forend'`   : under-hand C-clamp around a horizontal pump/handguard (default)
 *
 * CRITICAL FOR LIVE RELOAD ANIMATION:
 * Each arm is built in the local coordinate frame of its own `rightHand`
 * or `leftHand` group, so when `WeaponSystem` animates `leftHand` during
 * magazine swaps, charging-handle racks, shotgun pumps, or RPG warhead
 * loading, the entire muscular armored arm moves seamlessly as one limb.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createNanosuitMaterials } from '../player/materials.js';

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a, b, x) {
  const t = clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

function rounded(w, h, d, mat, r = Math.min(w, h, d) * 0.16, segments = 2) {
  return new THREE.Mesh(new RoundedBoxGeometry(w, h, d, segments, Math.max(0.0018, r)), mat);
}

function add(parent, mesh, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

function cylinderBetween(a, b, rA, rB, mat, seg = 12, openEnded = false) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rB, rA, len, seg, 1, openEnded), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

const _toVec3 = (p) => (p instanceof THREE.Vector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2]));

/**
 * Compute smooth parallel-transport frames (`pos`, `T`, `X`, `Z`) along a
 * 3D curve so the muscular cross-section and armor plates never twist or flip.
 * `Z` stays aligned toward `topOutHint` (camera-visible top-outer face).
 */
function sampleArmFrames(curve, samples, topOutHint) {
  const frames = [];
  let prevZ = null;
  let arcLen = 0;

  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const pos = curve.getPoint(t);
    const T = curve.getTangent(t).normalize();
    if (i > 0) arcLen += pos.distanceTo(frames[i - 1].pos);

    const ref = prevZ ? prevZ.clone().lerp(topOutHint, 0.35) : topOutHint.clone();
    const Z = ref.addScaledVector(T, -ref.dot(T));
    if (Z.lengthSq() < 1e-6) Z.set(0, 1, 0).addScaledVector(T, -T.y);
    Z.normalize();
    const X = new THREE.Vector3().crossVectors(T, Z).normalize();
    Z.crossVectors(X, T).normalize();
    prevZ = Z;

    frames.push({ t, arcLen, pos, T, X, Z });
  }
  return frames;
}

/**
 * Muscular anatomical radius profile along arm (`t = 0` palm/wrist -> `t = 1` bicep).
 * Starts sleek & tapered inside the palm/wrist so it flows seamlessly into the hand,
 * swells into a powerful Crysis Nanosuit brachioradialis forearm, contours cleanly
 * at the bent elbow, and thickens into a muscular upper arm.
 */
function armMuscleRadius(t, rWrist, rElbow) {
  const wR = rWrist * 0.84;
  const eR = rElbow * 1.04;
  const base = THREE.MathUtils.lerp(wR, eR * 1.08, smoothstep(0.0, 0.62, t));
  // Prominent forearm flexor/brachioradialis muscle belly
  const forearmBelly = Math.exp(-Math.pow((t - 0.34) / 0.21, 2)) * eR * 0.24;
  // Subtle joint waist right at the bent elbow hinge under the titanium guard
  const elbowCrease = Math.exp(-Math.pow((t - 0.62) / 0.10, 2)) * eR * 0.06;
  // Muscular Nanosuit bicep/tricep upper arm swelling past the elbow
  const bicepBelly = Math.exp(-Math.pow((t - 0.87) / 0.19, 2)) * eR * 0.28;
  return base + forearmBelly - elbowCrease + bicepBelly;
}

/**
 * Build a seamless sculpted carbon-fiber muscle arm lofted along the bent
 * elbow curve with continuous flow UVs and OUTWARD-facing vertex normals.
 */
function buildSculptedMuscleMesh(frames, rWrist, rElbow, matMuscle) {
  const radialSegs = 20;
  const ringCount = frames.length;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < ringCount; i++) {
    const { t, arcLen, pos, X, Z } = frames[i];
    const rBase = armMuscleRadius(t, rWrist, rElbow);
    const vCoord = arcLen * 2.85;

    for (let j = 0; j <= radialSegs; j++) {
      const frac = j / radialSegs;
      const theta = frac * Math.PI * 2;
      const c = Math.cos(theta);
      const s = Math.sin(theta);

      // Subtle anatomical oval + 3-lobe braided myofiber bundle undulation
      const bundleRelief = 1.0 + 0.038 * Math.cos(theta * 3 + t * 1.2) * (0.35 + 0.65 * Math.sin(t * Math.PI));
      const rx = rBase * 1.06 * bundleRelief;
      const rz = rBase * 1.00 * bundleRelief;

      const px = pos.x + X.x * (c * rx) + Z.x * (s * rz);
      const py = pos.y + X.y * (c * rx) + Z.y * (s * rz);
      const pz = pos.z + X.z * (c * rx) + Z.z * (s * rz);

      positions.push(px, py, pz);
      uvs.push(frac * 1.5, vCoord);
    }
  }

  // Right-handed frame (X = T × Z): (b - a) × (d - a) = T × Z = +X (OUTWARD normal!)
  const stride = radialSegs + 1;
  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + j + 1;
      const d = i * stride + j + 1;
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, matMuscle);
}

/**
 * Build one thick, muscular, naturally bent Nanosuit armored arm inside its
 * owning `handGroup`'s local space.
 */
function buildArmoredForearm(handGroup, heldPoints, rWrist, rElbow, side, nano) {
  const { matMuscle, matArmor, matArmorDark, matJoint, matAccent } = nano;
  handGroup.updateMatrix();
  const invHand = handGroup.matrix.clone().invert();
  const pts = heldPoints.map((p) => _toVec3(p).applyMatrix4(invHand));

  // Transform held-frame "up/outward" hint into hand-local space so titanium
  // forearm gauntlet armor always sits on the camera-facing TOP-OUTER face!
  const invRot = new THREE.Matrix3().setFromMatrix4(invHand);
  const topOutHint = new THREE.Vector3(side * 0.56, 0.82, -0.14).applyMatrix3(invRot).normalize();

  // Smooth bent curve anchored directly inside the palm center -> wrist -> muscular forearm -> bent elbow -> bicep
  const palmOrigin = new THREE.Vector3(0, -0.004, 0.008);
  const curvePts = [palmOrigin, ...pts];
  const curve = new THREE.CatmullRomCurve3(curvePts, false, 'centripetal', 0.5);
  const samples = 20;
  const frames = sampleArmFrames(curve, samples, topOutHint);
  const totalLen = frames[frames.length - 1].arcLen;

  // 1. Seamless sculpted carbon-fiber muscle arm (tapered wrist -> thick curved forearm & bicep!)
  handGroup.add(buildSculptedMuscleMesh(frames, rWrist, rElbow, matMuscle));

  // Helper to mount an armor sub-group aligned cleanly to frame at index `idx`
  const mountAtFrame = (idx) => {
    const f = frames[clamp(idx, 0, frames.length - 1)];
    const g = new THREE.Group();
    g.position.copy(f.pos);
    g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.X, f.T, f.Z));
    handGroup.add(g);
    return { g, f, r: armMuscleRadius(f.t, rWrist, rElbow) };
  };

  // 2. Seamless flush wrist actuator band & amber nano LED (open-ended tapered band, zero flat black end-cap!)
  {
    const { g, r } = mountAtFrame(2);
    add(g, new THREE.Mesh(new THREE.CylinderGeometry(r * 1.05, r * 0.99, 0.040, 18, 1, true), matArmorDark));
    add(g, rounded(r * 0.96, 0.032, r * 0.24, matArmor, 0.006, 2), 0, 0.002, r * 0.92);
    add(g, rounded(0.014, 0.007, 0.007, matAccent, 0.002, 1), 0, -0.004, r * 1.06);
  }

  // 3. Sleek flush brushed-titanium forearm gauntlet plates embedded into the curved muscle
  const plateSpecs = [
    { idx: 5, lenFrac: 0.19, widthMul: 0.92 },
    { idx: 9, lenFrac: 0.20, widthMul: 0.96 },
  ];
  for (const spec of plateSpecs) {
    const { g, r } = mountAtFrame(spec.idx);
    const segLen = totalLen * spec.lenFrac;
    // Slim contoured brushed-titanium dorsal strip nestled snugly on outer forearm
    add(g, rounded(r * spec.widthMul, segLen, r * 0.22, matArmor, 0.007, 2),
      0, 0, r * 0.90);
    // Thin dark-graphite bevel trim strips hugging the flanks of the titanium plate
    add(g, rounded(r * 0.24, segLen * 0.96, r * 0.20, matArmorDark, 0.005, 2),
      r * 0.56, 0, r * 0.72, 0, 0.38, 0);
    add(g, rounded(r * 0.24, segLen * 0.96, r * 0.20, matArmorDark, 0.005, 2),
      -r * 0.56, 0, r * 0.72, 0, -0.38, 0);
    // Subtle dark transverse exosuit rib
    add(g, rounded(r * (spec.widthMul + 0.04), segLen * 0.13, r * 0.12, matArmorDark, 0.003, 1),
      0, -segLen * 0.16, r * 1.00);
  }

  // 4. Contoured brushed-titanium ELBOW CARAPACE hugging the bent elbow
  {
    const { g, r } = mountAtFrame(13);
    const elbowLen = totalLen * 0.15;
    add(g, rounded(r * 1.08, elbowLen, r * 0.26, matArmor, 0.009, 2), 0, 0, r * 0.88);
    add(g, rounded(r * 1.18, elbowLen * 0.52, r * 0.22, matArmorDark, 0.008, 2), 0, 0, r * 0.76);
    add(g, rounded(r * 0.26, elbowLen * 0.80, r * 0.22, matArmor, 0.006, 2), side * r * 0.66, 0, r * 0.60, 0, side * 0.52, 0);
  }

  // 5. Sleek dark-graphite upper-arm humeral brace along the muscular bicep
  {
    const { g, r } = mountAtFrame(17);
    const bicepLen = totalLen * 0.19;
    add(g, rounded(r * 0.84, bicepLen, r * 0.20, matArmorDark, 0.008, 2), 0, 0, r * 0.90);
    add(g, rounded(r * 0.52, bicepLen * 0.60, r * 0.15, matArmor, 0.005, 2), 0, 0, r * 0.98);
  }

  // 6. Rounded carbon-muscle upper-arm end cap (clean in isolated Model Viewer)
  const endFrame = frames[frames.length - 1];
  const endR = armMuscleRadius(1.0, rWrist, rElbow);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(endR * 1.02, 14, 10), matJoint);
  cap.position.copy(endFrame.pos);
  handGroup.add(cap);
}

/**
 * Build both Nanosuit armored hands and connected muscular bent arms.
 *
 * @param {object} opts
 * @param {object} opts.mats  Legacy weapon hand materials (kept for API compatibility)
 * @param {object} opts.right { position, rotation, sleeve: { points, rWrist, rElbow } }
 * @param {object} opts.left  { position, rotation, gripStyle?: 'forend'|'vertical', sleeve: { points, rWrist, rElbow } }
 * @returns {{ root: THREE.Group, rightHand: THREE.Group, leftHand: THREE.Group, nanoMats: object }}
 */
export function buildGlovedHands({ mats, right, left }) {
  if (!mats) throw new Error('[hands] buildGlovedHands requires mats');
  if (!right || !left) throw new Error('[hands] buildGlovedHands requires right and left mounts');

  // Shared Crysis Nanosuit 2.0 carbon-muscle & brushed-titanium armor materials
  const nano = createNanosuitMaterials({ seed: 9123 });
  const { matMuscle, matArmor, matArmorDark, matJoint, matAccent } = nano;

  const root = new THREE.Group();
  root.name = 'handsRoot';

  /** Articulated armored finger chain with titanium phalanx plates. */
  const armoredFinger = (parent, points, radius) => {
    for (let i = 0; i < points.length - 1; i++) {
      parent.add(cylinderBetween(points[i], points[i + 1], radius, radius * 0.94, matJoint, 10));
      parent.add(cylinderBetween(points[i], points[i + 1], radius * 1.08, radius * 1.02, i === 0 ? matArmor : matArmorDark, 8));
      const knuckle = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.14, 10, 8), matArmor);
      knuckle.position.copy(points[i]);
      parent.add(knuckle);
    }
    const tip = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.94, 10, 8), matArmorDark);
    tip.position.copy(points[points.length - 1]);
    parent.add(tip);
  };

  /* ---------------------------------------------------------------------
   * RIGHT NANOSUIT HAND — firing hand wrapping the pistol grip
   * ------------------------------------------------------------------- */
  const rightHand = new THREE.Group();
  rightHand.name = 'rightHand';
  rightHand.position.fromArray(right.position);
  rightHand.rotation.set(right.rotation[0], right.rotation[1], right.rotation[2]);
  root.add(rightHand);

  // Beefy ballistic palm + sculpted titanium dorsal metacarpal carapace
  add(rightHand, rounded(0.058, 0.068, 0.066, matMuscle, 0.016, 2), 0, 0, 0);
  add(rightHand, rounded(0.052, 0.024, 0.058, matArmor, 0.008, 2), 0.004, 0.032, -0.004, 0.06);
  // Prominent brushed-titanium knuckle guard bar & 4 knuckle domes
  add(rightHand, rounded(0.060, 0.017, 0.020, matArmor, 0.005, 2), 0.0, 0.033, -0.027);
  for (let i = 0; i < 4; i++) {
    add(rightHand, new THREE.Mesh(new THREE.SphereGeometry(0.0098, 10, 8), matArmor),
      0.021 - i * 0.014, 0.033, -0.027);
  }
  // Armored wrist guard strap + micro amber status node
  add(rightHand, rounded(0.058, 0.015, 0.026, matArmorDark, 0.004, 1), 0.002, -0.008, 0.023, 0.1);
  add(rightHand, rounded(0.013, 0.013, 0.010, matAccent, 0.002, 1), 0.019, -0.006, 0.025, 0.1);

  // Four armored fingers wrapping front strap of the pistol grip
  for (let i = 0; i < 4; i++) {
    const y = 0.027 - i * 0.022;
    armoredFinger(rightHand, [
      new THREE.Vector3(-0.010, y, -0.017),
      new THREE.Vector3(-0.027, y - 0.002, -0.035),
      new THREE.Vector3(-0.043, y - 0.004, -0.029),
      new THREE.Vector3(-0.047, y - 0.006, -0.010),
    ], 0.0095 - i * 0.0004);
  }
  // Armored thumb over the top of the pistol grip
  armoredFinger(rightHand, [
    new THREE.Vector3(0.029, 0.029, 0.004),
    new THREE.Vector3(0.031, 0.048, -0.022),
    new THREE.Vector3(0.015, 0.052, -0.041),
  ], 0.0115);

  // Connected thick, bent right Nanosuit armored arm
  buildArmoredForearm(rightHand, right.sleeve.points, right.sleeve.rWrist, right.sleeve.rElbow, 1, nano);

  /* ---------------------------------------------------------------------
   * LEFT NANOSUIT HAND — support hand (animates during reload & pump!)
   * ------------------------------------------------------------------- */
  const leftHand = new THREE.Group();
  leftHand.name = 'leftHand';
  leftHand.position.fromArray(left.position);
  leftHand.rotation.set(left.rotation[0], left.rotation[1], left.rotation[2]);
  root.add(leftHand);

  if (left.gripStyle === 'vertical') {
    // VERTICAL FOREGRIP FIST WRAP (mirrored ergonomic tactical vertical hold!)
    // Inner palm wraps left-rear flank of vertical foregrip; dorsal titanium
    // shell & knuckles face camera-left/up so hand reads cleanly wrapped around grip.
    add(leftHand, rounded(0.056, 0.072, 0.064, matMuscle, 0.016, 2), 0, 0, 0);
    // Beveled brushed-titanium dorsal hand shell on outer-left / top-outer face
    add(leftHand, rounded(0.022, 0.058, 0.056, matArmor, 0.008, 2), -0.024, 0.004, -0.002, 0, 0, 0.14);
    add(leftHand, rounded(0.042, 0.020, 0.052, matArmor, 0.007, 2), -0.006, 0.032, -0.002, 0.08, 0, 0.16);
    // Prominent titanium knuckle bar & 4 vertical knuckle domes along front-left edge
    add(leftHand, rounded(0.018, 0.070, 0.018, matArmor, 0.005, 2), -0.016, -0.002, -0.028);
    for (let i = 0; i < 4; i++) {
      add(leftHand, new THREE.Mesh(new THREE.SphereGeometry(0.0096, 10, 8), matArmor),
        -0.016, 0.026 - i * 0.020, -0.029);
    }
    // Wrist guard collar strap + glowing amber nano status indicator
    add(leftHand, rounded(0.054, 0.018, 0.024, matArmorDark, 0.005, 1), -0.004, -0.008, 0.024, 0.08);
    add(leftHand, rounded(0.010, 0.013, 0.014, matAccent, 0.002, 1), -0.028, 0.008, 0.018);

    // Four thick armored fingers stacked vertically wrapping around the FRONT of the vertical foregrip!
    for (let i = 0; i < 4; i++) {
      const y = 0.026 - i * 0.0205;
      armoredFinger(leftHand, [
        new THREE.Vector3(0.006, y, -0.020),
        new THREE.Vector3(0.026, y - 0.002, -0.036),
        new THREE.Vector3(0.046, y - 0.004, -0.026),
        new THREE.Vector3(0.048, y - 0.005, -0.006),
      ], 0.0094 - i * 0.0004);
    }
    // Armored thumb bracing high around the back-top collar of the vertical foregrip
    armoredFinger(leftHand, [
      new THREE.Vector3(-0.016, 0.026, 0.008),
      new THREE.Vector3(0.008, 0.046, 0.012),
      new THREE.Vector3(0.036, 0.044, 0.002),
    ], 0.0112);
  } else {
    // HORIZONTAL FOREND C-CLAMP (shotgun pump, gatling front grip, RPG tube)
    add(leftHand, rounded(0.042, 0.064, 0.080, matMuscle, 0.014, 2), 0, 0, 0);
    add(leftHand, rounded(0.020, 0.052, 0.072, matArmor, 0.006, 2), -0.018, 0.004, 0.002);
    add(leftHand, rounded(0.034, 0.022, 0.060, matArmorDark, 0.008, 2), -0.009, -0.024, 0.002, 0.06);
    add(leftHand, rounded(0.009, 0.011, 0.015, matAccent, 0.002, 1), -0.025, 0.006, 0.024);

    // Four armored fingers curling cleanly over the horizontal forend
    for (let i = 0; i < 4; i++) {
      const z = -0.052 + i * 0.021;
      armoredFinger(leftHand, [
        new THREE.Vector3(0.006, 0.027, z),
        new THREE.Vector3(0.023, 0.058, z - 0.002),
        new THREE.Vector3(0.050, 0.068, z - 0.004),
        new THREE.Vector3(0.072, 0.058, z - 0.006),
      ], 0.0095 - i * 0.0004);
    }
    // Armored thumb riding forward along the left flank
    armoredFinger(leftHand, [
      new THREE.Vector3(-0.013, 0.011, -0.026),
      new THREE.Vector3(-0.011, 0.017, -0.055),
      new THREE.Vector3(-0.002, 0.019, -0.080),
    ], 0.0110);
  }

  // Connected thick, bent left Nanosuit armored arm (animates 1:1 with leftHand during reload!)
  buildArmoredForearm(leftHand, left.sleeve.points, left.sleeve.rWrist, left.sleeve.rElbow, -1, nano);

  return { root, rightHand, leftHand, nanoMats: nano };
}
