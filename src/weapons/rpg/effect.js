/**
 * SANDSTRIKE // src/weapons/rpg/effect.js
 *
 * RPG-7V2 tactical nuclear launcher VFX & SFX class (`RpgNuclearEffect`).
 *
 * Composed onto `RpgWeapon`: owns launch ignition plume, rocket flight exhaust
 * trail, nuclear 3D shockwave + mushroom cloud detonation, thermal screen flash,
 * primary + delayed seismic aftershock screen shake, and tectonic nuclear SFX.
 */
import { emit } from '../../bus.js';
import { BaseWeaponEffect } from '../../effects/base-weapon-effect.js';
import { clamp } from '../shared.js';

export class RpgNuclearEffect extends BaseWeaponEffect {
  get muzzleFlashPower() {
    return 1.5;
  }

  get shotAudioKind() {
    return 'rocket';
  }

  /** Forward booster ignition burst positioned ahead of the hollow muzzle. */
  onLaunchPlume(launchFxPos, direction) {
    this.effects?.muzzleFlash?.(launchFxPos, direction, { scale: 1.05, color: 0xffa648 });
    this.effects?.sparks?.(launchFxPos, direction, { count: 14, color: 0xffb850, speed: 11, scale: 0.9 });
    this.effects?.dustBurst?.(launchFxPos, { count: 5, scale: 0.55 });
  }

  /** Initial bright motor ignition streak right out of the launcher tube. */
  onLaunchTracer(muzzle, projOrigin, stats) {
    this.onTracer(muzzle, projOrigin, stats, {
      color: stats.tracerColor ?? 0xff9a55,
      width: 0.11,
      duration: 0.14,
    });
  }

  /** Per-frame flying rocket exhaust smoke + glowing thruster streak. */
  onProjectileTrail(prevPos, nextPos, stats) {
    if (typeof this.effects?.rocketTrail === 'function') {
      this.effects.rocketTrail(prevPos, nextPos, { scale: 1.0 });
    }
    this.effects?.tracer?.(prevPos, nextPos, {
      color: stats.tracerColor ?? 0xff9a55,
      width: 0.065,
      duration: 0.10,
    });
  }

  /**
   * Full nuclear (or heavy/standard) detonation VFX, SFX, brief thermal flash,
   * and distance-attenuated primary + delayed shockwave camera shake.
   */
  onDetonate(system, { point, normal, radius, splash, isNuclear, shockDuration, hitStatic }) {
    const isHeavy = !isNuclear && (radius >= 8 || splash >= 500);
    if (isNuclear && typeof this.effects?.nuclearExplosion === 'function') {
      this.effects.nuclearExplosion(point, {
        scale: clamp(2.4 + radius * 0.06, 3.4, 4.4),
        radius,
        shockDuration,
        color: 0xff6818,
        normal,
        surfaceHit: hitStatic,
      });
      this.effects?.sparks?.(point, normal, { count: 72, color: 0xffc858, speed: 24, scale: 2.3 });
      if (typeof this.audio?.nuclearExplosion === 'function') {
        this.audio.nuclearExplosion(1.0);
      } else {
        this.audio?.explosion?.(3.0);
      }
    } else if ((isHeavy || isNuclear) && typeof this.effects?.heavyExplosion === 'function') {
      this.effects.heavyExplosion(point, {
        scale: clamp(1.95 + radius * 0.055, 2.2, 3.6),
        radius,
        color: 0xff6a1a,
        normal,
        surfaceHit: hitStatic,
      });
      this.effects?.sparks?.(point, normal, { count: 48, color: 0xffb848, speed: 18, scale: 1.9 });
      this.audio?.explosion?.(2.5);
    } else {
      this.effects?.explosion?.(point, {
        scale: clamp(0.9 + radius * 0.05, 0.8, 1.8),
        normal,
        surfaceHit: hitStatic,
      });
      this.effects?.sparks?.(point, normal, { count: 22, color: 0xffb040, speed: 10, scale: 1.2 });
      this.effects?.dustBurst?.(point, { count: 14, scale: 1.3 });
      this.audio?.explosion?.(1);
    }

    // Distance-attenuated shockwave screen shake & brief crisp nuclear thermal flash
    let shake = clamp(0.35 + radius * 0.05, 0.35, 1.15);
    if ((isNuclear || isHeavy) && system.player?.position) {
      const p = system.player.position;
      const dist = Math.hypot(p.x - point.x, p.y - point.y, p.z - point.z);
      if (isNuclear) {
        const proximity = clamp(1 - dist / 85, 0.45, 1.0);
        shake = clamp(0.85 + proximity * 0.75, 0.85, 1.6);
        const flashStr = clamp(0.24 + proximity * 0.30, 0.24, 0.54);
        emit('fx:nukeflash', { strength: flashStr });
        system._nukeShakeTimer = 0.38;
        system._nukeShakeStrength = shake * 0.68;
      } else {
        const proximity = clamp(1 - dist / 48, 0.42, 1.0);
        shake = clamp(0.55 + proximity * 0.65, 0.5, 1.2);
        if (dist < 20) {
          emit('fx:hitflash', { strength: clamp((1 - dist / 20) * 0.45, 0.08, 0.45) });
        }
      }
    } else if (isNuclear) {
      shake = 1.45;
      emit('fx:nukeflash', { strength: 0.48 });
      system._nukeShakeTimer = 0.38;
      system._nukeShakeStrength = 0.95;
    }
    emit('fx:shake', { intensity: shake, source: isNuclear ? 'nuclear' : 'rocket' });
  }

  /** Delayed secondary seismic shockwave camera rumble once blast wave arrives. */
  updateAftershock(dt, system) {
    if (system._nukeShakeTimer > 0) {
      system._nukeShakeTimer = Math.max(0, system._nukeShakeTimer - dt);
      if (system._nukeShakeTimer === 0 && system._nukeShakeStrength > 0) {
        emit('fx:shake', { intensity: system._nukeShakeStrength, source: 'nuclear-aftershock' });
        system._nukeShakeStrength = 0;
      }
    }
  }
}
