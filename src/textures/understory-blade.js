import { grayCanvas, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';

/** Fine veins sampled along the UV axis of the modeled leaf blades. */
export function makeUnderstoryBlade(aniso, reg) {
  const vein = (u, v) => {
    const center = Math.abs(v - 0.5);
    const rib = Math.exp(-center * (65 + 110 * u)) * (1 - 0.65 * u);
    const fibers = tileFbm(u * 2, v * 23, 3, 413);
    return 0.60 * rib + 0.40 * fibers;
  };
  const map = grayCanvas(128, (_x, _y, u, v) => 0.91 + 0.088 * vein(u, v));
  const relief = grayCanvas(128, (_x, _y, u, v) => 0.49 + 0.085 * vein(u, v));
  return {
    map: reg(textureFromCanvas(map, { aniso })),
    normalMap: reg(normalFromHeightCanvas(relief, 1.7, aniso, true)),
  };
}
