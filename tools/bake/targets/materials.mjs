import { materialBakes } from '../../../src/textures/material-bakes.js';
import { clearNoiseCache } from '../../../src/textures/core.js';

const generators = {
  metal: ['metal'], rust: ['rust', 'metal'], fuelDrum: ['fuel-drum', 'fuel-drum-layout'], sheet: ['sheet-metal', 'metal'],
  stone: ['stone'], adobe: ['adobe'], bedrock: ['bedrock'], mossStone: ['moss-stone', 'bedrock'],
  coconutBark: ['coconut-bark'], coconutHusk: ['coconut-husk'], tropicalFrond: ['tropical-frond'],
};

export const materialTargets = Object.entries(materialBakes).map(([id, { slots, make }]) => ({
  id,
  version: 1,
  outputs: slots.map((slot) => `${slot}.png`),
  sources: [
    'tools/bake/targets/materials.mjs', 'src/utils.js', 'src/textures/material-bakes.js',
    ...['core', ...generators[id]].map((name) => `src/textures/${name}.js`),
  ],
  async build() {
    const owned = [];
    try {
      const set = make(1, (texture) => { owned.push(texture); return texture; });
      return await Promise.all(slots.map(async (slot) => {
        const blob = await new Promise((done) => set[slot].image.toBlob(done, 'image/png'));
        return { name: `${slot}.png`, mime: 'image/png', bytes: new Uint8Array(await blob.arrayBuffer()) };
      }));
    } finally {
      for (const texture of owned) texture.dispose();
      clearNoiseCache();
    }
  },
}));
