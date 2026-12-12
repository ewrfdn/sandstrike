import { makeAdobe } from './adobe.js';
import { makeCoconutBark } from './coconut-bark.js';
import { makeCoconutHusk } from './coconut-husk.js';
import { bakeBedrock, rockTextureSet } from './bedrock.js';
import { makeFuelDrum } from './fuel-drum.js';
import { makeMetal } from './metal.js';
import { makeMossStone } from './moss-stone.js';
import { makeRust } from './rust.js';
import { makeSheetMetal } from './sheet-metal.js';
import { makeStone } from './stone.js';
import { makeTropicalFrond } from './tropical-frond.js';

// Logical PNG names are shared by the offline writer, HTTP loader and HTML inliner.
const packed = ['map', 'normalMap', 'ormMap'];
const matte = ['map', 'normalMap', 'roughnessMap'];
export const materialBakes = {
  metal: { slots: packed, make: makeMetal },
  rust: { slots: packed, make: makeRust },
  fuelDrum: { slots: packed, make: makeFuelDrum },
  sheet: { slots: packed, make: makeSheetMetal },
  stone: { slots: packed, make: makeStone },
  adobe: { slots: packed, make: makeAdobe },
  coconutBark: { slots: matte, make: makeCoconutBark },
  coconutHusk: { slots: ['normalMap'], make: makeCoconutHusk },
  tropicalFrond: { slots: matte, make: makeTropicalFrond },
  bedrock: { slots: matte, make: (aniso, reg, base = bakeBedrock) => rockTextureSet(base(), aniso, reg) },
  mossStone: { slots: matte, make: (aniso, reg, base = bakeBedrock) => makeMossStone(aniso, reg, base()) },
};
