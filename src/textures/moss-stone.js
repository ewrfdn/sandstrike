/**
 * Moss weathering for island stone, sharing the underlying rock relief with
 * bare boulders and masonry. The models already supply the masonry joints.
 */
import { makeRNG, smoothstep } from '../utils.js';
import { TAU, ctxOf, el, fillCanvas, tileFbm, wrapDraw } from './core.js';
import { bakeBedrock, rockTextureSet } from './bedrock.js';

const S = 1024; // original drawing coordinates for the moss fibres
const MASK_SIZE = 512;

const MOSS_SHADOW = [30, 42, 24];
const MOSS_TONES = [
  { dark: [40, 57, 30], mid: [72, 104, 56], light: [112, 134, 62], pale: [148, 156, 86] },
  { dark: [49, 60, 29], mid: [86, 104, 48], light: [128, 138, 60], pale: [162, 166, 92] },
  { dark: [34, 50, 31], mid: [62, 88, 52], light: [98, 122, 64], pale: [138, 150, 88] },
];

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;

/** Moss coverage field (tileable): broken colonies, ragged edges, small holes. */
function mossValue(u, v) {
  const patch =
    0.5
    + 0.26 * Math.sin(TAU * (u * 2 + 0.11))
    + 0.18 * Math.cos(TAU * (v + 0.37))
    + 0.2 * Math.sin(TAU * (u * 3 - v * 2 + 0.23))
    + 0.13 * Math.cos(TAU * (u * 5 + v * 3 + 0.61));
  const f = tileFbm(u, v, 5, 933);
  const fine = tileFbm(u, v, 3, 2911);
  return patch * 0.34 + f * 0.9 - fine * 0.17;
}

/** Moss coverage mask (white RGB + moss amount in alpha), tileable, soft edges. */
function buildMossMask() {
  const c = el(MASK_SIZE, MASK_SIZE);
  const ctx = ctxOf(c);
  const img = ctx.createImageData(MASK_SIZE, MASK_SIZE);
  const d = img.data;
  let i = 0;
  for (let y = 0; y < MASK_SIZE; y++) {
    const v = y / MASK_SIZE;
    for (let x = 0; x < MASK_SIZE; x++) {
      const u = x / MASK_SIZE;
      const m = smoothstep(0.53, 0.70, mossValue(u, v)) * 255;
      d[i++] = 255;
      d[i++] = 255;
      d[i++] = 255;
      d[i++] = m;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Sample the same moss field on the CPU so details are only drawn where moss has coverage. */
function mossFieldAt(u, v) {
  return mossValue(u, v);
}

/** Moss colony detail: clumps, fibre hairs, fuzzy edge fringe and specks. */
function buildMossDetail() {
  const rng = makeRNG(3131);
  const clumps = [];
  const hairs = [];
  const fringe = [];
  const specks = [];
  let guard = 0;
  while (clumps.length < 1900 && guard++ < 30000) {
    const x = rng() * S;
    const y = rng() * S;
    if (mossFieldAt(x / S, y / S) < 0.53) continue;
    const toneIdx = Math.floor(rng() * MOSS_TONES.length);
    clumps.push({
      x,
      y,
      rx: 2.5 + rng() * 17,
      ry: 2.2 + rng() * 14,
      rot: rng() * TAU,
      tone: MOSS_TONES[toneIdx],
      shade: rng(),
      seed: Math.floor(rng() * 1e9),
    });
  }
  guard = 0;
  while (hairs.length < 2600 && guard++ < 40000) {
    const x = rng() * S;
    const y = rng() * S;
    if (mossFieldAt(x / S, y / S) < 0.58) continue;
    hairs.push({ x, y, len: 3 + rng() * 13, ang: rng() * TAU, tone: rng(), alpha: 0.1 + rng() * 0.3 });
  }
  // ragged fringe: short fibres sticking out along the colony boundary
  guard = 0;
  while (fringe.length < 1900 && guard++ < 80000) {
    const x = rng() * S;
    const y = rng() * S;
    const val = mossFieldAt(x / S, y / S);
    if (val < 0.455 || val > 0.63) continue;
    fringe.push({ x, y, len: 4 + rng() * 17, ang: rng() * TAU, tone: rng(), alpha: 0.2 + rng() * 0.4 });
  }
  guard = 0;
  while (specks.length < 1500 && guard++ < 30000) {
    const x = rng() * S;
    const y = rng() * S;
    if (mossFieldAt(x / S, y / S) < 0.56) continue;
    specks.push({ x, y, r: 0.5 + rng() * 2.6, tone: rng(), bright: rng() > 0.45 });
  }
  return { clumps, hairs, fringe, specks };
}

/** Moss albedo layer: dark damp bed, lit cushion crowns, fibre fuzz, specks. */
function drawMossLayer(size) {
  const layer = el(size, size);
  const ctx = ctxOf(layer);
  const rng = makeRNG(7710);
  fillCanvas(ctx, size, size, css(mix(MOSS_TONES[0].dark, MOSS_TONES[0].mid, 0.35)));

  // broad light/dark structure so the moss is not a flat green sheet
  for (let i = 0; i < 52; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = size * (0.04 + rng() * 0.17);
    const dark = rng() > 0.4;
    const a = (dark ? 0.2 : 0.13) + rng() * 0.24;
    wrapDraw(ctx, size, x, y, r + 8, (c) => {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, dark ? css(MOSS_TONES[2].dark, a) : css(MOSS_TONES[1].light, a * 0.8));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    });
  }

  const scale = size / S;
  const { clumps, hairs, fringe, specks } = buildMossDetail();
  // clump bodies: shadowed base + lit crown, giving the moss real relief
  for (const cl of clumps) {
    const x = cl.x * scale;
    const y = cl.y * scale;
    const rx = cl.rx * scale;
    const ry = cl.ry * scale;
    const tone = cl.tone;
    const body = cl.shade < 0.34 ? mix(tone.dark, tone.mid, cl.shade * 2.6)
      : cl.shade < 0.88 ? mix(tone.mid, tone.light, (cl.shade - 0.34) * 1.75)
        : mix(tone.light, tone.pale, (cl.shade - 0.88) * 2.2);
    wrapDraw(ctx, size, x, y, Math.max(rx, ry) + 6, (c) => {
      c.fillStyle = css(mix(body, MOSS_SHADOW, 0.55), 0.7);
      c.beginPath();
      c.ellipse(x + rx * 0.18, y + ry * 0.22, rx, ry, cl.rot, 0, TAU);
      c.fill();
      c.fillStyle = css(body, 0.78);
      c.beginPath();
      c.ellipse(x, y, rx, ry, cl.rot, 0, TAU);
      c.fill();
      c.fillStyle = css(mix(body, tone.light, 0.32), 0.34);
      c.beginPath();
      c.ellipse(x - rx * 0.2, y - ry * 0.24, rx * 0.42, ry * 0.32, cl.rot, 0, TAU);
      c.fill();
    });
  }
  // dark interstitial gaps keep the cushions from fusing into flat paint
  const irng = makeRNG(9182);
  for (let i = 0; i < 420; i++) {
    const x = irng() * size;
    const y = irng() * size;
    const r = 1.5 + irng() * 7;
    wrapDraw(ctx, size, x, y, r + 4, (c) => {
      c.fillStyle = css(MOSS_SHADOW, 0.12 + irng() * 0.24);
      c.beginPath();
      c.ellipse(x, y, r, r * (0.5 + irng() * 0.6), irng() * TAU, 0, TAU);
      c.fill();
    });
  }
  // fibre hairs give the velvety texture
  for (const h of hairs) {
    const x = h.x * scale;
    const y = h.y * scale;
    const len = h.len * scale;
    const col = h.tone > 0.6 ? MOSS_TONES[1].light : h.tone > 0.3 ? MOSS_TONES[0].mid : MOSS_TONES[0].dark;
    const ca = Math.cos(h.ang);
    const sa = Math.sin(h.ang);
    wrapDraw(ctx, size, x, y, len + 4, (c) => {
      c.strokeStyle = css(col, h.alpha);
      c.lineWidth = 0.8;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + ca * len, y + sa * len);
      c.stroke();
    });
  }
  // fuzzy fringe: pale fibres curling over the edge of each colony
  for (const f of fringe) {
    const x = f.x * scale;
    const y = f.y * scale;
    const len = f.len * scale;
    const ca = Math.cos(f.ang);
    const sa = Math.sin(f.ang);
    const col = f.tone > 0.5 ? MOSS_TONES[1].light : MOSS_TONES[0].mid;
    wrapDraw(ctx, size, x, y, len + 4, (c) => {
      c.strokeStyle = css(col, f.alpha * 0.7);
      c.lineWidth = 0.9;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + ca * len * 0.5, y + sa * len * 0.5 + 1.5, x + ca * len, y + sa * len);
      c.stroke();
    });
  }
  for (const sp of specks) {
    const x = sp.x * scale;
    const y = sp.y * scale;
    const r = Math.max(0.5, sp.r * scale);
    const col = sp.bright ? MOSS_TONES[1].light : MOSS_TONES[2].dark;
    wrapDraw(ctx, size, x, y, r + 3, (c) => {
      c.fillStyle = css(col, sp.bright ? 0.2 + sp.tone * 0.3 : 0.25 + sp.tone * 0.35);
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
    });
  }
  // rainforest moss is damp and grey-green, not lime: knock the saturation and
  // value back a touch so it does not blow out under the warm dawn key light
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(46, 54, 42, 0.2)';
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
  return layer;
}

/** Knock a canvas down to the alpha of the moss mask. */
function maskLayer(layer, mask, size) {
  const ctx = ctxOf(layer);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(mask, 0, 0, size, size);
  ctx.restore();
  return layer;
}


/** Bake the same colony boundary into pigment, relief and roughness. */
export function makeMossStone(aniso, reg, base = bakeBedrock()) {
  const size = base.color.width;
  const mask = buildMossMask();
  const colony = maskLayer(drawMossLayer(size), mask, size);
  const surfaces = {};
  for (const key of ['color', 'relief', 'rough']) {
    surfaces[key] = el(size, size);
    ctxOf(surfaces[key]).drawImage(base[key], 0, 0);
  }

  const color = ctxOf(surfaces.color);
  color.globalAlpha = 0.78;
  color.drawImage(colony, 0, 0);
  const relief = ctxOf(surfaces.relief);
  relief.globalCompositeOperation = 'lighter';
  relief.globalAlpha = 0.14;
  relief.drawImage(mask, 0, 0, size, size);

  const roughCover = ctxOf(el(size, size));
  fillCanvas(roughCover, size, size, 'rgb(237,237,237)');
  roughCover.globalCompositeOperation = 'destination-in';
  roughCover.drawImage(mask, 0, 0, size, size);
  ctxOf(surfaces.rough).drawImage(roughCover.canvas, 0, 0);
  return rockTextureSet(surfaces, aniso, reg);
}
