import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeInstanced } from '../core.js';
import { DRUM_ATLAS, DRUM_BUNGS, DRUM_HEIGHT, DRUM_LID_UV_RADIUS, DRUM_ROLLS } from '../../textures/fuel-drum-layout.js';

export const meta = { id: 'barrel', kind: 'world', group: 'clutter', label: '油桶 · FUEL DRUMS' };

const RADIUS = 0.329;
const HALF_HEIGHT = DRUM_HEIGHT * 0.5;
const LID_Y = 0.450;
const LID_RADIUS = 0.328;
const decoration = [[-18.2, 28.6], [-19.3, 27.2], [-30.9, -24.8], [22.2, -28.1]];

export function build(ctx) {
  placeDrums(ctx, [{ x: 0, y: HALF_HEIGHT, z: 0, ry: 0.04, s: 1 }], true);
}

export function buildWorld(ctx) {
  const items = (ctx.data.layout.barrels ?? []).map(b => ({ x: b.x, y: HALF_HEIGHT, z: b.z, ry: b.yaw, s: 1 }));
  // Keep the stacked outpost drums at the end of this batch for the map editor.
  if (!ctx.data.style) {
    for (const [x, z] of decoration) items.push({ x, y: HALF_HEIGHT + DRUM_HEIGHT, z, ry: 0.4, s: 1 });
  }
  placeDrums(ctx, items, ctx.stage === true);
}

function shellProfile(detailed) {
  const profile = [[0.325, -HALF_HEIGHT], [0.347, -0.466], [0.349, -0.454], [0.344, -0.440], [RADIUS, -0.429]];
  let panelStart = -0.429;
  for (const t of DRUM_ROLLS) {
    const y = t * DRUM_HEIGHT - HALF_HEIGHT;
    if (detailed) {
      profile.push([RADIUS, THREE.MathUtils.lerp(panelStart, y - 0.023, 0.36)],
        [RADIUS, THREE.MathUtils.lerp(panelStart, y - 0.023, 0.71)]);
    }
    profile.push([RADIUS, y - 0.019]);
    if (detailed) profile.push([0.335, y - 0.012], [0.340, y - 0.006]);
    profile.push([0.343, y]);
    if (detailed) profile.push([0.341, y + 0.007], [0.335, y + 0.014]);
    profile.push([RADIUS, y + 0.020]);
    panelStart = y + 0.020;
  }
  if (detailed) profile.push([RADIUS, 0.274], [RADIUS, 0.355]);
  profile.push([RADIUS, 0.428], [0.343, 0.440], [0.349, 0.452],
    [0.347, 0.465], [0.335, HALF_HEIGHT], [0.324, 0.464], [0.323, LID_Y]);
  return profile;
}

function makeShell(segments, detailed) {
  const profile = shellProfile(detailed);
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  const { position, uv } = geometry.attributes;
  const { size, sideTop, sideHeight } = DRUM_ATLAS;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const t = (y + HALF_HEIGHT) / DRUM_HEIGHT;
    const angle = uv.getX(i) * Math.PI * 2;
    const deform = Math.sin(angle * 3 + y * 11) * 0.0019 + Math.cos(angle * 7 - y * 17) * 0.0014;
    const panel = THREE.MathUtils.smoothstep(Math.min(t, 1 - t, ...DRUM_ROLLS.map(roll => Math.abs(t - roll))), 0.035, 0.122);
    const dent = Math.pow(Math.max(0, Math.cos(angle - 0.73)), 23) * Math.exp(-((t - 0.49) ** 2) / 0.010);
    const r = Math.hypot(position.getX(i), position.getZ(i));
    const k = (r + deform - 0.011 * panel * dent) / r;
    position.setXYZ(i, position.getX(i) * k, y, position.getZ(i) * k);
    uv.setY(i, 1 - (sideTop + (1 - t) * sideHeight) / size);
  }
  geometry.computeVertexNormals();
  const normals = geometry.attributes.normal;
  const seam = new THREE.Vector3();
  for (let row = 0; row < profile.length; row++) {
    const opposite = row + segments * profile.length;
    seam.set(normals.getX(row) + normals.getX(opposite), normals.getY(row) + normals.getY(opposite),
      normals.getZ(row) + normals.getZ(opposite)).normalize();
    normals.setXYZ(row, seam.x, seam.y, seam.z);
    normals.setXYZ(opposite, seam.x, seam.y, seam.z);
  }
  return geometry;
}

function mapLid(geometry) {
  const { lidLeft, lidTop, lidSize, size } = DRUM_ATLAS;
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = 0.5 + position.getX(i) / (2 * DRUM_LID_UV_RADIUS);
    const z = 0.5 + position.getZ(i) / (2 * DRUM_LID_UV_RADIUS);
    uv.setXY(i, (lidLeft + x * lidSize) / size, 1 - (lidTop + z * lidSize) / size);
  }
  return geometry;
}

function makeBung({ x, z, radius }, detailed) {
  const profile = [
    [radius * 1.11, LID_Y - 0.001], [radius, LID_Y + 0.006],
    [radius * 0.83, LID_Y + 0.011], [radius * 0.71, LID_Y + 0.007], [0, LID_Y + 0.006],
  ];
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), detailed ? 14 : 6);
  geometry.translate(x, 0, z);
  return mapLid(geometry);
}

function makeDrum(detailed) {
  const segments = detailed ? 64 : 16;
  const lid = new THREE.CircleGeometry(LID_RADIUS, segments).rotateX(-Math.PI / 2).translate(0, LID_Y, 0);
  const floor = new THREE.CircleGeometry(RADIUS, segments).rotateX(Math.PI / 2).translate(0, -HALF_HEIGHT, 0);
  const parts = [makeShell(segments, detailed), mapLid(lid), mapLid(floor),
    ...DRUM_BUNGS.map(bung => makeBung(bung, detailed))];
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

function placeDrums(ctx, items, detailed) {
  if (!items.length) return;
  makeInstanced(ctx, makeDrum(detailed), ctx.materials.fuelDrum, items, 'barrels', 'metal', { seed: 42 });
}
