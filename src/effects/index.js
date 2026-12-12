/**
 * SANDSTRIKE // src/effects/index.js
 * Pooled combat VFX coordinator composing modular particle, tracer, decal,
 * debris, shockwave ring/beam, and 3D nuclear mushroom-cloud pools.
 */
import * as THREE from 'three';
import {
  TAU, HALF_PI, EMPTY,
  MAX_DECALS, MAX_PROJECTED_SCORCHES, MAX_TRACERS, MAX_CASINGS, MAX_DEBRIS,
  CAP_GLOW, CAP_FIRE, CAP_SMOKE, CAP_STAR, CAP_STAR_VM, CAP_CONE,
  QUALITY_PRESETS,
  _vA, _vB, _vC, _vD, _qA, _qB, _qC, _m4, _m4B, _nMat, _boxA, _boxB, _ray, _col,
  _AXIS_X, _AXIS_Y, _AXIS_Z, _DOWN,
  isNum, num, isPoint, srgbToLinear, lin3,
  DUST_SAND, DUST_SAND_DARK, DUST_STONE, SMOKE_DARK, CHUNK_CHAR, CHUNK_RUST,
  smoothStep, normalizeQuality, hexToRgb,
  clamp, lerp, rand, randInt, softSpriteTexture,
} from './shared.js';
import {
  makeFireTexture,
  makeSmokeTexture,
  makeStarTexture,
  makeConeTexture,
  makeDecalTexture,
  makeScorchTexture,
} from './textures.js';
import { BillboardPool } from './pools/billboard-pool.js';
import { TracerPool } from './pools/tracer-pool.js';
import { DecalPool, ProjectedScorchPool, isScorchableMesh } from './pools/decal-pool.js';
import { ChunkPool } from './pools/chunk-pool.js';
import { RingPool, BeamPool } from './pools/ring-beam-pool.js';
import { NuclearBlastPool } from './pools/nuclear-pool.js';
export { BaseWeaponEffect } from './base-weapon-effect.js';

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

export class Effects {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   * @param {{ quality?: 'medium'|'high'|'ultra' }} [options]
   */
  constructor(scene, camera, options) {
    const opts = options || EMPTY;
    this.scene = scene || null;
    this.camera = camera || null;
    this.world = opts.world || null;
    this._scorchTargets = null;
    this._scorchTargetsWorld = null;
    this.quality = normalizeQuality(opts.quality);
    this._q = QUALITY_PRESETS[this.quality];
    this._time = 0;
    this._disposed = false;

    /** Per-instance scratch color (set by _tint, read immediately). */
    this._tr = 1;
    this._tg = 1;
    this._tb = 1;

    const root = new THREE.Group();
    root.name = 'SANDSTRIKE_FX';
    if (this.scene) this.scene.add(root);
    this.root = root;

    this._geometries = [];
    this._materials = [];
    this._ownedTextures = [];

    // Fog state (kept in sync with scene.fog each frame).
    this._fogColor = new THREE.Color();
    this._fogColor.setHex(0xd6a877);
    this._fogDensity = 0.0125;
    this._applySceneFog();

    // --- textures -----------------------------------------------------------
    const soft = softSpriteTexture();
    const fireTex = makeFireTexture(256, 11);
    const smokeTex = makeSmokeTexture(256, 5);
    const starTex = makeStarTexture(256, 7);
    const coneTex = makeConeTexture(128);
    this._ownedTextures.push(fireTex, smokeTex, starTex, coneTex);

    // --- decal materials ----------------------------------------------------
    this._decalGeometry = new THREE.PlaneGeometry(1, 1);
    this._geometries.push(this._decalGeometry);
    this._decalMaterials = this._createDecalMaterials();

    // --- particle families --------------------------------------------------
    const poolOpts = {
      fogColor: this._fogColor,
      fogDensity: this._fogDensity,
    };
    this._glow = this._makePool(root, {
      ...poolOpts,
      texture: soft,
      capacity: CAP_GLOW,
      additive: true,
      renderOrder: 20,
      fadePow: 1.35,
      windX: 0.18,
      windZ: 0.1,
    });
    this._fire = this._makePool(root, {
      ...poolOpts,
      texture: fireTex,
      capacity: CAP_FIRE,
      additive: true,
      renderOrder: 21,
      fadePow: 1.1,
      windX: 0.3,
      windZ: 0.16,
    });
    this._smoke = this._makePool(root, {
      ...poolOpts,
      texture: smokeTex,
      capacity: CAP_SMOKE,
      additive: false,
      renderOrder: 10,
      fadePow: 0.82,
      windX: 0.45,
      windZ: 0.22,
    });
    this._star = this._makePool(root, {
      ...poolOpts,
      texture: starTex,
      capacity: CAP_STAR,
      additive: true,
      renderOrder: 22,
      fadePow: 1.6,
    });
    this._starVM = this._makePool(root, {
      ...poolOpts,
      texture: starTex,
      capacity: CAP_STAR_VM,
      additive: true,
      renderOrder: 999,
      depthTest: false,
      fadePow: 1.7,
    });
    this._cone = this._makePool(root, {
      ...poolOpts,
      texture: coneTex,
      capacity: CAP_CONE,
      additive: true,
      renderOrder: 23,
      fadePow: 1.4,
      windX: 0.2,
      windZ: 0.1,
    });

    // --- tracers / decals ---------------------------------------------------
    this._tracers = new TracerPool(root, MAX_TRACERS, this._fogColor, this._fogDensity);

    this._decals = new DecalPool(root, this._decalGeometry, this._decalMaterials, MAX_DECALS);
    this._scorches = new ProjectedScorchPool(root, this._decalMaterials.scorch, MAX_PROJECTED_SCORCHES);

    // --- debris + casings ---------------------------------------------------
    this._debrisGeometry = new THREE.IcosahedronGeometry(0.072, 0);
    this._geometries.push(this._debrisGeometry);
    this._debrisMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.1,
    });
    this._materials.push(this._debrisMaterial);
    this._debris = new ChunkPool(root, {
      geometry: this._debrisGeometry,
      material: this._debrisMaterial,
      capacity: MAX_DEBRIS,
      gravity: 19,
      restitution: 0.32,
      friction: 0.6,
      restRadius: 0.062,
      renderOrder: 2,
    });

    this._casingGeometry = new THREE.CylinderGeometry(0.0115, 0.0105, 0.034, 8, 1);
    this._geometries.push(this._casingGeometry);
    this._casingMaterial = new THREE.MeshStandardMaterial({
      color: 0xcfae5a,
      roughness: 0.3,
      metalness: 0.82,
    });
    this._materials.push(this._casingMaterial);
    this._casings = new ChunkPool(root, {
      geometry: this._casingGeometry,
      material: this._casingMaterial,
      capacity: MAX_CASINGS,
      gravity: 21,
      restitution: 0.42,
      friction: 0.52,
      restRadius: 0.017,
      renderOrder: 3,
    });

    // --- rings / beams / nuclear mushroom rigs ------------------------------
    this._ringGeometry = new THREE.PlaneGeometry(1, 1);
    this._geometries.push(this._ringGeometry);
    this._rings = new RingPool(root, this._ringGeometry, 24);

    this._beamGeometry = new THREE.PlaneGeometry(1, 1);
    this._geometries.push(this._beamGeometry);
    this._beams = new BeamPool(root, this._beamGeometry, 16);

    this._nukes = new NuclearBlastPool(root, this, 2);

    // --- transient point lights (always mounted so shaders never recompile) --
    this._lights = [];
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xffb070, 0, 12, 2);
      light.castShadow = false;
      light.visible = true;
      root.add(light);
      this._lights.push({
        light,
        life: 0,
        dur: 1,
        peak: 0,
        x: 0,
        y: 0,
        z: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }

    // --- surface response tables -------------------------------------------
    this._surfaces = {
      sand: {
        dust: [0.7, 0.58, 0.41],
        dust2: [0.5, 0.39, 0.24],
        chip: [0.42, 0.3, 0.17],
        chips: 2,
        sparks: 0,
        puffs: 8,
        puffSize: 0.5,
        glint: false,
        decal: 'sand',
        decalSize: 0.34,
      },
      stone: {
        dust: [0.62, 0.56, 0.48],
        dust2: [0.43, 0.39, 0.33],
        chip: [0.36, 0.33, 0.29],
        chips: 4,
        sparks: 7,
        puffs: 6,
        puffSize: 0.44,
        glint: true,
        decal: 'stone',
        decalSize: 0.27,
      },
      metal: {
        dust: [0.5, 0.48, 0.45],
        dust2: [0.34, 0.33, 0.3],
        chip: [0.52, 0.52, 0.54],
        chips: 3,
        sparks: 15,
        puffs: 3,
        puffSize: 0.34,
        glint: true,
        decal: 'metal',
        decalSize: 0.17,
      },
      wood: {
        dust: [0.6, 0.48, 0.32],
        dust2: [0.43, 0.31, 0.19],
        chip: [0.36, 0.25, 0.14],
        chips: 5,
        sparks: 0,
        puffs: 4,
        puffSize: 0.4,
        glint: false,
        decal: 'wood',
        decalSize: 0.3,
      },
      fabric: {
        dust: [0.68, 0.62, 0.5],
        dust2: [0.5, 0.45, 0.36],
        chip: [0.48, 0.42, 0.31],
        chips: 0,
        sparks: 0,
        puffs: 3,
        puffSize: 0.36,
        glint: false,
        decal: 'fabric',
        decalSize: 0.26,
      },
    };

    this._surfaceAliases = {
      sand: 'sand',
      desert: 'sand',
      dirt: 'sand',
      stone: 'stone',
      concrete: 'stone',
      rock: 'stone',
      adobe: 'stone',
      metal: 'metal',
      steel: 'metal',
      wood: 'wood',
      crate: 'wood',
      fabric: 'fabric',
      cloth: 'fabric',
      canvas: 'fabric',
      robot: 'metal',
    };

    // Authored sRGB particle colors -> linear: the renderer is linear-space and
    // these particles are unlit, so decoding keeps dust/smoke physically plausible.
    for (const key in this._surfaces) {
      const s = this._surfaces[key];
      s.dust = s.dust.map(srgbToLinear);
      s.dust2 = s.dust2.map(srgbToLinear);
      s.chip = s.chip.map(srgbToLinear);
    }
  }

  // -- construction helpers -------------------------------------------------

  _makePool(root, options) {
    const pool = new BillboardPool(root, options);
    return pool;
  }

  _createDecalMaterials() {
    const kinds = ['sand', 'stone', 'metal', 'wood', 'fabric'];
    const out = {};
    for (let k = 0; k < kinds.length; k++) {
      const kind = kinds[k];
      const list = [];
      for (let v = 0; v < 4; v++) {
        const texture = makeDecalTexture(kind, 101 + k * 37 + v * 11, 128);
        this._ownedTextures.push(texture);
        const material = new THREE.MeshLambertMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          depthTest: true,
          alphaTest: 0.008,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -8,
          side: THREE.FrontSide,
        });
        this._materials.push(material);
        list.push(material);
      }
      out[kind] = list;
    }
    const scorchList = [];
    for (let v = 0; v < 2; v++) {
      const texture = makeScorchTexture(256, 61 + v * 29);
      this._ownedTextures.push(texture);
      const material = new THREE.MeshLambertMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        alphaTest: 0.008,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -8,
        side: THREE.FrontSide,
      });
      this._materials.push(material);
      scorchList.push(material);
    }
    out.scorch = scorchList;
    return out;
  }

  _applySceneFog() {
    const fog = this.scene ? this.scene.fog : null;
    if (fog && fog.color && fog.color.isColor) {
      this._fogColor.copy(fog.color);
      if (fog.isFogExp2 && isNum(fog.density)) {
        this._fogDensity = fog.density;
      } else if (isNum(fog.far)) {
        this._fogDensity = 1.1 / Math.max(1, fog.far);
      }
    }
  }

  _syncFogUniforms() {
    const density = this._fogDensity;
    const color = this._fogColor;
    const pools = [this._glow, this._fire, this._smoke, this._star, this._starVM, this._cone];
    for (let i = 0; i < pools.length; i++) {
      const uniforms = pools[i].material.uniforms;
      uniforms.uFogDensity.value = density;
      uniforms.uFogColor.value.copy(color);
    }
    if (this._tracers) {
      this._tracers.material.uniforms.uFogDensity.value = density;
      this._tracers.material.uniforms.uFogColor.value.copy(color);
    }
  }

  // -- tiny helpers ---------------------------------------------------------

  _tint(hex) {
    const value = isNum(hex) ? hex | 0 : 0xffffff;
    this._tr = ((value >> 16) & 0xff) / 255;
    this._tg = ((value >> 8) & 0xff) / 255;
    this._tb = (value & 0xff) / 255;
  }

  /** View-space angle of a direction, used to rotate elongated billboards. */
  _screenAngle(dx, dy, dz) {
    const camera = this.camera;
    if (!camera) return rand(0, TAU);
    const e = camera.matrixWorld.elements;
    const sx = dx * e[0] + dy * e[1] + dz * e[2];
    const sy = dx * e[4] + dy * e[5] + dz * e[6];
    const l2 = sx * sx + sy * sy;
    if (l2 < 1e-7) return rand(0, TAU);
    return Math.atan2(sy, sx) - HALF_PI;
  }

  _cameraForward(out) {
    const camera = this.camera;
    if (!camera) {
      out.set(0, 0, -1);
      return out;
    }
    const e = camera.matrixWorld.elements;
    out.set(-e[8], -e[9], -e[10]);
    if (out.lengthSq() < 1e-8) out.set(0, 0, -1);
    return out.normalize();
  }

  _flashAt(x, y, z, size, r, g, b, life, alpha) {
    const rot = rand(0, TAU);
    this._star.spawn(x, y, z, 0, 0, 0, size, size * 1.12, size, size * 1.12, life, r, g, b, alpha, 0, 0, rot, rand(-1.6, 1.6));
  }

  _flashLight(x, y, z, r, g, b, peak, distance, life) {
    let target = null;
    let shortest = Infinity;
    for (let i = 0; i < this._lights.length; i++) {
      const slot = this._lights[i];
      if (slot.life <= 0) {
        target = slot;
        break;
      }
      if (slot.life < shortest) {
        shortest = slot.life;
        target = slot;
      }
    }
    if (!target) return;
    target.life = life;
    target.dur = life;
    target.peak = peak;
    target.x = x;
    target.y = y;
    target.z = z;
    target.r = r;
    target.g = g;
    target.b = b;
    target.light.position.set(x, y, z);
    target.light.distance = distance;
    target.light.color.setRGB(r, g, b);
  }

  _updateLights(dt) {
    for (let i = 0; i < this._lights.length; i++) {
      const slot = this._lights[i];
      if (slot.life <= 0) {
        if (slot.light.intensity !== 0) slot.light.intensity = 0;
        continue;
      }
      slot.life -= dt;
      if (slot.life <= 0) {
        slot.life = 0;
        slot.light.intensity = 0;
        continue;
      }
      const t = 1 - slot.life / slot.dur;
      const decay = (1 - t) * (1 - t);
      const flicker = 0.9 + 0.1 * Math.sin(this._time * 120 + i * 2.1);
      slot.light.intensity = slot.peak * decay * flicker;
    }
  }

  // -- update ---------------------------------------------------------------

  update(dt, elapsed) {
    if (this._disposed) return;
    let step = num(dt, 0);
    if (step < 0) step = 0;
    if (step > 0.1) step = 0.1;
    this._time = isNum(elapsed) ? elapsed : this._time + step;

    this._applySceneFog();
    this._syncFogUniforms();

    this._glow.update(step);
    this._fire.update(step);
    this._smoke.update(step);
    this._star.update(step);
    this._starVM.update(step);
    this._cone.update(step);
    this._tracers.update(step, this.camera);
    this._decals.update(step);
    this._scorches.update(step);
    this._debris.update(step);
    this._casings.update(step);
    this._rings.update(step, this.camera);
    this._beams.update(step, this.camera);
    this._nukes.update(step);
    this._updateLights(step);
  }

  // -- muzzle flash ---------------------------------------------------------

  muzzleFlash(position, direction, options) {
    const opts = options || EMPTY;
    if (!isPoint(position)) return;
    const scale = clamp(num(opts.scale, 1), 0.05, 8);
    this._tint(opts.color === undefined ? 0xffb45a : opts.color);
    const cr = this._tr;
    const cg = this._tg;
    const cb = this._tb;
    const viewmodel = opts.viewmodel === true;

    let px = position.x;
    let py = position.y;
    let pz = position.z;
    let dx = direction && isNum(direction.x) ? direction.x : 0;
    let dy = direction && isNum(direction.y) ? direction.y : 0;
    let dz = direction && isNum(direction.z) ? direction.z : 0;

    // Late-bound camera math so integration works even if the player module
    // hasn't refreshed the camera yet this frame.
    const camera = this.camera;
    if (viewmodel && camera) {
      const camPos = camera.position;
      const dist = Math.hypot(px - camPos.x, py - camPos.y, pz - camPos.z);
      const mag = Math.hypot(px, py, pz);
      if (mag < 2.5 && dist > 2.5) {
        // Clearly camera-local coordinates: convert to world space.
        _vA.set(px, py, pz).applyMatrix4(camera.matrixWorld);
        px = _vA.x;
        py = _vA.y;
        pz = _vA.z;
        _vB.set(dx, dy, dz).transformDirection(camera.matrixWorld);
        dx = _vB.x;
        dy = _vB.y;
        dz = _vB.z;
      }
    }

    let dl = Math.hypot(dx, dy, dz);
    if (!(dl > 1e-5)) {
      this._cameraForward(_vA);
      dx = _vA.x;
      dy = _vA.y;
      dz = _vA.z;
      dl = 1;
    }
    dx /= dl;
    dy /= dl;
    dz /= dl;

    const rich = this._q.rich;
    const density = this._q.density;

    // --- star layers --------------------------------------------------------
    const starSize = 0.38 * scale;
    this._starStar(px, py, pz, starSize, cr * 2.0, cg * 1.7, cb * 1.25, 0.86, 0.055, viewmodel);
    this._starStar(
      px + dx * 0.015,
      py + dy * 0.015,
      pz + dz * 0.015,
      starSize * 0.46,
      cr * 1.6 + 1.9,
      cg * 1.6 + 1.7,
      cb * 1.6 + 1.4,
      1,
      0.05,
      viewmodel,
    );
    if (rich) {
      this._starStar(
        px + dx * 0.02,
        py + dy * 0.02,
        pz + dz * 0.02,
        starSize * 1.5,
        cr * 0.9,
        cg * 0.82,
        cb * 0.72,
        0.24,
        0.09,
        viewmodel,
      );
    }

    // --- soft glow ----------------------------------------------------------
    const glowSize = (viewmodel ? 0.32 : 0.28) * scale;
    this._glow.spawn(
      px,
      py,
      pz,
      dx * 1.5,
      dy * 1.5,
      dz * 1.5,
      glowSize,
      glowSize * 1.4,
      glowSize,
      glowSize * 1.4,
      0.07,
      cr * 1.2,
      cg * 1.0,
      cb * 0.78,
      0.7,
      2,
      0,
      rand(0, TAU),
      0,
    );

    // --- forward cone -------------------------------------------------------
    const coneLen = (viewmodel ? 0.6 : 0.95) * scale;
    const coneWidth = (viewmodel ? 0.3 : 0.38) * scale;
    const coneRot = this._screenAngle(dx, dy, dz);
    this._cone.spawn(
      px + dx * coneLen * 0.5,
      py + dy * coneLen * 0.5,
      pz + dz * coneLen * 0.5,
      dx * 2.4,
      dy * 2.4,
      dz * 2.4,
      coneWidth,
      coneWidth * 1.25,
      coneLen,
      coneLen * 1.55,
      0.055,
      cr * 1.25,
      cg * 0.98,
      cb * 0.68,
      0.8,
      0,
      0,
      coneRot,
      0,
    );

    // --- burning powder plume ----------------------------------------------
    const plume = this._q.rich ? 3 : 2;
    for (let i = 0; i < plume; i++) {
      const sp = rand(1.6, 4.6) * scale;
      const sx = dx * sp + rand(-0.9, 0.9);
      const sy = dy * sp + rand(-0.4, 1.1);
      const sz = dz * sp + rand(-0.9, 0.9);
      const life = rand(0.05, 0.12);
      this._fire.spawn(
        px + dx * 0.12 * scale,
        py + dy * 0.12 * scale,
        pz + dz * 0.12 * scale,
        sx,
        sy,
        sz,
        rand(0.14, 0.26) * scale,
        rand(0.34, 0.62) * scale,
        rand(0.14, 0.26) * scale,
        rand(0.34, 0.62) * scale,
        life,
        cr * 2.2,
        cg * 1.7,
        cb * 1.1,
        0.95,
        3,
        -1,
        rand(0, TAU),
        rand(-2, 2),
      );
    }

    // --- wisp of smoke ------------------------------------------------------
    if (density > 0.55) {
      const wisp = rand(0.09, 0.15) * scale;
      this._smoke.spawn(
        px + dx * 0.1,
        py + dy * 0.1,
        pz + dz * 0.1,
        dx * 0.45 + rand(-0.15, 0.15),
        dy * 0.45 + rand(0.1, 0.4),
        dz * 0.45 + rand(-0.15, 0.15),
        wisp,
        wisp * 4.2,
        wisp,
        wisp * 4.2,
        rand(0.3, 0.55),
        0.55,
        0.5,
        0.42,
        0.24,
        1.6,
        -0.5,
        rand(0, TAU),
        rand(-0.9, 0.9),
      );
    }

    // --- light --------------------------------------------------------------
    if (!viewmodel && this._q.rich) {
      this._flashLight(px + dx * 0.1, py + dy * 0.1, pz + dz * 0.1, cr, cg * 0.92, cb * 0.8, 18 * scale, 7 * scale, 0.07);
    }
  }

  /** Muzzle star helper — routes to the viewmodel (depthTest-off) system when needed. */
  _starStar(x, y, z, size, r, g, b, alpha, life, viewmodel) {
    const pool = viewmodel ? this._starVM : this._star;
    const rot = rand(0, TAU);
    pool.spawn(
      x,
      y,
      z,
      0,
      0,
      0,
      size,
      size * 1.15,
      size,
      size * 1.15,
      life,
      r,
      g,
      b,
      alpha,
      0,
      0,
      rot,
      rand(-2.5, 2.5),
    );
  }

  // -- tracers --------------------------------------------------------------

  tracer(from, to, options) {
    const opts = options || EMPTY;
    if (!isPoint(from) || !isPoint(to)) return;
    let ax = from.x;
    let ay = from.y;
    let az = from.z;
    const bx = to.x;
    const by = to.y;
    const bz = to.z;
    let dx = bx - ax;
    let dy = by - ay;
    let dz = bz - az;
    let dist = Math.hypot(dx, dy, dz);
    if (!(dist > 0.05) || !Number.isFinite(dist)) {
      // Degenerate trace (zero distance / invalid): still pop a tiny spark so the
      // shot has feedback instead of silently doing nothing.
      this._glow.spawn(ax, ay, az, 0, 0, 0, 0.09, 0.14, 0.09, 0.14, 0.06, 2.2, 1.8, 1.2, 0.8, 0, 0, rand(0, TAU), 0);
      return;
    }
    if (dist > 320) {
      // Clamp absurd shots (bad maths upstream) but keep the visual.
      const k = 320 / dist;
      dx *= k;
      dy *= k;
      dz *= k;
      dist = 320;
    }
    dx /= dist;
    dy /= dist;
    dz /= dist;
    const width = clamp(num(opts.width, 0.042), 0.004, 0.35);
    const duration = clamp(num(opts.duration, 0.07), 0.015, 0.5);
    this._tint(opts.color === undefined ? 0xffd28a : opts.color);
    const hdr = 2.7;
    const r = this._tr * hdr;
    const g = this._tg * hdr;
    const b = this._tb * hdr;
    this._tracers.spawn(ax, ay, az, bx, by, bz, dist, dx, dy, dz, r, g, b, width, duration, 0.62);

    // Hot halo at the impact end so body shots read even without an impact decal.
    this._glow.spawn(bx, by, bz, 0, 0, 0, 0.2, 0.36, 0.2, 0.36, 0.055, r * 1.1, g * 1.05, b * 0.95, 0.85, 0, 0, rand(0, TAU), 0);
  }

  // -- impacts --------------------------------------------------------------

  impact(point, normal, options) {
    const opts = options || EMPTY;
    if (!isPoint(point)) return;
    const px = point.x;
    const py = point.y;
    const pz = point.z;
    const scale = clamp(num(opts.scale, 1), 0.12, 6);

    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (normal && isNum(normal.x) && isNum(normal.y) && isNum(normal.z)) {
      const l = Math.hypot(normal.x, normal.y, normal.z);
      if (l > 1e-5) {
        nx = normal.x / l;
        ny = normal.y / l;
        nz = normal.z / l;
      }
    }

    let surface = typeof opts.surface === 'string' ? opts.surface.toLowerCase() : 'stone';
    surface = this._surfaceAliases[surface] || 'stone';
    const S = this._surfaces[surface];
    const density = this._q.density;
    const rich = this._q.rich;

    // Decal (world-space mark, oriented along the surface normal).
    if (opts.decal !== false) {
      // Robot combat calls impact() on moving hitboxes with surface 'metal'; a
      // world-space decal must not linger there, so metal marks are short-lived.
      const decalLife = surface === 'metal' ? 2.2 : 32;
      this._decals.place(
        px,
        py,
        pz,
        nx,
        ny,
        nz,
        S.decal,
        S.decalSize * scale,
        rand(0, TAU),
        decalLife,
        this._q.decals,
      );
    }

    // Dust / debris puffs.
    const puffs = Math.max(1, Math.round(S.puffs * density * (0.55 + 0.55 * scale)));
    for (let i = 0; i < puffs; i++) {
      let dx = rand(-1, 1);
      let dy = rand(-1, 1);
      let dz = rand(-1, 1);
      let l = Math.hypot(dx, dy, dz) || 1;
      dx /= l;
      dy /= l;
      dz /= l;
      const dot = dx * nx + dy * ny + dz * nz;
      if (dot < 0) {
        dx -= 2 * dot * nx;
        dy -= 2 * dot * ny;
        dz -= 2 * dot * nz;
      }
      dx += nx * 0.5;
      dy += ny * 0.5 + 0.18;
      dz += nz * 0.5;
      l = Math.hypot(dx, dy, dz) || 1;
      dx /= l;
      dy /= l;
      dz /= l;
      const sp = rand(0.6, 2.6) * scale;
      const size = rand(0.26, 0.56) * S.puffSize * scale;
      const warm = rand(0.85, 1.15);
      const useDust2 = i % 3 === 0;
      const cr = (useDust2 ? S.dust2[0] : S.dust[0]) * warm;
      const cg = (useDust2 ? S.dust2[1] : S.dust[1]) * warm;
      const cb = (useDust2 ? S.dust2[2] : S.dust[2]) * warm;
      this._smoke.spawn(
        px + nx * 0.03 + rand(-0.04, 0.04),
        py + ny * 0.03 + rand(-0.04, 0.04),
        pz + nz * 0.03 + rand(-0.04, 0.04),
        dx * sp,
        dy * sp,
        dz * sp,
        size,
        size * rand(2.8, 5.2),
        size,
        size * rand(2.8, 5.2),
        rand(0.45, 1.1),
        cr,
        cg,
        cb,
        rand(0.45, 0.8),
        rand(1.6, 3.2),
        -0.35,
        rand(0, TAU),
        rand(-1.1, 1.1),
      );
    }

    // Ground impacts get a low, horizontal dust wash so the hit is readable.
    if (ny > 0.55 && scale > 0.4) {
      for (let i = 0; i < 2; i++) {
        const ang = rand(0, TAU);
        const size = rand(0.3, 0.62) * scale;
        const warm = rand(0.9, 1.1);
        this._smoke.spawn(
          px + Math.cos(ang) * 0.1 * scale,
          py + 0.04,
          pz + Math.sin(ang) * 0.1 * scale,
          Math.cos(ang) * rand(0.9, 2.2) * scale,
          rand(0.1, 0.5) * scale,
          Math.sin(ang) * rand(0.9, 2.2) * scale,
          size,
          size * rand(3.0, 4.6),
          size,
          size * rand(3.0, 4.6),
          rand(0.6, 1.2),
          S.dust[0] * warm,
          S.dust[1] * warm,
          S.dust[2] * warm,
          rand(0.3, 0.5),
          1.8,
          -0.15,
          rand(0, TAU),
          rand(-0.6, 0.6),
        );
      }
    }

    // Hard-surface sparks + glint.
    if (S.sparks > 0) {
      const sparkColor = surface === 'metal' ? 0xffd48a : 0xffa648;
      this._sparksAt(px, py, pz, nx, ny, nz, Math.round(S.sparks * density), sparkColor, surface === 'metal' ? 8.5 : 5.5, scale);
    }
    if (S.glint) {
      this._flashAt(
        px + nx * 0.03,
        py + ny * 0.03,
        pz + nz * 0.03,
        0.2 * scale,
        2.5,
        2.0,
        1.5,
        0.05,
        0.85,
      );
    }

    // Chips / splinters.
    if (S.chips > 0 && (rich || Math.random() < 0.7)) {
      const count = Math.max(1, Math.round(S.chips * density * (0.6 + 0.4 * scale)));
      for (let i = 0; i < count; i++) {
        let dx = rand(-1, 1);
        let dy = rand(-1, 1);
        let dz = rand(-1, 1);
        let l = Math.hypot(dx, dy, dz) || 1;
        dx /= l;
        dy /= l;
        dz /= l;
        const dot = dx * nx + dy * ny + dz * nz;
        if (dot < 0) {
          dx -= 2 * dot * nx;
          dy -= 2 * dot * ny;
          dz -= 2 * dot * nz;
        }
        dx = dx * 0.65 + nx * 0.9;
        dy = dy * 0.65 + ny * 0.9 + 0.35;
        dz = dz * 0.65 + nz * 0.9;
        l = Math.hypot(dx, dy, dz) || 1;
        const sp = rand(1.4, 3.6) * scale;
        const s = rand(0.25, 0.75) * scale;
        const tint = rand(0.82, 1.2);
        let sx = s;
        let sy = s;
        let sz = s;
        if (surface === 'wood') {
          sx = s * rand(0.9, 1.5);
          sy = s * rand(0.35, 0.75);
          sz = s * rand(0.25, 0.5);
        } else if (surface === 'stone' || surface === 'sand') {
          sx = s * rand(0.6, 1.2);
          sy = s * rand(0.5, 1.1);
          sz = s * rand(0.6, 1.2);
        } else {
          sx = s * rand(0.5, 1.1);
          sy = s * rand(0.3, 0.7);
          sz = s * rand(0.5, 1.1);
        }
        this._debris.spawn(
          px + nx * 0.04 + rand(-0.03, 0.03),
          py + ny * 0.04 + rand(-0.03, 0.03),
          pz + nz * 0.04 + rand(-0.03, 0.03),
          (dx / l) * sp,
          (dy / l) * sp,
          (dz / l) * sp,
          sx,
          sy,
          sz,
          S.chip[0] * tint,
          S.chip[1] * tint,
          S.chip[2] * tint,
          rand(0.9, 1.8),
          rand(6, 18),
        );
      }
    }
  }

  // -- sparks ---------------------------------------------------------------

  sparks(point, normal, options) {
    const opts = options || EMPTY;
    if (!isPoint(point)) return;
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (normal && isNum(normal.x) && isNum(normal.y) && isNum(normal.z)) {
      const l = Math.hypot(normal.x, normal.y, normal.z);
      if (l > 1e-5) {
        nx = normal.x / l;
        ny = normal.y / l;
        nz = normal.z / l;
      }
    }
    const count = clamp(num(opts.count, 12), 1, 80);
    const color = opts.color === undefined ? 0xffb040 : opts.color;
    const speed = clamp(num(opts.speed, 6), 0.4, 45);
    const scale = clamp(num(opts.scale, 1), 0.1, 6);
    this._sparksAt(point.x, point.y, point.z, nx, ny, nz, count, color, speed, scale);
  }

  _sparksAt(px, py, pz, nx, ny, nz, count, colorHex, speed, scale) {
    this._tint(colorHex);
    const cr = this._tr * 3.0;
    const cg = this._tg * 2.9;
    const cb = this._tb * 2.8;
    const density = this._q.density;
    const n = Math.max(1, Math.round(count * density));
    for (let i = 0; i < n; i++) {
      let dx = rand(-1, 1);
      let dy = rand(-1, 1);
      let dz = rand(-1, 1);
      let l = Math.hypot(dx, dy, dz) || 1;
      dx /= l;
      dy /= l;
      dz /= l;
      const dot = dx * nx + dy * ny + dz * nz;
      if (dot < 0) {
        dx -= 2 * dot * nx;
        dy -= 2 * dot * ny;
        dz -= 2 * dot * nz;
      }
      dx += nx * 0.45;
      dy += ny * 0.45 + 0.3;
      dz += nz * 0.45;
      l = Math.hypot(dx, dy, dz) || 1;
      dx /= l;
      dy /= l;
      dz /= l;
      const sp = rand(0.4, 1.25) * speed * (0.7 + 0.5 * scale);
      const vx = dx * sp;
      const vy = dy * sp;
      const vz = dz * sp;
      const life = rand(0.1, 0.34);
      const width = rand(0.016, 0.034) * (0.8 + 0.35 * scale);
      const length = clamp(sp * 0.055, 0.06, 0.85);
      const rot = this._screenAngle(vx, vy, vz);
      const warm = rand(0.85, 1.15);
      this._glow.spawn(
        px + nx * 0.02,
        py + ny * 0.02,
        pz + nz * 0.02,
        vx,
        vy,
        vz,
        width,
        width * 0.55,
        length,
        length * 0.7,
        life,
        cr * warm,
        cg * warm,
        cb * warm,
        1,
        1.15,
        14,
        rot,
        0,
      );
      // A couple of hot cores per burst for extra punch.
      if (i % 4 === 0) {
        this._glow.spawn(
          px,
          py,
          pz,
          vx * 0.25,
          vy * 0.25,
          vz * 0.25,
          0.05 * scale,
          0.11 * scale,
          0.05 * scale,
          0.11 * scale,
          rand(0.12, 0.3),
          cr * 1.2,
          cg * 1.15,
          cb * 1.1,
          0.9,
          2,
          6,
          rand(0, TAU),
          0,
        );
      }
    }
    if (n > 0) {
      this._flashAt(px + nx * 0.03, py + ny * 0.03, pz + nz * 0.03, 0.13 * scale, 2.6, 2.1, 1.5, 0.045, 0.8);
    }
  }

  // -- dust burst -----------------------------------------------------------

  dustBurst(position, options) {
    const opts = options || EMPTY;
    if (!isPoint(position)) return;
    const scale = clamp(num(opts.scale, 1), 0.1, 6);
    const count = clamp(Math.round(num(opts.count, 10)), 1, 40);
    const density = this._q.density;
    const n = Math.max(1, Math.round(count * density));
    const px = position.x;
    const py = position.y;
    const pz = position.z;
    for (let i = 0; i < n; i++) {
      const ang = rand(0, TAU);
      const rad = rand(0.05, 0.5) * scale;
      const ox = Math.cos(ang) * rad;
      const oz = Math.sin(ang) * rad;
      const out = rand(0.6, 2.4) * scale;
      const size = rand(0.24, 0.58) * scale;
      const warm = rand(0.85, 1.15);
      this._smoke.spawn(
        px + ox,
        py + rand(0.02, 0.16) * scale,
        pz + oz,
        Math.cos(ang) * out,
        rand(0.15, 0.9) * scale,
        Math.sin(ang) * out,
        size,
        size * rand(2.4, 4.4),
        size,
        size * rand(2.4, 4.4),
        rand(0.55, 1.3),
        DUST_SAND[0] * warm,
        DUST_SAND[1] * warm,
        DUST_SAND[2] * warm,
        rand(0.34, 0.6),
        rand(1.6, 2.8),
        -0.35,
        rand(0, TAU),
        rand(-0.8, 0.8),
      );
    }
    if (this._q.rich && scale > 0.6) {
      const chip = this._surfaces.sand.chip;
      for (let i = 0; i < 2; i++) {
        this._debris.spawn(
          px + rand(-0.25, 0.25) * scale,
          py + rand(0.02, 0.12),
          pz + rand(-0.25, 0.25) * scale,
          rand(-1.2, 1.2),
          rand(0.6, 1.8),
          rand(-1.2, 1.2),
          0.05 * scale,
          0.04 * scale,
          0.05 * scale,
          chip[0],
          chip[1],
          chip[2],
          rand(0.5, 0.9),
          rand(4, 10),
        );
      }
    }
  }

  /** Small dust kick for footsteps / landings (extra convenience API). */
  footstepDust(position, scale = 1) {
    if (!isPoint(position)) return;
    const s = clamp(num(scale, 1), 0.2, 3);
    const px = position.x;
    const py = position.y;
    const pz = position.z;
    const n = this._q.rich ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const ang = rand(0, TAU);
      const size = rand(0.09, 0.17) * s;
      this._smoke.spawn(
        px + Math.cos(ang) * rand(0.04, 0.2) * s,
        py + rand(0.01, 0.06),
        pz + Math.sin(ang) * rand(0.04, 0.2) * s,
        Math.cos(ang) * rand(0.25, 0.9) * s,
        rand(0.1, 0.45) * s,
        Math.sin(ang) * rand(0.25, 0.9) * s,
        size,
        size * rand(2.2, 3.4),
        size,
        size * rand(2.2, 3.4),
        rand(0.35, 0.7),
        DUST_SAND_DARK[0],
        DUST_SAND_DARK[1],
        DUST_SAND_DARK[2],
        0.32,
        2.2,
        -0.2,
        rand(0, TAU),
        rand(-0.6, 0.6),
      );
    }
  }

  // -- explosion ------------------------------------------------------------

  explosion(position, options) {
    const opts = options || EMPTY;
    if (!isPoint(position)) return;
    const scale = clamp(num(opts.scale, 1), 0.35, 5);
    this._tint(opts.color === undefined ? 0xff7a2f : opts.color);
    const cr = this._tr;
    const cg = this._tg;
    const cb = this._tb;
    const px = position.x;
    const py = position.y;
    const pz = position.z;
    const density = this._q.density;
    const rich = this._q.rich;

    // Enemies pass their chassis tint (cyan/orange) as the explosion color. Keep
    // the fireball readable as fire, using the tint mostly for rings / light.
    const fireR = cr * 0.28 + 0.72;
    const fireG = cg * 0.28 + 0.396;
    const fireB = cb * 0.28 + 0.144;

    // Core flash.
    this._flashAt(px, py + 0.25 * scale, pz, 1.6 * scale, fireR * 1.7, fireG * 1.45, fireB * 1.05, 0.075, 0.7);
    this._flashAt(px, py + 0.3 * scale, pz, 2.6 * scale, cr * 0.7, cg * 0.4, cb * 0.19, 0.12, 0.18);
    if (rich) {
      this._flashAt(px + rand(-0.4, 0.4) * scale, py + rand(0, 0.7) * scale, pz + rand(-0.4, 0.4) * scale, 1.4 * scale, 1.9, 1.2, 0.55, 0.17, 0.42);
    }

    // Fireball lobes.
    const fireCount = Math.max(6, Math.round(13 * scale * density));
    for (let i = 0; i < fireCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(-0.25, 1);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const dx = Math.cos(ang) * horiz;
      const dy = up;
      const dz = Math.sin(ang) * horiz;
      const sp = rand(1.4, 6.5) * scale;
      const s0 = rand(0.45, 1.15) * scale;
      const s1 = s0 * rand(1.8, 3.6);
      const hot = rand(0.72, 1.15);
      this._fire.spawn(
        px + dx * rand(0, 0.5) * scale,
        py + 0.25 * scale + dy * rand(0, 0.5) * scale,
        pz + dz * rand(0, 0.5) * scale,
        dx * sp,
        dy * sp + rand(0.4, 2.4) * scale,
        dz * sp,
        s0,
        s1,
        s0,
        s1,
        rand(0.3, 0.78),
        fireR * 0.92 * hot + 0.18,
        fireG * 0.66 * hot + 0.08,
        fireB * 0.46 * hot + 0.02,
        0.95,
        1.9,
        -2.2,
        rand(0, TAU),
        rand(-1.8, 1.8),
      );
    }

    // Ember shower.
    const emberCount = Math.max(8, Math.round(24 * scale * density));
    for (let i = 0; i < emberCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(-0.15, 1);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const dx = Math.cos(ang) * horiz;
      const dy = up;
      const dz = Math.sin(ang) * horiz;
      const sp = rand(3, 13) * scale;
      const life = rand(0.45, 1.5);
      const size = rand(0.04, 0.13) * scale;
      const rot = this._screenAngle(dx * sp, dy * sp, dz * sp);
      const warm = rand(0.75, 1.15);
      this._glow.spawn(
        px,
        py + 0.2 * scale,
        pz,
        dx * sp,
        dy * sp + rand(1, 4) * scale,
        dz * sp,
        size,
        size * 0.55,
        size * rand(1.2, 2.6),
        size * rand(0.7, 1.3),
        life,
        (fireR * 1.25 + 0.22) * warm,
        (fireG * 1.0 + 0.14) * warm,
        (fireB * 0.7 + 0.05) * warm,
        1,
        0.5,
        9.5,
        rot,
        0,
      );
    }

    // Smoke column.
    const smokeCount = Math.max(7, Math.round(16 * scale * density));
    for (let i = 0; i < smokeCount; i++) {
      const ang = rand(0, TAU);
      const rad = rand(0.1, 0.85) * scale;
      const shade = rand(0.55, 1.3);
      const warm = rand(0.95, 1.05);
      const s0 = rand(0.9, 2.0) * scale;
      const s1 = s0 * rand(1.9, 3.4);
      this._smoke.spawn(
        px + Math.cos(ang) * rad,
        py + rand(0.15, 1.2) * scale,
        pz + Math.sin(ang) * rad,
        Math.cos(ang) * rand(0.4, 2.4) * scale,
        rand(1.0, 3.2) * scale,
        Math.sin(ang) * rand(0.4, 2.4) * scale,
        s0,
        s1,
        s0,
        s1,
        rand(1.1, 2.6),
        SMOKE_DARK[0] * shade * warm,
        SMOKE_DARK[1] * shade * warm,
        SMOKE_DARK[2] * shade * warm,
        rand(0.62, 0.92),
        1.7,
        -0.85,
        rand(0, TAU),
        rand(-0.9, 0.9),
      );
    }

    // Low sand/dust wash near the ground.
    const wash = Math.max(3, Math.round(6 * scale * density));
    for (let i = 0; i < wash; i++) {
      const ang = rand(0, TAU);
      const rad = rand(0.3, 1.3) * scale;
      const size = rand(0.3, 0.75) * scale;
      this._smoke.spawn(
        px + Math.cos(ang) * rad,
        py + rand(0.02, 0.3) * scale,
        pz + Math.sin(ang) * rad,
        Math.cos(ang) * rand(1.4, 3.6) * scale,
        rand(0.2, 1.1) * scale,
        Math.sin(ang) * rand(1.4, 3.6) * scale,
        size,
        size * rand(2.6, 4.2),
        size,
        size * rand(2.6, 4.2),
        rand(0.6, 1.4),
        DUST_SAND[0] * 0.9,
        DUST_SAND[1] * 0.9,
        DUST_SAND[2] * 0.9,
        rand(0.42, 0.62),
        1.5,
        -0.2,
        rand(0, TAU),
        rand(-0.7, 0.7),
      );
    }

    // Debris chunks.
    const debrisCount = Math.max(4, Math.round(9 * scale * density));
    for (let i = 0; i < debrisCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(0.2, 1);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const sp = rand(3, 9) * scale;
      const s = rand(0.35, 1.1) * scale;
      const metal = Math.random() < 0.55;
      const tint = rand(0.85, 1.15);
      const base = metal ? CHUNK_CHAR : CHUNK_RUST;
      this._debris.spawn(
        px + rand(-0.2, 0.2) * scale,
        py + 0.3 * scale + rand(0, 0.5) * scale,
        pz + rand(-0.2, 0.2) * scale,
        Math.cos(ang) * horiz * sp,
        up * sp + rand(1, 3) * scale,
        Math.sin(ang) * horiz * sp,
        s * rand(0.7, 1.4),
        s * rand(0.4, 1.0),
        s * rand(0.7, 1.3),
        base[0] * tint,
        base[1] * tint,
        base[2] * tint,
        rand(2.2, 4.0),
        rand(6, 16),
      );
    }

    // Shockwaves: camera-facing air ring + flat ground dust ring.
    const groundY = this._resolveGroundY(px, py, pz, Math.max(4, scale * 2.5));
    this._rings.spawn(px, py + 0.3 * scale, pz, 0.35 * scale, 4.4 * scale, 0.3, cr * 1.15, cg * 0.72, cb * 0.4, 0.7, false, rand(0, TAU));
    this._rings.spawn(px, groundY + 0.02, pz, 0.4 * scale, 5.6 * scale, 0.62, 0.5, 0.37, 0.21, 0.4, true, rand(0, TAU));
    if (rich) {
      this._rings.spawn(px, py + 0.1 * scale, pz, 0.2 * scale, 2.7 * scale, 0.2, 0.9, 0.66, 0.42, 0.36, false, rand(0, TAU));
    }

    // Surface-clipped scorch mark (attaches strictly to actual ground/object faces).
    this._placeExplosionScorch(px, py, pz, rand(1.5, 2.1) * scale, 55, opts);

    // Flash light.
    this._flashLight(px, py + 0.5 * scale, pz, cr * 1.15, cg * 0.95, cb * 0.8, 140 * scale * scale + 25, 18 * scale, 0.34);
  }

  /** Cache the flat list of solid static world meshes eligible for scorch projection. */
  _collectScorchTargets() {
    const world = this.world;
    const collide = world && Array.isArray(world.collideMeshes) ? world.collideMeshes : null;
    if (!collide || collide.length === 0) return null;
    if (this._scorchTargets && this._scorchTargetsWorld === world && this._scorchTargetsSourceLen === collide.length) {
      return this._scorchTargets;
    }
    const list = [];
    const seen = new Set();
    const visit = (obj) => {
      if (!obj || seen.has(obj)) return;
      seen.add(obj);
      if (obj.isMesh) {
        if (isScorchableMesh(obj)) list.push(obj);
        return;
      }
      if (obj.children && obj.children.length) {
        for (let i = 0; i < obj.children.length; i++) visit(obj.children[i]);
      }
    };
    for (let i = 0; i < collide.length; i++) visit(collide[i]);
    // Keep ground / terrain meshes first so detailed props never exhaust the triangle cap before the floor.
    list.sort((a, b) => {
      const ag = a.name === 'ground' || a.userData?.surface === 'sand' ? 0 : 1;
      const bg = b.name === 'ground' || b.userData?.surface === 'sand' ? 0 : 1;
      return ag - bg;
    });
    this._scorchTargets = list;
    this._scorchTargetsWorld = world;
    this._scorchTargetsSourceLen = collide.length;
    return list;
  }

  /** Raycast straight down against static solid world surfaces (ground / props / platforms). */
  _raycastStaticDown(px, py, pz, maxDrop) {
    const targets = this._collectScorchTargets();
    if (!targets || targets.length === 0 || !(maxDrop > 0)) return null;
    const startOffset = 0.2;
    _vD.set(px, py + startOffset, pz);
    _ray.set(_vD, _DOWN);
    _ray.near = 0;
    _ray.far = maxDrop + startOffset;
    const hits = _ray.intersectObjects(targets, false);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (!hit || !hit.object || !isScorchableMesh(hit.object)) continue;
      let nx = 0;
      let ny = 1;
      let nz = 0;
      if (hit.face && hit.face.normal) {
        _nMat.getNormalMatrix(hit.object.matrixWorld);
        _vC.copy(hit.face.normal).applyMatrix3(_nMat).normalize();
        if (_vC.y < 0) _vC.negate();
        nx = _vC.x;
        ny = _vC.y;
        nz = _vC.z;
      }
      if (ny < 0.72) continue;
      const drop = Math.max(0, py - hit.point.y);
      if (drop > maxDrop) return null;
      return {
        x: hit.point.x,
        y: hit.point.y,
        z: hit.point.z,
        nx,
        ny,
        nz,
        drop,
      };
    }
    return null;
  }

  /** Resolve real ground Y below an explosion for ground shockwave rings. */
  _resolveGroundY(px, py, pz, maxDrop = 8) {
    const down = this._raycastStaticDown(px, py, pz, maxDrop);
    if (down) return down.y;
    const ghFn = this.world && typeof this.world.groundHeight === 'function' ? this.world.groundHeight : null;
    if (ghFn) {
      const gh = ghFn(px, pz);
      if (isNum(gh) && py - gh >= -0.35 && py - gh <= maxDrop) return gh;
    }
    return py < 1.5 ? 0.02 : py;
  }

  /**
   * Stamp surface-clipped explosion scorch mark(s) strictly onto actual ground
   * or static object triangles. Never floats in mid-air or hangs past ledges.
   */
  _placeExplosionScorch(px, py, pz, size, life, opts) {
    if (opts && opts.scorch === false) return;
    if (!(size > 0.05) || !(life > 0)) return;
    const targets = this._collectScorchTargets();
    const cap = Math.max(4, Math.min(MAX_PROJECTED_SCORCHES, Math.round(this._q.decals * 0.45)));

    if (!targets || targets.length === 0) {
      // Fallback when Effects runs standalone without a world reference:
      // only place a flat ground scorch if the blast is near ground level.
      if (py <= 2.4) {
        this._decals.place(px, 0.025, pz, 0, 1, 0, 'scorch', size, rand(0, TAU), life, this._q.decals);
      }
      return;
    }

    const normal = opts && opts.normal;
    const hasNormal = !!normal && isNum(normal.x) && isNum(normal.y) && isNum(normal.z);
    const surfaceHit = !!(opts && opts.surfaceHit && hasNormal);

    if (surfaceHit) {
      _vA.set(normal.x, normal.y, normal.z);
      const nl = _vA.length();
      if (nl > 1e-5) _vA.divideScalar(nl);
      else _vA.set(0, 1, 0);
      const nx = _vA.x;
      const ny = _vA.y;
      const nz = _vA.z;
      const isVertical = Math.abs(ny) < 0.55;
      const impactSize = isVertical ? Math.min(size, Math.max(2.4, size * 0.72)) : size;
      const depthScale = isVertical ? 0.10 : 0.13;
      this._scorches.place(targets, px, py, pz, nx, ny, nz, impactSize, rand(0, TAU), life, cap, depthScale);

      // Vertical wall/prop blast close to the floor also chars the ground right below.
      if (isVertical) {
        const maxDrop = clamp(size * 0.55, 2.2, 5.5);
        const down = this._raycastStaticDown(px + nx * 0.16, py + 0.08, pz + nz * 0.16, maxDrop);
        if (down) {
          const groundSize = size * clamp(1 - (down.drop / maxDrop) * 0.4, 0.48, 0.95);
          this._scorches.place(targets, down.x, down.y, down.z, down.nx, down.ny, down.nz, groundSize, rand(0, TAU), life, cap, 0.12);
        }
      } else if (ny >= 0.55 && size >= 3.5) {
        // Large detonation atop a crate/ledge also chars the floor underneath if nearby.
        const ghFn = this.world && typeof this.world.groundHeight === 'function' ? this.world.groundHeight : null;
        const baseGroundY = ghFn ? ghFn(px, pz) : 0;
        const drop = py - baseGroundY;
        const maxDrop = clamp(size * 0.55, 2.2, 5.5);
        if (isNum(baseGroundY) && baseGroundY >= -0.05 && drop > 0.45 && drop <= maxDrop) {
          const groundSize = size * clamp(1 - (drop / maxDrop) * 0.35, 0.55, 0.95);
          this._scorches.place(targets, px, baseGroundY, pz, 0, 1, 0, groundSize, rand(0, TAU), life, cap, 0.10);
        }
      }
      return;
    }

    // Entity/robot death or mid-air detonation: project strictly onto the real
    // static surface directly beneath the blast (skip completely if too high).
    const maxDrop = clamp(size * 0.72, 2.4, 6.0);
    const down = this._raycastStaticDown(px, py, pz, maxDrop);
    if (!down) return;
    const heightScale = clamp(1 - (down.drop / maxDrop) * 0.35, 0.52, 1.0);
    this._scorches.place(targets, down.x, down.y, down.z, down.nx, down.ny, down.nz, size * heightScale, rand(0, TAU), life, cap, 0.12);
  }

  /**
   * Rocket motor exhaust plume + billowing smoke trail spawned along each
   * frame's flight segment for RPG projectiles. Uses existing pools only.
   */
  rocketTrail(from, to, options) {
    const opts = options || EMPTY;
    if (!isPoint(from) || !isPoint(to)) return;
    const density = this._q.density;
    const scale = clamp(num(opts.scale, 1), 0.3, 3);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dy, dz);
    const nx = dist > 1e-4 ? dx / dist : 0;
    const ny = dist > 1e-4 ? dy / dist : 0;
    const nz = dist > 1e-4 ? dz / dist : -1;

    // Thruster flame lobe right behind the flying warhead.
    const fireSize = rand(0.24, 0.40) * scale;
    this._fire.spawn(
      to.x - nx * 0.22,
      to.y - ny * 0.22,
      to.z - nz * 0.22,
      -nx * rand(2.2, 5.0) + rand(-0.5, 0.5),
      -ny * rand(2.2, 5.0) + rand(-0.4, 0.6),
      -nz * rand(2.2, 5.0) + rand(-0.5, 0.5),
      fireSize,
      fireSize * 1.8,
      fireSize,
      fireSize * 1.8,
      rand(0.06, 0.13),
      2.3,
      1.35,
      0.55,
      0.95,
      3.0,
      -0.8,
      rand(0, TAU),
      rand(-2.5, 2.5),
    );

    // Dense billowing white-grey rocket exhaust smoke puffs along the flight segment.
    const steps = Math.max(1, Math.min(5, Math.ceil((dist / 0.65) * Math.max(0.55, density))));
    for (let i = 0; i < steps; i++) {
      const f = steps === 1 ? 0.5 : i / (steps - 1);
      const sx = from.x + dx * f + rand(-0.07, 0.07);
      const sy = from.y + dy * f + rand(-0.07, 0.07);
      const sz = from.z + dz * f + rand(-0.07, 0.07);
      const s0 = rand(0.26, 0.44) * scale;
      const shade = rand(0.76, 0.94);
      this._smoke.spawn(
        sx,
        sy,
        sz,
        -nx * rand(0.5, 1.8) + rand(-0.45, 0.45),
        -ny * rand(0.5, 1.8) + rand(0.18, 0.65),
        -nz * rand(0.5, 1.8) + rand(-0.45, 0.45),
        s0,
        s0 * rand(3.6, 5.6),
        s0,
        s0 * rand(3.6, 5.6),
        rand(0.65, 1.35),
        0.72 * shade,
        0.69 * shade,
        0.64 * shade,
        rand(0.36, 0.58),
        1.9,
        -0.45,
        rand(0, TAU),
        rand(-1.2, 1.2),
      );
    }

    // Occasional bright burning motor embers trailing behind the rocket.
    if (this._q.rich || Math.random() < 0.6) {
      const emberSize = rand(0.04, 0.085) * scale;
      this._glow.spawn(
        to.x - nx * 0.25,
        to.y - ny * 0.25,
        to.z - nz * 0.25,
        -nx * rand(4.5, 9.5) + rand(-1.4, 1.4),
        -ny * rand(4.5, 9.5) + rand(-0.8, 1.6),
        -nz * rand(4.5, 9.5) + rand(-1.4, 1.4),
        emberSize,
        emberSize * 0.45,
        emberSize * 2.4,
        emberSize * 1.0,
        rand(0.14, 0.34),
        2.9,
        1.8,
        0.85,
        1.0,
        1.4,
        7.0,
        rand(0, TAU),
        0,
      );
    }
  }

  /**
   * Catastrophic high-yield blast for the single-use RPG-7 warhead:
   * blinding flash core, rising thermal mushroom fireball, triple shockwave
   * rings, massive ember/shrapnel storm, towering dark smoke column, ground
   * dust surge, and wide dynamic explosion light.
   */
  heavyExplosion(position, options) {
    const opts = options || EMPTY;
    if (!isPoint(position)) return;
    const scale = clamp(num(opts.scale, 2.5), 1.0, 4.5);
    const radius = clamp(num(opts.radius, 12.5), 4, 24);
    this._tint(opts.color === undefined ? 0xff6a1a : opts.color);
    const cr = this._tr;
    const cg = this._tg;
    const cb = this._tb;
    const px = position.x;
    const py = position.y;
    const pz = position.z;
    const density = this._q.density;
    const rich = this._q.rich;

    // 1. Blinding thermal white-gold core flash + broad amber halo.
    this._flashAt(px, py + 0.55 * scale, pz, 2.8 * scale, 3.2, 2.45, 1.45, 0.14, 0.95);
    this._flashAt(px, py + 0.7 * scale, pz, 4.8 * scale, cr * 1.45, cg * 0.88, cb * 0.36, 0.24, 0.42);
    if (rich) {
      this._flashAt(px + rand(-0.5, 0.5) * scale, py + 1.2 * scale, pz + rand(-0.5, 0.5) * scale, 2.5 * scale, 2.6, 1.45, 0.55, 0.32, 0.58);
    }

    // 2. Massive fireball core + rising buoyant mushroom fireball cap.
    const fireCount = Math.max(14, Math.round(28 * Math.sqrt(scale) * density));
    for (let i = 0; i < fireCount; i++) {
      const ang = rand(0, TAU);
      const risingCap = i < fireCount * 0.42;
      const up = risingCap ? rand(0.35, 1.0) : rand(-0.18, 0.85);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const dx = Math.cos(ang) * horiz;
      const dy = up;
      const dz = Math.sin(ang) * horiz;
      const sp = (risingCap ? rand(2.5, 7.5) : rand(3.5, 11.5)) * (0.75 + scale * 0.28);
      const s0 = rand(0.75, 1.65) * scale;
      const s1 = s0 * rand(2.2, 4.1);
      const hot = rand(0.8, 1.25);
      this._fire.spawn(
        px + dx * rand(0.1, 0.9) * scale,
        py + 0.35 * scale + dy * rand(0.1, 0.8) * scale,
        pz + dz * rand(0.1, 0.9) * scale,
        dx * sp,
        dy * sp + (risingCap ? rand(2.2, 5.2) : rand(0.6, 2.6)) * scale * 0.5,
        dz * sp,
        s0,
        s1,
        s0,
        s1,
        risingCap ? rand(0.55, 1.25) : rand(0.38, 0.92),
        (cr * 0.35 + 0.92) * hot,
        (cg * 0.35 + 0.54) * hot,
        (cb * 0.25 + 0.22) * hot,
        0.96,
        1.75,
        risingCap ? -3.6 : -2.2,
        rand(0, TAU),
        rand(-2.0, 2.0),
      );
    }

    // 3. Intense high-velocity ember & burning shrapnel storm.
    const emberCount = Math.max(18, Math.round(46 * Math.sqrt(scale) * density));
    for (let i = 0; i < emberCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(-0.08, 1.0);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const dx = Math.cos(ang) * horiz;
      const dy = up;
      const dz = Math.sin(ang) * horiz;
      const sp = rand(6, 24) * (0.7 + scale * 0.25);
      const life = rand(0.55, 1.85);
      const size = rand(0.055, 0.16) * (0.7 + scale * 0.22);
      const rot = this._screenAngle(dx * sp, dy * sp, dz * sp);
      const warm = rand(0.85, 1.25);
      this._glow.spawn(
        px,
        py + 0.3 * scale,
        pz,
        dx * sp,
        dy * sp + rand(2, 6),
        dz * sp,
        size,
        size * 0.5,
        size * rand(1.8, 3.6),
        size * rand(0.8, 1.4),
        life,
        2.3 * warm,
        1.45 * warm,
        0.65 * warm,
        1.0,
        0.55,
        11.0,
        rot,
        0,
      );
    }

    // 4. Towering billowing blast smoke column + mushroom plume.
    const smokeCount = Math.max(12, Math.round(28 * Math.sqrt(scale) * density));
    for (let i = 0; i < smokeCount; i++) {
      const ang = rand(0, TAU);
      const rad = rand(0.25, 1.7) * scale;
      const shade = rand(0.42, 1.05);
      const s0 = rand(1.3, 2.6) * scale;
      const s1 = s0 * rand(2.2, 3.8);
      this._smoke.spawn(
        px + Math.cos(ang) * rad,
        py + rand(0.25, 2.1) * scale,
        pz + Math.sin(ang) * rad,
        Math.cos(ang) * rand(0.9, 4.2) * scale * 0.5,
        rand(2.2, 6.2) * scale * 0.45,
        Math.sin(ang) * rand(0.9, 4.2) * scale * 0.5,
        s0,
        s1,
        s0,
        s1,
        rand(1.6, 3.4),
        SMOKE_DARK[0] * shade,
        SMOKE_DARK[1] * shade,
        SMOKE_DARK[2] * shade,
        rand(0.68, 0.94),
        1.5,
        -1.05,
        rand(0, TAU),
        rand(-0.9, 0.9),
      );
    }

    // 5. Fast-expanding radial sand/dust blast wave near impact surface.
    const wash = Math.max(8, Math.round(16 * Math.sqrt(scale) * density));
    for (let i = 0; i < wash; i++) {
      const ang = rand(0, TAU);
      const rad = rand(0.4, 2.2) * scale;
      const size = rand(0.55, 1.25) * scale;
      this._smoke.spawn(
        px + Math.cos(ang) * rad,
        py + rand(0.05, 0.55),
        pz + Math.sin(ang) * rad,
        Math.cos(ang) * rand(3.5, 9.5) * (0.7 + scale * 0.2),
        rand(0.3, 1.8),
        Math.sin(ang) * rand(3.5, 9.5) * (0.7 + scale * 0.2),
        size,
        size * rand(2.8, 4.5),
        size,
        size * rand(2.8, 4.5),
        rand(0.9, 1.9),
        DUST_SAND[0] * 0.92,
        DUST_SAND[1] * 0.92,
        DUST_SAND[2] * 0.92,
        rand(0.46, 0.68),
        1.6,
        -0.25,
        rand(0, TAU),
        rand(-0.8, 0.8),
      );
    }

    // 6. Heavy tumbling metallic/stone blast debris chunks.
    const debrisCount = Math.max(10, Math.round(20 * Math.sqrt(scale) * density));
    for (let i = 0; i < debrisCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(0.22, 1.0);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const sp = rand(6, 17) * (0.7 + scale * 0.25);
      const s = rand(0.55, 1.55) * (0.75 + scale * 0.2);
      const metal = Math.random() < 0.55;
      const tint = rand(0.85, 1.15);
      const base = metal ? CHUNK_CHAR : CHUNK_RUST;
      this._debris.spawn(
        px + rand(-0.35, 0.35) * scale,
        py + 0.35 * scale + rand(0, 0.7) * scale,
        pz + rand(-0.35, 0.35) * scale,
        Math.cos(ang) * horiz * sp,
        up * sp + rand(2, 5),
        Math.sin(ang) * horiz * sp,
        s * rand(0.7, 1.4),
        s * rand(0.4, 1.0),
        s * rand(0.7, 1.3),
        base[0] * tint,
        base[1] * tint,
        base[2] * tint,
        rand(2.6, 4.6),
        rand(8, 20),
      );
    }

    // 7. Triple expanding shockwave rings matching the true blast radius!
    const ringGroundY = this._resolveGroundY(px, py, pz, Math.max(6, radius * 0.5)) + 0.04;
    this._rings.spawn(px, py + 0.45 * scale, pz, 0.55 * scale, radius * 1.15, 0.28, 2.2, 1.65, 1.05, 0.88, false, rand(0, TAU));
    this._rings.spawn(px, ringGroundY, pz, 0.8 * scale, radius * 1.45, 0.72, 0.72, 0.52, 0.30, 0.58, true, rand(0, TAU));
    this._rings.spawn(px, py + 0.25 * scale, pz, 0.4 * scale, radius * 0.85, 0.46, cr * 1.4, cg * 0.72, cb * 0.35, 0.64, false, rand(0, TAU));

    // 8. Surface-clipped blackened scorch mark + intense HDR flash light.
    this._placeExplosionScorch(px, py, pz, rand(2.8, 3.8) * Math.sqrt(scale), 75, opts);
    this._flashLight(px, py + 0.9 * scale, pz, 1.35, 0.95, 0.55, 420 * (scale / 2.2), Math.max(28, radius * 2.6), 0.62);
  }

  /**
   * Tactical nuclear detonation for the RPG-7 nuclear warhead:
   * blinding white-gold thermal flash, 3D boiling plasma fireball dome,
   * towering rising stem + rolling toroidal mushroom cap, crisp white Wilson
   * atmospheric condensation ring, quad Mach shockwave rings across the full
   * 24m+ blast zone, massive base-surge dust wall, molten shrapnel storm,
   * giant crater scorch decal, and blazing dual HDR dynamic illumination.
   */
  nuclearExplosion(position, options) {
    const opts = options || EMPTY;
    if (!isPoint(position)) return;
    const scale = clamp(num(opts.scale, 3.8), 2.4, 5.2);
    const radius = clamp(num(opts.radius, 22.0), 12, 42);
    const shockDuration = clamp(num(opts.shockDuration, 0.88), 0.25, 2.0);
    this._tint(opts.color === undefined ? 0xff6818 : opts.color);
    const cr = this._tr;
    const cg = this._tg;
    const cb = this._tb;
    const px = position.x;
    const py = position.y;
    const pz = position.z;
    const density = this._q.density;
    const baseGroundY = this._resolveGroundY(px, py, pz, Math.max(8, radius * 0.45));
    const ringGroundY = baseGroundY + 0.05;

    // 1. Spawn the continuous 7.4s 3D mushroom cloud + exact-radius shockwave rig.
    this._nukes.spawn(px, py, pz, scale, radius, shockDuration, baseGroundY);

    // 2. Crisp brief initial detonation flash (tight radius & short duration so
    //    it never white-washes the expanding shockwave dome or mushroom cloud!).
    this._flashAt(px, py + 0.75 * scale, pz, 1.9 * scale, 2.8, 2.2, 1.25, 0.11, 0.90);
    this._flashAt(px, py + 1.0 * scale, pz, 3.0 * scale, 1.9, 1.05, 0.32, 0.20, 0.45);

    // 3. Initial nuclear fireball eruption + dark volcanic ash collar for instant silhouette contrast.
    const fireCount = Math.max(18, Math.round(36 * density));
    for (let i = 0; i < fireCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(0.05, 1.0);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const dx = Math.cos(ang) * horiz;
      const dy = up;
      const dz = Math.sin(ang) * horiz;
      const sp = rand(3.5, 11.5) * (0.68 + scale * 0.18);
      const s0 = rand(1.3, 2.5) * scale * 0.58;
      const s1 = s0 * rand(2.1, 3.5);
      const hot = rand(0.85, 1.22);
      this._fire.spawn(
        px + dx * rand(0.2, 1.2) * scale,
        py + 0.35 * scale + dy * rand(0.1, 0.9) * scale,
        pz + dz * rand(0.2, 1.2) * scale,
        dx * sp,
        dy * sp + rand(2.5, 6.2),
        dz * sp,
        s0, s1, s0, s1,
        rand(0.65, 1.55),
        (cr * 0.42 + 0.98) * hot,
        (cg * 0.36 + 0.48) * hot,
        (cb * 0.20 + 0.12) * hot,
        0.94,
        1.55,
        -2.4,
        rand(0, TAU),
        rand(-2.0, 2.0),
      );
    }

    // Immediate dark charcoal crown puffs so the rising mushroom cap already reads with deep contrast by t=0.25s
    const crownCount = Math.max(12, Math.round(22 * density));
    for (let i = 0; i < crownCount; i++) {
      const ang = (i / crownCount) * TAU + rand(-0.1, 0.1);
      const r0 = rand(0.5, 1.5) * scale * 0.55;
      const sz = rand(1.4, 2.4) * scale * 0.56;
      const shade = rand(0.28, 0.58);
      this._smoke.spawn(
        px + Math.cos(ang) * r0,
        py + rand(0.8, 2.2) * scale * 0.5,
        pz + Math.sin(ang) * r0,
        Math.cos(ang) * rand(2.2, 5.2),
        rand(3.8, 7.2),
        Math.sin(ang) * rand(2.2, 5.2),
        sz, sz * rand(2.0, 3.1), sz, sz * rand(2.0, 3.1),
        rand(2.6, 4.4),
        SMOKE_DARK[0] * shade,
        SMOKE_DARK[1] * shade * 0.94,
        SMOKE_DARK[2] * shade * 0.88,
        rand(0.75, 0.94),
        1.35,
        -0.45,
        rand(0, TAU),
        rand(-0.9, 0.9),
      );
    }

    // 4. Blazing radial molten shrapnel & nuclear ember storm.
    const emberCount = Math.max(24, Math.round(58 * density));
    for (let i = 0; i < emberCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(-0.04, 1.0);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const dx = Math.cos(ang) * horiz;
      const dy = up;
      const dz = Math.sin(ang) * horiz;
      const sp = rand(10, 34) * (0.75 + scale * 0.14);
      const life = rand(0.85, 2.45);
      const size = rand(0.08, 0.21) * (0.75 + scale * 0.14);
      const rot = this._screenAngle(dx * sp, dy * sp, dz * sp);
      const warm = rand(0.95, 1.35);
      this._glow.spawn(
        px,
        py + 0.45 * scale,
        pz,
        dx * sp,
        dy * sp + rand(3, 9),
        dz * sp,
        size, size * 0.5, size * rand(2.2, 4.2), size * rand(0.9, 1.5),
        life,
        2.5 * warm, 1.45 * warm, 0.55 * warm,
        1.0,
        0.48,
        10.5,
        rot,
        0,
      );
    }

    // 5. Outward-rolling ground base-surge desert dust collar bounded cleanly within blast radius.
    const surgeCount = Math.max(18, Math.round(36 * density));
    for (let i = 0; i < surgeCount; i++) {
      const ang = (i / surgeCount) * TAU + rand(-0.08, 0.08);
      const rad = rand(0.8, 2.8) * (scale * 0.45);
      const size = rand(1.1, 2.2) * (scale * 0.50);
      this._smoke.spawn(
        px + Math.cos(ang) * rad,
        py + rand(0.1, 1.1),
        pz + Math.sin(ang) * rad,
        Math.cos(ang) * rand(9.0, 18.0),
        rand(0.4, 2.4),
        Math.sin(ang) * rand(9.0, 18.0),
        size, size * rand(2.6, 4.2), size, size * rand(2.6, 4.2),
        rand(1.8, 3.6),
        DUST_SAND[0] * 0.78 + 0.08,
        DUST_SAND[1] * 0.72 + 0.04,
        DUST_SAND[2] * 0.65 + 0.02,
        rand(0.62, 0.88),
        1.35,
        -0.18,
        rand(0, TAU),
        rand(-0.9, 0.9),
      );
    }

    // 6. Heavy tumbling metallic & rock blast debris chunks.
    const debrisCount = Math.max(14, Math.round(32 * density));
    for (let i = 0; i < debrisCount; i++) {
      const ang = rand(0, TAU);
      const up = rand(0.24, 1.0);
      const horiz = Math.sqrt(Math.max(0, 1 - up * up));
      const sp = rand(9, 24) * (0.75 + scale * 0.14);
      const s = rand(0.75, 2.05) * (0.8 + scale * 0.12);
      const base = Math.random() < 0.55 ? CHUNK_CHAR : CHUNK_RUST;
      const tint = rand(0.82, 1.15);
      this._debris.spawn(
        px + rand(-0.6, 0.6) * scale,
        py + 0.45 * scale + rand(0, 0.8) * scale,
        pz + rand(-0.6, 0.6) * scale,
        Math.cos(ang) * horiz * sp,
        up * sp + rand(3, 8),
        Math.sin(ang) * horiz * sp,
        s * rand(0.7, 1.4), s * rand(0.45, 1.0), s * rand(0.7, 1.3),
        base[0] * tint, base[1] * tint, base[2] * tint,
        rand(3.2, 5.4),
        rand(8, 22),
      );
    }

    // 7. Ground Mach shockwave rings STRICTLY bounded to 1.00 * radius over shockDuration
    //    so the visible ground shockwave perimeter matches the damage radius 1:1!
    this._rings.spawn(px, ringGroundY + 0.08, pz, 0.8 * scale, radius, shockDuration, 2.2, 1.85, 1.22, 0.88, true, rand(0, TAU));
    this._rings.spawn(px, ringGroundY + 0.22, pz, 0.6 * scale, radius * 0.96, shockDuration * 0.92, 1.45, 0.82, 0.30, 0.78, true, rand(0, TAU));

    // 8. Giant surface-clipped blast crater scorch decal + fiery dynamic illumination lights.
    this._placeExplosionScorch(px, py, pz, rand(9.0, 12.5), 120, opts);
    this._flashLight(px, py + 1.6 * scale, pz, 1.5, 0.95, 0.46, 680, Math.max(48, radius * 2.4), 1.25);
    this._flashLight(px, py + 3.6 * scale, pz, 1.35, 0.68, 0.22, 420, Math.max(54, radius * 2.8), 2.65);
  }

  // -- teleport / materialisation ------------------------------------------

  teleport(position, options) {
    const opts = options || EMPTY;
    if (!isPoint(position)) return;
    const scale = clamp(num(opts.scale, 1), 0.2, 4);
    this._tint(opts.color === undefined ? 0xff4d1f : opts.color);
    const cr = this._tr;
    const cg = this._tg;
    const cb = this._tb;
    const px = position.x;
    const py = position.y;
    const pz = position.z;
    const density = this._q.density;
    const rich = this._q.rich;

    const height = 3.3 * scale;
    const width = 1.05 * scale;

    // Energy column (two layers for depth).
    this._beams.spawn(px, py, pz, width, height, 0.62, cr * 1.15, cg * 1.0, cb * 0.9, 0.85);
    if (rich) {
      this._beams.spawn(px, py, pz, width * 0.45, height * 0.95, 0.52, Math.min(0.95, cr + 0.4), Math.min(0.95, cg + 0.45), Math.min(0.95, cb + 0.5), 0.4);
    }

    // Flash at the centre of mass.
    this._flashAt(px, py + height * 0.32, pz, 1.5 * scale, cr * 1.35 + 0.22, cg * 1.15 + 0.18, cb * 1.0 + 0.14, 0.16, 0.65);
    this._flashAt(px, py + 0.1, pz, 1.0 * scale, cr * 1.05, cg * 0.88, cb * 0.75, 0.28, 0.4);

    // Ground ring.
    this._rings.spawn(px, py + 0.03, pz, 0.2 * scale, 2.4 * scale, 0.55, cr * 1.25, cg * 0.95, cb * 0.78, 0.6, true, rand(0, TAU));
    if (rich) {
      this._rings.spawn(px, py + 0.9 * scale, pz, 0.3 * scale, 1.7 * scale, 0.42, cr * 1.2, cg * 0.92, cb * 0.78, 0.45, false, rand(0, TAU));
    }

    // Rising motes.
    const motes = Math.max(10, Math.round(26 * density * scale));
    for (let i = 0; i < motes; i++) {
      const ang = rand(0, TAU);
      const rad = rand(0.05, 0.62) * scale;
      const h = rand(0, height);
      const size = rand(0.05, 0.16) * scale;
      const warm = rand(0.75, 1.2);
      this._glow.spawn(
        px + Math.cos(ang) * rad,
        py + h,
        pz + Math.sin(ang) * rad,
        Math.cos(ang) * rand(-0.25, 0.25) * scale + rand(-0.2, 0.2),
        rand(0.9, 3.4) * scale,
        Math.sin(ang) * rand(-0.25, 0.25) * scale + rand(-0.2, 0.2),
        size,
        size * 0.4,
        size * rand(1.4, 3.0),
        size * rand(0.6, 1.2),
        rand(0.4, 1.1),
        (cr * 1.5 + 0.28) * warm,
        (cg * 1.2 + 0.2) * warm,
        (cb * 1.0 + 0.16) * warm,
        0.95,
        1.2,
        1.4,
        rand(0, TAU),
        0,
      );
    }

    // Base dust puff.
    const puffs = Math.max(2, Math.round(4 * density));
    for (let i = 0; i < puffs; i++) {
      const ang = rand(0, TAU);
      const size = rand(0.2, 0.5) * scale;
      this._smoke.spawn(
        px + Math.cos(ang) * rand(0.1, 0.7) * scale,
        py + rand(0.02, 0.3) * scale,
        pz + Math.sin(ang) * rand(0.1, 0.7) * scale,
        Math.cos(ang) * rand(0.5, 1.8) * scale,
        rand(0.4, 1.4) * scale,
        Math.sin(ang) * rand(0.5, 1.8) * scale,
        size,
        size * rand(2.4, 3.8),
        size,
        size * rand(2.4, 3.8),
        rand(0.6, 1.2),
        DUST_STONE[0] * 0.85,
        DUST_STONE[1] * 0.85,
        DUST_STONE[2] * 0.85,
        0.34,
        1.8,
        -0.3,
        rand(0, TAU),
        rand(-0.8, 0.8),
      );
    }

    this._flashLight(px, py + height * 0.35, pz, cr, cg * 0.85, cb * 0.8, 22 * scale, 8 * scale, 0.45);
  }

  // -- shell casings --------------------------------------------------------

  shellCasing(position, velocity, options) {
    const opts = options || EMPTY;
    if (!isPoint(position)) return;
    const scale = clamp(num(opts.scale, 1), 0.3, 3);
    let vx = velocity && isNum(velocity.x) ? velocity.x : 0;
    let vy = velocity && isNum(velocity.y) ? velocity.y : 0;
    let vz = velocity && isNum(velocity.z) ? velocity.z : 0;
    let speed = Math.hypot(vx, vy, vz);
    if (!(speed > 0.05) || !Number.isFinite(speed)) {
      // No useful ejection velocity: toss to the shooter's right and up.
      const camera = this.camera;
      if (camera) {
        const e = camera.matrixWorld.elements;
        vx = e[0] * rand(1.4, 3.1) + rand(-0.4, 0.4);
        vy = rand(1.4, 2.6);
        vz = e[2] * rand(1.4, 3.1) + rand(-0.4, 0.4);
      } else {
        vx = rand(1.2, 2.8);
        vy = rand(1.4, 2.6);
        vz = rand(-0.6, 0.6);
      }
      speed = Math.hypot(vx, vy, vz);
    }
    if (speed > 12) {
      const k = 12 / speed;
      vx *= k;
      vy *= k;
      vz *= k;
    }
    const px = position.x;
    const py = Math.max(position.y, 0.04);
    const pz = position.z;
    const s = scale * rand(0.92, 1.08);
    const tint = rand(0.92, 1.05);
    this._casings.spawn(
      px + rand(-0.01, 0.01),
      py,
      pz + rand(-0.01, 0.01),
      vx,
      vy,
      vz,
      s,
      s * rand(0.95, 1.08),
      s,
      1 * tint,
      0.94 * tint,
      0.78 * tint,
      rand(2.6, 3.4),
      rand(9, 22),
    );
  }

  // -- quality / camera / lifecycle ----------------------------------------

  setQuality(quality) {
    this.quality = normalizeQuality(quality);
    this._q = QUALITY_PRESETS[this.quality];
  }

  setCamera(camera) {
    this.camera = camera || null;
  }

  setWorld(world) {
    this.world = world || null;
    this._scorchTargets = null;
    this._scorchTargetsWorld = null;
    this._scorchTargetsSourceLen = 0;
  }

  /** Clear every pool (e.g. on run restart). */
  reset() {
    this._glow.reset();
    this._fire.reset();
    this._smoke.reset();
    this._star.reset();
    this._starVM.reset();
    this._cone.reset();
    this._tracers.reset();
    this._decals.reset();
    this._scorches.reset();
    this._debris.reset();
    this._casings.reset();
    this._rings.reset();
    this._beams.reset();
    this._nukes.reset();
    for (let i = 0; i < this._lights.length; i++) {
      this._lights[i].life = 0;
      this._lights[i].light.intensity = 0;
    }
  }

  /** Debug helper: live counts per system (allocates; call from dev tools only). */
  stats() {
    return {
      quality: this.quality,
      glow: this._glow.count,
      fire: this._fire.count,
      smoke: this._smoke.count,
      star: this._star.count,
      starVM: this._starVM.count,
      cone: this._cone.count,
      tracers: this._tracers.entries.reduce((n, e) => n + (e.active ? 1 : 0), 0),
      decals: this._decals.life.reduce((n, v) => n + (v > 0 ? 1 : 0), 0) + this._scorches.activeCount(),
      scorches: this._scorches.activeCount(),
      debris: this._debris.count,
      casings: this._casings.count,
      rings: this._rings.entries.reduce((n, e) => n + (e.active ? 1 : 0), 0),
      beams: this._beams.entries.reduce((n, e) => n + (e.active ? 1 : 0), 0),
    };
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.reset();
    if (this.root && this.root.parent) this.root.parent.remove(this.root);
    this._glow.dispose();
    this._fire.dispose();
    this._smoke.dispose();
    this._star.dispose();
    this._starVM.dispose();
    this._cone.dispose();
    this._tracers.dispose();
    this._scorches.dispose();
    this._rings.dispose();
    this._beams.dispose();
    this._nukes.dispose();
    this._debris.dispose();
    this._casings.dispose();
    for (let i = 0; i < this._geometries.length; i++) this._geometries[i].dispose();
    for (let i = 0; i < this._materials.length; i++) this._materials[i].dispose();
    for (let i = 0; i < this._ownedTextures.length; i++) this._ownedTextures[i].dispose();
    this._geometries.length = 0;
    this._materials.length = 0;
    this._ownedTextures.length = 0;
    this._lights.length = 0;
    this._scorchTargets = null;
    this._scorchTargetsWorld = null;
    this.world = null;
    this.root = null;
    this.scene = null;
    this.camera = null;
  }
}

export default Effects;
