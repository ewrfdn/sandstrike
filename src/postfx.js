import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { TemporalAA } from './core/render/temporal-aa.js';
import { AOCompositePass, SSAOPass } from './core/render/ao.js';
import { LinearDepthPass, HalfColorPass } from './core/render/ss-prep.js';
import { SSRPass } from './core/render/ssr.js';
import { SSGIPass } from './core/render/ssgi.js';
import { clamp, damp } from './utils.js';
import { defaultEffectsForQuality, normalizeAntialiasing } from './config/video.js';

/**
 * Per-tier post-processing budget. `samples` is the MSAA sample count of the
 * HDR target, `bloom` the UnrealBloom strength, `grain` the film-grain amount,
 * `rays` the volumetric sun-shaft strength, `ao` the SSAO budget, and `ssr` /
 * `ssgi` the screen-space budgets.
 *
 * These are *budgets*, not on/off switches: every tier carries a complete set
 * and the player's individual effect toggles decide what actually runs. A tier
 * without SSR/SSGI historically simply booted with those switches off (see
 * `QUALITY_EFFECT_DEFAULTS` in `src/config/video.js`); turning one on at a low
 * tier now runs a cheap version instead of doing nothing.
 */
const QUALITY_PRESETS = {
  lowest: {
    samples: 0, bloom: 0.12, grain: 0.02, rays: 0.30,
    ao: { samples: 4, resolution: 0.5, strength: 0.65, radius: 0.9, bias: 0.035 },
    ssr: { strength: 0.22, maxDistance: 12, thickness: 0.7, steps: 8, edgeFade: 0.18 },
    ssgi: { intensity: 0.22, radius: 4, steps: 3, rays: 2 },
  },
  low: {
    samples: 2, bloom: 0.18, grain: 0.02, rays: 0.36,
    ao: { samples: 6, resolution: 0.5, strength: 0.65, radius: 1.0, bias: 0.03 },
    ssr: { strength: 0.26, maxDistance: 14, thickness: 0.75, steps: 10, edgeFade: 0.16 },
    ssgi: { intensity: 0.26, radius: 4.5, steps: 4, rays: 2 },
  },
  medium: {
    samples: 2, bloom: 0.16, grain: 0.02, rays: 0.42,
    ao: { samples: 8, resolution: 0.5, strength: 0.75, radius: 1.1, bias: 0.025 },
    ssr: { strength: 0.30, maxDistance: 16, thickness: 0.8, steps: 12, edgeFade: 0.14 },
    ssgi: { intensity: 0.30, radius: 5, steps: 4, rays: 2 },
  },
  high: {
    samples: 4, bloom: 0.19, grain: 0.018, rays: 0.55,
    ao: { samples: 12, resolution: 0.5, strength: 0.8, radius: 1.2, bias: 0.02 },
    ssr: { strength: 0.42, maxDistance: 22, thickness: 0.9, steps: 20, edgeFade: 0.12 },
    ssgi: { intensity: 0.4, radius: 6.5, steps: 6, rays: 3 },
  },
  ultra: {
    samples: 4, bloom: 0.21, grain: 0.018, rays: 0.65,
    ao: { samples: 16, resolution: 0.5, strength: 0.85, radius: 1.3, bias: 0.02 },
    ssr: { strength: 0.55, maxDistance: 28, thickness: 1.0, steps: 28, edgeFade: 0.12 },
    ssgi: { intensity: 0.55, radius: 7.5, steps: 8, rays: 4 },
  },
};
const normalizeQuality = (value) => (QUALITY_PRESETS[value] ? value : 'high');

/**
 * Per-map colour grade in linear HDR space. The maps share one render pipeline,
 * but a desert outpost and a tropical atoll should not share one white balance:
 *
 *   outpost — sun-bleached sand / yellow highlights, warm shadows.
 *   island  — a restrained blue cast: natural green foliage, warm sand, only a
 *             hint of cool light in the shadows (the old global teal grade read
 *             as a heavy cyan wash over the whole atoll).
 *
 * Values are channel multipliers, not additive colours, so they survive ACES
 * without clipping individual highlights.
 */
const GRADE_PROFILES = Object.freeze({
  // Golden-hour desert: warm peach highlights against cool sky-fill shadows (the
  // old olive/sepia split crushed blue out of the shadows and read as muddy).
  outpost: Object.freeze({
    shadowTint: [0.97, 0.99, 1.03],
    highlightTint: [1.05, 1.00, 0.93],
    greenTint: [0.98, 1.01, 0.86],
    shadowLift: [0.0010, 0.0018, 0.0040],
    toeLift: [0.0010, 0.0018, 0.0040],
    saturation: 1.06,
    contrast: 1.10,
  }),
  island: Object.freeze({
    shadowTint: [0.98, 0.99, 1.00],
    highlightTint: [1.03, 1.00, 0.97],
    greenTint: [0.95, 1.03, 0.92],
    shadowLift: [-0.0005, 0.0005, 0.0015],
    toeLift: [0.0005, 0.0015, 0.0025],
    saturation: 0.97,
    contrast: 1.10,
  }),
});

/** Map style -> grade profile. Unknown styles use the warm desert look. */
function gradeProfileForStyle(style) {
  return style === 'island' ? 'island' : 'outpost';
}

/**
 * NaN/Inf guard inserted before the bloom chain. The UnrealBloom mip chain is
 * built with 13-tap gaussian blurs, so a single NaN/Inf HDR texel (a pow() or
 * division blowing up in a single sky/water fragment) smears into large blocky
 * black regions across the frame. Sanitising here keeps one bad fragment from
 * taking out a quarter of the screen.
 */
const SanitizeShader = {
  name: 'SanitizeShader',
  uniforms: { tDiffuse: { value: null }, uClamp: { value: 64 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform float uClamp;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      if (any(isnan(c)) || any(isinf(c)) || any(lessThan(c, vec3(0.0)))) c = vec3(0.0);
      c = min(c, vec3(uClamp));
      gl_FragColor = vec4(c, 1.0);
    }
  `,
};

/**
 * Volumetric sun shafts ("god rays"): a radial blur of the bright HDR scene
 * toward the projected sun position. Canopy gaps, water glitter and the sky
 * around the sun feed it; darker geometry occludes the shaft, so it reads as
 * light streaming through the jungle without a depth pre-pass.
 *
 * Runs at half resolution in two cheap passes (extract ->additive composite), so
 * the pass costs ~0.4-0.6 ms instead of the ~1.5 ms a full-res 16-tap loop costs
 * on the target iGPU. Disabled on the low tiers.
 */
const GodRaysShader = {
  name: 'GodRaysShader',
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uHasDepth: { value: 0 },
    uLinearDepth: { value: 0 },
    uSun: { value: new THREE.Vector2(0.5, 0.55) },
    uAspect: { value: 16 / 9 },
    uIntensity: { value: 0.6 },
    uSunVisible: { value: 0 },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform float uHasDepth;
    uniform float uLinearDepth;
    uniform vec2 uSun;
    uniform float uAspect;
    uniform float uIntensity;
    uniform float uSunVisible;
    uniform float uTime;

    vec3 sampleScene(vec2 uv) {
      return texture2D(tDiffuse, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
    }

    float sampleIsSky(vec2 uv) {
      if (uHasDepth < 0.5) return 1.0;
      float d = texture2D(tDepth, clamp(uv, vec2(0.0), vec2(1.0))).x;
      // LinearDepthPass stores +1.0 for sky and negative view-Z for solid geometry;
      // raw DepthTexture stores ~1.0 for sky. Rejecting non-sky geometry prevents
      // indoor lamps, metal ceiling glares and muzzle flashes from casting fake shafts.
      return uLinearDepth > 0.5 ? step(0.0, d) : step(0.9999, d);
    }

    void main() {
      if (uSunVisible < 0.001) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

      const int STEPS = 16;
      vec2 delta = (uSun - vUv) / float(STEPS);
      vec2 uv = vUv;
      float decay = 1.0;
      vec3 accum = vec3(0.0);
      float weight = 0.0;
      for (int i = 0; i < STEPS; i++) {
        uv += delta;
        float sky = sampleIsSky(uv);
        if (sky > 0.5) {
          vec3 s = sampleScene(uv);
          float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
          // Only genuinely bright sky pixels (sun disc and bright horizon sky)
          // seed a volumetric shaft; clamp outliers to avoid bright banding.
          float seed = smoothstep(2.2, 5.2, luma);
          vec3 clamped = s * min(1.0, 6.0 / max(luma, 1e-4));
          // soften the sun's own halo so the rays do not form a hard star
          float nearSun = smoothstep(1.25, 0.0, length((uv - uSun) * vec2(uAspect, 1.0)));
          accum += clamped * seed * (1.0 - nearSun * 0.9) * decay;
        }
        weight += decay;
        decay *= 0.915;
      }
      vec3 rays = accum / max(weight, 1e-4);
      // radial falloff: shafts fade away from the sun-side of the screen
      float radial = smoothstep(1.1, 0.15, length((vUv - uSun) * vec2(uAspect, 1.0)));
      gl_FragColor = vec4(rays * uIntensity * uSunVisible * (0.35 + 0.65 * radial), 1.0);
    }
  `,
};

/**
 * Downsampled god rays: extracts sky-occluded radial sun shafts into a 0.45x
 * HDR target (capped at 768px). The grade pass adds it back, and frames where
 * the sun is behind the camera skip the pass completely in JS (zero GPU cost).
 */
class GodRaysPass extends Pass {
  constructor({ strength, aspect, renderer }) {
    super();
    this.needsSwap = false;
    this.renderer = renderer;
    this.resolutionScale = 0.45;
    this.linearDepthTexture = null;
    this.depthTexture = null;
    this.halfColorTexture = null;
    this.raysMaterial = new THREE.ShaderMaterial({
      ...GodRaysShader,
      uniforms: THREE.UniformsUtils.clone(GodRaysShader.uniforms),
    });
    this.raysMaterial.uniforms.uIntensity.value = strength;
    this.raysMaterial.uniforms.uAspect.value = aspect;
    this.raysQuad = new FullScreenQuad(this.raysMaterial);
    this.rt = new THREE.WebGLRenderTarget(16, 16, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.rt.texture.name = 'Sandstrike.godrays';
    this.rt.texture.minFilter = THREE.LinearFilter;
    this.rt.texture.magFilter = THREE.LinearFilter;
  }

  get uniforms() {
    return this.raysMaterial.uniforms;
  }

  setSize(width, height) {
    const rawW = Math.max(2, Math.floor(width * this.resolutionScale));
    const rawH = Math.max(2, Math.floor(height * this.resolutionScale));
    const cap = Math.min(1, 768 / Math.max(1, rawW, rawH));
    const w = Math.max(2, Math.floor(rawW * cap));
    const h = Math.max(2, Math.floor(rawH * cap));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    this.raysMaterial.uniforms.uAspect.value = Math.max(1e-3, width / Math.max(1, height));
  }

  render(renderer, writeBuffer, readBuffer) {
    // Skip entirely when the sun is out of frame / behind the camera.
    if (this.raysMaterial.uniforms.uSunVisible.value < 0.001) return;
    const previousTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const u = this.raysMaterial.uniforms;
    u.tDiffuse.value = this.halfColorTexture || readBuffer.texture;
    const useLinear = !!this.linearDepthTexture;
    const depth = useLinear ? this.linearDepthTexture : (this.depthTexture || readBuffer.depthTexture || null);
    u.tDepth.value = depth;
    u.uHasDepth.value = depth ? 1 : 0;
    u.uLinearDepth.value = useLinear ? 1 : 0;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.rt);
    this.raysQuad.render(renderer);
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(previousTarget);
  }

  dispose() {
    this.raysQuad.dispose();
    this.raysMaterial.dispose();
    this.rt.dispose();
  }
}

/**
 * Cinematic post stack: HDR MSAA render -> SSAO -> bloom -> sun shafts -> filmic
 * grade/lens -> output. The grade pass runs in linear HDR space (before
 * OutputPass tone maps + encodes).
 */
const SandGradeShader = {
  name: 'SandGradeShader',
  uniforms: {
    tDiffuse: { value: null },
    tRays: { value: null },
    uRaysEnabled: { value: 0 },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uDamage: { value: 0 },
    uNukeFlash: { value: 0 },
    uLowHealth: { value: 0 },
    uVignette: { value: 1.0 },
    uGrain: { value: 0.02 },
    uAberration: { value: 0.7 },
    uSaturation: { value: 0.98 },
    uContrast: { value: 1.12 },
    uShadowTint: { value: new THREE.Vector3(...GRADE_PROFILES.outpost.shadowTint) },
    uHighlightTint: { value: new THREE.Vector3(...GRADE_PROFILES.outpost.highlightTint) },
    uGreenTint: { value: new THREE.Vector3(...GRADE_PROFILES.outpost.greenTint) },
    uShadowLift: { value: new THREE.Vector3(...GRADE_PROFILES.outpost.shadowLift) },
    uToeLift: { value: new THREE.Vector3(...GRADE_PROFILES.outpost.toeLift) },
    uExposureHint: { value: 1.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform sampler2D tRays;
    uniform float uRaysEnabled;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uDamage;
    uniform float uNukeFlash;
    uniform float uLowHealth;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uAberration;
    uniform float uSaturation;
    uniform float uContrast;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform vec3 uGreenTint;
    uniform vec3 uShadowLift;
    uniform vec3 uToeLift;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 sampleRGB(vec2 uv, float amount) {
      // radial chromatic aberration, strongest toward the edge
      vec2 dir = uv - 0.5;
      float r = length(dir);
      float ab = amount * (0.00055 + r * 0.0012);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + dir * ab).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - dir * ab).b;
      return col;
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = uv - 0.5;
      float radial = length(centered);

      // barely-there barrel warp keeps edges cinematic without distorting gameplay
      vec2 warped = uv + centered * dot(centered, centered) * 0.012;
      vec3 color = sampleRGB(warped, uAberration);
      // half-res volumetric sun shafts are added here (the only full-res read);
      // when the tier has no rays pass enabled this is skipped entirely
      if (uRaysEnabled > 0.5) color += texture2D(tRays, uv).rgb;

      // Safety net: one NaN/Inf texel anywhere upstream would be smeared by the
      // bloom mip chain into a large black band. Kill it here so a single bad
      // fragment can never take out a region of the screen.
      if (any(notEqual(color, color))) color = vec3(0.0);
      color = clamp(color, 0.0, 64.0);

      // filmic grade in linear space (see GRADE_PROFILES): each map owns its
      // shadow/highlight white balance instead of forcing one sci-fi teal look.
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      float highMask = smoothstep(0.08, 1.25, luma);
      color *= mix(uShadowTint, uHighlightTint, highMask);
      color = mix(vec3(luma), color, uSaturation);
      // Green-dominant pixels lean toward the map's foliage tint. The island
      // keeps natural jungle green; the outpost pushes it toward dry olive.
      float greenness = smoothstep(0.0, 0.16, color.g - max(color.r, color.b));
      vec3 mapGreen = luma * uGreenTint;
      color = mix(color, mapGreen, greenness * 0.45);
      // subtle map-specific ambient lift: warm dust vs. a hint of sea air
      color += uShadowLift * (1.0 - highMask);
      // sci-fi readability lift: keep midtones luminous, not muddy
      color *= 1.02;
      color = (color - 0.13) * uContrast + 0.13;
      color = max(color, vec3(0.0));
      // toe lift follows the same map white balance, never a fixed teal
      color += uToeLift * (1.0 - smoothstep(0.0, 0.22, luma));

      // gentle highlight shoulder in linear space (ACES will finish the job)
      color = color / (1.0 + max(vec3(0.0), color - 1.6) * 0.12);
      color += vec3(0.0018, 0.0016, 0.0021);

      // organic lens contamination (procedural, no texture)
      vec2 q = uv * vec2(1.0, 0.7);
      float lensDirt = smoothstep(0.55, 1.0, hash12(floor(q * 420.0))) * 0.04;
      float smudge = smoothstep(0.25, 0.0, length(uv - vec2(0.72, 0.28))) * 0.025;
      lensDirt += smudge * luma;
      color += color * lensDirt * smoothstep(0.0, 0.5, luma);

      // vignette
      float vig = smoothstep(0.92, 0.22, radial * (0.95 + 0.12 * uLowHealth));
      color *= mix(1.0, vig, 0.55 * uVignette);

      // scanline / display texture, extremely subtle
      float scan = sin(uv.y * uResolution.y * 1.15) * 0.0035;
      color += scan;

      // film grain, several hashes for a softer grain structure
      float grain = hash12(uv * uResolution * 0.7 + fract(uTime) * 931.0) - 0.5;
      grain += hash12(uv * uResolution * 1.7 - fract(uTime) * 537.0) - 0.5;
      color += grain * uGrain * (0.25 + 0.75 * (1.0 - luma * 0.6));

      // damage feedback: warm desaturated edges + red bloom bleed
      float edge = smoothstep(0.18, 0.72, radial);
      color = mix(color, vec3(luma * 1.08, luma * 0.44, luma * 0.36), edge * uDamage * 0.72);
      color += vec3(0.12, 0.010, 0.004) * uDamage * edge;
      // low-health: crush saturation at edges, pulse
      float pulse = 0.55 + 0.45 * sin(uTime * 5.2);
      color = mix(color, vec3(luma * 1.05, luma * 0.38, luma * 0.32), edge * uLowHealth * (0.25 + 0.25 * pulse));

      // nuclear thermal flash: brief crisp incandescent surge that clears fast
      // so the expanding Mach shockwave and mushroom cloud stay crystal-clear
      if (uNukeFlash > 0.001) {
        float nf = clamp(uNukeFlash, 0.0, 1.0);
        float surge = nf * nf;
        vec3 flashCol = mix(vec3(1.12, 0.66, 0.24), vec3(1.32, 1.24, 1.08), smoothstep(0.25, 0.85, nf));
        color = mix(color, flashCol, clamp(surge * 0.38, 0.0, 0.38));
        color += vec3(0.20, 0.11, 0.04) * nf * (1.0 - radial * 0.45);
      }

      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

/**
 * Draws the held first-person weapon (a separate scene + camera, see
 * `src/weapons.js`) *inside* the composer's HDR buffer, right after the scene
 * render + AO and before bloom/grade. Previously the weapon was drawn straight
 * to the canvas after the composer, so it got ACES tone mapping only: its
 * specular glints could never bloom or take the SandGrade pass. This pass is
 * geometry-only (no fullscreen passes): depth is cleared so the gun always sits
 * over the world, then the weapon scene is rendered into the read buffer.
 *
 * The gun is skipped when the weapon system is inactive (menus) or when QA
 * hides the view model via `viewScene.visible = false` -both mirror the old
 * `WeaponSystem.render()` overlay semantics.
 */
class ViewModelPass extends Pass {
  constructor(viewModel) {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.clearDepth = true;
    this.viewModel = viewModel;
  }

  render(renderer, writeBuffer, readBuffer /*, deltaTime, maskActive */) {
    const weapon = this.viewModel;
    const scene = weapon?.viewScene;
    const camera = weapon?.viewCamera;
    if (!weapon?.active || !scene || !camera || scene.visible === false) return;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
    renderer.autoClear = prevAutoClear;
  }
}

class TemporalDepthPass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      depthTexture: new THREE.DepthTexture(1, 1),
    });
  }

  setSize(width, height) {
    this.target.setSize(Math.max(2, Math.floor(width)), Math.max(2, Math.floor(height)));
  }

  render(renderer, writeBuffer, readBuffer) {
    renderer.initRenderTarget(this.target);
    renderer.copyTextureToTexture(readBuffer.depthTexture, this.target.depthTexture);
  }

  dispose() {
    this.target.dispose();
  }
}

export class PostFX {
  constructor(renderer, scene, camera, { quality = 'high', viewModel = null, antialiasing = null } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = normalizeQuality(quality);
    /** Per-map white balance; main.js sets it from `world.style`. */
    this.gradeProfile = 'outpost';
    // Optional weapon system drawn inside the HDR chain (see ViewModelPass).
    this.viewModel = viewModel || null;
    this.viewModelPass = null;
    this.damage = 0;
    this.lowHealth = 0;
    this._damageTarget = 0;
    this._time = 0;
    this._sun = undefined;
    this._sunDir = new THREE.Vector3(0.8, 0.26, 0.52).normalize();
    this._camDir = new THREE.Vector3();
    this._sunPoint = new THREE.Vector3();
    // A fresh PostFX (e.g. the dev-tools preview) starts from the tier's legacy
    // effect bundle; the game immediately replaces this with the persisted
    // decoupled switches via `setEffects`.
    const effectDefaults = defaultEffectsForQuality(this.quality);
    /**
     * Player preference for ambient occlusion (persisted by the settings UI).
     * `aoActive` is the effective state -it also requires a device whose MSAA
     * depth buffer can be sampled. Quality only changes the AO budget.
     */
    this.aoEnabled = effectDefaults.ao;
    this.aoActive = false;
    this.linearDepthPass = null;
    this.halfColorPass = null;
    this.aoPass = null;
    this.aoComposite = null;
    /**
     * Screen-space reflections / global illumination (engine capabilities, see
     * src/core/render/ssr.js and ssgi.js). Built on every tier with a readable
     * depth buffer; the player switches decide whether they run, the tier only
     * sets the march budget.
     */
    this.ssrEnabled = effectDefaults.ssr;
    this.ssgiEnabled = effectDefaults.ssgi;
    this.ssr = null;
    this.ssgi = null;
    /**
     * Temporal AA (engine capability, see src/core/render/temporal-aa.js).
     * Built on every WebGL2 tier; the player preference decides whether the
     * resolve runs (some tiers boot with it off to match the old bundles).
     */
    this.antialiasing = normalizeAntialiasing(antialiasing);
    this.taaEnabled = this.antialiasing === null ? effectDefaults.taa : this.antialiasing === 'taa';
    this.temporal = null;
    this._taaTime = 0;
    /** Individual post-effect switches (quality never changes these). */
    this.bloomEnabled = effectDefaults.bloom;
    this.sunShaftsEnabled = effectDefaults.rays;
    this.grainEnabled = effectDefaults.grainOn;
    this.vignetteEnabled = effectDefaults.vignette;
    this.aberrationEnabled = effectDefaults.aberration;
    /** Once the caller owns the switches, quality changes must not touch them. */
    this._effectsLocked = false;
    // WEBGL_multisampled_render_to_texture (some mobile GPUs) makes the MSAA
    // colour buffer itself the sampled texture, so three cannot resolve the
    // multisampled depth into a readable DepthTexture on that path. SSAO is
    // depth-driven, so it is unavailable there -MSAA is kept, AO skipped.
    this._msaaDepthReadable = true;
    try {
      const gl = this.renderer.getContext();
      this._msaaDepthReadable = !gl.getExtension('WEBGL_multisampled_render_to_texture');
    } catch { /* assume the standard blit-resolve path */ }
    /**
     * QA / photo-mode override for the film grain (null = follow the quality
     * tier). Grain is time-animated, so A/B screenshot comparisons need it
     * pinned to zero to be pixel-deterministic.
     */
    this.grainOverride = null;
    /**
     * Player film-grain factor (0..2; 1 = the active quality tier's default
     * amount). Persisted by the settings UI and applied in `update()`.
     */
    this.grainLevel = 1;
    this._build();
  }

  /** MSAA sample budget of the HDR target for the current tier + TAA state. */
  _msaaBudget() {
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.high;
    if (this.antialiasing === 'off' || this.antialiasing === 'taa') return 0;
    if (this.antialiasing === 'msaa' || this.taaEnabled) return Math.max(2, preset.samples);
    return preset.samples;
  }

  _build() {
    if (this.composer) {
      this.composer.passes.forEach((pass) => pass.dispose?.());
      this.composer.dispose();
      this.composer = null;
    }
    const size = this.renderer.getSize(new THREE.Vector2());
    const pixelRatio = this.renderer.getPixelRatio();
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.high;
    const samples = this._msaaBudget();
    const target = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(size.x)),
      Math.max(2, Math.floor(size.y)),
      { type: THREE.HalfFloatType, samples, depthBuffer: true, stencilBuffer: false }
    );
    target.texture.name = 'Sandstrike.HDR.main';
    // Scene depth for the SSAO pass. RenderPass draws into this target and
    // three resolves the multisampled depth into the texture afterwards
    // (`resolveDepthBuffer`), so the AO passes can reconstruct surfaces from
    // it without a second geometry pass. The composer clones this target for
    // its ping-pong pair, which clones the depth texture with it.
    const depthTexture = new THREE.DepthTexture(
      Math.max(2, Math.floor(size.x)),
      Math.max(2, Math.floor(size.y))
    );
    depthTexture.name = 'Sandstrike.HDR.depth';
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    target.depthTexture = depthTexture;

    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(Math.max(2, size.x), Math.max(2, size.y));

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);
    // Scene depth written by RenderPass stays intact in `composer.readBuffer.depthTexture`
    // until ViewModelPass (which runs after TAA), so every depth-driven pass reads it
    // directly without needing a full-resolution depth copy pass.
    this.temporalDepth = null;

    // Shared cache-resident half-res linear depth + AO + half-res colour + SSGI + SSR.
    const aoPreset = preset.ao;
    const aoUsable = samples === 0 || this._msaaDepthReadable;
    const drawBuf = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.linearDepthPass = null;
    this.halfColorPass = null;
    if (aoUsable) {
      this.linearDepthPass = new LinearDepthPass(this.renderer);
      this.linearDepthPass.setSize(drawBuf.x, drawBuf.y);
      composer.addPass(this.linearDepthPass);

      this.aoPass = new SSAOPass(aoPreset);
      this.aoPass.linearDepthTexture = this.linearDepthPass.texture;
      this.aoPass.linearDepthSize.set(this.linearDepthPass.width, this.linearDepthPass.height);
      this.aoComposite = new AOCompositePass(aoPreset);
      this.aoComposite.aoPass = this.aoPass;
      this.aoComposite.linearDepthTexture = this.linearDepthPass.texture;
      this.aoActive = !!this.aoEnabled;
      composer.addPass(this.aoPass);
      composer.addPass(this.aoComposite);

      this.halfColorPass = new HalfColorPass();
      this.halfColorPass.setSize(drawBuf.x, drawBuf.y);
      composer.addPass(this.halfColorPass);
    } else {
      this.aoPass = null;
      this.aoComposite = null;
      this.aoActive = false;
      console.info(
        '[PostFX] SSAO unavailable on this device: multisampled depth cannot be resolved into a texture.'
      );
    }

    // Screen-space GI: one diffuse bounce from the shared half-res linear depth
    // and colour cache, added before the temporal resolve so TAA denoises it.
    this.ssgi?.dispose();
    this.ssgi = null;
    if (preset.ssgi && aoUsable) {
      this.ssgi = new SSGIPass(preset.ssgi);
      this.ssgi.linearDepthTexture = this.linearDepthPass.texture;
      this.ssgi.linearDepthSize.set(this.linearDepthPass.width, this.linearDepthPass.height);
      this.ssgi.halfColorTexture = this.halfColorPass.texture;
      this.ssgi.setSize(drawBuf.x, drawBuf.y);
      composer.addPass(this.ssgi);
    }

    // Screen-space reflections: shared half-res linear depth + colour cache +
    // PBR glossy-material reflectivity mask (matte sand/stone/wood/grass never reflect).
    this.ssr?.dispose();
    this.ssr = null;
    if (preset.ssr && aoUsable) {
      this.ssr = new SSRPass(preset.ssr);
      this.ssr.scene = this.scene;
      this.ssr.camera = this.camera;
      this.ssr.linearDepthTexture = this.linearDepthPass.texture;
      this.ssr.linearDepthSize.set(this.linearDepthPass.width, this.linearDepthPass.height);
      this.ssr.halfColorTexture = this.halfColorPass.texture;
      this.ssr.setSize(drawBuf.x, drawBuf.y);
      composer.addPass(this.ssr);
    }

    // Temporal AA (engine capability): velocity pass + resolve + history copy.
    // The resolve needs the scene depth RenderPass just wrote, so it must sit
    // before ViewModelPass (which clears depth).
    this.temporal?.dispose();
    this.temporal = null;
    if (this.renderer.capabilities.isWebGL2 !== false) {
      this.temporal = new TemporalAA({
        renderer: this.renderer,
        scene: this.scene,
        camera: this.camera,
      });
      const buffer = this.renderer.getDrawingBufferSize(new THREE.Vector2());
      this.temporal.setSize(buffer.x, buffer.y);
      for (const pass of this.temporal.passes) composer.addPass(pass);
    }

    // The held weapon is composited here: after AO (so the world AO never eats
    // the gun) and before bloom (so its glints bloom/grade like the world). It is
    // a geometry-only pass, so it costs exactly one additional weapon draw -the
    // same draw the direct overlay used to do -and nothing on tiers without it.
    if (this.viewModel) {
      this.viewModelPass = new ViewModelPass(this.viewModel);
      composer.addPass(this.viewModelPass);
    } else {
      this.viewModelPass = null;
    }

    // Bloom always exists; the player switch disables the whole mip chain.
    // Fold the NaN/Inf/clamp guard directly into UnrealBloomPass's high-pass
    // shader instead of running a separate full-res SanitizeShader pass, and
    // cap bloom's internal resolution at 1280px wide so HiDPI screens don't
    // pay 2-4x fill rate for a soft blur.
    this.sanitize = null;
    const bloomCapSize = (w, h) => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(1, w, h));
      return [Math.max(2, Math.floor(w * scale)), Math.max(2, Math.floor(h * scale))];
    };
    const [initBloomW, initBloomH] = bloomCapSize(size.x * pixelRatio, size.y * pixelRatio);
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(initBloomW, initBloomH),
      preset.bloom,
      0.62,
      1.85
    );
    if (this.bloom.materialHighPassFilter?.fragmentShader) {
      this.bloom.materialHighPassFilter.fragmentShader =
        this.bloom.materialHighPassFilter.fragmentShader.replace(
          'vec4 texel = texture2D( tDiffuse, vUv );',
          `vec4 texel = texture2D( tDiffuse, vUv );
          if (any(isnan(texel.rgb)) || any(isinf(texel.rgb)) || any(lessThan(texel.rgb, vec3(0.0)))) texel.rgb = vec3(0.0);
          texel.rgb = min(texel.rgb, vec3(64.0));`
        );
      this.bloom.materialHighPassFilter.needsUpdate = true;
    }
    const origBloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (w, h) => {
      const [bw, bh] = bloomCapSize(w, h);
      origBloomSetSize(bw, bh);
    };
    composer.addPass(this.bloom);

    // Sun shafts always exist; the switch disables the half-res pass and the
    // grade's composite branch.
    this.rays = new GodRaysPass({
      strength: preset.rays,
      aspect: Math.max(1e-3, size.x / Math.max(1, size.y)),
      renderer: this.renderer,
    });
    if (this.linearDepthPass) this.rays.linearDepthTexture = this.linearDepthPass.texture;
    if (this.halfColorPass) this.rays.halfColorTexture = this.halfColorPass.texture;
    this.rays.setSize(Math.max(2, size.x), Math.max(2, size.y));
    composer.addPass(this.rays);

    this.grade = new ShaderPass(SandGradeShader);
    this.grade.uniforms.uResolution.value.set(
      Math.floor(size.x * pixelRatio),
      Math.floor(size.y * pixelRatio)
    );
    // The half-res god-ray target is composited by the grade pass (one full-res
    // read instead of a separate full-res copy). `_syncEffectPasses` flips the
    // branch off with the switch.
    this.grade.uniforms.tRays.value = this.rays.rt.texture;
    this._applyGradeProfile();
    composer.addPass(this.grade);

    composer.addPass(new OutputPass());

    this.composer = composer;
    this.renderPass = renderPass;
    this._size = size;
    this._pixelRatio = pixelRatio;
    this._syncEffectPasses();
  }

  /**
   * Pick the map's colour grade. `style` is `world.style` (`outpost`/`island`),
   * not the map id, so flat range/test maps share the desert look.
   */
  setMapStyle(style) {
    return this.setGradeProfile(gradeProfileForStyle(style));
  }

  /** Select a grade profile by name (`outpost` or `island`). */
  setGradeProfile(name) {
    const next = GRADE_PROFILES[name] ? name : 'outpost';
    this.gradeProfile = next;
    this._applyGradeProfile();
    return next;
  }

  _applyGradeProfile() {
    const profile = GRADE_PROFILES[this.gradeProfile] || GRADE_PROFILES.outpost;
    if (!this.grade) return;
    const u = this.grade.uniforms;
    u.uShadowTint.value.set(...profile.shadowTint);
    u.uHighlightTint.value.set(...profile.highlightTint);
    u.uGreenTint.value.set(...profile.greenTint);
    u.uShadowLift.value.set(...profile.shadowLift);
    u.uToeLift.value.set(...profile.toeLift);
    u.uSaturation.value = profile.saturation;
    u.uContrast.value = profile.contrast;
  }

  /** Introspection for QA / dev tools. */
  get gradeConfig() {
    const profile = GRADE_PROFILES[this.gradeProfile] || GRADE_PROFILES.outpost;
    return {
      profile: this.gradeProfile,
      shadowTint: [...profile.shadowTint],
      highlightTint: [...profile.highlightTint],
      greenTint: [...profile.greenTint],
      shadowLift: [...profile.shadowLift],
      toeLift: [...profile.toeLift],
      saturation: profile.saturation,
      contrast: profile.contrast,
    };
  }

  /**
   * Push every individual switch into the already-built pass graph. Called
   * after a rebuild and by each setter; no allocation and no GPU work.
   */
  _syncEffectPasses() {
    this.aoActive = !!this.aoEnabled && !!this.aoPass;
    if (this.aoPass) this.aoPass.enabled = this.aoActive;
    if (this.aoComposite) this.aoComposite.enabled = this.aoActive;
    if (this.ssgi) this.ssgi.enabled = !!this.ssgiEnabled;
    if (this.ssr) this.ssr.enabled = !!this.ssrEnabled;
    const anySS = this.aoActive || !!(this.ssgi?.enabled) || !!(this.ssr?.enabled);
    if (this.linearDepthPass) this.linearDepthPass.enabled = anySS || !!this.sunShaftsEnabled;
    if (this.halfColorPass) this.halfColorPass.enabled = !!(this.ssgi?.enabled || this.ssr?.enabled || this.sunShaftsEnabled);
    if (this.rays) {
      this.rays.linearDepthTexture = this.linearDepthPass?.enabled ? this.linearDepthPass.texture : null;
      this.rays.halfColorTexture = this.halfColorPass?.enabled ? this.halfColorPass.texture : null;
    }
    // `TemporalAA.setEnabled(true)` drops the history, so only touch it when the
    // switch actually changed; unrelated effect toggles must not reset TAA.
    if (this.temporal && this.temporal.enabled !== !!this.taaEnabled) {
      this.temporal.setEnabled(!!this.taaEnabled);
    }
    if (this.sanitize) this.sanitize.enabled = !!this.bloomEnabled;
    if (this.bloom) this.bloom.enabled = !!this.bloomEnabled;
    if (this.rays) this.rays.enabled = !!this.sunShaftsEnabled;
    if (this.grade) {
      const u = this.grade.uniforms;
      u.uRaysEnabled.value = this.sunShaftsEnabled && this.rays ? 1 : 0;
      u.uVignette.value = this.vignetteEnabled ? 1 : 0;
      u.uAberration.value = this.aberrationEnabled ? 0.7 : 0;
    }
  }

  /**
   * Compose a weapon system's view model inside the HDR chain (see
   * ViewModelPass). Pass the WeaponSystem instance; the pass picks up
   * `viewScene` / `viewCamera` / `active` dynamically, so switching weapons,
   * resizing and quality rebuilds need no extra wiring.
   */
  setViewModel(viewModel) {
    this.viewModel = viewModel || null;
    if (this.composer) this._build();
    return !!this.viewModel;
  }

  setQuality(quality) {
    const next = normalizeQuality(quality);
    if (next === this.quality) return;
    this.quality = next;
    // Dev-tools previews never call `setEffects`, so they keep the legacy
    // quality bundles. The game locks the switches and quality only changes
    // budgets from that point on.
    if (!this._effectsLocked) {
      const defaults = defaultEffectsForQuality(next);
      this.aoEnabled = defaults.ao;
      this.ssrEnabled = defaults.ssr;
      this.ssgiEnabled = defaults.ssgi;
      if (this.antialiasing === null) this.taaEnabled = defaults.taa;
      this.bloomEnabled = defaults.bloom;
      this.sunShaftsEnabled = defaults.rays;
      this.grainEnabled = defaults.grainOn;
      this.vignetteEnabled = defaults.vignette;
      this.aberrationEnabled = defaults.aberration;
    }
    // Viewport size / pixel ratio is owned by main.js; rebuilding the composer
    // picks up the current renderer size and the new per-tier budgets. When the
    // switches are locked (the game), quality changes budgets, never on/off state.
    this._build();
  }

  /**
   * Apply a batch of individual effect switches (the decoupled SYSTEM CONFIG
   * state). Unknown keys are ignored; returns the effective switch snapshot.
   *
   * @param {object} effects e.g. `{ bloom:false, rays:true, ao:true, ssr:false }`
   */
  setEffects(effects = {}) {
    this._effectsLocked = true;
    const source = effects && typeof effects === 'object' ? effects : {};
    if (typeof source.bloom === 'boolean') this.setBloom(source.bloom);
    if (typeof source.rays === 'boolean') this.setSunShafts(source.rays);
    if (typeof source.sunShafts === 'boolean') this.setSunShafts(source.sunShafts);
    if (typeof source.ao === 'boolean') this.setAmbientOcclusion(source.ao);
    if (typeof source.ambientOcclusion === 'boolean') this.setAmbientOcclusion(source.ambientOcclusion);
    if (typeof source.ssr === 'boolean') this.setScreenSpaceReflections(source.ssr);
    if (typeof source.ssgi === 'boolean') this.setScreenSpaceGI(source.ssgi);
    if (normalizeAntialiasing(source.antialiasing)) this.setAntialiasing(source.antialiasing);
    else if (typeof source.taa === 'boolean') this.setTemporalAA(source.taa);
    if (typeof source.grainOn === 'boolean') this.setFilmGrainEnabled(source.grainOn);
    if (typeof source.grain === 'boolean') this.setFilmGrainEnabled(source.grain);
    if (typeof source.vignette === 'boolean') this.setVignette(source.vignette);
    if (typeof source.aberration === 'boolean') this.setChromaticAberration(source.aberration);
    return this.effectsConfig;
  }

  /** Bloom switch (quality sets its strength; the switch owns the whole pass). */
  setBloom(enabled = true) {
    this.bloomEnabled = enabled !== false;
    this._syncEffectPasses();
    return this.bloomActive;
  }

  get bloomActive() {
    return !!(this.bloom && this.bloom.enabled !== false);
  }

  /** Volumetric sun shafts / god rays switch. */
  setSunShafts(enabled = true) {
    this.sunShaftsEnabled = enabled !== false;
    this._syncEffectPasses();
    return this.sunShaftsActive;
  }

  /** Alias used by older probes / external callers. */
  setGodRays(enabled = true) {
    return this.setSunShafts(enabled);
  }

  get sunShaftsActive() {
    return !!(this.rays && this.rays.enabled !== false);
  }

  /** Film-grain switch; the 0..2 intensity stays owned by `setGrain`. */
  setFilmGrainEnabled(enabled = true) {
    this.grainEnabled = enabled !== false;
    return this.grainAmount;
  }

  /** Lens-vignette switch. */
  setVignette(enabled = true) {
    this.vignetteEnabled = enabled !== false;
    this._syncEffectPasses();
    return this.vignetteEnabled;
  }

  /** Radial chromatic-aberration switch. */
  setChromaticAberration(enabled = true) {
    this.aberrationEnabled = enabled !== false;
    this._syncEffectPasses();
    return this.aberrationEnabled;
  }

  /** Everything the settings UI / QA probes need to know about the switches. */
  get effectsConfig() {
    return {
      bloom: { enabled: !!this.bloomEnabled, supported: !!this.bloom, active: this.bloomActive },
      rays: { enabled: !!this.sunShaftsEnabled, supported: !!this.rays, active: this.sunShaftsActive },
      ao: {
        enabled: !!this.aoEnabled,
        supported: !!this.aoPass,
        active: this.ambientOcclusionActive,
      },
      ssr: { enabled: !!this.ssrEnabled, supported: !!this.ssr, active: this.screenSpaceReflectionsActive() },
      ssgi: { enabled: !!this.ssgiEnabled, supported: !!this.ssgi, active: this.screenSpaceGIActive() },
      taa: { enabled: !!this.taaEnabled, supported: !!this.temporal, active: this.temporalAAActive },
      grainOn: { enabled: !!this.grainEnabled, amount: this.grainAmount },
      vignette: { enabled: !!this.vignetteEnabled },
      aberration: { enabled: !!this.aberrationEnabled },
    };
  }

  setSize(width, height) {
    if (!this.composer) return;
    const pixelRatio = this.renderer.getPixelRatio();
    this.renderer.setSize(width, height, false);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.grade.uniforms.uResolution.value.set(
      Math.max(1, Math.floor(width * pixelRatio)),
      Math.max(1, Math.floor(height * pixelRatio))
    );
    this._size?.set(width, height);
    this._pixelRatio = pixelRatio;
    if (this.rays) this.rays.uniforms.uAspect.value = Math.max(1e-3, width / Math.max(1, height));
    // A resize invalidates the whole history (new pixel grid).
    this.temporal?.setSize(width * pixelRatio, height * pixelRatio);
    this.linearDepthPass?.setSize(width * pixelRatio, height * pixelRatio);
    if (this.linearDepthPass) {
      const lw = this.linearDepthPass.width;
      const lh = this.linearDepthPass.height;
      this.aoPass?.linearDepthSize?.set(lw, lh);
      this.ssgi?.linearDepthSize?.set(lw, lh);
      this.ssr?.linearDepthSize?.set(lw, lh);
    }
    this.halfColorPass?.setSize(width * pixelRatio, height * pixelRatio);
    this.ssr?.setSize(width * pixelRatio, height * pixelRatio);
    this.ssgi?.setSize(width * pixelRatio, height * pixelRatio);
  }

  /** strength 0..1 (screen flash, red bleed) */
  setDamage(strength) {
    this.damage = Math.max(this.damage, clamp(strength, 0, 1));
    this._damageTarget = Math.max(this._damageTarget, clamp(strength * 0.7, 0, 0.85));
  }

  /** strength 0..1 (nuclear thermal white-amber flash) */
  setNukeFlash(strength) {
    const v = clamp(strength, 0, 1);
    this.nukeFlash = Math.max(this.nukeFlash || 0, v);
    this._nukeFlashTarget = Math.max(this._nukeFlashTarget || 0, v * 0.48);
  }

  setLowHealth(value) {
    this.lowHealth = clamp(value, 0, 1);
  }

  /**
   * Player film-grain factor (persisted by the settings UI): 0 disables the
   * grain, 1 is the active quality tier's default, 2 doubles it. The separate
   * `setFilmGrainEnabled` switch owns on/off. Returns the effective amount
   * written to `uGrain` (the QA `grainOverride` still wins).
   */
  setGrain(level) {
    this.grainLevel = clamp(Number.isFinite(Number(level)) ? Number(level) : 1, 0, 2);
    return this.grainAmount;
  }

  /** Effective film-grain amount: tier default × player factor, QA override first. */
  get grainAmount() {
    if (this.grainOverride !== null && this.grainOverride !== undefined) return this.grainOverride;
    if (!this.grainEnabled) return 0;
    const preset = QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.high;
    return (preset.grain || 0) * this.grainLevel;
  }

  update(dt) {
    this._time += dt;
    this.damage = damp(this.damage, this._damageTarget, 5.5, dt);
    this._damageTarget = damp(this._damageTarget, 0, 1.9, dt);
    this.nukeFlash = damp(this.nukeFlash || 0, this._nukeFlashTarget || 0, 16.5, dt);
    this._nukeFlashTarget = damp(this._nukeFlashTarget || 0, 0, 9.5, dt);
    if (this.grade) {
      const u = this.grade.uniforms;
      u.uTime.value = this._time;
      u.uDamage.value = this.damage;
      u.uNukeFlash.value = this.nukeFlash;
      u.uLowHealth.value = this.lowHealth;
      u.uVignette.value = this.vignetteEnabled ? 1.0 : 0;
      u.uAberration.value = this.aberrationEnabled ? 0.7 : 0;
      u.uRaysEnabled.value = this.sunShaftsEnabled && this.rays ? 1 : 0;
      u.uGrain.value = this.grainAmount;
    }
    if (this.rays?.enabled) this._updateSunShafts();
    if (this.grade) {
      const raysVisible = !!(this.sunShaftsEnabled && this.rays && this.rays.uniforms.uSunVisible.value >= 0.001);
      this.grade.uniforms.uRaysEnabled.value = raysVisible ? 1 : 0;
    }
    const camera = this.camera;
    const ssr = this.ssr?.enabled ? this.ssr : null;
    const ssgi = this.ssgi?.enabled ? this.ssgi : null;
    if (ssr || ssgi) {
      const frame = {
        projection: camera.projectionMatrix,
        invProjection: camera.projectionMatrixInverse,
        viewMatrix: camera.matrixWorldInverse,
        near: camera.near,
        far: camera.far,
      };
      ssr?.prepare(frame);
      ssgi?.prepare(frame);
    }
    if (this.linearDepthPass?.enabled) {
      this.linearDepthPass.prepare(camera.projectionMatrixInverse);
    }
    if (this.aoPass?.enabled) {
      // TemporalAA updates both projection matrices before rendering the scene.
      const ao = this.aoPass.material.uniforms;
      ao.uProjection.value.copy(camera.projectionMatrix);
      ao.uProjectionInverse.value.copy(camera.projectionMatrixInverse);
      this.aoComposite.material.uniforms.uProjectionInverse.value.copy(camera.projectionMatrixInverse);
    }
  }

  /**
   * Enable/disable screen-space ambient occlusion. Returns the effective state -   * false when the device cannot resolve MSAA depth into a sampleable texture.
   */
  setAmbientOcclusion(enabled) {
    this.aoEnabled = enabled !== false;
    this._syncEffectPasses();
    return this.ambientOcclusionActive;
  }

  /** Persisted player preference (may be true on a device where AO is unsupported). */
  get ambientOcclusion() {
    return !!this.aoEnabled;
  }

  /** Effective state: preference AND a tier/device that can actually run AO. */
  get ambientOcclusionActive() {
    return !!(this.aoActive && this.aoPass && this.aoPass.enabled !== false);
  }

  /** Introspection for the settings UI and QA probes. */
  get aoConfig() {
    const preset = (QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.high).ao || { samples: 0 };
    return {
      enabled: !!this.aoEnabled,
      supported: !!this.aoPass,
      active: this.ambientOcclusionActive,
      samples: preset.samples || 0,
      resolution: preset.resolution || 0.5,
      radius: preset.radius || 0,
      strength: preset.strength || 0,
    };
  }

  /** Project the scene's sun into screen space and fade sun shafts by visibility. */
  _updateSunShafts() {
    if (!this.sunShaftsEnabled) return;
    if (this._sun === undefined) {
      this._sun = this.scene?.getObjectByName?.('sun') ?? null;
    }
    const sun = this._sun;
    if (!sun) {
      this.rays.uniforms.uSunVisible.value = 0;
      return;
    }
    const target = sun.target;
    this._sunDir.copy(sun.position);
    if (target) this._sunDir.sub(target.position);
    if (this._sunDir.lengthSq() < 1e-8) this._sunDir.set(0.8, 0.26, 0.52);
    this._sunDir.normalize();
    this.camera.getWorldDirection(this._camDir);
    const facing = this._camDir.dot(this._sunDir);
    if (facing <= -0.15) {
      this.rays.uniforms.uSunVisible.value = 0;
      return;
    }
    this._sunPoint.copy(this._sunDir).multiplyScalar(420).add(this.camera.position);
    this._sunPoint.project(this.camera);
    this.rays.uniforms.uSun.value.set(this._sunPoint.x * 0.5 + 0.5, this._sunPoint.y * 0.5 + 0.5);
    // 1 near the screen, fading out past the frame edge; gated by facing
    const edge = Math.max(Math.abs(this._sunPoint.x), Math.abs(this._sunPoint.y));
    const onScreen = 1 - THREE.MathUtils.smoothstep(edge, 1.0, 2.1);
    const facingFade = THREE.MathUtils.smoothstep(facing, -0.15, 0.25);
    this.rays.uniforms.uSunVisible.value = clamp(onScreen * facingFade, 0, 1);
  }

  render(dt) {
    const composer = this.composer;
    if (!composer) { this.update(dt); return; }
    // RenderPass always renders into `composer.readBuffer` at the start of
    // `composer.render()`. Capture its depth texture once and hand it to every
    // depth-driven pass (SSAO, SSGI, SSR, TAA) so ping-pong swaps never feed
    // an unwritten depth buffer and no full-res depth copy is needed.
    const sceneDepth = composer.readBuffer?.depthTexture ?? null;
    if (this.linearDepthPass) this.linearDepthPass.depthTexture = sceneDepth;
    if (this.aoPass) this.aoPass.depthTexture = sceneDepth;
    if (this.aoComposite) this.aoComposite.depthTexture = sceneDepth;
    if (this.ssgi) this.ssgi.depthTexture = sceneDepth;
    if (this.ssr) this.ssr.depthTexture = sceneDepth;
    if (this.rays) this.rays.depthTexture = sceneDepth;

    const taa = this.temporal;
    const useTAA = !!(taa && taa.active);
    this._taaTime += dt;
    if (useTAA) {
      taa.beginFrame(this._taaTime, dt, sceneDepth);
    }
    // AO/sun-shaft uniforms read the camera matrices, so they must be pushed
    // after the jitter is applied (the depth buffer is jittered too).
    this.update(dt);
    try {
      composer.render(dt);
    } finally {
      if (useTAA) taa.endFrame();
    }
  }

  /** Screen-space reflections switch; returns the effective state. */
  setScreenSpaceReflections(enabled = true) {
    this.ssrEnabled = enabled !== false;
    this._syncEffectPasses();
    return this.ssrEnabled && !!this.ssr;
  }

  screenSpaceReflectionsActive() {
    return !!(this.ssr && this.ssr.enabled);
  }

  /** Screen-space GI switch; returns the effective state. */
  setScreenSpaceGI(enabled = true) {
    this.ssgiEnabled = enabled !== false;
    this._syncEffectPasses();
    return this.ssgiEnabled && !!this.ssgi;
  }

  screenSpaceGIActive() {
    return !!(this.ssgi && this.ssgi.enabled);
  }

  /** QA snapshot of the two screen-space capabilities. */
  get screenSpaceConfig() {
    return {
      ssr: {
        enabled: this.ssrEnabled,
        active: this.screenSpaceReflectionsActive(),
        steps: this.ssr?.material?.uniforms?.uSteps?.value ?? 0,
        glossyDraws: this.ssr?.mask?.draws ?? 0,
      },
      ssgi: { enabled: this.ssgiEnabled, active: this.screenSpaceGIActive(), rays: this.ssgi?.material?.uniforms?.uRays?.value ?? 0 },
    };
  }

  /** Drop the history (camera cut, pause, stage change, QA). */
  resetTemporalAA() {
    this.temporal?.reset();
  }

  /** Select the scene antialiasing mode. */
  setAntialiasing(mode) {
    if (!normalizeAntialiasing(mode) || mode === this.antialiasing) return;
    const previousBudget = this._msaaBudget();
    this.antialiasing = mode;
    this._applyTemporalAA(mode === 'taa', previousBudget, false);
  }

  /** Legacy TAA toggle for preview and QA callers. Returns the effective state. */
  setTemporalAA(enabled = true) {
    if (this.antialiasing !== null) {
      if (enabled !== false) this.setAntialiasing('taa');
      else if (this.antialiasing === 'taa') this.setAntialiasing('msaa');
    } else {
      this._applyTemporalAA(enabled !== false, this._msaaBudget());
    }
    return this.temporalAAActive;
  }

  _applyTemporalAA(enabled, previousBudget, needsDepthCopy = false) {
    this.taaEnabled = enabled;
    if ((this._msaaBudget() !== previousBudget || needsDepthCopy) && this.composer) {
      this._build();
    } else {
      this._syncEffectPasses();
    }
  }

  /** Persisted player preference (may be true on a platform without TAA). */
  get temporalAA() {
    return !!this.taaEnabled;
  }

  /** Effective state: preference AND a supported temporal resolve. */
  get temporalAAActive() {
    return !!(this.temporal && this.temporal.active);
  }

  /** Introspection for the settings UI and QA probes. */
  get taaConfig() {
    return {
      enabled: !!this.taaEnabled,
      supported: !!this.temporal,
      active: this.temporalAAActive,
      blend: this.temporal ? this.temporal.blend : 0,
      ...(this.temporal ? this.temporal.config : {}),
    };
  }

  dispose() {
    this.composer?.passes.forEach((pass) => pass.dispose?.());
    this.composer?.dispose();
    this.composer = null;
    this.aoPass = null;
    this.aoComposite = null;
    this.linearDepthPass = null;
    this.halfColorPass = null;
    this.aoActive = false;
    this.temporal?.dispose();
    this.temporal = null;
    this.ssr?.dispose();
    this.ssr = null;
    this.ssgi?.dispose();
    this.ssgi = null;
    this.viewModelPass = null;
    this.viewModel = null;
  }
}
