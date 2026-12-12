/**
 * SANDSTRIKE // src/weapons/vxr7/weapon.js
 *
 * VXR-7 tactical SMG / compact carbine concrete weapon class.
 *
 * Inheritance: BaseWeapon -> BaseSmgWeapon -> Vxr7Weapon
 * Composition: Vxr7Effect (`./effect.js`)
 * Model Binding: `src/models/weapons/vxr7.js`
 */
import * as vxr7Model from '../../models/weapons/vxr7.js';
import { BaseSmgWeapon } from '../base/base-smg-weapon.js';
import { POSE, smoothStep } from '../shared.js';
import { Vxr7Effect } from './effect.js';

export class Vxr7Weapon extends BaseSmgWeapon {
  constructor(system) {
    super('vxr7', system);
  }

  createEffect(deps) {
    return new Vxr7Effect(this, deps);
  }

  /** Direct 3D model binding owned by the concrete VXR-7 weapon class. */
  get modelBinding() {
    return {
      id: 'vxr7',
      heldScale: 0.62,
      createMaterials: vxr7Model.createVxr7Materials,
      buildWeapon: vxr7Model.buildVxr7Weapon,
      buildHands: vxr7Model.buildVxr7Hands,
    };
  }

  /** MP7-style tactical reload choreography: release foregrip -> pull stick mag -> insert fresh -> rack top T-handle. */
  animateLeftHand(dt, reloadT, restP, restR, base) {
    const sys = this.system;
    const lh = sys.leftHand;
    if (!lh) return;
    if (sys.reloading && base.magazine) {
      const magP = base.magazine.position;
      const grabMagX = magP.x - 0.034;
      const grabMagY = magP.y - 0.062;
      const grabMagZ = magP.z + 0.012;
      const pullMagX = grabMagX - 0.034;
      const pullMagY = grabMagY - POSE.magDrop * 0.92;
      const pullMagZ = grabMagZ + 0.024;
      const pouchX = grabMagX - 0.12;
      const pouchY = grabMagY - 0.30;
      const pouchZ = grabMagZ + 0.05;
      const chP = base.charging ? base.charging.position : { x: 0, y: 0.084, z: 0.138 };
      const chX = chP.x - 0.046;
      const chY = chP.y - 0.022;
      const chZ = chP.z + 0.012;

      let tx = restP.x;
      let ty = restP.y;
      let tz = restP.z;
      let rx = restR.x;
      let ry = restR.y;
      let rz = restR.z;

      if (reloadT < 0.16) {
        const k = smoothStep(0.0, 0.16, reloadT);
        tx = restP.x + (grabMagX - restP.x) * k;
        ty = restP.y + (grabMagY - restP.y) * k;
        tz = restP.z + (grabMagZ - restP.z) * k;
        rx = restR.x - 0.14 * k;
        ry = restR.y + 0.18 * k;
        rz = restR.z - 0.16 * k;
      } else if (reloadT < 0.44) {
        const k = smoothStep(0.16, 0.44, reloadT);
        tx = grabMagX + (pullMagX - grabMagX) * k;
        ty = grabMagY + (pullMagY - grabMagY) * k;
        tz = grabMagZ + (pullMagZ - grabMagZ) * k;
        rx = restR.x - 0.14 - 0.16 * k;
        ry = restR.y + 0.18 + 0.10 * k;
        rz = restR.z - 0.16 - 0.12 * k;
      } else if (reloadT < 0.52) {
        const k = smoothStep(0.44, 0.52, reloadT);
        tx = pullMagX + (pouchX - pullMagX) * k;
        ty = pullMagY + (pouchY - pullMagY) * k;
        tz = pullMagZ + (pouchZ - pullMagZ) * k;
        rx = restR.x - 0.30;
        ry = restR.y + 0.28;
        rz = restR.z - 0.28;
      } else if (reloadT < 0.70) {
        const k = smoothStep(0.52, 0.70, reloadT);
        tx = pouchX + (grabMagX - pouchX) * k;
        ty = pouchY + (grabMagY - pouchY) * k;
        tz = pouchZ + (grabMagZ - pouchZ) * k;
        rx = restR.x - 0.30 + 0.16 * k;
        ry = restR.y + 0.28 - 0.10 * k;
        rz = restR.z - 0.28 + 0.12 * k;
      } else if (reloadT < 0.78) {
        const k = smoothStep(0.70, 0.78, reloadT);
        tx = grabMagX + (chX - grabMagX) * k;
        ty = grabMagY + (chY - grabMagY) * k;
        tz = grabMagZ + (chZ - grabMagZ) * k;
        rx = restR.x - 0.14 + 0.30 * k;
        ry = restR.y + 0.18 - 0.04 * k;
        rz = restR.z - 0.16 - 0.26 * k;
      } else if (reloadT < 0.90) {
        tx = chX;
        ty = chY;
        tz = chZ + (this._chargePull || 0) * POSE.chargePull;
        rx = restR.x + 0.16;
        ry = restR.y + 0.14;
        rz = restR.z - 0.42;
      } else {
        const k = smoothStep(0.90, 1.0, reloadT);
        tx = chX + (restP.x - chX) * k;
        ty = chY + (restP.y - chY) * k;
        tz = chZ + (restP.z - chZ) * k;
        rx = restR.x + 0.16 * (1 - k);
        ry = restR.y + 0.14 * (1 - k);
        rz = restR.z - 0.42 * (1 - k);
      }
      lh.position.set(tx, ty, tz);
      lh.rotation.set(rx, ry, rz);
      return;
    }
    super.animateLeftHand(dt, reloadT, restP, restR, base);
  }
}
