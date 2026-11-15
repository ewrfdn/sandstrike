/**
 * SANDSTRIKE // island-01 --procedural tropical-dawn sky + IBL environment.
 *
 * ART PASS 3 (sky-forge) rewrite. The old shader drew a single vertical two-colour
 * ramp plus a couple of cloud sheets; at the horizon it was near-white, and the ocean
 * shader copies that same ramp for its distance haze --which is why every wide shot
 * was a flat milky wash with no readable sky, no sun and no separation between sea and
 * air.
 *
 * The new model is a small analytic atmosphere:
 *
 *   1. DIRECTIONAL HAZE  --the horizon band is cool marine blue-grey away from the sun
 *      and warm peach on the sun's azimuth (Mie forward scattering). This single change
 *      is what turns "milk" into "thick but transmissive" air: near objects stay crisp,
 *      the mid-ground picks up a cool veil, and the far sea dissolves into a coloured
 *      horizon instead of white.
 *   2. THREE-STOP GRADIENT --pale/cyan horizon -> humid cyan mid-sky -> saturated blue
 *      zenith, so the top of the frame actually reads as sky even over the sea.
 *   3. SUN --wide Mie bloom, tight halo and an HDR disc (`~14` linear) that the bloom
 *      pass eats, plus a horizon glow hugging the sun's azimuth.
 *   4. CUMULUS DECK --domain-warped fbm on a dome projection (stronger shape variety
 *      than the old planar sheets), self-shadowed by sampling the density toward the
 *      sun, so every cloud has a lit/warm side, a cool shaded underside and a bright
 *      silver-lining rim when backlit. A separate stretched fbm gives high cirrus.
 *   5. SEA MATCH --below the horizon the shader returns *the same colour the ocean
 *      shader fades into* (`SKY_GRADIENT_GLSL` is shared verbatim by
 *      `ocean/glsl.js`), so the ocean far-plane clip and the sky meet without the old
 *      hard band. That seam was the grey diagonal wedge in `overview-south`.
 *
 * The sky is a camera-locked sphere drawn at the far plane (`gl_Position.z = w`), so it
 * is exact for any camera position --no dome offset, no per-frame CPU updates.
 *
 * All colours come from `ctx.data.environment.sky`; missing fields fall back to the
 * pre-refactor literals (outpost-07 / test-range keep their desert palette and only
 * inherit the improved cloud shading).
 */
import * as THREE from 'three';

/**
 * Gradient uniforms shared by the sky dome AND the ocean (imported by `ocean/glsl.js`),
 * so the sea haze and the sky horizon are guaranteed to be the same colour.
 */
export const SKY_GRADIENT_UNIFORMS = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uHorizonWarm;
  uniform vec3 uMidSky;
  uniform vec3 uSunColor;
  uniform float uHazeGlow;
  uniform float uSunHaloStrength;
`;

/**
 * `skyColor(dir)` --the analytic sky radiance without clouds.
 * Shared with the ocean's fresnel reflection / horizon haze.
 */
export const SKY_GRADIENT_GLSL = /* glsl */ `
  vec3 skyColor(vec3 dir) {
    vec3 d = normalize(dir);
    float h = max(d.y, 0.0);
    vec2 flatDir = normalize(vec2(d.x, d.z) + vec2(1.0e-4));
    vec2 flatSun = normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1.0e-4));
    float toward = clamp(dot(flatDir, flatSun), 0.0, 1.0);
    float sunSide = pow(toward, 2.0);
    float sunDot = clamp(dot(d, uSunDir), 0.0, 1.0);

    // horizon band: cool marine haze away from the sun, warm scattering toward it
    vec3 horizonCol = mix(uHorizon, uHorizonWarm, sunSide * uHazeGlow);

    // three-stop vertical ramp: horizon -> humid cyan band -> saturated zenith
    float t = pow(clamp(h, 0.0, 1.0), 0.55);
    vec3 col = mix(horizonCol, uMidSky, smoothstep(0.0, 0.42, t));
    col = mix(col, uZenith, smoothstep(0.30, 0.98, t));

    // Mie forward scattering around the sun: wide bloom -> tight halo -> disc
    float halo = pow(sunDot, 4.0) * 0.085
               + pow(sunDot, 26.0) * 0.26
               + pow(sunDot, 220.0) * 0.80;
    col += uSunColor * halo * uSunHaloStrength;
    // broad warm wash hugging the sun's azimuth near sea level
    col += uSunColor * pow(sunDot, 2.0) * exp(-h * 4.5) * 0.20 * uHazeGlow;
    // the disc itself --HDR so the bloom pass catches it
    float disc = smoothstep(0.99990, 0.99996, sunDot);
    col += (uSunColor * 5.0 + vec3(1.0, 0.97, 0.92) * 7.0) * disc;
    return col;
  }
`;

export const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    // Local sphere == view ray: the dome is re-centred on the camera in the shader, so
    // the gradient never shifts with the player's position (the old dome did).
    vDir = normalize(position);
    vec4 world = vec4(position + cameraPosition, 1.0);
    gl_Position = projectionMatrix * viewMatrix * world;
    gl_Position.z = gl_Position.w; // park it on the far plane -> always behind the world
  }
`;

export const SKY_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vDir;

  uniform float uTime;
  uniform vec3 uCloudColor;
  uniform vec3 uCloudShadow;
  uniform float uCloudOpacity;
  uniform float uCloudCover;
  uniform float uCirrus;
  uniform vec3 uGround;

  ${SKY_GRADIENT_UNIFORMS}

  float hash21(vec2 p) {
    // Dave Hoskins hash: stable for the ~1e2..1e3 coordinate magnitudes the higher cloud
    // octaves reach (the old multiply-and-fract hash quantised up there, which is what
    // produced the rectangular stair-step blocks).
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  // ---- gradient noise -------------------------------------------------------
  // Value noise interpolates four *random values* per cell, which at the low octave counts
  // a cloud needs reads as big axis-aligned rectangular stair-steps. Gradient (Perlin)
  // noise is zero on the cell lattice and only ramps between corner gradients, so it is
  // smooth at every frequency. Octaves are rotated to kill the remaining grid alignment.
  vec2 gradDir(vec2 p) {
    float a = hash21(p);
    float b = hash21(p + vec2(19.19, 7.77));
    // evenly distributed angle: random magnitude would create dark/bright cell corners
    float ang = a * 6.2831853;
    return vec2(cos(ang), sin(ang)) * (0.55 + 0.45 * b);
  }
  float gnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    // quintic fade: C2 continuous -> no visible cell facets on a big low-contrast sky
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = dot(gradDir(i), f);
    float b = dot(gradDir(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
    float c = dot(gradDir(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
    float d = dot(gradDir(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float gfbm(vec2 p, float lod) {
    float v = 0.0;
    float a = 0.5;
    vec2 q = p;
    for (int i = 0; i < 5; i++) {
      // fade the higher octaves where the projected domain is compressed (toward the
      // horizon): this is the cheap stand-in for derivative-based texture filtering, and
      // it removes the shimmer/moire the compressed sky produces at grazing angles.
      float atten = 1.0;
      if (i == 2) atten = smoothstep(0.22, 0.52, lod);
      else if (i == 3) atten = smoothstep(0.40, 0.72, lod);
      else if (i == 4) atten = smoothstep(0.55, 0.92, lod);
      v += a * atten * gnoise(q);
      q = mat2(0.800, 0.600, -0.600, 0.800) * q * 2.07 + vec2(11.3, -7.1);
      a *= 0.52;
    }
    return v;
  }
  float fbm3(vec2 p) {
    return gfbm(p, 1.0);
  }
  float fbm4(vec2 p) {
    return gfbm(p, 1.0);
  }

  ${SKY_GRADIENT_GLSL}

  // ---------------------------------------------------------------- cloud density
  // Dome projection instead of a hard planar one: cloud cells keep a usable on-screen
  // size all the way down to the horizon (a planar projection compresses them ~200x).
  vec2 cloudDomain(vec3 d) {
    vec2 cp = d.xz / (max(d.y, 0.0) + 0.22) * 1.55;
    return clamp(cp, vec2(-26.0), vec2(26.0)) + vec2(uTime * 0.0042, uTime * -0.0021);
  }

  // lod in [0,1]: 1 near the zenith (full detail), ~0 at the compressed horizon.
  float cloudDensity(vec2 p, float lod) {
    #if SKY_DETAIL > 1
      // domain warp: breaks the round fbm silhouette into puffier cloud banks. Kept gentle
      // (a warp of a full noise cell smears the deck into streaky paint).
      vec2 w = vec2(gfbm(p * 0.62 + 4.7, lod * 0.7), gfbm(p * 0.62 - 2.3, lod * 0.7));
      return gfbm(p + w * 0.85, lod) + 0.5;
    #else
      return gfbm(p, lod) + 0.5;
    #endif
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = skyColor(d);

    #if SKY_DETAIL > 0
    // ------------------------------------------------------------------ cumulus deck
    if (h > 0.004 && uCloudOpacity > 0.002) {
      vec2 cp = cloudDomain(d);
      // Screen-space compression of the projected cloud domain: drives the octave fade so
      // the deck never aliases into stair-steps near the horizon.
      float lod = 1.0 - smoothstep(0.20, 1.05, length(fwidth(cp)));
      lod *= smoothstep(0.01, 0.16, h);
      float n = cloudDensity(cp, lod);
      // coverage: more uCloudCover -> lower threshold -> bigger banks
      float lo = mix(0.72, 0.34, clamp(uCloudCover, 0.0, 1.0));
      float width = 0.20;
      float dens = smoothstep(lo, lo + width, n);
      // thin the deck into the horizon haze instead of aliasing it
      dens *= smoothstep(0.015, 0.10, h);
      // keep the zenith from turning into a solid lid
      dens *= 1.0 - smoothstep(0.86, 1.0, h) * 0.45;

      if (dens > 0.002) {
        float sunDot = clamp(dot(d, uSunDir), 0.0, 1.0);
        // self-shadow: sample the field toward the sun; denser sun-ward = shaded side
        vec2 flatSun = normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1.0e-4));
        #if SKY_DETAIL > 1
          float nSun = cloudDensity(cp + flatSun * 0.20, lod);
          float shade = clamp((nSun - n) * 5.0 + 0.40, 0.0, 1.0);
        #else
          float shade = 1.0 - smoothstep(lo, lo + width, n) * 0.5;
        #endif
        // thickness (higher noise = taller cloud body) drives how much sun reaches it
        float body = smoothstep(lo, lo + 0.30, n);
        vec3 cloudCol = mix(uCloudShadow, uCloudColor, clamp((1.0 - shade) * (0.35 + 0.65 * body), 0.0, 1.0));
        // warm underside bounce + silver lining on the sun-facing edges
        cloudCol += uSunColor * pow(sunDot, 5.0) * 0.26 * (1.0 - shade);
        float rim = dens * (1.0 - dens) * 4.0;
        cloudCol += uSunColor * rim * pow(sunDot, 3.0) * 0.45;
        // forward scatter: clouds in front of the sun glow warm through
        cloudCol += uSunColor * dens * pow(sunDot, 24.0) * 0.40;
        col = mix(col, cloudCol, clamp(dens * uCloudOpacity, 0.0, 1.0));
      }

      // ------------------------------------------------------------ high cirrus
      #if SKY_DETAIL > 1
      if (uCirrus > 0.002) {
        vec2 sp = vec2(cp.x * 0.42, cp.y * 2.35) + vec2(uTime * 0.0026, 0.0);
        float c = gfbm(sp, lod * 0.8) + 0.5;
        // Fibrous break-up: a second field stretched 90 degrees to the streak axis tears the
        // smooth sheet into individual filaments, which is what stops the cirrus reading as
        // a painted brush stroke.
        float fibre = gfbm(sp * vec2(5.2, 0.55) + vec2(3.1, 7.7), lod * 0.55) + 0.5;
        float cir = smoothstep(0.56, 0.78, c);
        cir *= smoothstep(0.30, 0.60, fibre * 0.70 + c * 0.30);
        cir *= smoothstep(0.13, 0.34, h);
        cir *= uCirrus * uCloudOpacity * lod;
        if (cir > 0.002) {
          float sunDot = clamp(dot(d, uSunDir), 0.0, 1.0);
          vec3 cirCol = uCloudColor * 1.10 + uSunColor * pow(sunDot, 5.0) * 0.55;
          col = mix(col, cirCol, clamp(cir, 0.0, 0.55));
        }
      }
      #endif
    }
    #endif

    // ------------------------------------------------------------- below the horizon
    // Return exactly the colour the ocean shader dissolves its far plane into, then
    // sink to the authored "deep sea" colour for steep downward angles. Because the sea
    // haze and the sky share skyColor(), the water/sky seam is now invisible.
    if (h < 0.02) {
      vec3 seaHaze = skyColor(normalize(vec3(d.x, 0.012, d.z)));
      col = mix(col, seaHaze, smoothstep(0.02, -0.012, h));
      col = mix(col, uGround, smoothstep(-0.10, -0.42, h));
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Pre-refactor world.js defaults. Used verbatim when map data omits a field, so
// outpost-07 / test-range keep rendering exactly like the old code (their sky parts
// predate the directional-haze fields and inherit the desert look).
const DEFAULT_SKY = Object.freeze({
  sunDirection: [-0.893, 0.305, 0.333],
  zenith: [0.1, 0.235, 0.52],
  horizon: [1.34, 0.78, 0.36],
  horizonWarm: [1.34, 0.78, 0.36], // == horizon -> no directional split (old look)
  midSky: [0.72, 0.44, 0.26], // warm desert haze band
  dust: [0.52, 0.29, 0.14],
  sunColor: [2.6, 1.7, 0.9],
  sunHaloStrength: 1,
  hazeGlow: 1,
  cloudColor: [1.5, 1.16, 0.88],
  cloudShadow: [0.44, 0.31, 0.23],
  cloudOpacity: 1,
  cloudCover: 0.45,
  cirrus: 0.55,
  groundColor: [0.26, 0.17, 0.1],
  domeRadius: 340,
});

const DEFAULT_ENVIRONMENT_MAP = Object.freeze({
  intensity: 0.55,
  groundColor: [0.24, 0.16, 0.095],
  cardColor: [1.4, 0.9, 0.55],
  cardDistance: 55,
  groundRadius: 120,
  sphereRadius: 80,
  blur: 0.03,
});

const num = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const vec3 = (value, fallback) => (Array.isArray(value) && value.length >= 3 ? value : fallback);

/** Resolve `environment.sky` against the pre-refactor defaults. */
function skySettings(environment) {
  const s = environment?.sky ?? {};
  const zenith = vec3(s.zenith, DEFAULT_SKY.zenith);
  const horizon = vec3(s.horizon, DEFAULT_SKY.horizon);
  return {
    sunDirection: vec3(s.sunDirection, DEFAULT_SKY.sunDirection),
    zenith,
    horizon,
    // absent -> the horizon never warms directionally (identical to the old sky)
    horizonWarm: vec3(s.horizonWarm, DEFAULT_SKY.horizonWarm),
    midSky: vec3(s.midSky, DEFAULT_SKY.midSky),
    dust: vec3(s.dust, DEFAULT_SKY.dust),
    sunColor: vec3(s.sunColor, DEFAULT_SKY.sunColor),
    sunHaloStrength: num(s.sunHaloStrength, DEFAULT_SKY.sunHaloStrength),
    hazeGlow: num(s.hazeGlow, DEFAULT_SKY.hazeGlow),
    cloudColor: vec3(s.cloudColor, DEFAULT_SKY.cloudColor),
    cloudShadow: vec3(s.cloudShadow, DEFAULT_SKY.cloudShadow),
    cloudOpacity: num(s.cloudOpacity, DEFAULT_SKY.cloudOpacity),
    cloudCover: num(s.cloudCover, DEFAULT_SKY.cloudCover),
    cirrus: num(s.cirrus, DEFAULT_SKY.cirrus),
    groundColor: vec3(s.groundColor, DEFAULT_SKY.groundColor),
    domeRadius: num(s.domeRadius, DEFAULT_SKY.domeRadius),
  };
}

/** Resolve `environment.environmentMap` against the pre-refactor defaults. */
function environmentMapSettings(environment) {
  const e = environment?.environmentMap ?? {};
  return {
    intensity: num(e.intensity, DEFAULT_ENVIRONMENT_MAP.intensity),
    groundColor: vec3(e.groundColor, DEFAULT_ENVIRONMENT_MAP.groundColor),
    cardColor: vec3(e.cardColor, DEFAULT_ENVIRONMENT_MAP.cardColor),
    cardDistance: num(e.cardDistance, DEFAULT_ENVIRONMENT_MAP.cardDistance),
    groundRadius: num(e.groundRadius, DEFAULT_ENVIRONMENT_MAP.groundRadius),
    sphereRadius: num(e.sphereRadius, DEFAULT_ENVIRONMENT_MAP.sphereRadius),
    blur: num(e.blur, DEFAULT_ENVIRONMENT_MAP.blur),
  };
}

/** Normalized sun direction (old module const SUN_DIR). */
export function getSunDirection(environment) {
  const dir = skySettings(environment).sunDirection;
  return new THREE.Vector3(dir[0], dir[1], dir[2]).normalize();
}

/** Linear HDR colour payload for the sky/ocean shaders (keeps the readable numeric form). */
export function getSkyGradient(environment) {
  const sky = skySettings(environment);
  return {
    sunDir: getSunDirection(environment),
    zenith: sky.zenith,
    horizon: sky.horizon,
    horizonWarm: sky.horizonWarm,
    midSky: sky.midSky,
    sunColor: sky.sunColor,
    hazeGlow: sky.hazeGlow,
    sunHaloStrength: sky.sunHaloStrength,
    groundColor: sky.groundColor,
  };
}

/** Detail level from the quality tier: 2 = full clouds, 1 = cheap, 0 = gradient only. */
function skyDetail(quality) {
  if (quality === 'ultra' || quality === 'high' || quality === 'medium') return 2;
  if (quality === 'low') return 1;
  return 0;
}

/**
 * @param {object|null} environment map data environment part
 * @param {{ quality?: string, detail?: number }} [options]
 */
export function createSkyMaterial(environment = null, options = {}) {
  const sky = skySettings(environment);
  const gradient = getSkyGradient(environment);
  const detail = Number.isFinite(options.detail) ? options.detail : skyDetail(options.quality);
  return new THREE.ShaderMaterial({
    name: 'sky',
    defines: { SKY_DETAIL: detail },
    uniforms: {
      uSunDir: { value: gradient.sunDir },
      uTime: { value: 0 },
      uZenith: { value: new THREE.Color().setRGB(sky.zenith[0], sky.zenith[1], sky.zenith[2]) },
      uHorizon: { value: new THREE.Color().setRGB(sky.horizon[0], sky.horizon[1], sky.horizon[2]) },
      uHorizonWarm: { value: new THREE.Color().setRGB(sky.horizonWarm[0], sky.horizonWarm[1], sky.horizonWarm[2]) },
      uMidSky: { value: new THREE.Color().setRGB(sky.midSky[0], sky.midSky[1], sky.midSky[2]) },
      uDust: { value: new THREE.Color().setRGB(sky.dust[0], sky.dust[1], sky.dust[2]) },
      uSunColor: { value: new THREE.Color().setRGB(sky.sunColor[0], sky.sunColor[1], sky.sunColor[2]) },
      uSunHaloStrength: { value: sky.sunHaloStrength },
      uHazeGlow: { value: sky.hazeGlow },
      uCloudColor: { value: new THREE.Color().setRGB(sky.cloudColor[0], sky.cloudColor[1], sky.cloudColor[2]) },
      uCloudShadow: { value: new THREE.Color().setRGB(sky.cloudShadow[0], sky.cloudShadow[1], sky.cloudShadow[2]) },
      uCloudOpacity: { value: sky.cloudOpacity },
      uCloudCover: { value: sky.cloudCover },
      uCirrus: { value: sky.cirrus },
      uGround: { value: new THREE.Color().setRGB(sky.groundColor[0], sky.groundColor[1], sky.groundColor[2]) },
    },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    toneMapped: true,
    fog: false,
  });
}

export function buildSky(ctx) {
  const skyCfg = skySettings(ctx.data?.environment);
  const geo = new THREE.SphereGeometry(skyCfg.domeRadius, 48, 32);
  const mat = createSkyMaterial(ctx.data?.environment, { quality: ctx.quality });
  const sky = new THREE.Mesh(geo, mat);
  sky.name = 'sky-dome';
  sky.frustumCulled = false;
  sky.renderOrder = -100;
  sky.matrixAutoUpdate = false;
  sky.updateMatrix();
  ctx.scene.add(sky);
  ctx.sky = sky;
  ctx.skyMaterial = mat;
  ctx.disposables.push(geo, mat);
  return sky;
}

export function buildEnvironment(ctx) {
  const cfg = environmentMapSettings(ctx.data?.environment);
  const scene = new THREE.Scene();
  // The IBL bake runs once per world build, so it gets the cheap sky variant: what matters
  // is the average sky colour and the sun/horizon split, not the cloud detail.
  const mat = createSkyMaterial(ctx.data?.environment, { detail: 1 });
  mat.uniforms.uTime.value = 0;
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(cfg.sphereRadius, 32, 20), mat);
  scene.add(sphere);
  const groundMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(cfg.groundColor[0], cfg.groundColor[1], cfg.groundColor[2]),
  });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(cfg.groundRadius, 24), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.5;
  scene.add(ground);
  // warm bounce card for metal highlights
  const cardMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(cfg.cardColor[0], cfg.cardColor[1], cfg.cardColor[2]),
  });
  const card = new THREE.Mesh(new THREE.SphereGeometry(9, 12, 8), cardMat);
  card.position.copy(getSunDirection(ctx.data?.environment)).multiplyScalar(cfg.cardDistance);
  scene.add(card);

  const pmrem = new THREE.PMREMGenerator(ctx.renderer);
  pmrem.compileCubemapShader();
  const rt = pmrem.fromScene(scene, cfg.blur, 0.1, 200);
  ctx.pmremTarget = rt;
  ctx.scene.environment = rt.texture;
  ctx.scene.environmentIntensity = cfg.intensity;
  pmrem.dispose();
  for (const m of [groundMat, cardMat]) m.dispose();
  sphere.geometry.dispose();
  ground.geometry.dispose();
  card.geometry.dispose();
  mat.dispose();
  return rt;
}
