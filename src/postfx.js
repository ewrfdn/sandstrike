import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { clamp, damp } from './utils.js';

/**
 * Per-tier post-processing budget. `samples` is the MSAA sample count of the
 * HDR target, `bloom` the UnrealBloom strength (0 = no bloom pass at all),
 * `grain` the film-grain amount and `rays` the volumetric sun-shaft strength
 * (0 skips the pass entirely on the cheap tiers).
 */
const QUALITY_PRESETS = {
  lowest: { samples: 0, bloom: 0, grain: 0.02, rays: 0 },
  low: { samples: 2, bloom: 0.16, grain: 0.02, rays: 0 },
  medium: { samples: 2, bloom: 0.13, grain: 0.02, rays: 0 },
  high: { samples: 4, bloom: 0.16, grain: 0.018, rays: 0 },
  ultra: { samples: 4, bloom: 0.18, grain: 0.018, rays: 0 },
};
const normalizeQuality = (value) => (QUALITY_PRESETS[value] ? value : 'high');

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
 * light streaming through the jungle without a depth pre-pass. Cheap: 24 taps
 * in one full-screen pass, disabled on the low tiers.
 */
const GodRaysShader = {
  name: 'GodRaysShader',
  uniforms: {
    tDiffuse: { value: null },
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
    uniform vec2 uSun;
    uniform float uAspect;
    uniform float uIntensity;
    uniform float uSunVisible;
    uniform float uTime;

    vec3 sampleScene(vec2 uv) {
      return texture2D(tDiffuse, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
    }

    void main() {
      vec3 color = sampleScene(vUv);
      if (uSunVisible < 0.001) { gl_FragColor = vec4(color, 1.0); return; }

      const int STEPS = 24;
      vec2 delta = (uSun - vUv) / float(STEPS);
      vec2 uv = vUv;
      float decay = 1.0;
      vec3 accum = vec3(0.0);
      float weight = 0.0;
      for (int i = 0; i < STEPS; i++) {
        uv += delta;
        vec3 s = sampleScene(uv);
        float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
        // only genuinely bright pixels seed a shaft (sun disc, glitter, bright sky)
        float seed = smoothstep(3.2, 7.5, luma);
        // soften the sun's own halo so the rays do not form a hard star
        float nearSun = smoothstep(1.25, 0.0, length((uv - uSun) * vec2(uAspect, 1.0)));
        accum += s * seed * (1.0 - nearSun * 0.9) * decay;
        weight += decay;
        decay *= 0.935;
      }
      vec3 rays = accum / max(weight, 1e-4);
      // radial falloff: shafts fade away from the sun-side of the screen
      float radial = smoothstep(1.1, 0.15, length((vUv - uSun) * vec2(uAspect, 1.0)));
      color += rays * uIntensity * uSunVisible * (0.35 + 0.65 * radial);
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

/**
 * Cinematic post stack: HDR MSAA render -> bloom -> sun shafts -> filmic grade/lens -> output.
 * The grade pass runs in linear HDR space (before OutputPass tone maps + encodes).
 */
const SandGradeShader = {
  name: 'SandGradeShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uDamage: { value: 0 },
    uLowHealth: { value: 0 },
    uVignette: { value: 1.0 },
    uGrain: { value: 0.02 },
    uAberration: { value: 0.7 },
    uSaturation: { value: 1.14 },
    uContrast: { value: 1.07 },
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
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uDamage;
    uniform float uLowHealth;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uAberration;
    uniform float uSaturation;
    uniform float uContrast;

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

      // Safety net: one NaN/Inf texel anywhere upstream would be smeared by the
      // bloom mip chain into a large black band. Kill it here so a single bad
      // fragment can never take out a region of the screen.
      if (any(notEqual(color, color))) color = vec3(0.0);
      color = clamp(color, 0.0, 64.0);

      // filmic grade in linear space: teal-lifted shadows, warm highlights
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.86, 0.97, 1.08);
      vec3 highTint = vec3(1.08, 1.02, 0.92);
      float highMask = smoothstep(0.10, 1.4, luma);
      color *= mix(shadowTint, highTint, highMask);
      color = mix(vec3(luma), color, uSaturation);
      color = (color - 0.13) * uContrast + 0.13;
      color = max(color, vec3(0.0));
      // lift the toe so shaded jungle reads as deep green, not dead black
      color += vec3(0.0055, 0.0075, 0.0095) * (1.0 - smoothstep(0.0, 0.22, luma));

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

      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

export class PostFX {
  constructor(renderer, scene, camera, { quality = 'high' } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = normalizeQuality(quality);
    this.damage = 0;
    this.lowHealth = 0;
    this._damageTarget = 0;
    this._time = 0;
    this._sun = undefined;
    this._sunDir = new THREE.Vector3(0.8, 0.26, 0.52).normalize();
    this._camDir = new THREE.Vector3();
    this._sunPoint = new THREE.Vector3();
    this._build();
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
    const samples = preset.samples;
    const target = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(size.x)),
      Math.max(2, Math.floor(size.y)),
      { type: THREE.HalfFloatType, samples, depthBuffer: true, stencilBuffer: false }
    );
    target.texture.name = 'Sandstrike.HDR.main';

    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(Math.max(2, size.x), Math.max(2, size.y));

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);

    if (preset.bloom > 0) {
      this.sanitize = new ShaderPass(SanitizeShader);
      composer.addPass(this.sanitize);
      this.bloom = new UnrealBloomPass(
        new THREE.Vector2(size.x, size.y),
        preset.bloom,
        0.58,
        2.0
      );
      composer.addPass(this.bloom);
    } else {
      // LOWEST: skip the bloom mip chain entirely (largest single post-FX cost).
      this.sanitize = null;
      this.bloom = null;
    }

    if (preset.rays > 0) {
      this.rays = new ShaderPass(GodRaysShader);
      this.rays.uniforms.uIntensity.value = preset.rays;
      this.rays.uniforms.uAspect.value = Math.max(1e-3, size.x / Math.max(1, size.y));
      composer.addPass(this.rays);
    } else {
      this.rays = null;
    }

    this.grade = new ShaderPass(SandGradeShader);
    this.grade.uniforms.uResolution.value.set(
      Math.floor(size.x * pixelRatio),
      Math.floor(size.y * pixelRatio)
    );
    composer.addPass(this.grade);

    composer.addPass(new OutputPass());

    this.composer = composer;
    this.renderPass = renderPass;
    this._size = size;
    this._pixelRatio = pixelRatio;
  }

  setQuality(quality) {
    const next = normalizeQuality(quality);
    if (next === this.quality) return;
    this.quality = next;
    // Viewport size / pixel ratio is owned by main.js; rebuilding the composer
    // picks up the current renderer size and the new per-tier budget.
    this._build();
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
  }

  /** strength 0..1 (screen flash, red bleed) */
  setDamage(strength) {
    this.damage = Math.max(this.damage, clamp(strength, 0, 1));
    this._damageTarget = Math.max(this._damageTarget, clamp(strength * 0.7, 0, 0.85));
  }

  setLowHealth(value) {
    this.lowHealth = clamp(value, 0, 1);
  }

  update(dt) {
    this._time += dt;
    this.damage = damp(this.damage, this._damageTarget, 5.5, dt);
    this._damageTarget = damp(this._damageTarget, 0, 1.9, dt);
    if (this.grade) {
      const u = this.grade.uniforms;
      u.uTime.value = this._time;
      u.uDamage.value = this.damage;
      u.uLowHealth.value = this.lowHealth;
      u.uVignette.value = 1.0;
      u.uGrain.value = (QUALITY_PRESETS[this.quality] || QUALITY_PRESETS.high).grain;
    }
    if (this.rays) this._updateSunShafts();
  }

  /** Project the scene's sun into screen space and fade sun shafts by visibility. */
  _updateSunShafts() {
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
    this.update(dt);
    if (this.composer) this.composer.render(dt);
  }

  dispose() {
    this.composer?.passes.forEach((pass) => pass.dispose?.());
    this.composer?.dispose();
  }
}
