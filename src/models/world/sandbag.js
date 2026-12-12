import * as THREE from 'three';
import { makeRNG } from '../../utils.js';
import { TAU, makeInstanced } from '../core.js';

export const meta = { id: 'sandbag', kind: 'world', group: 'clutter', label: '沙袋墙 · SANDBAG RUN' };

/** Preview builder (stage/WebUI): applies the stage layout, then builds the model. */
export function build(ctx) {
  ctx.data.layout.sandbagRuns = [[0, 0, 2.6, 0.95, 0.9]];
  buildSandbagFamily(ctx);
}

/** Map assembly builder: builds every instance from ctx.data.layout. */
export function buildWorld(ctx) {
  buildSandbagFamily(ctx);
}

// Longitudinal stations from the stitched end to the folded end. Each row gives
// the position, thickness and width as fractions of the unloaded dimensions.
const SECTIONS = [
  [-0.5, 0.10, 0.71], [-0.45, 0.47, 0.87], [-0.33, 0.89, 0.98],
  [-0.04, 1, 1], [0.28, 0.89, 0.94], [0.43, 0.53, 0.80], [0.5, 0.09, 0.61],
];

function makeBagGeometry(detail) {
  const frame = detail
    ? [0, 0.065, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4, Math.PI - 0.065,
      Math.PI, Math.PI + 0.065, 5 * Math.PI / 4, 3 * Math.PI / 2, 7 * Math.PI / 4, TAU - 0.065, TAU]
    : Array.from({ length: 9 }, (_, i) => i * Math.PI / 4);
  const stations = detail ? SECTIONS : SECTIONS.filter((_, i) => i !== 1 && i !== 5);
  const positions = [], uvs = [], colors = [], indices = [];
  for (const [x, thickness, width] of stations) {
    for (const angle of frame) {
      const sin = Math.sin(angle);
      const cos = Math.cos(angle);
      const seam = 1 - Math.min(1, Math.abs(sin) / 0.064);
      const crease = Math.sin(x * 15.7 + angle * 3) * Math.min(1, 0.25 + Math.abs(x) * 1.7);
      const y = Math.sign(sin) * Math.pow(Math.abs(sin), 0.73) * thickness * (0.48 + crease * 0.034);
      const z = Math.sign(cos) * Math.pow(Math.abs(cos), 0.72) * width * (0.49 + crease * 0.021 + seam * 0.008);
      const shade = 0.91 + y * 0.10 + crease * 0.062 - seam * (detail ? 0.17 : 0.06);
      positions.push(x, y, z);
      uvs.push(0.24 + (x + 0.5) * 1.24, angle / TAU * 2 + 0.12);
      colors.push(shade * 0.95, shade, shade * 0.97);
    }
  }
  const row = frame.length;
  for (let i = 0; i < stations.length - 1; i++) {
    for (let j = 0; j < row - 1; j++) {
      const a = i * row + j;
      indices.push(a, a + row, a + 1, a + 1, a + row, a + row + 1);
    }
  }
  for (const end of [0, stations.length - 1]) {
    const center = positions.length / 3;
    positions.push(stations[end][0], 0, 0);
    uvs.push(0.24 + (stations[end][0] + 0.5) * 1.24, 1.12);
    colors.push(0.82, 0.81, 0.78);
    for (let j = 0; j < row - 1; j++) {
      const edge = end * row + j;
      if (end === 0) indices.push(center, edge, edge + 1);
      else indices.push(center, edge + 1, edge);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildSandbagFamily(ctx) {
  const L = ctx.data.layout;
  const bagItems = [];
  const bagRng = makeRNG(707);
  for (const [x, z, w, d, h] of L.sandbagRuns) {
    const alongX = w >= d;
    const length = alongX ? w : d;
    const width = alongX ? d : w;
    const across = Math.max(1, Math.round(width / 0.48));
    const rows = Math.max(1, Math.round(h / 0.2));
    const count = Math.max(1, Math.round(length / 0.6));
    const courseHeight = h / rows;
    const bagLength = length / count;
    const bagWidth = width / across;
    for (let r = 0; r < rows; r++) {
      for (let a = 0; a < across; a++) {
        const shift = (r + a) % 2 * bagLength * 0.5;
        const offA = (a + 0.5) * bagWidth - width * 0.5;
        // Half bags close the ends of shifted courses. The packed rows give
        // uninterrupted cover at the same authored wall height.
        for (let i = 0; i <= count; i++) {
          const start = Math.max(0, i * bagLength - shift);
          const end = Math.min(length, (i + 1) * bagLength - shift);
          if (end - start <= 1e-7) continue;
          const along = (start + end - length) * 0.5 + (bagRng() - 0.5) * 0.037;
          bagItems.push({
            x: x + (alongX ? along : offA),
            y: (r + 0.5) * courseHeight + (bagRng() - 0.5) * 0.012 - 0.004,
            z: z + (alongX ? offA : along),
            ry: (alongX ? 0 : Math.PI / 2) + (bagRng() - 0.5) * 0.13 + (bagRng() > 0.5 ? Math.PI : 0),
            sx: (end - start) * (1.06 + bagRng() * 0.055),
            sy: courseHeight * (1.11 + bagRng() * 0.07),
            sz: bagWidth * (0.99 + bagRng() * 0.105),
          });
        }
      }
    }
  }
  if (bagItems.length) {
    makeInstanced(ctx, makeBagGeometry(ctx.stage === true), ctx.materials.sandbag, bagItems, 'sandbags', 'fabric', { seed: 43 });
  }
}
