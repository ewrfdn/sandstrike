/**
 * SANDSTRIKE // src/weapons/shared.js
 *
 * Shared weapon constants, viewmodel pose defaults, upgrade clamps, and
 * rig-building/batching helpers shared across BaseWeapon and WeaponSystem.
 */
import * as THREE from 'three';
import { clamp, damp, rand, canvasTexture } from '../utils.js';

export { clamp, damp, rand, canvasTexture };

/**
 * `viewScene.environmentIntensity` for the baked satin tactical studio IBL.
 * Restrained so parkerized/anodized gunmetal reflects silky cool-grey bevel
 * roll-offs rather than jarring chrome highlights.
 */
export const VIEW_ENV_INTENSITY = 0.96;

/** Draw animation: lower the old gun, swap at the midpoint, raise the new one. */
export const SWITCH_TIME = 0.25;
/** `weapon:slots` rate limit (contract: at most 10 Hz). */
export const SLOTS_EMIT_INTERVAL_MS = 100;
/** Reload audio cue positions, as fractions of the total reload time. */
export const RELOAD_CUES = Object.freeze({ magOut: 0.14, magIn: 0.42, bolt: 0.72 });

/** Upgrade clamps (loot progression ceiling per carried weapon). */
export const UPGRADE = Object.freeze({
  magExtensionMax: 90,
  damageMin: 1,
  damageMax: 4,
  reloadMulMin: 0.35,
  reloadMulMax: 1,
  reloadMinTime: 0.55,
  ammoBoostGain: 0.01,
  reloadGainMin: 0.01,
  reloadGainMax: 0.6,
});

/** Reload / pump animation offsets, relative to each rig's captured base pose. */
export const POSE = Object.freeze({
  magDrop: 0.254,
  magDropRot: 0.5,
  chargePull: 0.075,
  pumpTravel: 0.075,
  boltKickZ: 0.03,
  boltKickX: 0.005,
  recoilRot: 0.35,
});

/** Default hip pose of the held frame (overridable via `stats.viewmodel.hip`). */
export const HIP = Object.freeze({ x: 0.166, y: -0.124, z: -0.64 });
/** Default full-ADS forward offset of the held frame. */
export const ADS_Z = -0.52;
export const HIP_ROLL = -0.02;
/** Default ADS sight offset when a model does not supply `sightLocal`. */
export const DEFAULT_SIGHT = Object.freeze({ x: 0, y: 0.14 });
/** Default muzzle position (held frame) when a model does not supply one. */
export const DEFAULT_MUZZLE_LOCAL = Object.freeze({ x: 0, y: 0.03, z: -0.9 });
/** Pooled rocket projectiles (a player can have at most a handful in the air). */
export const ROCKET_POOL_SIZE = 4;
/** Shared forward axis used to orient a pool rocket along its velocity. */
export const ROCKET_FORWARD = new THREE.Vector3(0, 0, -1);

export const ANIMATABLE_HANDLE_KEYS = Object.freeze([
  'magazine', 'spareMagazine', 'charging', 'bolt', 'trigger', 'pump', 'barrels', 'rocket',
  'leftHand', 'rightHand',
]);

/** Smoothstep easing helper for reload & animation choreography. */
export function smoothStep(a, b, x) {
  const k = clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return k * k * (3 - 2 * k);
}

/** Capture the rest pose of every animatable handle so animations stay base-relative. */
export function captureHandleBase(handles) {
  const base = {};
  for (const key of ANIMATABLE_HANDLE_KEYS) {
    const obj = handles ? handles[key] : null;
    if (!obj) continue;
    base[key] = {
      position: obj.position.clone(),
      rotation: obj.rotation.clone(),
      visible: obj.visible,
    };
  }
  return base;
}

/**
 * Merge static meshes inside `root` by material (and attribute layout) while
 * leaving every `Object3D` in `skipRoots` and its subtree untouched.
 * Reduces viewmodel draw calls from ~270+ down to ~15-20 with zero visual diff.
 */
export function mergeStaticWeaponGroup(root, skipRoots = null) {
  if (!root) return;
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const buckets = new Map();
  const toRemove = [];

  const walk = (node) => {
    if (skipRoots && skipRoots.has(node)) return;
    if (node.isMesh && !node.isSkinnedMesh && !node.isInstancedMesh && !node.morphTargetInfluences?.length) {
      const mat = node.material;
      const geo = node.geometry;
      if (mat && !Array.isArray(mat) && geo?.attributes?.position && geo.attributes.normal && node.visible !== false) {
        const hasUv = !!geo.attributes.uv;
        const hasColor = !!geo.attributes.color;
        const key = `${mat.uuid}|${hasUv ? 1 : 0}|${hasColor ? 1 : 0}|${node.renderOrder | 0}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = { mat, hasUv, hasColor, renderOrder: node.renderOrder | 0, items: [] };
          buckets.set(key, bucket);
        }
        bucket.items.push(node);
      }
      return;
    }
    const children = node.children;
    for (let i = 0; i < children.length; i++) walk(children[i]);
  };
  const topChildren = root.children;
  for (let i = 0; i < topChildren.length; i++) walk(topChildren[i]);

  const rel = new THREE.Matrix4();
  const swap3 = (arr, a, b) => {
    const i = a * 3;
    const j = b * 3;
    let t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    t = arr[i + 1]; arr[i + 1] = arr[j + 1]; arr[j + 1] = t;
    t = arr[i + 2]; arr[i + 2] = arr[j + 2]; arr[j + 2] = t;
  };
  const swap2 = (arr, a, b) => {
    const i = a * 2;
    const j = b * 2;
    let t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    t = arr[i + 1]; arr[i + 1] = arr[j + 1]; arr[j + 1] = t;
  };

  for (const bucket of buckets.values()) {
    if (bucket.items.length < 2) continue;
    const parts = [];
    let totalVerts = 0;
    for (const mesh of bucket.items) {
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      rel.multiplyMatrices(rootInv, mesh.matrixWorld);
      g.applyMatrix4(rel);
      if (rel.determinant() < 0) {
        const p = g.attributes.position.array;
        const n = g.attributes.normal.array;
        const u = bucket.hasUv ? g.attributes.uv.array : null;
        const c = bucket.hasColor ? g.attributes.color.array : null;
        for (let v = 0, vc = g.attributes.position.count; v + 2 < vc; v += 3) {
          swap3(p, v + 1, v + 2);
          swap3(n, v + 1, v + 2);
          if (u) swap2(u, v + 1, v + 2);
          if (c) swap3(c, v + 1, v + 2);
        }
      }
      totalVerts += g.attributes.position.count;
      parts.push(g);
      toRemove.push(mesh);
    }
    const pos = new Float32Array(totalVerts * 3);
    const nor = new Float32Array(totalVerts * 3);
    const uv = bucket.hasUv ? new Float32Array(totalVerts * 2) : null;
    const col = bucket.hasColor ? new Float32Array(totalVerts * 3) : null;
    let off = 0;
    for (const g of parts) {
      const count = g.attributes.position.count;
      pos.set(g.attributes.position.array, off * 3);
      nor.set(g.attributes.normal.array, off * 3);
      if (uv) uv.set(g.attributes.uv.array, off * 2);
      if (col) col.set(g.attributes.color.array, off * 3);
      off += count;
      g.dispose();
    }
    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (uv) mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (col) mergedGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    mergedGeo.computeBoundingSphere();
    const mergedMesh = new THREE.Mesh(mergedGeo, bucket.mat);
    mergedMesh.name = `vm-batch:${bucket.mat.name || 'mat'}`;
    mergedMesh.renderOrder = bucket.renderOrder;
    mergedMesh.frustumCulled = false;
    root.add(mergedMesh);
  }

  for (const mesh of toRemove) {
    mesh.removeFromParent();
  }
  const stillUsed = new Set();
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry) stillUsed.add(obj.geometry);
  });
  for (const mesh of toRemove) {
    if (mesh.geometry && !stillUsed.has(mesh.geometry)) {
      mesh.geometry.dispose?.();
    }
  }
}

/** Collect the GPU resources owned by one held rig (deduped by Set). */
export function collectRigDisposables(root, mats) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    const list = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
    for (const material of list) materials.add(material);
  });
  if (mats) for (const material of Object.values(mats)) if (material) materials.add(material);
  for (const material of materials) {
    for (const key of Object.keys(material)) {
      const value = material[key];
      if (value && value.isTexture) textures.add(value);
    }
  }
  return { geometries, materials, textures };
}
