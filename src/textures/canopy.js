/**
 * SANDSTRIKE // canopy leaf-cluster alpha atlas  (lib.canopy)
 *
 * Used by materials: canopy / canopyDark / canopyPale (alpha-tested leaf cards) and by
 * the procedural tree generator through the vertex-colour variants vegLeaf*.
 *
 * WHY THIS ATLAS EXISTS
 * The `broadleaf` atlas paints ONE leaf per cell. Every canopy card therefore reads as
 * a single big leaf, so a tree needs thousands of cards to look dense -and at 63 trees
 * on the island that is an unaffordable triangle and fill-rate bill. This atlas paints
 * CLUSTERS instead: one card carries a twig with 6-18 small leaves, so the same triangle
 * count buys ~6-18x the apparent leaf count and a much finer canopy silhouette.
 *
 * LAYOUT (fixed by src/models/world/island/leaf-atlas.js CANOPY_CELLS -do not reorder):
 *
 *       u: 0            0.5           1
 *    v 0    +--------------+--------------+
 *          | sprig        | spray        |   cluster leaves point +U (tip on the right)
 *    v 0.5 +--------------+--------------+
 *          | pale         | dry          |
 *    v 1    +--------------+--------------+
 *
 *    sprig = broadleaf twig, 11-13 leaves -> jungle-tree canopy mass
 *    spray = two fine twigs, 16-18 leaves -> distant canopy, bushes, bamboo
 *    pale  = young yellow-green flush      -> sunlit crown tops (tint via material)
 *    dry   = olive/brown dead leaves       -> under-canopy accents, dying fronds
 *
 * PAINTING RULES (learned from the golden-temple study, .scratch/island-pass2/
 * gt-techniques.md 搂4.3 -"only bake local shading, never a scene light"):
 *
 *   1. shape first  -every blade is its own analytic outline with a *double* serration
 *      (slow-rise/fast-fall teeth + a finer secondary tooth) and a left/right asymmetry,
 *      so the alpha silhouette reads organic even at 20 px.
 *   2. local value  -petiole end is 8-12% darker than the tip, the midrib flank is
 *      brighter than the margin, and back-layer leaves are x0.78 with half-contrast
 *      veins (depth cue). No top-left "sun" is baked in: the FPS camera and the sun move.
 *   3. leaf thickness -each front blade paints a 2-4 px dark underside sliver before its
 *      face, and its silhouette is stamped as a soft occlusion onto the leaves behind it
 *      (`source-atop`), so a cluster has real overlap depth instead of flat overlap.
 *   4. cluster cavity -one radial darkening at the twig centre plus a warm rim bloom at
 *      the sun-side tips adds the "lit outside / dark inside" read that survives the
 *      vertex AO multiply in the foliage shader.
 *   5. clean alpha  -blades are always filled at alpha 1; every overlay is clipped or
 *      `source-atop`, so the only semi-transparent pixels are the anti-aliased outlines
 *      the alphaTest edge needs. Each cell keeps a 5% empty margin, RGB is bled into the
 *      transparent ring (mip guard), and the normal map is baked from a dedicated height
 *      canvas (blade domes + midrib ridges) instead of from albedo luminance.
 *
 * All of it is Canvas2D at load time (no external images).
 */
import { clamp, makeRNG } from '../utils.js';
import { TAU, ctxOf, el, normalFromHeightCanvas, textureFromCanvas } from './core.js';
import { bleedAlphaRgb, drawDew, punchHole } from './broadleaf.js';

const S = 1024;
const CELL = 512;
const PAD = 26; // 5% empty margin inside every cell
const NORMAL_STRENGTH = 2.4;

// ---------------------------------------------------------------------------
// palettes (ISLAND_ASSETS.md 搂1.2 colour script; painted a touch brighter and more
// saturated than the final target because the material tint + vertex AO darken cards)
// ---------------------------------------------------------------------------

const PAL = {
  // main canopy: deep blue-green petiole -> saturated mid -> warm sunlit tip
  green: {
    base: [47, 72, 44], mid: [81, 121, 54], tip: [160, 185, 72], hi: [215, 222, 109],
    edge: [26, 45, 27], vein: [36, 61, 32], ridge: [169, 189, 98], gloss: [240, 248, 186],
  },
  // back layer / shaded underside: same hue, 0.78 value, desaturated
  deep: {
    base: [33, 53, 31], mid: [54, 86, 47], tip: [102, 127, 56], hi: [134, 155, 75],
    edge: [20, 35, 23], vein: [28, 47, 25], ridge: [115, 138, 76], gloss: [190, 212, 148],
  },
  // young flush: golden yellow-green, the cell that catches the low morning sun
  pale: {
    base: [78, 93, 40], mid: [126, 143, 53], tip: [186, 202, 82], hi: [220, 227, 116],
    edge: [50, 63, 30], vein: [68, 83, 36], ridge: [210, 217, 120], gloss: [248, 250, 204],
  },
  // dead leaves: olive/brown with a warm dry rim
  dry: {
    base: [80, 62, 34], mid: [126, 100, 46], tip: [168, 138, 62], hi: [198, 170, 88],
    edge: [54, 40, 24], vein: [62, 48, 28], ridge: [194, 168, 96], gloss: [236, 220, 160],
  },
};

// Closer values along each blade keep the albedo matte under changing light.
const WOODLAND_PAL = {
  green: {
    base: [63, 90, 62], mid: [86, 120, 81], tip: [99, 132, 89], hi: [94, 125, 85],
    edge: [54, 79, 54], vein: [66, 93, 61], ridge: [128, 151, 114],
  },
  deep: {
    base: [67, 93, 71], mid: [88, 118, 89], tip: [108, 133, 104], hi: [102, 127, 100],
    edge: [57, 80, 62], vein: [69, 92, 70], ridge: [130, 151, 122],
  },
  pale: {
    base: [75, 102, 67], mid: [101, 132, 86], tip: [116, 147, 98], hi: [111, 140, 94],
    edge: [65, 90, 59], vein: [75, 101, 64], ridge: [137, 160, 114],
  },
  dry: {
    base: [86, 81, 56], mid: [108, 104, 72], tip: [124, 116, 80], hi: [120, 112, 76],
    edge: [77, 72, 52], vein: [83, 78, 53], ridge: [140, 131, 92],
  },
};

/** rgb() css string from a palette channel with a luma multiplier + per-channel offset. */
function shade(pal, key, mul = 1, add = [0, 0, 0], alpha = 1) {
  const c = pal[key];
  const r = clamp(Math.round(c[0] * mul + add[0]), 0, 255);
  const g = clamp(Math.round(c[1] * mul + add[1]), 0, 255);
  const b = clamp(Math.round(c[2] * mul + add[2]), 0, 255);
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

/** One leaf gets its own palette instance: luma jitter + warm/cool drift + dew gloss. */
function leafPalette(pal, rng, opts = {}) {
  const { luma = 0.2, warm = 34, cool = 26, boost = 1 } = opts;
  const mul = (0.9 + rng() * luma * 2) * boost;
  const w = (rng() - 0.5) * warm; // +red / -blue drift
  const c = (rng() - 0.5) * cool; // green drift (yellow-green <-> blue-green)
  const add = [w, c * 0.5, -w * 0.55];
  const out = {};
  for (const k of Object.keys(pal)) out[k] = shade(pal, k, mul, add);
  return out;
}

// ---------------------------------------------------------------------------
// blade outline
// ---------------------------------------------------------------------------

/**
 * Slow-rise / fast-fall tooth, the GT trick that makes serration read organic.
 * `t` in [0,1], `k` tooth count, `p` phase.
 */
function tooth(t, k, p) {
  const f = t * k + p;
  const s = f - Math.floor(f);
  return Math.pow(s, 2.4);
}

/**
 * Half width profile of one blade at s in [0,1] (0 = petiole, 1 = tip).
 * `shape` > 1 = narrower lanceolate, < 1 = rounder.
 */
function bladeHalf(s, halfW, shape, serrate, phase, asym) {
  const t = clamp(s, 0, 1);
  let w = halfW * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.74)), shape);
  w *= 1 + 0.035 * Math.sin(t * Math.PI * 5.1 + 0.7); // broad organic ripple
  if (serrate) {
    // double tooth: primary forward tooth + finer secondary ripple
    w *= 1 + serrate * (0.21 * tooth(t, 26, phase) + 0.07 * tooth(t, 63, phase * 2.3));
  }
  if (t < 0.13) w *= Math.pow(t / 0.13, 0.6); // petiole shoulder
  if (t > 0.88) w *= Math.pow((1 - t) / 0.12, 0.62); // pointed tip
  return w * asym;
}

/**
 * Blade outline in local space (base at 0,0, tip at len,0, +Y = one margin).
 * Sampled twice per operation (cheap; called for fill, clip, stroke, height).
 */
function bladePath(ctx, len, wid, shape, lean, serrate, phase, asym = 1) {
  const halfW = wid * 0.5;
  const N = 24;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (let i = 1; i <= N; i++) {
    const s = i / N;
    ctx.lineTo(len * s, -bladeHalf(s, halfW, shape, serrate, phase, 1) + lean * Math.sin(Math.PI * s));
  }
  for (let i = N - 1; i >= 0; i--) {
    const s = i / N;
    ctx.lineTo(len * s, bladeHalf(s, halfW, shape, serrate, phase, asym) + lean * Math.sin(Math.PI * s));
  }
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// one blade
// ---------------------------------------------------------------------------

/**
 * Paint one leaf. `x,y` = petiole, `ang` = growth direction. Front blades get the
 * underside sliver, the occlusion stamp, veins, rim light, holes and dew; back blades
 * are flatter and darker so the cluster keeps a readable depth order.
 */
function paintLeaf(ctx, o) {
  const {
    x, y, ang, len, wid, shape, lean = 0, pal, rng, front = true,
    holes = 0, dew = 0, dryTip = 0, mottling = 1, contrast = 1, matte = false,
  } = o;
  const serrate = o.serrate ?? 0.045 + rng() * 0.06;
  const phase = o.phase ?? rng() * TAU;
  const asym = o.asym ?? 0.9 + rng() * 0.2;
  const halfW = wid * 0.5;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  // petiole: a short woody stalk connects every blade back to the twig. Without it the
  // cluster reads as leaves floating on a card (critic round-2: "no twigs / flat shell").
  const pet = 5 + len * 0.07;
  ctx.beginPath();
  ctx.moveTo(-pet, 0);
  ctx.lineTo(1, 0);
  ctx.strokeStyle = 'rgba(88,66,40,0.94)';
  ctx.lineWidth = Math.max(1.5, len * 0.016);
  ctx.lineCap = 'round';
  ctx.stroke();

  if (front) {
    // ---- soft occlusion onto every blade already painted (cluster depth)
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    for (const [lw, a] of [[11, 0.09], [7, 0.14], [3.4, 0.19]]) {
      bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
      ctx.lineWidth = lw;
      ctx.strokeStyle = `rgba(8,20,8,${a})`;
      ctx.stroke();
    }
    bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
    ctx.translate(2.6, 3.4);
    ctx.fillStyle = 'rgba(10,24,10,0.26)';
    ctx.fill();
    ctx.restore();

    // ---- underside sliver: 2-4 px of dark leaf thickness peeking past the face
    ctx.save();
    ctx.translate(matte ? 1.1 : 2.4, matte ? 1.5 : 3.2);
    bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
    ctx.fillStyle = shade(matte ? WOODLAND_PAL.deep : PAL.deep, 'edge', 1.05);
    ctx.fill();
    ctx.restore();
  }

  // ---- face fill: petiole dark -> mid -> sunlit tip
  bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
  const g = ctx.createLinearGradient(-len * 0.04, 0, len * 1.02, 0);
  g.addColorStop(0, pal.base);
  g.addColorStop(0.3, pal.mid);
  g.addColorStop(0.74, pal.tip);
  g.addColorStop(1, pal.hi);
  ctx.fillStyle = g;
  ctx.fill();

  ctx.save();
  bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
  ctx.clip();

  // lateral sheen: the sky side of the blade is a touch lighter, the ground side darker
  const lat = ctx.createLinearGradient(0, -halfW, 0, halfW);
  lat.addColorStop(0, matte ? 'rgba(180,187,156,0.08)' : 'rgba(232,246,196,0.10)');
  lat.addColorStop(0.42, matte ? 'rgba(180,187,156,0.03)' : 'rgba(255,255,235,0.04)');
  lat.addColorStop(0.66, matte ? 'rgba(16,30,12,0.06)' : 'rgba(16,30,12,0.12)');
  lat.addColorStop(1, matte ? 'rgba(8,18,6,0.14)' : 'rgba(8,18,6,0.24)');
  ctx.fillStyle = lat;
  ctx.fillRect(-len * 0.08, -halfW * 1.5, len * 1.2, halfW * 3);

  // mottling / wet patches / sun freckles (kept subtle: no directional light baked in)
  const patches = Math.round(3 * mottling);
  for (let i = 0; i < patches; i++) {
    const s = 0.12 + rng() * 0.8;
    const yy = (rng() * 2 - 1) * bladeHalf(s, halfW, shape, serrate, phase, asym) * 0.7;
    const rr = (0.06 + rng() * 0.11) * len;
    const mg = ctx.createRadialGradient(len * s, yy, 0, len * s, yy, rr);
    const dark = rng() < 0.5;
    const lightPatch = matte ? 'rgba(172,183,144,0.10)' : 'rgba(226,244,168,0.14)';
    mg.addColorStop(0, dark ? 'rgba(20,38,14,0.20)' : lightPatch);
    mg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = mg;
    ctx.fillRect(len * s - rr, yy - rr, rr * 2, rr * 2);
  }

  // ---- veins: midrib groove + light ridge, 6-10 lateral pairs with dark/light pairs
  const pairs = Math.max(5, Math.round(len / 17));
  for (const side of [-1, 1]) {
    for (let i = 1; i <= pairs; i++) {
      const s = 0.07 + (i / (pairs + 1)) * 0.86;
      const hw = bladeHalf(s, halfW, shape, serrate, phase, asym);
      const reach = 0.68 + rng() * 0.24;
      const y0 = lean * Math.sin(Math.PI * s) * 0.9;
      const y1 = side * hw * reach + lean * Math.sin(Math.PI * s) * 0.9;
      const x1 = len * Math.min(0.995, s + 0.14);
      ctx.beginPath();
      ctx.moveTo(len * s, y0);
      ctx.quadraticCurveTo(len * (s + 0.03), side * hw * 0.42, x1, y1);
      ctx.strokeStyle = pal.vein;
      ctx.globalAlpha = 0.30 * contrast;
      ctx.lineWidth = Math.max(1, len * 0.0068);
      ctx.stroke();
      ctx.strokeStyle = pal.ridge;
      ctx.globalAlpha = 0.22 * contrast;
      ctx.lineWidth = Math.max(0.8, len * 0.0050);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  // midrib: wide dark groove, then an offset bright ridge
  ctx.beginPath();
  ctx.moveTo(len * 0.01, 0);
  ctx.quadraticCurveTo(len * 0.5, lean * 0.8, len * 0.985, lean * 0.06);
  ctx.strokeStyle = pal.vein;
  ctx.globalAlpha = 0.5 * contrast;
  ctx.lineWidth = Math.max(1.3, len * 0.014);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(len * 0.02, -Math.max(1, len * 0.011));
  ctx.quadraticCurveTo(len * 0.5, lean * 0.8 - Math.max(1, len * 0.011), len * 0.982, lean * 0.06 - 1);
  ctx.strokeStyle = pal.ridge;
  ctx.globalAlpha = 0.36 * contrast;
  ctx.lineWidth = Math.max(1, len * 0.008);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // ---- dry margin creeping in from the tip / margin on old blades
  if (dryTip > 0) {
    const dg = ctx.createLinearGradient(len * 0.42, 0, len, 0);
    dg.addColorStop(0, 'rgba(122,94,44,0)');
    dg.addColorStop(0.72, `rgba(140,106,48,${0.26 * dryTip})`);
    dg.addColorStop(1, `rgba(168,132,62,${0.5 * dryTip})`);
    ctx.fillStyle = dg;
    ctx.fillRect(len * 0.42, -halfW, len * 0.58, halfW * 2);
  }

  // ---- translucent tip bloom: the light that gets *through* a sunlit blade
  if (front && !matte) {
    const bg = ctx.createRadialGradient(len * 0.84, 0, 0, len * 0.84, 0, len * 0.42);
    bg.addColorStop(0, 'rgba(238,246,158,0.24)');
    bg.addColorStop(0.55, 'rgba(214,238,146,0.10)');
    bg.addColorStop(1, 'rgba(214,238,146,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(len * 0.3, -halfW, len * 0.75, halfW * 2);
  }

  // ---- insects
  for (let i = 0; i < holes; i++) {
    punchHole(
      ctx,
      len * (0.3 + rng() * 0.5),
      (rng() * 2 - 1) * halfW * 0.42,
      len * (0.028 + rng() * 0.042),
      300 + i * 37 + Math.round(rng() * 1e4)
    );
  }
  ctx.restore();

  // ---- rim: crisp dark silhouette + sky-side light rim (keeps alphaTest edges readable)
  bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
  ctx.strokeStyle = pal.edge;
  ctx.globalAlpha = front ? 0.55 : 0.4;
  ctx.lineWidth = Math.max(1.1, len * 0.006);
  ctx.stroke();
  if (!matte) {
    ctx.save();
    bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
    ctx.clip();
    ctx.translate(0, -Math.max(1.1, len * 0.008));
    bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
    ctx.strokeStyle = pal.gloss;
    ctx.globalAlpha = front ? 0.30 : 0.16;
    ctx.lineWidth = Math.max(1.4, len * 0.011);
    ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  // ---- dew beads sit on the face (local-space lights, so they never "stick" to the sun)
  for (let i = 0; i < dew; i++) {
    drawDew(ctx, len * (0.3 + rng() * 0.48), (rng() * 2 - 1) * halfW * 0.42, 1.5 + rng() * 1.7);
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// cluster layout + painting
// ---------------------------------------------------------------------------

/** Quadratic point helper. */
function stemAt(twig, t) {
  const { x0, y0, x1, y1, curve } = twig;
  const dx = x1 - x0;
  const dy = y1 - y0;
  return {
    x: x0 + dx * t,
    y: y0 + dy * t + curve * Math.sin(Math.PI * t),
    a: Math.atan2(dy + curve * Math.PI * Math.cos(Math.PI * t), dx),
  };
}

/**
 * Build the deterministic blade list of one cluster.
 *
 * The twig runs roughly along +U; every blade is fanned off the stem tangent, has its own
 * palette jitter, length falloff towards the tip, depth layer and (for the back layer) a
 * darker palette. Returns `{ twig, blades }`.
 */
function makeCluster({
  twig, count, seed, palette = PAL.green, lenMin, lenMax, widRatio, shape = 0.72,
  spread = 1.02, backChance = 0.34, holes = 1, dew = 2, dryTip = 0, mottling = 1,
  depthMix = 0.3, matte = false,
}) {
  const rng = makeRNG(seed);
  const blades = [];
  for (let i = 0; i < count; i++) {
    const spacing = (i + (matte ? (rng() - 0.5) * 0.85 : 0)) / Math.max(1, count - 1);
    const t = 0.06 + spacing * 0.86;
    const p = stemAt(twig, t);
    const side = i % 2 ? 1 : -1;
    const front = rng() > backChance;
    const depth = front ? 1 + Math.floor(rng() * 2 + depthMix) : 0;
    const len = (lenMin + rng() * (lenMax - lenMin)) * (1 - 0.26 * t) * (0.92 + rng() * 0.16);
    const ang = p.a + side * (spread * (0.82 + rng() * 0.36)) + (rng() - 0.5) * (matte ? 0.65 : 0.3);
    blades.push({
      x: p.x + (rng() - 0.5) * 7,
      y: p.y + (rng() - 0.5) * 7,
      ang,
      len,
      wid: len * widRatio * (matte ? 0.55 + rng() * 0.65 : 0.9 + rng() * 0.2),
      shape: shape * (0.9 + rng() * 0.2),
      lean: (rng() - 0.5) * len * 0.1,
      // shape coefficients kept on the blade so the height pass traces the same silhouette
      serrate: (0.045 + rng() * 0.06) * (matte ? 0.25 : 1),
      phase: rng() * TAU,
      asym: 0.9 + rng() * 0.2,
      pal: leafPalette(front ? palette : matte ? WOODLAND_PAL.deep : PAL.deep, rng, {
        luma: matte ? 0.13 : front ? 0.2 : 0.12,
        warm: matte ? 18 : front ? 38 : 14,
        cool: matte ? 14 : front ? 28 : 12,
        boost: matte ? 0.96 : front ? 1.03 : 0.88,
      }),
      front,
      depth,
      holes: front && rng() < 0.34 ? holes : 0,
      dew: front && rng() < 0.5 ? dew : 0,
      dryTip: dryTip * (0.55 + rng() * 0.7),
      mottling,
      contrast: matte ? 0.55 : front ? 1 : 0.5,
      matte,
      rngSeed: (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0,
    });
    blades[blades.length - 1].rng = makeRNG(blades[blades.length - 1].rngSeed);
  }
  // back layer first, then front leaves left-to-right so overlaps follow the growth axis
  blades.sort((a, b) => a.depth - b.depth || a.x - b.x);
  return { twigs: [twig], blades };
}

function makeWoodlandCluster(options) {
  const { twig, palette, count, widRatio, shape } = options;
  const woodlandPalette = palette === PAL.pale ? WOODLAND_PAL.pale
    : palette === PAL.dry ? WOODLAND_PAL.dry : WOODLAND_PAL.green;
  return makeCluster({
    ...options,
    twig: { ...twig, y0: 256 + (twig.y0 - 256) * 0.48, y1: 256 + (twig.y1 - 256) * 0.65, w: twig.w * 0.56 },
    palette: woodlandPalette,
    count: Math.round(count * 1.25),
    widRatio: widRatio * 0.62,
    shape: shape + 0.42,
    dew: 0,
    matte: true,
  });
}

/** Paint one cluster onto the albedo cell canvas (already translated to the cell origin). */
function paintCluster(ctx, cluster) {
  // ---- stems first, so the blades overlap them
  for (const twig of cluster.twigs) {
    ctx.beginPath();
    ctx.moveTo(twig.x0, twig.y0);
    for (let i = 1; i <= 16; i++) {
      const p = stemAt(twig, i / 16);
      ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = '#3d2f1d';
    ctx.lineWidth = twig.w ?? 4;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.strokeStyle = 'rgba(168,146,96,0.30)';
    ctx.lineWidth = Math.max(0.9, (twig.w ?? 4) * 0.34);
    ctx.stroke();
  }

  for (const blade of cluster.blades) paintLeaf(ctx, blade);
}

/** Cluster cavity + sun-side bloom pass, clipped to already-painted blades. */
function paintClusterGrade(ctx, bbox, matte) {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  // interior shadow around the twig core
  const { x, y, r } = bbox;
  const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
  g.addColorStop(0, 'rgba(8,20,8,0.22)');
  g.addColorStop(0.55, 'rgba(10,24,10,0.12)');
  g.addColorStop(1, 'rgba(10,24,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  // warm translucent bloom on the outer (sun-side, +U/+V) fringe
  if (!matte) {
    const b = ctx.createRadialGradient(x + r * 0.62, y - r * 0.5, 0, x + r * 0.62, y - r * 0.5, r * 0.9);
    b.addColorStop(0, 'rgba(214,236,140,0.13)');
    b.addColorStop(1, 'rgba(214,236,140,0)');
    ctx.fillStyle = b;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
}

/** Height pass: blade domes + midrib ridges, so the normal map has real leaf relief. */
function paintClusterHeight(ctx, cluster) {
  for (const twig of cluster.twigs) {
    ctx.beginPath();
    ctx.moveTo(twig.x0, twig.y0);
    for (let i = 1; i <= 16; i++) {
      const p = stemAt(twig, i / 16);
      ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = 'rgb(176,176,176)';
    ctx.lineWidth = twig.w ?? 4;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  for (const blade of cluster.blades) {
    const { x, y, ang, len, wid, shape, lean, serrate, phase, asym } = blade;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(ang);
    // back blades sit lower than front ones (keeps the overlap edge shaded)
    const base = blade.front ? 206 : 186;
    bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
    ctx.fillStyle = `rgb(${base},${base},${base})`;
    ctx.fill();
    // leaf dome: brighter along the midrib, falling off to the margin
    const halfW = wid * 0.5;
    const dome = ctx.createLinearGradient(0, -halfW, 0, halfW);
    dome.addColorStop(0, 'rgba(160,160,160,0.0)');
    dome.addColorStop(0.5, 'rgba(232,232,232,0.55)');
    dome.addColorStop(1, 'rgba(150,150,150,0.0)');
    ctx.fillStyle = dome;
    bladePath(ctx, len, wid, shape, lean, serrate, phase, asym);
    ctx.fill();
    // midrib ridge
    ctx.beginPath();
    ctx.moveTo(len * 0.02, 0);
    ctx.quadraticCurveTo(len * 0.5, lean * 0.8, len * 0.98, lean * 0.06);
    ctx.strokeStyle = 'rgb(238,238,238)';
    ctx.lineWidth = Math.max(1.6, len * 0.016);
    ctx.stroke();
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// cells
// ---------------------------------------------------------------------------

const CELLS = [
  {
    name: 'sprig',
    cluster: (grow) => grow({
      twig: { x0: 54, y0: 372, x1: 452, y1: 132, curve: 34, w: 9.5 },
      count: 15, seed: 0x41a1, palette: PAL.green,
      lenMin: 77, lenMax: 118, widRatio: 0.66, shape: 0.68, spread: 1.0,
      backChance: 0.34, holes: 1, dew: 2, mottling: 1.05,
    }),
    grade: { x: 244, y: 236, r: 232 },
  },
  {
    name: 'spray',
    cluster: (grow) => {
      // two crossing fine twigs: 18 small leaves, the "distance / bush" cell
      const main = grow({
        twig: { x0: 46, y0: 356, x1: 340, y1: 150, curve: -22, w: 7.5 },
        count: 10, seed: 0x83bb, palette: PAL.green,
        lenMin: 48, lenMax: 74, widRatio: 0.62, shape: 0.92, spread: 1.04,
        backChance: 0.38, holes: 0, dew: 1, mottling: 0.85,
      });
      const second = grow({
        twig: { x0: 196, y0: 430, x1: 462, y1: 224, curve: 16, w: 6.0 },
        count: 8, seed: 0x83c7, palette: PAL.green,
        lenMin: 42, lenMax: 64, widRatio: 0.60, shape: 0.95, spread: 1.08,
        backChance: 0.42, holes: 0, dew: 1, mottling: 0.8,
      });
      second.blades.forEach((b) => { b.depth += 1; });
      return {
        twigs: [...main.twigs, ...second.twigs],
        blades: [...main.blades, ...second.blades].sort((a, b) => a.depth - b.depth || a.x - b.x),
      };
    },
    grade: { x: 244, y: 262, r: 228 },
  },
  {
    name: 'pale',
    cluster: (grow) => grow({
      twig: { x0: 58, y0: 366, x1: 448, y1: 148, curve: 26, w: 8.5 },
      count: 14, seed: 0x1f3d, palette: PAL.pale,
      lenMin: 74, lenMax: 112, widRatio: 0.68, shape: 0.62, spread: 0.98,
      backChance: 0.3, holes: 0, dew: 3, mottling: 1.15,
    }),
    grade: { x: 244, y: 244, r: 230 },
  },
  {
    name: 'dry',
    cluster: (grow) => grow({
      twig: { x0: 62, y0: 356, x1: 440, y1: 176, curve: 20, w: 7.0 },
      count: 10, seed: 0x2d77, palette: PAL.dry,
      lenMin: 64, lenMax: 106, widRatio: 0.51, shape: 0.92, spread: 1.08,
      backChance: 0.36, holes: 1, dew: 0, dryTip: 0.9, mottling: 1.35,
    }),
    grade: { x: 244, y: 252, r: 226 },
  },
];

// ---------------------------------------------------------------------------
// assemble
// ---------------------------------------------------------------------------

function withCell(ctx, ox, oy, fn) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, CELL, CELL);
  ctx.clip();
  ctx.translate(ox, oy);
  // keep every painted pixel inside the cell margin (mip bleed guard)
  ctx.beginPath();
  ctx.rect(PAD - 6, PAD - 6, CELL - (PAD - 6) * 2, CELL - (PAD - 6) * 2);
  ctx.clip();
  fn(ctx);
  ctx.restore();
}

function makeCanopyAtlas(aniso, reg, matte) {
  const albedo = el(S, S);
  const ctx = ctxOf(albedo);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const height = el(S, S);
  const hctx = ctxOf(height);
  hctx.fillStyle = 'rgb(128,128,128)';
  hctx.fillRect(0, 0, S, S);
  hctx.lineJoin = 'round';
  hctx.lineCap = 'round';

  // canvas order matches CANOPY_CELLS (sprig | spray / pale | dry)
  for (let i = 0; i < CELLS.length; i++) {
    const ox = (i % 2) * CELL;
    const oy = Math.floor(i / 2) * CELL;
    const cell = CELLS[i];
    const cluster = cell.cluster(matte ? makeWoodlandCluster : makeCluster);
    withCell(ctx, ox, oy, (c) => {
      paintCluster(c, cluster);
      paintClusterGrade(c, cell.grade, matte);
    });
    withCell(hctx, ox, oy, (c) => paintClusterHeight(c, cluster));
  }

  // clean alpha: bleed RGB outward into the transparent ring (alpha stays 0)
  bleedAlphaRgb(albedo, 12);

  return {
    map: reg(textureFromCanvas(albedo, { aniso })),
    normalMap: reg(normalFromHeightCanvas(height, matte ? 1.25 : NORMAL_STRENGTH, aniso)),
  };
}

export function makeCanopy(aniso, reg) {
  return makeCanopyAtlas(aniso, reg, false);
}

/** Matte, narrow-bladed foliage for the open-crowned jungle trees. */
export function makeJungleCanopy(aniso, reg) {
  return makeCanopyAtlas(aniso, reg, true);
}

export default makeCanopy;
