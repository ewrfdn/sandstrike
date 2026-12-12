/**
 * Snapshot of every object's world matrix, taken once per frame *after* the
 * scene has been posed. Anything that needs "where was this object last frame"
 * (the velocity pass, future temporal effects, motion blur) asks here instead
 * of each system keeping its own copy.
 *
 * The snapshot is committed at the end of the frame on purpose: the game's
 * update step rewrites transforms between renders, so the matrix that was used
 * for the previous frame is exactly what `commit()` captured then.
 */

import * as THREE from 'three';

const EPSILON = 1e-6;

export class TransformHistory {
  constructor() {
    /** @type {WeakMap<THREE.Object3D, Float32Array>} */
    this._prev = new WeakMap();
    this._tmp = new THREE.Matrix4();
    this.tracked = 0;
  }

  /** Copy the current world matrices of mesh objects into the previous-frame slots. */
  commit(root) {
    if (!root) return;
    let count = 0;
    const prevMap = this._prev;
    const visit = (object) => {
      if (object.isMesh) {
        let prev = prevMap.get(object);
        if (prev === undefined) {
          prev = new Float32Array(16);
          prevMap.set(object, prev);
        }
        prev.set(object.matrixWorld.elements);
        count++;
      }
      const children = object.children;
      for (let i = 0, len = children.length; i < len; i++) {
        visit(children[i]);
      }
    };
    const rootChildren = root.children;
    for (let i = 0, len = rootChildren.length; i < len; i++) {
      visit(rootChildren[i]);
    }
    this.tracked = count;
  }

  /** @returns {Float32Array|null} previous-frame world matrix (column-major). */
  prevMatrix(object) {
    return this._prev.get(object) ?? null;
  }

  /** Copy the previous world matrix into `out`. Returns false when unknown. */
  prevMatrixTo(object, out) {
    const prev = this._prev.get(object);
    if (prev === undefined) return false;
    out.fromArray(prev);
    return true;
  }

  /**
   * True when the object moved (or is new) since the last commit. This is what
   * makes the velocity pass automatic: any mesh whose transform changed is
   * treated as a mover without a single line in the model or the game code.
   */
  hasMoved(object) {
    const prev = this._prev.get(object);
    if (prev === undefined) return true;
    const now = object.matrixWorld.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(prev[i] - now[i]) > EPSILON) return true;
    }
    return false;
  }

  forget(object) {
    this._prev.delete(object);
  }

  dispose() {
    this._prev = new WeakMap();
    this.tracked = 0;
  }
}
