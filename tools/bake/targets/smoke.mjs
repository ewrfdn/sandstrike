/**
 * Smoke target — deterministic 256x256 RGBA reference texture.
 *
 * It exists so the bake pipeline, the manifest, the `--check` freshness logic
 * and the single-file data-URI inliner can be exercised end-to-end in P0,
 * before the real grass mask (P1) and tree impostor (P2) targets land.
 */
export const smokeTarget = {
  id: 'smoke',
  version: 1,
  outputs: ['smoke.png'],
  params: { size: 256, seed: 1337 },
  async build({ size = 256, seed = 1337 } = {}) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    const data = image.data;

    const hash2 = (x, y) => {
      let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ seed;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const noise = (x, y) => {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const xf = x - xi;
      const yf = y - yi;
      const u = xf * xf * (3 - 2 * xf);
      const v = yf * yf * (3 - 2 * yf);
      const a = hash2(xi, yi);
      const b = hash2(xi + 1, yi);
      const c = hash2(xi, yi + 1);
      const d = hash2(xi + 1, yi + 1);
      return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    };

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const nx = x / size;
        const ny = y / size;
        const n = noise(nx * 9.0, ny * 9.0) * 0.6 + noise(nx * 27.0 + 4.3, ny * 27.0 - 7.1) * 0.4;
        data[i] = Math.round(30 + n * 90);
        data[i + 1] = Math.round(50 + n * 150);
        data[i + 2] = Math.round(35 + n * 70);
        data[i + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return [{ name: 'smoke.png', mime: 'image/png', bytes }];
  },
};

export default smokeTarget;
