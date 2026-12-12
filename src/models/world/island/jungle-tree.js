/**
 * JUNGLE TREE — F1 (see ISLAND_ASSETS.md §2.1).
 *
 * Wide-crowned island tree with low forks, ascending leaders and leaf sprays
 * attached to the outer branches. Four seeds vary the proportions and branch layout.
 *
 * RUNTIME CONTRACT (P2 LOD, see ./tree/tree-lod.js):
 *   L0 <28 m    wood + full-density cards (2 draws/variant)
 *   L1 28-60 m  wood + reduced-density cards (2 draws/variant)
 *   L2 60-150 m baked impostor billboard   (1 draw/variant, 2 tris/tree)
 * The three layers are instanced on the same 63 tree instances and re-bucketed every
 * frame from the camera; no geometry is rebuilt at runtime.
 *
 * The tree uses `M.jungleBark` for gray bark and `M.vegLeafCanopy` for matte leaves.
 * Backlighting reads the canopy thickness attribute, and the shadow material
 * shares the leaf cutouts and wind displacement.
 *
 * Quality tiers (map build): ultra/high = 4 variants, medium = 3, low = 2, lowest = 1.
 * Card density scales per tier. Stage build: one hero instance, full density.
 *
 * Geometry uses metres, +Y up and a base on y=0. Surface roots taper away from
 * the bole, which fits the authored collision footprint.
 */
import { makeInstanced } from '../../core.js';
import { clamp } from '../../../utils.js';
import { isPreview } from '../detail.js';
import { TREE_VARIANTS } from './tree/variants.js';
import { buildTreeVariant } from './tree/build-variant.js';
import { bakeImpostorAtlases, JungleTreeLod } from './tree/tree-lod.js';

export const meta = { id: 'jungle-tree', kind: 'world', group: 'flora', label: '雨林巨树 · JUNGLE TREE' };

/** Variants built per quality tier (draw calls scale with the P2 LOD layers). */
const VARIANT_COUNT = { ultra: 4, high: 4, medium: 3, low: 2, lowest: 1 };

const CARD_SCALE = { ultra: 0.63, high: 0.63, medium: 0.42, low: 0.28, lowest: 0.19 };

/** Mid-distance trees preserve the same branch layout with fewer leaf sprays. */
const MID_CARD_SCALE = 0.48;

/** Preview builder (stage/WebUI): one hero instance, full density, variant 0 only. */
export function build(ctx) {
  // ry 0 on purpose: the stage reports the axis-aligned extent of the instance, and a
  // rotated tree would report a crown ~30% wider than it actually is.
  island(ctx).jungleTrees = [{ x: 0, z: 0, ry: 0, s: 1 }];
  buildJungleTrees(ctx, true);
}

/** Map assembly builder: instances every tree from ctx.data.layout. */
export function buildWorld(ctx) {
  buildJungleTrees(ctx, false);
}

function island(ctx) {
  const L = ctx.data.layout;
  L.island = L.island || {};
  return L.island;
}

function buildJungleTrees(ctx, preview) {
  const items = (island(ctx).jungleTrees || []).map((t) => ({
    x: t.x,
    z: t.z,
    y: t.y ?? 0,
    // the collision footprint is authored around 0.85-1.15 scale; never exceed it
    ry: t.ry ?? 0,
    s: clamp(t.s ?? 1, 0.85, 1.15),
  }));
  if (!items.length) return;

  const M = ctx.materials;
  const quality = ctx.quality || 'high';
  const count = Math.max(1, Math.min(VARIANT_COUNT[quality] ?? 4, TREE_VARIANTS.length));
  const density = CARD_SCALE[quality] ?? CARD_SCALE.high;

  if (preview || isPreview(ctx)) {
    // stage hero: one variant, full density, two buckets
    const { wood, leaves } = buildTreeVariant(TREE_VARIANTS[0], { lod: 'stage', density: 1 });
    const barkMat = M.jungleBark ?? M.barkTropLight ?? M.barkTrop;
    makeInstanced(ctx, wood, barkMat, items, 'jungle-tree-bark', 'wood', { seed: 73, castShadow: true });
    makeInstanced(
      ctx,
      leaves,
      M.vegLeafCanopy || M.vegLeaf,
      items,
      'jungle-tree-leaves',
      'fabric',
      { seed: 71, castShadow: true }
    );
    return;
  }

  // ISOLATED single-instance build (dev-tools map editor "original map objects" layer).
  // The editor rebuilds ONE original tree as its own THREE.Group outside the world update
  // loop, so the per-frame JungleTreeLod below would never be updated: every layer would
  // stay at `count 0 / visible false`, the group's Box3 would be empty and the tree would
  // be invisible AND unpickable (the v2.1 editor contract needs a real bounding volume per
  // authored object). Build one static map-LOD variant instead — same geometry recipe the
  // pre-P2 map path used. The variant is the pristine `isolatedIndex % count` bucket, which
  // approximates (does not exactly match) the runtime split: the game buckets the EDITED
  // layout, where removed entries shift the index — cosmetic only, picking is unaffected.
  if (ctx.isolated === true) {
    const index = Math.abs(Math.trunc(Number(ctx.isolatedIndex) || 0));
    const spec = TREE_VARIANTS[index % count] ?? TREE_VARIANTS[0];
    const { wood, leaves } = buildTreeVariant(spec, { lod: 'map', density });
    const barkMat = M.jungleBark ?? M.barkTropLight ?? M.barkTrop;
    makeInstanced(ctx, wood, barkMat, items, 'jungle-tree-bark', 'wood', { seed: 73, castShadow: true });
    makeInstanced(
      ctx,
      leaves,
      M.vegLeafCanopy || M.vegLeaf,
      items,
      'jungle-tree-leaves',
      'fabric',
      { seed: 71, castShadow: true }
    );
    return;
  }

  const entries = [];
  for (let v = 0; v < count; v++) {
    const spec = TREE_VARIANTS[v];
    // stable index%variant split: neighbouring trees in the layout always differ
    const bucket = [];
    for (let i = v; i < items.length; i += count) bucket.push(items[i]);
    if (!bucket.length) continue;

    // L1 has fewer, slightly larger sprays. Both distances share the same wood mesh.
    const near = buildTreeVariant(spec, { lod: 'map', density });
    const mid = buildTreeVariant(spec, {
      lod: 'map',
      density: density * MID_CARD_SCALE,
      cardScale: 1.3,
    });
    mid.wood.dispose();

    entries.push({
      name: `jungle-tree-${v}`,
      items: bucket,
      wood: near.wood,
      leaves: near.leaves,
      leavesMid: mid.leaves,
      stats: near.stats,
      atlas: null,
    });
  }

  // Load-time GPU bake of the impostor atlases (no external assets; deterministic).
  const atlases = bakeImpostorAtlases(ctx, entries);
  for (let i = 0; i < entries.length; i++) entries[i].atlas = atlases[i];

  ctx.islandTrees = new JungleTreeLod(ctx, entries);
}
