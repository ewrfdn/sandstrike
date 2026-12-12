/**
 * Shared procedural PBR metallic & dielectric detail kit for first-person weapons.
 *
 * Combines clean, low-roughness brushed-steel PBR textures with a weapon-space
 * micro-shader (`applyWeaponMetalFx`) injected onto `MeshPhysicalMaterial`:
 *
 *   1. Clean high-F0 steel albedo + fine brushed normal/ORM textures without
 *      blotchy concrete spots or overly matte roughness floors.
 *   2. Weapon-local object-space anisotropic milling grain aligned along the
 *      bore (-Z) axis so `ExtrudeGeometry` receivers, `RoundedBoxGeometry`
 *      optics/rails, `CylinderGeometry` barrels and `TorusGeometry` rings all
 *      share millimeter-consistent machined steel grain (zero UV stretching).
 *   3. Subtle gun-oil handling sheen variation + `MeshPhysicalMaterial`
 *      clearcoat oil film that catches sharp specular streaks.
 *   4. Smooth curvature-driven metallic edge wear (burnished bright silver steel
 *      along bevels, chamfers, picatinny teeth, bolts and optic bezels) plus
 *      optional barrel heat-bluing sheen at grazing angles.
 *
 * All textures remain ordinary material properties so the generic disposal
 * sweeps in `src/models/weapons/index.js`, `preview.js` and `src/weapons.js`
 * free them automatically.
 */
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Deterministic noise (mulberry32 + tileable value noise)
// ---------------------------------------------------------------------------

function rngFrom(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const clampByte = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function canvasPair(width, height = width, readFrequently = false) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', readFrequently ? { willReadFrequently: true } : undefined);
  return { canvas, ctx };
}

/** Tileable smooth value noise on a `cellsX x cellsY` lattice. */
function noiseField(size, cellsX, cellsY, rng, { octaves = 1, persistence = 0.5 } = {}) {
  const out = new Float32Array(size * size);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const cx = Math.max(2, Math.min(size, Math.round(cellsX * 2 ** o)));
    const cy = Math.max(2, Math.min(size, Math.round(cellsY * 2 ** o)));
    const grid = new Float32Array(cx * cy);
    for (let i = 0; i < grid.length; i++) grid[i] = rng();
    const sx = cx / size;
    const sy = cy / size;
    for (let y = 0; y < size; y++) {
      const gy = y * sy;
      const y0 = Math.floor(gy);
      const fy = gy - y0;
      const y0i = (y0 % cy) * cx;
      const y1i = ((y0 + 1) % cy) * cx;
      const wy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < size; x++) {
        const gx = x * sx;
        const x0 = Math.floor(gx);
        const fx = gx - x0;
        const x0i = x0 % cx;
        const x1i = (x0 + 1) % cx;
        const wx = fx * fx * (3 - 2 * fx);
        const a = grid[y0i + x0i] * (1 - wx) + grid[y0i + x1i] * wx;
        const b = grid[y1i + x0i] * (1 - wx) + grid[y1i + x1i] * wx;
        out[y * size + x] += (a * (1 - wy) + b * wy) * amp;
      }
    }
    total += amp;
    amp *= persistence;
  }
  const inv = 1 / total;
  for (let i = 0; i < out.length; i++) out[i] *= inv;
  return out;
}

/**
 * Fine hairline machined-metal scratch overlay (no heavy blotches or concrete dents).
 * Mid-grey (128) = untouched surface; bright = hairline scratch ridge; dark = fine score.
 */
function makeScratchOverlay(size, rng, { scratches = 64, chips = 18 } = {}) {
  const { ctx } = canvasPair(size, size, true);
  const s = size / 512;
  ctx.fillStyle = 'rgb(128,128,128)';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < scratches; i++) {
    const bright = rng() > 0.35;
    const alpha = bright ? lerp(0.10, 0.36, rng()) : lerp(0.08, 0.24, rng());
    ctx.strokeStyle = bright ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    ctx.lineWidth = lerp(0.35, 1.05, rng()) * s;
    const x = rng() * size;
    const y = rng() * size;
    const len = lerp(12, 110, rng() * rng()) * s;
    const ang = (rng() - 0.5) * 0.22 + (rng() > 0.88 ? (rng() - 0.5) * 1.4 : 0);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  for (let i = 0; i < chips; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = lerp(0.45, 1.4, rng() * rng()) * s;
    ctx.fillStyle = `rgba(0,0,0,${lerp(0.10, 0.28, rng())})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r * lerp(1.0, 1.9, rng()), r * 0.75, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(255,255,255,${lerp(0.12, 0.32, rng())})`;
    ctx.fillRect(x + r * 0.7, y - r * 0.4, r * 1.2, r * 0.45);
  }
  return ctx.getImageData(0, 0, size, size);
}

/** Fine straight brushed-metal streaks running along +U. */
function brushedField(size, rng, { yCells = 160, xCells = 3, wave = 0.004 } = {}) {
  const rowNoise = new Float32Array(yCells);
  for (let i = 0; i < yCells; i++) rowNoise[i] = rng();
  const phase = noiseField(size, xCells, xCells, rngFrom(Math.floor(rng() * 1e9)));
  const out = new Float32Array(size * size);
  const yScale = yCells / size;
  for (let y = 0; y < size; y++) {
    const yBase = y * yScale;
    for (let x = 0; x < size; x++) {
      const v = yBase + (phase[y * size + x] - 0.5) * wave * yCells;
      const i0 = Math.floor(v);
      const f = v - i0;
      const smooth = f * f * (3 - 2 * f);
      const a = rowNoise[((i0 % yCells) + yCells) % yCells];
      const b = rowNoise[(((i0 + 1) % yCells) + yCells) % yCells];
      out[y * size + x] = a * (1 - smooth) + b * smooth;
    }
  }
  return out;
}

function mapTexture(canvas, { repeatX = 1, repeatY = 1, srgb = false, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function hexToRgb(hex) {
  const value = typeof hex === 'number' ? hex : parseInt(String(hex).replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

// ---------------------------------------------------------------------------
// Weapon-space metallic micro-shader (anisotropic brushed grain + edge wear)
// ---------------------------------------------------------------------------

/**
 * Inject weapon-space metallic lookdev onto a `MeshPhysicalMaterial` / `MeshStandardMaterial`:
 *   - UV-independent millimeter-fine brushed milling streaks aligned along the bore (-Z)
 *   - Subtle handling/gun-oil sheen modulation (prevents sterile plastic CG gloss)
 *   - Smooth curvature-driven worn bare-steel edges (bevels, rails, bolts, optic frames)
 *   - Optional grazing heat-bluing tint on barrels & muzzle hardware
 */
export function applyWeaponMetalFx(material, {
  brushStrength = 0.02,
  brushNormal = 0.011,
  oilStrength = 0.036,
  edgeWear = 0.24,
  bareColor = 0xa6b0ba,
  roughMin = 0.22,
  heatTint = 0.0,
  brushScale = 860.0,
} = {}) {
  if (!material || material.userData._weaponMetalFx) return material;
  material.userData._weaponMetalFx = true;

  const bare = new THREE.Color(bareColor);
  const keyTag = `sandstrike-wmetal-v2:${brushStrength.toFixed(3)}:${edgeWear.toFixed(2)}:${heatTint.toFixed(2)}:${roughMin.toFixed(2)}`;
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;

  material.onBeforeCompile = function onWeaponMetalCompile(shader, renderer) {
    if (typeof prevCompile === 'function') prevCompile.call(this, shader, renderer);

    shader.uniforms.uWmBrushStr = { value: brushStrength };
    shader.uniforms.uWmBrushNorm = { value: brushNormal };
    shader.uniforms.uWmOilStr = { value: oilStrength };
    shader.uniforms.uWmEdgeWear = { value: edgeWear };
    shader.uniforms.uWmBareColor = { value: bare };
    shader.uniforms.uWmRoughMin = { value: roughMin };
    shader.uniforms.uWmHeatTint = { value: heatTint };
    shader.uniforms.uWmBrushScale = { value: brushScale };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWmPos;
varying vec3 vWmNormal;
varying vec3 vWmViewAxisZ;
varying vec3 vWmViewAxisX;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vWmPos = position;
vWmNormal = normalize( objectNormal );
vWmViewAxisZ = normalize( ( modelViewMatrix * vec4( 0.0, 0.0, 1.0, 0.0 ) ).xyz );
vWmViewAxisX = normalize( ( modelViewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWmPos;
varying vec3 vWmNormal;
varying vec3 vWmViewAxisZ;
varying vec3 vWmViewAxisX;
uniform float uWmBrushStr;
uniform float uWmBrushNorm;
uniform float uWmOilStr;
uniform float uWmEdgeWear;
uniform vec3 uWmBareColor;
uniform float uWmRoughMin;
uniform float uWmHeatTint;
uniform float uWmBrushScale;

float wmHash2( vec2 p ) {
  vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
  p3 += dot( p3, p3.yzx + 33.33 );
  return fract( ( p3.x + p3.y ) * p3.z );
}

float wmNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = wmHash2( i );
  float b = wmHash2( i + vec2( 1.0, 0.0 ) );
  float c = wmHash2( i + vec2( 0.0, 1.0 ) );
  float d = wmHash2( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float wmNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  vec3 u = f * f * ( 3.0 - 2.0 * f );
  float n0 = wmNoise2( i.xy + i.z * 17.3 + f.xy );
  float n1 = wmNoise2( i.xy + ( i.z + 1.0 ) * 17.3 + f.xy );
  return mix( n0, n1, u.z );
}`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
vec3 wmN = normalize( vWmNormal );
vec3 wmAbsN = abs( wmN );
// Choose triplanar milling coordinates aligned to weapon bore axis (-Z)
vec2 wmBrushCoord;
if ( wmAbsN.z > 0.78 ) {
  wmBrushCoord = vec2( vWmPos.x * 26.0, vWmPos.y * uWmBrushScale * 0.78 );
} else if ( wmAbsN.y > wmAbsN.x ) {
  wmBrushCoord = vec2( vWmPos.z * 24.0, vWmPos.x * uWmBrushScale );
} else {
  wmBrushCoord = vec2( vWmPos.z * 24.0, vWmPos.y * uWmBrushScale );
}
float wmBrush1 = wmNoise2( wmBrushCoord );
float wmBrush2 = wmNoise2( wmBrushCoord * vec2( 1.8, 2.3 ) + vec2( 4.1, 1.7 ) );
float wmBrush = ( wmBrush1 * 0.65 + wmBrush2 * 0.35 ) - 0.5;
float wmOil = ( wmNoise3( vWmPos * 22.0 ) - 0.5 ) * 0.7 + ( wmNoise3( vWmPos * 58.0 ) - 0.5 ) * 0.3;

// Subtle geometric bevel/edge wear (soft satin-steel micro sheen on ridges)
vec3 wmDnX = dFdx( vWmNormal );
vec3 wmDnY = dFdy( vWmNormal );
float wmCurv = clamp( length( wmDnX ) + length( wmDnY ), 0.0, 1.0 );
float wmWearMask = smoothstep( 0.11, 0.42, wmCurv );
float wmWearNoise = 0.58 + 0.42 * wmNoise3( vWmPos * 95.0 );
float wmEdge = wmWearMask * wmWearNoise * uWmEdgeWear;

// Modulate reflectance (albedo/F0), roughness and metalness in weapon space
diffuseColor.rgb *= ( 1.0 + wmBrush * 0.02 - wmOil * 0.028 );
diffuseColor.rgb = mix( diffuseColor.rgb, uWmBareColor, clamp( wmEdge * 0.36, 0.0, 0.44 ) );

roughnessFactor += wmBrush * uWmBrushStr + wmOil * uWmOilStr;
roughnessFactor = mix( roughnessFactor, uWmRoughMin, clamp( wmEdge * 0.52, 0.0, 0.62 ) );
roughnessFactor = clamp( roughnessFactor, uWmRoughMin, 0.92 );

metalnessFactor = clamp( mix( metalnessFactor, 0.94, clamp( wmEdge * 0.7, 0.0, 0.8 ) ), 0.0, 1.0 );`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
// Subtle anisotropic brushed micro-normal ripple perpendicular to the milling lines
float wmBrushDeriv = ( wmNoise2( wmBrushCoord + vec2( 0.0, 0.65 ) ) - wmNoise2( wmBrushCoord - vec2( 0.0, 0.65 ) ) );
vec3 wmAxis = ( wmAbsN.z > 0.78 ) ? vWmViewAxisX : vWmViewAxisZ;
vec3 wmAcross = cross( normal, wmAxis );
float wmAcrossLen = length( wmAcross );
if ( wmAcrossLen > 0.05 ) {
  normal = normalize( normal + ( wmAcross / wmAcrossLen ) * ( wmBrushDeriv * uWmBrushNorm ) );
}`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
// Subtle barrel heat-bluing / cold-steel grazing reflectance shift
if ( uWmHeatTint > 0.001 ) {
  float wmNdotV = saturate( dot( normal, normalize( vViewPosition ) ) );
  float wmGraze = pow( 1.0 - wmNdotV, 2.6 );
  vec3 wmHeatCol = mix( vec3( 0.68, 0.82, 1.05 ), vec3( 1.08, 0.86, 0.66 ), smoothstep( 0.25, 0.85, wmGraze ) );
  material.specularColor = mix( material.specularColor, material.specularColor * wmHeatCol, wmGraze * uWmHeatTint );
}`,
      );
  };

  material.customProgramCacheKey = function weaponMetalCacheKey() {
    const baseKey = typeof prevKey === 'function' ? String(prevKey.call(this) || '') : '';
    return `${keyTag}|${baseKey}`;
  };
  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Clean high-F0 steel albedo & tight-roughness PBR maps
// ---------------------------------------------------------------------------

/**
 * Clean brushed-steel albedo: bright metallic reflectance (F0) with subtle
 * machined streaks and delicate hairline wear (no blotchy concrete noise).
 */
export function makeSteelAlbedo({
  size = 512,
  seed = 7001,
  base = '#e2e8ee',
  repeatX = 3,
  repeatY = 2,
  weather = 0.65,
  anisotropy = 8,
} = {}) {
  const rng = rngFrom(seed);
  const [br, bg, bb] = hexToRgb(base);
  const low = noiseField(size, 3, 3, rng, { octaves: 2, persistence: 0.5 });
  const brushed = brushedField(size, rngFrom(seed + 3), { yCells: 220, xCells: 3, wave: 0.003 });
  const { canvas, ctx } = canvasPair(size, size, true);
  const img = ctx.createImageData(size, size);

  for (let i = 0, j = 0; i < size * size; i++, j += 4) {
    const m = 1 + (low[i] - 0.5) * 0.036 * weather + (brushed[i] - 0.5) * 0.018;
    img.data[j] = clampByte(br * m);
    img.data[j + 1] = clampByte(bg * m);
    img.data[j + 2] = clampByte(bb * m);
    img.data[j + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const s = size / 512;
  // Crisp hairline machined streaks along +U
  for (let i = 0; i < 220; i++) {
    const light = rng() > 0.42;
    ctx.strokeStyle = light
      ? `rgba(244,248,252,${lerp(0.012, 0.036, rng())})`
      : `rgba(20,24,28,${lerp(0.01, 0.028, rng())})`;
    ctx.lineWidth = lerp(0.35, 0.9, rng()) * s;
    const y = rng() * size;
    const x = rng() * size;
    const len = lerp(35, 240, rng()) * s;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + (rng() - 0.5) * 0.7 * s);
    ctx.stroke();
  }
  // Delicate handling scratches (bright exposed metal highlights)
  for (let i = 0; i < 18; i++) {
    ctx.strokeStyle = `rgba(250,253,255,${lerp(0.04, 0.11, rng())})`;
    ctx.lineWidth = lerp(0.35, 0.75, rng()) * s;
    const x = rng() * size;
    const y = rng() * size;
    const ang = (rng() - 0.5) * 0.35;
    const len = lerp(8, 44, rng()) * s;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  return mapTexture(canvas, { repeatX, repeatY, srgb: true, anisotropy });
}

/**
 * Tangent-space brushed normal map + tight-range ORM map for firearm steel.
 * Roughness is packed relative to `roughPeak` (default 0.34) so effective
 * steel roughness sits crisply in `0.12 .. 0.30` (true reflective metal).
 */
export function makeSteelSurface({
  size = 512,
  seed = 7100,
  repeatX = 3,
  repeatY = 2,
  brushed = 1,
  undulation = 0.55,
  grain = 0.6,
  scratchCount = 56,
  chipCount = 14,
  roughBase = 0.34,
  roughMin = 0.24,
  roughMax = 0.43,
  roughPeak = 0.46,
  metalPeak = 0.95,
  metalGrime = 0.08,
  heightScale = 11,
  normalStrength = 0.75,
  anisotropy = 8,
} = {}) {
  const N = size * size;
  const und = noiseField(size, 3, 3, rngFrom(seed), { octaves: 2, persistence: 0.5 });
  const brush = brushedField(size, rngFrom(seed + 1), { yCells: 168, xCells: 3, wave: 0.004 });
  const oil = noiseField(size, 5, 5, rngFrom(seed + 3), { octaves: 2, persistence: 0.55 });
  const overlay = makeScratchOverlay(size, rngFrom(seed + 4), { scratches: scratchCount, chips: chipCount });
  const od = overlay.data;

  const height = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const o = od[j] / 255;
    height[i] = 0.5
      + (und[i] - 0.5) * 0.032 * undulation
      + (brush[i] - 0.5) * 0.022 * brushed
      + (o - 0.5) * 0.14 * grain;
  }

  const normalTexel = new Uint8ClampedArray(N * 4);
  const ormTexel = new Uint8ClampedArray(N * 4);
  const k = (size / (2 * heightScale)) * normalStrength;
  for (let y = 0; y < size; y++) {
    const rowPrev = ((y - 1 + size) % size) * size;
    const rowNext = ((y + 1) % size) * size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;
      const nx = (height[row + xPrev] - height[row + xNext]) * k;
      // Three.js tangent-space normalMap uses +Y up -> (rowNext - rowPrev)
      const ny = (height[rowNext + x] - height[rowPrev + x]) * k;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const j = i * 4;
      normalTexel[j] = (nx * inv * 0.5 + 0.5) * 255;
      normalTexel[j + 1] = (ny * inv * 0.5 + 0.5) * 255;
      normalTexel[j + 2] = (inv * 0.5 + 0.5) * 255;
      normalTexel[j + 3] = 255;

      const o = od[j] / 255;
      const fresh = Math.min(1, Math.abs(o - 0.5) * 2.2);
      const oilPatch = smoothstep(0.55, 0.92, oil[i]);
      let rough = roughBase
        + (brush[i] - 0.5) * 0.045 * brushed
        + (oil[i] - 0.5) * 0.05;
      rough = lerp(rough, roughMax, oilPatch * 0.65);
      rough = lerp(rough, roughMin, fresh * 0.85);
      rough = clamp(rough, roughMin, roughMax);

      let metal = metalPeak * (1 - oilPatch * metalGrime);
      metal = lerp(metal, metalPeak, fresh * 0.95);
      metal = clamp(metal, metalPeak * 0.82, metalPeak);

      ormTexel[j] = 255;
      ormTexel[j + 1] = (rough / roughPeak) * 255;
      ormTexel[j + 2] = (metal / metalPeak) * 255;
      ormTexel[j + 3] = 255;
    }
  }

  const nCanvas = canvasPair(size).ctx;
  const nImg = nCanvas.createImageData(size, size);
  nImg.data.set(normalTexel);
  nCanvas.putImageData(nImg, 0, 0);
  const oCanvas = canvasPair(size).ctx;
  const oImg = oCanvas.createImageData(size, size);
  oImg.data.set(ormTexel);
  oCanvas.putImageData(oImg, 0, 0);

  return {
    normalMap: mapTexture(nCanvas.canvas, { repeatX, repeatY, anisotropy }),
    ormMap: mapTexture(oCanvas.canvas, { repeatX, repeatY, anisotropy }),
    roughness: roughPeak,
    metalness: metalPeak,
  };
}

// ---------------------------------------------------------------------------
// Soft dielectric detail (polymer / stippled grips / fabric)
// ---------------------------------------------------------------------------

export function makeSoftSurface({
  size = 256,
  seed = 7200,
  repeatX = 3,
  repeatY = 3,
  stipple = 1,
  weave = 0.25,
  heightScale = 8,
  normalStrength = 1,
  roughFloor = 0.82,
  anisotropy = 8,
} = {}) {
  const N = size * size;
  const rng = rngFrom(seed);
  const stippleField = noiseField(size, 44, 44, rng, { octaves: 2, persistence: 0.5 });
  const soft = noiseField(size, 8, 8, rngFrom(seed + 2), { octaves: 2 });
  const height = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    height[i] = 0.5
      + (stippleField[i] - 0.5) * 0.28 * stipple
      + (soft[i] - 0.5) * 0.18 * weave;
  }
  const normalTexel = new Uint8ClampedArray(N * 4);
  const ormTexel = new Uint8ClampedArray(N * 4);
  const k = (size / (2 * heightScale)) * normalStrength;
  for (let y = 0; y < size; y++) {
    const rowPrev = ((y - 1 + size) % size) * size;
    const rowNext = ((y + 1) % size) * size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      const nx = (height[row + (x - 1 + size) % size] - height[row + (x + 1) % size]) * k;
      const ny = (height[rowNext + x] - height[rowPrev + x]) * k;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const j = i * 4;
      normalTexel[j] = (nx * inv * 0.5 + 0.5) * 255;
      normalTexel[j + 1] = (ny * inv * 0.5 + 0.5) * 255;
      normalTexel[j + 2] = (inv * 0.5 + 0.5) * 255;
      normalTexel[j + 3] = 255;
      const rough = lerp(roughFloor, 1, clamp(0.58 + (soft[i] - 0.5) * 0.5 + (stippleField[i] - 0.5) * 0.22, 0, 1));
      ormTexel[j] = 255;
      ormTexel[j + 1] = rough * 255;
      ormTexel[j + 2] = (0.02 + stippleField[i] * 0.04) * 255;
      ormTexel[j + 3] = 255;
    }
  }
  const nCtx = canvasPair(size).ctx;
  const nImg = nCtx.createImageData(size, size);
  nImg.data.set(normalTexel);
  nCtx.putImageData(nImg, 0, 0);
  const oCtx = canvasPair(size).ctx;
  const oImg = oCtx.createImageData(size, size);
  oImg.data.set(ormTexel);
  oCtx.putImageData(oImg, 0, 0);
  return {
    normalMap: mapTexture(nCtx.canvas, { repeatX, repeatY, anisotropy }),
    ormMap: mapTexture(oCtx.canvas, { repeatX, repeatY, anisotropy }),
  };
}

// ---------------------------------------------------------------------------
// One-call bundles & physical metal material builders
// ---------------------------------------------------------------------------

/**
 * Complete high-F0 brushed-steel PBR set for one weapon.
 * Lower default repeat (3×2) + weapon-space shader prevents zebra banding on
 * extruded receivers and concrete speckling on small bevelled parts.
 */
export function createSteelPbr({
  seed = 1,
  repeatX = 3,
  repeatY = 2,
  base = '#dce2e8',
  size = 512,
  weather = 0.6,
  roughPeak = 0.46,
} = {}) {
  const detail = makeSteelSurface({
    size,
    seed: seed + 17,
    repeatX,
    repeatY,
    roughPeak,
    roughMax: Math.min(roughPeak, 0.43),
  });
  return {
    albedoMap: makeSteelAlbedo({ size, seed, base, repeatX, repeatY, weather }),
    normalMap: detail.normalMap,
    ormMap: detail.ormMap,
    metalness: 0.9,
    roughness: roughPeak,
    envMapIntensity: 1.05,
    normalScale: 0.11,
  };
}

/** Soft dielectric detail bundle for polymer / stippled grip / canvas parts. */
export function createSoftPbr({ seed = 2, repeatX = 3, repeatY = 3, size = 256, stipple = 1, normalScale = 0.2 } = {}) {
  const detail = makeSoftSurface({ size, seed: seed + 17, repeatX, repeatY, stipple });
  return {
    normalMap: detail.normalMap,
    ormMap: detail.ormMap,
    normalScale,
  };
}

/**
 * Dress a `MeshStandardMaterial` or `MeshPhysicalMaterial` as machined firearm steel
 * with oiled clearcoat micro-sheen (on physical materials) and weapon-space
 * brushed grain + smooth curvature edge wear.
 */
export function dressSteel(material, pbr, {
  tint = 0xffffff,
  metalness = null,
  roughness = null,
  envMapIntensity = null,
  normalScale = null,
  clearcoat = 0.08,
  clearcoatRoughness = 0.36,
  edgeWear = 0.24,
  bareColor = 0xa6b0ba,
  brushStrength = 0.02,
  brushNormal = 0.011,
  oilStrength = 0.036,
  roughMin = 0.22,
  heatTint = 0.0,
  brushScale = 860.0,
} = {}) {
  material.map = pbr.albedoMap;
  material.color.set(tint);
  material.metalness = metalness == null ? pbr.metalness : metalness;
  material.metalnessMap = pbr.ormMap;
  material.roughness = roughness == null ? pbr.roughness : roughness;
  material.roughnessMap = pbr.ormMap;
  material.normalMap = pbr.normalMap;
  const ns = normalScale == null ? pbr.normalScale : normalScale;
  if (material.normalScale) material.normalScale.set(ns, ns);
  material.envMapIntensity = envMapIntensity == null ? pbr.envMapIntensity : envMapIntensity;
  if (material.isMeshPhysicalMaterial) {
    material.clearcoat = clearcoat;
    material.clearcoatRoughness = clearcoatRoughness;
  }
  applyWeaponMetalFx(material, {
    brushStrength,
    brushNormal,
    oilStrength,
    edgeWear,
    bareColor,
    roughMin,
    heatTint,
    brushScale,
  });
  material.needsUpdate = true;
  return material;
}

/** Convenience factory: creates a `MeshPhysicalMaterial` dressed as firearm metal. */
export function createMetalMaterial(pbr, opts = {}) {
  return dressSteel(new THREE.MeshPhysicalMaterial(), pbr, opts);
}

/**
 * Create a metallic finish for machined brass, anodized aluminum accent, or
 * heat-tempered bronze/steel hardware (shares the weapon's brushed PBR maps).
 */
export function createAlloyMaterial(pbr, {
  color = 0xd8a852,
  metalness = 0.96,
  roughness = 0.36,
  envMapIntensity = 1.08,
  normalScale = 0.09,
  clearcoat = 0.08,
  clearcoatRoughness = 0.34,
  edgeWear = 0.22,
  bareColor = 0xe8d8b0,
  roughMin = 0.2,
  heatTint = 0.0,
} = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    metalness,
    roughness,
    metalnessMap: pbr.ormMap,
    roughnessMap: pbr.ormMap,
    normalMap: pbr.normalMap,
    envMapIntensity,
    clearcoat,
    clearcoatRoughness,
  });
  mat.normalScale.set(normalScale, normalScale);
  applyWeaponMetalFx(mat, {
    brushStrength: 0.018,
    brushNormal: 0.01,
    oilStrength: 0.025,
    edgeWear,
    bareColor,
    roughMin,
    heatTint,
    brushScale: 860.0,
  });
  return mat;
}

/**
 * Stamped painted/lacquered military steel (RPG launch tube, PG-7V warhead, steel
 * ammo cans): retains the authored painted colour map while reflecting crisp
 * semi-metallic highlights and worn silver-steel chamfers along edges.
 */
export function createPaintedMetalMaterial(map, pbr, {
  color = 0x6e745c,
  metalness = 0.46,
  roughness = 0.48,
  envMapIntensity = 0.98,
  normalScale = 0.1,
  clearcoat = 0.08,
  clearcoatRoughness = 0.38,
  edgeWear = 0.3,
  bareColor = 0xaeb6be,
} = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    map,
    metalness,
    roughness,
    roughnessMap: pbr.ormMap,
    normalMap: pbr.normalMap,
    envMapIntensity,
    clearcoat,
    clearcoatRoughness,
  });
  mat.normalScale.set(normalScale, normalScale);
  applyWeaponMetalFx(mat, {
    brushStrength: 0.018,
    brushNormal: 0.01,
    oilStrength: 0.032,
    edgeWear,
    bareColor,
    roughMin: 0.26,
    heatTint: 0.05,
    brushScale: 720.0,
  });
  return mat;
}

/**
 * Hand-rubbed oil-finished gunstock walnut (shotgun & RPG wood furniture):
 * warm satin sheen that contrasts organically against cold blued steel.
 */
export function createGunstockWoodMaterial(map, {
  color = 0x7a4e2c,
  roughness = 0.48,
  clearcoat = 0.34,
  clearcoatRoughness = 0.28,
  envMapIntensity = 0.65,
} = {}) {
  return new THREE.MeshPhysicalMaterial({
    color,
    map,
    metalness: 0.02,
    roughness,
    clearcoat,
    clearcoatRoughness,
    envMapIntensity,
  });
}

/**
 * Add soft dielectric micro detail to an existing polymer/weave material without
 * touching its albedo or base constants.
 */
export function dressSoft(material, pbr, { normalScale = null } = {}) {
  material.normalMap = pbr.normalMap;
  material.roughnessMap = pbr.ormMap;
  material.metalnessMap = pbr.ormMap;
  const ns = normalScale == null ? pbr.normalScale : normalScale;
  if (material.normalScale) material.normalScale.set(ns, ns);
  material.needsUpdate = true;
  return material;
}
