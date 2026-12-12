import * as THREE from 'three';

const HALF = Math.PI / 2;

export const meta = { id: 'robot-boss', kind: 'robot', group: 'robots', label: 'SIEGE WARDEN · 攻城督军', type: 'boss', defaultPose: 'base' };

/** The original ROBOT_TYPES entry minus combat stats, which live in src/config/enemies.js. */
export const def = {
  key: 'boss',
  name: 'SIEGE WARDEN',
  displayName: 'SIEGE WARDEN // 攻城督军',
  radius: 1.35,
  height: 5.35,
  speed: 1.75,
  stride: 2.0,
  score: 6000,
  // 0.6 keeps a full VXR-7 magazine (30 × 25 dmg) worth ~450 effective HP, so
  // the 1900 base pool lands in the 25-45 s sustained-fight window (see the
  // tuning note in src/config/enemies.js).
  resist: 0.6,
  staggerResist: 0.92,
  eyeHeight: 4.55,
  boss: true,
  ranges: { min: 12, ideal: 20, max: 36 },
  fire: { shots: 4, interval: 0.25, cooldown: 3.2, telegraph: 1.3, accuracy: 0.5, mag: 8, reload: 4.0 },
  gun: { scale: 2.7 },
  palette: { armor: 0x716258, dark: 0x28262a, trim: 0xbda887, gun: 0x4b484b, visor: 0xff3a1f, tracer: 0xff9a55 },
  model: {
    hipY: 2.47, hipX: 0.62, pelvisW: 1.16, pelvisH: 0.68, pelvisD: 0.9,
    torsoPivotY: 0.22, chestW: 1.95, chestH: 1.66, chestD: 1.12, chestY: 0.86,
    neckY: 1.78, shoulderX: 1.05, shoulderY: 1.26,
    headW: 0.54, headH: 0.48, headD: 0.58, headY: 0.24,
    armUpper: 0.68, armFore: 0.78, armW: 0.38, armBendR: 1.46, armBendL: 1.12,
    legThigh: 1.04, legShin: 1.1, legW: 0.56, footL: 1.06, footW: 0.78, footH: 0.32,
  },
};

/** Hollow machined flange with bevels on the outer rim. */
function collar(b, key, radius, depth, x, y, z, rx = 0, ry = 0, rz = 0) {
  b.geos.siegeCollar ??= new THREE.LatheGeometry([
    new THREE.Vector2(0.74, -0.5), new THREE.Vector2(0.9, -0.5),
    new THREE.Vector2(1, -0.36), new THREE.Vector2(1, 0.36),
    new THREE.Vector2(0.9, 0.5), new THREE.Vector2(0.74, 0.5),
    new THREE.Vector2(0.74, -0.5),
  ], 12);
  b.cyl(key, radius, depth, x, y, z, rx, ry, rz, 'siegeCollar');
}

function bolt(b, radius, x, y, z, rx = HALF, rz = 0) {
  b.cyl('trim', radius, radius * 0.44, x, y, z, rx, 0, rz, 'cyl6');
}

/** buildTorso() — siege shoulder howitzer, layered pauldrons, rear ammo drums. */
function torso(b, M, def, ctx) {
  const { cw, ch, cd, cy } = ctx;
  // SIEGE WARDEN (model study): siege chassis with a shoulder-mounted heavy
  // howitzer on the left, layered pauldrons with hazard chevrons, twin ammo
  // drums + exhaust stacks on the back and a larger chest reactor ring.
  const sy = M.shoulderY;
  const hx = -M.shoulderX * 0.92;
  const hy = sy + ch * 0.55;
  const hz = -cd * 0.05;
  const pitch = 0.085;
  const dY = (dist) => hy + Math.sin(pitch) * dist;
  const dZ = (dist) => hz - Math.cos(pitch) * dist;

  // Replace the broad shoulder slab with a castellated outer shell and a
  // separate inspection plate, so its edges read from the front and profile.
  for (const side of [-1, 1]) {
    const px = side * (M.shoulderX + cw * 0.2);
    const faceX = px + side * cw * 0.064;
    const faceY = sy + ch * 0.16;
    b.plate('armor', cw * 0.12, ch * 0.56, cd * 0.94, px, faceY, 0.02);
    b.plate('trim', cw * 0.15, ch * 0.055, cd * 0.92, px, sy + ch * 0.435, 0.02, 0, 0, side * 0.09);
    b.plate('dark', 0.036, ch * 0.43, cd * 0.78, faceX, faceY, 0.02);
    b.plate('gun', 0.025, ch * 0.36, cd * 0.7, faceX + side * 0.018, faceY, 0.02);
    b.plate('trim', 0.04, ch * 0.045, cd * 0.84, faceX, sy - ch * 0.09, 0.02);
    for (const dz of [-cd * 0.3, cd * 0.3]) {
      for (const dy of [-ch * 0.14, ch * 0.14]) {
        bolt(b, 0.026, faceX + side * 0.032, faceY + dy, 0.02 + dz, 0, HALF);
      }
    }
    for (const dz of [-1, 1]) {
      b.box('accent', 0.012, ch * 0.035, cd * 0.19, faceX + side * 0.032, faceY, 0.02 + dz * cd * 0.082, dz * 0.42);
      b.box('accent', 0.012, ch * 0.035, cd * 0.19, faceX + side * 0.032, faceY - ch * 0.064, 0.02 + dz * cd * 0.082, dz * 0.42);
    }
    b.plate('dark', cw * 0.16, ch * 0.16, cd * 0.5, side * (M.shoulderX + cw * 0.16), sy + ch * 0.02, -cd * 0.2);
    b.plate('armor', cw * 0.16, ch * 0.15, cd * 0.13, px - side * cw * 0.04, faceY, -cd * 0.47);
    b.box('accent', cw * 0.1, ch * 0.025, 0.015, px - side * cw * 0.04, faceY, -cd * 0.54);
  }
  // shoulder howitzer: mantlet, breech, trunnion, twin recoil sleeves, barrel,
  // muzzle brake, gun shield and an ammunition feed chute from the drums
  b.plate('armor', cw * 0.4, ch * 0.3, cd * 0.56, hx, hy - ch * 0.1, hz + cd * 0.16);
  b.plate('gun', cw * 0.3, ch * 0.22, cd * 0.36, hx, hy + 0.02, dZ(0.1));
  b.plate('trim', cw * 0.34, ch * 0.06, cd * 0.4, hx, hy + ch * 0.13, dZ(0.1));
  b.cyl('trim', 0.075, cw * 0.46, hx, hy, hz, 0, 0, HALF);
  b.cyl('gun', 0.16, 2.35, hx, dY(1.5), dZ(1.5), HALF + pitch);
  b.cyl('gun', 0.21, 0.54, hx, dY(0.55), dZ(0.55), HALF + pitch);
  for (const dist of [1.05, 1.85]) {
    collar(b, 'trim', 0.188, 0.105, hx, dY(dist), dZ(dist), HALF + pitch);
  }
  b.plate('gun', 0.44, 0.4, 0.31, hx, dY(2.76), dZ(2.76), pitch);
  collar(b, 'trim', 0.2, 0.23, hx, dY(2.93), dZ(2.93), HALF + pitch);
  b.cyl('dark', 0.152, 0.015, hx, dY(2.915), dZ(2.915), HALF + pitch);
  for (const side of [-1, 1]) {
    for (const dist of [2.68, 2.79]) {
      b.box('dark', 0.022, 0.076, 0.06, hx + side * 0.219, dY(dist), dZ(dist), pitch);
    }
  }
  for (const off of [-0.24, 0.24]) {
    b.cyl('trim', 0.058, 0.9, hx + off, dY(0.62), dZ(0.62), Math.PI / 2 + pitch, 0, 0);
    b.cyl('dark', 0.034, 0.34, hx + off, dY(1.16), dZ(1.16), Math.PI / 2 + pitch, 0, 0);
  }
  // outboard recoil gearbox + cable bundle (kept compact instead of a flat
  // shield so the shoulder reads as a machined mount)
  b.box('dark', cw * 0.12, ch * 0.18, cd * 0.3, hx - cw * 0.19, hy - ch * 0.06, dZ(0.06));
  b.cyl('trim', 0.11, 0.055, hx - cw * 0.2, hy, hz, 0, 0, Math.PI / 2);
  b.sphere('trim', 0.055, hx - cw * 0.22, hy, hz);
  b.box('accent', cw * 0.1, ch * 0.03, cd * 0.16, hx - cw * 0.19, hy + ch * 0.09, dZ(0.06));
  b.beam('dark', hx - cw * 0.16, hy - ch * 0.14, dZ(0.1), -cw * 0.3, cy + ch * 0.2, cd * 0.4, 0.022);
  b.beam('dark', hx - cw * 0.14, hy - ch * 0.1, dZ(0.12), -cw * 0.26, cy + ch * 0.28, cd * 0.42, 0.018);
  // hydraulic recuperator strut from the backpack to the breech
  b.beam('trim', -cw * 0.12, cy + ch * 0.38, cd * 0.34, hx + 0.16, hy + 0.02, dZ(0.32), 0.035);
  b.beam('dark', -cw * 0.3, cy + ch * 0.3, cd * 0.5, hx + 0.12, hy - ch * 0.12, hz + cd * 0.2, 0.075);
  b.beam('trim', -cw * 0.3, cy + ch * 0.3, cd * 0.5, hx + 0.12, hy - ch * 0.12, hz + cd * 0.2, 0.012);
  b.beam('trim', hx + cw * 0.08, hy - ch * 0.3, hz + cd * 0.24, hx + cw * 0.02, hy - ch * 0.02, hz - cd * 0.5, 0.03);
  // Rear drums have pressed end plates, two transport bands and a compact
  // radiator between the two drums.
  for (const side of [-1, 1]) {
    const drumY = cy + ch * 0.02;
    const drumZ = cd * 0.78;
    const capX = side * cw * 0.43;
    b.cyl('gun', cd * 0.29, cw * 0.26, side * cw * 0.3, drumY, drumZ, 0, 0, HALF);
    for (const dx of [0.19, 0.39]) {
      collar(b, 'dark', cd * 0.31, 0.055, side * cw * dx, drumY, drumZ, 0, 0, HALF);
    }
    collar(b, 'trim', cd * 0.285, 0.05, capX, drumY, drumZ, 0, 0, HALF);
    b.cyl('dark', cd * 0.21, 0.03, capX + side * 0.012, drumY, drumZ, 0, 0, HALF);
    bolt(b, 0.085, capX + side * 0.039, drumY, drumZ, 0, HALF);
    for (const dy of [-0.135, 0.135]) {
      for (const dz of [-0.135, 0.135]) {
        bolt(b, 0.024, capX + side * 0.029, drumY + dy, drumZ + dz, 0, HALF);
      }
    }
    const stackX = side * cw * 0.38;
    const stackY = cy + ch * 0.62;
    const stackZ = cd * 0.5;
    b.cyl('gun', 0.095, ch * 0.55, stackX, stackY, stackZ, 0.12);
    b.plate('armor', 0.3, 0.23, 0.2, stackX, stackY - ch * 0.1, stackZ - 0.035, 0.12);
    collar(b, 'trim', 0.11, 0.095, stackX, stackY + ch * 0.275, stackZ + 0.055, 0.12);
    b.cyl('core', 0.065, 0.026, stackX, stackY + ch * 0.274, stackZ + 0.055, 0.12);
  }
  b.plate('armor', cw * 0.27, ch * 0.43, cd * 0.24, 0, cy + ch * 0.114, cd * 0.67);
  b.plate('dark', cw * 0.225, ch * 0.32, cd * 0.05, 0, cy + ch * 0.114, cd * 0.79);
  for (let i = -2; i <= 2; i++) {
    b.box('gun', cw * 0.19, 0.038, 0.045, 0, cy + ch * (0.114 + i * 0.054), cd * 0.82, 0.38);
  }

  // Separate chest access panels frame the recessed reactor and air intakes.
  const coreY = cy + ch * 0.1;
  collar(b, 'gun', cw * 0.202, 0.11, 0, coreY, -cd * 0.655, HALF);
  collar(b, 'trim', cw * 0.18, 0.069, 0, coreY, -cd * 0.716, HALF);
  b.cyl('dark', cw * 0.135, 0.042, 0, coreY, -cd * 0.718, HALF);
  b.sphere('core', cw * 0.066, 0, coreY, -cd * 0.733, 1, 1, 0.19);
  for (const side of [-1, 1]) {
    const panelX = side * cw * 0.322;
    b.plate('dark', cw * 0.292, ch * 0.285, cd * 0.09, panelX, cy + ch * 0.08, -cd * 0.564, -0.1, 0, side * 0.055);
    b.plate('armor', cw * 0.263, ch * 0.245, cd * 0.075, panelX, cy + ch * 0.086, -cd * 0.62, -0.1, 0, side * 0.055);
    b.plate('dark', cw * 0.164, ch * 0.096, 0.032, panelX, cy + ch * 0.08, -cd * 0.66, -0.1);
    for (let i = -1; i <= 1; i++) {
      b.box('gun', cw * 0.137, 0.018, 0.028, panelX, cy + ch * (0.08 + i * 0.028), -cd * 0.674, -0.1);
    }
    b.box('accent', cw * 0.095, ch * 0.024, 0.02, panelX, cy + ch * 0.17, -cd * 0.67, -0.1);
    bolt(b, 0.025, side * cw * 0.427, cy + ch * 0.146, -cd * 0.669);
    bolt(b, 0.025, side * cw * 0.237, cy + ch * 0.011, -cd * 0.651);
  }
}

/** buildHead() — twin wide-band optics + targeting lens + rangefinder pod. */
function head(b, M, def, ctx) {
  const { w, h, d, y } = ctx;
  // twin wide-band optics + central targeting lens + rangefinder pod
  for (const side of [-1, 1]) {
    b.plate('gun', w * 0.38, h * 0.2, 0.05, side * w * 0.24, y + h * 0.021, -d * 0.563);
    b.box('visor', w * 0.28, h * 0.072, 0.016, side * w * 0.23, y + h * 0.021, -d * 0.609);
    b.plate('armor', w * 0.255, h * 0.28, d * 0.51, side * w * 0.44, y - h * 0.22, -d * 0.23, 0, 0, side * 0.15);
    b.cyl('gun', h * 0.128, w * 0.1, side * w * 0.56, y - h * 0.07, 0.013, 0, 0, HALF);
    bolt(b, 0.017, side * w * 0.616, y - h * 0.07, 0.013, 0, HALF);
  }
  collar(b, 'trim', w * 0.092, 0.041, 0, y + h * 0.021, -d * 0.603, HALF);
  b.sphere('core', w * 0.05, 0, y + h * 0.021, -d * 0.62, 1, 1, 0.25);
  b.plate('gun', w * 0.3, h * 0.24, d * 0.5, w * 0.6, y + h * 0.06, -d * 0.06);
  b.plate('trim', w * 0.31, h * 0.06, d * 0.52, w * 0.6, y + h * 0.19, -d * 0.06);
  b.cyl('accent', w * 0.07, 0.02, w * 0.74, y + h * 0.06, -d * 0.06, 0, 0, HALF);
  b.plate('gun', w * 0.68, h * 0.065, d * 0.36, 0, y + h * 0.6, d * 0.12);
  b.beam('gun', -w * 0.3, y + h * 0.5, d * 0.1, -w * 0.48, y + h * 1.16, d * 0.36, 0.018);
  b.sphere('core', 0.022, -w * 0.48, y + h * 1.16, d * 0.36);
  b.beam('gun', w * 0.35, y + h * 0.46, d * 0.08, w * 0.52, y + h * 0.92, d * 0.3, 0.014);
  b.sphere('core', 0.018, w * 0.52, y + h * 0.92, d * 0.3);
  b.plate('dark', w * 0.57, h * 0.234, 0.033, 0, y - h * 0.34, -d * 0.514);
  for (let i = -2; i <= 2; i++) b.box('gun', w * 0.04, h * 0.177, 0.022, i * w * 0.091, y - h * 0.34, -d * 0.542);
}

/** buildArm() — ammo arm (left) / armoured MG arm (right). */
function arm(b, M, def, side, ctx) {
  const { aw, bend, dirY, dirZ, elbowY, handY, handZ, midY, midZ } = ctx;
  b.cyl('gun', aw * 0.55, aw * 1.72, 0, elbowY, 0, 0, 0, HALF);
  collar(b, 'trim', aw * 0.45, 0.056, side * aw * 0.864, elbowY, 0, 0, 0, HALF);
  bolt(b, aw * 0.18, side * aw * 0.92, elbowY, 0, 0, HALF);
  const pistonX = side * aw * 0.58;
  b.beam('gun', pistonX, elbowY * 0.33, aw * 0.27, pistonX, elbowY * 0.75, aw * 0.33, aw * 0.17);
  b.beam('trim', pistonX, elbowY * 0.73, aw * 0.33, side * aw * 0.71, elbowY, aw * 0.39, aw * 0.088);
  if (side < 0) {
    // left arm: ammo arm carrying a drum magazine for the shoulder howitzer;
    // the forearm wears a hazard-striped blast shield
    b.plate('armor', aw * 1.5, M.armFore * 0.85, aw * 1.1, side * aw * 0.55, midY, midZ, bend);
    b.cyl('gun', aw * 0.62, aw * 1.0, side * aw * 0.95, midY + aw * 0.15, midZ + aw * 0.1, 0, 0, HALF);
    const capX = side * aw * 1.45;
    collar(b, 'trim', aw * 0.63, 0.046, capX, midY + aw * 0.15, midZ + aw * 0.1, 0, 0, HALF);
    b.cyl('dark', aw * 0.42, 0.022, capX + side * 0.014, midY + aw * 0.15, midZ + aw * 0.1, 0, 0, HALF);
    bolt(b, aw * 0.16, capX + side * 0.03, midY + aw * 0.15, midZ + aw * 0.1, 0, HALF);
    b.box('accent', aw * 0.5, aw * 0.07, aw * 0.12, side * aw * 0.9, midY + aw * 0.28, midZ - aw * 0.42);
    b.plate('armor', aw * 1.3, aw * 0.55, aw * 1.1, 0, handY - aw * 0.35, handZ - aw * 0.15);
    b.box('trim', aw * 1.36, aw * 0.1, aw * 0.24, 0, handY - aw * 0.68, handZ - aw * 0.15);
  } else {
    // right arm: armoured MG arm with an external belt housing and a brace
    b.plate('armor', aw * 1.45, M.armFore * 0.95, aw * 1.3, 0, midY, midZ - aw * 0.1, bend);
    b.boxDir('dark', aw * 0.8, aw * 0.85, M.armFore * 0.6, side * aw * 0.1, midY - aw * 0.1, midZ - aw * 0.3, 0, -dirY, -dirZ);
    b.plate('gun', aw * 0.62, aw * 0.5, aw * 0.95, side * aw * 0.8, handY + aw * 0.3, handZ + aw * 0.05);
    b.box('accent', aw * 0.66, aw * 0.08, aw * 0.12, side * aw * 0.8, handY + aw * 0.52, handZ + aw * 0.05);
    b.beam('trim', side * aw * 1.2, elbowY * 0.2, aw * 0.5, side * aw * 1.1, handY + aw * 0.35, handZ + aw * 0.1, 0.035);
    b.plate('dark', 0.05, M.armFore * 0.63, aw * 0.49, side * aw * 0.76, midY, midZ - aw * 0.05, bend);
    for (const t of [-0.13, 0, 0.13]) {
      b.box('trim', 0.032, 0.026, aw * 0.34, side * aw * 0.824, midY + dirY * t, midZ + dirZ * t - aw * 0.05, bend + 0.36);
    }
  }
}

/** buildLeg() — siege knee hazard plate, shin rib + toe cap. */
function leg(b, M, def, side, ctx) {
  const { w, a2, kneeY, kneeZ, ankleY, ankleZ, shinDirY, shinDirZ, footY } = ctx;
  const shinY = (kneeY + ankleY) * 0.5;
  const shinZ = (kneeZ + ankleZ) * 0.5;
  b.cyl('gun', w * 0.382, w * 1.22, 0, kneeY, kneeZ, 0, 0, HALF);
  collar(b, 'trim', w * 0.311, 0.052, side * w * 0.61, kneeY, kneeZ, 0, 0, HALF);
  bolt(b, w * 0.125, side * w * 0.65, kneeY, kneeZ, 0, HALF);
  b.plate('gun', w * 1.13, w * 0.63, w * 0.28, 0, kneeY + w * 0.05, kneeZ - w * 0.423, -0.18);
  b.plate('armor', w * 0.93, w * 0.46, w * 0.19, 0, kneeY + w * 0.08, kneeZ - w * 0.55, -0.18);
  b.box('accent', w * 0.54, w * 0.056, 0.025, 0, kneeY + w * 0.14, kneeZ - w * 0.652, -0.18);

  b.plate('armor', w * 0.86, M.legShin * 0.69, w * 0.27,
    0, shinY + shinDirZ * w * 0.61, shinZ - shinDirY * w * 0.61, a2);
  b.plate('dark', w * 0.49, M.legShin * 0.32, 0.035,
    0, shinY + shinDirZ * w * 0.75, shinZ - shinDirY * w * 0.75, a2);
  for (const offset of [-0.1, 0, 0.1]) {
    b.box('gun', w * 0.439, 0.033, 0.04,
      0, shinY + shinDirZ * w * 0.79 + shinDirY * offset, shinZ - shinDirY * w * 0.79 + shinDirZ * offset, a2 + 0.35);
  }
  const strutX = side * w * 0.53;
  b.beam('gun', strutX, kneeY - w * 0.13, kneeZ + w * 0.3, strutX, shinY, shinZ + w * 0.34, w * 0.115);
  b.beam('trim', strutX, shinY + w * 0.06, shinZ + w * 0.34, strutX, ankleY + w * 0.07, ankleZ + w * 0.24, w * 0.063);

  const toeZ = ankleZ - M.footL * 0.75;
  for (const toe of [-1, 1]) {
    const toeX = toe * M.footW * 0.248;
    b.plate('gun', M.footW * 0.43, M.footH * 0.35, M.footL * 0.23, toeX, footY + M.footH * 0.49, toeZ, 0.1);
    b.box('trim', M.footW * 0.31, 0.023, M.footL * 0.045, toeX, footY + M.footH * 0.65, toeZ - M.footL * 0.06, 0.1);
  }
}

/** buildGun() — heavy rotary machine gun. */
function gun(b, M, def, metrics) {
  const { s, bodyW, bodyH, bodyL, barrelLen, bodyCenterZ, barrelCenterZ, tipZ } = metrics;
  b.buckets.clear();
  const boreY = 0.052 * s;
  const barrelFront = tipZ - 0.027 * s;
  const barrelRear = barrelCenterZ + barrelLen * 0.55;
  b.plate('gun', bodyW * 1.91, bodyH * 0.8, bodyL * 1.03, 0, boreY, bodyCenterZ - 0.024 * s);
  b.plate('armor', bodyW * 2, bodyH, bodyL * 0.5, 0, boreY, bodyCenterZ + 0.14 * s);
  b.plate('dark', bodyW * 1.2, bodyH * 0.35, bodyL * 0.7, 0, boreY + bodyH * 0.49, bodyCenterZ - 0.084 * s);
  b.plate('dark', 0.085 * s, 0.24 * s, 0.15 * s, 0, -0.12 * s, bodyCenterZ + 0.06 * s, 0.24);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      b.box('dark', 0.034, bodyH * 0.31, 0.032 * s, side * bodyW * 0.957, boreY, bodyCenterZ - (0.1 + i * 0.052) * s, -0.28);
    }
    b.box('accent', 0.026, bodyH * 0.06, bodyL * 0.23, side * bodyW * 1.001, boreY + bodyH * 0.28, bodyCenterZ + 0.103 * s);
  }
  b.plate('gun', 0.227 * s, 0.138 * s, 0.075 * s, 0, boreY - 0.016 * s, tipZ + 0.041 * s);
  b.plate('dark', 0.26 * s, 0.16 * s, 0.08 * s, 0, boreY - 0.016 * s, barrelCenterZ + barrelLen * 0.32);
  for (const off of [-1, 0, 1]) {
    const x = off * 0.084 * s;
    const y = boreY - Math.abs(off) * 0.04 * s;
    b.cyl('gun', 0.034 * s, barrelRear - barrelFront, x, y, (barrelRear + barrelFront) * 0.5, HALF);
    collar(b, 'trim', 0.047 * s, 0.036 * s, x, y, tipZ - 0.042 * s, HALF);
    b.cyl('dark', 0.034 * s, 0.011 * s, x, y, barrelFront - 0.006 * s, HALF);
  }
  b.cyl('gun', 0.17 * s, 0.12 * s, 0, 0.14 * s, bodyCenterZ + 0.12 * s, HALF);
  collar(b, 'trim', 0.175 * s, 0.03 * s, 0, 0.14 * s, bodyCenterZ + 0.177 * s, HALF);
  b.plate('dark', 0.12 * s, 0.18 * s, 0.3 * s, -0.14 * s, -0.02 * s, bodyCenterZ + 0.02 * s);
  b.box('accent', 0.025 * s, 0.025 * s, 0.21 * s, -0.19 * s, 0.044 * s, bodyCenterZ + 0.025 * s);
  return { tipY: boreY, tipZ: tipZ - 0.06 * s };
}

/** buildRobotRig() — shoulder-howitzer + rear ammo-drum hitboxes (torso zone). */
function hitboxes(addHit, torso, M, def) {
  // shoulder howitzer + rear ammo drums sit outside the torso slab
  addHit('torso', torso,
    M.chestW * 0.38, M.chestH * 0.28, M.chestD * 2.3,
    -M.shoulderX * 0.92, M.shoulderY + M.chestH * 0.55, -M.chestD * 1.15);
  addHit('torso', torso,
    M.chestW * 0.62, M.chestH * 0.32, M.chestD * 0.45,
    0, M.chestY + M.chestH * 0.02, M.chestD * 0.8);
}

export const hooks = { torso, head, arm, leg, gun, hitboxes };
