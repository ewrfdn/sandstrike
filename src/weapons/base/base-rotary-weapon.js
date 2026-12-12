/**
 * SANDSTRIKE // src/weapons/base/base-rotary-weapon.js
 *
 * Rotary gatling / minigun category base class (`BaseRotaryWeapon`).
 *
 * Inherits from `BaseWeapon` and implements barrel spin-up/down gating, RMB
 * pre-spin, sub-frame multi-shot firing (2400 RPM), barrel thermal glow,
 * rotary cluster spin animation, and under-gearbox ammo-box reload.
 */
import { BaseWeapon } from './base-weapon.js';
import { clamp, damp, smoothStep } from '../shared.js';

export class BaseRotaryWeapon extends BaseWeapon {
  get isAutomatic() {
    return true;
  }

  get maxShotsPerFrame() {
    return 4;
  }

  canFire(_slot) {
    const threshold = this.stats.spinFireThreshold ?? 0.4;
    return this.system.spin >= threshold;
  }

  /** High-rate rotary hitscan fire with thermal accumulation & alternating casings. */
  fire(_slot) {
    const sys = this.system;
    const stats = this.stats;
    sys._cameraBasis();
    const direction = sys._spreadDirection(sys._currentSpread(stats), sys._dir);
    const hit = sys._raycast(sys._origin, direction, 280);
    this.consumeRound(stats);
    sys._barrelHeat = clamp(sys._barrelHeat + 0.014, 0, 1);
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

  /** Update rotary barrel spin-up, spin audio, and barrel heat glow. */
  updateMode(dt, { canAutoFire, sprinting }) {
    const sys = this.system;
    const stats = this.stats;
    const canSpin = !sys.reloading && sys._switchT <= 0 && (sys.mag > 0 || sys.reserve > 0);
    const wantsFullSpin = sys.triggerDown && canSpin;
    const wantsPreSpin = sys.aiming && canSpin && !sprinting;
    const targetSpin = wantsFullSpin ? 1 : (wantsPreSpin ? 0.68 : 0);
    const upRate = 1 / Math.max(0.05, Number(stats.spinUpTime) || 0.46);
    const downRate = 1 / Math.max(0.05, Number(stats.spinDownTime) || 0.9);
    if (sys.spin < targetSpin) {
      sys.spin = Math.min(targetSpin, sys.spin + upRate * dt);
    } else if (sys.spin > targetSpin) {
      sys.spin = Math.max(targetSpin, sys.spin - downRate * dt);
    }
    const spinSound = sys.spin > 0.03;
    sys._setSpinSound(spinSound);
    if (spinSound) {
      this.effect.onSpinRate(sys.spin);
    }
    if (!canAutoFire || sys.mag <= 0) {
      sys._barrelHeat = damp(sys._barrelHeat, 0, 0.72, dt);
    }
    this.effect.update(dt, sys);
  }

  onUnequip() {
    this.system.spin = 0;
    this.system._setSpinSound(false);
  }

  updateHandles(dt, reloadT, base) {
    super.updateHandles(dt, reloadT, base);
    const sys = this.system;
    if (sys.barrels) {
      const restZ = base.barrels ? base.barrels.rotation.z : 0;
      sys._barrelAngle += dt * (4.5 + 27.5 * sys.spin) * sys.spin;
      sys.barrels.rotation.z = restZ + sys._barrelAngle;
    }
  }

  animateLeftHand(dt, reloadT, restP, restR, base) {
    const sys = this.system;
    const lh = sys.leftHand;
    if (!lh) return;
    if (sys.reloading && base.magazine) {
      const boxX = 0.055;
      const boxY = -0.22;
      const boxZ = 0.02;
      let tx = restP.x;
      let ty = restP.y;
      let tz = restP.z;
      const rx = restR.x;
      const ry = restR.y;
      let rz = restR.z;
      if (reloadT < 0.18) {
        const k = smoothStep(0.0, 0.18, reloadT);
        tx = restP.x + (boxX - restP.x) * k;
        ty = restP.y + (boxY - restP.y) * k;
        tz = restP.z + (boxZ - restP.z) * k;
        rz = restR.z - 0.45 * k;
      } else if (reloadT < 0.74) {
        const dip = Math.sin(smoothStep(0.18, 0.74, reloadT) * Math.PI);
        tx = boxX;
        ty = boxY - dip * 0.22;
        tz = boxZ;
        rz = restR.z - 0.45;
      } else {
        const k = smoothStep(0.74, 1.0, reloadT);
        tx = boxX + (restP.x - boxX) * k;
        ty = boxY + (restP.y - boxY) * k;
        tz = boxZ + (restP.z - boxZ) * k;
        rz = restR.z - 0.45 * (1 - k);
      }
      lh.position.set(tx, ty, tz);
      lh.rotation.set(rx, ry, rz);
      return;
    }
    super.animateLeftHand(dt, reloadT, restP, restR, base);
  }
}
