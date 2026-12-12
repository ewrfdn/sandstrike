import { ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';
import { clamp, lerp, makeRNG, smoothstep } from '../utils.js';
import { DRUM_ATLAS, DRUM_BUNGS, DRUM_LID_UV_RADIUS, DRUM_ROLLS } from './fuel-drum-layout.js';

const { size, sideTop, sideHeight, lidLeft, lidTop, lidSize } = DRUM_ATLAS;
const [lowerRoll, upperRoll] = DRUM_ROLLS;
const TAU = 2 * Math.PI;

/** Broken-edged paint chips and oblique scuffs, laid out on the unwrapped shell. */
function makeChipMask() {
  const canvas = el(size, sideHeight);
  const ctx = ctxOf(canvas);
  const rng = makeRNG(913877);
  ctx.fillStyle = '#fff';

  function flake(x, y, width, height, angle, opacity) {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const points = Array.from({ length: 11 }, (_, i) => {
      const theta = i * TAU / 11;
      const tooth = 0.50 + rng() * 0.55;
      const a = Math.cos(theta) * width * tooth;
      const b = Math.sin(theta) * height * tooth;
      return [a * ca - b * sa, a * sa + b * ca];
    });
    const reach = Math.max(width, height);
    ctx.globalAlpha = opacity;
    const wrappedX = ((x % size) + size) % size;
    const copies = [wrappedX];
    if (wrappedX < reach) copies.push(wrappedX + size);
    if (wrappedX > size - reach) copies.push(wrappedX - size);
    for (const origin of copies) {
      ctx.beginPath();
      ctx.moveTo(origin + points[0][0], y + points[0][1]);
      for (const [dx, dy] of points.slice(1)) ctx.lineTo(origin + dx, y + dy);
      ctx.closePath();
      ctx.fill();
    }
  }

  for (let i = 0; i < 38; i++) {
    const x = rng() * size;
    const y = rng() * sideHeight;
    const axis = (rng() - 0.5) * 2.4;
    for (let j = 0; j < 7; j++) {
      flake(x + (rng() - 0.5) * 54, y + (rng() - 0.5) * 51,
        1.8 + rng() * 8.5, 1.2 + rng() * 11.5, axis + rng() * 0.78, 0.57 + rng() * 0.40);
    }
  }
  // Larger breaks in the paint have ragged satellites and vertical runs.
  for (const [u, v, w, h] of [[0.019, 0.51, 11, 33], [0.085, 0.22, 10, 23], [0.92, 0.20, 12, 19],
    [0.934, 0.87, 12, 31], [0.103, 0.89, 14, 26], [0.32, 0.55, 12, 24], [0.52, 0.27, 10, 22],
    [0.69, 0.82, 15, 24], [0.79, 0.43, 12, 28]]) {
    const x = u * size;
    const y = v * sideHeight;
    flake(x, y, w, h, (rng() - 0.5) * 0.52, 0.97);
    for (let j = 0; j < 11; j++) {
      flake(x + (rng() - 0.5) * w * 5.7, y + (rng() - 0.5) * h * 2.5,
        1.4 + rng() * w * 0.59, 1.1 + rng() * h * 0.29, rng() * TAU, 0.53 + rng() * 0.44);
    }
  }
  // Long chips along dents and a mix of small horizontal slips from handling.
  for (let i = 0; i < 16; i++) {
    const x = rng() * size;
    const y = sideHeight * (0.12 + rng() * 0.75);
    flake(x, y, 2.4 + rng() * 6.0, 8 + rng() * 22, (rng() - 0.5) * 1.15, 0.96);
  }
  for (let i = 0; i < 124; i++) {
    flake(rng() * size, rng() * sideHeight, 1.2 + rng() * 18, 0.45 + rng() * 2.6,
      (rng() - 0.5) * 0.94, 0.38 + rng() * 0.61);
  }
  return ctx.getImageData(0, 0, size, sideHeight).data;
}

/** Produce a single registered albedo/normal/ORM atlas for the shell and inset ends. */
export function makeFuelDrum(aniso, reg) {
  const canvases = [el(size, size), el(size, size), el(size, size)];
  const contexts = canvases.map(ctxOf);
  const [albedo, relief, orm] = contexts.map(ctx => ctx.createImageData(size, size));
  const chips = makeChipMask();
  const dripDepth = new Float32Array(size);
  const dripDensity = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const u = (x + 0.5) / size;
    dripDepth[x] = 0.042 + 0.20 * tileFbm(u * 18, 0.34, 3, 552);
    dripDensity[x] = smoothstep(0.41, 0.72, tileFbm(u * 57, 0.19, 4, 713));
  }

  function put(i, red, green, blue, height, occlusion, roughness, metalness) {
    albedo.data[i] = red;
    albedo.data[i + 1] = green;
    albedo.data[i + 2] = blue;
    albedo.data[i + 3] = 255;
    relief.data[i] = relief.data[i + 1] = relief.data[i + 2] = height * 255;
    relief.data[i + 3] = 255;
    orm.data[i] = occlusion * 255;
    orm.data[i + 1] = roughness * 255;
    orm.data[i + 2] = metalness * 255;
    orm.data[i + 3] = 255;
  }

  for (let y = 0; y < size / 2; y++) {
    const row = clamp(y - sideTop, 0, sideHeight - 1);
    const t = 1 - (row + 0.5) / sideHeight;
    const rollDistance = Math.min(Math.abs(t - lowerRoll), Math.abs(t - upperRoll));
    const seamAbove = t > upperRoll ? 1 : t > lowerRoll ? upperRoll : lowerRoll;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const mottling = tileFbm(u * 6, t * 3, 3, 621);
      const pitting = tileFbm(u * 39, t * 17, 3, 613);
      const wash = tileFbm(u * 21, t * 2.8, 2, 262);
      const grain = hash2(x, row, 593);
      const drips = dripDensity[x] * (1 - smoothstep(0.004, dripDepth[x], seamAbove - t));
      const risingDirt = (1 - smoothstep(0.012, 0.125 + wash * 0.098, t)) * smoothstep(0.31, 0.72, wash + 0.20 * pitting);
      const stain = clamp(drips * 0.89 + risingDirt, 0, 1);
      const rim = 1 - smoothstep(0.011, 0.034 + 0.077 * wash * mottling, Math.min(t, 1 - t));
      const rib = 1 - smoothstep(0.008, 0.016 + 0.046 * mottling * wash, rollDistance);
      const flakes = chips[(row * size + x) * 4 + 3] / 255;
      const pockmarks = smoothstep(0.61, 0.81, pitting) * smoothstep(0.38, 0.69, wash + 0.35 * mottling) * 0.66;
      const losses = Math.max(flakes * 0.87, rim * 0.88, rib * 0.83, 0.64 * drips + pockmarks * 0.49, pockmarks);
      const rust = smoothstep(0.43, 0.73, losses + (pitting - 0.39) * 0.44);
      const rustEdge = smoothstep(0.29, 0.50, losses + (pitting - 0.44) * 0.38) - rust * 0.32;
      const warm = smoothstep(0.27, 0.72, mottling) * 0.43 + stain * 0.53;
      const paint = (mottling - 0.5) * 34 + (wash - 0.5) * 22 + (grain - 0.5) * 8 - 26 * rustEdge - 25 * stain;
      const ochre = smoothstep(0.31, 0.79, pitting * 0.73 + mottling * 0.19 + grain * 0.08);
      const oxide = ochre * (1 - Math.max(rim, rib) * 0.46);
      const i = (y * size + x) * 4;
      put(i,
        lerp(159 + 32 * warm + paint, 33 + 126 * oxide, rust),
        lerp(180 + 10 * warm + paint, 21 + 67 * oxide, rust),
        lerp(192 - 15 * warm + paint, 14 + 29 * oxide, rust),
        0.52 + (pitting - 0.50) * (0.031 + 0.073 * rust) + (grain - 0.5) * (0.009 + 0.023 * rust) - rust * 0.067,
        0.97 - rust * 0.16 - Math.max(rim, rib) * 0.13,
        0.63 + rust * 0.31 + stain * 0.04,
        0.13 - rust * 0.085);
    }
  }

  // The lid occupies one square. Extend its outer pixels through the unused area so
  // the coarse mips under the top chime sample the same brown surface.
  for (let y = size / 2; y < size; y++) {
    const v = clamp((y + 0.5 - lidTop) / lidSize, 0, 1);
    const dz = (v - 0.5) * 2;
    for (let x = 0; x < size; x++) {
      const u = clamp((x + 0.5 - lidLeft) / lidSize, 0, 1);
      const dx = (u - 0.5) * 2;
      const r = Math.hypot(dx, dz);
      const bloom = tileFbm(u * 2.6, v * 2.8, 4, 209);
      const scale = tileFbm(u * 17, v * 17, 3, 673);
      const grain = hash2(Math.floor(u * lidSize), Math.floor(v * lidSize), 451);
      const rim = smoothstep(0.77, 0.96, r + 0.19 * (bloom - 0.5));
      const oldPaint = smoothstep(0.59, 0.79, bloom + scale * 0.14) * (1 - rim) * 0.32;
      let bungStain = 0;
      for (const { x: bx, z: bz, radius } of DRUM_BUNGS) {
        const distance = Math.hypot(dx * DRUM_LID_UV_RADIUS - bx, dz * DRUM_LID_UV_RADIUS - bz);
        bungStain = Math.max(bungStain, (1 - smoothstep(radius * 0.48, radius * 1.33, distance)) * 0.81);
      }
      const dark = clamp(0.82 * rim + bungStain * 0.89 + smoothstep(0.52, 0.75, scale) * 0.43, 0, 1);
      const shade = (bloom - 0.5) * 110 + (scale - 0.5) * 34 + (grain - 0.5) * 22;
      const i = (y * size + x) * 4;
      put(i,
        lerp(146 + shade + 22 * oldPaint, 37 + shade * 0.68, dark),
        lerp(88 + shade + 40 * oldPaint, 23 + shade * 0.49, dark),
        lerp(47 + shade * 0.72 + 72 * oldPaint, 13 + shade * 0.34, dark),
        0.51 + (scale - 0.5) * 0.132 + (grain - 0.5) * 0.031 - dark * 0.083,
        0.93 - dark * 0.20, 0.87 + dark * 0.10, 0.08);
    }
  }
  for (const [i, data] of [albedo, relief, orm].entries()) contexts[i].putImageData(data, 0, 0);
  const [map, heightMap, packed] = canvases;
  return {
    map: reg(textureFromCanvas(map, { aniso })),
    normalMap: reg(normalFromHeightCanvas(heightMap, 2.45, aniso, true)),
    ormMap: reg(textureFromCanvas(packed, { srgb: false, aniso })),
  };
}
