/**
 * TAA resolve: reprojection + neighbourhood clipping + history blend.
 *
 * Reprojection has two sources, chosen per pixel:
 *   - pixels covered by the velocity pass use its motion vector (moving objects
 *     and wind-deformed vegetation);
 *   - everything else is static geometry, so the camera-relative reprojection
 *     of the depth buffer is exact and needs no extra pass.
 *
 * Previous-frame depth rejects disocclusions before history is sampled. Colour
 * clipping limits the influence of history on surfaces whose shading changed.
 */

import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import * as THREE from 'three';

export const TemporalResolveShader = {
  name: 'SandstrikeTemporalResolve',
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    tVelocity: { value: null },
    tHistory: { value: null },
    tPrevDepth: { value: null },
    uHasPrevDepth: { value: 0 },
    uInvViewProj: { value: new THREE.Matrix4() },
    uPrevViewProj: { value: new THREE.Matrix4() },
    uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uJitterDelta: { value: new THREE.Vector2() },
    uBlend: { value: 0.2 },
    uReset: { value: 1 },
    uVelocityValid: { value: 0 },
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
    uniform sampler2D tVelocity;
    uniform sampler2D tHistory;
    uniform sampler2D tPrevDepth;
    uniform float uHasPrevDepth;
    uniform mat4 uInvViewProj;
    uniform mat4 uPrevViewProj;
    uniform vec2 uTexel;
    uniform vec2 uJitterDelta;
    uniform float uBlend;
    uniform float uReset;
    uniform float uVelocityValid;

    // RGB <-> YCoCg: clipping in luma/chroma keeps hue stable on saturated
    // vegetation instead of desaturating the history toward grey.
    vec3 rgbToYCoCg(vec3 c) {
      return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b,
                  0.5 * c.r - 0.5 * c.b,
                  -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
    }
    vec3 yCoCgToRgb(vec3 c) {
      float t = c.x - c.z;
      return vec3(t + c.y, c.x + c.z, t - c.y);
    }

    // Five bilinear reads reconstruct the Catmull–Rom cross. Using the cubic
    // kernel here preserves detail across successive subpixel reprojections.
    vec3 sampleHistory(vec2 center, vec2 f) {
      vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
      vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
      vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
      vec2 w3 = f * f * (-0.5 + 0.5 * f);
      vec2 innerWeight = w1 + w2;
      vec2 innerUv = (center + w2 / innerWeight) * uTexel;
      vec2 lowUv = (center - 1.0) * uTexel;
      vec2 highUv = (center + 2.0) * uTexel;
      float left = w0.x * innerWeight.y;
      float right = w3.x * innerWeight.y;
      float bottom = innerWeight.x * w0.y;
      float top = innerWeight.x * w3.y;
      float middle = innerWeight.x * innerWeight.y;
      vec3 color = texture2D(tHistory, innerUv).rgb * middle;
      color += texture2D(tHistory, vec2(lowUv.x, innerUv.y)).rgb * left;
      color += texture2D(tHistory, vec2(highUv.x, innerUv.y)).rgb * right;
      color += texture2D(tHistory, vec2(innerUv.x, lowUv.y)).rgb * bottom;
      color += texture2D(tHistory, vec2(innerUv.x, highUv.y)).rgb * top;
      return color / (middle + left + right + bottom + top);
    }

    float depthError(vec2 uv, float expected) {
      return abs(texture2D(tPrevDepth, uv).r - expected);
    }

    void main() {
      vec3 current = texture2D(tDiffuse, vUv).rgb;
      gl_FragColor = vec4(current, 1.0);
      if (uReset > 0.5) return;

      vec4 velocity = uVelocityValid > 0.5 ? texture2D(tVelocity, vUv) : vec4(0.0);
      vec2 prevUv = vUv + velocity.xy;
      float expectedPrevDepth = velocity.b;
      if (velocity.a < 0.5) {
        float depth = texture2D(tDepth, vUv).r;
        vec4 world = uInvViewProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec4 prevClip = uPrevViewProj * (world / world.w);
        if (prevClip.w <= 0.0) return;
        prevUv = prevClip.xy / prevClip.w * 0.5 + 0.5;
        expectedPrevDepth = log2(prevClip.w);
      }
      if (any(lessThanEqual(prevUv, vec2(0.0))) || any(greaterThanEqual(prevUv, vec2(1.0)))) return;

      vec2 pixel = prevUv / uTexel;
      vec2 center = floor(pixel - 0.5) + 0.5;
      vec2 fraction = pixel - center;
      vec2 nearestUv = (floor(pixel) + 0.5) * uTexel;
      bool filterHistory = true;
      if (uHasPrevDepth > 0.5) {
        // Both depths are measured in the previous camera's view. The log
        // tolerance allows a small proportional error plus a near-field bias.
        float tolerance = log2(1.02 + 0.04 / exp2(expectedPrevDepth));
        if (depthError(nearestUv, expectedPrevDepth) > tolerance) return;
        // At a depth edge, keep the colour tap on the validated texel. Letting
        // a neighbouring surface pass the test would reintroduce its colour.
        vec2 other = (center + (1.0 - step(0.5, fraction))) * uTexel;
        filterHistory = depthError(vec2(other.x, nearestUv.y), expectedPrevDepth) <= tolerance &&
                        depthError(vec2(nearestUv.x, other.y), expectedPrevDepth) <= tolerance &&
                        depthError(other, expectedPrevDepth) <= tolerance;
      }
      vec3 historySample = filterHistory
        ? sampleHistory(center, fraction)
        : texture2D(tHistory, nearestUv).rgb;

      vec3 m1 = vec3(0.0);
      vec3 m2 = vec3(0.0);
      vec3 low = rgbToYCoCg(current);
      vec3 high = low;
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec3 s = rgbToYCoCg(texture2D(tDiffuse, vUv + vec2(float(x), float(y)) * uTexel).rgb);
          m1 += s;
          m2 += s * s;
          low = min(low, s);
          high = max(high, s);
        }
      }
      // Real motion includes camera motion, which is also present when depth
      // supplied the reprojection. Removing jitter keeps a still view stable.
      float motion = length((prevUv - vUv - uJitterDelta) / uTexel);
      vec3 mean = m1 / 9.0;
      vec3 sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));
      // Tighten variance clipping under motion so moving objects, tracers and
      // shadows cannot leave ghost trails while keeping still frames smooth.
      float gamma = mix(1.25, 0.85, smoothstep(0.5, 4.0, motion));
      vec3 extent = sigma * gamma + vec3(0.01);
      vec3 history = yCoCgToRgb(clamp(rgbToYCoCg(historySample),
                                    max(low, mean - extent), min(high, mean + extent)));

      float weight = mix(uBlend, 0.95, smoothstep(0.2, 6.0, motion));
      gl_FragColor = vec4(max(mix(history, current, weight), vec3(0.0)), 1.0);
    }
  `,
};

/** Resolve pass: reads the scene colour + velocity + depth, writes directly to the next history buffer. */
export class TemporalResolvePass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.historyTarget = null;
    this.historyWriteTarget = null;
    this.material = new THREE.ShaderMaterial({
      name: TemporalResolveShader.name,
      uniforms: THREE.UniformsUtils.clone(TemporalResolveShader.uniforms),
      vertexShader: TemporalResolveShader.vertexShader,
      fragmentShader: TemporalResolveShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    this.resetNeeded = true;
    this.blend = 0.2;
  }

  reset() {
    this.resetNeeded = true;
  }

  setSize(width, height) {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    this.material.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.historyTarget?.setSize(w, h);
    this.historyWriteTarget?.setSize(w, h);
  }

  /**
   * @param {object} frame
   * @param {THREE.Matrix4} frame.invViewProj inverse of this frame's jittered P*V
   * @param {THREE.Matrix4} frame.prevViewProj previous frame's jittered P*V
   * @param {THREE.Vector2} frame.jitterDelta current minus previous jitter in UV units
   * @param {THREE.Texture|null} frame.depthTexture
   * @param {THREE.Texture|null} frame.velocityTexture
   * @param {boolean} frame.cut
   */
  prepare(frame) {
    const u = this.material.uniforms;
    u.uInvViewProj.value.copy(frame.invViewProj);
    u.uPrevViewProj.value.copy(frame.prevViewProj);
    u.uJitterDelta.value.copy(frame.jitterDelta);
    u.uBlend.value = this.blend;
    u.tDepth.value = frame.depthTexture || null;
    u.tVelocity.value = frame.velocityTexture || null;
    u.uVelocityValid.value = frame.velocityTexture ? 1 : 0;
    const missingHistoryDepth = u.tPrevDepth.value && !u.uHasPrevDepth.value;
    u.uReset.value = this.resetNeeded || frame.cut || !frame.depthTexture || missingHistoryDepth ? 1 : 0;
    this.resetNeeded = false;
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tHistory.value = this.historyTarget.texture;
    // Render directly into the ping-pong write history target so HistoryCopyPass
    // never has to pay for an extra full-res RGBA16F copy pass, and so we never
    // bind readBuffer while sampling its depthTexture.
    const dest = this.historyWriteTarget || writeBuffer;
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(dest);
    this.fsQuad.render(renderer);
    renderer.autoClear = prevAutoClear;
    if (this.historyWriteTarget) {
      const prev = this.historyTarget;
      this.historyTarget = this.historyWriteTarget;
      this.historyWriteTarget = prev;
    }
  }

  dispose() {
    this.historyTarget?.dispose();
    this.historyWriteTarget?.dispose();
    this.material.dispose();
    this.fsQuad.dispose();
  }
}

const COPY_SHADER = {
  uniforms: { tDiffuse: { value: null } },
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
    void main() { gl_FragColor = texture2D(tDiffuse, vUv); }
  `,
};

const DEPTH_COPY_SHADER = {
  uniforms: { tDepth: { value: null }, uNear: { value: 0.1 }, uFar: { value: 1000 } },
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
    uniform sampler2D tDepth;
    uniform float uNear;
    uniform float uFar;
    void main() {
      float depth = texture2D(tDepth, vUv).r;
      float eyeDepth = uNear * uFar / mix(uFar, uNear, depth);
      // Raw perspective depth rounds toward 1 in a half-float buffer and loses
      // the depth separation between distant objects. Store log eye depth.
      gl_FragColor = vec4(log2(eyeDepth), 0.0, 0.0, 1.0);
    }
  `,
};

const PRESENT_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tHistory;
  uniform sampler2D tLogDepth;
  uniform vec2 uTexel;

  vec3 sampleSurface(vec2 offset, float depth, float tolerance, vec3 center) {
    vec2 uv = vUv + offset;
    if (abs(texture2D(tLogDepth, uv).r - depth) > tolerance) return center;
    return texture2D(tHistory, uv).rgb;
  }

  void main() {
    vec3 color = texture2D(tHistory, vUv).rgb;
    float depth = texture2D(tLogDepth, vUv).r;
    float tolerance = log2(1.02 + 0.04 / exp2(depth));
    vec3 left = sampleSurface(vec2(-uTexel.x, 0.0), depth, tolerance, color);
    vec3 right = sampleSurface(vec2(uTexel.x, 0.0), depth, tolerance, color);
    vec3 bottom = sampleSurface(vec2(0.0, -uTexel.y), depth, tolerance, color);
    vec3 top = sampleSurface(vec2(0.0, uTexel.y), depth, tolerance, color);
    vec3 low = min(color, min(min(left, right), min(bottom, top)));
    vec3 high = max(color, max(max(left, right), max(bottom, top)));
    vec3 limit = (high - low) * 0.18;
    vec3 detail = color - (left + right + bottom + top) * 0.25;
    gl_FragColor = vec4(max(color + clamp(detail * 0.4, -limit, limit), vec3(0.0)), 1.0);
  }
`;

/** Saves unsharpened history and sharpens the colour sent to the next pass. */
export class HistoryCopyPass extends Pass {
  constructor(resolvePass) {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.resolvePass = resolvePass;
    this.depthTarget = null;
    this.depthSource = null;
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(COPY_SHADER.uniforms),
      vertexShader: COPY_SHADER.vertexShader,
      fragmentShader: COPY_SHADER.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
    // The previous frame's depth is what lets the resolve tell "same surface"
    // from "something else was here" — the colour history alone cannot.
    this.depthMaterial = new THREE.ShaderMaterial({
      name: 'SandstrikeDepthHistory',
      uniforms: THREE.UniformsUtils.clone(DEPTH_COPY_SHADER.uniforms),
      vertexShader: DEPTH_COPY_SHADER.vertexShader,
      fragmentShader: DEPTH_COPY_SHADER.fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.depthQuad = new FullScreenQuad(this.depthMaterial);
    this.presentMaterial = new THREE.ShaderMaterial({
      name: 'SandstrikeTemporalPresent',
      uniforms: {
        tHistory: { value: null },
        tLogDepth: { value: null },
        uTexel: resolvePass.material.uniforms.uTexel,
      },
      vertexShader: COPY_SHADER.vertexShader,
      fragmentShader: PRESENT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
  }

  prepare(depthSource, near, far) {
    this.depthSource = depthSource;
    this.depthMaterial.uniforms.uNear.value = near;
    this.depthMaterial.uniforms.uFar.value = far;
  }

  render(renderer, writeBuffer, readBuffer) {
    // TemporalResolvePass already wrote the unsharpened resolved colour directly
    // into `resolvePass.historyTarget` via ping-pong targets, so we only convert
    // scene depth to log depth and present the sharpened image into `readBuffer`.
    const target = this.resolvePass.historyTarget;
    if (!target) return;

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    const hasDepth = !!(this.depthTarget && this.depthSource);
    if (hasDepth) {
      this.depthMaterial.uniforms.tDepth.value = this.depthSource;
      renderer.setRenderTarget(this.depthTarget);
      this.depthQuad.render(renderer);

      // Read the unsharpened history so sharpening never feeds back into history.
      this.presentMaterial.uniforms.tHistory.value = target.texture;
      this.presentMaterial.uniforms.tLogDepth.value = this.depthTarget.texture;
      this.fsQuad.material = this.presentMaterial;
      renderer.setRenderTarget(readBuffer);
      this.fsQuad.render(renderer);
    } else {
      this.material.uniforms.tDiffuse.value = target.texture;
      this.fsQuad.material = this.material;
      renderer.setRenderTarget(readBuffer);
      this.fsQuad.render(renderer);
    }
    renderer.autoClear = prevAutoClear;
    this.resolvePass.material.uniforms.uHasPrevDepth.value = hasDepth ? 1 : 0;
  }

  dispose() {
    this.material.dispose();
    this.fsQuad.dispose();
    this.depthMaterial.dispose();
    this.depthQuad.dispose();
    this.presentMaterial.dispose();
  }
}
