/**
 * SANDSTRIKE // src/effects/pools/ring-beam-pool.js
 * Expanding shockwave ring pool & vertical teleport energy beam pool.
 */
import * as THREE from 'three';
import { HALF_PI, clamp, lerp, rand, _qA, _qB, _AXIS_X, _AXIS_Z } from '../shared.js';

const RING_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const RING_FRAG = /* glsl */ `
uniform float uProgress;
uniform float uOpacity;
uniform float uSeed;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float radius = mix(0.16, 0.94, uProgress);
  float thick = mix(0.34, 0.05, uProgress);
  float d = (r - radius) / thick;
  float ring = exp(-d * d * 1.6);
  float ang = atan(p.y, p.x);
  float wobble = 0.82 + 0.18 * sin(ang * 6.0 + uSeed * 21.0 + uProgress * 9.0) * sin(ang * 3.0 - uSeed * 7.0);
  ring *= wobble;
  float dInner = (r - radius * 0.6) / (thick * 2.4);
  float inner = exp(-dInner * dInner) * 0.14 * (1.0 - uProgress);
  float alpha = clamp(ring + inner, 0.0, 1.0) * uOpacity;
  if (alpha < 0.003) discard;
  vec3 color = mix(uColor, vec3(1.0, 0.93, 0.82), clamp(ring * 0.55, 0.0, 1.0));
  color *= (1.0 + 2.1 * (1.0 - uProgress));
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const BEAM_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const BEAM_FRAG = /* glsl */ `
uniform float uProgress;
uniform float uOpacity;
uniform float uSeed;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  float x = abs(vUv.x - 0.5) * 2.0;
  float y = vUv.y;
  float core = exp(-x * x * 7.0);
  float edge = exp(-x * x * 2.1) * 0.34;
  float bands = 0.7 + 0.3 * sin(y * 26.0 - uProgress * 32.0 + uSeed * 17.0);
  float streak = 0.78 + 0.22 * sin(x * 17.0 + y * 3.0 + uSeed * 11.0);
  float scan = 0.78 + 0.22 * sin(y * 92.0 + uProgress * 3.0);
  float bottom = smoothstep(0.0, 0.1, y) * (0.4 + 0.6 * (1.0 - y));
  float reveal = smoothstep(0.0, 0.2, uProgress) * (1.0 - smoothstep(0.55, 1.0, uProgress));
  float alpha = (core * 0.8 + edge) * bands * streak * bottom * reveal * uOpacity;
  if (alpha < 0.003) discard;
  vec3 color = uColor * (0.8 + 1.05 * core) * scan;
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;


// ---------------------------------------------------------------------------
// Shockwave ring pool (custom shader plane: air ring + ground dust ring)
// ---------------------------------------------------------------------------

export class RingPool {
  constructor(root, geometry, capacity) {
    this.capacity = capacity;
    this.cursor = 0;
    this.entries = [];
    for (let i = 0; i < capacity; i++) {
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uProgress: { value: 0 },
          uOpacity: { value: 0 },
          uSeed: { value: 0 },
          uColor: { value: new THREE.Color(1, 1, 1) },
        },
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: true,
        fog: false,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 25;
      root.add(mesh);
      this.entries.push({
        mesh,
        material,
        active: false,
        t: 0,
        dur: 1,
        r0: 0.2,
        r1: 2,
        opacity: 1,
        flat: false,
        roll: 0,
        quat: new THREE.Quaternion(),
      });
    }
  }

  spawn(x, y, z, r0, r1, dur, r, g, b, opacity, flat, roll) {
    const entry = this.entries[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    entry.active = true;
    entry.t = 0;
    entry.dur = dur;
    entry.r0 = r0;
    entry.r1 = r1;
    entry.opacity = opacity;
    entry.flat = flat;
    entry.roll = roll;
    entry.mesh.position.set(x, y, z);
    entry.mesh.visible = true;
    if (flat) {
      _qA.setFromAxisAngle(_AXIS_X, -HALF_PI);
      _qB.setFromAxisAngle(_AXIS_Z, roll);
      entry.quat.copy(_qA).multiply(_qB);
      entry.mesh.quaternion.copy(entry.quat);
    }
    entry.material.uniforms.uColor.value.setRGB(r, g, b);
    entry.material.uniforms.uSeed.value = rand(0, 10);
    entry.material.uniforms.uProgress.value = 0;
    entry.material.uniforms.uOpacity.value = 0;
  }

  update(dt, camera) {
    for (let i = 0; i < this.capacity; i++) {
      const entry = this.entries[i];
      if (!entry.active) continue;
      entry.t += dt;
      const p = entry.t / entry.dur;
      if (p >= 1) {
        entry.active = false;
        entry.mesh.visible = false;
        continue;
      }
      const ease = 1 - Math.pow(1 - p, 2.6);
      const size = Math.max(0.001, entry.r0 + (entry.r1 - entry.r0) * ease);
      entry.mesh.scale.set(size, size, 1);
      const fadeIn = p < 0.06 ? p / 0.06 : 1;
      entry.material.uniforms.uProgress.value = p;
      entry.material.uniforms.uOpacity.value = entry.opacity * fadeIn * Math.pow(1 - p, 1.45);
      if (!entry.flat) {
        if (camera) entry.mesh.quaternion.copy(camera.quaternion);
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
    for (let i = 0; i < this.capacity; i++) this.entries[i].material.dispose();
  }
}

// ---------------------------------------------------------------------------
// Teleport beam pool (cylindrical billboard with a scrolling energy shader)
// ---------------------------------------------------------------------------

export class BeamPool {
  constructor(root, geometry, capacity) {
    this.capacity = capacity;
    this.cursor = 0;
    this.entries = [];
    for (let i = 0; i < capacity; i++) {
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uProgress: { value: 0 },
          uOpacity: { value: 0 },
          uSeed: { value: 0 },
          uColor: { value: new THREE.Color(1, 1, 1) },
        },
        vertexShader: BEAM_VERT,
        fragmentShader: BEAM_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: true,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: true,
        fog: false,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 24;
      root.add(mesh);
      this.entries.push({ mesh, material, active: false, t: 0, dur: 0.6 });
    }
  }

  spawn(x, feetY, z, width, height, dur, r, g, b, opacity) {
    const entry = this.entries[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    entry.active = true;
    entry.t = 0;
    entry.dur = dur;
    entry.mesh.position.set(x, feetY + height * 0.5, z);
    entry.mesh.scale.set(width, height, 1);
    entry.mesh.visible = true;
    entry.material.uniforms.uColor.value.setRGB(r, g, b);
    entry.material.uniforms.uSeed.value = rand(0, 10);
    entry.material.uniforms.uOpacity.value = opacity;
  }

  update(dt, camera) {
    const camX = camera ? camera.position.x : 0;
    const camZ = camera ? camera.position.z : 0;
    for (let i = 0; i < this.capacity; i++) {
      const entry = this.entries[i];
      if (!entry.active) continue;
      entry.t += dt;
      const p = entry.t / entry.dur;
      if (p >= 1) {
        entry.active = false;
        entry.mesh.visible = false;
        continue;
      }
      entry.material.uniforms.uProgress.value = p;
      const pos = entry.mesh.position;
      entry.mesh.rotation.set(0, Math.atan2(camX - pos.x, camZ - pos.z), 0);
    }
  }

  reset() {
    for (let i = 0; i < this.capacity; i++) {
      this.entries[i].active = false;
      this.entries[i].mesh.visible = false;
    }
  }

  dispose() {
    for (let i = 0; i < this.capacity; i++) this.entries[i].material.dispose();
  }
}

