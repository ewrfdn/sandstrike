/**
 * Coconut pinnae and rachises. The four atlas cells run from fresh olive
 * through mature green and sun-bleached leaves to hanging dry straw. Each cell
 * holds a petiole strip and three blades with their own colour and margin wear.
 */
import { clamp, lerp, smoothstep } from '../utils.js';
import { ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';

const CELL_W = 512;
const STRIP_H = 64;
const CELL_H = STRIP_H * 4;
const PALETTES = [
  { blade: [116, 140, 73], shaft: [140, 142, 79], rough: 0.65 },
  { blade: [66, 92, 54], shaft: [104, 117, 68], rough: 0.73 },
  { blade: [96, 110, 64], shaft: [125, 120, 73], rough: 0.81 },
  { blade: [133, 113, 78], shaft: [120, 101, 68], rough: 0.90 },
];

// The inset keeps filtering within a strip. Atlas rows are authored top-down.
export function frondUV(age, strip, along, across) {
  const u = 0.02 + 0.96 * along;
  const v = (strip + 0.07 + 0.86 * across) / 4;
  return [((age % 2) + u) * 0.5, 1 - (Math.floor(age / 2) + v) * 0.5];
}

export function makeTropicalFrond(aniso, reg) {
  const w = CELL_W * 2, h = CELL_H * 2;
  const pigment = ctxOf(el(w, h));
  const relief = ctxOf(el(w, h));
  const rough = ctxOf(el(w, h));
  const color = pigment.createImageData(w, h);
  const height = relief.createImageData(w, h);
  const roughness = rough.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const strip = Math.floor((y % CELL_H) / STRIP_H);
    const v = clamp(((y % STRIP_H + 0.5) / STRIP_H - 0.07) / 0.86, 0, 1);
    const side = v * 2 - 1;
    const rim = Math.abs(side);
    for (let x = 0; x < w; x++) {
      const u = clamp(((x % CELL_W + 0.5) / CELL_W - 0.02) / 0.96, 0, 1);
      const age = Math.floor(y / CELL_H) * 2 + Math.floor(x / CELL_W);
      const palette = PALETTES[age];
      const shaft = strip === 0;
      const base = shaft ? palette.shaft : palette.blade;
      const grain = hash2(x, y, 197 + age) - 0.5;
      const cloud = tileFbm(u * 1.8, v * 0.8, 3, 461 + strip * 19 + age);
      // Long vascular strands drift together towards the end of each blade.
      const veinWave = 0.5 + 0.5 * Math.cos((side * (7.5 + u) + cloud * 0.65) * Math.PI * 2);
      const vein = veinWave ** 4;
      const midrib = shaft ? 0 : Math.exp(-Math.abs(side) * 20) * (1 - 0.55 * u);
      const freckles = smoothstep(0.68, 0.81, tileFbm(u * 9, v * 2, 2, 871 + age + strip));
      const weather = shaft ? 0 : smoothstep(0.85, 1.03, u + (cloud - 0.48) * 0.52 + rim * 0.10);
      const scorch = weather * [0.18, 0.40, 0.86, 0.38][age];
      const patina = (cloud - 0.5) * (age === 3 ? 39 : 22) - freckles * (3 + age * 3);
      const fiber = vein * (shaft || age === 3 ? 9 : 5) + grain * 4;
      const stain = (strip - 2) * 4 + patina + fiber + midrib * 11;
      const i = (y * w + x) * 4;
      color.data[i] = lerp(base[0] + stain, 158 + patina, scorch);
      color.data[i + 1] = lerp(base[1] + stain, 128 + patina, scorch);
      color.data[i + 2] = lerp(base[2] + stain, 76 + patina, scorch);
      // Sparse chips in embrittled margins. The tapered geometry supplies the silhouette.
      const chipped = age >= 2 && !shaft && u > 0.52 && rim > 0.75 && freckles > (1 - rim) * 5 + 0.13;
      color.data[i + 3] = chipped ? 0 : 255;
      const z = 122 + midrib * 21 + vein * (age === 3 ? 7 : 4) + cloud * 5;
      const r = (palette.rough + weather * 0.075 + (cloud - 0.5) * 0.08 + vein * 0.018) * 255;
      height.data[i] = height.data[i + 1] = height.data[i + 2] = z;
      roughness.data[i] = roughness.data[i + 1] = roughness.data[i + 2] = r;
      height.data[i + 3] = roughness.data[i + 3] = 255;
    }
  }
  pigment.putImageData(color, 0, 0);
  relief.putImageData(height, 0, 0);
  rough.putImageData(roughness, 0, 0);
  return {
    map: reg(textureFromCanvas(pigment.canvas, { aniso })),
    normalMap: reg(normalFromHeightCanvas(relief.canvas, 1.4, aniso, true)),
    roughnessMap: reg(textureFromCanvas(rough.canvas, { srgb: false, aniso })),
  };
}
