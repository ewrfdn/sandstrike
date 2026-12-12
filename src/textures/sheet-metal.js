import { makeSteelSurface } from './metal.js';

export function makeSheetMetal(aniso, reg) {
  return makeSteelSurface(aniso, reg, 'sheet');
}
