/**
 * Screen-space ambient occlusion as an engine capability.
 *
 * The game ships no per-material ambient occlusion: batched architecture,
 * instanced foliage and a pile of custom ShaderMaterials all write the same
 * thing -- colour and depth -- so the depth buffer is the one signal that is
 * guaranteed to be complete. This pair of passes turns it into contact
 * darkening (under crates, inside wall corners, at the base of foliage) without
 * touching a single material:
 *
 *   1. `SSAOPass` samples a hemisphere around each reconstructed surface point
 *      at half resolution and writes an AO factor (1 = open, 0 = fully occluded).
 *   2. `AOCompositePass` upsamples that buffer with a depth-aware 3x3 blur (so
 *      silhouettes do not bleed) and multiplies it into the HDR colour.
 *
 * Both passes are skipped entirely when the quality tier or the player turns AO
 * off, so the "off" path costs exactly nothing. The pair sits before the
 * temporal resolve so the TAA averages the AO instead of letting it flicker.
 */

import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import * as THREE from 'three';
import { cappedHalfSize } from './ss-prep.js';

// ---------------------------------------------------------------------------
// Ambient occlusion (screen space, depth driven)
// ---------------------------------------------------------------------------
/**
 * The game ships no per-material ambient occlusion: batched architecture,
 * instanced foliage and a pile of custom ShaderMaterials all write the same
 * thing — colour and depth — so the depth buffer is the one signal that is
 * guaranteed to be complete. This pair of passes turns it into contact
 * darkening (under crates, inside wall corners, at the base of foliage) without
 * touching a single material:
 *
 *  1. `SSAOPass` samples a hemisphere around each reconstructed surface point
 *     at half resolution and writes an AO factor (1 = open, 0 = fully occluded).
 *  2. `AOCompositePass` upsamples that buffer with a depth-aware 3x3 blur (so
 *     silhouettes do not bleed) and multiplies it into the HDR colour.
 *
 * Both passes are skipped entirely when the quality tier or the player turns AO
 * off, so the "off" path costs exactly nothing.
 */
export const AO_MAX_SAMPLES = 16;

/** 1x1 transparent-black fallback bound to the grade pass on tiers without rays. */

/** Deterministic PRNG: the kernel must not change between quality rebuilds. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Cosine-ish hemisphere kernel (unit directions, +Z pointing out of the
 * surface) padded to AO_MAX_SAMPLES. Samples are biased towards the origin:
 * the tight contact shadows matter far more than the faint wide ones.
 */
export function createAOKernel(count = AO_MAX_SAMPLES) {
  const random = mulberry32(0x5eeda0);
  const usable = Math.max(1, Math.min(AO_MAX_SAMPLES, count));
  const kernel = [];
  for (let i = 0; i < AO_MAX_SAMPLES; i += 1) {
    if (i >= usable) {
      kernel.push(new THREE.Vector3(0, 0, 0));
      continue;
    }
    const sample = new THREE.Vector3();
    do {
      sample.set(random() * 2 - 1, random() * 2 - 1, random());
    } while (sample.lengthSq() > 1 || sample.lengthSq() < 0.05);
    sample.normalize();
    const rank = usable === 1 ? 0 : i / (usable - 1);
    sample.multiplyScalar(0.15 + 0.85 * rank * rank);
    kernel.push(sample);
  }
  return kernel;
}

export const AO_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SSAO_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  #define AO_MAX_SAMPLES 16

  uniform sampler2D tDepth;
  uniform mat4 uProjection;
  uniform mat4 uProjectionInverse;
  uniform vec2 uFullSize;
  uniform vec2 uDepthInvSize;
  uniform float uRadius;
  uniform float uBias;
  uniform float uLinearDepth;
  uniform vec3 uKernel[AO_MAX_SAMPLES];

  varying vec2 vUv;

  /** Fast scalar view-space Z (negative in front of camera, +1.0 for sky). */
  float sampleViewZ(vec2 uv) {
    float raw = texture2D(tDepth, uv).x;
    if (uLinearDepth > 0.5) return raw;
    if (raw >= 0.999999) return 1.0;
    float ndc = raw * 2.0 - 1.0;
    return (uProjectionInverse[2][2] * ndc + uProjectionInverse[3][2]) /
           (uProjectionInverse[2][3] * ndc + uProjectionInverse[3][3]);
  }

  /** Reconstruct view-space position from UV and linear view Z (handles TAA jitter). */
  vec3 viewPositionFromZ(vec2 uv, float z) {
    vec2 ndc = uv * 2.0 - 1.0;
    return vec3(
      (ndc.x + uProjection[2][0]) * (-z) / uProjection[0][0],
      (ndc.y + uProjection[2][1]) * (-z) / uProjection[1][1],
      z
    );
  }

  void main() {
    float centerZ = sampleViewZ(vUv);
    // Sky / far plane: fully open, never darkened.
    if (centerZ >= 0.0) { gl_FragColor = vec4(1.0); return; }

    vec3 position = viewPositionFromZ(vUv, centerZ);
    // 4-tap min-depth-difference normal reconstruction from the L1-cached linear
    // depth buffer: crisp across silhouettes with zero 2x2 quad dFdx/dFdy halos.
    float zL = sampleViewZ(vUv - vec2(uDepthInvSize.x, 0.0));
    float zR = sampleViewZ(vUv + vec2(uDepthInvSize.x, 0.0));
    float zD = sampleViewZ(vUv - vec2(0.0, uDepthInvSize.y));
    float zU = sampleViewZ(vUv + vec2(0.0, uDepthInvSize.y));
    float dL = zL < 0.0 ? abs(centerZ - zL) : 1e9;
    float dR = zR < 0.0 ? abs(zR - centerZ) : 1e9;
    float dD = zD < 0.0 ? abs(centerZ - zD) : 1e9;
    float dU = zU < 0.0 ? abs(zU - centerZ) : 1e9;
    vec3 normal = vec3(0.0, 0.0, 1.0);
    if (min(dL, dR) < 1e8 && min(dD, dU) < 1e8) {
      vec3 dx = dR < dL
        ? (viewPositionFromZ(vUv + vec2(uDepthInvSize.x, 0.0), zR) - position)
        : (position - viewPositionFromZ(vUv - vec2(uDepthInvSize.x, 0.0), zL));
      vec3 dy = dU < dD
        ? (viewPositionFromZ(vUv + vec2(0.0, uDepthInvSize.y), zU) - position)
        : (position - viewPositionFromZ(vUv - vec2(0.0, uDepthInvSize.y), zD));
      vec3 rawN = cross(dx, dy);
      float rawLen2 = dot(rawN, rawN);
      if (rawLen2 > 1e-12) normal = rawN * inversesqrt(rawLen2);
      if (dot(normal, position) > 0.0) normal = -normal;
    }

    // Tangent basis around the normal, rotated per pixel by interleaved
    // gradient noise. The pattern is static, so AO never crawls between
    // frames; the composite blur is what removes the 4x4 dither.
    vec3 tangent = normalize(abs(normal.z) < 0.999
      ? cross(normal, vec3(0.0, 0.0, 1.0))
      : vec3(1.0, 0.0, 0.0));
    vec3 bitangent = cross(normal, tangent);
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float angle = noise * 6.28318530718;
    float cs = cos(angle);
    float sn = sin(angle);

    // Cap screen-space footprint on very near surfaces so nearby walls/crates
    // stay L1/L2 texture-cache coherent instead of scattering taps across the screen.
    float effRadius = min(uRadius, max(0.22, -centerZ * 0.28));
    float invEffRadius = 1.0 / max(effRadius, 1e-4);

    float occlusion = 0.0;
    for (int i = 0; i < AO_SAMPLES; i++) {
      vec3 k = uKernel[i];
      vec3 direction = tangent * (k.x * cs - k.y * sn)
                     + bitangent * (k.x * sn + k.y * cs)
                     + normal * k.z;
      vec3 samplePosition = position + direction * effRadius;

      vec4 projected = uProjection * vec4(samplePosition, 1.0);
      vec2 sampleUv = projected.xy / projected.w * 0.5 + 0.5;
      if (sampleUv.x < 0.0 || sampleUv.x > 1.0 || sampleUv.y < 0.0 || sampleUv.y > 1.0) continue;
      float occluderZ = sampleViewZ(sampleUv);
      if (occluderZ >= 0.0) continue;

      // Occluded when the geometry behind that pixel is closer to the camera
      // than the sample point. The range check fades out samples that land on
      // a surface far behind the centre pixel (silhouettes, distant backdrop).
      float rangeCheck = smoothstep(0.0, 1.0, effRadius / max(abs(centerZ - occluderZ), 1e-4));
      float blocked = step(samplePosition.z + uBias, occluderZ);
      occlusion += blocked * rangeCheck;
    }

    float ao = 1.0 - occlusion / float(AO_SAMPLES);
    // Edge-on surfaces are where screen-space AO is least reliable: the
    // derivative normal is ill-conditioned there and the half-res buffer smears
    // into large-scale banding on the ground plane. Fade the effect out as the
    // surface turns away from the viewer instead of darkening the whole floor.
    float viewAlign = clamp(dot(normalize(-position), normal), 0.0, 1.0);
    float grazing = smoothstep(0.05, 0.32, viewAlign);
    ao = mix(1.0, ao, grazing);
    gl_FragColor = vec4(vec3(clamp(ao, 0.0, 1.0)), 1.0);
  }
`;

export const AO_COMPOSITE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D tDiffuse;
  uniform sampler2D tAO;
  uniform sampler2D tDepth;
  uniform mat4 uProjectionInverse;
  uniform vec2 uAOInvSize;
  uniform float uRadius;
  uniform float uStrength;
  uniform float uLinearDepth;

  varying vec2 vUv;

  float viewDepthFromRaw(float depth) {
    if (uLinearDepth > 0.5) return depth;
    float ndc = depth * 2.0 - 1.0;
    return (uProjectionInverse[2][2] * ndc + uProjectionInverse[3][2]) /
           (uProjectionInverse[2][3] * ndc + uProjectionInverse[3][3]);
  }

  float viewDepth(vec2 uv) {
    return viewDepthFromRaw(texture2D(tDepth, uv).x);
  }

  void main() {
    vec3 color = texture2D(tDiffuse, vUv).rgb;
    float depth = texture2D(tDepth, vUv).x;
    if (uLinearDepth > 0.5 ? (depth >= 0.0) : (depth >= 0.999999)) { gl_FragColor = vec4(color, 1.0); return; }

    float centerZ = viewDepthFromRaw(depth);
    float tolerance = uRadius * max(0.3, abs(centerZ) * 0.07);
    float invTolerance = 1.0 / max(tolerance, 1e-5);
    float sum = 0.0;
    float weightSum = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 uv = vUv + vec2(float(x), float(y)) * uAOInvSize;
        float ao = texture2D(tAO, uv).r;
        // Depth-aware weights keep silhouettes crisp: an occluder in front of
        // the centre pixel must not smear its shadow over what is behind it.
        // The tolerance is *relative* to the view distance — at grazing angles
        // a flat floor spans metres of view depth per pixel, and an absolute
        // cutoff would freeze the blur exactly where its speckle is worst.
        float dz = (x == 0 && y == 0) ? 0.0 : abs(viewDepth(uv) - centerZ);
        float relDepth = dz * invTolerance;
        float depthWeight = exp(-relDepth * relDepth * 1.6);
        float spatial = (x == 0 && y == 0) ? 0.25 : ((x == 0 || y == 0) ? 0.125 : 0.0625);
        float weight = spatial * (0.15 + 0.85 * depthWeight);
        sum += ao * weight;
        weightSum += weight;
      }
    }

    float ao = sum / max(weightSum, 1e-5);
    ao = mix(1.0, ao, uStrength);
    // Contact darkening, not a shadow term: never crush a crevice to black.
    // This also keeps transparent surfaces (water drawn over opaque depth)
    // from going pitch black where the ground below is heavily occluded.
    ao = max(ao, 0.4);
    gl_FragColor = vec4(color * ao, 1.0);
  }
`;

/** Renders the AO factor buffer from scene depth at `resolution` scale. */
export class SSAOPass extends Pass {
  constructor({ samples, resolution, radius, bias }) {
    super();
    // Renders into its own AO texture, then keeps the colour ping-pong intact.
    this.needsSwap = false;
    this.clear = true;
    this.resolution = resolution;
    this.renderTarget = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.renderTarget.texture.name = 'Sandstrike.AO';
    this.material = new THREE.ShaderMaterial({
      name: 'SSAOShader',
      // The kernel uniform array is fixed at AO_MAX_SAMPLES; a preset asking for
      // more would read out of bounds, so clamp the define here.
      defines: { AO_SAMPLES: Math.min(samples, AO_MAX_SAMPLES) },
      uniforms: {
        tDepth: { value: null },
        uProjection: { value: new THREE.Matrix4() },
        uProjectionInverse: { value: new THREE.Matrix4() },
        uFullSize: { value: new THREE.Vector2(1280, 720) },
        uDepthInvSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uKernel: { value: createAOKernel(samples) },
        uRadius: { value: radius },
        uBias: { value: bias },
        uLinearDepth: { value: 0 },
      },
      vertexShader: AO_VERTEX_SHADER,
      fragmentShader: SSAO_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this.linearDepthTexture = null;
    this.linearDepthSize = new THREE.Vector2(640, 360);
  }

  setSize(width, height) {
    const [w, h] = cappedHalfSize(width, height, this.resolution, 960);
    if (this.renderTarget.width !== w || this.renderTarget.height !== h) {
      this.renderTarget.setSize(w, h);
    }
    this.material.uniforms.uFullSize.value.set(
      Math.max(1, Math.round(width)),
      Math.max(1, Math.round(height))
    );
  }

  render(renderer, writeBuffer, readBuffer) {
    const useLinear = !!this.linearDepthTexture;
    const depthTexture = useLinear ? this.linearDepthTexture : (this.depthTexture || readBuffer.depthTexture);
    if (!depthTexture) return;
    const u = this.material.uniforms;
    u.tDepth.value = depthTexture;
    u.uLinearDepth.value = useLinear ? 1 : 0;
    if (useLinear) {
      u.uDepthInvSize.value.set(1 / Math.max(1, this.linearDepthSize.x), 1 / Math.max(1, this.linearDepthSize.y));
    } else {
      u.uDepthInvSize.value.set(1 / Math.max(1, u.uFullSize.value.x), 1 / Math.max(1, u.uFullSize.value.y));
    }
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderTarget);
    this.fsQuad.render(renderer);
    renderer.autoClear = prevAutoClear;
  }

  dispose() {
    this.renderTarget.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

/**
 * Blurs the half-res AO factor with a depth-aware kernel, then multiplies it
 * into the HDR colour. Reads scene depth from the buffer `RenderPass` just
 * rendered into, so it stays correct no matter which ping-pong target the
 * composer is currently using.
 */
export class AOCompositePass extends Pass {
  constructor({ radius, strength }) {
    super();
    this.needsSwap = true;
    this.clear = false;
    this.aoPass = null;
    // 1x1 white stand-ins: sampled depth 1 = "sky", i.e. an exact passthrough
    // if the depth or AO texture is unavailable for a frame.
    this._fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    this._fallback.needsUpdate = true;
    this.material = new THREE.ShaderMaterial({
      name: 'AOCompositeShader',
      uniforms: {
        tDiffuse: { value: null },
        tAO: { value: this._fallback },
        tDepth: { value: this._fallback },
        uProjectionInverse: { value: new THREE.Matrix4() },
        uAOInvSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uRadius: { value: radius },
        uStrength: { value: strength },
        uLinearDepth: { value: 0 },
      },
      vertexShader: AO_VERTEX_SHADER,
      fragmentShader: AO_COMPOSITE_FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this.linearDepthTexture = null;
  }

  render(renderer, writeBuffer, readBuffer) {
    const aoTarget = this.aoPass?.renderTarget ?? null;
    const uniforms = this.material.uniforms;
    const useLinear = !!this.linearDepthTexture;
    uniforms.tDiffuse.value = readBuffer.texture;
    uniforms.tDepth.value = useLinear ? this.linearDepthTexture : (this.depthTexture || readBuffer.depthTexture || this._fallback);
    uniforms.uLinearDepth.value = useLinear ? 1 : 0;
    uniforms.tAO.value = aoTarget ? aoTarget.texture : this._fallback;
    if (aoTarget) {
      uniforms.uAOInvSize.value.set(1 / Math.max(1, aoTarget.width), 1 / Math.max(1, aoTarget.height));
    }
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear(renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil);
    }
    this.fsQuad.render(renderer);
  }

  dispose() {
    this._fallback.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

/**
 * Facade that owns the AO pair the same way `TemporalAA` owns its passes: one
 * place for the quality budget, the enable flag, sizing and the per-frame
 * camera matrices.
 */
export class AmbientOcclusion {
  /**
   * @param {object} opts
   * @param {{samples:number,resolution:number,radius:number,bias:number,strength:number}} opts.budget
   * @param {boolean} [opts.enabled=true]
   */
  constructor({ budget, enabled = true }) {
    this.budget = budget;
    this.enabled = enabled !== false;
    this.ssao = budget.samples > 0 ? new SSAOPass(budget) : null;
    this.composite = this.ssao ? new AOCompositePass(budget) : null;
    if (this.composite) this.composite.aoPass = this.ssao;
    this.passes = [this.ssao, this.composite].filter(Boolean);
    this.setEnabled(this.enabled);
  }

  get supported() {
    return !!this.ssao;
  }

  get active() {
    return this.enabled && !!this.ssao;
  }

  setEnabled(enabled) {
    this.enabled = enabled !== false;
    for (const pass of this.passes) pass.enabled = this.active;
    return this.active;
  }

  setSize(width, height) {
    for (const pass of this.passes) pass.setSize(width, height);
  }

  /** Push the camera matrices the reconstruction needs; call once per frame. */
  prepare({ projection, projectionInverse }) {
    if (!this.ssao) return;
    this.ssao.material.uniforms.uProjection.value.copy(projection);
    this.ssao.material.uniforms.uProjectionInverse.value.copy(projectionInverse);
    this.composite.material.uniforms.uProjectionInverse.value.copy(projectionInverse);
  }

  dispose() {
    for (const pass of this.passes) pass.dispose();
    this.ssao = null;
    this.composite = null;
    this.passes = [];
  }
}
