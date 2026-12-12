/**
 * SANDSTRIKE // src/weapons/gatling/effect.js
 *
 * M-77 6-barrel rotary gatling VFX & SFX class.
 * Handles high-rate tracers, rotary spin audio rate modulation, alternating
 * brass casing ejection, and dynamic glowing barrel heat emissive intensity.
 */
import { BaseWeaponEffect } from '../../effects/base-weapon-effect.js';
import { clamp } from '../shared.js';

export class GatlingEffect extends BaseWeaponEffect {
  get muzzleFlashPower() {
    return 1.2;
  }

  get shotAudioKind() {
    return 'gatling';
  }

  get tracerWidth() {
    return 0.024;
  }

  get tracerDuration() {
    return 0.055;
  }

  /** Modulate mechanical rotary whir sound with current barrel spin [0..1]. */
  onSpinRate(spin) {
    try {
      this.audio?.gatlingSpinRate?.(spin);
    } catch { /* audio optional */ }
  }

  /** Eject casings on alternating shots so 2400 RPM doesn't saturate the chunk pool. */
  onEjectCasing(system) {
    system._gatlingCasingFlip ^= 1;
    if (!system._gatlingCasingFlip) return;
    super.onEjectCasing(system, { x: 0.072, y: 0.045, z: 0.02, scale: 0.85 });
  }

  /** Drive the six-barrel heat-glow emissive material from current `_barrelHeat`. */
  update(_dt, system) {
    if (system.barrelHeatMat) {
      system.barrelHeatMat.emissiveIntensity = Math.pow(clamp(system._barrelHeat, 0, 1), 1.35) * 3.4;
    }
  }
}
