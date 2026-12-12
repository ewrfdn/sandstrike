import * as THREE from 'three';
import {
  boltGeo,
  cylGeo,
  latheGeo,
  plateGeo,
  put,
  rodGeo,
  sphereGeo,
  torusGeo,
  tubeGeo,
} from './detail.js';

export const meta = { id: 'well', kind: 'world', group: 'hero', label: '水井 · WELL' };

const SHAFT_APERTURE_Y = 0.065;
const SHAFT_RADIUS = 1.744;

function buildShaftDepth(ctx, x, z, segments) {
  // The aperture stands just above the paving. Project the lining down through it
  // so the shaft can also be placed over the editor's terrain and preview platform.
  const geometry = new THREE.CircleGeometry(SHAFT_RADIUS + 0.018, segments);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    name: 'well-shaft-depth',
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      stoneMap: { value: ctx.materials.stone.map },
      shaftRadius: { value: SHAFT_RADIUS },
      apertureY: { value: SHAFT_APERTURE_Y },
    },
    vertexShader: /* glsl */ `
      varying vec2 vOpening;
      varying vec3 vLocalEye;
      #include <fog_pars_vertex>
      void main() {
        vec3 eyeOffset = cameraPosition - modelMatrix[3].xyz;
        vec3 localX = modelMatrix[0].xyz;
        vec3 localY = modelMatrix[1].xyz;
        vec3 localZ = modelMatrix[2].xyz;
        vLocalEye = vec3(dot(eyeOffset, localX) / dot(localX, localX),
                         dot(eyeOffset, localY) / dot(localY, localY),
                         dot(eyeOffset, localZ) / dot(localZ, localZ));
        vOpening = position.xz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D stoneMap;
      uniform float shaftRadius;
      uniform float apertureY;
      varying vec2 vOpening;
      varying vec3 vLocalEye;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        vec3 ray = normalize(vec3(vOpening.x, 0.0, vOpening.y) - vLocalEye);
        vec3 shadow = vec3(0.0012, 0.0014, 0.0015);
        vec3 color = shadow;
        float horizontal = dot(ray.xz, ray.xz);
        if (horizontal > 0.00001 && ray.y < 0.0) {
          float along = dot(vOpening, ray.xz);
          float radiusDelta = min(0.0, dot(vOpening, vOpening) - shaftRadius * shaftRadius);
          float distanceToWall = (-along + sqrt(along * along - horizontal * radiusDelta)) / horizontal;
          vec2 wall = vOpening + ray.xz * distanceToWall;
          float depth = -ray.y * distanceToWall;
          vec2 stoneUV = vec2(atan(wall.x, wall.y) * shaftRadius, apertureY - depth) / 0.9;
          float light = 1.0 - smoothstep(0.0, 3.2, depth);
          vec3 stone = texture2D(stoneMap, stoneUV).rgb * vec3(0.058, 0.066, 0.058);
          color = mix(shadow, stone, light * light);
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  const opening = new THREE.Mesh(geometry, material);
  opening.position.set(x, SHAFT_APERTURE_Y, z);
  opening.name = 'well-shaft-depth';
  ctx.scene.add(opening);
  ctx.objects.push(opening);
  ctx.disposables.push(geometry);
  ctx.materialsCustom.push(material);
}

function buildShaft(ctx, x, z, detailed) {
  const segments = detailed ? 60 : 36;
  const foundation = latheGeo([
    [1.82, 0], [2.42, 0], [2.28, 0.22], [1.82, 0.22], [1.82, 0],
  ], { segments, tile: 1.9 });
  put(ctx, 'dark', foundation, x, 0, z);

  // Descending profile faces into the well. Stepped radii leave recessed mortar joints.
  const shaft = latheGeo([
    [1.90, 1.095], [1.84, 1.05], [1.80, 0.97], [1.80, 0.81],
    [1.83, 0.793], [1.83, 0.774], [1.79, 0.752], [1.78, 0.57],
    [1.81, 0.551], [1.81, 0.532], [1.77, 0.509], [1.76, 0.32],
    [1.79, 0.301], [1.79, 0.283], [1.75, 0.26], [SHAFT_RADIUS, 0.04],
  ], { segments, tile: 0.9 });
  const { position, uv } = shaft.attributes;
  const colors = new Float32Array(position.count * 3);
  const damp = new THREE.Color(0x58675a);
  const dry = new THREE.Color(0xcbbca7);
  const tint = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    const light = THREE.MathUtils.smoothstep(y, SHAFT_APERTURE_Y, 1.09);
    const angle = Math.atan2(position.getX(i), position.getZ(i));
    const variation = 0.95 + 0.05 * Math.cos(angle * 7 + y * 4);
    tint.copy(damp).lerp(dry, light).multiplyScalar((0.24 + light * 0.75) * variation);
    tint.toArray(colors, i * 3);
    uv.setY(i, y / 0.9);
  }
  shaft.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  put(ctx, 'wellShaft', shaft, x, 0, z, 0, 0, 0, { material: ctx.materials.stone, surface: 'stone' });

  buildShaftDepth(ctx, x, z, segments);
}

/** Preview builder (stage/WebUI): applies the stage layout, then builds the model. */
export function build(ctx) {
  buildWorld(ctx);
}

/** Map assembly builder: builds every instance from ctx.data.layout. */
export function buildWorld(ctx) {
  const w = ctx.data.layout.hero.well;
  const cx = w.x;
  const cz = w.z;
  // The isolated model stage builds the showcase version; the in-game map keeps a
  // cheap studio-thumbnail level of detail on the same silhouette.
  const hi = ctx.stage === true;

  /** Ring of individual beveled stone blocks at radius `R`. */
  const stoneCourse = (y, R, h, d, n, phase, key = 'stone', jitterSeed = 1) => {
    const blockW = (Math.PI * 2 * R) / n - 0.014;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + phase;
      const k = hi ? 0.94 + ((i * 37 + jitterSeed * 13) % 11) * 0.011 : 1;
      const geo = plateGeo(blockW, h * k, d, { bevel: hi ? 0.016 : 0.01, tile: 1.9 });
      put(ctx, key, geo, cx + Math.sin(a) * R, y, cz + Math.cos(a) * R, 0, a, 0);
    }
  };

  /** Thin mortar joint between blocks of a course. */
  const mortarJoints = (y, R, h, d, n, phase) => {
    if (!hi) return;
    const jointW = (Math.PI * 2 * R) / n * 0.06;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + phase + Math.PI / n;
      const geo = plateGeo(jointW, h * 0.96, d * 0.9, { bevel: 0.004, tile: 1.6 });
      put(ctx, 'stoneDark', geo, cx + Math.sin(a) * R, y, cz + Math.cos(a) * R, 0, a, 0);
    }
  };

  // ------------------------------------------------------------------ plinth
  buildShaft(ctx, cx, cz, hi);
  stoneCourse(0.14, 2.36, 0.2, 0.34, hi ? 34 : 18, 0.0, 'stone', 2);

  if (hi) {
    // three ashlar courses + cap course, each block individually beveled
    stoneCourse(0.38, 2.06, 0.32, 0.22, 30, 0.0, 'stone', 3);
    stoneCourse(0.71, 2.06, 0.32, 0.22, 30, Math.PI / 30, 'stone', 5);
    mortarJoints(0.54, 2.07, 0.66, 0.21, 30, 0.0);
    stoneCourse(1.02, 2.03, 0.13, 0.38, 30, Math.PI / 30, 'stone', 7);
    // iron rim hoop + clamps
    put(ctx, 'metalDark', torusGeo(2.08, 0.036, { radialSeg: 8, tubularSeg: 40, tile: 0.8 }), cx, 1.12, cz, Math.PI / 2, 0, 0);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + 0.15;
      put(ctx, 'metalDark', plateGeo(0.09, 0.16, 0.035, { bevel: 0.006, tile: 0.8 }),
        cx + Math.sin(a) * 2.09, 1.06, cz + Math.cos(a) * 2.09, 0, a, 0);
    }
    // iron straps + moss/grime wedges on the stonework
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2 + 0.3;
      const pts = [];
      for (let k = 0; k <= 8; k++) {
        const a = a0 + (k / 8) * (Math.PI / 5);
        pts.push(new THREE.Vector3(cx + Math.sin(a) * 2.13, 0.46 + (k % 2) * 0.02, cz + Math.cos(a) * 2.13));
      }
      put(ctx, 'metalDark', tubeGeo(pts, 0.022, { tubularSeg: 24, radialSeg: 5, tile: 0.9 }));
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + 0.11;
      put(ctx, 'stoneDark', plateGeo(0.2, 0.1, 0.02, { bevel: 0.004, tile: 1.2 }),
        cx + Math.sin(a) * 2.19, 0.3 + ((i * 5) % 4) * 0.21, cz + Math.cos(a) * 2.19, 0, a, 0.1);
    }
  } else {
    // map LOD: the same silhouette with far fewer blocks
    stoneCourse(0.42, 2.07, 0.36, 0.24, 18, 0, 'stone', 3);
    stoneCourse(0.78, 2.07, 0.32, 0.24, 18, Math.PI / 18, 'stone', 5);
    stoneCourse(1.02, 2.04, 0.12, 0.36, 18, 0, 'stone', 7);
    put(ctx, 'metalDark', torusGeo(2.08, 0.04, { radialSeg: 6, tubularSeg: 18, tile: 0.8 }), cx, 1.12, cz, Math.PI / 2, 0, 0);
  }

  // ------------------------------------------------------------- winch frame
  const postSpots = [[-1.7, -1.7], [1.7, -1.7], [-1.7, 1.7], [1.7, 1.7]];
  for (const [ox, oz] of postSpots) {
    const px = cx + ox;
    const pz = cz + oz;
    put(ctx, 'wood', plateGeo(0.17, 3.3, 0.17, { bevel: 0.02, tile: 1.3 }), px, 1.671, pz);
    if (hi) {
      // iron collars + bolt heads on the outer faces
      for (const cy of [0.52, 1.9, 2.72]) {
        put(ctx, 'metalDark', plateGeo(0.2, 0.05, 0.2, { bevel: 0.006, tile: 0.8 }), px, cy, pz);
      }
      for (const s of [-1, 1]) {
        for (const cy of [0.2, 0.86, 2.4, 3.08]) {
          put(ctx, 'metal', boltGeo(0.016, 0.012),
            px + s * 0.086, cy, pz + s * 0.02, 0, 0, s * Math.PI / 2);
        }
      }
      // knee braces from each post up to the two head beams it carries
      const inX = ox > 0 ? -1 : 1;
      const inZ = oz > 0 ? -1 : 1;
      put(ctx, 'woodDark', rodGeo(px, 2.4, pz, px + inX * 0.52, 3.14, pz, 0.05, { radial: 6, tile: 1.2 }));
      put(ctx, 'woodDark', rodGeo(px, 2.4, pz, px, 3.14, pz + inZ * 0.52, 0.05, { radial: 6, tile: 1.2 }));
    }
  }

  // top beams (unchanged positions), doubled planks + iron straps when detailed
  for (const [ox, oz, along] of [[0, -1.7, 'x'], [0, 1.7, 'x'], [-1.7, 0, 'z'], [1.7, 0, 'z']]) {
    const bx = cx + ox;
    const bz = cz + oz;
    const bw = along === 'x' ? 3.7 : 0.18;
    const bd = along === 'x' ? 0.18 : 3.7;
    put(ctx, 'wood', plateGeo(bw, 0.18, bd, { bevel: 0.02, tile: 1.3 }), bx, 3.2, bz);
    if (hi) {
      put(ctx, 'woodDark', plateGeo(bw * 0.99, 0.05, bd * 1.24, { bevel: 0.012, tile: 1.2 }), bx, 3.09, bz);
      for (let i = 0; i < 6; i++) {
        const t = -0.42 + (i / 5) * 0.84;
        const bx2 = along === 'x' ? cx + t * 1.7 : bx;
        const bz2 = along === 'z' ? cz + t * 1.7 : bz;
        put(ctx, 'metal', boltGeo(0.018, 0.014), bx2, 3.2, bz2, along === 'x' ? Math.PI / 2 : 0, 0, along === 'x' ? 0 : Math.PI / 2);
      }
    }
  }
  put(ctx, 'wood', plateGeo(3.56, 0.13, 0.15, { bevel: 0.013, tile: 1.3 }), cx, 3.22, cz - 0.46);

  // ------------------------------------------------------- winch, rope, bucket
  const drumX = cx;
  const drumY = 2.55;
  const drumZ = cz - 1.2;
  if (hi) {
    // turned drum with staves and iron hoops
    put(ctx, 'wood', latheGeo([[0.02, -1.2], [0.17, -1.2], [0.19, -1.06], [0.19, 1.06], [0.17, 1.2], [0.02, 1.2]], { segments: 24, tile: 1.2 }),
      drumX, drumY, drumZ, 0, 0, Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      put(ctx, 'woodDark', plateGeo(2.3, 0.05, 0.028, { bevel: 0.008, tile: 1.1 }),
        drumX, drumY + Math.sin(a) * 0.195, drumZ + Math.cos(a) * 0.195, a, 0, 0);
    }
    for (const ox of [-0.92, 0, 0.92]) {
      put(ctx, 'metalDark', torusGeo(0.2, 0.022, { radialSeg: 8, tubularSeg: 20, tile: 0.8 }), drumX + ox, drumY, drumZ, 0, Math.PI / 2, 0);
    }
    // axle through both posts, end caps
    put(ctx, 'metal', rodGeo(cx - 1.78, drumY, drumZ, cx + 1.78, drumY, drumZ, 0.048, { radial: 8, tile: 1.0 }));
    for (const s of [-1, 1]) {
      put(ctx, 'metalDark', cylGeo(0.055, 0.055, 0.06, { radial: 16, tile: 0.7 }), cx + s * 1.78, drumY, drumZ, 0, 0, Math.PI / 2);
    }
    // crank handle on the +X side
    put(ctx, 'metal', rodGeo(cx + 1.78, drumY, drumZ, cx + 1.88, drumY - 0.42, drumZ, 0.03, { radial: 8, tile: 1.0 }));
    put(ctx, 'metal', rodGeo(cx + 1.88, drumY - 0.42, drumZ, cx + 1.88, drumY - 0.42, drumZ + 0.34, 0.028, { radial: 8, tile: 1.0 }));
    put(ctx, 'woodDark', latheGeo([[0.012, 0], [0.042, 0.02], [0.045, 0.1], [0.04, 0.18], [0.015, 0.2]], { segments: 16, tile: 0.9 }),
      cx + 1.88, drumY - 0.42, drumZ + 0.28, Math.PI / 2, 0, 0);
  } else {
    put(ctx, 'wood', cylGeo(0.18, 0.18, 2.4, { radial: 12, tile: 1.2 }), drumX, drumY, drumZ, 0, 0, Math.PI / 2);
    for (const ox of [-0.9, 0.9]) {
      put(ctx, 'metalDark', torusGeo(0.19, 0.03, { radialSeg: 6, tubularSeg: 12, tile: 0.8 }), drumX + ox, drumY, drumZ, 0, Math.PI / 2, 0);
    }
    put(ctx, 'metal', rodGeo(cx - 1.78, drumY, drumZ, cx + 1.78, drumY, drumZ, 0.045, { radial: 6, tile: 1.0 }));
  }

  const bkX = drumX + 0.22;
  const bkY = 0.35;
  const bkZ = drumZ;
  const bailTop = bkY + 0.29;

  // The bearing blocks carry the axle from the rear posts to the drum.
  for (const side of [-1, 1]) {
    put(ctx, 'woodDark', plateGeo(0.14, 0.15, 0.64, { bevel: 0.01, tile: 1.2 }),
      cx + side * 1.7, drumY - 0.04, cz - 1.44);
  }
  put(ctx, 'rope', rodGeo(drumX + 0.22, drumY - 0.12, drumZ, bkX, bailTop, bkZ, 0.022, { radial: 6, tile: 0.8 }));

  // Rope coiled on the drum and resting on the rim.
  if (hi) {
    for (let i = 0; i < 5; i++) {
      put(ctx, 'rope', torusGeo(0.205, 0.022, { radialSeg: 6, tubularSeg: 18, tile: 0.7 }), drumX - 0.7 + i * 0.34, drumY, drumZ, 0, Math.PI / 2, 0);
    }
    // coil of spare rope resting on the rim
    for (let i = 0; i < 3; i++) {
      put(ctx, 'rope', torusGeo(0.16 - i * 0.012, 0.022, { radialSeg: 6, tubularSeg: 16, tile: 0.7 }),
        cx + 1.9, 1.126 + i * 0.032, cz + 0.52, Math.PI / 2, 0, 0);
    }
  }

  // Hollow bucket with the handle meeting the hanging rope.
  put(ctx, 'rust', latheGeo([
    [0, -0.17], [0.17, -0.17], [0.195, -0.10], [0.22, 0.17],
    [0.202, 0.17], [0.173, -0.113], [0.155, -0.14], [0, -0.14],
  ], { segments: hi ? 24 : 12, tile: 1.0 }), bkX, bkY, bkZ);
  const bail = [];
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * (i / 10);
    bail.push(new THREE.Vector3(bkX + Math.cos(a) * 0.21, bkY + 0.12 + Math.sin(a) * 0.17, bkZ));
  }
  put(ctx, 'metalDark', tubeGeo(bail, 0.012, { tubularSeg: hi ? 16 : 8, radialSeg: 5, tile: 0.6 }));
  if (hi) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      put(ctx, 'woodDark', plateGeo(0.045, 0.3, 0.02, { bevel: 0.006, tile: 0.9 }),
        bkX + Math.sin(a) * 0.21, bkY + 0.01, bkZ + Math.cos(a) * 0.21, 0, a, 0);
    }
    for (const oy of [-0.12, 0.1]) {
      put(ctx, 'metalDark', torusGeo(oy < 0 ? 0.196 : 0.216, 0.014, { radialSeg: 6, tubularSeg: 20, tile: 0.6 }), bkX, bkY + oy, bkZ, Math.PI / 2, 0, 0);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      put(ctx, 'metal', boltGeo(0.012, 0.008), bkX + Math.sin(a) * 0.215, bkY - 0.06, bkZ + Math.cos(a) * 0.215, 0, a, 0);
    }
  }

  // --------------------------------------------------- extra yard greebles
  if (hi) {
    // pulley block hanging from the -Z head beam, above the drum
    put(ctx, 'woodDark', plateGeo(0.3, 0.12, 0.14, { bevel: 0.012, tile: 1.2 }), drumX, 3.02, drumZ + 0.24);
    put(ctx, 'metalDark', latheGeo(
      [[0.03, -0.03], [0.1, -0.03], [0.115, 0], [0.1, 0.03], [0.03, 0.03]],
      { segments: 20, tile: 0.7 }
    ), drumX, 2.92, drumZ + 0.24, 0, 0, Math.PI / 2);
    put(ctx, 'metal', rodGeo(drumX, 2.98, drumZ + 0.24, drumX, 3.2, drumZ + 0.24, 0.018, { radial: 6, tile: 0.8 }));
    for (const s of [-1, 1]) {
      put(ctx, 'metal', boltGeo(0.016, 0.012), drumX + s * 0.11, 3.02, drumZ + 0.3, Math.PI / 2, 0, 0);
    }
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.4;
      put(ctx, 'stoneDark', plateGeo(0.09, 0.03, 0.05, { bevel: 0.004, tile: 1.2 }),
        cx + Math.sin(a) * (2.4 + (i % 3) * 0.12), 0.02, cz + Math.cos(a) * (2.4 + (i % 3) * 0.12), 0, a, 0.1);
    }
    // low timber stool for the water jars
    const stoolX = cx + 2.75;
    const stoolZ = cz + 1.55;
    put(ctx, 'wood', plateGeo(0.7, 0.07, 0.42, { bevel: 0.012, tile: 1.2 }), stoolX, 0.4, stoolZ);
    put(ctx, 'woodDark', plateGeo(0.66, 0.05, 0.38, { bevel: 0.01, tile: 1.1 }), stoolX, 0.34, stoolZ);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      put(ctx, 'woodDark', rodGeo(stoolX + sx * 0.28, 0, stoolZ + sz * 0.16, stoolX + sx * 0.26, 0.36, stoolZ + sz * 0.15, 0.03, { radial: 6, tile: 1.0 }));
    }
  }

  // ------------------------------------------------------------- water jars
  const jars = [[2.6, 1.2], [2.9, 0.2]];  jars.forEach(([ox, oz], idx) => {
    const jx = cx + ox;
    const jz = cz + oz;
    const scale = idx === 0 ? 1 : 0.86;
    const hh = 0.55 * scale;
    put(ctx, 'rust', latheGeo(
      [[0.02, 0], [0.16 * scale, 0], [0.24 * scale, hh * 0.33], [0.2 * scale, hh * 0.72], [0.155 * scale, hh * 0.92], [0.185 * scale, hh], [0.02, hh]],
      { segments: hi ? 28 : 12, tile: 0.9 }
    ), jx, 0.02, jz);
    if (hi) {
      put(ctx, 'rust', torusGeo(0.17 * scale, 0.014 * scale, { radialSeg: 6, tubularSeg: 18, tile: 0.6 }), jx, 0.02 + hh * 0.94, jz, Math.PI / 2, 0, 0);
      put(ctx, 'rust', plateGeo(0.19 * scale, 0.02, 0.19 * scale, { bevel: 0.006, tile: 0.7 }), jx, 0.02 + hh + 0.012, jz);
      put(ctx, 'rust', sphereGeo(0.03 * scale, { segW: 10, segH: 8, tile: 0.4 }), jx, 0.02 + hh + 0.04, jz);
    }
  });

  // A rear awning shades the winch and leaves the shaft visible from above.
  ctx.req.awnings.push({ type: 'canopy', x: cx, y: 3.32, z: cz - 1.24, w: 4.0, d: 1.56, key: 'awning', pitch: 0.06, ry: 0, postH: 3.3, posts: [] });
  ctx.req.lanterns.push({ x: cx + 1.2, y: 2.86, z: cz + 1.7, kind: 'warm', size: 0.3, hang: 3.3 });
  ctx.req.lights.push({ x: cx, y: 2.9, z: cz, color: 0xffa050, intensity: 7, distance: 8, kind: 'flicker' });
  ctx.req.decals.push({ x: cx + 2.9, y: 0.03, z: cz + 1.0, rx: -Math.PI / 2, ry: 0, cell: 'grime', w: 2.6, h: 2.6, opacity: 0.5 });
}
