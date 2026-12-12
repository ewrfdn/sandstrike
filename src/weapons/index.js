/**
 * SANDSTRIKE // src/weapons/index.js
 *
 * Modular multi-weapon first-person WeaponSystem orchestrator.
 *
 * Composes concrete weapon classes registered by id:
 *   - `vxr7`    -> `Vxr7Weapon`    (BaseWeapon -> BaseSmgWeapon      + Vxr7Effect       + vxr7 model)
 *   - `rpg`     -> `RpgWeapon`     (BaseWeapon -> BaseLauncherWeapon + RpgNuclearEffect + rpg7 model)
 *   - `gatling` -> `GatlingWeapon` (BaseWeapon -> BaseRotaryWeapon   + GatlingEffect    + gatling model)
 *   - `shotgun` -> `ShotgunWeapon` (BaseWeapon -> BaseShotgunWeapon  + ShotgunEffect    + shotgun model)
 *
 * WeaponSystem manages shared runtime infrastructure:
 *   - Viewmodel scene, camera, studio IBL & muzzle light
 *   - Inventory slots, switching animation, loot upgrades & save progression
 *   - Mouse/keyboard/touch/gamepad input wiring
 *   - Shared raycast & pooled rocket projectile / shockwave sweep loops
 *
 * All per-weapon firing logic, reload choreography, model binding, and
 * weapon-specific VFX/SFX are delegated polymorphically to each weapon class
 * and its composed `BaseWeaponEffect` subclass.
 */
import * as THREE from 'three';
import { CONFIG } from '../config/index.js';
import { emit } from '../bus.js';
import {
  DEFAULT_WEAPON_ID,
  MAX_WEAPON_SLOTS,
  STARTING_WEAPONS,
  WEAPON_ORDER,
  WEAPON_STATS,
  convertSupplyAmmo,
  getWeaponStats,
  weaponSlotIndex,
} from '../config/weapons.js';
import { getWeaponType } from '../models/weapons/index.js';
import { createViewModelEnvironment } from '../world/shared/viewmodel-env.js';
import {
  ADS_Z,
  DEFAULT_MUZZLE_LOCAL,
  DEFAULT_SIGHT,
  HIP,
  RELOAD_CUES,
  ROCKET_FORWARD,
  ROCKET_POOL_SIZE,
  SLOTS_EMIT_INTERVAL_MS,
  SWITCH_TIME,
  UPGRADE,
  VIEW_ENV_INTENSITY,
  canvasTexture,
  clamp,
  damp,
  rand,
} from './shared.js';

import { BaseWeapon } from './base/base-weapon.js';
import { BaseSmgWeapon } from './base/base-smg-weapon.js';
import { BaseShotgunWeapon } from './base/base-shotgun-weapon.js';
import { BaseRotaryWeapon } from './base/base-rotary-weapon.js';
import { BaseLauncherWeapon } from './base/base-launcher-weapon.js';

import { Vxr7Weapon } from './vxr7/weapon.js';
import { Vxr7Effect } from './vxr7/effect.js';
import { ShotgunWeapon } from './shotgun/weapon.js';
import { ShotgunEffect } from './shotgun/effect.js';
import { GatlingWeapon } from './gatling/weapon.js';
import { GatlingEffect } from './gatling/effect.js';
import { RpgWeapon } from './rpg/weapon.js';
import { RpgNuclearEffect } from './rpg/effect.js';

export {
  BaseWeapon,
  BaseSmgWeapon,
  BaseShotgunWeapon,
  BaseRotaryWeapon,
  BaseLauncherWeapon,
  Vxr7Weapon,
  Vxr7Effect,
  ShotgunWeapon,
  ShotgunEffect,
  GatlingWeapon,
  GatlingEffect,
  RpgWeapon,
  RpgNuclearEffect,
};

/** Registry mapping weapon id -> concrete weapon class (logic + effect + model binding). */
export const WEAPON_CLASSES = Object.freeze({
  vxr7: Vxr7Weapon,
  rpg: RpgWeapon,
  gatling: GatlingWeapon,
  shotgun: ShotgunWeapon,
});

// Scratch objects for the per-frame viewmodel convergence solve.
const _convQuat = new THREE.Quaternion();
const _muzzleOff = new THREE.Vector3();
const _barrelDir = new THREE.Vector3();
const _aimPoint = new THREE.Vector3();
const _defaultMuzzle = new THREE.Vector3(
  DEFAULT_MUZZLE_LOCAL.x, DEFAULT_MUZZLE_LOCAL.y, DEFAULT_MUZZLE_LOCAL.z,
);

export class WeaponSystem {
  constructor({ camera, canvas, world, enemies, effects, audio, player, renderer, environment = null }) {
    this.camera = camera;
    this.canvas = canvas;
    this.world = world;
    this.enemies = enemies;
    this.effects = effects;
    this.audio = audio;
    this.player = player;
    this.renderer = renderer || null;
    this.viewEnv = null;
    this._composedByPost = false;

    this.active = false;
    this.touchMode = false;
    this._disposed = false;

    // --- concrete weapon class instances (logic + effect + model binding) ---
    this._weapons = new Map();
    for (const typeId of WEAPON_ORDER) {
      const WeaponCtor = WEAPON_CLASSES[typeId] || BaseWeapon;
      this._weapons.set(typeId, new WeaponCtor(this));
    }

    // --- inventory ----------------------------------------------------------
    this._slots = new Map();
    this._rigs = new Map();
    this._rigErrors = new Set();
    this._expendedTypes = new Set();
    for (const typeId of STARTING_WEAPONS) {
      if (WEAPON_STATS[typeId]) {
        this._slots.set(typeId, this._createSlot(typeId));
      }
    }
    this._activeType = this._slots.has(DEFAULT_WEAPON_ID)
      ? DEFAULT_WEAPON_ID
      : (this._slots.keys().next().value || DEFAULT_WEAPON_ID);
    this._lastNonDisposableType = this._activeType;
    this._activeRig = null;
    this._rigBase = {};

    // --- firing / aim state -------------------------------------------------
    this.triggerDown = false;
    this.aiming = false;
    this.ads = 0;
    this.fireCooldown = 0;
    this.lastFireTime = -999;
    this.spreadBloom = 0;
    this.recoil = 0;
    this._boltKick = 0;

    // --- reload / disposable discard / shockwave state ----------------------
    this.reloading = false;
    this.reloadTime = 0;
    this._reloadPlayed = new Set();
    this._rpgAutoReloadTimer = 0;
    this._nukeShakeTimer = 0;
    this._nukeShakeStrength = 0;
    this._activeShockwaves = [];
    this._discardType = null;
    this._discardTimer = 0;
    this._discardDuration = 0.65;

    // --- mode state ---------------------------------------------------------
    this.spin = 0;
    this._barrelAngle = 0;
    this._barrelHeat = 0;
    this._gatlingCasingFlip = 0;
    this._pumpTimer = 0;
    this._pumpDuration = 0;
    this._spinSoundOn = false;

    // --- presentation state -------------------------------------------------
    this.time = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this._prevYaw = player ? player.yaw : 0;
    this._prevPitch = player ? player.pitch : 0;
    this._swayX = 0;
    this._swayY = 0;
    this._sprintBlend = 0;
    this._muzzleTimer = 0;
    this._switchT = 0;
    this._pendingRig = null;
    this._oldRig = null;
    this._dryTimer = 0;
    this._noticeTimer = 0;
    this.flashMats = [];

    // --- events / warnings --------------------------------------------------
    this._lastSlotsAt = -Infinity;
    this._warnedDamageArea = false;

    // --- firing scratch objects --------------------------------------------
    this._raycaster = new THREE.Raycaster();
    this._raycaster.far = 280;
    this._targets = [];
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._origin = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._end = new THREE.Vector3();
    this._fallbackDir = new THREE.Vector3();
    this._muzzleView = new THREE.Vector3();
    this._muzzleNdc = new THREE.Vector3();
    this._muzzleWorld = new THREE.Vector3();
    this._hitNormal = new THREE.Vector3();
    this._normalMatrix = new THREE.Matrix3();
    this._rocketPrev = new THREE.Vector3();
    this._rocketNext = new THREE.Vector3();
    this._rocketDir = new THREE.Vector3();
    this._projOrigin = new THREE.Vector3();

    // --- pooled rocket projectiles -----------------------------------------
    this._rockets = [];
    this._projectileRoot = null;
    this._projectileAssets = null;

    this._buildScene(environment);
    this._buildProjectilePool();
    this._equipType(this._activeType);
    this._updateTransform(0);
    this._bindInput();
  }

  // ===========================================================================
  // Weapon instance & active-slot accessors
  // ===========================================================================

  /** Lookup a concrete weapon instance (`Vxr7Weapon`, `RpgWeapon`, etc.). */
  getWeapon(typeId = this._activeType) {
    return this._weapons.get(typeId) || this._weapons.get(DEFAULT_WEAPON_ID) || null;
  }

  /** Currently equipped concrete weapon class instance. */
  get activeWeapon() {
    return this.getWeapon(this._activeType);
  }

  get activeSlot() {
    return this._slots.get(this._activeType) || null;
  }

  get activeType() {
    return this._activeType;
  }

  get weaponType() {
    return this._activeType;
  }

  get weaponMode() {
    return this._stats.mode;
  }

  get weaponName() {
    return this._stats.short;
  }

  get weapon() {
    return this._stats.short;
  }

  get _stats() {
    return getWeaponStats(this._activeType);
  }

  get mag() {
    const slot = this.activeSlot;
    return slot ? slot.mag : 0;
  }

  set mag(value) {
    const slot = this.activeSlot;
    if (slot) slot.mag = clamp(Math.round(Number(value) || 0), 0, slot.magSize);
  }

  get magSize() {
    const slot = this.activeSlot;
    return slot ? slot.magSize : 0;
  }

  get reserve() {
    const slot = this.activeSlot;
    return slot ? slot.reserve : 0;
  }

  set reserve(value) {
    const slot = this.activeSlot;
    if (slot) slot.reserve = clamp(Math.round(Number(value) || 0), 0, slot.reserveMax);
  }

  get reserveMax() {
    const slot = this.activeSlot;
    return slot ? slot.reserveMax : 0;
  }

  get damageMultiplier() {
    const slot = this.activeSlot;
    return slot ? slot.damageMultiplier : 1;
  }

  get magExtension() {
    const slot = this.activeSlot;
    return slot ? slot.magExtension : 0;
  }

  get reloadSpeedMul() {
    const slot = this.activeSlot;
    return slot ? slot.reloadSpeedMul : 1;
  }

  get reloadBonus() {
    return 1 - this.reloadSpeedMul;
  }

  get reloadDuration() {
    const base = Number(this._stats.reloadTime) || 1.9;
    return Math.max(UPGRADE.reloadMinTime, base * this.reloadSpeedMul);
  }

  get slotIndex() {
    return weaponSlotIndex(this._activeType);
  }

  // ===========================================================================
  // View-model scene
  // ===========================================================================
  _buildScene(environment) {
    this.viewScene = new THREE.Scene();

    let viewEnv = null;
    try {
      viewEnv = createViewModelEnvironment(this.renderer, { intensity: VIEW_ENV_INTENSITY });
    } catch (error) {
      console.warn('[weapons] view-model studio IBL unavailable — using the world environment', error);
    }
    this.viewEnv = viewEnv;
    this.viewScene.environment = viewEnv ? viewEnv.texture : environment;
    this.viewScene.environmentIntensity = viewEnv ? viewEnv.intensity : 0.75;

    this.viewCamera = new THREE.PerspectiveCamera(54, window.innerWidth / window.innerHeight, 0.01, 12);
    this.viewCamera.position.set(0, 0, 0);

    const hemi = new THREE.HemisphereLight(0xe6e6e4, 0x22201d, 0.46);
    this.viewScene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff5e8, 2.7);
    key.position.set(-2.9, 3.6, 1.8);
    this.viewScene.add(key);

    const fill = new THREE.DirectionalLight(0xd4d8de, 0.85);
    fill.position.set(3.4, 1.0, 2.2);
    this.viewScene.add(fill);

    const rim = new THREE.DirectionalLight(0xffca9e, 1.6);
    rim.position.set(1.6, 2.5, -3.2);
    this.viewScene.add(rim);

    const cameraFill = new THREE.DirectionalLight(0xd6dadf, 0.44);
    cameraFill.position.set(0.5, 1.5, 3.6);
    this.viewScene.add(cameraFill);

    this.muzzleLight = new THREE.PointLight(0xffa34a, 0, 4.5, 2);
    this.viewScene.add(this.muzzleLight);
  }

  // ===========================================================================
  // Held-rig construction / equipping (delegated to concrete weapon's modelBinding)
  // ===========================================================================

  _ensureRig(typeId) {
    if (this._rigs.has(typeId)) return this._rigs.get(typeId);
    if (this._rigErrors.has(typeId)) return null;
    let rig = null;
    try {
      const weapon = this.getWeapon(typeId);
      rig = weapon ? weapon.buildRig(this.viewScene) : null;
    } catch (error) {
      this._rigErrors.add(typeId);
      console.warn(
        `[weapons] viewmodel for '${typeId}' is unavailable — weapon remains usable without a model`,
        error,
      );
      return null;
    }
    if (rig) this._rigs.set(typeId, rig);
    return rig;
  }

  _equipType(typeId) {
    const prevWeapon = this.getWeapon(this._activeType);
    if (prevWeapon && this._activeType !== typeId) prevWeapon.onUnequip();

    for (const rig of this._rigs.values()) rig.gunRoot.visible = false;
    this._activeType = typeId;
    const rig = this._ensureRig(typeId);
    if (rig) rig.gunRoot.visible = true;
    this._applyHandles(rig);
    this._attachMuzzleLight(rig);
    this.reloading = false;
    this.reloadTime = 0;
    this._rpgAutoReloadTimer = 0;
    this.triggerDown = false;
    this.aiming = false;
    this.spin = 0;
    this._setSpinSound(false);
    this.fireCooldown = 0;
    this._pumpTimer = 0;
    this._resetRigPose(typeId);
    this._syncRocketHandle();
    if (this.player) this.player.adsFov = this._stats.adsFov;
    this.activeWeapon?.onEquip();
  }

  _applyHandles(rig) {
    const h = (rig && rig.handles) || {};
    this._activeRig = rig || null;
    this._rigBase = (rig && rig.base) || {};
    this.gunRoot = rig ? rig.gunRoot : null;
    this.gun = rig ? rig.gun : null;
    this.weaponRoot = rig ? rig.weaponRoot : null;
    this.handsRoot = rig ? rig.handsRoot : null;
    this.magazine = h.magazine || null;
    this.spareMagazine = h.spareMagazine || null;
    this.charging = h.charging || null;
    this.bolt = h.bolt || null;
    this.trigger = h.trigger || null;
    this.pump = h.pump || null;
    this.barrels = h.barrels || null;
    this.barrelHeatMat = h.barrelHeatMat || null;
    this.loadedRocket = h.rocket || null;
    this.flashGroup = h.flashGroup || null;
    this.flashMats = h.flashMats || [];
    this.reticle = h.reticle || null;
    this.sightLocal = h.sightLocal || null;
    this.muzzleLocal = h.muzzleLocal || null;
    this.leftHand = h.leftHand || null;
    this.rightHand = h.rightHand || null;
  }

  _attachMuzzleLight(rig) {
    if (!this.muzzleLight) return;
    this.muzzleLight.intensity = 0;
    this._muzzleTimer = 0;
    if (rig && rig.gun) {
      rig.gun.add(this.muzzleLight);
      const muzzle = (rig.handles && rig.handles.muzzleLocal) || DEFAULT_MUZZLE_LOCAL;
      this.muzzleLight.position.set(muzzle.x, muzzle.y, muzzle.z);
    } else {
      this.viewScene.add(this.muzzleLight);
      this.muzzleLight.position.set(0, 0, -1);
    }
  }

  _resetRigPose(typeId) {
    const rig = this._rigs.get(typeId);
    if (!rig) return;
    const { handles, base } = rig;
    for (const [key, snap] of Object.entries(base)) {
      const obj = handles[key];
      if (!obj) continue;
      obj.position.copy(snap.position);
      obj.rotation.copy(snap.rotation);
      obj.visible = snap.visible;
    }
    if (handles.spareMagazine) handles.spareMagazine.visible = false;
    for (const material of handles.flashMats || []) material.opacity = 0;
    if (handles.reticle && handles.reticle.material) handles.reticle.material.opacity = 0;
    const slot = this._slots.get(typeId);
    if (handles.rocket) handles.rocket.visible = !!(slot && slot.mag > 0);
  }

  _syncRocketHandle() {
    if (!this.loadedRocket) return;
    this.loadedRocket.visible = this.mag > 0 && !this.reloading;
  }

  _resetFlash() {
    this._muzzleTimer = 0;
    for (const material of this.flashMats) material.opacity = 0;
    if (this.muzzleLight) this.muzzleLight.intensity = 0;
  }

  _releaseRig(typeId) {
    const rig = this._rigs.get(typeId);
    if (!rig) return;
    if (this.muzzleLight && this.muzzleLight.parent === rig.gun) {
      this.viewScene.add(this.muzzleLight);
    }
    rig.gunRoot.removeFromParent();
    rig.dispose?.();
    this._rigs.delete(typeId);
  }

  // ===========================================================================
  // Input
  // ===========================================================================
  _bindInput() {
    this._onMouseDown = (event) => {
      if (!this.active || this.touchMode || this._disposed) return;
      const locked = document.pointerLockElement === this.canvas;
      if (!locked && event.target !== this.canvas) return;
      if (event.button === 0) {
        this.triggerDown = true;
        this.tryFire();
      } else if (event.button === 2) {
        this.aiming = true;
        event.preventDefault();
      }
    };
    this._onMouseUp = (event) => {
      if (this.touchMode) return;
      if (event.button === 0) this.triggerDown = false;
      if (event.button === 2) this.aiming = false;
    };
    this._onKeyDown = (event) => {
      if (!this.active || this._disposed) return;
      if (event.code === 'KeyR') {
        if (!event.repeat) this.startReload();
        return;
      }
      if (event.code === 'KeyQ') {
        if (!event.repeat) this.cycleWeapon(-1);
        return;
      }
      if (event.code === 'KeyE') {
        if (!event.repeat) this.cycleWeapon(1);
        return;
      }
      const digit = /^Digit([1-4])$/.exec(event.code);
      if (digit) this.switchWeapon(Number(digit[1]) - 1);
    };
    this._onWheel = (event) => {
      if (!this.active || this.touchMode || this._disposed) return;
      if (document.pointerLockElement !== this.canvas) return;
      this.cycleWeapon(event.deltaY > 0 ? 1 : -1);
    };
    this._onContextMenu = (event) => {
      if (this.active) event.preventDefault();
    };
    this._onBlur = () => {
      this.triggerDown = false;
      this.aiming = false;
    };
    document.addEventListener('mousedown', this._onMouseDown);
    document.addEventListener('mouseup', this._onMouseUp);
    document.addEventListener('keydown', this._onKeyDown);
    document.addEventListener('wheel', this._onWheel, { passive: true });
    document.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('blur', this._onBlur);
  }

  setActive(active) {
    this.active = active;
    this.triggerDown = false;
    this.aiming = false;
    this.spin = 0;
    this._setSpinSound(false);
    if (this.player) this.player.aiming = false;
    if (!active) {
      this._resetFlash();
    } else {
      if (this.player) {
        this._prevYaw = this.player.yaw;
        this._prevPitch = this.player.pitch;
      }
      this._emitSlots(true);
    }
  }

  setTrigger(down) {
    const pressed = !!down;
    if (pressed === this.triggerDown) return;
    this.triggerDown = pressed;
    if (pressed) this.tryFire();
  }

  setAiming(aiming) {
    this.aiming = !!aiming;
    if (!this.aiming && this.player) this.player.aiming = false;
  }

  setTouchMode(enabled = true) {
    this.touchMode = !!enabled;
    if (this.touchMode) {
      this.triggerDown = false;
      this.aiming = false;
    }
  }

  // ===========================================================================
  // Inventory API
  // ===========================================================================

  _resolveType(indexOrType) {
    if (typeof indexOrType === 'number' && Number.isFinite(indexOrType)) {
      const index = Math.trunc(indexOrType);
      if (index >= 0 && index < WEAPON_ORDER.length) return WEAPON_ORDER[index];
      return null;
    }
    if (typeof indexOrType !== 'string' || !indexOrType) return null;
    if (WEAPON_STATS[indexOrType]) return indexOrType;
    const bare = indexOrType.startsWith('weapon-') ? indexOrType.slice(7) : indexOrType;
    if (WEAPON_STATS[bare]) return bare;
    try {
      const type = getWeaponType(indexOrType);
      if (type && WEAPON_STATS[type.id]) return type.id;
    } catch { /* ignore unknown */ }
    return null;
  }

  _createSlot(typeId) {
    const stats = getWeaponStats(typeId);
    return {
      type: typeId,
      stats,
      mag: stats.magSize,
      magSize: stats.magSize,
      reserve: stats.reserveStart,
      reserveMax: stats.reserveMax,
      magExtension: 0,
      damageMultiplier: 1,
      reloadSpeedMul: 1,
    };
  }

  _recomputeMagSize(slot) {
    const weapon = this.getWeapon(slot.type);
    if (weapon) {
      weapon.recomputeMagSize(slot);
      return;
    }
    slot.magSize = slot.stats.magSize + clamp(slot.magExtension, 0, UPGRADE.magExtensionMax);
    slot.mag = Math.min(slot.mag, slot.magSize);
  }

  getSlots() {
    return WEAPON_ORDER.map((type, index) => {
      const stats = getWeaponStats(type);
      const slot = this._slots.get(type);
      const owned = !!slot;
      return {
        type,
        name: stats.name,
        short: stats.short,
        owned,
        active: owned && type === this._activeType,
        disposable: !!stats.disposable,
        expended: !owned && this._expendedTypes.has(type),
        mag: owned ? slot.mag : 0,
        magSize: owned ? slot.magSize : stats.magSize,
        reserve: owned ? slot.reserve : 0,
        slot: index + 1,
      };
    });
  }

  addWeapon(typeId) {
    const type = this._resolveType(typeId);
    if (!type) return { added: false, replacedType: null, slotIndex: -1 };
    const index = weaponSlotIndex(type);
    this._expendedTypes.delete(type);
    if (this._slots.has(type)) {
      const slot = this._slots.get(type);
      if (slot.stats.disposable) {
        slot.mag = slot.magSize;
        slot.reserve = 0;
        if (this._discardType === type) {
          this._discardType = null;
          this._discardTimer = 0;
        }
        if (type === this._activeType) this._syncRocketHandle();
      } else {
        slot.reserve = slot.reserveMax;
      }
      this._emitSlots(true);
      return { added: false, replacedType: null, slotIndex: index };
    }
    if (this._slots.size >= MAX_WEAPON_SLOTS) {
      const replacedType = this._activeType;
      this._releaseRig(replacedType);
      this._slots.delete(replacedType);
      this._slots.set(type, this._createSlot(type));
      this._switchT = 0;
      this._pendingRig = null;
      this._oldRig = null;
      this._equipType(type);
      const stats = this._stats;
      emit('weapon:switched', { type, name: stats.name, index });
      this._emitSlots(true);
      return { added: true, replacedType, slotIndex: index };
    }
    this._slots.set(type, this._createSlot(type));
    this._emitSlots(true);
    return { added: true, replacedType: null, slotIndex: index };
  }

  switchWeapon(indexOrType) {
    if (this._disposed) return false;
    const type = this._resolveType(indexOrType);
    if (!type) return false;
    if (!this._slots.has(type)) {
      if (this._expendedTypes.has(type) && this._noticeTimer <= 0) {
        this._noticeTimer = 1.2;
        const stats = getWeaponStats(type);
        emit('weapon:notice', { text: `${stats.short} 为一次性武器，已发射耗尽 // EXPENDED`, type: 'warn' });
      }
      return false;
    }
    if (type === this._activeType && this._switchT <= 0) return true;
    if (this._discardType && this._discardType !== type) {
      this._finalizeDiscard(false);
    }
    this._beginSwitch(type);
    return true;
  }

  _finalizeDiscard(autoSwitch = true) {
    const spent = this._discardType;
    this._discardType = null;
    this._discardTimer = 0;
    if (!spent) return;
    const spentStats = getWeaponStats(spent);
    this._slots.delete(spent);
    this._expendedTypes.add(spent);
    const rig = this._rigs.get(spent);
    if (rig) rig.gunRoot.visible = false;
    this._emitSlots(true);
    emit('weapon:notice', { text: `${spentStats.short} 已发射并丢弃 // SINGLE-USE EXPENDED`, type: 'warn', kind: 'weapon' });
    if (!autoSwitch || this._activeType !== spent) return;
    const fallback = (this._lastNonDisposableType && this._slots.has(this._lastNonDisposableType))
      ? this._lastNonDisposableType
      : (this._slots.has(DEFAULT_WEAPON_ID)
        ? DEFAULT_WEAPON_ID
        : (WEAPON_ORDER.find((id) => this._slots.has(id)) || null));
    if (fallback) this._beginSwitch(fallback);
  }

  _beginSwitch(type) {
    if (this._switchT > 0) this._doubleCommit();
    this.activeWeapon?.onUnequip();
    if (!getWeaponStats(type).disposable) {
      this._lastNonDisposableType = type;
    }
    this.reloading = false;
    this.reloadTime = 0;
    this._rpgAutoReloadTimer = 0;
    this._reloadPlayed.clear();
    this.triggerDown = false;
    this.aiming = false;
    this.spin = 0;
    this._setSpinSound(false);
    this.fireCooldown = 0;
    this._pumpTimer = 0;
    this.spreadBloom = 0;
    if (this.player) {
      this.player.aiming = false;
      this.player.adsFov = getWeaponStats(type).adsFov;
    }
    const nextIndex = weaponSlotIndex(type);
    this._oldRig = this._activeRig;
    this._activeType = type;
    this._pendingRig = this._ensureRig(type);
    this._switchT = SWITCH_TIME;
    const stats = this._stats;
    this._emitSlots(true);
    emit('weapon:switched', { type, name: stats.name, index: nextIndex });
  }

  _doubleCommit() {
    this._switchT = 0;
    if (this._pendingRig) this._commitSwap();
  }

  _commitSwap() {
    const rig = this._pendingRig || this._ensureRig(this._activeType);
    this._pendingRig = null;
    if (this._oldRig && this._oldRig !== rig) this._oldRig.gunRoot.visible = false;
    this._oldRig = null;
    if (rig) rig.gunRoot.visible = true;
    this._applyHandles(rig);
    this._attachMuzzleLight(rig);
    this._resetRigPose(this._activeType);
    this._syncRocketHandle();
    this.spin = 0;
    this.activeWeapon?.onEquip();
  }

  cycleWeapon(dir = 1) {
    const owned = WEAPON_ORDER.filter((type) => this._slots.has(type) && type !== this._discardType);
    if (owned.length === 0) return false;
    if (owned.length === 1) {
      if (owned[0] === this._activeType) return false;
      this.switchWeapon(owned[0]);
      return owned[0];
    }
    const step = dir >= 0 ? 1 : -1;
    const current = owned.indexOf(this._activeType);
    const next = current < 0
      ? owned[0]
      : owned[(current + step + owned.length) % owned.length];
    if (!next || next === this._activeType) return false;
    this.switchWeapon(next);
    return next;
  }

  exportProgression() {
    const perWeapon = {};
    for (const type of WEAPON_ORDER) {
      const slot = this._slots.get(type);
      if (!slot) continue;
      perWeapon[type] = {
        magExtension: slot.magExtension,
        damageMultiplier: slot.damageMultiplier,
        reloadSpeedMul: slot.reloadSpeedMul,
      };
    }
    return {
      owned: WEAPON_ORDER.filter((type) => this._slots.has(type)),
      active: this._activeType,
      perWeapon,
    };
  }

  importProgression(data) {
    if (!data || typeof data !== 'object') return false;
    if (!Array.isArray(data.owned) && !data.perWeapon) {
      this.importUpgrades(data);
      return true;
    }
    const owned = [];
    const candidates = Array.isArray(data.owned) ? data.owned : [];
    for (const raw of candidates) {
      const type = this._resolveType(raw);
      if (!type || owned.includes(type)) continue;
      owned.push(type);
      if (owned.length >= MAX_WEAPON_SLOTS) break;
    }
    if (!owned.includes(DEFAULT_WEAPON_ID)) owned.unshift(DEFAULT_WEAPON_ID);
    if (owned.length > MAX_WEAPON_SLOTS) owned.length = MAX_WEAPON_SLOTS;

    this._discardType = null;
    this._discardTimer = 0;
    this._expendedTypes.clear();

    for (const type of [...this._slots.keys()]) {
      if (owned.includes(type)) continue;
      this._releaseRig(type);
      this._slots.delete(type);
    }
    for (const type of WEAPON_ORDER) {
      if (getWeaponStats(type).disposable && !owned.includes(type)) {
        this._expendedTypes.add(type);
      }
    }
    for (const type of owned) {
      if (!this._slots.has(type)) this._slots.set(type, this._createSlot(type));
    }
    const perWeapon = data.perWeapon && typeof data.perWeapon === 'object' ? data.perWeapon : {};
    for (const type of owned) {
      const slot = this._slots.get(type);
      const entry = perWeapon[type] || {};
      slot.magExtension = clamp(Math.round(Number(entry.magExtension) || 0), 0, UPGRADE.magExtensionMax);
      slot.damageMultiplier = clamp(Number(entry.damageMultiplier) || UPGRADE.damageMin, UPGRADE.damageMin, UPGRADE.damageMax);
      slot.reloadSpeedMul = clamp(Number(entry.reloadSpeedMul) || UPGRADE.reloadMulMax, UPGRADE.reloadMulMin, UPGRADE.reloadMulMax);
      this._recomputeMagSize(slot);
      slot.reserve = Math.min(slot.reserve, slot.reserveMax);
    }
    const requested = this._resolveType(data.active);
    const target = requested && owned.includes(requested) ? requested : owned[0];
    if (!getWeaponStats(target).disposable) this._lastNonDisposableType = target;
    this._switchT = 0;
    this._pendingRig = null;
    this._oldRig = null;
    this._equipType(target);
    this._emitSlots(true);
    return true;
  }

  // ===========================================================================
  // Ammo / upgrades
  // ===========================================================================

  addAmmo(baseAmount) {
    let targetType = this._activeType;
    let slot = this.activeSlot;
    if (!slot) return 0;
    if (slot.stats.disposable) {
      const fallbackType = (this._lastNonDisposableType && this._slots.has(this._lastNonDisposableType))
        ? this._lastNonDisposableType
        : (this._slots.has(DEFAULT_WEAPON_ID) ? DEFAULT_WEAPON_ID : null);
      if (!fallbackType) return 0;
      targetType = fallbackType;
      slot = this._slots.get(fallbackType);
      if (!slot || slot.stats.disposable) return 0;
    }
    const converted = convertSupplyAmmo(targetType, baseAmount);
    if (converted <= 0) return slot.reserve;
    slot.reserve = clamp(slot.reserve + converted, 0, slot.reserveMax);
    this._emitSlots();
    return slot.reserve;
  }

  addMagCapacity(amount) {
    const slot = this.activeSlot;
    if (!slot) return 0;
    const gain = Math.max(1, Math.round(Number(amount) || 0));
    const weapon = this.getWeapon(slot.type);
    if (weapon) {
      weapon.applyMagUpgrade(slot, gain);
    } else {
      slot.magExtension = Math.min(UPGRADE.magExtensionMax, slot.magExtension + gain);
      this._recomputeMagSize(slot);
      slot.mag = Math.min(slot.magSize, slot.mag + gain);
    }
    this._emitSlots(true);
    return slot.magSize;
  }

  addDamageBoost(fraction) {
    const slot = this.activeSlot;
    if (!slot) return 1;
    const gain = Math.max(UPGRADE.ammoBoostGain, Number(fraction) || 0);
    slot.damageMultiplier = Math.min(UPGRADE.damageMax, slot.damageMultiplier * (1 + gain));
    this._emitSlots(true);
    return slot.damageMultiplier;
  }

  addReloadSpeed(fraction) {
    const slot = this.activeSlot;
    if (!slot) return 0;
    const gain = clamp(Number(fraction) || 0, UPGRADE.reloadGainMin, UPGRADE.reloadGainMax);
    slot.reloadSpeedMul = Math.max(UPGRADE.reloadMulMin, slot.reloadSpeedMul * (1 - gain));
    this._emitSlots(true);
    return this.reloadDuration;
  }

  resetUpgrades() {
    for (const slot of this._slots.values()) {
      slot.magExtension = 0;
      slot.damageMultiplier = 1;
      slot.reloadSpeedMul = 1;
      this._recomputeMagSize(slot);
    }
    this._emitSlots(true);
  }

  exportUpgrades() {
    return {
      magExtension: this.magExtension,
      damageMultiplier: this.damageMultiplier,
      reloadSpeedMul: this.reloadSpeedMul,
    };
  }

  importUpgrades(data) {
    if (!data) return;
    const slot = this.activeSlot;
    if (!slot) return;
    const mag = clamp(Math.round(Number(data.magExtension) || 0), 0, UPGRADE.magExtensionMax);
    slot.magExtension = mag;
    slot.damageMultiplier = clamp(Number(data.damageMultiplier) || 1, UPGRADE.damageMin, UPGRADE.damageMax);
    slot.reloadSpeedMul = clamp(Number(data.reloadSpeedMul) || 1, UPGRADE.reloadMulMin, UPGRADE.reloadMulMax);
    this._recomputeMagSize(slot);
    if (!slot.stats.disposable && slot.stats.mode !== 'rocket') {
      slot.mag = Math.min(slot.magSize, slot.mag + mag);
    }
    this._emitSlots(true);
  }

  // ===========================================================================
  // Reload
  // ===========================================================================
  startReload() {
    if (this._disposed || !this.active) return;
    const slot = this.activeSlot;
    if (!slot || this.reloading || this._switchT > 0) return;
    if (slot.stats.disposable) return;
    if (slot.mag >= slot.magSize) return;
    if (slot.reserve <= 0) {
      if (this._noticeTimer <= 0 && slot.mag <= 0) {
        this._noticeTimer = 1.5;
        emit('weapon:notice', { text: '弹药耗尽 — 等待补给', type: 'warn' });
      }
      return;
    }
    this.reloading = true;
    this.reloadTime = 0;
    this._rpgAutoReloadTimer = 0;
    this._reloadPlayed.clear();
    this.aiming = false;
    this.triggerDown = false;
    this.spin = 0;
    if (this.player) this.player.aiming = false;
    this.activeWeapon?.onStartReload();
    this.activeWeapon?.onReloadCue('start');
    this._syncRocketHandle();
    this._emitSlots();
  }

  _finishReload() {
    const slot = this.activeSlot;
    if (!slot) return;
    const need = slot.magSize - slot.mag;
    const take = Math.min(need, slot.reserve);
    slot.mag += take;
    slot.reserve -= take;
    this.reloading = false;
    this.reloadTime = 0;
    this._rpgAutoReloadTimer = 0;
    this._reloadPlayed.clear();
    this._resetRigPose(this._activeType);
    this._syncRocketHandle();
    this.activeWeapon?.onFinishReload();
    this._emitSlots(true);
  }

  _updateReload(dt) {
    if (!this.reloading) return;
    this.reloadTime += dt;
    const duration = Math.max(0.01, this.reloadDuration);
    const t = this.reloadTime;
    const weapon = this.activeWeapon;
    if (t > duration * RELOAD_CUES.magOut && !this._reloadPlayed.has('magOut')) {
      this._reloadPlayed.add('magOut');
      weapon?.onReloadCue('magOut');
    }
    if (t > duration * RELOAD_CUES.magIn && !this._reloadPlayed.has('magIn')) {
      this._reloadPlayed.add('magIn');
      weapon?.onReloadCue('magIn');
    }
    if (t > duration * RELOAD_CUES.bolt && !this._reloadPlayed.has('bolt')) {
      this._reloadPlayed.add('bolt');
      weapon?.onReloadCue('bolt');
    }
    if (t >= duration) this._finishReload();
  }

  // ===========================================================================
  // Firing (dispatched polymorphically to `this.activeWeapon`)
  // ===========================================================================

  tryFire() {
    if (this._disposed || !this.active) return false;
    if (!this.player || !this.player.alive) return false;
    if (this._switchT > 0 || this.reloading || this._discardTimer > 0) return false;
    if (this.fireCooldown > 0) return false;
    const slot = this.activeSlot;
    const weapon = this.activeWeapon;
    if (!slot || !weapon) return false;
    const stats = slot.stats;
    if (slot.mag <= 0) {
      if (stats.disposable) return false;
      if (this._dryTimer <= 0) {
        this._dryTimer = 0.25;
        this.audio?.dryFire?.();
        if (slot.reserve > 0) this.startReload();
      }
      return false;
    }
    if (!weapon.canFire(slot)) return false;
    const fired = weapon.fire(slot);
    if (fired) this._syncRocketHandle();
    return fired;
  }

  _setSpinSound(on) {
    const next = !!on;
    if (next === this._spinSoundOn) return;
    this._spinSoundOn = next;
    try {
      if (next) this.audio?.gatlingSpinStart?.();
      else this.audio?.gatlingSpinStop?.();
    } catch { /* audio optional */ }
  }

  // ===========================================================================
  // Raycast & combat utilities shared by all BaseWeapon subclasses
  // ===========================================================================

  _cameraBasis() {
    this.camera.updateMatrixWorld();
    this.camera.getWorldPosition(this._origin);
    this.camera.getWorldDirection(this._forward);
    this._right.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    this._up.setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
  }

  _spreadDirection(spread, out) {
    const rx = (Math.random() - 0.5) * 2 * spread;
    const ry = (Math.random() - 0.5) * 2 * spread;
    out.copy(this._forward)
      .addScaledVector(this._right, rx)
      .addScaledVector(this._up, ry)
      .normalize();
    return out;
  }

  _raycast(origin, direction, far) {
    this._raycaster.set(origin, direction);
    this._raycaster.far = far;
    let bestHit = null;

    const hitboxes = this.enemies && this.enemies.raycastTargets;
    if (hitboxes && hitboxes.length > 0) {
      const enemyHits = this._raycaster.intersectObjects(hitboxes, true);
      if (enemyHits.length > 0) {
        bestHit = enemyHits[0];
        this._raycaster.far = bestHit.distance;
      }
    }

    const colliders = this.world && this.world.collideMeshes;
    if (colliders && colliders.length > 0) {
      const targets = this._targets;
      targets.length = 0;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (c && c.visible !== false) targets.push(c);
      }
      if (targets.length > 0) {
        const worldHits = this._raycaster.intersectObjects(targets, true);
        if (worldHits.length > 0 && (!bestHit || worldHits[0].distance < bestHit.distance)) {
          bestHit = worldHits[0];
        }
      }
    }
    return bestHit;
  }

  _enemyNode(object) {
    let node = object;
    for (let i = 0; node && i < 20; i++) {
      if (node.userData && (node.userData.robot || node.userData.enemy)) return node;
      node = node.parent;
    }
    return null;
  }

  _zoneHeadshot(hit, node) {
    const objectZone = hit.object && hit.object.userData && hit.object.userData.zone;
    const nodeZone = node && node.userData && node.userData.zone;
    return objectZone === 'head' || nodeZone === 'head';
  }

  _damageEnemy(hit, direction, damage, stats, countHit = true) {
    const node = this._enemyNode(hit.object);
    if (!node) {
      this.activeWeapon?.effect?.onWorldImpact(hit, direction, 0.9);
      return false;
    }
    if (countHit) this.shotsHit++;
    this.enemies.damage(hit.object, damage, {
      point: hit.point,
      direction,
      headshot: this._zoneHeadshot(hit, node),
      weapon: this._activeType,
      weaponMode: stats.mode,
      headshotMultiplier: stats.headshotMultiplier,
      limbMultiplier: stats.limbMultiplier,
    });
    return true;
  }

  _currentSpread(stats) {
    const block = stats || this._stats;
    const ads = this.ads;
    const moveFactor = clamp((this.player && this.player.speed ? this.player.speed : 0) / CONFIG.player.sprintSpeed, 0, 1);
    let spread = (block.spreadHip || 0) * (1 - ads) + (block.spreadAds || 0) * ads;
    spread += (block.spreadMove || 0) * moveFactor * (1 - ads * 0.55);
    spread += this.spreadBloom;
    if (this.player && this.player.grounded === false) spread += 0.02;
    if (this.player && this.player.crouching) spread *= 0.82;
    return spread;
  }

  // ===========================================================================
  // Rocket projectiles & synchronized shockwave sweep
  // ===========================================================================

  _buildProjectilePool() {
    const scene = (this.effects && this.effects.scene) || null;
    const root = new THREE.Group();
    root.name = 'SANDSTRIKE_ROCKETS';
    if (scene) scene.add(root);
    this._projectileRoot = root;

    const glowTexture = canvasTexture(64, 64, (ctx, w, h) => {
      const gradient = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gradient.addColorStop(0, 'rgba(255,250,224,1)');
      gradient.addColorStop(0.32, 'rgba(255,162,64,0.92)');
      gradient.addColorStop(0.68, 'rgba(255,86,20,0.42)');
      gradient.addColorStop(1, 'rgba(255,60,10,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    }, { srgb: true });
    glowTexture.wrapS = glowTexture.wrapT = THREE.ClampToEdgeWrapping;

    const bodyPts = [
      [0.030, -0.34], [0.036, -0.18], [0.068, -0.08], [0.088, 0.02],
      [0.088, 0.16], [0.078, 0.24],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const bodyGeo = new THREE.LatheGeometry(bodyPts, 14);
    bodyGeo.rotateX(-Math.PI / 2);

    const bandGeo = new THREE.CylinderGeometry(0.090, 0.090, 0.045, 14, 1, false);
    bandGeo.rotateX(Math.PI / 2);
    bandGeo.translate(0, 0, -0.10);

    const nosePts = [
      [0.078, 0.24], [0.064, 0.34], [0.038, 0.44], [0.015, 0.52], [0.008, 0.58], [0.001, 0.60],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    const noseGeo = new THREE.LatheGeometry(nosePts, 14);
    noseGeo.rotateX(-Math.PI / 2);

    const finGeoA = new THREE.BoxGeometry(0.012, 0.24, 0.18);
    finGeoA.translate(0, 0, 0.28);
    const finGeoB = new THREE.BoxGeometry(0.24, 0.012, 0.18);
    finGeoB.translate(0, 0, 0.28);

    const flameGeo = new THREE.ConeGeometry(0.068, 0.44, 10, 1, true);
    flameGeo.rotateX(Math.PI / 2);
    flameGeo.translate(0, 0, 0.56);

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x4b563c, metalness: 0.42, roughness: 0.46 });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xc29230, metalness: 0.28, roughness: 0.48 });
    const noseMat = new THREE.MeshStandardMaterial({
      color: 0x42484e, metalness: 0.72, roughness: 0.38, emissive: 0x3a1406, emissiveIntensity: 0.45,
    });
    const finMat = new THREE.MeshStandardMaterial({ color: 0x565d63, metalness: 0.75, roughness: 0.44 });
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffb44c, transparent: true, opacity: 0.88, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    const glowMat = new THREE.SpriteMaterial({
      map: glowTexture, color: 0xffb055, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });

    this._projectileAssets = {
      geometries: [bodyGeo, bandGeo, noseGeo, finGeoA, finGeoB, flameGeo],
      materials: [bodyMat, bandMat, noseMat, finMat, flameMat, glowMat],
      textures: [glowTexture],
    };

    for (let i = 0; i < ROCKET_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.name = `rocket:${i}`;
      group.visible = false;
      const body = new THREE.Group();
      body.add(new THREE.Mesh(bodyGeo, bodyMat));
      body.add(new THREE.Mesh(bandGeo, bandMat));
      body.add(new THREE.Mesh(noseGeo, noseMat));
      body.add(new THREE.Mesh(finGeoA, finMat));
      body.add(new THREE.Mesh(finGeoB, finMat));
      const flame = new THREE.Mesh(flameGeo, flameMat);
      body.add(flame);
      group.add(body);
      const glow = new THREE.Sprite(glowMat);
      glow.scale.set(0.75, 0.75, 1);
      glow.position.z = 0.38;
      group.add(glow);
      root.add(group);
      this._rockets.push({
        active: false,
        group,
        body,
        flame,
        glow,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        dir: new THREE.Vector3(),
        speed: 0,
        maxSpeed: 56,
        accel: 0,
        roll: 0,
        travelled: 0,
        maxRange: 0,
        gravity: 0,
        stats: null,
        weapon: null,
        multiplier: 1,
      });
    }
  }

  _spawnProjectile(origin, direction, stats, weapon = null) {
    let projectile = this._rockets.find((candidate) => !candidate.active);
    if (!projectile) projectile = this._rockets[0];
    const maxSpeed = Number(stats.projectileSpeed) || 56;
    const launchSpeed = Number(stats.projectileLaunchSpeed) || maxSpeed;
    projectile.active = true;
    projectile.stats = stats;
    projectile.weapon = weapon || this.getWeapon(stats.id || 'rpg');
    projectile.multiplier = this.damageMultiplier;
    projectile.pos.copy(origin);
    projectile.dir.copy(direction);
    projectile.speed = launchSpeed;
    projectile.maxSpeed = maxSpeed;
    projectile.accel = Number(stats.projectileAccel) || 0;
    projectile.roll = 0;
    projectile.vel.copy(direction).multiplyScalar(launchSpeed);
    projectile.travelled = 0;
    projectile.maxRange = Number(stats.projectileMaxRange) || 140;
    projectile.gravity = Number(stats.projectileGravity) || 0;
    projectile.group.visible = true;
    projectile.group.position.copy(origin);
    projectile.group.quaternion.setFromUnitVectors(ROCKET_FORWARD, projectile.dir);
    return projectile;
  }

  _clearProjectiles() {
    for (const projectile of this._rockets) {
      projectile.active = false;
      projectile.stats = null;
      projectile.weapon = null;
      if (projectile.group) projectile.group.visible = false;
    }
  }

  _updateProjectiles(dt) {
    for (const projectile of this._rockets) {
      if (!projectile.active) continue;
      const stats = projectile.stats;
      if (!stats) {
        projectile.active = false;
        projectile.group.visible = false;
        continue;
      }
      if (projectile.accel > 0 && projectile.speed < projectile.maxSpeed) {
        const nextSpeed = Math.min(projectile.maxSpeed, projectile.speed + projectile.accel * dt);
        const curLen = projectile.vel.length();
        if (curLen > 1e-4) projectile.vel.multiplyScalar(nextSpeed / curLen);
        projectile.speed = nextSpeed;
      }
      if (projectile.gravity) projectile.vel.y -= projectile.gravity * dt;
      this._rocketPrev.copy(projectile.pos);
      this._rocketNext.copy(projectile.pos).addScaledVector(projectile.vel, dt);
      const segment = this._rocketPrev.distanceTo(this._rocketNext);
      if (segment <= 1e-5) continue;
      this._rocketDir.copy(this._rocketNext).sub(this._rocketPrev).normalize();
      const hit = this._raycast(projectile.pos, this._rocketDir, segment);
      if (hit) {
        this._hitNormal.copy(this._rocketDir).negate();
        if (hit.face && hit.face.normal) {
          this._hitNormal
            .copy(hit.face.normal)
            .applyMatrix3(this._normalMatrix.getNormalMatrix(hit.object.matrixWorld))
            .normalize();
        }
        this._detonateProjectile(projectile, hit.point, hit.object, this._hitNormal);
        continue;
      }
      projectile.pos.copy(this._rocketNext);
      projectile.dir.copy(this._rocketDir);
      projectile.travelled += segment;
      projectile.roll += dt * 15;
      projectile.group.position.copy(projectile.pos);
      projectile.group.quaternion.setFromUnitVectors(ROCKET_FORWARD, this._rocketDir);
      if (projectile.body) projectile.body.rotation.z = projectile.roll;
      if (projectile.flame) projectile.flame.scale.set(1, 1, 0.85 + Math.random() * 0.45);
      if (projectile.glow) {
        const g = 0.68 + Math.random() * 0.28;
        projectile.glow.scale.set(g, g, 1);
      }
      projectile.weapon?.effect?.onProjectileTrail?.(this._rocketPrev, projectile.pos, stats);
      if (projectile.travelled >= projectile.maxRange) {
        this._hitNormal.copy(this._rocketDir).negate();
        this._detonateProjectile(projectile, projectile.pos, null, this._hitNormal);
      }
    }
  }

  _detonateProjectile(projectile, point, hitObject, normal) {
    projectile.active = false;
    projectile.group.visible = false;
    const stats = projectile.stats || this._stats;
    const launcher = projectile.weapon || this.getWeapon(stats.id || 'rpg');
    const multiplier = projectile.multiplier || 1;
    const direction = projectile.dir;
    const node = hitObject ? this._enemyNode(hitObject) : null;
    if (node && hitObject) {
      this.shotsHit++;
      const direct = (Number(stats.damage) || 0) * multiplier;
      this.enemies.damage(hitObject, direct, {
        point,
        direction,
        headshot: this._zoneHeadshot({ object: hitObject }, node),
        weapon: stats.id || 'rpg',
        weaponMode: 'rocket',
        headshotMultiplier: stats.headshotMultiplier,
        limbMultiplier: stats.limbMultiplier,
      });
    }
    if (launcher && typeof launcher.detonate === 'function') {
      launcher.detonate(point, normal, direction, multiplier, !!hitObject && !node);
    }
  }

  /** Backward-compatible detonation entry point (delegates to launcher class). */
  _explodeAt(point, normal, direction, stats, multiplier = 1, hitStatic = false) {
    const launcher = this.getWeapon((stats && stats.id) || 'rpg');
    if (launcher && typeof launcher.detonate === 'function') {
      launcher.detonate(point, normal, direction, multiplier, hitStatic);
    }
  }

  /** Advance active expanding shockwaves so damage arrives in lockstep with the visual wave front. */
  _updateShockwaves(dt) {
    if (!this._activeShockwaves.length || dt <= 0) return;
    for (let i = this._activeShockwaves.length - 1; i >= 0; i--) {
      const w = this._activeShockwaves[i];
      w.elapsed += dt;
      const p = clamp(w.elapsed / Math.max(0.01, w.duration), 0, 1);
      // Exact same easing curve as NuclearBlastPool shockDome & groundWave!
      const waveRadius = w.maxRadius * (1 - Math.pow(1 - p, 1.85));
      this._damageArea(w.center, waveRadius, w.splash, {
        normal: w.normal,
        direction: w.direction,
        splashFalloff: w.splashFalloff,
        splashFalloffExponent: w.splashFalloffExponent,
        coverAttenuation: w.coverAttenuation,
        maxRadius: w.maxRadius,
        weapon: w.weapon,
        hitSet: w.hitSet,
        occlude: true,
      });
      if (p >= 1) this._activeShockwaves.splice(i, 1);
    }
  }

  _damageArea(center, radius, amount, opts = {}) {
    const manager = this.enemies;
    if (!manager) return 0;
    if (typeof manager.damageArea === 'function') {
      try {
        const hits = manager.damageArea(center, radius, amount, opts);
        return Number.isFinite(hits) ? hits : 1;
      } catch (error) {
        console.warn('[weapons] enemies.damageArea() failed — using fallback', error);
      }
    }
    if (!this._warnedDamageArea) {
      this._warnedDamageArea = true;
      console.warn('[weapons] enemies.damageArea() missing — falling back to robot-radius splash');
    }
    const robots = manager.robots;
    if (!Array.isArray(robots) || typeof manager.damage !== 'function') return 0;
    const falloffRadius = Math.max(radius, Number(opts.maxRadius) || radius);
    const exp = Number(opts.splashFalloffExponent) > 0 ? Number(opts.splashFalloffExponent) : 2.0;
    let hits = 0;
    for (let i = 0; i < robots.length; i++) {
      const robot = robots[i];
      if (!robot || !robot.alive || !robot.root) continue;
      const position = robot.root.position;
      const distance = Math.hypot(position.x - center.x, position.y - center.y, position.z - center.z);
      if (distance > radius || distance >= falloffRadius) continue;
      const scale = Math.pow(Math.max(0, 1 - distance / falloffRadius), exp);
      const damage = Math.round(amount * scale);
      if (damage < 1) continue;
      manager.damage(robot.root, damage, {
        point: center,
        direction: opts.direction,
        headshot: false,
        weapon: opts.weapon || 'rocket',
      });
      hits++;
    }
    return hits;
  }

  _applySelfDamage(stats, point, multiplier) {
    if (!stats.selfDamage || !this.player || !this.player.alive) return;
    const origin = this.player.eye || this.player.position;
    if (!origin) return;
    const radius = Number(stats.splashRadius) || 0;
    if (radius <= 0) return;
    const distance = Math.hypot(origin.x - point.x, origin.y - point.y, origin.z - point.z);
    if (distance >= radius) return;
    const exp = Number(stats.splashFalloffExponent) > 0 ? Number(stats.splashFalloffExponent) : 2.0;
    const damage = (Number(stats.splashDamage) || 0) * multiplier * Math.pow(1 - distance / radius, exp) * (Number(stats.selfDamageScale) || 1);
    if (damage < 1) return;
    this.player.takeDamage(Math.round(damage), point, 'rocket');
  }

  // ===========================================================================
  // Presentation helpers (muzzle flash, world projection)
  // ===========================================================================

  _muzzleFlash(power = 1) {
    this._muzzleTimer = 0.055;
    if (this.flashGroup) {
      const flashScale = rand(0.7, 1.2) * power;
      this.flashGroup.scale.setScalar(flashScale);
      this.flashGroup.rotation.z = Math.random() * Math.PI;
    }
    this.flashMats.forEach((material, index) => {
      material.opacity = index === 2 ? 0.95 : rand(0.6, 1.0);
    });
    if (this.muzzleLight) this.muzzleLight.intensity = 18 * power;
  }

  _muzzleWorldPoint(out) {
    if (this.gun && this.flashGroup) {
      this.camera.updateMatrixWorld();
      this.gun.updateWorldMatrix(true, false);
      this.flashGroup.getWorldPosition(this._muzzleView);
      return this._viewmodelToWorld(this._muzzleView, out);
    }
    this.camera.updateMatrixWorld();
    this.camera.getWorldPosition(out);
    this.camera.getWorldDirection(this._fallbackDir);
    return out.addScaledVector(this._fallbackDir, 0.55);
  }

  _viewmodelToWorld(viewPoint, out) {
    const depth = Math.max(0.35, -viewPoint.z);
    this._muzzleNdc.copy(viewPoint).project(this.viewCamera);
    out.set(this._muzzleNdc.x, this._muzzleNdc.y, 0.5).unproject(this.camera);
    out.sub(this.camera.position).normalize().multiplyScalar(depth).add(this.camera.position);
    return out;
  }

  // ===========================================================================
  // Per-frame update
  // ===========================================================================
  update(dt) {
    if (this._disposed) return;
    this.time += dt;
    this._dryTimer = Math.max(0, this._dryTimer - dt);
    this._noticeTimer = Math.max(0, this._noticeTimer - dt);
    if (!this.active) {
      this.fireCooldown = Math.max(0, this.fireCooldown - dt);
      return;
    }

    this._updateSwitch(dt);
    this._updateDiscard(dt);
    this._updateProjectiles(dt);
    this._updateShockwaves(dt);
    for (const weapon of this._weapons.values()) {
      weapon.updateBackground(dt);
    }

    const stats = this._stats;
    const weapon = this.activeWeapon;
    const player = this.player;
    const sprinting = !!(player && player.sprinting && !this.aiming && !this.triggerDown);
    const targetAds = (this.aiming && !this.reloading && this._switchT <= 0 && !sprinting && this._discardTimer <= 0) ? 1 : 0;
    this.ads = damp(this.ads, targetAds, 14, dt);
    this._sprintBlend = damp(this._sprintBlend, sprinting ? 1 : 0, 10, dt);

    if (player) {
      player.aiming = targetAds > 0.35;
      player.speedMultiplier = (1 - 0.35 * this.ads) * (Number(stats.moveSpeedMul) || 1);
      player.adsFov = stats.adsFov;
    }

    this.recoil = damp(this.recoil, 0, 13, dt);
    this.spreadBloom = damp(this.spreadBloom, 0, 4.2, dt);
    this._boltKick = damp(this._boltKick, 0, 15, dt);

    const isAuto = !!(weapon && weapon.isAutomatic);
    const readyToFire = weapon ? weapon.canFire(this.activeSlot) : true;
    const canAutoFire = this.triggerDown && isAuto && readyToFire && !this.reloading && this._switchT <= 0 && this._discardTimer <= 0;

    // Mode-specific update (rotary spin-up/heat, RPG auto-reload, weapon FX)
    if (weapon) {
      weapon.updateMode(dt, { canAutoFire, sprinting });
    }
    if (stats.mode !== 'spinup' && (this.spin !== 0 || this._spinSoundOn)) {
      this.spin = 0;
      this._setSpinSound(false);
    }

    // Re-evaluate after updateMode (e.g. spin-up may have just crossed threshold)
    const canAutoNow = this.triggerDown && isAuto && (weapon ? weapon.canFire(this.activeSlot) : true)
      && !this.reloading && this._switchT <= 0 && this._discardTimer <= 0;
    if (canAutoNow && this.mag > 0) {
      this.fireCooldown = Math.max(-0.08, this.fireCooldown - dt);
      let shotsThisFrame = 0;
      const maxShots = weapon ? weapon.maxShotsPerFrame : 2;
      while (this.fireCooldown <= 0 && shotsThisFrame < maxShots) {
        if (this.mag <= 0) {
          if (this.reserve > 0) this.startReload();
          break;
        }
        if (!this.tryFire()) break;
        shotsThisFrame++;
      }
    } else {
      this.fireCooldown = Math.max(0, this.fireCooldown - dt);
      if (this.triggerDown && isAuto && !this.reloading && this._switchT <= 0 && this._discardTimer <= 0 && this.mag <= 0 && this.reserve > 0) {
        this.startReload();
      }
    }

    this._updateReload(dt);
    this._updateMuzzleFlash(dt);
    this._updateSway(dt);
    this._updateTransform(dt);
    this._updateWeaponAnimation(dt);

    if (this.reticle && this.reticle.material) {
      this.reticle.material.opacity = this.ads > 0.5 ? 0.95 : 0;
    }
    if (this.time - this.lastFireTime > 0.25) {
      this.spreadBloom = damp(this.spreadBloom, 0, 8, dt);
    }
  }

  _updateDiscard(dt) {
    if (this._discardTimer <= 0) return;
    this._discardTimer = Math.max(0, this._discardTimer - dt);
    if (this._discardTimer <= 0) this._finalizeDiscard(true);
  }

  _updateSwitch(dt) {
    if (this._switchT <= 0) return;
    this._switchT = Math.max(0, this._switchT - dt);
    const elapsed = SWITCH_TIME - this._switchT;
    if (this._pendingRig && elapsed >= SWITCH_TIME * 0.5) this._commitSwap();
    if (this._switchT <= 0 && this._pendingRig) this._commitSwap();
  }

  _switchDip() {
    if (this._switchT <= 0) return 0;
    const half = SWITCH_TIME * 0.5;
    const elapsed = SWITCH_TIME - this._switchT;
    return elapsed <= half ? elapsed / half : clamp((SWITCH_TIME - elapsed) / half, 0, 1);
  }

  _updateMuzzleFlash(dt) {
    if (this._muzzleTimer <= 0) return;
    this._muzzleTimer -= dt;
    const fade = clamp(this._muzzleTimer / 0.055, 0, 1);
    for (const material of this.flashMats) material.opacity *= fade * 0.85;
    if (this.muzzleLight) this.muzzleLight.intensity = 18 * fade;
    if (this._muzzleTimer <= 0) {
      this._muzzleTimer = 0;
      for (const material of this.flashMats) material.opacity = 0;
      if (this.muzzleLight) this.muzzleLight.intensity = 0;
    }
  }

  _updateSway(dt) {
    if (!this.player) return;
    const dyaw = this.player.yaw - this._prevYaw;
    const dpitch = this.player.pitch - this._prevPitch;
    this._prevYaw = this.player.yaw;
    this._prevPitch = this.player.pitch;
    this._swayX = damp(this._swayX, clamp(dyaw * 3.2, -0.05, 0.05), 10, dt);
    this._swayY = damp(this._swayY, clamp(-dpitch * 3.2, -0.05, 0.05), 10, dt);
  }

  _updateTransform(dt) {
    const stats = this._stats;
    const ads = this.ads;
    const sprint = this._sprintBlend;
    const player = this.player || {};
    const bob = player.walkPhase || 0;
    const speed = clamp((player.speed || 0) / CONFIG.player.walkSpeed, 0, 1.4);
    const pose = stats.viewmodel;
    const hipPose = pose && pose.hip;
    const adsPose = pose && pose.ads;
    const hipBase = {
      x: hipPose && Number.isFinite(hipPose.x) ? hipPose.x : HIP.x,
      y: hipPose && Number.isFinite(hipPose.y) ? hipPose.y : HIP.y,
      z: hipPose && Number.isFinite(hipPose.z) ? hipPose.z : HIP.z,
    };
    const hipX = hipBase.x + Math.cos(bob) * 0.012 * speed;
    const hipY = hipBase.y - Math.abs(Math.sin(bob)) * 0.012 * speed;
    const hipZ = hipBase.z;
    const gunScale = this.gun ? this.gun.scale.x : 1;
    const sight = this.sightLocal || DEFAULT_SIGHT;
    const adsX = adsPose && Number.isFinite(adsPose.x) ? adsPose.x : -sight.x * gunScale;
    const adsY = adsPose && Number.isFinite(adsPose.y) ? adsPose.y : -sight.y * gunScale;
    const adsZ = adsPose && Number.isFinite(adsPose.z) ? adsPose.z : ADS_Z;
    const breathe = Math.sin(this.time * 1.6) * 0.0025 * (1 - ads * 0.7);
    const reloadT = this.reloading ? clamp(this.reloadTime / Math.max(0.01, this.reloadDuration), 0, 1) : 0;
    const reloadPose = this.reloading ? Math.sin(reloadT * Math.PI) : 0;
    const seatBump = this.reloading && reloadT > 0.65 && reloadT < 0.77
      ? Math.sin(clamp((reloadT - 0.65) / 0.12, 0, 1) * Math.PI)
      : 0;
    const stance = 1 - ads;
    const sway = 1 - ads * 0.92;
    const dip = this._switchDip();
    let discardDrop = 0;
    if (this._discardTimer > 0 && this._discardType === this._activeType) {
      const progress = 1 - clamp(this._discardTimer / Math.max(0.01, this._discardDuration), 0, 1);
      if (progress > 0.45) {
        const k = clamp((progress - 0.45) / 0.55, 0, 1);
        discardDrop = k * k * (3 - 2 * k);
      }
    }
    const spinVib = stats.mode === 'spinup' && this.spin > 0.08 ? this.spin : 0;
    const vibX = spinVib ? Math.sin(this.time * 92) * 0.0024 * spinVib : 0;
    const vibY = spinVib ? Math.cos(this.time * 114) * 0.0020 * spinVib : 0;

    if (this.gunRoot) {
      this.activeWeapon?.applyViewmodelTransform(this.gunRoot, {
        hipX, hipY, hipZ, adsX, adsY, adsZ, breathe, stance, ads, sway,
        sprint, reloadT, reloadPose, seatBump, dip, discardDrop, vibX, vibY,
      });

      if (stance > 0.001 && !this.reloading && this._switchT <= 0 && discardDrop <= 0.001) {
        const muzzle = this.muzzleLocal || _defaultMuzzle;
        _convQuat.setFromEuler(this.gunRoot.rotation);
        _muzzleOff.copy(muzzle).multiplyScalar(gunScale).applyQuaternion(_convQuat).add(this.gunRoot.position);
        _barrelDir.set(0, 0, -1).applyQuaternion(_convQuat);
        _aimPoint.set(0, 0, -45).sub(_muzzleOff).normalize();
        let dYaw = Math.atan2(-_aimPoint.x, -_aimPoint.z) - Math.atan2(-_barrelDir.x, -_barrelDir.z);
        if (dYaw > Math.PI) dYaw -= Math.PI * 2;
        if (dYaw < -Math.PI) dYaw += Math.PI * 2;
        let dPitch = Math.asin(clamp(_aimPoint.y, -1, 1)) - Math.asin(clamp(_barrelDir.y, -1, 1));
        dYaw = clamp(dYaw, -0.14, 0.14);
        dPitch = clamp(dPitch, -0.10, 0.10);
        this.gunRoot.rotation.y += dYaw * stance;
        this.gunRoot.rotation.x += dPitch * stance;
      }
    }

    const targetFov = ads > 0.5 ? Math.max(30, Number(stats.adsFov) - 6 || 42) : 54;
    this.viewCamera.fov = damp(this.viewCamera.fov, targetFov, 14, dt);
    this.viewCamera.updateProjectionMatrix();
  }

  _updateWeaponAnimation(dt) {
    const base = this._rigBase || {};
    const reloadT = this.reloading
      ? clamp(this.reloadTime / Math.max(0.01, this.reloadDuration), 0, 1)
      : 0;
    const weapon = this.activeWeapon;
    if (!weapon) return;

    weapon.updateHandles(dt, reloadT, base);
    if (this.leftHand && base.leftHand) {
      weapon.animateLeftHand(dt, reloadT, base.leftHand.position, base.leftHand.rotation, base);
    }
  }

  // ===========================================================================
  // State / rendering / lifecycle
  // ===========================================================================
  getState() {
    const stats = this._stats;
    const slot = this.activeSlot;
    const duration = Math.max(0.01, this.reloadDuration);
    return {
      weapon: stats.short,
      weaponName: stats.short,
      name: stats.name,
      weaponType: this._activeType,
      weaponMode: stats.mode,
      disposable: !!stats.disposable,
      short: stats.short,
      mag: slot ? slot.mag : 0,
      magSize: slot ? slot.magSize : stats.magSize,
      reserve: slot ? slot.reserve : 0,
      reserveMax: slot ? slot.reserveMax : stats.reserveMax,
      reloading: this.reloading,
      reloadProgress: this.reloading ? clamp(this.reloadTime / duration, 0, 1) : 0,
      ads: this.ads > 0.5,
      spin: this.spin,
      barrelHeat: this._barrelHeat,
      shotsFired: this.shotsFired,
      shotsHit: this.shotsHit,
      damageMultiplier: slot ? slot.damageMultiplier : 1,
      magExtension: slot ? slot.magExtension : 0,
      reloadBonus: 1 - (slot ? slot.reloadSpeedMul : 1),
      reloadTime: this.reloadDuration,
      slotIndex: weaponSlotIndex(this._activeType),
      maxSlots: MAX_WEAPON_SLOTS,
      ammoScale: stats.ammoScale,
      slots: this.getSlots(),
    };
  }

  setAspect(aspect) {
    this.viewCamera.aspect = aspect;
    this.viewCamera.updateProjectionMatrix();
  }

  setComposedByPost(enabled = true) {
    this._composedByPost = enabled !== false;
    return this._composedByPost;
  }

  get composedByPost() {
    return this._composedByPost;
  }

  render(renderer) {
    if (!this.active || this._composedByPost) return;
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    renderer.clearDepth();
    renderer.render(this.viewScene, this.viewCamera);
    renderer.autoClear = prevAutoClear;
  }

  reset() {
    if (this._disposed) return;
    this._switchT = 0;
    this._pendingRig = null;
    this._oldRig = null;
    this._discardType = null;
    this._discardTimer = 0;
    this._expendedTypes.clear();
    for (const typeId of STARTING_WEAPONS) {
      if (!this._slots.has(typeId)) {
        this._slots.set(typeId, this._createSlot(typeId));
      }
    }
    for (const slot of this._slots.values()) {
      this._recomputeMagSize(slot);
      slot.mag = slot.magSize;
      slot.reserve = slot.stats.reserveStart;
    }
    if (!this._slots.has(this._activeType)) {
      this._activeType = DEFAULT_WEAPON_ID;
    }
    this._lastNonDisposableType = !getWeaponStats(this._activeType).disposable
      ? this._activeType
      : DEFAULT_WEAPON_ID;
    this.reloading = false;
    this.reloadTime = 0;
    this._rpgAutoReloadTimer = 0;
    this._nukeShakeTimer = 0;
    this._nukeShakeStrength = 0;
    this._activeShockwaves.length = 0;
    this._reloadPlayed.clear();
    this.triggerDown = false;
    this.aiming = false;
    this.ads = 0;
    this.fireCooldown = 0;
    this.spreadBloom = 0;
    this.recoil = 0;
    this._boltKick = 0;
    this.spin = 0;
    this._setSpinSound(false);
    this._barrelAngle = 0;
    this._barrelHeat = 0;
    this._gatlingCasingFlip = 0;
    this._pumpTimer = 0;
    this._pumpDuration = 0;
    this._dryTimer = 0;
    this._noticeTimer = 0;
    this._swayX = 0;
    this._swayY = 0;
    this._sprintBlend = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.lastFireTime = -999;
    this._clearProjectiles();
    for (const weapon of this._weapons.values()) weapon.onReset();
    this._equipType(this._activeType);
    if (this.player) {
      this.player.aiming = false;
      this.player.adsFov = this._stats.adsFov;
      this.player.speedMultiplier = 1;
      this._prevYaw = this.player.yaw;
      this._prevPitch = this.player.pitch;
    }
    this._updateTransform(0);
    this._emitSlots(true);
  }

  _emitSlots(force = false) {
    if (this._disposed) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!force && now - this._lastSlotsAt < SLOTS_EMIT_INTERVAL_MS) return;
    this._lastSlotsAt = now;
    emit('weapon:slots', {
      slots: this.getSlots(),
      activeIndex: weaponSlotIndex(this._activeType),
      maxSlots: MAX_WEAPON_SLOTS,
    });
  }

  dispose() {
    if (this._disposed) return;
    this._setSpinSound(false);
    this._disposed = true;
    document.removeEventListener('mousedown', this._onMouseDown);
    document.removeEventListener('mouseup', this._onMouseUp);
    document.removeEventListener('keydown', this._onKeyDown);
    document.removeEventListener('wheel', this._onWheel);
    document.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('blur', this._onBlur);

    this._clearProjectiles();
    this._activeShockwaves.length = 0;
    if (this._projectileAssets) {
      for (const geometry of this._projectileAssets.geometries) geometry.dispose();
      for (const texture of this._projectileAssets.textures) texture.dispose();
      for (const material of this._projectileAssets.materials) material.dispose();
      this._projectileAssets = null;
    }
    if (this._projectileRoot) {
      this._projectileRoot.clear();
      this._projectileRoot.removeFromParent();
      this._projectileRoot = null;
    }
    this._rockets.length = 0;

    if (this.muzzleLight) this.muzzleLight.removeFromParent();
    for (const rig of this._rigs.values()) rig.dispose?.();
    this._rigs.clear();
    for (const weapon of this._weapons.values()) weapon.dispose();
    this._weapons.clear();
    this._slots.clear();
    this._activeRig = null;
    this._rigBase = {};
    this.gunRoot = null;
    this.gun = null;
    this.weaponRoot = null;
    this.handsRoot = null;
    this.magazine = null;
    this.spareMagazine = null;
    this.bolt = null;
    this.charging = null;
    this.trigger = null;
    this.reticle = null;
    this.flashGroup = null;
    this.flashMats = [];
    this.barrels = null;
    this.barrelHeatMat = null;
    this.pump = null;
    this.loadedRocket = null;
    this.viewEnv?.dispose();
    this.viewEnv = null;
    this.viewScene.clear();
  }
}
