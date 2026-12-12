import { makeSteelSurface } from './metal.js';

export function makeRust(aniso, reg) {
  return makeSteelSurface(aniso, reg, 'rust');
}
