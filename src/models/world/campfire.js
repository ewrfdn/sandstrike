import * as THREE from 'three';
import { TAU, matrixFor } from '../core.js';
import { makeRNG, lerp, smoothstep } from '../../utils.js';
import { emit, latheGeo, plateGeo, rockGeo, torusGeo, tubeGeo } from './detail.js';

export const meta = { id: 'campfire', kind: 'world', group: 'hero', label: '篝火 · CAMPFIRE' };

const APEX = 1.92;
// Hang the pot below the point where the tripod legs taper inside its rim.
const POT_BASE = 0.84;
const BAIL_SEAT = 0.236;
const BAIL_RISE = 0.236;
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);
const vector = (x, y, z) => new THREE.Vector3(x, y, z);

function paint(geo, palette) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const colors = new Float32Array(p.count * 3);
  const tint = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    palette(tint, p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i));
    tint.toArray(colors, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function projectUV(geo, tile, u = 0, v = 0) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const top = ay >= ax && ay >= az;
    uv[i * 2] = u + (top || az >= ax ? p.getX(i) : p.getZ(i)) / tile;
    uv[i * 2 + 1] = v + (top ? p.getZ(i) : p.getY(i)) / tile;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function add(ctx, c, key, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  emit(ctx, key, geo, matrixFor(c.x + x, y, c.z + z, rx, ry, rz));
}

function ground(ctx, c, rng, detail) {
  const ash = latheGeo([
    [0.65, 0.001], [0.58, 0.007], [0.45, 0.016], [0.25, 0.025], [0, 0.029],
  ], { segments: detail ? 25 : 16 });
  projectUV(ash, 0.53);
  paint(ash, (color, x, y, z) => {
    const r = Math.hypot(x, z);
    const patch = Math.sin(x * 21 + Math.sin(z * 11) * 2.8) * Math.cos(z * 19);
    color.setHex(0x736d65).multiplyScalar(0.58 + 0.34 * r + patch * 0.12);
  });
  add(ctx, c, 'fireStone', ash);

  const count = detail ? 16 : 12;
  for (let i = 0; i < count; i++) {
    const a = (i + (rng() - 0.5) * 0.35) / count * TAU;
    const r = 0.66 + (rng() - 0.5) * 0.08;
    const s = 0.137 + 0.044 * rng() + (detail ? 0 : 0.028);
    const stone = new THREE.DodecahedronGeometry(s);
    const p = stone.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const d = 1 + 0.09 * Math.sin((x + y * 0.71 - z * 1.29) * (57 + i));
      p.setXYZ(k, x * d, y * d, z * d);
    }
    stone.scale(lerp(0.84, 1.12, rng()), lerp(0.53, 0.76, rng()), lerp(0.80, 1.16, rng()));
    stone.rotateX((rng() - 0.5) * 0.56);
    stone.rotateY(rng() * TAU);
    stone.computeVertexNormals();
    projectUV(stone, 0.94, rng(), rng());
    const shade = 0.84 + 0.19 * rng();
    paint(stone, (color, x, y, z) => {
      const fireward = -(x * Math.cos(a) + z * Math.sin(a)) / s;
      const soot = smoothstep(0.11, 0.92, fireward);
      color.setHex(i % 4 === 0 ? 0xb7b4a8 : 0xc3b39e).multiplyScalar(shade * (1 - 0.54 * soot));
    });
    stone.computeBoundingBox();
    add(ctx, c, 'fireStone', stone, Math.cos(a) * r, -stone.boundingBox.min.y - 0.008, Math.sin(a) * r);
  }

  for (let i = 0; i < (detail ? 54 : 27); i++) {
    const a = rng() * TAU;
    const warm = i < (detail ? 29 : 13);
    const r = warm ? rng() ** 0.76 * 0.31 : 0.22 + rng() * 0.57;
    const s = warm ? lerp(0.023, 0.056, rng()) : lerp(0.013, 0.038, rng());
    const rock = rockGeo(s, { detail: 0, seed: i * 17 + 81, flatten: 0.58 });
    rock.rotateY(rng() * TAU);
    projectUV(rock, warm ? 0.16 : 0.73, rng(), rng());
    paint(rock, (color) => color.setHex(warm ? 0xb1a59a : i % 3 ? 0x77716a : 0x3c3732));
    const bed = warm ? 0.030 + 0.070 * (1 - r / 0.31) + rng() * 0.027 : r < 0.58 ? 0.018 : 0;
    rock.computeBoundingBox();
    add(ctx, c, warm ? 'fireCoal' : 'fireStone', rock, Math.cos(a) * r, bed - rock.boundingBox.min.y - 0.011, Math.sin(a) * r);
  }
}

function log(ctx, c, start, end, radius, seed, burning, detail) {
  const axis = end.clone().sub(start);
  const length = axis.length();
  axis.normalize();
  const body = new THREE.CylinderGeometry(radius * (burning ? 0.70 : 0.87), radius, length, detail ? 11 : 7, burning ? 5 : 2, true);
  const p = body.attributes.position, uv = body.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const angle = Math.atan2(z, x);
    const dent = 1 + 0.065 * Math.sin(angle * 3 + seed) + 0.055 * Math.sin(angle * 5 - seed);
    p.setX(i, x * dent);
    p.setZ(i, z * dent);
    uv.setXY(i, seed * 0.21 + uv.getX(i) * radius * 5.7, seed * 0.31 + uv.getY(i) * length * 1.9);
  }
  body.computeVertexNormals();
  paint(body, (color, x, y, z) => {
    const char = burning ? smoothstep(0.22, 0.96, y / length + 0.5 + 0.17 * Math.sin(x * 31 + z * 36)) : 0;
    color.setHex(burning ? 0xd3baa1 : 0xe5d2b5).multiplyScalar((0.83 + 0.12 * Math.sin(seed * 3.3)) * (1 - char * 0.82));
  });
  const q = new THREE.Quaternion().setFromUnitVectors(UP, axis);
  const midpoint = start.clone().lerp(end, 0.5).add(vector(c.x, 0, c.z));
  const one = vector(1, 1, 1);
  emit(ctx, 'fireBark', body, new THREE.Matrix4().compose(midpoint, q, one));

  for (const [point, outward, r, hot] of [
    [start, axis.clone().negate(), radius, false],
    [end, axis, radius * (burning ? 0.73 : 0.89), burning],
  ]) {
    const disc = new THREE.CircleGeometry(r, detail ? 11 : 7);
    if (hot) projectUV(disc, 0.24, 0.34, 0.12);
    paint(disc, (color) => color.setHex(hot ? 0x756960 : 0xe2d1bb));
    const t = point.clone().add(vector(c.x, 0, c.z));
    emit(ctx, hot ? 'fireCoal' : 'fireEndgrain', disc,
      new THREE.Matrix4().compose(t, new THREE.Quaternion().setFromUnitVectors(FORWARD, outward), one));
  }
}

function wood(ctx, c, rng, detail) {
  const fuel = detail ? 6 : 5;
  for (let i = 0; i < fuel; i++) {
    const a = (i + (rng() - 0.5) * 0.24) / fuel * TAU;
    const r = 0.38 + rng() * 0.10;
    const thick = 0.056 + rng() * 0.025;
    log(ctx, c, vector(Math.cos(a) * r, thick * 1.02, Math.sin(a) * r),
      vector(Math.cos(a + 0.68) * 0.068, 0.19 + rng() * 0.12, Math.sin(a + 0.68) * 0.068), thick, i + 2, true, detail);
  }
  const pileA = 2.5;
  const radial = vector(Math.cos(pileA), 0, Math.sin(pileA));
  const tangent = vector(-radial.z, 0, radial.x);
  for (let i = 0; i < (detail ? 9 : 5); i++) {
    const layer = Math.floor(i / 4);
    const across = ((i % 4) - 1.2 + layer * 0.48) * 0.083;
    const thick = 0.036 + rng() * 0.016;
    const mid = radial.clone().multiplyScalar(0.88 + across);
    mid.y = thick + layer * 0.069;
    mid.addScaledVector(tangent, (rng() - 0.5) * 0.09);
    const len = 0.19 + rng() * 0.084;
    log(ctx, c, mid.clone().addScaledVector(tangent, -len), mid.clone().addScaledVector(tangent, len),
      thick, i + 19, false, detail);
  }
}

function iron(geo, low = 0x393433, high = 0x646362) {
  const dark = new THREE.Color(low), light = new THREE.Color(high);
  return paint(geo, (color, x, y, z) => {
    const variation = 0.50 + Math.sin(x * 29 + z * 21) * Math.sin(y * 37 - x * 8) * 0.18;
    color.copy(dark).lerp(light, variation);
  });
}

function cookingRig(ctx, c, detail) {
  const ring = (radius, wire, segments = 16) => iron(torusGeo(radius, wire, { radialSeg: 6, tubularSeg: segments, tile: 0.53 }));
  for (let i = 0; i < 3; i++) {
    const a = i / 3 * TAU + 0.40;
    const rx = Math.cos(a), rz = Math.sin(a);
    const foot = vector(rx * 0.66, 0.025, rz * 0.66);
    const points = [foot, vector(rx * 0.31, 1.0, rz * 0.31), vector(rx * 0.025, APEX, rz * 0.025)];
    add(ctx, c, 'fireIron', iron(tubeGeo(points, 0.025, { tubularSeg: detail ? 8 : 4, radialSeg: detail ? 8 : 5, tile: 0.49 })));
    add(ctx, c, 'fireIron', iron(plateGeo(0.092, 0.023, 0.071, { bevel: 0.006, tile: 0.53 })), foot.x, 0.011, foot.z, 0, a);
  }
  for (let i = 0; i < (detail ? 5 : 3); i++) {
    add(ctx, c, 'fireRope', torusGeo(0.052 - i * 0.0016, 0.0085, { radialSeg: 5, tubularSeg: 14, tile: 0.10 }),
      0, APEX - 0.108 + i * 0.017, 0, Math.PI / 2 + Math.sin(i) * 0.065);
  }
  const chainTop = APEX - 0.022;
  const chainBottom = POT_BASE + BAIL_SEAT + BAIL_RISE + 0.016;
  const links = Math.ceil((chainTop - chainBottom) / 0.033) + 1;
  const link = iron(torusGeo(0.018, 0.0048, { radialSeg: 4, tubularSeg: detail ? 10 : 8, tile: 0.53 }));
  for (let i = 0; i < links; i++) {
    const y = lerp(chainTop, chainBottom, i / (links - 1));
    ctx.batcher.add('fireIron', link, matrixFor(c.x, y, c.z, 0, (i % 2) * Math.PI / 2));
  }
  link.dispose();

  // The profile wraps from the outside, over the lip and down into the pot.
  const profile = [
    [0, 0.010], [0.126, 0.008], [0.182, 0.019], [0.210, 0.058], [0.222, 0.130],
    [0.216, 0.216], [0.217, 0.243], [0.228, 0.249], [0.228, 0.259], [0.215, 0.269],
    [0.203, 0.258], [0.206, 0.228], [0.207, 0.133], [0.197, 0.073],
    [0.172, 0.038], [0.080, 0.033], [0, 0.033],
  ];
  const pot = latheGeo(profile, { segments: detail ? 36 : 18, tile: 0.55 });
  const bottom = new THREE.Color(0x2b2929), shoulder = new THREE.Color(0x78736a);
  const soot = new THREE.Color(0x292929), oxide = new THREE.Color(0x765144);
  paint(pot, (color, x, y, z, nx, ny, nz) => {
    const inside = x * nx + z * nz < -0.015 || ny > 0.72 && y < 0.15;
    const mottle = 0.5 + 0.5 * Math.sin(31 * x + 29 * z) * Math.cos(y * 59 - x * 12);
    if (inside) color.copy(soot).multiplyScalar(0.62 + 0.34 * mottle);
    else {
      const heat = smoothstep(0.045, 0.28, y + (mottle - 0.5) * 0.055);
      color.copy(bottom).lerp(shoulder, heat * 0.93);
      color.lerp(oxide, mottle * (1 - heat) * 0.26);
    }
    if (y > 0.247) color.multiplyScalar(1.12);
  });
  add(ctx, c, 'fireIron', pot, 0, POT_BASE);

  for (const s of [-1, 1]) {
    add(ctx, c, 'fireIron', iron(plateGeo(0.026, 0.065, 0.05, { bevel: 0.005, tile: 0.31 })),
      s * 0.212, POT_BASE + 0.216, 0);
    add(ctx, c, 'fireIron', ring(0.020, 0.005, 10), s * 0.221, POT_BASE + 0.232, 0);
  }
  const bail = [];
  for (let i = 0; i <= 10; i++) {
    const a = i / 10 * Math.PI;
    bail.push(vector(Math.cos(a) * 0.213, POT_BASE + BAIL_SEAT + Math.sin(a) * BAIL_RISE, 0));
  }
  add(ctx, c, 'fireIron', iron(tubeGeo(bail, 0.0087, { tubularSeg: detail ? 18 : 10, radialSeg: 5, tile: 0.45 })));
  if (detail) {
    add(ctx, c, 'fireIron', iron(tubeGeo([vector(0.74, 0.022, -0.33), vector(0.59, 0.13, -0.23), vector(0.42, 0.27, -0.12)],
      0.009, { tubularSeg: 6, radialSeg: 5, tile: 0.36 })));
  }
}

/** Soft intersecting flame tongues above the coals; one mesh, no shadow casters. */
function addFlames(ctx, c) {
  const positions = [], uvs = [], phase = [], indices = [];
  for (const [i, [x, z, w, h, a]] of [
    [0, 0.035, 0.38, 0.47, 0.26], [-0.064, -0.026, 0.33, 0.43, 1.41], [0.079, 0.012, 0.27, 0.35, 2.51],
  ].entries()) {
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const side = (u - 0.5) * w;
      positions.push(x + side * Math.cos(a), 0.092 + v * h, z + side * Math.sin(a));
      uvs.push(u, v);
      phase.push(i * 1.92);
    }
    const k = i * 4;
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
  geo.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    name: 'campfireFlame', side: THREE.DoubleSide, transparent: true, depthWrite: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying vec2 vFlame;
      varying float vPhase;
      void main() {
        vFlame = uv;
        vPhase = aPhase;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vFlame;
      varying float vPhase;
      void main() {
        float t = uTime * 3.6 + vPhase;
        float h = vFlame.y / (0.73 + 0.15 * sin(t) + 0.07 * sin(t * 2.31 + 2.));
        if (h >= 1.) discard;
        float center = h * (0.42 * sin(h * 5.3 - t) + 0.24 * sin(h * 10. - 1.28 * t));
        float w = 0.88 * pow(1. - h, 1.12) * smoothstep(0., 0.19, h + .04);
        float edge = w - abs(vFlame.x * 2. - 1. - center);
        float a = smoothstep(0., 0.19, edge) * smoothstep(0., .10, h) * (1. - smoothstep(.58, 1., h));
        float hot = (1. - smoothstep(.09, .46, h)) * smoothstep(.08, .56, edge);
        vec3 col = mix(vec3(1.2,.115,.009), vec3(2.2,1.10,.25), hot);
        gl_FragColor = vec4(col, a * .75);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'campfire-flames';
  mesh.position.set(c.x, 0, c.z);
  mesh.userData.collide = false;
  mesh.onBeforeRender = () => { material.uniforms.uTime.value = performance.now() * 0.001; };
  ctx.scene.add(mesh);
  ctx.objects.push(mesh);
  ctx.disposables.push(geo);
  ctx.materialsCustom.push(material);
}

export function build(ctx) {
  buildWorld(ctx);
}

export function buildWorld(ctx) {
  const c = ctx.data.layout.hero.campfire;
  const detail = ctx.stage === true;
  const rng = makeRNG(96439);
  ground(ctx, c, rng, detail);
  wood(ctx, c, rng, detail);
  cookingRig(ctx, c, detail);
  addFlames(ctx, c);
  if (detail) {
    ctx.req.lights.push({ x: c.x, y: 0.38, z: c.z, color: 0xff984c, intensity: 0.61, distance: 2.7, kind: 'fire' });
    ctx.req.lanterns.push({ x: c.x, y: 0.19, z: c.z, kind: 'fire', size: 0.12 });
  }
  ctx.req.smoke.push({ x: c.x, y: 0.51, z: c.z, spread: 0.26, rate: 0.6, count: 15, rise: 1.55, color: 0x716e64, scale: 0.46 });
}
