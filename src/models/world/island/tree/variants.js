/**
 * Dimensions for the four seeded island broadleaf trees, in metres.
 * Limb targets are relative to the base: angle, spread and height.
 * The outer limbs leave the bole first; the ascending leaders form the upper crown.
 */
const LIMBS = [
  { at: 0.44, az: 3.14, spread: 5.85, height: 6.25, radius: 0.295 },
  { at: 0.51, az: 0.10, spread: 6.15, height: 6.65, radius: 0.255 },
  { at: 0.54, az: 1.88, spread: 4.75, height: 6.60, radius: 0.195 },
  { at: 0.60, az: 4.72, spread: 4.85, height: 7.40, radius: 0.218 },
  { at: 0.64, az: 2.71, spread: 5.17, height: 10.46, radius: 0.225 },
  { at: 0.72, az: 5.76, spread: 5.06, height: 10.61, radius: 0.206 },
  { at: 0.79, az: 0.91, spread: 4.30, height: 11.12, radius: 0.197 },
  { at: 0.88, az: 3.99, spread: 4.13, height: 11.21, radius: 0.168 },
];

const BASE = {
  trunkH: 5.65,
  trunkRadius: 0.47,
  trunk: { bump: 0.055, flare: 0.25, roots: 5, flareH: 0.14, flute: 0.027, fluteN: 7, seed: 3 },
  limbs: LIMBS,
  spread: 1,
  height: 1,
  turn: 0,
  lean: 0.48,
  leadAz: 1.2,
  rootReach: 1.13,
};

export const TREE_VARIANTS = Object.freeze([
  { ...BASE, id: 'giant-0', seed: 0x4a17 },
  { ...BASE, id: 'giant-1', seed: 0x51ab, spread: 1.04, height: 0.93, turn: 1.1, lean: 0.61, leadAz: 3.7 },
  { ...BASE, id: 'giant-2', seed: 0x6d2f, spread: 0.85, height: 1.07, turn: 2.2, lean: 0.29, leadAz: 2.4 },
  { ...BASE, id: 'giant-3', seed: 0x2f83, spread: 0.98, height: 0.99, turn: 4.3, lean: 0.77, leadAz: 5.1 },
]);
