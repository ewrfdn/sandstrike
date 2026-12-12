/**
 * Shared Crysis-style Nanosuit 2.0 procedural PBR materials & textures.
 *
 * Consumed by BOTH:
 *   - Full-body protagonist model (`src/models/player/nanosuit.js`)
 *   - First-person weapon hands/forearms (`src/models/weapons/hands.js`)
 *
 * Surface palette (matched to the nanosuit reference):
 *   - `matMuscle`     Deep charcoal braided carbon-myofiber muscle bundles
 *                     (longitudinal muscle cords + micro hex-carbon cross-weave)
 *   - `matMuscleDark` Deeper recessed myofiber under-layer (flexion zones)
 *   - `matArmor`      Weathered brushed titanium-gunmetal exosuit plating
 *                     (spine vertebrae, helmet shell, elbow/forearm/knuckle/shin plates)
 *   - `matArmorDark`  Dark anodized graphite sub-chassis & actuator collars
 *   - `matJoint`      Matte ballistic dark elastomer for deep joint crevices
 *   - `matVisor`      Glowing metallic crimson-ruby tactical visor
 *   - `matAccent`     Restrained amber-orange nanotech conduit trim & status nodes
 */
import * as THREE from 'three';
import { createMetalMaterial, createSteelPbr } from '../weapons/pbr-detail.js';

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}

function rngFrom(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d') };
}

function toTexture(canvas, { repeatX = 2, repeatY = 2, srgb = false, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural braided carbon-myofiber muscle textures (albedo + normal + ORM).
 * Generates longitudinal muscle cord ridges crossed by a fine braided carbon
 * micro-weave so limbs and torso read as synthetic artificial muscle bundles.
 */
export function createNanoMuscleMaps({
  size = 512,
  seed = 9101,
  repeatX = 3,
  repeatY = 3,
} = {}) {
  const N = size * size;
  const rng = rngFrom(seed);
  const height = new Float32Array(N);
  const cordMask = new Float32Array(N);

  // Subtle organic phase offsets per muscle cord along X
  const primaryBundles = 10;
  const subFibers = 40;
  const phase = new Float32Array(primaryBundles);
  for (let i = 0; i < primaryBundles; i++) phase[i] = rng() * Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      // Gently undulating longitudinal cord tracks (u varies slightly along v)
      const warp = Math.sin(v * Math.PI * 2) * 0.012 + Math.sin(v * Math.PI * 4 + 1.1) * 0.005;
      const uw = (u + warp + 1) % 1;

      // Primary muscle bundle profile (rounded ridges separated by deep dark grooves)
      const bCoord = uw * primaryBundles;
      const bIdx = Math.floor(bCoord) % primaryBundles;
      const bFrac = bCoord - Math.floor(bCoord);
      const ridge = Math.pow(Math.sin(bFrac * Math.PI), 0.62); // plump rounded cord

      // Fine secondary striated myofibers inside each bundle
      const subWave = 0.5 + 0.5 * Math.sin(uw * subFibers * Math.PI * 2 + phase[bIdx]);

      // Diagonal braided carbon-fiber micro-weave (signature Crysis hex/twill sheen)
      const dA = Math.sin((u * 76 + v * 76) * Math.PI * 2);
      const dB = Math.sin((u * 76 - v * 76) * Math.PI * 2);
      const weave = 0.5 + 0.25 * (dA * dB + Math.sin(v * 112 * Math.PI * 2) * 0.35);

      // Combine into normalized height
      const h = 0.14 + ridge * (0.56 + subWave * 0.16 + weave * 0.14);
      height[idx] = h;
      cordMask[idx] = ridge;
    }
  }

  const albedoData = new Uint8ClampedArray(N * 4);
  const normalData = new Uint8ClampedArray(N * 4);
  const ormData = new Uint8ClampedArray(N * 4);
  const k = (size / 22) * 1.15;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    const rowPrev = ((y - 1 + size) % size) * size;
    const rowNext = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;
      const j = i * 4;

      const h = height[i];
      const ridge = cordMask[i];

      // Deep obsidian-charcoal synthetic muscle albedo (matches Crysis dark myofibers)
      const lum = 13 + h * 34 + ridge * 7;
      albedoData[j] = clampByte(lum * 0.96);
      albedoData[j + 1] = clampByte(lum * 0.99);
      albedoData[j + 2] = clampByte(lum * 1.05);
      albedoData[j + 3] = 255;

      // Tangent-space normal (+Y up -> rowNext - rowPrev)
      const nx = (height[row + xPrev] - height[row + xNext]) * k;
      const ny = (height[rowNext + x] - height[rowPrev + x]) * k;
      const inv = 1 / Math.hypot(nx, ny, 1);
      normalData[j] = clampByte((nx * inv * 0.5 + 0.5) * 255);
      normalData[j + 1] = clampByte((ny * inv * 0.5 + 0.5) * 255);
      normalData[j + 2] = clampByte((inv * 0.5 + 0.5) * 255);
      normalData[j + 3] = 255;

      // ORM: crown of muscle cords catches satin graphite sheen; grooves stay deep matte
      const ao = 0.45 + 0.55 * ridge;
      const rough = 0.68 - ridge * 0.28 - (h - 0.5) * 0.10; // ~0.36 crown .. ~0.72 groove
      const metal = 0.14 + ridge * 0.24; // subtle synthetic carbon-metallic conductivity
      ormData[j] = clampByte(ao * 255);
      ormData[j + 1] = clampByte(Math.max(0.28, Math.min(0.86, rough)) * 255);
      ormData[j + 2] = clampByte(Math.max(0.08, Math.min(0.45, metal)) * 255);
      ormData[j + 3] = 255;
    }
  }

  const aC = makeCanvas(size);
  const aImg = aC.ctx.createImageData(size, size);
  aImg.data.set(albedoData);
  aC.ctx.putImageData(aImg, 0, 0);

  const nC = makeCanvas(size);
  const nImg = nC.ctx.createImageData(size, size);
  nImg.data.set(normalData);
  nC.ctx.putImageData(nImg, 0, 0);

  const oC = makeCanvas(size);
  const oImg = oC.ctx.createImageData(size, size);
  oImg.data.set(ormData);
  oC.ctx.putImageData(oImg, 0, 0);

  return {
    albedoMap: toTexture(aC.canvas, { repeatX, repeatY, srgb: true }),
    normalMap: toTexture(nC.canvas, { repeatX, repeatY, srgb: false }),
    ormMap: toTexture(oC.canvas, { repeatX, repeatY, srgb: false }),
  };
}

/**
 * Complete Nanosuit 2.0 material set (shared by protagonist & FP nanosuit arms).
 * Every texture is attached directly to returned materials so standard
 * `collectDisposables()` sweeps free 100% of GPU memory cleanly.
 */
export function createNanosuitMaterials({ seed = 9101 } = {}) {
  const muscleMaps = createNanoMuscleMaps({ size: 512, seed, repeatX: 2.0, repeatY: 2.0 });
  const steelPbr = createSteelPbr({ seed: seed + 31, repeatX: 3, repeatY: 2, base: '#dce0e5', roughPeak: 0.46 });

  // 1. Primary braided carbon-fiber synthetic muscle bundles
  const matMuscle = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: muscleMaps.albedoMap,
    normalMap: muscleMaps.normalMap,
    normalScale: new THREE.Vector2(0.78, 0.78),
    roughnessMap: muscleMaps.ormMap,
    metalnessMap: muscleMaps.ormMap,
    roughness: 0.96,
    metalness: 0.78,
    clearcoat: 0.12,
    clearcoatRoughness: 0.38,
    envMapIntensity: 0.92,
  });

  // 2. Deeper recessed carbon-fiber under-layer (underarms, waist flex, inner joints)
  const matMuscleDark = new THREE.MeshPhysicalMaterial({
    color: 0x767c84,
    map: muscleMaps.albedoMap,
    normalMap: muscleMaps.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: muscleMaps.ormMap,
    metalnessMap: muscleMaps.ormMap,
    roughness: 1.0,
    metalness: 0.72,
    clearcoat: 0.08,
    clearcoatRoughness: 0.42,
    envMapIntensity: 0.85,
  });

  // 3. Weathered brushed titanium-gunmetal exosuit armor plates
  //    (spine vertebrae, helmet crown/jaw, elbow/forearm gauntlets, knuckles, shins)
  const matArmor = createMetalMaterial(steelPbr, {
    tint: 0x8d959e,
    metalness: 0.88,
    roughness: 0.39,
    clearcoat: 0.1,
    clearcoatRoughness: 0.3,
    envMapIntensity: 1.12,
    normalScale: 0.1,
    edgeWear: 0.32,
    bareColor: 0xbac4ce,
    roughMin: 0.21,
  });

  // 4. Dark anodized graphite sub-armor (forehead band, inner gauntlet cuffs, belt)
  const matArmorDark = createMetalMaterial(steelPbr, {
    tint: 0x4b5158,
    metalness: 0.86,
    roughness: 0.45,
    clearcoat: 0.09,
    clearcoatRoughness: 0.32,
    envMapIntensity: 1.02,
    normalScale: 0.09,
    edgeWear: 0.26,
    bareColor: 0x8a929a,
    roughMin: 0.22,
  });

  // 5. Deep ballistic dark elastomer (joint seals, palm grip pads, boot soles)
  const matJoint = new THREE.MeshStandardMaterial({
    color: 0x1a1d21,
    metalness: 0.06,
    roughness: 0.82,
    envMapIntensity: 0.38,
  });

  // 6. Iconic glowing crimson-ruby tactical helmet visor
  const matVisor = new THREE.MeshPhysicalMaterial({
    color: 0x9e1218,
    emissive: 0x8e0d12,
    emissiveIntensity: 1.05,
    metalness: 0.68,
    roughness: 0.14,
    clearcoat: 0.92,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.35,
  });

  // 7. Restrained amber-orange nanotech seam / status conduit accents
  const matAccent = new THREE.MeshStandardMaterial({
    color: 0xd07224,
    emissive: 0x8a3a0a,
    emissiveIntensity: 0.72,
    metalness: 0.65,
    roughness: 0.3,
    envMapIntensity: 0.9,
  });

  matMuscle.name = 'nanoMuscle';
  matMuscleDark.name = 'nanoMuscleDark';
  matArmor.name = 'nanoArmor';
  matArmorDark.name = 'nanoArmorDark';
  matJoint.name = 'nanoJoint';
  matVisor.name = 'nanoVisor';
  matAccent.name = 'nanoAccent';

  return {
    matMuscle,
    matMuscleDark,
    matArmor,
    matArmorDark,
    matJoint,
    matVisor,
    matAccent,
  };
}
