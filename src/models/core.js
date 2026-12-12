/**
 * SANDSTRIKE // 沙暴协议 — shared world-model core helpers.
 *
 * Geometry, batching, signage and cloth helpers, moved verbatim out of world.js so the
 * per-model modules under src/models/ can reuse them without importing world.js.
 * These helpers are pure: they only touch the `ctx` object they are handed.
 */
import * as THREE from 'three';
import { lerp, smoothstep, makeRNG, canvasTexture } from '../utils.js';
import { getFoliageDepthMaterial } from '../world/maps/island/foliage-fx.js';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

// ===========================================================================
// geometry helpers
// ===========================================================================

const _tmpMatrix = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpVec = new THREE.Vector3();
const _tmpScale = new THREE.Vector3(1, 1, 1);
const _yAxis = new THREE.Vector3(0, 1, 0);

/** Merge a list of (already transformed, non-indexed) BufferGeometries. */
function mergeGeometries(geos) {
  if (geos.length === 0) return null;
  let total = 0;
  let hasColor = false;
  for (const g of geos) {
    total += g.attributes.position.count;
    if (g.attributes.color) hasColor = true;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const col = hasColor ? new Float32Array(total * 3) : null;
  let off = 0;
  for (const g of geos) {
    const count = g.attributes.position.count;
    pos.set(g.attributes.position.array, off * 3);
    nor.set(g.attributes.normal.array, off * 3);
    if (g.attributes.uv) uvs.set(g.attributes.uv.array, off * 2);
    if (col) {
      if (g.attributes.color) col.set(g.attributes.color.array, off * 3);
      else col.fill(1, off * 3, (off + count) * 3);
    }
    off += count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  if (col) out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/** Box geometry whose UVs are scaled to world metres (tile = metres per texture tile). */
function boxGeometryWorldUV(w, h, d, tile = 1, uvScale = 1) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z (4 verts each)
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    const [fu, fv] = dims[f];
    for (let i = f * 4; i < f * 4 + 4; i++) {
      uv.setXY(i, (uv.getX(i) * fu) / tile * uvScale, (uv.getY(i) * fv) / tile * uvScale);
    }
  }
  return g;
}

/** Plane geometry with custom UV rect (for atlas decals) + optional world-scale UVs. */
function planeGeometry(w, h, { u0 = 0, v0 = 0, u1 = 1, v1 = 1, worldScale = 0 } = {}) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    minU = Math.min(minU, uv.getX(i));
    maxU = Math.max(maxU, uv.getX(i));
    minV = Math.min(minV, uv.getY(i));
    maxV = Math.max(maxV, uv.getY(i));
  }
  for (let i = 0; i < uv.count; i++) {
    const tu = (uv.getX(i) - minU) / (maxU - minU);
    const tv = (uv.getY(i) - minV) / (maxV - minV);
    if (worldScale > 0) {
      uv.setXY(i, (tu * w) / worldScale, (tv * h) / worldScale);
    } else {
      uv.setXY(i, u0 + tu * (u1 - u0), v0 + tv * (v1 - v0));
    }
  }
  return g;
}

/**
 * Extruded arch: single CCW contour (no inner hole) so the archway opening stays
 * completely clear down to y = 0 with zero ground-bury protrusion below y = 0 and
 * world-metre UVs scaled by `tile`.
 */
function archGeometry(span, height, depth, pierW = 0.4, crown = 0.35, segments = 20, tile = 2.0) {
  const radius = Math.max(0.2, span / 2 - pierW);
  const springY = Math.max(0.6, height - radius);
  const totalH = height + crown;
  const b = Math.max(0.008, Math.min(0.028, pierW * 0.22, depth * 0.14, crown * 0.2));
  const outerX = Math.max(0.04, span / 2 - b);
  const innerR = Math.min(outerX - 0.02, radius + b);
  const arcSpringY = Math.max(b + 0.04, springY);

  const outline = new THREE.Shape();
  outline.moveTo(-outerX, b);
  outline.lineTo(-innerR, b);
  outline.lineTo(-innerR, arcSpringY);
  outline.absarc(0, arcSpringY, innerR, Math.PI, 0, true);
  outline.lineTo(innerR, b);
  outline.lineTo(outerX, b);
  outline.lineTo(outerX, totalH - b);
  outline.lineTo(-outerX, totalH - b);
  outline.closePath();

  const extrudeD = Math.max(0.04, depth - 2 * b);
  const g = new THREE.ExtrudeGeometry(outline, {
    depth: extrudeD,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 1,
    curveSegments: segments,
    steps: 1,
  });
  g.translate(0, 0, -extrudeD / 2);
  const uv = g.attributes.uv;
  if (uv && tile > 0) {
    const inv = 1 / tile;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * inv, uv.getY(i) * inv);
    uv.needsUpdate = true;
  }
  return g;
}

/** Cylinder with UVs scaled to world metres. */
function cylinderWorldUV(rTop, rBottom, h, radial = 12, tile = 1, open = false) {
  const g = new THREE.CylinderGeometry(rTop, rBottom, h, radial, 1, open);
  const uv = g.attributes.uv;
  const circ = Math.PI * (rTop + rBottom);
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (uv.getX(i) * circ) / tile, (uv.getY(i) * h) / tile);
  }
  return g;
}

/** Clone + transform helper used by the static batcher. */
function transformed(geo, matrix) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  g.applyMatrix4(matrix);
  return g;
}

function matrixFor(x, y, z, rotX = 0, rotY = 0, rotZ = 0, sx = 1, sy = 1, sz = 1) {
  _tmpVec.set(x, y, z);
  _tmpQuat.setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'));
  _tmpScale.set(sx, sy, sz);
  return new THREE.Matrix4().compose(_tmpVec, _tmpQuat, _tmpScale);
}

/**
 * Add a cylinder that spans two world points — used for guy wires, tripod legs,
 * diagonal braces and axle shafts (orientation from the Y axis to the segment).
 */
const _rodA = new THREE.Vector3();
const _rodB = new THREE.Vector3();
const _rodDir = new THREE.Vector3();
const _rodQuat = new THREE.Quaternion();
const _rodPos = new THREE.Vector3();
function rodBetween(ctx, key, ax, ay, az, bx, by, bz, r, radial = 6, tile = 1.4) {
  _rodA.set(ax, ay, az);
  _rodB.set(bx, by, bz);
  _rodDir.subVectors(_rodB, _rodA);
  const len = _rodDir.length();
  if (len < 1e-4) return;
  _rodDir.multiplyScalar(1 / len);
  _rodQuat.setFromUnitVectors(_yAxis, _rodDir);
  _rodPos.copy(_rodA).add(_rodB).multiplyScalar(0.5);
  const g = cylinderWorldUV(r, r, len, radial, tile);
  const m = new THREE.Matrix4().compose(_rodPos, _rodQuat, new THREE.Vector3(1, 1, 1));
  ctx.batcher.add(key, g, m);
  g.dispose();
}

/**
 * Bake cheap per-vertex AO / grime into a geometry as a color attribute.
 * Bright at the top, dirt-dark near the ground, subtle per-vertex noise.
 *
 * If the geometry already carries an authored `color` attribute (per-block stone tint,
 * wet band, bleached driftwood…), the AO is MULTIPLIED into it instead of replacing it.
 * Without this, the static batcher wiped every hand-authored tint at map build time and
 * the in-game ruins/village looked uniform while the stage previews looked right
 * (structures-report.md, risk a).
 */
function bakeVertexAO(geo, { ground = 1.5, floor = 0.55, noise = 0.06, seed = 1 } = {}) {
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  const count = pos.count;
  const tint = geo.attributes.color;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = nor ? nor.getY(i) : 0;
    let ao = lerp(floor, 1, smoothstep(0, ground, y));
    if (ny < -0.25) ao *= 0.82; // undersides
    if (ny > 0.6) ao = Math.min(1, ao + 0.06); // tops catch sun
    const n = (Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 3.1) * 43758.5453) % 1;
    ao *= 1 - noise * Math.abs(n);
    const r = tint ? tint.getX(i) : 1;
    const g = tint ? tint.getY(i) : 1;
    const b = tint ? tint.getZ(i) : 1;
    colors[i * 3] = ao * r;
    colors[i * 3 + 1] = ao * g * (0.99 + noise * 0.15);
    colors[i * 3 + 2] = ao * b * 0.96;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

// ---------------------------------------------------------------------------
// material helper (dependency of makeSign; imported back by world.js)
// ---------------------------------------------------------------------------

/** Build a MeshStandardMaterial from one of the procedural texture sets. */
function stdMaterial(set, opts = {}) {
  // Accept either a texture set { map, normalMap, ormMap } or a raw THREE.Texture.
  const raw = !!(set && set.isTexture);
  const metalPacked = !raw && !!set.ormMap;
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff,
    map: raw ? set : set.map ?? null,
    normalMap: raw ? null : set.normalMap ?? null,
    aoMap: metalPacked ? set.ormMap : null,
    roughnessMap: opts.roughnessMap ?? (raw ? null : set.roughnessMap ?? set.ormMap ?? null),
    metalnessMap: metalPacked ? set.ormMap : null,
    roughness: metalPacked ? 1 : opts.roughness ?? 1,
    metalness: metalPacked ? 1 : opts.metalness ?? 0.02,
    envMapIntensity: opts.envMapIntensity ?? 0.7,
    vertexColors: !!opts.vertexColors,
    side: opts.side ?? THREE.FrontSide,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1,
    alphaTest: opts.alphaTest ?? 0,
    depthWrite: opts.depthWrite ?? true,
    emissive: new THREE.Color(opts.emissive ?? 0x000000),
    emissiveIntensity: opts.emissiveIntensity ?? 1,
  });
  if (opts.normalScale !== undefined) mat.normalScale.set(opts.normalScale, opts.normalScale);
  if (opts.polygonOffset) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = opts.polygonOffset[0];
    mat.polygonOffsetUnits = opts.polygonOffset[1];
  }
  mat.name = opts.name ?? 'mat';
  return mat;
}

const FONT_DISPLAY = '"Bahnschrift Condensed", "DIN Alternate", "Arial Narrow", "Segoe UI", sans-serif';
const FONT_CJK = '"Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", "PingFang SC", sans-serif';

/** Add an axis-aligned (optionally yaw-rotated) box to a material batch. */
function boxBatch(ctx, key, x, y, z, w, h, d, { tile = 2.4, ry = 0, uvOffset = null } = {}) {
  const g = boxGeometryWorldUV(w, h, d, tile);
  ctx.batcher.add(key, g, matrixFor(x, y, z, 0, ry, 0), { uvOffset });
  g.dispose();
}

/** Add a box resting on the floor (y = 0 … h). */
function baseBox(ctx, key, x, z, w, h, d, opts = {}) {
  boxBatch(ctx, key, x, h / 2 + (opts.y0 ?? 0), z, w, h, d, opts);
}

function cylinderBatch(ctx, key, x, y, z, rTop, rBottom, h, radial = 10, rot = null) {
  const g = cylinderWorldUV(rTop, rBottom, h, radial, 1.8);
  ctx.batcher.add(key, g, rot ?? matrixFor(x, y, z));
  g.dispose();
}

// ---------------------------------------------------------------- signage helper

function drawSignPlate(canvas, text, sub, opts = {}) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const rng = makeRNG(opts.seed ?? 51);
  const bg = opts.bg ?? '#42392a';
  const fg = opts.fg ?? '#eadcb8';
  const accent = opts.accent ?? '#b8502f';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // painted metal / board texture
  for (let i = 0; i < 40; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const r = 6 + rng() * 60;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rng() > 0.5 ? 'rgba(255,240,205,0.07)' : 'rgba(0,0,0,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 22; i++) {
    ctx.strokeStyle = `rgba(226,214,186,${0.04 + rng() * 0.09})`;
    ctx.lineWidth = 0.7 + rng() * 1.6;
    ctx.beginPath();
    const x = rng() * W;
    const y = rng() * H;
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 80, y + (rng() - 0.5) * 26);
    ctx.stroke();
  }
  // border
  ctx.strokeStyle = fg;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 6;
  ctx.strokeRect(12, 12, W - 24, H - 24);
  ctx.globalAlpha = 1;
  ctx.fillStyle = accent;
  ctx.fillRect(12, 12, W - 24, 8);
  // text
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const big = opts.big ?? 76;
  ctx.font = `900 ${big}px ${FONT_DISPLAY}`;
  ctx.fillText(text, W / 2, H * 0.44, W - 70);
  if (sub) {
    ctx.fillStyle = opts.subColor ?? accent;
    ctx.font = `900 ${opts.subSize ?? 44}px ${FONT_CJK}`;
    ctx.fillText(sub, W / 2, H * 0.72, W - 70);
  }
  // rivets
  for (const [x, y] of [[24, 24], [W - 24, 24], [24, H - 24], [W - 24, H - 24]]) {
    ctx.fillStyle = 'rgba(20,18,14,0.8)';
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(236,228,206,0.5)';
    ctx.beginPath();
    ctx.arc(x - 1, y - 1, 2, 0, TAU);
    ctx.fill();
  }
  // weathering punch
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 190; i++) {
    ctx.globalAlpha = 0.1 + rng() * 0.35;
    ctx.beginPath();
    ctx.arc(rng() * W, rng() * H, 0.5 + rng() * 2.4, 0, TAU);
    ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

function makeSign(ctx, { text, sub = '', x, y, z, ry = 0, w = 2.4, h = 1.2, bg, fg, accent, big, subSize, seed = 51, tilt = 0 }) {
  const tex = canvasTexture(512, 256, (c) => drawSignPlate(c, text, sub, { bg, fg, accent, big, subSize, seed }), {
    srgb: true,
    anisotropy: ctx.tex.anisotropy,
    repeat: [1, 1],
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  ctx.textures.push(tex);
  const mat = stdMaterial({ map: tex }, { name: `sign:${text}`, roughness: 0.82, metalness: 0.12, envMapIntensity: 0.9 });
  const geo = planeGeometry(w, h);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.rotation.set(tilt, ry, 0);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.surface = 'metal';
  mesh.name = `sign:${text}`;
  ctx.scene.add(mesh);
  ctx.materialsCustom.push(mat);
  ctx.disposables.push(geo);
  return mesh;
}

// --------------------------------------------------------------- window / door

function faceRotation(nx, nz) {
  return Math.atan2(nx, nz);
}

/** Window inset into a wall face. (x,y,z) is the anchor on the wall face. */
function addWindow(ctx, { x, y, z, nx, nz, w = 0.95, h = 1.25, shutters = true, sill = true, bars = false }) {
  const ry = faceRotation(nx, nz);
  const base = matrixFor(x, y, z, 0, ry, 0);
  const part = (lx, ly, lz, bw, bh, bd, key, tile = 1.6) => {
    const g = boxGeometryWorldUV(bw, bh, bd, tile);
    const m = new THREE.Matrix4().makeTranslation(lx, ly, lz);
    m.premultiply(base);
    ctx.batcher.add(key, g, m);
    g.dispose();
  };
  // Dark interior recess + glass pane seated cleanly flush into the wall face
  part(0, 0, -0.04, w, h, 0.12, 'dark', 1);
  part(0, 0, 0.025, w - 0.08, h - 0.08, 0.018, 'glass', 1);
  // Deep timber casement frame + vertical & horizontal mullions
  const ft = 0.095;
  const fd = 0.14;
  part(0, h / 2 + ft / 2 - 0.01, 0.045, w + ft * 2, ft, fd, 'woodDark', 1.4);
  part(0, -(h / 2 + ft / 2 - 0.01), 0.045, w + ft * 2, ft, fd, 'woodDark', 1.4);
  part(-(w / 2 + ft / 2 - 0.01), 0, 0.045, ft, h + ft * 2, fd, 'woodDark', 1.4);
  part(w / 2 + ft / 2 - 0.01, 0, 0.045, ft, h + ft * 2, fd, 'woodDark', 1.4);
  part(0, 0, 0.055, 0.055, h - 0.02, 0.05, 'woodDark', 1.2);
  part(0, h * 0.12, 0.055, w - 0.02, 0.05, 0.05, 'woodDark', 1.2);
  if (bars) {
    const barCount = Math.max(2, Math.round(w / 0.24));
    for (let i = 1; i < barCount; i++) {
      const bx = -w / 2 + (w * i) / barCount;
      part(bx, 0, 0.065, 0.022, h - 0.02, 0.022, 'metalDark', 0.8);
    }
    part(0, 0, 0.068, w - 0.02, 0.022, 0.024, 'metalDark', 0.8);
  }
  // Stone sill + heavy dressed stone lintel flush into masonry
  if (sill) {
    part(0, -(h / 2 + ft + 0.045), 0.09, w + 0.34, 0.11, 0.26, 'stone', 1.9);
    part(0, -(h / 2 + ft + 0.105), 0.06, w + 0.26, 0.05, 0.18, 'stoneDark', 1.8);
  }
  part(0, h / 2 + ft + 0.07, 0.075, w + 0.42, 0.16, 0.22, 'stone', 1.9);
  if (shutters) {
    const sw = w * 0.46;
    const sh = h + 0.02;
    for (const side of [-1, 1]) {
      // Hinged tightly next to the outer jamb (zero air gap!)
      const sx = side * (w / 2 + ft + sw / 2 - 0.01);
      part(sx, 0, 0.055, sw, sh, 0.055, 'wood', 1.3);
      // Top & bottom shutter rails
      part(sx, sh / 2 - 0.05, 0.088, sw - 0.02, 0.07, 0.024, 'woodDark', 1.1);
      part(sx, -(sh / 2 - 0.05), 0.088, sw - 0.02, 0.07, 0.024, 'woodDark', 1.1);
      // Louver slats
      const slats = 4;
      for (let i = 0; i < slats; i++) {
        const sy = ((i + 0.5) / slats - 0.5) * (sh - 0.22);
        part(sx, sy, 0.085, sw * 0.82, 0.045, 0.02, 'woodDark', 0.9);
      }
      // Iron hinge straps connecting shutter directly to the window jamb
      for (const hy of [-sh * 0.32, sh * 0.32]) {
        part(side * (w / 2 + ft + 0.05), hy, 0.095, 0.18, 0.042, 0.018, 'metalDark', 0.6);
      }
    }
  }
}

/** Grounded doorway with planked timber door, iron straps, stone frame and threshold. */
function addDoor(ctx, { x, y, z, nx, nz, w = 1.15, h = 2.3, key = 'wood' }) {
  const ry = faceRotation(nx, nz);
  const base = matrixFor(x, y, z, 0, ry, 0);
  const part = (lx, ly, lz, bw, bh, bd, bkey, tile = 1.8) => {
    const g = boxGeometryWorldUV(bw, bh, bd, tile);
    const m = new THREE.Matrix4().makeTranslation(lx, ly, lz);
    m.premultiply(base);
    ctx.batcher.add(bkey, g, m);
    g.dispose();
  };
  part(0, 0, -0.04, w, h, 0.12, 'dark', 1);
  // Recessed planked door leaf + vertical timber stiles
  part(0, 0, 0.025, w - 0.08, h - 0.06, 0.075, key, 1.5);
  for (const s of [-1, 1]) {
    part(s * (w / 2 - 0.1), 0, 0.066, 0.09, h - 0.08, 0.022, 'woodDark', 1.3);
  }
  part(0, 0, 0.066, 0.055, h - 0.08, 0.02, 'woodDark', 1.3);
  // Proud iron hinge bands & studs
  for (const yy of [-h * 0.3, h * 0.3]) {
    part(0, yy, 0.078, w - 0.12, 0.085, 0.028, 'rust', 1.1);
    part(-(w / 2 - 0.04), yy, 0.082, 0.12, 0.105, 0.036, 'metalDark', 0.8);
  }
  // Stone surround jambs, stepped lintel & keystone
  part(-(w / 2 + 0.095), 0.01, 0.055, 0.19, h + 0.06, 0.22, 'stone', 1.8);
  part(w / 2 + 0.095, 0.01, 0.055, 0.19, h + 0.06, 0.22, 'stone', 1.8);
  part(0, h / 2 + 0.13, 0.075, w + 0.44, 0.22, 0.26, 'stone', 1.8);
  part(0, h / 2 + 0.14, 0.095, 0.22, 0.26, 0.28, 'stoneDark', 1.6);
  // Grounded stone threshold step (bottom sits at y = 0)
  const stepH = Math.max(0.08, y - h / 2 + 0.05);
  part(0, -y + stepH / 2, 0.16, w + 0.38, stepH, 0.36, 'stoneDark', 1.7);
  // Iron handle + escutcheon plate
  part(w * 0.31, -0.06, 0.085, 0.08, 0.24, 0.022, 'metalDark', 0.6);
  part(w * 0.31, -0.06, 0.115, 0.045, 0.18, 0.05, 'rust', 0.6);
}

// ---------------------------------------------------------------- boundary walls

const crenelRng = makeRNG(31337);

function addCrenellationsAlongX(ctx, x0, x1, z, topY, step = 2.4) {
  let i = 0;
  for (let x = x0; x <= x1; x += step) {
    const h = 0.56 + (i % 3) * 0.05;
    boxBatch(ctx, 'adobe', x, topY - 0.02 + h / 2, z, step * 0.6, h + 0.04, 0.64, { tile: 2.0 });
    boxBatch(ctx, 'stone', x, topY + h + 0.04, z, step * 0.6 + 0.08, 0.10, 0.72, { tile: 1.8 });
    i++;
  }
}
function addCrenellationsAlongZ(ctx, z0, z1, x, topY, step = 2.4) {
  let i = 0;
  for (let z = z0; z <= z1; z += step) {
    const h = 0.56 + (i % 3) * 0.05;
    boxBatch(ctx, 'adobe', x, topY - 0.02 + h / 2, z, 0.64, h + 0.04, step * 0.6, { tile: 2.0 });
    boxBatch(ctx, 'stone', x, topY + h + 0.04, z, 0.72, 0.10, step * 0.6 + 0.08, { tile: 1.8 });
    i++;
  }
}

function addArchMesh(ctx, a) {
  const tile = a.style === 'adobe' ? 2.5 : 2.0;
  const crown = a.crown ?? 0.35;
  const g = archGeometry(a.span, a.height, a.depth, a.pierW ?? 0.3, crown, 20, tile);
  ctx.batcher.add(a.style === 'adobe' ? 'adobe' : 'stone', g, matrixFor(a.x, a.y ?? 0, a.z, 0, a.rot ?? 0));
  g.dispose();
  // Moulded impost blocks, keystone & bevelled cornice cap in arch-local space
  const pierW = a.pierW ?? 0.3;
  const radius = Math.max(0.2, a.span / 2 - pierW);
  const springY = Math.max(0.6, a.height - radius);
  const base = matrixFor(a.x, a.y ?? 0, a.z, 0, a.rot ?? 0);
  const emitLocal = (key, lx, ly, lz, w, h, d, t = 1.8) => {
    const bg = boxGeometryWorldUV(w, h, d, t);
    const m = new THREE.Matrix4().makeTranslation(lx, ly, lz);
    m.premultiply(base);
    ctx.batcher.add(key, bg, m);
    bg.dispose();
  };
  if (pierW >= 0.16) {
    const off = a.span / 2 - pierW / 2;
    const impKey = a.style === 'adobe' ? 'stone' : 'stoneDark';
    for (const s of [-1, 1]) {
      emitLocal(impKey, s * off, springY, 0, pierW + 0.14, 0.18, a.depth + 0.14, 1.7);
    }
  }
  if (a.style !== 'adobe') {
    emitLocal('stoneDark', 0, a.height + crown * 0.42, 0, 0.34, Math.min(0.42, crown + 0.08), a.depth + 0.12, 1.6);
    if (!a.noCap) {
      const topY = a.height + crown;
      emitLocal('stone', 0, topY + 0.10, 0, a.span + 0.20, 0.20, a.depth + 0.20, 1.9);
    }
  }
}

function makeInstanced(ctx, geo, material, items, name, surface, opts = {}) {
  if (items.length === 0) return null;
  // A quality tier that trims every card out of one bucket leaves mergeGeometries() with
  // an empty list and it returns null. An InstancedMesh built on a null geometry only
  // explodes later, deep inside the renderer (Frustum.intersectsObject ->
  // computeBoundingSphere: "Cannot read properties of null"), killing the whole boot.
  // island-01 quality=lowest hit exactly that through the bamboo young-flush bucket.
  if (!geo || !geo.attributes || !geo.attributes.position) return null;
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  mesh.name = name;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const tint = new THREE.Color();
  const rng = makeRNG(opts.seed ?? 909);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    pos.set(it.x, it.y, it.z);
    e.set(it.rx ?? 0, it.ry ?? 0, it.rz ?? 0, 'YXZ');
    q.setFromEuler(e);
    scl.set(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1);
    m.compose(pos, q, scl);
    mesh.setMatrixAt(i, m);
    const shade = 0.78 + rng() * 0.34;
    tint.setRGB(shade, shade * (0.97 + rng() * 0.05), shade * (0.94 + rng() * 0.06));
    mesh.setColorAt(i, tint);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = true;
  // Leaf materials carry a wind displacement in their vertex shader; the shadow pass
  // needs the same displacement or the canopy shadow would stay frozen while the
  // leaves move (see src/world/foliage-fx.js).
  if (material && material.userData && material.userData.foliageFx) {
    mesh.customDepthMaterial = getFoliageDepthMaterial(material);
  }
  mesh.userData.surface = surface;
  if (opts.collide === false) mesh.userData.collide = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  ctx.scene.add(mesh);
  if (opts.collide !== false) ctx.collideMeshes.push(mesh);
  ctx.objects.push(mesh);
  ctx.disposables.push(geo);
  return mesh;
}

function clothMaterial(ctx, key) {
  const M = ctx.materials;
  switch (key) {
    case 'awning': return M.awning;
    case 'tarp': return M.tarp;
    case 'shade': return M.shade;
    case 'a': return M.bannerA;
    case 'b': return M.bannerB;
    case 'warn': return M.bannerWarn;
    case 'title':
    default: return M.bannerTitle;
  }
}

const _clothShared = { uClothTime: { value: 0 } };

function updateClothShaderTime(time) {
  _clothShared.uClothTime.value = time;
}

function patchClothMaterial(material) {
  if (!material || !material.isMaterial || material.isShaderMaterial || material.userData._clothPatched) return;
  material.userData._clothPatched = true;
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.onBeforeCompile = function onClothBeforeCompile(shader, renderer) {
    if (typeof prevCompile === 'function') prevCompile.call(this, shader, renderer);
    shader.uniforms.uClothTime = _clothShared.uClothTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 aClothWave;\nuniform float uClothTime;\n'
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        if (aClothWave.z > 0.0) {
          float cP1 = uClothTime * aClothWave.w + aClothWave.x;
          float cP2 = uClothTime * aClothWave.w * 1.63 + aClothWave.y;
          transformed.z += (sin(cP1) + sin(cP2) * 0.45) * aClothWave.z;
        }
        `
      );
  };
  material.customProgramCacheKey = function clothProgramCacheKey() {
    const base = typeof prevKey === 'function' ? String(prevKey.call(this) || '') : '';
    return `sandstrike-cloth-v1|${base}`;
  };
}

function registerCloth(ctx, mesh, geo, type, w, h, amp, phase) {
  const speed = 1.15 + (phase % 1) * 1.5;
  const attr = geo.attributes.position;
  const arr = attr.array;
  const waveData = new Float32Array(attr.count * 4);
  const invW = w ? 1 / w : 0;
  const invH = h ? 1 / h : 0;
  for (let i = 0; i < attr.count; i++) {
    const bx = arr[i * 3];
    const by = arr[i * 3 + 1];
    const u = Math.max(0, Math.min(1, bx * invW + 0.5));
    const v = Math.max(0, Math.min(1, by * invH + 0.5));
    let weight;
    if (type === 'banner') weight = Math.sin(Math.PI * u) * Math.pow(1 - v, 1.3);
    else if (type === 'flag') weight = Math.pow(Math.max(0, Math.min(1, bx * invW)), 1.15) * (0.55 + 0.45 * Math.sin(Math.PI * v));
    else if (type === 'strip') weight = Math.pow(1 - v, 1.4) * Math.sin(Math.PI * u);
    else weight = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
    waveData[i * 4] = u * 3.1 + phase;
    waveData[i * 4 + 1] = v * 4.7 + phase * 2.1;
    waveData[i * 4 + 2] = amp * weight;
    waveData[i * 4 + 3] = speed;
  }
  geo.setAttribute('aClothWave', new THREE.BufferAttribute(waveData, 4));
  patchClothMaterial(mesh.material);

  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  ctx.scene.add(mesh);
  ctx.cloths.push({
    mesh,
    geo,
    type,
    w,
    h,
    amp,
    phase,
    speed,
    gpu: true,
  });
}

function mergePlanes(ctx, requests, getCell, material, name) {
  const geos = [];
  for (const req of requests) {
    const cell = getCell(req);
    if (!cell) continue;
    const g = planeGeometry(req.w, req.h, { u0: cell.u0, v0: cell.v0, u1: cell.u1, v1: cell.v1 });
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(req.x, req.y, req.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(req.rx ?? 0, req.ry ?? 0, req.rz ?? 0, 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    );
    geos.push(transformed(g, m));
    g.dispose();
  }
  if (geos.length === 0) return null;
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  const mesh = new THREE.Mesh(merged, material);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  ctx.scene.add(mesh);
  ctx.objects.push(mesh);
  ctx.disposables.push(merged);
  return mesh;
}

export {
  TAU,
  DEG,
  mergeGeometries,
  boxGeometryWorldUV,
  planeGeometry,
  archGeometry,
  cylinderWorldUV,
  transformed,
  matrixFor,
  rodBetween,
  bakeVertexAO,
  boxBatch,
  baseBox,
  cylinderBatch,
  makeSign,
  faceRotation,
  addWindow,
  addDoor,
  addCrenellationsAlongX,
  addCrenellationsAlongZ,
  addArchMesh,
  makeInstanced,
  clothMaterial,
  registerCloth,
  updateClothShaderTime,
  mergePlanes,
  stdMaterial,
};
