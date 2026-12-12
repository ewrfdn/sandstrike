import * as THREE from 'three';
import { matrixFor, mergeGeometries, transformed } from '../../core.js';

export function addPart(parts, geometry, matrix) {
  parts.push(transformed(geometry, matrix));
  geometry.dispose();
}

export function mergeParts(parts) {
  const geometry = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return geometry;
}

/** A pointed blade with a curved axis and a crease that twists from base to tip. */
export function addBlade(parts, x, y, z, yaw, {
  length, width, lift, bend, color, roll = 0, twist = 0, sweep = 0, fold = 0.25, steps = 3, belly = 0.5,
}) {
  const positions = [0, 0, 0];
  const uvs = [0, 0.5];
  const colors = [color.r * 0.62, color.g * 0.62, color.b * 0.62];
  const indices = [];

  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    const t = f + (belly - 0.5) * 4 * f * (1 - f);
    const halfWidth = width * 0.5 * Math.pow(Math.sin(f * Math.PI), 0.68) * (1.18 - 0.43 * f);
    const angle = roll + twist * t;
    const arch = length * t * (lift - bend * t);
    for (const side of [-1, 0, 1]) {
      const across = halfWidth * side;
      positions.push(length * t, arch + across * Math.sin(angle) - Math.abs(across) * fold,
        width * sweep * t * t + across * Math.cos(angle));
      uvs.push(t, (side + 1) * 0.5);
      const value = (0.79 + 0.22 * t) * (side === 0 ? 1.10 : 0.97);
      colors.push(color.r * value, color.g * value, color.b * value);
    }
  }
  const tip = positions.length / 3;
  positions.push(length, length * (lift - bend), width * sweep);
  uvs.push(1, 0.5);
  colors.push(color.r * 1.04, color.g * 1.04, color.b);
  indices.push(0, 2, 1, 0, 3, 2);
  for (let row = 1; row < steps - 1; row++) {
    const a = 1 + (row - 1) * 3;
    const b = a + 3;
    indices.push(a, a + 1, b, a + 1, b + 1, b, a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
  }
  indices.push(tip - 3, tip - 2, tip, tip - 2, tip - 1, tip);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  addPart(parts, geometry, matrixFor(x, y, z, 0, yaw, 0));
}
