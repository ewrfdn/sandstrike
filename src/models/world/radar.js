import * as THREE from 'three';
import {
  TAU, boxGeometryWorldUV, cylinderWorldUV, matrixFor, mergeGeometries, transformed,
} from '../core.js';

export const meta = { id: 'radar', kind: 'world', group: 'hero', label: '雷达塔 · RADAR MAST' };

const PAD_TOP = 0.50;
const MAST_TOP = 11.50;
const BAYS = [0.53, 2.12, 3.77, 5.42, 7.07, 8.72, 10.36, MAST_TOP];
const CARDINAL = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const UP = new THREE.Vector3(0, 1, 0);
const UNIT_SCALE = new THREE.Vector3(1, 1, 1);
const SURFACES = {
  steel: 0x71786f,
  brace: 0x828880,
  dark: 0x424b48,
  edge: 0xb3b5a6,
  oxide: 0x815b43,
  cable: 0x434744,
  enamel: 0xc29a5d,
  cap: 0xd4d1bd,
};
const point = (x, y, z) => new THREE.Vector3(x, y, z);

function paint(geometry, colorAt) {
  const position = geometry.attributes.position;
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const color = colorAt(position.getX(i), position.getY(i), position.getZ(i));
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
}

// Both the fixed tower and the rotating head use the same painted steel parts.
function steelParts(emit) {
  function place(geometry, matrix, color) {
    const tint = new THREE.Color(color);
    paint(geometry, () => tint);
    emit(geometry, matrix);
    geometry.dispose();
  }

  function between(makeGeometry, from, to, color) {
    const direction = to.clone().sub(from);
    const length = direction.length();
    const rotation = new THREE.Quaternion().setFromUnitVectors(UP, direction.divideScalar(length));
    const center = from.clone().lerp(to, 0.5);
    place(makeGeometry(length), new THREE.Matrix4().compose(center, rotation, UNIT_SCALE), color);
  }

  return {
    beam(from, to, width, color, depth = width) {
      between((length) => boxGeometryWorldUV(width, length, depth, 0.65), from, to, color);
    },
    tube(from, to, radius, color, sides = 8, endRadius = radius) {
      between((length) => cylinderWorldUV(endRadius, radius, length, sides, 0.75), from, to, color);
    },
    box(center, width, height, depth, color, yaw = 0) {
      place(boxGeometryWorldUV(width, height, depth, 0.65), matrixFor(center.x, center.y, center.z, 0, yaw), color);
    },
    place,
  };
}

function legAt(index, y) {
  const [x, z] = CARDINAL[index % CARDINAL.length];
  const radius = THREE.MathUtils.lerp(0.83, 0.32, (y - PAD_TOP) / (MAST_TOP - PAD_TOP));
  return point(x * radius, y, z * radius);
}

function plinth(width, corner, height, bevel) {
  const shape = new THREE.Shape();
  const outline = [
    [width, corner], [corner, width], [-corner, width], [-width, corner],
    [-width, -corner], [-corner, -width], [corner, -width], [width, -corner],
  ];
  shape.moveTo(...outline[0]);
  for (const vertex of outline.slice(1)) shape.lineTo(...vertex);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1,
  });
  geo.rotateX(-Math.PI / 2).translate(0, bevel, 0);
  const gray = new THREE.Color(0x818683);
  const dirt = new THREE.Color(0x575a55);
  const tint = new THREE.Color();
  paint(geo, (x, y, z) => {
    const stain = 0.1 + (1 - y / height) * 0.55 + Math.sin(x * 7.8 + z * 5.1) * 0.13;
    return tint.copy(gray).lerp(dirt, Math.max(0, stain));
  });
  return geo;
}

function buildMast(parts) {
  for (let i = 0; i < CARDINAL.length; i++) {
    const foot = legAt(i, PAD_TOP);
    parts.box(foot.clone().setY(0.53), 0.29, 0.06, 0.29, SURFACES.dark);
    for (const dx of [-0.103, 0.103]) {
      for (const dz of [-0.103, 0.103]) {
        parts.tube(point(foot.x + dx, 0.557, foot.z + dz), point(foot.x + dx, 0.606, foot.z + dz),
          0.026, SURFACES.edge, 6, 0.021);
      }
    }
    for (let bay = 0; bay < BAYS.length - 1; bay++) {
      const lowerY = BAYS[bay];
      const upperY = BAYS[bay + 1];
      const a = legAt(i, lowerY);
      const b = legAt(i + 1, lowerY);
      const c = legAt(i, upperY);
      const d = legAt(i + 1, upperY);

      parts.beam(a, c, bay < 3 ? 0.145 : 0.118, bay % 3 === 1 ? 0x777c71 : SURFACES.steel);
      parts.beam(a, b, 0.069, SURFACES.brace);
      const face = a.clone().add(b).setY(0).normalize();
      const front = face.clone().multiplyScalar(0.018);
      parts.beam(a.clone().add(front), d.clone().add(front), 0.054, SURFACES.steel);
      parts.beam(b.clone().sub(front), c.clone().sub(front), 0.047, SURFACES.brace);

      if (bay > 0) {
        const [dx, dz] = CARDINAL[i];
        const outward = point(dx, 0, dz);
        const plate = a.clone().addScaledVector(outward, 0.075);
        const yaw = Math.atan2(dx, dz);
        parts.box(plate, 0.12, 0.27, 0.024, bay % 3 === 1 ? SURFACES.oxide : SURFACES.dark, yaw);
        for (const height of [-0.084, 0.084]) {
          const bolt = plate.clone().add(point(0, height, 0)).addScaledVector(outward, 0.01);
          parts.tube(bolt, bolt.clone().addScaledVector(outward, 0.018), 0.019, SURFACES.edge, 6);
        }
      }
    }
    parts.beam(legAt(i, MAST_TOP), legAt(i + 1, MAST_TOP), 0.083, SURFACES.steel);
  }

  // Access ladder follows the slope of one face and lands inside the service deck.
  const face = point(-Math.SQRT1_2, 0, -Math.SQRT1_2);
  const cross = point(Math.SQRT1_2, 0, -Math.SQRT1_2);
  const access = (across, y, out = 0) => legAt(2, y).lerp(legAt(3, y), 0.5)
    .addScaledVector(face, 0.13 + out).addScaledVector(cross, across);
  for (const side of [-1, 1]) {
    parts.tube(access(side * 0.168, 0.6), access(side * 0.168, 10.94), 0.025, SURFACES.oxide);
    for (const y of [0.71, 2.12, 3.77, 5.42, 7.07, 8.72, 10.36]) {
      parts.beam(access(side * 0.168, y, -0.135), access(side * 0.168, y), 0.042, SURFACES.dark);
    }
  }
  for (let y = 0.87; y < 10.27; y += 0.30) {
    parts.tube(access(-0.169, y), access(0.169, y), 0.021, SURFACES.edge, 6);
  }

  const deck = (x, y, z) => point(0, y, 0).addScaledVector(cross, x).addScaledVector(face, z);
  for (const z of [-0.49, -0.10, 0.05, 0.50]) {
    parts.beam(deck(-0.47, 10.33, z), deck(0.47, 10.33, z), 0.061, SURFACES.dark);
  }
  for (let x = -0.435; x <= 0.44; x += 0.087) {
    parts.beam(deck(x, 10.37, -0.49), deck(x, 10.37, 0.055), 0.027, SURFACES.steel, 0.038);
    if (Math.abs(x) > 0.19) {
      parts.beam(deck(x, 10.37, 0.055), deck(x, 10.37, 0.5), 0.027, SURFACES.steel, 0.038);
    }
  }
  for (const x of [-0.47, 0.47]) {
    parts.beam(deck(x, 10.34, -0.5), deck(x, 10.34, 0.5), 0.068, SURFACES.dark);
    for (const z of [-0.49, 0.49]) {
      parts.tube(deck(x, 10.35, z), deck(x, 11.02, z), 0.024, SURFACES.enamel);
    }
    for (const y of [10.69, 11.02]) {
      parts.tube(deck(x, y, -0.49), deck(x, y, 0.49), 0.022, SURFACES.enamel);
      parts.tube(deck(x, y, 0.49), deck(Math.sign(x) * 0.21, y, 0.49), 0.022, SURFACES.enamel);
    }
  }
  parts.tube(deck(-0.47, 11.02, -0.49), deck(0.47, 11.02, -0.49), 0.022, SURFACES.enamel);

  // Grounded control cabinet, power conduit, and a shelf for the service light.
  parts.box(point(0, 0.82, 0.35), 0.47, 0.62, 0.33, SURFACES.dark);
  parts.box(point(0, 0.83, 0.526), 0.412, 0.54, 0.027, 0x889385);
  parts.box(point(0.139, 0.85, 0.551), 0.025, 0.095, 0.023, SURFACES.dark);
  parts.box(point(-0.045, 0.935, 0.549), 0.088, 0.059, 0.014, SURFACES.enamel);
  parts.tube(point(0.15, 1.04, 0.26), point(0.04, 1.27, 0.72), 0.023, SURFACES.cable);
  parts.tube(point(0.04, 1.27, 0.72), point(0.04, 11.42, 0.26), 0.023, SURFACES.cable);
  parts.box(point(-0.48, 10.71, -0.31), 0.23, 0.053, 0.22, SURFACES.dark, Math.PI / 4);

  parts.box(point(0, 11.48, 0), 0.61, 0.10, 0.61, SURFACES.dark, Math.PI / 4);
  parts.tube(point(0, 11.48, 0), point(0, 11.64, 0), 0.25, SURFACES.steel, 20, 0.22);
}

function buildGuys(parts, addConcrete) {
  for (let i = 0; i < CARDINAL.length; i++) {
    const a = (i + 0.5) * TAU / CARDINAL.length;
    const direction = point(Math.cos(a), 0, Math.sin(a));
    const tower = legAt(i, 10.36).lerp(legAt(i + 1, 10.36), 0.5);
    const eye = tower.clone().addScaledVector(direction, 0.11);
    const groundEye = direction.clone().multiplyScalar(3.30).setY(0.266);
    addConcrete(plinth(0.195, 0.14, 0.18, 0.025), matrixFor(groundEye.x, 0, groundEye.z));
    parts.box(groundEye.clone().setY(0.183), 0.17, 0.025, 0.17, SURFACES.dark);
    parts.tube(groundEye.clone().setY(0.183), groundEye, 0.039, SURFACES.steel);

    const eyelet = new THREE.TorusGeometry(0.045, 0.012, 5, 12);
    parts.place(eyelet, matrixFor(groundEye.x, groundEye.y, groundEye.z, 0, Math.PI / 2 - a), SURFACES.steel);
    parts.beam(tower, eye, 0.087, SURFACES.oxide);
    const lineStart = groundEye.clone().lerp(eye, 0.006);
    const adjuster = groundEye.clone().lerp(eye, 0.056);
    parts.tube(lineStart, adjuster, 0.029, SURFACES.edge);
    parts.tube(adjuster.clone().lerp(lineStart, 0.76), adjuster.clone().lerp(lineStart, 0.24), 0.041, SURFACES.dark, 6);

    const mid = adjuster.clone().lerp(eye, 0.50).add(point(0, -0.13, 0));
    const catenary = new THREE.QuadraticBezierCurve3(adjuster, mid, eye);
    const wire = new THREE.TubeGeometry(catenary, 5, 0.019, 5, false);
    parts.place(wire, new THREE.Matrix4(), SURFACES.cable);
  }
}

const DISH_RADIUS = 1.25;
const dishDepth = (radius) => 0.343 * (radius / DISH_RADIUS) ** 2;

function reflectorShell() {
  const profile = [];
  for (let i = 0; i <= 9; i++) {
    const r = DISH_RADIUS * i / 9;
    profile.push(new THREE.Vector2(r, dishDepth(r) - 0.037));
  }
  for (let i = 9; i >= 0; i--) {
    const r = DISH_RADIUS * i / 9;
    profile.push(new THREE.Vector2(r, dishDepth(r)));
  }
  const geometry = new THREE.LatheGeometry(profile, 64);
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, position.getX(i) * 0.7 + 0.5, position.getZ(i) * 0.7 + 0.5);
  }
  const aluminum = new THREE.Color(0x86989e);
  const oxide = new THREE.Color(0x736259);
  const tint = new THREE.Color();
  paint(geometry, (x, y, z) => {
    const r = Math.hypot(x, z);
    const a = Math.atan2(z, x);
    const back = y < dishDepth(r) - 0.019;
    const mottling = 0.5 + 0.5 * Math.sin(x * 9 + z * 3) * Math.cos(z * 8 - x * 2);
    const rim = THREE.MathUtils.smoothstep(r, DISH_RADIUS * 0.74, DISH_RADIUS);
    const runoff = (0.5 + 0.5 * Math.sin(a * 5 + 1.9)) * (0.5 + 0.5 * Math.sin(a * 9 - 2.4));
    const weather = (back ? 0.12 : 0.035) + 0.12 * mottling + rim * runoff * 0.57;
    const dishShade = 0.80 + 0.20 * THREE.MathUtils.smoothstep(r, 0.11, DISH_RADIUS * 0.8);
    return tint.copy(aluminum).lerp(oxide, weather).multiplyScalar(dishShade);
  });
  return geometry;
}

function buildAntenna(ctx, x, z, steel) {
  const head = new THREE.Group();
  head.name = 'radar:rotating-head';
  head.position.set(x, 11.65, z);
  head.rotation.y = Math.PI * 1.29;

  const details = [];
  const add = (geometry, matrix) => details.push(transformed(geometry, matrix));
  const parts = steelParts(add);

  // The swept head sits on a turntable. The two arms carry a shared tilt shaft.
  parts.tube(point(0, -0.035, 0), point(0, 0.088, 0), 0.254, SURFACES.dark, 20);
  parts.tube(point(0, 0.075, 0), point(0, 0.173, 0), 0.195, SURFACES.edge, 16);
  parts.box(point(0, 0.165, -0.035), 0.58, 0.093, 0.42, SURFACES.steel);
  const tilt = new THREE.Quaternion().setFromAxisAngle(point(1, 0, 0), Math.PI / 2 - 0.185);
  const center = point(0, 0.655, 0.13);
  const reflector = (x, y, z) => point(x, y, z).applyQuaternion(tilt).add(center);
  for (const side of [-1, 1]) {
    const shaft = reflector(side * 0.285, -0.245, 0);
    parts.beam(point(side * 0.24, 0.17, -0.14), shaft, 0.115, SURFACES.dark);
    parts.beam(point(side * 0.24, 0.17, 0.13), shaft, 0.092, SURFACES.steel);
    parts.tube(shaft.clone().add(point(-0.044, 0, 0)), shaft.clone().add(point(0.044, 0, 0)),
      0.145, SURFACES.oxide, 12);
  }
  parts.tube(reflector(-0.33, -0.245, 0), reflector(0.33, -0.245, 0), 0.063, SURFACES.edge, 10);
  parts.tube(reflector(0, -0.285, 0), reflector(0, -0.027, 0), 0.167, SURFACES.dark, 14, 0.245);
  parts.tube(reflector(0, -0.055, 0), reflector(0, 0.026, 0), 0.208, SURFACES.edge, 18, 0.17);
  parts.box(point(0, 0.244, -0.245), 0.225, 0.163, 0.16, SURFACES.dark);
  parts.box(point(0.141, 0.255, -0.244), 0.087, 0.083, 0.09, SURFACES.edge);

  const shell = reflectorShell();
  const dishMatrix = new THREE.Matrix4().compose(center, tilt, UNIT_SCALE);
  add(shell, dishMatrix);
  shell.dispose();
  const rim = new THREE.TorusGeometry(DISH_RADIUS, 0.020, 8, 64);
  rim.rotateX(-Math.PI / 2).translate(0, dishDepth(DISH_RADIUS) - 0.019, 0);
  parts.place(rim, dishMatrix, SURFACES.edge);

  // Rear ribs follow the curved skin to the central drive hub.
  for (let i = 0; i < 8; i++) {
    const theta = (i + 0.5) * TAU / 8;
    const radial = (r, thickness) => reflector(Math.cos(theta) * r, dishDepth(r) - thickness, Math.sin(theta) * r);
    const rib = new THREE.QuadraticBezierCurve3(radial(0.18, 0.077), radial(0.68, 0.161), radial(1.238, 0.024));
    parts.place(new THREE.TubeGeometry(rib, 7, 0.03, 5, false), new THREE.Matrix4(), SURFACES.steel);
    for (const r of [0.42, 0.87, 1.185]) {
      parts.tube(radial(r, 0.049), radial(r, -0.013), 0.013, SURFACES.edge, 6);
    }
  }

  // The three feed supports are fastened to the rim and terminate at its collar.
  for (let i = 0; i < 3; i++) {
    const theta = Math.PI / 2 + i * TAU / 3;
    const px = Math.cos(theta);
    const pz = Math.sin(theta);
    const start = reflector(px * 1.176, dishDepth(1.176) + 0.02, pz * 1.176);
    parts.tube(reflector(px * 1.176, dishDepth(1.176) - 0.05, pz * 1.176),
      start, 0.063, SURFACES.steel, 8);
    parts.tube(start, reflector(px * 0.088, 0.965, pz * 0.088), 0.026, SURFACES.steel, 8, 0.021);
  }
  parts.tube(reflector(0, 0.80, 0), reflector(0, 0.988, 0), 0.11, SURFACES.dark, 12, 0.102);
  parts.tube(reflector(0, 0.985, 0), reflector(0, 1.05, 0), 0.108, SURFACES.cap, 12, 0.088);
  parts.tube(reflector(0, 0.748, 0), reflector(0, 0.819, 0), 0.059, SURFACES.edge, 10, 0.087);

  const assembled = mergeGeometries(details);
  for (const detail of details) detail.dispose();
  const reflectorMesh = new THREE.Mesh(assembled, steel);
  reflectorMesh.name = 'radar:reflector-and-mount';
  reflectorMesh.castShadow = reflectorMesh.receiveShadow = true;
  head.add(reflectorMesh);

  const indicator = ctx.materials.glowCyan.clone();
  indicator.name = 'radar:status-light';
  ctx.materialsCustom.push(indicator);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.029, 8, 5), indicator);
  beacon.position.set(0.182, 0.255, -0.244);
  head.add(beacon);

  ctx.scene.add(head);
  ctx.objects.push(head);
  ctx.animated.push({ kind: 'radar', obj: head, speed: 0.35, material: indicator, beacon });
}

/** Isolated preview and map assembly share the same geometry. */
export function build(ctx) {
  buildWorld(ctx);
}

export function buildWorld(ctx) {
  const { x, z } = ctx.data.layout.hero.radar;
  const steel = new THREE.MeshStandardMaterial({
    name: 'radar:weathered-steel', vertexColors: true, roughness: 0.64,
    metalness: 0.40, normalMap: ctx.materials.rust.normalMap, normalScale: new THREE.Vector2(0.19, 0.19),
  });
  const concrete = new THREE.MeshStandardMaterial({
    name: 'radar:cast-concrete', vertexColors: true, roughness: 0.96,
    normalMap: ctx.materials.adobe?.normalMap ?? null, normalScale: new THREE.Vector2(0.46, 0.46),
    roughnessMap: ctx.materials.adobe?.roughnessMap ?? null,
  });
  ctx.materialsCustom.push(steel, concrete);
  const origin = new THREE.Matrix4().makeTranslation(x, 0, z);
  const parts = steelParts((geometry, matrix) => {
    ctx.batcher.add('radarSteel', geometry, matrix.premultiply(origin), { material: steel, surface: 'metal' });
  });
  const addConcrete = (geometry, matrix) => {
    ctx.batcher.add('radarConcrete', geometry, matrix.premultiply(origin), { material: concrete, surface: 'stone' });
    geometry.dispose();
  };

  addConcrete(plinth(1.56, 1.09, PAD_TOP, 0.055), new THREE.Matrix4());
  buildMast(parts);
  buildGuys(parts, addConcrete);
  buildAntenna(ctx, x, z, steel);
  ctx.req.lanterns.push({ x: x - 0.48, y: 10.50, z: z - 0.31, hang: 10.69, kind: 'cyan', size: 0.13 });
}
