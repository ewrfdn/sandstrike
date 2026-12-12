import { ctxOf, el, grayCanvas, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';
import { clamp } from '../utils.js';

const SIZE = 256;

function surfaceSet(aniso, reg, sample, relief) {
  const canvas = el(SIZE, SIZE);
  const ctx = ctxOf(canvas);
  const image = ctx.createImageData(SIZE, SIZE);
  const height = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [r, g, b, h] = sample(x / SIZE, y / SIZE, x, y);
      const i = y * SIZE + x;
      image.data.set([r, g, b, 255], i * 4);
      height[i] = h;
    }
  }
  ctx.putImageData(image, 0, 0);
  return {
    map: reg(textureFromCanvas(canvas, { aniso })),
    normalMap: reg(normalFromHeightCanvas(grayCanvas(SIZE, (x, y) => height[y * SIZE + x]), relief, aniso, true)),
  };
}

export function makeFallenWood(aniso, reg) {
  const end = surfaceSet(aniso, reg, (u, v, x, y) => {
    const dx = u - 0.49;
    const dy = (v - 0.53) * 1.14;
    const a = Math.atan2(dy, dx);
    const noise = tileFbm(u * 2.4, v * 2.4, 3, 528);
    const r = Math.hypot(dx, dy) + 0.011 * Math.sin(a * 5) + (noise - 0.5) * 0.036;
    const rings = r * 22 + 0.25 * Math.sin(r * 34);
    const wall = Math.pow(0.5 + 0.5 * Math.cos(rings * Math.PI * 2), 6);
    const fibre = hash2(x, y, 298) - 0.5;
    const fissures = Math.pow(Math.max(0, Math.cos(a * 7 + 0.13 * Math.sin(r * 42))), 58);
    const crack = fissures * clamp((r - 0.16) * 4, 0, 1) * (0.33 + 0.67 * noise);
    const sapwood = clamp((r - 0.27) * 5, 0, 0.72);
    const value = 17 * noise + 24 * sapwood - 27 * wall - 80 * crack + 13 * fibre;
    return [131 + value, 105 + value, 80 + value, 0.57 - 0.14 * wall - 0.35 * crack + 0.055 * fibre];
  }, 2.2);
  const moss = surfaceSet(aniso, reg, (u, v, x, y) => {
    const mat = tileFbm(u * 2, v * 2, 4, 173);
    const shoots = tileFbm(u * 23, v * 23, 3, 943);
    const grain = hash2(x, y, 462);
    const value = 0.51 * mat + 0.35 * shoots + 0.14 * grain;
    return [33 + value * 85, 45 + value * 108, 23 + value * 55, 0.29 + value * 0.58];
  }, 2.8);
  return { end, moss };
}
