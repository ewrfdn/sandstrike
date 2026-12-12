/**
 * SANDSTRIKE // src/effects/pools/tracer-pool.js
 * View-aligned HDR ribbon bullet tracer pool.
 */
import * as THREE from 'three';
import { clamp, _vA } from '../shared.js';

const TRACER_VERT = /* glsl */ `
attribute vec3 aColor;
uniform float uFogDensity;
varying vec2 vUv;
varying vec3 vColor;
varying float vFog;
void main() {
  vUv = uv;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vFog = 1.0 - exp(-uFogDensity * uFogDensity * mv.z * mv.z);
  gl_Position = projectionMatrix * mv;
}
`;

const TRACER_FRAG = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vFog;
void main() {
  // Clamp before any pow(): interpolated varyings can land a hair outside
  // [0,1], and pow(negative, fractional) is undefined and yields NaN on
  // D3D11. A single NaN texel here poisons the HDR buffer, the bloom mip
  // chain then smears it into a screen-wide black band.
  float across = clamp(abs(vUv.x * 2.0 - 1.0), 0.0, 1.0);
  float along = clamp(vUv.y, 0.0, 1.0);
  float core = pow(1.0 - across, 3.2);
  float soft = pow(1.0 - across, 1.15) * 0.24;
  float along2 = along * along;
  float shape = (core + soft) * pow(along, 1.12);
  float alpha = clamp(shape, 0.0, 1.0);
  if (!(alpha >= 0.004)) discard;
  vec3 color = vColor * (1.0 + 2.4 * core * along2);
  color *= (1.0 - clamp(vFog, 0.0, 1.0));
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;


// ---------------------------------------------------------------------------
// Tracer pool (own quad geometry per tracer, world-space billboarded ribbon)
// ---------------------------------------------------------------------------

export class TracerPool {
  constructor(root, capacity, fogColor, fogDensity) {
    this.capacity = capacity;
    this.cursor = 0;
    this.entries = [];

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uFogDensity: { value: fogDensity },
        uFogColor: { value: new THREE.Color().copy(fogColor) },
      },
      vertexShader: TRACER_VERT,
      fragmentShader: TRACER_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
      fog: false,
    });

    const uv = new Float32Array(16);
    for (let q = 0; q < 2; q++) {
      const o = q * 8;
      uv[o] = 0; uv[o + 1] = 0;
      uv[o + 2] = 1; uv[o + 3] = 0;
      uv[o + 4] = 1; uv[o + 5] = 1;
      uv[o + 6] = 0; uv[o + 7] = 1;
    }
    const index = new Uint16Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);

    for (let i = 0; i < capacity; i++) {
      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(new Float32Array(24), 3);
      const colAttr = new THREE.BufferAttribute(new Float32Array(24), 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      colAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('aColor', colAttr);
      geo.setAttribute('uv', new THREE.BufferAttribute(uv.slice(), 2));
      geo.setIndex(new THREE.BufferAttribute(index.slice(), 1));
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.renderOrder = 30;
      mesh.visible = false;
      root.add(mesh);
      this.entries.push({
        active: false,
        mesh,
        geo,
        posAttr,
        colAttr,
        ax: 0, ay: 0, az: 0,
        dx: 0, dy: 0, dz: 0,
        dist: 0,
        t: 0,
        duration: 0.07,
        width: 0.035,
        trail: 2,
        r: 1, g: 1, b: 1,
      });
    }
  }

  spawn(ax, ay, az, bx, by, bz, dist, dx, dy, dz, r, g, b, width, duration, trailScale) {
    const entry = this.entries[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    entry.active = true;
    entry.ax = ax; entry.ay = ay; entry.az = az;
    entry.dx = dx; entry.dy = dy; entry.dz = dz;
    entry.dist = dist;
    entry.t = 0;
    entry.duration = duration;
    entry.width = width * 1.5;
    entry.trail = clamp(dist * trailScale, 1.2, 46);
    entry.r = r; entry.g = g; entry.b = b;
    entry.mesh.visible = true;
    // Full brightness at spawn; update() writes the moving ribbon.
    const col = entry.colAttr.array;
    for (let v = 0; v < 4; v++) {
      col[v * 3] = r;
      col[v * 3 + 1] = g;
      col[v * 3 + 2] = b;
    }
    for (let v = 4; v < 8; v++) {
      col[v * 3] = r * 0.36;
      col[v * 3 + 1] = g * 0.36;
      col[v * 3 + 2] = b * 0.36;
    }
    entry.colAttr.needsUpdate = true;
  }

  update(dt, camera) {
    const camX = camera ? camera.position.x : 0;
    const camY = camera ? camera.position.y : 0;
    const camZ = camera ? camera.position.z : 0;
    for (let i = 0; i < this.capacity; i++) {
      const entry = this.entries[i];
      if (!entry.active) continue;
      entry.t += dt;
      if (entry.t >= entry.duration + 0.055) {
        entry.active = false;
        entry.mesh.visible = false;
        continue;
      }
      const travel = Math.min(1, entry.t / entry.duration);
      const headD = entry.dist * travel;
      const tailD = Math.max(0, headD - entry.trail);
      const fade = entry.t > entry.duration ? 1 - (entry.t - entry.duration) / 0.055 : 1;
      const ax = entry.ax;
      const ay = entry.ay;
      const az = entry.az;
      const dx = entry.dx;
      const dy = entry.dy;
      const dz = entry.dz;
      const hx = ax + dx * headD;
      const hy = ay + dy * headD;
      const hz = az + dz * headD;
      const tx = ax + dx * tailD;
      const ty = ay + dy * tailD;
      const tz = az + dz * tailD;

      // Billboard the ribbon around its axis, facing the camera as much as possible.
      const mx = (hx + tx) * 0.5 - camX;
      const my = (hy + ty) * 0.5 - camY;
      const mz = (hz + tz) * 0.5 - camZ;
      let sxx = dy * mz - dz * my;
      let syy = dz * mx - dx * mz;
      let szz = dx * my - dy * mx;
      let sl = Math.hypot(sxx, syy, szz);
      if (sl < 1e-4) {
        // Axis ~parallel to view direction: any perpendicular works.
        sxx = -dz;
        syy = 0;
        szz = dx;
        sl = Math.hypot(sxx, syy, szz);
        if (sl < 1e-4) {
          sxx = 1;
          syy = 0;
          szz = 0;
          sl = 1;
        }
      }
      sxx /= sl;
      syy /= sl;
      szz /= sl;

      const width = entry.width * fade;
      const wTail = width * 0.32;
      const wHead = width;
      const hwTail = wTail * 5.5;
      const hwHead = wHead * 5.5;

      const pos = entry.posAttr.array;
      // core ribbon
      pos[0] = tx + sxx * wTail; pos[1] = ty + syy * wTail; pos[2] = tz + szz * wTail;
      pos[3] = tx - sxx * wTail; pos[4] = ty - syy * wTail; pos[5] = tz - szz * wTail;
      pos[6] = hx - sxx * wHead; pos[7] = hy - syy * wHead; pos[8] = hz - szz * wHead;
      pos[9] = hx + sxx * wHead; pos[10] = hy + syy * wHead; pos[11] = hz + szz * wHead;
      // halo ribbon
      pos[12] = tx + sxx * hwTail; pos[13] = ty + syy * hwTail; pos[14] = tz + szz * hwTail;
      pos[15] = tx - sxx * hwTail; pos[16] = ty - syy * hwTail; pos[17] = tz - szz * hwTail;
      pos[18] = hx - sxx * hwHead; pos[19] = hy - syy * hwHead; pos[20] = hz - szz * hwHead;
      pos[21] = hx + sxx * hwHead; pos[22] = hy + syy * hwHead; pos[23] = hz + szz * hwHead;
      entry.posAttr.needsUpdate = true;

      if (fade < 1) {
        const col = entry.colAttr.array;
        for (let v = 0; v < 4; v++) {
          col[v * 3] = entry.r * fade;
          col[v * 3 + 1] = entry.g * fade;
          col[v * 3 + 2] = entry.b * fade;
        }
        for (let v = 4; v < 8; v++) {
          col[v * 3] = entry.r * 0.36 * fade;
          col[v * 3 + 1] = entry.g * 0.36 * fade;
          col[v * 3 + 2] = entry.b * 0.36 * fade;
        }
        entry.colAttr.needsUpdate = true;
      }
    }
  }

  reset() {
    for (let i = 0; i < this.capacity; i++) {
      this.entries[i].active = false;
      this.entries[i].mesh.visible = false;
    }
  }

  dispose() {
    for (let i = 0; i < this.capacity; i++) this.entries[i].geo.dispose();
    this.material.dispose();
  }
}

