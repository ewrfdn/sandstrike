/**
 * SANDSTRIKE // sandstorm protocol — golden-hour lighting rig.
 *
 * Engine capability: builds the sun/hemisphere/ambient/bounce rig from plain
 * settings, owns the sun shadow configuration (`ShadowSystem`) and the
 * alpha-tested depth-twin registry used by foliage shadows. Map data, quality
 * tables and scene wiring stay in `src/world/lights.js`.
 */
import * as THREE from 'three';
import { getSunDirection } from './sky.js';

// Pre-refactor world.js defaults (contract.md environment.json defaults).
const DEFAULT_FOG = Object.freeze({ color: 0xd7a06c, density: 0.0104 });
const DEFAULT_BACKGROUND = 0xd8a877;
const DEFAULT_LIGHTS = Object.freeze({
  sun: Object.freeze({
    color: 0xffd2a0,
    intensity: 3.55,
    distance: 130,
    target: Object.freeze([0, 0, -2]),
    shadow: Object.freeze({
      ortho: Object.freeze([-46, 46, 46, -46]),
      near: 30,
      far: 290,
      bias: -0.00045,
      normalBias: 0.055,
      radius: 2.2,
    }),
  }),
  hemisphere: Object.freeze({ skyColor: 0x8fb2d8, groundColor: 0xcf9a60, intensity: 0.82 }),
  ambient: Object.freeze({ color: 0x5b4130, intensity: 0.17 }),
  bounce: Object.freeze({ color: 0xffb27a, intensity: 0.58, position: Object.freeze([75, 18, -55]), target: Object.freeze([0, 0, 0]) }),
});

const num = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const vec = (value, fallback) => (Array.isArray(value) && value.length >= (fallback.length ?? 3) ? value : fallback);
const color = (value, fallback) => (value ?? fallback);

/**
 * The lighting rig is shared between the shipping world and the model stage, so
 * `environment` may be undefined; this resolver fills every missing field with
 * the identical pre-refactor value.
 */
export function resolveLightSettings(environment) {
  const env = environment ?? {};
  const lights = env.lights ?? {};
  const sun = lights.sun ?? {};
  const shadow = sun.shadow ?? {};
  const hemi = lights.hemisphere ?? {};
  const ambient = lights.ambient ?? {};
  const bounce = lights.bounce ?? {};
  return {
    fog: {
      color: color(env.fog?.color, DEFAULT_FOG.color),
      density: num(env.fog?.density, DEFAULT_FOG.density),
    },
    background: color(env.background, DEFAULT_BACKGROUND),
    sun: {
      color: color(sun.color, DEFAULT_LIGHTS.sun.color),
      intensity: num(sun.intensity, DEFAULT_LIGHTS.sun.intensity),
      distance: num(sun.distance, DEFAULT_LIGHTS.sun.distance),
      target: vec(sun.target, DEFAULT_LIGHTS.sun.target),
      shadow: {
        ortho: vec(shadow.ortho, DEFAULT_LIGHTS.sun.shadow.ortho),
        near: num(shadow.near, DEFAULT_LIGHTS.sun.shadow.near),
        far: num(shadow.far, DEFAULT_LIGHTS.sun.shadow.far),
        bias: num(shadow.bias, DEFAULT_LIGHTS.sun.shadow.bias),
        normalBias: num(shadow.normalBias, DEFAULT_LIGHTS.sun.shadow.normalBias),
        radius: num(shadow.radius, DEFAULT_LIGHTS.sun.shadow.radius),
      },
    },
    hemi: {
      skyColor: color(hemi.skyColor, DEFAULT_LIGHTS.hemisphere.skyColor),
      groundColor: color(hemi.groundColor, DEFAULT_LIGHTS.hemisphere.groundColor),
      intensity: num(hemi.intensity, DEFAULT_LIGHTS.hemisphere.intensity),
    },
    ambient: {
      color: color(ambient.color, DEFAULT_LIGHTS.ambient.color),
      intensity: num(ambient.intensity, DEFAULT_LIGHTS.ambient.intensity),
    },
    bounce: {
      color: color(bounce.color, DEFAULT_LIGHTS.bounce.color),
      intensity: num(bounce.intensity, DEFAULT_LIGHTS.bounce.intensity),
      position: vec(bounce.position, DEFAULT_LIGHTS.bounce.position),
      target: vec(bounce.target, DEFAULT_LIGHTS.bounce.target),
    },
  };
}

/**
 * Shadow configuration for the sun, owned by the engine so a quality change is a
 * single call (`setMapSize`) instead of reaching into light internals.
 *
 * `applyDepthTwins()` is what keeps alpha-tested foliage shadows in sync with
 * the wind-deformed colour pass: the world registers a provider once, and every
 * mesh whose material has a twin gets `customDepthMaterial` assigned here.
 */
export class ShadowSystem {
  constructor(sun, settings) {
    this.sun = sun;
    this.settings = settings;
    this._twins = new Map();
    this._provider = null;
    this.apply(settings);
  }

  apply(settings) {
    const sun = this.sun;
    const shadow = sun.shadow;
    const ortho = settings.ortho;
    shadow.mapSize.set(settings.mapSize, settings.mapSize);
    shadow.camera.left = ortho[0];
    shadow.camera.right = ortho[1];
    shadow.camera.top = ortho[2];
    shadow.camera.bottom = ortho[3];
    shadow.camera.near = settings.near;
    shadow.camera.far = settings.far;
    shadow.bias = settings.bias;
    shadow.normalBias = settings.normalBias;
    shadow.radius = settings.radius;
    shadow.needsUpdate = true;
    this.settings = { ...this.settings, ...settings };
  }

  /** Quality tier change: new map resolution, same projection/bias. */
  setMapSize(size) {
    const value = Math.max(256, Math.round(size));
    if (this.settings.mapSize === value) return false;
    const shadow = this.sun.shadow;
    if (shadow.map) {
      shadow.map.dispose();
      shadow.map = null;
    }
    shadow.mapSize.set(value, value);
    shadow.needsUpdate = true;
    this.settings.mapSize = value;
    return true;
  }

  /** Register the factory that builds a depth twin for a surface material. */
  registerDepthProvider(provider) {
    this._provider = provider;
  }

  /** Cache a twin (materials are shared, so the map is keyed by material). */
  registerDepthTwin(material, depthMaterial) {
    if (material && depthMaterial) this._twins.set(material.uuid, depthMaterial);
  }

  depthTwinFor(material) {
    if (!material) return null;
    const hit = this._twins.get(material.uuid);
    if (hit) return hit;
    const built = this._provider ? this._provider(material) : null;
    if (built) this._twins.set(material.uuid, built);
    return built;
  }

  /** Assign `customDepthMaterial` on every mesh that needs a twin. */
  applyDepthTwins(root) {
    if (!root) return 0;
    let assigned = 0;
    root.traverse((object) => {
      if (!object.isMesh && !object.isInstancedMesh) return;
      const material = object.material;
      if (!material || Array.isArray(material)) return;
      if (object.customDepthMaterial) return;
      const twin = this.depthTwinFor(material);
      if (twin) {
        object.customDepthMaterial = twin;
        assigned++;
      }
    });
    return assigned;
  }

  dispose() {
    for (const twin of this._twins.values()) twin.dispose?.();
    this._twins.clear();
    this._provider = null;
  }
}

/**
 * Build the lighting rig for a scene.
 *
 * @param {object} opts
 * @param {THREE.Scene} opts.scene
 * @param {object} [opts.environment] map environment block (may be undefined)
 * @param {number} [opts.shadowMap=2048] shadow map resolution for this tier
 * @returns {{sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight,
 *            ambient: THREE.AmbientLight, bounce: THREE.DirectionalLight,
 *            lights: THREE.Light[], shadow: ShadowSystem, settings: object}}
 */
export function createLighting({ scene, environment, shadowMap = 2048 }) {
  const settings = resolveLightSettings(environment);

  scene.fog = new THREE.FogExp2(settings.fog.color, settings.fog.density);
  scene.background = new THREE.Color(settings.background);

  // low western sun - long shadows fall to the north-east
  const sunSettings = settings.sun;
  const sun = new THREE.DirectionalLight(sunSettings.color, sunSettings.intensity);
  sun.name = 'sun';
  const sunDir = getSunDirection(environment);
  sun.position.set(sunDir.x * sunSettings.distance, sunDir.y * sunSettings.distance, sunDir.z * sunSettings.distance);
  sun.target.position.set(sunSettings.target[0], sunSettings.target[1], sunSettings.target[2]);
  sun.castShadow = true;

  const shadow = new ShadowSystem(sun, { ...sunSettings.shadow, mapSize: shadowMap });
  scene.add(sun, sun.target);

  // sky / ground fill
  const hemi = new THREE.HemisphereLight(settings.hemi.skyColor, settings.hemi.groundColor, settings.hemi.intensity);
  hemi.name = 'hemi';
  scene.add(hemi);

  const ambient = new THREE.AmbientLight(settings.ambient.color, settings.ambient.intensity);
  scene.add(ambient);

  // warm bounce from the lit adobe walls on the east side
  const bounce = new THREE.DirectionalLight(settings.bounce.color, settings.bounce.intensity);
  bounce.position.set(settings.bounce.position[0], settings.bounce.position[1], settings.bounce.position[2]);
  bounce.target.position.set(settings.bounce.target[0], settings.bounce.target[1], settings.bounce.target[2]);
  scene.add(bounce, bounce.target);

  return { sun, hemi, ambient, bounce, lights: [sun, hemi, ambient, bounce], shadow, settings };
}

export default createLighting;
