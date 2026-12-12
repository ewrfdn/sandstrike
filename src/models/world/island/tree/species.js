import * as THREE from 'three';
import { indexAtPd, makeBranch, sampleBranch } from './skeleton.js';
import { intRange, range } from './rng-noise.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

function polar(az, spread, y) {
  return new THREE.Vector3(Math.cos(az) * spread, y, Math.sin(az) * spread);
}

/** Sample an organic taper at the same spacing used by the bark sweeps. */
function branchCurve(knots, spacing, baseRadius, tipRadius, taper) {
  const curve = new THREE.CatmullRomCurve3(knots);
  const steps = Math.max(2, Math.ceil(curve.getLength() / spacing));
  return {
    pts: curve.getSpacedPoints(steps),
    rads: Array.from({ length: steps + 1 }, (_, i) =>
      tipRadius + (baseRadius - tipRadius) * (1 - i / steps) ** taper),
  };
}

function fork(rng, parent, at, tip, kind, baseRadius, tipRadius, spacing) {
  const { p, T, pd, r } = sampleBranch(parent, at);
  const span = p.distanceTo(tip);
  const dir = tip.clone().sub(p).normalize();
  const flank = new THREE.Vector3().crossVectors(dir, UP).normalize();
  const bend = span * range(rng, -0.18, 0.18);
  const shoulder = p.clone().lerp(tip, 0.26)
    .addScaledVector(T, span * 0.10)
    .addScaledVector(flank, bend);
  shoulder.y -= span * range(rng, 0.09, 0.19);
  shoulder.y = Math.max(p.y - 0.16, shoulder.y);
  const elbow = p.clone().lerp(tip, 0.67).addScaledVector(flank, -bend * 0.5);
  elbow.y += span * range(rng, -0.08, 0.12);

  const curve = branchCurve([p, shoulder, elbow, tip], spacing, Math.min(baseRadius, r * 0.92), tipRadius, 1.27);
  return makeBranch(curve, { parent, attachIdx: indexAtPd(parent, pd), kind });
}

function makeRoots(rng, reach) {
  const start = rng() * TAU;
  return Array.from({ length: 5 }, (_, i) => ({
    az: start + i * TAU / 5 + range(rng, -0.20, 0.20),
    curve: range(rng, -0.30, 0.30),
    out: reach * range(rng, 0.64, 1.38),
    h: range(rng, 0.33, 0.68),
    thick: range(rng, 0.16, 0.27),
  }));
}

/** Build the woody scaffold before choosing foliage density so every LOD shares its silhouette. */
export function genIslandGiant(rng, spec) {
  const lean = spec.lean;
  const az = spec.leadAz;
  const h = spec.trunkH * spec.height;
  const trunk = makeBranch(branchCurve([
    polar(az, 0, -0.25),
    polar(az - 0.90, lean * 0.15, h * 0.25),
    polar(az + 0.45, lean * 0.55, h * 0.51),
    polar(az + 0.90, lean * 1.03, h * 0.77),
    polar(az + 0.25, lean * 1.31, h),
  ], 0.24, spec.trunkRadius, 0.155, 0.8), { level: 0, kind: 'trunk' });

  const limbs = spec.limbs.map((limb) => {
    const angle = limb.az + spec.turn + range(rng, -0.19, 0.19);
    const spread = limb.spread * spec.spread * range(rng, 0.91, 1.10);
    const y = limb.height * spec.height + range(rng, -0.33, 0.27);
    return fork(rng, trunk, limb.at, polar(angle, spread, y), 'limb', limb.radius, 0.027, 0.35);
  });
  const leader = polar(az - 0.21, lean + range(rng, 0.6, 1.15), 11.72 * spec.height);
  limbs.push(fork(rng, trunk, 0.97, leader, 'limb', 0.178, 0.023, 0.35));

  const secondary = [];
  const twigs = [];
  const clusters = [];
  for (const limb of limbs) {
    const outer = limb.pts.at(-1);
    const heading = Math.atan2(outer.z - limb.pts[0].z, outer.x - limb.pts[0].x);
    const count = intRange(rng, 4, 5);
    const firstSide = rng() < 0.5 ? -1 : 1;
    const terminals = [limb];
    for (let i = 0; i < count; i++) {
      const at = 0.36 + 0.55 * i / count + range(rng, -0.05, 0.05);
      const { p, r } = sampleBranch(limb, at);
      const side = (i % 2 === 0 ? firstSide : -firstSide);
      const dir = heading + side * range(rng, 0.68, 1.65);
      const spread = range(rng, 0.95, 2.24) * spec.spread;
      const rise = range(rng, -0.18, 2.35) * (1.1 - at * 0.34);
      const tip = polar(dir, spread, rise).add(p);
      const branch = fork(rng, limb, at, tip, 'branch', r * 0.69, 0.009, 0.26);
      terminals.push(branch);
      secondary.push(branch);
    }
    for (const branch of terminals) {
      const center = branch.pts.at(-1);
      const { T } = sampleBranch(branch, 0.92);
      const az = Math.atan2(T.z, T.x);
      const count = intRange(rng, 7, 10);
      const width = range(rng, 0.77, 1.47);
      const cluster = { shoots: [], shade: range(rng, 0.83, 1), hue: range(rng, 0.21, 0.78) };
      for (let i = 0; i < count; i++) {
        const at = 0.61 + 0.38 * (i + 0.5) / count;
        const a = az + (i / count - 0.5) * 4.65 + range(rng, -0.28, 0.28);
        const offset = polar(a, width * range(rng, 0.44, 1.14), range(rng, -0.57, 0.84));
        const tip = center.clone().add(offset);
        const twig = fork(rng, branch, at, tip, 'twig', width * 0.018, 0.003, 0.20);
        twigs.push(twig);
        cluster.shoots.push(twig);
      }
      clusters.push(cluster);
    }
  }

  return { trunk, limbs, secondary, twigs, clusters, roots: makeRoots(rng, spec.rootReach) };
}
