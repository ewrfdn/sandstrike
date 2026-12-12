/**
 * SANDSTRIKE // 沙暴协议 — src/weapons.js
 *
 * Modular OOP multi-weapon system entry point.
 *
 * The weapon architecture is organized under `src/weapons/`:
 *   - `src/weapons/shared.js`                  — shared pose constants, upgrades, rig batching
 *   - `src/weapons/base/base-weapon.js`        — abstract `BaseWeapon` root class
 *   - `src/weapons/base/base-smg-weapon.js`    — `BaseSmgWeapon` (自动冲锋/突击步枪类别基类)
 *   - `src/weapons/base/base-shotgun-weapon.js`— `BaseShotgunWeapon` (霰弹枪类别基类)
 *   - `src/weapons/base/base-rotary-weapon.js` — `BaseRotaryWeapon` (加特林旋转机枪类别基类)
 *   - `src/weapons/base/base-launcher-weapon.js`—`BaseLauncherWeapon` (火箭筒发射器类别基类)
 *   - `src/weapons/vxr7/{weapon,effect}.js`    — `Vxr7Weapon` + `Vxr7Effect` + vxr7 model binding
 *   - `src/weapons/shotgun/{weapon,effect}.js` — `ShotgunWeapon` + `ShotgunEffect` + shotgun model binding
 *   - `src/weapons/gatling/{weapon,effect}.js` — `GatlingWeapon` + `GatlingEffect` + gatling model binding
 *   - `src/weapons/rpg/{weapon,effect}.js`     — `RpgWeapon` + `RpgNuclearEffect` + rpg7 model binding
 *   - `src/weapons/index.js`                   — `WeaponSystem` orchestrator & `WEAPON_CLASSES` registry
 *
 * Re-exported here so existing imports of `src/weapons.js` stay 100% compatible.
 */
export {
  WeaponSystem,
  WEAPON_CLASSES,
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
} from './weapons/index.js';
