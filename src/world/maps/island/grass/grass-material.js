/**
 * SANDSTRIKE // P1 grass — lightweight, purpose-built shader.
 *
 * Why not MeshStandardMaterial: this shader is evaluated for every grass pixel,
 * and grass covers a large part of the screen with several overlapping layers.
 * It therefore skips the PBR/IBL/light-array loop entirely and uses a bespoke
 * "thin vegetation" model:
 *
 *   - wrap diffuse + hemisphere/ambient fill (matches the StandardMaterial
 *     energy scale, pre-divided by PI on the JS side);
 *   - back-lit transmission term (the signature Crysis-style golden tips);
 *   - Kajiya-Kay-style sheen stretched along the blade;
 *   - a root darkening / baked canopy AO gradient from the vertex data;
 *   - two cheap procedural value noises for meadow colour patches;
 *   - one manual PCF sample of the sun shadow map (the map is fetched from
 *     `ctx.sun.shadow` each frame — no cascade support yet, P4).
 *
 * Tone mapping / colour space / fog chunks are included in the same order as
 * three's built-in materials, so the grass sits in the HDR chain correctly.
 */
import * as THREE from 'three';

const PI = Math.PI;

const vertexShader = /* glsl */ `
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;

attribute vec3 aPos;
attribute vec4 aData; // x yaw, y width scale, z height scale, w phase (all 0..1)
attribute vec4 aTint; // rgb tint, a baked shade/AO
attribute vec2 aWind; // x per-blade phase 0..1, y flex 0..1

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec2 vUv;
varying vec3 vTint;
varying float vAo;
varying float vMeadow;

#include <common>
#include <fog_pars_vertex>

// Wind displacement, written as a function of time so the temporal pipeline can
// evaluate it twice per frame (now and the previous frame) and get an exact
// motion vector for every blade. See src/core/render/velocity-material.js.
vec3 sdGrassWorldAt(vec3 base, float uvY, float phase, float gustPhase, float t) {
  float weight = uvY * uvY;
  vec3 world = base;
  float gust = sin(t * 1.35 + gustPhase) * 0.62
             + sin(t * 2.41 + gustPhase * 1.7 + phase * 0.6) * 0.38;
  float amp = uWindStrength * weight * aWind.y;
  world.xz += uWindDir * gust * amp * 0.16;
  float flutter = sin(t * 5.7 + phase * 6.1 + uvY * 8.0);
  world.xz += vec2(-uWindDir.y, uWindDir.x) * flutter * weight * aWind.y * 0.012;
  world.y -= abs(gust) * weight * 0.02 * aWind.y;
  return world;
}

void main() {
  float yaw = aData.x * 6.2831853;
  float widthScale = mix(0.72, 1.35, aData.y);
  float heightScale = mix(0.78, 1.12, aData.z);
  float phase = aData.w * 6.2831853;

  vec3 p = position;
  p.y *= heightScale;
  p.xz *= widthScale;

  float c = cos(yaw);
  float s = sin(yaw);
  vec3 anchor = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z) + aPos;

  float t = uv.y;
  // Two-octave gust field, shared by all tufts in a patch, plus per-blade flutter.
  float gustPhase = aPos.x * 0.16 + aPos.z * 0.11 + phase * 0.18;
  vec3 world = sdGrassWorldAt(anchor, t, phase, gustPhase, uTime);
  #define SD_WORLD_POS_CURR() sdGrassWorldAt(anchor, t, phase, gustPhase, uSdTime)
  #define SD_WORLD_POS_PREV() sdGrassWorldAt(anchor, t, phase, gustPhase, uSdPrevTime)
  //<sd-velocity>

  vec3 n = vec3(c * normal.x + s * normal.z, normal.y, -s * normal.x + c * normal.z);

  vWorldPos = world;
  vNormalW = n;
  vUv = uv;
  vTint = aTint.rgb;
  vAo = aTint.a;
  // Macro meadow patches are evaluated once per tuft (vertex) instead of per pixel:
  // two cheap sine fields keep the field from looking uniformly painted, and the
  // fragment shader stays cheap on integrated GPUs.
  float m1 = 0.5 + 0.5 * sin(aPos.x * 0.33 + sin(aPos.z * 0.21) * 1.7);
  float m2 = 0.5 + 0.5 * sin(aPos.z * 0.12 + aPos.x * 0.07 + 2.3);
  vMeadow = m1 * 0.72 + m2 * 0.28;

  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform vec3 uAmbientColor;
uniform vec3 uColorRoot;
uniform vec3 uColorTip;
uniform vec3 uColorDry;
uniform vec3 uTransColor;
uniform float uTransStrength;

uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowStrength;
uniform float uShadowBias;
uniform float uShadowTexel;

varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec2 vUv;
varying vec3 vTint;
varying float vAo;
varying float vMeadow;

#include <common>
#include <fog_pars_fragment>

float sunShadow(vec3 worldPos, vec3 n) {
  if (uShadowStrength <= 0.001) return 1.0;
  vec4 sc = uShadowMatrix * vec4(worldPos + n * 0.05, 1.0);
  vec3 coord = sc.xyz / sc.w;
  if (coord.x <= 0.0 || coord.x >= 1.0 || coord.y <= 0.0 || coord.y >= 1.0 || coord.z >= 1.0) {
    return 1.0;
  }
  float compare = coord.z - uShadowBias;
  // 2x2 box PCF. A single hardware compare put every moving blade on the hard on/off
  // edge of a 4096 shadow texel (≈4 cm here), so wind sway toggled pixels between full
  // sun and the in-shadow floor — the "flickering light" on the grass field.
  vec2 texel = vec2(uShadowTexel);
  float sum = texture2D(uShadowMap, vec3(coord.xy + vec2(-0.5, -0.5) * texel, compare));
  sum += texture2D(uShadowMap, vec3(coord.xy + vec2(0.5, -0.5) * texel, compare));
  sum += texture2D(uShadowMap, vec3(coord.xy + vec2(-0.5, 0.5) * texel, compare));
  sum += texture2D(uShadowMap, vec3(coord.xy + vec2(0.5, 0.5) * texel, compare));
  return sum * 0.25;
}

void main() {
  float t = vUv.y;
  vec3 N = normalize(vNormalW);
  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.4));
  if (!gl_FrontFacing) N = -N;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = uSunDir;

  float meadow = vMeadow;

  vec3 base = mix(uColorRoot, uColorTip, pow(t, 1.25));
  base = mix(base, uColorDry, smoothstep(0.74, 1.0, meadow + (t - 0.5) * 0.1) * 0.62);
  base *= vTint;
  base *= mix(0.72, 1.0, smoothstep(0.0, 0.5, t)); // root stays in the litter shadow
  base *= mix(0.55, 1.0, vAo);
  base *= 0.88 + 0.24 * meadow;

  float shadow = sunShadow(vWorldPos, N);
  // Bounce/ambient light still reaches leaves that sit in shadow; without this the
  // grass goes almost black under the canopy while the PBR ground keeps its IBL fill.
  // The floor raised 0.16 -> 0.30: the sun/shadow ratio is now 3.3x instead of 6x, so a
  // blade edge sweeping a shadow boundary no longer pops a whole pixel group white.
  float sunVis = mix(0.30, 1.0, shadow);
  float wrap = clamp((dot(N, L) + 0.22) / 1.22, 0.0, 1.0);
  vec3 sun = uSunColor * (wrap * sunVis);

  float back = pow(clamp(dot(-V, L), 0.0, 1.0), 3.0)
             * clamp(1.0 - abs(dot(N, L)), 0.0, 1.0) * t;
  // Leaf-filtered transmission: transmitted sunlight keeps the blade's green hue.
  vec3 trans = uSunColor * uTransColor
             * (back * uTransStrength * sunVis);

  vec3 hemi = mix(uGroundColor, uSkyColor, clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 ambient = (hemi + uAmbientColor) * mix(0.45, 1.0, vAo);

  vec3 T = normalize(vec3(0.0, 1.0, 0.0) - N * N.y);
  vec3 H = normalize(L + V);
  float TH = clamp(dot(T, H), 0.0, 1.0);
  float sinTH = sqrt(max(0.0, 1.0 - TH * TH));
  // Kajiya-Kay sheen, deliberately faint: at 0.06/0.018 the 1 px highlight on a swaying
  // DoubleSide blade crossed the bloom knee and read as a twinkling white spark.
  float spec = pow(sinTH, 64.0) * 0.012 + pow(sinTH, 10.0) * 0.006;

  vec3 color = base * (sun + ambient) + trans + uSunColor * spec * sunVis * t;
  // Flicker guard: keep a single blade tip below the bloom threshold (1.85 in the high
  // preset) so a sub-pixel highlight can never bloom into a glowing dot.
  color = min(color, vec3(1.55));
  gl_FragColor = vec4(color, 1.0);

  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

const linear = (hex) => {
  const color = new THREE.Color(hex);
  return new THREE.Vector3(color.r, color.g, color.b);
};

/** Light colour scaled exactly like three's Lambert BRDF (lightColor / PI). */
function irradiance(light) {
  const color = light.color;
  const scale = (light.intensity ?? 1) / PI;
  return new THREE.Vector3(color.r * scale, color.g * scale, color.b * scale);
}

/**
 * @param {object} ctx world context (needs `sun`, `lights`)
 * @param {object} [options]
 * @param {number} [options.transStrength=0.35]
 * @returns {THREE.ShaderMaterial}
 */
export function createGrassMaterial(ctx, { transStrength = 0.35 } = {}) {
  const sun = ctx.sun;
  const hemi = ctx.lights?.find((light) => light.isHemisphereLight) ?? null;
  const ambient = ctx.lights?.find((light) => light.isAmbientLight) ?? null;

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uWindDir: { value: new THREE.Vector2(0.82, 0.57).normalize() },
      uWindStrength: { value: 1 },

      uSunDir: { value: new THREE.Vector3(0.8, 0.26, 0.52).normalize() },
      uSunColor: { value: sun ? irradiance(sun) : new THREE.Vector3(1, 1, 1) },
      uSkyColor: { value: hemi ? irradiance(hemi).multiplyScalar(1.0) : new THREE.Vector3(0.3, 0.45, 0.6) },
      uGroundColor: { value: new THREE.Vector3(0.16, 0.2, 0.09) },
      uAmbientColor: { value: ambient ? irradiance(ambient) : new THREE.Vector3(0.05, 0.05, 0.05) },

      uColorRoot: { value: linear(0x16240f) },
      uColorTip: { value: linear(0x7d9a40) },
      uColorDry: { value: linear(0x9c8348) },
      uTransColor: { value: new THREE.Vector3(0.62, 1.0, 0.28) },
      uTransStrength: { value: transStrength },

      uShadowMap: { value: null },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uShadowStrength: { value: 0 },
      uShadowBias: { value: 0.0009 },
      uShadowTexel: { value: 1 / 4096 },
    },
  ]);

  if (hemi) {
    // HemisphereLight: sky irradiance on upward normals, ground on downward ones.
    // Grass has no IBL, so the hemisphere fill is scaled up to approximate the sky
    // contribution MeshStandardMaterial picks up from the PMREM environment.
    const sky = irradiance(hemi).multiplyScalar(1.15);
    uniforms.uSkyColor.value.copy(sky);
    const ground = new THREE.Vector3(hemi.groundColor.r, hemi.groundColor.g, hemi.groundColor.b)
      .multiplyScalar(((hemi.intensity ?? 1) / PI) * 1.9);
    uniforms.uGroundColor.value.copy(ground);
  }
  if (ambient) {
    uniforms.uAmbientColor.value.copy(irradiance(ambient).multiplyScalar(1.7));
  }

  const material = new THREE.ShaderMaterial({
    name: 'grass-field',
    uniforms,
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,
    fog: true,
    toneMapped: true,
    dithering: false,
  });
  material.userData.isGrassField = true;
  // Tells the engine temporal pass that these vertices deform (wind) without
  // the object moving; see src/core/render/velocity-material.js.
  material.userData.sdVelocity = true;
  return material;
}

/**
 * Per-frame uniform refresh: time, sun direction, and the (single) sun shadow map.
 * Called from the world update loop — no per-object onBeforeRender cost.
 */
export function updateGrassMaterial(material, ctx, time) {
  const u = material.uniforms;
  u.uTime.value = time;

  const sun = ctx.sun;
  if (!sun) return;

  const direction = u.uSunDir.value;
  direction.copy(sun.position);
  if (sun.target) direction.sub(sun.target.position);
  direction.normalize();

  const shadow = sun.shadow;
  const map = shadow?.map;
  if (map?.depthTexture) {
    u.uShadowMap.value = map.depthTexture;
    u.uShadowMatrix.value.copy(shadow.matrix);
    u.uShadowStrength.value = 1;
    // PCF tap spacing follows the live shadow-map resolution (quality switches rebuild it).
    const size = shadow.mapSize?.x || map.width || 4096;
    u.uShadowTexel.value = 1 / Math.max(1, size);
  } else {
    u.uShadowMap.value = null;
    u.uShadowStrength.value = 0;
  }
}

export default createGrassMaterial;



