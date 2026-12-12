import { clamp, smoothstep } from '../utils.js';
import { TAU, ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';

// The trunk mesh assigns one row to each shed leaf. Variation in the spacing of
// the actual leaf scars therefore stretches the same pigment and relief together.
export const COCONUT_SCARS_PER_TILE = 8;

export function makeCoconutBark(aniso, reg) {
  const width = 512;
  const height = 768;
  const colorCtx = ctxOf(el(width, height));
  const heightCtx = ctxOf(el(width, height));
  const roughCtx = ctxOf(el(width, height));
  const color = colorCtx.createImageData(width, height);
  const relief = heightCtx.createImageData(width, height);
  const rough = roughCtx.createImageData(width, height);

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    // Canvas rows run from crown to ground, while V follows the rising trunk.
    const rows = (1 - v) * COCONUT_SCARS_PER_TILE - 0.25;
    const row = Math.round(rows);
    const band = (row + COCONUT_SCARS_PER_TILE) % COCONUT_SCARS_PER_TILE;
    const angle = hash2(band, 0, 617) * TAU;
    const age = hash2(band, 1, 617);
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const sunlight = tileFbm(u, v, 4, 801);
      const mottling = tileFbm(u * 3, v * 5, 3, 84);
      const shreds = tileFbm(u * 10, v * 4, 3, 39);
      const pith = tileFbm(u * 5, v * 19, 2, 97);
      const fibre = tileFbm(u * 24 + (mottling - 0.5) * 0.18, v * 3, 2, 712);
      const grains = hash2(x, y, 281) - 0.5;

      // The old attachment pulls apart into low, discontinuous lips. A few
      // short axial fibres split in the dry tissue between neighbouring scars.
      const wave = 0.063 * Math.sin(TAU * u + angle) + 0.036 * Math.sin(3 * TAU * u - angle);
      const d = rows - row - wave - 0.09 * (shreds - 0.5);
      const undercut = 1 - smoothstep(0.012, 0.092, Math.abs(d));
      const sheath = 1 - smoothstep(0.043, 0.22, Math.abs(d + 0.13));
      const split = (1 - smoothstep(0.009, 0.070, Math.abs(fibre - 0.47)))
        * smoothstep(0.42, 0.63, shreds);
      const sector = 0.5 + 0.5 * Math.cos(TAU * u + angle);
      const broken = smoothstep(0.34, 0.69, sector * 0.40 + shreds * 0.45 + age * 0.15);
      const groove = undercut * (0.12 + broken * 0.82);
      const pressed = (1 - smoothstep(0.06, 0.34, Math.abs(d + 0.12))) * broken;
      const dryLip = sheath * (0.32 + pith * 0.68);
      const stain = smoothstep(0.39, 0.62, sunlight * 0.62 + mottling * 0.38);
      const sclereids = smoothstep(0.53, 0.69, pith * 0.45 + shreds * 0.55);
      const tone = (mottling - 0.5) * 35 + (pith - 0.5) * 26 + (fibre - 0.5) * 13
        + grains * 20 - split * 38 - groove * 55 - pressed * 28 - sclereids * 27;
      const i = (y * width + x) * 4;
      color.data[i] = 174 + tone - stain * 67 + dryLip * 13;
      color.data[i + 1] = 166 + tone - stain * 71 + dryLip * 4 - pressed * 6;
      color.data[i + 2] = 156 + tone - stain * 73 - dryLip * 4 - pressed * 10;
      const h = (0.51 - groove * 0.22 - pressed * 0.063 + dryLip * 0.14 + (fibre - 0.5) * 0.11
        + (pith - 0.5) * 0.14 - split * 0.16 - sclereids * 0.06 + grains * 0.033) * 255;
      relief.data[i] = relief.data[i + 1] = relief.data[i + 2] = h;
      const r = clamp(0.83 + dryLip * 0.07 + groove * 0.05 + (mottling - 0.5) * 0.09 + grains * 0.04, 0, 1);
      rough.data[i] = rough.data[i + 1] = rough.data[i + 2] = r * 255;
      color.data[i + 3] = relief.data[i + 3] = rough.data[i + 3] = 255;
    }
  }
  colorCtx.putImageData(color, 0, 0);
  heightCtx.putImageData(relief, 0, 0);
  roughCtx.putImageData(rough, 0, 0);
  return {
    map: reg(textureFromCanvas(colorCtx.canvas, { aniso })),
    normalMap: reg(normalFromHeightCanvas(heightCtx.canvas, 2.1, aniso, true)),
    roughnessMap: reg(textureFromCanvas(roughCtx.canvas, { srgb: false, aniso })),
  };
}
