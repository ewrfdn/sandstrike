/**
 * P2 TREE LOD — near/mid instanced cards + baked impostor billboards for far trees.
 *
 * The 63 island jungle trees used to render their full card canopy at every distance
 * (≈0.7 M triangles in the frame). P2 splits them into three layers that are re-bucketed
 * every frame from the camera position (63 trees => a few dozen matrix writes, no GC):
 *
 *   L0  < 28 m   full map-density canopy (≈4 k tris/tree)
 *   L1  28-60 m  1/3-density canopy, large cards (≈1.2 k tris/tree)
 *   L2  60-150 m one billboard quad sampling a load-time baked impostor atlas
 *                (2 tris/tree) — trunk + canopy baked together, lit by the real
 *                island sun/hemi/IBL so the colour matches the near trees.
 *
 * The atlas is baked on the GPU at load time from the P2 canopy geometry (8 azimuths ×
 * 2 viewer heights per variant, 192 px cells). That keeps `NO EXTERNAL ASSETS`: no
 * authored PNGs, no CI-only artifacts, deterministic per procedural variant.
 *
 * The billboard samples the cell matching (camera azimuth − instance yaw) and
 * uses the bark and leaves' height-dependent island haze.
 */
import * as THREE from 'three';
import { applyAtmosphereFx } from '../../../../world/shared/atmosphere-fx.js';
import { getFoliageDepthMaterial } from '../../../../world/maps/island/foliage-fx.js';

/** Distance bands (metres, horizontal). LOD_NEAR/MID get ±2.5 m hysteresis.
 *  MID=60 matches the P2 plan; impostors take over from 60 m. */
export const TREE_LOD = Object.freeze({ NEAR: 28, MID: 60, FAR: 150 });

const AZIMUTH = 8;
const ROWS = 2;
const CELL = 192;
const ATLAS_W = AZIMUTH * CELL;
const ATLAS_H = ROWS * CELL;
const TAU = Math.PI * 2;
const BAKE_HALF_SPAN = 9.4;
const BAKE_DISTANCE = 40;
const BAKE_FOCUS_Y = 7.2;
// Convert each pitched camera's vertical projection back to world height at the trunk.
const BAKE_VIEWS = [3.2, 12.5].map((eyeY) => {
  const height = 2 * BAKE_HALF_SPAN * Math.hypot(1, (eyeY - BAKE_FOCUS_Y) / BAKE_DISTANCE);
  return { eyeY, height, bottom: BAKE_FOCUS_Y - height * 0.5 };
});

// ---------------------------------------------------------------------------
// load-time impostor bake
// ---------------------------------------------------------------------------

/** Lighting rig that mirrors the island environment so bake colours match. */
function createBakeScene(ctx) {
  const scene = new THREE.Scene();
  const env = ctx.data?.environment ?? {};
  const lights = env.lights ?? {};
  const sunDir = env.sky?.sunDirection ?? [0.8, 0.26, 0.52];
  const sun = lights.sun ?? {};
  const sunLight = new THREE.DirectionalLight(
    new THREE.Color(sun.color ?? '#ffe2c0'),
    Number.isFinite(Number(sun.intensity)) ? Number(sun.intensity) : 2.6
  );
  sunLight.position.set(sunDir[0] * 190, sunDir[1] * 190, sunDir[2] * 190);
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemi = lights.hemisphere ?? {};
  scene.add(new THREE.HemisphereLight(
    new THREE.Color(hemi.skyColor ?? '#8ac2e6'),
    new THREE.Color(hemi.groundColor ?? '#78884f'),
    Number.isFinite(Number(hemi.intensity)) ? Number(hemi.intensity) : 1.2
  ));
  const ambient = lights.ambient ?? {};
  scene.add(new THREE.AmbientLight(
    new THREE.Color(ambient.color ?? '#52605c'),
    Number.isFinite(Number(ambient.intensity)) ? Number(ambient.intensity) : 0.45
  ));
  const bounce = lights.bounce;
  if (bounce) {
    const b = new THREE.DirectionalLight(
      new THREE.Color(bounce.color ?? '#eccb9e'),
      Number.isFinite(Number(bounce.intensity)) ? Number(bounce.intensity) : 0.4
    );
    b.position.fromArray(bounce.position ?? [80, 20, 40]);
    scene.add(b);
    scene.add(b.target);
  }
  // The main scene gets its IBL from the procedural sky PMREM; the bake must see it
  // too or far trees would read darker than the near ones.
  scene.environment = ctx.scene?.environment ?? null;
  scene.environmentIntensity = ctx.scene?.environmentIntensity ?? 1;
  return scene;
}

/**
 * Render one variant into an 8×2 azimuth/view-height atlas.
 * @returns {THREE.WebGLRenderTarget}
 */
function bakeAtlas(renderer, scene, camera, entry, materials) {
  const rt = new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    stencilBuffer: false,
  });
  rt.texture.name = `Sandstrike.treeImpostor.${entry.stats?.variant ?? 0}`;
  rt.texture.minFilter = THREE.LinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;
  rt.texture.generateMipmaps = false;
  rt.scissorTest = true;

  const wood = new THREE.Mesh(entry.wood, materials.bark);
  const leaves = new THREE.Mesh(entry.leavesMid ?? entry.leaves, materials.leaf);
  wood.frustumCulled = false;
  leaves.frustumCulled = false;
  scene.add(wood);
  scene.add(leaves);

  const prevTarget = renderer.getRenderTarget();
  const prevFace = renderer.getActiveCubeFace();
  const prevMip = renderer.getActiveMipmapLevel();
  const prevAutoClear = renderer.autoClear;
  const prevColor = new THREE.Color();
  renderer.getClearColor(prevColor);
  const prevAlpha = renderer.getClearAlpha();
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;

  try {
    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < AZIMUTH; col++) {
        const az = (col / AZIMUTH) * TAU;
        camera.position.set(Math.sin(az) * BAKE_DISTANCE, BAKE_VIEWS[row].eyeY, Math.cos(az) * BAKE_DISTANCE);
        camera.lookAt(0, BAKE_FOCUS_Y, 0);
        camera.updateMatrixWorld();
        rt.viewport.set(col * CELL, row * CELL, CELL, CELL);
        rt.scissor.copy(rt.viewport);
        renderer.setRenderTarget(rt);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);
      }
    }
  } catch (error) {
    rt.dispose();
    throw error;
  } finally {
    renderer.setRenderTarget(prevTarget, prevFace, prevMip);
    renderer.autoClear = prevAutoClear;
    renderer.setClearColor(prevColor, prevAlpha);
    scene.remove(wood, leaves);
  }
  return rt;
}

/** Bake one atlas per variant. Returns `[{ texture, stats }]` in variant order. */
export function bakeImpostorAtlases(ctx, entries) {
  const renderer = ctx.renderer;
  if (!renderer || renderer.isWebGLRenderer !== true) {
    return entries.map(() => null);
  }
  const scene = createBakeScene(ctx);
  const camera = new THREE.OrthographicCamera(-BAKE_HALF_SPAN, BAKE_HALF_SPAN, BAKE_HALF_SPAN, -BAKE_HALF_SPAN, 0.1, 120);
  const materials = {
    bark: ctx.materials.jungleBark ?? ctx.materials.barkTropLight ?? ctx.materials.barkTrop,
    leaf: ctx.materials.vegLeafCanopy || ctx.materials.vegLeaf,
  };
  const atlases = entries.map((entry) => {
    const rt = bakeAtlas(renderer, scene, camera, entry, materials);
    return { texture: rt.texture, rt, stats: entry.stats };
  });
  return atlases;
}

// ---------------------------------------------------------------------------
// billboard material
// ---------------------------------------------------------------------------

function createImpostorMaterial(atlasTexture) {
  const material = new THREE.MeshBasicMaterial({
    name: 'treeImpostor',
    map: atlasTexture,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
      .replace('#include <uv_vertex>', /* glsl */ `
        #include <uv_vertex>
        vMapUv = aCell + vMapUv * vec2( 1.0 / ${AZIMUTH}.0, 1.0 / ${ROWS}.0 );
      `);
  };
  material.customProgramCacheKey = () => 'sandstrike-tree-impostor-v2';
  return applyAtmosphereFx(material);
}

// ---------------------------------------------------------------------------
// per-frame LOD manager
// ---------------------------------------------------------------------------

function billboardGeometry(capacity) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0,
  ], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const cells = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
  cells.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aCell', cells);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e6);
  return geo;
}

/** Build an InstancedMesh for a static instance list (dynamic usage, no frustum cull). */
function dynamicInstanced(geometry, material, capacity, name, opts = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, capacity));
  mesh.name = name;
  mesh.count = 0;
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (opts.vertexColors) {
    // allocate the tint buffer up front (setColorAt would size it from count, which is 0)
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  mesh.castShadow = opts.castShadow ?? false;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

export class JungleTreeLod {
  /**
   * @param {object} ctx world build context
   * @param {Array<{items:Array, wood:THREE.BufferGeometry, leaves:THREE.BufferGeometry,
   *   leavesMid:THREE.BufferGeometry, atlas:object|null, stats:object}>} variants
   */
  constructor(ctx, variants) {
    this.ctx = ctx;
    this.variants = [];
    this._matrix = new THREE.Matrix4();
    this._quat = new THREE.Quaternion();
    this._pos = new THREE.Vector3();
    this._scale = new THREE.Vector3();
    this._yAxis = new THREE.Vector3(0, 1, 0);
    this._camPos = new THREE.Vector3();
    this._lastFarCamX = NaN;
    this._lastFarCamY = NaN;
    this._lastFarCamZ = NaN;

    const leafMat = ctx.materials.vegLeafCanopy || ctx.materials.vegLeaf;
    const leafDepth = getFoliageDepthMaterial(leafMat);
    const barkMat = ctx.materials.jungleBark ?? ctx.materials.barkTropLight ?? ctx.materials.barkTrop;
    const scene = ctx.scene;

    for (const entry of variants) {
      const items = entry.items.map((it) => {
        const scale = it.s ?? 1;
        const matrix = new THREE.Matrix4().compose(
          new THREE.Vector3(it.x, it.y ?? 0, it.z),
          new THREE.Quaternion().setFromAxisAngle(this._yAxis, it.ry ?? 0),
          new THREE.Vector3(scale, scale, scale)
        );
        const shade = 0.78 + Math.random() * 0.34;
        const tint = new THREE.Color(
          shade,
          shade * (0.97 + Math.random() * 0.05),
          shade * (0.94 + Math.random() * 0.06)
        );
        return {
          x: it.x,
          y: it.y ?? 0,
          z: it.z,
          ry: it.ry ?? 0,
          s: scale,
          matrix,
          tint,
          layer: -1,
        };
      });
      const cap = Math.max(1, items.length);

      const nearBark = dynamicInstanced(entry.wood, barkMat, cap, `${entry.name}-lod0-bark`, {
        castShadow: true,
      });
      const nearLeaves = dynamicInstanced(entry.leaves, leafMat, cap, `${entry.name}-lod0-leaves`, {
        castShadow: true,
        vertexColors: true,
      });
      nearLeaves.customDepthMaterial = leafDepth;
      const midBark = dynamicInstanced(entry.wood, barkMat, cap, `${entry.name}-lod1-bark`, {
        castShadow: true,
      });
      const midLeaves = dynamicInstanced(entry.leavesMid, leafMat, cap, `${entry.name}-lod1-leaves`, {
        castShadow: true,
        vertexColors: true,
      });
      midLeaves.customDepthMaterial = leafDepth;

      const quad = billboardGeometry(cap);
      const farMat = entry.atlas ? createImpostorMaterial(entry.atlas.texture) : null;
      const far = farMat
        ? dynamicInstanced(quad, farMat, cap, `${entry.name}-lod2-impostor`, { castShadow: false })
        : null;
      if (far) far.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

      for (const mesh of [nearBark, nearLeaves, midBark, midLeaves, far]) {
        if (!mesh) continue;
        scene.add(mesh);
        ctx.objects.push(mesh);
      }
      // Solid trunks stay raycast targets; thin leaf cards & far impostors let bullets pass
      // and avoid ~150k extra triangle tests on every weapon shot.
      nearLeaves.userData.collide = false;
      midLeaves.userData.collide = false;
      for (const mesh of [nearBark, midBark]) ctx.collideMeshes.push(mesh);
      ctx.disposables.push(entry.wood, entry.leaves, entry.leavesMid, quad);
      if (entry.atlas?.rt) ctx.disposables.push(entry.atlas.rt);
      this.variants.push({
        items,
        nearBark,
        nearLeaves,
        midBark,
        midLeaves,
        far,
        farCells: far ? quad.attributes.aCell : null,
        atlas: entry.atlas,
      });
    }
    // Safety net: the manager is driven by `world.update(dt, time, camera)`. If an embedder
    // builds this world but never passes a camera (or rebuilds ONE tree in an isolated
    // context outside the update loop — see the map editor's authored layer), `update()`
    // never runs and every layer would stay `count 0 / visible false`: trees invisible and
    // unpickable. Seed all instances into L0 so "no update" degrades to full detail; the
    // first real update() re-buckets from the camera.
    this._primeNear();
  }

  _writeItem(mesh, index, matrix, tint) {
    matrix.toArray(mesh.instanceMatrix.array, index * 16);
    if (tint && mesh.instanceColor) {
      tint.toArray?.(mesh.instanceColor.array, index * 3);
    }
  }

  /** Put every instance in the L0 (near) layer until the first `update(camera)` runs. */
  _primeNear() {
    for (const layer of this.variants) {
      const count = layer.items.length;
      for (let i = 0; i < count; i++) {
        const item = layer.items[i];
        item.layer = 0;
        this._writeItem(layer.nearBark, i, item.matrix, null);
        this._writeItem(layer.nearLeaves, i, item.matrix, item.tint);
      }
      this._applyCount(layer.nearBark, count);
      this._applyCount(layer.nearLeaves, count);
      this._applyCount(layer.midBark, 0);
      this._applyCount(layer.midLeaves, 0);
      if (layer.far) this._applyCount(layer.far, 0);
    }
  }

  update(camera) {
    const cam = camera.position;
    const near2 = TREE_LOD.NEAR * TREE_LOD.NEAR;
    const mid2 = TREE_LOD.MID * TREE_LOD.MID;
    const far2 = TREE_LOD.FAR * TREE_LOD.FAR;
    const nearUp = (TREE_LOD.NEAR + 2.5) ** 2;
    const nearDown = (TREE_LOD.NEAR - 2.5) ** 2;
    const midUp = (TREE_LOD.MID + 2.5) ** 2;
    const midDown = (TREE_LOD.MID - 2.5) ** 2;

    const farCamMoved =
      !(
        Math.abs(cam.x - this._lastFarCamX) < 0.15 &&
        Math.abs(cam.y - this._lastFarCamY) < 0.15 &&
        Math.abs(cam.z - this._lastFarCamZ) < 0.15
      );
    let anyFarUpdated = false;

    for (const layer of this.variants) {
      let bucketChanged = false;
      let hasFar = false;
      for (const item of layer.items) {
        const dx = item.x - cam.x;
        const dz = item.z - cam.z;
        const d2 = dx * dx + dz * dz;
        let target;
        if (item.layer === 0) target = d2 < nearUp ? 0 : d2 < midUp ? 1 : d2 < far2 ? 2 : 3;
        else if (item.layer === 1) target = d2 < nearDown ? 0 : d2 < midUp ? 1 : d2 < far2 ? 2 : 3;
        else if (item.layer === 2) target = d2 < nearDown ? 0 : d2 < midDown ? 1 : d2 < far2 ? 2 : 3;
        else target = d2 < near2 ? 0 : d2 < mid2 ? 1 : d2 < far2 ? 2 : 3;
        if (target !== item.layer) {
          item.layer = target;
          bucketChanged = true;
        }
        if (target === 2) hasFar = true;
      }

      if (bucketChanged) {
        let n0 = 0;
        let n1 = 0;
        for (const item of layer.items) {
          if (item.layer === 0) {
            this._writeItem(layer.nearBark, n0, item.matrix, null);
            this._writeItem(layer.nearLeaves, n0, item.matrix, item.tint);
            n0++;
          } else if (item.layer === 1) {
            this._writeItem(layer.midBark, n1, item.matrix, null);
            this._writeItem(layer.midLeaves, n1, item.matrix, item.tint);
            n1++;
          }
        }
        this._applyCount(layer.nearBark, n0);
        this._applyCount(layer.nearLeaves, n0);
        this._applyCount(layer.midBark, n1);
        this._applyCount(layer.midLeaves, n1);
      }

      if (layer.far && (bucketChanged || (hasFar && farCamMoved))) {
        let n2 = 0;
        for (const item of layer.items) {
          if (item.layer !== 2) continue;
          // Match the full atlas projection, including the transparent area below the roots.
          const yaw = Math.atan2(cam.x - item.x, cam.z - item.z);
          const row = cam.y - item.y > BAKE_FOCUS_Y * item.s ? 1 : 0;
          const view = BAKE_VIEWS[row];
          this._quat.setFromAxisAngle(this._yAxis, yaw);
          this._pos.set(item.x, item.y + view.bottom * item.s, item.z);
          this._scale.set(2 * BAKE_HALF_SPAN * item.s, view.height * item.s, 1);
          this._matrix.compose(this._pos, this._quat, this._scale);
          this._matrix.toArray(layer.far.instanceMatrix.array, n2 * 16);
          // atlas cell: azimuth relative to the instance yaw, elevation row by camera height
          const rel = yaw - item.ry;
          const col = ((Math.round((rel / TAU) * AZIMUTH) % AZIMUTH) + AZIMUTH) % AZIMUTH;
          const cell = layer.farCells.array;
          cell[n2 * 2] = col / AZIMUTH;
          cell[n2 * 2 + 1] = row / ROWS;
          n2++;
        }
        this._applyCount(layer.far, n2);
        if (layer.farCells && n2 > 0) layer.farCells.needsUpdate = true;
        anyFarUpdated = true;
      }
    }

    if (anyFarUpdated) {
      this._lastFarCamX = cam.x;
      this._lastFarCamY = cam.y;
      this._lastFarCamZ = cam.z;
    }
  }

  _applyCount(mesh, count) {
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    for (const layer of this.variants) {
      for (const mesh of [layer.nearBark, layer.nearLeaves, layer.midBark, layer.midLeaves, layer.far]) {
        if (mesh) mesh.material?.dispose?.();
      }
      if (layer.atlas?.rt) layer.atlas.rt.dispose();
    }
    this.variants.length = 0;
  }
}

export default JungleTreeLod;
