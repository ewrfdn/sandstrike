import { grayCanvas, hash2, normalFromHeightCanvas, tileFbm } from './core.js';

// Fine coir strands bend along the fruit. The mesh supplies the olive-to-ochre
// pigment, so the coconuts in one cluster can ripen at different rates.
export function makeCoconutHusk(aniso, reg) {
  const relief = grayCanvas(256, (x, y, u, v) => {
    const bend = (tileFbm(u, v, 2, 238) - 0.5) * 0.055;
    const strands = tileFbm((u + bend) * 17, v, 3, 931);
    const ridges = Math.max(0, strands - 0.43);
    return 0.43 + ridges * 0.33 + (hash2(x, y, 924) - 0.5) * 0.036;
  });
  return { normalMap: reg(normalFromHeightCanvas(relief, 2.2, aniso, true)) };
}
