import { lerp, makeRNG, smoothstep } from '../utils.js';
import { TAU, ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm, wrapDraw } from './core.js';

// Abrasion tends to occur in small groups of parallel strokes. Wrap the whole
// group, including its endpoints, so a gouge continues across adjoining tiles.
function scratchMask(size, seed) {
  const ctx = ctxOf(el(size, size));
  const rng = makeRNG(seed);
  for (let group = 0; group < 48; group++) {
    const x = rng() * size;
    const y = rng() * size;
    const angle = rng() * Math.PI;
    const count = 1 + Math.floor(rng() * 5);
    for (let line = 0; line < count; line++) {
      const length = (0.008 + rng() ** 2 * 0.14) * size;
      const dx = Math.cos(angle) * length;
      const dy = Math.sin(angle) * length;
      const sx = x + (rng() - 0.5) * 12;
      const sy = y + (rng() - 0.5) * 12;
      const bend = (rng() - 0.5) * 3;
      ctx.strokeStyle = `rgba(255,255,255,${0.17 + rng() ** 1.7 * 0.79})`;
      ctx.lineWidth = 0.5 + rng() * 1.25;
      wrapDraw(ctx, size, sx, sy, length + 4, () => {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(sx + dx * 0.6, sy + dy * 0.6 + bend, sx + dx, sy + dy);
        ctx.stroke();
      });
    }
  }
  return ctx.getImageData(0, 0, size, size).data;
}

// Coating, oxide and exposed steel represent different surfaces. Their area
// fractions drive pigment, relief and both BRDF channels from the same sample.
export function makeSteelSurface(aniso, reg, finish) {
  const painted = finish === 'paint';
  const sheet = finish === 'sheet';
  const size = painted ? 1024 : 512;
  const seed = painted ? 2210 : sheet ? 4451 : 9917;
  const scratches = scratchMask(size, seed);
  const pigment = ctxOf(el(size, size));
  const relief = ctxOf(el(size, size));
  const packed = ctxOf(el(size, size));
  const color = pigment.createImageData(size, size);
  const height = relief.createImageData(size, size);
  const orm = packed.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const i = (y * size + x) * 4;
      const grain = hash2(x, y, seed) - 0.5;
      const patina = tileFbm(u, v, 4, seed);
      const flakes = tileFbm(u * 7, v * 7, 3, seed + 1);
      const brush = tileFbm(u * 2, v * 27, 2, seed + 2) - 0.5;
      const runoff = tileFbm(u * 11, v * 2, 2, seed + 3);
      const damage = patina * 0.55 + flakes * 0.34 + runoff * 0.11 + grain * 0.046;
      const scratch = scratches[i + 3] / 255;
      // Two panel courses, staggered half a tile. Rivet domes and sockets
      // share their centres with the wear around the fasteners.
      const row = Math.floor(v * 2);
      const px = (u + row * 0.5) % 1;
      const py = (v * 2) % 1;
      const edgeDist = Math.min(px, 1 - px, py * 0.5, (1 - py) * 0.5);
      const joint = painted ? 1 - smoothstep(0.0008, 0.0036, edgeDist) : 0;
      const rivetDist = Math.hypot(Math.min(px, 1 - px) - 0.028, Math.min(py, 1 - py) * 0.5 - 0.025);
      const dome = painted ? 1 - smoothstep(0, 0.007, rivetDist) : 0;
      const socket = painted ? 1 - smoothstep(0.006, 0.009, rivetDist) : 0;
      const edgeWear = painted ? (1 - smoothstep(0.003, 0.018, edgeDist)) * (0.06 + flakes * 0.09) : 0;
      const wear = damage + edgeWear;
      const chipped = painted ? smoothstep(0.56, 0.615, wear) : 1;
      const oxide = painted ? chipped * (1 - smoothstep(0.6, 0.68, wear)) * (1 - scratch) :
        smoothstep(sheet ? 0.52 : 0.31, sheet ? 0.64 : 0.48, damage) * (1 - scratch);
      const coating = painted ? (1 - chipped) * (1 - smoothstep(0.27, 0.85, scratch)) * (1 - dome) : 0;
      const bare = Math.max(0, 1 - oxide - coating);
      const iron = 185 + brush * 34 + grain * 7;
      const scale = 68 * (flakes - 0.5) + 36 * (patina - 0.5) + grain * 30;
      const dust = (patina - 0.5) * 32 + (runoff - 0.5) * 18 + (flakes - 0.5) * 8 + grain * 7;
      color.data[i]     = (84 + dust) * coating + (131 + scale) * oxide + iron * bare;
      color.data[i + 1] = (91 + dust) * coating + (70 + scale * 0.72) * oxide + (iron + 2) * bare;
      color.data[i + 2] = (72 + dust) * coating + (40 + scale * 0.52) * oxide + (iron + 4) * bare;

      const corrugation = sheet ? Math.cos(u * TAU * 8) * 0.32 : 0;
      const z = 0.5 + corrugation - joint * 0.20 - socket * 0.06 + dome * 0.26
        + coating * 0.045 + oxide * (0.1 * flakes + grain * 0.06) - scratch * 0.06 + brush * 0.025;
      height.data[i] = height.data[i + 1] = height.data[i + 2] = z * 255;
      orm.data[i] = (1 - 0.27 * joint - 0.16 * (socket - dome)) * 255;
      orm.data[i + 1] = ((0.43 + patina * 0.21 + runoff * 0.13 + scratch * 0.09) * coating + (0.74 + flakes * 0.22) * oxide
        + (lerp(0.27, 0.42, patina) + brush * 0.16) * bare) * 255;
      orm.data[i + 2] = bare * 255;
      color.data[i + 3] = height.data[i + 3] = orm.data[i + 3] = 255;
    }
  }
  pigment.putImageData(color, 0, 0);
  relief.putImageData(height, 0, 0);
  packed.putImageData(orm, 0, 0);
  return {
    map: reg(textureFromCanvas(pigment.canvas, { aniso })),
    normalMap: reg(normalFromHeightCanvas(relief.canvas, sheet ? 5 : 2.6, aniso, true)),
    ormMap: reg(textureFromCanvas(packed.canvas, { srgb: false, aniso })),
  };
}

export function makeMetal(aniso, reg) {
  return makeSteelSurface(aniso, reg, 'paint');
}
