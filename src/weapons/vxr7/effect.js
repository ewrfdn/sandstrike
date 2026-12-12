/**
 * SANDSTRIKE // src/weapons/vxr7/effect.js
 *
 * VXR-7 tactical SMG / compact carbine VFX & SFX class.
 * Inherits shared muzzle flash, tracer, brass casing, and impact hooks from BaseWeaponEffect.
 */
import { BaseWeaponEffect } from '../../effects/base-weapon-effect.js';

export class Vxr7Effect extends BaseWeaponEffect {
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
}
