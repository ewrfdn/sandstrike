/**
 * SANDSTRIKE // src/weapons/base/base-smg-weapon.js
 *
 * Automatic SMG / compact carbine category base class (`BaseSmgWeapon`).
 *
 * Inherits from `BaseWeapon` and implements shared automatic hitscan fire,
 * box/stick magazine drop & spare insertion, and charging-handle rack timing.
 */
import { BaseWeapon } from './base-weapon.js';
import { POSE, clamp, damp, smoothStep } from '../shared.js';

export class BaseSmgWeapon extends BaseWeapon {
  get isAutomatic() {
    return true;
  }

  get maxShotsPerFrame() {
    return 2;
  }

  /** Automatic hitscan shot with slight long-range falloff, tracer & casing ejection. */
  fire(_slot) {
    const sys = this.system;
    const stats = this.stats;
    sys._cameraBasis();
    const direction = sys._spreadDirection(sys._currentSpread(stats), sys._dir);
    const hit = sys._raycast(sys._origin, direction, 280);
    this.consumeRound(stats);
    if (hit) {
      sys._end.copy(hit.point);
      const falloff = clamp(1 - (hit.distance / 280) * 0.18, 0.84, 1);
      sys._damageEnemy(hit, direction, stats.damage * sys.damageMultiplier * falloff, stats);
    } else {
      sys._end.copy(sys._origin).addScaledVector(direction, 220);
    }
    const muzzle = sys._muzzleWorldPoint(sys._muzzleWorld);
    this.effect.onTracer(muzzle, sys._end, stats);
    this.effect.onEjectCasing(sys);
    return true;
  }

  /** Animate magazine pull/drop, spare magazine rise, charging handle rack, bolt & trigger. */
  updateHandles(dt, reloadT, base) {
    super.updateHandles(dt, reloadT, base);
    const sys = this.system;

    const magazine = sys.magazine;
    let magDrop = 0;
    if (magazine && base.magazine) {
      const rest = base.magazine;
      if (sys.reloading) {
        if (reloadT < 0.16) {
          magDrop = 0;
          magazine.visible = true;
        } else if (reloadT < 0.44) {
          magDrop = smoothStep(0.16, 0.44, reloadT);
          magazine.visible = true;
        } else if (reloadT < 0.70) {
          magDrop = 1;
          magazine.visible = false;
        } else {
          magDrop = 0;
          magazine.visible = true;
        }
        magazine.position.set(
          rest.position.x - magDrop * 0.03,
          rest.position.y - magDrop * POSE.magDrop,
          rest.position.z + magDrop * 0.02,
        );
        magazine.rotation.x = rest.rotation.x - magDrop * POSE.magDropRot;
      } else {
        magazine.visible = true;
        magazine.position.x = damp(magazine.position.x, rest.position.x, 20, dt);
        magazine.position.y = damp(magazine.position.y, rest.position.y, 20, dt);
        magazine.position.z = damp(magazine.position.z, rest.position.z, 20, dt);
        magazine.rotation.x = damp(magazine.rotation.x, rest.rotation.x, 20, dt);
      }
    }

    const spare = sys.spareMagazine;
    if (spare && base.spareMagazine) {
      const rest = base.spareMagazine;
      if (sys.reloading && reloadT >= 0.48 && reloadT < 0.72) {
        const p = smoothStep(0.50, 0.70, reloadT);
        spare.visible = true;
        spare.position.set(
          rest.position.x - 0.10 * (1 - p),
          rest.position.y - 0.30 * (1 - p),
          rest.position.z + 0.04 * (1 - p),
        );
        spare.rotation.set(
          rest.rotation.x - 0.25 * (1 - p),
          rest.rotation.y,
          rest.rotation.z - 0.28 * (1 - p),
        );
      } else {
        spare.visible = false;
      }
    }

    const charging = sys.charging;
    this._chargePull = 0;
    if (charging && base.charging) {
      const rest = base.charging;
      if (sys.reloading && reloadT > 0.76 && reloadT < 0.91) {
        this._chargePull = Math.sin(smoothStep(0.76, 0.90, reloadT) * Math.PI);
        charging.position.z = rest.position.z + this._chargePull * POSE.chargePull;
      } else {
        charging.position.z = damp(charging.position.z, rest.position.z, 18, dt);
      }
    }
  }
}
