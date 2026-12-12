/**
 * SANDSTRIKE // src/effects/pools/billboard-pool.js
 * Instanced HDR billboard particle pool (glow, fire, smoke, flashes, stars).
 */
import * as THREE from 'three';
import { clamp, num } from '../shared.js';

const BILLBOARD_VERT = /* glsl */ `
attribute vec3 iPos;
attribute vec2 iSize;
attribute vec4 iColor;
attribute float iRot;
uniform float uFogDensity;
varying vec2 vUv;
varying vec4 vColor;
varying float vFog;
void main() {
  vUv = uv;
  vColor = iColor;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  float c = cos(iRot);
  float s = sin(iRot);
  mv.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * iSize;
  float depth = mv.z;
  vFog = 1.0 - exp(-uFogDensity * uFogDensity * depth * depth);
  gl_Position = projectionMatrix * mv;
}
`;

const BILLBOARD_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec2 vUv;
varying vec4 vColor;
varying float vFog;
void main() {
  vec4 tex = texture2D(uMap, vUv);
  float alpha = tex.a * vColor.a;
  if (alpha < 0.0025) discard;
  vec3 color = tex.rgb * vColor.rgb;
  #ifdef ADDITIVE_FX
    color *= (1.0 - vFog);
    if (max(color.r, max(color.g, color.b)) < 0.003) discard;
  #else
    color = mix(color, uFogColor, clamp(vFog * 0.9, 0.0, 1.0));
  #endif
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;


// ---------------------------------------------------------------------------
// Instanced billboard particle system
// ---------------------------------------------------------------------------

export class BillboardPool {
  constructor(root, options) {
    const capacity = options.capacity;
    this.capacity = capacity;
    this.count = 0;
    this.fadePow = num(options.fadePow, 1.25);
    this.windX = num(options.windX, 0);
    this.windZ = num(options.windZ, 0);

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3),
    );
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2, 0, 2, 3]), 1));

    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.aSize = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.aRot = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    this.aPos.setUsage(THREE.DynamicDrawUsage);
    this.aSize.setUsage(THREE.DynamicDrawUsage);
    this.aColor.setUsage(THREE.DynamicDrawUsage);
    this.aRot.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.aPos);
    geo.setAttribute('iSize', this.aSize);
    geo.setAttribute('iColor', this.aColor);
    geo.setAttribute('iRot', this.aRot);
    geo.instanceCount = 0;

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: options.texture },
        uFogColor: { value: new THREE.Color().copy(options.fogColor) },
        uFogDensity: { value: num(options.fogDensity, 0) },
      },
      vertexShader: BILLBOARD_VERT,
      fragmentShader: BILLBOARD_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: options.depthTest !== false,
      blending: options.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      defines: options.additive ? { ADDITIVE_FX: '' } : {},
      side: THREE.DoubleSide,
      toneMapped: true,
      fog: false,
    });

    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = num(options.renderOrder, 20);
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    root.add(mesh);

    this.geo = geo;
    this.material = material;
    this.mesh = mesh;

    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.sx0 = new Float32Array(capacity);
    this.sx1 = new Float32Array(capacity);
    this.sy0 = new Float32Array(capacity);
    this.sy1 = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.r = new Float32Array(capacity);
    this.g = new Float32Array(capacity);
    this.b = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.rot = new Float32Array(capacity);
    this.spin = new Float32Array(capacity);
  }

  /**
   * @param {number} px @param {number} py @param {number} pz
   * @param {number} vx @param {number} vy @param {number} vz
   * @param {number} sx0 @param {number} sx1  size across start/end (world units)
   * @param {number} sy0 @param {number} sy1  size along start/end (world units)
   * @param {number} life @param {number} r @param {number} g @param {number} b
   * @param {number} alpha @param {number} drag @param {number} grav
   * @param {number} rot @param {number} spin
   */
  spawn(px, py, pz, vx, vy, vz, sx0, sx1, sy0, sy1, life, r, g, b, alpha, drag, grav, rot, spin) {
    if (this.count >= this.capacity || !(life > 0)) return false;
    const i = this.count++;
    const i3 = i * 3;
    this.pos[i3] = px;
    this.pos[i3 + 1] = py;
    this.pos[i3 + 2] = pz;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    this.sx0[i] = sx0;
    this.sx1[i] = sx1;
    this.sy0[i] = sy0;
    this.sy1[i] = sy1;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.r[i] = r;
    this.g[i] = g;
    this.b[i] = b;
    this.alpha[i] = alpha;
    this.drag[i] = drag;
    this.grav[i] = grav;
    this.rot[i] = rot;
    this.spin[i] = spin;
    return true;
  }

  update(dt) {
    if (this.count === 0) {
      if (this.mesh.visible) {
        this.mesh.visible = false;
        this.geo.instanceCount = 0;
      }
      return;
    }
    const cap = this.capacity;
    const pos = this.pos;
    const vel = this.vel;
    const lifeArr = this.life;
    const maxLife = this.maxLife;
    const sx0 = this.sx0;
    const sx1 = this.sx1;
    const sy0 = this.sy0;
    const sy1 = this.sy1;
    const dragArr = this.drag;
    const gravArr = this.grav;
    const rotArr = this.rot;
    const spinArr = this.spin;
    const aPos = this.aPos.array;
    const aSize = this.aSize.array;
    const aColor = this.aColor.array;
    const aRot = this.aRot.array;
    const fadePow = this.fadePow;
    const windX = this.windX;
    const windZ = this.windZ;
    let w = 0;

    for (let i = 0; i < this.count; i++) {
      const lifeLeft = lifeArr[i] - dt;
      if (lifeLeft <= 0) continue;
      lifeArr[i] = lifeLeft;
      const i3 = i * 3;
      let px = pos[i3];
      let py = pos[i3 + 1];
      let pz = pos[i3 + 2];
      let vx = vel[i3];
      let vy = vel[i3 + 1];
      let vz = vel[i3 + 2];
      const drag = dragArr[i];
      if (drag > 0) {
        const damp = Math.max(0, 1 - drag * dt);
        vx *= damp;
        vy *= damp;
        vz *= damp;
      }
      vy -= gravArr[i] * dt;
      px += (vx + windX) * dt;
      py += vy * dt;
      pz += (vz + windZ) * dt;

      const t = 1 - lifeLeft / maxLife[i];
      const ease = t * t * (3 - 2 * t);
      const sizeX = sx0[i] + (sx1[i] - sx0[i]) * ease;
      const sizeY = sy0[i] + (sy1[i] - sy0[i]) * ease;
      let fadeIn = t < 0.07 ? t / 0.07 : 1;
      const fadeOut = Math.pow(1 - t, fadePow);
      const alpha = this.alpha[i] * fadeIn * fadeOut;
      const rot = rotArr[i] + spinArr[i] * dt;
      rotArr[i] = rot;

      // Compact in place: move live particle data to write cursor.
      if (w !== i) {
        const w3 = w * 3;
        pos[w3] = px;
        pos[w3 + 1] = py;
        pos[w3 + 2] = pz;
        vel[w3] = vx;
        vel[w3 + 1] = vy;
        vel[w3 + 2] = vz;
        sx0[w] = sx0[i];
        sx1[w] = sx1[i];
        sy0[w] = sy0[i];
        sy1[w] = sy1[i];
        lifeArr[w] = lifeLeft;
        maxLife[w] = maxLife[i];
        this.r[w] = this.r[i];
        this.g[w] = this.g[i];
        this.b[w] = this.b[i];
        this.alpha[w] = this.alpha[i];
        dragArr[w] = drag;
        gravArr[w] = gravArr[i];
        rotArr[w] = rot;
        spinArr[w] = spinArr[i];
      }
      const w3 = w * 3;
      const w4 = w * 4;
      aPos[w3] = px;
      aPos[w3 + 1] = py;
      aPos[w3 + 2] = pz;
      aSize[w * 2] = sizeX;
      aSize[w * 2 + 1] = sizeY;
      aColor[w4] = this.r[w];
      aColor[w4 + 1] = this.g[w];
      aColor[w4 + 2] = this.b[w];
      aColor[w4 + 3] = alpha;
      aRot[w] = rot;
      w++;
    }

    this.count = w;
    this.geo.instanceCount = w;
    this.mesh.visible = w > 0;
    if (w > 0) {
      this.aPos.clearUpdateRanges();
      this.aPos.addUpdateRange(0, w * 3);
      this.aPos.needsUpdate = true;
      this.aSize.clearUpdateRanges();
      this.aSize.addUpdateRange(0, w * 2);
      this.aSize.needsUpdate = true;
      this.aColor.clearUpdateRanges();
      this.aColor.addUpdateRange(0, w * 4);
      this.aColor.needsUpdate = true;
      this.aRot.clearUpdateRanges();
      this.aRot.addUpdateRange(0, w);
      this.aRot.needsUpdate = true;
    }
  }

  reset() {
    this.count = 0;
    this.geo.instanceCount = 0;
    this.mesh.visible = false;
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
  }
}

