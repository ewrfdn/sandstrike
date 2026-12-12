/**
 * SANDSTRIKE // desert masonry world-space weathering & anti-tiling shader layer.
 *
 * Desert walls (up to 68 m long) and buildings tile 2–2.6 m procedural textures many
 * times across a single facade. This lightweight `onBeforeCompile` hook adds:
 *   1. Face-projected world-space macro + meso tonal drift (breaks UV repetition on
 *      vertical walls AND horizontal roofs without stretching),
 *   2. Subtle ground-level wind-blown dust / rising-damp band near y = 0..1.2 m and
 *      delicate vertical runoff streaks from parapets/eaves,
 *   3. World-space roughness modulation with a matte floor so grazing golden-hour sun
 *      never turns plaster or sandstone plastic.
 *
 * Deliberately does NOT touch fog chunks: outpost-07 / test-range keep Three.js's
 * stock exponential desert fog, and the isolated model viewer (no scene fog) gets the
 * exact same anti-tiled masonry richness.
 */
import * as THREE from 'three';
import { ensureDetailTexture } from './atmosphere-fx.js';

const DEFAULTS = Object.freeze({
  macroScale: 1 / 15.5,
  mesoScale: 1 / 4.8,
  macroStrength: 0.24,
  streakStrength: 0.08,
  dustHeight: 1.15,
  dustStrength: 0.14,
  roughStrength: 0.14,
  roughFloor: 0.72,
  colorA: [0.88, 0.84, 0.79],
  colorB: [1.10, 1.08, 1.02],
  dustColor: [0.84, 0.77, 0.66],
});

const VERT_PARS = /* glsl */ `
varying vec3 vDmWorld;
varying vec3 vDmWorldNormal;
`;

const VERT_BODY = /* glsl */ `
  vec4 dmLocalPos = vec4( transformed, 1.0 );
  vec3 dmLocalNor = objectNormal;
  #ifdef USE_INSTANCING
    dmLocalPos = instanceMatrix * dmLocalPos;
    dmLocalNor = mat3( instanceMatrix ) * dmLocalNor;
  #endif
  vDmWorld = ( modelMatrix * dmLocalPos ).xyz;
  vDmWorldNormal = normalize( mat3( modelMatrix ) * dmLocalNor );
`;

const FRAG_PARS = /* glsl */ `
varying vec3 vDmWorld;
varying vec3 vDmWorldNormal;
uniform sampler2D uDmDetailTex;
uniform float uDmMacroScale;
uniform float uDmMesoScale;
uniform float uDmMacroStrength;
uniform float uDmStreakStrength;
uniform float uDmDustHeight;
uniform float uDmDustStrength;
uniform float uDmRoughStrength;
uniform float uDmRoughFloor;
uniform vec3 uDmColorA;
uniform vec3 uDmColorB;
uniform vec3 uDmDustColor;
`;

const FRAG_DETAIL = /* glsl */ `
{
  vec3 dmN = abs( vDmWorldNormal );
  // Face-projected 2D coordinates so vertical walls never stretch horizontally or vertically.
  vec2 dmPlanar = dmN.y > 0.65
    ? vDmWorld.xz
    : ( dmN.x > dmN.z ? vDmWorld.zy : vDmWorld.xy );
  vec4 dmMacroTex = texture2D( uDmDetailTex, dmPlanar * uDmMacroScale );
  vec4 dmMesoTex = texture2D( uDmDetailTex, dmPlanar * uDmMesoScale + vec2( 0.17, 0.43 ) );
  float dmMacro = ( dmMacroTex.r - 0.5 ) * uDmMacroStrength;
  float dmMeso = ( dmMesoTex.g - 0.5 ) * uDmMacroStrength * 0.58;
  float dmTintT = clamp( 0.5 + ( dmMacro + dmMeso ) * 2.1, 0.0, 1.0 );
  vec3 dmTint = mix( uDmColorA, uDmColorB, dmTintT );
  float dmLum = 1.0 + dmMacro * 0.62 + dmMeso * 0.36;
  diffuseColor.rgb *= dmTint * dmLum;

  // Vertical rain-wash / dust streaks on upright masonry faces only.
  float dmUpright = 1.0 - smoothstep( 0.55, 0.85, dmN.y );
  if ( uDmStreakStrength > 0.001 && dmUpright > 0.01 ) {
    float dmHoriz = dmN.x > dmN.z ? vDmWorld.z : vDmWorld.x;
    float dmStreakA = texture2D( uDmDetailTex, vec2( dmHoriz * 0.42, vDmWorld.y * 0.065 + 0.13 ) ).b;
    float dmStreakB = texture2D( uDmDetailTex, vec2( dmHoriz * 1.15 + 0.31, vDmWorld.y * 0.11 ) ).a;
    float dmStreak = smoothstep( 0.56, 0.90, dmStreakA * 0.65 + dmStreakB * 0.45 );
    diffuseColor.rgb *= 1.0 - dmStreak * uDmStreakStrength * dmUpright;
  }

  // Ground-contact sand dust & subtle splash darkening near y = 0.
  if ( uDmDustStrength > 0.001 ) {
    float dmGround = 1.0 - smoothstep( 0.0, uDmDustHeight, max( vDmWorld.y, 0.0 ) );
    float dmDustNoise = 0.65 + 0.7 * dmMesoTex.g;
    float dmDustMask = clamp( dmGround * dmDustNoise * uDmDustStrength, 0.0, 0.45 );
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * uDmDustColor, dmDustMask );
  }
}
`;

const FRAG_ROUGH = /* glsl */ `
{
  if ( uDmRoughStrength > 0.001 ) {
    vec3 dmRN = abs( vDmWorldNormal );
    vec2 dmRPlanar = dmRN.y > 0.65
      ? vDmWorld.xz
      : ( dmRN.x > dmRN.z ? vDmWorld.zy : vDmWorld.xy );
    float dmRNoise = texture2D( uDmDetailTex, dmRPlanar * uDmMesoScale * 1.45 ).b;
    roughnessFactor = clamp( roughnessFactor * ( 1.0 + ( dmRNoise - 0.5 ) * 2.0 * uDmRoughStrength ), 0.04, 1.0 );
  }
  roughnessFactor = max( roughnessFactor, uDmRoughFloor );
}
`;

/**
 * Patch a desert architectural MeshStandardMaterial with world-space weathering.
 * Safe to call before first render; chains cleanly with any existing `onBeforeCompile`.
 */
export function applyDesertMasonryFx(material, opts = {}) {
  if (!material || !material.isMaterial || material.isShaderMaterial || material.userData?.desertMasonryFx) {
    return material;
  }
  const cfg = { ...DEFAULTS, ...opts };
  const detailTex = ensureDetailTexture();
  const uniforms = {
    uDmDetailTex: { value: detailTex },
    uDmMacroScale: { value: cfg.macroScale },
    uDmMesoScale: { value: cfg.mesoScale },
    uDmMacroStrength: { value: cfg.macroStrength },
    uDmStreakStrength: { value: cfg.streakStrength },
    uDmDustHeight: { value: cfg.dustHeight },
    uDmDustStrength: { value: cfg.dustStrength },
    uDmRoughStrength: { value: cfg.roughStrength },
    uDmRoughFloor: { value: cfg.roughFloor },
    uDmColorA: { value: new THREE.Vector3(...cfg.colorA) },
    uDmColorB: { value: new THREE.Vector3(...cfg.colorB) },
    uDmDustColor: { value: new THREE.Vector3(...cfg.dustColor) },
  };
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.userData.desertMasonryFx = { uniforms, cfg };
  material.onBeforeCompile = function onDesertMasonryCompile(shader, renderer) {
    if (typeof prevCompile === 'function') prevCompile.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERT_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_PARS}`)
      .replace('#include <map_fragment>', `#include <map_fragment>\n${FRAG_DETAIL}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAG_ROUGH}`);
  };
  material.customProgramCacheKey = function desertMasonryProgramCacheKey() {
    const base = typeof prevKey === 'function' ? String(prevKey.call(this) || '') : '';
    return `sandstrike-desert-masonry-v1|${base}`;
  };
  return material;
}

export default applyDesertMasonryFx;
