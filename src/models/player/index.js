/**
 * Protagonist model registry (`src/models/player/`).
 */
import * as nanosuit from './nanosuit.js';

export { createNanosuitMaterials, createNanoMuscleMaps } from './materials.js';
export { buildNanosuitProtagonist } from './nanosuit.js';
export { createPlayerPreview } from './preview.js';

export const PLAYER_MODELS = [nanosuit.meta];
