import * as THREE from 'three';
import { configureTile } from './core.js';
import { materialBakes } from './material-bakes.js';

export async function bakedMaterialFiles() {
  if (globalThis.__BAKED__) return globalThis.__BAKED__;
  if (location.protocol === 'file:') return {};
  // The editor serves the repository assets directory as its Vite public root.
  const dir = typeof __BAKED_DIR__ === 'undefined' ? './assets/baked/' : __BAKED_DIR__;
  const base = new URL(dir, document.baseURI);
  try {
    const response = await fetch(new URL('manifest.json', base), { cache: 'no-cache' });
    if (!response.ok) return {};
    const manifest = await response.json();
    const urls = {};
    for (const id of Object.keys(materialBakes)) {
      const files = manifest.targets?.[id]?.files;
      if (!Array.isArray(files)) continue;
      for (const file of files) {
        const prefix = 'assets/baked/';
        if (typeof file?.path === 'string' && file.path.startsWith(prefix)) {
          urls[file.key] = new URL(file.path.slice(prefix.length), base).href;
        }
      }
    }
    return urls;
  } catch {
    return {};
  }
}

export async function loadMaterialSet(id, files, aniso, reg, rockBase) {
  const { slots, make } = materialBakes[id];
  const urls = slots.map((slot) => files[`${id}/${slot}.png`]);
  if (urls.every(Boolean)) {
    try {
      const images = await Promise.all(urls.map(async (url) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        return image;
      }));
      const set = {};
      for (const [i, slot] of slots.entries()) {
        set[slot] = reg(configureTile(new THREE.Texture(images[i]), { srgb: slot === 'map', aniso }));
      }
      if (id === 'stone' || id === 'adobe') set.roughnessMap = set.ormMap;
      return set;
    } catch (error) {
      console.warn(`[materials] Could not decode ${id}, using the procedural surface.`, error);
    }
  }
  return make(aniso, reg, rockBase);
}
