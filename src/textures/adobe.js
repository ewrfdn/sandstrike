/**
 * SANDSTRIKE // adobe texture set  (lib.adobe)
 *
 * Used by materials: adobe / adobeLight / adobeDark (fortress walls, parapets,
 * shop facades, watchtowers and warehouses).
 *
 * Hand-troweled sun-baked desert mud-lime plaster, engineered to tile cleanly
 * across 60+ m fortress walls without periodic spots or hard patch borders:
 *   - warm sunlit sandstone-ochre base + multi-octave periodic FBM tonal drift
 *   - soft hand-float horizontal plaster bands & broad curved trowel ridges
 *   - fine quartz sand aggregate + organic dry straw/chaff micro-inclusions
 *   - delicate, feathered hairline crazing cracks (no high-contrast polka dots)
 *   - albedo, height (yUp tangent-space normal) and packed ORM (cavity AO + matte
 *     roughness + zero metalness) all derived from the same shared plaster layout.
 */
import { clamp, makeRNG, smoothstep } from '../utils.js';
import {
  TAU,
  ctxOf,
  el,
  fillCanvas,
  grayCanvas,
  hash2,
  normalFromHeightCanvas,
  overlayGrain,
  overlayNoise,
  textureFromCanvas,
  tileFbm,
  wrapDraw,
} from './core.js';

// ---------------------------------------------------------------------------
// TUNING
// ---------------------------------------------------------------------------
const S = 1024;
const HEIGHT_SIZE = 1024;
const NORMAL_STRENGTH = 2.65;

// Warm desert lime-mud plaster (slightly lighter & cleaner so golden-hour light reads richly)
const PLASTER = { hue: 36, sat: 30, light: 60 };

const CRACKS = 9;          // delicate branching crazing cracks
const HAIRLINES = 26;      // subtle short drying hairlines
const TROWEL_SWEEPS = 110; // broad steel-float arcs
const STRAW_BITS = 220;    // tiny dried straw flecks embedded in adobe
const AGGREGATE = 2200;    // sand grains
const PORES = 340;         // subtle wind-eroded pinholes

// ---------------------------------------------------------------------------
// shared layout
// ---------------------------------------------------------------------------

function makeCrack(rng) {
  const rootX = rng() * S;
  const rootY = rng() * S;
  const crackRng = makeRNG(Math.floor(rng() * 1e9));
  const segments = [];
  const walk = (x, y, angle, len, width, depth) => {
    const steps = Math.max(3, Math.round(len / 28));
    const pts = [[x, y]];
    let cx = x;
    let cy = y;
    let a = angle;
    for (let i = 0; i < steps; i++) {
      a += (crackRng() - 0.5) * 1.15;
      cx += Math.cos(a) * (len / steps);
      cy += Math.sin(a) * (len / steps);
      pts.push([cx, cy]);
    }
    segments.push({ pts, width });
    if (depth > 0 && crackRng() < 0.72) {
      const branches = crackRng() < 0.3 ? 2 : 1;
      for (let b = 0; b < branches; b++) {
        walk(
          cx,
          cy,
          a + (crackRng() < 0.5 ? -1 : 1) * (0.45 + crackRng() * 0.75),
          len * (0.35 + crackRng() * 0.28),
          Math.max(0.55, width * 0.62),
          depth - 1,
        );
      }
    }
  };
  walk(rootX, rootY, rng() * TAU, 75 + rng() * 170, 0.85 + rng() * 1.15, 2);
  return segments;
}

function makeHairline(rng) {
  const x = rng() * S;
  const y = rng() * S;
  const len = 24 + rng() * 64;
  const pts = [[x, y]];
  let cx = x;
  let cy = y;
  let a = rng() * TAU;
  const steps = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < steps; i++) {
    a += (rng() - 0.5) * 1.05;
    cx += Math.cos(a) * (len / steps);
    cy += Math.sin(a) * (len / steps);
    pts.push([cx, cy]);
  }
  return { pts, width: 0.5 + rng() * 0.45 };
}

function strokeTaper(c, pts, width, style) {
  const n = pts.length;
  const chunks = 3;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (let i = 0; i < chunks; i++) {
    const a = Math.floor((n - 1) * (i / chunks));
    const b = Math.min(n - 1, Math.floor((n - 1) * ((i + 1) / chunks)));
    if (b <= a) continue;
    c.beginPath();
    c.moveTo(pts[a][0], pts[a][1]);
    for (let k = a + 1; k <= b; k++) c.lineTo(pts[k][0], pts[k][1]);
    c.lineWidth = Math.max(0.45, width * (1 - i * 0.30));
    c.strokeStyle = style;
    c.stroke();
  }
}

// ---------------------------------------------------------------------------
// albedo passes
// ---------------------------------------------------------------------------

function drawCracks(ctx, cracks) {
  for (const seg of cracks) {
    const pad = 16 + seg.width * 4;
    wrapDraw(ctx, S, seg.pts[0][0], seg.pts[0][1], pad + 700, (c) => {
      // soft dusty groove halo
      strokeTaper(c, seg.pts, seg.width * 2.8, 'rgba(78,56,34,0.065)');
      // subtle dark plaster crazing core (natural, not black Sharpie lines)
      strokeTaper(c, seg.pts, seg.width * 0.9, `rgba(62,42,24,${0.20 + seg.width * 0.06})`);
      // warm sun-caught edge highlight
      c.save();
      c.translate(0.7, 0.9);
      strokeTaper(c, seg.pts, Math.max(0.6, seg.width * 0.5), 'rgba(255,244,218,0.075)');
      c.restore();
    });
  }
}

function drawTrowel(ctx, rng) {
  // gentle horizontal plastering lift bands (kept soft so there is no visible seam)
  for (let i = 0; i < 12; i++) {
    const y = rng() * S;
    const h = 28 + rng() * 90;
    const light = rng() > 0.5;
    const a = 0.014 + rng() * 0.022;
    wrapDraw(ctx, S, S * 0.5, y, h + 10, (c) => {
      const g = c.createLinearGradient(0, y - h, 0, y + h);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.5, light ? `rgba(255,247,226,${a})` : `rgba(116,84,52,${a})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(0, y - h, S, h * 2);
    });
  }
  // broad curved float sweeps
  for (let i = 0; i < TROWEL_SWEEPS; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 34 + rng() * 130;
    const a0 = rng() * TAU;
    const sweep = 0.45 + rng() * 1.45;
    const light = rng() > 0.48;
    const alpha = 0.022 + rng() * 0.036;
    wrapDraw(ctx, S, x, y, r + 32, (c) => {
      c.strokeStyle = light ? `rgba(255,248,228,${alpha})` : `rgba(114,82,52,${alpha})`;
      c.lineWidth = 6 + rng() * 18;
      c.lineCap = 'round';
      c.beginPath();
      c.arc(x, y, r, a0, a0 + sweep);
      c.stroke();
    });
  }
  // gentle diagonal plaster drag passes
  for (let i = 0; i < 20; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const len = 110 + rng() * 260;
    const ang = (rng() - 0.5) * 0.45 + (rng() > 0.5 ? 0 : Math.PI * 0.5);
    const mx = x + Math.cos(ang) * len * 0.5;
    const my = y + Math.sin(ang) * len * 0.5;
    const light = rng() > 0.5;
    wrapDraw(ctx, S, mx, my, len * 0.5 + 50, (c) => {
      c.strokeStyle = light ? 'rgba(255,246,226,0.032)' : 'rgba(110,78,48,0.030)';
      c.lineWidth = 14 + rng() * 26;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      c.stroke();
    });
  }
}

function drawStrawAndAggregate(ctx, rng) {
  // tiny dried straw fibres pressed into the adobe skim coat
  for (let i = 0; i < STRAW_BITS; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const len = 3 + rng() * 11;
    const ang = rng() * TAU;
    const pale = rng() > 0.35;
    wrapDraw(ctx, S, x, y, len + 4, (c) => {
      c.strokeStyle = pale
        ? `rgba(232,208,158,${0.14 + rng() * 0.16})`
        : `rgba(104,76,46,${0.12 + rng() * 0.14})`;
      c.lineWidth = 0.6 + rng() * 0.8;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      c.stroke();
    });
  }
  // mineral quartz & sand aggregate
  for (let i = 0; i < AGGREGATE; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 0.35 + rng() * 1.15;
    const light = rng() > 0.45;
    wrapDraw(ctx, S, x, y, 4, (c) => {
      c.fillStyle = light
        ? `rgba(${240 + rng() * 12},${226 + rng() * 12},${198 + rng() * 14},${0.10 + rng() * 0.22})`
        : `rgba(${114 + rng() * 26},${86 + rng() * 22},${58 + rng() * 18},${0.08 + rng() * 0.18})`;
      c.beginPath();
      c.arc(x, y, r, 0, TAU);
      c.fill();
    });
  }
  // subtle pinholes / air pockets
  for (let i = 0; i < PORES; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 0.55 + rng() * 1.35;
    wrapDraw(ctx, S, x, y, 5, (c) => {
      c.fillStyle = `rgba(88,64,40,${0.14 + rng() * 0.16})`;
      c.beginPath();
      c.ellipse(x, y, r, r * (0.65 + rng() * 0.45), rng() * TAU, 0, TAU);
      c.fill();
      c.fillStyle = `rgba(252,242,218,${0.08 + rng() * 0.12})`;
      c.beginPath();
      c.arc(x + r * 0.2, y + r * 0.55, r * 0.42, 0, TAU);
      c.fill();
    });
  }
}

// ---------------------------------------------------------------------------
// height
// ---------------------------------------------------------------------------
function drawHeightCracks(hctx, cracks) {
  for (const seg of cracks) {
    wrapDraw(hctx, HEIGHT_SIZE, seg.pts[0][0], seg.pts[0][1], 16 + seg.width * 4 + 700, (c) => {
      strokeTaper(c, seg.pts, seg.width * 2.4, 'rgba(30,30,30,0.65)');
      c.save();
      c.translate(0.7, 0.9);
      strokeTaper(c, seg.pts, Math.max(0.7, seg.width * 0.55), 'rgba(205,205,205,0.38)');
      c.restore();
    });
  }
}

// ---------------------------------------------------------------------------
// assemble
// ---------------------------------------------------------------------------
export function makeAdobe(aniso, reg) {
  const rng = makeRNG(1290);
  const cracks = [];
  for (let i = 0; i < CRACKS; i++) cracks.push(...makeCrack(rng));
  const hairlines = [];
  for (let i = 0; i < HAIRLINES; i++) hairlines.push(makeHairline(rng));
  const layoutRng = makeRNG(5150);

  // ---- albedo -------------------------------------------------------------
  const albedo = el(S, S);
  const ctx = ctxOf(albedo);
  fillCanvas(ctx, S, S, `hsl(${PLASTER.hue} ${PLASTER.sat}% ${PLASTER.light}%)`);

  // seamless periodic lime-wash tonal drift (strictly tileable, zero visible grid!)
  {
    const img = ctx.getImageData(0, 0, S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      const v = y / S;
      for (let x = 0; x < S; x++) {
        const u = x / S;
        const broad = tileFbm(u, v, 3, 211) - 0.5;
        const med = tileFbm(u * 2, v * 2, 3, 419) - 0.5;
        const fine = (hash2(x, y, 882) - 0.5) * 0.08;
        const drift = broad * 24 + med * 13 + fine * 110;
        const warm = (tileFbm(u, v, 2, 733) - 0.5) * 9;
        const i = (y * S + x) * 4;
        d[i] = clamp(d[i] + drift + warm, 0, 255);
        d[i + 1] = clamp(d[i + 1] + drift * 0.92 + warm * 0.35, 0, 255);
        d[i + 2] = clamp(d[i + 2] + drift * 0.80 - warm * 0.45, 0, 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  drawTrowel(ctx, layoutRng);
  drawStrawAndAggregate(ctx, layoutRng);
  overlayNoise(ctx, S, S, { tile: 256, seed: 33, alpha: 0.11, scale: 1, mode: 'overlay' });
  drawCracks(ctx, cracks);
  drawCracks(ctx, hairlines);
  overlayNoise(ctx, S, S, { tile: 256, seed: 35, alpha: 0.08, scale: 1, mode: 'soft-light' });
  overlayGrain(ctx, S, S, { alpha: 0.065, seed: 39 });

  // ---- height -------------------------------------------------------------
  const height = el(HEIGHT_SIZE, HEIGHT_SIZE);
  const hctx = ctxOf(height);
  const relief = grayCanvas(512, (x, y, u, v) => {
    const n1 = tileFbm(u, v, 4, 19);
    const n2 = tileFbm(u * 2, v * 2, 3, 23);
    const fine = tileFbm(u * 6, v * 6, 2, 29);
    return clamp(0.54 + (n1 - 0.5) * 0.34 + (n2 - 0.5) * 0.16 + (fine - 0.5) * 0.08, 0, 1);
  });
  hctx.imageSmoothingEnabled = true;
  hctx.imageSmoothingQuality = 'high';
  hctx.drawImage(relief, 0, 0, 512, 512, 0, 0, HEIGHT_SIZE, HEIGHT_SIZE);

  // raised trowel passes in height so grazing desert sunlight catches plaster undulation
  {
    const trng = makeRNG(424);
    for (let i = 0; i < 12; i++) {
      const y = trng() * S;
      const h = 26 + trng() * 84;
      const a = 0.08 + trng() * 0.06;
      wrapDraw(hctx, HEIGHT_SIZE, S * 0.5, y, h + 10, (c) => {
        const g = c.createLinearGradient(0, y - h, 0, y + h);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(0.5, `rgba(232,232,232,${a})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g;
        c.fillRect(0, y - h, S, h * 2);
      });
    }
    for (let i = 0; i < 80; i++) {
      const x = trng() * S;
      const y = trng() * S;
      const r = 34 + trng() * 130;
      const a0 = trng() * TAU;
      const sweep = 0.45 + trng() * 1.4;
      wrapDraw(hctx, HEIGHT_SIZE, x, y, r + 32, (c) => {
        c.strokeStyle = `rgba(218,218,218,${0.09 + trng() * 0.08})`;
        c.lineWidth = 8 + trng() * 16;
        c.lineCap = 'round';
        c.beginPath();
        c.arc(x, y, r, a0, a0 + sweep);
        c.stroke();
      });
    }
  }
  drawHeightCracks(hctx, cracks);
  drawHeightCracks(hctx, hairlines);
  {
    const prng = makeRNG(651);
    for (let i = 0; i < 420; i++) {
      const x = prng() * S;
      const y = prng() * S;
      const r = 0.65 + prng() * 1.7;
      wrapDraw(hctx, HEIGHT_SIZE, x, y, 5, (c) => {
        c.fillStyle = 'rgba(42,42,42,0.48)';
        c.beginPath();
        c.arc(x, y, r, 0, TAU);
        c.fill();
      });
    }
  }
  overlayNoise(hctx, HEIGHT_SIZE, HEIGHT_SIZE, { tile: 256, seed: 41, alpha: 0.12, scale: 1, mode: 'overlay' });
  overlayGrain(hctx, HEIGHT_SIZE, HEIGHT_SIZE, { alpha: 0.09, seed: 42 });

  // ---- packed ORM (R = cavity AO, G = roughness, B = 0 metalness) ---------
  const ormCanvas = el(S, S);
  const octx = ctxOf(ormCanvas);
  const reliefData = hctx.getImageData(0, 0, S, S).data;
  const ormImg = octx.createImageData(S, S);
  const od = ormImg.data;
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const hVal = reliefData[i] / 255;
      const cavity = smoothstep(0.18, 0.56, hVal);
      const ao = clamp(0.76 + cavity * 0.24, 0, 1);
      const rDrift = (tileFbm(x / S * 2, v * 2, 3, 517) - 0.5) * 0.10;
      const rGrain = (hash2(x, y, 519) - 0.5) * 0.04;
      // Matte lime-plaster: high spots ~0.82, dusty pores/cracks ~0.96
      const rough = clamp(0.89 - (hVal - 0.5) * 0.14 + (1 - cavity) * 0.08 + rDrift + rGrain, 0.74, 0.98);
      od[i] = Math.round(ao * 255);
      od[i + 1] = Math.round(rough * 255);
      od[i + 2] = 0;
      od[i + 3] = 255;
    }
  }
  octx.putImageData(ormImg, 0, 0);
  const ormMap = reg(textureFromCanvas(ormCanvas, { srgb: false, aniso }));

  return {
    map: reg(textureFromCanvas(albedo, { aniso })),
    normalMap: reg(normalFromHeightCanvas(height, NORMAL_STRENGTH, aniso, true)),
    roughnessMap: ormMap,
    ormMap,
  };
}
