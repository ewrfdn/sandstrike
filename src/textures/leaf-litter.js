/**
 * SANDSTRIKE // leaf litter / forest floor texture set  (lib.leafLitter)
 *
 * Used by materials: leafLitter (jungle floor, tree bases) and mud (dark variant)
 *
 * A wet tropical litter layer at 1024 px = 4 m (ISLAND_ASSETS.md 搂3.1):
 *   - four leaf species silhouettes (ovate, lanceolate, cordate/heart, serrated
 *     beech-like) in browns, ochres, rust and yellow-greens, some curled, torn
 *     or half-buried; each with a mid rib, side veins and a drop shadow
 *   - leaves pile up in drifts (overlapping masses) instead of an even sprinkle,
 *     with damp black humus showing through the gaps
 *   - compound frond fragments and needle sprays, thin twigs with bark + a lit
 *     top edge, seed pods and a few small stones
 *   - wet humus is glossy in the low pockets, leaf surfaces waxy
 *   - pale fungal threads in the darkest pockets
 *
 * Palette (ISLAND_ASSETS.md 搂1.2): humus #2f2619 -> #4a3a24, wet mud #241d14.
 *
 * Texture set contract:
 *   map            albedo        sRGB
 *   normalMap      tangent space  linear (Sobel from a 1024 px height canvas)
 *   roughnessMap   linear
 */
import { clamp, makeRNG } from '../utils.js';
import {
  TAU, ctxOf, el, grayCanvas, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm, wrapDraw,
} from './core.js';

const S = 1024;
const BASE = 512;
const HS = 1024;
const ROUGH = 512;
const STRENGTH = 2.3;

const PILES = 20;
const HERO_PER_PILE = 22;
const FILLER_PER_PILE = 46;
const SCATTERED = 90;
const TWIGS = 46;
const FRAGMENTS = 620;
const PODS = 20;
const STONES = 16;

const SOIL_DARK = [56, 46, 30];
const SOIL_MID = [116, 96, 62];
const SOIL_WET = [36, 30, 21];
const MOSS = [112, 126, 72];

/**
 * Fallen-leaf palette. [base, tip, vein] in sRGB.
 * Mix of wet browns, ochre, olive, rust and yellow-green leaves.
 */
const LEAF_PALETTE = [
  { base: [92, 72, 42], tip: [160, 130, 76], vein: [52, 38, 20] },   // wet brown
  { base: [118, 90, 52], tip: [188, 150, 86], vein: [64, 46, 24] },  // ochre
  { base: [84, 74, 42], tip: [146, 140, 78], vein: [46, 38, 20] },   // olive
  { base: [106, 120, 64], tip: [180, 196, 108], vein: [56, 64, 28] },  // yellow-green
  { base: [76, 62, 38], tip: [130, 106, 60], vein: [42, 34, 18] },    // dark dead
  { base: [144, 124, 72], tip: [206, 186, 120], vein: [84, 68, 34] }, // sun bleached
  { base: [128, 78, 50], tip: [184, 120, 72], vein: [66, 38, 20] },  // rusty red-brown
  { base: [102, 112, 58], tip: [166, 180, 96], vein: [52, 56, 24] },   // fresh green
];

/** Leaf silhouettes: width exponent, base narrowing, tip pinch, edge teeth. */
const SHAPES = [
  { wpow: 0.40, base: 0.80, teeth: 0, tip: 1.0 },  // ovate
  { wpow: 0.66, base: 0.62, teeth: 0, tip: 1.5 },  // lanceolate
  { wpow: 0.30, base: 1.12, teeth: 0, tip: 0.9 },  // cordate / heart
  { wpow: 0.52, base: 0.72, teeth: 9, tip: 1.2 },  // serrated
  { wpow: 0.58, base: 0.66, teeth: 0, tip: 2.0 },  // long thin
];

/** Build the deterministic litter layout (shared by albedo / height / roughness). */
function buildLitter(rng) {
  const piles = [];
  for (let i = 0; i < PILES; i++) {
    piles.push({ x: rng() * S, y: rng() * S, r: 55 + rng() * 95 });
  }
  const leaves = [];
  const fillers = [];
  const pushLeaf = (x, y, scale, filler = false) => {
    const round = rng() > 0.55;
    const item = {
      x: (x + rng() * 1e-6 + S) % S,
      y: (y + rng() * 1e-6 + S) % S,
      len: (filler ? 7 + rng() * 26 : 12 + rng() * 50) * scale,
      wid: (round ? 0.62 : 0.34) + rng() * (round ? 0.26 : 0.22),
      rot: rng() * TAU,
      curl: (rng() - 0.5) * 1.0,
      pal: Math.floor(rng() * LEAF_PALETTE.length),
      shape: Math.floor(rng() * SHAPES.length),
      tone: rng(),
      decay: filler ? 0 : rng() > 0.5 ? 1 + Math.floor(rng() * 3) : 0,
      notches: rng() > 0.66 ? 1 + Math.floor(rng() * 2) : 0,
      notchSeed: Math.floor(rng() * 1e9),
      seed: Math.floor(rng() * 1e9),
      lift: 0.4 + rng() * 0.6,
    };
    (filler ? fillers : leaves).push(item);
  };
  // dense drifts: a few fully painted "hero" leaves over a mass of cheap fillers
  for (const p of piles) {
    for (let i = 0; i < HERO_PER_PILE; i++) {
      const a = rng() * TAU;
      const rad = Math.sqrt(rng()) * p.r;
      pushLeaf(p.x + Math.cos(a) * rad, p.y + Math.sin(a) * rad, 0.8 + rng() * 0.6);
    }
    for (let i = 0; i < FILLER_PER_PILE; i++) {
      const a = rng() * TAU;
      const rad = Math.sqrt(rng()) * p.r * 1.05;
      pushLeaf(p.x + Math.cos(a) * rad, p.y + Math.sin(a) * rad, 0.7 + rng() * 0.7, true);
    }
  }
  // scattered leaves in the gaps
  for (let i = 0; i < SCATTERED; i++) pushLeaf(rng() * S, rng() * S, 0.55 + rng() * 0.7);
  for (let i = 0; i < 260; i++) pushLeaf(rng() * S, rng() * S, 0.5 + rng() * 0.6, true);

  const twigs = [];
  for (let i = 0; i < TWIGS; i++) {
    twigs.push({
      x: rng() * S,
      y: rng() * S,
      len: 30 + rng() * 110,
      rot: rng() * TAU,
      bend: (rng() - 0.5) * 24,
      w: 0.9 + rng() * 2.4,
      tone: rng(),
      fork: rng() > 0.5,
    });
  }
  const fragments = [];
  for (let i = 0; i < FRAGMENTS; i++) {
    fragments.push({
      x: rng() * S,
      y: rng() * S,
      r: 1.0 + rng() * 4.0,
      rot: rng() * TAU,
      pal: Math.floor(rng() * LEAF_PALETTE.length),
      tone: rng(),
    });
  }
  const pods = [];
  for (let i = 0; i < PODS; i++) {
    pods.push({ x: rng() * S, y: rng() * S, len: 7 + rng() * 12, wid: 3 + rng() * 4, rot: rng() * TAU, tone: rng() });
  }
  const stones = [];
  for (let i = 0; i < STONES; i++) {
    stones.push({ x: rng() * S, y: rng() * S, r: 2 + rng() * 5, squash: 0.5 + rng() * 0.5, rot: rng() * TAU, tone: rng() });
  }
  const puddles = [];
  for (let i = 0; i < 6; i++) {
    puddles.push({ x: rng() * S, y: rng() * S, r: 34 + rng() * 86, squash: 0.5 + rng() * 0.7, rot: rng() * TAU });
  }
  // frond / needle sprays: a rachis with small leaflets 鈥?reads as a different
  // species from the broad leaves and fills the litter with fine structure
  const sprays = [];
  for (let i = 0; i < 34; i++) {
    sprays.push({
      x: rng() * S,
      y: rng() * S,
      len: 22 + rng() * 40,
      rot: rng() * TAU,
      pal: 2 + Math.floor(rng() * 3),
      pairs: 4 + Math.floor(rng() * 4),
      tone: rng(),
    });
  }
  return { piles, leaves, fillers, twigs, fragments, pods, stones, puddles, sprays };
}

/** Cheap filler leaf: flat gradient + rim, no veins/clipping (used for the
 *  hundreds of leaves that only need to give the drift its mass). */
function paintLeafSimple(ctx, l) {
  const outline = leafOutline(l);
  const pal = LEAF_PALETTE[l.pal];
  const { cos, sin } = outline;
  const half = l.len * 0.5;
  ctx.save();
  ctx.translate(cos * 1.8 + 1.2, sin * 1.8 + 1.7);
  traceLeaf(ctx, l, outline);
  ctx.fillStyle = 'rgba(10,7,3,0.3)';
  ctx.fill();
  ctx.restore();
  traceLeaf(ctx, l, outline);
  const g = ctx.createLinearGradient(l.x - cos * half, l.y - sin * half, l.x + cos * half, l.y + sin * half);
  const dry = (l.tone - 0.5) * 16;
  g.addColorStop(0, `rgb(${pal.base[0] + dry},${pal.base[1] + dry},${pal.base[2] + dry * 0.6})`);
  g.addColorStop(1, `rgb(${pal.tip[0] + dry},${pal.tip[1] + dry},${pal.tip[2] + dry * 0.6})`);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.lineWidth = Math.max(0.6, l.len * 0.02);
  ctx.strokeStyle = `rgba(${pal.vein[0]},${pal.vein[1]},${pal.vein[2]},0.4)`;
  ctx.stroke();
}

/** Outline samples of one leaf (spine bent by `curl`, width by the species). */
function leafOutline(l) {
  const N = 15;
  const cos = Math.cos(l.rot);
  const sin = Math.sin(l.rot);
  const nx = -sin;
  const ny = cos;
  const half = l.len * 0.5;
  const widHalf = l.len * l.wid * 0.5;
  const shape = SHAPES[l.shape];
  const notchSet = new Set();
  if (l.notches) {
    const nrng = makeRNG(l.notchSeed + 3);
    for (let i = 0; i < l.notches; i++) notchSet.add(2 + Math.floor(nrng() * 9));
  }
  const left = [];
  const right = [];
  const spine = [];
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    const u = (s - 0.5) * l.len;
    const bow = l.curl * l.len * 0.16 * Math.sin(Math.PI * s);
    const px = l.x + cos * u + nx * bow;
    const py = l.y + sin * u + ny * bow;
    let hw = widHalf * Math.pow(Math.sin(Math.PI * s), shape.wpow);
    hw *= shape.base - (shape.base - 1) * s;
    if (s > 0.86) hw *= 1 - (s - 0.86) * shape.tip * 3.2;
    if (shape.teeth) hw *= 1 + 0.16 * Math.sin(s * shape.teeth * Math.PI * 2);
    if (notchSet.has(i)) hw *= 0.16; // torn bite out of the edge
    left.push([px + nx * hw, py + ny * hw]);
    right.push([px - nx * hw, py - ny * hw]);
    spine.push([px, py]);
  }
  return { left, right, spine, cos, sin };
}

/** Trace one leaf path in the current context. */
function traceLeaf(ctx, l, outline) {
  ctx.beginPath();
  ctx.moveTo(outline.left[0][0], outline.left[0][1]);
  for (let i = 1; i < outline.left.length; i++) ctx.lineTo(outline.left[i][0], outline.left[i][1]);
  for (let i = outline.right.length - 1; i >= 0; i--) ctx.lineTo(outline.right[i][0], outline.right[i][1]);
  ctx.closePath();
}

/** Fill one leaf with its gradient + curls + decay, used by albedo & height. */
function paintLeaf(ctx, l) {
  const outline = leafOutline(l);
  const pal = LEAF_PALETTE[l.pal];
  const rng = makeRNG(l.seed + 7);
  const { cos, sin } = outline;
  const half = l.len * 0.5;

  // contact shadow
  ctx.save();
  ctx.translate(cos * 2.2 + 1.5, sin * 2.2 + 2.1);
  traceLeaf(ctx, l, outline);
  ctx.fillStyle = 'rgba(10,7,3,0.36)';
  ctx.fill();
  ctx.restore();

  traceLeaf(ctx, l, outline);
  const gx0 = l.x - cos * half;
  const gy0 = l.y - sin * half;
  const gx1 = l.x + cos * half;
  const gy1 = l.y + sin * half;
  const grad = ctx.createLinearGradient(gx0, gy0, gx1, gy1);
  const dry = (l.tone - 0.5) * 18;
  grad.addColorStop(0, `rgb(${pal.base[0] + dry},${pal.base[1] + dry},${pal.base[2] + dry * 0.6})`);
  grad.addColorStop(0.55, `rgb(${pal.tip[0] * 0.82 + pal.base[0] * 0.18 + dry},${pal.tip[1] * 0.82 + pal.base[1] * 0.18 + dry},${pal.tip[2] * 0.82 + pal.base[2] * 0.18 + dry * 0.6})`);
  grad.addColorStop(1, `rgb(${pal.tip[0] + dry},${pal.tip[1] + dry},${pal.tip[2] + dry * 0.6})`);
  ctx.fillStyle = grad;
  ctx.fill();

  // inner rims: pale sun-catching edge + darker vein rim
  ctx.lineWidth = Math.max(1.2, l.len * 0.028);
  ctx.strokeStyle = `rgba(${Math.min(224, pal.tip[0] + 46)},${Math.min(228, pal.tip[1] + 46)},${Math.min(204, pal.tip[2] + 42)},0.22)`;
  ctx.stroke();
  ctx.lineWidth = Math.max(0.7, l.len * 0.015);
  ctx.strokeStyle = `rgba(${pal.vein[0]},${pal.vein[1]},${pal.vein[2]},0.55)`;
  ctx.stroke();
  ctx.save();
  traceLeaf(ctx, l, outline);
  ctx.clip();
  // fold / curled side: a soft dark band along one edge
  const foldW = l.len * (0.10 + Math.abs(l.curl) * 0.16);
  const fold = ctx.createLinearGradient(
    l.x + (-sin) * l.len * l.wid * 0.5, l.y + cos * l.len * l.wid * 0.5,
    l.x + (-sin) * (l.len * l.wid * 0.5 - foldW), l.y + cos * (l.len * l.wid * 0.5 - foldW),
  );
  fold.addColorStop(0, 'rgba(14,10,5,0.34)');
  fold.addColorStop(1, 'rgba(14,10,5,0)');
  ctx.fillStyle = fold;
  ctx.fillRect(l.x - half, l.y - half, l.len, l.len);
  // broad mottling
  for (let i = 0; i < 3; i++) {
    const mx = l.x + (rng() - 0.5) * l.len * 0.7;
    const my = l.y + (rng() - 0.5) * l.len * 0.7;
    const mr = l.len * (0.18 + rng() * 0.28);
    const g = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
    g.addColorStop(0, rng() > 0.5 ? 'rgba(20,15,7,0.18)' : 'rgba(214,194,138,0.15)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
  }
  // decay blotches
  for (let i = 0; i < l.decay; i++) {
    const dx = l.x + (rng() * 2 - 1) * l.len * 0.34;
    const dy = l.y + (rng() * 2 - 1) * l.len * 0.30;
    const dr = 1.1 + rng() * l.len * 0.10;
    const g = ctx.createRadialGradient(dx, dy, 0, dx, dy, dr);
    g.addColorStop(0, `rgba(${34 + rng() * 28},${26 + rng() * 22},${12 + rng() * 14},${0.34 + rng() * 0.3})`);
    g.addColorStop(1, 'rgba(34,26,12,0)');
    ctx.fillStyle = g;
    ctx.fillRect(dx - dr, dy - dr, dr * 2, dr * 2);
  }
  // mid rib + side veins
  const { spine } = outline;
  ctx.strokeStyle = `rgba(${pal.vein[0]},${pal.vein[1]},${pal.vein[2]},0.6)`;
  ctx.lineWidth = Math.max(0.6, l.len * 0.013);
  ctx.beginPath();
  ctx.moveTo(spine[0][0], spine[0][1]);
  for (let i = 1; i < spine.length; i++) ctx.lineTo(spine[i][0], spine[i][1]);
  ctx.stroke();
  ctx.strokeStyle = `rgba(${pal.tip[0] + 40},${pal.tip[1] + 40},${pal.tip[2] + 34},0.26)`;
  ctx.lineWidth = Math.max(0.5, l.len * 0.008);
  ctx.beginPath();
  ctx.moveTo(spine[0][0] + 0.6, spine[0][1] + 0.6);
  for (let i = 1; i < spine.length; i++) ctx.lineTo(spine[i][0] + 0.6, spine[i][1] + 0.6);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.45, l.len * 0.006);
  ctx.strokeStyle = `rgba(${pal.vein[0]},${pal.vein[1]},${pal.vein[2]},0.3)`;
  for (let vi = 3; vi < spine.length - 2; vi += 2) {
    const [sx, sy] = spine[vi];
    const off = (vi % 4 === 3 ? 1 : -1) * l.len * l.wid * 0.36;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(sx + cos * l.len * 0.1, sy + sin * l.len * 0.1, sx + (-sin) * off, sy + cos * off);
    ctx.stroke();
  }
  ctx.restore();
}

export function makeLeafLitter(aniso, reg) {
  const rng = makeRNG(77031);
  const litter = buildLitter(rng);

  // ---- albedo -------------------------------------------------------------
  const albedo = el(S, S);
  const ctx = ctxOf(albedo);
  ctx.imageSmoothingEnabled = true;

  // wet humus base field
  {
    const img = ctx.createImageData(BASE, BASE);
    const d = img.data;
    let i = 0;
    for (let y = 0; y < BASE; y++) {
      const v = y / BASE;
      for (let x = 0; x < BASE; x++) {
        const u = x / BASE;
        const tone = tileFbm(u, v, 4, 151);
        const wet = tileFbm(u, v, 3, 217);
        const mossM = tileFbm(u, v, 3, 313);
        const t = clamp(0.24 + tone * 0.66, 0, 1);
        let r = SOIL_DARK[0] + (SOIL_MID[0] - SOIL_DARK[0]) * t;
        let g = SOIL_DARK[1] + (SOIL_MID[1] - SOIL_DARK[1]) * t;
        let b = SOIL_DARK[2] + (SOIL_MID[2] - SOIL_DARK[2]) * t;
        // moss / decay film in a few pockets
        const mo = clamp((mossM - 0.54) * 3.0, 0, 1) * 0.45;
        r += (MOSS[0] - r) * mo;
        g += (MOSS[1] - g) * mo;
        b += (MOSS[2] - b) * mo;
        // damp = darker + wetter, never grey
        const damp = clamp((0.54 - wet) * 1.8, 0, 1);
        r += (SOIL_WET[0] - r) * damp * 0.55;
        g += (SOIL_WET[1] - g) * damp * 0.55;
        b += (SOIL_WET[2] - b) * damp * 0.55;
        const grain = hash2(x, y, 8123) - 0.5;
        d[i++] = clamp(r + grain * 11, 0, 255);
        d[i++] = clamp(g + grain * 11, 0, 255);
        d[i++] = clamp(b + grain * 9, 0, 255);
        d[i++] = 255;
      }
    }
    const base = el(BASE, BASE);
    ctxOf(base).putImageData(img, 0, 0);
    ctx.drawImage(base, 0, 0, S, S);
  }

  // glossy puddle / wet-mud patches in the low spots
  for (const p of litter.puddles) {
    wrapDraw(ctx, S, p.x, p.y, p.r + 6, (c) => {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(1, p.squash);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, p.r);
      g.addColorStop(0, 'rgba(12,10,6,0.46)');
      g.addColorStop(0.7, 'rgba(16,13,8,0.22)');
      g.addColorStop(1, 'rgba(16,13,8,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, p.r, 0, TAU);
      c.fill();
      // wet sky reflection sliver
      c.fillStyle = 'rgba(150,178,166,0.10)';
      c.beginPath();
      c.ellipse(0, -p.r * 0.35, p.r * 0.5, p.r * 0.12, 0, 0, TAU);
      c.fill();
      c.restore();
    });
  }

  // leaf mass first (cheap filler layers), then the fully painted hero leaves
  for (const l of litter.fillers) {
    wrapDraw(ctx, S, l.x, l.y, l.len + 5, (c) => {
      c.save();
      paintLeafSimple(c, l);
      c.restore();
    });
  }
  // leaves (drifts first, then the gap-scattered ones)
  for (const l of litter.leaves) {
    wrapDraw(ctx, S, l.x, l.y, l.len + 6, (c) => {
      c.save();
      paintLeaf(c, l);
      c.restore();
    });
  }

  // compound frond / needle sprays
  for (const sp of litter.sprays) {
    const pal = LEAF_PALETTE[sp.pal];
    const cos = Math.cos(sp.rot);
    const sin = Math.sin(sp.rot);
    wrapDraw(ctx, S, sp.x, sp.y, sp.len + 8, (c) => {
      c.save();
      c.strokeStyle = `rgba(${pal.vein[0]},${pal.vein[1]},${pal.vein[2]},0.75)`;
      c.lineWidth = 0.9;
      c.beginPath();
      c.moveTo(sp.x, sp.y);
      c.lineTo(sp.x + cos * sp.len, sp.y + sin * sp.len);
      c.stroke();
      for (let k = 0; k < sp.pairs; k++) {
        const s = 0.16 + (k / sp.pairs) * 0.78;
        const bx = sp.x + cos * sp.len * s;
        const by = sp.y + sin * sp.len * s;
        const size = 5 + 7 * (1 - s) + sp.tone * 3;
        for (const side of [-1, 1]) {
          const a = sp.rot + side * 0.9;
          c.beginPath();
          c.moveTo(bx, by);
          c.quadraticCurveTo(
            bx + Math.cos(a) * size * 0.55, by + Math.sin(a) * size * 0.55,
            bx + Math.cos(a) * size, by + Math.sin(a) * size,
          );
          c.quadraticCurveTo(
            bx + Math.cos(a) * size * 0.5 + Math.cos(a + 1.4) * 1.6,
            by + Math.sin(a) * size * 0.5 + Math.sin(a + 1.4) * 1.6,
            bx, by,
          );
          c.fillStyle = side > 0
            ? `rgba(${pal.tip[0]},${pal.tip[1]},${pal.tip[2]},0.9)`
            : `rgba(${pal.base[0]},${pal.base[1]},${pal.base[2]},0.9)`;
          c.fill();
        }
      }
      c.restore();
    });
  }

  // twigs
  for (const t of litter.twigs) {
    const cos = Math.cos(t.rot);
    const sin = Math.sin(t.rot);
    const nx = -sin;
    const ny = cos;
    const ex = t.x + cos * t.len;
    const ey = t.y + sin * t.len;
    const mx = (t.x + ex) / 2 + nx * t.bend;
    const my = (t.y + ey) / 2 + ny * t.bend;
    const v = 44 + t.tone * 32;
    wrapDraw(ctx, S, t.x, t.y, t.len + 10, (c) => {
      c.save();
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(10,7,3,0.32)';
      c.lineWidth = t.w + 1.6;
      c.beginPath();
      c.moveTo(t.x + 1.6, t.y + 2.2);
      c.quadraticCurveTo(mx + 1.6, my + 2.2, ex + 1.6, ey + 2.2);
      c.stroke();
      c.strokeStyle = `rgb(${v + 14},${v - 2},${v - 22})`;
      c.lineWidth = t.w;
      c.beginPath();
      c.moveTo(t.x, t.y);
      c.quadraticCurveTo(mx, my, ex, ey);
      c.stroke();
      c.strokeStyle = `rgba(${v + 72},${v + 54},${v + 30},0.5)`;
      c.lineWidth = Math.max(0.55, t.w * 0.38);
      c.beginPath();
      c.moveTo(t.x, t.y - t.w * 0.35);
      c.quadraticCurveTo(mx, my - t.w * 0.35, ex, ey - t.w * 0.35);
      c.stroke();
      if (t.fork) {
        const fx = t.x + cos * t.len * 0.55;
        const fy = t.y + sin * t.len * 0.55;
        c.strokeStyle = `rgb(${v},${v - 8},${v - 26})`;
        c.lineWidth = Math.max(0.7, t.w * 0.7);
        c.beginPath();
        c.moveTo(fx, fy);
        c.lineTo(fx + cos * 18 - sin * 16, fy + sin * 18 + cos * 16);
        c.stroke();
      }
      c.fillStyle = `rgba(${v + 30},${v + 10},${v - 14},0.75)`;
      for (let k = 1; k <= 3; k++) {
        const s = k / 4;
        const bx = t.x + (mx - t.x) * 2 * s * (1 - s) + (ex - t.x) * s * s;
        const by = t.y + (my - t.y) * 2 * s * (1 - s) + (ey - t.y) * s * s;
        c.beginPath();
        c.arc(bx, by, t.w * 0.55, 0, TAU);
        c.fill();
      }
      c.restore();
    });
  }

  // leaf fragments / crumbs
  for (const f of litter.fragments) {
    const pal = LEAF_PALETTE[f.pal];
    const col = `rgb(${pal.base[0] + f.tone * 28},${pal.base[1] + f.tone * 24},${pal.base[2] + f.tone * 14})`;
    wrapDraw(ctx, S, f.x, f.y, f.r + 3, (c) => {
      c.save();
      c.translate(f.x, f.y);
      c.rotate(f.rot);
      c.fillStyle = 'rgba(10,7,3,0.28)';
      c.beginPath();
      c.ellipse(0.7, 1.1, f.r, f.r * 0.5, 0, 0, TAU);
      c.fill();
      c.fillStyle = col;
      c.beginPath();
      c.ellipse(0, 0, f.r, f.r * 0.46, 0, 0, TAU);
      c.fill();
      c.restore();
    });
  }

  // seed pods (little segmented capsules)
  for (const p of litter.pods) {
    const v = 66 + p.tone * 40;
    wrapDraw(ctx, S, p.x, p.y, p.len + 5, (c) => {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.fillStyle = 'rgba(10,7,3,0.3)';
      c.beginPath();
      c.ellipse(0.8, 1.2, p.len * 0.5, p.wid, 0, 0, TAU);
      c.fill();
      c.fillStyle = `rgb(${v + 18},${v - 6},${v - 26})`;
      c.beginPath();
      c.ellipse(0, 0, p.len * 0.5, p.wid, 0, 0, TAU);
      c.fill();
      c.strokeStyle = 'rgba(30,22,12,0.5)';
      c.lineWidth = 0.7;
      for (let k = -1; k <= 1; k++) {
        c.beginPath();
        c.moveTo(k * p.len * 0.22, -p.wid * 0.85);
        c.lineTo(k * p.len * 0.22, p.wid * 0.85);
        c.stroke();
      }
      c.restore();
    });
  }

  // small stones half sunk in the mould
  for (const s of litter.stones) {
    const v = 74 + s.tone * 54;
    wrapDraw(ctx, S, s.x, s.y, s.r + 4, (c) => {
      c.save();
      c.translate(s.x, s.y);
      c.rotate(s.rot);
      c.fillStyle = 'rgba(8,6,3,0.36)';
      c.beginPath();
      c.ellipse(0.9, 1.3, s.r, s.r * s.squash, 0, 0, TAU);
      c.fill();
      c.fillStyle = `rgb(${v + 8},${v + 4},${v - 6})`;
      c.beginPath();
      c.ellipse(0, 0, s.r, s.r * s.squash, 0, 0, TAU);
      c.fill();
      c.fillStyle = 'rgba(230,226,208,0.24)';
      c.beginPath();
      c.ellipse(-s.r * 0.26, -s.r * 0.3, s.r * 0.44, s.r * s.squash * 0.4, 0, 0, TAU);
      c.fill();
      c.restore();
    });
  }

  // fungal threads: very fine pale filaments over the darkest patches
  {
    const frng = makeRNG(4409);
    for (let i = 0; i < 90; i++) {
      const x = frng() * S;
      const y = frng() * S;
      const len = 16 + frng() * 62;
      const a = frng() * TAU;
      const bend = (frng() - 0.5) * 24;
      const alpha = 0.05 + frng() * 0.09;
      const lw = 0.45 + frng() * 0.45;
      wrapDraw(ctx, S, x, y, len + 4, (c) => {
        c.strokeStyle = `rgba(216,208,176,${alpha})`;
        c.lineWidth = lw;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x + Math.cos(a) * len * 0.5 + bend, y + Math.sin(a) * len * 0.5 - bend,
          x + Math.cos(a) * len, y + Math.sin(a) * len);
        c.stroke();
      });
    }
  }

  // damp sheen + moisture macro variation
  {
    const mrng = makeRNG(7711);
    for (let i = 0; i < 18; i++) {
      const x = mrng() * S;
      const y = mrng() * S;
      const r = 100 + mrng() * 320;
      const dark = mrng() > 0.45;
      wrapDraw(ctx, S, x, y, r + 6, (c) => {
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, dark ? 'rgba(8,10,5,0.14)' : 'rgba(198,182,128,0.07)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.fillRect(x - r, y - r, r * 2, r * 2);
      });
    }
  }

  // ---- height -------------------------------------------------------------
  const hgt = el(HS, HS);
  const hctx = ctxOf(hgt);
  hctx.imageSmoothingEnabled = true;
  const kk = HS / S;
  const baseHeight = grayCanvas(BASE, (x, y, u, v) => {
    const tone = tileFbm(u, v, 4, 151);
    const wet = tileFbm(u, v, 3, 217);
    return clamp(0.34 + tone * 0.20 - clamp((0.54 - wet) * 0.5, 0, 0.2), 0, 1);
  });
  hctx.drawImage(baseHeight, 0, 0, HS, HS);
  hctx.save();
  hctx.scale(kk, kk);
  const hasFilter = typeof hctx.filter === 'string';
  for (const l of litter.fillers) {
    wrapDraw(hctx, S, l.x, l.y, l.len + 5, (c) => {
      c.save();
      const outline = leafOutline(l);
      if (hasFilter) c.filter = 'blur(1.4px)';
      traceLeaf(c, l, outline);
      c.fillStyle = 'rgb(196,196,196)';
      c.fill();
      c.filter = 'none';
      c.restore();
    });
  }
  for (const l of litter.leaves) {
    wrapDraw(hctx, S, l.x, l.y, l.len + 6, (c) => {
      c.save();
      const outline = leafOutline(l);
      if (hasFilter) c.filter = 'blur(1.1px)';
      traceLeaf(c, l, outline);
      c.fillStyle = `rgb(${180 + l.lift * 56},${180 + l.lift * 56},${180 + l.lift * 56})`;
      c.fill();
      c.filter = 'none';
      const { spine } = outline;
      c.strokeStyle = 'rgb(236,236,236)';
      c.lineWidth = Math.max(1, l.len * 0.018);
      c.beginPath();
      c.moveTo(spine[0][0], spine[0][1]);
      for (let i = 1; i < spine.length; i++) c.lineTo(spine[i][0], spine[i][1]);
      c.stroke();
      c.restore();
    });
  }
  for (const sp of litter.sprays) {
    wrapDraw(hctx, S, sp.x, sp.y, sp.len + 8, (c) => {
      c.strokeStyle = 'rgb(232,232,232)';
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(sp.x, sp.y);
      c.lineTo(sp.x + Math.cos(sp.rot) * sp.len, sp.y + Math.sin(sp.rot) * sp.len);
      c.stroke();
    });
  }
  for (const t of litter.twigs) {
    const cos = Math.cos(t.rot);
    const sin = Math.sin(t.rot);
    const ex = t.x + cos * t.len;
    const ey = t.y + sin * t.len;
    const mx = (t.x + ex) / 2 - sin * t.bend;
    const my = (t.y + ey) / 2 + cos * t.bend;
    wrapDraw(hctx, S, t.x, t.y, t.len + 10, (c) => {
      c.save();
      c.lineCap = 'round';
      c.strokeStyle = 'rgb(224,224,224)';
      c.lineWidth = t.w + 1.2;
      c.beginPath();
      c.moveTo(t.x, t.y);
      c.quadraticCurveTo(mx, my, ex, ey);
      c.stroke();
      c.restore();
    });
  }
  hctx.restore();

  // ---- roughness ----------------------------------------------------------
  const rough = el(ROUGH, ROUGH);
  const rctx = ctxOf(rough);
  rctx.imageSmoothingEnabled = true;
  const baseRough = grayCanvas(BASE, (x, y, u, v) => {
    const wet = tileFbm(u, v, 3, 217);
    const tone = tileFbm(u, v, 4, 151);
    const damp = clamp((0.54 - wet) * 1.8, 0, 1);
    // wet humus is fairly glossy; dry-ish leaf mould rougher
    return clamp(0.76 - damp * 0.26 + (tone - 0.5) * 0.14, 0, 1);
  });
  rctx.drawImage(baseRough, 0, 0, ROUGH, ROUGH);
  const kr = ROUGH / S;
  // leaf surfaces are waxy: they are smoother than the mould they lie on
  for (const l of litter.leaves) {
    const outline = leafOutline(l);
    const val = 112 + (1 - l.tone) * 50;
    wrapDraw(rctx, ROUGH, l.x * kr, l.y * kr, (l.len + 4) * kr, (c) => {
      c.save();
      c.scale(kr, kr);
      traceLeaf(c, l, outline);
      c.fillStyle = `rgb(${val},${val},${val})`;
      c.fill();
      c.restore();
    });
  }
  // puddle patches are mirror-like: repaint the wet spots (same layout as albedo)
  for (const p of litter.puddles) {
    const x = p.x * kr;
    const y = p.y * kr;
    const r = p.r * kr;
    wrapDraw(rctx, ROUGH, x, y, r + 4, (c) => {
      c.save();
      c.translate(x, y);
      c.rotate(p.rot);
      c.scale(1, p.squash);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, 'rgba(48,48,48,0.6)');
      g.addColorStop(1, 'rgba(48,48,48,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, r, 0, TAU);
      c.fill();
      c.restore();
    });
  }

  return {
    map: reg(textureFromCanvas(albedo, { aniso })),
    normalMap: reg(normalFromHeightCanvas(hgt, STRENGTH, aniso)),
    roughnessMap: reg(textureFromCanvas(rough, { srgb: false, aniso })),
  };
}
