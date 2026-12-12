/**
 * src/ai/nav-grid.js — A* navigation grid (1 m cells, robot-radius clearance).
 * Moved verbatim out of src/enemies.js (pure code move; no behaviour changes).
 */
import * as Shared from './shared.js';

const { clamp } = Shared;

/* ================================================================== *
 *  2. A* navigation grid (1 m cells, robot-radius clearance)
 * ================================================================== */

const DIRS_8 = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 1.41421356],
  [1, -1, 1.41421356],
  [-1, 1, 1.41421356],
  [-1, -1, 1.41421356],
];

export class NavGrid {
  constructor(bounds, cellSize, boxes, radius) {
    this.cellSize = cellSize;
    this.minX = bounds.minX;
    this.minZ = bounds.minZ;
    this.maxX = bounds.maxX;
    this.maxZ = bounds.maxZ;
    this.gw = Math.max(2, Math.ceil((this.maxX - this.minX) / cellSize));
    this.gh = Math.max(2, Math.ceil((this.maxZ - this.minZ) / cellSize));
    this.radius = radius;
    const n = this.gw * this.gh;
    this.blocked = new Uint8Array(n);
    this._build(boxes);
    this.gScore = new Float32Array(n);
    this.fScore = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.seen = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.stamp = 0;
    this.heap = new Int32Array(Math.max(128, n * 3));
    this.heapSize = 0;
  }

  _build(boxes) {
    const cell = this.cellSize;
    const list = boxes || [];
    for (let b = 0; b < list.length; b++) {
      const box = list[b];
      if (!box) continue;
      if (box.maxY <= 0.18) continue; // floor / rugs
      if (box.minY >= 1.9) continue; // overhead only (awnings, arches: walk beneath)
      const minX = box.minX - this.radius;
      const maxX = box.maxX + this.radius;
      const minZ = box.minZ - this.radius;
      const maxZ = box.maxZ + this.radius;
      let cx0 = Math.floor((minX - this.minX) / cell);
      let cx1 = Math.floor((maxX - this.minX) / cell);
      let cz0 = Math.floor((minZ - this.minZ) / cell);
      let cz1 = Math.floor((maxZ - this.minZ) / cell);
      cx0 = clamp(cx0, 0, this.gw - 1);
      cx1 = clamp(cx1, 0, this.gw - 1);
      cz0 = clamp(cz0, 0, this.gh - 1);
      cz1 = clamp(cz1, 0, this.gh - 1);
      for (let cz = cz0; cz <= cz1; cz++) {
        const z = this.minZ + (cz + 0.5) * cell;
        if (z < minZ || z > maxZ) continue;
        const row = cz * this.gw;
        for (let cx = cx0; cx <= cx1; cx++) {
          const x = this.minX + (cx + 0.5) * cell;
          if (x < minX || x > maxX) continue;
          this.blocked[row + cx] = 1;
        }
      }
    }
    // Keep a little skirt clear at the very edge of the playable map.
    for (let cz = 0; cz < this.gh; cz++) {
      const z = this.minZ + (cz + 0.5) * cell;
      for (let cx = 0; cx < this.gw; cx++) {
        const x = this.minX + (cx + 0.5) * cell;
        if (x < this.minX + 0.2 || x > this.maxX - 0.2 || z < this.minZ + 0.2 || z > this.maxZ - 0.2) {
          this.blocked[cz * this.gw + cx] = 1;
        }
      }
    }
  }

  cellX(x) {
    return clamp(Math.floor((x - this.minX) / this.cellSize), 0, this.gw - 1);
  }

  cellZ(z) {
    return clamp(Math.floor((z - this.minZ) / this.cellSize), 0, this.gh - 1);
  }

  centerX(cx) {
    return this.minX + (cx + 0.5) * this.cellSize;
  }

  centerZ(cz) {
    return this.minZ + (cz + 0.5) * this.cellSize;
  }

  isFree(cx, cz) {
    return cx >= 0 && cx < this.gw && cz >= 0 && cz < this.gh && this.blocked[cz * this.gw + cx] === 0;
  }

  freeAt(x, z) {
    return this.isFree(this.cellX(x), this.cellZ(z));
  }

  nearestFree(cx, cz, maxRing = 7) {
    if (this.isFree(cx, cz)) return cz * this.gw + cx;
    for (let ring = 1; ring <= maxRing; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
          if (this.isFree(cx + dx, cz + dz)) return (cz + dz) * this.gw + (cx + dx);
        }
      }
    }
    return -1;
  }

  lineFree(x0, z0, x1, z1) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(dist / (this.cellSize * 0.35)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!this.isFree(this.cellX(x0 + dx * t), this.cellZ(z0 + dz * t))) return false;
    }
    return true;
  }

  /** Returns a smoothed waypoint list [{x,z}] from (sx,sz) to near (gx,gz), or null. */
  findPath(sx, sz, gx, gz) {
    const startIdx = this.nearestFree(this.cellX(sx), this.cellZ(sz), 4);
    const goalIdx = this.nearestFree(this.cellX(gx), this.cellZ(gz), 7);
    if (startIdx < 0 || goalIdx < 0) return null;
    if (startIdx === goalIdx) return [{ x: gx, z: gz }];

    this.stamp = (this.stamp + 1) >>> 0;
    if (this.stamp === 0) {
      this.seen.fill(0);
      this.closed.fill(0);
      this.stamp = 1;
    }
    const stamp = this.stamp;
    this.heapSize = 0;

    const gw = this.gw;
    const goalCx = goalIdx % gw;
    const goalCz = (goalIdx / gw) | 0;
    const heur = (idx) => {
      const cx = idx % gw;
      const cz = (idx / gw) | 0;
      const ax = Math.abs(cx - goalCx);
      const az = Math.abs(cz - goalCz);
      return ax + az + (1.41421356 - 2) * Math.min(ax, az);
    };

    this.gScore[startIdx] = 0;
    this.fScore[startIdx] = heur(startIdx);
    this.parent[startIdx] = -1;
    this.seen[startIdx] = stamp;
    this._heapPush(startIdx);

    let iterations = 0;
    while (this.heapSize > 0 && iterations < 6000) {
      iterations++;
      const cur = this._heapPop();
      if (this.closed[cur] === stamp) continue;
      this.closed[cur] = stamp;
      if (cur === goalIdx) return this._reconstruct(cur, sx, sz, gx, gz);
      const cx = cur % gw;
      const cz = (cur / gw) | 0;
      const gcur = this.gScore[cur];
      for (let k = 0; k < 8; k++) {
        const dir = DIRS_8[k];
        const nx = cx + dir[0];
        const nz = cz + dir[1];
        if (nx < 0 || nx >= gw || nz < 0 || nz >= this.gh) continue;
        const ni = nz * gw + nx;
        if (this.blocked[ni]) continue;
        if (dir[0] !== 0 && dir[1] !== 0) {
          // no corner cutting through wall diagonals
          if (this.blocked[cz * gw + nx] || this.blocked[nz * gw + cx]) continue;
        }
        if (this.closed[ni] === stamp) continue;
        const ng = gcur + dir[2];
        if (this.seen[ni] !== stamp || ng < this.gScore[ni]) {
          this.seen[ni] = stamp;
          this.gScore[ni] = ng;
          this.fScore[ni] = ng + heur(ni);
          this.parent[ni] = cur;
          this._heapPush(ni);
        }
      }
    }
    return null;
  }

  _reconstruct(goalIdx, sx, sz, gx, gz) {
    const gw = this.gw;
    const cells = [];
    let idx = goalIdx;
    let guard = 0;
    while (idx !== -1 && guard++ < 4096) {
      cells.push(idx);
      idx = this.parent[idx];
    }
    cells.reverse();
    const pts = [];
    for (let i = 0; i < cells.length; i++) {
      pts.push({ x: this.centerX(cells[i] % gw), z: this.centerZ((cells[i] / gw) | 0) });
    }
    if (this.freeAt(gx, gz)) pts[pts.length - 1] = { x: gx, z: gz };

    // String-pull: greedily skip waypoints while the straight segment stays walkable.
    const out = [];
    let curX = sx;
    let curZ = sz;
    let i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !this.lineFree(curX, curZ, pts[j].x, pts[j].z)) j--;
      const p = pts[j];
      out.push({ x: p.x, z: p.z });
      curX = p.x;
      curZ = p.z;
      i = j + 1;
      if (out.length >= 48) break;
    }
    return out;
  }

  _heapPush(idx) {
    if (this.heapSize >= this.heap.length) return;
    const heap = this.heap;
    const f = this.fScore;
    let i = this.heapSize++;
    heap[i] = idx;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[heap[p]] <= f[heap[i]]) break;
      const tmp = heap[p];
      heap[p] = heap[i];
      heap[i] = tmp;
      i = p;
    }
  }

  _heapPop() {
    const heap = this.heap;
    const f = this.fScore;
    const rootIdx = heap[0];
    this.heapSize--;
    const last = heap[this.heapSize];
    if (this.heapSize > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < this.heapSize && f[heap[l]] < f[heap[m]]) m = l;
        if (r < this.heapSize && f[heap[r]] < f[heap[m]]) m = r;
        if (m === i) break;
        const tmp = heap[m];
        heap[m] = heap[i];
        heap[i] = tmp;
        i = m;
      }
    }
    return rootIdx;
  }
}
