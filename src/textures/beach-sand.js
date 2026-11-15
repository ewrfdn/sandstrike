/**
 * SANDSTRIKE // beach sand texture set  (lib.beachSand)
 *
 * Used by materials: beachSand (island shoreline / shallow beach strips)
 *
 * Coral-white to pale-gold tropical sand — NOT the desert dune set and, above
 * all, NOT dried mud: everything here is fine-grained, soft-edged and sorted.
 *
 *   - fine sand body: two grain scales + mica glints, no hard blobs
 *   - wind ripples (~9 cm wavelength, meandering crests) and a finer crossing
 *     swash ripple set, with grain sorting: crests finer/paler, troughs darker
 *     and coarser (that is what makes real beach sand read)
 *   - crushed shell hash concentrated in the ripple troughs + a few readable
 *     scallop / cowrie flakes, small rounded pebbles and coral chips
 *   - damp / wet tonal bands from a smooth moisture field, plus a curved
 *     swash line where the last tide left a wet, shell-rich strand
 *   - wet sand is darker and much glossier in the roughness map
 *
 * 1024 px = 3 m of shoreline (ISLAND_ASSETS.md §3.1) => ~2.9 mm/px.
 *
 * Texture set contract:
 *   map            albedo        sRGB
 *   normalMap      tangent space  linear (Sobel from a 1024 px height canvas)
 *   roughnessMap   linear
 *
 * Everything here is drawn with Canvas2D at load time.
 */
import { clamp, lerp, makeRNG, smoothstep } from '../utils.js';
import {
  TAU, ctxOf, el, grayCanvas, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm, wrapDraw,
} from './core.js';

const S = 1024;      // albedo + height size (fine grain needs native res)
const ROUGH = 512;   // roughness is low frequency -> half res is plenty
const STRENGTH = 2.2;

/** coral white -> dry gold -> damp -> wet sand (sRGB) */
const DRY_HI = [241, 231, 205];
const DRY_LO = [206, 191, 158];
const DAMP = [180, 164, 130];
const WET = [138, 127, 102];
const WET_DEEP = [106, 98, 79];
const SHELL_WARM = [246, 234, 214];
const SHELL_ROSE = [238, 214, 200];

/** Meandering ripple field, tileable (all frequencies are integers per tile). */
function rippleAt(u, v) {
  const warpA = tileFbm(u * 2, v * 2, 2, 1201) - 0.5;
  const warpB = tileFbm(u * 2, v * 4, 2, 1409) - 0.5;
  // integer u/v coefficients keep the field seamless across the tile border
  return Math.sin((v * 31 + u * 2 + warpA * 3.4 + warpB * 1.4) * TAU);
}

/** Finer crossing set left by the swash: short, chopped-up ripples. */
function swashAt(u, v) {
  const warp = tileFbm(u * 4, v * 4, 2, 1709) - 0.5;
  return Math.sin((u * 17 + v * 47 + warp * 3.2) * TAU);
}

/** Moisture field: 0 dry .. 1 saturated. Smooth, never blobby. */
function moistureAt(u, v) {
  return tileFbm(u, v, 3, 511) * 0.72 + tileFbm(u * 2, v * 2, 2, 733) * 0.28;
}

/** Wind-blown tonal drift (shell-poor / shelly stretches along the beach). */
function shellinessAt(u, v) {
  return tileFbm(u * 2 + 0.3, v * 2 - 0.17, 3, 907);
}

/** Shared decoration layout so albedo / height / roughness stay in register. */
function buildDetail(rng) {
  const shells = [];
  for (let i = 0; i < 1500; i++) {
    const x = rng() * S;
    const y = rng() * S;
    // shell hash settles in the ripple troughs and in the swash strand
    const trough = 0.5 - 0.5 * rippleAt(x / S, y / S);
    const shelly = shellinessAt(x / S, y / S);
    const wet = moistureAt(x / S, y / S);
    const pick = rng();
    if (pick > 0.34 + trough * 0.42 + shelly * 0.28 + (wet > 0.6 ? 0.12 : 0)) continue;
    shells.push({
      x, y,
      r: 0.9 + rng() * 2.9,
      rot: rng() * TAU,
      kind: rng() < 0.42 ? 'arc' : rng() < 0.72 ? 'flake' : 'chip',
      rose: rng() > 0.76,
      tone: rng(),
    });
  }
  const flakes = [];
  for (let i = 0; i < 46; i++) {
    flakes.push({
      x: 30 + rng() * (S - 60),
      y: 30 + rng() * (S - 60),
      r: 5 + rng() * 9,
      rot: rng() * TAU,
      rose: rng() > 0.6,
      tone: rng(),
    });
  }
  const big = [];
  for (let i = 0; i < 4; i++) {
    big.push({
      x: 60 + rng() * (S - 120),
      y: 60 + rng() * (S - 120),
      r: 9 + rng() * 9,
      rot: rng() * TAU,
      tone: rng(),
    });
  }
  const pebbles = [];
  for (let i = 0; i < 58; i++) {
    pebbles.push({
      x: rng() * S,
      y: rng() * S,
      r: 1.4 + rng() * 3.6,
      squash: 0.5 + rng() * 0.5,
      rot: rng() * TAU,
      tone: rng(),
      coral: rng() > 0.7,
    });
  }
  const glints = [];
  for (let i = 0; i < 150; i++) {
    glints.push({ x: rng() * S, y: rng() * S, r: 0.5 + rng() * 1.0, a: 0.14 + rng() * 0.26 });
  }
  return { shells, flakes, big, pebbles, glints };
}

/** Crushed shell hash: tiny arcs and flat flakes, pale and slightly shiny. */
function drawShellHash(ctx, size, detail, scale) {
  for (const s of detail.shells) {
    const x = s.x * scale;
    const y = s.y * scale;
    const r = s.r * scale;
    const rim = s.rose ? SHELL_ROSE : SHELL_WARM;
    wrapDraw(ctx, size, x, y, r + 3, (c) => {
      c.save();
      c.translate(x, y);
      c.rotate(s.rot);
      if (s.kind === 'arc') {
        c.strokeStyle = `rgba(${rim[0]},${rim[1]},${rim[2]},${0.55 + s.tone * 0.35})`;
        c.lineWidth = Math.max(0.7, r * 0.72);
        c.lineCap = 'round';
        c.beginPath();
        c.arc(0, 0, r, 0.2 * Math.PI, 0.95 * Math.PI);
        c.stroke();
      } else if (s.kind === 'flake') {
        c.beginPath();
        c.moveTo(-r, r * 0.2);
        c.lineTo(-r * 0.1, -r * 0.55);
        c.lineTo(r, r * 0.05);
        c.lineTo(r * 0.15, r * 0.6);
        c.closePath();
        c.fillStyle = `rgba(${rim[0]},${rim[1]},${rim[2]},${0.45 + s.tone * 0.35})`;
        c.fill();
      } else {
        c.fillStyle = `rgba(${rim[0] - 16},${rim[1] - 18},${rim[2] - 22},${0.30 + s.tone * 0.3})`;
        c.beginPath();
        c.ellipse(0, 0, r * 0.85, r * 0.4, 0, 0, TAU);
        c.fill();
      }
      c.restore();
    });
  }
}

/** A handful of readable shells: scallop fans + a couple of cowrie beads. */
function drawFlakes(ctx, size, detail, scale) {
  for (const s of detail.flakes) {
    const x = s.x * scale;
    const y = s.y * scale;
    const r = s.r * scale;
    const pale = s.rose ? SHELL_ROSE : SHELL_WARM;
    wrapDraw(ctx, size, x, y, r + 5, (c) => {
      c.save();
      c.translate(x, y);
      c.rotate(s.rot);
      // contact shadow, then the printed fan
      c.fillStyle = 'rgba(72,58,40,0.16)';
      c.beginPath();
      c.ellipse(0.8, 1.4, r, r * 0.72, 0, 0, TAU);
      c.fill();
      c.beginPath();
      c.moveTo(0, r * 0.92);
      c.quadraticCurveTo(-r * 1.05, r * 0.1, -r * 0.85, -r * 0.5);
      c.quadraticCurveTo(0, -r * 0.95, r * 0.85, -r * 0.5);
      c.quadraticCurveTo(r * 1.05, r * 0.1, 0, r * 0.92);
      c.closePath();
      const g = c.createLinearGradient(0, -r, 0, r);
      g.addColorStop(0, `rgba(${pale[0]},${pale[1]},${pale[2]},0.9)`);
      g.addColorStop(1, `rgba(${pale[0] - 26},${pale[1] - 30},${pale[2] - 34},0.88)`);
      c.fillStyle = g;
      c.fill();
      c.strokeStyle = 'rgba(148,124,98,0.35)';
      c.lineWidth = 0.8;
      c.stroke();
      c.strokeStyle = 'rgba(160,136,110,0.22)';
      c.lineWidth = 0.7;
      for (let k = 0; k < 7; k++) {
        const a = -0.45 * Math.PI + (k / 6) * 0.9 * Math.PI;
        c.beginPath();
        c.moveTo(0, r * 0.8);
        c.lineTo(Math.cos(a) * r * 0.8, Math.sin(a) * r * 0.78 - r * 0.05);
        c.stroke();
      }
      c.restore();
    });
  }
  for (const s of detail.big) {
    const x = s.x * scale;
    const y = s.y * scale;
    const r = s.r * scale;
    wrapDraw(ctx, size, x, y, r + 6, (c) => {
      c.save();
      c.translate(x, y);
      c.rotate(s.rot);
      c.fillStyle = 'rgba(66,52,36,0.20)';
      c.beginPath();
      c.ellipse(1, 1.8, r, r * 0.8, 0, 0, TAU);
      c.fill();
      // cowrie-like bead
      const g = c.createRadialGradient(-r * 0.25, -r * 0.3, 0, 0, 0, r);
      g.addColorStop(0, 'rgba(250,244,230,0.95)');
      g.addColorStop(0.7, 'rgba(226,212,190,0.92)');
      g.addColorStop(1, 'rgba(186,170,146,0.9)');
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(0, 0, r, r * 0.78, 0, 0, TAU);
      c.fill();
      // slit + teeth
      c.strokeStyle = 'rgba(120,100,80,0.5)';
      c.lineWidth = 1.1;
      c.beginPath();
      c.moveTo(-r * 0.1, -r * 0.5);
      c.quadraticCurveTo(r * 0.12, 0, -r * 0.1, r * 0.5);
      c.stroke();
      c.strokeStyle = 'rgba(210,196,172,0.5)';
      c.lineWidth = 0.6;
      for (let k = -2; k <= 2; k++) {
        c.beginPath();
        c.moveTo(-r * 0.06 + k * r * 0.1, -r * 0.34);
        c.lineTo(-r * 0.06 + k * r * 0.1, r * 0.34);
        c.stroke();
      }
      c.restore();
    });
  }
}

/** Small rounded pebbles / coral chips with a lit top and a shadow. */
function drawPebbles(ctx, size, detail, scale) {
  for (const p of detail.pebbles) {
    const x = p.x * scale;
    const y = p.y * scale;
    const rx = p.r * scale;
    const ry = rx * p.squash;
    wrapDraw(ctx, size, x, y, rx + 4, (c) => {
      c.save();
      c.translate(x, y);
      c.rotate(p.rot);
      c.fillStyle = 'rgba(64,52,38,0.26)';
      c.beginPath();
      c.ellipse(0.7, 0.9, rx, ry, 0, 0, TAU);
      c.fill();
      if (p.coral) {
        c.fillStyle = p.tone > 0.5 ? '#cbb79c' : '#b8a68a';
      } else {
        const v = 96 + p.tone * 62;
        c.fillStyle = `rgb(${v + 12},${v + 4},${v - 10})`;
      }
      c.beginPath();
      c.ellipse(0, 0, rx, ry, 0, 0, TAU);
      c.fill();
      c.fillStyle = `rgba(252,246,230,${0.28 + p.tone * 0.24})`;
      c.beginPath();
      c.ellipse(-rx * 0.26, -ry * 0.3, rx * 0.44, ry * 0.4, 0, 0, TAU);
      c.fill();
      c.restore();
    });
  }
}

/** Precomputed low-frequency fields: each is sampled 3-4 times across the
 *  albedo / height / roughness passes, so evaluate them once at full res. */
let _fields = null;
function fields() {
  if (_fields) return _fields;
  const moist = new Float32Array(S * S);
  const shelly = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    const row = y * S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      moist[row + x] = moistureAt(u, v);
      shelly[row + x] = shellinessAt(u, v);
    }
  }
  _fields = { moist, shelly };
  return _fields;
}

/** Bilinear sample of a full-res field array at (u,v) with wrap. */
function sampleF(arr, u, v) {
  const x = u * S;
  const y = v * S;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const i0 = ((y0 % S) + S) % S;
  const i1 = (i0 + 1) % S;
  const j0 = ((x0 % S) + S) % S;
  const j1 = (j0 + 1) % S;
  const a = arr[i0 * S + j0];
  const b = arr[i0 * S + j1];
  const c = arr[i1 * S + j0];
  const d = arr[i1 * S + j1];
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}

export function makeBeachSand(aniso, reg) {
  const rng = makeRNG(20250611);
  const detail = buildDetail(rng);
  const F = fields();

  // ---- albedo -------------------------------------------------------------
  const albedo = el(S, S);
  const actx = ctxOf(albedo);
  {
    const img = actx.createImageData(S, S);
    const d = img.data;
    let i = 0;
    for (let y = 0; y < S; y++) {
      const v = y / S;
      for (let x = 0; x < S; x++) {
        const u = x / S;
        const rip = rippleAt(u, v);
        const sw = swashAt(u, v);
        const wet0 = F.moist[y * S + x];
        const shelly = F.shelly[y * S + x];
        // grain sorting: ripple crests are fine + pale, troughs hold coarse dark grains
        const crest = rip * 0.5 + 0.5;
        const grainFine = hash2(x, y, 1201) - 0.5;
        const grainMid = tileFbm(u * 34, v * 34, 2, 1601) - 0.5;
        const grainCoarse = tileFbm(u * 9, v * 9, 2, 1811) - 0.5;
        const coarseAmt = clamp(0.24 + (1 - crest) * 0.5, 0, 1); // trough = coarser
        // dry base tone from wind drift + swell drift
        const t = clamp(0.52 + (shelly - 0.5) * 0.62 + grainCoarse * 0.20, 0, 1);
        let r = lerp(DRY_LO[0], DRY_HI[0], t);
        let g = lerp(DRY_LO[1], DRY_HI[1], t);
        let b = lerp(DRY_LO[2], DRY_HI[2], t);
        // ripple relief shows as an asymmetric banding: fine bright crests,
        // slightly darker coarser troughs (that asymmetry is what sells ripples
        // in albedo, not just in the normal map)
        const band = (rip > 0 ? rip * 8.4 : rip * 5.4) + sw * 2.0;
        r += band;
        g += band * 0.96;
        b += band * 0.88;
        // coarse vs fine grain speckle
        const speck = grainFine * (14 + coarseAmt * 16) + grainMid * (7 + coarseAmt * 10);
        r += speck;
        g += speck * 0.95;
        b += speck * 0.86;
        // moisture: damp -> wet ramp, wet sand is darker + a touch less warm
        const wet = smoothstep(0.42, 0.74, wet0);
        const damp = smoothstep(0.28, 0.50, wet0) * (1 - wet);
        r = lerp(r, DAMP[0], damp * 0.42);
        g = lerp(g, DAMP[1], damp * 0.42);
        b = lerp(b, DAMP[2], damp * 0.42);
        const deep = clamp((wet0 - 0.62) * 2.2, 0, 1);
        r = lerp(r, lerp(WET[0], WET_DEEP[0], deep), wet * 0.5);
        g = lerp(g, lerp(WET[1], WET_DEEP[1], deep), wet * 0.5);
        b = lerp(b, lerp(WET[2], WET_DEEP[2], deep), wet * 0.5);
        // shell/coral patches stay pale even when wet
        const shellyPale = clamp((shelly - 0.62) * 2.6, 0, 1);
        r = lerp(r, 236, shellyPale * 0.24);
        g = lerp(g, 226, shellyPale * 0.24);
        b = lerp(b, 206, shellyPale * 0.24);
        d[i++] = clamp(r, 0, 255);
        d[i++] = clamp(g, 0, 255);
        d[i++] = clamp(b, 0, 255);
        d[i++] = 255;
      }
    }
    actx.putImageData(img, 0, 0);
  }
  // shell hash, readable shells and pebbles on top
  drawShellHash(actx, S, detail, 1);
  drawFlakes(actx, S, detail, 1);
  drawPebbles(actx, S, detail, 1);
  // heavy-mineral drift streaks (the dark ribbons real beaches get where the
  // swash sorts ilmenite/rutile out of the sand) — thin, soft, never blobby
  {
    const srng = makeRNG(9931);
    for (let i = 0; i < 30; i++) {
      const x = srng() * S;
      const y = srng() * S;
      const len = 120 + srng() * 380;
      const w = 2 + srng() * 7;
      const a = 0.05 + srng() * 0.10;
      const bend = (srng() - 0.5) * 60;
      const ex = x + bend;
      const ey = y + len;
      wrapDraw(actx, S, x, y, len + 10, (c) => {
        const g = c.createLinearGradient(x, y, ex, ey);
        g.addColorStop(0, 'rgba(84,70,52,0)');
        g.addColorStop(0.4, `rgba(84,70,52,${a})`);
        g.addColorStop(0.85, `rgba(84,70,52,${a * 0.7})`);
        g.addColorStop(1, 'rgba(84,70,52,0)');
        c.strokeStyle = g;
        c.lineWidth = w;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(x, y);
        c.quadraticCurveTo(x + bend * 0.6, y + len * 0.5, ex, ey);
        c.stroke();
      });
    }
  }
  // mica / wet-sand glints
  for (const gl of detail.glints) {
    wrapDraw(actx, S, gl.x, gl.y, 3, (c) => {
      c.fillStyle = `rgba(255,250,236,${gl.a})`;
      c.beginPath();
      c.arc(gl.x, gl.y, gl.r, 0, TAU);
      c.fill();
    });
  }

  // ---- height -------------------------------------------------------------
  const height = grayCanvas(S, (x, y, u, v) => {
    const rip = rippleAt(u, v);
    const sw = swashAt(u, v);
    const wet0 = F.moist[y * S + x];
    const lumps = tileFbm(u * 3, v * 3, 3, 2213) - 0.5;
    const grain = hash2(x, y, 1201) - 0.5;
    const grainMid = tileFbm(u * 34, v * 34, 2, 1601) - 0.5;
    const wet = smoothstep(0.44, 0.66, wet0);
    // damp sand levels the ripples out: that mirrors how a wet tide flat looks
    const rippleAmp = 0.075 * (1 - wet * 0.82);
    const swAmp = 0.028 * (1 - wet * 0.7);
    return clamp(
      0.5 + rip * rippleAmp + sw * swAmp + lumps * 0.10 + grain * 0.016 + grainMid * 0.02,
      0, 1,
    );
  });
  const hctx = ctxOf(height);
  // shells and pebbles sit proud of the sand
  for (const s of detail.shells) {
    hctx.fillStyle = 'rgba(208,208,208,0.34)';
    wrapDraw(hctx, S, s.x, s.y, s.r + 3, (c) => {
      c.beginPath();
      c.ellipse(s.x, s.y, s.r * 0.9, s.r * 0.5, s.rot, 0, TAU);
      c.fill();
    });
  }
  for (const s of detail.flakes) {
    hctx.fillStyle = 'rgba(220,220,220,0.45)';
    wrapDraw(hctx, S, s.x, s.y, s.r + 4, (c) => {
      c.beginPath();
      c.ellipse(s.x, s.y, s.r * 0.9, s.r * 0.7, s.rot, 0, TAU);
      c.fill();
    });
  }
  for (const s of detail.big) {
    hctx.fillStyle = 'rgba(232,232,232,0.6)';
    wrapDraw(hctx, S, s.x, s.y, s.r + 4, (c) => {
      c.beginPath();
      c.ellipse(s.x, s.y, s.r, s.r * 0.8, s.rot, 0, TAU);
      c.fill();
    });
  }
  for (const p of detail.pebbles) {
    const pv = 200 + p.tone * 40;
    hctx.fillStyle = `rgba(${pv},${pv},${pv},0.85)`;
    wrapDraw(hctx, S, p.x, p.y, p.r + 3, (c) => {
      c.beginPath();
      c.ellipse(p.x, p.y, p.r, p.r * p.squash, p.rot, 0, TAU);
      c.fill();
    });
  }

  // ---- roughness ----------------------------------------------------------
  // dry sand is uniformly matte; wet sand and shell hash go smooth/glossy
  const k = ROUGH / S;
  const rough = el(ROUGH, ROUGH);
  const rctx = ctxOf(rough);
  const baseRough = grayCanvas(ROUGH, (x, y, u, v) => {
    const wet0 = sampleF(F.moist, u, v);
    const wet = smoothstep(0.38, 0.72, wet0);
    const shelly = sampleF(F.shelly, u, v);
    const n = tileFbm(u, v, 2, 733) - 0.5;
    return clamp(0.94 - wet * 0.40 - shelly * 0.04 + n * 0.045, 0, 1);
  });
  rctx.drawImage(baseRough, 0, 0, ROUGH, ROUGH);
  const drip = (fn) => {
    const tex = el(ROUGH, ROUGH);
    const c = ctxOf(tex);
    fn(c);
    return tex;
  };
  // wet-sand film: mirror-ish where the swash strand is
  const wetTex = drip((c) => {
    const img = c.createImageData(ROUGH, ROUGH);
    const d = img.data;
    let i = 0;
    for (let y = 0; y < ROUGH; y++) {
      const v = y / ROUGH;
      for (let x = 0; x < ROUGH; x++) {
        const u = x / ROUGH;
        const wet = smoothstep(0.40, 0.64, sampleF(F.moist, u, v));
        const g2 = Math.round(255 - wet * 118);
        d[i++] = g2;
        d[i++] = g2;
        d[i++] = g2;
        d[i++] = 255;
      }
    }
    c.putImageData(img, 0, 0);
  });
  rctx.globalAlpha = 0.38;
  rctx.drawImage(wetTex, 0, 0, ROUGH, ROUGH);
  rctx.globalAlpha = 1;
  // shells a touch glossier than the sand
  for (const s of detail.shells) {
    rctx.fillStyle = 'rgba(150,150,150,0.5)';
    wrapDraw(rctx, ROUGH, s.x * k, s.y * k, (s.r + 2) * k + 2, (c) => {
      c.beginPath();
      c.ellipse(s.x * k, s.y * k, s.r * k, s.r * k * 0.5, s.rot, 0, TAU);
      c.fill();
    });
  }
  for (const s of detail.flakes) {
    rctx.fillStyle = 'rgba(138,138,138,0.55)';
    wrapDraw(rctx, ROUGH, s.x * k, s.y * k, (s.r + 2) * k + 2, (c) => {
      c.beginPath();
      c.ellipse(s.x * k, s.y * k, s.r * k * 0.9, s.r * k * 0.7, s.rot, 0, TAU);
      c.fill();
    });
  }

  return {
    map: reg(textureFromCanvas(albedo, { aniso })),
    normalMap: reg(normalFromHeightCanvas(height, STRENGTH, aniso)),
    roughnessMap: reg(textureFromCanvas(rough, { srgb: false, aniso })),
  };
}
