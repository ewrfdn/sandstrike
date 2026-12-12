import * as THREE from 'three';

/**
 * Dedicated satin tactical studio IBL for realistic military firearm finishes.
 *
 * Tuned for Modern Warfare–style matte-anodized and parkerized gunmetal:
 * smooth, broad softbox reflection bands over a restrained dusk/desert dome
 * with a slightly softer PMREM blur (sigma = 0.016). This produces silky,
 * restrained cool-grey specular roll-offs across 45-degree receiver bevels
 * without jarring chrome-like mirror glare or blown-out bloom hotspots.
 */

const CARD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CARD_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform vec3 uColor;
  uniform float uSoftness;
  uniform float uFalloff;
  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    float edge = 1.0 - smoothstep(1.0 - uSoftness, 1.0, max(d.x, d.y));
    float core = 1.0 - uFalloff * smoothstep(0.0, 1.0, length(d) * 0.92);
    gl_FragColor = vec4(uColor * max(edge * core, 0.0), 1.0);
  }
`;

const DOME_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const DOME_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uCoolDir;
  uniform vec3 uCoolColor;
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uGround, uHorizon, smoothstep(-0.18, 0.04, h));
    col = mix(col, uZenith, smoothstep(0.04, 0.48, h));
    float sun = max(dot(d, uSunDir), 0.0);
    col += uSunColor * pow(sun, 4.0) * 0.34;
    float cool = max(dot(d, uCoolDir), 0.0);
    col += uCoolColor * pow(cool, 2.5) * 0.32;
    gl_FragColor = vec4(col, 1.0);
  }
`;

function addCard(scene, disposables, { size, position, color, softness = 0.65, falloff = 0.42 }) {
  const geometry = new THREE.PlaneGeometry(size[0], size[1]);
  const material = new THREE.ShaderMaterial({
    name: 'ViewModelStudioCard',
    uniforms: {
      uColor: { value: new THREE.Color(color[0], color[1], color[2]) },
      uSoftness: { value: softness },
      uFalloff: { value: falloff },
    },
    vertexShader: CARD_VERTEX,
    fragmentShader: CARD_FRAGMENT,
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.lookAt(0, 0, 0);
  mesh.renderOrder = 2;
  scene.add(mesh);
  disposables.push(geometry, material);
  return mesh;
}

/**
 * Bake the satin tactical studio environment for viewmodels & weapon previews.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {{ intensity?: number }} [options]
 * @returns {{ texture: THREE.Texture, intensity: number, bakeMs: number, dispose: () => void }}
 */
export function createViewModelEnvironment(renderer, { intensity = 0.96 } = {}) {
  if (!renderer || typeof THREE.PMREMGenerator !== 'function') {
    throw new Error('[viewmodel-env] a WebGLRenderer is required to bake the studio IBL');
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const disposables = [];

  // --- restrained cool-graphite / warm-horizon studio dome ------------------
  const domeGeometry = new THREE.SphereGeometry(80, 24, 16);
  const domeMaterial = new THREE.ShaderMaterial({
    name: 'ViewModelStudioDome',
    uniforms: {
      uZenith: { value: new THREE.Color(0.032, 0.036, 0.042) },
      uHorizon: { value: new THREE.Color(0.22, 0.18, 0.14) },
      uGround: { value: new THREE.Color(0.028, 0.026, 0.024) },
      uSunDir: { value: new THREE.Vector3(-0.82, 0.44, 0.36).normalize() },
      uSunColor: { value: new THREE.Color(0.68, 0.56, 0.42) },
      uCoolDir: { value: new THREE.Vector3(0.82, 0.38, 0.42).normalize() },
      uCoolColor: { value: new THREE.Color(0.24, 0.26, 0.29) },
    },
    vertexShader: DOME_VERTEX,
    fragmentShader: DOME_FRAGMENT,
    side: THREE.BackSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const dome = new THREE.Mesh(domeGeometry, domeMaterial);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);
  disposables.push(domeGeometry, domeMaterial);

  // --- 1. Overhead neutral satin diffusion bank (rolls cleanly over 45-deg bevels)
  addCard(scene, disposables, {
    size: [7.2, 1.75],
    position: [-0.2, 4.3, 1.3],
    color: [3.35, 3.4, 3.46],
    softness: 0.72,
    falloff: 0.44,
  });

  // --- 2. Upper-left soft key panel (silky satin sweep across left receiver) -
  addCard(scene, disposables, {
    size: [3.1, 4.2],
    position: [-3.6, 2.5, 2.6],
    color: [3.65, 3.55, 3.38],
    softness: 0.74,
    falloff: 0.42,
  });

  // --- 3. Neutral cool-white right rim panel (clean metallic silhouette edge)
  addCard(scene, disposables, {
    size: [4.8, 1.55],
    position: [3.9, 1.9, 1.6],
    color: [2.05, 2.12, 2.22],
    softness: 0.72,
    falloff: 0.48,
  });

  // --- 4. Restrained warm desert-back rim (subtle edge separation on muzzle) -
  addCard(scene, disposables, {
    size: [6.0, 1.35],
    position: [-1.8, 1.8, -3.6],
    color: [2.2, 1.7, 1.2],
    softness: 0.72,
    falloff: 0.48,
  });

  // --- 5. Gentle neutral camera-side fill (keeps rear bevels legible, no glare)
  addCard(scene, disposables, {
    size: [2.5, 1.35],
    position: [1.2, 1.8, 4.1],
    color: [1.35, 1.38, 1.44],
    softness: 0.76,
    falloff: 0.5,
  });

  // --- 6. Subtle desert ground bounce ----------------------------------------
  addCard(scene, disposables, {
    size: [6.0, 4.0],
    position: [0.0, -3.2, 1.2],
    color: [0.42, 0.28, 0.17],
    softness: 0.88,
    falloff: 0.55,
  });

  // --- smooth satin PMREM bake (sigma 0.016: broad silky highlights, no dots)
  let target = null;
  let bakeMs = 0;
  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
    pmrem.compileCubemapShader();
    target = pmrem.fromScene(scene, 0.016, 0.1, 200);
    bakeMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
    target.texture.name = 'Sandstrike.ViewModel.StudioEnv';
  } finally {
    pmrem.dispose();
    for (const resource of disposables) resource.dispose();
    scene.clear();
  }

  return {
    texture: target.texture,
    intensity,
    bakeMs,
    dispose() {
      target?.dispose();
      target = null;
    },
  };
}
