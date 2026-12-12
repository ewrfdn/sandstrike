/**
 * SANDSTRIKE // procedural texture library.
 *
 * Assembly point only: one module per material lives in this folder, so a
 * material can be iterated on in isolation. Add a new material by dropping a
 * module here and registering it in the `stages` list below.
 *
 * Public API (unchanged):
 *   const lib = await createTextureLibrary(renderer, { quality, onProgress });
 *   lib.sand.map / lib.sand.normalMap / lib.sand.roughnessMap ...
 *   lib.cloth.awning / lib.cloth.tarp / lib.cloth.shade
 *   lib.banners.a / lib.banners.b / lib.banners.title / lib.banners.warn
 *   lib.palmTrunk  (palm tree trunk: leaf-base boots)
 *   lib.decalAtlas { texture, cells } / lib.posterAtlas { texture, cells }
 *   lib.dispose()
 */
import { clearNoiseCache } from './core.js';
import { makeSand } from './sand.js';
import { bakedMaterialFiles, loadMaterialSet } from './load-baked.js';
import { bakeBedrock } from './bedrock.js';
import { makePaving } from './paving.js';
import { makeWood } from './wood.js';
import { makeCrate } from './crate.js';
import { makeSandbag } from './sandbag.js';
import { makeCloth } from './cloth.js';
import { makeBanners } from './banners.js';
import { makePosterAtlas } from './posters.js';
import { makeDecalAtlas } from './decals.js';
import { makeRubber } from './rubber.js';
import { makeFireCoal } from './fire-coal.js';
import { makeTireRubber } from './tire-rubber.js';
import { makeFrond } from './palm.js';
import { makePalmTrunk } from './palm-trunk.js';
import { makeIslandFloraTextures } from './island-flora.js';
import { makeIslandStructureTextures } from './island-structure.js';

/**
 * Build the full procedural texture library.
 * @param {THREE.WebGLRenderer} renderer used only to query max anisotropy
 * @param {{ quality?: 'medium'|'high'|'ultra', onProgress?: (p:number,label:string)=>void }} [options]
 */
export async function createTextureLibrary(renderer, { quality = 'high', onProgress } = {}) {
  const maxAniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
  const aniso = Math.max(4, Math.min(maxAniso, quality === 'ultra' ? 16 : 8));

  const owned = [];
  const reg = (tex) => {
    if (tex) owned.push(tex);
    return tex;
  };
  const lib = { anisotropy: aniso, quality };
  lib.dispose = () => {
    for (const tex of owned) {
      try {
        tex.dispose();
      } catch (err) {
        /* ignore */
      }
    }
    owned.length = 0;
    clearNoiseCache();
  };

  const files = await bakedMaterialFiles();
  const load = async (id, rockBase) => { lib[id] = await loadMaterialSet(id, files, aniso, reg, rockBase); };
  const stages = [
    ['Sifting sand & wind ripples', () => { lib.sand = makeSand(aniso, reg); }],
    ['Loading adobe bricks', () => load('adobe')],
    ['Loading sandstone blocks', () => load('stone')],
    ['Laying stone paving', () => { lib.paving = makePaving(aniso, reg); }],
    ['Milling timber', () => { lib.wood = makeWood(aniso, reg); }],
    ['Stencilling crates', () => { lib.crate = makeCrate(aniso, reg); }],
    ['Loading painted steel', () => load('metal')],
    ['Loading weathered steel', () => load('rust')],
    ['Loading worn drum paint', () => load('fuelDrum')],
    ['Loading corrugated sheets', () => load('sheet')],
    ['Sewing sandbags', () => { lib.sandbag = makeSandbag(aniso, reg); }],
    ['Weaving cloth & awnings', () => { lib.cloth = makeCloth(aniso, reg); }],
    ['Painting site banners', () => { lib.banners = makeBanners(aniso, reg); }],
    ['Printing posters & notices', () => { lib.posterAtlas = makePosterAtlas(aniso, reg); }],
    ['Spraying decals & stencils', () => { lib.decalAtlas = makeDecalAtlas(aniso, reg); }],
    ['Casting rubber & palms', () => {
      lib.rubber = makeRubber(aniso, reg);
      lib.tireRubber = makeTireRubber(aniso, reg);
      lib.frond = makeFrond(aniso, reg);
    }],
    ['Preparing charcoal', () => { lib.fireCoal = makeFireCoal(aniso, reg); }],
    ['Peeling palm boots', () => { lib.palmTrunk = makePalmTrunk(aniso, reg); }],
    ['Loading coconut palms', () => Promise.all([load('coconutBark'), load('tropicalFrond'), load('coconutHusk')])],
    ['Growing jungle undergrowth', () => { makeIslandFloraTextures(aniso, reg, lib); }],
    ['Loading island structures', async () => {
      let base;
      const rockBase = () => base ??= bakeBedrock();
      await load('bedrock', rockBase);
      await load('mossStone', rockBase);
      makeIslandStructureTextures(aniso, reg, lib);
    }],
  ];

  for (let i = 0; i < stages.length; i++) {
    onProgress?.(i / stages.length, stages[i][0]);
    await stages[i][1]();
    // yield so the loading screen can repaint between heavy stages
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  onProgress?.(1, 'Materials ready');
  return lib;
}
