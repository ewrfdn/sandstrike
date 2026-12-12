/**
 * SANDSTRIKE // src/weapons/base/base-launcher-weapon.js
 *
 * Rocket / warhead launcher category base class (`BaseLauncherWeapon`).
 *
 * Inherits from `BaseWeapon` and implements:
 *   - Strict single-chamber bore (`magSize = 1`; capacity upgrades expand
 *     reserve warheads so EVERY single shot plays the full reload animation!)
 *   - Pooled rocket launch + point-blank obstruction detonation
 *   - Post-shot automatic reload timer (plus auto-reload when re-equipping empty)
 *   - Expanding shockwave damage sweep synced 1:1 to visual shockwave radius,
 *     with continuous center-out radial decay and building cover attenuation!
 */
import { BaseWeapon } from './base-weapon.js';
import { UPGRADE, clamp } from '../shared.js';

export class BaseLauncherWeapon extends BaseWeapon {
  /** Single-chamber launcher: bore always holds 1 warhead; upgrades grow reserve. */
  recomputeMagSize(slot) {
    if (slot.stats.disposable) {
      super.recomputeMagSize(slot);
      return;
    }
    const ext = clamp(slot.magExtension, 0, UPGRADE.magExtensionMax);
    slot.magSize = slot.stats.magSize;
    slot.mag = Math.min(slot.mag, slot.magSize);
    slot.reserveMax = slot.stats.reserveMax + ext;
    slot.reserve = Math.min(slot.reserve, slot.reserveMax);
  }

  applyMagUpgrade(slot, gain) {
    slot.magExtension = Math.min(UPGRADE.magExtensionMax, slot.magExtension + gain);
    this.recomputeMagSize(slot);
    if (!slot.stats.disposable) {
      slot.reserve = Math.min(slot.reserveMax, slot.reserve + gain);
    }
  }

  /** Re-equipping an empty reloadable launcher automatically triggers warhead reload. */
  onEquip() {
    const sys = this.system;
    if (!this.stats.disposable && sys.mag <= 0 && sys.reserve > 0) {
      sys._rpgAutoReloadTimer = 0.26;
    }
  }

  /** Launch a rocket projectile (or detonate immediately on point-blank obstruction). */
  fire(_slot) {
    const sys = this.system;
    const stats = this.stats;
    sys._cameraBasis();
    const direction = sys._spreadDirection(sys._currentSpread(stats), sys._dir);
    const muzzle = sys._muzzleWorldPoint(sys._muzzleWorld);
    const launchOffset = 0.52;
    sys._projOrigin.copy(sys._origin)
      .addScaledVector(direction, launchOffset)
      .addScaledVector(sys._up, -0.04);

    // Point-blank obstruction check so firing into cover or a point-blank enemy never tunnels.
    const closeHit = sys._raycast(sys._origin, direction, launchOffset + 0.08);
    const multiplier = sys.damageMultiplier;
    this.consumeRound(stats);

    // Launch ignition plume ahead of muzzle
    const launchFxPos = sys._end.copy(muzzle).addScaledVector(direction, 0.35);
    this.effect.onLaunchPlume(launchFxPos, direction);

    if (closeHit) {
      sys._hitNormal.copy(direction).negate();
      if (closeHit.face && closeHit.face.normal) {
        sys._hitNormal
          .copy(closeHit.face.normal)
          .applyMatrix3(sys._normalMatrix.getNormalMatrix(closeHit.object.matrixWorld))
          .normalize();
      }
      const node = closeHit.object ? sys._enemyNode(closeHit.object) : null;
      if (node && closeHit.object) {
        sys.shotsHit++;
        const direct = (Number(stats.damage) || 0) * multiplier;
        sys.enemies.damage(closeHit.object, direct, {
          point: closeHit.point,
          direction,
          headshot: sys._zoneHeadshot({ object: closeHit.object }, node),
          weapon: stats.id || this.id,
          weaponMode: 'rocket',
          headshotMultiplier: stats.headshotMultiplier,
          limbMultiplier: stats.limbMultiplier,
        });
      }
      this.detonate(closeHit.point, sys._hitNormal, direction, multiplier, !!closeHit.object && !node);
    } else {
      sys._spawnProjectile(sys._projOrigin, direction, stats, this);
      this.effect.onLaunchTracer(muzzle, sys._projOrigin, stats);
    }

    // Disposable launcher discards; reloadable launcher plays full reload after EVERY shot!
    if (stats.disposable) {
      sys._discardType = this.id;
      sys._discardTimer = sys._discardDuration;
    } else if (sys.mag <= 0 && sys.reserve > 0) {
      sys._rpgAutoReloadTimer = 0.22;
    }
    return true;
  }

  /**
   * Handle rocket detonation: delegate visual/audio/screen feedback to `this.effect`,
   * then drive shockwave-synchronized radial blast damage with building attenuation!
   */
  detonate(point, normal, direction, multiplier = 1, hitStatic = false) {
    const sys = this.system;
    const stats = this.stats;
    const radius = Number(stats.splashRadius) || 0;
    const splash = (Number(stats.splashDamage) || 0) * multiplier;
    const isNuclear = radius >= 18 || splash >= 2000;
    const shockDuration = clamp(Number(stats.shockwaveDuration) || 0.90, 0.25, 2.0);

    // 1. Trigger detonation VFX, SFX, thermal flash, and seismic screen shake via Effect class
    this.effect.onDetonate(sys, {
      point,
      normal,
      direction,
      radius,
      splash,
      isNuclear,
      shockDuration,
      hitStatic,
    });

    // 2. Shockwave-matched radial damage with center-out decay & building cover attenuation
    if (radius > 0 && splash > 0) {
      const blastNormal = normal ? { x: normal.x, y: normal.y, z: normal.z } : { x: 0, y: 1, z: 0 };
      const blastDir = direction ? { x: direction.x, y: direction.y, z: direction.z } : { x: 0, y: 0, z: -1 };
      const damageOpts = {
        normal: blastNormal,
        direction: blastDir,
        splashFalloff: stats.splashFalloff,
        splashFalloffExponent: stats.splashFalloffExponent,
        coverAttenuation: stats.coverAttenuation,
        maxRadius: radius,
        weapon: stats.id || this.id,
        occlude: true,
      };
      if (isNuclear) {
        // Epicenter fireball core hits immediately at t=0; outer shockwave sweeps
        // smoothly out to EXACTLY `radius` along the same curve as NuclearBlastPool!
        const hitSet = new Set();
        const coreR = Math.min(3.8, radius * 0.17);
        sys._damageArea(point, coreR, splash, { ...damageOpts, hitSet });
        sys._activeShockwaves.push({
          center: { x: point.x, y: point.y, z: point.z },
          normal: blastNormal,
          direction: blastDir,
          maxRadius: radius,
          duration: shockDuration,
          elapsed: 0,
          splash,
          splashFalloff: stats.splashFalloff,
          splashFalloffExponent: stats.splashFalloffExponent,
          coverAttenuation: stats.coverAttenuation,
          weapon: stats.id || this.id,
          hitSet,
        });
      } else {
        sys._damageArea(point, radius, splash, damageOpts);
      }
    }
    sys._applySelfDamage(stats, point, multiplier);
  }

  /** Advance post-shot auto-reload timer when launcher is equipped. */
  updateMode(dt, _ctx) {
    const sys = this.system;
    if (sys._rpgAutoReloadTimer > 0) {
      sys._rpgAutoReloadTimer = Math.max(0, sys._rpgAutoReloadTimer - dt);
      if (sys._rpgAutoReloadTimer === 0 && !sys.reloading && sys._switchT <= 0 && sys.mag <= 0 && sys.reserve > 0) {
        sys.startReload();
      }
    }
    this.effect.update(dt, sys);
  }

  /** Keep secondary nuclear aftershock shake ticking even if player switches weapons. */
  updateBackground(dt) {
    this.effect.updateAftershock(dt, this.system);
  }
}
