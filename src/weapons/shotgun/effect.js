/**
 * SANDSTRIKE // src/weapons/shotgun/effect.js
 *
 * SG-12 tactical shotgun VFX & SFX class.
 * Inherits BaseWeaponEffect and tunes heavy muzzle blaze, thin multi-pellet
 * buckshot tracers, and larger 12-gauge shell ejection.
 */
import { BaseWeaponEffect } from '../../effects/base-weapon-effect.js';

export class ShotgunEffect extends BaseWeaponEffect {
  get muzzleFlashPower() {
    return 1.35;
  }

  get shotAudioKind() {
    return 'shotgun';
  }

  get casingScale() {
    return 0.95;
  }

  /** Individual buckshot pellet tracer. */
  onPelletTracer(from, to, stats) {
    this.onTracer(from, to, stats, {
      color: stats.tracerColor ?? 0xffd9a0,
      width: 0.018,
      duration: 0.055,
    });
  }
}
