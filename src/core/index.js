/**
 * Engine core.
 *
 * Everything in here is engine infrastructure that a scene or a model
 * should never have to know about:
 *
 *   - temporal antialiasing (`render/temporal-aa.js`): frame state (previous
 *     camera matrices, sub-pixel jitter, cut detection), transform history,
 *     motion-vector pass and temporal resolve;
 *   - ambient occlusion (`render/ao.js`): the depth-driven SSAO pair plus a
 *     facade that owns its budget, sizing and enable flag;
 *   - sky (`render/sky.js`): the procedural dome shader, the sun direction
 *     helper and the PMREM environment bake;
 *   - lighting and shadows (`render/lighting.js`): the sun/hemisphere/ambient/
 *     bounce rig, `ShadowSystem` (map size, bias, ortho bounds, alpha-tested
 *     depth twins) and the fog/background derived from the same settings;
 *   - screen-space effects: reflections (`render/ssr.js`), one-bounce diffuse
 *     GI (`render/ssgi.js`), both depth-reconstructed and denoised by TAA;
 *   - cascaded shadow maps (`render/csm.js`): per-cascade splits, material
 *     registration that chains into the existing hooks, opt-in.
 *
 * The game imports from here; the modules here import three and each other and
 * nothing from `src/world`, `src/ui` or gameplay code.
 */

export { FrameLimiter, FRAME_RATE_LIMIT_OPTIONS, normalizeFrameRateLimit } from './frame-limiter.js';
export { TemporalAA } from './render/temporal-aa.js';
export { FrameState, JITTER_PATTERN } from './render/frame-state.js';
export { TransformHistory } from './render/transform-history.js';
export { VelocityPass } from './render/velocity-pass.js';
export { TemporalResolvePass, HistoryCopyPass } from './render/taa-resolve.js';
export {
  VELOCITY_FRAGMENT,
  VELOCITY_MARKER,
  createVelocityVariant,
  injectVelocityVertex,
} from './render/velocity-material.js';

export {
  AmbientOcclusion,
  AOCompositePass,
  AO_MAX_SAMPLES,
  SSAOPass,
  createAOKernel,
} from './render/ao.js';

export {
  buildEnvironment,
  buildSky,
  createSkyMaterial,
  getSkyGradient,
  getSunDirection,
  SKY_FRAG,
  SKY_GRADIENT_GLSL,
  SKY_GRADIENT_UNIFORMS,
  SKY_VERT,
} from './render/sky.js';

export { createLighting, resolveLightSettings, ShadowSystem } from './render/lighting.js';

export { SSRPass } from './render/ssr.js';
export { SSGIPass } from './render/ssgi.js';
export { CascadedShadows } from './render/csm.js';
