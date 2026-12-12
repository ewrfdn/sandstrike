/**
 * SANDSTRIKE // src/weapons/shotgun/weapon.js
 *
 * SG-12 tactical shotgun concrete weapon class.
 *
 * Inheritance: BaseWeapon -> BaseShotgunWeapon -> ShotgunWeapon
 * Composition: ShotgunEffect (`./effect.js`)
 * Model Binding: `src/models/weapons/shotgun.js`
 */
import * as shotgunModel from '../../models/weapons/shotgun.js';
import { BaseShotgunWeapon } from '../base/base-shotgun-weapon.js';
import { ShotgunEffect } from './effect.js';

export class ShotgunWeapon extends BaseShotgunWeapon {
  constructor(system) {
    super('shotgun', system);
  }

  createEffect(deps) {
    return new ShotgunEffect(this, deps);
  }

  /** Direct 3D model binding owned by the concrete SG-12 shotgun class. */
  get modelBinding() {
    return {
      id: 'shotgun',
      heldScale: 0.62,
      createMaterials: shotgunModel.createMaterials,
      buildWeapon: shotgunModel.buildWeapon,
      buildHands: shotgunModel.buildHands,
    };
  }
}
