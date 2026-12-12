/**
 * SANDSTRIKE // P1 grass field — the actual field builder.
 *
 * The old island floor used ~11k alpha-tested "clump cards". This module replaces
 * them with instanced procedural tufts:
 *
 *   NEAR  (camera 0..~15 m)  10 m chunks; each chunk hosts up to 3 tuft-geometry
 *                            variants (9 folded blades / 108 tris each) so the
 *                            silhouette does not repeat, full density;
 *   FAR   (camera 15..~45 m) 4 quadrant meshes, flat 4-blade / 16-tri tuft,
 *                            thinned density; they hide the density step and
 *                            carry the meadow colour out to the jungle wall.
 *
 * Chunks are culled per frame by camera distance (the far quadrants are four
 * always-on draws, cheap because the tuft geometry is tiny). All vertex animation
 * (wind) happens in the shader, so the CPU update is just ~100 distance checks.
 *
 * Density comes from the same deterministic mask the old scatter used (tree shade,
 * trails, meadow patches), so the new field respects the authored layout instead of
 * carpeting the island uniformly.
 *
 * Instance packing (per tuft):
 *   aPos   vec3  float32  world position (12 B)
 *   aData  vec4  uint8 normalized: yaw, width scale, height scale, phase (4 B)
 *   aTint  vec4  uint8 normalized: rgb tint + baked shade/AO (4 B)
 *   -> 20 B per tuft; ~29k near tufts at `high` = ~0.6 MB of instance data.
 */
import * as THREE from 'three';
import { makeRNG } from '../../../../utils.js';
import { createNearTuftGeometry, createFarTuftGeometry } from './grass-geometry.js';
import { createGrassMaterial, updateGrassMaterial } from './grass-material.js';

const CHUNK_SIZE = 10;
const CHUNK_HALF = CHUNK_SIZE * 0.5;
const ISLAND_HALF = 50;
const NEAR_VISIBLE_RADIUS = 15; // chunk-centre distance at which the near meshes are drawn
// Cull this much further out than the show radius so a chunk sitting on the boundary
// cannot toggle every frame while the player strafes/head-bobs (the old single radius
// made whole 10 m patches pop on and off = "blocks" of grass flickering).
const NEAR_HIDE_RADIUS = 17.5;
const FAR_SECTOR_SIZE = 48;
const FAR_VISIBLE_RADIUS = 46;
const NEAR_VARIANTS = 3;

/** Tufts per square metre at mask = 1 (before the density mask). */
const TIERS = {
  ultra: { near: 17, far: 4.0 },
  high: { near: 12, far: 3.2 },
  medium: { near: 7, far: 1.9 },
  low: { near: 3.5, far: 1.0 },
  lowest: { near: 1.6, far: 0 },
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** The scatter mask is authored around ~0.2-0.4; stretch it so meadow cores read dense. */
const maskOf = (density, x, z) => clamp01(density(x, z) * 2.2);
const byte01 = (v) => Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * 255);

/**
 * One InstancedBufferGeometry that shares the tuft base attributes and owns its
 * own per-instance arrays.
 */
function makeInstancedGeometry(base, instances, center, radius) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.name = 'grass-instanced';
  geometry.index = base.index;
  geometry.setAttribute('position', base.attributes.position);
  geometry.setAttribute('normal', base.attributes.normal);
  geometry.setAttribute('uv', base.attributes.uv);
  geometry.setAttribute('aWind', base.attributes.aWind);
  geometry.setAttribute('aPos', new THREE.InstancedBufferAttribute(instances.pos, 3));
  geometry.setAttribute('aData', new THREE.InstancedBufferAttribute(instances.data, 4, true));
  geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(instances.tint, 4, true));
  geometry.instanceCount = instances.count;
  geometry.boundingSphere = new THREE.Sphere(center, radius);
  return geometry;
}

function createInstanceBuffer(capacity) {
  return {
    count: 0,
    pos: new Float32Array(capacity * 3),
    data: new Uint8Array(capacity * 4),
    tint: new Uint8Array(capacity * 4),
    capacity,
  };
}

function pushInstance(buffer, x, y, z, yaw, widthScale, heightScale, phase, tintR, tintG, tintB, ao) {
  if (buffer.count >= buffer.capacity) return false;
  const i = buffer.count++;
  buffer.pos[i * 3] = x;
  buffer.pos[i * 3 + 1] = y;
  buffer.pos[i * 3 + 2] = z;
  buffer.data[i * 4] = byte01(yaw);
  buffer.data[i * 4 + 1] = byte01(widthScale);
  buffer.data[i * 4 + 2] = byte01(heightScale);
  buffer.data[i * 4 + 3] = byte01(phase);
  buffer.tint[i * 4] = byte01(tintR);
  buffer.tint[i * 4 + 1] = byte01(tintG);
  buffer.tint[i * 4 + 2] = byte01(tintB);
  buffer.tint[i * 4 + 3] = byte01(ao);
  return true;
}

function trimBuffer(buffer) {
  return {
    count: buffer.count,
    pos: buffer.pos.subarray(0, buffer.count * 3),
    data: buffer.data.subarray(0, buffer.count * 4),
    tint: buffer.tint.subarray(0, buffer.count * 4),
  };
}

function makeMesh(name, geometry, material) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.visible = false; // the first update() shows the chunks around the camera
  mesh.frustumCulled = true;
  mesh.castShadow = false; // P1: grass does not enter the shadow pass (P4)
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

/**
 * @param {object} ctx world context
 * @param {object} options
 * @param {THREE.Group} options.root          parent group (the scatter root)
 * @param {(x:number,z:number)=>number} options.density   meadow density mask (0..~1.5)
 * @param {(x:number,z:number)=>number} options.shade     tree-canopy shade (0..1)
 * @param {(x:number,z:number)=>boolean} options.blocked  collision boxes / trunks
 * @param {(x:number,z:number)=>boolean} options.allow    inside the grass region
 * @param {(x:number,z:number)=>number} options.surfaceY  walkable ground height
 * @param {number} [options.seed=4871]
 * @returns {object} field handle
 */
export function buildGrassField(ctx, {
  root,
  density,
  shade,
  blocked,
  allow,
  surfaceY,
  seed = 4871,
} = {}) {
  const tier = TIERS[ctx.quality] ?? TIERS.high;
  const material = createGrassMaterial(ctx);
  const nearBases = Array.from({ length: NEAR_VARIANTS }, (_, i) => createNearTuftGeometry(seed + 11 + i * 37));
  const farBase = tier.far > 0 ? createFarTuftGeometry(seed + 29) : null;

  const fieldRoot = new THREE.Group();
  fieldRoot.name = 'island-grass-field';
  root.add(fieldRoot);

  const chunks = [];
  const sectorMeshes = [];
  let nearInstances = 0;
  let farInstances = 0;

  // ------------------------------------------------------------------ near field
  const chunkCount = Math.ceil((ISLAND_HALF * 2) / CHUNK_SIZE);
  for (let cz = 0; cz < chunkCount; cz++) {
    for (let cx = 0; cx < chunkCount; cx++) {
      const x0 = -ISLAND_HALF + cx * CHUNK_SIZE;
      const z0 = -ISLAND_HALF + cz * CHUNK_SIZE;
      const centerX = x0 + CHUNK_HALF;
      const centerZ = z0 + CHUNK_HALF;

      // Cheap reject: chunks entirely outside the grass disc.
      const centerRadius = Math.hypot(centerX, centerZ);
      if (centerRadius - CHUNK_HALF * Math.SQRT2 > 46) continue;

      const rng = makeRNG((seed * 7919 + cx * 131 + cz * 977) >>> 0);
      const candidates = Math.max(24, Math.round(tier.near * CHUNK_SIZE * CHUNK_SIZE));
      const buffers = nearBases.map(() => createInstanceBuffer(Math.ceil((candidates / NEAR_VARIANTS) * 1.25)));
      const baseY = surfaceY(centerX, centerZ);
      let accepted = 0;

      for (let i = 0; i < candidates; i++) {
        const x = x0 + rng() * CHUNK_SIZE;
        const z = z0 + rng() * CHUNK_SIZE;
        if (!allow(x, z)) continue;
        if (blocked(x, z)) continue;
        const mask = maskOf(density, x, z);
        if (rng() > mask) continue;
        const y = surfaceY(x, z);
        if (Math.abs(y - baseY) > 1.1) continue; // never hang a tuft over a ledge
        const ao = clamp01(1 - shade(x, z) * 0.55 + (rng() - 0.5) * 0.06);
        const buffer = buffers[accepted++ % NEAR_VARIANTS];
        pushInstance(
          buffer,
          x,
          y - 0.02 - rng() * 0.02,
          z,
          rng(),
          0.82 + rng() * 0.45,
          0.86 + rng() * 0.3,
          rng(),
          0.78 + rng() * 0.36,
          0.9 + rng() * 0.18,
          0.6 + rng() * 0.48,
          ao,
        );
      }

      const meshes = [];
      let chunkCount2 = 0;
      for (let v = 0; v < buffers.length; v++) {
        if (!buffers[v].count) continue;
        const instances = trimBuffer(buffers[v]);
        const geometry = makeInstancedGeometry(
          nearBases[v],
          instances,
          new THREE.Vector3(centerX, baseY + 0.5, centerZ),
          CHUNK_HALF * Math.SQRT2 + 1.1,
        );
        meshes.push({
          mesh: makeMesh(`grass-near-${cx}-${cz}-${v}`, geometry, material),
          geometry,
          count: instances.count,
        });
        chunkCount2 += instances.count;
      }
      if (!meshes.length) continue;
      for (const entry of meshes) fieldRoot.add(entry.mesh);
      chunks.push({
        x: centerX,
        z: centerZ,
        meshes,
        count: chunkCount2,
        radiusSq: NEAR_VISIBLE_RADIUS * NEAR_VISIBLE_RADIUS,
        hideSq: NEAR_HIDE_RADIUS * NEAR_HIDE_RADIUS,
        shown: false,
      });
      nearInstances += chunkCount2;
    }
  }

  // ------------------------------------------------------------------- far field
  if (farBase) {
    const sectorsPerSide = Math.ceil((ISLAND_HALF * 2) / FAR_SECTOR_SIZE);
    for (let sz = 0; sz < sectorsPerSide; sz++) {
      for (let sx = 0; sx < sectorsPerSide; sx++) {
        const x0 = -ISLAND_HALF + sx * FAR_SECTOR_SIZE;
        const z0 = -ISLAND_HALF + sz * FAR_SECTOR_SIZE;
        const centerX = x0 + FAR_SECTOR_SIZE * 0.5;
        const centerZ = z0 + FAR_SECTOR_SIZE * 0.5;
        if (Math.hypot(centerX, centerZ) - FAR_SECTOR_SIZE * 0.5 * Math.SQRT2 > 46) continue;

        const rng = makeRNG((seed * 104729 + sx * 313 + sz * 811) >>> 0);
        const candidates = Math.max(48, Math.round(tier.far * FAR_SECTOR_SIZE * FAR_SECTOR_SIZE));
        const buffer = createInstanceBuffer(candidates);
        const baseY = surfaceY(centerX, centerZ);

        for (let i = 0; i < candidates; i++) {
          const x = x0 + rng() * FAR_SECTOR_SIZE;
          const z = z0 + rng() * FAR_SECTOR_SIZE;
          if (!allow(x, z)) continue;
          if (blocked(x, z)) continue;
          const mask = maskOf(density, x, z);
          if (rng() > mask) continue;
          const y = surfaceY(x, z);
          if (Math.abs(y - baseY) > 2.4) continue;
          const ao = clamp01(1 - shade(x, z) * 0.5 + (rng() - 0.5) * 0.08);
          pushInstance(
            buffer,
            x,
            y - 0.02,
            z,
            rng(),
            0.85 + rng() * 0.4,
            0.8 + rng() * 0.32,
            rng(),
            0.86 + rng() * 0.26,
            0.93 + rng() * 0.13,
            0.7 + rng() * 0.3,
            ao,
          );
        }
        if (!buffer.count) continue;
        const instances = trimBuffer(buffer);
        const geometry = makeInstancedGeometry(
          farBase,
          instances,
          new THREE.Vector3(centerX, baseY + 0.4, centerZ),
          FAR_SECTOR_SIZE * 0.5 * Math.SQRT2 + 1.2,
        );
        const mesh = makeMesh(`grass-far-${sx}-${sz}`, geometry, material);
        mesh.visible = true;
        fieldRoot.add(mesh);
        sectorMeshes.push({ x: centerX, z: centerZ, mesh, geometry, count: instances.count });
        farInstances += instances.count;
      }
    }
  }

  const field = {
    root: fieldRoot,
    material,
    chunks,
    sectorMeshes,
    stats: {
      nearInstances,
      farInstances,
      nearChunks: chunks.length,
      farSectors: sectorMeshes.length,
      nearTris: nearInstances * 72,
      farTris: farInstances * 16,
      tier: ctx.quality ?? 'high',
    },
    /** Called once per frame from the world update loop. */
    update(time, camera) {
      updateGrassMaterial(material, ctx, time);
      if (!camera) return;
      const px = camera.position.x;
      const pz = camera.position.z;
      for (const chunk of chunks) {
        const dx = chunk.x - px;
        const dz = chunk.z - pz;
        const d2 = dx * dx + dz * dz;
        // Schmitt trigger: show inside 15 m, hide only past 17.5 m.
        if (!chunk.shown) {
          if (d2 <= chunk.radiusSq) chunk.shown = true;
        } else if (d2 > chunk.hideSq) {
          chunk.shown = false;
        }
        for (const entry of chunk.meshes) entry.mesh.visible = chunk.shown;
      }
      const farSq = FAR_VISIBLE_RADIUS * FAR_VISIBLE_RADIUS;
      for (const sector of sectorMeshes) {
        const dx = sector.x - px;
        const dz = sector.z - pz;
        sector.mesh.visible = dx * dx + dz * dz <= farSq + FAR_SECTOR_SIZE * FAR_SECTOR_SIZE;
      }
    },
    dispose() {
      for (const chunk of chunks) {
        for (const entry of chunk.meshes) entry.geometry.dispose();
      }
      for (const sector of sectorMeshes) sector.geometry.dispose();
      for (const base of nearBases) base.dispose();
      farBase?.dispose();
      material.dispose();
      fieldRoot.removeFromParent();
    },
  };

  if (typeof window !== 'undefined') window.__grassField = field;
  return field;
}

export default buildGrassField;




