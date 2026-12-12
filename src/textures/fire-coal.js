import { el, ctxOf, grayCanvas, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';
import { clamp, smoothstep } from '../utils.js';

const SIZE = 256;
const CELLS = 7;

/** Charcoal plates with glow concentrated in the fissures between cooler surfaces. */
export function makeFireCoal(aniso, reg) {
  const paint = ctxOf(el(SIZE, SIZE)), glow = ctxOf(el(SIZE, SIZE));
  const albedo = paint.createImageData(SIZE, SIZE), emission = glow.createImageData(SIZE, SIZE);
  const relief = new Float32Array(SIZE * SIZE);
  const wrap = (n) => (n + CELLS) % CELLS;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const px = x / SIZE * CELLS, py = y / SIZE * CELLS;
      const ix = Math.floor(px), iy = Math.floor(py);
      let first = Infinity, second = Infinity, hot = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const sx = wrap(ix + ox), sy = wrap(iy + oy);
          const dx = ix + ox + 0.18 + 0.64 * hash2(sx, sy, 8) - px;
          const dy = iy + oy + 0.18 + 0.64 * hash2(sx, sy, 31) - py;
          const d = dx * dx + dy * dy;
          if (d < first) {
            second = first;
            first = d;
            hot = 0.3 + 0.7 * hash2(sx, sy, 9);
          } else if (d < second) second = d;
        }
      }
      const grain = hash2(x, y, 813);
      const soot = tileFbm(x / SIZE, y / SIZE, 7, 167);
      const gap = Math.sqrt(second) - Math.sqrt(first) + (soot - 0.50) * 0.09;
      const crack = 1 - smoothstep(0.011, 0.10, gap);
      const intensity = clamp(crack * hot * (0.19 + 0.94 * soot), 0, 1);
      const ash = 23 + soot * 45 + grain * 11 - crack * 12;
      const i = (y * SIZE + x) * 4;
      albedo.data.set([ash + 6, ash + 2, ash - 3, 255], i);
      emission.data.set([255 * intensity, 138 * intensity ** 1.5, 29 * intensity ** 2, 255], i);
      relief[y * SIZE + x] = 0.50 + 0.23 * soot - 0.25 * crack;
    }
  }
  paint.putImageData(albedo, 0, 0);
  glow.putImageData(emission, 0, 0);
  return {
    map: reg(textureFromCanvas(paint.canvas, { aniso })),
    normalMap: reg(normalFromHeightCanvas(grayCanvas(SIZE, (x, y) => relief[y * SIZE + x]), 1.9, aniso, true)),
    emissiveMap: reg(textureFromCanvas(glow.canvas, { aniso })),
  };
}
