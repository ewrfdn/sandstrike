/**
 * Weapon stat blocks — the single source of truth for how every firearm in the
 * game shoots. Models live in `src/models/weapons/<id>.js`; `WeaponSystem`
 * (src/weapons.js) merges these numbers into the model handles at runtime.
 *
 * Four weapons ship and are all equipped at mission start (slots 1..4):
 *   vxr7     VXR-7 assault rifle     — versatile 640 rpm automatic carbine
 *   rpg      RPG-7 rocket launcher   — single-use disposable launcher, massive blast
 *   gatling  M-77 rotary gatling     — spinning 6-barrel cluster, 2400 rpm suppression
 *   shotgun  SG-12 pump shotgun      — 8 pellets, distance falloff
 *
 * The player can carry at most MAX_WEAPON_SLOTS (4) at once; boss drops refill
 * reserve ammo or replenish an expended disposable RPG-7.
 *
 * Common fields:
 *   mode            'auto' | 'rocket' | 'pump' | 'spinup'
 *   disposable      true for single-use weapons (discarded after firing its round)
 *   damage          per bullet / per pellet / direct rocket damage
 *   rpm             rounds per minute (automatic weapons)
 *   magSize         rounds in a full magazine
 *   reserveStart    starting reserve ammo
 *   reserveMax      reserve ammo ceiling
 *   reloadTime      seconds for a full reload
 *   spreadHip/Ads/Move/Max  radians (spreadMax caps accumulated bloom)
 *   adsFov          camera FOV while aiming down sights
 *   headshotMultiplier / limbMultiplier  zone damage multipliers
 *   ammoScale       supply conversion: pickups/wave bonuses are multiplied by this
 *                   (a base 40-round cache = 40 × ammoScale rounds of this weapon)
 *   recoil          { pitch, yaw, kick } camera/recoil impulses
 *   moveSpeedMul    player movement multiplier while equipped (default 1)
 *
 * Mode-specific:
 *   rocket   splashDamage / splashRadius / splashFalloff / projectileSpeed /
 *            projectileLaunchSpeed / projectileAccel / projectileMaxRange /
 *            projectileGravity / selfDamage / selfDamageScale
 *   pump     pellets / pumpTime / range / falloffStart / falloffEnd / falloffMin
 *   spinup   spinUpTime / spinDownTime / spinFireThreshold
 *   auto     (none)
 */
export const DEFAULT_WEAPON_ID = 'vxr7';

/** Maximum weapons the player can carry at once. */
export const MAX_WEAPON_SLOTS = 4;

/** Stable slot order = HUD key hints 1..4. */
export const WEAPON_ORDER = Object.freeze(['vxr7', 'rpg', 'gatling', 'shotgun']);

/** All four weapons equipped when deploying into a stage. */
export const STARTING_WEAPONS = WEAPON_ORDER;

export const WEAPON_STATS = Object.freeze({
  vxr7: Object.freeze({
    id: 'vxr7',
    name: 'VXR-7 突击步枪',
    short: 'VXR-7',
    mode: 'auto',
    description: '全能自动步枪，爆头 2.3 倍伤害。',
    damage: 25,
    rpm: 640,
    magSize: 30,
    reserveStart: 300,
    reserveMax: 420,
    reloadTime: 2.05,
    spreadHip: 0.014,
    spreadAds: 0.0028,
    spreadMove: 0.018,
    spreadMax: 0.055,
    adsFov: 48,
    headshotMultiplier: 2.3,
    limbMultiplier: 0.72,
    recoil: Object.freeze({ pitch: 0.0075, yaw: 0.0032, kick: 0.045 }),
    ammoScale: 1,
    moveSpeedMul: 1,
    tracerColor: 0xffd58a,
  }),
  rpg: Object.freeze({
    id: 'rpg',
    name: 'RPG-7 核爆火箭筒',
    short: 'RPG-7',
    mode: 'rocket',
    description: '高能战术核弹头火箭筒：冲击波与蘑菇云核爆，伤害由爆心向外平滑衰减，建筑遮挡增大衰减，每发自动重装弹头。',
    damage: 2500,
    splashDamage: 2400,
    splashRadius: 22.0,
    splashFalloff: 0.92,
    splashFalloffExponent: 2.35,
    coverAttenuation: Object.freeze({
      damageMul: 0.42,
      falloffBoost: 1.45,
      partialDamageMul: 0.72,
      partialFalloffBoost: 0.45,
    }),
    shockwaveDuration: 0.90,
    projectileSpeed: 56,
    projectileLaunchSpeed: 28,
    projectileAccel: 165,
    projectileMaxRange: 150,
    projectileGravity: 1.5,
    selfDamage: false,
    selfDamageScale: 0.5,
    rpm: 45,
    magSize: 1,
    reserveStart: 6,
    reserveMax: 8,
    reloadTime: 2.55,
    spreadHip: 0.008,
    spreadAds: 0.0015,
    spreadMove: 0.014,
    spreadMax: 0.035,
    adsFov: 50,
    headshotMultiplier: 1.0,
    limbMultiplier: 1.0,
    recoil: Object.freeze({ pitch: 0.075, yaw: 0.014, kick: 0.30 }),
    ammoScale: 0.08,
    moveSpeedMul: 0.92,
    tracerColor: 0xff8c38,
    // Authentic shoulder-mounted RPG-7V2: both dual forward grips sit cleanly
    // in front of the player while the contoured wooden heat shield rests over
    // the right shoulder and the rear venturi cone clears completely behind the
    // camera in both hip and PGO-7V ADS views!
    viewmodel: Object.freeze({
      hip: Object.freeze({ x: 0.195, y: -0.052, z: -0.34 }),
      ads: Object.freeze({ z: -0.22 }),
    }),
  }),
  gatling: Object.freeze({
    id: 'gatling',
    name: 'M-77 加特林机枪',
    short: 'M-77',
    mode: 'spinup',
    description: '六管旋转加特林：枪管高速旋转，2400 RPM 暴雨级持续火力压制。',
    damage: 14,
    rpm: 2400,
    spinUpTime: 0.46,
    spinDownTime: 0.9,
    spinFireThreshold: 0.45,
    magSize: 300,
    reserveStart: 900,
    reserveMax: 1800,
    reloadTime: 3.8,
    spreadHip: 0.028,
    spreadAds: 0.011,
    spreadMove: 0.032,
    spreadMax: 0.072,
    adsFov: 56,
    headshotMultiplier: 1.6,
    limbMultiplier: 0.8,
    recoil: Object.freeze({ pitch: 0.0026, yaw: 0.0028, kick: 0.018 }),
    ammoScale: 3,
    moveSpeedMul: 0.88,
    tracerColor: 0xffb85c,
    // Low-slung heavy rotary cradle: exposes the full spinning 6-barrel cluster
    // directly in front of the player while keeping both Nanosuit arms cleanly framed.
    viewmodel: Object.freeze({
      hip: Object.freeze({ x: 0.205, y: -0.112, z: -0.52 }),
      ads: Object.freeze({ x: 0.04, y: -0.085, z: -0.56 }),
    }),
  }),
  shotgun: Object.freeze({
    id: 'shotgun',
    name: 'SG-12 战术霰弹枪',
    short: 'SG-12',
    mode: 'pump',
    description: '泵动霰弹：8 枚弹丸近距爆发，远距离伤害衰减。',
    damage: 13,
    pellets: 8,
    rpm: 75,
    pumpTime: 0.5,
    range: 45,
    falloffStart: 8,
    falloffEnd: 30,
    falloffMin: 0.35,
    magSize: 6,
    reserveStart: 48,
    reserveMax: 72,
    reloadTime: 2.6,
    spreadHip: 0.055,
    spreadAds: 0.038,
    spreadMove: 0.02,
    spreadMax: 0.09,
    adsFov: 55,
    headshotMultiplier: 1.8,
    limbMultiplier: 0.85,
    recoil: Object.freeze({ pitch: 0.022, yaw: 0.005, kick: 0.12 }),
    ammoScale: 0.2,
    moveSpeedMul: 0.97,
    tracerColor: 0xffd9a0,
    // Long tactical shotgun: pull hip slightly out/back/up so the forearm enters
    // cleanly from the corner, and let ADS auto-zero on the model's `sightLocal`
    // ghost-ring aperture while keeping the stock tucked cleanly into the shoulder.
    viewmodel: Object.freeze({
      hip: Object.freeze({ x: 0.18, y: -0.06, z: -0.68 }),
      ads: Object.freeze({ z: -0.58 }),
    }),
  }),
});

/** Resolve a weapon stat block; unknown / missing ids fall back to the VXR-7. */
export function getWeaponStats(id) {
  return WEAPON_STATS[id] || WEAPON_STATS[DEFAULT_WEAPON_ID];
}

/** 0-based stable slot index of a weapon id (-1 when unknown). */
export function weaponSlotIndex(id) {
  return WEAPON_ORDER.indexOf(id);
}

/** All stat blocks in HUD slot order. */
export function weaponStatsInOrder() {
  return WEAPON_ORDER.map((id) => WEAPON_STATS[id]).filter(Boolean);
}

/**
 * Supply conversion: base ammo amount (wave bonuses, ammo caches) → rounds for
 * this weapon type. Disposable weapons never receive supply ammo; otherwise
 * always at least 1 round when the base amount is positive.
 */
export function convertSupplyAmmo(id, baseAmount) {
  const stats = getWeaponStats(id);
  if (stats.disposable) return 0;
  const scale = Number(stats.ammoScale);
  if (!(scale > 0)) return 0;
  const raw = Math.max(0, Number(baseAmount) || 0) * scale;
  if (raw <= 0) return 0;
  return Math.max(1, Math.round(raw));
}
