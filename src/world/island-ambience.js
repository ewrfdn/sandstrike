/**
 * SANDSTRIKE // tropical island ambience: humid haze, dawn light shafts, pollen, birds.
 *
 * ART PASS 3 (sky-forge) rework. The old version stacked five ~350 m wide horizontal
 * "mist" planes at 3-4 % opacity over the whole island. From any elevated camera the
 * view looked *down* through all of them, so each one added a near-white veil to every
 * pixel — a large part of the "island floating in milk" look, and it also desaturated
 * the beach under the player.
 *
 * The new ambience keeps the same cheap building blocks but uses them like air, not like
 * a screen filter:
 *
 *   1. LOW HAZE BANKS — fewer, smaller, cooler and much fainter slabs that sit over the
 *      lagoon and the two clearings. They carry a vertical gradient (dense at the water,
 *      gone above the tree line), a directional warm tint toward the sun and a soft rim,
 *      so they read as ground mist you look *through*, never as a flat veil.
 *   2. LIGHT SHAFTS — one draw call of additive billboard curtains placed along the sun's
 *      azimuth and anchored to the camera in the vertex shader. They are depth-tested, so
 *      the canopy and the ruins cut them into separate beams for free (the cheap version
 *      of the reference project's `W_RAYS`), and they cost 2 triangles per shaft.
 *   3. POLLEN / SPORES — warm-lit motes biased toward the sun side, slightly brighter and
 *      denser near the ground haze.
 *   4. SEABIRDS — unchanged flight model, warmed silhouette so it sits in the dawn light.
 *
 * Contract (ISLAND_MAP_SPEC.md §4.3):
 *   buildIslandAmbience(ctx) -> { update(time) }
 *
 * Draw calls: pollen (1) + haze banks (N) + shafts (1) + birds (1).
 */
import * as THREE from 'three';
import { makeRNG } from '../utils.js';
import { QUALITY_SETTINGS } from './quality.js';

const num = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

const HASH_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm2(vec2 p) {
    return vnoise(p) * 0.62 + vnoise(p * 2.17 + 5.1) * 0.38;
  }
  float fbm3m(vec2 p) {
    return vnoise(p) * 0.52 + vnoise(p * 2.11 + 4.7) * 0.30 + vnoise(p * 4.23 - 2.3) * 0.18;
  }
`;

/** Sunrise palette shared by the haze banks / shafts (matches environment.sky). */
function ambiencePalette(env) {
  const sky = env?.sky ?? {};
  const sunDir = new THREE.Vector3(
    Array.isArray(sky.sunDirection) ? sky.sunDirection[0] : 0.8,
    Array.isArray(sky.sunDirection) ? sky.sunDirection[1] : 0.26,
    Array.isArray(sky.sunDirection) ? sky.sunDirection[2] : 0.52,
  ).normalize();
  const sunColor = Array.isArray(sky.sunColor) ? sky.sunColor : [2.0, 1.35, 0.8];
  const horizon = Array.isArray(sky.horizon) ? sky.horizon : [0.2, 0.315, 0.4];
  const horizonWarm = Array.isArray(sky.horizonWarm) ? sky.horizonWarm : [0.62, 0.44, 0.26];
  return {
    sunDir,
    // horizontal unit vector toward the sun: the azimuth the shafts hang in
    sunAz: new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize(),
    sunColor: new THREE.Vector3(sunColor[0], sunColor[1], sunColor[2]),
    hazeCool: new THREE.Vector3(horizon[0] * 1.05, horizon[1] * 1.02, horizon[2] * 1.0),
    hazeWarm: new THREE.Vector3(horizonWarm[0], horizonWarm[1], horizonWarm[2]),
  };
}

// ---------------------------------------------------------------------------
// pollen / spores
// ---------------------------------------------------------------------------
function buildPollen(ctx, { count, spread, yBand, seed, palette }) {
  const rng = makeRNG(seed);
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    // bias the swarm toward the jungle interior, not the open sea
    const r = Math.sqrt(rng()) * spread * 0.78;
    const a = rng() * Math.PI * 2;
    positions[i * 3] = Math.sin(a) * r;
    positions[i * 3 + 1] = yBand[0] + rng() * (yBand[1] - yBand[0]);
    positions[i * 3 + 2] = Math.cos(a) * r;
    seeds[i] = rng();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunAz: { value: palette.sunAz },
      uSunColor: { value: palette.sunColor },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform vec3 uSunAz;
      varying float vAlpha;
      varying float vWarm;
      varying float vToward;
      void main() {
        vec3 p = position;
        float t = uTime * 0.045;
        // slow humid drift + a lazy updraft
        p.x += sin(t * 1.55 + aSeed * 23.0) * 1.9 + sin(t * 0.41 + aSeed * 7.0) * 2.6;
        p.z += cos(t * 1.21 + aSeed * 19.0) * 1.9 + cos(t * 0.33 + aSeed * 3.0) * 2.1;
        p.y += sin(t * 2.1 + aSeed * 11.0) * 0.5 + fract(uTime * 0.010 + aSeed) * 0.7;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float camDist = -mv.z;
        // additive motes must never be a screen-filling white blob: hard near cull and a
        // size/alpha ramp in the first couple of metres (an eye-height mote passing the
        // lens used to bloom into a glowing ball)
        if (camDist < 1.4) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          gl_PointSize = 0.0;
          vAlpha = 0.0;
          vWarm = 0.0;
          vToward = 0.0;
          return;
        }
        float nearFade = smoothstep(1.4, 5.0, camDist);
        gl_PointSize = clamp((0.9 + aSeed * 1.5) * (13.0 / max(2.0, camDist)), 1.0, 5.0);
        gl_Position = projectionMatrix * mv;
        // motes fade in the far field so they never twinkle like stars over the water
        vAlpha = (0.07 + 0.22 * aSeed) * nearFade * (1.0 - smoothstep(30.0, 70.0, camDist));
        vWarm = 0.5 + 0.5 * sin(aSeed * 31.0 + uTime * 0.05);
        vec3 flatPos = normalize(vec3(p.x, 0.0001, p.z));
        vToward = clamp(dot(flatPos, uSunAz) * 0.5 + 0.5, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying float vAlpha;
      varying float vWarm;
      varying float vToward;
      uniform vec3 uSunColor;
      void main() {
        // round soft mote, brightest in the middle so additive buildup stays soft
        vec2 uv = gl_PointCoord * 2.0 - 1.0;
        float d = dot(uv, uv);
        if (d > 1.0) discard;
        float core = (1.0 - d);
        float a = core * core * core * vAlpha;
        // humid green-white spores, warm-lit on the sun side
        vec3 cool = vec3(0.82, 1.0, 0.80);
        vec3 warm = uSunColor * 0.55 + vec3(0.25, 0.20, 0.10);
        gl_FragColor = vec4(mix(cool, warm, vToward * 0.65) * (0.85 + 0.3 * vWarm), a);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'island-pollen';
  points.frustumCulled = false;
  points.renderOrder = 5;
  ctx.scene.add(points);
  ctx.objects.push(points);
  ctx.disposables.push(geo, mat);
  return points;
}

// ---------------------------------------------------------------------------
// low haze banks (ground mist you look through, not a screen veil)
// ---------------------------------------------------------------------------
const HAZE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const HAZE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying vec3 vWorld;
  uniform float uTime;
  uniform float uSeed;
  uniform float uOpacity;
  uniform vec2 uDrift;
  uniform float uTopFade;
  uniform vec3 uSunAz;
  uniform vec3 uHazeCool;
  uniform vec3 uHazeWarm;
  uniform vec3 uSunColor;
  ${HASH_GLSL}
  void main() {
    vec3 toCam = cameraPosition - vWorld;
    float camDist = length(toCam);
    // A haze bank is *far-field* air, never a foreground veil. Below 40 m the quad would
    // sit between the player and the near scenery; at that range a semi-transparent slab
    // reads as a black sheet (or a white blotch when backlit) with straight quad edges.
    if (camDist < 40.0) discard;
    vec3 viewDir = toCam / max(camDist, 0.0001);

    // two octaves of drifting noise + a slow breathing scale
    vec2 p = vUv * vec2(3.1, 2.2) + vec2(uSeed * 3.7, uSeed * 1.9);
    p += vec2(uTime * uDrift.x, uTime * uDrift.y);
    float n = fbm3m(p) * 0.66 + fbm2(p * 2.7 + 3.7) * 0.34;

    // soft slab: fade the plane borders so the mesh is never visible, and fade the
    // footprint nearest the camera (a real camera standing inside the bank reads as
    // "fog everywhere", which is exactly the wash we are trying to avoid)
    vec2 edge = smoothstep(0.0, 0.30, vUv) * smoothstep(1.0, 0.70, vUv);
    float edgeFade = edge.x * edge.y;
    float nearFade = smoothstep(uTopFade, uTopFade + 0.55, n);

    // the bank is a *volume*: thin where the camera is close, denser in the mid field
    float midField = smoothstep(45.0, 95.0, camDist) * (1.0 - smoothstep(220.0, 420.0, camDist));
    float alpha = nearFade * edgeFade * midField * uOpacity;
    if (alpha < 0.0025) discard;

    // warm toward the sun's azimuth, cool away from it; glow when backlit
    vec3 flatView = normalize(vec3(-viewDir.x, 0.0001, -viewDir.z));
    float toward = clamp(dot(flatView, uSunAz), 0.0, 1.0);
    float backlit = clamp(dot(flatView, uSunAz), 0.0, 1.0);
    vec3 col = mix(uHazeCool, uHazeWarm, pow(toward, 1.6) * 0.85);
    col += uSunColor * pow(backlit, 6.0) * 0.22;
    gl_FragColor = vec4(col, alpha);
  }
`;

function buildHazeBank(ctx, cfg, palette) {
  const geo = new THREE.PlaneGeometry(cfg.width, cfg.depth, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSeed: { value: cfg.seed },
      uOpacity: { value: cfg.opacity },
      uDrift: { value: new THREE.Vector2(cfg.driftX, cfg.driftZ) },
      uTopFade: { value: cfg.topFade ?? 0.34 },
      uSunAz: { value: palette.sunAz },
      uHazeCool: { value: palette.hazeCool },
      uHazeWarm: { value: palette.hazeWarm },
      uSunColor: { value: palette.sunColor },
    },
    vertexShader: HAZE_VERT,
    fragmentShader: HAZE_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(cfg.x, cfg.y, cfg.z);
  mesh.name = 'island-haze-bank';
  mesh.renderOrder = 4;
  mesh.frustumCulled = true;
  ctx.scene.add(mesh);
  ctx.objects.push(mesh);
  ctx.disposables.push(geo, mat);
  return mesh;
}

// ---------------------------------------------------------------------------
// dawn light shafts — additive billboard curtains hanging in the sun's azimuth.
// One draw call; the vertex shader anchors them to the camera, so no per-frame CPU work.
// ---------------------------------------------------------------------------
function buildLightShafts(ctx, { count, palette, seed }) {
  const rng = makeRNG(seed);
  const shafts = [];
  for (let i = 0; i < count; i++) {
    shafts.push({
      // keep the curtains low and close: they must read as light falling *through the
      // canopy into the near haze*, never as cards across the open sky
      dist: 26 + rng() * 52, // metres along the sun azimuth from the camera
      offset: (rng() - 0.5) * 62, // sideways offset, perpendicular to the azimuth
      lift: -3 + rng() * 12, // centre height above the ground
      width: 7 + rng() * 15,
      height: 26 + rng() * 34,
      roll: (rng() - 0.5) * 0.42, // slight tilt of the curtain
      seed: rng(),
      slant: 0.62 + rng() * 0.45,
    });
  }
  // Geometry: two triangles per shaft in a unit quad; the vertex shader builds the world
  // space curtain from these attributes (all shafts in one mesh / draw call).
  const quad = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1];
  const positions = [];
  const corners = [];
  const params = [];
  for (const s of shafts) {
    for (let v = 0; v < 6; v++) {
      positions.push(0, 0, 0);
      corners.push(quad[v * 2], quad[v * 2 + 1]);
      params.push(s.dist, s.offset, s.lift, s.width, s.height, s.roll, s.seed, s.slant);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aCorner', new THREE.Float32BufferAttribute(corners, 2));
  const stride = 8;
  geo.setAttribute('aP0', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 0), 1));
  geo.setAttribute('aP1', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 1), 1));
  geo.setAttribute('aP2', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 2), 1));
  geo.setAttribute('aP3', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 3), 1));
  geo.setAttribute('aP4', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 4), 1));
  geo.setAttribute('aP5', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 5), 1));
  geo.setAttribute('aP6', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 6), 1));
  geo.setAttribute('aP7', new THREE.Float32BufferAttribute(params.filter((_, i) => i % stride === 7), 1));

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: palette.sunDir },
      uSunAz: { value: palette.sunAz },
      uSunColor: { value: palette.sunColor },
      uHazeWarm: { value: palette.hazeWarm },
      uIntensity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aCorner;
      attribute float aP0; // distance along the sun azimuth
      attribute float aP1; // sideways offset
      attribute float aP2; // centre lift
      attribute float aP3; // width
      attribute float aP4; // height
      attribute float aP5; // roll
      attribute float aP6; // seed
      attribute float aP7; // slant
      uniform float uTime;
      uniform vec3 uSunAz;
      uniform vec3 uSunDir;

      varying vec2 vQuad;
      varying float vFade;
      varying float vSeed;

      void main() {
        vec3 az = normalize(vec3(uSunAz.x, 0.0, uSunAz.z));
        vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), az)); // horizontal, ⟂ to the sun
        vec3 up = vec3(0.0, 1.0, 0.0);

        // anchor: a point between the camera and the sun; slow lateral drift
        float drift = sin(uTime * 0.021 + aP6 * 6.28) * 6.0 + sin(uTime * 0.053 + aP6 * 2.1) * 2.2;
        vec3 centre = cameraPosition + az * aP0 + side * (aP1 + drift);
        // hang the curtain above the *camera*, not at a fixed world height, so a low beach
        // camera always has its beams overhead instead of behind the dune
        centre.y = cameraPosition.y + 3.0 + aP2 * 0.7;

        // the curtain contains the sun direction, tilted by roll, sheared by slant
        vec3 along = normalize(up * 1.0 + az * aP7);
        vec3 sideAxis = normalize(cross(along, az));
        vec3 axisA = normalize(sideAxis * cos(aP5) + up * sin(aP5));
        vec3 axisB = along;

        vec3 world = centre
          + axisA * ((aCorner.x - 0.5) * aP3)
          + axisB * ((aCorner.y - 0.5) * aP4);

        vec4 mv = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mv;

        // fade by view alignment: shafts only exist in the sun's azimuth
        vec3 toFrag = normalize(world - cameraPosition);
        float facing = clamp(dot(normalize(vec3(toFrag.x, 0.0, toFrag.z)), az), 0.0, 1.0);
        // and only in the near field: far shafts would read as flat cards on the sky
        float nearFade = 1.0 - smoothstep(60.0, 130.0, length(world - cameraPosition));
        vFade = smoothstep(0.35, 0.95, facing) * nearFade;
        vQuad = aCorner;
        vSeed = aP6;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      varying vec2 vQuad;
      varying float vFade;
      varying float vSeed;
      uniform float uTime;
      uniform vec3 uSunColor;
      uniform vec3 uHazeWarm;
      uniform float uIntensity;
      ${HASH_GLSL}
      void main() {
        // soft vertical streaks: stretched noise so the column reads as a shaft, not a card
        vec2 p = vec2(vQuad.x * 3.2 + vSeed * 9.0, vQuad.y * 1.2 - uTime * 0.012);
        float n = fbm2(p * vec2(1.6, 0.55) + vSeed * 4.1);
        float streak = smoothstep(0.28, 0.78, n);

        // horizontal profile: soft edges (never a hard card border)
        float across = 1.0 - abs(vQuad.x * 2.0 - 1.0);
        across = across * across * (3.0 - 2.0 * across);
        // vertical: bright through the middle of the shaft, gone at both ends
        float along = sin(clamp(vQuad.y, 0.0, 1.0) * 3.14159);
        along *= along;

        float alpha = across * along * streak * vFade * uIntensity * 0.145;
        if (alpha < 0.0015) discard;
        vec3 col = mix(uHazeWarm * 1.2, uSunColor, 0.5) * (0.85 + 0.35 * n);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'island-light-shafts';
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  ctx.scene.add(mesh);
  ctx.objects.push(mesh);
  ctx.disposables.push(geo, mat);
  return mesh;
}

// ---------------------------------------------------------------------------
// seabirds (one draw call for the whole flock, wings flap in the vertex shader)
// ---------------------------------------------------------------------------
function buildBirds(ctx, count, palette) {
  const rng = makeRNG(5521);
  const birds = [];
  for (let i = 0; i < count; i++) {
    birds.push({
      radius: 40 + rng() * 46,
      height: 15 + rng() * 13,
      speed: 0.045 + rng() * 0.045,
      phase: rng() * Math.PI * 2,
      scale: 0.75 + rng() * 0.6,
      flap: 4.2 + rng() * 2.2,
    });
  }

  // Per bird: two swept wing triangles. Attributes drive the vertex animation.
  const positions = [];
  const birdIdx = [];
  const sideAttr = [];
  const tipAttr = [];
  const shape = [
    // [x, z, tip]
    [0.0, 0.30, 0],
    [-1.05, -0.16, 1],
    [-0.26, -0.34, 0.45],
    [0.0, 0.30, 0],
    [0.26, -0.34, 0.45],
    [1.05, -0.16, 1],
  ];
  for (let b = 0; b < birds.length; b++) {
    for (const [x, z, tip] of shape) {
      positions.push(x, 0, z);
      birdIdx.push(b);
      sideAttr.push(Math.sign(x));
      tipAttr.push(tip);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('aBird', new THREE.Float32BufferAttribute(birdIdx, 1));
  geo.setAttribute('aSide', new THREE.Float32BufferAttribute(sideAttr, 1));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(tipAttr, 1));

  const uBirds = birds.map((b) => new THREE.Vector4(b.radius, b.height, b.speed, b.phase));
  const uScale = birds.map((b) => b.scale);
  const uFlap = birds.map((b) => b.flap);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBirds: { value: uBirds },
      uScale: { value: uScale },
      uFlap: { value: uFlap },
      uSunAz: { value: palette.sunAz },
      // backlit silhouettes: nearly black against the sky, warmed on the sun side
      uColor: { value: new THREE.Vector3(0.05, 0.055, 0.06) },
      uRimColor: { value: palette.sunColor.clone().multiplyScalar(0.35) },
    },
    vertexShader: /* glsl */ `
      attribute float aBird;
      attribute float aSide;
      attribute float aTip;
      uniform float uTime;
      uniform vec4 uBirds[${birds.length}];
      uniform float uScale[${birds.length}];
      uniform float uFlap[${birds.length}];
      uniform vec3 uSunAz;
      varying float vShade;
      varying float vToward;
      void main() {
        int i = int(aBird + 0.5);
        vec4 cfg = uBirds[i];
        float radius = cfg.x;
        float height = cfg.y;
        float speed = cfg.z;
        float phase = cfg.w;

        float ang = uTime * speed + phase;
        float bob = sin(uTime * 0.55 + phase * 3.1) * 1.1;
        vec3 center = vec3(sin(ang) * radius, height + bob, cos(ang) * radius);

        // flight frame: forward = orbit tangent, right = outward radial
        vec3 forward = normalize(vec3(cos(ang), 0.0, -sin(ang)));
        vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));

        // wing flap + a lazy banking roll
        float flap = sin(uTime * uFlap[i] + phase * 5.7);
        float roll = sin(uTime * 0.45 + phase * 2.3) * 0.35;
        vec3 p = position;
        p.y += aTip * flap * 0.85;
        // roll the body around the flight axis
        float cr = cos(roll);
        float sr = sin(roll);
        float x1 = p.x * cr - p.y * sr;
        float y1 = p.x * sr + p.y * cr;
        p.x = x1;
        p.y = y1;
        p *= uScale[i];
        // keep the flock in a tight line-of-sight sweep across the dawn sky
        vec3 world = center + right * p.x + vec3(0.0, 1.0, 0.0) * p.y + forward * p.z;
        vec4 mv = viewMatrix * vec4(world, 1.0);
        vShade = 0.55 + 0.45 * aTip;
        vToward = clamp(dot(normalize(vec3(world.x, 0.001, world.z)), uSunAz), 0.0, 1.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform vec3 uColor;
      uniform vec3 uRimColor;
      varying float vShade;
      varying float vToward;
      void main() {
        // thin wings catch a little forward-scattered dawn light
        vec3 col = uColor * (0.65 + vShade * 0.5) + uRimColor * vToward * vShade * 0.20;
        gl_FragColor = vec4(col, 0.88);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'island-birds';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  ctx.scene.add(mesh);
  ctx.objects.push(mesh);
  ctx.disposables.push(geo, mat);

  return {
    mesh,
    update(time) {
      mat.uniforms.uTime.value = time;
    },
  };
}

/**
 * Build the island atmosphere.
 * @param {object} ctx world context
 * @returns {{ update: (time:number)=>void }}
 */
export function buildIslandAmbience(ctx) {
  const q = QUALITY_SETTINGS[ctx.quality] ?? QUALITY_SETTINGS.high;
  const env = ctx.data?.environment ?? {};
  const ambience = env.ambience ?? {};
  const palette = ambiencePalette(env);
  const pollenCount = Math.max(0, Math.round(num(ambience.pollen, q.dust)));
  // HAZE BANKS DISABLED (Lead call, art pass 3): the four big `island-haze-bank` quads drew
  // as black sheets / white blotches when the camera got near them, and their value is
  // covered by the sky-dome horizon haze + atmosphere-fx material fog. The count now
  // defaults to 0 and island-01 sets `ambience.mist: 0`; re-enabling needs fresh evidence
  // from 06-vine-drape / 02-jungle-canopy-15m / shore-line that nothing bright or black
  // appears. The builder is intentionally left in place (cheap, 1 quad/bank) for that test.
  const hazeBanks = Math.max(0, Math.round(num(ambience.mist, 0)));
  if (hazeBanks === 0 && typeof console !== 'undefined' && console.info) {
    // one line so a reviewer can see the banks are off, not broken
    console.info('[ambience] haze banks disabled (ambience.mist = 0)');
  }
  const birds = Math.max(0, Math.round(num(ambience.birds, 4)));
  const shaftCount = Math.max(0, Math.round(num(ambience.shafts, ctx.quality === 'lowest' ? 0 : 3)));
  const wind = num(ambience.wind, 0.5);

  const updaters = [];

  if (pollenCount > 0) {
    const pollen = buildPollen(ctx, { count: pollenCount, spread: 54, yBand: [0.35, 8.5], seed: 4409, palette });
    updaters.push((time) => { pollen.material.uniforms.uTime.value = time; });
  }

  // Ground haze: far-field sea mist ONLY. Every bank stays outside the 140x140 m island
  // (radius >= 110 m from the centre), sits at y <= 4 and the fragment shader discards
  // anything closer than 40 m to the camera, so a bank can never be a slab between the
  // player and the first tree (that was the black / white-blotch / banding bug).
  const rng = makeRNG(8123);
  const hazeLayout = [
    // low mist wall on the sun side, far out over the open sea
    { x: 40, y: 3.6, z: 185, width: 460, depth: 190, opacity: 0.036, driftX: 0.0016, driftZ: 0.0010, topFade: 0.34 },
    // west horizon band
    { x: -195, y: 3.4, z: 30, width: 250, depth: 360, opacity: 0.030, driftX: 0.0012, driftZ: 0.0016, topFade: 0.32 },
    // north-east band beyond the reef
    { x: 120, y: 3.2, z: -160, width: 300, depth: 220, opacity: 0.028, driftX: -0.0010, driftZ: 0.0014, topFade: 0.30 },
    // low ground mist over the far end of the lagoon, well behind the jetty
    { x: -130, y: 2.8, z: 150, width: 260, depth: 200, opacity: 0.026, driftX: 0.0014, driftZ: -0.0010, topFade: 0.30 },
  ];
  for (let i = 0; i < Math.min(hazeBanks, hazeLayout.length); i++) {
    const cfg = hazeLayout[i];
    const mesh = buildHazeBank(
      ctx,
      {
        ...cfg,
        seed: rng() * 9.0,
        driftX: cfg.driftX * (0.6 + wind),
        driftZ: cfg.driftZ * (0.6 + wind),
      },
      palette,
    );
    updaters.push((time) => { mesh.material.uniforms.uTime.value = time; });
  }

  if (shaftCount > 0) {
    const shafts = buildLightShafts(ctx, { count: Math.min(5, shaftCount), palette, seed: 991 });
    updaters.push((time) => { shafts.material.uniforms.uTime.value = time; });
  }

  if (birds > 0) {
    const flock = buildBirds(ctx, Math.min(6, birds), palette);
    updaters.push((time) => flock.update(time));
  }

  const ambienceSystem = {
    update(time) {
      for (const fn of updaters) fn(time);
    },
  };
  ctx.islandAmbience = ambienceSystem;
  return ambienceSystem;
}

export default buildIslandAmbience;
