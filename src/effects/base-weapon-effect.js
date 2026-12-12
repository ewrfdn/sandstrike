/**
 * SANDSTRIKE // src/effects/base-weapon-effect.js
 *
 * Abstract / reusable base class for per-weapon VFX & SFX composition.
 *
 * Each weapon folder (`src/weapons/<id>/effect.js`) subclasses BaseWeaponEffect
 * to encapsulate its own muzzle flash, tracer style, shell ejection, impact
 * response, recoil/shake/flash feedback, rocket trail, or nuclear detonation,
 * while inheriting shared viewmodel-to-world helpers and common combat VFX hooks.
 */
import * as THREE from 'three';
import { clamp, rand } from '../utils.js';

export class BaseWeaponEffect {
  /**
   * @param {object} weapon owning BaseWeapon instance
   * @param {{ effects?: object, audio?: object }} [deps]
   */
  constructor(weapon, { effects = null, audio = null } = {}) {
    this.weapon = weapon;
    this.effects = effects || null;
    this.audio = audio || null;

    // Shared scratch vectors (zero per-shot allocations)
    this._ejectView = new THREE.Vector3();
    this._ejectWorld = new THREE.Vector3();
    this._ejectVel = new THREE.Vector3();
    this._ejectJitter = new THREE.Vector3();
    this._camDir = new THREE.Vector3();
    this._hitNormal = new THREE.Vector3();
    this._normalMatrix = new THREE.Matrix3();
  }

  /** Re-bind runtime FX/audio handles if injected lazily. */
  bind({ effects, audio } = {}) {
    if (effects !== undefined) this.effects = effects;
    if (audio !== undefined) this.audio = audio;
  }

  /**
   * Default viewmodel flash + shot audio fired on every trigger discharge.
   * Subclasses override `muzzleFlashPower`, `shotAudioKind`, or `onFire()`.
   */
  get muzzleFlashPower() {
    return 1.0;
  }

  get shotAudioKind() {
    return 'rifle';
  }

  get tracerWidth() {
    return 0.028;
  }

  get tracerDuration() {
    return 0.06;
  }

  get casingScale() {
    return 0.8;
  }

  /** Trigger viewmodel muzzle flash + weapon firing sound. */
  onShotStart(system, stats) {
    system._muzzleFlash(this.muzzleFlashPower);
    this.audio?.shoot?.(this.shotAudioKind);
  }

  /** Spawn a bullet tracer from world muzzle point to target point. */
  onTracer(from, to, stats, overrides = null) {
    const color = (overrides && overrides.color !== undefined)
      ? overrides.color
      : (stats.tracerColor ?? 0xffd58a);
    const width = (overrides && overrides.width !== undefined)
      ? overrides.width
      : this.tracerWidth;
    const duration = (overrides && overrides.duration !== undefined)
      ? overrides.duration
      : this.tracerDuration;
    this.effects?.tracer?.(from, to, { color, width, duration });
  }

  /** Eject a spent shell casing from the weapon's ejection port. */
  onEjectCasing(system, { x = 0.062, y = 0.055, z = 0.0, sideSign = 1, scale = this.casingScale } = {}) {
    if (!system.gun || !system.camera) return;
    system.camera.updateMatrixWorld();
    system.gun.updateWorldMatrix(true, false);
    system.gun.localToWorld(this._ejectView.set(x * sideSign, y, z));
    system._viewmodelToWorld(this._ejectView, this._ejectWorld);
    const cameraDir = system.camera.getWorldDirection(this._camDir);
    const roll = rand(-0.5, 0.5);
    this._ejectVel.copy(system._right)
      .multiplyScalar(rand(1.3, 3.4) * sideSign)
      .addScaledVector(system._up, rand(1.1, 2.7))
      .addScaledVector(cameraDir, rand(-1.1, -0.2))
      .add(this._ejectJitter.set(rand(-1.1, 1.1), rand(-0.5, 0.9), rand(-1.1, 1.1)))
      .applyAxisAngle(cameraDir, roll);
    this.effects?.shellCasing?.(this._ejectWorld, this._ejectVel, { scale });
  }

  /** World-surface bullet impact VFX & SFX. */
  onWorldImpact(hit, direction, scale = 0.9) {
    const surface = (hit.object && hit.object.userData && hit.object.userData.surface) || 'stone';
    this._hitNormal.copy(direction).negate();
    if (hit.face && hit.face.normal) {
      this._hitNormal
        .copy(hit.face.normal)
        .applyMatrix3(this._normalMatrix.getNormalMatrix(hit.object.matrixWorld))
        .normalize();
    }
    this.effects?.impact?.(hit.point, this._hitNormal, { surface, scale, direction });
    this.audio?.impact?.(surface, hit.distance);
  }

  /** Reload audio cues ('start' | 'magOut' | 'magIn' | 'bolt'). */
  onReloadCue(stage) {
    switch (stage) {
      case 'start':
        this.audio?.reloadStart?.();
        break;
      case 'magOut':
      case 'magIn':
        this.audio?.reloadMagIn?.();
        break;
      case 'bolt':
        this.audio?.reloadBolt?.();
        break;
      default:
        break;
    }
  }

  /** Per-frame effect update hook (e.g. rotary barrel heat glow, delayed seismic rumble). */
  update(_dt, _system) {}

  reset() {}
  dispose() {}
}
