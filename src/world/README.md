# `src/world` — world building

The renderer-level capabilities (sky, lighting, shadows, TAA, AO, SSR, SSGI) live
in `src/core`. This folder is the *content* layer: it turns map data into meshes.
It is split by ownership so a map change never touches another map.

```
src/world/
  index.js              facade: createWorld(scene, renderer, { quality, mapId })
                        owns the shared pipeline (textures, materials, sky,
                        lights, batching, placements, lifts, colliders, update)
  data/                 map data: loader, schema, formats v1/v2, collision, edits
  shared/               logic every map uses
    materials.js        the shared material library
    lights.js           adapter: map environment + quality tier -> core lighting
    quality.js          per-tier budgets (shadow map, dust, anisotropy, lights)
    batcher.js          static geometry merge / vertex-AO bake
    batches.js          batch key table (ensureBatches)
    dressing.js         cloth, banners, decals, lanterns, practical lights
    ambience.js         dust motes, smoke columns
    placements.js       editor-placed props (one group per entry)
    lifted.js           authored-object visual lifts
    atmosphere-fx.js    shared atmospheric cards
    update.js           per-frame animated world state + disposal
    viewmodel-env.js    held-weapon environment reflection
  maps/
    island/
      index.js          buildIslandMap(ctx, { report, nextFrame })
      island-shape.js   coastline / island mask
      island-terrain.js terrain, cliffs, foliage plates
      island-shore.js   shore profile + wading guard
      island-water.js   lagoon surface
      island-scatter.js vegetation scatter (grass, palms, rocks)
      island-props.js   village props
      island-ambience.js haze banks, birds, shafts
      foliage-fx.js     canopy wind material family (also feeds TAA velocity)
      grass/            grass field + material (wind, manual PCF shadow)
      ocean/            water shader, seabed capture, ocean quality tiers
    outpost/
      index.js          buildOutpostMap(ctx, { report, nextFrame })
      terrain.js        dunes, paving, mesas, skyline
      architecture.js   walls, gates, tunnel, bazaar rows
      props.js          crates, barrels, site props
```

## Adding a map

1. Add `data/<map>.json` (see `data/schema.js`) and register it in `data/index.js`.
2. If it uses an existing style (`island` / `outpost`), nothing else is needed:
   `index.js` picks the module from `data.style`.
3. If it needs its own logic, add `maps/<name>/index.js` exporting
   `build<Name>Map(ctx, { report, nextFrame })` and select it in
   `src/world/index.js`. Reuse `shared/` rather than copying steps.

## The boundary

- `shared/` is worldbuilding content: materials, dressing, batches. Not engine.
- `core/` is renderer capability: sky *shader*, lights *rig*, shadows, post FX.
  `shared/lights.js` is already only an adapter around `core/render/lighting.js`
  (18 lines); `sky` and `lights` are both called from the facade.
- A module belongs in `core/` only if it has no map data and no content tables.
  `batcher.js` looks engine-ish but bakes vertex AO from material flags, so it
  stays here.
