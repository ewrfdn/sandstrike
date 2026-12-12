/**
 * SANDSTRIKE // P1 grass — procedural tuft geometry.
 *
 * A tuft is a small cluster of tapered, curved, slightly twisted blades sharing one
 * instance transform. Instancing tufts (instead of single blades) keeps the instance
 * buffer tiny (~20 B/tuft) while still giving the near field real per-blade silhouettes.
 *
 * Each blade is a shallow "V" fold (3 vertices per row): two angled faces, so a blade
 * still shows a lit surface when seen edge-on instead of collapsing into a 1-pixel
 * wire. A per-blade twist rotates the fold along the height so the light catches
 * different faces down the blade and the field does not read as a field of spikes.
 *
 * Near tuft: 9 blades x 3 segments x 4 tris = 108 tris. The far variant stays flat /
 * cheap (4 blades x 2 segments = 16 tris) because at 15 m+ only the silhouette reads.
 *
 * Geometry is authored in metres with the root on y = 0. Every vertex carries an
 * `aWind` pair (per-blade phase 0..1, flex 0..1) so the vertex shader can bend each
 * blade independently with zero CPU work.
 */
import * as THREE from 'three';
import { makeRNG } from '../../../../utils.js';

const TAU = Math.PI * 2;

/**
 * @param {object} options
 * @param {number} [options.blades=9]
 * @param {number} [options.segments=3]     height segments (tris per blade = segments * 4 when folded)
 * @param {number} [options.seed=1]
 * @param {number} [options.spread=0.2]     root disc radius (m)
 * @param {number} [options.heightMin=0.45]
 * @param {number} [options.heightMax=0.85]
 * @param {number} [options.width=0.06]     base blade width (m)
 * @param {number} [options.fold=0.32]      0 = flat blade, 1 = deep V
 * @returns {THREE.BufferGeometry}
 */
export function createTuftGeometry({
  blades = 9,
  segments = 3,
  seed = 1,
  spread = 0.2,
  heightMin = 0.45,
  heightMax = 0.85,
  width = 0.06,
  fold = 0.32,
} = {}) {
  const rng = makeRNG(seed);
  const folded = fold > 0.01;
  const columns = folded ? 3 : 2;
  const positions = [];
  const normals = [];
  const uvs = [];
  const winds = [];
  const indices = [];
  let base = 0;

  for (let b = 0; b < blades; b++) {
    const rootAngle = rng() * TAU;
    const rootRadius = Math.sqrt(rng()) * spread;
    const rootX = Math.cos(rootAngle) * rootRadius;
    const rootZ = Math.sin(rootAngle) * rootRadius;

    const height = heightMin + rng() * (heightMax - heightMin);
    const yaw = rng() * TAU;
    const leanDir = yaw + (rng() - 0.5) * 0.8;
    const lean = 0.12 + rng() * 0.55; // radians of total bend at the tip
    const bladeWidth = width * (0.72 + rng() * 0.55);
    const curl = (rng() - 0.5) * 0.35;
    const twist = (rng() - 0.5) * 0.7; // radians, accumulate over the blade height
    const phase = rng();
    const flex = 0.55 + rng() * 0.45;

    const lx = Math.cos(leanDir);
    const lz = Math.sin(leanDir);
    const wx = -lz;
    const wz = lx;

    // Flat surface normal (perpendicular to the lean direction), tilted by the
    // bend so the tip catches the light differently from the root.
    const fnx = lx;
    const fnz = lz;

    const foldTilt = Math.atan2(fold * 0.5, 0.5) * 0.85;
    const ny = 0.25 + rng() * 0.2;

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const bend = lean * height * t * t;
      const cx = rootX + lx * bend * 0.9 + wx * curl * height * t * t * 0.15;
      const cz = rootZ + lz * bend * 0.9 + wz * curl * height * t * t * 0.15;
      const cy = height * t;
      const halfW = Math.max(0.0016, bladeWidth * 0.5 * (1 - 0.62 * t));
      const ridge = halfW * fold;

      // Twist the blade's width axis (and its surface normal) along the height.
      const ang = twist * t;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const wtx = wx * ca - wz * sa;
      const wtz = wx * sa + wz * ca;
      const ftx = fnx * ca - fnz * sa;
      const ftz = fnx * sa + fnz * ca;
      const nLen = Math.hypot(ftx, ny, ftz) || 1;

      const cosA = Math.cos(foldTilt);
      const sinA = Math.sin(foldTilt);

      if (folded) {
        // left face normal: rotate the blade normal towards the left edge
        const lnx = ftx * cosA + wtx * sinA;
        const lnz = ftz * cosA + wtz * sinA;
        // right face normal: mirrored
        const rnx = ftx * cosA - wtx * sinA;
        const rnz = ftz * cosA - wtz * sinA;
        const ll = Math.hypot(lnx, ny, lnz) || 1;
        const rl = Math.hypot(rnx, ny, rnz) || 1;

        for (let j = 0; j < 3; j++) {
          const s = j - 1; // -1, 0, 1
          const px = cx + wtx * halfW * s + ftx * (j === 1 ? ridge : 0);
          const pz = cz + wtz * halfW * s + ftz * (j === 1 ? ridge : 0);
          positions.push(px, cy, pz);
          if (j === 0) normals.push(lnx / ll, ny / ll, lnz / ll);
          else if (j === 2) normals.push(rnx / rl, ny / rl, rnz / rl);
          else normals.push(ftx / nLen, ny / nLen, ftz / nLen);
          uvs.push(j * 0.5, t);
          winds.push(phase, flex);
        }
      } else {
        for (let j = 0; j < 2; j++) {
          const s = j === 0 ? -1 : 1;
          positions.push(cx + wtx * halfW * s, cy, cz + wtz * halfW * s);
          normals.push(ftx / nLen, ny / nLen, ftz / nLen);
          uvs.push(j, t);
          winds.push(phase, flex);
        }
      }
    }

    for (let i = 0; i < segments; i++) {
      const a = base + i * columns;
      const c = a + columns;
      if (folded) {
        indices.push(a, a + 1, c, a + 1, c + 1, c);
        indices.push(a + 1, a + 2, c + 1, a + 2, c + 2, c + 1);
      } else {
        indices.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
    base += (segments + 1) * columns;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('aWind', new THREE.Float32BufferAttribute(winds, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  geometry.name = `grass-tuft-${blades}x${segments}${folded ? '-fold' : ''}`;
  return geometry;
}

/** Near-field tuft: 9 folded, twisted blades, 3 segments (108 tris). */
export function createNearTuftGeometry(seed = 911) {
  return createTuftGeometry({ blades: 9, segments: 2, seed, spread: 0.2, width: 0.062, fold: 0.34 });
}

/** Mid/far tuft: 4 flat blades, 2 segments (16 tris). */
export function createFarTuftGeometry(seed = 733) {
  return createTuftGeometry({
    blades: 4,
    segments: 2,
    seed,
    spread: 0.24,
    width: 0.07,
    heightMin: 0.42,
    heightMax: 0.78,
    fold: 0,
  });
}

export default createTuftGeometry;

