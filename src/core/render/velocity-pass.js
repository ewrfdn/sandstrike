/**
 * Velocity (motion vector) pass.
 *
 * Draws the *moving* subset of the scene into a full-resolution RGBA16F target:
 *
 *   - geometry whose world transform changed since the previous frame (rigid
 *     movers: characters, props, anything animated by the game code), detected
 *     automatically through `TransformHistory` — no per-object opt-in;
 *   - geometry whose material declares `userData.sdVelocity` (the wind families
 *     registered by the grass / foliage factories), because its vertices deform
 *     without the object moving.
 *
 * The resolve reprojects static content from depth. The velocity pass also
 * samples that depth so movers hidden by static geometry leave no vectors.
 *
 * The pass renders through a private scene of lightweight proxies (sharing the
 * real geometry and instance attributes) because three's `renderBufferDirect`
 * is only valid inside `renderer.render()`.
 */

import * as THREE from 'three';
import { VelocityUniforms, createVelocityVariant } from './velocity-material.js';

export class VelocityPass {
  constructor(renderer) {
    this.renderer = renderer;
    this.target = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.target.texture.name = 'SANDSTRIKE.velocity';
    this.uniforms = new VelocityUniforms();
    this._proxies = new Map();
    this._active = new Set();
    this._windTimes = new WeakMap();
    this._frameIndex = 0;
    this._clearColor = new THREE.Color();
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    // Proxies carry their source's world matrix verbatim; letting three
    // recompute it from parents would undo that.
    this.scene.updateMatrixWorld = () => {};
    this.entries = [];
    this.draws = 0;
    this.unsupported = 0;
  }

  setSize(width, height) {
    this.target.setSize(Math.max(2, Math.floor(width)), Math.max(2, Math.floor(height)));
  }

  dispose() {
    this.target.dispose();
    for (const proxy of this._proxies.values()) proxy.material?.dispose();
    this.scene.clear();
    this._proxies.clear();
    this._windTimes = new WeakMap();
  }

  _setWindTimes(material, frame) {
    const uniforms = this.uniforms;
    // The beauty clock may stand still while the composer keeps rendering.
    const clock = material.userData.sdVelocity &&
      (material.uniforms?.uTime ?? material.userData.foliageFx?.uniforms?.uFxTime);
    if (!clock) {
      uniforms.time = frame.time;
      uniforms.prevTime = frame.prevTime;
      return;
    }
    let sample = this._windTimes.get(material);
    if (sample?.index !== this._frameIndex) {
      sample = {
        current: clock.value,
        previous: sample?.index === this._frameIndex - 1 ? sample.current : clock.value,
        index: this._frameIndex,
      };
      this._windTimes.set(material, sample);
    }
    uniforms.time = sample.current;
    uniforms.prevTime = sample.previous;
  }

  _proxyFor(object) {
    let proxy = this._proxies.get(object);
    if (proxy !== undefined) return proxy;
    // Three uploads built-in uniforms when the material changes. Give every
    // proxy its own velocity material while still sharing the compiled program.
    const variant = createVelocityVariant(object.material);
    if (!variant) return null;
    if (object.isInstancedMesh) {
      proxy = new THREE.InstancedMesh(object.geometry, variant, object.count);
    } else {
      proxy = new THREE.Mesh(object.geometry, variant);
    }
    proxy.matrixAutoUpdate = false;
    proxy.matrixWorldAutoUpdate = false;
    proxy.userData.sourceMaterial = object.material;
    this._proxies.set(object, proxy);
    return proxy;
  }

  /**
   * Collect the moving objects for this frame.
   * @param {THREE.Scene} scene
   * @param {import('./transform-history.js').TransformHistory} history
   */
  collect(scene, history) {
    const entries = this.entries;
    entries.length = 0;
    // Periodically prune stale proxies (or when material/geometry changed)
    // instead of walking ancestor chains for every proxy on every frame.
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
    scene.traverseVisible((object) => {
      if (!object.isMesh || object.isSkinnedMesh || object.isBatchedMesh || object.morphTargetInfluences?.length) return;
      const material = object.material;
      if (!material || Array.isArray(material)) return;
      if (!material.visible || material.transparent || !material.depthWrite || !material.depthTest) return;
      const moved = !!history.prevMatrix(object) && history.hasMoved(object);
      if (!moved) {
        if (material.userData?.sdVelocity !== true) return;
        // Skip sub-pixel-sway ground undergrowth, distant far-field grass and
        // mid-LOD tree leaves: their per-frame screen motion is < 0.25 px so
        // static depth reprojection is already exact, avoiding ~500k tris/frame.
        if (object.userData?.skipVelocityPass) return;
        const name = object.name;
        if (
          name.startsWith('grass-far-') ||
          name.startsWith('scatter-') ||
          name === 'grass-tuft-blades' ||
          name === 'fern-clump-fronds' ||
          name.endsWith('-lod1-leaves')
        ) {
          return;
        }
      }
      entries.push(object);
    });
    return entries;
  }

  /**
   * Render the collected entries into the velocity target.
   * @param {THREE.Camera} camera jittered camera used for the beauty pass
   * @param {THREE.Scene} scene unused (kept for symmetry with the composer API)
   * @param {import('./transform-history.js').TransformHistory} history
   * @param {{ time: number, prevTime: number, prevViewProj: THREE.Matrix4, depthTexture?: THREE.Texture, near?: number, far?: number }} frame
   */
  render(camera, scene, history, frame) {
    const renderer = this.renderer;
    const u = this.uniforms;
    u.prevViewProj.copy(frame.prevViewProj);
    u.sceneDepth = frame.depthTexture ?? null;
    u.invSize.set(1 / this.target.width, 1 / this.target.height);
    u.nearOverFar = (frame.near ?? camera.near) / (frame.far ?? camera.far);
    this._frameIndex++;

    // Detach proxies that are no longer moving; reuse the rest.
    const active = this._active;
    active.clear();
    let draws = 0;
    for (const object of this.entries) {
      const proxy = this._proxyFor(object);
      if (!proxy) {
        this.unsupported++;
        continue;
      }
      if (proxy.parent !== this.scene) this.scene.add(proxy);
      proxy.layers.mask = object.layers.mask;
      proxy.frustumCulled = object.frustumCulled;
      proxy.matrixWorld.copy(object.matrixWorld);
      if (proxy.isInstancedMesh) {
        // Reuse the source attributes and the beauty pass's active LOD count.
        proxy.instanceMatrix = object.instanceMatrix;
        proxy.instanceColor = object.instanceColor;
        proxy.count = object.count;
        proxy.boundingSphere = object.boundingSphere;
      }
      const previous = history.prevMatrix(object);
      if (previous) u.prevModelMatrix.fromArray(previous);
      else u.prevModelMatrix.copy(object.matrixWorld);
      this._setWindTimes(object.material, frame);
      u.apply(proxy.material.userData.sdUniforms);
      active.add(proxy);
      draws++;
    }
    const children = this.scene.children;
    for (let i = children.length - 1; i >= 0; i--) {
      const child = children[i];
      if (!active.has(child)) this.scene.remove(child);
    }

    const prevTarget = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    const clearColor = renderer.getClearColor(this._clearColor);
    const clearAlpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(this.target);
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(this.scene, camera);
    } finally {
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(prevTarget);
    }
    this.draws = draws;
    void scene;
  }
}
