/**
 * Rainforest sedge tuft. Several small crowns share a footprint, each with
 * independently bent blades and a few dry lower leaves or seed stalks.
 */
import * as THREE from 'three';
import { makeInstanced, TAU } from '../../core.js';
import { makeRNG } from '../../../utils.js';
import { addBlade, mergeParts } from './understory-detail.js';

export const meta = { id: 'grass-tuft', kind: 'world', group: 'flora', label: '雨林草簇 · GRASS TUFT' };

const GREEN = [0x70935a, 0x829b58, 0x7da05f, 0x93a768, 0x698f5e].map(hex => new THREE.Color(hex));
const STRAW = [0x8d7751, 0xa48f62, 0xb8a172].map(hex => new THREE.Color(hex));

export function build(ctx) {
  buildTufts(ctx, [{ x: 0, y: 0, z: 0, ry: 0.3, s: 1 }], true);
}

export function buildWorld(ctx) {
  const items = (ctx.data.layout.island?.grassTufts ?? []).map(p => ({
    x: p.x, y: p.y ?? 0, z: p.z, rx: p.rx, ry: p.ry, rz: p.rz, s: p.s,
  }));
  buildTufts(ctx, items, ctx.stage === true);
}

function addCrown(blades, rng, x, z, size, count, steps) {
  for (let i = 0; i < count; i++) {
    const a = i * 2.39996 + (rng() - 0.5) * 0.8;
    const outward = i / count;
    const length = (0.15 + 0.37 * outward + rng() * 0.13) * size;
    const rise = (0.74 - 0.62 * outward + (rng() - 0.5) * 0.20) * size;
    const bend = (1.28 + rng() * 0.8) * (0.82 + outward * 0.27);
    const root = 0.012 + rng() * 0.10;
    addBlade(blades, x + Math.cos(a) * root, -0.012, z - Math.sin(a) * root, a, {
      length, width: (0.023 + rng() * 0.036) * size, lift: bend + rise / length, bend,
      color: GREEN[Math.floor(rng() * GREEN.length)], roll: (rng() - 0.5) * 1.1,
      twist: (rng() - 0.5) * 1.6, sweep: (rng() - 0.5) * 2.1, fold: 0.45, belly: 0.36 + outward * 0.08,
      steps,
    });
  }

  for (let i = 0; i < 5; i++) {
    const a = rng() * TAU;
    const color = STRAW[i % STRAW.length];
    addBlade(blades, x + Math.cos(a) * 0.045, -0.004, z - Math.sin(a) * 0.045, a, {
      length: (0.21 + rng() * 0.23) * size, width: (0.016 + rng() * 0.016) * size,
      lift: 0.89 + rng() * 0.42, bend: 0.88, roll: (rng() - 0.5) * 1.8,
      twist: (rng() - 0.5) * 2.0, sweep: (rng() - 0.5) * 1.8, color, steps: 4,
    });
  }
}

function addPanicle(blades, rng, x, z, yaw, height) {
  const length = 0.14 + rng() * 0.17;
  const bend = 0.88;
  const lift = height / length + bend;
  addBlade(blades, x, -0.012, z, yaw, { length, width: 0.009, lift, bend, color: GREEN[1], steps: 4 });
  for (let i = 0; i < 6; i++) {
    const t = 0.82 + i * 0.033;
    const a = yaw + i * 2.4;
    const rachisX = x + Math.cos(yaw) * length * t;
    const rachisY = length * t * (lift - bend * t) - 0.012;
    const rachisZ = z - Math.sin(yaw) * length * t;
    addBlade(blades, rachisX, rachisY, rachisZ, a, {
      length: 0.015 + (1 - t) * 0.15, width: 0.005 + rng() * 0.004, lift: 0.68 + rng() * 0.56,
      bend: 0.24, color: STRAW[i % STRAW.length], roll: (rng() - 0.5) * 1.18, steps: 2,
    });
  }
}

function buildTufts(ctx, items, preview) {
  if (!items.length) return;
  const rng = makeRNG(8821);
  const blades = [];
  const scale = ctx.quality === 'lowest' ? 0.61 : ctx.quality === 'low' ? 0.79 : 1;
  const crowns = [[-0.12, -0.05, 1], [0.17, -0.08, 0.83], [0.03, 0.19, 0.68]];
  for (const [x, z, size] of crowns) {
    const count = Math.round((preview ? 28 : 22) * scale * size);
    addCrown(blades, rng, x, z, size, count, preview ? 6 : 4);
  }
  const panicles = preview ? 4 : 3;
  for (let i = 0; i < panicles; i++) {
    const [x, z] = crowns[i % crowns.length];
    addPanicle(blades, rng, x, z, rng() * TAU, 0.66 + rng() * 0.23);
  }
  makeInstanced(ctx, mergeParts(blades), ctx.materials.understoryBlade, items, 'grass-tuft-blades', 'fabric', {
    seed: 811,
    castShadow: false,
    collide: false,
  });
}
