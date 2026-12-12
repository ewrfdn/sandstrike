import * as THREE from 'three';
import { clamp } from '../../../../utils.js';
import { canopyCellUV } from '../leaf-atlas.js';
import { BarkAccum, LeafAccum } from './meshers.js';
import { genIslandGiant } from './species.js';
import { sampleBranch } from './skeleton.js';
import { fbm3, makeRNG, range } from './rng-noise.js';

const UP = new THREE.Vector3(0, 1, 0);
const RECT = {
  sprig: canopyCellUV('sprig', 0.035),
  spray: canopyCellUV('spray', 0.035),
  pale: canopyCellUV('pale', 0.035),
  dry: canopyCellUV('dry', 0.035),
};

const sample = { p: new THREE.Vector3(), T: new THREE.Vector3(), r: 0, pd: 0 };
const x = new THREE.Vector3();
const y = new THREE.Vector3();
const z = new THREE.Vector3();
const side = new THREE.Vector3();
const center = new THREE.Vector3();

function woodColor(seed) {
  return (p, pd, n, out) => {
    const mottling = fbm3(p.x, p.y, p.z, seed, 1.22);
    const shade = 0.88 + 0.20 * mottling + 0.08 * n.y;
    const moss = Math.max(0, 1 - p.y / 1.4) * mottling * 0.18;
    out[0] = shade * (1 - moss * 0.45);
    out[1] = shade;
    out[2] = shade * (1 - moss);
  };
}

/**
 * Smaller sprays follow the real twig, from the tip back toward the fork.
 * Lower densities remove cards in that order. Per-twig seeds keep the surviving
 * sprays anchored in the same place across LODs.
 */
function addFoliage(leaves, tree, spec, density, cardScale, curveEvery) {
  let twigIndex = 0;
  for (const cluster of tree.clusters) {
    for (const twig of cluster.shoots) {
      const rng = makeRNG(spec.seed ^ Math.imul(++twigIndex, 0x9e3779b9));
      const fullness = range(rng, 0.72, 1.26);
      const count = Math.max(1, Math.round(8.5 * density * fullness));
      for (let i = 0; i < count; i++) {
        const at = clamp(1.02 - i * 0.066 + range(rng, -0.09, 0.04), 0.32, 1);
        sampleBranch(twig, at, sample);
        const sign = i % 2 === 0 ? -1 : 1;
        side.crossVectors(sample.T, UP).normalize();
        x.copy(sample.T).multiplyScalar(range(rng, 0.54, 0.9))
          .addScaledVector(side, sign * range(rng, 0.34, 0.89));
        x.y += range(rng, -0.52, 0.43);
        x.normalize();
        y.crossVectors(UP, x).normalize().applyAxisAngle(x, range(rng, -1.48, 1.48));
        z.crossVectors(x, y).normalize();

        const toss = rng();
        const cell = toss < 0.018 ? 'dry' : toss < 0.16 ? 'pale' : toss < 0.39 ? 'spray' : 'sprig';
        const w = range(rng, 0.59, 1.05) * (0.91 + 0.16 * at) * cardScale;
        const h = w * range(rng, 0.62, 0.88);
        // Align the stem in the atlas cell to its supporting twig.
        center.copy(sample.p).addScaledVector(x, w * 0.36).addScaledVector(y, h * 0.10);
        const ao = clamp(cluster.shade * range(rng, 0.72, 1.06) + 0.09 * at, 0.45, 1);
        const flex = clamp((sample.pd - 3) / 11, 0.18, 1) * (0.86 + 0.14 * at);
        const hue = clamp(cluster.hue + range(rng, -0.21, 0.21), 0, 1);
        const thickness = range(rng, 0.52, 0.89);
        const bend = range(rng, -0.09, 0.12) * w;
        const sag = (i + twigIndex) % curveEvery === 0 ? bend : 0;
        leaves.card(center, x, y, z, w, h, RECT[cell], ao, flex, hue, { sag, thickness });
      }
    }
  }
}

/** One tree, in two material buckets shared by the stage, editor and runtime LODs. */
export function buildTreeVariant(spec, { lod = 'stage', density = 1, cardScale = 1 } = {}) {
  const map = lod === 'map';
  const tree = genIslandGiant(makeRNG(spec.seed), spec);
  const wood = new BarkAccum(woodColor(spec.seed));
  const leaves = new LeafAccum();

  wood.addTrunk(tree.trunk, tree.roots, spec, map ? 2 : 1);
  for (const limb of tree.limbs) {
    wood.addBranch(limb, { radial: map ? 6 : 9, stride: map ? 2 : 1, tile: 1.3 });
  }
  for (const branch of tree.secondary) {
    wood.addBranch(branch, { radial: map ? 4 : 6, stride: map ? 2 : 1, tile: 1.2 });
  }
  for (const [index, twig] of tree.twigs.entries()) {
    if (map && index % 3) continue;
    wood.addBranch(twig, { radial: 3, stride: map ? 4 : 2, tile: 0.85 });
  }

  const curveEvery = map ? 4 : 1;
  addFoliage(leaves, tree, spec, density, cardScale, curveEvery);
  const woodGeo = wood.build('tree-wood');
  const leafGeo = leaves.build('tree-leaves');
  const woodTris = woodGeo.index.count / 3;
  const leafTris = leafGeo.attributes.position.count / 3;
  const bounds = woodGeo.boundingBox.clone().union(leafGeo.boundingBox);
  const size = bounds.getSize(new THREE.Vector3());
  return {
    wood: woodGeo,
    leaves: leafGeo,
    stats: {
      variant: spec.id,
      lod,
      density,
      cards: leaves.cards,
      woodTris,
      leafTris,
      tris: woodTris + leafTris,
      height: +size.y.toFixed(3),
      crownX: +size.x.toFixed(3),
      crownZ: +size.z.toFixed(3),
      minY: +bounds.min.y.toFixed(3),
      pads: tree.clusters.length,
      branches: 1 + tree.limbs.length + tree.secondary.length + tree.twigs.length,
    },
  };
}
