/**
 * Material side of the temporal pipeline.
 *
 * The contract is deliberately tiny so a model file never needs to know that
 * temporal antialiasing exists:
 *
 *   1. The engine injects the previous clip position into the vertex shader.
 *      The current pixel is the one rasterized by the source vertex shader.
 *   2. Rigid geometry uses the object's previous model matrix. Instancing
 *      uses the current instance matrix and assumes the instance pose is static.
 *   3. A deforming shader defines `SD_WORLD_POS_PREV()` using its previous
 *      position and leaves a `//<sd-velocity>` marker where it is in scope.
 */

import * as THREE from 'three';

const UNIFORM_HEAD = /* glsl */ `
uniform mat4 uSdPrevModelMatrix;
uniform mat4 uSdPrevViewProj;
uniform float uSdTime;
uniform float uSdPrevTime;
varying vec4 vSdPrevClip;
`;

/** Tail for materials that provide their own previous world position. */
const TAIL_MACROS = /* glsl */ `
{
  vSdPrevClip = uSdPrevViewProj * vec4(SD_WORLD_POS_PREV(), 1.0);
}
`;

/**
 * Tail for rigid and instanced geometry with a stable local vertex position.
 */
const TAIL_DEFAULT = /* glsl */ `
{
  vec4 sdLocal = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    sdLocal = instanceMatrix * sdLocal;
  #endif
  vSdPrevClip = uSdPrevViewProj * (uSdPrevModelMatrix * sdLocal);
}
`;

export const VELOCITY_MARKER = '//<sd-velocity>';

const VELOCITY_FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D uSdSceneDepth;
uniform bool uSdHasSceneDepth;
uniform vec2 uSdInvSize;
uniform float uSdNearOverFar;
varying vec4 vSdPrevClip;

void sdWriteVelocity() {
  vec2 currUv = gl_FragCoord.xy * uSdInvSize;
  float rasterDepth = gl_FragCoord.z;
  float depthSlope = fwidth(rasterDepth);
  if (uSdHasSceneDepth) {
    float sceneDepth = texture2D(uSdSceneDepth, currUv).x;
    // The resolved MSAA depth can be taken off centre. Allow for that sample
    // position, with a cap to keep a steep surface from masking an occluder.
    float relativeDepth = 1.0 - rasterDepth * (1.0 - uSdNearOverFar);
    float tolerance = max(2.0e-7, min(depthSlope * 0.5, relativeDepth * 0.01));
    if (abs(sceneDepth - rasterDepth) > tolerance) discard;
  }

  if (vSdPrevClip.w <= 0.0) discard;
  vec3 prevNdc = vSdPrevClip.xyz / vSdPrevClip.w;
  if (abs(prevNdc.z) > 1.0) discard;
  vec2 prevUv = prevNdc.xy * 0.5 + 0.5;
  // Log depth keeps useful precision at distance in the RGBA16F target.
  gl_FragColor = vec4(prevUv - currUv, log2(vSdPrevClip.w), 1.0);
}
`;

export const VELOCITY_FRAGMENT = /* glsl */ `
${VELOCITY_FRAGMENT_HEAD}
void main() { sdWriteVelocity(); }
`;

function injectVelocityFragment(source) {
  // Retain built-in material map, vertex alpha, and cutout processing.
  const main = source.indexOf('void main');
  const alphaTest = '#include <alphahash_fragment>';
  const coverageEnd = source.indexOf(alphaTest, main);
  if (main < 0 || coverageEnd < 0) return VELOCITY_FRAGMENT;
  return `${source.slice(0, main)}\n${VELOCITY_FRAGMENT_HEAD}\n${source.slice(main, coverageEnd + alphaTest.length)}\nsdWriteVelocity();\n}`;
}

/**
 * Inject the velocity contract into a vertex shader (string form, for custom
 * ShaderMaterials). Leaves the source untouched when no injection point exists.
 */
export function injectVelocityVertex(source) {
  let out = source;
  const mainIndex = out.indexOf('void main');
  if (mainIndex < 0) return null;
  out = out.slice(0, mainIndex) + UNIFORM_HEAD + out.slice(mainIndex);
  const tail = out.includes('SD_WORLD_POS_PREV') ? TAIL_MACROS : TAIL_DEFAULT;
  if (out.includes(VELOCITY_MARKER)) {
    out = out.replace(VELOCITY_MARKER, tail);
  } else if (out.includes('#include <project_vertex>')) {
    out = out.replace('#include <project_vertex>', `#include <project_vertex>\n${tail}`);
  } else {
    return null;
  }
  return out;
}

/** Uniform values shared by every velocity variant. */
export class VelocityUniforms {
  constructor() {
    this.prevModelMatrix = new THREE.Matrix4();
    this.prevViewProj = new THREE.Matrix4();
    this.time = 0;
    this.prevTime = 0;
    this.sceneDepth = null;
    this.invSize = new THREE.Vector2();
    this.nearOverFar = 0.0001;
  }

  /** Push the current values into a velocity variant's uniform set. */
  apply(uniforms) {
    if (!uniforms) return;
    uniforms.uSdPrevModelMatrix?.value.copy(this.prevModelMatrix);
    uniforms.uSdPrevViewProj?.value.copy(this.prevViewProj);
    if (uniforms.uSdTime) uniforms.uSdTime.value = this.time;
    if (uniforms.uSdPrevTime) uniforms.uSdPrevTime.value = this.prevTime;
    uniforms.uSdSceneDepth.value = this.sceneDepth;
    uniforms.uSdHasSceneDepth.value = !!this.sceneDepth;
    uniforms.uSdInvSize.value.copy(this.invSize);
    uniforms.uSdNearOverFar.value = this.nearOverFar;
  }
}

/**
 * Build one draw's material variant for a custom or built-in material.
 */
export function createVelocityVariant(source) {
  if (source.userData?.sdVelocityVariant === false) return null;
  // Prepare uniforms before three first invokes onBeforeCompile.
  const uniforms = {
    uSdPrevModelMatrix: { value: new THREE.Matrix4() },
    uSdPrevViewProj: { value: new THREE.Matrix4() },
    uSdTime: { value: 0 },
    uSdPrevTime: { value: 0 },
    uSdSceneDepth: { value: null },
    uSdHasSceneDepth: { value: false },
    uSdInvSize: { value: new THREE.Vector2() },
    uSdNearOverFar: { value: 0.0001 },
  };
  const isShaderMaterial = !!source.isShaderMaterial;
  if (isShaderMaterial) {
    if (source.isRawShaderMaterial || source.glslVersion === THREE.GLSL3) return null;
    const vertexShader = injectVelocityVertex(source.vertexShader);
    if (!vertexShader) return null;
    // Share source uniform values without modifying the beauty material.
    const merged = { ...source.uniforms, ...uniforms };
    const material = new THREE.ShaderMaterial({
      name: `${source.name || 'material'}.velocity`,
      uniforms: merged,
      vertexShader,
      fragmentShader: VELOCITY_FRAGMENT,
      defines: { ...(source.defines || {}), SD_VELOCITY: '' },
      side: source.side,
      transparent: false,
      depthTest: true,
      depthWrite: true,
      blending: THREE.NoBlending,
    });
    material.userData.sdUniforms = merged;
    return material;
  }

  const material = source.clone();
  material.name = `${source.name || 'material'}.velocity`;
  material.userData.sdUniforms = uniforms;
  material.defines = { ...(material.defines || {}), SD_VELOCITY: '' };
  material.transparent = false;
  material.depthTest = true;
  material.depthWrite = true;
  material.blending = THREE.NoBlending;
  const baseOnBeforeCompile = source.onBeforeCompile;
  const baseCacheKey = source.customProgramCacheKey?.bind(source);
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile?.call(material, shader, renderer);
    const vertexShader = injectVelocityVertex(shader.vertexShader);
    if (!vertexShader) {
      shader.fragmentShader = 'void main() { discard; }';
      return;
    }
    shader.vertexShader = vertexShader;
    shader.fragmentShader = injectVelocityFragment(shader.fragmentShader);
    Object.assign(shader.uniforms, uniforms);
  };
  material.customProgramCacheKey = () =>
    `${baseCacheKey ? baseCacheKey() : ''}|sd-velocity|${source.uuid}`;
  return material;
}
