/**
 * Bare island rock. Bake the broad fracture faces, broken seams and mineral
 * grains once; the regular PBR material lights their relief in both viewers.
 */
import { smoothstep } from '../utils.js';
import { ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';

// Distance to a fracture between two neighbouring rock faces. Wrap the seed
// indices, but measure distances in the unwrapped cell so the edges tile.
function fractureDistance(u, v, seeds) {
  const cells = 5;
  const x = u * cells, y = v * cells;
  const col = Math.floor(x), row = Math.floor(y);
  let first = Infinity, second = Infinity;
  for (let j = row - 1; j <= row + 1; j++) {
    for (let i = col - 1; i <= col + 1; i++) {
      const seed = seeds[((i % cells + cells) % cells) + cells * ((j % cells + cells) % cells)];
      const dx = i + seed.x - x, dy = j + seed.y - y;
      const distance = dx * dx + dy * dy;
      if (distance < first) {
        second = first;
        first = distance;
      } else {
        second = Math.min(second, distance);
      }
    }
  }
  return Math.sqrt(second) - Math.sqrt(first);
}

export function bakeBedrock() {
  const size = 512;
  const color = ctxOf(el(size, size));
  const relief = ctxOf(el(size, size));
  const rough = ctxOf(el(size, size));
  const albedo = color.createImageData(size, size);
  const heights = relief.createImageData(size, size);
  const roughness = rough.createImageData(size, size);
  const seeds = Array.from({ length: 25 }, (_, i) => ({
    x: 0.15 + 0.7 * hash2(i, 0, 311), y: 0.15 + 0.7 * hash2(i, 1, 311),
  }));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      // All coordinate transforms repeat over the tile, including the domain warp.
      const warp = tileFbm(u, v, 4, 83) - 0.5;
      const a = u + 0.095 * warp;
      const b = v + 0.08 * (tileFbm(u, v, 3, 127) - 0.5);
      const face = tileFbm(a, b, 4, 17);
      const bedding = tileFbm(a + b, 3 * b - a, 4, 43);
      const fault = fractureDistance(a, b, seeds);
      const crack = (1 - smoothstep(0.002, 0.021, fault)) * smoothstep(0.40, 0.61, bedding);
      const grit = tileFbm(13 * a, 13 * b, 3, 67);
      const pore = smoothstep(0.67, 0.81, grit);
      const fleck = 1 - smoothstep(0.18, 0.34, grit);
      const grain = hash2(x, y, 193) - 0.5;

      const height = 36 + 75 * face + 63 * bedding + 43 * grit - 24 * crack - 24 * pore + 9 * grain;
      const tone = 48 + 54 * face + 46 * bedding + 31 * grit + 23 * fleck - 16 * crack - 18 * pore + 16 * grain;
      const warm = smoothstep(0.48, 0.75, bedding) * 10;
      const i = (y * size + x) * 4;
      albedo.data[i] = tone + warm;
      albedo.data[i + 1] = tone + 1;
      albedo.data[i + 2] = tone - 2 - warm * 0.65;
      albedo.data[i + 3] = 255;
      const matte = 183 + 40 * pore + 21 * crack + 26 * grit - 25 * fleck;
      for (let k = 0; k < 3; k++) {
        heights.data[i + k] = height;
        roughness.data[i + k] = matte;
      }
      heights.data[i + 3] = roughness.data[i + 3] = 255;
    }
  }
  color.putImageData(albedo, 0, 0);
  relief.putImageData(heights, 0, 0);
  rough.putImageData(roughness, 0, 0);
  return { color: color.canvas, relief: relief.canvas, rough: rough.canvas };
}

export function rockTextureSet({ color, relief, rough }, aniso, reg) {
  return {
    map: reg(textureFromCanvas(color, { aniso })),
    normalMap: reg(normalFromHeightCanvas(relief, 3.2, aniso)),
    roughnessMap: reg(textureFromCanvas(rough, { srgb: false, aniso })),
  };
}
