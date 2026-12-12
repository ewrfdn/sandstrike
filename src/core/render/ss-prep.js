/**
 * Shared screen-space preparation passes:
 *
 *   1. `LinearDepthPass` — downsamples the full-resolution scene DepthTexture
 *      once per frame into a cache-resident R32F (or RGBA16F fallback) target
 *      capped at 960px wide, storing linear view-space Z (`< 0` for geometry,
 *      `+1.0` for sky). SSAO, AOComposite, SSGI and SSR all share this single
 *      ~2 MB texture instead of thrashing L2 cache on a 13+ MB HiDPI DepthTexture
 *      with per-sample 4x4 matrix multiplies.
 *   2. `HalfColorPass` — downsamples the AO-composited HDR scene colour once
 *      into a capped 960px RGBA16F target shared by SSGI and SSR (~4 MB vs
 *      26 MB full-res HDR).
 */

import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';
import * as THREE from 'three';

const FULLSCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LINEAR_DEPTH_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tDepth;
  uniform mat4 uProjectionInverse;

  void main() {
    float d = texture2D(tDepth, vUv).x;
    if (d >= 0.999999) {
      gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0);
      return;
    }
    float ndc = d * 2.0 - 1.0;
    float z = (uProjectionInverse[2][2] * ndc + uProjectionInverse[3][2]) /
              (uProjectionInverse[2][3] * ndc + uProjectionInverse[3][3]);
    gl_FragColor = vec4(z, 0.0, 0.0, 1.0);
  }
`;

const HALF_COLOR_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tDiffuse;

  void main() {
    gl_FragColor = texture2D(tDiffuse, vUv);
  }
`;

/** Compute capped half-res target dimensions (at most `maxDim` on the long edge). */
export function cappedHalfSize(width, height, scale = 0.5, maxDim = 960) {
  const sw = Math.max(2, Math.round(width * scale));
  const sh = Math.max(2, Math.round(height * scale));
  const cap = Math.min(1, maxDim / Math.max(1, sw, sh));
  return [Math.max(2, Math.round(sw * cap)), Math.max(2, Math.round(sh * cap))];
}

/** Downsample scene DepthTexture into a cache-resident linear view-Z texture. */
export class LinearDepthPass extends Pass {
  constructor(renderer, { scale = 0.5, maxDim = 960 } = {}) {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.scale = scale;
    this.maxDim = maxDim;
    this.depthTexture = null;
    const hasFloat = !!renderer?.extensions?.has?.('EXT_color_buffer_float');
    this.renderTarget = new THREE.WebGLRenderTarget(2, 2, {
      type: hasFloat ? THREE.FloatType : THREE.HalfFloatType,
      format: hasFloat ? THREE.RedFormat : THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.renderTarget.texture.name = 'Sandstrike.LinearDepth';
    this.material = new THREE.ShaderMaterial({
      name: 'SandstrikeLinearDepth',
      uniforms: {
        tDepth: { value: null },
        uProjectionInverse: { value: new THREE.Matrix4() },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: LINEAR_DEPTH_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  get texture() {
    return this.renderTarget.texture;
  }

  get width() {
    return this.renderTarget.width;
  }

  get height() {
    return this.renderTarget.height;
  }

  setSize(width, height) {
    const [w, h] = cappedHalfSize(width, height, this.scale, this.maxDim);
    if (this.renderTarget.width !== w || this.renderTarget.height !== h) {
      this.renderTarget.setSize(w, h);
    }
  }

  prepare(projectionInverse) {
    this.material.uniforms.uProjectionInverse.value.copy(projectionInverse);
  }

  render(renderer, writeBuffer, readBuffer) {
    const depth = this.depthTexture || readBuffer.depthTexture;
    if (!depth) return;
    this.material.uniforms.tDepth.value = depth;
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

/** Downsample the HDR colour buffer once for SSGI and SSR sampling. */
export class HalfColorPass extends Pass {
  constructor({ scale = 0.5, maxDim = 960 } = {}) {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.scale = scale;
    this.maxDim = maxDim;
    this.renderTarget = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.renderTarget.texture.name = 'Sandstrike.HalfColor';
    this.material = new THREE.ShaderMaterial({
      name: 'SandstrikeHalfColor',
      uniforms: {
        tDiffuse: { value: null },
      },
      vertexShader: FULLSCREEN_VERTEX,
      fragmentShader: HALF_COLOR_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  get texture() {
    return this.renderTarget.texture;
  }

  get width() {
    return this.renderTarget.width;
  }

  get height() {
    return this.renderTarget.height;
  }

  setSize(width, height) {
    const [w, h] = cappedHalfSize(width, height, this.scale, this.maxDim);
    if (this.renderTarget.width !== w || this.renderTarget.height !== h) {
      this.renderTarget.setSize(w, h);
    }
  }

  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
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
