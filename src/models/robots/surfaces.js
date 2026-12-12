import * as THREE from 'three';
import { clamp, lerp, makeRNG } from '../../utils.js';

// One atlas keeps all finishes in the same body mesh on each animated part.
const TILE = 128;
const WIDTH = TILE * 4;
const HEIGHT = TILE * 2;
const PROFILES = {
  armor: { metalness: 0.42, roughness: 0.45, abrasion: 0.70 },
  dark: { metalness: 0.08, roughness: 0.77, abrasion: 0.16 },
  trim: { metalness: 0.91, roughness: 0.30, abrasion: 0.46 },
  gun: { metalness: 0.81, roughness: 0.38, abrasion: 0.60 },
  accent: { metalness: 0.17, roughness: 0.57, abrasion: 0.33 },
};
const TILES = Object.keys(PROFILES);

export function surfaceRegion(surface, variation) {
  const tile = TILES.indexOf(surface);
  // Stay inside the tile's gutter for mip filtering and vary the crop per part.
  return {
    u: ((tile % 4) * TILE + 10 + 12 * variation) / WIDTH,
    v: (Math.floor(tile / 4) * TILE + 22 - 12 * variation) / HEIGHT,
    width: 96 / WIDTH,
    height: 96 / HEIGHT,
  };
}

function bakeTile(tile, profile, albedo, normal, orm) {
  const rng = makeRNG(7919 + tile * 131);
  const patches = Float32Array.from({ length: 64 }, rng);
  const brush = Float32Array.from({ length: TILE }, rng);
  const scratches = new Float32Array(TILE * TILE);
  const relief = new Float32Array(TILE * TILE);
  const tileX = (tile % 4) * TILE;
  const tileY = Math.floor(tile / 4) * TILE;

  // Sparse, short scuffs across the finer milling marks.
  for (let stroke = 0; stroke < 35; stroke++) {
    const x = rng() * TILE;
    const y = rng() * TILE;
    const length = Math.round(4 + rng() ** 2 * 28);
    const rise = (rng() - 0.5) * 0.62;
    const strength = (0.25 + rng() * 0.75) * profile.abrasion;
    for (let step = 0; step < length; step++) {
      const px = Math.floor(x + step) % TILE;
      const py = (y + step * rise + TILE) % TILE;
      const row = Math.floor(py);
      const coverage = py - row;
      const wear = Math.sin(Math.PI * (step + 0.5) / length) * strength;
      scratches[row * TILE + px] += wear * (1 - coverage);
      scratches[((row + 1) % TILE) * TILE + px] += wear * coverage;
    }
  }

  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const gx = x / 16;
      const gy = y / 16;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      const tx = gx - ix;
      const ty = gy - iy;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const nextX = (ix + 1) % 8;
      const nextY = ((iy + 1) % 8) * 8;
      const a = lerp(patches[iy * 8 + ix], patches[iy * 8 + nextX], sx);
      const b = lerp(patches[nextY + ix], patches[nextY + nextX], sx);
      const patina = lerp(a, b, sy);
      const i = y * TILE + x;
      const mark = clamp(scratches[i], 0, 1);
      const grain = (brush[y] - 0.5) * profile.abrasion * (0.55 + 0.8 * patina);
      relief[i] = patina * 0.050 + grain * 0.025 + rng() * 0.022 - mark * 0.24;

      const pixel = ((tileY + y) * WIDTH + tileX + x) * 4;
      const colour = 0.85 + patina * 0.105 + grain * 0.018 + mark * 0.23;
      const shade = Math.round(clamp(colour, 0, 1) * 255);
      albedo[pixel] = albedo[pixel + 1] = albedo[pixel + 2] = shade;
      const roughness = profile.roughness + (patina - 0.5) * 0.145 + grain * 0.035 - mark * 0.30;
      orm[pixel + 1] = Math.round(clamp(roughness, 0.22, 0.90) * 255);
      orm[pixel + 2] = Math.round(lerp(profile.metalness, 0.94, mark) * 255);
    }
  }

  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const dx = relief[y * TILE + (x + TILE - 1) % TILE] - relief[y * TILE + (x + 1) % TILE];
      const dy = relief[((y + TILE - 1) % TILE) * TILE + x] - relief[((y + 1) % TILE) * TILE + x];
      const z = 1 / Math.hypot(dx, dy, 1);
      const pixel = ((tileY + y) * WIDTH + tileX + x) * 4;
      normal[pixel] = Math.round((dx * z + 1) * 127.5);
      normal[pixel + 1] = Math.round((dy * z + 1) * 127.5);
      normal[pixel + 2] = Math.round((z + 1) * 127.5);
    }
  }
}

let baked;

export function createRobotSurfaceMaps() {
  if (!baked) {
    const albedo = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
    const normal = new Uint8Array(WIDTH * HEIGHT * 4);
    const orm = new Uint8Array(WIDTH * HEIGHT * 4).fill(255);
    for (let pixel = 0; pixel < normal.length; pixel += 4) {
      normal[pixel] = normal[pixel + 1] = 128;
      normal[pixel + 2] = normal[pixel + 3] = 255;
      orm[pixel + 1] = 128;
      orm[pixel + 2] = 96;
    }
    TILES.forEach((surface, tile) => bakeTile(tile, PROFILES[surface], albedo, normal, orm));
    baked = [albedo, normal, orm];
  }

  return baked.map((pixels, index) => {
    const texture = new THREE.DataTexture(pixels, WIDTH, HEIGHT);
    texture.name = ['robot finish color', 'robot finish normal', 'robot finish roughness and metalness'][index];
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return texture;
  });
}
