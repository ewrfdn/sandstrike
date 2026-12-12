/**
 * Cascaded shadow maps as an engine capability.
 *
 * The renderer ships a single orthographic shadow map per directional light, so
 * a 4096 map stretched over a 90 m box wastes most of its resolution on the far
 * field and still crawls on the near field. CSM splits the view frustum into
 * `cascades` slices, fits an orthographic light frustum to each and lets the
 * fragment shader pick the slice it belongs to.
 *
 * Implementation is three's own `CSM` helper (examples/jsm/csm/CSM.js), wrapped
 * here for the same reasons the rest of this folder exists:
 *
 *   - one place for the quality budget (`cascades`, `maxFar`, `shadowMapSize`);
 *   - material registration that *chains* into the existing `onBeforeCompile`
 *     hooks instead of replacing them (the foliage wind and TAA velocity hooks
 *     live there, and CSM's `setupMaterial` overwrites the hook);
 *   - the sun light of the plain rig is removed on `attach()`, because CSM
 *     brings its own per-cascade directional lights and leaving both would
 *     double-light the scene and index the cascade uniform array out of range;
 *   - `setShadowMapSize()` for a quality switch, mirroring `ShadowSystem`.
 *
 * Custom ShaderMaterials that do their own lighting (sky, ocean, grass) are not
 * patched: they read `directionalLights[0]`, which is cascade 0, so they keep
 * the sun colour and near-field shadows instead of losing light entirely.
 */

import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';

export class CascadedShadows {
  /**
   * @param {object} opts
   * @param {THREE.Scene} opts.scene
   * @param {THREE.Camera} opts.camera
   * @param {THREE.DirectionalLight|null} [opts.sun] light of the plain rig; removed on attach
   * @param {THREE.Vector3} opts.lightDirection direction the light travels (world space)
   * @param {number} [opts.cascades=3]
   * @param {number} [opts.maxFar=90] distance covered by the last cascade
   * @param {number} [opts.shadowMapSize=2048] per-cascade map size
   * @param {number|string} [opts.intensity=1] directional light intensity
   * @param {number|string} [opts.color=0xffffff]
   * @param {number} [opts.bias=-0.0004]
   * @param {boolean} [opts.fade=true] blend between cascades
   */
  constructor({
    scene,
    camera,
    sun = null,
    lightDirection,
    cascades = 3,
    maxFar = 90,
    shadowMapSize = 2048,
    intensity = 1,
    color = 0xffffff,
    bias = -0.0004,
    fade = true,
  }) {
    this.scene = scene;
    this.camera = camera;
    this.cascades = Math.max(1, cascades | 0);
    this.maxFar = maxFar;
    this.shadowMapSize = shadowMapSize;
    this.enabled = true;
    this._materials = new Set();
    this._sun = sun;

    const direction = lightDirection?.clone?.() ?? new THREE.Vector3(-0.45, -1, -0.35);
    this.csm = new CSM({
      maxFar,
      cascades: this.cascades,
      mode: 'practical',
      parent: scene,
      shadowMapSize,
      lightDirection: direction.normalize(),
      camera,
      lightIntensity: intensity,
      lightColor: new THREE.Color(color),
      lightNear: 1,
      lightFar: maxFar * 1.6 + 40,
      shadowBias: bias,
      fade,
    });
    this.csm.fade = fade;
    this.csm.update();

    if (sun) {
      sun.castShadow = false;
      sun.intensity = 0;
      sun.parent?.remove(sun);
      sun.target?.parent?.remove(sun.target);
      this._sun = sun;
    }
  }

  /** Per-cascade lights; index 0 is the near cascade. */
  get lights() {
    return this.csm.lights;
  }

  /** Near cascade light, used as the "sun" by custom shaders and QA hooks. */
  get sun() {
    return this.csm.lights[0] ?? null;
  }

  setCamera(camera) {
    this.camera = camera;
    this.csm.camera = camera;
  }

  setEnabled(enabled) {
    this.enabled = enabled !== false;
    for (const light of this.csm.lights) {
      light.visible = this.enabled;
      light.castShadow = this.enabled;
    }
    return this.enabled;
  }

  /**
   * Patch one material for cascade sampling, preserving its previous
   * `onBeforeCompile` hook (wind, velocity, custom world-position code).
   */
  registerMaterial(material) {
    if (!material || material.isShaderMaterial) return material;
    if (this._materials.has(material)) return material;
    const previous = material.onBeforeCompile;
    this.csm.setupMaterial(material);
    const csmHook = material.onBeforeCompile;
    material.onBeforeCompile = function chainedCsm(shader, renderer) {
      csmHook.call(material, shader, renderer);
      previous?.call(material, shader, renderer);
    };
    material.needsUpdate = true;
    this._materials.add(material);
    return material;
  }

  /** Walk a built scene and patch every compatible material once. */
  registerScene(root) {
    let patched = 0;
    root.traverse((object) => {
      const material = object.material;
      if (!material) return;
      const list = Array.isArray(material) ? material : [material];
      for (const entry of list) {
        const before = this._materials.size;
        this.registerMaterial(entry);
        if (this._materials.size > before) patched++;
      }
    });
    return patched;
  }

  /** Quality switch: new per-cascade resolution, same splits. */
  setShadowMapSize(size) {
    const value = Math.max(256, Math.round(size));
    this.shadowMapSize = value;
    for (const light of this.csm.lights) {
      light.shadow.map?.dispose();
      light.shadow.map = null;
      light.shadow.mapSize.set(value, value);
      light.shadow.needsUpdate = true;
    }
  }

  /** Recompute the cascade splits and light frustums for the current camera. */
  update() {
    if (!this.enabled) return;
    this.csm.update();
  }

  dispose() {
    this.csm.dispose?.();
    this._materials.clear();
  }
}
