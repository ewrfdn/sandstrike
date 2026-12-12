import * as THREE from 'three';
import { makeRNG } from '../../utils.js';
import { boltGeo, plateGeo, put } from './detail.js';

export const meta = { id: 'monument', kind: 'world', group: 'hero', label: '纪念碑 · MONUMENT' };

const STONE = 'monumentStone';
const TILE = 1.65;
const STONE_TONES = [0xc4c2b9, 0xd8d5ca, 0xd9ddd6, 0xb8b9b1, 0xd0cbc2].map((hex) => new THREE.Color(hex));

/** A dressed block with uneven corner cuts and shallow bevels around its bedding faces. */
function dressedStone(width, height, depth, bevel, seed, chipped, detail, gain) {
  const rng = makeRNG(seed);
  const hx = width / 2;
  const hz = depth / 2;
  const cut = Math.min(hx, hz) * 0.15;
  const [nw, ne, se, sw] = Array.from({ length: 4 }, (_, i) =>
    cut * (0.62 + rng() * 0.62 + (chipped && i === 2 ? 1.5 : 0)));
  const outline = [
    [-hx + nw, -hz], [hx - ne, -hz], [hx, -hz + ne], [hx, hz - se],
    [hx - se, hz], [-hx + sw, hz], [-hx, hz - sw], [-hx, -hz + nw],
  ];
  const b = Math.min(bevel, height * 0.22, Math.min(hx, hz) * 0.16);
  const levels = [[0, b], [b, 0], [height - b, 0], [height, b]];
  const tone = STONE_TONES[Math.floor(rng() * STONE_TONES.length)];
  const offsetU = rng();
  const offsetV = rng();
  const phase = rng() * Math.PI * 2;
  const p = [];
  const uv = [];
  const colors = [];
  let run = 0;

  function corner(i, level) {
    const [y, inset] = levels[level];
    const [x, z] = outline[i];
    return [x * (1 - inset / hx), y, z * (1 - inset / hz)];
  }

  function vertex(x, y, z, u, v, top = false) {
    p.push(x, y, z);
    uv.push(offsetU + u / TILE, offsetV + v / TILE);
    const grain = 0.052 * Math.sin(x * 6.1 + y * 4.8 + z * 5.6 + phase);
    const streakWave = 0.5 + 0.5 * Math.sin((x + z) * 11.8 + Math.sin(y * 4.2) * 0.24 + phase);
    const streak = top ? 0 : Math.pow(streakWave, 4) * (0.105 + 0.10 * (1 - y / height));
    const shade = ((top ? 1.03 : 0.97) + grain - streak) * gain;
    colors.push(tone.r * shade, tone.g * (shade + streak * 0.09), tone.b * (shade - streak * 0.09));
  }

  // Subdivide the broad faces so the subdued vertical runoff interpolates along them.
  for (let i = 0; i < outline.length; i++) {
    const next = (i + 1) % outline.length;
    const width = Math.hypot(outline[i][0] - outline[next][0], outline[i][1] - outline[next][1]);
    for (let level = 0; level < levels.length - 1; level++) {
      const a = corner(i, level), b = corner(next, level);
      const c = corner(i, level + 1), d = corner(next, level + 1);
      const cols = level === 1 ? Math.ceil(width / (detail ? 0.28 : 0.52)) : 1;
      const rows = level === 1 ? Math.ceil((c[1] - a[1]) / (detail ? 0.34 : 0.54)) : 1;
      const side = (s, t) => {
        const x = THREE.MathUtils.lerp(THREE.MathUtils.lerp(a[0], b[0], s), THREE.MathUtils.lerp(c[0], d[0], s), t);
        const y = THREE.MathUtils.lerp(a[1], c[1], t);
        const z = THREE.MathUtils.lerp(THREE.MathUtils.lerp(a[2], b[2], s), THREE.MathUtils.lerp(c[2], d[2], s), t);
        vertex(x, y, z, run + s * width, y);
      };
      for (let row = 0; row < rows; row++) {
        const low = row / rows, high = (row + 1) / rows;
        for (let col = 0; col < cols; col++) {
          const left = col / cols, right = (col + 1) / cols;
          side(left, low); side(left, high); side(right, low);
          side(right, low); side(left, high); side(right, high);
        }
      }
    }
    const floor = corner(i, 0), floorNext = corner(next, 0);
    const roof = corner(i, levels.length - 1), roofNext = corner(next, levels.length - 1);
    vertex(0, 0, 0, 0, 0);
    vertex(...floor, floor[0], floor[2]);
    vertex(...floorNext, floorNext[0], floorNext[2]);
    vertex(0, height, 0, 0, 0, true);
    vertex(...roofNext, roofNext[0], -roofNext[2], true);
    vertex(...roof, roof[0], -roof[2], true);
    run += width;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The courtyard obelisk. Preview, placed models and the map share these masonry dimensions. */
export function addMonument(ctx) {
  const { x, z } = ctx.data.layout.hero.monument;
  const detail = ctx.stage === true;
  let seed = 24850;
  const stone = (dx, y, dz, width, height, depth, bevel = 0.02, turn = 0, chipped = false, gain = 1) =>
    put(ctx, STONE, dressedStone(width, height, depth, bevel, ++seed, chipped, detail, gain), x + dx, y, z + dz, 0, turn);

  // The outer ashlar courses have real joints and a recessed bedding core.
  stone(0, 0, 0, 3.50, 0.21, 3.50, 0.045);
  stone(0, 0.19, 0, 3.33, 0.51, 3.33, 0.02, 0, false, 0.65);
  for (const dx of [-1, 0, 1]) {
    for (const dz of [-1, 0, 1]) {
      if (dx === 0 && dz === 0) continue;
      stone(dx * 1.146, 0.212, dz * 1.146, 1.134, 0.456, 1.134, 0.032, 0, dx === dz);
    }
  }
  stone(0, 0.659, 0, 3.47, 0.085, 3.47, 0.021);
  stone(0, 0.732, 0, 3.50, 0.168, 3.50, 0.040, 0, true);
  stone(0, 0.9, 0, 2.24, 0.095, 2.24, 0.022);
  stone(0, 0.995, 0, 2.11, 0.173, 2.11, 0.025, 0, true);
  stone(0, 1.168, 0, 2.21, 0.082, 2.21, 0.021);

  // Broad single-stone faces and recessed channels for the emitter hardware.
  stone(0, 1.25, 0, 1.29, 0.16, 1.29, 0.028);
  stone(0, 1.41, 0, 1.24, 0.73, 1.24, 0.036, 0, true);
  stone(0, 2.11, 0, 0.904, 1.575, 0.904, 0.02);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      stone(sx * 0.361, 2.13, sz * 0.361, 0.526, 0.736, 0.526, 0.021);
      stone(sx * 0.361, 2.877, sz * 0.361, 0.526, 0.825, 0.526, 0.027, 0, sx !== sz);
    }
  }
  stone(0, 3.699, 0, 1.25, 0.365, 1.25, 0.026, 0, true);
  stone(0, 4.064, 0, 1.20, 0.188, 1.20, 0.035);
  stone(-0.017, 4.252, 0.014, 1.35, 0.248, 1.35, 0.045, 0.145, true);

  for (let face = 0; face < 4; face++) {
    const angle = face * Math.PI / 2;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const plate = (material, tangent, y, outward, w, h, d, bevel = 0.005) => {
      put(ctx, material, plateGeo(w - 2 * bevel, h - 2 * bevel, d, { bevel, tile: 0.78 }),
        x + tangent * cos + outward * sin, y, z + outward * cos - tangent * sin, 0, angle);
    };
    plate('metalDark', 0, 2.92, 0.476, 0.211, 1.52, 0.052);
    // The lenses sit behind the stone surface and the protective metal frame.
    for (const y of [2.411, 2.922, 3.433]) {
      plate('dark', 0, y, 0.508, 0.136, 0.415, 0.023);
      plate('glowCyan', 0, y, 0.528, 0.060, 0.331, 0.013, 0.002);
    }
    for (const u of [-0.084, 0.084]) plate('metalDark', u, 2.925, 0.538, 0.027, 1.35, 0.035);
    for (const y of [1.955, 2.90, 3.824]) {
      // Sectioned straps sit tight against the masonry rather than forming a floating hoop.
      plate('metalDark', 0, y, 0.631, 1.24, 0.076, 0.038);
      for (const u of [-0.53, 0.53]) {
        put(ctx, 'metalDark', boltGeo(0.017, 0.014, { washer: detail }),
          x + u * cos + 0.659 * sin, y, z + 0.659 * cos - u * sin, Math.PI / 2, angle);
      }
    }
    plate('metalDark', 0, 1.668, 0.624, 0.405, 0.245, 0.033, 0.009);
    for (let line = 0; line < 3; line++) {
      plate('dark', 0, 1.625 + line * 0.042, 0.643, 0.225 + line * 0.023, 0.012, 0.007, 0.001);
    }
  }

  ctx.req.lights.push({ x, y: 3.2, z, color: 0x73e6ff, intensity: 5, distance: 7, kind: 'pulse' });
  ctx.req.decals.push({ x, y: 0.03, z, rx: -Math.PI / 2, ry: 0, cell: 'chevrons', w: 3.0, h: 3.0, opacity: 0.6 });
}

/** Isolated model catalogue / editor placement. */
export function build(ctx) {
  addMonument(ctx);
}

/** Standalone map assembly. The colonnade owns its surrounding structures. */
export function buildWorld(ctx) {
  addMonument(ctx);
}
