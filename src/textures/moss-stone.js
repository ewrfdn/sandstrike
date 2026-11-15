/**
 * Moss / lichen weathering over the shared bare-rock bake. The masonry joints
 * come from the models; this module only paints the damp biology on top.
 *
 * Layers, all in register (same field drives albedo, relief and roughness):
 *   - damp runoff streaks running down the rock (dark, slightly glossier)
 *   - crustose lichen: pale grey-green / ochre rosettes with a darker rim,
 *     scattered on bare rock and crowding along the moss frontier — the step
 *     between clean rock and moss that makes the transition read natural
 *   - moss colonies: ragged cushions with a shadowed base, lit crown, velvety
 *     fibre fuzz, dark interstitial gaps and soil specks
 *   - a feather pass of loose fibres / pioneer clumps just outside the colony
 *     edge so the moss does not end on a cut-out silhouette
 *
 * Palette per ISLAND_ASSETS.md §1.2: rainforest moss is damp grey-green with
 * yellow-green lit crowns, never lime.
 */
import { clamp, makeRNG, smoothstep } from '../utils.js';
import { TAU, ctxOf, el, fillCanvas, hash2, tileFbm, wrapDraw } from './core.js';
import { bakeBedrock, rockTextureSet } from './bedrock.js';

/** Drawing resolution of the detail layout (scaled to the base bake size). */
const S = 1024;

const MOSS_SHADOW = [26, 36, 20];
const MOSS_TONES = [
  { dark: [36, 50, 26], mid: [62, 88, 46], light: [96, 116, 54], pale: [126, 138, 74] },
  { dark: [42, 54, 26], mid: [74, 92, 42], light: [110, 122, 54], pale: [140, 146, 78] },
  { dark: [30, 44, 28], mid: [54, 76, 44], light: [84, 106, 56], pale: [116, 128, 74] },
  { dark: [40, 46, 24], mid: [84, 92, 44], light: [118, 124, 58], pale: [146, 146, 84] },
];
const LICHEN_TONES = [
  { pale: [146, 150, 132], rim: [92, 96, 82] },
  { pale: [154, 142, 110], rim: [100, 88, 66] },
  { pale: [132, 146, 130], rim: [78, 92, 78] },
];

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;

/** Moss coverage field (tileable): many small broken colonies rather than a few
 *  big islands (big islands read as tile-sized blobs on a 2 m UV). */
function mossValue(u, v) {
  const patch = tileFbm(u * 2, v * 2, 2, 933);
  const breakup = tileFbm(u * 4, v * 4, 3, 2911);
  const fine = tileFbm(u * 7 + 0.21, v * 7 - 0.37, 2, 1901);
  return patch * 0.40 + breakup * 0.52 + fine * 0.30;
}

/** Lichen prefers the drier, more exposed rock: inverse of the moss field. */
function lichenValue(u, v) {
  const n = tileFbm(u * 2 + 0.3, v * 2 - 0.6, 3, 1601);
  return n * 0.7 + tileFbm(u * 5, v * 5, 2, 2203) * 0.42;
}

/** Cached moss coverage field: the mask, the moss ground and the detail
 *  placement all read the same numbers, so evaluate the noise only once. */
let _mossCache = null;
function mossFieldGrid(size) {
  if (_mossCache && _mossCache.size === size) return _mossCache.arr;
  const arr = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) arr[row + x] = mossValue(x / size, v);
  }
  _mossCache = { size, arr };
  return arr;
}

/** Moss coverage mask (white RGB + moss amount in alpha), tileable, soft edge. */
function buildMossMask(size) {
  const c = el(size, size);
  const ctx = ctxOf(c);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const grid = mossFieldGrid(size);
  let i = 0;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // fine break-up: the colony is not a solid plate — rock shows through in
      // pinholes and thin patches, which is what makes moss look like growth
      const holes = tileFbm(u * 8, v * 8, 3, 7717);
      const thin = 0.42 + 0.58 * smoothstep(0.34, 0.62, holes);
      const m = smoothstep(0.60, 0.70, grid[row + x]) * thin * 255;
      d[i++] = 255;
      d[i++] = 255;
      d[i++] = 255;
      d[i++] = m;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** All the detail instances, generated once per size so every layer agrees. */
function buildDetail(size) {
  const rng = makeRNG(3131);
  const scale = size / S;
  const px = () => rng() * S;

  const clumps = [];
  const hairs = [];
  const specks = [];
  const lichen = [];
  const pioneer = [];
  const streaks = [];

  // --- moss cushions, only inside the colony field -------------------------
  let guard = 0;
  while (clumps.length < 3000 && guard++ < 52000) {
    const x = px();
    const y = px();
    if (mossValue(x / S, y / S) < 0.615) continue;
    clumps.push({
      x, y,
      rx: 1.4 + rng() * 10,
      ry: 1.2 + rng() * 8,
      rot: rng() * TAU,
      tone: MOSS_TONES[Math.floor(rng() * MOSS_TONES.length)],
      shade: rng(),
    });
  }
  guard = 0;
  while (hairs.length < 5600 && guard++ < 78000) {
    const x = px();
    const y = px();
    if (mossValue(x / S, y / S) < 0.63) continue;
    hairs.push({ x, y, len: 3 + rng() * 15, ang: rng() * TAU, tone: rng(), alpha: 0.10 + rng() * 0.30 });
  }
  guard = 0;
  while (specks.length < 3800 && guard++ < 60000) {
    const x = px();
    const y = px();
    if (mossValue(x / S, y / S) < 0.62) continue;
    specks.push({ x, y, r: 0.5 + rng() * 2.8, tone: rng(), bright: rng() > 0.5 });
  }
  // --- pioneer fuzz right at the frontier (feathers the colony edge) -------
  guard = 0;
  while (pioneer.length < 2200 && guard++ < 90000) {
    const x = px();
    const y = px();
    const val = mossValue(x / S, y / S);
    if (val < 0.462 || val > 0.545) continue;
    pioneer.push({
      x, y,
      len: 5 + rng() * 22,
      ang: rng() * TAU,
      tone: rng(),
      alpha: 0.16 + rng() * 0.42,
      blobby: rng() > 0.62,
      r: 1 + rng() * 3.4,
    });
  }
  // --- lichen rosettes on bare / frontier rock ----------------------------
  guard = 0;
  while (lichen.length < 1400 && guard++ < 60000) {
    const x = px();
    const y = px();
    const moss = mossValue(x / S, y / S);
    // crowded near the moss edge, absent under thick moss
    const want = moss < 0.545 ? 1 : 0;
    if (!want) continue;
    if (lichenValue(x / S, y / S) < 0.50 || rng() > 0.55 + (0.54 - moss) * 2.2) continue;
    lichen.push({
      x, y,
      r: 1.5 + rng() * 7.5,
      rot: rng() * TAU,
      squash: 0.5 + rng() * 0.7,
      tone: LICHEN_TONES[Math.floor(rng() * LICHEN_TONES.length)],
      alpha: 0.16 + rng() * 0.3,
      lobes: 3 + Math.floor(rng() * 5),
      seed: Math.floor(rng() * 1e9),
    });
  }
  // --- damp runoff streaks ------------------------------------------------
  for (let i = 0; i < 40; i++) {
    const x = px();
    const y = px();
    const len = 90 + rng() * 340;
    const w = 3 + rng() * 16;
    streaks.push({ x, y, len, w, alpha: 0.06 + rng() * 0.13, bend: (rng() - 0.5) * 40 });
  }
  return { clumps, hairs, specks, pioneer, lichen, streaks, scale };
}

/** Damp runoff: soft dark vertical streaks, slightly glossier afterwards. */
function drawStreaks(ctx, size, streaks) {
  for (const s of streaks) {
    wrapDraw(ctx, size, s.x, s.y, s.len + s.w, (c) => {
      const g = c.createLinearGradient(s.x, s.y, s.x + s.bend, s.y + s.len);
      g.addColorStop(0, `rgba(22,24,20,0)`);
      g.addColorStop(0.35, `rgba(22,24,20,${s.alpha})`);
      g.addColorStop(0.8, `rgba(22,24,20,${s.alpha * 0.7})`);
      g.addColorStop(1, `rgba(22,24,20,0)`);
      c.strokeStyle = g;
      c.lineWidth = s.w;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(s.x, s.y);
      c.quadraticCurveTo(s.x + s.bend * 0.6, s.y + s.len * 0.5, s.x + s.bend, s.y + s.len);
      c.stroke();
    });
  }
}

/** Crustose lichen rosettes: pale lobed discs with a darker rim. */
function drawLichen(ctx, size, lichen, scale, alphaScale = 1) {
  for (const l of lichen) {
    const x = l.x * scale;
    const y = l.y * scale;
    const r = l.r * scale;
    const rng = makeRNG(l.seed);
    wrapDraw(ctx, size, x, y, r * 1.6 + 4, (c) => {
      c.save();
      c.translate(x, y);
      c.rotate(l.rot);
      c.scale(1, l.squash);
      // dark contact rim
      c.strokeStyle = css(l.tone.rim, 0.22 * l.alpha * alphaScale);
      c.lineWidth = Math.max(0.6, r * 0.08);
      c.beginPath();
      c.arc(0, 0, r * 0.96, 0, TAU);
      c.stroke();
      // lobed body
      c.beginPath();
      for (let k = 0; k <= 18; k++) {
        const a = (k / 18) * TAU;
        const wob = 0.72 + 0.3 * Math.sin(a * l.lobes + l.seed % 7) + 0.1 * (rng() - 0.5);
        const px2 = Math.cos(a) * r * wob;
        const py2 = Math.sin(a) * r * wob;
        if (k === 0) c.moveTo(px2, py2); else c.lineTo(px2, py2);
      }
      c.closePath();
      c.fillStyle = css(l.tone.pale, l.alpha * 0.62 * alphaScale);
      c.fill();
      // paler centre, denser crust
      c.fillStyle = css(mix(l.tone.pale, [196, 198, 182], 0.3), l.alpha * 0.4 * alphaScale);
      c.beginPath();
      c.ellipse(-r * 0.12, -r * 0.14, r * 0.5, r * 0.42, l.rot * 0.3, 0, TAU);
      c.fill();
      c.restore();
    });
  }
}

/** Continuous moss ground: per-pixel fuzz + colony shading, so the colony
 *  interior is a velvety mass instead of a pile of separate blobs. */
function buildMossBase(size) {
  const c = el(size, size);
  const ctx = ctxOf(c);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const grid = mossFieldGrid(size);
  let i = 0;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const col = smoothstep(0.60, 0.70, grid[row + x]);
      const fuzz = tileFbm(u * 6, v * 6, 3, 4421);   // fine velvet grain
      const macro = tileFbm(u * 2, v * 2, 2, 1187);  // patch tone
      const grain = hash2(x, y, 611) - 0.5;
      // 0 = damp shadow at the colony rim, 1 = lit cushion crown
      const t = clamp(col * (0.36 + 0.52 * fuzz + 0.26 * macro) + grain * 0.2, 0, 1);
      const tone = MOSS_TONES[0];
      let r;
      let g;
      let b;
      if (t < 0.34) {
        const k = t / 0.34;
        r = tone.dark[0] + (tone.mid[0] - tone.dark[0]) * k;
        g = tone.dark[1] + (tone.mid[1] - tone.dark[1]) * k;
        b = tone.dark[2] + (tone.mid[2] - tone.dark[2]) * k;
      } else if (t < 0.74) {
        const k = (t - 0.34) / 0.4;
        r = tone.mid[0] + (tone.light[0] - tone.mid[0]) * k;
        g = tone.mid[1] + (tone.light[1] - tone.mid[1]) * k;
        b = tone.mid[2] + (tone.light[2] - tone.mid[2]) * k;
      } else {
        const k = (t - 0.74) / 0.26;
        r = tone.light[0] + (tone.pale[0] - tone.light[0]) * k;
        g = tone.light[1] + (tone.pale[1] - tone.light[1]) * k;
        b = tone.light[2] + (tone.pale[2] - tone.light[2]) * k;
      }
      d[i++] = clamp(r, 0, 255);
      d[i++] = clamp(g, 0, 255);
      d[i++] = clamp(b, 0, 255);
      d[i++] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Moss colony layer: damp bed, cushion bodies, fibres, specks, soil grit. */
function drawMossLayer(size, detail) {
  const { clumps, hairs, specks, scale } = detail;
  const layer = el(size, size);
  const ctx = ctxOf(layer);
  const rng = makeRNG(7710);
  ctx.drawImage(buildMossBase(size), 0, 0);

  // broad light / dark colony structure
  for (let i = 0; i < 64; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = size * (0.035 + rng() * 0.17);
    const dark = rng() > 0.38;
    const a = (dark ? 0.20 : 0.15) + rng() * 0.26;
    wrapDraw(ctx, size, x, y, r + 8, (c) => {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, dark ? css(MOSS_TONES[2].dark, a) : css(MOSS_TONES[1].light, a * 0.85));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    });
  }

  // cushion bodies: shadowed base + lit crown
  for (const cl of clumps) {
    const x = cl.x * scale;
    const y = cl.y * scale;
    const rx = cl.rx * scale;
    const ry = cl.ry * scale;
    const tone = cl.tone;
    const body = cl.shade < 0.32 ? mix(tone.dark, tone.mid, cl.shade * 2.8)
      : cl.shade < 0.86 ? mix(tone.mid, tone.light, (cl.shade - 0.32) * 1.8)
        : mix(tone.light, tone.pale, (cl.shade - 0.86) * 2.4);
    wrapDraw(ctx, size, x, y, Math.max(rx, ry) + 6, (c) => {
      c.fillStyle = css(mix(body, MOSS_SHADOW, 0.55), 0.30);
      c.beginPath();
      c.ellipse(x + rx * 0.2, y + ry * 0.24, rx, ry, cl.rot, 0, TAU);
      c.fill();
      c.fillStyle = css(body, 0.34);
      c.beginPath();
      c.ellipse(x, y, rx, ry, cl.rot, 0, TAU);
      c.fill();
      // sun-catching crown
      c.fillStyle = css(mix(body, tone.light, 0.35), 0.18);
      c.beginPath();
      c.ellipse(x - rx * 0.22, y - ry * 0.26, rx * 0.44, ry * 0.32, cl.rot, 0, TAU);
      c.fill();
    });
  }
  // dark interstitial gaps keep the cushions from fusing into flat paint
  const irng = makeRNG(9182);
  for (let i = 0; i < 980; i++) {
    const x = irng() * size;
    const y = irng() * size;
    const r = 1.5 + irng() * 8;
    wrapDraw(ctx, size, x, y, r + 4, (c) => {
      c.fillStyle = css(MOSS_SHADOW, 0.12 + irng() * 0.26);
      c.beginPath();
      c.ellipse(x, y, r, r * (0.5 + irng() * 0.6), irng() * TAU, 0, TAU);
      c.fill();
    });
  }
  // velvety fibres
  for (const h of hairs) {
    const x = h.x * scale;
    const y = h.y * scale;
    const len = h.len * scale;
    const col = h.tone > 0.62 ? MOSS_TONES[1].light : h.tone > 0.3 ? MOSS_TONES[0].mid : MOSS_TONES[0].dark;
    const ca = Math.cos(h.ang);
    const sa = Math.sin(h.ang);
    wrapDraw(ctx, size, x, y, len + 4, (c) => {
      c.strokeStyle = css(col, h.alpha);
      c.lineWidth = 0.8 * scale + 0.3;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + ca * len, y + sa * len);
      c.stroke();
    });
  }
  for (const sp of specks) {
    const x = sp.x * scale;
    const y = sp.y * scale;
    const r = Math.max(0.5, sp.r * scale);
    const col = sp.bright ? MOSS_TONES[1].light : MOSS_TONES[2].dark;
    wrapDraw(ctx, size, x, y, r + 3, (c) => {
      c.fillStyle = css(col, sp.bright ? 0.34 + sp.tone * 0.4 : 0.3 + sp.tone * 0.4);
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
    });
  }
  // damp grey-out: rainforest moss is not lime
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(44, 52, 40, 0.22)';
  ctx.fillRect(0, 0, size, size);
  ctx.restore();
  return layer;
}

/** Loose fibres + pioneer blobs just outside the colony, drawn unmasked. */
function drawPioneerLayer(size, detail, alphaScale = 1) {
  const { pioneer, scale } = detail;
  const layer = el(size, size);
  const ctx = ctxOf(layer);
  for (const p of pioneer) {
    const x = p.x * scale;
    const y = p.y * scale;
    const len = p.len * scale;
    const r = p.r * scale;
    const ca = Math.cos(p.ang);
    const sa = Math.sin(p.ang);
    const col = p.tone > 0.55 ? MOSS_TONES[1].light : MOSS_TONES[0].mid;
    wrapDraw(ctx, size, x, y, len + r + 4, (c) => {
      if (p.blobby) {
        c.fillStyle = css(col, p.alpha * 0.42 * alphaScale);
        c.beginPath();
        c.ellipse(x, y, r, r * 0.8, p.ang, 0, TAU);
        c.fill();
      } else {
        c.strokeStyle = css(col, p.alpha * 0.6 * alphaScale);
        c.lineWidth = 0.9 * scale + 0.25;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x + ca * len * 0.5, y + sa * len * 0.5 + 1.5, x + ca * len, y + sa * len);
        c.stroke();
      }
    });
  }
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
  const detail = buildDetail(size);
  const mask = buildMossMask(size);

  const surfaces = {};
  for (const key of ['color', 'relief', 'rough']) {
    surfaces[key] = el(size, size);
    ctxOf(surfaces[key]).drawImage(base[key], 0, 0);
  }

  // ---- albedo -------------------------------------------------------------
  const color = ctxOf(surfaces.color);
  drawStreaks(color, size, detail.streaks);
  drawLichen(color, size, detail.lichen, detail.scale);
  // fringe fibres may spill outside the colony, so draw them under the colony
  color.globalAlpha = 0.9;
  color.drawImage(drawPioneerLayer(size, detail), 0, 0);
  color.globalAlpha = 0.88;
  color.drawImage(maskLayer(drawMossLayer(size, detail), mask, size), 0, 0);
  color.globalAlpha = 1;

  // ---- relief -------------------------------------------------------------
  const relief = ctxOf(surfaces.relief);
  relief.globalCompositeOperation = 'lighter';
  const mossHeight = el(size, size);
  const mh = ctxOf(mossHeight);
  mh.drawImage(mask, 0, 0, size, size);
  // cushion bump detail inside the mask so the moss is not a flat plate
  const hd = ctxOf(el(size, size));
  hd.fillStyle = 'rgba(0,0,0,0)';
  hd.fillRect(0, 0, size, size);
  const hrng = makeRNG(5521);
  for (let i = 0; i < 900; i++) {
    const x = hrng() * size;
    const y = hrng() * size;
    if (mossValue(x / size, y / size) < 0.615) continue;
    const r = (2 + hrng() * 12) * detail.scale;
    wrapDraw(hd, size, x, y, r + 3, (c) => {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${0.16 + hrng() * 0.24})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(x - r, y - r, r * 2, r * 2);
    });
  }
  mh.globalCompositeOperation = 'lighter';
  mh.drawImage(hd.canvas, 0, 0);
  mh.globalCompositeOperation = 'source-in';
  mh.drawImage(mask, 0, 0, size, size);
  relief.globalAlpha = 0.30;
  relief.drawImage(mossHeight, 0, 0);
  relief.globalAlpha = 1;
  relief.globalCompositeOperation = 'source-over';

  // ---- roughness ----------------------------------------------------------
  const rough = ctxOf(surfaces.rough);
  // moss is velvet-matte; lichen crust is matte too; runoff streaks glossier
  const mossRough = ctxOf(el(size, size));
  fillCanvas(mossRough, size, size, 'rgb(228,228,228)');
  mossRough.globalCompositeOperation = 'destination-in';
  mossRough.drawImage(mask, 0, 0, size, size);
  rough.drawImage(mossRough.canvas, 0, 0);
  // lichen slightly less matte than bare rock, runoff wetter
  const lichenRough = ctxOf(el(size, size));
  drawLichen(lichenRough, size, detail.lichen, detail.scale, 0.5);
  rough.globalAlpha = 0.35;
  rough.drawImage(lichenRough.canvas, 0, 0);
  rough.globalAlpha = 1;
  const streakRough = ctxOf(el(size, size));
  drawStreaks(streakRough, size, detail.streaks);
  rough.globalAlpha = 0.4;
  rough.drawImage(streakRough.canvas, 0, 0);
  rough.globalAlpha = 1;

  // ---- safety clip: same rule as the bedrock source (bloom turns near-white
  // specks on 1-2 m stone into glowing balls; moss must stay matte) ----------
  {
    const aimg = color.getImageData(0, 0, size, size);
    const ad = aimg.data;
    const MX = Math.round(0.84 * 255);
    for (let i = 0; i < ad.length; i += 4) {
      const m = Math.max(ad[i], ad[i + 1], ad[i + 2]);
      if (m > MX) {
        const k = MX / m;
        ad[i] = Math.round(ad[i] * k);
        ad[i + 1] = Math.round(ad[i + 1] * k);
        ad[i + 2] = Math.round(ad[i + 2] * k);
      }
    }
    color.putImageData(aimg, 0, 0);
    const rimg = rough.getImageData(0, 0, size, size);
    const rd = rimg.data;
    const MN = Math.round(0.42 * 255);
    for (let i = 0; i < rd.length; i += 4) {
      if (rd[i] < MN) rd[i] = MN;
      if (rd[i + 1] < MN) rd[i + 1] = MN;
      if (rd[i + 2] < MN) rd[i + 2] = MN;
    }
    rough.putImageData(rimg, 0, 0);
  }

  return rockTextureSet(surfaces, aniso, reg);
}
