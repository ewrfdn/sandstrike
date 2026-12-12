/**
 * Coastal drying rack. Paired timber bents carry a laced bamboo bed, with fish
 * and seaweed tied below it to dry in moving air. The feet sit at local y = 0.
 */
import * as THREE from 'three';
import { matrixFor } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import { latheGeo, plateGeo, rockGeo, torusGeo, tubeGeo } from '../detail.js';

export const meta = { id: 'drying-rack', kind: 'world', group: 'village', label: '晾晒架 · DRYING RACK' };

const UP = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;
const CROSSHEAD_Y = 2.085;
const RIDGE_Y = 2.394;
const RAIL_Y = 2.157;
const RAIL_Z = [-0.455, -0.147, 0.15, 0.462];

const fishBack = new THREE.Color(0x565b49);
const fishBelly = new THREE.Color(0xc8b897);
const finWarm = new THREE.Color(0x786952);
const finRays = new THREE.Color(0xaa9468);

const point = (x, y, z) => new THREE.Vector3(x, y, z);

export function build(ctx) {
  buildRack(ctx, {}, ctx.stage === true, 6310);
}

export function buildWorld(ctx) {
  const items = ctx.data.layout.island?.dryingRacks ?? [];
  items.forEach((item, index) => buildRack(ctx, item, ctx.stage === true, 6310 + index * 43));
}

function buildRack(ctx, item, preview, seed) {
  const scale = item.s ?? 1;
  const root = matrixFor(item.x ?? 0, item.y ?? 0, item.z ?? 0, 0, item.ry ?? 0, 0, scale, scale, scale);
  const rng = makeRNG(seed);
  function add(key, geo, local, opts) {
    ctx.batcher.add(key, geo, local ? root.clone().multiply(local) : root, opts);
    geo.dispose();
  }
  function catchPart(geo, local) {
    // This shared, untextured matte material takes colour from the skin and fins.
    add('rackCatch', geo, local, { material: ctx.materials.fallenFungus, collide: false });
  }

  buildFrame(add, rng, preview);
  laceBed(add, preview);

  for (const [i, [x, pole, drop, size, yaw]] of [
    [-0.96, 0, 0.255, 0.83, -0.25],
    [0.04, 1, 0.38, 1.00, 0.12],
    [0.86, 0, 0.30, 0.93, 0.51],
    [0.52, 3, 0.23, 0.79, -0.28],
  ].slice(0, preview ? 4 : 3).entries()) {
    const z = RAIL_Z[pole];
    const p = point(x + (rng() - 0.5) * 0.044, RAIL_Y - drop, z);
    const matrix = matrixFor(p.x, p.y, p.z, 0.07 * (i - 1), yaw, 0.10 - i * 0.077, size, size, size);
    const tail = point(0, 0.11, 0).applyMatrix4(matrix);
    hanger(add, p.x, z, tail);
    fish(catchPart, matrix, preview, i);
  }
  for (const [x, pole, length, width, yaw, hue] of [
    [-0.63, 1, 0.54, 0.113, 0.19, 0x76855d],
    [-0.29, 0, 0.47, 0.098, -0.50, 0x7e7650],
    [0.34, 0, 0.58, 0.127, 0.37, 0x647952],
    [1.01, 2, 0.51, 0.103, -0.14, 0x78855a],
  ].slice(0, preview ? 4 : 3)) {
    const z = RAIL_Z[pole];
    const end = point(x, RAIL_Y - 0.105, z - 0.019);
    hanger(add, x, z, end);
    seaweed(catchPart, end, length, width, yaw, hue);
  }

  basket(add, -0.63, 0.16, 0.94, -0.37, preview);
  basket(add, 0.73, -0.29, 1.03, 0.62, preview);
  fish(catchPart, matrixFor(0.71, 0.09, -0.31, Math.PI / 2, 0.55, 0.19, 0.64, 0.64, 0.64), false, 1);
  bamboo(add, point(1.45, 0.013, -0.53), point(1.26, 1.28, -0.38), 0.021,
    0.15, new THREE.Color(0xd7d2a5), false);
  const coil = [point(-0.16, 0.012, -0.49), point(-0.21, 0.013, -0.50)];
  for (let i = 0; i <= 15; i++) {
    const t = i / 15;
    const a = t * TAU * 2.25;
    const r = 0.126 - t * 0.065;
    coil.push(point(-0.365 + r * Math.cos(a), 0.014 + 0.01 * t, -0.54 + r * Math.sin(a) * 0.76));
  }
  rope(add, coil, 0.01, preview ? 19 : 15);
}

function sectionMatrix(start, end) {
  const axis = new THREE.Vector3().subVectors(end, start).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(UP, axis);
  return new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(start);
}

function tint(geo, colorAt) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) colorAt(pos.getX(i), pos.getY(i), pos.getZ(i)).toArray(colors, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function timber(add, start, end, width, depth, shade, uvOffset) {
  const height = start.distanceTo(end);
  const geo = plateGeo(width, height, depth, { bevel: 0.011 });
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const taper = 1 - 0.17 * (pos.getY(i) / height + 0.5);
    pos.setXYZ(i, pos.getX(i) * taper, pos.getY(i), pos.getZ(i) * taper);
  }
  geo.computeVertexNormals();
  const normals = geo.attributes.normal;
  const uCenter = (Math.floor(uvOffset * 4) + 0.5) / 4;
  for (let i = 0; i < pos.count; i++) {
    // The wood atlas has four boards across U. Each timber stays inside one
    // board and keeps V along the grain, including its sides and bevels.
    const x = pos.getX(i);
    const y = pos.getY(i) / height;
    const z = pos.getZ(i);
    const nx = normals.getX(i);
    const ny = normals.getY(i);
    const nz = normals.getZ(i);
    const across = Math.abs(nx) > Math.abs(nz) ? z * Math.sign(nx) : x * -Math.sign(nz);
    if (Math.abs(ny) > 0.8) uv.setXY(i, uCenter + x * 1.18, 0.48 + z * 1.18);
    else uv.setXY(i, uCenter + across * 1.18, 0.48 + y * 0.83 + uvOffset * 0.04);
  }
  const color = new THREE.Color().setRGB(shade, shade * 0.94, shade * 0.81);
  const shaded = new THREE.Color();
  tint(geo, (x, y, z) => shaded.copy(color).multiplyScalar(
    1 - 0.26 * Math.max(0, 1 - (start.y + y + height / 2) / 0.30) + 0.03 * Math.sign(z + x),
  ));
  geo.translate(0, height / 2, 0);
  add('wood', geo, sectionMatrix(start, end));
}

function bamboo(add, start, end, radius, phase, color, detailed) {
  const length = start.distanceTo(end);
  const top = radius * 0.91;
  const lip = radius * 0.76;
  // Open sawn ends with a recessed septum. The node centres line up with the atlas bands.
  const recess = Math.min(0.032, radius * 0.85);
  const profile = detailed ? [[0, recess], [lip, recess], [lip, 0], [radius, 0]]
    : [[0, recess], [lip, 0], [radius, 0]];
  if (detailed) {
    for (let y = 0.30 - phase; y < length - 0.032; y += 0.30) {
      const r = THREE.MathUtils.lerp(radius, top, y / length);
      profile.push([r * 1.12, y], [r, y + 0.014]);
    }
  }
  profile.push([top, length], [top * 0.76, length]);
  if (detailed) profile.push([top * 0.76, length - recess]);
  profile.push([0, length - recess]);
  const segments = detailed ? 8 : 6;
  const geo = latheGeo(profile, { segments });
  const uv = geo.attributes.uv;
  const pos = geo.attributes.position;
  const colors = [];
  const shade = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const row = i % profile.length;
    const [r, y] = profile[row];
    const inside = detailed ? row < 2 || row >= profile.length - 2 : r === 0;
    const cut = row === (detailed ? 2 : 1) || row === profile.length - (detailed ? 3 : 2);
    uv.setXY(i, uv.getX(i), (y + phase) / 1.2);
    shade.copy(color).multiplyScalar(inside ? 0.41 : cut ? 1.12 : 1);
    if (r === 0) shade.multiplyScalar(0.67);
    colors.push(shade.r, shade.g, shade.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  add('bambooCulm', geo, sectionMatrix(start, end), { surface: 'wood', bakeAO: true });
}

function rope(add, points, radius, steps) {
  add('rope', tubeGeo(points, radius, { tubularSeg: steps, radialSeg: 3, tile: 0.17 }));
}

function binding(add, x, y, z, axis, rx, ry, turns) {
  const points = [];
  const steps = Math.ceil(turns * 6);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * TAU + 0.72;
    const lateral = (t - 0.5) * turns * 0.018;
    const bend = rx * Math.cos(a);
    points.push(point(x + (axis === 'x' ? lateral : bend), y + ry * Math.sin(a),
      z + (axis === 'x' ? bend : lateral)));
  }
  const end = points.at(-1);
  points.push(point(end.x + 0.012, end.y - 0.027, end.z - 0.015));
  rope(add, points, 0.007, steps + 1);
}

function buildFrame(add, rng, preview) {
  const cane = new THREE.Color(0xece6b6);
  bamboo(add, point(-1.375, RIDGE_Y, 0), point(1.374, RIDGE_Y - 0.011, 0.005),
    0.049, 0.116, cane, preview);

  for (const side of [-1, 1]) {
    const crossX = side * 1.15;
    const legAt = [];
    for (const depth of [-1, 1]) {
      const footX = side * 1.354 + (rng() - 0.5) * 0.025;
      const footZ = depth * 0.699;
      const rock = rockGeo(0.128, { detail: preview ? 1 : 0, flatten: 0.39, seed: Math.floor(rng() * 1200), tile: 0.81 });
      rock.computeBoundingBox();
      const { min, max } = rock.boundingBox;
      const rockTint = new THREE.Color().setRGB(0.83, 0.85, 0.75);
      tint(rock, () => rockTint);
      add('mossStone', rock, matrixFor(footX, -min.y, footZ, 0, rng() * TAU));
      const foot = point(footX, max.y - min.y - 0.018, footZ);
      const apex = point(crossX + side * 0.065, 2.42 + (rng() - 0.65) * 0.025, depth * 0.063);
      timber(add, foot, apex, 0.112 + rng() * 0.013, 0.117, 0.78 + rng() * 0.27, rng());
      legAt.push(y => foot.clone().lerp(apex, (y - foot.y) / (apex.y - foot.y)));

      const shoulder = legAt.at(-1)(1.71);
      timber(add, point(shoulder.x - side * 0.042, shoulder.y, shoulder.z),
        point(crossX - side * 0.36, RAIL_Y - 0.042, RAIL_Z[depth < 0 ? 1 : 2] + depth * 0.021),
        0.052, 0.067, 0.75, rng());
      const crossing = legAt.at(-1)(CROSSHEAD_Y);
      binding(add, crossX + side * 0.035, CROSSHEAD_Y, crossing.z, 'z', 0.096, 0.061, preview ? 1.55 : 1.1);
    }
    bamboo(add, point(crossX, CROSSHEAD_Y, -0.556), point(crossX, CROSSHEAD_Y + 0.007, 0.561),
      0.047, 0.105, cane, false);

    const braces = legAt.map(at => at(0.98));
    const crossTieStart = braces[0].clone().add(point(-side * 0.062, 0, -0.045));
    const crossTieEnd = braces[1].clone().add(point(-side * 0.062, 0.025, 0.04));
    timber(add, crossTieStart, crossTieEnd, 0.08, 0.05, 0.91, rng());
    for (const brace of braces) {
      binding(add, brace.x - side * 0.029, brace.y, brace.z, 'z', 0.082, 0.052, 1.1);
    }

    // Figure-eight lashing over the ridge and behind both splayed timber tops.
    const x = crossX + side * 0.056;
    rope(add, [point(x - 0.053, 2.346, -0.106), point(x - 0.061, 2.432, -0.066),
      point(x - 0.028, 2.451, -0.011), point(x + 0.046, 2.426, 0.065), point(x + 0.062, 2.334, 0.105),
      point(x - 0.025, 2.304, 0.109), point(x - 0.041, 2.350, 0.095), point(x + 0.048, 2.442, 0.045),
      point(x + 0.056, 2.447, -0.031), point(x + 0.045, 2.373, -0.096), point(x + 0.012, 2.304, -0.104)],
    0.01, preview ? 17 : 12);
  }

  for (const [i, z] of RAIL_Z.entries()) {
    const height = RAIL_Y + (i - 1.5) * 0.003;
    bamboo(add, point(-1.30 + (i % 3) * 0.019, height, z), point(1.28 + i * 0.012, height + 0.003, z + 0.008),
      i === 0 || i === 3 ? 0.032 : 0.029, 0.067 + i * 0.045, cane, false);
    for (const x of [-1.15, 1.15]) {
      binding(add, x, (CROSSHEAD_Y + height) * 0.5, z + 0.004, 'x', 0.048, 0.078,
        preview && i % 3 === 0 ? 1.45 : 1.05);
    }
  }
}

function laceBed(add, preview) {
  const count = preview ? 9 : 6;
  for (let i = 0; i < count; i++) {
    const x = -1.10 + (i + 0.3) * 2.20 / count;
    rope(add, [point(x, 2.124, -0.464), point(x, 2.163, -0.484), point(x, 2.19, -0.449),
      point(x + 0.023, 2.175, RAIL_Z[1]), point(x - 0.008, 2.182, RAIL_Z[2]),
      point(x, 2.196, 0.455), point(x, 2.163, 0.498), point(x + 0.014, 2.13, 0.473)], 0.004, preview ? 8 : 6);
  }
  for (const z of [-0.307, 0.006, 0.31]) {
    rope(add, [point(-1.159, 2.156, z), point(-1.101, 2.188, z), point(0, 2.168, z - 0.011),
      point(1.109, 2.185, z), point(1.153, 2.146, z)], 0.0042, 6);
  }
}

function hanger(add, x, z, end) {
  rope(add, [point(x - 0.021, RAIL_Y - 0.035, z - 0.02), point(x - 0.005, RAIL_Y + 0.022, z - 0.023),
    point(x + 0.007, RAIL_Y + 0.035, z), point(x + 0.01, RAIL_Y + 0.006, z + 0.031),
    point(x + 0.004, RAIL_Y - 0.036, z + 0.016), end], 0.005, 7);
}

function coloredMesh(positions, indices, colors) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3 * 2), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function fish(add, matrix, preview, variation) {
  const profile = [
    [-0.191, 0.008, 0.005], [-0.165, 0.032, 0.016], [-0.105, 0.054, 0.022],
    [-0.029, 0.064, 0.02], [0.051, 0.047, 0.015], [0.109, 0.016, 0.008], [0.124, 0.012, 0.007],
  ];
  const pos = [];
  const faces = [];
  const colors = [];
  const sides = 6;
  const shade = new THREE.Color();
  for (const [i, [y, halfWidth, thickness]] of profile.entries()) {
    for (let j = 0; j < sides; j++) {
      const angle = j / sides * TAU;
      const x = Math.cos(angle);
      pos.push(halfWidth * x + 0.011 * Math.sin(i * 0.69 + variation), y, thickness * Math.sin(angle));
      shade.copy(fishBack).lerp(fishBelly, (x + 1) * 0.49);
      shade.multiplyScalar(0.82 + (i % 2) * 0.15 + Math.abs(Math.sin(angle)) * 0.12).toArray(colors, colors.length);
      if (i < profile.length - 1) {
        const a = i * sides + j;
        const b = i * sides + (j + 1) % sides;
        faces.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
  }
  add(coloredMesh(pos, faces, colors), matrix);

  // Thin fin fans with two independently lit surfaces.
  function fin(root, edge) {
    const p = [...root, ...edge.flat()];
    const c = [...finWarm, ...edge.flatMap((_, i) => [...(i % 2 ? finWarm : finRays)])];
    const f = [];
    const back = edge.length + 1;
    for (let i = 1; i < edge.length; i++) f.push(0, i, i + 1, back, back + i + 1, back + i);
    add(coloredMesh([...p, ...p], f, [...c, ...c]), matrix);
  }
  fin([0.004, 0.109, 0], [[-0.02, 0.124, 0], [-0.057, 0.223, -0.006], [-0.023, 0.198, 0.005],
    [0.003, 0.169, 0], [0.032, 0.204, 0.006], [0.055, 0.221, -0.004], [0.016, 0.125, 0]]);
  fin([-0.047, 0.003, 0], [[-0.051, -0.064, 0.002], [-0.09, -0.033, -0.003],
    [-0.091, 0.017, 0.002], [-0.057, 0.054, -0.001], [-0.034, 0.057, 0]]);
  if (preview) {
    for (const side of [-1, 1]) {
      fin([0.012, -0.095, side * 0.021], [[0.015, -0.08, side * 0.025], [0.046, -0.018, side * 0.031],
        [0.025, -0.028, side * 0.035], [0.001, -0.088, side * 0.023]]);
      const eye = latheGeo([[0, 0.004], [0.006, 0.002], [0.0078, 0]], { segments: 5 });
      const eyeShine = new THREE.Color(0x605b47);
      const eyeRim = new THREE.Color(0x322d25);
      tint(eye, (_, y) => y > 0.003 ? eyeShine : eyeRim);
      eye.rotateX(side * Math.PI / 2).translate(0.007, -0.153, side * 0.018);
      add(eye, matrix);
    }
  }
}

function seaweed(add, start, length, width, yaw, hue) {
  const pos = [];
  const faces = [];
  const colors = [];
  const base = new THREE.Color(hue);
  const edge = new THREE.Color(0x988e5e);
  const widths = [0.12, 0.46, 0.80, 1.0, 0.74, 0.48, 0.025];
  for (const [i, fullness] of widths.entries()) {
    const t = i / (widths.length - 1);
    for (const side of [-1, 0, 1]) {
      const w = 0.5 * width * fullness * side * (1 + 0.22 * Math.sin(i * 2.7 + side));
      const curl = 0.78 * Math.sin(t * 5.3 + yaw);
      pos.push(w * Math.cos(curl) + Math.sin(t * 5) * width * 0.28,
        -length * t + w * Math.sin(i * 1.61) * 0.34,
        w * Math.sin(curl) + Math.abs(w) * 0.41 + Math.sin(i * 0.86) * 0.03 * t);
      const shade = base.clone().lerp(edge, side === 0 ? 0.18 : 0.31 + 0.16 * Math.cos(i * 1.85 + side));
      shade.multiplyScalar(0.90 + (i % 2) * 0.12).toArray(colors, colors.length);
    }
    if (i < widths.length - 1) {
      for (let j = 0; j < 2; j++) {
        const a = i * 3 + j;
        faces.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
      }
    }
  }
  // Both faces are lit independently on the twisted, thin blade.
  const n = pos.length / 3;
  const back = [];
  for (let i = 0; i < faces.length; i += 3) back.push(n + faces[i], n + faces[i + 2], n + faces[i + 1]);
  add(coloredMesh([...pos, ...pos], [...faces, ...back], [...colors, ...colors]),
    matrixFor(start.x, start.y, start.z, 0.11, yaw, -0.03));
}

function basket(add, x, z, scale, yaw, preview) {
  const m = matrixFor(x, 0, z, 0, yaw, 0, scale, scale, scale);
  const wicker = latheGeo([
    [0.003, 0], [0.146, 0], [0.164, 0.024], [0.214, 0.236],
    [0.207, 0.294], [0.188, 0.294], [0.148, 0.023], [0.003, 0.023],
  ], { segments: preview ? 14 : 10, tile: 0.51 });
  add('woven', wicker, m);
  const rim = torusGeo(0.201, 0.012, { radialSeg: 3, tubularSeg: preview ? 14 : 10, tile: 0.31 });
  rim.rotateX(Math.PI / 2).translate(0, 0.292, 0);
  add('rope', rim, m);
  const handle = [];
  for (let i = 0; i <= 8; i++) {
    const a = i / 8 * Math.PI;
    handle.push(point(0.188 * Math.cos(a), 0.265 + 0.206 * Math.sin(a), 0.023 * Math.sin(a * 2)));
  }
  add('rope', tubeGeo(handle, 0.013, { tubularSeg: preview ? 10 : 7, radialSeg: 3, tile: 0.29 }), m);
  for (const side of preview ? [-1, 1] : []) {
    const fasten = torusGeo(0.017, 0.0055, { radialSeg: 3, tubularSeg: 5, tile: 0.14 });
    fasten.rotateX(Math.PI / 2).translate(side * 0.198, 0.287, 0);
    add('rope', fasten, m);
  }
}
