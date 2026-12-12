/**
 * src/ai/robot.js — robot runtime: spawn / navigate / shoot / die.
 * Moved verbatim out of src/enemies.js (pure code move; no behaviour changes).
 */
import * as Shared from './shared.js';

const {
  TAU,
  HEADSHOT_MULT,
  LIMB_MULT,
  _TMP,
  UP,
  dist2D,
  yawToPoint,
  easeOutCubic,
  easeInCubic,
  waveMods,
  isBossDef,
  THREE,
  emit,
  clamp,
  damp,
  dampAngle,
  angleDelta,
  rand,
  smoothstep,
  clampToGuard,
  ROBOT_TYPES,
} = Shared;

/* ================================================================== *
 *  3. Robot runtime — spawn / navigate / shoot / die
 * ================================================================== */

export class Robot {
  constructor(manager, typeKey, rig) {
    this.mgr = manager;
    this.type = typeKey;
    this.def = ROBOT_TYPES[typeKey];
    this.rig = rig;
    this.root = rig.root;
    this.parts = rig.parts;
    this.hitboxes = rig.hitboxes;
    this.muzzle = rig.muzzle;
    this.laser = rig.laser || null;
    this.radius = this.def.radius;
    this.height = this.def.height;
    /** Boss chassis reuse every AI/FX path; only scale/duration/event branches differ. */
    this._isBoss = isBossDef(this.def);
    /** Telegraph beam thickness (the boss projects a much fatter sight line). */
    this._laserWidth = this._isBoss ? 0.048 : this.def.key === 'warlord' ? 0.024 : 0.016;
    this.pos = this.root.position;
    this.vel = new THREE.Vector3();
    this._eyeWorld = new THREE.Vector3();
    this._muzzleWorld = new THREE.Vector3();
    this._shotDir = new THREE.Vector3();
    this._shotEnd = new THREE.Vector3();
    this._shotNormal = new THREE.Vector3();
    this._moveX = 0;
    this._moveZ = 0;
    this.hitboxesRegistered = false;
    this.active = false;
    this.alive = false;
    this.dead = false;
    this._applyDefaults();
  }

  _applyDefaults() {
    this.wave = 1;
    this.mods = waveMods(1);
    this.maxHp = this.def.hp;
    this.hp = this.def.hp;
    this.state = 'dead';
    this.stateTime = 0;
    this.age = 0;
    this.spawnT = 0;
    this.deathT = 0;
    this.deathDuration = 2;
    this.deathFall = 1;
    this.deathTwist = 0;
    this.deathSecondary = 0;
    this._deathFade = false;
    this.fireState = 'idle';
    this.fireTimer = 0;
    this.shotTimer = 0;
    this.shotsLeft = 0;
    this.telegraph = 0;
    this.cooldownT = 0;
    this.ammo = 0;
    this.reloadT = 0;
    this.hasToken = false;
    this.tokenWait = 0;
    this.los = false;
    this.losTimer = 0;
    this.lastSeen = 99;
    this.everSeen = false;
    this.lastKnownX = 0;
    this.lastKnownZ = 0;
    this.path = null;
    this.pathIndex = 0;
    this.pathDestX = NaN;
    this.pathDestZ = NaN;
    this.nextPathAt = 0;
    this.stuckTime = 0;
    this.lastX = 0;
    this.lastZ = 0;
    this.speed2D = 0;
    this.strafeDir = 1;
    this.strafeTimer = 1;
    this.flankDir = 1;
    this.flankTimer = 4;
    this.flankHold = 0;
    this.repositionMode = 'seek';
    this.reactT = 0;
    this.damageFlash = 0;
    this.flashApplied = false;
    this.stagger = 0;
    this.staggerLean = 0;
    this.recoil = 0;
    this.walkPhase = 0;
    this.stepAccum = 0;
    this.bodyYaw = 0;
    this.aimYaw = 0;
    this.aimTargetTwist = 0;
    this.aimTargetPitch = 0;
    this.headTargetYaw = 0;
    this.headTargetPitch = 0;
    this.torsoTwistActual = 0;
    this.torsoPitchActual = 0;
  }

  spawn(x, z, wave, mods) {
    this._applyDefaults();
    this.wave = wave;
    this.mods = mods;
    this.maxHp = Math.max(1, Math.round(this.def.hp * mods.hp));
    this.hp = this.maxHp;
    this.active = true;
    this.alive = true;
    this.dead = false;
    this.state = 'spawn';
    this.stateTime = 0;
    this.age = 0;
    this.spawnT = 0;
    this.cooldownT = rand(0.35, 1.15);
    this.ammo = this.def.fire.mag;
    this.losTimer = rand(0.02, 0.2);
    this.path = null;
    this.pathDestX = NaN;
    this.pathDestZ = NaN;
    this.nextPathAt = 0;
    this.lastX = x;
    this.lastZ = z;
    this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    this.strafeTimer = rand(0.8, 1.7);
    this.flankDir = Math.random() < 0.5 ? -1 : 1;
    this.flankTimer = rand(3.0, 6.0);
    this.walkPhase = rand(0, TAU);
    const p = this.mgr._player;
    this.bodyYaw = p.alive ? yawToPoint(x, z, p.x, p.z) : rand(0, TAU);
    this.aimYaw = this.bodyYaw;
    this._basePose();
    this.root.position.set(x, -0.45, z);
    this.root.rotation.set(0, this.bodyYaw, 0);
    this.root.scale.setScalar(0.22);
    this.root.visible = true;
    this.root.userData.robot = this;
    if (this.laser) this.laser.visible = false;
    const mats = this.rig.mats;
    mats.glow.color.setScalar(1.55);
    mats.body.emissive.setRGB(0, 0, 0);
    this.flashApplied = false;
    this.mgr._onRobotSpawn(this);
  }

  _basePose() {
    const M = this.def.model;
    const parts = this.parts;
    parts.pelvis.position.set(0, M.hipY, 0);
    parts.pelvis.rotation.set(0, 0, 0);
    parts.torso.position.set(0, M.torsoPivotY, 0);
    parts.torso.rotation.set(0, 0, 0);
    parts.head.position.y = M.neckY;
    parts.head.rotation.set(0, 0, 0);
    parts.armL.rotation.set(0.05, 0, 0.06);
    parts.armR.rotation.set(0, 0, 0);
    parts.gunGroup.position.set(this.rig.baseGunX, this.rig.baseGunY, this.rig.baseGunZ);
    parts.gunGroup.rotation.set(0, 0, 0);
    parts.legL.position.set(-M.hipX, M.hipY, 0);
    parts.legL.rotation.set(0, 0, 0);
    parts.legR.position.set(M.hipX, M.hipY, 0);
    parts.legR.rotation.set(0, 0, 0);
    this.root.rotation.set(0, this.bodyYaw, 0);
    this.root.scale.setScalar(1);
    this.root.position.y = 0;
    this.vel.set(0, 0, 0);
  }

  update(dt) {
    this.age += dt;
    this.stateTime += dt;
    if (this.state === 'spawn') {
      this._updateSpawn(dt);
      return;
    }
    if (this.state === 'dying') {
      this._updateDeath(dt);
      return;
    }
    if (!this.alive || this.state === 'dead') return;

    this.stagger = Math.max(0, this.stagger - dt);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 5.5);
    this.recoil = Math.max(0, this.recoil - dt * 7);

    this._updateLOS(dt);
    this._chooseState(dt);
    this._updateLocomotion(dt);
    this._updateAim(dt);
    this._updateWeapon(dt);
    this._updateAnimation(dt);
    this._updateLaser();

    this.root.updateMatrixWorld(true);
  }

  /* ---------------- perception ---------------- */

  getEyeWorld(out) {
    return out.set(this.pos.x, this.pos.y + this.def.eyeHeight, this.pos.z);
  }

  _updateLOS(dt) {
    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.los = this.mgr.checkLOS(this);
      const key = this.def.key;
      this.losTimer = (key === 'scout' ? 0.16 : key === 'heavy' || key === 'warlord' || this._isBoss ? 0.24 : 0.2) + Math.random() * 0.08;
      if (this.los) {
        const p = this.mgr._player;
        this.lastKnownX = p.x;
        this.lastKnownZ = p.z;
        this.everSeen = true;
      }
    }
    if (this.los) this.lastSeen = 0;
    else this.lastSeen += dt;
  }

  /* ---------------- behaviour ---------------- */

  _chooseState(dt) {
    const p = this.mgr._player;
    const D = this.def;
    if (!p.alive) {
      this.state = 'idle';
      if (this.fireState !== 'idle') this._endFire(true);
      return;
    }
    const dist = dist2D(this.pos.x, this.pos.z, p.x, p.z);

    if (this.state === 'idle') this.state = 'advance';

    if (this.los && dist <= D.ranges.max * 1.12) {
      if (dist < D.ranges.min) {
        this.state = 'reposition';
        this.repositionMode = 'back';
      } else {
        this.state = 'engage';
      }
    } else if (this.los) {
      this.state = 'advance';
    } else if (this.lastSeen < 2.2) {
      if (this.state !== 'reposition' || this.repositionMode !== 'flank') {
        this.state = 'reposition';
        this.repositionMode = 'seek';
      }
    } else if (this.state === 'reposition' && this.repositionMode === 'flank') {
      // keep the flank manoeuvre running even without LOS
    } else {
      this.state = 'advance';
    }

    // Occasional flank manoeuvre while trading fire.
    this.flankTimer -= dt;
    if (this.flankTimer <= 0) {
      this.flankTimer = rand(3.6, 6.5);
      if (this.state === 'engage' && Math.random() < 0.6 && this.stagger <= 0) {
        this.state = 'reposition';
        this.repositionMode = 'flank';
        this.flankDir = Math.random() < 0.5 ? -1 : 1;
        this.flankHold = rand(1.1, 2.2);
      }
    }
    if (this.state === 'reposition' && this.repositionMode === 'flank') {
      this.flankHold -= dt;
      const flank = this._flankPoint(p, D);
      const fd = dist2D(this.pos.x, this.pos.z, flank.x, flank.z);
      if (this.flankHold <= 0 || (this.los && fd < 2.2 && dist < D.ranges.ideal + 2)) {
        this.state = 'engage';
        this.repositionMode = 'seek';
      }
    }
  }

  _flankPoint(p, D) {
    const baseAng = Math.atan2(this.pos.x - p.x, this.pos.z - p.z);
    const ang = baseAng + this.flankDir * 0.95;
    const radius = clamp(D.ranges.ideal, 5, 17);
    return { x: p.x + Math.sin(ang) * radius, z: p.z + Math.cos(ang) * radius };
  }

  /* ---------------- path requests ---------------- */

  _requestPath(tx, tz, urgent = false) {
    const mgr = this.mgr;
    if (!urgent && mgr.time < this.nextPathAt) return;
    if (!urgent && this.path && Math.abs(this.pathDestX - tx) < 1.2 && Math.abs(this.pathDestZ - tz) < 1.2) return;
    if (!mgr.consumePathBudget()) {
      this.nextPathAt = mgr.time + 0.07;
      return;
    }
    const grid = mgr.navFor(this.radius);
    let path = grid.findPath(this.pos.x, this.pos.z, tx, tz);
    if (!path && mgr._navLight && grid !== mgr._navLight) {
      // Big chassis occasionally cannot thread a 2.4 m doorway on the expanded
      // heavy grid; fall back to the light clearance grid. Wall collision
      // resolution keeps the visual body out of the geometry.
      path = mgr._navLight.findPath(this.pos.x, this.pos.z, tx, tz);
    }
    this.nextPathAt = mgr.time + rand(1.3, 2.3);
    if (path && path.length) {
      this.path = path;
      this.pathIndex = 0;
      this.pathDestX = tx;
      this.pathDestZ = tz;
    } else {
      this.path = null;
      this.pathDestX = NaN;
      this.pathDestZ = NaN;
      this.nextPathAt = mgr.time + 0.5;
    }
  }

  _followPath() {
    if (!this.path || !this.path.length) return null;
    while (this.pathIndex < this.path.length) {
      const wp = this.path[this.pathIndex];
      if (dist2D(this.pos.x, this.pos.z, wp.x, wp.z) < 0.55) {
        this.pathIndex++;
        continue;
      }
      return wp;
    }
    this.path = null;
    this.nextPathAt = 0;
    return null;
  }

  _steerTo(tx, tz, speed) {
    const grid = this.mgr.navFor(this.radius);
    const direct = grid.lineFree(this.pos.x, this.pos.z, tx, tz);
    let wx = tx;
    let wz = tz;
    if (!direct) {
      if (!this.path || Math.abs(this.pathDestX - tx) > 2.2 || Math.abs(this.pathDestZ - tz) > 2.2) {
        this._requestPath(tx, tz);
      }
      const wp = this._followPath();
      if (wp) {
        wx = wp.x;
        wz = wp.z;
      }
    } else {
      this.path = null;
    }
    const dx = wx - this.pos.x;
    const dz = wz - this.pos.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.08) {
      this._moveX = 0;
      this._moveZ = 0;
      return 0;
    }
    this._moveX = dx / len;
    this._moveZ = dz / len;
    return speed;
  }

  /* ---------------- locomotion ---------------- */

  _updateLocomotion(dt) {
    const mgr = this.mgr;
    const p = mgr._player;
    const D = this.def;
    const pos = this.pos;
    const dist = dist2D(pos.x, pos.z, p.x, p.z);
    let speed = D.speed * this.mods.speed;
    if (this.stagger > 0) speed *= 0.32;
    if (this.fireState === 'aim' || this.fireState === 'burst') speed *= 0.62;
    if (this.reloadT > 0) speed *= 0.85;

    this._moveX = 0;
    this._moveZ = 0;
    let desiredSpeed = 0;

    if (!p.alive || this.state === 'idle') {
      // stand down
    } else if (this.state === 'engage') {
      this.strafeTimer -= dt;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = rand(0.9, 2.0);
        this.strafeDir *= -1;
      }
      const dirX = (p.x - pos.x) / Math.max(dist, 1e-4);
      const dirZ = (p.z - pos.z) / Math.max(dist, 1e-4);
      let radial = 0;
      if (dist > D.ranges.ideal + 1.5) radial = 1;
      else if (dist < D.ranges.ideal - 1.5) radial = -1;
      let mx = -dirZ * this.strafeDir * 0.95 + dirX * radial;
      let mz = dirX * this.strafeDir * 0.95 + dirZ * radial;
      const len = Math.hypot(mx, mz) || 1;
      mx /= len;
      mz /= len;
      const grid = mgr.navFor(this.radius);
      if (!grid.lineFree(pos.x, pos.z, pos.x + mx * 1.5, pos.z + mz * 1.5)) {
        this.strafeDir *= -1;
        mx = -mx;
        mz = -mz;
        this.strafeTimer = rand(0.4, 0.9);
      }
      this._moveX = mx;
      this._moveZ = mz;
      desiredSpeed = speed * 0.9;
    } else if (this.state === 'reposition') {
      if (this.repositionMode === 'back') {
        const dirX = (p.x - pos.x) / Math.max(dist, 1e-4);
        const dirZ = (p.z - pos.z) / Math.max(dist, 1e-4);
        let mx = -dirX - dirZ * 0.4 * this.flankDir;
        let mz = -dirZ + dirX * 0.4 * this.flankDir;
        const len = Math.hypot(mx, mz) || 1;
        this._moveX = mx / len;
        this._moveZ = mz / len;
        desiredSpeed = speed;
        if (this.los && dist > D.ranges.min + 1.2) {
          this.state = 'engage';
        }
      } else if (this.repositionMode === 'flank') {
        const flank = this._flankPoint(p, D);
        desiredSpeed = this._steerTo(flank.x, flank.z, speed);
      } else {
        const td = dist2D(pos.x, pos.z, this.lastKnownX, this.lastKnownZ);
        if (td < 1.4) desiredSpeed = this._steerTo(p.x, p.z, speed);
        else desiredSpeed = this._steerTo(this.lastKnownX, this.lastKnownZ, speed);
      }
    } else {
      let tx = p.x;
      let tz = p.z;
      if (!this.los && this.everSeen && this.lastSeen < 6) {
        tx = this.lastKnownX;
        tz = this.lastKnownZ;
      }
      desiredSpeed = this._steerTo(tx, tz, speed);
    }

    // hit reaction: sidestep while recovering
    if (this.reactT > 0) {
      this.reactT -= dt;
      if (this._moveX !== 0 || this._moveZ !== 0) {
        const mx = -this._moveZ * this.flankDir * 0.7;
        const mz = this._moveX * this.flankDir * 0.7;
        this._moveX += mx;
        this._moveZ += mz;
        const len = Math.hypot(this._moveX, this._moveZ) || 1;
        this._moveX /= len;
        this._moveZ /= len;
      }
    }
    if (this.stuckTime > 0.2) {
      // small perpendicular nudge to break free
      const nx = -this._moveZ * this.flankDir;
      const nz = this._moveX * this.flankDir;
      this._moveX = this._moveX * 0.4 + nx * 0.9;
      this._moveZ = this._moveZ * 0.4 + nz * 0.9;
      const len = Math.hypot(this._moveX, this._moveZ) || 1;
      this._moveX /= len;
      this._moveZ /= len;
    }

    const targetVX = this._moveX * desiredSpeed;
    const targetVZ = this._moveZ * desiredSpeed;
    this.vel.x = damp(this.vel.x, targetVX, 11, dt);
    this.vel.z = damp(this.vel.z, targetVZ, 11, dt);
    pos.x += this.vel.x * dt;
    pos.z += this.vel.z * dt;

    this._separateFromCrowd();
    mgr.resolveWorldCollision(this);
    // No swimming robots and no floating chassis: clamp to the same wading guard the player
    // uses, then sit the body on the (island) sand instead of the old flat y = 0 plane.
    // Spawn-drop / death-fall own `root.position.y` while those animations run — update()
    // returns before locomotion in those states, so they are untouched here.
    if (mgr._shoreGuard) clampToGuard(mgr._shoreGuard, pos);
    const groundY = mgr.groundHeightAt(pos.x, pos.z);
    pos.y = damp(pos.y, groundY, 12, dt);

    const moved = dist2D(this.lastX, this.lastZ, pos.x, pos.z);
    const wanted = Math.hypot(this.vel.x, this.vel.z);
    this.speed2D = moved / Math.max(dt, 1e-4);
    if (wanted > 0.9 && moved < wanted * dt * 0.3) this.stuckTime += dt;
    else this.stuckTime = Math.max(0, this.stuckTime - dt * 2);
    if (this.stuckTime > 0.6) {
      this.stuckTime = 0.21;
      this.path = null;
      this.nextPathAt = 0;
      this.strafeDir *= -1;
      this.strafeTimer = rand(0.7, 1.4);
    }
    this.lastX = pos.x;
    this.lastZ = pos.z;

    // body faces travel direction, or the player when fighting in place
    if (this.speed2D > 0.35) {
      const moveYaw = Math.atan2(-this.vel.x, -this.vel.z);
      this.bodyYaw = dampAngle(this.bodyYaw, moveYaw, 8, dt);
    } else if (this.los) {
      this.bodyYaw = dampAngle(this.bodyYaw, yawToPoint(pos.x, pos.z, p.x, p.z), 5, dt);
    }
    this.root.rotation.y = this.bodyYaw;
  }

  _separateFromCrowd() {
    const robots = this.mgr.robots;
    const pos = this.pos;
    for (let i = 0; i < robots.length; i++) {
      const other = robots[i];
      if (other === this || !other.alive) continue;
      if (other.state === 'spawn' || other.state === 'dying') continue;
      const dx = pos.x - other.pos.x;
      const dz = pos.z - other.pos.z;
      const min = this.radius + other.radius + 0.12;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = (min - d) * 0.55;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      }
    }
    const p = this.mgr._player;
    if (p.alive) {
      const dx = pos.x - p.x;
      const dz = pos.z - p.z;
      const min = this.radius + 0.45;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = min - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      }
    }
  }

  /* ---------------- aiming / animation ---------------- */

  _updateAim(dt) {
    const p = this.mgr._player;
    const pos = this.pos;
    if (!p.alive) {
      this.aimTargetTwist = 0;
      this.aimTargetPitch = -0.18;
      this.headTargetYaw = 0;
      this.headTargetPitch = -0.1;
      return;
    }
    const M = this.def.model;
    const chestY = pos.y + M.hipY + M.torsoPivotY + M.chestY;
    const targetYaw = yawToPoint(pos.x, pos.z, p.x, p.z);
    const dxz = Math.max(0.25, dist2D(pos.x, pos.z, p.x, p.z));
    const pitch = Math.atan2(p.ey - chestY, dxz);
    this.aimTargetTwist = clamp(angleDelta(this.bodyYaw, targetYaw), -1.15, 1.15);
    this.aimTargetPitch = clamp(pitch * 0.65, -0.36, 0.3);
    this.headTargetYaw = clamp(angleDelta(this.bodyYaw + this.torsoTwistActual, targetYaw), -0.5, 0.5);
    this.headTargetPitch = clamp(pitch * 0.5, -0.3, 0.35);
  }

  _updateAnimation(dt) {
    const parts = this.parts;
    const M = this.def.model;
    const mats = this.rig.mats;
    const moving = this.speed2D > 0.2;
    if (moving) this.walkPhase += dt * (this.speed2D / this.def.stride) * TAU;
    const speedRatio = clamp(this.speed2D / Math.max(0.1, this.def.speed * this.mods.speed), 0, 1.2);
    const amp = moving ? 0.22 + speedRatio * 0.34 : 0;
    const swing = Math.sin(this.walkPhase);
    const swingB = Math.sin(this.walkPhase + Math.PI);

    // legs
    parts.legL.rotation.x = swing * amp;
    parts.legR.rotation.x = swingB * amp;
    parts.legL.position.y = M.hipY + Math.max(0, swing) * 0.055 * amp;
    parts.legR.position.y = M.hipY + Math.max(0, swingB) * 0.055 * amp;
    parts.legL.rotation.z = 0.02;
    parts.legR.rotation.z = -0.02;

    // torso aim + lean / stagger
    this.staggerLean = damp(this.staggerLean, this.stagger > 0 ? 1 : 0, 12, dt);
    this.torsoTwistActual = dampAngle(this.torsoTwistActual, this.aimTargetTwist, 10, dt);
    this.torsoPitchActual = damp(this.torsoPitchActual, this.aimTargetPitch, 10, dt);
    const lean = speedRatio * 0.085 - this.staggerLean * 0.17 - this.recoil * 0.045;
    parts.torso.rotation.y = this.torsoTwistActual;
    parts.torso.rotation.x = this.torsoPitchActual + lean;
    parts.torso.rotation.z = swing * 0.02 * amp;

    // head tracks the target in addition to the torso
    parts.head.rotation.y = dampAngle(parts.head.rotation.y, this.headTargetYaw, 13, dt);
    parts.head.rotation.x = damp(parts.head.rotation.x, this.headTargetPitch, 10, dt) - this.recoil * 0.03;

    // body bob / sway
    const bob = moving ? Math.abs(swing) * 0.05 * amp : Math.sin(this.age * 1.9) * 0.01;
    parts.pelvis.position.y = M.hipY + bob;
    parts.pelvis.rotation.z = swing * 0.03 * amp;
    parts.pelvis.rotation.y = swing * 0.07 * amp;
    parts.pelvis.rotation.x = -this.staggerLean * 0.06;

    // arms: left counter-swings, right braces the weapon
    const hold = this.fireState === 'aim' || this.fireState === 'burst' ? 1 : 0;
    parts.armL.rotation.x = damp(parts.armL.rotation.x, 0.05 - swing * amp * 0.6 - hold * 0.12, 12, dt);
    parts.armL.rotation.z = 0.08 + Math.sin(this.walkPhase * 2) * 0.02 * amp + hold * 0.05;
    parts.armR.rotation.x = damp(parts.armR.rotation.x, this.aimTargetPitch * 0.3 + this.recoil * 0.16 - hold * 0.05, 14, dt);
    parts.armR.rotation.z = -0.03;

    // gun recoil / reload fidget
    const reloadAnim = this.reloadT > 0
      ? Math.sin(clamp(1 - this.reloadT / Math.max(0.01, this.def.fire.reload), 0, 1) * Math.PI) * 0.6
      : 0;
    parts.gunGroup.position.set(this.rig.baseGunX, this.rig.baseGunY, this.rig.baseGunZ + this.recoil * 0.11);
    parts.gunGroup.rotation.x = this.recoil * 0.18 + reloadAnim * 0.45;
    parts.gunGroup.rotation.z = reloadAnim * 0.28;

    // emissive pulse / hit feedback (one shared glow material per rig)
    let glow = 1.12;
    if (this.fireState === 'aim') {
      const pulse = 0.5 + 0.5 * Math.sin(this.age * 40);
      glow = 1.45 + pulse * 1.7;
    } else if (this.fireState === 'burst') {
      glow = 2.3;
    }
    if (this.damageFlash > 0.001) glow += this.damageFlash * 1.3;
    mats.glow.color.setScalar(glow);
    const f = this.damageFlash;
    if (f > 0.001) {
      mats.body.emissive.setRGB(0.8 * f, 0.32 * f, 0.1 * f);
      this.flashApplied = true;
    } else if (this.flashApplied) {
      mats.body.emissive.setRGB(0, 0, 0);
      this.flashApplied = false;
    }

    // footstep foley
    if (moving && this.speed2D > 0.8) {
      this.stepAccum += this.speed2D * dt;
      if (this.stepAccum > this.def.stride) {
        this.stepAccum = 0;
        const d = dist2D(this.pos.x, this.pos.z, this.mgr._player.x, this.mgr._player.z);
        this.mgr._audio('robotStep', d);
      }
    }
  }

  /* ---------------- weapon ---------------- */

  _showLaser(on) {
    this._laserWanted = on;
    if (this.laser && !on) this.laser.visible = false;
  }

  _updateLaser() {
    if (!this.laser) return;
    if (!this._laserWanted || this.fireState !== 'aim') {
      this.laser.visible = false;
      return;
    }
    const p = this.mgr._player;
    if (!p.alive) {
      this.laser.visible = false;
      return;
    }
    this.muzzle.getWorldPosition(this._muzzleWorld);
    const dx = p.ex - this._muzzleWorld.x;
    const dy = p.ey - this._muzzleWorld.y;
    const dz = p.ez - this._muzzleWorld.z;
    const len = Math.hypot(dx, dy, dz);
    // Stop the telegraph beam short of the camera. The sight's far end used to
    // terminate at the player eye, so its end cap could sit on the near plane.
    const VISIBLE_STOP = 1.25;
    const visibleLen = len - VISIBLE_STOP;
    if (len < 0.4 || visibleLen < 0.2) {
      this.laser.visible = false;
      return;
    }
    const inv = 1 / len;
    this._shotNormal.set(dx * inv, dy * inv, dz * inv);
    const centerDist = len * 0.5 - VISIBLE_STOP * 0.5;
    this.laser.position.set(
      this._muzzleWorld.x + this._shotNormal.x * centerDist,
      this._muzzleWorld.y + this._shotNormal.y * centerDist,
      this._muzzleWorld.z + this._shotNormal.z * centerDist,
    );
    _TMP.q1.setFromUnitVectors(UP, this._shotNormal);
    this.laser.quaternion.copy(_TMP.q1);
    // The boss projects a fat siege sight line so its charge-up reads from across
    // the map; smaller chassis use a thin beam.
    this.laser.scale.set(this._laserWidth, visibleLen, this._laserWidth);
    this.laser.visible = true;
  }

  _updateWeapon(dt) {
    const p = this.mgr._player;
    const fire = this.def.fire;
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) {
        this.reloadT = 0;
        this.ammo = fire.mag;
      }
      return;
    }
    if (this.cooldownT > 0) this.cooldownT -= dt;
    if (!p.alive) {
      if (this.fireState !== 'idle') this._endFire(true);
      return;
    }
    const dist = dist2D(this.pos.x, this.pos.z, p.x, p.z);

    if (this.fireState === 'idle') {
      this.telegraph = 0;
      if (
        this.los &&
        dist < this.def.ranges.max * 1.1 &&
        dist > 1.2 &&
        this.cooldownT <= 0 &&
        this.stagger <= 0 &&
        this.ammo > 0 &&
        this.mgr.tryAcquireToken(this)
      ) {
        this.fireState = 'aim';
        this.fireTimer = fire.telegraph * this.mods.telegraph * rand(0.9, 1.1);
        this.telegraph = 1;
        this._showLaser(true);
        this.mgr._onTelegraph(this);
      }
    } else if (this.fireState === 'aim') {
      this.fireTimer -= dt;
      this.telegraph = clamp(this.fireTimer / Math.max(0.01, fire.telegraph * this.mods.telegraph), 0, 1);
      if (!this.los || this.stagger > 0.4 || !p.alive) {
        this._endFire(true);
      } else if (this.fireTimer <= 0) {
        this.fireState = 'burst';
        this.shotsLeft = Math.min(fire.shots, this.ammo);
        this.shotTimer = 0;
        this.recoil = 0.2;
        // burst fires immediately from the next update
      }
    } else if (this.fireState === 'burst') {
      this.shotTimer -= dt;
      if (this.shotTimer <= 0) {
        this._fireShot();
        this.ammo--;
        this.shotsLeft--;
        this.shotTimer = fire.interval;
        if (this.shotsLeft <= 0 || this.ammo <= 0) this._endFire(false);
      }
    }
  }

  _endFire(cancelled) {
    const wasFiring = this.fireState === 'aim' || this.fireState === 'burst';
    this.fireState = 'idle';
    this.telegraph = 0;
    this.shotsLeft = 0;
    this._showLaser(false);
    this.mgr.releaseToken(this);
    if (wasFiring) {
      if (!cancelled) {
        this.cooldownT = this.def.fire.cooldown * this.mods.cooldown * rand(0.85, 1.2);
        if (this.ammo <= 0) this.reloadT = this.def.fire.reload * rand(0.95, 1.05);
      } else {
        this.cooldownT = Math.max(this.cooldownT, 0.45);
      }
    }
  }

  _fireShot() {
    const mgr = this.mgr;
    const p = mgr._player;
    if (!p.alive) return;
    const fire = this.def.fire;
    this.root.updateMatrixWorld(true);
    this.muzzle.getWorldPosition(this._muzzleWorld);
    const dist = Math.hypot(p.ex - this._muzzleWorld.x, p.ey - this._muzzleWorld.y, p.ez - this._muzzleWorld.z);
    let acc = fire.accuracy * this.mods.acc;
    const rangeFactor = clamp(1.18 - dist / (this.def.ranges.max * 1.45), 0.35, 1.0);
    const movePenalty = 1 - clamp(p.speed / 8, 0, 1) * 0.35;
    const selfMovePenalty = this.speed2D > 1.2 ? 0.9 : 1;
    acc = clamp(acc * rangeFactor * movePenalty * selfMovePenalty, 0.06, 0.92);
    const hit = Math.random() < acc;

    this._shotEnd.set(p.ex, p.ey, p.ez);
    if (!hit) {
      // visibly off-target tracer
      this._shotDir.set(p.ex - this._muzzleWorld.x, p.ey - this._muzzleWorld.y, p.ez - this._muzzleWorld.z).normalize();
      const ox = rand(-1, 1);
      const oy = rand(-0.7, 0.8);
      const oz = rand(-1, 1);
      const dot = ox * this._shotDir.x + oy * this._shotDir.y + oz * this._shotDir.z;
      this._shotNormal.set(ox - this._shotDir.x * dot, oy - this._shotDir.y * dot, oz - this._shotDir.z * dot);
      if (this._shotNormal.lengthSq() < 1e-4) this._shotNormal.set(0, 0.4, 0.4);
      this._shotNormal.normalize();
      const off = rand(0.5, 2.1);
      this._shotEnd.addScaledVector(this._shotNormal, off);
    } else {
      this._shotEnd.x += rand(-0.06, 0.06);
      this._shotEnd.y += rand(-0.06, 0.06);
    }
    this._shotDir.copy(this._shotEnd).sub(this._muzzleWorld);
    if (this._shotDir.lengthSq() < 1e-6) this._shotDir.set(0, 0, -1);
    this._shotDir.normalize();

    mgr._fx('tracer', this._muzzleWorld, this._shotEnd, {
      color: this.def.palette.tracer,
      width: this._isBoss ? 0.075 : this.def.key === 'warlord' ? 0.045 : 0.03,
      duration: 0.07,
    });
    mgr._fx('muzzleFlash', this._muzzleWorld, this._shotDir, {
      scale: this._isBoss ? 2.2 : this.def.key === 'heavy' || this.def.key === 'warlord' ? 1.5 : 1.0,
      color: this.def.palette.visor,
    });
    mgr._audio('enemyShot', dist, mgr.panFor(this._muzzleWorld.x, this._muzzleWorld.z));
    mgr.stats.shotsFired++;
    this.recoil = Math.min(1.25, this.recoil + 0.62);

    if (hit) {
      mgr._applyPlayerDamage(this, fire.damage * this.mods.dmg, this._muzzleWorld);
    }
  }

  /* ---------------- damage / death ---------------- */

  takeDamage(amount, opts = {}, hitObject) {
    if (!this.alive || this.state === 'spawn' || this.state === 'dying' || this.state === 'dead') return 0;
    const mgr = this.mgr;
    let zone = 'torso';
    if (hitObject && hitObject.userData && hitObject.userData.zone) zone = hitObject.userData.zone;
    else if (opts.headshot === true) zone = 'head';
    const headshot = zone === 'head';

    let dmg = Math.max(0.01, amount);
    if (headshot) dmg *= HEADSHOT_MULT;
    else if (zone === 'limb') dmg *= LIMB_MULT * this.def.resist;
    else dmg *= this.def.resist;
    dmg = Math.max(1, dmg);

    this.hp -= dmg;
    this.damageFlash = 1;
    if (this._isBoss) mgr._onBossDamaged(this);
    const heavyHit = headshot || dmg > 20;
    const staggerAdd = (headshot ? 0.55 : heavyHit ? 0.34 : 0.16) * (1 - (this.def.staggerResist || 0));
    this.stagger = Math.max(this.stagger, staggerAdd);

    // hit from the flank / rear: relocate instead of standing still
    if (opts.direction && typeof opts.direction.x === 'number') {
      const fx = -Math.sin(this.bodyYaw);
      const fz = -Math.cos(this.bodyYaw);
      const dot = fx * opts.direction.x + fz * opts.direction.z;
      if (dot > 0.15) {
        this.flankDir = (fx * opts.direction.z - fz * opts.direction.x) >= 0 ? 1 : -1;
        this.strafeDir = this.flankDir;
        this.strafeTimer = rand(1.0, 1.7);
        this.reactT = 1.0;
        if (!this.los && this.everSeen) this._requestPath(this.lastKnownX, this.lastKnownZ, true);
      }
    }

    const point = opts.point;
    if (point && typeof point.x === 'number') {
      if (opts.direction && typeof opts.direction.x === 'number') {
        this._shotNormal.set(-opts.direction.x, -(opts.direction.y || 0), -opts.direction.z);
        if (this._shotNormal.lengthSq() < 1e-5) this._shotNormal.set(0, 0, 1);
        this._shotNormal.normalize();
      } else {
        this._shotNormal.set(0, 0, 1);
      }
      mgr._fx('impact', point, this._shotNormal, {
        surface: 'metal',
        scale: headshot ? 1.5 : 1.1,
        direction: opts.direction,
        // hitboxes move with the robot; a world-space decal would float mid-air
        decal: false,
      });
      mgr._fx('sparks', point, this._shotNormal, {
        count: headshot ? 16 : 8,
        color: this.def.palette.visor,
        speed: headshot ? 8 : 5,
      });
    }
    mgr._audio('enemyHit');
    mgr._audio('hitmarker', headshot);

    if (this.hp <= 0) {
      mgr._killRobot(this, headshot, dmg, opts.point, opts.direction, opts.weapon);
    } else {
      emit('enemy:hitmarker', { headshot, kill: false, damage: Math.round(dmg) });
    }
    return dmg;
  }

  startDeath() {
    if (this.state === 'dying' || this.state === 'dead') return;
    this.state = 'dying';
    this.stateTime = 0;
    this.alive = false;
    this.dead = true;
    this._endFire(true);
    this._unregisterHitboxes();
    this.root.userData.robot = null;
    if (this.laser) this.laser.visible = false;
    this.deathT = 0;
    const key = this.def.key;
    this.deathDuration = this._isBoss ? 4.4 : key === 'warlord' ? 3.6 : key === 'heavy' ? 2.6 : key === 'rifleman' ? 2.1 : 1.9;
    this.deathFall = Math.random() < 0.74 ? 1 : -1;
    this.deathTwist = rand(-0.6, 0.6);
    this.deathSecondary = 0;
    this._deathFade = false;
    this.rig.mats.glow.color.setScalar(this._isBoss ? 3.2 : 2.4);
  }

  _updateDeath(dt) {
    this.deathT += dt;
    const dur = this.deathDuration;
    const t = this.deathT;
    const k = clamp(t / dur, 0, 1);
    const parts = this.parts;
    const M = this.def.model;
    const mats = this.rig.mats;

    if (k > 0.2 && this.deathSecondary === 0) {
      this.deathSecondary = 1;
      this.mgr._deathBurst(this, this._isBoss ? 1.7 : 0.65);
    }
    if (this._isBoss) {
      // Siege chassis cooks off in a rolling chain of secondary explosions.
      if (k > 0.36 && this.deathSecondary === 1) {
        this.deathSecondary = 2;
        this.mgr._deathBurst(this, 1.15);
      } else if (k > 0.56 && this.deathSecondary === 2) {
        this.deathSecondary = 3;
        this.mgr._deathBurst(this, 1.45);
      } else if (k > 0.76 && this.deathSecondary === 3) {
        this.deathSecondary = 4;
        this.mgr._deathBurst(this, 0.95);
      }
    } else if (k > 0.5 && this.deathSecondary === 1 && (this.def.key === 'heavy' || this.def.key === 'warlord')) {
      this.deathSecondary = 2;
      this.mgr._deathBurst(this, 0.45);
    }

    const fall = easeInCubic(clamp(t / (dur * 0.42), 0, 1));
    this.root.rotation.x = this.deathFall * fall * 1.45;
    this.root.rotation.z = Math.sin(t * 3.1) * 0.035 * (1 - fall) + this.deathTwist * fall * 0.35;
    this.root.position.y = -0.1 * fall;
    parts.legL.rotation.x = -0.35 - fall * 0.55;
    parts.legR.rotation.x = 0.28 + fall * 0.45;
    parts.armL.rotation.x = 0.35 + fall * 0.85;
    parts.armR.rotation.x = -0.15 - fall * 0.5;
    parts.head.rotation.x = fall * 0.45;
    parts.torso.rotation.y = Math.sin(t * 1.7) * 0.12 * (1 - k);
    parts.gunGroup.rotation.x = fall * 0.55;

    const flick = Math.random();
    mats.glow.color.setScalar(Math.max(0, (1 - k) * 2.4 * flick));

    if (k > 0.84) {
      if (!this._deathFade) {
        this._deathFade = true;
        this.mgr._fx('dustBurst', this.root.position, { count: 14, scale: 1.5 });
      }
      const shrink = 1 - smoothstep(0.84, 1, k);
      this.root.scale.setScalar(0.6 + 0.4 * shrink);
    }
    this.root.updateMatrixWorld(true);
    if (k >= 1) {
      this.state = 'dead';
      this.root.visible = false;
      this.mgr._onDeathAnimDone(this);
    }
  }

  /* ---------------- hitbox registry ---------------- */

  _registerHitboxes() {
    if (this.hitboxesRegistered) return;
    const targets = this.mgr.raycastTargets;
    for (let i = 0; i < this.hitboxes.length; i++) {
      const h = this.hitboxes[i];
      h.userData.robot = this;
      h.userData.type = this.type;
      targets.push(h);
    }
    this.hitboxesRegistered = true;
  }

  _unregisterHitboxes() {
    if (!this.hitboxesRegistered) return;
    const targets = this.mgr.raycastTargets;
    for (let i = 0; i < this.hitboxes.length; i++) {
      const h = this.hitboxes[i];
      h.userData.robot = null;
      const idx = targets.indexOf(h);
      if (idx >= 0) targets.splice(idx, 1);
    }
    this.hitboxesRegistered = false;
  }

  _updateSpawn(dt) {
    const dur = this._isBoss ? 2.1 : this.def.key === 'warlord' ? 1.2 : this.def.key === 'heavy' ? 0.9 : 0.7;
    this.spawnT = clamp(this.spawnT + dt / dur, 0, 1);
    const e = easeOutCubic(this.spawnT);
    const M = this.def.model;
    // The siege chassis warps in from a tighter scale so its entrance reads bigger.
    const fromScale = this._isBoss ? 0.12 : 0.22;
    this.root.scale.setScalar(fromScale + (1 - fromScale) * e);
    this.root.position.y = (this._isBoss ? -0.7 : -0.45) * (1 - e);
    this.parts.pelvis.position.y = M.hipY + (1 - e) * 0.08;
    this.parts.torso.rotation.z = Math.sin(this.spawnT * 42) * 0.05 * (1 - e);
    this.parts.head.rotation.y = Math.sin(this.spawnT * 29) * 0.14 * (1 - e);
    this.parts.armL.rotation.z = 0.06 + Math.sin(this.spawnT * 33) * 0.1 * (1 - e);
    const mats = this.rig.mats;
    mats.glow.color.setScalar(1.6 + (1 - e) * 3.2 + Math.sin(this.age * 50) * 0.3);
    const f = (1 - e) * 0.6;
    mats.body.emissive.setRGB(0.35 * f, 0.7 * f, 0.9 * f);
    if (this.spawnT >= 1) {
      this.root.position.y = 0;
      this.root.scale.setScalar(1);
      this.parts.torso.rotation.set(0, 0, 0);
      this.parts.head.rotation.set(0, 0, 0);
      this.parts.armL.rotation.set(0.05, 0, 0.06);
      this.parts.pelvis.position.y = M.hipY;
      mats.body.emissive.setRGB(0, 0, 0);
      this.flashApplied = false;
      this.state = 'advance';
      this.stateTime = 0;
      this._registerHitboxes();
      this.mgr._onSpawnComplete(this);
    }
    this.root.updateMatrixWorld(true);
  }
}
