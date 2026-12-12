/**
 * src/ai/enemy-manager.js — wave director / manager.
 * Moved verbatim out of src/enemies.js (pure code move; no behaviour changes).
 */
import * as Shared from './shared.js';
import { NavGrid } from './nav-grid.js';
import { Robot } from './robot.js';

const {
  TAU,
  WORLD_BOUNDS,
  TOTAL_WAVES,
  BETWEEN_TIME,
  FIRST_DELAY,
  LOOT,
  WEAPON_DROP_LIMIT,
  WEAPON_DROP_LIFETIME,
  WEAPON_DROP_PICKUP_RADIUS,
  BOSS_DROP_CHANCE,
  BOSS_DROP_COUNT,
  IS_DEV,
  _TMP,
  EMPTY_ARRAY,
  dist2D,
  callOptional,
  waveMods,
  isBossDef,
  bossNotice,
  buildSpawnOrder,
  resolveDifficultyTier,
  THREE,
  emit,
  clamp,
  damp,
  rand,
  randInt,
  DEFAULT_STAGE_ID,
  DEFAULT_DIFFICULTY_ID,
  getDifficulty,
  WAVE_RULES,
  resolveWave,
  wavesForStage,
  WEAPON_ORDER,
  getWeaponStats,
  ROBOT_TYPES,
  TYPE_KEYS,
  buildRobotRig,
  createRobotBaseMaterials,
  disposeRobotBaseMaterials,
  createRigMaterialSet,
  createUnitGeos,
  disposeUnitGeos,
  LOOT_KINDS,
  LOOT_KIND_MODULES,
  createLootGeometries,
  createLootMaterials,
  createWeaponPickup,
  getWeaponType,
} = Shared;

/* ================================================================== *
 *  4. Director / manager
 * ================================================================== */

export class EnemyManager {
  constructor({
    scene,
    world,
    effects,
    audio,
    getPlayer,
    quality = 'high',
    stageId = DEFAULT_STAGE_ID,
    difficulty = DEFAULT_DIFFICULTY_ID,
    getOwnedWeapons = null,
  } = {}) {
    this.scene = scene || null;
    this.world = world || {};
    // Tropical-island ground contract (src/world/island-terrain.js): walkable sand height and
    // the exact radial wading guard. Both are absent on the flat outpost / range maps, where
    // robots keep the old y = 0 plane behaviour bit-for-bit.
    this._groundHeight = typeof this.world.groundHeight === 'function' ? this.world.groundHeight : null;
    this._shoreGuard = this.world.shoreProfile && typeof this.world.shoreProfile.guardRadiusAt === 'function'
      ? this.world.shoreProfile
      : null;
    this.effects = effects || null;
    this.audio = audio || null;
    this.getPlayer = typeof getPlayer === 'function' ? getPlayer : () => null;
    this.quality = quality || 'high';

    // Wave table + difficulty are selected by main.js (startStage) before start().
    this._stageId = typeof stageId === 'string' && stageId ? stageId : DEFAULT_STAGE_ID;
    this._difficulty = resolveDifficultyTier(difficulty);
    /** Optional provider → string[] of weapon ids the player already owns (boss drops). */
    this._ownedWeaponProvider = typeof getOwnedWeapons === 'function' ? getOwnedWeapons : null;

    this.state = {
      wave: 0,
      totalWaves: this._waveCount(),
      alive: 0,
      remaining: 0,
      betweenWaves: false,
      stageId: this._stageId,
      difficulty: this._difficulty.id,
    };
    this.raycastTargets = [];
    this.robots = [];
    this.time = 0;
    this.stats = {
      damageDealt: 0,
      playerDamageDealt: 0,
      shotsFired: 0,
      shotsHit: 0,
      robotsSpawned: 0,
      deaths: 0,
    };

    this._running = false;
    this._disposed = false;
    this._phase = 'idle';
    this._phaseTimer = 0;
    this._nextCountdownSecond = -1;
    this._startedAt = 0;
    this._spawnQueue = [];
    this._waveMods = waveMods(1);
    this._tokenLimit = 2;
    this._tokensUsed = 0;
    this._pathBudget = 0;

    this._score = 0;
    this._combo = 0;
    this._bestCombo = 0;
    this._comboTimer = 0;
    this._kills = 0;
    this._headshotKills = 0;

    this._player = {
      x: 0, y: 0, z: 0,
      ex: 0, ey: 1.68, ez: 0,
      alive: false, yaw: 0, speed: 0,
      health: 100, armor: 0, accuracy: 0, kills: 0,
    };
    this._playerPrevX = 0;
    this._playerPrevZ = 0;
    this._playerInit = false;

    this._geo = createUnitGeos();
    this._hitGeo = new THREE.BoxGeometry(1, 1, 1);
    this._hitMat = new THREE.MeshBasicMaterial({ color: 0xff3355 });
    this._upVec = new THREE.Vector3(0, 1, 0);
    this._fxVec = new THREE.Vector3();
    this._baseMats = createRobotBaseMaterials();
    this._laserMaterials = new Map();
    this._rigPools = new Map();

    this._navBuilt = false;
    this._navLight = null;
    this._navHeavy = null;
    this._navBoxRef = null;
    this._navBoxCount = -1;
    this._bounds = this._normalizeBounds(null);
    this._boxes = [];
    this._boxHash = null;
    this._boxHashCell = 3;
    this._boxStamp = 0;
    this._nearbyStamp = 0;
    this._nearby = [];
    this._losMeshes = [];
    this._losRay = new THREE.Raycaster();
    this._losHits = [];
    this._spawnPoints = [];
    this._spawnUse = new Map();
    this._spawnRef = null;
    this._spawnCount = -1;

    this._pickupPool = [];
    this._pickupGeos = null;
    this._pickupMats = null;

    // Boss weapon drops — real weapon world models (createWeaponPickup), floaty
    // light-column presentation, hard cap + lifetime, disposed on reset/dispose.
    this._weaponDrops = [];
    this._weaponDropCoreGeo = null;
    this._weaponDropColumnGeo = null;
    this._weaponDropColumnMat = null;
    this._weaponDropCoreMat = null;

    // Boss bookkeeping: rate-limited boss:health emits (≤10 Hz) + spawn wave.
    this._bossHealthAt = -1;
    this._bossSpawnWave = 0;

    this._radarAccum = 0;
    this._radarEnemies = [];
    this._radarPlayer = { x: 0, z: 0, yaw: 0 };
    this._radarBounds = { minX: -34, maxX: 34, minZ: -34, maxZ: 34 };

    this._lights = [];
    this._lightIndex = 0;
    this._initLights();

    // Warm one rig of each chassis so the boot-time renderer.compile() bakes the
    // robot shader variants while the loading screen is up (no wave-1 hitch).
    this._prewarmTypes();

    if (IS_DEV) this._installDevHook();
  }

  /* ---------------- public API ---------------- */

  start() {
    if (this._disposed) return;
    this.reset();
    this._ensureWorld();
    this._running = true;
    this._startedAt = 0;
    this._startCountdown(1, FIRST_DELAY);
    this._emitRadar();
  }

  /* ---------------- stage / difficulty selection ---------------- */

  /** Wave count of the active stage's wave list (config driven). */
  _waveCount() {
    const list = wavesForStage(this._stageId);
    const n = list && list.length ? list.length : 0;
    return n > 0 ? n : TOTAL_WAVES;
  }

  /** Switch the wave table. main.js calls this before start(). */
  setStage(stageId) {
    this._stageId = typeof stageId === 'string' && stageId ? stageId : DEFAULT_STAGE_ID;
    this.state.stageId = this._stageId;
    this.state.totalWaves = this._waveCount();
    return this._stageId;
  }

  getStage() {
    return this._stageId;
  }

  /** Pick a difficulty tier (config id or tier/patch object). Applies from the next spawn. */
  setDifficulty(value) {
    this._difficulty = resolveDifficultyTier(value);
    this.state.difficulty = this._difficulty.id;
    return this._difficulty;
  }

  getDifficulty() {
    return this._difficulty;
  }

  reset() {
    this._running = false;
    while (this.robots.length) this._retireRobot(this.robots[this.robots.length - 1]);
    this.robots.length = 0;
    this.raycastTargets.length = 0;
    this._spawnQueue.length = 0;
    for (let i = 0; i < this._pickupPool.length; i++) {
      const item = this._pickupPool[i];
      item.active = false;
      item.life = 0;
      if (item.group) item.group.visible = false;
    }
    for (let i = 0; i < this._lights.length; i++) {
      const slot = this._lights[i];
      slot.duration = 0;
      slot.light.intensity = 0;
    }
    this.state.wave = 0;
    this.state.totalWaves = this._waveCount();
    this.state.alive = 0;
    this.state.remaining = 0;
    this.state.betweenWaves = false;
    this.state.stageId = this._stageId;
    this.state.difficulty = this._difficulty.id;
    this._phase = 'idle';
    this._phaseTimer = 0;
    this._nextCountdownSecond = -1;
    this._tokensUsed = 0;
    this._tokenLimit = 2;
    this._pathBudget = 0;
    this._spawnUse.clear();
    this._clearWeaponDrops();
    this._bossHealthAt = -1;
    this._bossSpawnWave = 0;
    this.time = 0;
    this._score = 0;
    this._combo = 0;
    this._bestCombo = 0;
    this._comboTimer = 0;
    this._kills = 0;
    this._headshotKills = 0;
    this.stats.damageDealt = 0;
    this.stats.playerDamageDealt = 0;
    this.stats.shotsFired = 0;
    this.stats.shotsHit = 0;
    this.stats.robotsSpawned = 0;
    this.stats.deaths = 0;
    this._radarAccum = 0;
    this._radarEnemies.length = 0;
    this._playerInit = false;
    this._player.alive = false;
    for (let i = 0; i < this._lights.length; i++) this._lights[i].light.intensity = 0;
  }

  /** Only the HIGH/ULTRA tiers let robots feed the sun shadow map. */
  _castsShadow() {
    return this.quality === 'high' || this.quality === 'ultra';
  }

  /** Live quality switch from main.js: update active + pooled rig shadow flags. */
  setQuality(quality) {
    if (typeof quality !== 'string' || !quality) return;
    this.quality = quality;
    const cast = this._castsShadow();
    const apply = (root) => {
      if (!root) return;
      root.traverse((o) => { if (o.isMesh) o.castShadow = cast; });
    };
    for (let i = 0; i < this.robots.length; i++) apply(this.robots[i] && this.robots[i].root);
    for (const pool of this._rigPools.values()) {
      for (let i = 0; i < pool.length; i++) apply(pool[i] && pool[i].root);
    }
  }

  update(dt, elapsed) {
    if (this._disposed || !this._running) return;
    if (!(dt > 0)) return;
    if (dt > 0.06) dt = 0.06; // tab-return / hitch safety; pause-safe because main stops calling us
    this._ensureWorld();
    this._refreshPlayer(dt);
    this.time += dt;
    this._startedAt += dt;
    this._pathBudget = 3;

    this._updateDirector(dt);

    if (this._comboTimer > 0) {
      this._comboTimer -= dt;
      if (this._comboTimer <= 0 && this._combo > 0) {
        this._combo = 0;
        emit('score:change', { score: this._score, combo: 0, multiplier: 1 });
      }
    }

    const robots = this.robots;
    for (let i = robots.length - 1; i >= 0; i--) {
      const robot = robots[i];
      if (!robot || !robot.active) continue;
      if (robot.state === 'dead') {
        this._retireRobot(robot);
        continue;
      }
      robot.update(dt);
    }

    this._updatePickups(dt);
    this._updateWeaponDrops(dt);
    this._updateLights(dt);
    this._updateRadar(dt);
    this._syncState();
  }

  /** Resolve the hit object to its owning robot and apply weapon damage. */
  damage(object, amount, opts = {}) {
    if (this._disposed) return 0;
    const robot = this._resolveRobot(object);
    if (!robot) return 0;
    return robot.takeDamage(amount, opts || {}, object);
  }

  /**
   * AoE damage for explosive weapons (RPG). Applies linear falloff damage to
   * every live robot inside `radius` and routes it through robot.takeDamage()
   * so kills go through the exact same path as hitscan hits.
   *
   * @param {{x:number,y?:number,z:number}} center explosion centre (world)
   * @param {number} radius current blast/shockwave radius in metres
   * @param {number} amount peak damage at the explosion centre (dist === 0)
   * @param {{splashFalloff?:number, splashFalloffExponent?:number, coverAttenuation?:object, maxRadius?:number, hitSet?:Set, normal?:object, occlude?:boolean, point?:object, direction?:object, weapon?:string}} [opts]
   * @returns {number} number of robots that actually took damage
   */
  damageArea(center, radius, amount, opts = {}) {
    if (this._disposed || !center) return 0;
    const r = Math.max(0.05, Number(radius) || 0);
    const falloffRadius = Math.max(r, Number(opts.maxRadius) || r);
    const base = Number(amount) || 0;
    if (base <= 0) return 0;
    const falloff = clamp(typeof opts.splashFalloff === 'number' ? opts.splashFalloff : 0.75, 0, 1);
    // Continuous radial decay exponent from 100% at epicenter to 0% at shockwave rim
    const baseExp = Number(opts.splashFalloffExponent) > 0
      ? Number(opts.splashFalloffExponent)
      : (1.0 + falloff * 1.4);
    const coverCfg = opts.coverAttenuation || {};
    const coverDamageMul = clamp(Number(coverCfg.damageMul) > 0 ? Number(coverCfg.damageMul) : 0.42, 0.05, 0.95);
    const coverFalloffBoost = Math.max(0, Number.isFinite(Number(coverCfg.falloffBoost)) ? Number(coverCfg.falloffBoost) : 1.45);
    const partialDamageMul = clamp(Number(coverCfg.partialDamageMul) > 0 ? Number(coverCfg.partialDamageMul) : 0.72, 0.1, 0.98);
    const partialFalloffBoost = Math.max(0, Number.isFinite(Number(coverCfg.partialFalloffBoost)) ? Number(coverCfg.partialFalloffBoost) : 0.45);

    const occlude = opts.occlude !== false;
    const hitSet = opts.hitSet && typeof opts.hitSet.has === 'function' ? opts.hitSet : null;
    const cx = Number(center.x) || 0;
    const cy = Number(center.y) || 0;
    const cz = Number(center.z) || 0;

    // Offset blast occlusion probe slightly off the struck wall/floor normal so
    // an impact on a building wall face or floor never self-blocks the open side.
    const nrm = opts.normal;
    const nx = nrm && typeof nrm.x === 'number' ? nrm.x : 0;
    const ny = nrm && typeof nrm.y === 'number' ? nrm.y : 1;
    const nz = nrm && typeof nrm.z === 'number' ? nrm.z : 0;
    const groundFn = this.world?.groundHeight;
    const groundY = typeof groundFn === 'function' ? groundFn(cx, cz) : 0;
    const ox = cx + nx * 0.28;
    const oy = Math.max(cy + ny * 0.28, groundY + 0.40);
    const oz = cz + nz * 0.28;

    const optsPoint = opts.point;
    const optsDirection = opts.direction;
    let hits = 0;
    for (let i = 0; i < this.robots.length; i++) {
      const robot = this.robots[i];
      if (!robot || !robot.alive) continue;
      if (robot.state === 'spawn' || robot.state === 'dying' || robot.state === 'dead') continue;
      if (hitSet && hitSet.has(robot)) continue;

      const dx = robot.pos.x - cx;
      const dy = (robot.pos.y || 0) - cy;
      const dz = robot.pos.z - cz;
      // Exact horizontal match to the ground shockwave circle (when dy ~= 0)
      // and 3D hemisphere match to the expanding shockwave dome vertically.
      const dist = Math.hypot(dx, Math.max(0, dy) * 0.85, dz);
      if (dist > r || dist >= falloffRadius) continue;

      // Building / solid cover attenuation: solid structures NO LONGER completely
      // negate nuclear shockwave damage — instead each blocking structure
      // amplifies the radial decay coefficient and attenuates blast intensity.
      let coverMul = 1.0;
      let extraExp = 0;
      if (occlude && dist > (robot.radius || 0.5) + 0.65) {
        const occ = this._measureBlastOcclusion(ox, oy, oz, robot);
        if (occ.fullWalls > 0) {
          const walls = Math.min(3, occ.fullWalls);
          coverMul = Math.pow(coverDamageMul, walls);
          extraExp = coverFalloffBoost * walls;
        } else if (occ.partial) {
          coverMul = partialDamageMul;
          extraExp = partialFalloffBoost;
        }
      }

      if (hitSet) hitSet.add(robot);

      // Continuous radial attenuation from 100% at blast center to 0% at shockwave edge.
      const u = clamp(dist / falloffRadius, 0, 1);
      const radialScale = Math.pow(Math.max(0, 1 - u), baseExp + extraExp) * coverMul;
      const dmg = base * radialScale;
      if (dmg < 1) continue;

      const horizDist = Math.hypot(dx, dz);
      const point = optsPoint && typeof optsPoint.x === 'number'
        ? optsPoint
        : { x: robot.pos.x - (horizDist > 1e-4 ? (dx / horizDist) * Math.min(robot.radius, 0.6) : 0), y: Math.max(cy, (robot.pos.y || 0) + 0.9), z: robot.pos.z - (horizDist > 1e-4 ? (dz / horizDist) * Math.min(robot.radius, 0.6) : 0) };
      const direction = optsDirection && typeof optsDirection.x === 'number'
        ? optsDirection
        : { x: horizDist > 1e-4 ? dx / horizDist : 0, y: 0, z: horizDist > 1e-4 ? dz / horizDist : 0 };
      const dealt = robot.takeDamage(dmg, { point, direction, headshot: false, weapon: opts.weapon || 'explosive' }, null);
      if (dealt > 0) hits++;
    }
    return hits;
  }

  /**
   * Measure how many solid buildings/walls stand between the explosion probe
   * (ox, oy, oz) and `robot` (testing chest and head rays).
   * Returns `{ fullWalls, partial }`:
   *   - `fullWalls >= 1` when BOTH chest and head rays are obstructed by solid architecture
   *   - `partial: true` when only one ray is obstructed (e.g., low cover)
   */
  _measureBlastOcclusion(ox, oy, oz, robot) {
    const h = robot.height || 1.9;
    const baseY = typeof robot.pos.y === 'number' ? robot.pos.y : 0;
    const rx = robot.pos.x;
    const rz = robot.pos.z;
    const trim = Math.min(0.28, (robot.radius || 0.5) * 0.45);
    const chestWalls = this._countBlastBlockers(ox, oy, oz, rx, baseY + h * 0.55, rz, trim);
    const headWalls = this._countBlastBlockers(ox, oy, oz, rx, baseY + Math.max(0.95, h * 0.92), rz, trim);
    if (chestWalls > 0 && headWalls > 0) {
      return { fullWalls: Math.min(chestWalls, headWalls), partial: false };
    }
    if (chestWalls > 0 || headWalls > 0) {
      return { fullWalls: 0, partial: true };
    }
    return { fullWalls: 0, partial: false };
  }

  /** Backward-compatible boolean helper: true when neither ray hits solid cover. */
  _hasBlastLOS(ox, oy, oz, robot) {
    const occ = this._measureBlastOcclusion(ox, oy, oz, robot);
    return occ.fullWalls === 0;
  }

  _countBlastBlockers(ox, oy, oz, tx, ty, tz, endTrim = 0.22) {
    const dx = tx - ox;
    const dy = ty - oy;
    const dz = tz - oz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.30) return 0;
    const maxT = Math.max(0.06, dist - endTrim);
    const dirX = dx / dist;
    const dirY = dy / dist;
    const dirZ = dz / dist;

    const hash = this._boxHash;
    if (hash && this._boxes && this._boxes.length > 0) {
      const invX = Math.abs(dirX) > 1e-8 ? 1 / dirX : (dirX >= 0 ? 1e12 : -1e12);
      const invY = Math.abs(dirY) > 1e-8 ? 1 / dirY : (dirY >= 0 ? 1e12 : -1e12);
      const invZ = Math.abs(dirZ) > 1e-8 ? 1 / dirZ : (dirZ >= 0 ? 1e12 : -1e12);
      const cell = this._boxHashCell;
      const steps = Math.max(1, Math.ceil(maxT / (cell * 0.45)));
      const stepT = maxT / steps;
      let prevKey = '';
      const hitBoxes = new Set();
      for (let s = 0; s <= steps; s++) {
        const t = s * stepT;
        const gx = Math.floor((ox + dirX * t) / cell);
        const gz = Math.floor((oz + dirZ * t) / cell);
        const key = gx + ',' + gz;
        if (key === prevKey) continue;
        prevKey = key;
        const arr = hash.get(key);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          if (hitBoxes.has(b)) continue;
          const bw = b.maxX - b.minX;
          const bd = b.maxZ - b.minZ;
          const bh = b.maxY - b.minY;
          // Ignore tiny ankle-high clutter and thin poles/posts; all buildings,
          // walls, towers, piers, trucks, and solid structures attenuate blasts.
          if (bh < 0.85 || (bw < 0.50 && bd < 0.50)) continue;

          const tx1 = (b.minX - ox) * invX;
          const tx2 = (b.maxX - ox) * invX;
          let tmin = tx1 < tx2 ? tx1 : tx2;
          let tmax = tx1 > tx2 ? tx1 : tx2;

          const ty1 = (b.minY - oy) * invY;
          const ty2 = (b.maxY - oy) * invY;
          const tyMin = ty1 < ty2 ? ty1 : ty2;
          const tyMax = ty1 > ty2 ? ty1 : ty2;
          if (tyMin > tmin) tmin = tyMin;
          if (tyMax < tmax) tmax = tyMax;
          if (tmax < 0.04 || tmin > tmax || tmin > maxT) continue;

          const tz1 = (b.minZ - oz) * invZ;
          const tz2 = (b.maxZ - oz) * invZ;
          const tzMin = tz1 < tz2 ? tz1 : tz2;
          const tzMax = tz1 > tz2 ? tz1 : tz2;
          if (tzMin > tmin) tmin = tzMin;
          if (tzMax < tmax) tmax = tzMax;
          if (tmax >= 0.04 && tmin <= tmax && tmin <= maxT) {
            hitBoxes.add(b);
            if (hitBoxes.size >= 3) return 3;
          }
        }
      }
      let blockers = hitBoxes.size;
      // On hilly terrain (island), a solid ridge between blast and enemy also attenuates.
      const groundFn = this.world?.groundHeight;
      if (typeof groundFn === 'function' && dist > 3) {
        const gSteps = Math.min(8, Math.max(2, Math.floor(dist / 4)));
        for (let i = 1; i < gSteps; i++) {
          const frac = i / gSteps;
          const gx = ox + dx * frac;
          const gy = oy + dy * frac;
          const gz = oz + dz * frac;
          if (gy < groundFn(gx, gz) - 0.15) {
            blockers++;
            break;
          }
        }
      }
      return blockers;
    }

    if (!this._losMeshes.length) return 0;
    _TMP.v4.set(ox, oy, oz);
    _TMP.v5.set(dirX, dirY, dirZ);
    this._losRay.set(_TMP.v4, _TMP.v5);
    this._losRay.near = 0.04;
    this._losRay.far = maxT;
    this._losHits.length = 0;
    try {
      this._losRay.intersectObjects(this._losMeshes, false, this._losHits);
    } catch (_) {
      return 0;
    }
    return this._losHits.length > 0 ? 1 : 0;
  }

  /**
   * Spawn the SIEGE WARDEN immediately (dev/QA + possible scripted boss cues).
   * Uses the dedicated open-ground boss spawn search so the oversized chassis
   * never materialises inside geometry.
   */
  spawnBoss() {
    if (this._disposed) return null;
    const key = WAVE_RULES.bossType || 'boss';
    const def = ROBOT_TYPES[key];
    if (!def) return null;
    this._ensureWorld();
    const point = this._selectBossSpawnPoint(def) || this._selectSpawnPoint(def);
    if (!point) return null;
    this._bossSpawnWave = this.state.wave || 1;
    const robot = this._spawnRobotAt(def, point);
    return robot;
  }

  /**
   * Force one weapon drop next to the player (dev hook; bypasses the boss death
   * roll + ownership roll). Returns the weapon type id that was dropped, or null
   * when the model type is not registered (e.g. weapon-models still building it).
   */
  dropWeapon(typeId, x, z) {
    if (this._disposed) return null;
    const type = typeId || this._pickWeaponDropType() || WEAPON_ORDER[0];
    if (typeof x !== 'number' || typeof z !== 'number') {
      // Drop it right in front of the player so QA collection is deterministic.
      const p = this._player;
      const yaw = p.yaw || 0;
      x = (p.alive ? p.x : 0) - Math.sin(yaw) * 1.3;
      z = (p.alive ? p.z : 0) - Math.cos(yaw) * 1.3;
    }
    return this._spawnWeaponDrop(type, x, z) ? type : null;
  }

  /** QA helper: kill everything currently on the field and clear pending spawns. */
  debugKillAll() {
    if (this._disposed) return 0;
    let count = 0;
    const list = this.robots.slice();
    for (let i = 0; i < list.length; i++) {
      const robot = list[i];
      if (robot.alive) {
        this._killRobot(robot, false, robot.hp, null, null);
        count++;
      }
    }
    this._spawnQueue.length = 0;
    if (this._phase === 'spawning') this._phase = 'active';
    return count;
  }

  /** QA helper: jump straight to a wave without the intermission. */
  debugJumpToWave(wave) {
    if (this._disposed) return;
    const n = clamp(Math.round(wave || 1), 1, this._waveCount());
    this.reset();
    this._ensureWorld();
    this._running = true;
    this._beginWave(n);
  }

  /* Aliases consumed by main.js dev hooks (window.__sandstrike.*). */

  debugSpawnBoss() {
    return this.spawnBoss();
  }

  debugDropWeapon(type) {
    return this.dropWeapon(type);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._running = false;
    this.reset();
    for (const pool of this._rigPools.values()) {
      for (let i = 0; i < pool.length; i++) this._disposeRig(pool[i]);
    }
    this._rigPools.clear();
    if (this._hitGeo) this._hitGeo.dispose();
    if (this._hitMat) this._hitMat.dispose();
    disposeUnitGeos(this._geo);
    if (this._baseMats) {
      disposeRobotBaseMaterials(this._baseMats);
      this._baseMats = null;
    }
    for (const mat of this._laserMaterials.values()) mat.dispose();
    this._laserMaterials.clear();
    for (let i = 0; i < this._pickupPool.length; i++) {
      const item = this._pickupPool[i];
      if (this.scene && item.group) this.scene.remove(item.group);
    }
    this._pickupPool.length = 0;
    if (this._pickupGeos) {
      for (const key in this._pickupGeos) this._pickupGeos[key].dispose();
      this._pickupGeos = null;
    }
    if (this._pickupMats) {
      for (const key in this._pickupMats) this._pickupMats[key].dispose();
      this._pickupMats = null;
    }
    this._clearWeaponDrops();
    if (this._weaponDropColumnGeo) this._weaponDropColumnGeo.dispose();
    if (this._weaponDropCoreGeo) this._weaponDropCoreGeo.dispose();
    if (this._weaponDropColumnMat) this._weaponDropColumnMat.dispose();
    if (this._weaponDropCoreMat) this._weaponDropCoreMat.dispose();
    this._weaponDropColumnGeo = null;
    this._weaponDropCoreGeo = null;
    this._weaponDropColumnMat = null;
    this._weaponDropCoreMat = null;
    for (let i = 0; i < this._lights.length; i++) {
      const slot = this._lights[i];
      if (this.scene) this.scene.remove(slot.light);
      if (slot.light.dispose) slot.light.dispose();
    }
    this._lights.length = 0;
    this._losMeshes.length = 0;
    this._radarEnemies.length = 0;
    if (IS_DEV && typeof window !== 'undefined') {
      if (window.__devEnemies && window.__devEnemies.manager === this) delete window.__devEnemies;
    }
  }

  /* ---------------- dependencies / world ---------------- */

  _fx(method, ...args) {
    return callOptional(this.effects, method, ...args);
  }

  _audio(method, ...args) {
    return callOptional(this.audio, method, ...args);
  }

  _normalizeBounds(bounds) {
    const b = bounds || {};
    return {
      minX: typeof b.minX === 'number' ? b.minX : WORLD_BOUNDS.minX,
      maxX: typeof b.maxX === 'number' ? b.maxX : WORLD_BOUNDS.maxX,
      minZ: typeof b.minZ === 'number' ? b.minZ : WORLD_BOUNDS.minZ,
      maxZ: typeof b.maxZ === 'number' ? b.maxZ : WORLD_BOUNDS.maxZ,
    };
  }

  _ensureWorld() {
    const w = this.world || {};
    const boxes = Array.isArray(w.collisionBoxes) ? w.collisionBoxes : EMPTY_ARRAY;
    const spawns = Array.isArray(w.enemySpawns) ? w.enemySpawns : EMPTY_ARRAY;
    const navSame = this._navBuilt && this._navBoxRef === boxes && this._navBoxCount === boxes.length;
    if (!navSame) this._rebuildWorld(boxes);
    if (this._spawnRef !== spawns || this._spawnCount !== spawns.length) {
      this._spawnRef = spawns;
      this._spawnCount = spawns.length;
      this._buildSpawnPoints(spawns);
    }
  }

  _rebuildWorld(boxes) {
    const w = this.world || {};
    this._bounds = this._normalizeBounds(w.mapBounds);
    const b = this._bounds;
    this._radarBounds.minX = b.minX;
    this._radarBounds.maxX = b.maxX;
    this._radarBounds.minZ = b.minZ;
    this._radarBounds.maxZ = b.maxZ;

    this._boxes = boxes;
    this._navLight = new NavGrid(b, 1, boxes, 0.58);
    this._navHeavy = new NavGrid(b, 1, boxes, 0.72);
    this._navBoxRef = boxes;
    this._navBoxCount = boxes.length;
    this._navBuilt = true;

    // Spatial hash for robot-vs-wall collision resolution.
    const cell = this._boxHashCell;
    const hash = new Map();
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (!box) continue;
      const x0 = Math.floor(box.minX / cell);
      const x1 = Math.floor(box.maxX / cell);
      const z0 = Math.floor(box.minZ / cell);
      const z1 = Math.floor(box.maxZ / cell);
      for (let cz = z0; cz <= z1; cz++) {
        for (let cx = x0; cx <= x1; cx++) {
          const key = cx + ',' + cz;
          let arr = hash.get(key);
          if (!arr) {
            arr = [];
            hash.set(key, arr);
          }
          arr.push(box);
        }
      }
    }
    this._boxHash = hash;

    // Flatten collideMeshes (objects or groups) for line-of-sight raycasts.
    this._losMeshes.length = 0;
    const meshes = Array.isArray(w.collideMeshes) ? w.collideMeshes : [];
    for (let i = 0; i < meshes.length; i++) {
      const obj = meshes[i];
      if (!obj) continue;
      if (obj.isMesh) {
        this._losMeshes.push(obj);
      } else if (typeof obj.traverse === 'function') {
        obj.traverse((child) => {
          if (child && child.isMesh) this._losMeshes.push(child);
        });
      }
    }

    this._buildSpawnPoints(w.enemySpawns);
  }

  _buildSpawnPoints(enemySpawns) {
    const points = [];
    const seen = new Set();
    const list = Array.isArray(enemySpawns) ? enemySpawns : [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || typeof s.x !== 'number' || typeof s.z !== 'number') continue;
      const key = Math.round(s.x * 2) + ':' + Math.round(s.z * 2);
      if (seen.has(key)) continue;
      seen.add(key);
      points.push({ x: s.x, z: s.z });
    }
    if (points.length < 4) {
      const b = this._bounds;
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const radius = Math.min(b.maxX - b.minX, b.maxZ - b.minZ) * 0.36;
      const nav = this._navLight || this._navHeavy;
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * TAU;
        const x = cx + Math.sin(ang) * radius;
        const z = cz + Math.cos(ang) * radius;
        if (nav) {
          const idx = nav.nearestFree(nav.cellX(x), nav.cellZ(z), 6);
          if (idx >= 0) points.push({ x: nav.centerX(idx % nav.gw), z: nav.centerZ((idx / nav.gw) | 0) });
        } else {
          points.push({ x, z });
        }
      }
    }
    this._spawnPoints = points;
  }

  navFor(radius) {
    if (radius > 0.68 && this._navHeavy) return this._navHeavy;
    return this._navLight || this._navHeavy;
  }

  consumePathBudget() {
    if (this._pathBudget <= 0) return false;
    this._pathBudget--;
    return true;
  }

  /* ---------------- player tracking ---------------- */

  _refreshPlayer(dt) {
    let raw = null;
    try {
      raw = this.getPlayer ? this.getPlayer() : null;
    } catch (_) {
      raw = null;
    }
    const player = this._player;
    const prevX = player.x;
    const prevZ = player.z;
    let hasPos = false;
    if (raw) {
      const pos = raw.position;
      if (pos && typeof pos.x === 'number') {
        player.x = pos.x;
        player.y = typeof pos.y === 'number' ? pos.y : 0;
        player.z = pos.z;
        hasPos = true;
      } else if (typeof raw.x === 'number') {
        player.x = raw.x;
        player.y = typeof raw.y === 'number' ? raw.y : 0;
        player.z = typeof raw.z === 'number' ? raw.z : 0;
        hasPos = true;
      }
      if (hasPos) {
        const eye = raw.eye;
        if (eye && typeof eye.x === 'number') {
          player.ex = eye.x;
          player.ey = eye.y;
          player.ez = eye.z;
        } else {
          player.ex = player.x;
          player.ey = player.y + 1.68;
          player.ez = player.z;
        }
        player.alive = raw.alive !== false;
        player.yaw = this._readYaw(raw);
        if (typeof raw.health === 'number') player.health = raw.health;
        if (typeof raw.armor === 'number') player.armor = raw.armor;
        if (typeof raw.accuracy === 'number') player.accuracy = raw.accuracy;
        if (typeof raw.kills === 'number') player.kills = raw.kills;
      }
    }
    if (!hasPos) {
      player.alive = false;
    }
    if (this._playerInit && dt > 0) {
      const inst = dist2D(prevX, prevZ, player.x, player.z) / dt;
      player.speed = damp(player.speed, Math.min(inst, 14), 14, dt);
    } else {
      player.speed = 0;
      this._playerInit = true;
    }
    this._playerPrevX = player.x;
    this._playerPrevZ = player.z;
  }

  _readYaw(raw) {
    if (typeof raw.yaw === 'number') return raw.yaw;
    if (typeof raw.viewYaw === 'number') return raw.viewYaw;
    if (typeof raw.facing === 'number') return raw.facing;
    if (raw.rotation && typeof raw.rotation.y === 'number') return raw.rotation.y;
    if (raw.camera && raw.camera.rotation && typeof raw.camera.rotation.y === 'number') return raw.camera.rotation.y;
    if (raw.forward && typeof raw.forward.x === 'number') return Math.atan2(-raw.forward.x, -raw.forward.z);
    if (raw.lookDir && typeof raw.lookDir.x === 'number') return Math.atan2(-raw.lookDir.x, -raw.lookDir.z);
    return this._player.yaw;
  }

  panFor(x, z) {
    const p = this._player;
    const dx = x - p.x;
    const dz = z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    const yaw = p.yaw;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    return clamp(((dx * rx + dz * rz) / len) * 0.85, -1, 1);
  }

  /* ---------------- line of sight ---------------- */

  checkLOS(robot) {
    const p = this._player;
    if (!p.alive) return false;
    robot.getEyeWorld(_TMP.v4);
    const ox = _TMP.v4.x;
    const oy = _TMP.v4.y;
    const oz = _TMP.v4.z;
    const dx = p.ex - ox;
    const dy = p.ey - oy;
    const dz = p.ez - oz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.25) return true;
    const maxT = Math.max(0.1, dist - 0.35);
    const dirX = dx / dist;
    const dirY = dy / dist;
    const dirZ = dz / dist;

    // Fast path: 2D grid walk through the spatial hash + 3D ray-AABB slab test
    // against authoritative world collisionBoxes. Avoids brute-force Three.js
    // triangle raycasting over hundreds of thousands of terrain/foliage triangles.
    const hash = this._boxHash;
    if (hash && this._boxes && this._boxes.length > 0) {
      const invX = Math.abs(dirX) > 1e-8 ? 1 / dirX : (dirX >= 0 ? 1e12 : -1e12);
      const invY = Math.abs(dirY) > 1e-8 ? 1 / dirY : (dirY >= 0 ? 1e12 : -1e12);
      const invZ = Math.abs(dirZ) > 1e-8 ? 1 / dirZ : (dirZ >= 0 ? 1e12 : -1e12);
      const cell = this._boxHashCell;
      const steps = Math.max(1, Math.ceil(maxT / (cell * 0.5)));
      const stepT = maxT / steps;
      let prevKey = '';
      for (let s = 0; s <= steps; s++) {
        const t = s * stepT;
        const cx = Math.floor((ox + dirX * t) / cell);
        const cz = Math.floor((oz + dirZ * t) / cell);
        const key = cx + ',' + cz;
        if (key === prevKey) continue;
        prevKey = key;
        const arr = hash.get(key);
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const b = arr[i];
          const tx1 = (b.minX - ox) * invX;
          const tx2 = (b.maxX - ox) * invX;
          let tmin = tx1 < tx2 ? tx1 : tx2;
          let tmax = tx1 > tx2 ? tx1 : tx2;

          const ty1 = (b.minY - oy) * invY;
          const ty2 = (b.maxY - oy) * invY;
          const tyMin = ty1 < ty2 ? ty1 : ty2;
          const tyMax = ty1 > ty2 ? ty1 : ty2;
          if (tyMin > tmin) tmin = tyMin;
          if (tyMax < tmax) tmax = tyMax;
          if (tmax < 0.02 || tmin > tmax || tmin > maxT) continue;

          const tz1 = (b.minZ - oz) * invZ;
          const tz2 = (b.maxZ - oz) * invZ;
          const tzMin = tz1 < tz2 ? tz1 : tz2;
          const tzMax = tz1 > tz2 ? tz1 : tz2;
          if (tzMin > tmin) tmin = tzMin;
          if (tzMax < tmax) tmax = tzMax;
          if (tmax >= 0.02 && tmin <= tmax && tmin <= maxT) {
            return false;
          }
        }
      }
      // On undulating terrain (island), also check that the ray clears the ground.
      const groundFn = this.world?.groundHeight;
      if (typeof groundFn === 'function' && dist > 3) {
        const gSteps = Math.min(6, Math.max(2, Math.floor(dist / 6)));
        for (let i = 1; i < gSteps; i++) {
          const frac = i / gSteps;
          const gx = ox + dx * frac;
          const gy = oy + dy * frac;
          const gz = oz + dz * frac;
          if (gy < groundFn(gx, gz) + 0.05) return false;
        }
      }
      return true;
    }

    if (!this._losMeshes.length) return true;
    _TMP.v5.set(dirX, dirY, dirZ);
    this._losRay.set(_TMP.v4, _TMP.v5);
    this._losRay.near = 0.02;
    this._losRay.far = maxT;
    this._losHits.length = 0;
    try {
      this._losRay.intersectObjects(this._losMeshes, false, this._losHits);
    } catch (_) {
      return true;
    }
    return this._losHits.length === 0;
  }

  /* ---------------- collision ---------------- */

  _nearbyBoxes(x, z) {
    const out = this._nearby;
    out.length = 0;
    const hash = this._boxHash;
    if (!hash) return out;
    const cell = this._boxHashCell;
    const cx = Math.floor(x / cell);
    const cz = Math.floor(z / cell);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const arr = hash.get((cx + dx) + ',' + (cz + dz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const box = arr[i];
          if (out.indexOf(box) === -1) out.push(box);
        }
      }
    }
    return out;
  }

  /** Walkable ground height at (x, z): the island sand profile, or 0 on flat maps. */
  groundHeightAt(x, z) {
    return this._groundHeight ? this._groundHeight(x, z) : 0;
  }

  resolveWorldCollision(robot) {
    const pos = robot.pos;
    const r = robot.radius;
    const boxes = this._nearbyBoxes(pos.x, pos.z);
    const heightGate = robot.height * 0.55;
    for (let iter = 0; iter < 2; iter++) {
      let pushed = false;
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        const minY = typeof box.minY === 'number' ? box.minY : 0;
        const maxY = typeof box.maxY === 'number' ? box.maxY : 4;
        if (maxY <= 0.12) continue; // floor-level decoration
        if (minY >= heightGate) continue; // overhead only
        const closestX = clamp(pos.x, box.minX, box.maxX);
        const closestZ = clamp(pos.z, box.minZ, box.maxZ);
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const d2 = dx * dx + dz * dz;
        if (d2 < r * r) {
          if (d2 > 1e-8) {
            const d = Math.sqrt(d2);
            const push = r - d;
            pos.x += (dx / d) * push;
            pos.z += (dz / d) * push;
          } else {
            const dl = pos.x - box.minX;
            const dr = box.maxX - pos.x;
            const db = pos.z - box.minZ;
            const df = box.maxZ - pos.z;
            const m = Math.min(dl, dr, db, df);
            if (m === dl) pos.x = box.minX - r;
            else if (m === dr) pos.x = box.maxX + r;
            else if (m === db) pos.z = box.minZ - r;
            else pos.z = box.maxZ + r;
          }
          pushed = true;
        }
      }
      if (!pushed) break;
    }
    const b = this._bounds;
    pos.x = clamp(pos.x, b.minX + r + 0.15, b.maxX - r - 0.15);
    pos.z = clamp(pos.z, b.minZ + r + 0.15, b.maxZ - r - 0.15);
  }

  /* ---------------- tokens / player damage ---------------- */

  tryAcquireToken(robot) {
    if (robot.def.boss) {
      robot.hasToken = true;
      return true;
    }
    if (this._tokensUsed >= this._tokenLimit) return false;
    this._tokensUsed++;
    robot.hasToken = true;
    return true;
  }

  releaseToken(robot) {
    if (!robot.hasToken) return;
    robot.hasToken = false;
    if (!robot.def.boss) this._tokensUsed = Math.max(0, this._tokensUsed - 1);
  }

  _applyPlayerDamage(robot, amount, fromPos) {
    const p = this._player;
    if (!p.alive) return;
    // Difficulty scales the damage robots deal to the player (never speed/accuracy).
    const dmgMul = this._difficulty && typeof this._difficulty.dmgMul === 'number' ? this._difficulty.dmgMul : 1;
    const amt = Math.max(1, Math.round(amount * dmgMul));
    emit('combat:player-hit', {
      amount: amt,
      source: 'robot',
      enemy: robot.type,
      from: { x: fromPos.x, y: fromPos.y, z: fromPos.z },
    });
    this.stats.playerDamageDealt += amt;
    this.stats.shotsHit++;
  }

  /* ---------------- spawning / director ---------------- */

  _startCountdown(nextWave, seconds) {
    this._phase = 'countdown';
    this._phaseTimer = Math.max(0.05, seconds);
    this._nextCountdownSecond = Math.ceil(this._phaseTimer);
    this.state.betweenWaves = true;
    this.state.alive = this._aliveCount();
    this.state.remaining = 0;
    emit('wave:countdown', { seconds: this._nextCountdownSecond, nextWave });
  }

  _beginWave(wave) {
    const totalWaves = this._waveCount();
    const n = clamp(Math.round(wave || 1), 1, totalWaves);
    // Config-driven composition + boss synthesis rule (WAVE_RULES in config/waves.js).
    const resolved = resolveWave(this._stageId, n);
    this._waveMods = waveMods(n);
    // Difficulty scales enemy hp at spawn (boss included); speed/accuracy untouched.
    this._waveMods.hp *= this._difficulty && typeof this._difficulty.hpMul === 'number' ? this._difficulty.hpMul : 1;
    this._tokenLimit = this._waveMods.tokens;
    this._tokensUsed = 0;
    this._spawnUse.clear();

    const order = buildSpawnOrder(resolved);
    this._spawnQueue.length = 0;
    let at = 0.05;
    for (let i = 0; i < order.normal.length; i++) {
      const key = order.normal[i];
      if (i > 0) at += key === 'warlord' ? 1.0 : key === 'heavy' ? 0.55 : rand(0.22, 0.48);
      this._spawnQueue.push({ type: key, at: this.time + at });
    }
    // Boss steps in LAST, a beat after the escorts have materialised.
    const bossDelay = WAVE_RULES.bossSpawnDelay >= 0 ? WAVE_RULES.bossSpawnDelay : 1.4;
    for (let i = 0; i < order.boss.length; i++) {
      at += (i === 0 ? bossDelay : 1.2);
      this._spawnQueue.push({ type: order.boss[i], at: this.time + at });
    }

    this.state.wave = n;
    this.state.betweenWaves = false;
    this.state.remaining = order.total;
    this._phase = 'spawning';
    emit('wave:start', { wave: n, totalWaves, count: order.total, label: resolved.label });
    this._audio('waveStart', n);
    if (resolved.boss) {
      // Boss entrance cue; the full SEIGE WARDEN notice fires when it materialises.
      emit('fx:shake', { intensity: 0.55, duration: 0.7 });
    } else if (resolved.comp && resolved.comp.warlord) {
      emit('fx:shake', { intensity: 0.45, duration: 0.55 });
      emit('weapon:notice', { text: 'WARLORD DEPLOYED // 监军已部署', type: 'warn' });
    }
  }

  _updateDirector(dt) {
    if (this._phase === 'countdown') {
      this._phaseTimer -= dt;
      const sec = Math.max(0, Math.ceil(this._phaseTimer));
      if (sec !== this._nextCountdownSecond) {
        this._nextCountdownSecond = sec;
        emit('wave:countdown', { seconds: sec, nextWave: this.state.wave + 1 });
      }
      if (this._phaseTimer <= 0) this._beginWave(this.state.wave + 1);
    } else if (this._phase === 'spawning' || this._phase === 'active') {
      this._processSpawnQueue();
      if (this._phase === 'spawning' && this._spawnQueue.length === 0) this._phase = 'active';
      if (this._phase === 'active' && this._aliveCount() === 0) this._clearWave();
    } else if (this._phase === 'victory-delay') {
      this._phaseTimer -= dt;
      if (this._phaseTimer <= 0) {
        this._phase = 'done';
        this.state.alive = 0;
        this.state.remaining = 0;
        emit('combat:all-waves-cleared', { wave: this._waveCount() });
      }
    }
  }

  _processSpawnQueue() {
    const queue = this._spawnQueue;
    let guard = 0;
    while (queue.length && queue[0].at <= this.time && guard++ < 8) {
      const item = queue.shift();
      this._spawnRobot(item.type);
    }
  }

  _spawnRobot(type) {
    const def = ROBOT_TYPES[type];
    if (!def) return;
    const point = isBossDef(def) ? this._selectBossSpawnPoint(def) : this._selectSpawnPoint(def);
    if (!point) {
      this._spawnQueue.unshift({ type, at: this.time + 0.5 });
      if (this._spawnQueue.length > 32) this._spawnQueue.length = 0;
      return;
    }
    this._spawnRobotAt(def, point);
  }

  /** Instantiate one robot of `def` at an already chosen spawn point. */
  _spawnRobotAt(def, point) {
    this._bringWorldOnline();
    const type = def.key;
    const rig = this._acquireRig(type);
    const robot = new Robot(this, type, rig);
    robot.spawn(point.x, point.z, this.state.wave || 1, this._waveMods);
    this.robots.push(robot);
    this.stats.robotsSpawned++;
    return robot;
  }

  /** Make navigation / LOS data available even when the director has not started. */
  _bringWorldOnline() {
    if (!this._navBuilt) this._ensureWorld();
  }

  _selectSpawnPoint(def) {
    const points = this._spawnPoints;
    const p = this._player;
    const nav = this._navLight || this.navFor(def.radius);
    if (!points.length) {
      if (!nav) return null;
      for (let i = 0; i < 24; i++) {
        const cx = randInt(0, nav.gw - 1);
        const cz = randInt(0, nav.gh - 1);
        if (!nav.isFree(cx, cz)) continue;
        const x = nav.centerX(cx);
        const z = nav.centerZ(cz);
        if (p.alive && dist2D(x, z, p.x, p.z) < 11) continue;
        return { x, z, idx: -1 };
      }
      return null;
    }
    let best = null;
    let bestScore = -Infinity;
    const attempts = Math.min(points.length, 12);
    for (let attempt = 0; attempt < attempts; attempt++) {
      const idx = randInt(0, points.length - 1);
      const sp = points[idx];
      if (nav && !nav.freeAt(sp.x, sp.z)) continue;
      const dp = dist2D(sp.x, sp.z, p.x, p.z);
      if (p.alive && dp < 11) continue;
      let minRobot = 60;
      for (let r = 0; r < this.robots.length; r++) {
        const other = this.robots[r];
        if (!other.alive) continue;
        const d = dist2D(sp.x, sp.z, other.pos.x, other.pos.z);
        if (d < minRobot) minRobot = d;
      }
      const used = this._spawnUse.get(idx) || 0;
      // Prefer spawns that are a comfortable approach distance away: fast chassis
      // come from farther out, slow heavies appear closer so every wave makes
      // contact within a few seconds of the spawn materialisation.
      const desired = clamp(13 + (def.speed || 3) * 1.8, 16, 26);
      const score = -Math.abs(dp - desired) * 1.5 + Math.min(minRobot, 10) * 3.2 - used * 8 + rand(0, 5);
      if (score > bestScore) {
        bestScore = score;
        best = { x: sp.x, z: sp.z, idx };
      }
    }
    if (!best) {
      for (let i = 0; i < points.length; i++) {
        const sp = points[i];
        if (nav && !nav.freeAt(sp.x, sp.z)) continue;
        best = { x: sp.x, z: sp.z, idx: i };
        break;
      }
    }
    if (best && best.idx >= 0) {
      this._spawnUse.set(best.idx, (this._spawnUse.get(best.idx) || 0) + 1);
    }
    return best;
  }

  /**
   * Dedicated spawn search for the oversized boss chassis (radius 1.35): the
   * normal selection only guarantees the chassis centre cell is free, which lets
   * a 5 m siege walker materialise half inside cover. This samples a clearance
   * ring around every spawn candidate, prefers open ground ~20 m from the
   * player, and falls back to the normal selection when nothing qualifies.
   */
  _selectBossSpawnPoint(def) {
    const points = this._spawnPoints;
    const p = this._player;
    const nav = this._navLight || this.navFor(def.radius);
    if (!points.length) return this._selectSpawnPoint(def);
    const clearance = (def.radius || 1.35) + 0.1;
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < points.length; i++) {
      const sp = points[i];
      if (nav && !nav.freeAt(sp.x, sp.z)) continue;
      const dp = dist2D(sp.x, sp.z, p.x, p.z);
      if (p.alive && dp < 10) continue; // never drop the boss on top of the player
      let open = !this._pointBlocked(sp.x, sp.z, clearance);
      if (open && nav) {
        for (let a = 0; a < 8; a++) {
          const ang = (a / 8) * TAU;
          const x = sp.x + Math.cos(ang) * clearance;
          const z = sp.z + Math.sin(ang) * clearance;
          if (!nav.freeAt(x, z) || this._pointBlocked(x, z, 0.35)) {
            open = false;
            break;
          }
        }
      }
      if (!open) continue;
      const used = this._spawnUse.get(i) || 0;
      // Open-ground bias: a wide ring plus a comfortable 17-26 m approach.
      const score = -Math.abs(dp - 21) * 1.2 - used * 10 + rand(0, 4);
      if (score > bestScore) {
        bestScore = score;
        best = { x: sp.x, z: sp.z, idx: i };
      }
    }
    if (!best) {
      // Relax: any spawn at least 10 m from the player (still not inside a wall).
      for (let i = 0; i < points.length; i++) {
        const sp = points[i];
        if (nav && !nav.freeAt(sp.x, sp.z)) continue;
        if (p.alive && dist2D(sp.x, sp.z, p.x, p.z) < 10) continue;
        best = { x: sp.x, z: sp.z, idx: i };
        break;
      }
    }
    if (!best) return this._selectSpawnPoint(def);
    if (best.idx >= 0) this._spawnUse.set(best.idx, (this._spawnUse.get(best.idx) || 0) + 1);
    return best;
  }

  /** True when a circle of `margin` around (x,z) overlaps a tall collision box. */
  _pointBlocked(x, z, margin) {
    const boxes = this._nearbyBoxes(x, z);
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      const minY = typeof box.minY === 'number' ? box.minY : 0;
      const maxY = typeof box.maxY === 'number' ? box.maxY : 4;
      if (maxY <= 0.18) continue; // floor decoration
      if (minY >= 1.9) continue; // overhead only
      const closestX = clamp(x, box.minX, box.maxX);
      const closestZ = clamp(z, box.minZ, box.maxZ);
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz < margin * margin) return true;
    }
    return false;
  }

  _aliveCount() {
    let n = 0;
    for (let i = 0; i < this.robots.length; i++) if (this.robots[i].alive) n++;
    return n;
  }

  _clearWave() {
    const n = this.state.wave;
    const totalWaves = this._waveCount();
    this._phase = 'clearing';
    this.state.betweenWaves = true;
    const bonus = 150 * n + (n === totalWaves ? 1000 : 0);
    this._score += bonus;
    emit('wave:clear', { wave: n, totalWaves, nextIn: n < totalWaves ? BETWEEN_TIME : 0, bonus });
    emit('score:change', { score: this._score, combo: this._combo, multiplier: 1 });
    this._audio('waveClear');
    if (n >= totalWaves) {
      this._phase = 'victory-delay';
      this._phaseTimer = 2.2;
      this._tokensUsed = 0;
      this.state.alive = 0;
      this.state.remaining = 0;
      return;
    }
    this._startCountdown(n + 1, BETWEEN_TIME);
  }

  /* ---------------- kill / death ---------------- */

  _killRobot(robot, headshot, damage, point, direction, weapon = null) {
    if (!robot || robot.state === 'dying' || robot.state === 'dead') return;
    robot.startDeath();
    this._kills++;
    if (headshot) this._headshotKills++;
    this._combo++;
    this._comboTimer = 4.2;
    if (this._combo > this._bestCombo) this._bestCombo = this._combo;
    const mult = 1 + Math.min(this._combo, 20) * 0.05;
    const points = Math.round(robot.def.score * mult * (headshot ? 1.5 : 1));
    this._score += points;
    const pos = robot.pos;
    const centerY = pos.y + robot.height * 0.55;
    emit('enemy:killed', {
      name: robot.def.displayName,
      headshot: !!headshot,
      weapon: weapon || null,
      points,
      combo: this._combo,
      wave: this.state.wave,
      position: { x: pos.x, y: centerY, z: pos.z },
    });
    emit('enemy:hitmarker', { headshot: !!headshot, kill: true, damage: Math.round(damage || robot.maxHp) });
    emit('score:change', { score: this._score, combo: this._combo, multiplier: +mult.toFixed(2) });
    this.stats.deaths++;
    this._audio('kill');
    const def = robot.def;
    const boss = isBossDef(def);
    const scale = boss ? 4.6 : def.key === 'warlord' ? 3.0 : def.key === 'heavy' ? 1.7 : 1.05;
    this._fx('explosion', new THREE.Vector3(pos.x, centerY, pos.z), { scale, color: def.palette.tracer });
    this._fx('dustBurst', new THREE.Vector3(pos.x, 0.25, pos.z), { count: boss ? 26 : 12, scale: boss ? 2.2 : 1.1 });
    this._audio('explosion', scale);
    this._flashLight(pos.x, robot.height * 0.5, pos.z, def.palette.tracer,
      boss ? 85 : def.key === 'warlord' ? 55 : 26, boss ? 0.65 : 0.35);
    if (boss || def.key === 'heavy' || def.key === 'warlord') {
      emit('fx:shake', {
        intensity: boss ? 0.95 : def.key === 'warlord' ? 0.6 : 0.22,
        duration: boss ? 0.9 : def.key === 'warlord' ? 0.55 : 0.25,
      });
    }
    if (boss) {
      const displayName = def.displayName || def.name;
      emit('fx:hitflash', { strength: 0.6, color: 0xffc27a });
      // Final health tick at 0 so the HUD bar empties exactly on death.
      emit('boss:health', { hp: 0, maxHp: robot.maxHp, fraction: 0 });
      emit('boss:defeated', { name: def.name, displayName, wave: this.state.wave });
      emit('weapon:notice', { text: bossNotice(def, 'kill'), type: 'info' });
    }
    this._dropPickupsFor(robot);
  }

  _deathBurst(robot, scale) {
    const spread = Math.max(0.55, robot.radius * 1.15);
    const pos = new THREE.Vector3(
      robot.pos.x + rand(-spread, spread),
      Math.max(0.3, robot.pos.y + rand(0.4, robot.height * 0.75)),
      robot.pos.z + rand(-spread, spread),
    );
    this._fx('explosion', pos, { scale, color: robot.def.palette.tracer, scorch: false });
    this._fx('sparks', pos, this._upVec, { count: 8, color: robot.def.palette.visor, speed: 6 });
    this._audio('explosion', Math.max(0.25, scale * 0.6));
    this._flashLight(pos.x, pos.y, pos.z, robot.def.palette.tracer, 16, 0.2);
  }

  /* ---------------- boss events ---------------- */

  /** Rate-limited (≤10 Hz) boss health tick; call on every damage application. */
  _onBossDamaged(robot) {
    const now = this.time;
    if (now - this._bossHealthAt < 0.1) return;
    this._bossHealthAt = now;
    const maxHp = robot.maxHp || 1;
    emit('boss:health', {
      hp: Math.max(0, Math.round(robot.hp)),
      maxHp,
      fraction: clamp(robot.hp / maxHp, 0, 1),
    });
  }

  /** The live SIEGE WARDEN (or null) — dev hook + boss HUD helper. */
  _findBoss() {
    for (let i = 0; i < this.robots.length; i++) {
      const robot = this.robots[i];
      if (robot && robot.alive && isBossDef(robot.def)) return robot;
    }
    return null;
  }

  _onRobotSpawn(robot) {
    const def = robot.def;
    const boss = isBossDef(def);
    const pos = new THREE.Vector3(robot.pos.x, 0.05, robot.pos.z);
    this._fx('teleport', pos, {
      color: def.palette.visor,
      scale: boss ? 3.6 : def.key === 'warlord' ? 2.4 : def.key === 'heavy' ? 1.6 : 1.1,
    });
    this._audio('teleport');
    this._flashLight(robot.pos.x, boss ? 2.2 : 1.4, robot.pos.z, def.palette.visor,
      boss ? 70 : def.key === 'warlord' ? 48 : 26, boss ? 1.05 : 0.45);
    if (boss) {
      // Boss HUD contract: announce the full pool once, at materialisation.
      const maxHp = robot.maxHp || def.hp;
      this._bossSpawnWave = this.state.wave || this._bossSpawnWave;
      this._bossHealthAt = this.time;
      emit('boss:spawn', {
        name: def.name,
        displayName: def.displayName || def.name,
        wave: this._bossSpawnWave,
        hp: maxHp,
        maxHp,
      });
      emit('boss:health', { hp: maxHp, maxHp, fraction: 1 });
      emit('weapon:notice', { text: bossNotice(def, 'spawn'), type: 'warn' });
      emit('fx:shake', { intensity: 0.75, duration: 0.8 });
    }
  }

  _onSpawnComplete(robot) {
    const boss = isBossDef(robot.def);
    this._fx('dustBurst', new THREE.Vector3(robot.pos.x, 0.2, robot.pos.z), {
      count: boss ? 26 : 10,
      scale: Math.max(0.9, robot.radius * (boss ? 2.6 : 1.8)),
    });
    this._audio('robotStep', dist2D(robot.pos.x, robot.pos.z, this._player.x, this._player.z));
    if (boss) emit('fx:shake', { intensity: 0.7, duration: 0.6 });
  }

  _onTelegraph(robot) {
    // Hook kept for audio polish; visor pulse + laser already telegraph the shot.
    this._lastTelegraph = robot ? robot.type : null;
  }

  _onDeathAnimDone(robot) {
    this._retireRobot(robot);
  }

  _retireRobot(robot) {
    if (!robot || !robot.active) return;
    robot._unregisterHitboxes();
    robot.alive = false;
    robot.active = false;
    for (let i = 0; i < robot.hitboxes.length; i++) robot.hitboxes[i].userData.robot = null;
    if (robot.laser) robot.laser.visible = false;
    if (robot.root) {
      robot.root.visible = false;
      robot.root.userData.robot = null;
      robot.root.position.set(0, -60, 0);
    }
    const pool = this._rigPools.get(robot.type);
    if (pool) pool.push(robot.rig);
    else this._rigPools.set(robot.type, [robot.rig]);
    const idx = this.robots.indexOf(robot);
    if (idx >= 0) this.robots.splice(idx, 1);
  }

  /* ---------------- rig pool ---------------- */

  _acquireRig(type) {
    let pool = this._rigPools.get(type);
    if (!pool) {
      pool = [];
      this._rigPools.set(type, pool);
    }
    if (pool.length) {
      const rig = pool.pop();
      rig.root.position.set(0, -60, 0);
      rig.root.visible = false;
      if (rig.laser) rig.laser.visible = false;
      return rig;
    }
    return this._buildRig(type);
  }

  /** Build one rig per chassis during construction (boot-time shader prewarm). */
  _prewarmTypes() {
    for (let i = 0; i < TYPE_KEYS.length; i++) {
      const key = TYPE_KEYS[i];
      let pool = this._rigPools.get(key);
      if (!pool) {
        pool = [];
        this._rigPools.set(key, pool);
      }
      if (!pool.length) pool.push(this._buildRig(key));
    }
  }

  _buildRig(type) {
    const def = ROBOT_TYPES[type];
    const rigMats = createRigMaterialSet(this._baseMats);
    const rig = buildRobotRig(def, rigMats, this._geo, this._hitGeo, this._hitMat);
    if (!this._castsShadow()) {
      rig.root.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    }
    rig.root.visible = false;
    rig.root.position.set(0, -60, 0);
    if (this.scene) {
      this.scene.add(rig.root);
    }
    const laserMat = this._getLaserMaterial(type);
    const laser = new THREE.Mesh(this._geo.cyl6Open, laserMat);
    laser.visible = false;
    laser.renderOrder = 4;
    laser.frustumCulled = false;
    laser.scale.set(0.016, 1, 0.016);
    rig.laser = laser;
    if (this.scene) this.scene.add(laser);
    return rig;
  }

  _getLaserMaterial(type) {
    let mat = this._laserMaterials.get(type);
    if (!mat) {
      const def = ROBOT_TYPES[type];
      mat = new THREE.MeshBasicMaterial({
        color: def.palette.visor,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      this._laserMaterials.set(type, mat);
    }
    return mat;
  }

  _disposeRig(rig) {
    if (!rig) return;
    if (rig.mergedGeos) {
      for (let i = 0; i < rig.mergedGeos.length; i++) rig.mergedGeos[i].dispose();
    }
    const clones = rig.mats && rig.mats.cloned ? rig.mats.cloned : [];
    for (let i = 0; i < clones.length; i++) clones[i].dispose();
    if (this.scene) {
      if (rig.root) this.scene.remove(rig.root);
      if (rig.laser) this.scene.remove(rig.laser);
    }
  }

  /* ---------------- damage plumbing ---------------- */

  _resolveRobot(object) {
    let o = object;
    for (let i = 0; o && i < 20; i++) {
      const ud = o.userData;
      if (ud) {
        if (ud.robot) return ud.robot;
        if (ud.robotRef && ud.robotRef !== o && ud.robotRef.userData) {
          const ref = ud.robotRef.userData.robot;
          if (ref) return ref;
        }
      }
      o = o.parent;
    }
    return null;
  }

  /* ---------------- pickups ---------------- */

  /**
   * Drop-item models live in src/models/loot/ (one file per kind) so the dev
   * model viewer previews exactly what the game drops. The manager owns this
   * fresh geometry/material set and disposes it with the system.
   */
  _initPickups() {
    this._pickupGeos = createLootGeometries();
    this._pickupMats = createLootMaterials();
  }

  _createPickupItem() {
    const lib = { geos: this._pickupGeos, mats: this._pickupMats };
    const group = new THREE.Group();
    const meshesByKind = {};
    for (let i = 0; i < LOOT_KINDS.length; i++) {
      const kind = LOOT_KINDS[i];
      meshesByKind[kind] = LOOT_KIND_MODULES[kind].buildItem(group, lib);
    }
    group.visible = false;
    group.position.set(0, -60, 0);
    if (this.scene) this.scene.add(group);
    return {
      group,
      meshesByKind,
      active: false,
      kind: 'ammo',
      baseY: 0.42,
      bob: 0,
      spin: 0,
      life: 0,
    };
  }

  _spawnPickup(kind, x, z) {
    if (!this._pickupGeos) this._initPickups();
    let item = null;
    for (let i = 0; i < this._pickupPool.length; i++) {
      if (!this._pickupPool[i].active) {
        item = this._pickupPool[i];
        break;
      }
    }
    if (!item) {
      item = this._createPickupItem();
      this._pickupPool.push(item);
    }
    item.kind = kind;
    item.active = true;
    item.life = kind === 'relic' ? 45
      : kind === 'guard' || kind === 'vital' ? 38
        : kind === 'mag' || kind === 'power' || kind === 'reload' ? 34 : 28;
    item.bob = rand(0, TAU);
    item.spin = rand(0, TAU);
    item.baseY = kind === 'relic' ? 0.95
      : kind === 'guard' ? 0.62
        : kind === 'vital' ? 0.6
          : kind === 'mag' || kind === 'power' || kind === 'reload' ? 0.55 : 0.42;
    item.group.position.set(x, item.baseY, z);
    item.group.rotation.y = item.spin;
    item.group.visible = true;
    const meshesByKind = item.meshesByKind;
    for (const name in meshesByKind) {
      const meshes = meshesByKind[name];
      const show = name === kind;
      for (let i = 0; i < meshes.length; i++) meshes[i].visible = show;
    }
  }

  _despawnPickup(item) {
    item.active = false;
    item.life = 0;
    item.group.visible = false;
    item.group.position.set(0, -60, 0);
  }

  _dropPickupsFor(robot) {
    const pos = robot.pos;
    const key = robot.def.key;
    const jx = rand(-0.7, 0.7);
    const jz = rand(-0.7, 0.7);
    // Bonus loot rolls independently of the normal drop table (see CONFIG.loot).
    // Rare relic: 1% — restores health and armor together and raises the armor cap.
    if (Math.random() < (LOOT.relicChance ?? 0.01)) {
      this._spawnPickup('relic', pos.x + jx * 0.4, pos.z + jz * 0.4);
      emit('weapon:notice', { text: '稀有装备已空投 // RELIC DETECTED', type: 'warn' });
    }
    // Shield module: 10% — each pickup cuts incoming damage by 5%.
    if (Math.random() < (LOOT.guardChance ?? 0.1)) {
      this._spawnPickup('guard', pos.x + rand(-1.1, 1.1), pos.z + rand(-1.1, 1.1));
    }
    // Vital core: 5% — each pickup raises max health by 10%.
    if (Math.random() < (LOOT.vitalChance ?? 0.05)) {
      this._spawnPickup('vital', pos.x + rand(-1.1, 1.1), pos.z + rand(-1.1, 1.1));
    }
    if (key === 'warlord' || isBossDef(robot.def)) {
      // The wave boss always leaves a full care package (warlord retained for
      // any non-boss wave list that still fields one).
      this._spawnPickup('health', pos.x - 1.0, pos.z + 0.4);
      this._spawnPickup('ammo', pos.x + 1.0, pos.z + 0.4);
      this._spawnPickup('mag', pos.x - 0.2, pos.z - 1.4);
      this._spawnPickup('power', pos.x + 1.6, pos.z - 0.6);
      this._spawnPickup('reload', pos.x - 1.6, pos.z - 0.6);
      if (isBossDef(robot.def)) this._rollBossWeaponDrop(pos);
      return;
    }
    const roll = Math.random();
    if (key === 'heavy') {
      if (roll < 0.44) this._spawnPickup('ammo', pos.x + jx, pos.z + jz);
      else if (roll < 0.66) this._spawnPickup('health', pos.x + jx, pos.z + jz);
      else if (roll < 0.8) this._spawnPickup('mag', pos.x + jx, pos.z + jz);
      else if (roll < 0.9) this._spawnPickup('power', pos.x + jx, pos.z + jz);
      else if (roll < 0.97) this._spawnPickup('reload', pos.x + jx, pos.z + jz);
    } else if (key === 'rifleman') {
      if (roll < 0.3) this._spawnPickup('ammo', pos.x + jx, pos.z + jz);
      else if (roll < 0.42) this._spawnPickup('health', pos.x + jx, pos.z + jz);
      else if (roll < 0.52) this._spawnPickup('mag', pos.x + jx, pos.z + jz);
      else if (roll < 0.6) this._spawnPickup('power', pos.x + jx, pos.z + jz);
      else if (roll < 0.67) this._spawnPickup('reload', pos.x + jx, pos.z + jz);
    } else {
      if (roll < 0.2) this._spawnPickup('ammo', pos.x + jx, pos.z + jz);
      else if (roll < 0.28) this._spawnPickup('health', pos.x + jx, pos.z + jz);
      else if (roll < 0.36) this._spawnPickup('mag', pos.x + jx, pos.z + jz);
      else if (roll < 0.42) this._spawnPickup('power', pos.x + jx, pos.z + jz);
      else if (roll < 0.47) this._spawnPickup('reload', pos.x + jx, pos.z + jz);
    }
  }

  _collectPickup(item) {
    const kind = item.kind;
    const pos = item.group.position;
    const sparkColor = kind === 'ammo' ? 0xffb347
      : kind === 'health' ? 0x4fc3ff
        : kind === 'mag' ? 0x7cc8ff
          : kind === 'reload' ? 0xc084ff
            : kind === 'relic' ? 0xffe27a
              : kind === 'guard' ? 0x66e2ff
                : kind === 'vital' ? 0xa6ff5e
                  : 0xff5a3c;
    const special = kind === 'relic' || kind === 'guard' || kind === 'vital';
    this._fx('sparks', pos, this._upVec, {
      count: kind === 'relic' ? 28 : special ? 18 : kind === 'mag' || kind === 'power' ? 16 : 10,
      color: sparkColor,
      speed: kind === 'relic' ? 8 : special ? 6.5 : kind === 'mag' || kind === 'power' ? 6 : 4.5,
    });
    if (kind === 'relic') {
      this._fx('dustBurst', pos, { count: 16, scale: 1.6, color: 0xffe27a });
      this._flashLight(pos.x, pos.y + 0.6, pos.z, 0xffd062, 26, 0.6);
      emit('fx:shake', { intensity: 0.25, duration: 0.3 });
    } else if (kind === 'guard') {
      this._fx('dustBurst', pos, { count: 10, scale: 1.1, color: 0x66e2ff });
      this._flashLight(pos.x, pos.y + 0.4, pos.z, 0x66e2ff, 16, 0.4);
      emit('fx:shake', { intensity: 0.12, duration: 0.2 });
    } else if (kind === 'vital') {
      this._fx('dustBurst', pos, { count: 10, scale: 1.1, color: 0xa6ff5e });
      this._flashLight(pos.x, pos.y + 0.4, pos.z, 0xa6ff5e, 16, 0.4);
      emit('fx:shake', { intensity: 0.12, duration: 0.2 });
    }
    this._audio('pickup', kind);

    if (kind === 'health') {
      emit('player:heal', { amount: 20 });
      emit('weapon:notice', { text: '+20 装甲修复 // FIELD REPAIR', type: 'info' });
      emit('pickup:collected', { kind, amount: 20 });
    } else if (kind === 'mag') {
      emit('weapon:notice', { text: '+5 弹匣容量 // EXTENDED MAG', type: 'info', kind: 'loot' });
      emit('pickup:collected', { kind, amount: 5 });
    } else if (kind === 'power') {
      emit('weapon:notice', { text: '+5% 子弹威力 // DAMAGE BOOST', type: 'info', kind: 'loot' });
      emit('pickup:collected', { kind, amount: 0.05 });
    } else if (kind === 'reload') {
      emit('weapon:notice', { text: '-12% 换弹时间 // FAST HANDS', type: 'info', kind: 'loot' });
      emit('pickup:collected', { kind, amount: 0.12 });
    } else if (kind === 'relic') {
      emit('weapon:notice', { text: '稀有装备：生命/护甲全满 +50 护甲上限 // RELIC ACQUIRED', type: 'warn', kind: 'relic' });
      emit('pickup:collected', { kind, amount: 50 });
    } else if (kind === 'guard') {
      const pct = Math.round((LOOT.guardReduction ?? 0.05) * 100);
      emit('weapon:notice', { text: `+${pct}% 伤害减免 // DAMAGE GUARD`, type: 'info', kind: 'guard' });
      emit('pickup:collected', { kind, amount: LOOT.guardReduction ?? 0.05 });
    } else if (kind === 'vital') {
      const pct = Math.round((LOOT.vitalHealthGain ?? 0.1) * 100);
      emit('weapon:notice', { text: `+${pct}% 生命上限 // VITAL CORE`, type: 'info', kind: 'vital' });
      emit('pickup:collected', { kind, amount: LOOT.vitalHealthGain ?? 0.1 });
    } else {
      emit('weapon:notice', { text: '+40 弹药储备 // AMMO CACHE', type: 'info' });
      emit('pickup:collected', { kind, amount: 40 });
    }
    this._despawnPickup(item);
  }

  _updatePickups(dt) {
    const p = this._player;
    for (let i = 0; i < this._pickupPool.length; i++) {
      const item = this._pickupPool[i];
      if (!item.active) continue;
      item.life -= dt;
      item.bob += dt * 2.4;
      item.spin += dt * 1.7;
      item.group.position.y = item.baseY + Math.sin(item.bob) * 0.07;
      item.group.rotation.y = item.spin;
      if (item.life <= 0) {
        this._despawnPickup(item);
        continue;
      }
      if (!p.alive) continue;
      const d = dist2D(item.group.position.x, item.group.position.z, p.x, p.z);
      if (d < 1.5) {
        this._collectPickup(item);
      } else if (d < 2.8) {
        const pull = (2.8 - d) * 1.9 * dt;
        const dx = p.x - item.group.position.x;
        const dz = p.z - item.group.position.z;
        const len = Math.hypot(dx, dz) || 1;
        item.group.position.x += (dx / len) * pull;
        item.group.position.z += (dz / len) * pull;
      }
    }
  }

  /* ---------------- weapon drops (boss loot) ---------------- */

  /**
   * Optional hook: pick which weapon type a boss drop should contain.
   * Defaults to a random type from WEAPON_ORDER that the player does not own yet
   * (falls back to any type when all four are owned, and skips weapon types whose
   * model module is not registered yet — weapon-models adds them in parallel).
   * main.js can override this method on the instance if it wants different logic.
   */
  _pickWeaponDropType() {
    let owned = EMPTY_ARRAY;
    if (this._ownedWeaponProvider) {
      try {
        const list = this._ownedWeaponProvider();
        if (Array.isArray(list)) owned = list;
      } catch (_) {
        owned = EMPTY_ARRAY;
      }
    }
    const ownedSet = new Set(owned);
    let candidates = WEAPON_ORDER.filter((id) => !ownedSet.has(id));
    if (!candidates.length) candidates = WEAPON_ORDER.slice();
    const available = candidates.filter((id) => this._isWeaponTypeRegistered(id));
    if (!available.length) return null;
    return available[Math.floor(Math.random() * available.length)];
  }

  _isWeaponTypeRegistered(typeId) {
    try {
      getWeaponType(typeId);
      return true;
    } catch (_) {
      return false;
    }
  }

  /** Boss death roll: CONFIG.loot.bossWeaponDropChance once, then N weapon drops. */
  _rollBossWeaponDrop(pos) {
    const count = clamp(Math.round(BOSS_DROP_COUNT || 0), 0, WEAPON_DROP_LIMIT);
    if (count <= 0) return 0;
    if (!(Math.random() < BOSS_DROP_CHANCE)) return 0; // the 95% case: no weapon
    let spawned = 0;
    for (let i = 0; i < count; i++) {
      const typeId = this._pickWeaponDropType();
      if (!typeId) break;
      const ang = rand(0, TAU);
      const dist = rand(1.4, 2.6);
      const x = pos.x + Math.sin(ang) * dist;
      const z = pos.z + Math.cos(ang) * dist;
      if (this._spawnWeaponDrop(typeId, x, z)) spawned++;
    }
    if (spawned) emit('weapon:notice', { text: '武器掉落 // WEAPON DROP DETECTED', type: 'warn' });
    return spawned;
  }

  /** Lazy shared FX resources for weapon drops (light column + core beam). */
  _initWeaponDropFx() {
    if (this._weaponDropColumnGeo) return;
    this._weaponDropColumnGeo = new THREE.CylinderGeometry(0.32, 0.46, 2.9, 12, 1, true);
    this._weaponDropCoreGeo = new THREE.CylinderGeometry(0.055, 0.055, 2.95, 6, 1, true);
    this._weaponDropColumnMat = new THREE.MeshBasicMaterial({
      color: 0xffd98a,
      transparent: true,
      opacity: 0.15,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this._weaponDropCoreMat = new THREE.MeshBasicMaterial({
      color: 0xfff3c4,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  }

  /**
   * Place one collectable weapon world model at (x,z): hovers + slowly spins
   * inside a light column. Disposes the model on collect / expiry / reset.
   * Returns the drop entry or null when the weapon type has no registered model.
   */
  _spawnWeaponDrop(typeId, x, z) {
    if (!typeId) return null;
    let pickup = null;
    let type = null;
    try {
      type = getWeaponType(typeId);
      this._initWeaponDropFx();
      // World drops read a little larger than the held viewmodel scale.
      const scale = Math.max(0.7, (type.heldScale || 0.62) * 1.5);
      pickup = createWeaponPickup(typeId, { scale });
    } catch (_) {
      return null; // weapon type not registered yet (parallel model work)
    }
    while (this._weaponDrops.length >= WEAPON_DROP_LIMIT) {
      this._disposeWeaponDrop(this._weaponDrops[0]);
    }
    const group = new THREE.Group();
    group.name = `weapon-drop:${typeId}`;
    group.position.set(typeof x === 'number' ? x : 0, 0, typeof z === 'number' ? z : 0);
    const column = new THREE.Mesh(this._weaponDropColumnGeo, this._weaponDropColumnMat);
    column.position.y = 1.55;
    column.renderOrder = 4;
    group.add(column);
    const core = new THREE.Mesh(this._weaponDropCoreGeo, this._weaponDropCoreMat);
    core.position.y = 1.55;
    core.renderOrder = 5;
    group.add(core);
    // Gun lies on its side, hovering just above the sand.
    pickup.root.position.y = 0.62;
    pickup.root.rotation.set(0, 0, -Math.PI * 0.42);
    group.add(pickup.root);
    if (this.scene) this.scene.add(group);
    const stats = getWeaponStats(typeId);
    const entry = {
      group,
      pickup,
      typeId,
      type,
      name: (stats && stats.name) || typeId,
      bob: rand(0, TAU),
      spin: rand(0, TAU),
      life: WEAPON_DROP_LIFETIME,
      active: true,
    };
    this._weaponDrops.push(entry);
    return entry;
  }

  _disposeWeaponDrop(entry) {
    if (!entry) return;
    entry.active = false;
    entry.life = 0;
    const idx = this._weaponDrops.indexOf(entry);
    if (idx >= 0) this._weaponDrops.splice(idx, 1);
    try {
      if (entry.pickup) entry.pickup.dispose(); // geometry/material/texture release
    } catch (_) {
      /* model dispose is best-effort */
    }
    if (this.scene && entry.group) this.scene.remove(entry.group);
  }

  _clearWeaponDrops() {
    while (this._weaponDrops.length) {
      this._disposeWeaponDrop(this._weaponDrops[this._weaponDrops.length - 1]);
    }
  }

  _collectWeaponDrop(drop) {
    if (!drop) return;
    const pos = drop.group.position;
    this._fx('sparks', pos, this._upVec, { count: 22, color: 0xffd98a, speed: 6.5 });
    this._fx('dustBurst', new THREE.Vector3(pos.x, 0.2, pos.z), { count: 12, scale: 1.2, color: 0xffd98a });
    this._flashLight(pos.x, 0.9, pos.z, 0xffd98a, 26, 0.5);
    this._audio('pickup', 'power');
    emit('weapon:notice', { text: `武器已拾取 // ${drop.name}`, type: 'info', kind: 'weapon' });
    // main.js equips it (may replace the active slot when all 4 are owned).
    emit('pickup:weapon', { type: drop.typeId, name: drop.name });
    this._disposeWeaponDrop(drop);
  }

  _updateWeaponDrops(dt) {
    const drops = this._weaponDrops;
    if (!drops.length) return;
    const p = this._player;
    for (let i = drops.length - 1; i >= 0; i--) {
      const drop = drops[i];
      if (!drop || !drop.active) continue;
      drop.life -= dt;
      drop.bob += dt * 2.2;
      drop.spin += dt * 0.9;
      const baseY = Math.sin(drop.bob) * 0.08;
      drop.group.position.y = baseY;
      drop.group.rotation.y = drop.spin;
      if (drop.pickup && drop.pickup.root) drop.pickup.root.position.y = 0.62 + Math.sin(drop.bob * 1.3) * 0.05;
      if (drop.life <= 0) {
        this._disposeWeaponDrop(drop);
        continue;
      }
      if (!p.alive) continue;
      const d = dist2D(drop.group.position.x, drop.group.position.z, p.x, p.z);
      if (d < WEAPON_DROP_PICKUP_RADIUS) this._collectWeaponDrop(drop);
    }
  }

  /* ---------------- lights ---------------- */

  _initLights() {
    const count = this.quality === 'medium' ? 1 : 2;
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight(0xff7a45, 0, 16, 2);
      light.position.set(0, -60, 0);
      if (this.scene) this.scene.add(light);
      this._lights.push({ light, peak: 0, t: 0, duration: 0 });
    }
  }

  _flashLight(x, y, z, color, peak, duration) {
    if (!this._lights.length) return;
    const slot = this._lights[this._lightIndex++ % this._lights.length];
    slot.light.position.set(x, y, z);
    slot.light.color.setHex(color);
    slot.light.intensity = peak;
    slot.peak = peak;
    slot.t = 0;
    slot.duration = Math.max(0.05, duration);
  }

  _updateLights(dt) {
    for (let i = 0; i < this._lights.length; i++) {
      const slot = this._lights[i];
      if (slot.duration <= 0) continue;
      slot.t += dt;
      const k = 1 - slot.t / slot.duration;
      if (k <= 0) {
        slot.duration = 0;
        slot.light.intensity = 0;
      } else {
        slot.light.intensity = slot.peak * k * k;
      }
    }
  }

  /* ---------------- radar / state ---------------- */

  _updateRadar(dt) {
    this._radarAccum += dt;
    if (this._radarAccum < 0.083) return;
    this._radarAccum = 0;
    this._emitRadar();
  }

  _emitRadar() {
    const enemies = this._radarEnemies;
    let n = 0;
    for (let i = 0; i < this.robots.length; i++) {
      const robot = this.robots[i];
      if (!robot.alive) continue;
      let item = enemies[n];
      if (!item) {
        item = { x: 0, z: 0, type: 'scout', alive: true };
        enemies.push(item);
      }
      item.x = robot.pos.x;
      item.z = robot.pos.z;
      item.type = robot.type;
      item.alive = true;
      n++;
    }
    if (enemies.length > n) enemies.length = n;
    this._radarPlayer.x = this._player.x;
    this._radarPlayer.z = this._player.z;
    this._radarPlayer.yaw = this._player.yaw;
    emit('radar:update', {
      player: this._radarPlayer,
      enemies,
      bounds: this._radarBounds,
    });
  }

  _syncState() {
    this.state.alive = this._aliveCount();
    this.state.remaining = this.state.alive + this._spawnQueue.length;
    this.state.totalWaves = this._waveCount();
    this.state.stageId = this._stageId;
    this.state.difficulty = this._difficulty.id;
  }

  /* ---------------- dev hooks ---------------- */

  _installDevHook() {
    try {
      window.__devEnemies = {
        manager: this,
        killAll: () => this.debugKillAll(),
        jumpToWave: (n) => this.debugJumpToWave(n),
        start: () => this.start(),
        reset: () => this.reset(),
        spawnPickup: (kind, x = 0, z = 0) => { this._spawnPickup(kind, x, z); return kind; },
        state: () => JSON.parse(JSON.stringify(this.state)),
        robots: () => this.robots.map((r) => ({
          type: r.type,
          state: r.state,
          hp: Math.round(r.hp),
          maxHp: r.maxHp,
          x: +r.pos.x.toFixed(2),
          z: +r.pos.z.toFixed(2),
          los: r.los,
          fire: r.fireState,
        })),
        /* ---- boss / difficulty / weapon-drop QA hooks ---- */
        spawnBoss: () => {
          const robot = this.spawnBoss();
          return robot ? { type: robot.type, hp: robot.hp, maxHp: robot.maxHp, x: +robot.pos.x.toFixed(2), z: +robot.pos.z.toFixed(2) } : null;
        },
        bossInfo: () => {
          const boss = this._findBoss();
          if (!boss) return { alive: false, hp: 0, maxHp: 0, wave: this.state.wave };
          return {
            alive: boss.alive,
            hp: Math.round(boss.hp),
            maxHp: boss.maxHp,
            fraction: +(boss.hp / Math.max(1, boss.maxHp)).toFixed(3),
            wave: this.state.wave,
            displayName: boss.def.displayName,
          };
        },
        setDifficulty: (id) => this.setDifficulty(id).id,
        getDifficulty: () => ({ ...this._difficulty }),
        setStage: (id) => this.setStage(id),
        getStage: () => this._stageId,
        damageArea: (center, radius, amount, opts = {}) => this.damageArea(center, radius, amount, opts),
        dropWeapon: (type, x, z) => this.dropWeapon(type, x, z),
        forceWeaponDrop: (type) => this.dropWeapon(type),
        weaponDrops: () => this._weaponDrops.map((drop) => ({
          type: drop.typeId,
          name: drop.name,
          x: +drop.group.position.x.toFixed(2),
          z: +drop.group.position.z.toFixed(2),
          life: +drop.life.toFixed(1),
        })),
        debugKillAll: () => this.debugKillAll(),
      };
    } catch (_) {
      /* dev hook is best-effort only */
    }
  }
}
