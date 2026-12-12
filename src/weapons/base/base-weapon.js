/**
 * SANDSTRIKE // src/weapons/base/base-weapon.js
 *
 * Abstract root weapon class (`BaseWeapon`).
 *
 * Architecture:
 *   BaseWeapon
 *     ├── BaseSmgWeapon        (自动冲锋枪 / 突击步枪类别基类)
 *     │     └── Vxr7Weapon     (绑定 vxr7 模型 + 组合 Vxr7Effect)
 *     ├── BaseShotgunWeapon    (霰弹枪类别基类)
 *     │     └── ShotgunWeapon  (绑定 shotgun 模型 + 组合 ShotgunEffect)
 *     ├── BaseRotaryWeapon     (旋转加特林机枪类别基类)
 *     │     └── GatlingWeapon  (绑定 gatling 模型 + 组合 GatlingEffect)
 *     └── BaseLauncherWeapon   (火箭筒发射器类别基类)
 *           └── RpgWeapon      (绑定 rpg7 模型 + 组合 RpgNuclearEffect)
 *
 * Logic lives in the inheritance hierarchy; VFX/SFX live in `BaseWeaponEffect`
 * subclasses composed onto `this.effect`; 3D viewmodel geometry is bound on
 * each final concrete weapon class via `get modelBinding()`.
 */
import * as THREE from 'three';
import { emit } from '../../bus.js';
import { getWeaponStats } from '../../config/weapons.js';
import { BaseWeaponEffect } from '../../effects/base-weapon-effect.js';
import {
  ADS_Z,
  HIP,
  HIP_ROLL,
  POSE,
  UPGRADE,
  captureHandleBase,
  clamp,
  collectRigDisposables,
  damp,
  mergeStaticWeaponGroup,
  rand,
} from '../shared.js';

export class BaseWeapon {
  /**
   * @param {string} id weapon id ('vxr7' | 'rpg' | 'gatling' | 'shotgun')
   * @param {object} system owning WeaponSystem instance
   */
  constructor(id, system) {
    this.id = id;
    this.system = system;
    this.effect = this.createEffect({
      effects: system?.effects || null,
      audio: system?.audio || null,
    });
  }

  /**
   * Concrete weapon subclasses override this to compose their dedicated
   * `BaseWeaponEffect` subclass (e.g. `new Vxr7Effect(this, deps)`).
   */
  createEffect(deps) {
    return new BaseWeaponEffect(this, deps);
  }

  /**
   * Concrete weapon subclasses override this to bind their 3D model builders:
   *   `{ id, heldScale, createMaterials, buildWeapon, buildHands }`
   */
  get modelBinding() {
    return null;
  }

  /** Live stat block from `src/config/weapons.js`. */
  get stats() {
    return getWeaponStats(this.id);
  }

  /** Whether holding the trigger fires repeatedly on `update(dt)`. */
  get isAutomatic() {
    return false;
  }

  /** Upper bound on sub-frame shots fired per frame when automatic. */
  get maxShotsPerFrame() {
    return 1;
  }

  // ===========================================================================
  // Model binding & held rig construction
  // ===========================================================================

  /**
   * Build the first-person viewmodel rig for this weapon using its bound model
   * builders, batch static geometry, and capture animatable handle rest poses.
   */
  buildRig(viewScene) {
    const binding = this.modelBinding;
    if (!binding) return null;
    try {
      const mats = binding.createMaterials();
      const weaponBuilt = binding.buildWeapon(mats);
      const handsBuilt = binding.buildHands(mats, weaponBuilt);

      const gunRoot = new THREE.Group();
      gunRoot.name = `vm-root:${this.id}`;
      gunRoot.visible = false;

      const gun = new THREE.Group();
      gun.name = `vm-gun:${this.id}`;
      gun.scale.setScalar(binding.heldScale || 0.62);
      gunRoot.add(gun);

      const weaponRoot = weaponBuilt.root;
      const handsRoot = handsBuilt ? handsBuilt.root : null;
      gun.add(weaponRoot);
      if (handsRoot) gun.add(handsRoot);

      const handles = {
        magazine: weaponBuilt.magazine || null,
        spareMagazine: weaponBuilt.spareMagazine || null,
        charging: weaponBuilt.charging || null,
        bolt: weaponBuilt.bolt || null,
        trigger: weaponBuilt.trigger || null,
        pump: weaponBuilt.pump || null,
        barrels: weaponBuilt.barrels || null,
        barrelHeatMat: weaponBuilt.barrelHeatMat || mats.barrelHeat || null,
        rocket: weaponBuilt.rocket || null,
        flashGroup: weaponBuilt.flashGroup || null,
        flashMats: Array.isArray(weaponBuilt.flashMats) ? weaponBuilt.flashMats : [],
        reticle: weaponBuilt.reticle || null,
        sightLocal: weaponBuilt.sightLocal || null,
        muzzleLocal: weaponBuilt.muzzleLocal || null,
        leftHand: handsBuilt ? (handsBuilt.left || null) : null,
        rightHand: handsBuilt ? (handsBuilt.right || null) : null,
      };

      const skipWeapon = new Set();
      for (const key of ['magazine', 'spareMagazine', 'charging', 'bolt', 'trigger', 'pump', 'barrels', 'rocket', 'flashGroup', 'reticle']) {
        if (handles[key]) skipWeapon.add(handles[key]);
      }
      mergeStaticWeaponGroup(weaponRoot, skipWeapon);
      if (handles.leftHand) mergeStaticWeaponGroup(handles.leftHand);
      if (handles.rightHand) mergeStaticWeaponGroup(handles.rightHand);

      gunRoot.traverse((obj) => {
        if (obj.isMesh) obj.frustumCulled = false;
      });
      if (viewScene) viewScene.add(gunRoot);

      return {
        type: this.id,
        gunRoot,
        gun,
        weaponRoot,
        handsRoot,
        mats,
        handles,
        base: captureHandleBase(handles),
        barrelAngle: 0,
        dispose() {
          const { geometries, materials, textures } = collectRigDisposables(gunRoot, mats);
          for (const g of geometries) g.dispose?.();
          for (const m of materials) m.dispose?.();
          for (const t of textures) t.dispose?.();
        },
      };
    } catch (error) {
      console.warn(`[weapons] failed to build model for "${this.id}"`, error);
      return null;
    }
  }

  // ===========================================================================
  // Capacity & upgrade hooks (overridable by category subclasses)
  // ===========================================================================

  /** Compute effective magSize/reserve caps from base stats + loot upgrades. */
  recomputeMagSize(slot) {
    if (slot.stats.disposable) {
      slot.magSize = slot.stats.magSize;
      slot.mag = Math.min(slot.mag, slot.magSize);
      slot.reserve = 0;
      slot.reserveMax = 0;
      return;
    }
    slot.magSize = slot.stats.magSize + clamp(slot.magExtension, 0, UPGRADE.magExtensionMax);
    slot.mag = Math.min(slot.mag, slot.magSize);
  }

  /** Apply a loot magazine-capacity pickup to `slot`. */
  applyMagUpgrade(slot, gain) {
    slot.magExtension = Math.min(UPGRADE.magExtensionMax, slot.magExtension + gain);
    this.recomputeMagSize(slot);
    if (!slot.stats.disposable) {
      slot.mag = Math.min(slot.magSize, slot.mag + gain);
    }
  }

  // ===========================================================================
  // Firing & combat lifecycle
  // ===========================================================================

  /** Mode-specific readiness gate (e.g. gatling spin-up threshold). */
  canFire(_slot) {
    return true;
  }

  /** Execute one trigger discharge. Subclasses override this with category logic. */
  fire(_slot) {
    return false;
  }

  /** Shared ammo decrement, fire cooldown, spread bloom, recoil & shot VFX/SFX. */
  consumeRound(stats) {
    const sys = this.system;
    const slot = sys.activeSlot;
    if (slot) slot.mag = Math.max(0, slot.mag - 1);
    sys.shotsFired++;
    sys.lastFireTime = sys.time;
    const rpm = Math.max(1, Number(stats.rpm) || 600);
    sys.fireCooldown = 60 / rpm;
    const adsScale = 1 - sys.ads * 0.55;
    sys.spreadBloom = Math.min(stats.spreadMax || 0.06, sys.spreadBloom + (stats.spreadBloomPerShot || 0.004) * adsScale);
    sys.recoil = Math.min(1, sys.recoil + 0.32 * adsScale);
    sys._boltKick = 1;
    const recoil = stats.recoil || {};
    if (sys.player && typeof sys.player.applyRecoil === 'function') {
      const pitch = (Number(recoil.pitch) || 0.015) * (0.9 + Math.random() * 0.25) * adsScale;
      const yaw = (Number(recoil.yaw) || 0.006) * rand(-1, 1) * adsScale;
      sys.player.applyRecoil(pitch, yaw);
    }
    this.effect.onShotStart(sys, stats);
    emit('weapon:fired', {
      type: this.id,
      mode: stats.mode,
      mag: sys.mag,
      reserve: sys.reserve,
    });
    sys._emitSlots();
  }

  /** Distance falloff helper for pellet / projectile damage. */
  falloff(stats, distance) {
    const start = Number(stats.falloffStart) || 0;
    const end = Math.max(start + 0.001, Number(stats.falloffEnd) || start + 1);
    const min = clamp(Number(stats.falloffMin) || 0, 0, 1);
    if (distance <= start) return 1;
    if (distance >= end) return min;
    return 1 - (1 - min) * ((distance - start) / (end - start));
  }

  // ===========================================================================
  // Lifecycle & per-frame hooks
  // ===========================================================================

  onEquip() {}
  onUnequip() {}
  onStartReload() {}
  onFinishReload() {}
  onReloadCue(stage) {
    this.effect.onReloadCue(stage);
  }

  /** Per-frame mode update (spin-up, auto-reload timers, continuous weapon FX). */
  updateMode(dt, _ctx) {
    this.effect.update(dt, this.system);
  }

  /** Per-frame world-space background update (runs even when weapon is holstered). */
  updateBackground(_dt) {}

  onReset() {
    this.effect.reset();
  }

  dispose() {
    this.effect.dispose();
  }

  // ===========================================================================
  // Viewmodel transform & handle animation hooks
  // ===========================================================================

  /**
   * Default hip/ADS/sprint/reload viewmodel framing.
   * Subclasses (like RpgWeapon) may override for weapon-specific reload framing.
   */
  applyViewmodelTransform(gunRoot, ctx) {
    const {
      hipX, hipY, hipZ, adsX, adsY, adsZ, breathe, stance, ads, sway,
      sprint, reloadPose, seatBump, dip, discardDrop, vibX, vibY,
    } = ctx;
    const sys = this.system;
    gunRoot.position.set(
      hipX * stance + adsX * ads + sys._swayX * 0.8 * sway + sprint * 0.04 - reloadPose * 0.045 - discardDrop * 0.08 + vibX,
      (hipY + breathe) * stance + adsY * ads - sys.recoil * 0.02 * stance
        + sys._swayY * 0.7 * sway - sprint * 0.09 + reloadPose * 0.068 + seatBump * 0.018 - dip * 0.22 - discardDrop * 0.28 + vibY,
      hipZ + (adsZ - hipZ) * ads - sys.recoil * 0.04 + sprint * 0.05 - reloadPose * 0.025 + discardDrop * 0.06,
    );
    gunRoot.rotation.set(
      (-sys.recoil * 0.055) * stance + sys._swayY * 0.4 * sway + sprint * 0.18
        + reloadPose * 0.26 + seatBump * 0.07 + dip * 0.6 - discardDrop * 0.45,
      (0.060 + sys._swayX * 0.6) * stance + sprint * 0.22 - reloadPose * 0.34 - discardDrop * 0.25,
      (HIP_ROLL + sys._swayX * 0.8) * stance + sprint * 0.18 + reloadPose * 0.56 + discardDrop * 0.48,
    );
  }

  /** Shared trigger & reciprocating bolt animation; subclasses call `super.updateHandles(...)`. */
  updateHandles(dt, _reloadT, base) {
    const sys = this.system;
    const trigger = sys.trigger;
    if (trigger && base.trigger) {
      const rest = base.trigger;
      trigger.rotation.x = damp(trigger.rotation.x, rest.rotation.x - POSE.recoilRot * sys._boltKick, 14, dt);
    }
    const bolt = sys.bolt;
    if (bolt && base.bolt) {
      const rest = base.bolt;
      const back = Math.min(1, sys._boltKick * 1.4);
      bolt.position.z = rest.position.z + back * POSE.boltKickZ;
      bolt.position.x = rest.position.x + back * POSE.boltKickX;
    }
  }

  /** Left Nanosuit armored hand & forearm choreography during reload/idle. */
  animateLeftHand(dt, _reloadT, restP, restR, _base) {
    const lh = this.system.leftHand;
    if (!lh) return;
    if (dt > 0) {
      lh.position.x = damp(lh.position.x, restP.x, 18, dt);
      lh.position.y = damp(lh.position.y, restP.y, 18, dt);
      lh.position.z = damp(lh.position.z, restP.z, 18, dt);
      lh.rotation.x = damp(lh.rotation.x, restR.x, 18, dt);
      lh.rotation.y = damp(lh.rotation.y, restR.y, 18, dt);
      lh.rotation.z = damp(lh.rotation.z, restR.z, 18, dt);
    } else {
      lh.position.copy(restP);
      lh.rotation.copy(restR);
    }
  }
}

export { ADS_Z, HIP, HIP_ROLL };
