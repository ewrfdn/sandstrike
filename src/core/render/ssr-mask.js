/**
 * Half-resolution PBR gloss/reflectivity mask pass for screen-space reflections.
 *
 * Forward rendering has no G-buffer, so a naive depth-only SSR pass cannot tell
 * dry desert sand, rough stone, wood crates, or grass from smooth metal, glass,
 * or water. This pass renders *only* the opaque glossy/metallic subset of the
 * scene (typically < 1-10% of triangles) into a half-res RGBA8 target, depth-
 * tested against the scene's linear depth buffer so matte foreground occluders
 * still hide glossy objects behind them.
 *
 * Output channels:
 *   R — reflectivity mask in [0, 1] (0 = matte/rough -> SSR early-outs)
 *   G — smoothness (1 - effectiveRoughness) for Fresnel / intensity shaping
 *
 * Material classification is cached per material instance:
 *   - `material.userData.ssr === false` forces matte (never reflects).
 *   - `material.userData.ssr === true` forces glossy.
 *   - Otherwise, a PBR MeshStandardMaterial / MeshPhysicalMaterial qualifies
 *     when its effective roughness/metalness (probed once from roughnessMap /
 *     metalnessMap when available) contains smooth dielectric (r <= 0.30) or
 *     smooth/brushed metal (m >= 0.45 && r <= 0.54) texels.
 */

import * as THREE from 'three';
import { cappedHalfSize } from './ss-prep.js';

const MASK_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying float vViewZ;

  void main() {
    vUv = uv;
    vec4 localPos = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      localPos = instanceMatrix * localPos;
    #endif
    vec4 mvPosition = modelViewMatrix * localPos;
    vViewZ = mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const MASK_FRAGMENT = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying float vViewZ;

  uniform sampler2D tLinearDepth;
  uniform float uHasLinearDepth;
  uniform vec2 uInvSize;

  uniform float uRoughness;
  uniform float uMetalness;
  uniform float uForceReflectivity;
  uniform sampler2D tRoughMap;
  uniform float uHasRoughMap;
  uniform mat3 uRoughMapUv;
  uniform sampler2D tMetalMap;
  uniform float uHasMetalMap;
  uniform mat3 uMetalMapUv;

  void main() {
    if (uHasLinearDepth > 0.5) {
      vec2 screenUv = gl_FragCoord.xy * uInvSize;
      float sceneZ = texture2D(tLinearDepth, screenUv).x;
      // Reject fragments hidden behind closer matte geometry (viewZ < 0, more
      // negative is farther from camera).
      float tol = max(0.08, -vViewZ * 0.035);
      if (sceneZ < 0.0 && vViewZ < sceneZ - tol) discard;
    }

    float effRough = uRoughness;
    if (uHasRoughMap > 0.5) {
      vec2 rUv = (uRoughMapUv * vec3(vUv, 1.0)).xy;
      effRough *= texture2D(tRoughMap, rUv).g;
    }
    float effMetal = uMetalness;
    if (uHasMetalMap > 0.5) {
      vec2 mUv = (uMetalMapUv * vec3(vUv, 1.0)).xy;
      effMetal *= texture2D(tMetalMap, mUv).b;
    }

    float refl = uForceReflectivity;
    if (refl < 0.0) {
      // Smooth dielectric (water, glaze, polished lens): effRough <= 0.30.
      float dielectric = smoothstep(0.32, 0.08, effRough);
      // Smooth / brushed metal (clean steel, chrome, armor): effMetal >= 0.45 & effRough <= 0.54.
      float metallic = smoothstep(0.56, 0.16, effRough) * smoothstep(0.38, 0.65, effMetal);
      refl = max(dielectric, metallic);
    }
    if (refl < 0.01) discard;

    float smoothness = clamp(1.0 - effRough, 0.0, 1.0);
    gl_FragColor = vec4(clamp(refl, 0.0, 1.0), smoothness, 0.0, 1.0);
  }
`;

let _probeCanvas = null;
let _probeCtx = null;

/**
 * Sample a texture's G (roughness) and B (metalness) extrema once on a tiny
 * 16x16 canvas so matte ORM/roughnessMap materials (sand, stone, wood, dirt,
 * grass) are rejected up front without costing any draw calls.
 */
function probeTextureGB(tex) {
  const img = tex?.image;
  if (!img || !img.width || !img.height) return null;
  // DataTexture / raw typed array
  if (img.data && (img.data instanceof Uint8Array || img.data instanceof Uint8ClampedArray)) {
    const data = img.data;
    const stride = Math.max(4, Math.floor(data.length / (256 * 4)) * 4);
    let rMin = 255;
    let mMax = 0;
    for (let i = 0; i < data.length; i += stride) {
      if (data[i + 1] < rMin) rMin = data[i + 1];
      if (data[i + 2] > mMax) mMax = data[i + 2];
    }
    return { rMin: rMin / 255, mMax: mMax / 255 };
  }
  if (typeof document === 'undefined') return null;
  try {
    if (!_probeCanvas) {
      _probeCanvas = document.createElement('canvas');
      _probeCanvas.width = 16;
      _probeCanvas.height = 16;
      _probeCtx = _probeCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!_probeCtx) return null;
    _probeCtx.clearRect(0, 0, 16, 16);
    _probeCtx.drawImage(img, 0, 0, 16, 16);
    const data = _probeCtx.getImageData(0, 0, 16, 16).data;
    let rMin = 255;
    let mMax = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1] < rMin) rMin = data[i + 1];
      if (data[i + 2] > mMax) mMax = data[i + 2];
    }
    return { rMin: rMin / 255, mMax: mMax / 255 };
  } catch {
    return null;
  }
}

/**
 * Decide whether a material can ever produce glossy SSR pixels.
 * @param {THREE.Material} material
 * @returns {boolean}
 */
export function isGlossyMaterial(material) {
  if (!material || Array.isArray(material)) return false;
  if (!material.visible || material.transparent || !material.depthWrite || !material.depthTest) return false;
  if (material.userData?.ssr === false) return false;
  if (material.userData?.ssr === true || typeof material.userData?.ssr === 'number') return true;
  if (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial) return false;

  const baseR = Number.isFinite(material.roughness) ? material.roughness : 1;
  const baseM = Number.isFinite(material.metalness) ? material.metalness : 0;

  let minR = baseR;
  let maxM = baseM;
  if (material.roughnessMap) {
    const info = probeTextureGB(material.roughnessMap);
    if (info) {
      minR = baseR * info.rMin;
      if (material.metalnessMap === material.roughnessMap) {
        maxM = baseM * info.mMax;
      }
    } else {
      // Unreadable texture fallback: only include high-envMap metallic materials.
      return !!(material.metalnessMap && baseM >= 0.45 && (material.envMapIntensity ?? 0.5) >= 0.75);
    }
  }
  if (material.metalnessMap && material.metalnessMap !== material.roughnessMap) {
    const info = probeTextureGB(material.metalnessMap);
    if (info) maxM = baseM * info.mMax;
  }

  // Smooth dielectric (water, polished lens, glossy glaze)
  if (minR <= 0.30) return true;
  // Smooth / brushed metal (clean galvanized sheet, bare steel, robot armor)
  if (maxM >= 0.45 && minR <= 0.54) return true;
  return false;
}

/** Renders the half-resolution gloss/reflectivity mask for SSRPass. */
export class SSRReflectivityMask {
  constructor({ scale = 0.5, maxDim = 960 } = {}) {
    this.scale = scale;
    this.maxDim = maxDim;
    this.target = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });
    this.target.texture.name = 'Sandstrike.SSR.Reflectivity';
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.scene.updateMatrixWorld = () => {};
    this._proxies = new Map();
    this._active = new Set();
    this._glossCache = new WeakMap();
    this._frameIndex = 0;
    this._clearColor = new THREE.Color();
    this.draws = 0;
  }

  get texture() {
    return this.target.texture;
  }

  setSize(width, height) {
    const [w, h] = cappedHalfSize(width, height, this.scale, this.maxDim);
    if (this.target.width !== w || this.target.height !== h) {
      this.target.setSize(w, h);
    }
  }

  _isGlossy(material) {
    // Only cache once any roughnessMap/metalnessMap image is ready.
    const rTex = material.roughnessMap;
    const mTex = material.metalnessMap;
    const ready = (!rTex || !!rTex.image) && (!mTex || !!mTex.image);
    if (ready && this._glossCache.has(material)) {
      return this._glossCache.get(material);
    }
    const glossy = isGlossyMaterial(material);
    if (ready) this._glossCache.set(material, glossy);
    return glossy;
  }

  _proxyFor(object) {
    let proxy = this._proxies.get(object);
    if (proxy !== undefined) {
      if (proxy.userData.sourceMaterial === object.material && proxy.geometry === object.geometry) {
        return proxy;
      }
      this.scene.remove(proxy);
      proxy.material.dispose();
      this._proxies.delete(object);
    }
    const src = object.material;
    const mat = new THREE.ShaderMaterial({
      name: `${src.name || 'mat'}.ssrMask`,
      uniforms: {
        tLinearDepth: { value: null },
        uHasLinearDepth: { value: 0 },
        uInvSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uRoughness: { value: Number.isFinite(src.roughness) ? src.roughness : 1 },
        uMetalness: { value: Number.isFinite(src.metalness) ? src.metalness : 0 },
        uForceReflectivity: {
          value: typeof src.userData?.ssr === 'number'
            ? src.userData.ssr
            : src.userData?.ssr === true ? 1.0 : -1.0,
        },
        tRoughMap: { value: src.roughnessMap ?? null },
        uHasRoughMap: { value: src.roughnessMap ? 1 : 0 },
        uRoughMapUv: { value: new THREE.Matrix3() },
        tMetalMap: { value: src.metalnessMap ?? null },
        uHasMetalMap: { value: src.metalnessMap ? 1 : 0 },
        uMetalMapUv: { value: new THREE.Matrix3() },
      },
      vertexShader: MASK_VERTEX,
      fragmentShader: MASK_FRAGMENT,
      side: src.side ?? THREE.FrontSide,
      transparent: false,
      depthTest: true,
      depthWrite: true,
      blending: THREE.NoBlending,
    });
    proxy = object.isInstancedMesh
      ? new THREE.InstancedMesh(object.geometry, mat, object.count)
      : new THREE.Mesh(object.geometry, mat);
    proxy.matrixAutoUpdate = false;
    proxy.matrixWorldAutoUpdate = false;
    proxy.userData.sourceMaterial = src;
    this._proxies.set(object, proxy);
    return proxy;
  }

  /**
   * Collect and render glossy opaque meshes into the half-res reflectivity mask.
   * Returns the number of drawn glossy proxies (0 lets SSRPass skip entirely).
   */
  render(renderer, scene, camera, linearDepthTexture) {
    this._frameIndex++;
    if ((this._frameIndex & 31) === 0) {
      for (const [object, proxy] of this._proxies) {
        let parent = object.parent;
        while (parent && parent !== scene) parent = parent.parent;
        if (parent !== scene || object.material !== proxy.userData.sourceMaterial || object.geometry !== proxy.geometry) {
          this.scene.remove(proxy);
          proxy.material.dispose();
          this._proxies.delete(object);
        }
      }
    }

    const active = this._active;
    active.clear();
    const invW = 1 / Math.max(1, this.target.width);
    const invH = 1 / Math.max(1, this.target.height);
    const hasLinear = linearDepthTexture ? 1 : 0;
    let draws = 0;

    scene.traverseVisible((object) => {
      if (!object.isMesh || object.isSkinnedMesh || object.isBatchedMesh) return;
      const mat = object.material;
      if (!mat || Array.isArray(mat)) return;
      if (!this._isGlossy(mat)) return;

      const proxy = this._proxyFor(object);
      if (proxy.parent !== this.scene) this.scene.add(proxy);
      proxy.layers.mask = object.layers.mask;
      proxy.frustumCulled = object.frustumCulled;
      proxy.matrixWorld.copy(object.matrixWorld);
      if (proxy.isInstancedMesh) {
        proxy.instanceMatrix = object.instanceMatrix;
        proxy.count = object.count;
        proxy.boundingSphere = object.boundingSphere;
      }
      const u = proxy.material.uniforms;
      u.tLinearDepth.value = linearDepthTexture ?? null;
      u.uHasLinearDepth.value = hasLinear;
      u.uInvSize.value.set(invW, invH);
      u.uRoughness.value = Number.isFinite(mat.roughness) ? mat.roughness : 1;
      u.uMetalness.value = Number.isFinite(mat.metalness) ? mat.metalness : 0;
      if (mat.roughnessMap) {
        if (mat.roughnessMap.matrixAutoUpdate) mat.roughnessMap.updateMatrix();
        u.uRoughMapUv.value.copy(mat.roughnessMap.matrix);
      }
      if (mat.metalnessMap) {
        if (mat.metalnessMap.matrixAutoUpdate) mat.metalnessMap.updateMatrix();
        u.uMetalMapUv.value.copy(mat.metalnessMap.matrix);
      }
      active.add(proxy);
      draws++;
    });

    const children = this.scene.children;
    for (let i = children.length - 1; i >= 0; i--) {
      if (!active.has(children[i])) this.scene.remove(children[i]);
    }

    this.draws = draws;
    if (draws === 0) return 0;

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    const prevClearColor = renderer.getClearColor(this._clearColor);
    const prevClearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(this.target);
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, camera);
    } finally {
      renderer.setClearColor(prevClearColor, prevClearAlpha);
      renderer.autoClear = prevAutoClear;
      renderer.setRenderTarget(prevTarget);
    }
    return draws;
  }

  dispose() {
    this.target.dispose();
    for (const proxy of this._proxies.values()) proxy.material?.dispose();
    this.scene.clear();
    this._proxies.clear();
    this._active.clear();
  }
}
