/**
 * Screen-space reflections (SSR) as an engine capability.
 *
 * There is no G-buffer in this renderer, so the pass rebuilds what it needs
 * from the depth buffer exactly like SSAO does: view-space position from
 * `uInvProjection`, view-space normal from the position derivatives, then the
 * reflection ray is marched in *view space* and projected per step. A hit is
 * the first step whose screen-space depth is in front of the ray but still
 * within `thickness` of it.
 *
 * It runs on the HDR colour right before the temporal resolve, so TAA averages
 * the (necessarily noisy) reflection instead of letting it crawl. That also
 * means the pass only ever sees shaded opaque pixels — the sky and the weapon
 * are not in the chain at that point.
 *
 * This is a screen-space effect: surfaces that leave the frame, or are hidden
 * behind another object on screen, have no reflection. The fade at the screen
 * border and the roughness bias are what keep that from reading as a bug.
 */

import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import * as THREE from 'three';
import { cappedHalfSize } from './ss-prep.js';
import { SSRReflectivityMask } from './ssr-mask.js';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform sampler2D tDiffuse;
  uniform sampler2D tDepth;
  uniform sampler2D tReflectivity;
  uniform float uHasReflectivityMask;
  uniform mat4 uProjection;
  uniform mat4 uInvProjection;
  uniform mat4 uViewMatrix;
  uniform vec2 uTexel;
  uniform vec2 uDepthInvSize;
  uniform float uNear;
  uniform float uFar;
  uniform float uStrength;
  uniform float uMaxDistance;
  uniform float uThickness;
  uniform float uSteps;
  uniform float uEdgeFade;
  uniform float uMinRoughness;
  uniform float uLinearDepth;

  float sampleViewZ(vec2 uv) {
    float raw = texture2D(tDepth, uv).x;
    if (uLinearDepth > 0.5) return raw;
    if (raw >= 0.99999) return 1.0;
    float ndc = raw * 2.0 - 1.0;
    return (uInvProjection[2][2] * ndc + uInvProjection[3][2]) /
           (uInvProjection[2][3] * ndc + uInvProjection[3][3]);
  }

  vec3 viewPosFromZ(vec2 uv, float z) {
    vec2 ndc = uv * 2.0 - 1.0;
    return vec3(
      (ndc.x + uProjection[2][0]) * (-z) / uProjection[0][0],
      (ndc.y + uProjection[2][1]) * (-z) / uProjection[1][1],
      z
    );
  }

  void main() {
    // Reject matte/rough pixels (sand, adobe, stone, wood, grass, foliage) up front
    // before computing normals or marching a single ray.
    float reflMask = 1.0;
    float gloss = 0.7;
    if (uHasReflectivityMask > 0.5) {
      vec2 rm = texture2D(tReflectivity, vUv).rg;
      reflMask = rm.r;
      gloss = rm.g;
      if (reflMask < 0.02) { gl_FragColor = vec4(0.0); return; }
    }

    float centerZ = sampleViewZ(vUv);
    // Sky / clear: nothing to reflect and nothing to reflect *onto*.
    if (centerZ >= 0.0) { gl_FragColor = vec4(0.0); return; }

    vec3 p = viewPosFromZ(vUv, centerZ);
    // Reconstruct normal from 4-tap min-depth-difference instead of dFdx/dFdy:
    // eliminates 2x2 quad normal explosions at silhouettes and grazing staircase speckles.
    float zL = sampleViewZ(vUv - vec2(uDepthInvSize.x, 0.0));
    float zR = sampleViewZ(vUv + vec2(uDepthInvSize.x, 0.0));
    float zD = sampleViewZ(vUv - vec2(0.0, uDepthInvSize.y));
    float zU = sampleViewZ(vUv + vec2(0.0, uDepthInvSize.y));
    float dL = zL < 0.0 ? abs(centerZ - zL) : 1e9;
    float dR = zR < 0.0 ? abs(zR - centerZ) : 1e9;
    float dD = zD < 0.0 ? abs(centerZ - zD) : 1e9;
    float dU = zU < 0.0 ? abs(zU - centerZ) : 1e9;
    float maxStep = max(0.08, -centerZ * 0.12);
    if (min(dL, dR) > maxStep || min(dD, dU) > maxStep) {
      gl_FragColor = vec4(0.0);
      return;
    }
    vec3 dx = dR < dL
      ? (viewPosFromZ(vUv + vec2(uDepthInvSize.x, 0.0), zR) - p)
      : (p - viewPosFromZ(vUv - vec2(uDepthInvSize.x, 0.0), zL));
    vec3 dy = dU < dD
      ? (viewPosFromZ(vUv + vec2(0.0, uDepthInvSize.y), zU) - p)
      : (p - viewPosFromZ(vUv - vec2(0.0, uDepthInvSize.y), zD));
    vec3 rawN = cross(dx, dy);
    float len2 = dot(rawN, rawN);
    if (len2 <= 1e-12) { gl_FragColor = vec4(0.0); return; }
    vec3 n = rawN * inversesqrt(len2);
    vec3 v = normalize(p);
    // Facing away from the viewer (backfaces, cards): skip, the normal is unstable.
    if (dot(n, v) > 0.0) n = -n;

    vec3 r = reflect(v, n);
    // Rays pointing straight back toward the viewer cannot hit screen-space surfaces.
    if (r.z > 0.25 || dot(n, r) < 0.04) { gl_FragColor = vec4(0.0); return; }

    float ndotv = clamp(dot(-v, n), 0.0, 1.0);
    // Fade razor-thin grazing silhouettes so depth quantization cannot speckle.
    float grazingSafe = smoothstep(0.04, 0.16, ndotv);
    float f1 = 1.0 - ndotv;
    float f2 = f1 * f1;
    float gloss2 = gloss * gloss;
    // Physically-inspired Fresnel: smooth water / chrome get stronger base F0
    // and higher reflection cap; brushed metal stays restrained and natural.
    float f0 = mix(0.04, 0.28, gloss2);
    float fresnel = f0 + (1.0 - f0) * f2 * f2;
    float maxAlpha = mix(0.22, 0.52, gloss2);
    float weight = min(maxAlpha, fresnel * uStrength * (0.45 + 0.75 * gloss)) * reflMask * grazingSafe;
    if (weight < 0.008) { gl_FragColor = vec4(0.0); return; }

    vec3 origin = p + n * max(0.05, -centerZ * 0.01);
    float stepLen = uMaxDistance / max(1.0, uSteps);
    vec3 stepVec = normalize(r) * stepLen;
    vec3 march = origin;

    vec2 hitUv = vUv;
    float hitMask = 0.0;
    float travelled = 0.0;

    for (int i = 0; i < 64; i++) {
      if (float(i) >= uSteps) break;
      march += stepVec;
      travelled += stepLen;

      vec4 clip = uProjection * vec4(march, 1.0);
      if (clip.w <= 0.0) break;
      vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;

      float sceneZ = sampleViewZ(uv);
      if (sceneZ >= 0.0) continue;
      float delta = sceneZ - march.z;
      // The ray is behind the surface by less than the thickness: it is the
      // surface we hit. A large delta means the ray passed through geometry
      // (screen-space occluders have no back side), so keep marching.
      if (delta > 0.02 && delta < uThickness) {
        hitUv = uv;
        hitMask = 1.0;
        break;
      }
    }

    if (hitMask <= 0.0) { gl_FragColor = vec4(0.0); return; }

    vec3 hit = texture2D(tDiffuse, hitUv).rgb;
    // Soft-clamp HDR hit radiance so hit-flashes, tracers and fire sparks cannot
    // explode into bright white dots or glowing mirror ghosts.
    float hitLum = dot(hit, vec3(0.2126, 0.7152, 0.0722));
    hit *= min(1.0, 1.35 / max(hitLum, 1e-4));

    vec2 edge = smoothstep(vec2(0.0), vec2(uEdgeFade), hitUv) *
                smoothstep(vec2(0.0), vec2(uEdgeFade), 1.0 - hitUv);
    float edgeFade = edge.x * edge.y;
    float nearFade = smoothstep(0.0, stepLen * 1.5, travelled);
    float distFade = 1.0 - clamp(travelled / max(uMaxDistance, 0.001), 0.0, 1.0);
    float fade = edgeFade * nearFade * mix(0.28, 1.0, distFade);
    float alpha = clamp(weight * fade * uMinRoughness, 0.0, maxAlpha);
    gl_FragColor = vec4(hit * alpha, alpha);
  }
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tRefl;

  void main() {
    vec4 c = texture2D(tRefl, vUv);
    // Most pixels (sky, vertical matte walls, grass/foliage) have zero SSR;
    // discarding skips the full-res RGBA16F framebuffer read-modify-write blend.
    if (c.a < 0.002) discard;
    gl_FragColor = c;
  }
`;

/** Screen-space reflections (half-res trace + alpha-blended composite). */
export class SSRPass extends Pass {
  constructor({
    strength = 0.55,
    maxDistance = 24,
    thickness = 0.9,
    steps = 24,
    edgeFade = 0.12,
    roughness = 1,
    resolution = 0.5,
  } = {}) {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.resolution = resolution;
    this.depthTexture = null;
    this.linearDepthTexture = null;
    this.linearDepthSize = new THREE.Vector2(640, 360);
    this.halfColorTexture = null;
    this.scene = null;
    this.camera = null;
    this.mask = new SSRReflectivityMask({ scale: resolution, maxDim: 960 });
    this.rt = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.rt.texture.name = 'Sandstrike.SSR';
    this.material = new THREE.ShaderMaterial({
      name: 'SandstrikeSSR',
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        tReflectivity: { value: this.mask.texture },
        uHasReflectivityMask: { value: 0 },
        uProjection: { value: new THREE.Matrix4() },
        uInvProjection: { value: new THREE.Matrix4() },
        uViewMatrix: { value: new THREE.Matrix4() },
        uTexel: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uDepthInvSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uNear: { value: 0.04 },
        uFar: { value: 420 },
        uStrength: { value: strength },
        uMaxDistance: { value: maxDistance },
        uThickness: { value: thickness },
        uSteps: { value: steps },
        uEdgeFade: { value: edgeFade },
        uMinRoughness: { value: roughness },
        uLinearDepth: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.compositeMaterial = new THREE.ShaderMaterial({
      name: 'SandstrikeSSRComposite',
      uniforms: {
        tRefl: { value: this.rt.texture },
      },
      vertexShader: VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
    this.enabled = true;
  }

  setSize(width, height) {
    const [w, h] = cappedHalfSize(width, height, this.resolution, 960);
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    this.mask.setSize(width, height);
    this.material.uniforms.uTexel.value.set(1 / w, 1 / h);
  }

  /** @param {{projection: THREE.Matrix4, invProjection: THREE.Matrix4, viewMatrix: THREE.Matrix4, near: number, far: number}} frame */
  prepare(frame) {
    const u = this.material.uniforms;
    u.uProjection.value.copy(frame.projection);
    u.uInvProjection.value.copy(frame.invProjection);
    u.uViewMatrix.value.copy(frame.viewMatrix);
    u.uNear.value = frame.near;
    u.uFar.value = frame.far;
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms;
    const useLinear = !!this.linearDepthTexture;
    // Render the half-res PBR glossy material mask so only smooth/metallic/wet
    // surfaces receive SSR (never dry desert sand, stone, wood, grass, or dirt).
    let useMask = false;
    if (this.scene && this.camera) {
      const glossyDraws = this.mask.render(
        renderer,
        this.scene,
        this.camera,
        useLinear ? this.linearDepthTexture : null
      );
      if (glossyDraws === 0) return;
      useMask = true;
    }

    u.tDiffuse.value = this.halfColorTexture || readBuffer.texture;
    u.tDepth.value = useLinear ? this.linearDepthTexture : (this.depthTexture || readBuffer.depthTexture || this._fallbackDepth());
    u.tReflectivity.value = this.mask.texture;
    u.uHasReflectivityMask.value = useMask ? 1 : 0;
    u.uLinearDepth.value = useLinear ? 1 : 0;
    if (useLinear) {
      const dw = Math.max(1, this.linearDepthSize.x);
      const dh = Math.max(1, this.linearDepthSize.y);
      u.uDepthInvSize.value.set(1 / dw, 1 / dh);
    } else {
      u.uDepthInvSize.value.set(1 / Math.max(1, readBuffer.width), 1 / Math.max(1, readBuffer.height));
    }
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.rt);
    this.fsQuad.render(renderer);

    this.compositeMaterial.uniforms.tRefl.value = this.rt.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    this.compositeQuad.render(renderer);
    renderer.autoClear = prevAutoClear;
  }

  _fallbackDepth() {
    if (!this._fallback) {
      this._fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
      this._fallback.needsUpdate = true;
    }
    return this._fallback;
  }

  dispose() {
    this._fallback?.dispose();
    this.mask.dispose();
    this.rt.dispose();
    this.material.dispose();
    this.compositeMaterial.dispose();
    this.fsQuad.dispose();
    this.compositeQuad.dispose();
  }
}
