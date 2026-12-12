/**
 * Per-frame temporal state shared by everything that needs "where was the camera
 * last frame". This is the single owner of the previous view-projection, the
 * previous camera pose, the sub-pixel jitter phase and the camera-cut decision;
 * consumers (TAA resolve, velocity pass, future TAAU/dynamic resolution) read it
 * instead of each keeping their own copy.
 *
 * The jitter is applied to the camera projection matrix in `beginFrame()` and
 * restored in `endFrame()`; between those two calls `camera.projectionMatrix`
 * describes the jittered view the scene is actually rendered with.
 */

import * as THREE from 'three';

/**
 * 8-tap Halton (2,3) sub-pixel jitter, in pixels, around the pixel centre.
 *
 * The pattern has to be isotropic and zero-mean: an ad-hoc ring of offsets
 * leaves a low-frequency beat between the jitter phases, which on high-frequency
 * content (sand ripples, grass) reads as crawling moire rather than as noise.
 */
export const JITTER_PATTERN = Object.freeze([
  [0, -1 / 6], [-0.25, 1 / 6], [0.25, -7 / 18], [-0.375, -1 / 18],
  [0.125, 5 / 18], [-0.125, -5 / 18], [0.375, 1 / 18], [-0.4375, 7 / 18],
].map(([x, y]) => [x + 7 / 128, y]));

/** Camera motion above these thresholds invalidates the whole history. */
const CUT_DISTANCE = 2.5; // metres
const CUT_ANGLE = 0.26; // radians (~15 deg)
const CUT_FOV = 6; // degrees

export class FrameState {
  constructor() {
    /** Seconds, monotonically increasing game time. */
    this.time = 0;
    this.prevTime = 0;
    this.dt = 0;
    /** Index into JITTER_PATTERN for the *current* frame. */
    this.jitterIndex = 0;
    /** Current jitter offset in pixels. */
    this.jitter = new THREE.Vector2();
    /** Jitter used by the frame currently stored in the history buffer. */
    this.prevJitter = new THREE.Vector2();
    /** Jitter-only part of the current-to-previous UV offset. */
    this.jitterDelta = new THREE.Vector2();
    /** Jitter amplitude multiplier (1 = JITTER_PATTERN as authored). */
    this.jitterScale = 0.5;
    /** Unjittered projection of the current frame (restored in endFrame). */
    this.baseProjection = new THREE.Matrix4();
    this.baseProjectionInverse = new THREE.Matrix4();
    /** Jittered P*V of the current frame and its inverse. */
    this.viewProj = new THREE.Matrix4();
    this.invViewProj = new THREE.Matrix4();
    /** Jittered P*V of the previous frame (what the history was rendered with). */
    this.prevViewProj = new THREE.Matrix4();
    this.hasPrev = false;
    /** True when the camera moved far enough that history must be dropped. */
    this.cut = true;
    /** Set by resize / quality rebuild / explicit reset. */
    this.resetRequested = true;
    this.size = new THREE.Vector2(1, 1);
    this._pos = new THREE.Vector3();
    this._quat = new THREE.Quaternion();
    this._prevPos = new THREE.Vector3();
    this._prevQuat = new THREE.Quaternion();
    this._prevFov = 60;
  }

  setSize(width, height) {
    this.size.set(Math.max(1, width), Math.max(1, height));
    this.resetRequested = true;
  }

  reset() {
    this.resetRequested = true;
    this.hasPrev = false;
  }

  /**
   * Advance one frame: detect cuts, pick the next jitter phase and bake it into
   * the camera projection. Call once per frame before `composer.render()`.
   *
   * @param {THREE.Camera} camera
   * @param {number} time seconds
   * @param {number} dt seconds since the previous frame
   * @returns {boolean} true when history must be dropped this frame
   */
  beginFrame(camera, time, dt) {
    this.prevTime = this.time;
    this.time = time;
    this.dt = dt;
    camera.updateMatrixWorld();
    camera.getWorldPosition(this._pos);
    camera.getWorldQuaternion(this._quat);

    if (!this.hasPrev) {
      this.cut = true;
    } else {
      const moved = this._pos.distanceTo(this._prevPos) > CUT_DISTANCE;
      const turned = this._quat.angleTo(this._prevQuat) > CUT_ANGLE;
      const zoomed = Math.abs(camera.fov - this._prevFov) > CUT_FOV;
      this.cut = moved || turned || zoomed;
    }

    this.jitterIndex = (this.jitterIndex + 1) % JITTER_PATTERN.length;
    const [jx, jy] = JITTER_PATTERN[this.jitterIndex];
    const scale = this.resetRequested || this.cut ? 0 : this.jitterScale;
    this.prevJitter.copy(this.jitter);
    this.jitter.set(jx * scale, jy * scale);
    // Adding to projection[8/9] shifts the projected UV in the opposite direction.
    this.jitterDelta.set(
      (this.jitter.x - this.prevJitter.x) / this.size.x,
      (this.jitter.y - this.prevJitter.y) / this.size.y,
    );

    this.baseProjection.copy(camera.projectionMatrix);
    this.baseProjectionInverse.copy(camera.projectionMatrixInverse);
    const e = camera.projectionMatrix.elements;
    e[8] += (this.jitter.x * 2) / this.size.x;
    e[9] += (this.jitter.y * 2) / this.size.y;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.invViewProj.copy(this.viewProj).invert();

    const dropped = this.resetRequested || this.cut || !this.hasPrev;
    // On a dropped frame the history is dead; reprojecting with the current
    // matrix keeps the (unused) uniforms finite instead of yanking the camera
    // back to the previous frame's matrix while the history is invalidated.
    if (dropped) this.prevViewProj.copy(this.viewProj);
    this.resetRequested = false;
    return dropped;
  }

  /** Restore the unjittered projection and promote this frame to "previous". */
  endFrame(camera) {
    camera.projectionMatrix.copy(this.baseProjection);
    camera.projectionMatrixInverse.copy(this.baseProjectionInverse);
    this.prevViewProj.copy(this.viewProj);
    this._prevPos.copy(this._pos);
    this._prevQuat.copy(this._quat);
    this._prevFov = camera.fov;
    this.hasPrev = true;
  }

  /** Project a world position with the previous frame's jittered matrix. */
  projectPrev(world, out) {
    out.copy(world).applyMatrix4(this.prevViewProj);
    return out;
  }

  get config() {
    return {
      time: this.time,
      prevTime: this.prevTime,
      jitterIndex: this.jitterIndex,
      jitter: [this.jitter.x, this.jitter.y],
      cut: this.cut,
      hasPrev: this.hasPrev,
    };
  }
}
