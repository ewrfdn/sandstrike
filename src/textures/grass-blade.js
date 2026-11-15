/**
 * SANDSTRIKE // ground-cover blade atlas  (lib.grassBlade)
 *
 * Used by materials: grassBlade / grassBladeDry (alpha-tested ground-cover cards).
 * Consumed by the island models (`grass-tuft`, fern/bush ground cards) AND by the
 * procedural ground scatter (`src/world/island-scatter.js`), so a card has to hold up
 * both at 0.5 m (hero tuft) and as a 0.3 m filler clump.
 *
 * WHY THIS ATLAS EXISTS
 * Pass-2 put the ground read at "dark green noise + paper fans": the tuft was built from
 * 70+ individually warped single-leaf cards, and the terrain texture alone carries no
 * silhouette. One card here is a WHOLE TUFT — 20-34 tapered blades fanning out of one
 * root with real depth layering — so a handful of crossed cards reads as a dense grass
 * clump for ~4 triangles each.
 *
 * LAYOUT (fixed by src/models/world/island/leaf-atlas.js GRASS_CELLS — do not reorder):
 *
 *       u: 0            0.5           1
 *    v 0    +--------------+--------------+
 *          | tuft         | tuftTall     |   blades grow +V (root at cell bottom)
 *    v 0.5 +--------------+--------------+
 *          | tuftDry      | cover        |
 *    v 1    +--------------+--------------+
 *
 *    tuft     = dense short rainforest grass (12-18 cm blades)  -> main ground clump
 *    tuftTall = taller, finer, sparser blades (25-40 cm)        -> layering / pathsides
 *    tuftDry  = bleached straw tuft (thatch / dead grass)       -> litter accents
 *    cover    = low broadleaf ground cover (round leaves+moss)  -> bare-soil patches
 *
 * ART PASS 3 changes (this file):
 *   - 40-60% more blades per cell, drawn back-to-front in depth batches: a dark cool
 *     back batch, a mid batch and a bright sunlit front batch, so one card already
 *     reads as layered vegetation instead of a flat green fan;
 *   - every blade gets a bowed spine, a tapered point, a raised highlight ridge and a
 *     dark silhouette edge, plus a wet dew bead on a few tips (morning, ISLAND_ASSETS
 *     §1.1). A handful of blades carry a dry yellow tip or a broken/bent tip, which
 *     breaks the perfectly radial outline;
 *   - a dark soil/moss contact wedge is painted under the root so the card base has
 *     weight and the row of card bottoms stops reading as floating paper;
 *   - `tuftTall` gets seed panicles; `tuftDry` gets broken straw tips;
 *   - `cover` is repainted as a moss cushion + round/oval ground leaves + clover +
 *     tiny sprouts, i.e. a real ground-cover patch, not a dark blob.
 *
 * Authoring rules: transparent background, fully opaque blades (alphaTest 0.35),
 * >=6% cell margin (content is laid out relative to CELL so it never touches the guard),
 * RGB bled into the transparent ring, normal map baked from an alpha-blurred luminance.
 */
import { clamp, makeRNG } from '../utils.js';
import { TAU, ctxOf, el, normalFromHeightCanvas, textureFromCanvas } from './core.js';
import { bleedAlphaRgb, heightFromAlbedo } from './broadleaf.js';

const S = 1024;
const CELL = 512;
const PAD = 32; // ~6% of the cell
const NORMAL_STRENGTH = 2.5;

// palette ramps: [deep base, mid, tip, silhouette edge, highlight ridge]
const GRASS_GREEN = { base: '#2a4a20', mid: '#456f2c', tip: '#789a44', edge: '#1b2f13', high: '#a3bf6a' };
const GRASS_SUN = { base: '#365a26', mid: '#527f31', tip: '#8fae52', edge: '#22381a', high: '#c0d489' };
const GRASS_DEEP = { base: '#203619', mid: '#345525', tip: '#5a7a36', edge: '#152410', high: '#7f9c52' };
const GRASS_BLUE = { base: '#233f2a', mid: '#375c34', tip: '#5d7f46', edge: '#16291b', high: '#8aa873' };
const GRASS_DRY = { base: '#63532f', mid: '#8b7542', tip: '#b8a066', edge: '#43381f', high: '#d3bd82' };
const GRASS_DRY2 = { base: '#71603a', mid: '#9a8349', tip: '#c4ac72', edge: '#4c4026', high: '#e0cd96' };

function shiftHex(hex, mul, add = 0) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(Math.round(((n >> 16) & 255) * mul + add), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * mul + add), 0, 255);
  const b = clamp(Math.round((n & 255) * mul + add), 0, 255);
  return `rgb(${r},${g},${b})`;
}

/**
 * One tapered, bowed blade. Root at (x, y), grows towards `ang` (radians, -PI/2 = up),
 * bows by `bend` and tapers to a point.
 */
function drawBlade(ctx, {
  x, y, len, ang, bend, width, palette, rng,
  dryTip = 0, dryBlade = 0, alpha = 1, segs = 12, ridgeAlpha = 0.14, edgeAlpha = 0.4,
}) {
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  const nx = -dy; // blade-face normal in 2D (for width)
  const ny = dx;
  const left = [];
  const right = [];
  // width profile: quick flare at the root, broad middle, long taper into the point
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const bow = bend * Math.sin(Math.PI * t) * (0.55 + 0.45 * t);
    const cx = x + dx * len * t + nx * bow;
    const cy = y + dy * len * t + ny * bow;
    const flare = 0.62 + 0.38 * Math.min(1, t / 0.14);
    const w = width * 0.5 * flare * Math.pow(1 - t, 0.62);
    left.push([cx + nx * w, cy + ny * w]);
    right.push([cx - nx * w, cy - ny * w]);
  }
  ctx.beginPath();
  ctx.moveTo(left[0][0], left[0][1]);
  for (let i = 1; i <= segs; i++) ctx.lineTo(left[i][0], left[i][1]);
  for (let i = segs; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
  ctx.closePath();

  const tipX = x + dx * len;
  const tipY = y + dy * len;
  const g = ctx.createLinearGradient(x, y, tipX, tipY);
  const base = dryBlade > 0.5 ? palette.base : shiftHex(palette.base, 0.9 + rng() * 0.16);
  g.addColorStop(0, base);
  g.addColorStop(0.34, shiftHex(palette.mid, 0.92 + rng() * 0.18));
  g.addColorStop(0.78, shiftHex(palette.tip, 0.94 + rng() * 0.14));
  g.addColorStop(1, shiftHex(palette.tip, 1.02 + rng() * 0.16));
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fill();

  // raised ridge down one side, so a fan of blades still separates at distance
  ctx.strokeStyle = palette.high;
  ctx.globalAlpha = alpha * ridgeAlpha;
  ctx.lineWidth = Math.max(1, width * 0.14);
  ctx.beginPath();
  ctx.moveTo(x + nx * width * 0.14, y + ny * width * 0.14);
  ctx.quadraticCurveTo(
    x + dx * len * 0.5 + nx * (bend * 0.78 + width * 0.1),
    y + dy * len * 0.5 + ny * (bend * 0.78 + width * 0.1),
    tipX - dx * len * 0.03, tipY - dy * len * 0.03
  );
  ctx.stroke();

  // darker silhouette edge
  ctx.strokeStyle = palette.edge;
  ctx.globalAlpha = alpha * edgeAlpha;
  ctx.lineWidth = Math.max(0.8, width * 0.09);
  ctx.stroke();

  // dry tip (old blades) / whole dry blade tint
  if (dryTip > 0 || dryBlade > 0) {
    const gx0 = x + dx * len * 0.5;
    const gy0 = y + dy * len * 0.5;
    const dg = ctx.createLinearGradient(gx0, gy0, tipX, tipY);
    const amt = Math.max(dryTip, dryBlade);
    dg.addColorStop(0, 'rgba(150,120,60,0)');
    dg.addColorStop(0.55, `rgba(168,138,72,${0.22 * amt})`);
    dg.addColorStop(1, `rgba(196,166,100,${0.62 * amt})`);
    ctx.fillStyle = dg;
    ctx.globalAlpha = alpha;
    ctx.fill();
  }
  // wet highlight bead on a few tips (morning dew). Keep it tiny and dim: these cards
  // are instanced 10k+ times on the island, and a bright bead per blade read as white
  // confetti across the whole ground.
  if (rng() < 0.05) {
    ctx.globalAlpha = alpha * 0.28;
    ctx.fillStyle = 'rgba(214,232,186,0.9)';
    ctx.beginPath();
    ctx.arc(tipX - dx * 5, tipY - dy * 5, 1.0 + rng() * 0.6, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/**
 * A whole tuft: blades rooted in a small disc, fanned out, painted in back-to-front
 * depth batches (dark cool back layers, sunlit front layers).
 */
function drawTuft(ctx, {
  cx, cy, blades, lenMin, lenMax, width, palette, seed,
  spread = 0.55, dryTip = 0, tall = false, backOnly = false,
  rootSpread = CELL * 0.05, extraWeeds = 0,
}) {
  const rng = makeRNG(seed);
  const order = [];
  const total = blades;
  for (let i = 0; i < total; i++) {
    const t = total === 1 ? 0.5 : i / (total - 1);
    const ang = -Math.PI / 2 + (t - 0.5) * 2 * spread + (rng() - 0.5) * 0.22;
    // natural length distribution: many medium blades, a few short + a few hero blades
    const r = rng();
    const k = r < 0.24 ? 0.55 + rng() * 0.18 : r < 0.82 ? 0.82 + rng() * 0.2 : 1.0 + rng() * 0.06;
    const len = (lenMin + (lenMax - lenMin) * k) * (tall ? 0.94 + 0.12 * rng() : 1);
    const pal = palette === GRASS_GREEN
      ? (rng() < 0.3 ? GRASS_BLUE : rng() < 0.24 ? GRASS_DEEP : palette)
      : palette;
    order.push({
      ang, len,
      x: cx + (rng() - 0.5) * rootSpread,
      y: cy + (rng() - 0.5) * rootSpread * 0.4,
      bend: (rng() - 0.5) * len * 0.42,
      width: width * (0.66 + rng() * 0.62),
      palette: pal,
      dryTip: dryTip * rng(),
      dryBlade: palette === GRASS_DRY || palette === GRASS_DRY2 ? (rng() < 0.55 ? 1 : 0) : 0,
      alpha: 0.88 + rng() * 0.12,
      z: rng(),
    });
  }
  // back (darker, slightly shorter) blades first, front bright ones last
  order.sort((a, b) => a.z - b.z);
  for (const b of order) {
    const backK = b.z < 0.3 ? 0.66 : b.z < 0.55 ? 0.84 : 1;
    const p = b.z < 0.3 ? GRASS_DEEP
      : b.z < 0.62 ? (b.palette === GRASS_GREEN ? GRASS_GREEN : b.palette)
        : (b.palette === GRASS_GREEN ? GRASS_SUN : b.palette);
    drawBlade(ctx, {
      ...b,
      palette: p,
      len: b.len * (b.z < 0.3 ? 0.9 : 1),
      alpha: b.alpha * (b.z < 0.3 ? 0.94 : 1),
      ridgeAlpha: 0.1 + b.z * 0.07,
      edgeAlpha: 0.32 + b.z * 0.1,
      rng,
    });
    void backK;
  }
  if (backOnly) return;

  // little companion weed leaves + a couple of broken short blades around the root:
  // this is what breaks the perfectly radial "paper fan" silhouette
  for (let i = 0; i < extraWeeds; i++) {
    const a = -Math.PI / 2 + (rng() - 0.5) * 2.2;
    const l = CELL * (0.07 + rng() * 0.06);
    const bx = cx + (rng() - 0.5) * CELL * 0.12;
    const by = cy + (rng() - 0.5) * CELL * 0.03;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(a + Math.PI / 2);
    const g = ctx.createLinearGradient(0, 0, 0, l);
    g.addColorStop(0, '#3d5f27');
    g.addColorStop(0.65, '#6b9240');
    g.addColorStop(1, '#94b45c');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, l * 0.52, l * 0.3, l * 0.52, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(30,50,20,0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }
}

/** Dark soil / moss contact wedge: gives the card root weight. */
function drawRootShadow(ctx, cx, cy, radius, alpha = 0.4) {
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  g.addColorStop(0, `rgba(24,34,16,${alpha})`);
  g.addColorStop(0.55, `rgba(30,42,20,${alpha * 0.55})`);
  g.addColorStop(1, 'rgba(30,42,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, radius, radius * 0.42, 0, 0, TAU);
  ctx.fill();
}

// ---------------------------------------------------------------------------
// cells (all coordinates are CELL-relative so the 6% mip guard is never touched)
// ---------------------------------------------------------------------------

function drawTuftCell(ctx) {
  drawRootShadow(ctx, CELL * 0.5, CELL * 0.9, CELL * 0.2, 0.34);
  drawTuft(ctx, {
    cx: CELL * 0.5, cy: CELL * 0.9, blades: 34,
    lenMin: CELL * 0.4, lenMax: CELL * 0.72, width: CELL * 0.052,
    palette: GRASS_GREEN, seed: 611, spread: 0.52, extraWeeds: 4,
    rootSpread: CELL * 0.075,
  });
}

function drawTallCell(ctx) {
  drawRootShadow(ctx, CELL * 0.5, CELL * 0.92, CELL * 0.17, 0.3);
  drawTuft(ctx, {
    cx: CELL * 0.5, cy: CELL * 0.92, blades: 24,
    lenMin: CELL * 0.56, lenMax: CELL * 0.78, width: CELL * 0.036,
    palette: GRASS_GREEN, seed: 733, spread: 0.44, tall: true, extraWeeds: 2,
    rootSpread: CELL * 0.065,
  });
  // sparse seed panicles on the tallest blades: fine dots, not big beads
  const rng = makeRNG(7419);
  for (let i = 0; i < 4; i++) {
    const x = CELL * (0.3 + rng() * 0.4);
    const y = CELL * (0.16 + rng() * 0.16);
    ctx.strokeStyle = 'rgba(150,132,74,0.75)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 10, y - CELL * (0.11 + rng() * 0.06));
    ctx.stroke();
    for (let j = 0; j < 5; j++) {
      ctx.fillStyle = `rgba(${176 + (rng() * 30) | 0},${158 + (rng() * 26) | 0},${104 + (rng() * 22) | 0},0.9)`;
      ctx.beginPath();
      ctx.arc(x + (rng() - 0.5) * 14, y - CELL * (0.02 + rng() * 0.1), 1.6 + rng() * 1.3, 0, TAU);
      ctx.fill();
    }
  }
}

function drawDryCell(ctx) {
  drawRootShadow(ctx, CELL * 0.5, CELL * 0.9, CELL * 0.19, 0.3);
  drawTuft(ctx, {
    cx: CELL * 0.5, cy: CELL * 0.9, blades: 26,
    lenMin: CELL * 0.38, lenMax: CELL * 0.7, width: CELL * 0.044,
    palette: GRASS_DRY, seed: 877, spread: 0.58, dryTip: 0.95, extraWeeds: 2,
    rootSpread: CELL * 0.07,
  });
  // a few bent/broken straw tips sticking out of the mass
  const rng = makeRNG(891);
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI / 2 + (rng() - 0.5) * 2.4;
    const x = CELL * (0.42 + rng() * 0.16);
    const y = CELL * (0.62 + rng() * 0.2);
    const l = CELL * (0.12 + rng() * 0.16);
    drawBlade(ctx, {
      x, y, len: l, ang: a, bend: (rng() - 0.5) * l * 0.8, width: CELL * 0.03,
      palette: rng() < 0.5 ? GRASS_DRY2 : GRASS_DRY, rng, dryTip: 1, dryBlade: 1,
      ridgeAlpha: 0.12, edgeAlpha: 0.3, segs: 8,
    });
  }
}

/** Low broadleaf ground cover: moss cushion + round leaves + clover + tiny sprouts. */
function drawCoverCell(ctx) {
  const rng = makeRNG(941);
  const cx = CELL * 0.5;
  const cy = CELL * 0.82;
  // moss cushion (layered radial blooms, darker at the rim)
  for (let i = 0; i < 42; i++) {
    const a = rng() * TAU;
    const rr = Math.pow(rng(), 0.55) * CELL * 0.26;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr * 0.44;
    const r = CELL * (0.02 + rng() * 0.06);
    const g = ctx.createRadialGradient(x, y - r * 0.35, 0, x, y, r);
    const tone = shiftHex(rng() < 0.4 ? '#33522a' : rng() < 0.7 ? '#4d7233' : '#68883c', 0.8 + rng() * 0.5);
    g.addColorStop(0, tone);
    g.addColorStop(1, 'rgba(26,42,20,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // round ground leaves (two shelves of size = depth)
  for (const shelf of [0, 1]) {
    const count = shelf === 0 ? 8 : 12;
    for (let i = 0; i < count; i++) {
      const a = rng() * TAU;
      const rr = CELL * (0.06 + Math.pow(rng(), 0.7) * (shelf === 0 ? 0.22 : 0.17));
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr * 0.5 - shelf * CELL * 0.012;
      const len = CELL * ((shelf === 0 ? 0.11 : 0.08) + rng() * 0.06);
      const wid = len * (0.58 + rng() * 0.22);
      const ang = rng() * TAU;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.beginPath();
      ctx.ellipse(len * 0.5, 0, len * 0.5, wid * 0.5, 0, 0, TAU);
      const g = ctx.createLinearGradient(0, -wid * 0.5, len, wid * 0.5);
      g.addColorStop(0, shelf === 0 ? '#32501f' : '#3b5c28');
      g.addColorStop(0.55, shelf === 0 ? '#527a31' : '#5d8a38');
      g.addColorStop(1, shelf === 0 ? '#769e46' : '#86ac52');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = 'rgba(30,48,20,0.5)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(len * 0.45, -wid * 0.12, len * 0.92, 0);
      ctx.strokeStyle = 'rgba(206,228,150,0.3)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }
  // clover-ish triplets: the recognisable "ground cover" shape
  for (let i = 0; i < 5; i++) {
    const a = rng() * TAU;
    const rr = CELL * (0.08 + rng() * 0.18);
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr * 0.5;
    for (let k = 0; k < 3; k++) {
      const ka = (k / 3) * TAU + rng() * 0.5;
      const r = CELL * (0.017 + rng() * 0.012);
      ctx.fillStyle = shiftHex('#5f8c3e', 0.85 + rng() * 0.3);
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(ka) * r * 0.9, y + Math.sin(ka) * r * 0.6, r, r * 0.78, ka, 0, TAU);
      ctx.fill();
    }
  }
  // a few blades pushing through the cover
  drawTuft(ctx, {
    cx, cy: cy + CELL * 0.02, blades: 8,
    lenMin: CELL * 0.2, lenMax: CELL * 0.4, width: CELL * 0.03,
    palette: GRASS_DEEP, seed: 977, spread: 0.85, extraWeeds: 0,
    rootSpread: CELL * 0.08,
  });
  drawRootShadow(ctx, cx, cy + CELL * 0.05, CELL * 0.24, 0.22);
}

// ---------------------------------------------------------------------------
// assemble
// ---------------------------------------------------------------------------

function withCell(ctx, ox, oy, fn) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, CELL, CELL);
  ctx.clip();
  ctx.translate(ox, oy);
  ctx.beginPath();
  ctx.rect(PAD, PAD, CELL - PAD * 2, CELL - PAD * 2);
  ctx.clip();
  fn(ctx);
  ctx.restore();
}

export function makeGrassBlade(aniso, reg) {
  const albedo = el(S, S);
  const ctx = ctxOf(albedo);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  withCell(ctx, 0, 0, drawTuftCell);
  withCell(ctx, CELL, 0, drawTallCell);
  withCell(ctx, 0, CELL, drawDryCell);
  withCell(ctx, CELL, CELL, drawCoverCell);

  bleedAlphaRgb(albedo, 8);
  const height = heightFromAlbedo(albedo);

  return {
    map: reg(textureFromCanvas(albedo, { aniso })),
    normalMap: reg(normalFromHeightCanvas(height, NORMAL_STRENGTH, aniso)),
  };
}

export default makeGrassBlade;
