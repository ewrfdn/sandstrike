/** Worn tire casing. U follows the circumference and V follows the turned profile. */
import { lerp, smoothstep } from '../utils.js';
import { TAU, ctxOf, el, hash2, normalFromHeightCanvas, textureFromCanvas, tileFbm } from './core.js';

const WIDTH = 1024;
const HEIGHT = 512;
const TREAD_CENTER = 0.46;
const PITCHES = 34;

function groove(distance, core, bevel) {
  return 1 - smoothstep(core, core + bevel, Math.abs(distance));
}

/** Use long drainage channels, swept cuts between blocks, and narrow sipes. */
function treadRelief(u, across) {
  const side = across < 0 ? -1 : 1;
  const lane = Math.abs(across);
  const pitch = u * PITCHES;
  const shift = 0.07 * Math.sin(u * TAU * 3) + 0.05 * Math.sin(u * TAU * 8);
  const beat = Math.sin((pitch + shift) * TAU + side * 0.5);
  const center = groove(across - 0.035 * beat, 0.031, 0.035);
  const channel = groove(lane - (0.53 + 0.048 * beat), 0.039, 0.052);

  const curved = pitch + 0.42 * lane + 0.42 * lane * lane + side * 0.14 + shift;
  const phase = curved - Math.floor(curved);
  const block = groove(phase - 0.5, 0.052 + lane * 0.034, 0.072);
  const sipe = groove(phase - 0.19, 0.009, 0.033) * (1 - smoothstep(0.74, 0.91, lane));
  const channels = Math.max(center, channel, block * 0.92, sipe * 0.38);
  return channels * (1 - smoothstep(0.97, 1.16, lane));
}

/** Embossed mold lettering stays dark and picks up light in the normal map. */
function lettering(ctx, ink) {
  ctx.font = '600 20px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  const labels = ['ALL TERRAIN', 'RADIAL TUBELESS', 'LOAD RANGE E'];
  for (const face of [0.164, 0.756]) {
    for (let i = 0; i < labels.length; i++) {
      const x = WIDTH * (0.17 + i * 0.335);
      const y = HEIGHT * (1 - face);
      ctx.save();
      ctx.translate(x, y);
      if (face > 0.5) ctx.rotate(Math.PI);
      ctx.fillText(labels[i], 0, 0);
      ctx.restore();
    }
  }
}

export function makeTireRubber(aniso, reg) {
  const albedo = ctxOf(el(WIDTH, HEIGHT));
  const relief = ctxOf(el(WIDTH, HEIGHT));
  const roughness = ctxOf(el(WIDTH, HEIGHT));
  const color = albedo.createImageData(WIDTH, HEIGHT);
  const height = relief.createImageData(WIDTH, HEIGHT);
  const rough = roughness.createImageData(WIDTH, HEIGHT);

  for (let y = 0; y < HEIGHT; y++) {
    const v = 1 - (y + 0.5) / HEIGHT;
    const face = v > TREAD_CENTER ? TREAD_CENTER * 2 - v : v;
    const across = (v - TREAD_CENTER) / 0.155;
    const sidewall = smoothstep(0.055, 0.092, face) * (1 - smoothstep(0.218, 0.273, face));
    const ring = groove(face - 0.102, 0.0008, 0.0031) + groove(face - 0.223, 0.0011, 0.0043);
    const liner = 1 - smoothstep(0.026, 0.08, face);
    for (let x = 0; x < WIDTH; x++) {
      const u = (x + 0.5) / WIDTH;
      const cut = Math.abs(across) < 1.16 ? treadRelief(u, across) : 0;
      const cloud = tileFbm(u * 3, v * 0.85, 3, 4738);
      const pitting = tileFbm(u * 17, v * 14, 2, 1642);
      const grain = hash2(x, y, 813) - 0.5;
      const deposit = smoothstep(0.43, 0.76, cloud + (pitting - 0.5) * 0.22);
      const dust = deposit * (0.19 + 0.27 * sidewall + 0.26 * cut) * (1 - liner);
      const value = 58 + 5 * sidewall - 18 * cut - 17 * liner + (pitting - 0.5) * 7 + grain * 4;
      const i = (y * WIDTH + x) * 4;
      color.data[i] = lerp(value, 111, dust);
      color.data[i + 1] = lerp(value - 1, 101, dust);
      color.data[i + 2] = lerp(value - 3, 84, dust);
      const surface = 138 + ring * 34 - cut * 81 + (pitting - 0.5) * 5 + grain * 2;
      const matte = 219 + deposit * 21 + cut * 9 + liner * 8;
      height.data[i] = height.data[i + 1] = height.data[i + 2] = surface;
      rough.data[i] = rough.data[i + 1] = rough.data[i + 2] = matte;
      color.data[i + 3] = height.data[i + 3] = rough.data[i + 3] = 255;
    }
  }

  albedo.putImageData(color, 0, 0);
  relief.putImageData(height, 0, 0);
  roughness.putImageData(rough, 0, 0);
  lettering(albedo, 'rgba(94,90,82,0.38)');
  lettering(relief, 'rgb(172,172,172)');
  return {
    map: reg(textureFromCanvas(albedo.canvas, { aniso })),
    normalMap: reg(normalFromHeightCanvas(relief.canvas, 2.7, aniso, true)),
    roughnessMap: reg(textureFromCanvas(roughness.canvas, { srgb: false, aniso })),
  };
}
