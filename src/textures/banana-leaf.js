/** Banana blades with separate pigment, relief and roughness. The cells follow
 * the same top-left / top-right / bottom-left / bottom-right UVs as broadleaf.
 * Along U from base to tip, across V from margin to margin. */
import { clamp, lerp, makeRNG, smoothstep } from '../utils.js';
import { TAU, ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';
import { bleedAlphaRgb } from './broadleaf.js';

const CELL = 512;
const SIZE = CELL * 2;
const ROOT = 0.046;
const TIP = 0.957;

const PROFILES = [
  { color: [61, 102, 59], seed: 2187, tears: 0, width: 0.425, wear: 0.15, rough: 0.89 },
  { color: [54, 91, 54], seed: 4439, tears: 7, width: 0.43, wear: 0.31, rough: 0.90 },
  { color: [74, 116, 64], seed: 6281, tears: 0, width: 0.413, wear: 0.04, rough: 0.86 },
  { color: [73, 94, 55], seed: 8563, tears: 9, width: 0.418, wear: 0.88, rough: 0.96 },
];

function growTears({ tears, seed, wear }) {
  const rng = makeRNG(seed);
  const margins = [[], []];
  let previousMargin = -1;
  let sameMarginCount = 0;
  for (let i = 0; i < tears; i++) {
    const along = 0.14 + (i + 0.2 + rng() * 0.6) / tears * 0.7;
    let margin = rng() > 0.5 ? 1 : 0;
    if (margin === previousMargin && sameMarginCount === 2) margin = 1 - margin;
    sameMarginCount = margin === previousMargin ? sameMarginCount + 1 : 1;
    previousMargin = margin;
    margins[margin].push({
      along,
      depth: 0.24 + 0.51 * rng() + (1 - wear) * 0.12,
      width: 0.0025 + rng() * (0.005 + wear * 0.004),
      bend: (rng() - 0.5) * 0.024,
      phase: rng() * TAU,
    });
  }
  return margins;
}

// Banana blades tear along lateral veins. Each split is widest at the exposed
// margin and tapers into a curled, irregular hairline through the lamina.
function tearDistance(cuts, along, outward) {
  let distance = Infinity;
  for (const cut of cuts) {
    if (outward < cut.depth || Math.abs(along - cut.along) > 0.035) continue;
    const progress = clamp((outward - cut.depth) / (1 - cut.depth), 0, 1);
    const curve = cut.bend * progress * progress + 0.0021 * progress * Math.sin(cut.phase + progress * 13);
    const open = cut.width * progress ** 0.67;
    distance = Math.min(distance, Math.abs(along - cut.along - curve) - open);
  }
  return distance;
}

function paintBlade(profile, cell, pigment, relief, roughness) {
  const margins = growTears(profile);
  const ox = (cell % 2) * CELL;
  const oy = Math.floor(cell / 2) * CELL;
  const [red, green, blue] = profile.color;
  for (let y = 0; y < CELL; y++) {
    const across = (y + 0.5) / CELL - 0.5;
    const margin = across < 0 ? 0 : 1;
    const side = across < 0 ? -1 : 1;
    for (let x = 0; x < CELL; x++) {
      const i = ((oy + y) * SIZE + ox + x) * 4;
      const along = ((x + 0.5) / CELL - ROOT) / (TIP - ROOT);
      relief[i] = relief[i + 1] = relief[i + 2] = 126;
      roughness[i] = roughness[i + 1] = roughness[i + 2] = profile.rough * 255;
      relief[i + 3] = roughness[i + 3] = 255;
      if (along <= 0 || along >= 1) continue;

      const wave = Math.sin(Math.PI * along);
      const shoulder = Math.sin(Math.PI * along ** 0.84) ** 0.51;
      const ripple = 1 + (0.018 * Math.sin(along * 98 + margin * 1.8) + 0.028 * Math.sin(along * 14 + cell)) * wave;
      const center = 0.012 * wave * Math.sin(TAU * along + cell * 1.4);
      const half = profile.width * shoulder * ripple * (1 + (center * 2 + 0.024) * side);
      const fromCenter = Math.abs(across - center);
      const outward = fromCenter / half;
      const edge = half - fromCenter;
      if (edge < -1.5 / CELL) continue;

      const veinOrigin = along - 0.075 * outward ** 0.9 - 0.016 * outward * outward;
      const tear = tearDistance(margins[margin], veinOrigin, outward);
      const alpha = smoothstep(-0.9, 0.9, Math.min(edge, tear) * CELL);
      if (alpha <= 0) continue;

      const cloud = tileFbm(along * 1.7, across * 0.85 + 0.5, 3, profile.seed);
      const fine = tileFbm(along * 6.0, across * 2.1 + 1.1, 2, profile.seed + 61);
      const grain = hash2(x, y, profile.seed) - 0.5;
      const rib = Math.exp(-fromCenter * (137 + 265 * along)) * (1 - 0.62 * along);
      const striation = 0.5 + 0.5 * Math.cos((veinOrigin * 43 + 0.19 * Math.sin(along * 37 + margin) + 0.2 * fine) * TAU);
      const secondary = striation ** 6 * (0.47 + 0.48 * fine);
      const patina = (cloud - 0.5) * 23 + (fine - 0.5) * 9 + grain * 4;
      const fade = 1 - smoothstep(0.44, 0.91, outward) * 0.13;
      const edgeWear = smoothstep(0.88, 1.08, outward + (cloud - 0.5) * 0.25);
      const tipWear = smoothstep(0.81, 0.98, along + (fine - 0.5) * 0.12);
      const splitWear = 1 - smoothstep(0.001, 0.011, tear);
      const wear = clamp((0.78 * edgeWear + 0.46 * tipWear + 0.67 * splitWear) * profile.wear, 0, 1);
      pigment[i] = lerp(red * fade + patina + rib * 40 + secondary * 8, 121 + patina, wear);
      pigment[i + 1] = lerp(green * fade + patina + rib * 34 + secondary * 7, 104 + patina, wear);
      pigment[i + 2] = lerp(blue * fade + patina + rib * 13 + secondary * 3, 61 + patina, wear);
      pigment[i + 3] = alpha * 255;

      // Fade relief at the cut edges to avoid bright normal-map outlines.
      const reliefMask = smoothstep(0, 0.022, Math.min(edge, tear));
      const height = 126 + (rib * 16 + secondary * 5 + (fine - 0.5) * 3.5) * reliefMask;
      const rough = (profile.rough + (cloud - 0.5) * 0.08 + wear * 0.03) * 255;
      relief[i] = relief[i + 1] = relief[i + 2] = height;
      roughness[i] = roughness[i + 1] = roughness[i + 2] = rough;
    }
  }
}

export function makeBananaLeaf(aniso, reg) {
  const pigment = ctxOf(el(SIZE, SIZE));
  const relief = ctxOf(el(SIZE, SIZE));
  const roughness = ctxOf(el(SIZE, SIZE));
  const colorImg = pigment.createImageData(SIZE, SIZE);
  const heightImg = relief.createImageData(SIZE, SIZE);
  const roughImg = roughness.createImageData(SIZE, SIZE);
  PROFILES.forEach((profile, i) => paintBlade(profile, i, colorImg.data, heightImg.data, roughImg.data));
  pigment.putImageData(colorImg, 0, 0);
  relief.putImageData(heightImg, 0, 0);
  roughness.putImageData(roughImg, 0, 0);
  bleedAlphaRgb(pigment.canvas, 8);
  return {
    map: reg(textureFromCanvas(pigment.canvas, { aniso })),
    normalMap: reg(normalFromHeightCanvas(relief.canvas, 1.45, aniso, true)),
    roughnessMap: reg(textureFromCanvas(roughness.canvas, { srgb: false, aniso })),
  };
}
