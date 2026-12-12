/**
 * SANDSTRIKE // src/weapons/base/base-shotgun-weapon.js
 *
 * Pump-action / tactical shotgun category base class (`BaseShotgunWeapon`).
 *
 * Inherits from `BaseWeapon` and implements multi-pellet hitscan bursts with
 * distance falloff, reciprocating forend pump cycle, and shell-by-shell loading
 * port choreography.
 */
import { BaseWeapon } from './base-weapon.js';
import { POSE, clamp, damp, smoothStep } from '../shared.js';

export class BaseShotgunWeapon extends BaseWeapon {
  constructor(id, system) {
    super(id, system);
    this._pumpOffset = 0;
  }

  /** Multi-pellet hitscan burst with distance falloff + pump action trigger. */
  fire(_slot) {
    const sys = this.system;
    const stats = this.stats;
    sys._cameraBasis();
    const pellets = Math.max(1, Math.round(Number(stats.pellets) || 8));
    const spread = sys._currentSpread(stats);
    const range = Number(stats.range) || 75;
    const muzzle = sys._muzzleWorldPoint(sys._muzzleWorld);
    this.consumeRound(stats);
    let anyHit = false;
    for (let i = 0; i < pellets; i++) {
      const direction = sys._spreadDirection(spread, sys._dir);
      const hit = sys._raycast(sys._origin, direction, range);
      if (hit) {
        sys._end.copy(hit.point);
        const damage = stats.damage * sys.damageMultiplier * this.falloff(stats, hit.distance);
        if (sys._damageEnemy(hit, direction, damage, stats, false)) anyHit = true;
      } else {
        sys._end.copy(sys._origin).addScaledVector(direction, range);
      }
      this.effect.onPelletTracer(muzzle, sys._end, stats);
    }
    if (anyHit) sys.shotsHit++;
    sys._pumpDuration = Math.max(0.05, Number(stats.pumpTime) || 0.5);
    sys._pumpTimer = sys._pumpDuration;
    this.effect.onEjectCasing(sys);
    return true;
  }

  updateHandles(dt, reloadT, base) {
    super.updateHandles(dt, reloadT, base);
    const sys = this.system;
    const pump = sys.pump;
    let pumpOffset = 0;
    if (pump && base.pump) {
      const rest = base.pump;
      if (sys._pumpTimer > 0) {
        const duration = Math.max(0.05, sys._pumpDuration);
        const p = 1 - clamp(sys._pumpTimer / duration, 0, 1);
        pumpOffset = Math.sin(Math.PI * p) * POSE.pumpTravel;
        pump.position.z = rest.position.z + pumpOffset;
      } else if (sys.reloading && reloadT > 0.76 && reloadT < 0.94) {
        pumpOffset = Math.sin(smoothStep(0.76, 0.94, reloadT) * Math.PI) * POSE.pumpTravel;
        pump.position.z = rest.position.z + pumpOffset;
      } else {
        pump.position.z = damp(pump.position.z, rest.position.z, 16, dt);
        pumpOffset = pump.position.z - rest.position.z;
      }
    }
    if (sys._pumpTimer > 0) sys._pumpTimer = Math.max(0, sys._pumpTimer - dt);
    this._pumpOffset = pumpOffset;
  }

  animateLeftHand(dt, reloadT, restP, restR, _base) {
    const sys = this.system;
    const lh = sys.leftHand;
    if (!lh) return;
    if (sys.reloading) {
      const portX = -0.048;
      const portY = -0.115;
      const portZ = 0.045;
      let tx = restP.x;
      let ty = restP.y;
      let tz = restP.z;
      const rx = restR.x;
      const ry = restR.y;
      let rz = restR.z;
      if (reloadT < 0.18) {
        const k = smoothStep(0.0, 0.18, reloadT);
        tx = restP.x + (portX - restP.x) * k;
        ty = restP.y + (portY - restP.y) * k;
        tz = restP.z + (portZ - restP.z) * k;
        rz = restR.z - 0.52 * k;
      } else if (reloadT < 0.68) {
        const cycle = Math.sin(clamp((reloadT - 0.18) / 0.50, 0, 1) * Math.PI * 4);
        tx = portX + Math.max(0, cycle) * 0.022;
        ty = portY - 0.045 + Math.max(0, cycle) * 0.055;
        tz = portZ;
        rz = restR.z - 0.52;
      } else if (reloadT < 0.76) {
        const k = smoothStep(0.68, 0.76, reloadT);
        tx = portX + (restP.x - portX) * k;
        ty = portY + (restP.y - portY) * k;
        tz = portZ + (restP.z - portZ) * k;
        rz = restR.z - 0.52 * (1 - k);
      } else {
        tz = restP.z + this._pumpOffset;
      }
      lh.position.set(tx, ty, tz);
      lh.rotation.set(rx, ry, rz);
      return;
    }

    const targetZ = restP.z + this._pumpOffset;
    if (dt > 0) {
      lh.position.x = damp(lh.position.x, restP.x, 18, dt);
      lh.position.y = damp(lh.position.y, restP.y, 18, dt);
      lh.position.z = damp(lh.position.z, targetZ, 26, dt);
      lh.rotation.x = damp(lh.rotation.x, restR.x, 18, dt);
      lh.rotation.y = damp(lh.rotation.y, restR.y, 18, dt);
      lh.rotation.z = damp(lh.rotation.z, restR.z, 18, dt);
    } else {
      lh.position.set(restP.x, restP.y, targetZ);
      lh.rotation.copy(restR);
    }
  }
}
