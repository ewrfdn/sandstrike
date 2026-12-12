/** Seamless jute weave for the sandbag wall and tied sacks. */
import { ctxOf, el, grayCanvas, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';

const SIZE = 512;
const THREADS = 100;

export function makeSandbag(aniso, reg) {
  const albedo = el(SIZE, SIZE);
  const ctx = ctxOf(albedo);
  const image = ctx.createImageData(SIZE, SIZE);
  const relief = new Float32Array(SIZE * SIZE);
  const roughness = new Float32Array(SIZE * SIZE);

  for (let y = 0; y < SIZE; y++) {
    const v = y / SIZE;
    const weft = v * THREADS;
    const row = Math.floor(weft);
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const warp = u * THREADS;
      const column = Math.floor(warp);
      // The top thread alternates at each crossing. Individual strands differ
      // mildly in thickness and colour, as they do in loosely woven jute.
      const vertical = (row + column) % 2 === 0;
      const across = vertical ? warp - column : weft - row;
      const strand = vertical ? hash2(column, 0, 23) : hash2(0, row, 41);
      const roundness = Math.sin(Math.PI * across) ** (0.45 + strand * 0.36);
      const under = Math.sin(Math.PI * (vertical ? weft - row : warp - column));
      const wear = tileFbm(u, v, 5, 116);
      const fiber = hash2(x, y, 137) - 0.5;
      const tone = (wear - 0.5) * 65 + (strand - 0.5) * 10 + fiber * 11 + (roundness - 0.5) * 15 + under * 4;
      const i = y * SIZE + x;
      image.data[4 * i] = 138 + tone;
      image.data[4 * i + 1] = 128 + tone * 0.97;
      image.data[4 * i + 2] = 103 + tone * 0.92;
      image.data[4 * i + 3] = 255;
      relief[i] = 0.36 + roundness * 0.15 + under * 0.055 + fiber * 0.021 + wear * 0.16;
      roughness[i] = 0.94 + (1 - roundness) * 0.045;
    }
  }
  ctx.putImageData(image, 0, 0);

  const height = grayCanvas(SIZE, (x, y) => relief[y * SIZE + x]);
  const rough = grayCanvas(SIZE, (x, y) => roughness[y * SIZE + x]);
  return {
    map: reg(textureFromCanvas(albedo, { aniso })),
    normalMap: reg(normalFromHeightCanvas(height, 1.7, aniso)),
    roughnessMap: reg(textureFromCanvas(rough, { srgb: false, aniso })),
  };
}
