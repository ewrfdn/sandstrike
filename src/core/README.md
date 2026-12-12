# `src/core` — engine layer

Renderer-level capabilities that a scene, a model or a gameplay system should
never have to know about. The game imports from here; the modules here import
three and each other, and nothing from `src/world`, `src/ui` or gameplay code.

```
src/core/
  index.js                 public surface of the engine layer
  frame-limiter.js         display-clock pacing and supported frame rate limits
  render/
    frame-state.js         prev camera matrices, jitter, camera-cut detection
    transform-history.js   per-object previous world matrix + "did it move"
    velocity-material.js   material contract + velocity variant builder
    velocity-pass.js       motion-vector render pass (RGBA16F)
    taa-resolve.js         temporal resolve + history copy
    temporal-aa.js         TAA capability (owns the passes above)
    ao.js                  SSAO + composite + `AmbientOcclusion` facade
    sky.js                 sky dome shader, sun direction, PMREM environment
    lighting.js            light rig + `ShadowSystem` (map, bias, depth twins)
    ssr.js                 screen-space reflections
    ssgi.js                one-bounce screen-space GI
    csm.js                 cascaded shadow maps (opt-in)
```

## Capabilities

### Frame rate limit (`frame-limiter.js`)

`FrameLimiter.shouldRun(timestamp)` selects display ticks for the game loop.
Pass the `requestAnimationFrame` timestamp in milliseconds. Use actual elapsed
time between accepted ticks for simulation. Input and UI can poll independently.
`setLimit(fps)` restarts pacing when the saved limit changes, and `0` allows
every display tick.

### Temporal AA (`temporal-aa.js`)

```js
const taa = new TemporalAA({ renderer, scene, camera });
taa.setEnabled(true);
taa.setSize(bufferWidth, bufferHeight);
taa.passes.forEach((pass) => composer.addPass(pass));

taa.beginFrame(time, dt, sceneDepthTexture);   // applies the jitter
composer.render(dt);
taa.endFrame();                                // restores the camera, snapshots transforms
```

| module | responsibility |
|---|---|
| `frame-state` | previous jittered view-projection, previous pose, jitter pattern, cut/reset detection. Applies the jitter and restores it, so gameplay math never sees it. |
| `transform-history` | `matrixWorld` snapshot committed after the frame; `hasMoved()` is what makes the velocity pass automatic for rigid movers. |
| `velocity-material` | the shader contract: uniforms + two varyings injected into participating shaders; world position from `SD_WORLD_POS_CURR()` / `SD_WORLD_POS_PREV()`. |
| `velocity-pass` | renders visible movers into a full-resolution RGBA16F target with their previous UV offset and log eye depth. The resolve reprojects static geometry from scene depth. |
| `taa-resolve` | per-pixel reprojection, previous-depth rejection, Catmull–Rom history sampling, YCoCg neighbourhood clipping, and motion-adaptive blending. |

The resolve compares the predicted previous eye depth of the surface with the
nearest stored depth at its reprojected position. A mismatch drops the history
for that pixel. When neighbouring history samples straddle a depth edge, the
colour comes from the validated texel alone. The current-frame weight increases
with camera and object motion after subtracting the projection jitter.
The history stores the temporal result before the depth-aware sharpening pass.

Vertex-deformed (wind) families opt in with two macros and a marker — that is
`src/world/maps/island/grass/grass-material.js` and `src/world/maps/island/foliage-fx.js`:

```glsl
#define SD_WORLD_POS_CURR() myWind(anchor, uSdTime)
#define SD_WORLD_POS_PREV() myWind(anchor, uSdPrevTime)
//<sd-velocity>
```

```js
material.userData.sdVelocity = true;
```

### Ambient occlusion (`ao.js`)

Depth-driven SSAO pair. No per-material work: it only needs the resolved scene
depth, so batched architecture, instanced foliage and custom ShaderMaterials all
get contact darkening for free.

```js
const ao = new AmbientOcclusion({ budget: preset.ao, enabled: true });
ao.passes.forEach((pass) => composer.addPass(pass));   // SSAO → composite
ao.prepare({ projection: camera.projectionMatrix, projectionInverse: camera.projectionMatrixInverse });
ao.setSize(w, h);
```

`AmbientOcclusion.active` is false when the tier has no AO budget or the player
turns it off, and the whole pair is skipped — the "off" path costs nothing.

### Sky (`sky.js`)

`buildSky(ctx)` adds the camera-locked dome (drawn at the far plane), and
`buildEnvironment(ctx)` bakes the IBL environment with `PMREMGenerator` and
assigns `scene.environment`. `getSunDirection(environment)` is the single source
of truth for the sun azimuth, shared with the lighting rig and the ocean shader
(`SKY_GRADIENT_GLSL` is imported by `src/world/ocean/glsl.js`).

The two builders still take the world build context; the next cleanup is to make
them take explicit arguments like the rest of this folder.

### Lighting and shadows (`lighting.js`)

```js
const rig = createLighting({ scene, environment, shadowMap: 4096 });
rig.sun, rig.hemi, rig.ambient, rig.bounce;   // lights + scene.fog/background
rig.shadow.setMapSize(2048);                  // quality tier change
rig.shadow.registerDepthProvider((m) => m.userData.foliageFx ? depthTwin(m) : null);
rig.shadow.applyDepthTwins(scene);            // fills mesh.customDepthMaterial
```

`ShadowSystem` owns the sun's ortho bounds, near/far, bias, normal bias, radius
and map resolution, so a quality switch is one call instead of reaching into
`light.shadow` internals. The depth-twin registry is what keeps alpha-tested,
wind-animated foliage shadows in sync: the world registers one provider, the
engine assigns `customDepthMaterial` for every mesh that needs it.

### Screen-space reflections (`ssr.js`)

```js
const ssr = new SSRPass({ strength: 0.55, maxDistance: 28, thickness: 1.0, steps: 28 });
composer.addPass(ssr);                      // after AO, before the temporal resolve
ssr.prepare({ projection, invProjection, viewMatrix, near, far });
```

No G-buffer: view-space position comes from `uInvProjection`, the normal from
the position derivatives, and the reflection ray is marched in view space and
projected per step. A hit is the first step whose scene depth is in front of the
ray and within `thickness`. The result is mixed in by a `fresnel^4` weight, so
rough surfaces only pick up a grazing sheen. Running before the resolve is what
makes it usable: TAA averages the march noise instead of letting it crawl.

### Screen-space GI (`ssgi.js`)

```js
const ssgi = new SSGIPass({ intensity: 0.55, radius: 7.5, steps: 8, rays: 4 });
```

Same reconstruction; a few cosine-weighted rays per pixel march the depth
buffer and collect the colour of the first visible surface, added as one bounce
of diffuse indirect light. The pattern is per-pixel rotated and deliberately
noisy — the temporal resolve is the denoiser. Do not blur it in place.

Both passes are gated by the quality tier (`ssr` / `ssgi` budgets in
`QUALITY_PRESETS`): high and ultra only, and only on devices whose MSAA depth
can be sampled (same guard as AO).

### Cascaded shadows (`csm.js`) — opt-in

```js
const csm = world.enableCascades(camera, { cascades: 3, maxFar: 96 });
// or directly:
const cascades = new CascadedShadows({ scene, camera, sun, lightDirection, cascades: 3 });
cascades.registerScene(scene);
```

Wraps three's `CSM` helper. Three details matter:

1. `CSM.setupMaterial()` **overwrites** `onBeforeCompile`, so `registerMaterial`
   chains it in front of the existing hook — otherwise it would silently kill
   the foliage wind and the TAA velocity injection.
2. The plain sun light has to leave the scene: CSM brings one directional light
   per cascade and its shader applies exactly the matching one per fragment.
   Keeping both double-lights the scene and indexes the cascade uniform array
   out of range.
3. Custom ShaderMaterials that do their own lighting are not patched. They read
   `directionalLights[0]` (cascade 0), so they keep the sun colour, but the
   grass family still fetches `ctx.sun.shadow` — a single map — for its manual
   PCF. **That is why CSM is opt-in: enabling it today brightens shadowed
   grass.** The remaining work is to point the grass shadow uniforms at the
   cascade the blade belongs to (or sample the cascade atlas directly).

## Adding another capability

Add a sibling under `render/`, export it from `index.js`, and keep the rule: it
reads frame state and explicit arguments, never asks the scene for configuration.

Natural next steps: TAAU / dynamic resolution (jitter and history already expect
a changing size), screen-space GI (reuse the AO depth + TAA history as a
denoiser), motion blur (the velocity target is already there).
