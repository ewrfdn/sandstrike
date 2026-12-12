/**
 * SANDSTRIKE // src/effects/pools/chunk-pool.js
 * Instanced tumbling rigid-body pool (debris chunks, brass shell casings).
 */
import * as THREE from 'three';
import {
  TAU, clamp, rand, num, _vA, _vB, _qA, _qB, _qC, _m4, _col, _AXIS_X, _AXIS_Y, _AXIS_Z,
} from '../shared.js';

// ---------------------------------------------------------------------------
// Instanced chunk pool (debris + shell casings): gravity, floor bounce, tumble
// ---------------------------------------------------------------------------

export class ChunkPool {
  constructor(root, options) {
    const capacity = options.capacity;
    this.capacity = capacity;
    this.count = 0;
    this.cursor = 0;
    this.gravity = num(options.gravity, 19);
    this.restitution = num(options.restitution, 0.34);
    this.friction = num(options.friction, 0.62);
    this.restRadius = num(options.restRadius, 0.075);
    this.floorY = num(options.floorY, 0);

    const mesh = new THREE.InstancedMesh(options.geometry, options.material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = num(options.renderOrder, 1);
    root.add(mesh);

    this.mesh = mesh;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.quat = new Float32Array(capacity * 4);
    this.ang = new Float32Array(capacity * 3);
    this.scl = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.baseLife = new Float32Array(capacity);
  }

  spawn(px, py, pz, vx, vy, vz, sx, sy, sz, r, g, b, life, spin) {
    if (!(life > 0)) return false;
    // A full pool recycles its oldest entry instead of dropping the new one, so
    // things like shell casings always match the number of shots fired.
    let i;
    if (this.count < this.capacity) {
      i = this.count++;
    } else {
      i = this.cursor;
      this.cursor = (this.cursor + 1) % this.capacity;
    }
    const i3 = i * 3;
    const i4 = i * 4;
    this.pos[i3] = px;
    this.pos[i3 + 1] = py;
    this.pos[i3 + 2] = pz;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    // Random unit quaternion for initial orientation.
    let qx = rand(-1, 1);
    let qy = rand(-1, 1);
    let qz = rand(-1, 1);
    let qw = rand(-1, 1);
    const ql = Math.hypot(qx, qy, qz, qw) || 1;
    this.quat[i4] = qw / ql;
    this.quat[i4 + 1] = qx / ql;
    this.quat[i4 + 2] = qy / ql;
    this.quat[i4 + 3] = qz / ql;
    const axisX = rand(-1, 1);
    const axisY = rand(-1, 1);
    const axisZ = rand(-1, 1);
    const al = Math.hypot(axisX, axisY, axisZ) || 1;
    this.ang[i3] = (axisX / al) * spin;
    this.ang[i3 + 1] = (axisY / al) * spin;
    this.ang[i3 + 2] = (axisZ / al) * spin;
    this.scl[i3] = sx;
    this.scl[i3 + 1] = sy;
    this.scl[i3 + 2] = sz;
    this.col[i3] = r;
    this.col[i3 + 1] = g;
    this.col[i3 + 2] = b;
    this.life[i] = life;
    this.baseLife[i] = life;
    return true;
  }

  update(dt) {
    if (this.count === 0) {
      if (this.mesh.visible) {
        this.mesh.visible = false;
        this.mesh.count = 0;
      }
      return;
    }
    const pos = this.pos;
    const vel = this.vel;
    const quat = this.quat;
    const ang = this.ang;
    const scl = this.scl;
    const col = this.col;
    const life = this.life;
    const gravity = this.gravity;
    let w = 0;
    for (let i = 0; i < this.count; i++) {
      const lifeLeft = life[i] - dt;
      if (lifeLeft <= 0) continue;
      life[i] = lifeLeft;
      const i3 = i * 3;
      const i4 = i * 4;
      const sx = scl[i3];
      const sy = scl[i3 + 1];
      const sz = scl[i3 + 2];
      let px = pos[i3];
      let py = pos[i3 + 1];
      let pz = pos[i3 + 2];
      let vx = vel[i3];
      let vy = vel[i3 + 1];
      let vz = vel[i3 + 2];
      vy -= gravity * dt;
      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;

      const rest = this.floorY + this.restRadius * Math.max(sx, sy, sz);
      if (py < rest) {
        py = rest;
        if (vy < 0) {
          vy = -vy * this.restitution;
          if (vy < 0.65) vy = 0;
          vx *= this.friction;
          vz *= this.friction;
          ang[i3] *= 0.55;
          ang[i3 + 1] *= 0.55;
          ang[i3 + 2] *= 0.55;
        }
      }

      // Integrate orientation: q' = normalize(q + 0.5 * w * q * dt)
      let qw = quat[i4];
      let qx = quat[i4 + 1];
      let qy = quat[i4 + 2];
      let qz = quat[i4 + 3];
      const ax = ang[i3] * dt * 0.5;
      const ay = ang[i3 + 1] * dt * 0.5;
      const az = ang[i3 + 2] * dt * 0.5;
      if (ax !== 0 || ay !== 0 || az !== 0) {
        const dw = -(ax * qx + ay * qy + az * qz);
        const dqx = qw * ax + (ay * qz - az * qy);
        const dqy = qw * ay + (az * qx - ax * qz);
        const dqz = qw * az + (ax * qy - ay * qx);
        qw += dw;
        qx += dqx;
        qy += dqy;
        qz += dqz;
        const ql = Math.hypot(qw, qx, qy, qz) || 1;
        qw /= ql;
        qx /= ql;
        qy /= ql;
        qz /= ql;
      }

      let fade = 1;
      if (lifeLeft < 0.4) fade = Math.max(0.001, lifeLeft / 0.4);

      // Write the integrated state back to slot w (w === i when nothing died,
      // and this write is what actually advances the particle — skipping it
      // used to freeze casings and debris in mid-air).
      const w3 = w * 3;
      const w4 = w * 4;
      pos[w3] = px; pos[w3 + 1] = py; pos[w3 + 2] = pz;
      vel[w3] = vx; vel[w3 + 1] = vy; vel[w3 + 2] = vz;
      quat[w4] = qw; quat[w4 + 1] = qx; quat[w4 + 2] = qy; quat[w4 + 3] = qz;
      ang[w3] = ang[i3]; ang[w3 + 1] = ang[i3 + 1]; ang[w3 + 2] = ang[i3 + 2];
      scl[w3] = sx; scl[w3 + 1] = sy; scl[w3 + 2] = sz;
      col[w3] = col[i3]; col[w3 + 1] = col[i3 + 1]; col[w3 + 2] = col[i3 + 2];
      life[w] = lifeLeft;
      this.baseLife[w] = this.baseLife[i];
      _vA.set(px, py, pz);
      _qC.set(qx, qy, qz, qw);
      _vB.set(sx * fade, sy * fade, sz * fade);
      _m4.compose(_vA, _qC, _vB);
      this.mesh.setMatrixAt(w, _m4);
      _col.setRGB(col[w3], col[w3 + 1], col[w3 + 2]);
      this.mesh.setColorAt(w, _col);
      w++;
    }
    this.count = w;
    this.mesh.count = w;
    this.mesh.visible = w > 0;
    if (w > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }
  }

  reset() {
    this.count = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  dispose() {
    // Geometry/material are shared and disposed by Effects.
  }
}

