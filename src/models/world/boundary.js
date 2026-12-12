/**
 * Map boundary assembly: composes the modular outer perimeter wall bays (`perimeter-wall.js`),
 * fortified corner bastions (`corner-tower.js`), wooden-top watchtower (`watchtower.js`),
 * and staging signage.
 *
 * All wall geometry is now derived dynamically from `ctx.data.layout.boundary`, so both
 * `outpost-07` and `test-range` receive seamless, grounded, modular fortress walls.
 */
import { makeSign } from '../core.js';
import { buildWallRun } from './perimeter-wall.js';
import { buildCornerTower } from './corner-tower.js';
import { buildWatchtower } from './watchtower.js';

export function buildBoundary(ctx) {
  const L = ctx.data.layout;
  const dressingBanners = ctx.data?.dressing?.banners ?? [];

  // Identify wall-mounted staging signs + north-wall site banners so perimeter bays omit
  // arrow slits right behind a sign or banner (prevents the old OUTPOST 07 sign collision).
  const southWall = (L.boundary ?? []).find((b) => b.w > b.d && b.z > 0);
  const stagingSigns = [];
  if (southWall && southWall.z > 28) {
    const signZ = southWall.z - southWall.d / 2 - 0.06;
    stagingSigns.push(
      { text: 'OUTPOST 07', sub: '前 哨 基 地', x: 0, y: 4.9, z: signZ, ry: Math.PI, w: 3.4, h: 1.5, seed: 71 },
      { text: 'STAGING', sub: '集 结 区', x: -9.6, y: 3.0, z: signZ - 0.01, ry: Math.PI, w: 2.4, h: 1.1, seed: 72 },
      { text: 'SECTOR 7', sub: '第 七 区', x: 9.6, y: 3.0, z: signZ - 0.01, ry: Math.PI, w: 2.4, h: 1.1, seed: 73 },
    );
  }

  const clearSignPositions = [
    ...stagingSigns.map((s) => ({ x: s.x, z: s.z, radius: 2.8 })),
    ...dressingBanners.map((b) => ({ x: b.x, z: b.z, radius: 2.6 })),
  ];

  // 1. Modular perimeter curtain walls (derived dynamically from layout.boundary)
  for (const b of L.boundary ?? []) {
    buildWallRun(ctx, b, { clearSignPositions });
  }

  // 2. Modular corner bastion towers
  for (const t of L.towers ?? []) {
    if (t.kind !== 'corner') continue;
    buildCornerTower(ctx, t, { withBanner: true, withLantern: true });
  }

  // 3. Modular south-east wooden watchtower
  const wt = L.hero?.watchtower;
  if (wt && wt.w > 0 && wt.d > 0 && wt.h > 0) {
    buildWatchtower(ctx, wt);
  }

  // 4. Stencilled staging wall sign plates
  for (const sign of stagingSigns) {
    makeSign(ctx, sign);
  }
}
