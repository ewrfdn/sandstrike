/**
 * outpost-07 / test-range -- golden-hour material look.
 *
 * The shared material library (`shared/materials.js`) is built fresh for every world,
 * so the desert map can retune a few surfaces here without touching the island set:
 *
 *   - sand: the big horizontal floor was mirroring the (now blue) sky through its env
 *     reflection and reading lavender-grey; it gets a warm albedo tint and a weaker
 *     env term so lit sand stays peach-cream and only the shadows go cool.
 *   - adobe / stone / skyline: subtle warm sandstone tint and reduced sky-blue env glare;
 *     distant adobeDark skyline lifted from dark chocolate to dusty tan so minarets
 *     and outer silhouettes sit softly in the golden-hour haze.
 *   - jute sandbags / sacks: neutralised from dark olive toward warm khaki canvas.
 *   - fire-ring + rubble stones: lifted from volcanic charcoal toward weathered sandstone.
 *   - crates / wood: warmer sun-baked pine & timber, keeping shadow grain readable.
 *   - sheet metal roofs: reduced envMapIntensity so flat roofs don't mirror zenith blue.
 *
 * Values are colour multipliers on top of the textures (`>1` is intentional: the
 * diffuse uniform is linear and unclamped).
 */

const LOOK = Object.freeze({
  sand: { color: [1.06, 0.98, 0.90], envMapIntensity: 0.20 },
  sandDune: { envMapIntensity: 0.18 },
  sandDark: { envMapIntensity: 0.16 },
  paving: { envMapIntensity: 0.18 },
  adobe: { color: [1.04, 0.98, 0.90], envMapIntensity: 0.28 },
  adobeLight: { color: [1.03, 0.98, 0.91], envMapIntensity: 0.30 },
  // distant skyline silhouettes: dusty sandstone instead of dark brown cutouts
  adobeDark: { set: [0.68, 0.54, 0.40], envMapIntensity: 0.20 },
  stone: { color: [1.05, 0.99, 0.91], envMapIntensity: 0.30 },
  stoneDark: { color: [1.04, 0.99, 0.92], envMapIntensity: 0.26 },
  rock: { set: [0.78, 0.62, 0.46], envMapIntensity: 0.22 },
  // absolute colour: the jute albedo is strongly yellow, so neutralise it (more blue gain)
  sandbag: { set: [1.46, 1.33, 1.22], envMapIntensity: 0.10 },
  rubbleStone: { color: [1.55, 1.45, 1.32], envMapIntensity: 0.14 },
  crate: { color: [1.18, 1.06, 0.92], envMapIntensity: 0.30 },
  wood: { color: [1.14, 1.04, 0.92], envMapIntensity: 0.28 },
  woodDark: { color: [1.16, 1.07, 0.96], envMapIntensity: 0.24 },
  sheet: { color: [1.06, 0.98, 0.88], envMapIntensity: 0.22 },
});

/**
 * Apply the desert look to `ctx.materials` (call before any geometry is built).
 * @param {object} ctx world build context
 */
export function applyOutpostLook(ctx) {
  const M = ctx?.materials;
  if (!M) return;
  for (const [key, tune] of Object.entries(LOOK)) {
    const mat = M[key];
    if (!mat) continue;
    if (tune.set && mat.color) mat.color.setRGB(tune.set[0], tune.set[1], tune.set[2]);
    if (tune.color && mat.color) {
      const [r, g, b] = tune.color;
      mat.color.setRGB(mat.color.r * r, mat.color.g * g, mat.color.b * b);
    }
    if (typeof tune.envMapIntensity === 'number' && 'envMapIntensity' in mat) {
      mat.envMapIntensity = tune.envMapIntensity;
    }
    mat.needsUpdate = true;
  }
}

export default applyOutpostLook;
