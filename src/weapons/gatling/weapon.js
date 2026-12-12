/**
 * SANDSTRIKE // src/weapons/gatling/weapon.js
 *
 * M-77 six-barrel rotary gatling concrete weapon class.
 *
 * Inheritance: BaseWeapon -> BaseRotaryWeapon -> GatlingWeapon
 * Composition: GatlingEffect (`./effect.js`)
 * Model Binding: `src/models/weapons/gatling.js`
 */
import * as gatlingModel from '../../models/weapons/gatling.js';
import { BaseRotaryWeapon } from '../base/base-rotary-weapon.js';
import { GatlingEffect } from './effect.js';

export class GatlingWeapon extends BaseRotaryWeapon {
  constructor(system) {
    super('gatling', system);
  }

  createEffect(deps) {
    return new GatlingEffect(this, deps);
  }

  /** Direct 3D model binding owned by the concrete M-77 gatling class. */
  get modelBinding() {
    return {
      id: 'gatling',
      heldScale: 0.60,
      createMaterials: gatlingModel.createMaterials,
      buildWeapon: gatlingModel.buildWeapon,
      buildHands: gatlingModel.buildHands,
    };
  }
}
