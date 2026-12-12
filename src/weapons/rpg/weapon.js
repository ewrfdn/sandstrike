/**
 * SANDSTRIKE // src/weapons/rpg/weapon.js
 *
 * RPG-7V2 tactical nuclear rocket launcher concrete weapon class.
 *
 * Inheritance: BaseWeapon -> BaseLauncherWeapon -> RpgWeapon
 * Composition: RpgNuclearEffect (`./effect.js`)
 * Model Binding: `src/models/weapons/rpg7.js`
 */
import * as rpg7Model from '../../models/weapons/rpg7.js';
import { BaseLauncherWeapon } from '../base/base-launcher-weapon.js';
import { HIP_ROLL, clamp, smoothStep } from '../shared.js';
import { RpgNuclearEffect } from './effect.js';

export class RpgWeapon extends BaseLauncherWeapon {
  constructor(system) {
    super('rpg', system);
  }

  createEffect(deps) {
    return new RpgNuclearEffect(this, deps);
  }

  /** Direct 3D model binding owned by the concrete RPG-7V2 weapon class. */
  get modelBinding() {
    return {
      id: 'rpg',
      heldScale: 0.62,
      createMaterials: rpg7Model.createMaterials,
      buildWeapon: rpg7Model.buildWeapon,
      buildHands: rpg7Model.buildHands,
    };
  }

  /** Dedicated front-muzzle reload framing: tilt open hollow bore prominently into view. */
  applyViewmodelTransform(gunRoot, ctx) {
    const sys = this.system;
    if (sys.reloading) {
      const { hipX, hipY, hipZ, adsX, adsY, adsZ, breathe, stance, ads, sway, reloadT, dip, vibX, vibY } = ctx;
      const rpgHold = smoothStep(0.0, 0.22, reloadT) * (1 - smoothStep(0.80, 1.0, reloadT));
      const lockJolt = reloadT > 0.72 && reloadT < 0.83
        ? Math.sin(clamp((reloadT - 0.72) / 0.11, 0, 1) * Math.PI)
        : 0;
      gunRoot.position.set(
        hipX * stance + adsX * ads + sys._swayX * 0.5 * sway - rpgHold * 0.070 + vibX,
        (hipY + breathe) * stance + adsY * ads - sys.recoil * 0.02 * stance
          + sys._swayY * 0.5 * sway - rpgHold * 0.060 + lockJolt * 0.022 - dip * 0.22 + vibY,
        hipZ + (adsZ - hipZ) * ads - sys.recoil * 0.04 + rpgHold * 0.065 + lockJolt * 0.028,
      );
      gunRoot.rotation.set(
        (-sys.recoil * 0.055) * stance + sys._swayY * 0.3 * sway
          + rpgHold * 0.30 + lockJolt * 0.08 + dip * 0.6,
        (0.060 + sys._swayX * 0.5) * stance + rpgHold * 0.38,
        (HIP_ROLL + sys._swayX * 0.6) * stance + rpgHold * 0.26,
      );
      return;
    }
    super.applyViewmodelTransform(gunRoot, ctx);
  }

  /** Animate PG-7VL warhead lift, axial muzzle insertion, and indexing-lug twist-lock. */
  updateHandles(dt, reloadT, base) {
    super.updateHandles(dt, reloadT, base);
    const sys = this.system;
    const rocket = sys.loadedRocket;
    if (rocket && base.rocket) {
      if (sys.reloading) {
        if (reloadT < 0.24) {
          rocket.visible = false;
        } else if (reloadT < 0.50) {
          const k = smoothStep(0.24, 0.50, reloadT);
          rocket.visible = true;
          rocket.position.set(
            base.rocket.position.x - 0.15 * (1 - k),
            base.rocket.position.y - 0.24 * (1 - k),
            base.rocket.position.z - 0.44 + 0.10 * k,
          );
          rocket.rotation.set(
            base.rocket.rotation.x - 0.22 * (1 - k),
            base.rocket.rotation.y + 0.18 * (1 - k),
            base.rocket.rotation.z + 0.55 - 0.13 * k,
          );
        } else if (reloadT < 0.78) {
          const k = smoothStep(0.50, 0.76, reloadT);
          rocket.visible = true;
          rocket.position.set(
            base.rocket.position.x,
            base.rocket.position.y,
            base.rocket.position.z - 0.34 * (1 - k),
          );
          rocket.rotation.set(
            base.rocket.rotation.x,
            base.rocket.rotation.y,
            base.rocket.rotation.z + 0.42 * (1 - k),
          );
        } else {
          rocket.visible = true;
          rocket.position.copy(base.rocket.position);
          rocket.rotation.copy(base.rocket.rotation);
        }
      } else {
        rocket.position.copy(base.rocket.position);
        rocket.rotation.copy(base.rocket.rotation);
      }
    }
  }

  /** Left Nanosuit hand choreography: drop off support grip -> grasp PG-7VL -> lift & shove into bore -> return. */
  animateLeftHand(dt, reloadT, restP, restR, base) {
    const sys = this.system;
    const lh = sys.leftHand;
    if (!lh) return;
    if (sys.reloading) {
      const packX = -0.18;
      const packY = -0.18;
      const packZ = -0.92;
      const alignX = -0.072;
      const alignY = -0.008;
      const alignZ = -0.86;
      const seatX = -0.068;
      const seatY = -0.004;
      const seatZ = -0.54;
      let tx = restP.x;
      let ty = restP.y;
      let tz = restP.z;
      let rx = restR.x;
      let ry = restR.y;
      let rz = restR.z;
      if (reloadT < 0.24) {
        const k = smoothStep(0.0, 0.24, reloadT);
        tx = restP.x + (packX - restP.x) * k;
        ty = restP.y + (packY - restP.y) * k;
        tz = restP.z + (packZ - restP.z) * k;
        rx = restR.x - 0.14 * k;
        ry = restR.y + 0.20 * k;
        rz = restR.z - 0.22 * k;
      } else if (reloadT < 0.50) {
        const k = smoothStep(0.24, 0.50, reloadT);
        tx = packX + (alignX - packX) * k;
        ty = packY + (alignY - packY) * k;
        tz = packZ + (alignZ - packZ) * k;
        rx = restR.x - 0.14 - 0.04 * k;
        ry = restR.y + 0.20 - 0.02 * k;
        rz = restR.z - 0.22 - 0.28 * k;
      } else if (reloadT < 0.78) {
        const k = smoothStep(0.50, 0.76, reloadT);
        tx = alignX + (seatX - alignX) * k;
        ty = alignY + (seatY - alignY) * k;
        tz = alignZ + (seatZ - alignZ) * k;
        rx = restR.x - 0.18 + 0.14 * k;
        ry = restR.y + 0.18 - 0.08 * k;
        rz = restR.z - 0.50 + 0.22 * k;
      } else {
        const k = smoothStep(0.78, 1.0, reloadT);
        tx = seatX + (restP.x - seatX) * k;
        ty = seatY + (restP.y - seatY) * k;
        tz = seatZ + (restP.z - seatZ) * k;
        rx = restR.x - 0.04 * (1 - k);
        ry = restR.y + 0.10 * (1 - k);
        rz = restR.z - 0.28 * (1 - k);
      }
      lh.position.set(tx, ty, tz);
      lh.rotation.set(rx, ry, rz);
      return;
    }
    super.animateLeftHand(dt, reloadT, restP, restR, base);
  }
}
