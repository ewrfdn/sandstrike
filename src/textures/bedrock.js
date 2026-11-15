/**
 * Bare island rock — volcanic basalt / andesite surface baked from a shared
 * multi-scale height field (albedo, height and roughness all come from the same
 * sample, so the relief never disagrees with the paint).
 *
 * Layers, from broad to fine:
 *   - a broken-plate network (~40 cm over the 2 m tile) with per-plate lift and
 *     mineral tone: the first thing you read when you walk up to a boulder
 *   - a finer facet network (~18 cm) for the secondary breaks and chipped corners
 *   - lumpy fracture faces (domain-warped fbm) + ridged spurs where the rock
 *     sheared off, plus pale spall scars where a flake popped off
 *   - fracture cracks: deep dark grooves with a lit lip on the raised side,
 *     pinched shut wherever a low-frequency mask says the rock is sound
 *   - hairline cracks + vesicular pitting (basalt vesicles, 3-10 mm)
 *   - mineral grit: two octave bands of speckle (plagioclase laths, pyroxene
 *     grains, single-pixel glints), the close-range sparkle
 *   - damp runoff stains that darken albedo and drop roughness (wet rock)
 *
 * The tile is 2 m (ISLAND_ASSETS.md 3.2), 1024 px => ~2 mm/px, so the normal map
 * carries real 2-5 mm grain at close range.
 */
import { clamp, makeRNG, smoothstep } from '../utils.js';
import { TAU, ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm, wrapDraw } from './core.js';

const SIZE = 1024;
const CELLS_PLATE = 5;   // primary rock plates (~40 cm at 2 m/tile)
const CELLS_FACET = 11;  // secondary breaks (~18 cm)
const CELLS_PIT = 34;    // vesicle pits (~6 cm cells, 3-10 mm holes)

/** Per-cell feature offsets for a tileable worley/cellular field. */
function seedsFor(cells, seed) {
  const out = new Float32Array(cells * cells * 2);
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const k = (j * cells + i) * 2;
      out[k] = 0.12 + 0.76 * hash2(i, j, seed);
      out[k + 1] = 0.12 + 0.76 * hash2(i, j, seed + 917);
    }
  }
  return out;
}

/**
 * Tileable cellular field. Distances use the unwrapped integer cell index while
 * the feature offsets are read at the wrapped index, so the field is continuous
 * across the texture border. Returns [f1, f2, nearestCellId].
 */
function worley(u, v, cells, seeds) {
  const x = u * cells;
  const y = v * cells;
  const col = Math.floor(x);
  const row = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let j = row - 1; j <= row + 1; j++) {
    const wj = ((j % cells) + cells) % cells;
    const base = wj * cells;
    const dy0 = j - y;
    for (let i = col - 1; i <= col + 1; i++) {
      const wi = ((i % cells) + cells) % cells;
      const k = (base + wi) * 2;
      const dx = i + seeds[k] - x;
      const dy = dy0 + seeds[k + 1];
      const d2 = dx * dx + dy * dy;
      if (d2 < f1) {
        f2 = f1;
        f1 = d2;
        id = wi + wj * cells;
      } else if (d2 < f2) {
        f2 = d2;
      }
    }
  }
  return [Math.sqrt(f1), Math.sqrt(f2), id];
}

const C_DEEP = [52, 48, 42];
const C_SHADOW = [90, 84, 75];
const C_MID = [132, 125, 113];
const C_LIT = [176, 167, 152];
const C_HIGH = [214, 205, 188];
const C_RUST = [120, 82, 52];
const C_OLIVE = [108, 106, 72];
const C_WET = [48, 48, 44];
const C_QUARTZ = [170, 166, 150];

const mix3 = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** 5-stop rock ramp: crevice -> shadow -> body -> lit -> mineral high. */
function rockRamp(t) {
  const x = clamp(t, 0, 1) * 4;
  if (x < 1) return mix3(C_DEEP, C_SHADOW, x);
  if (x < 2) return mix3(C_SHADOW, C_MID, x - 1);
  if (x < 3) return mix3(C_MID, C_LIT, x - 2);
  return mix3(C_LIT, C_HIGH, x - 3);
}

/**
 * Event-based close-range detail drawn on top of the per-pixel base: mineral
 * crystals, dark pyroxene grains, lath-shaped specks, iron-oxide dots, open
 * vesicles with a lit lower rim and fresh angular chips. These are what makes a
 * rock read at 1-3 m — a smooth noise field never does.
 *
 * The same layout is stamped into albedo, height and roughness, so the glints
 * and pits stay in register with the normal map.
 */
function drawMicroDetail(size, colorCtx, reliefCtx, roughCtx) {
  const rng = makeRNG(4409);
  const scale = size / 1024;
  const px = () => rng() * size;
  const rr = (a, b) => a + rng() * (b - a);

  const crystals = [];
  for (let i = 0; i < 3400; i++) {
    const x = px();
    const y = px();
    // crystals cluster in pockets instead of an even salt-and-pepper sprinkle
    const cluster = tileFbm(x / size, y / size, 2, 17);
    crystals.push({
      x, y, r: rr(0.5, 2.1) * scale,
      a: rr(0.10, 0.92) * (0.35 + cluster * 0.9),
      warm: rng() > 0.45,
    });
  }
  const grains = [];
  for (let i = 0; i < 2600; i++) grains.push({ x: px(), y: px(), r: rr(0.5, 2.4) * scale, a: rr(0.18, 0.62) });
  const laths = [];
  for (let i = 0; i < 800; i++) laths.push({ x: px(), y: px(), w: rr(0.7, 1.7) * scale, len: rr(2, 8) * scale, rot: rng() * TAU, a: rr(0.2, 0.8) });
  const chips = [];
  for (let i = 0; i < 620; i++) chips.push({ x: px(), y: px(), r: rr(1.6, 6) * scale, rot: rng() * TAU, tone: rng(), a: rr(0.25, 0.7) });
  const pits = [];
  for (let i = 0; i < 800; i++) pits.push({ x: px(), y: px(), r: rr(1.2, 5.5) * scale, squash: rr(0.5, 1), rot: rng() * TAU, a: rr(0.35, 0.8) });
  const rustDots = [];
  for (let i = 0; i < 700; i++) rustDots.push({ x: px(), y: px(), r: rr(0.6, 2.6) * scale, a: rr(0.2, 0.5) });

  // ---- albedo -------------------------------------------------------------
  // open vesicles: dark hole with a lit lower rim (light comes from above)
  for (const p of pits) {
    wrapDraw(colorCtx, size, p.x, p.y, p.r + 4, (c) => {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(1, p.squash);
      c.fillStyle = `rgba(20,19,17,${p.a})`;
      c.beginPath();
      c.arc(0, 0, p.r, 0, TAU);
      c.fill();
      c.strokeStyle = `rgba(196,188,170,${p.a * 0.5})`;
      c.lineWidth = Math.max(0.5, p.r * 0.28);
      c.beginPath();
      c.arc(0, p.r * 0.16, p.r * 0.86, 0.15 * Math.PI, 0.85 * Math.PI);
      c.stroke();
      c.restore();
    });
  }
  // pyroxene grains: dark, matte
  for (const g of grains) {
    wrapDraw(colorCtx, size, g.x, g.y, g.r + 2, (c) => {
      c.fillStyle = `rgba(42,40,36,${g.a})`;
      c.beginPath();
      c.arc(g.x, g.y, g.r, 0, TAU);
      c.fill();
    });
  }
  // plagioclase crystals: pale, angular, catching the light
  for (const s of crystals) {
    const cr = s.warm ? [194, 188, 170] : [182, 184, 182];
    wrapDraw(colorCtx, size, s.x, s.y, s.r + 3, (c) => {
      c.fillStyle = `rgba(${cr[0]},${cr[1]},${cr[2]},${s.a})`;
      c.beginPath();
      c.arc(s.x, s.y, s.r, 0, TAU);
      c.fill();
    });
  }
  for (const l of laths) {
    const ca = Math.cos(l.rot);
    const sa = Math.sin(l.rot);
    wrapDraw(colorCtx, size, l.x, l.y, l.len + 3, (c) => {
      c.strokeStyle = `rgba(196,190,174,${l.a})`;
      c.lineWidth = l.w;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(l.x - ca * l.len * 0.5, l.y - sa * l.len * 0.5);
      c.lineTo(l.x + ca * l.len * 0.5, l.y + sa * l.len * 0.5);
      c.stroke();
    });
  }
  // fresh chips: a bright flake face with a dark fracture outline
  for (const f of chips) {
    const v = 116 + f.tone * 52;
    wrapDraw(colorCtx, size, f.x, f.y, f.r + 4, (c) => {
      c.save();
      c.translate(f.x, f.y);
      c.rotate(f.rot);
      c.beginPath();
      c.moveTo(-f.r, f.r * 0.4);
      c.lineTo(-f.r * 0.15, -f.r * (0.5 + f.tone * 0.5));
      c.lineTo(f.r, f.r * 0.1);
      c.closePath();
      c.fillStyle = `rgba(${v + 20},${v + 14},${v - 2},${f.a * 0.8})`;
      c.fill();
      c.strokeStyle = `rgba(30,28,25,${f.a * 0.7})`;
      c.lineWidth = Math.max(0.5, f.r * 0.16);
      c.stroke();
      c.restore();
    });
  }
  // iron-oxide dots: warm, faint, clustered grain
  for (const d of rustDots) {
    wrapDraw(colorCtx, size, d.x, d.y, d.r + 2, (c) => {
      c.fillStyle = `rgba(126,84,50,${d.a})`;
      c.beginPath();
      c.arc(d.x, d.y, d.r, 0, TAU);
      c.fill();
    });
  }

  // ---- relief -------------------------------------------------------------
  // (pits sunk, crystals/chips raised: a few grey levels is enough for the
  //  Sobel pass to produce crisp micro normals)
  for (const p of pits) {
    wrapDraw(reliefCtx, size, p.x, p.y, p.r + 4, (c) => {
      c.save();
      c.translate(p.x, p.y);
      c.rotate(p.rot);
      c.scale(1, p.squash);
      const g = c.createRadialGradient(0, 0, 0, 0, 0, p.r);
      g.addColorStop(0, `rgba(40,40,40,${p.a})`);
      g.addColorStop(0.7, `rgba(96,96,96,${p.a * 0.7})`);
      g.addColorStop(1, 'rgba(128,128,128,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(0, 0, p.r, 0, TAU);
      c.fill();
      c.restore();
    });
  }
  for (const g of grains) {
    wrapDraw(reliefCtx, size, g.x, g.y, g.r + 2, (c) => {
      c.fillStyle = `rgba(104,104,104,${g.a})`;
      c.beginPath();
      c.arc(g.x, g.y, g.r, 0, TAU);
      c.fill();
    });
  }
  for (const s of crystals) {
    wrapDraw(reliefCtx, size, s.x, s.y, s.r + 3, (c) => {
      c.fillStyle = `rgba(224,224,224,${s.a * 0.8})`;
      c.beginPath();
      c.arc(s.x, s.y, s.r * 0.9, 0, TAU);
      c.fill();
    });
  }
  for (const l of laths) {
    const ca = Math.cos(l.rot);
    const sa = Math.sin(l.rot);
    wrapDraw(reliefCtx, size, l.x, l.y, l.len + 3, (c) => {
      c.strokeStyle = `rgba(216,216,216,${l.a * 0.7})`;
      c.lineWidth = l.w * 0.9;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(l.x - ca * l.len * 0.5, l.y - sa * l.len * 0.5);
      c.lineTo(l.x + ca * l.len * 0.5, l.y + sa * l.len * 0.5);
      c.stroke();
    });
  }
  for (const f of chips) {
    wrapDraw(reliefCtx, size, f.x, f.y, f.r + 4, (c) => {
      c.save();
      c.translate(f.x, f.y);
      c.rotate(f.rot);
      c.beginPath();
      c.moveTo(-f.r, f.r * 0.4);
      c.lineTo(-f.r * 0.15, -f.r * (0.5 + f.tone * 0.5));
      c.lineTo(f.r, f.r * 0.1);
      c.closePath();
      c.fillStyle = `rgba(226,226,226,${f.a * 0.7})`;
      c.fill();
      c.restore();
    });
  }

  // ---- roughness ----------------------------------------------------------
  // crystal faces are slicker than the weathered matrix; vesicles stay matte
  for (const s of crystals) {
    wrapDraw(roughCtx, size, s.x, s.y, s.r + 2, (c) => {
      c.fillStyle = `rgba(150,150,150,${s.a * 0.5})`;
      c.beginPath();
      c.arc(s.x, s.y, s.r, 0, TAU);
      c.fill();
    });
  }
  for (const p of pits) {
    wrapDraw(roughCtx, size, p.x, p.y, p.r + 3, (c) => {
      c.fillStyle = `rgba(244,244,244,${p.a * 0.6})`;
      c.beginPath();
      c.arc(p.x, p.y, p.r, 0, TAU);
      c.fill();
    });
  }
}

export function bakeBedrock() {
  const size = SIZE;
  const color = ctxOf(el(size, size));
  const relief = ctxOf(el(size, size));
  const rough = ctxOf(el(size, size));
  const albedo = color.createImageData(size, size);
  const heights = relief.createImageData(size, size);
  const roughness = rough.createImageData(size, size);
  const seedsPlate = seedsFor(CELLS_PLATE, 1913);
  const seedsFacet = seedsFor(CELLS_FACET, 2207);
  const seedsPit = seedsFor(CELLS_PIT, 941);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // --- domain warp (integer-multiple fbm keeps the wrap) -----------------
      const a = u + 0.14 * (tileFbm(u, v, 3, 83) - 0.5);
      const b = v + 0.12 * (tileFbm(u, v, 3, 127) - 0.5);
      // --- broken rock plates ----------------------------------------------
      const plate = worley(a, b, CELLS_PLATE, seedsPlate);
      const plateEdge = plate[1] - plate[0];
      const plateLift = hash2(plate[2], 11, 771) - 0.5;   // per-plate height step
      const plateTone = hash2(plate[2], 23, 331);         // per-plate mineral tone
      // --- secondary facets -------------------------------------------------
      const facet = worley(a + 0.17, b - 0.31, CELLS_FACET, seedsFacet);
      const facetEdge = facet[1] - facet[0];
      const facetLift = hash2(facet[2], 31, 118) - 0.5;
      const facetTone = hash2(facet[2], 43, 653);
      // --- lumpy fracture faces ---------------------------------------------
      const f1 = tileFbm(a, b, 4, 17);
      const f2 = tileFbm(a * 2 + 0.3, b * 2 - 0.2, 3, 29);
      // sharp ridges: the spurs left where the rock sheared off
      const r1 = 1 - Math.abs(2 * tileFbm(a * 2 + 0.37, b * 2 - 0.21, 3, 37) - 1);
      const r2 = 1 - Math.abs(2 * tileFbm(a * 4 + 1.1, b * 4 - 0.7, 2, 41) - 1);
      // fresh spall scars (light, slightly smoother rock)
      const spall = smoothstep(0.58, 0.74, tileFbm(a * 2 - 1.3, b * 2 + 0.9, 2, 61));
      // --- bedding / flow strata: thin seams only where the strata outcrop --
      const stratCoord = a * 2 + b * 3 + 0.13 * (tileFbm(a, b, 2, 71) - 0.5);
      const stratPos = ((stratCoord % 1) + 1) % 1;
      const strat = Math.abs(stratPos * 2 - 1); // 0 at seam, 1 mid-band
      const stratGate = smoothstep(0.34, 0.70, tileFbm(a * 2, b * 2, 2, 91));
      const bed = (1 - smoothstep(0, 0.14, strat)) * stratGate;
      // --- cracks: plate capsules + hairline network ------------------------
      const jointMask = smoothstep(0.22, 0.58, tileFbm(a * 3, b * 3, 2, 131));
      const crackPlate = (1 - smoothstep(0.0015, 0.016, plateEdge)) * jointMask;
      const crackFacet = (1 - smoothstep(0.0015, 0.012, facetEdge)) * smoothstep(0.3, 0.6, f2);
      // lit lip on the side that stands proud of the fracture
      const jointLip = (smoothstep(0.014, 0.030, plateEdge) * (1 - smoothstep(0.030, 0.055, plateEdge)))
        * jointMask;
      const hairN = tileFbm(a * 6 + 0.71, b * 6 - 0.33, 2, 251);
      const crackHair = (1 - smoothstep(0.012, 0.03, Math.abs(hairN - 0.5))) * smoothstep(0.4, 0.7, f1);
      // --- vesicular pitting (3-10 mm holes) --------------------------------
      const pit = worley(a + 0.5, b + 0.5, CELLS_PIT, seedsPit);
      const pitGate = hash2(pit[2], 7, 421);
      const pitCluster = smoothstep(0.38, 0.68, tileFbm(a * 2 + 2.2, b * 2 - 1.1, 2, 149));
      const pitRadius = 0.06 + 0.17 * hash2(pit[2], 13, 977);
      const pitDepth = (1 - smoothstep(0, pitRadius, pit[0]))
        * (pitGate > 0.4 ? 1 : 0) * (0.35 + 0.65 * pitCluster);
      // --- mineral grit, close-range grain and glints -----------------------
      const grit = tileFbm(a * 9, b * 9, 2, 67);
      const fleck = tileFbm(a * 23, b * 23, 2, 173);
      const grain = hash2(x, y, 193);
      const sparkle = hash2(x, y, 743) > 0.945 ? 1 : 0; // single-pixel mineral glints
      // --- weathering fields ------------------------------------------------
      const weather = tileFbm(a * 2, b * 2, 3, 251);
      const rustGate = smoothstep(0.62, 0.82, tileFbm(a * 3 + 3.1, b * 2 - 1.7, 2, 359));
      const damp = clamp((tileFbm(u, v, 2, 311) - 0.48) * 2.4, 0, 1); // large wet patches
      const runoff = smoothstep(0.58, 0.82, tileFbm(u * 3, v, 3, 401)); // streaky stains
      const wet = clamp(damp * 0.7 + runoff * 0.5, 0, 1);
      const sealed = smoothstep(0.55, 0.75, tileFbm(a * 2 + 0.71, b * 2 - 0.33, 2, 487));

      // ------------------------------------------------------- height -------
      let h = 0.5
        + 0.17 * plateLift + 0.09 * (plateTone - 0.5)
        + 0.08 * facetLift + 0.04 * (facetTone - 0.5)
        + 0.22 * (f1 - 0.5)
        + 0.10 * (f2 - 0.5)
        + 0.09 * r1 * r1
        + 0.045 * r2 * r2
        + 0.03 * spall
        + 0.035 * (grit - 0.5)
        + 0.022 * (fleck - 0.5)
        + 0.012 * (grain - 0.5)
        - 0.17 * crackPlate
        - 0.07 * crackFacet
        - 0.05 * crackHair
        - 0.10 * pitDepth
        - 0.05 * bed
        + 0.015 * jointLip
        + 0.014 * sealed * crackPlate;
      h = clamp(h, 0, 1);

      // ------------------------------------------------------- albedo -------
      const cavity = clamp(
        0.85 * crackPlate + 0.40 * crackFacet + 0.34 * crackHair + 0.70 * pitDepth
        + 0.16 * bed + 0.14 * (1 - f2),
        0, 1,
      );
      let lum = 0.50
        + 0.09 * (plateTone - 0.5) + 0.06 * plateLift
        + 0.04 * (facetTone - 0.5) + 0.03 * facetLift
        + 0.14 * (f1 - 0.5)
        + 0.08 * (f2 - 0.5)
        + 0.05 * (r1 - 0.4)
        + 0.032 * (grit - 0.5)
        + 0.032 * (fleck - 0.5)
        + 0.02 * (grain - 0.5)
        + 0.10 * spall
        + 0.06 * jointLip;
      lum -= 0.34 * cavity * (0.5 + 0.5 * cavity);
      // mineral specks: bright plagioclase laths, dark pyroxene grains
      const brightFleck = smoothstep(0.72, 0.92, fleck) * 0.55;
      const darkFleck = (1 - smoothstep(0.06, 0.26, fleck)) * 0.4;
      lum += brightFleck * 0.10 + sparkle * 0.09;
      lum -= darkFleck * 0.12;
      // punch the value range so lit faces / crevices separate under a low sun
      lum = 0.5 + (lum - 0.5) * 1.3;
      // damp rock reads darker (never blue)
      lum *= 1 - wet * 0.20;
      // warm oxidation wash, olive algal film
      const rustAmt = rustGate * 0.24 * (1 - wet * 0.4) * (1 - cavity * 0.6);
      const ramped = mix3(rockRamp(lum), C_RUST, rustAmt);
      let rr = ramped[0];
      let gg = ramped[1];
      let bb = ramped[2];
      const oliveAmt = smoothstep(0.54, 0.86, weather) * 0.16 * (1 - cavity * 0.6);
      rr = rr + (C_OLIVE[0] - rr) * oliveAmt;
      gg = gg + (C_OLIVE[1] - gg) * oliveAmt;
      bb = bb + (C_OLIVE[2] - bb) * oliveAmt;
      // calcite in sealed joints: pale, slightly translucent
      const veinAmt = crackPlate * sealed * 0.38;
      rr = rr + (C_QUARTZ[0] - rr) * veinAmt;
      gg = gg + (C_QUARTZ[1] - gg) * veinAmt;
      bb = bb + (C_QUARTZ[2] - bb) * veinAmt;
      // wet film pulls the colour down towards damp stone
      const wetAmt = wet * 0.40;
      rr = rr + (C_WET[0] - rr) * wetAmt;
      gg = gg + (C_WET[1] - gg) * wetAmt;
      bb = bb + (C_WET[2] - bb) * wetAmt;

      const i = (y * size + x) * 4;
      albedo.data[i] = clamp(rr, 0, 255);
      albedo.data[i + 1] = clamp(gg, 0, 255);
      albedo.data[i + 2] = clamp(bb, 0, 255);
      albedo.data[i + 3] = 255;

      // ---------------------------------------------------- roughness -------
      // fresh fracture faces are matte; damp faces glossier, cracks/pits matte
      let r = 0.70
        + 0.10 * bed
        + 0.20 * cavity
        - 0.10 * spall
        - 0.08 * brightFleck
        + 0.06 * (grit - 0.5)
        + 0.05 * (weather - 0.5);
      r = r * (1 - wet * 0.45) + 0.42 * wet * 0.45;
      r = clamp(r, 0.42, 1) * 255;

      for (let k = 0; k < 3; k++) {
        heights.data[i + k] = h * 255;
        roughness.data[i + k] = r;
      }
      heights.data[i + 3] = 255;
      roughness.data[i + 3] = 255;
    }
  }
  color.putImageData(albedo, 0, 0);
  relief.putImageData(heights, 0, 0);
  rough.putImageData(roughness, 0, 0);
  drawMicroDetail(size, color, relief, rough);

  // --- safety clip --------------------------------------------------------
  // Bloom takes any near-white speck on 1-2 m rock and turns it into a glowing
  // ball, so cap the albedo (hue preserved) and keep the roughness from ever
  // reaching a mirror finish.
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
  return { color: color.canvas, relief: relief.canvas, rough: rough.canvas };
}

export function rockTextureSet({ color, relief, rough }, aniso, reg) {
  return {
    map: reg(textureFromCanvas(color, { aniso })),
    normalMap: reg(normalFromHeightCanvas(relief, 3.1, aniso)),
    roughnessMap: reg(textureFromCanvas(rough, { srgb: false, aniso })),
  };
}