import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TAU, matrixFor, boxGeometryWorldUV } from '../core.js';
import { cylGeo, latheGeo, plateGeo, rodGeo, torusGeo, tubeGeo } from './detail.js';
import { hash2, tileFbm } from '../../textures/core.js';

export const meta = { id: 'truck', kind: 'world', group: 'hero', label: '卡车 · CARGO TRUCK' };

const OLIVE = 0x576146;
const OLIVE_DARK = 0x49523d;
const FRAME = 0x383a36;
const BLACK = 0x222524;
const STEEL = 0x74756a;
const RUBBER = 0x232625;
const LEATHER = 0x6b5943;
const RUST = 0x634f43;
const WEBBING = 0x796244;
const axles = [2.52, -1.59, -2.70];
const sides = [-1, 1];
const wheelY = 0.547;
const wheelZ = 1.16;
const identity = new THREE.Matrix4();
const lerp = THREE.MathUtils.lerp;
const paintSize = 256;
let paintPixels;

function makePaintPixels(size) {
  const pixels = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = i / size, v = j / size;
      const dust = tileFbm(u, v, 4, 761);
      const flake = tileFbm(u * 8, v * 8, 2, 819);
      const streak = tileFbm(u * 6, v, 3, 472);
      const grain = hash2(i, j, 597) - 0.5;
      const oxide = THREE.MathUtils.smoothstep(dust * 0.48 + flake * 0.52, 0.684, 0.752);
      const weather = 247 + (dust - 0.5) * 26 + (streak - 0.5) * 19 + grain * 11;
      const at = (j * size + i) * 4;
      pixels[at] = Math.min(255, lerp(weather, 193, oxide));
      pixels[at + 1] = Math.min(255, lerp(weather, 143, oxide));
      pixels[at + 2] = Math.min(255, lerp(weather, 107, oxide));
      pixels[at + 3] = 255;
    }
  }
  return pixels;
}

function makeMaterials() {
  paintPixels ??= makePaintPixels(paintSize);
  const map = new THREE.DataTexture(paintPixels, paintSize, paintSize);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const truckPaint = new THREE.MeshStandardMaterial({
    name: 'truckPaint', map, vertexColors: true, roughness: 0.67, metalness: 0.10,
    envMapIntensity: 0.85, side: THREE.DoubleSide,
  });
  truckPaint.addEventListener('dispose', () => map.dispose());
  const truckTrim = new THREE.MeshStandardMaterial({
    name: 'truckTrim', vertexColors: true, roughness: 0.72, metalness: 0.27, envMapIntensity: 0.80,
  });
  const truckTire = new THREE.MeshStandardMaterial({
    name: 'truckTire', vertexColors: true, roughness: 0.91, envMapIntensity: 0.24,
  });
  const truckLens = new THREE.MeshStandardMaterial({
    name: 'truckLens', vertexColors: true, roughness: 0.28, metalness: 0.24, envMapIntensity: 1.12,
  });
  const truckGlass = new THREE.MeshStandardMaterial({
    name: 'truckGlass', color: 0x4e626e, roughness: 0.19, metalness: 0.36, envMapIntensity: 1.35,
    transparent: true, opacity: 0.56, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  });
  return { truckPaint, truckTrim, truckTire, truckLens, truckGlass };
}

/** Sample an open surface with separately controllable resolution in both directions. */
function surfaceGeo(columns, rows, sample, uvWidth, uvHeight, reverse = false) {
  const positions = [], uvs = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      positions.push(...sample(i / columns, j / rows));
      uvs.push(i / columns * uvWidth, j / rows * uvHeight);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i;
      const b = a + 1, d = a + columns + 1, c = d + 1;
      if (reverse) indices.push(a, d, b, b, d, c);
      else indices.push(a, b, d, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function roundedGeo(width, height, depth, radius) {
  const geo = new RoundedBoxGeometry(width, height, depth, 1, radius);
  const { uv } = geo.attributes;
  const faceSize = [[depth, height], [depth, height], [width, depth], [width, depth], [width, height], [width, height]];
  const faceVertices = uv.count / 6;
  for (let i = 0; i < uv.count; i++) {
    const [u, v] = faceSize[Math.floor(i / faceVertices)];
    uv.setXY(i, uv.getX(i) * u / 1.7, uv.getY(i) * v / 1.7);
  }
  return geo;
}

function partBox(w, h, d, radius) {
  if (radius >= 0.04) return roundedGeo(w, h, d, radius);
  if (radius > 0) {
    const bevel = Math.min(radius, w * 0.18, h * 0.18, d * 0.25);
    return plateGeo(w - 2 * bevel, h - 2 * bevel, d, { bevel, tile: 1.7 });
  }
  return boxGeometryWorldUV(w, h, d, 1.7);
}

function makeParts(ctx, base, materials) {
  const baseColor = new THREE.Color();
  const centroid = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  const dustColor = new THREE.Color(0x887a5e);

  function add(key, geo, tint, local = identity) {
    let uvOffset;
    if (tint !== undefined) {
      const pos = geo.attributes.position;
      const colors = new Float32Array(pos.count * 3);
      const color = new THREE.Color(tint);
      const paint = key === 'truckPaint';
      const rubber = key === 'truckTire';
      centroid.set(0, 0, 0);
      for (let i = 0; i < pos.count; i++) {
        vertex.fromBufferAttribute(pos, i).applyMatrix4(local);
        baseColor.copy(color);
        if (paint || rubber) {
          const lower = 1 - THREE.MathUtils.smoothstep(vertex.y, 0.08, rubber ? 0.84 : 1.68);
          const splash = 0.72 + 0.28 * Math.sin(vertex.x * 8.3 + vertex.z * 3.1);
          baseColor.lerp(dustColor, lower * splash * (rubber ? 0.044 : 0.23));
        }
        centroid.add(vertex);
        baseColor.toArray(colors, i * 3);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      if (paint) {
        centroid.multiplyScalar(1 / pos.count);
        uvOffset = [0.28 * centroid.x + 0.37 * centroid.y + 0.41 * centroid.z,
          0.33 * centroid.x - 0.42 * centroid.y + 0.22 * centroid.z];
      }
    }
    const lens = key === 'truckLens';
    const glass = key === 'truckGlass';
    ctx.batcher.add(key, geo, matrix.multiplyMatrices(base, local), {
      material: materials[key],
      uvOffset,
      surface: key === 'tarp' ? 'fabric' : 'metal',
      castShadow: !glass && !lens,
      collide: !lens,
    });
    geo.dispose();
  }

  const place = (key, geo, color, x, y, z, rx = 0, ry = 0, rz = 0) =>
    add(key, geo, color, matrixFor(x, y, z, rx, ry, rz));
  const box = (key, color, x, y, z, w, h, d, radius = 0) =>
    place(key, partBox(w, h, d, radius), color, x, y, z);
  const paint = (color, x, y, z, w, h, d, radius) => box('truckPaint', color, x, y, z, w, h, d, radius);
  const trim = (color, x, y, z, w, h, d, radius) => box('truckTrim', color, x, y, z, w, h, d, radius);
  const cyl = (key, color, x, y, z, top, bottom, length, radial, rx = 0, rz = 0) =>
    place(key, cylGeo(top, bottom, length, { radial }), color, x, y, z, rx, 0, rz);
  const rod = (key, color, a, b, radius, radial = 6) =>
    add(key, rodGeo(...a, ...b, radius, { radial }), color);
  const tube = (key, color, points, radius, segments, closed = false) =>
    add(key, tubeGeo(points.map((p) => new THREE.Vector3(...p)), radius, {
      tubularSeg: segments, radialSeg: 5, closed,
    }), color);

  function quad(key, color, a, b, c, d) {
    const sample = (u, v) => a.map((value, k) => lerp(lerp(value, b[k], u), lerp(d[k], c[k], u), v));
    const span = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    add(key, surfaceGeo(1, 1, sample, span(a, b) / 1.7, span(a, d) / 1.7), color);
  }

  return { add, place, box, paint, trim, cyl, rod, tube, quad };
}

function buildWheel(parts, x, y, z, steer, facing, detailed, scale = 1) {
  const { add } = parts;
  const mounting = matrixFor(x, y, z, Math.PI / 2, steer, 0, scale, scale, scale);
  const segments = detailed ? 32 : 24;
  const side = facing;
  const tire = [
    [0.30, -0.164], [0.418, -0.201], [0.479, -0.202], [0.518, -0.150], [0.526, -0.104],
    [0.526, 0.104], [0.518, 0.150], [0.479, 0.202], [0.418, 0.201], [0.30, 0.164],
  ];
  add('truckTire', latheGeo(tire, { segments }), RUBBER, mounting);

  const rim = [[0.322, 0.153], [0.321, 0.180], [0.294, 0.178], [0.274, 0.145],
    [0.246, 0.111], [0.137, 0.112], [0.105, 0.09], [0, 0.09]];
  const rimGeo = latheGeo(rim.map(([r, h]) => [r, h - 0.16]), { segments });
  if (side < 0) rimGeo.rotateX(Math.PI);
  rimGeo.translate(0, 0.16 * side, 0);
  add('truckPaint', rimGeo, OLIVE_DARK, mounting);
  add('truckTrim', cylGeo(0.308, 0.308, 0.16, { radial: segments }), FRAME, mounting);
  add('truckTrim', cylGeo(0.110, 0.124, 0.081, { radial: 14 }).translate(0, side * 0.135, 0), STEEL, mounting);
  add('truckTrim', cylGeo(0.079, 0.079, 0.021, { radial: 10 }).translate(0, side * 0.18, 0), FRAME, mounting);
  for (let i = 0; i < 8; i++) {
    const a = i * TAU / 8;
    const xx = Math.cos(a), zz = Math.sin(a);
    add('truckTrim', new THREE.CircleGeometry(0.038, 8).rotateX(-side * Math.PI / 2)
      .translate(0.211 * xx, 0.117 * side, 0.211 * zz), BLACK, mounting);
    add('truckTrim', cylGeo(0.023, 0.025, 0.025, { radial: 6 })
      .translate(0.145 * xx, 0.124 * side, 0.145 * zz), STEEL, mounting);
  }
  const lugCount = detailed ? 24 : 18;
  for (const row of sides) {
    for (let i = 0; i < lugCount; i++) {
      const a = (i + (row + 1) * 0.16) * TAU / lugCount;
      const lug = boxGeometryWorldUV(detailed ? 0.104 : 0.132, 0.126, 0.026)
        .rotateZ(row * 0.26).rotateY(Math.PI / 2 - a)
        .translate(Math.cos(a) * 0.528, row * 0.077, Math.sin(a) * 0.528);
      add('truckTire', lug, 0x242725, mounting);
    }
  }
}

function buildChassis(parts, detailed) {
  const { add, paint, trim, box, cyl, rod, tube } = parts;
  for (const side of sides) {
    const z = side * 0.62;
    trim(FRAME, -0.03, 0.843, z, 6.63, 0.240, 0.115);
    trim(STEEL, -0.03, 0.737, z, 6.63, 0.033, 0.156);
    trim(STEEL, -0.03, 0.950, z, 6.63, 0.030, 0.156);
  }
  for (const x of [-3.30, -2.24, -1.06, 0.37, 1.82, 3.20]) trim(FRAME, x, 0.85, 0, 0.13, 0.12, 1.27);
  for (const x of axles) {
    cyl('truckTrim', FRAME, x, wheelY, 0, 0.090, 0.090, 2.25, 10, Math.PI / 2);
    cyl('truckTrim', FRAME, x, wheelY, 0, 0.175, 0.146, 0.33, 12, Math.PI / 2);
    for (const side of sides) {
      const z = side * 0.67;
      for (const offset of [-0.38, 0.38]) trim(FRAME, x + offset, 0.73, z, 0.085, 0.23, 0.095);
      const leaf = (offset) => tube('truckTrim', RUST,
        [[x - 0.38, 0.653 + offset, z], [x, 0.564 + offset, z], [x + 0.38, 0.653 + offset, z]], 0.026, 6);
      leaf(0);
      if (detailed) leaf(-0.028);
      rod('truckTrim', STEEL, [x - 0.16, 0.59, z], [x + 0.04, 0.92, z], 0.039, 8);
      buildWheel(parts, x, wheelY, wheelZ * side, x > 0 ? 0.075 : 0, side, detailed);
    }
  }
  rod('truckTrim', FRAME, [-2.70, 0.57, 0], [0.68, 0.81, 0.08], 0.061, 8);
  rod('truckTrim', FRAME, [0.68, 0.81, 0.08], [2.50, 0.57, 0], 0.05, 8);

  // The front wings follow the tyre radius and the rear mudguards cover both axles.
  for (const side of sides) {
    const frontWing = (u, v, outerLip = false) => {
      const angle = lerp(2.76, 0.35, u);
      const radius = 0.652 + (outerLip ? -v * 0.081 : Math.sin(v * Math.PI) * 0.018);
      return [axles[0] + radius * Math.cos(angle), wheelY + radius * Math.sin(angle),
        side * (outerLip ? 1.445 - v * 0.013 : lerp(0.77, 1.445, v))];
    };
    add('truckPaint', surfaceGeo(14, 2, (u, v) => frontWing(u, v), 0.86, 0.42), OLIVE);
    add('truckPaint', surfaceGeo(14, 1, (u, v) => frontWing(u, v, true), 0.86, 0.061), OLIVE_DARK);
    rod('truckTrim', FRAME, [1.89, 0.77, side * 1.14], [1.91, 0.93, side * 0.84], 0.032);
    box('truckTire', RUBBER, 1.86, 0.55, side * 1.16, 0.045, 0.36, 0.43);

    const rearWing = (u, v, outerLip = false) => {
      const drop = 0.255 * Math.pow(Math.max(0, Math.abs(2 * u - 1) - 0.67) / 0.33, 1.8);
      return [lerp(-3.39, -0.88, u), 1.193 - drop - (outerLip ? 0.075 * v : 0),
        side * (outerLip ? 1.447 - 0.015 * v : lerp(0.84, 1.447, v))];
    };
    add('truckPaint', surfaceGeo(16, 1, (u, v) => rearWing(u, v), 1.48, 0.36), OLIVE);
    add('truckPaint', surfaceGeo(16, 1, (u, v) => rearWing(u, v, true), 1.48, 0.055), OLIVE_DARK);
    for (const x of [-3.26, -1.00]) trim(FRAME, x, 1.13, side * 1.10, 0.075, 0.14, 0.39);
    box('truckTire', RUBBER, -3.34, 0.62, side * 1.16, 0.048, 0.42, 0.43);
  }

  cyl('truckPaint', OLIVE_DARK, -0.59, 0.82, -0.91, 0.235, 0.235, 1.01, 16, 0, Math.PI / 2);
  for (const x of [-0.91, -0.27]) cyl('truckTrim', FRAME, x, 0.82, -0.91, 0.242, 0.242, 0.060, 16, 0, Math.PI / 2);
  cyl('truckTrim', STEEL, -0.24, 1.040, -0.99, 0.064, 0.071, 0.050, 10);
  paint(OLIVE_DARK, 0.03, 0.83, 0.93, 0.67, 0.43, 0.41, 0.048);
  trim(FRAME, 0.02, 0.87, 1.139, 0.60, 0.31, 0.023);
  trim(STEEL, 0.02, 0.929, 1.160, 0.11, 0.061, 0.038);
}

function buildCab(parts, detailed) {
  const { add, place, paint, trim, cyl, rod, tube, quad } = parts;
  const hood = roundedGeo(1.47, 0.75, 1.70, 0.145);
  const { position: pos, normal } = hood.attributes;
  const transformed = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const taper = (pos.getX(i) + 0.735) / 1.47;
    const scaleZ = 1 - taper * 0.15;
    const width = pos.getZ(i);
    pos.setY(i, pos.getY(i) - taper * 0.112);
    pos.setZ(i, width * scaleZ);
    transformed.fromBufferAttribute(normal, i);
    transformed.z /= scaleZ;
    transformed.x += (0.112 * transformed.y + width * 0.15 * transformed.z) / 1.47;
    transformed.normalize();
    normal.setXYZ(i, transformed.x, transformed.y, transformed.z);
  }
  place('truckPaint', hood, OLIVE, 2.64, 1.625, 0);
  paint(OLIVE, 2.03, 1.86, 0, 0.28, 0.30, 1.99, 0.070);
  paint(OLIVE_DARK, 3.310, 1.542, 0, 0.17, 0.66, 1.48, 0.073);
  trim(BLACK, 3.387, 1.558, 0, 0.046, 0.465, 0.99, 0.022);
  for (let i = 0; i < 10; i++) {
    trim(i % 3 === 0 ? STEEL : FRAME, 3.413, 1.555, (i - 4.5) * 0.087, 0.036, 0.397, 0.034);
  }
  trim(FRAME, 3.422, 1.540, 0, 0.030, 0.047, 0.89);
  paint(OLIVE_DARK, 3.511, 0.866, 0, 0.32, 0.255, 2.43, 0.060);
  trim(FRAME, 3.566, 0.770, 0, 0.17, 0.078, 2.12);
  trim(STEEL, 3.674, 0.862, 0, 0.022, 0.142, 0.36);
  trim(BLACK, 3.687, 0.862, 0, 0.008, 0.101, 0.30);
  for (const side of sides) {
    const z = side * 0.801;
    paint(OLIVE, 3.273, 1.438, z, 0.19, 0.44, 0.47, 0.063);
    cyl('truckTrim', BLACK, 3.358, 1.512, z, 0.161, 0.175, 0.073, 20, 0, -Math.PI / 2);
    cyl('truckLens', 0xded4af, 3.402, 1.512, z, 0.133, 0.149, 0.037, 20, 0, -Math.PI / 2);
    cyl('truckTrim', STEEL, 3.410, 1.512, z, 0.156, 0.156, 0.011, 20, 0, -Math.PI / 2);
    cyl('truckLens', 0xe6bf80, 3.422, 1.512, z, 0.133, 0.145, 0.02, 20, 0, -Math.PI / 2);
    trim(FRAME, 3.379, 1.219, z, 0.06, 0.12, 0.196, 0.025);
    trim(0xc27b32, 3.415, 1.219, z, 0.022, 0.081, 0.158, 0.009);
    place('truckTrim', torusGeo(0.080, 0.027, { tubularSeg: 12, radialSeg: 5 }), STEEL, 3.55, 0.674, side * 0.62);
    for (let i = 0; i < 6; i++) {
      const x = 2.35 + i * 0.074;
      trim(FRAME, x, 1.533, side * (0.816 - (x - 2.35) * 0.086), 0.030, 0.174, 0.021);
    }
    trim(STEEL, 2.35, 1.300, side * 0.850, 0.11, 0.068, 0.046);
    trim(FRAME, 2.46, 1.365, side * 0.840, 0.57, 0.022, 0.023);
  }

  // Separate sill, roof and pillars leave a real opening for each pane.
  paint(OLIVE_DARK, 1.16, 1.27, 0, 1.91, 0.22, 2.10, 0.070);
  paint(OLIVE, 1.075, 2.754, 0, 1.91, 0.245, 2.10, 0.118);
  trim(OLIVE_DARK, 1.080, 2.657, 0, 1.98, 0.044, 2.095, 0.016);
  const sidePoint = ([x, y], side) => [x, y, side * (1.07 - (y - 1.91) * 0.112)];
  const sideOuter = [[0.24, 1.92], [2.16, 1.92], [1.985, 2.674], [0.275, 2.674]];
  const sidePane = [[0.48, 2.025], [1.984, 2.025], [1.825, 2.587], [0.50, 2.587]];
  const frontOuter = [[2.16, 1.92, 1.07], [2.16, 1.92, -1.07], [1.986, 2.674, -0.984], [1.986, 2.674, 0.984]];
  const frontPane = [[2.138, 2.027, 0.907], [2.138, 2.027, -0.907], [2.009, 2.589, -0.83], [2.009, 2.589, 0.83]];
  const backOuter = [[0.24, 1.92, -1.07], [0.24, 1.92, 1.07], [0.275, 2.674, 0.984], [0.275, 2.674, -0.984]];
  const backPane = [[0.246, 2.075, -0.663], [0.246, 2.075, 0.663], [0.271, 2.544, 0.663], [0.271, 2.544, -0.663]];

  function glazing(outline, aperture) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quad('truckPaint', OLIVE, outline[i], outline[j], aperture[j], aperture[i]);
      rod('truckTrim', BLACK, aperture[i], aperture[j], 0.020);
    }
    quad('truckGlass', undefined, ...aperture);
  }

  glazing(frontOuter, frontPane);
  glazing(backOuter, backPane);
  rod('truckPaint', OLIVE_DARK, [2.144, 2.027, 0], [2.016, 2.589, 0], 0.032);
  paint(OLIVE_DARK, 0.248, 1.596, 0, 0.098, 0.65, 2.11, 0.025);
  for (const side of sides) {
    const z = side * 1.062;
    glazing(sideOuter.map((p) => sidePoint(p, side)), sidePane.map((p) => sidePoint(p, side)));
    paint(OLIVE_DARK, 1.201, 1.596, z * 0.968, 1.90, 0.657, 0.10, 0.047);
    paint(side === 1 ? OLIVE : 0x535d43, 1.139, 1.627, z, 1.65, 0.561, 0.105, 0.044);
    trim(OLIVE_DARK, 1.139, 1.413, z + side * 0.051, 1.51, 0.045, 0.028);
    trim(FRAME, 0.536, 1.803, z + side * 0.067, 0.20, 0.073, 0.047, 0.016);
    trim(STEEL, 0.533, 1.82, z + side * 0.091, 0.162, 0.022, 0.026);
    for (const y of [1.505, 1.810]) trim(FRAME, 1.951, y, z + side * 0.063, 0.117, 0.061, 0.054);
    rod('truckTrim', FRAME, [1.803, 2.581, side * 0.997], [1.935, 2.03, side * 1.059], 0.026);
    trim(FRAME, 1.174, 0.787, side * 1.11, 0.92, 0.115, 0.40, 0.031);
    for (const x of [0.81, 1.50]) trim(STEEL, x, 0.985, side * 1.07, 0.055, 0.34, 0.18);
    for (let i = 0; i < 6; i++) trim(STEEL, 0.82 + i * 0.14, 0.846, side * 1.16, 0.035, 0.022, 0.29);

    const mirrorZ = side * 1.372;
    tube('truckTrim', FRAME, [[1.938, 2.096, side * 1.048], [2.01, 2.19, side * 1.23],
      [2.005, 2.35, mirrorZ], [1.954, 2.53, side * 1.22], [1.900, 2.545, side * 1.01]], 0.023, 12);
    trim(FRAME, 1.998, 2.362, mirrorZ, 0.091, 0.277, 0.165, 0.035);
    trim(0x8d9a98, 1.949, 2.362, mirrorZ, 0.020, 0.224, 0.128, 0.008);
    rod('truckTrim', BLACK, [2.154, 2.048, side * 0.431], [2.113, 2.225, side * 0.641], 0.011);
    rod('truckTrim', BLACK, [2.129, 2.155, side * 0.774], [2.097, 2.295, side * 0.508], 0.012);
    trim(LEATHER, 0.833, 1.591, side * 0.46, 0.46, 0.13, 0.63, 0.048);
    trim(LEATHER, 0.65, 1.88, side * 0.46, 0.16, 0.55, 0.62, 0.068);
  }
  trim(FRAME, 1.900, 1.964, 0, 0.27, 0.183, 1.86, 0.053);
  const steerZ = 0.47;
  rod('truckTrim', STEEL, [1.86, 1.92, steerZ], [1.545, 2.099, steerZ], 0.029);
  const steeringWheel = torusGeo(0.195, 0.022, { tubularSeg: detailed ? 22 : 16, radialSeg: 5 })
    .rotateY(Math.PI / 2).rotateZ(-0.51);
  place('truckTrim', steeringWheel, BLACK, 1.54, 2.09, steerZ);
  rod('truckTrim', BLACK, [1.54, 2.09, steerZ - 0.18], [1.54, 2.09, steerZ + 0.18], 0.018);
  rod('truckTrim', STEEL, [1.232, 1.385, 0], [1.31, 1.83, 0.055], 0.021);
  cyl('truckTrim', BLACK, 1.31, 1.836, 0.055, 0.038, 0.034, 0.044, 8);

  for (const z of [-0.58, 0, 0.58]) {
    trim(FRAME, 1.78, 2.845, z, 0.15, 0.063, 0.11, 0.025);
    trim(0xc28643, 1.853, 2.849, z, 0.025, 0.040, 0.08, 0.01);
  }
  tube('truckTrim', RUST, [[1.26, 0.79, -0.48], [0.29, 0.77, -0.77], [0.094, 0.95, -1.010],
    [0.094, 2.47, -1.010], [0.092, 2.824, -1.010], [0.042, 2.935, -1.004]], 0.061, 20);
  cyl('truckTrim', FRAME, 0.094, 1.80, -1.005, 0.095, 0.095, 0.88, 10);
  for (const y of [1.51, 2.16]) trim(STEEL, 0.147, y, -1.007, 0.22, 0.085, 0.212);
  cyl('truckTrim', FRAME, 1.817, 2.823, 0.69, 0.040, 0.050, 0.109, 9);
  rod('truckTrim', STEEL, [1.818, 2.870, 0.69], [1.60, 3.898, 0.704], 0.009);
}

function buildCargo(parts, detailed) {
  const { add, paint, trim, box, rod, tube, cyl } = parts;
  paint(OLIVE_DARK, -1.965, 1.275, 0, 3.35, 0.193, 2.35, 0.057);
  for (const side of sides) {
    const z = side * 1.112;
    paint(OLIVE_DARK, -1.949, 1.663, z, 3.30, 0.585, 0.13, 0.029);
    paint(OLIVE, -1.948, 1.932, z, 3.35, 0.116, 0.19, 0.029);
    trim(FRAME, -1.950, 1.363, z, 3.36, 0.092, 0.178, 0.020);
    for (let i = 0; i < 4; i++) {
      const x = -0.766 - i * 0.790;
      paint(i === 2 ? 0x535941 : OLIVE, x, 1.654, z + side * 0.062, 0.704, 0.422, 0.062, 0.025);
      paint(OLIVE_DARK, x, 1.585, z + side * 0.102, 0.594, 0.048, 0.034, 0.014);
    }
    for (const x of [-0.348, -1.153, -1.947, -2.737, -3.552]) {
      paint(OLIVE_DARK, x, 1.64, z + side * 0.075, 0.099, 0.599, 0.106, 0.027);
      trim(STEEL, x, 1.445, z + side * 0.138, 0.058, 0.060, 0.025);
    }
    for (const x of [-0.91, -2.68]) trim(FRAME, x, 1.233, side * 0.95, 0.11, 0.30, 0.22);
  }

  paint(OLIVE_DARK, -0.327, 1.70, 0, 0.141, 0.633, 2.20, 0.033);
  paint(OLIVE, -3.601, 1.665, 0, 0.131, 0.593, 2.22, 0.032);
  paint(OLIVE_DARK, -3.673, 1.655, 0, 0.067, 0.31, 1.78, 0.027);
  paint(OLIVE_DARK, -3.64, 1.932, 0, 0.13, 0.11, 2.35, 0.025);
  trim(FRAME, -3.544, 0.823, 0, 0.30, 0.214, 2.35, 0.043);
  trim(STEEL, -3.69, 0.824, 0, 0.043, 0.15, 0.62, 0.015);
  for (const side of sides) {
    const z = side * 0.95;
    trim(FRAME, -3.667, 1.797, z, 0.100, 0.158, 0.079);
    trim(STEEL, -3.718, 1.805, z, 0.059, 0.065, 0.128);
    cyl('truckTrim', STEEL, -3.678, 1.393, z * 0.81, 0.054, 0.054, 0.162, 10, Math.PI / 2);
    trim(FRAME, -3.627, 1.094, z, 0.162, 0.19, 0.29, 0.029);
    box('truckLens', 0x9b3128, -3.719, 1.110, z, 0.043, 0.131, 0.135, 0.018);
    box('truckLens', 0xb37136, -3.713, 1.110, z + side * 0.103, 0.040, 0.131, 0.058, 0.013);
  }
  buildWheel(parts, -0.012, 1.863, 0, -Math.PI / 2, 1, detailed, 0.83);
  trim(STEEL, -0.260, 1.864, 0, 0.264, 0.117, 0.24);

  buildCanopy(parts, detailed);
}

// Half-section of the supported canvas from centreline to lower hem.
const canopySection = [[0, 2.632], [0.30, 2.623], [0.60, 2.593], [0.83, 2.532],
  [0.977, 2.442], [1.055, 2.305], [1.094, 2.114], [1.105, 1.955]];

function canopyPoint(u, v, lift = 0) {
  const lateral = v * 2 - 1;
  const f = Math.abs(lateral) * (canopySection.length - 1);
  const i = Math.min(Math.floor(f), canopySection.length - 2);
  const section = canopySection[i], next = canopySection[i + 1];
  const sag = Math.sin(u * Math.PI * 4) ** 2;
  const wrinkles = Math.sin(u * 76 + lateral * 13) * 0.011 + Math.sin(u * 43 - lateral * 21) * 0.009;
  const amount = Math.min(1, 0.52 + Math.abs(lateral));
  return [lerp(-3.563, -0.329, u),
    lerp(section[1], next[1], f - i) + (wrinkles - 0.059 * sag) * amount + lift * (1 - Math.abs(lateral)),
    Math.sign(lateral) * (lerp(section[0], next[0], f - i) - 0.021 * sag * amount + lift * Math.abs(lateral))];
}

function buildCanopy(parts, detailed) {
  const { add, rod, tube, trim, place } = parts;
  add('tarp', surfaceGeo(detailed ? 44 : 28, 14, (u, v) => canopyPoint(u, v), 2.06, 1.85, true));
  for (const u of [0, 1]) {
    const side = u === 0 ? -1 : 1;
    const panel = (s, t) => {
      const [x, y, z] = canopyPoint(u, s);
      const depth = 0.026 * Math.sin(t * Math.PI) * Math.cos(z * 9);
      return [x + depth * side, lerp(1.939, y, t), z];
    };
    add('tarp', surfaceGeo(14, 6, panel, 1.47, 0.61, u === 1));
    tube('truckTrim', WEBBING, Array.from({ length: 15 }, (_, j) => canopyPoint(u, j / 14, 0.011)), 0.013, 20);
  }
  for (const v of [0, 1]) {
    tube('truckTrim', WEBBING, Array.from({ length: 25 }, (_, i) => canopyPoint(i / 24, v, 0.011)), 0.019, 32);
  }
  for (const [i, u] of [0.00, 0.25, 0.50, 0.75, 1.00].entries()) {
    const seam = (w, v) => canopyPoint(THREE.MathUtils.clamp(u + (w - 0.5) * 0.012, 0, 1), v, 0.014);
    add('truckPaint', surfaceGeo(1, 14, seam, 0.035, 1.8, true), WEBBING);
    for (const side of sides) {
      const v = (side + 1) / 2;
      const [x, y, z] = canopyPoint(i === 0 ? 0.025 : i === 4 ? 0.975 : u, v, 0.023);
      trim(FRAME, x, 1.785, side * 1.244, 0.084, 0.046, 0.044);
      if (detailed) place('truckTrim', torusGeo(0.0275, 0.007, { tubularSeg: 8, radialSeg: 4 }), STEEL, x, y + 0.015, z);
      const forward = i < 2 ? 1 : -1;
      const anchorX = x + 0.076 * forward;
      rod('truckTrim', WEBBING, [x, y + 0.013, z], [anchorX, 1.777, side * 1.272], 0.013, 5);
      rod('truckTrim', WEBBING, [anchorX, 1.777, side * 1.272], [x + 0.022 * forward, 1.835, side * 1.252], 0.012, 5);
    }
  }
  const x = -3.586;
  for (const side of sides) {
    tube('truckTrim', WEBBING, [[x, 2.540, side * 0.60], [x - 0.013, 2.260, side * 0.632],
      [x - 0.015, 1.960, side * 0.64]], 0.014, 9);
  }
  trim(WEBBING, x - 0.018, 1.968, 0, 0.066, 0.045, 1.33, 0.019);
}

export function build(ctx) {
  buildWorld(ctx);
}

export function buildWorld(ctx) {
  const { x, z, yaw = 0 } = ctx.data.layout.hero.truck;
  const base = matrixFor(x, 0, z, 0, yaw, 0);
  const materials = makeMaterials();
  ctx.materialsCustom?.push(...Object.values(materials));
  const parts = makeParts(ctx, base, materials);
  const detailed = ctx.stage === true;
  buildChassis(parts, detailed);
  buildCab(parts, detailed);
  buildCargo(parts, detailed);

  const tracks = new THREE.Vector3(-0.09, 0.03, 0).applyMatrix4(base);
  const oil = new THREE.Vector3(1.88, 0.032, 0.26).applyMatrix4(base);
  ctx.req.decals.push({ x: tracks.x, y: tracks.y, z: tracks.z,
    rx: -Math.PI / 2, ry: yaw + Math.PI / 2, cell: 'tracks', w: 5.6, h: 5.85 });
  ctx.req.decals.push({ x: oil.x, y: oil.y, z: oil.z,
    rx: -Math.PI / 2, ry: yaw, cell: 'oil', w: 1.20, h: 0.88 });
}
