/**
 * SANDSTRIKE // src/effects/pools/decal-pool.js
 * Surface-oriented bullet impact decals & triangle-clipped projected blast scorch craters.
 */
import * as THREE from 'three';
import {
  clamp, rand, randInt, _vA, _vB, _vC, _vD, _qA, _qB, _qC, _m4, _m4B, _boxA, _boxB, _AXIS_Z,
} from '../shared.js';

// ---------------------------------------------------------------------------
// Decal pool (surface-aware bullet holes / scorch marks)
// ---------------------------------------------------------------------------

export class DecalPool {
  constructor(root, geometry, materials, capacity) {
    this.capacity = capacity;
    this.cursor = 0;
    this.geometry = geometry;
    this.materials = materials;
    this.meshes = [];
    this.life = new Float32Array(capacity);
    this.baseX = new Float32Array(capacity);
    this.baseY = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) {
      const mesh = new THREE.Mesh(geometry, materials.stone[0]);
      mesh.visible = false;
      mesh.matrixAutoUpdate = true;
      mesh.renderOrder = 5;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      root.add(mesh);
      this.meshes.push(mesh);
    }
  }

  place(x, y, z, nx, ny, nz, kind, size, roll, life, activeCap) {
    const cap = Math.max(8, Math.min(this.capacity, activeCap | 0));
    let slot = -1;
    for (let k = 0; k < cap; k++) {
      const idx = (this.cursor + k) % cap;
      if (this.life[idx] <= 0) {
        slot = idx;
        break;
      }
    }
    if (slot < 0) {
      // Pool saturated: recycle the oldest slot deterministically.
      slot = this.cursor;
      this.cursor = (this.cursor + 1) % cap;
    }
    const mesh = this.meshes[slot];
    const list = this.materials[kind] || this.materials.stone;
    mesh.material = list[randInt(0, list.length - 1)];
    const off = 0.012;
    _vA.set(nx, ny, nz);
    const nl = _vA.length();
    if (nl > 1e-5) _vA.divideScalar(nl);
    else _vA.set(0, 1, 0);
    mesh.position.set(x + _vA.x * off, y + _vA.y * off, z + _vA.z * off);
    _qA.setFromUnitVectors(_AXIS_Z, _vA);
    // Spin around the quad's own local +Z normal before orienting to _vA so
    // the decal stays strictly flush on the target surface for every roll angle.
    _qB.setFromAxisAngle(_AXIS_Z, roll);
    mesh.quaternion.copy(_qA).multiply(_qB);
    const sx = size * rand(0.88, 1.12);
    const sy = size * rand(0.88, 1.12);
    mesh.scale.set(sx, sy, 1);
    mesh.visible = true;
    this.life[slot] = life;
    this.baseX[slot] = sx;
    this.baseY[slot] = sy;
  }

  update(dt) {
    for (let i = 0; i < this.capacity; i++) {
      const life = this.life[i];
      if (life <= 0) continue;
      const next = life - dt;
      if (next <= 0) {
        this.life[i] = 0;
        this.meshes[i].visible = false;
        continue;
      }
      this.life[i] = next;
      if (next < 1.1) {
        // Subtle shrink-out instead of a hard pop.
        const k = next / 1.1;
        this.meshes[i].scale.set(this.baseX[i] * k, this.baseY[i] * k, 1);
      }
    }
  }

  reset() {
    for (let i = 0; i < this.capacity; i++) {
      this.life[i] = 0;
      this.meshes[i].visible = false;
    }
  }
}

// ---------------------------------------------------------------------------
// Surface-clipped projected scorch pool (conforms strictly to ground/objects)
// ---------------------------------------------------------------------------

const _clipBufA = new Float32Array(30); // up to 10 clipped polygon vertices (x,y,z)
const _clipBufB = new Float32Array(30);

/** True if a mesh is a solid, visible, non-foliage world surface suitable for scorch projection. */
export function isScorchableMesh(mesh) {
  if (!mesh || !mesh.isMesh || !mesh.visible || !mesh.geometry) return false;
  if (mesh.userData && (mesh.userData.collide === false || mesh.userData.surface === 'water')) return false;
  const pos = mesh.geometry.attributes && mesh.geometry.attributes.position;
  if (!pos || pos.count < 3) return false;
  for (let p = mesh.parent; p; p = p.parent) {
    if (!p.visible) return false;
  }
  const mat = mesh.material;
  if (!mat) return false;
  if (Array.isArray(mat)) {
    let anyOpaque = false;
    for (let i = 0; i < mat.length; i++) {
      const m = mat[i];
      if (!m || m.visible === false || m.transparent || m.alphaTest > 0 || m.userData?.foliageFx) continue;
      anyOpaque = true;
      break;
    }
    if (!anyOpaque) return false;
  } else if (mat.visible === false || mat.transparent || mat.alphaTest > 0 || mat.userData?.foliageFx) {
    return false;
  }
  return true;
}

function isIdentityMatrix4(m) {
  const e = m.elements;
  return (
    e[0] === 1 && e[1] === 0 && e[2] === 0 && e[3] === 0 &&
    e[4] === 0 && e[5] === 1 && e[6] === 0 && e[7] === 0 &&
    e[8] === 0 && e[9] === 0 && e[10] === 1 && e[11] === 0 &&
    e[12] === 0 && e[13] === 0 && e[14] === 0 && e[15] === 1
  );
}

/** Sutherland-Hodgman clip of a convex polygon in projector-local space against `sign * v[axis] <= limit`. */
function clipPolyBoxPlane(inBuf, inCount, outBuf, axis, sign, limit) {
  if (inCount < 3) return 0;
  let outCount = 0;
  let prevIdx = (inCount - 1) * 3;
  let px = inBuf[prevIdx];
  let py = inBuf[prevIdx + 1];
  let pz = inBuf[prevIdx + 2];
  let prevDist = sign * (axis === 0 ? px : axis === 1 ? py : pz) - limit;
  let prevIn = prevDist <= 0;

  for (let i = 0; i < inCount; i++) {
    const idx = i * 3;
    const cx = inBuf[idx];
    const cy = inBuf[idx + 1];
    const cz = inBuf[idx + 2];
    const curDist = sign * (axis === 0 ? cx : axis === 1 ? cy : cz) - limit;
    const curIn = curDist <= 0;

    if (curIn !== prevIn && outCount < 10) {
      const denom = prevDist - curDist;
      const t = Math.abs(denom) > 1e-8 ? clamp(prevDist / denom, 0, 1) : 0.5;
      const o = outCount * 3;
      outBuf[o] = px + (cx - px) * t;
      outBuf[o + 1] = py + (cy - py) * t;
      outBuf[o + 2] = pz + (cz - pz) * t;
      outCount++;
    }
    if (curIn && outCount < 10) {
      const o = outCount * 3;
      outBuf[o] = cx;
      outBuf[o + 1] = cy;
      outBuf[o + 2] = cz;
      outCount++;
    }
    px = cx;
    py = cy;
    pz = cz;
    prevDist = curDist;
    prevIn = curIn;
  }
  return outCount;
}

export class ProjectedScorchPool {
  constructor(root, scorchMaterials, capacity) {
    this.capacity = capacity;
    this.cursor = 0;
    this.textures = scorchMaterials.map((m) => m.map).filter(Boolean);
    this.baseOpacity = 0.88;
    this.meshes = [];
    this.materials = [];
    this.life = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) {
      const material = new THREE.MeshLambertMaterial({
        map: this.textures[i % Math.max(1, this.textures.length)] || null,
        transparent: true,
        opacity: this.baseOpacity,
        depthWrite: false,
        depthTest: true,
        alphaTest: 0.008,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -8,
        side: THREE.FrontSide,
      });
      const geo = new THREE.BufferGeometry();
      const mesh = new THREE.Mesh(geo, material);
      mesh.visible = false;
      mesh.renderOrder = 6;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      root.add(mesh);
      this.materials.push(material);
      this.meshes.push(mesh);
    }
  }

  /**
   * Project a scorch mark strictly onto actual static world geometry triangles.
   * Every output triangle is a Sutherland-Hodgman clipped sub-triangle of a
   * real ground/wall/object mesh, so scorches never float or overhang past edges.
   */
  place(targets, px, py, pz, nx, ny, nz, size, roll, life, activeCap, depthScale = 0.14) {
    if (!targets || targets.length === 0 || !(size > 0.05) || !(life > 0)) return false;

    _vA.set(nx, ny, nz);
    const nl = _vA.length();
    if (nl > 1e-5) _vA.divideScalar(nl);
    else _vA.set(0, 1, 0);
    const pnx = _vA.x;
    const pny = _vA.y;
    const pnz = _vA.z;

    // Build orthonormal projector basis (T, B, N) strictly orthogonal to N.
    _qA.setFromUnitVectors(_AXIS_Z, _vA);
    _qB.setFromAxisAngle(_AXIS_Z, roll);
    _qC.copy(_qA).multiply(_qB);
    _vB.set(1, 0, 0).applyQuaternion(_qC); // tangent T
    _vC.set(0, 1, 0).applyQuaternion(_qC); // bitangent B
    const tx = _vB.x; const ty = _vB.y; const tz = _vB.z;
    const bx = _vC.x; const by = _vC.y; const bz = _vC.z;

    const hx = size * 0.5 * rand(0.92, 1.08);
    const hy = size * 0.5 * rand(0.92, 1.08);
    const hz = clamp(size * depthScale, 0.28, 0.92);

    // Exact world-space AABB of the oriented projector box.
    const extX = Math.abs(tx) * hx + Math.abs(bx) * hy + Math.abs(pnx) * hz;
    const extY = Math.abs(ty) * hx + Math.abs(by) * hy + Math.abs(pny) * hz;
    const extZ = Math.abs(tz) * hx + Math.abs(bz) * hy + Math.abs(pnz) * hz;
    const minX = px - extX; const maxX = px + extX;
    const minY = py - extY; const maxY = py + extY;
    const minZ = pz - extZ; const maxZ = pz + extZ;
    _boxA.min.set(minX, minY, minZ);
    _boxA.max.set(maxX, maxY, maxZ);

    // Choose pool slot up front so lift offset avoids overlapping-scorch z-fighting.
    const cap = Math.max(4, Math.min(this.capacity, activeCap | 0));
    let slot = -1;
    for (let k = 0; k < cap; k++) {
      const idx = (this.cursor + k) % cap;
      if (this.life[idx] <= 0) {
        slot = idx;
        break;
      }
    }
    if (slot < 0) {
      slot = this.cursor;
      this.cursor = (this.cursor + 1) % cap;
    }

    const lift = 0.014 + (slot % 8) * 0.0012;
    const inv2Hx = 0.5 / hx;
    const inv2Hy = 0.5 / hy;
    const maxTris = 3200;
    const outPos = [];
    const outNorm = [];
    const outUv = [];

    const clipGeometry = (geo, worldMat) => {
      if (outPos.length >= maxTris * 9) return;
      if (!geo.boundingBox) geo.computeBoundingBox();
      if (!geo.boundingBox) return;
      _boxB.copy(geo.boundingBox).applyMatrix4(worldMat);
      if (!_boxB.intersectsBox(_boxA)) return;

      const posAttr = geo.attributes.position;
      const posArr = posAttr.array;
      const idxAttr = geo.index;
      const idxArr = idxAttr ? idxAttr.array : null;
      const triVertCount = idxAttr ? idxAttr.count : posAttr.count;
      const isId = isIdentityMatrix4(worldMat);
      const flip = !isId && worldMat.determinant() < 0;
      const m = worldMat.elements;

      for (let i = 0; i + 2 < triVertCount; i += 3) {
        const i0 = (idxArr ? idxArr[i] : i) * 3;
        const i1 = (idxArr ? idxArr[flip ? i + 2 : i + 1] : (flip ? i + 2 : i + 1)) * 3;
        const i2 = (idxArr ? idxArr[flip ? i + 1 : i + 2] : (flip ? i + 1 : i + 2)) * 3;

        let x0 = posArr[i0]; let y0 = posArr[i0 + 1]; let z0 = posArr[i0 + 2];
        let x1 = posArr[i1]; let y1 = posArr[i1 + 1]; let z1 = posArr[i1 + 2];
        let x2 = posArr[i2]; let y2 = posArr[i2 + 1]; let z2 = posArr[i2 + 2];

        if (!isId) {
          const tx0 = m[0] * x0 + m[4] * y0 + m[8] * z0 + m[12];
          const ty0 = m[1] * x0 + m[5] * y0 + m[9] * z0 + m[13];
          const tz0 = m[2] * x0 + m[6] * y0 + m[10] * z0 + m[14];
          x0 = tx0; y0 = ty0; z0 = tz0;

          const tx1 = m[0] * x1 + m[4] * y1 + m[8] * z1 + m[12];
          const ty1 = m[1] * x1 + m[5] * y1 + m[9] * z1 + m[13];
          const tz1 = m[2] * x1 + m[6] * y1 + m[10] * z1 + m[14];
          x1 = tx1; y1 = ty1; z1 = tz1;

          const tx2 = m[0] * x2 + m[4] * y2 + m[8] * z2 + m[12];
          const ty2 = m[1] * x2 + m[5] * y2 + m[9] * z2 + m[13];
          const tz2 = m[2] * x2 + m[6] * y2 + m[10] * z2 + m[14];
          x2 = tx2; y2 = ty2; z2 = tz2;
        }

        // Fast triangle world-AABB rejection before computing cross products or clipping.
        if ((x0 < minX && x1 < minX && x2 < minX) || (x0 > maxX && x1 > maxX && x2 > maxX)) continue;
        if ((z0 < minZ && z1 < minZ && z2 < minZ) || (z0 > maxZ && z1 > maxZ && z2 > maxZ)) continue;
        if ((y0 < minY && y1 < minY && y2 < minY) || (y0 > maxY && y1 > maxY && y2 > maxY)) continue;

        const e1x = x1 - x0; const e1y = y1 - y0; const e1z = z1 - z0;
        const e2x = x2 - x0; const e2y = y2 - y0; const e2z = z2 - z0;
        let gnx = e1y * e2z - e1z * e2y;
        let gny = e1z * e2x - e1x * e2z;
        let gnz = e1x * e2y - e1y * e2x;
        const glen2 = gnx * gnx + gny * gny + gnz * gnz;
        if (glen2 < 1e-10) continue;
        const invLen = 1 / Math.sqrt(glen2);
        gnx *= invLen; gny *= invLen; gnz *= invLen;

        // Only attach to faces roughly oriented toward the projector normal
        // (skips perpendicular sides/walls and back-facing surfaces).
        if (gnx * pnx + gny * pny + gnz * pnz < 0.35) continue;

        // Transform the 3 triangle vertices into projector-local space.
        let dx = x0 - px; let dy = y0 - py; let dz = z0 - pz;
        _clipBufA[0] = dx * tx + dy * ty + dz * tz;
        _clipBufA[1] = dx * bx + dy * by + dz * bz;
        _clipBufA[2] = dx * pnx + dy * pny + dz * pnz;

        dx = x1 - px; dy = y1 - py; dz = z1 - pz;
        _clipBufA[3] = dx * tx + dy * ty + dz * tz;
        _clipBufA[4] = dx * bx + dy * by + dz * bz;
        _clipBufA[5] = dx * pnx + dy * pny + dz * pnz;

        dx = x2 - px; dy = y2 - py; dz = z2 - pz;
        _clipBufA[6] = dx * tx + dy * ty + dz * tz;
        _clipBufA[7] = dx * bx + dy * by + dz * bz;
        _clipBufA[8] = dx * pnx + dy * pny + dz * pnz;

        let count = clipPolyBoxPlane(_clipBufA, 3, _clipBufB, 0, 1, hx);
        if (count < 3) continue;
        count = clipPolyBoxPlane(_clipBufB, count, _clipBufA, 0, -1, hx);
        if (count < 3) continue;
        count = clipPolyBoxPlane(_clipBufA, count, _clipBufB, 1, 1, hy);
        if (count < 3) continue;
        count = clipPolyBoxPlane(_clipBufB, count, _clipBufA, 1, -1, hy);
        if (count < 3) continue;
        count = clipPolyBoxPlane(_clipBufA, count, _clipBufB, 2, 1, hz);
        if (count < 3) continue;
        count = clipPolyBoxPlane(_clipBufB, count, _clipBufA, 2, -1, hz);
        if (count < 3) continue;

        const lox = gnx * lift;
        const loy = gny * lift;
        const loz = gnz * lift;
        const a0x = _clipBufA[0]; const a0y = _clipBufA[1]; const a0z = _clipBufA[2];
        const w0x = a0x * tx + a0y * bx + a0z * pnx + lox;
        const w0y = a0x * ty + a0y * by + a0z * pny + loy;
        const w0z = a0x * tz + a0y * bz + a0z * pnz + loz;
        const u0 = a0x * inv2Hx + 0.5;
        const v0 = a0y * inv2Hy + 0.5;

        for (let k = 1; k + 1 < count; k++) {
          const ka = k * 3;
          const kb = (k + 1) * 3;
          const ax = _clipBufA[ka]; const ay = _clipBufA[ka + 1]; const az = _clipBufA[ka + 2];
          const cx = _clipBufA[kb]; const cy = _clipBufA[kb + 1]; const cz = _clipBufA[kb + 2];

          outPos.push(
            w0x, w0y, w0z,
            ax * tx + ay * bx + az * pnx + lox,
            ax * ty + ay * by + az * pny + loy,
            ax * tz + ay * bz + az * pnz + loz,
            cx * tx + cy * bx + cz * pnx + lox,
            cx * ty + cy * by + cz * pny + loy,
            cx * tz + cy * bz + cz * pnz + loz,
          );
          outNorm.push(gnx, gny, gnz, gnx, gny, gnz, gnx, gny, gnz);
          outUv.push(
            u0, v0,
            ax * inv2Hx + 0.5, ay * inv2Hy + 0.5,
            cx * inv2Hx + 0.5, cy * inv2Hy + 0.5,
          );
          if (outPos.length >= maxTris * 9) return;
        }
      }
    };

    for (let t = 0; t < targets.length; t++) {
      const mesh = targets[t];
      if (!isScorchableMesh(mesh)) continue;
      mesh.updateWorldMatrix(true, false);
      if (mesh.isInstancedMesh) {
        const count = mesh.count | 0;
        for (let inst = 0; inst < count; inst++) {
          mesh.getMatrixAt(inst, _m4B);
          _m4.multiplyMatrices(mesh.matrixWorld, _m4B);
          clipGeometry(mesh.geometry, _m4);
          if (outPos.length >= maxTris * 9) break;
        }
      } else {
        clipGeometry(mesh.geometry, mesh.matrixWorld);
      }
      if (outPos.length >= maxTris * 9) break;
    }

    if (outPos.length === 0) return false;

    const mesh = this.meshes[slot];
    const oldGeo = mesh.geometry;
    const nextGeo = new THREE.BufferGeometry();
    nextGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
    nextGeo.setAttribute('normal', new THREE.Float32BufferAttribute(outNorm, 3));
    nextGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2));
    nextGeo.computeBoundingSphere();
    mesh.geometry = nextGeo;
    if (oldGeo) oldGeo.dispose();

    const mat = this.materials[slot];
    if (this.textures.length > 0) {
      mat.map = this.textures[randInt(0, this.textures.length - 1)];
    }
    mat.opacity = this.baseOpacity;
    mesh.position.set(px, py, pz);
    mesh.visible = true;
    this.life[slot] = life;
    return true;
  }

  update(dt) {
    for (let i = 0; i < this.capacity; i++) {
      const life = this.life[i];
      if (life <= 0) continue;
      const next = life - dt;
      if (next <= 0) {
        this.life[i] = 0;
        this.meshes[i].visible = false;
        continue;
      }
      this.life[i] = next;
      if (next < 2.5) {
        this.materials[i].opacity = this.baseOpacity * (next / 2.5);
      }
    }
  }

  activeCount() {
    let n = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] > 0) n++;
    }
    return n;
  }

  reset() {
    for (let i = 0; i < this.capacity; i++) {
      this.life[i] = 0;
      this.meshes[i].visible = false;
      this.materials[i].opacity = this.baseOpacity;
    }
  }

  dispose() {
    for (let i = 0; i < this.capacity; i++) {
      if (this.meshes[i].geometry) this.meshes[i].geometry.dispose();
      this.materials[i].dispose();
    }
  }
}

