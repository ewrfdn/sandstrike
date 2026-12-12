/**
 * SANDSTRIKE // src/effects/textures.js
 * Procedural Canvas2D sprite & decal textures (fire, smoke, star, cone, decals, scorch).
 */
import * as THREE from 'three';
import { TAU, HALF_PI, clamp, lerp, makeRNG, paintTexture, smoothStep } from './shared.js';

// ---------------------------------------------------------------------------
// Procedural FX textures (white / alpha sprites, generated in code)
// ---------------------------------------------------------------------------

/** Deterministic value noise, used to break up fire/smoke/scorch textures. */
function hash2(x, y, seed) {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function noise2(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

function fbm(x, y, seed, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x * freq, y * freq, seed + i * 13.7) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

/** Turbulent fireball sprite. RGB carries the hot gradient, alpha the silhouette. */
export function makeFireTexture(size = 256, seed = 11) {
  return paintTexture(
    size,
    size,
    (ctx, w, h) => {
      const rng = makeRNG(seed);
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';

      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.5);
      core.addColorStop(0.0, 'rgba(255, 253, 246, 1)');
      core.addColorStop(0.16, 'rgba(255, 236, 184, 0.98)');
      core.addColorStop(0.34, 'rgba(255, 174, 70, 0.86)');
      core.addColorStop(0.54, 'rgba(244, 96, 20, 0.54)');
      core.addColorStop(0.76, 'rgba(152, 38, 6, 0.22)');
      core.addColorStop(1.0, 'rgba(44, 8, 0, 0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.5, 0, TAU);
      ctx.fill();

      // Rolling hot lobes so the billboard reads as turbulence, not a light bulb.
      for (let i = 0; i < 20; i++) {
        const ang = rng() * TAU;
        const dist = rng() * w * 0.3;
        const bx = cx + Math.cos(ang) * dist;
        const by = cy + Math.sin(ang) * dist;
        const rad = w * (0.05 + rng() * 0.16);
        const g = ctx.createRadialGradient(bx, by, rad * 0.05, bx, by, rad);
        const hot = rng();
        g.addColorStop(0, hot > 0.55 ? 'rgba(255, 252, 232, 0.5)' : 'rgba(255, 166, 60, 0.42)');
        g.addColorStop(0.55, hot > 0.55 ? 'rgba(255, 216, 140, 0.2)' : 'rgba(240, 92, 18, 0.2)');
        g.addColorStop(1, 'rgba(120, 24, 2, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, rad, 0, TAU);
        ctx.fill();
      }

      // Turbulence modulation (alpha) + soft circular falloff.
      const img = ctx.getImageData(0, 0, w, h);
      const data = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const u = x / w;
          const v = y / h;
          const dx = (u - 0.5) * 2;
          const dy = (v - 0.5) * 2;
          const r = Math.sqrt(dx * dx + dy * dy);
          const edge = 1 - smoothStep(0.55, 1.0, r);
          const n = 0.45 + fbm(u * 5.5 + 3.2, v * 5.5 - 1.7, seed, 3) * 0.95;
          const alpha = clamp((data[i + 3] / 255) * edge * n, 0, 1);
          data[i + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { srgb: true, wrap: THREE.ClampToEdgeWrapping, anisotropy: 4 },
  );
}

/** Soft turbulent smoke/dust puff. Neutral white RGB so it can be tinted per particle. */
export function makeSmokeTexture(size = 256, seed = 5) {
  return paintTexture(
    size,
    size,
    (ctx, w, h) => {
      const rng = makeRNG(seed);
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < 38; i++) {
        const ang = rng() * TAU;
        const dist = rng() * w * 0.24;
        const bx = cx + Math.cos(ang) * dist;
        const by = cy + Math.sin(ang) * dist * 0.9;
        const rad = w * (0.08 + rng() * 0.2);
        const a = 0.09 + rng() * 0.17;
        const g = ctx.createRadialGradient(bx, by, rad * 0.04, bx, by, rad);
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(0.5, `rgba(252,252,252,${a * 0.45})`);
        g.addColorStop(1, 'rgba(246,246,246,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, rad, 0, TAU);
        ctx.fill();
      }

      const img = ctx.getImageData(0, 0, w, h);
      const data = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const u = x / w;
          const v = y / h;
          const dx = (u - 0.5) * 2;
          const dy = (v - 0.5) * 2;
          const r = Math.sqrt(dx * dx + dy * dy);
          const edge = 1 - smoothStep(0.46, 0.99, r);
          const n = 0.38 + fbm(u * 4.0 + 6.4, v * 4.0 + 2.9, seed, 3) * 1.1;
          const alpha = clamp((data[i + 3] / 255) * edge * n * 2.1, 0, 1);
          data[i] = 255;
          data[i + 1] = 252;
          data[i + 2] = 247;
          data[i + 3] = Math.round(alpha * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { srgb: true, wrap: THREE.ClampToEdgeWrapping, anisotropy: 4 },
  );
}

/** Muzzle-flash star: hot core, halo and 4 + 4 tapered spikes. */
export function makeStarTexture(size = 256, seed = 7) {
  return paintTexture(
    size,
    size,
    (ctx, w, h) => {
      const rng = makeRNG(seed);
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';

      // Wide warm halo.
      let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.48);
      g.addColorStop(0, 'rgba(255,238,204,0.5)');
      g.addColorStop(0.42, 'rgba(255,196,128,0.18)');
      g.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.48, 0, TAU);
      ctx.fill();

      // Spikes (long cardinal + shorter diagonal + a couple of asymmetric ones).
      const spikes = [
        [0.0, 0.52, 0.05],
        [HALF_PI, 0.46, 0.044],
        [Math.PI * 0.25, 0.3, 0.03],
        [-Math.PI * 0.25, 0.3, 0.03],
        [Math.PI * 0.72, 0.24, 0.022],
        [-Math.PI * 0.62, 0.2, 0.02],
      ];
      for (let i = 0; i < spikes.length; i++) {
        const spike = spikes[i];
        const len = spike[1] * w * (0.9 + rng() * 0.22);
        const wid = spike[2] * w;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(spike[0] + (rng() - 0.5) * 0.12);
        const grad = ctx.createLinearGradient(0, 0, 0, -len);
        grad.addColorStop(0, 'rgba(255,255,252,0.92)');
        grad.addColorStop(0.24, 'rgba(255,241,206,0.6)');
        grad.addColorStop(0.66, 'rgba(255,172,84,0.16)');
        grad.addColorStop(1, 'rgba(255,124,40,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(-wid, 0);
        ctx.lineTo(0, -len);
        ctx.lineTo(wid, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Hot core.
      g = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.34, 'rgba(255,250,236,0.9)');
      g.addColorStop(1, 'rgba(255,214,158,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.2, 0, TAU);
      ctx.fill();

      // Tiny sparkle flecks around the core.
      for (let i = 0; i < 26; i++) {
        const ang = rng() * TAU;
        const dist = w * (0.06 + rng() * 0.26);
        const rad = 0.6 + rng() * 1.8;
        ctx.fillStyle = `rgba(255,238,200,${0.2 + rng() * 0.5})`;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, rad, 0, TAU);
        ctx.fill();
      }
    },
    { srgb: true, wrap: THREE.ClampToEdgeWrapping, anisotropy: 4 },
  );
}

/** Forward-facing muzzle cone. Apex at the bottom (v=0), expanding towards +V. */
export function makeConeTexture(size = 128) {
  return paintTexture(
    size,
    size,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.filter = 'blur(2.5px)';
      const apexX = w * 0.5;
      const apexY = h * 0.9;

      const outer = ctx.createLinearGradient(0, apexY, 0, h * 0.08);
      outer.addColorStop(0, 'rgba(255,246,222,0.55)');
      outer.addColorStop(0.3, 'rgba(255,206,132,0.24)');
      outer.addColorStop(0.7, 'rgba(255,152,62,0.08)');
      outer.addColorStop(1, 'rgba(255,110,30,0)');
      ctx.fillStyle = outer;
      ctx.beginPath();
      ctx.moveTo(apexX, apexY);
      ctx.lineTo(w * 0.08, h * 0.08);
      ctx.lineTo(w * 0.92, h * 0.08);
      ctx.closePath();
      ctx.fill();

      const inner = ctx.createLinearGradient(0, apexY, 0, h * 0.16);
      inner.addColorStop(0, 'rgba(255,255,250,0.95)');
      inner.addColorStop(0.34, 'rgba(255,238,188,0.5)');
      inner.addColorStop(1, 'rgba(255,190,104,0)');
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(apexX, apexY);
      ctx.lineTo(w * 0.4, h * 0.16);
      ctx.lineTo(w * 0.6, h * 0.16);
      ctx.closePath();
      ctx.fill();

      const spot = ctx.createRadialGradient(apexX, apexY, 0, apexX, apexY, w * 0.15);
      spot.addColorStop(0, 'rgba(255,255,255,1)');
      spot.addColorStop(0.5, 'rgba(255,242,204,0.5)');
      spot.addColorStop(1, 'rgba(255,206,132,0)');
      ctx.fillStyle = spot;
      ctx.beginPath();
      ctx.arc(apexX, apexY, w * 0.15, 0, TAU);
      ctx.fill();
      ctx.filter = 'none';
    },
    { srgb: true, wrap: THREE.ClampToEdgeWrapping, anisotropy: 4 },
  );
}

/** Bullet-hole / impact decal. `kind` picks the surface language. */
export function makeDecalTexture(kind, seed, size = 128) {
  return paintTexture(
    size,
    size,
    (ctx, w, h) => {
      const rng = makeRNG(seed);
      const cx = w * 0.5;
      const cy = h * 0.5;
      const R = w * 0.47;
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = 'round';
      // Zoom the art so the puncture / fracture reads at gameplay scale; the
      // radial edge mask at the end keeps the quad border perfectly clean.
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1.6, 1.6);
      ctx.translate(-cx, -cy);

      if (kind === 'sand') {
        // Displaced sand halo around a dark puncture.
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R);
        g.addColorStop(0.0, 'rgba(34,23,11,0.95)');
        g.addColorStop(0.22, 'rgba(50,34,16,0.9)');
        g.addColorStop(0.4, 'rgba(94,65,34,0.6)');
        g.addColorStop(0.5, 'rgba(164,130,88,0.4)');
        g.addColorStop(0.72, 'rgba(208,175,128,0.17)');
        g.addColorStop(1.0, 'rgba(216,184,140,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, TAU);
        ctx.fill();
        for (let i = 0; i < 100; i++) {
          const ang = rng() * TAU;
          const dist = 5 + rng() * R;
          const x = cx + Math.cos(ang) * dist;
          const y = cy + Math.sin(ang) * dist;
          const s = 0.7 + rng() * 2.4;
          ctx.fillStyle =
            rng() < 0.5
              ? `rgba(38,26,13,${0.22 + rng() * 0.42})`
              : `rgba(234,208,166,${0.18 + rng() * 0.4})`;
          ctx.fillRect(x, y, s, s);
        }
        ctx.fillStyle = 'rgba(14,9,4,0.94)';
        ctx.beginPath();
        ctx.ellipse(
          cx + (rng() - 0.5) * 3,
          cy + (rng() - 0.5) * 3,
          w * 0.062,
          w * 0.052,
          rng() * TAU,
          0,
          TAU,
        );
        ctx.fill();
      } else if (kind === 'stone') {
        // Star fracture lines first, then the dark crater on top of the middle.
        for (let i = 0; i < 11; i++) {
          const ang = rng() * TAU;
          const len = R * (0.36 + rng() * 0.66);
          const dark = rng() < 0.72;
          ctx.strokeStyle = dark
            ? `rgba(28,23,18,${0.5 + rng() * 0.4})`
            : `rgba(206,196,178,${0.16 + rng() * 0.3})`;
          ctx.lineWidth = 0.8 + rng() * 2.1;
          ctx.beginPath();
          let x = cx;
          let y = cy;
          ctx.moveTo(x, y);
          const steps = 3;
          for (let s = 1; s <= steps; s++) {
            const rr = (len * s) / steps;
            const jitter = (rng() - 0.5) * 0.35;
            x = cx + Math.cos(ang + jitter) * rr;
            y = cy + Math.sin(ang + jitter) * rr;
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R);
        g.addColorStop(0.0, 'rgba(9,8,7,0.97)');
        g.addColorStop(0.28, 'rgba(24,21,17,0.93)');
        g.addColorStop(0.48, 'rgba(88,82,72,0.46)');
        g.addColorStop(0.62, 'rgba(158,147,128,0.22)');
        g.addColorStop(1.0, 'rgba(186,174,152,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, R, 0, TAU);
        ctx.fill();
        for (let i = 0; i < 34; i++) {
          const ang = rng() * TAU;
          const dist = 6 + rng() * R * 0.9;
          const s = 0.7 + rng() * 2.2;
          ctx.fillStyle = `rgba(224,214,196,${0.12 + rng() * 0.32})`;
          ctx.fillRect(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, s, s);
        }
        ctx.fillStyle = 'rgba(8,7,6,0.96)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, w * 0.058, w * 0.048, 0, 0, TAU);
        ctx.fill();
      } else if (kind === 'metal') {
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R * 0.9);
        g.addColorStop(0.0, 'rgba(10,10,11,0.96)');
        g.addColorStop(0.16, 'rgba(26,26,28,0.9)');
        g.addColorStop(0.27, 'rgba(92,94,98,0.52)');
        g.addColorStop(0.29, 'rgba(214,218,224,0.5)');
        g.addColorStop(0.44, 'rgba(118,118,122,0.24)');
        g.addColorStop(0.72, 'rgba(86,80,72,0.12)');
        g.addColorStop(1.0, 'rgba(70,66,60,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.9, 0, TAU);
        ctx.fill();
        for (let i = 0; i < 22; i++) {
          const ang = rng() * TAU;
          const r0 = R * (0.14 + rng() * 0.08);
          const r1 = R * (0.24 + rng() * 0.5);
          ctx.strokeStyle =
            rng() < 0.55
              ? `rgba(232,234,238,${0.18 + rng() * 0.4})`
              : `rgba(16,15,14,${0.3 + rng() * 0.4})`;
          ctx.lineWidth = 0.6 + rng() * 1.4;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
          ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(8,8,9,0.95)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, w * 0.052, w * 0.043, rng() * TAU, 0, TAU);
        ctx.fill();
      } else if (kind === 'wood') {
        // Splintered hole: radial tapered splinters and fresh pale wood.
        for (let i = 0; i < 26; i++) {
          const ang = rng() * TAU;
          const len = R * (0.35 + rng() * 0.6);
          const wid = 0.012 + rng() * 0.045;
          const light = rng() < 0.55;
          ctx.fillStyle = light
            ? `rgba(${150 + (rng() * 50) | 0},${108 + (rng() * 34) | 0},${62 + (rng() * 24) | 0},${0.2 + rng() * 0.45})`
            : `rgba(${58 + (rng() * 24) | 0},${38 + (rng() * 18) | 0},${20 + (rng() * 12) | 0},${0.3 + rng() * 0.4})`;
          const tx = cx + Math.cos(ang) * len;
          const ty = cy + Math.sin(ang) * len;
          const nx = Math.cos(ang + HALF_PI) * w * wid;
          const ny = Math.sin(ang + HALF_PI) * w * wid;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * w * 0.02, cy + Math.sin(ang) * w * 0.02);
          ctx.lineTo(tx + nx, ty + ny);
          ctx.lineTo(tx - nx, ty - ny);
          ctx.closePath();
          ctx.fill();
        }
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R * 0.8);
        g.addColorStop(0, 'rgba(12,8,5,0.96)');
        g.addColorStop(0.3, 'rgba(40,26,14,0.7)');
        g.addColorStop(0.65, 'rgba(120,88,52,0.25)');
        g.addColorStop(1, 'rgba(150,116,74,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.8, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(10,6,3,0.95)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, w * 0.065, w * 0.05, rng() * TAU, 0, TAU);
        ctx.fill();
      } else if (kind === 'fabric') {
        const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, R * 0.85);
        g.addColorStop(0, 'rgba(20,16,11,0.9)');
        g.addColorStop(0.32, 'rgba(62,52,38,0.55)');
        g.addColorStop(0.7, 'rgba(140,124,96,0.16)');
        g.addColorStop(1, 'rgba(150,134,104,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, R * 0.85, 0, TAU);
        ctx.fill();
        for (let i = 0; i < 44; i++) {
          const ang = rng() * TAU;
          const r0 = R * (0.05 + rng() * 0.08);
          const r1 = R * (0.16 + rng() * 0.42);
          ctx.strokeStyle = `rgba(${206 + (rng() * 40) | 0},${186 + (rng() * 34) | 0},${150 + (rng() * 30) | 0},${0.14 + rng() * 0.34})`;
          ctx.lineWidth = 0.7 + rng() * 1.2;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
          ctx.lineTo(cx + Math.cos(ang + (rng() - 0.5) * 0.3) * r1, cy + Math.sin(ang + (rng() - 0.5) * 0.3) * r1);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(12,10,7,0.92)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, w * 0.05, w * 0.042, rng() * TAU, 0, TAU);
        ctx.fill();
      } else {
        // Fallback / 'stone' silhouette.
        ctx.fillStyle = 'rgba(20,16,12,0.9)';
        ctx.beginPath();
        ctx.arc(cx, cy, w * 0.36, 0, TAU);
        ctx.fill();
      }
      ctx.restore();

      // Contrast boost + guarantee a soft circular silhouette at the quad edge.
      const img = ctx.getImageData(0, 0, w, h);
      const data = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const u = x / w;
          const v = y / h;
          const dx = (u - 0.5) * 2;
          const dy = (v - 0.5) * 2;
          const r = Math.sqrt(dx * dx + dy * dy);
          const edge = 1 - smoothStep(0.74, 0.99, r);
          const a = data[i + 3] / 255;
          data[i + 3] = Math.round(clamp(Math.pow(a, 0.86) * edge * 1.08, 0, 1) * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
    },
    { srgb: true, wrap: THREE.ClampToEdgeWrapping, anisotropy: 4 },
  );
}

/** Big irregular ground scorch for explosions. */
export function makeScorchTexture(size = 256, seed = 23) {
  return paintTexture(
    size,
    size,
    (ctx, w, h) => {
      const rng = makeRNG(seed);
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.clearRect(0, 0, w, h);

      // Irregular dark blotches build the outline.
      for (let i = 0; i < 22; i++) {
        const ang = rng() * TAU;
        const dist = rng() * w * 0.24;
        const bx = cx + Math.cos(ang) * dist;
        const by = cy + Math.sin(ang) * dist;
        const rad = w * (0.12 + rng() * 0.22);
        const g = ctx.createRadialGradient(bx, by, rad * 0.05, bx, by, rad);
        const a = 0.16 + rng() * 0.26;
        g.addColorStop(0, `rgba(22,15,9,${a})`);
        g.addColorStop(0.55, `rgba(38,26,16,${a * 0.55})`);
        g.addColorStop(1, 'rgba(52,36,22,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, rad, 0, TAU);
        ctx.fill();
      }
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.34);
      core.addColorStop(0, 'rgba(10,7,4,0.92)');
      core.addColorStop(0.45, 'rgba(26,18,11,0.6)');
      core.addColorStop(0.8, 'rgba(58,40,24,0.18)');
      core.addColorStop(1, 'rgba(70,50,30,0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.34, 0, TAU);
      ctx.fill();

      // Ash flecks + turbulent alpha modulation.
      const img = ctx.getImageData(0, 0, w, h);
      const data = img.data;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const u = x / w;
          const v = y / h;
          const dx = (u - 0.5) * 2;
          const dy = (v - 0.5) * 2;
          const r = Math.sqrt(dx * dx + dy * dy);
          const edge = 1 - smoothStep(0.5, 1.0, r);
          const n = 0.55 + fbm(u * 4.6 + 2.3, v * 4.6 + 5.1, seed, 3) * 0.8;
          data[i + 3] = Math.round(clamp((data[i + 3] / 255) * edge * n * 1.25, 0, 1) * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
      // Light ash flecks on top.
      for (let i = 0; i < 60; i++) {
        const ang = rng() * TAU;
        const dist = w * (0.1 + rng() * 0.32);
        const s = 0.7 + rng() * 2.6;
        ctx.fillStyle = `rgba(196,182,158,${0.08 + rng() * 0.2})`;
        ctx.fillRect(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, s, s);
      }
    },
    { srgb: true, wrap: THREE.ClampToEdgeWrapping, anisotropy: 4 },
  );
}

