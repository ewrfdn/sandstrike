/**
 * Temporal anti-aliasing as an engine capability.
 *
 * Everything a temporal effect needs lives here and is owned by the renderer,
 * not by the scene: the previous camera matrices, the per-frame jitter, the
 * transform history, the motion-vector buffer and the resolve/history passes.
 *
 * Usage (one owner, typically the post-processing pipeline):
 *
 *   const taa = new TemporalAA({ renderer, scene, camera });
 *   taa.setEnabled(true);
 *   composer.addPass(taa.velocityPass);
 *   composer.addPass(taa.resolvePass);
 *   composer.addPass(taa.historyPass);
 *
 *   // per frame, around composer.render():
 *   taa.beginFrame(time, dt, depthTexture);
 *   composer.render(dt);
 *   taa.endFrame();
 *
 * A material participates in vertex deformation only by defining
 * `SD_WORLD_POS_CURR()` / `SD_WORLD_POS_PREV()` (see velocity-material.js);
 * the grass and foliage families are the only ones that need it today.
 */

import { Pass } from 'three/addons/postprocessing/Pass.js';
import * as THREE from 'three';
import { FrameState } from './frame-state.js';
import { TransformHistory } from './transform-history.js';
import { VelocityPass } from './velocity-pass.js';
import { HistoryCopyPass, TemporalResolvePass } from './taa-resolve.js';

/** Composer pass that runs the velocity render into its own target. */
class VelocityComposerPass extends Pass {
  constructor(velocity, scene, camera, history, frame) {
    super();
    this.needsSwap = false;
    this.clear = false;
    this.velocity = velocity;
    this.scene = scene;
    this.camera = camera;
    this.history = history;
    this.frame = frame;
  }

  render(renderer, writeBuffer, readBuffer) {
    // RenderPass has just updated every visible object's matrixWorld, so
    // collecting here avoids a redundant full-scene `updateMatrixWorld(true)`.
    this.velocity.collect(this.scene, this.history);
    this.velocity.render(this.camera, this.scene, this.history, {
      time: this.frame.time,
      prevTime: this.frame.prevTime,
      prevViewProj: this.frame.prevViewProj,
      depthTexture: this.depthTexture,
      near: this.camera.near,
      far: this.camera.far,
    });
    // The composer hands the next pass its own target; restore the colour
    // buffer we were given so passes that do not set one keep working.
    renderer.setRenderTarget(readBuffer ?? null);
  }

  setSize(width, height) {
    this.velocity.setSize(width, height);
  }

  dispose() {
    this.velocity.dispose();
  }
}

export class TemporalAA {
  /**
   * @param {object} opts
   * @param {THREE.WebGLRenderer} opts.renderer
   * @param {THREE.Scene} opts.scene
   * @param {THREE.PerspectiveCamera} opts.camera
   * @param {number} [opts.blend=0.2] current-frame weight for stationary pixels
   * @param {boolean} [opts.velocity=true] enable the motion-vector pass
   */
  constructor({ renderer, scene, camera, blend = 0.2, velocity = true }) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.frame = new FrameState();
    this.history = new TransformHistory();
    this.velocity = velocity ? new VelocityPass(renderer) : null;
    this.resolve = new TemporalResolvePass();
    this.blend = blend;
    const historyOpts = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.resolve.historyTarget = new THREE.WebGLRenderTarget(2, 2, historyOpts);
    this.resolve.historyTarget.texture.name = 'SANDSTRIKE.taa.historyA';
    this.resolve.historyWriteTarget = new THREE.WebGLRenderTarget(2, 2, historyOpts);
    this.resolve.historyWriteTarget.texture.name = 'SANDSTRIKE.taa.historyB';
    // Logarithmic eye depth retains useful precision across the whole scene
    // in R16F. Nearest filtering keeps both sides of a silhouette distinct.
    this.historyDepthTarget = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType,
      format: renderer.extensions.has('EXT_color_buffer_float') ? THREE.RedFormat : THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.historyDepthTarget.texture.name = 'SANDSTRIKE.taa.historyDepth';
    this.resolve.material.uniforms.tPrevDepth.value = this.historyDepthTarget.texture;
    this.historyPass = new HistoryCopyPass(this.resolve);
    this.historyPass.depthTarget = this.historyDepthTarget;
    this.velocityPass = this.velocity
      ? new VelocityComposerPass(this.velocity, scene, camera, this.history, this.frame)
      : null;
    this.passes = [this.velocityPass, this.resolve, this.historyPass].filter(Boolean);
    this.setEnabled(false);
    this._size = new THREE.Vector2(1, 1);
  }

  /** @returns {boolean} */
  get active() {
    return this.enabled;
  }

  setEnabled(enabled) {
    this.enabled = enabled !== false;
    for (const pass of this.passes) pass.enabled = this.enabled;
    if (this.enabled) this.reset();
  }

  get blend() {
    return this.resolve.blend;
  }

  set blend(value) {
    this.resolve.blend = Math.min(0.5, Math.max(0.01, Number(value) || 0.2));
  }

  get jitterScale() {
    return this.frame.jitterScale;
  }

  set jitterScale(value) {
    this.frame.jitterScale = Math.max(0, Number(value) || 0);
  }

  reset() {
    this.frame.reset();
    this.resolve.reset();
  }

  setSize(width, height) {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    this._size.set(w, h);
    this.frame.setSize(w, h);
    this.resolve.setSize(w, h);
    this.historyDepthTarget.setSize(w, h);
    this.velocity?.setSize(w, h);
  }

  /**
   * Per frame, before `composer.render()`. Applies the jitter to the camera and
   * prepares the resolve uniforms.
   *
   * @param {number} time seconds
   * @param {number} dt seconds
   * @param {THREE.Texture|null} depthTexture scene depth of this frame
   */
  beginFrame(time, dt, depthTexture) {
    const dropped = this.frame.beginFrame(this.camera, time, dt);
    if (this.velocityPass) {
      this.velocityPass.depthTexture = depthTexture;
    }
    this.historyPass.prepare(depthTexture, this.camera.near, this.camera.far);
    this.resolve.prepare({
      invViewProj: this.frame.invViewProj,
      prevViewProj: this.frame.prevViewProj,
      jitterDelta: this.frame.jitterDelta,
      depthTexture,
      velocityTexture: this.velocity ? this.velocity.target.texture : null,
      cut: dropped,
    });
  }

  /** Per frame, after `composer.render()`: restore the camera, snapshot transforms. */
  endFrame() {
    this.frame.endFrame(this.camera);
    this.history.commit(this.scene);
  }

  /** Introspection for the settings UI and QA probes. */
  get config() {
    return {
      active: this.active,
      velocity: !!this.velocity,
      draws: this.velocity ? this.velocity.draws : 0,
      tracked: this.history.tracked,
      blend: this.resolve.blend,
      jitterScale: this.frame.jitterScale,
      jitterIndex: this.frame.jitterIndex,
      cut: this.frame.cut,
      size: [this._size.x, this._size.y],
    };
  }

  dispose() {
    this.velocityPass?.dispose();
    this.resolve.dispose();
    this.historyPass.dispose();
    this.historyDepthTarget.dispose();
    this.history.dispose();
  }
}

export default TemporalAA;
