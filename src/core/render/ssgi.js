/**
 * Screen-space global illumination (one-bounce diffuse indirect) as an engine
 * capability.
 *
 * Same reconstruction as SSR: there is no G-buffer, so the pass rebuilds the
 * view-space position from `uInvProjection` and the view-space normal from the
 * position derivatives, then marches a cosine-weighted hemisphere of short
 * rays in *view space*, projecting each sample. A hit is a step whose scene
 * depth sits just in front of the ray sample but within a thin band of it —
 * that is the surface the bounce is coming off.
 *
 * The defaults are tiny on purpose (4 rays x 8 steps, one depth tap each): the
 * pass is not a GI solution, it is the cheap colour bleed that keeps unlit
 * corners from reading as black paint. The output is noisy by construction and
 * that is fine — it runs on the HDR colour right before the temporal resolve,
 * so TAA is the denoiser. Never "fix" it with a blur here; a blur would smear
 * the bounce across the silhouettes the depth test already rejected, and the
 * temporal history would then never converge.
 *
 * Screen space bounds it: light from off-frame, or from behind an occluder, is
 * simply missing. `uIntensity` stays low and the per-hit contribution fades out
 * at the frame border, so the effect degrades to nothing instead of popping as
 * the camera turns.
 */

import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import * as THREE from 'three';
import { cappedHalfSize } from './ss-prep.js';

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
  uniform mat4 uProjection;
  uniform mat4 uInvProjection;
  uniform vec2 uTexel;
  uniform vec2 uDepthInvSize;
  uniform float uNear;
  uniform float uFar;
  uniform float uIntensity;
  uniform float uRadius;
  uniform float uSteps;
  uniform float uRays;
  uniform float uEdgeFade;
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
    float centerZ = sampleViewZ(vUv);
    // Sky / clear: no surface to bounce light off and none to receive it.
    if (centerZ >= 0.0) { gl_FragColor = vec4(0.0); return; }

    vec3 p = viewPosFromZ(vUv, centerZ);
    // Reconstruct normal from 4-tap min-depth-difference on the linear depth map:
    // eliminates 2x2 quad silhouette explosions and grazing staircase speckles.
    float zL = sampleViewZ(vUv - vec2(uDepthInvSize.x, 0.0));
    float zR = sampleViewZ(vUv + vec2(uDepthInvSize.x, 0.0));
    float zD = sampleViewZ(vUv - vec2(0.0, uDepthInvSize.y));
    float zU = sampleViewZ(vUv + vec2(0.0, uDepthInvSize.y));
    float dL = zL < 0.0 ? abs(centerZ - zL) : 1e9;
    float dR = zR < 0.0 ? abs(zR - centerZ) : 1e9;
    float dD = zD < 0.0 ? abs(centerZ - zD) : 1e9;
    float dU = zU < 0.0 ? abs(zU - centerZ) : 1e9;
    float maxStep = max(0.08, -centerZ * 0.14);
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
    // Facing away from the viewer (backfaces, foliage cards): flip, the raw
    // derivative normal is unstable there.
    if (dot(n, p) > 0.0) n = -n;

    // Fade out at sharp grazing angles (crate sides, steep silhouette edges)
    // where screen-space depth marches self-intersect into noisy dots.
    float viewAlign = clamp(dot(normalize(-p), n), 0.0, 1.0);
    float grazing = smoothstep(0.12, 0.42, viewAlign);
    if (grazing < 0.01) { gl_FragColor = vec4(0.0); return; }

    // Per-pixel rotation so neighbouring pixels do not trace the same rays;
    // the bilateral upsample + temporal resolve averages the staggered set.
    float seed = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 tangent = normalize(cross(n, abs(n.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 bitangent = cross(n, tangent);

    vec3 accum = vec3(0.0);
    float invSteps = 1.0 / max(1.0, uSteps);
    float stepDist = uRadius * invSteps;
    float bias = max(0.05, -centerZ * 0.012);

    // 8 is the compile-time cap; uRays is what the quality tier asks for.
    for (int i = 0; i < 8; i++) {
      if (float(i) >= uRays) break;

      // Cosine-weighted hemisphere point: golden-angle azimuth, sqrt radius
      // distribution. Already unit length, so the radius step is the whole
      // scale and no normalize() is needed here.
      float a = (float(i) + seed) * 2.399963;
      float r = sqrt((float(i) + 0.5) / uRays);
      float z = sqrt(max(0.0, 1.0 - r * r));
      vec3 dir = tangent * (cos(a) * r) + bitangent * (sin(a) * r) + n * z;

      // Offset off the surface: the centre texel is its own worst occluder.
      vec3 march = p + n * bias;
      vec3 stride = dir * stepDist;

      for (int j = 0; j < 32; j++) {
        if (float(j) >= uSteps) break;
        march += stride;

        vec4 clip = uProjection * vec4(march, 1.0);
        if (clip.w <= 0.0) break;
        vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;

        float sceneZ = sampleViewZ(uv);
        if (sceneZ >= 0.0) continue;
        // In front of the sample by a hair (occluder, not the ray itself) and
        // within a thin band: a large gap means the ray slipped *through*
        // geometry, because screen-space occluders have no back side.
        if (sceneZ > march.z + 0.03 && sceneZ < march.z + 0.75) {
          // Fade the bounce out towards the frame border: those hits are the
          // ones the missing off-screen geometry would have replaced.
          float edge = smoothstep(0.0, uEdgeFade, uv.x) * smoothstep(0.0, uEdgeFade, 1.0 - uv.x)
                     * smoothstep(0.0, uEdgeFade, uv.y) * smoothstep(0.0, uEdgeFade, 1.0 - uv.y);
          // Clamp HDR bounce radiance so specular glints/tracers never firefly.
          vec3 hitCol = texture2D(tDiffuse, uv).rgb;
          float hitLum = dot(hitCol, vec3(0.2126, 0.7152, 0.0722));
          hitCol *= min(1.0, 1.0 / max(hitLum, 1e-4));
          // One bounce per ray, faded with travel.
          accum += hitCol * (1.0 - float(j) * invSteps) * edge;
          break;
        }
      }
    }

    // Divide by total rays (hemisphere Monte Carlo estimator), not by hit count:
    // dividing by hits turns a single grazing hit into 100% hemisphere bounce noise.
    vec3 rawBounce = accum / max(1.0, uRays);
    float bLum = dot(rawBounce, vec3(0.2126, 0.7152, 0.0722));
    rawBounce = mix(vec3(bLum), rawBounce, 0.55);
    // Modulate bounce by an estimate of the receiving surface's albedo so dark wood
    // crates never pick up neon-green glow from adjacent grass.
    vec3 base = texture2D(tDiffuse, vUv).rgb;
    vec3 receiverAlbedo = mix(vec3(0.14), clamp(base, vec3(0.04), vec3(0.75)), 0.75);
    vec3 bounce = min(rawBounce * receiverAlbedo * (uIntensity * 0.55 * grazing), vec3(0.22));
    gl_FragColor = vec4(bounce, 1.0);
  }
`;

const BILATERAL_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tBounce;
  uniform sampler2D tDepth;
  uniform vec2 uBounceInvSize;
  uniform float uHasLinearDepth;

  void main() {
    if (uHasLinearDepth < 0.5) {
      gl_FragColor = vec4(texture2D(tBounce, vUv).rgb, 1.0);
      return;
    }
    float centerZ = texture2D(tDepth, vUv).x;
    if (centerZ >= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

    // Depth-aware 5-tap bilateral denoise at GI resolution (~15x fewer pixels
    // than full-res): removes the 3-ray dither without bleeding across edges.
    float invTol = 1.0 / max(0.3, -centerZ * 0.09);
    vec3 sum = texture2D(tBounce, vUv).rgb * 0.32;
    float wSum = 0.32;
    vec2 o0 = vec2(-uBounceInvSize.x, -uBounceInvSize.y);
    vec2 o1 = vec2( uBounceInvSize.x, -uBounceInvSize.y);
    vec2 o2 = vec2(-uBounceInvSize.x,  uBounceInvSize.y);
    vec2 o3 = vec2( uBounceInvSize.x,  uBounceInvSize.y);

    float z0 = texture2D(tDepth, vUv + o0).x;
    float d0 = z0 < 0.0 ? abs(z0 - centerZ) * invTol : 10.0;
    float w0 = 0.17 * exp(-d0 * d0 * 2.4);
    sum += texture2D(tBounce, vUv + o0).rgb * w0; wSum += w0;

    float z1 = texture2D(tDepth, vUv + o1).x;
    float d1 = z1 < 0.0 ? abs(z1 - centerZ) * invTol : 10.0;
    float w1 = 0.17 * exp(-d1 * d1 * 2.4);
    sum += texture2D(tBounce, vUv + o1).rgb * w1; wSum += w1;

    float z2 = texture2D(tDepth, vUv + o2).x;
    float d2 = z2 < 0.0 ? abs(z2 - centerZ) * invTol : 10.0;
    float w2 = 0.17 * exp(-d2 * d2 * 2.4);
    sum += texture2D(tBounce, vUv + o2).rgb * w2; wSum += w2;

    float z3 = texture2D(tDepth, vUv + o3).x;
    float d3 = z3 < 0.0 ? abs(z3 - centerZ) * invTol : 10.0;
    float w3 = 0.17 * exp(-d3 * d3 * 2.4);
    sum += texture2D(tBounce, vUv + o3).rgb * w3; wSum += w3;

    gl_FragColor = vec4(sum / max(wSum, 1e-4), 1.0);
  }
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tBounce;

  void main() {
    vec3 b = texture2D(tBounce, vUv).rgb;
    // Skip sky and zero-bounce pixels so we avoid RGBA16F read-modify-write bandwidth.
    if (b.r + b.g + b.b < 0.002) discard;
    gl_FragColor = vec4(b, 1.0);
  }
`;

/** One-bounce diffuse screen-space GI (quarter/downsampled trace + additive composite). */
export class SSGIPass extends Pass {
  constructor({
    intensity = 0.6,
    radius = 7,
    steps = 8,
    rays = 4,
    edgeFade = 0.1,
    resolution = 0.35,
  } = {}) {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.resolution = resolution;
    this.depthTexture = null;
    this.linearDepthTexture = null;
    this.linearDepthSize = new THREE.Vector2(640, 360);
    this.halfColorTexture = null;
    const rtOpts = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    };
    this.rt = new THREE.WebGLRenderTarget(2, 2, rtOpts);
    this.rt.texture.name = 'Sandstrike.SSGI';
    this.blurRt = new THREE.WebGLRenderTarget(2, 2, rtOpts);
    this.blurRt.texture.name = 'Sandstrike.SSGI.blur';
    this.material = new THREE.ShaderMaterial({
      name: 'SandstrikeSSGI',
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: null },
        uProjection: { value: new THREE.Matrix4() },
        uInvProjection: { value: new THREE.Matrix4() },
        uNear: { value: 0.04 },
        uFar: { value: 420 },
        uTexel: { value: new THREE.Vector2(1 / 512, 1 / 288) },
        uDepthInvSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uIntensity: { value: intensity },
        uRadius: { value: radius },
        uSteps: { value: steps },
        uRays: { value: rays },
        uEdgeFade: { value: edgeFade },
        uLinearDepth: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.blurMaterial = new THREE.ShaderMaterial({
      name: 'SandstrikeSSGIBlur',
      uniforms: {
        tBounce: { value: this.rt.texture },
        tDepth: { value: null },
        uBounceInvSize: { value: new THREE.Vector2(1 / 512, 1 / 288) },
        uHasLinearDepth: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: BILATERAL_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.compositeMaterial = new THREE.ShaderMaterial({
      name: 'SandstrikeSSGIComposite',
      uniforms: {
        tBounce: { value: this.blurRt.texture },
      },
      vertexShader: VERTEX,
      fragmentShader: COMPOSITE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this.blurQuad = new FullScreenQuad(this.blurMaterial);
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
    this.enabled = true;
  }

  setSize(width, height) {
    const [w, h] = cappedHalfSize(width, height, this.resolution, 512);
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    if (this.blurRt.width !== w || this.blurRt.height !== h) this.blurRt.setSize(w, h);
    this.material.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.blurMaterial.uniforms.uBounceInvSize.value.set(1 / w, 1 / h);
  }

  /** @param {{projection: THREE.Matrix4, invProjection: THREE.Matrix4, near: number, far: number}} frame */
  prepare(frame) {
    const u = this.material.uniforms;
    u.uProjection.value.copy(frame.projection);
    u.uInvProjection.value.copy(frame.invProjection);
    u.uNear.value = frame.near;
    u.uFar.value = frame.far;
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms;
    const useLinear = !!this.linearDepthTexture;
    u.tDiffuse.value = this.halfColorTexture || readBuffer.texture;
    u.tDepth.value = useLinear ? this.linearDepthTexture : (this.depthTexture || readBuffer.depthTexture || this._fallbackDepth());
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

    const bu = this.blurMaterial.uniforms;
    bu.tBounce.value = this.rt.texture;
    bu.tDepth.value = useLinear ? this.linearDepthTexture : this._fallbackDepth();
    bu.uHasLinearDepth.value = useLinear ? 1 : 0;
    renderer.setRenderTarget(this.blurRt);
    this.blurQuad.render(renderer);

    this.compositeMaterial.uniforms.tBounce.value = this.blurRt.texture;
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
    this.rt.dispose();
    this.blurRt.dispose();
    this.material.dispose();
    this.blurMaterial.dispose();
    this.compositeMaterial.dispose();
    this.fsQuad.dispose();
    this.blurQuad.dispose();
    this.compositeQuad.dispose();
  }
}
