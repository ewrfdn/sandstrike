/**
 * SANDSTRIKE // jungle ground cover texture set  (lib.jungleGrass)
 *
 * Used by materials: jungleGrass (island undergrowth / forest floor)
 *
 * A real patch of rainforest floor, built in readable layers instead of a green
 * noise field (ISLAND_ASSETS.md 鎼?.2 palette: #3f6b32 / #5f8c3e grass,
 * #7f8f3c moss, #2f2619 / #241d14 wet humus):
 *
 *   1. wet humus + soil clods 閳?the dark base that reads as earth
 *   2. moss carpet in damp pockets: broad yellow-green cushions with a fuzzy
 *      fringe and a bright lit crown (the lightest layer, so the floor reads
 *      green-yellow-brown from far away)
 *   3. fallen leaves (brown / ochre / yellow-green), some half buried
 *   4. small broadleaf weeds and pinnate fern fronds 閳?real silhouettes
 *   5. twigs, soil seams and a few pebbles breaking the cover
 *   6. grass tufts on top: clustered blades with gaps between tufts, dark base
 *      -> bright tip, so the mat has structure and holes
 *   7. morning dew beads (sparse: they are gloss, not noise)
 *
 * 1024 px = 4 m of ground (ISLAND_ASSETS.md 鎼?.1) => ~3.9 mm/px.
 *
 * Texture set contract:
 *   map            albedo        sRGB
 *   normalMap      tangent space  linear (Sobel from a 1024 px height canvas)
 *   roughnessMap   linear
 */
import { clamp, makeRNG, smoothstep } from '../utils.js';
import {
  TAU, ctxOf, el, grayCanvas, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm, wrapDraw,
} from './core.js';

const S = 1024;
const BASE = 512;
const HS = 1024;
const ROUGH = 512;
const STRENGTH = 3.2;

const TUFTS = 168;
const BLADES_PER_TUFT = 26;
const MOSS_BLOBS = 900;
const MOSS_FUZZ = 5800;
const WEEDS = 30;
const FERNS = 12;
const LEAVES = 232;
const TWIGS = 30;
const PEBBLES = 30;
const DEW = 260;

const SOIL_DARK = [74, 62, 46];
const SOIL_MID = [138, 116, 84];
const SOIL_WARM = [168, 144, 106];

const MOSS_DARK = [98, 116, 72];
const MOSS_MID = [186, 204, 120];
const MOSS_LIGHT = [210, 222, 148];
const MOSS_PALE = [228, 234, 178];

const GRASS_DARK = [104, 124, 82];
const GRASS_MID = [172, 194, 122];
const GRASS_LIGHT = [208, 226, 150];

const LEAF_PALETTE = [
  [124, 98, 58], [146, 118, 66], [98, 84, 50], [124, 132, 72],
  [156, 130, 76], [108, 120, 62], [138, 90, 60],
];

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;

/** Deterministic layout shared by albedo, relief and roughness passes. */
function buildLayout(rng) {
  const px = () => rng() * S;

  // --- moss carpet patches: where the floor is damp -------------------------
  const mossFields = [];
  for (let i = 0; i < 11; i++) {
    mossFields.push({ x: px(), y: px(), r: 44 + rng() * 86, tone: rng() });
  }
  const mossBlobs = [];
  for (let i = 0; i < MOSS_BLOBS; i++) {
    const c = mossFields[Math.floor(rng() * mossFields.length)];
    const a = rng() * TAU;
    const rad = Math.sqrt(rng()) * c.r;
    const x = (c.x + Math.cos(a) * rad + S) % S;
    const y = (c.y + Math.sin(a) * rad + S) % S;
    // ragged edge: well inside the patch = full cushion, outside = thin fringe
    const edge = 1 - smoothstep(0.6, 1, rad / c.r);
    mossBlobs.push({
      x, y,
      rx: (1.6 + rng() * 7.5) * (0.6 + edge * 0.7),
      ry: (1.4 + rng() * 6.4) * (0.6 + edge * 0.7),
      rot: rng() * TAU,
      tone: rng() * 0.7 + edge * 0.3,
      alpha: 0.32 + edge * 0.45,
    });
  }
  const mossFuzz = [];
  for (let i = 0; i < MOSS_FUZZ; i++) {
    const c = mossFields[Math.floor(rng() * mossFields.length)];
    const a = rng() * TAU;
    const rad = Math.sqrt(rng()) * c.r * 1.06;
    const x = (c.x + Math.cos(a) * rad + S) % S;
    const y = (c.y + Math.sin(a) * rad + S) % S;
    mossFuzz.push({
      x, y,
      r: 0.5 + rng() * 1.5,
      bright: rng() > 0.42,
      alpha: (0.2 + rng() * 0.5) * (1 - smoothstep(0.75, 1.06, rad / c.r)),
    });
  }

  // --- grass tufts ----------------------------------------------------------
  const tufts = [];
  for (let i = 0; i < TUFTS; i++) {
    const x = px();
    const y = px();
    // spread varies a lot in the wild: a few big tussocks, many small ones
    const spread = 6 + Math.pow(rng(), 1.5) * 26;
    const cluster = tileFbm(x / S, y / S, 2, 55);
    const blades = [];
    const n = 14 + Math.round(spread * 0.85 + rng() * 10);
    for (let j = 0; j < n; j++) {
      const a = rng() * TAU;
      const rad = Math.sqrt(rng()) * spread;
      const bx = x + Math.cos(a) * rad;
      const by = y + Math.sin(a) * rad;
      const tall = 11 + rng() * 26 + (1 - rad / spread) * 8;
      blades.push({
        x: (bx + S) % S,
        y: (by + S) % S,
        len: tall,
        lean: (rng() - 0.5) * 0.9,
        curve: (rng() - 0.35) * 0.9,
        // blades spring from the tuft base and arc outwards, then the patch is
        // combed by one wind direction — radial-only reads as a starburst
        ang: Math.atan2(by - y, bx - x) + 0.55 + (rng() - 0.5) * 1.35,
        w: 0.8 + rng() * 1.2,
        yellow: clamp(cluster * 0.5 + rng() * 0.4, 0, 1),
        dry: rng() > 0.86,
        dew: rng() > 0.72,
      });
    }
    tufts.push({ x, y, spread, blades, wet: rng() > 0.5 });
  }

  // --- broadleaf weeds ------------------------------------------------------
  const weeds = [];
  for (let i = 0; i < WEEDS; i++) {
    const leaves = [];
    const count = 3 + Math.floor(rng() * 4);
    for (let j = 0; j < count; j++) {
      leaves.push({
        a: (j / count) * TAU + rng() * 1.1,
        len: 9 + rng() * 15,
        wid: 3 + rng() * 4.5,
        tone: rng(),
      });
    }
    weeds.push({ x: px(), y: px(), leaves, tone: rng() });
  }

  // --- pinnate fern fronds --------------------------------------------------
  const ferns = [];
  for (let i = 0; i < FERNS; i++) {
    const leaflets = [];
    const pairs = 5 + Math.floor(rng() * 4);
    for (let j = 0; j < pairs; j++) leaflets.push({ s: 0.18 + (j / pairs) * 0.74, size: 1 - (j / pairs) * 0.45 });
    ferns.push({ x: px(), y: px(), len: 26 + rng() * 34, rot: rng() * TAU, leaflets, tone: rng() });
  }

  // --- fallen leaves --------------------------------------------------------
  const leaves = [];
  for (let i = 0; i < LEAVES; i++) {
    leaves.push({
      x: px(),
      y: px(),
      len: 12 + rng() * 28,
      wid: 0.3 + rng() * 0.3,
      rot: rng() * TAU,
      pal: Math.floor(rng() * LEAF_PALETTE.length),
      tone: rng(),
      green: rng() > 0.62,
    });
  }
  return { mossFields, mossBlobs, mossFuzz, tufts, weeds, ferns, leaves };
}

/** Tapered blade path (base -> tip) with lean + curve, then a random in-plane
 *  rotation: flat grass lies every which way, and blades that all point the same
 *  way read as a brushed carpet (and make the 4 m tile obvious). */
function bladePoints(b, segments = 6) {
  const pts = [];
  const ca = Math.cos(b.ang || 0);
  const sa = Math.sin(b.ang || 0);
  for (let i = 0; i <= segments; i++) {
    const s = i / segments;
    const lx = b.lean * b.len * s + b.curve * b.len * 0.5 * Math.sin(Math.PI * s);
    const ly = -b.len * s;
    const hw = Math.max(0.16, b.w * (1 - Math.pow(s, 1.8) * 0.94));
    pts.push([b.x + lx * ca - ly * sa, b.y + lx * sa + ly * ca, hw]);
  }
  return pts;
}

function bladePath(ctx, pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0] - pts[0][2], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] - pts[i][2], pts[i][1]);
  for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0] + pts[i][2], pts[i][1]);
  ctx.closePath();
}

/** Pointed leaf polygon from (x,y) towards angle. */
function leafPath(ctx, x, y, angle, len, wid) {
  const tx = x + Math.cos(angle) * len;
  const ty = y + Math.sin(angle) * len;
  const nx = Math.cos(angle + Math.PI / 2) * wid;
  const ny = Math.sin(angle + Math.PI / 2) * wid;
  const mx = x + Math.cos(angle) * len * 0.45;
  const my = y + Math.sin(angle) * len * 0.45;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.quadraticCurveTo(mx + nx, my + ny, tx, ty);
  ctx.quadraticCurveTo(mx - nx, my - ny, x, y);
  ctx.closePath();
}

export function makeJungleGrass(aniso, reg) {
  const rng = makeRNG(60617);
  const layout = buildLayout(rng);
  const { mossFields, mossBlobs, mossFuzz, tufts, weeds, ferns, leaves } = layout;

  // ---- albedo -------------------------------------------------------------
  const albedo = el(S, S);
  const ctx = ctxOf(albedo);
  ctx.imageSmoothingEnabled = true;

  // 1) ground base: mostly vegetated (moss/grass mat) with bare soil pockets, so
  //    the floor reads green-yellow-brown instead of a dark brown dirt slab
  {
    const img = ctx.createImageData(BASE, BASE);
    const d = img.data;
    let i = 0;
    for (let y = 0; y < BASE; y++) {
      const v = y / BASE;
      for (let x = 0; x < BASE; x++) {
        const u = x / BASE;
        const cover = tileFbm(u, v, 3, 7);
        const meso = tileFbm(u * 6, v * 6, 3, 3011);   // 10-80 cm value drift
        const mossM = tileFbm(u * 2, v * 2, 3, 23);
        const lump = tileFbm(u * 2, v * 2, 3, 41);
        const wet = tileFbm(u, v, 3, 91);
        // bare soil only in the damp low pockets / trampled seams
        const soil = clamp((0.40 - cover) * 2.8 + (0.5 - lump) * 0.55, 0, 1);
        // ground mat: deep grass green, going slightly yellow in the dry spots
        const grassT = clamp(0.2 + mossM * 0.9, 0, 1);
        let r = GRASS_DARK[0] + (GRASS_MID[0] - GRASS_DARK[0]) * grassT;
        let g = GRASS_DARK[1] + (GRASS_MID[1] - GRASS_DARK[1]) * grassT;
        let b = GRASS_DARK[2] + (GRASS_MID[2] - GRASS_DARK[2]) * grassT;
        // yellow-green moss film in the wettest pockets
        const film = clamp((mossM - 0.50) * 2.2, 0, 1) * 0.72;
        r += (MOSS_MID[0] - r) * film;
        g += (MOSS_MID[1] - g) * film;
        b += (MOSS_MID[2] - b) * film;
        // soil
        const st = clamp(0.3 + (1 - mossM) * 0.5 + (lump - 0.5) * 0.4, 0, 1);
        const sr = SOIL_DARK[0] + (SOIL_WARM[0] - SOIL_DARK[0]) * st;
        const sg = SOIL_DARK[1] + (SOIL_WARM[1] - SOIL_DARK[1]) * st;
        const sb = SOIL_DARK[2] + (SOIL_WARM[2] - SOIL_DARK[2]) * st;
        const soilAmt = soil * 0.72;
        r += (sr - r) * soilAmt;
        g += (sg - g) * soilAmt;
        b += (sb - b) * soilAmt;
        // damp darkening (welldrained patches stay lighter and yellower)
        const damp = clamp((0.54 - wet) * 1.5, 0, 1);
        r *= 1 - damp * 0.24;
        g *= 1 - damp * 0.20;
        b *= 1 - damp * 0.20;
        // 10-80 cm light/dark drift: value contrast survives the world-space
        // green macro tint, so it carries the close-range read of the floor
        const mv = (meso - 0.5) * 34;
        r += mv;
        g += mv * 1.02;
        b += mv * 0.82;
        const grain = hash2(x, y, 4711) - 0.5;
        d[i++] = clamp(r + grain * 11, 0, 255);
        d[i++] = clamp(g + grain * 11, 0, 255);
        d[i++] = clamp(b + grain * 8, 0, 255);
        d[i++] = 255;
      }
    }
    const base = el(BASE, BASE);
    ctxOf(base).putImageData(img, 0, 0);
    ctx.drawImage(base, 0, 0, S, S);
  }

  // 1b) soil clods: small lumps of turned earth with a lit top
  {
    const crng = makeRNG(3319);
    for (let i = 0; i < 150; i++) {
      const x = crng() * S;
      const y = crng() * S;
      const r = 3 + crng() * 11;
      const tone = crng();
      const col = mix(SOIL_DARK, SOIL_MID, 0.3 + tone * 0.5);
      wrapDraw(ctx, S, x, y, r + 4, (c) => {
        // irregular clod: two overlapping lumps, no perfect ellipse
        c.fillStyle = css(mix(col, [16, 12, 7], 0.4), 0.26);
        c.beginPath();
        c.ellipse(x + r * 0.24, y + r * 0.3, r * 0.92, r * 0.72, tone * TAU, 0, TAU);
        c.fill();
        c.fillStyle = css(col, 0.36);
        c.beginPath();
        c.ellipse(x + r * 0.14, y + r * 0.1, r * 0.78, r * 0.62, tone * TAU, 0, TAU);
        c.fill();
        c.beginPath();
        c.ellipse(x - r * 0.34, y - r * 0.24, r * 0.5, r * 0.42, tone * TAU + 0.7, 0, TAU);
        c.fill();
        c.fillStyle = css(mix(col, SOIL_WARM, 0.6), 0.2);
        c.beginPath();
        c.ellipse(x - r * 0.3, y - r * 0.34, r * 0.4, r * 0.24, tone * TAU, 0, TAU);
        c.fill();
      });
    }
  }

  // 1c) value patches: soft light/dark drift at 20-60 cm. This is what stops the
  //     4 m tile reading as a flat green carpet (and it survives the world-space
  //     macro tinting, which only works at 5-20 m).
  {
    const vrng = makeRNG(9933);
    ctx.save();
    ctx.globalCompositeOperation = 'overlay';
    for (let i = 0; i < 54; i++) {
      const x = vrng() * S;
      const y = vrng() * S;
      const r = 24 + vrng() * 92;
      const light = vrng() > 0.45;
      const a = 0.07 + vrng() * 0.12;
      wrapDraw(ctx, S, x, y, r + 6, (c) => {
        const g = c.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, light ? `rgba(178,200,132,${a})` : `rgba(28,40,22,${a})`);
        g.addColorStop(0.65, light ? `rgba(160,186,120,${a * 0.5})` : `rgba(30,44,24,${a * 0.5})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.fillRect(x - r, y - r, r * 2, r * 2);
      });
    }
    ctx.restore();
  }

  for (const f of mossFields) {
    wrapDraw(ctx, S, f.x, f.y, f.r + 6, (c) => {
      const g = c.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r);
      g.addColorStop(0, css(MOSS_DARK, 0.23));
      g.addColorStop(0.62, css(MOSS_DARK, 0.12));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(f.x - f.r, f.y - f.r, f.r * 2, f.r * 2);
    });
  }
  for (const m of mossBlobs) {
    const col = m.tone < 0.4 ? mix(MOSS_DARK, MOSS_MID, m.tone * 2.2)
      : m.tone < 0.82 ? mix(MOSS_MID, MOSS_LIGHT, (m.tone - 0.4) * 1.8)
        : mix(MOSS_LIGHT, MOSS_PALE, (m.tone - 0.82) * 2.6);
    // fuzzy cushion: a cluster of tiny dots, never a clean ellipse (an ellipse
    // reads as a coin / bubble lying on the grass)
    const crng = makeRNG(((m.x * 97 + m.y * 13) | 0) + 7);
    const dots = 7 + Math.floor(crng() * 6);
    wrapDraw(ctx, S, m.x, m.y, Math.max(m.rx, m.ry) * 2.2 + 4, (c) => {
      c.fillStyle = css(col, m.alpha * 0.34);
      for (let k = 0; k < dots; k++) {
        const a = crng() * TAU;
        const rad = Math.sqrt(crng()) * Math.max(m.rx, m.ry);
        const dr = 1.1 + crng() * 2.4;
        c.beginPath();
        c.arc(m.x + Math.cos(a) * rad * 1.15, m.y + Math.sin(a) * rad * 0.9, dr, 0, TAU);
        c.fill();
      }
      c.fillStyle = css(mix(col, MOSS_PALE, 0.4), m.alpha * 0.16);
      for (let k = 0; k < 3; k++) {
        const a = crng() * TAU;
        const rad = Math.sqrt(crng()) * Math.max(m.rx, m.ry) * 0.7;
        c.beginPath();
        c.arc(m.x + Math.cos(a) * rad, m.y + Math.sin(a) * rad, 1.0 + crng() * 1.6, 0, TAU);
        c.fill();
      }
    });
  }
  for (const f of mossFuzz) {
    const col = f.bright ? MOSS_LIGHT : MOSS_DARK;
    wrapDraw(ctx, S, f.x, f.y, f.r + 2, (c) => {
      c.fillStyle = css(col, f.alpha);
      c.beginPath();
      c.arc(f.x, f.y, f.r, 0, TAU);
      c.fill();
    });
  }

  // 3) fallen leaves (brown / ochre / yellow-green)
  for (const l of leaves) {
    const col = l.green ? mix(GRASS_MID, GRASS_LIGHT, l.tone) : LEAF_PALETTE[l.pal];
    const cos = Math.cos(l.rot);
    const sin = Math.sin(l.rot);
    const half = l.len * 0.5;
    const bx = l.x - cos * half;
    const by = l.y - sin * half;
    wrapDraw(ctx, S, l.x, l.y, l.len + 5, (c) => {
      c.save();
      c.translate(1.3, 1.8);
      leafPath(c, bx, by, l.rot, l.len, l.len * l.wid);
      c.fillStyle = 'rgba(10,8,4,0.34)';
      c.fill();
      c.restore();
      leafPath(c, bx, by, l.rot, l.len, l.len * l.wid);
      const g = c.createLinearGradient(bx, by, bx + cos * l.len, by + sin * l.len);
      g.addColorStop(0, css(mix(col, [24, 18, 10], 0.45)));
      g.addColorStop(0.7, css(col, 0.95));
      g.addColorStop(1, css(mix(col, [190, 170, 120], 0.28)));
      c.fillStyle = g;
      c.fill();
      c.strokeStyle = 'rgba(22,16,8,0.4)';
      c.lineWidth = 0.8;
      c.stroke();
      c.strokeStyle = css(mix(col, [210, 196, 150], 0.4), 0.35);
      c.lineWidth = 0.7;
      c.beginPath();
      c.moveTo(bx, by);
      c.lineTo(bx + cos * l.len, by + sin * l.len);
      c.stroke();
    });
  }

  // 3b) palm leaflets: long thin ochre slivers (tropical litter accent, keeps
  //     the floor from reading as one green mass)
  {
    const prng = makeRNG(4477);
    for (let i = 0; i < 24; i++) {
      const x = prng() * S;
      const y = prng() * S;
      const len = 26 + prng() * 42;
      const rot = prng() * TAU;
      const w2 = 2.0 + prng() * 2.4;
      const tone = prng();
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const ex = x + cos * len;
      const ey = y + sin * len;
      const bend = (prng() - 0.5) * len * 0.35;
      wrapDraw(ctx, S, x, y, len + 8, (c) => {
        c.lineCap = 'round';
        c.strokeStyle = 'rgba(10,10,4,0.30)';
        c.lineWidth = w2 + 1.6;
        c.beginPath();
        c.moveTo(x + 1.4, y + 1.8);
        c.quadraticCurveTo((x + ex) / 2 + bend + 1.4, (y + ey) / 2 + 1.8, ex + 1.4, ey + 1.8);
        c.stroke();
        c.strokeStyle = `rgb(${Math.round(170 + tone * 40)},${Math.round(150 + tone * 34)},${Math.round(92 + tone * 28)})`;
        c.lineWidth = w2;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo((x + ex) / 2 + bend, (y + ey) / 2, ex, ey);
        c.stroke();
        c.strokeStyle = 'rgba(228,210,156,0.45)';
        c.lineWidth = Math.max(0.5, w2 * 0.22);
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo((x + ex) / 2 + bend, (y + ey) / 2, ex, ey);
        c.stroke();
      });
    }
  }

  // 4) broadleaf weeds + pinnate ferns
  for (const w of weeds) {
    wrapDraw(ctx, S, w.x, w.y, 40, (c) => {
      c.save();
      c.strokeStyle = 'rgba(52,78,34,0.85)';
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(w.x, w.y);
      c.lineTo(w.x + 1.4, w.y - 7);
      c.stroke();
      for (const l of w.leaves) {
        leafPath(c, w.x, w.y - 6, l.a, l.len, l.wid);
        const g = c.createLinearGradient(w.x, w.y, w.x + Math.cos(l.a) * l.len, w.y + Math.sin(l.a) * l.len);
        g.addColorStop(0, css(mix(GRASS_DARK, [20, 34, 16], 0.3)));
        g.addColorStop(0.6, css(mix(GRASS_MID, GRASS_LIGHT, l.tone * 0.5)));
        g.addColorStop(1, css(mix(GRASS_LIGHT, [176, 200, 120], 0.3)));
        c.fillStyle = g;
        c.fill();
        c.strokeStyle = 'rgba(24,40,18,0.55)';
        c.lineWidth = 0.7;
        c.stroke();
        c.strokeStyle = 'rgba(172,206,124,0.4)';
        c.lineWidth = 0.6;
        c.beginPath();
        c.moveTo(w.x, w.y - 6);
        c.quadraticCurveTo(
          w.x + Math.cos(l.a) * l.len * 0.45, w.y - 6 + Math.sin(l.a) * l.len * 0.45,
          w.x + Math.cos(l.a) * l.len * 0.9, w.y - 6 + Math.sin(l.a) * l.len * 0.9,
        );
        c.stroke();
      }
      c.restore();
    });
  }
  for (const f of ferns) {
    const cos = Math.cos(f.rot);
    const sin = Math.sin(f.rot);
    wrapDraw(ctx, S, f.x, f.y, f.len + 12, (c) => {
      c.save();
      // rachis
      c.strokeStyle = 'rgba(74,96,44,0.9)';
      c.lineWidth = 1.2;
      c.beginPath();
      c.moveTo(f.x, f.y);
      c.lineTo(f.x + cos * f.len, f.y + sin * f.len);
      c.stroke();
      for (const lp of f.leaflets) {
        const bx = f.x + cos * f.len * lp.s;
        const by = f.y + sin * f.len * lp.s;
        const size = (8 + 12 * lp.size) * (f.len / 80);
        for (const side of [-1, 1]) {
          const a = f.rot + side * 1.05;
          leafPath(c, bx, by, a, size, size * 0.36);
          c.fillStyle = side > 0
            ? css(mix(GRASS_MID, GRASS_LIGHT, lp.size + f.tone * 0.3), 0.95)
            : css(mix(GRASS_DARK, GRASS_MID, 0.6 + f.tone * 0.3), 0.95);
          c.fill();
          c.strokeStyle = 'rgba(26,42,20,0.4)';
          c.lineWidth = 0.6;
          c.stroke();
        }
      }
      c.restore();
    });
  }

  // 5) twigs / dead fragments / pebbles on the soil
  {
    const trng = makeRNG(8821);
    for (let i = 0; i < TWIGS; i++) {
      const x = trng() * S;
      const y = trng() * S;
      const len = 20 + trng() * 54;
      const a = trng() * TAU;
      const ex = x + Math.cos(a) * len;
      const ey = y + Math.sin(a) * len;
      const w2 = 0.9 + trng() * 1.5;
      const v = 62 + trng() * 34;
      wrapDraw(ctx, S, x, y, len + 5, (c) => {
        c.strokeStyle = 'rgba(10,8,4,0.3)';
        c.lineWidth = w2 + 1.2;
        c.beginPath();
        c.moveTo(x + 1.4, y + 1.8);
        c.quadraticCurveTo((x + ex) / 2 + 1.4, (y + ey) / 2 + 5, ex + 1.4, ey + 1.8);
        c.stroke();
        c.strokeStyle = `rgb(${v + 14},${v - 4},${v - 24})`;
        c.lineWidth = w2;
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo((x + ex) / 2, (y + ey) / 2 + 5, ex, ey);
        c.stroke();
        c.strokeStyle = `rgba(${v + 70},${v + 54},${v + 28},0.5)`;
        c.lineWidth = Math.max(0.5, w2 * 0.4);
        c.beginPath();
        c.moveTo(x, y - w2 * 0.35);
        c.quadraticCurveTo((x + ex) / 2, (y + ey) / 2 + 5 - w2 * 0.35, ex, ey - w2 * 0.35);
        c.stroke();
      });
    }
    for (let i = 0; i < PEBBLES; i++) {
      const x = trng() * S;
      const y = trng() * S;
      const r = 1.6 + trng() * 4.4;
      const tone = trng();
      const v = 78 + tone * 60;
      wrapDraw(ctx, S, x, y, r + 3, (c) => {
        c.fillStyle = 'rgba(10,8,4,0.32)';
        c.beginPath();
        c.ellipse(x + 0.7, y + 1.1, r, r * 0.7, 0, 0, TAU);
        c.fill();
        c.fillStyle = `rgb(${v + 14},${v + 8},${v - 6})`;
        c.beginPath();
        c.ellipse(x, y, r, r * 0.72, tone * TAU, 0, TAU);
        c.fill();
        c.fillStyle = 'rgba(232,226,206,0.32)';
        c.beginPath();
        c.ellipse(x - r * 0.26, y - r * 0.3, r * 0.44, r * 0.3, 0, 0, TAU);
        c.fill();
      });
    }
  }

  // 5b) dark seams where wet soil shows through the cover
  {
    const srng = makeRNG(5511);
    for (let i = 0; i < 30; i++) {
      const x = srng() * S;
      const y = srng() * S;
      const len = 50 + srng() * 180;
      const a = srng() * TAU;
      const ex = x + Math.cos(a) * len;
      const ey = y + Math.sin(a) * len;
      const lw = 2.5 + srng() * 9;
      const alpha = 0.14 + srng() * 0.16;
      const bend = (srng() - 0.5) * 60;
      wrapDraw(ctx, S, x, y, len + 8, (c) => {
        c.strokeStyle = `rgba(18,14,8,${alpha})`;
        c.lineWidth = lw;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo((x + ex) / 2 + bend, (y + ey) / 2 - bend * 0.6, ex, ey);
        c.stroke();
      });
    }
  }

  // 6) grass tufts on top
  for (const t of tufts) {
    // root disc: soil mound + dead-leaf collar so the tuft grows out of the
    // ground instead of reading as a flat card pasted on bare mud
    {
      const mrng = makeRNG(((t.x * 31 + t.y * 17) | 0) + 3);
      const mr = t.spread * 1.05;
      wrapDraw(ctx, S, t.x, t.y, mr + 8, (c) => {
        for (let k = 0; k < 7; k++) {
          const ang = (k / 7) * TAU + mrng() * 0.9;
          const off = mr * (0.1 + mrng() * 0.5);
          const rr = mr * (0.45 + mrng() * 0.5);
          const cx = t.x + Math.cos(ang) * off;
          const cy = t.y + Math.sin(ang) * off;
          const col = mix(SOIL_DARK, SOIL_WARM, 0.2 + mrng() * 0.65);
          const g = c.createRadialGradient(cx, cy - rr * 0.3, 0, cx, cy, rr);
          g.addColorStop(0, css(mix(col, GRASS_DARK, 0.18), 0.8));
          g.addColorStop(0.65, css(col, 0.5));
          g.addColorStop(1, css(col, 0));
          c.fillStyle = g;
          c.beginPath();
          c.ellipse(cx, cy, rr, rr * (0.6 + mrng() * 0.32), mrng() * TAU, 0, TAU);
          c.fill();
        }
        // dry leaf collar right at the root plate
        for (let k = 0; k < 6; k++) {
          const ang = mrng() * TAU;
          const dist = mr * (0.2 + mrng() * 0.7);
          const lx = t.x + Math.cos(ang) * dist;
          const ly = t.y + Math.sin(ang) * dist;
          const ll = 3 + mrng() * 6;
          const warm = mix([152, 120, 66], [190, 160, 96], mrng());
          c.save();
          c.translate(lx, ly);
          c.rotate(mrng() * TAU);
          c.fillStyle = css(warm, 0.72);
          c.beginPath();
          c.ellipse(0, 0, ll * 0.5, ll * 0.22, 0, 0, TAU);
          c.fill();
          c.restore();
        }
      });
    }
    // dark clump base: gives each tuft a readable foot and separates them from
    // the moss/soil between them (otherwise the mat reads as one green sheet)
    wrapDraw(ctx, S, t.x, t.y, t.spread * 1.8, (c) => {
      const g = c.createRadialGradient(t.x, t.y, 0, t.x, t.y, t.spread * 1.5);
      g.addColorStop(0, 'rgba(20,30,16,0.24)');
      g.addColorStop(0.6, 'rgba(20,30,16,0.11)');
      g.addColorStop(1, 'rgba(20,30,16,0)');
      c.fillStyle = g;
      c.fillRect(t.x - t.spread * 1.6, t.y - t.spread * 1.6, t.spread * 3.2, t.spread * 3.2);
    });
    for (const b of t.blades) {
      const pts = bladePoints(b);
      const pad = b.len * 0.8 + b.w + 5;
      const cx = b.x + (pts[pts.length - 1][0] - b.x) * 0.5;
      const cy = b.y - b.len * 0.5;
      wrapDraw(ctx, S, cx, cy, pad, (c) => {
        c.save();
        bladePath(c, pts);
        const tip = pts[pts.length - 1];
        const g = c.createLinearGradient(b.x, b.y, tip[0], tip[1]);
        if (b.dry) {
          g.addColorStop(0, css(mix(GRASS_DARK, [70, 54, 26], 0.7)));
          g.addColorStop(1, css(mix([150, 128, 72], [176, 156, 96], b.yellow), 0.95));
        } else {
          g.addColorStop(0, css(mix(GRASS_DARK, [18, 32, 14], 0.45)));
          g.addColorStop(0.5, css(mix(GRASS_MID, GRASS_LIGHT, 0.25 + b.yellow * 0.55)));
          g.addColorStop(1, css(mix(GRASS_LIGHT, [204, 228, 148], 0.4 + b.yellow * 0.35)));
        }
        c.fillStyle = g;
        c.fill();
        // crisp dark edge down one side: without it the blades smear into the mat
        c.strokeStyle = 'rgba(14,22,10,0.36)';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(pts[0][0] - pts[0][2], pts[0][1]);
        for (let k = 1; k < pts.length; k++) c.lineTo(pts[k][0] - pts[k][2], pts[k][1]);
        c.stroke();
        // base shadow so blades separate from the mat
        c.strokeStyle = 'rgba(14,12,6,0.22)';
        c.lineWidth = 0.7;
        c.beginPath();
        c.moveTo(b.x - b.w * 0.6, b.y);
        c.lineTo(b.x + b.w * 0.6, b.y);
        c.stroke();
        if (b.dew) {
          c.fillStyle = 'rgba(240,252,224,0.5)';
          c.beginPath();
          c.arc(tip[0] + 0.2, tip[1] + 1.4, 0.6 + b.w * 0.4, 0, TAU);
          c.fill();
        }
        c.restore();
      });
    }
  }

  // 7) dew beads across the cover (sparse; they are gloss, not noise)
  {
    const drng = makeRNG(6113);
    for (let i = 0; i < DEW; i++) {
      const x = drng() * S;
      const y = drng() * S;
      const r = 0.5 + drng() * 1.4;
      const a = 0.22 + drng() * 0.4;
      wrapDraw(ctx, S, x, y, 5, (c) => {
        c.fillStyle = `rgba(232,248,214,${a * 0.3})`;
        c.beginPath();
        c.arc(x + 0.4, y + 0.6, r * 1.8, 0, TAU);
        c.fill();
        c.fillStyle = `rgba(246,255,238,${a})`;
        c.beginPath();
        c.arc(x - r * 0.2, y - r * 0.3, r * 0.6, 0, TAU);
        c.fill();
      });
    }
  }

  // full-resolution grain: the 512 px base field is too soft to carry 3-4 mm
  // texture, so add a crisp two-scale grain pass at native resolution
  {
    const img = ctx.getImageData(0, 0, S, S);
    const d = img.data;
    let i = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const gg = (hash2(x, y, 9173) - 0.5) * 17 + (hash2(x >> 1, y >> 1, 5171) - 0.5) * 13;
        d[i] = clamp(d[i] + gg, 0, 255);
        d[i + 1] = clamp(d[i + 1] + gg, 0, 255);
        d[i + 2] = clamp(d[i + 2] + gg * 0.9, 0, 255);
        i += 4;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // ---- height -------------------------------------------------------------
  const hgt = el(HS, HS);
  const hctx = ctxOf(hgt);
  hctx.imageSmoothingEnabled = true;
  const baseHeight = grayCanvas(BASE, (x, y, u, v) => {
    const tone = tileFbm(u, v, 4, 7);
    const wet = tileFbm(u, v, 3, 91);
    const lump = tileFbm(u * 2, v * 2, 3, 23);
    return clamp(0.30 + tone * 0.14 + lump * 0.14 - clamp((0.52 - wet) * 0.4, 0, 0.14), 0, 1);
  });
  hctx.drawImage(baseHeight, 0, 0, HS, HS);
  const kk = HS / S;
  // soil clods
  {
    const crng = makeRNG(3319);
    for (let i = 0; i < 260; i++) {
      const x = crng() * S * kk;
      const y = crng() * S * kk;
      const r = (3 + crng() * 13) * kk;
      const tone = crng();
      wrapDraw(hctx, HS, x, y, r + 4, (c) => {
        const g = c.createRadialGradient(x - r * 0.3, y - r * 0.35, 0, x, y, r);
        g.addColorStop(0, 'rgba(232,232,232,0.7)');
        g.addColorStop(1, 'rgba(150,150,150,0)');
        c.fillStyle = g;
        c.beginPath();
        c.ellipse(x, y, r, r * 0.8, tone * TAU, 0, TAU);
        c.fill();
      });
    }
  }
  // moss cushions raised
  for (const f of mossFields) {
    wrapDraw(hctx, HS, f.x * kk, f.y * kk, f.r * kk + 6, (c) => {
      const r = f.r * kk;
      const g = c.createRadialGradient(f.x * kk, f.y * kk, 0, f.x * kk, f.y * kk, r);
      g.addColorStop(0, 'rgba(255,255,255,0.30)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(f.x * kk - r, f.y * kk - r, r * 2, r * 2);
    });
  }
  for (const m of mossBlobs) {
    wrapDraw(hctx, HS, m.x * kk, m.y * kk, (Math.max(m.rx, m.ry) + 3) * kk, (c) => {
      c.fillStyle = `rgba(255,255,255,${0.10 + m.tone * 0.22})`;
      c.beginPath();
      c.ellipse(m.x * kk, m.y * kk, m.rx * kk, m.ry * kk, m.rot, 0, TAU);
      c.fill();
    });
  }
  // fallen leaves are thin plates on the floor
  for (const l of leaves) {
    const bx = l.x - Math.cos(l.rot) * l.len * 0.5;
    const by = l.y - Math.sin(l.rot) * l.len * 0.5;
    wrapDraw(hctx, HS, l.x * kk, l.y * kk, (l.len + 5) * kk, (c) => {
      c.save();
      c.scale(kk, kk);
      leafPath(c, bx, by, l.rot, l.len, l.len * l.wid);
      c.fillStyle = 'rgba(206,206,206,0.9)';
      c.fill();
      c.restore();
    });
  }
  // grass blades: raised strips -> strong normal relief at close range
  for (const t of tufts) {
    // the same root disc, raised a little (soil mound under the tuft)
    {
      const mrng = makeRNG(((t.x * 31 + t.y * 17) | 0) + 3);
      const mr = t.spread * 1.05;
      wrapDraw(hctx, HS, t.x * kk, t.y * kk, mr * kk + 8, (c) => {
        for (let k = 0; k < 7; k++) {
          const ang = (k / 7) * TAU + mrng() * 0.9;
          const off = mr * (0.1 + mrng() * 0.5);
          const rr = mr * (0.45 + mrng() * 0.5);
          const cx = (t.x + Math.cos(ang) * off) * kk;
          const cy = (t.y + Math.sin(ang) * off) * kk;
          const r2 = rr * kk;
          const g = c.createRadialGradient(cx, cy, 0, cx, cy, r2);
          g.addColorStop(0, 'rgba(206,206,206,0.55)');
          g.addColorStop(1, 'rgba(128,128,128,0)');
          c.fillStyle = g;
          c.beginPath();
          c.ellipse(cx, cy, r2, r2 * (0.6 + mrng() * 0.32), mrng() * TAU, 0, TAU);
          c.fill();
        }
      });
    }
    for (const b of t.blades) {
      const pts = bladePoints(b);
      const pad = b.len * 0.8 + b.w + 5;
      const cx = b.x + (pts[pts.length - 1][0] - b.x) * 0.5;
      const cy = b.y - b.len * 0.5;
      wrapDraw(hctx, HS, cx * kk, cy * kk, pad * kk, (c) => {
        c.save();
        c.scale(kk, kk);
        bladePath(c, pts);
        c.fillStyle = b.dry ? 'rgba(196,196,196,0.9)' : 'rgba(238,238,238,0.95)';
        c.fill();
        c.restore();
      });
    }
  }
  // twigs / stems raised
  for (const f of ferns) {
    wrapDraw(hctx, HS, f.x * kk, f.y * kk, (f.len + 12) * kk, (c) => {
      c.strokeStyle = 'rgba(240,240,240,0.9)';
      c.lineWidth = 1.4 * kk;
      c.beginPath();
      c.moveTo(f.x * kk, f.y * kk);
      c.lineTo(f.x * kk + Math.cos(f.rot) * f.len * kk, f.y * kk + Math.sin(f.rot) * f.len * kk);
      c.stroke();
    });
  }

  // ---- roughness ----------------------------------------------------------
  const rough = el(ROUGH, ROUGH);
  const rctx = ctxOf(rough);
  const k = ROUGH / S;
  const baseRough = grayCanvas(BASE, (x, y, u, v) => {
    const wet = tileFbm(u, v, 3, 91);
    const tone = tileFbm(u, v, 4, 7);
    // damp soil is still matte; standing water film is a little glossier
    return clamp(0.95 - clamp((wet - 0.55) * 2.2, 0, 1) * 0.16 + (tone - 0.5) * 0.06, 0, 1);
  });
  rctx.drawImage(baseRough, 0, 0, ROUGH, ROUGH);
  // moss and wet foliage are glossier than the soil
  for (const f of mossFields) {
    wrapDraw(rctx, ROUGH, f.x * k, f.y * k, f.r * k + 5, (c) => {
      const r = f.r * k;
      const g = c.createRadialGradient(f.x * k, f.y * k, 0, f.x * k, f.y * k, r);
      g.addColorStop(0, 'rgba(64,64,64,0.34)');
      g.addColorStop(1, 'rgba(64,64,64,0)');
      c.fillStyle = g;
      c.fillRect(f.x * k - r, f.y * k - r, r * 2, r * 2);
    });
  }
  for (const t of tufts) {
    for (const b of t.blades) {
      const pts = bladePoints(b).map(([x, y, hw]) => [x * k, y * k, Math.max(0.25, hw * k)]);
      const pad = (b.len * 0.8 + b.w + 5) * k;
      wrapDraw(rctx, ROUGH, b.x * k, (b.y - b.len * 0.5) * k, pad, (c) => {
        c.save();
        bladePath(c, pts);
        c.fillStyle = 'rgb(120,120,120)';
        c.fill();
        c.restore();
      });
    }
  }
  for (const l of leaves) {
    const bx = l.x - Math.cos(l.rot) * l.len * 0.5;
    const by = l.y - Math.sin(l.rot) * l.len * 0.5;
    wrapDraw(rctx, ROUGH, l.x * k, l.y * k, (l.len + 5) * k, (c) => {
      c.save();
      c.scale(k, k);
      leafPath(c, bx, by, l.rot, l.len, l.len * l.wid);
      c.fillStyle = 'rgba(136,136,136,0.85)';
      c.fill();
      c.restore();
    });
  }
  // wet moss film glints a touch more where the dew sits
  {
    const drng = makeRNG(6113);
    for (let i = 0; i < 220; i++) {
      const x = drng() * S * k;
      const y = drng() * S * k;
      const r = (0.6 + drng() * 1.4) * k * 2.2;
      wrapDraw(rctx, ROUGH, x, y, r + 4, (c) => {
        c.fillStyle = 'rgba(58,58,58,0.5)';
        c.beginPath();
        c.arc(x, y, r, 0, TAU);
        c.fill();
      });
    }
  }

  return {
    map: reg(textureFromCanvas(albedo, { aniso })),
    normalMap: reg(normalFromHeightCanvas(hgt, STRENGTH, aniso)),
    roughnessMap: reg(textureFromCanvas(rough, { srgb: false, aniso })),
  };
}
