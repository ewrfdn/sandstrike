/**
 * SANDSTRIKE // art pass 3 — shared atmosphere + macro-detail shader layer.
 *
 * Two inexpensive `onBeforeCompile` injections for the island's standard materials:
 *
 *  1) AERIAL PERSPECTIVE / TROPICAL HAZE (`fog` chunks replaced)
 *     - exponential distance fog with a height falloff (thick sea haze near the
 *       waterline, clearer air above the canopy),
 *     - directional sun in-scatter: looking toward the low morning sun warms the
 *       haze instead of washing everything to the same white,
 *     - near-field stays crisp (the fog curve is exponential, not linear).
 *     Colours/density come from `environment.fog` + `environment.sky` (island-01
 *     config), so designers tune them in JSON, not in shader code.
 *
 *  2) MACRO DETAIL (world-space variation)
 *     - one shared 512² tiling "detail" DataTexture sampled in WORLD space, so the
 *       3–4 m UV tiles of ground/stone stop reading as a repeating wallpaper,
 *     - R = broad patches (24 m), G = meso clumps (6 m), B = fine grain (1.5 m),
 *       A = ridged crack mask (used to darken stone seams),
 *     - optional albedo tint A/B, rough variation and crack darkening per material.
 *
 * Everything is uniform-only at runtime: one time uniform update per frame, no
 * per-frame allocations, no extra draw calls. Materials not opted in are untouched.
 */
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// shared uniforms (one object per shader program, values shared by reference)
// ---------------------------------------------------------------------------
const shared = {
  uAtmTime: { value: 0 },
  uAtmSunDir: { value: new THREE.Vector3(0.8, 0.26, 0.52).normalize() },
  uAtmFogColor: { value: new THREE.Color(0x8fa9b8) },
  uAtmSunFogColor: { value: new THREE.Color(0xe8cfa8) },
  uAtmFogDensity: { value: 0.0076 },
  uAtmFogHeight: { value: 0.028 },
  uAtmFogBase: { value: -4 },
  uAtmSunScatter: { value: 0.85 },
  uAtmStrength: { value: 1 },
  uDetailTex: { value: null },
};

const DEFAULT_DETAIL = {
  enabled: false,
  macroScale: 1 / 26, // world metres per macro tile
  mesoScale: 1 / 6.5,
  macroStrength: 0.34,
  crackStrength: 0,
  roughStrength: 0,
  colorA: [0.74, 0.71, 0.66],
  colorB: [1.16, 1.17, 1.13],
  tintAStrength: 0.55,
};

const registry = new Set();

// ---------------------------------------------------------------------------
// tiling value-noise detail texture (built once, shared by every material)
// ---------------------------------------------------------------------------
let _detailTex = null;

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function tileValue(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

function tileFbm(u, v, octaves, seed, gain = 0.5) {
  let n = 0;
  let amp = 0.55;
  let total = 0;
  let period = 4;
  for (let o = 0; o < octaves; o++) {
    n += tileValue(u, v, period, seed + o * 137) * amp;
    total += amp;
    amp *= gain;
    period *= 2;
  }
  return n / total;
}

function tileRidged(u, v, octaves, seed) {
  let n = 0;
  let amp = 0.6;
  let total = 0;
  let period = 6;
  for (let o = 0; o < octaves; o++) {
    const r = 1 - Math.abs(tileValue(u, v, period, seed + o * 311) * 2 - 1);
    n += r * r * amp;
    total += amp;
    amp *= 0.55;
    period *= 2;
  }
  return n / total;
}

/** Build (once) the shared detail DataTexture. 512² RGBA, all channels tiling. */
export function ensureDetailTexture() {
  if (_detailTex) return _detailTex;
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = tileFbm(u, v, 4, 71);
      const meso = tileFbm(u, v, 4, 913);
      const fine = tileFbm(u * 3.1 + 0.37, v * 3.1 + 0.11, 3, 1777);
      const crack = tileRidged(u * 1.7 + 0.21, v * 1.7 + 0.63, 3, 2411);
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, (macro - 0.5) * 2.2 * 127 + 128));
      data[i + 1] = Math.max(0, Math.min(255, (meso - 0.5) * 2.4 * 127 + 128));
      data[i + 2] = Math.max(0, Math.min(255, (fine - 0.5) * 2.6 * 127 + 128));
      data[i + 3] = Math.max(0, Math.min(255, (crack - 0.35) * 2.6 * 127 + 128));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  tex.name = 'sandstrike.detail.macro';
  shared.uDetailTex.value = tex;
  _detailTex = tex;
  return tex;
}

// ---------------------------------------------------------------------------
// GLSL
// ---------------------------------------------------------------------------
const VERT_PARS = /* glsl */ `
varying vec3 vAtmWorld;
`;

const VERT_BODY = /* glsl */ `
  vec4 atmLocalPos = vec4( transformed, 1.0 );
  #ifdef USE_INSTANCING
    atmLocalPos = instanceMatrix * atmLocalPos;
  #endif
  vAtmWorld = ( modelMatrix * atmLocalPos ).xyz;
`;

const FRAG_PARS = /* glsl */ `
varying vec3 vAtmWorld;
uniform float uAtmTime;
uniform vec3 uAtmSunDir;
uniform vec3 uAtmFogColor;
uniform vec3 uAtmSunFogColor;
uniform float uAtmFogDensity;
uniform float uAtmFogHeight;
uniform float uAtmFogBase;
uniform float uAtmSunScatter;
uniform float uAtmStrength;
uniform sampler2D uDetailTex;
uniform float uDetailEnabled;
uniform float uDetailMacroScale;
uniform float uDetailMesoScale;
uniform float uDetailMacroStrength;
uniform float uDetailCrackStrength;
uniform float uDetailRoughStrength;
uniform float uAtmRoughFloor;
uniform float uAtmVertexClamp;
uniform vec3 uDetailColorA;
uniform vec3 uDetailColorB;
uniform float uAtmDapple;
uniform float uAtmDappleStrength;
uniform float uAtmDappleScale;
`;

const FRAG_DETAIL = /* glsl */ `
#ifdef USE_FOG
{
  // world-space macro / meso / crack fields break the 3–4 m UV tiling;
  // skip the 2-3 anisotropic texture fetches completely on materials that do not use them.
  if ( uDetailEnabled > 0.5 || uDetailCrackStrength > 0.001 ) {
    vec2 atmUvB = vAtmWorld.xz * uDetailMesoScale;
    vec4 atmB = texture2D( uDetailTex, atmUvB );
    if ( uDetailEnabled > 0.5 ) {
      vec4 atmA = texture2D( uDetailTex, vAtmWorld.xz * uDetailMacroScale );
      float atmMacro = ( atmA.r - 0.5 ) * uDetailMacroStrength;
      float atmMeso = ( atmB.g - 0.5 ) * uDetailMacroStrength * 0.62;
      // very low-frequency colour drift (green ↔ dry/brown, damp ↔ bleached stone)
      float atmTintT = clamp( 0.5 + atmMacro * 1.4 + atmMeso * 0.8, 0.0, 1.0 );
      vec3 atmTint = mix( uDetailColorA, uDetailColorB, atmTintT );
      float atmLum = 1.0 + atmMacro * 0.9 + atmMeso * 0.55;
      diffuseColor.rgb *= atmTint * atmLum;
    }
    // ridged crack mask: darken seams and crevices (stone / bark)
    if ( uDetailCrackStrength > 0.001 ) {
      float atmCrack = smoothstep( 0.55, 0.92, atmB.a );
      diffuseColor.rgb *= 1.0 - atmCrack * uDetailCrackStrength;
    }
  }
  // drifting canopy dapple: soft moving sun flecks on the forest floor
  if ( uAtmDapple > 0.5 ) {
    vec2 atmDappleUv = vAtmWorld.xz * uAtmDappleScale;
    float atmT = uAtmTime * 0.045;
    float atmD1 = texture2D( uDetailTex, atmDappleUv + vec2( atmT, atmT * 0.63 ) ).b;
    float atmD2 = texture2D( uDetailTex, atmDappleUv * 1.83 - vec2( atmT * 1.27, -atmT * 0.44 ) ).b;
    float atmDap = smoothstep( 0.34, 0.78, atmD1 * 0.62 + atmD2 * 0.5 );
    float atmDapMul = mix( 0.62, 1.1, atmDap );
    diffuseColor.rgb *= mix( 1.0, atmDapMul, uAtmDappleStrength );
  }
}
#endif
`;

const FRAG_ROUGH = /* glsl */ `
#ifdef USE_FOG
{
  if ( uDetailRoughStrength > 0.001 ) {
    vec4 atmRough = texture2D( uDetailTex, vAtmWorld.xz * uDetailMesoScale * 1.7 );
    roughnessFactor = clamp( roughnessFactor * ( 1.0 + ( atmRough.b - 0.5 ) * 2.0 * uDetailRoughStrength ), 0.03, 1.0 );
  }
  // floor: wet/rough-map spots must not turn into mirror highlights that the
  // environment map + bloom turn into glowing white balls on rocks
  roughnessFactor = max( roughnessFactor, uAtmRoughFloor );
}
#endif
`;

const FRAG_FOG = /* glsl */ `
#ifdef USE_FOG
{
  vec3 atmDelta = vAtmWorld - cameraPosition;
  float atmDist = length( atmDelta );
  // thick low haze over the lagoon, clearer above the canopy line
  float atmHeight = max( vAtmWorld.y - uAtmFogBase, 0.0 );
  float atmHaze = uAtmFogDensity * exp( -atmHeight * uAtmFogHeight );
  float atmFactor = 1.0 - exp( -atmHaze * atmDist );
  atmFactor = clamp( atmFactor * uAtmStrength, 0.0, 1.0 );
  vec3 atmView = atmDelta / max( atmDist, 1e-4 );
  float atmSun = pow( max( dot( atmView, uAtmSunDir ), 0.0 ), 5.0 );
  vec3 atmColor = mix( uAtmFogColor, uAtmSunFogColor, atmSun * uAtmSunScatter );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, atmColor, atmFactor );
}
#endif
`;

function patchShader(shader, detail) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
    .replace('#include <fog_vertex>', VERT_BODY);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
    .replace('#include <map_fragment>', `#include <map_fragment>\n${FRAG_DETAIL}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
#ifdef USE_COLOR
  // cap the vertex-colour energy: a near-white baked tint on a bright stone texture
  // used to blow past the bloom threshold and read as a glowing white ball
  diffuseColor.rgb *= min( vColor.rgb, vec3( uAtmVertexClamp ) );
#endif`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`)
    .replace('#include <fog_fragment>', FRAG_FOG);
}

/**
 * Patch one material with the atmosphere (and optional macro-detail) layer.
 * Safe to call before the material is first compiled; chains after any existing
 * `onBeforeCompile` (e.g. foliage wind/translucency).
 *
 * @param {THREE.Material} material
 * @param {object} [opts]
 * @param {boolean} [opts.detail] enable the world-space macro detail layer
 * @param {number} [opts.macroScale] world metres per macro tile (default 26)
 * @param {number} [opts.mesoScale]  world metres per meso tile (default 6.5)
 * @param {number} [opts.macroStrength] albedo variation amount (0..1)
 * @param {number} [opts.crackStrength] crevice darkening (0..1, stone/bark)
 * @param {number} [opts.roughStrength] roughness variation (0..1)
 * @param {[number,number,number]} [opts.colorA] low-value tint end
 * @param {[number,number,number]} [opts.colorB] high-value tint end
 */
export function applyAtmosphereFx(material, opts = {}) {
  if (!material || !material.isMaterial || material.isShaderMaterial) return material;
  const cfg = { ...DEFAULT_DETAIL, ...opts };
  const uniforms = {
    ...shared,
    uDetailEnabled: { value: cfg.detail ? 1 : 0 },
    uDetailMacroScale: { value: cfg.macroScale },
    uDetailMesoScale: { value: cfg.mesoScale },
    uDetailMacroStrength: { value: cfg.macroStrength },
    uDetailCrackStrength: { value: cfg.crackStrength },
    uDetailRoughStrength: { value: cfg.roughStrength },
    uAtmRoughFloor: { value: cfg.roughFloor ?? 0 },
    uAtmVertexClamp: { value: cfg.vertexClamp ?? 1 },
    uDetailColorA: { value: new THREE.Vector3(cfg.colorA[0], cfg.colorA[1], cfg.colorA[2]) },
    uDetailColorB: { value: new THREE.Vector3(cfg.colorB[0], cfg.colorB[1], cfg.colorB[2]) },
    uAtmDapple: { value: cfg.dapple ? 1 : 0 },
    uAtmDappleStrength: { value: cfg.dappleStrength ?? 0.34 },
    uAtmDappleScale: { value: cfg.dappleScale ?? 0.42 },
  };
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.userData.atmosphereFx = { uniforms, cfg };
  material.onBeforeCompile = function onBeforeCompile(shader, renderer) {
    if (typeof prevCompile === 'function') prevCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    patchShader(shader, cfg);
  };
  material.customProgramCacheKey = function customProgramCacheKey() {
    const base = typeof prevKey === 'function' ? String(prevKey.call(this) || '') : '';
    return `sandstrike-atm3-v1|${base}`;
  };
  registry.add(uniforms);
  return material;
}

/** Apply the fog values from a map's environment config to the shared uniforms. */
export function configureAtmosphere(environment) {
  if (!environment) return;
  const fog = environment.fog || {};
  const sky = environment.sky || {};
  const sun = sky.sunDirection || [0.8, 0.26, 0.52];
  const sunColor = sky.sunColor || [1.12, 0.94, 0.74];
  shared.uAtmSunDir.value.set(sun[0], sun[1], sun[2]).normalize();
  const fogColor = new THREE.Color(fog.color ?? 0x8fa9b8);
  shared.uAtmFogColor.value.copy(fogColor);
  // sun-facing haze: fog colour warmed toward the sun tint (HDR values allowed)
  const warm = new THREE.Color(
    Math.min(2.4, (sunColor[0] ?? 1) * 0.86 + 0.18),
    Math.min(2.2, (sunColor[1] ?? 0.9) * 0.84 + 0.16),
    Math.min(2.0, (sunColor[2] ?? 0.7) * 0.72 + 0.12)
  );
  shared.uAtmSunFogColor.value.copy(warm).lerp(fogColor, 0.28);
  shared.uAtmFogDensity.value = Number.isFinite(fog.density) ? fog.density : 0.0076;
  shared.uAtmFogHeight.value = Number.isFinite(fog.heightFalloff) ? fog.heightFalloff : 0.028;
  shared.uAtmFogBase.value = Number.isFinite(fog.baseY) ? fog.baseY : -4;
  shared.uAtmSunScatter.value = Number.isFinite(fog.sunScatter) ? fog.sunScatter : 0.85;
  shared.uAtmStrength.value = Number.isFinite(fog.strength) ? fog.strength : 1;
}

/** Advance the shared animation clock (cheap enough for every frame). */
export function updateAtmosphereFx(time) {
  shared.uAtmTime.value = time;
}

export default applyAtmosphereFx;
