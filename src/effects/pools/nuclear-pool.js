/**
 * SANDSTRIKE // src/effects/pools/nuclear-pool.js
 * Pre-allocated 3D nuclear mushroom-cloud + exact-radius Mach shockwave pool.
 */
import * as THREE from 'three';
import { TAU, HALF_PI, clamp, lerp, rand, isNum, SMOKE_DARK } from '../shared.js';

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// NuclearBlastPool — pre-allocated 3D mushroom-cloud + exact-radius shockwave rig
// ---------------------------------------------------------------------------

const NUKE_FIREBALL_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  uniform float uTime;
  uniform float uBoil;
  void main() {
    vLocal = position;
    // Multi-octave boiling cauliflower displacement so the mushroom cap visibly churns
    float d1 = sin(position.x * 4.8 + uTime * 2.8) * cos(position.y * 4.2 - uTime * 3.2) * sin(position.z * 5.0 + uTime * 2.4);
    float d2 = sin(position.y * 8.5 - uTime * 5.2 + position.x * 5.8) * 0.42;
    float d3 = cos(position.z * 9.2 + position.x * 6.5 - uTime * 4.4) * 0.25;
    vec3 displaced = position + normal * ((d1 + d2 + d3) * uBoil);
    vec4 wp = modelMatrix * vec4(displaced, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const NUKE_FIREBALL_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  uniform float uTime;
  uniform float uHeat;
  uniform float uOpacity;
  void main() {
    float ndv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
    // Upward-churning volcanic ash folds + glowing magma cracks (high contrast against desert sky!)
    vec3 p = vLocal * 3.8 + vec3(0.0, -uTime * 1.45, 0.0);
    float n1 = sin(p.x * 2.1 + sin(p.z * 2.3 + uTime * 0.8)) * cos(p.y * 2.4 - uTime * 1.1);
    float n2 = sin(p.x * 4.7 - p.y * 4.1 + uTime * 2.1) * cos(p.z * 4.5 + uTime * 1.5);
    float n3 = sin((p.x + p.z) * 7.8 - p.y * 6.0 + uTime * 2.7) * 0.18;
    float n = clamp(0.46 + 0.34 * n1 + 0.22 * n2 + n3, 0.0, 1.0);

    // Underside of the mushroom cap glows incandescent while the upper dome cools to dark volcanic ash
    float bellyHot = smoothstep(0.38, -0.78, vLocal.y);
    float plasma = clamp(uHeat * 0.66 + n * 0.56 + bellyHot * 0.34 - 0.34, 0.0, 1.12);

    vec3 darkAsh    = vec3(0.085, 0.072, 0.066);
    vec3 warmAsh    = vec3(0.24, 0.16, 0.12);
    vec3 charredRed = vec3(0.95, 0.18, 0.025);
    vec3 orangeFire = vec3(1.85, 0.54, 0.06);
    vec3 goldCore   = vec3(2.40, 1.50, 0.62);

    vec3 col = mix(darkAsh, warmAsh, smoothstep(0.05, 0.28, plasma));
    col = mix(col, charredRed, smoothstep(0.26, 0.50, plasma));
    col = mix(col, orangeFire, smoothstep(0.48, 0.78, plasma));
    col = mix(col, goldCore, smoothstep(0.78, 1.08, plasma));

    // Soft silhouette feather prevents hard spherical outlines
    float edgeFeather = pow(ndv, 0.85);
    float alpha = edgeFeather * uOpacity * smoothstep(0.0, 0.12, plasma + 0.38);
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const NUKE_SHOCKDOME_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  void main() {
    vLocal = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const NUKE_SHOCKDOME_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  uniform float uTime;
  uniform float uOpacity;
  void main() {
    float ndv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
    // Razor-sharp pressurized Mach-shell rim + blazing ground-contact Mach-stem ring
    float rim = pow(1.0 - ndv, 2.35);
    float groundBand = smoothstep(0.22, 0.015, vLocal.y);
    float ripples = 0.88 + 0.12 * sin(vLocal.y * 38.0 - uTime * 30.0);
    float alpha = clamp((0.025 + rim * 0.76 + groundBand * 0.62) * ripples * uOpacity, 0.0, 0.90);
    if (alpha < 0.004) discard;
    // Translucent pressurized Mach condensation bubble with crisp luminous white-gold shock crest
    vec3 shellTint = vec3(0.48, 0.40, 0.32);
    vec3 shockCrest = vec3(2.05, 1.88, 1.58);
    vec3 col = mix(shellTint, shockCrest, clamp(rim * 1.2 + groundBand * 0.85, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const NUKE_GROUNDWAVE_VERT = /* glsl */ `
  varying vec2 vLocal;
  void main() {
    vLocal = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const NUKE_GROUNDWAVE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vLocal;
  uniform float uTime;
  uniform float uOpacity;
  void main() {
    float r = length(vLocal);
    if (r < 0.72 || r > 1.0) discard;
    float ang = atan(vLocal.y, vLocal.x);
    float turb = 0.72 + 0.28 * sin(ang * 14.0 + uTime * 9.0) * cos(ang * 9.0 - uTime * 6.5);
    // Razor-sharp bright leading pressure wall right at r = 0.92..1.00 (= EXACT damage radius!)
    float crest = smoothstep(0.89, 0.965, r) * smoothstep(1.0, 0.975, r);
    // Churning dark sand/dust shock wake immediately behind the crest (huge contrast on desert ground!)
    float wake = smoothstep(0.72, 0.84, r) * smoothstep(0.985, 0.90, r) * turb;
    vec3 dustCol = vec3(0.32, 0.22, 0.13);
    vec3 crestCol = vec3(2.65, 2.25, 1.55);
    vec3 col = mix(dustCol, crestCol, clamp(crest * 1.35, 0.0, 1.0));
    float alpha = clamp((wake * 0.78 + crest * 0.96) * uOpacity, 0.0, 0.96);
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const NUKE_WILSON_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  uniform float uTime;
  void main() {
    vLocal = position;
    float wave = sin(position.x * 6.0 + uTime * 2.2) * cos(position.y * 6.0 - uTime * 1.8) * 0.045;
    vec3 displaced = position + normal * wave;
    vec4 wp = modelMatrix * vec4(displaced, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const NUKE_WILSON_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  uniform float uTime;
  uniform float uOpacity;
  void main() {
    float ndv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
    float wisps = 0.68 + 0.32 * sin(vLocal.x * 7.5 + uTime * 2.2) * cos(vLocal.y * 7.5 - uTime * 1.8);
    float alpha = pow(ndv, 1.05) * wisps * uOpacity;
    if (alpha < 0.004) discard;
    vec3 col = mix(vec3(0.88, 0.87, 0.85), vec3(1.28, 1.24, 1.18), ndv);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.84));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const NUKE_STEM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  uniform float uTime;
  void main() {
    vUv = uv;
    // Organic mushroom trunk silhouette: wide flaring dust skirt at base, slender neck, flared collar under cap
    float y = uv.y;
    float baseFlare = pow(1.0 - clamp(y / 0.34, 0.0, 1.0), 2.0) * 1.15;
    float topFlare = pow(clamp((y - 0.72) / 0.28, 0.0, 1.0), 1.8) * 0.55;
    float pinch = -sin(y * 3.14159) * 0.14;
    float billow = sin(uv.x * 18.8495 + y * 9.0 - uTime * 3.2) * 0.14
                 + cos(uv.x * 12.5663 - y * 13.0 + uTime * 2.6) * 0.10;
    float radialScale = max(0.35, 1.0 + baseFlare + topFlare + pinch + billow);
    vec3 displaced = vec3(position.x * radialScale, position.y, position.z * radialScale);
    vec4 wp = modelMatrix * vec4(displaced, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const NUKE_STEM_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHeat;
  void main() {
    float ndv = clamp(abs(dot(normalize(vNormalW), normalize(vViewDir))), 0.0, 1.0);
    // Smooth silhouette feathering keeps the trunk solid and dark without hard cylinder edges
    float radialSoft = pow(ndv, 1.15);
    float vFade = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
    float n1 = 0.5 + 0.5 * sin(vUv.x * 25.1327 + sin(vUv.y * 9.5 - uTime * 3.6) * 1.4);
    float n2 = 0.5 + 0.5 * cos(vUv.x * 37.6991 - vUv.y * 14.0 + uTime * 4.4);
    float clouds = clamp(0.62 + 0.24 * n1 + 0.18 * n2, 0.0, 1.0);
    float alpha = radialSoft * vFade * clouds * uOpacity;
    if (alpha < 0.005) discard;

    // Thick dark churning volcanic dust & ash pillar lit from within by rising incandescent fire
    float coreFire = clamp(pow(ndv, 1.45) * uHeat * (0.45 + 0.65 * n1) * (1.15 - vUv.y * 0.40), 0.0, 1.0);
    vec3 dustDark = vec3(0.075, 0.062, 0.055);
    vec3 dustWarm = vec3(0.26, 0.17, 0.11);
    vec3 fireCore = vec3(2.05, 0.72, 0.11);
    vec3 col = mix(dustDark, dustWarm, n2 * 0.55);
    col = mix(col, fireCore, smoothstep(0.24, 0.82, coreFire));

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.96));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class NuclearBlastPool {
  constructor(parent, fx, capacity = 2) {
    this.fx = fx;
    this.capacity = capacity;
    this.geometries = [
      new THREE.SphereGeometry(1, 32, 22),
      new THREE.SphereGeometry(1, 36, 20, 0, TAU, 0, HALF_PI),
      new THREE.TorusGeometry(1, 0.17, 16, 40),
      new THREE.CylinderGeometry(0.62, 1.32, 1.0, 28, 18, true),
      new THREE.TorusGeometry(1, 0.36, 18, 40),
      new THREE.RingGeometry(0.72, 1.0, 64, 2),
    ];
    this.entries = [];
    for (let i = 0; i < capacity; i++) {
      const group = new THREE.Group();
      group.name = `fx-nuke:${i}`;
      group.visible = false;
      parent.add(group);

      const fireMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uBoil: { value: 0.14 },
          uHeat: { value: 1.0 },
          uOpacity: { value: 0 },
        },
        vertexShader: NUKE_FIREBALL_VERT,
        fragmentShader: NUKE_FIREBALL_FRAG,
        transparent: true,
        depthWrite: false,
      });
      const fireball = new THREE.Mesh(this.geometries[0], fireMat);
      fireball.renderOrder = 19;
      fireball.frustumCulled = false;
      group.add(fireball);

      // Toroidal curling mushroom-cap umbrella collar beneath the main dome
      const capTorusMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uBoil: { value: 0.13 },
          uHeat: { value: 1.0 },
          uOpacity: { value: 0 },
        },
        vertexShader: NUKE_FIREBALL_VERT,
        fragmentShader: NUKE_FIREBALL_FRAG,
        transparent: true,
        depthWrite: false,
      });
      const capTorus = new THREE.Mesh(this.geometries[4], capTorusMat);
      capTorus.rotation.x = HALF_PI;
      capTorus.renderOrder = 18;
      capTorus.frustumCulled = false;
      group.add(capTorus);

      // High-contrast 3D Mach shockwave hemisphere (matches EXACT blast radius!)
      const domeMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
        },
        vertexShader: NUKE_SHOCKDOME_VERT,
        fragmentShader: NUKE_SHOCKDOME_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const shockDome = new THREE.Mesh(this.geometries[1], domeMat);
      shockDome.renderOrder = 23;
      shockDome.frustumCulled = false;
      group.add(shockDome);

      // Razor-sharp ground pressure shockwave ring (outer rim === EXACT damage radius!)
      const groundWaveMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
        },
        vertexShader: NUKE_GROUNDWAVE_VERT,
        fragmentShader: NUKE_GROUNDWAVE_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const groundWave = new THREE.Mesh(this.geometries[5], groundWaveMat);
      groundWave.rotation.x = -HALF_PI;
      groundWave.renderOrder = 24;
      groundWave.frustumCulled = false;
      group.add(groundWave);

      // Signature white Wilson atmospheric condensation ring encircling the stem neck
      const wilsonMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
        },
        vertexShader: NUKE_WILSON_VERT,
        fragmentShader: NUKE_WILSON_FRAG,
        transparent: true,
        depthWrite: false,
      });
      const wilsonRing = new THREE.Mesh(this.geometries[2], wilsonMat);
      wilsonRing.rotation.x = HALF_PI;
      wilsonRing.renderOrder = 20;
      wilsonRing.frustumCulled = false;
      group.add(wilsonRing);

      // Organic billowing dark-and-glowing mushroom stem pillar (NormalBlending!)
      const stemMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uHeat: { value: 1.0 },
        },
        vertexShader: NUKE_STEM_VERT,
        fragmentShader: NUKE_STEM_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const stemGlow = new THREE.Mesh(this.geometries[3], stemMat);
      stemGlow.renderOrder = 17;
      stemGlow.frustumCulled = false;
      group.add(stemGlow);

      this.entries.push({
        active: false,
        group,
        fireball,
        fireMat,
        capTorus,
        capTorusMat,
        shockDome,
        domeMat,
        groundWave,
        groundWaveMat,
        wilsonRing,
        wilsonMat,
        stemGlow,
        stemMat,
        px: 0,
        py: 0,
        pz: 0,
        groundY: 0,
        scale: 3.8,
        radius: 26,
        shockDuration: 0.88,
        t: 0,
        dur: 7.4,
        emitAccum: 0,
      });
    }
    this.cursor = 0;
  }

  spawn(px, py, pz, scale, radius, shockDuration = 0.88, resolvedGroundY = null) {
    const e = this.entries[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    e.active = true;
    e.px = px;
    e.py = py;
    e.pz = pz;
    e.groundY = isNum(resolvedGroundY)
      ? resolvedGroundY + 0.08
      : (py < 1.2 ? Math.max(0.08, py * 0.15 + 0.08) : py + 0.08);
    e.scale = scale;
    e.radius = radius;
    e.shockDuration = clamp(shockDuration, 0.25, 2.0);
    e.t = 0;
    e.dur = 7.4;
    e.emitAccum = 0;
    e.group.position.set(px, py, pz);
    e.group.visible = true;
    e.fireball.visible = true;
    e.capTorus.visible = false;
    e.shockDome.visible = true;
    e.groundWave.visible = true;
    e.wilsonRing.visible = false;
    e.stemGlow.visible = true;
    return e;
  }

  update(dt) {
    const fx = this.fx;
    const density = fx._q ? fx._q.density : 1;
    for (let i = 0; i < this.capacity; i++) {
      const e = this.entries[i];
      if (!e.active) continue;
      e.t += dt;
      if (e.t >= e.dur) {
        e.active = false;
        e.group.visible = false;
        continue;
      }
      const t = e.t;
      const s = e.scale;
      const rad = e.radius;

      // 1. EXACT-RADIUS expanding Mach shockwave dome + razor-sharp ground pressure ring!
      //    Uses the IDENTICAL radius curve as WeaponSystem._updateShockwaves(dt):
      //    shockR = radius * (1 - (1 - p)^1.85) over e.shockDuration -> terminates at 1.00 * radius!
      const shockP = clamp(t / e.shockDuration, 0, 1);
      if (shockP < 1) {
        const shockR = Math.max(0.6, rad * (1 - Math.pow(1 - shockP, 1.85)));
        const fadeOut = 1 - Math.pow(clamp((shockP - 0.84) / 0.16, 0, 1), 1.45);
        const fadeIn = clamp(shockP / 0.05, 0, 1);
        const localGroundY = e.groundY - e.py;

        e.shockDome.visible = true;
        e.shockDome.position.set(0, localGroundY, 0);
        e.shockDome.scale.set(shockR, shockR * 0.85, shockR);
        e.domeMat.uniforms.uTime.value = t;
        e.domeMat.uniforms.uOpacity.value = fadeIn * fadeOut * 0.92;

        e.groundWave.visible = true;
        e.groundWave.position.set(0, localGroundY + 0.14, 0);
        e.groundWave.scale.set(shockR, shockR, 1);
        e.groundWaveMat.uniforms.uTime.value = t;
        e.groundWaveMat.uniforms.uOpacity.value = fadeIn * fadeOut * 0.96;
      } else {
        e.shockDome.visible = false;
        e.groundWave.visible = false;
      }

      // 2. Iconic 3D rising mushroom cap dome + tucked curling toroidal umbrella rim
      //    Classic plump rounded atomic cauliflower cap (~6.2m radius x 4.5m tall)
      //    perched atop a thick dark-and-fiery stem so the full silhouette reads unmistakably!
      const cloudP = clamp(t / 6.8, 0, 1);
      const expandFast = 1 - Math.pow(1 - clamp(t / 0.65, 0, 1), 3);
      const climb = Math.pow(clamp(t / 5.0, 0, 1), 0.64);
      const capY = 1.2 + climb * (3.15 * s); // climbs smoothly to ~13m center (crown ~17.5m)
      const capRx = (1.15 + expandFast * 1.40 + climb * 0.65) * (s * 0.56); // ~6.2-6.8m radius!
      const capRy = capRx * lerp(0.86, 0.68, climb); // plump rounded cauliflower dome (~4.5m tall!)
      const heat = 0.20 + 0.80 * Math.pow(1 - clamp(t / 3.8, 0, 1), 1.65);
      const capAlpha = t < 0.08
        ? t / 0.08
        : Math.pow(1 - clamp((cloudP - 0.55) / 0.45, 0, 1), 1.35);

      e.fireball.position.set(0, capY, 0);
      e.fireball.scale.set(capRx, Math.max(1.5, capRy), capRx);
      e.fireMat.uniforms.uTime.value = t;
      e.fireMat.uniforms.uBoil.value = 0.13 + cloudP * 0.08;
      e.fireMat.uniforms.uHeat.value = heat;
      e.fireMat.uniforms.uOpacity.value = capAlpha;
      e.fireball.visible = capAlpha > 0.01;

      // Curling toroidal mushroom-cap belly rim tucked snugly under the cauliflower dome
      const torusIn = clamp((t - 0.18) / 0.45, 0, 1);
      if (torusIn > 0.01 && capAlpha > 0.01) {
        e.capTorus.visible = true;
        e.capTorus.position.set(0, capY - capRy * 0.44, 0);
        const tr = capRx * (0.64 + torusIn * 0.06);
        e.capTorus.scale.set(tr, tr, Math.max(0.9, capRy * 0.42));
        e.capTorusMat.uniforms.uTime.value = t + 1.7;
        e.capTorusMat.uniforms.uBoil.value = 0.12 + cloudP * 0.08;
        e.capTorusMat.uniforms.uHeat.value = heat * 1.18;
        e.capTorusMat.uniforms.uOpacity.value = torusIn * capAlpha * 0.92;
      } else {
        e.capTorus.visible = false;
      }

      // 3. Signature white Wilson atmospheric condensation ring encircling the mid-stem neck
      if (t >= 0.25 && t < 5.6) {
        const wp = clamp((t - 0.25) / 5.35, 0, 1);
        const wr = lerp(1.05 * s, 2.25 * s, Math.pow(wp, 0.55));
        const wy = Math.max(2.4, capY * 0.52);
        e.wilsonRing.visible = true;
        e.wilsonRing.position.set(0, wy, 0);
        e.wilsonRing.scale.set(wr, wr, 0.65 + wp * 0.55);
        e.wilsonMat.uniforms.uTime.value = t;
        const fadeIn = clamp(wp / 0.10, 0, 1);
        const fadeOut = Math.pow(1 - clamp((wp - 0.38) / 0.62, 0, 1), 1.4);
        e.wilsonMat.uniforms.uOpacity.value = fadeIn * fadeOut * 0.78;
      } else {
        e.wilsonRing.visible = false;
      }

      // 4. Sturdy dark-and-glowing mushroom stem trunk (flared ground skirt -> sturdy neck -> cap belly)
      const stemP = clamp(t / 6.6, 0, 1);
      if (stemP < 1 && capY > 1.4) {
        const stemH = Math.max(1.2, capY - capRy * 0.28);
        const stemR = (0.44 + stemP * 0.16) * s;
        e.stemGlow.visible = true;
        e.stemGlow.position.set(0, stemH * 0.5, 0);
        e.stemGlow.scale.set(stemR, stemH, stemR);
        e.stemMat.uniforms.uTime.value = t;
        e.stemMat.uniforms.uHeat.value = Math.pow(1 - clamp(t / 4.0, 0, 1), 1.35);
        const stemIn = clamp(t / 0.18, 0, 1);
        const stemOut = Math.pow(1 - clamp((stemP - 0.52) / 0.48, 0, 1), 1.35);
        e.stemGlow.visible = stemIn * stemOut > 0.01;
        e.stemMat.uniforms.uOpacity.value = stemIn * stemOut * 0.96;
      } else {
        e.stemGlow.visible = false;
      }

      // 5. Continuous timed mushroom-cloud particle emitter (dark stem + rolling cap + glowing belly)
      if (t < 5.6) {
        e.emitAccum += dt;
        const interval = 0.055;
        while (e.emitAccum >= interval) {
          e.emitAccum -= interval;
          const lifeFrac = clamp(t / 5.6, 0, 1);

          // A. Dark churning mushroom stem column sucked upward from base skirt to cap
          const stemSpawns = Math.max(1, Math.round(2.4 * density));
          for (let k = 0; k < stemSpawns; k++) {
            const ang = rand(0, TAU);
            const h = rand(0.3, Math.max(1.0, capY - capRy * 0.4));
            const hFrac = h / Math.max(2, capY);
            // Wider dusty skirt near ground, tighter neck mid-stem
            const r = rand(0.16, 0.58) * s * (1.45 - hFrac * 0.72);
            const s0 = rand(1.1, 2.0) * s * 0.56;
            const s1 = s0 * rand(1.7, 2.5);
            const shade = rand(0.28, 0.62);
            fx._smoke.spawn(
              e.px + Math.cos(ang) * r,
              e.py + h,
              e.pz + Math.sin(ang) * r,
              Math.cos(ang) * rand(0.2, 0.9),
              rand(2.8, 5.6) * (1 - lifeFrac * 0.45),
              Math.sin(ang) * rand(0.2, 0.9),
              s0, s1, s0, s1,
              rand(2.2, 3.8),
              SMOKE_DARK[0] * shade,
              SMOKE_DARK[1] * shade * 0.95,
              SMOKE_DARK[2] * shade * 0.90,
              rand(0.66, 0.92) * (1 - lifeFrac * 0.32),
              1.15,
              -0.55,
              rand(0, TAU),
              rand(-1.0, 1.0),
            );
          }

          // B. Huge rolling toroidal mushroom cap clouds curling outward & under around cap rim
          const capSpawns = Math.max(2, Math.round(3.6 * density));
          for (let k = 0; k < capSpawns; k++) {
            const ang = rand(0, TAU);
            const rimR = rand(0.38, 1.04) * capRx;
            const yOff = rand(-0.52, 0.62) * capRy;
            const s0 = rand(1.4, 2.5) * s * 0.64;
            const s1 = s0 * rand(1.8, 2.9);
            const shade = rand(0.35, 0.78);
            const warmTint = yOff < 0 ? (1 - lifeFrac) * 0.62 : 0;
            fx._smoke.spawn(
              e.px + Math.cos(ang) * rimR,
              e.py + capY + yOff,
              e.pz + Math.sin(ang) * rimR,
              Math.cos(ang) * rand(1.4, 4.0) * (1 - lifeFrac * 0.55),
              rand(0.5, 2.0) * (1 - lifeFrac * 0.68),
              Math.sin(ang) * rand(1.4, 4.0) * (1 - lifeFrac * 0.55),
              s0, s1, s0, s1,
              rand(2.6, 4.6),
              SMOKE_DARK[0] * shade + warmTint * 0.68,
              SMOKE_DARK[1] * shade + warmTint * 0.24,
              SMOKE_DARK[2] * shade + warmTint * 0.04,
              rand(0.72, 0.94) * (1 - lifeFrac * 0.28),
              1.35,
              -0.25,
              rand(0, TAU),
              rand(-0.85, 0.85),
            );
          }

          // C. Molten incandescent orange-amber fire wisps glowing inside cap belly & stem core
          if (t < 3.4) {
            const hotFade = 1 - t / 3.4;
            const fireSpawns = Math.max(1, Math.round(2.0 * density));
            for (let k = 0; k < fireSpawns; k++) {
              const ang = rand(0, TAU);
              const inCap = k % 2 === 0;
              const r = inCap ? rand(0.18, 0.76) * capRx : rand(0.08, 0.36) * s;
              const yPos = inCap ? (capY - rand(0.12, 0.62) * capRy) : rand(0.5, Math.max(1.2, capY - capRy * 0.5));
              const s0 = rand(0.95, 1.85) * s * (inCap ? 0.56 : 0.42);
              const s1 = s0 * rand(1.6, 2.5);
              fx._fire.spawn(
                e.px + Math.cos(ang) * r,
                e.py + yPos,
                e.pz + Math.sin(ang) * r,
                Math.cos(ang) * (inCap ? rand(1.0, 3.2) : rand(0.15, 0.8)),
                rand(1.6, 4.0),
                Math.sin(ang) * (inCap ? rand(1.0, 3.2) : rand(0.15, 0.8)),
                s0, s1, s0, s1,
                rand(0.50, 1.15),
                (1.35 + 1.05 * hotFade),
                (0.42 + 0.62 * hotFade),
                (0.06 + 0.20 * hotFade),
                0.82 * hotFade,
                1.45,
                -1.8,
                rand(0, TAU),
                rand(-1.6, 1.6),
              );
            }
          }

          // D. Glowing radioactive fallout embers drifting out from the mushroom cap rim
          if (t > 0.5 && density >= 0.45) {
            const ang = rand(0, TAU);
            const rimR = rand(0.58, 1.12) * capRx;
            const sz = rand(0.08, 0.18) * (0.7 + s * 0.14);
            fx._glow.spawn(
              e.px + Math.cos(ang) * rimR,
              e.py + capY + rand(-capRy * 0.5, capRy * 0.4),
              e.pz + Math.sin(ang) * rimR,
              Math.cos(ang) * rand(2.2, 7.2),
              rand(-1.0, 2.0),
              Math.sin(ang) * rand(2.2, 7.2),
              sz, sz * 0.6, sz * 1.9, sz * 1.1,
              rand(1.5, 3.2),
              2.2, 1.1, 0.30, 0.92,
              0.45,
              2.8,
              rand(0, TAU),
              0,
            );
          }
        }
      }
    }
  }

  reset() {
    for (let i = 0; i < this.capacity; i++) {
      this.entries[i].active = false;
      this.entries[i].group.visible = false;
    }
  }

  dispose() {
    for (let i = 0; i < this.capacity; i++) {
      const e = this.entries[i];
      e.fireMat.dispose();
      e.capTorusMat.dispose();
      e.domeMat.dispose();
      e.groundWaveMat.dispose();
      e.wilsonMat.dispose();
      e.stemMat.dispose();
    }
    for (let i = 0; i < this.geometries.length; i++) {
      this.geometries[i].dispose();
    }
  }
}

