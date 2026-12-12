/**
 * Batch key table shared by every map builder.
 *
 * `StaticBatcher.ensure(key, ...)` has to be declared before any map module
 * starts pushing geometry, and the island and outpost maps use different
 * subsets (foliage keys only exist for island-style maps). Keeping the table
 * here means a map module states what it needs instead of one builder owning
 * the keys of the other.
 */
function ensureBatches(ctx) {
  const M = ctx.materials;
  const B = ctx.batcher;
  const def = (key, material, surface, opts = {}) =>
    B.ensure(key, {
      material,
      surface,
      bakeAO: opts.bakeAO ?? false,
      castShadow: opts.castShadow ?? true,
      receiveShadow: opts.receiveShadow ?? true,
      collide: opts.collide ?? true,
    });
  def('adobe', M.adobe, 'stone', { bakeAO: true });
  def('adobeLight', M.adobeLight, 'stone', { bakeAO: true });
  def('stone', M.stone, 'stone', { bakeAO: true });
  def('stoneDark', M.stoneDark, 'stone', { bakeAO: true });
  def('monumentStone', M.monumentStone, 'stone', { bakeAO: true });
  def('wood', M.wood, 'wood', { bakeAO: true });
  def('woodDark', M.woodDark, 'wood', { bakeAO: true });
  def('metal', M.metal, 'metal');
  def('metalDark', M.metalDark, 'metal');
  def('rust', M.rust, 'metal');
  def('sheet', M.sheet, 'metal');
  def('rubber', M.rubber, 'metal');
  def('dark', M.dark, 'stone', { castShadow: false, collide: false });
  def('glass', M.glass, 'stone', { castShadow: false, collide: false });
  def('crate', M.crate, 'wood');
  def('glowWarm', M.glowWarm, 'metal', { castShadow: false, collide: false });
  def('glowCyan', M.glowCyan, 'metal', { castShadow: false, collide: false });
  def('coals', M.coals, 'stone', { castShadow: false, collide: false });
  def('fireStone', M.rubbleStone, 'stone');
  def('fireCoal', M.fireCoal, 'stone', { castShadow: false, collide: false });
  def('fireIron', M.fireIron, 'metal');
  def('fireBark', M.fireBark, 'wood');
  def('fireEndgrain', M.fallenEndgrain, 'wood');
  def('fireRope', M.rope, 'fabric');
  def('tarp', M.tarp, 'fabric', { bakeAO: false });
  def('awning', M.awning, 'fabric', {});

  // --------------------------------------------------------------- island map
  // Tropical island keys (see ISLAND_ASSETS.md §5). Foliage cards are alpha-tested,
  // so they cast cut-out shadows but never collect bullet decals (`collide:false`
  // only drops them from the raycast surface list — real collision is map data).
  // Only registered for island-style maps: defining empty batches for outpost-07 used
  // to leave 40+ unused meshes/objects in its scene (world-verify stats regression).
  if (ctx.data?.style === 'island') {
    def('jungleGrass', M.jungleGrass, 'sand', { bakeAO: true });
    def('leafLitter', M.leafLitter, 'sand', { bakeAO: true });
    def('broadleaf', M.broadleaf, 'fabric', { bakeAO: false, collide: false });
    def('broadleafDark', M.broadleafDark, 'fabric', { bakeAO: false, collide: false });
    def('frondLush', M.frondLush, 'fabric', { bakeAO: false, collide: false });
    def('canopy', M.canopy, 'fabric', { bakeAO: false, collide: false });
    def('canopyDark', M.canopyDark, 'fabric', { bakeAO: false, collide: false });
    def('canopyPale', M.canopyPale, 'fabric', { bakeAO: false, collide: false });
    def('grassBlade', M.grassBlade, 'fabric', { bakeAO: false, collide: false });
    def('grassBladeDry', M.grassBladeDry, 'fabric', { bakeAO: false, collide: false });
    def('thatch', M.thatch, 'fabric', { bakeAO: false });
    def('thatchDark', M.thatchDark, 'fabric', { bakeAO: false });
    def('barkTrop', M.barkTrop, 'wood', { bakeAO: true });
    def('barkMoss', M.barkMoss, 'wood', { bakeAO: true });
    def('bamboo', M.bamboo, 'wood', { bakeAO: true });
    def('mossStone', M.mossStone, 'stone', { bakeAO: true });
    def('ruinStone', M.ruinStone, 'stone', { bakeAO: true });
    def('ruinStoneDark', M.ruinStoneDark, 'stone', { bakeAO: true });
    def('shoreRock', M.shoreRock, 'stone', { bakeAO: true });
    def('beachSand', M.beachSand, 'sand', { bakeAO: true });
    def('woven', M.woven, 'fabric', { bakeAO: false });
    def('rope', M.rope, 'fabric', { bakeAO: false, castShadow: false });
    def('driftWood', M.driftWood, 'wood', { bakeAO: true });
    def('mud', M.mud, 'sand', { bakeAO: true });
  }
}

export { ensureBatches };
