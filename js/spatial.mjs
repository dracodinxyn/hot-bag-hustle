/** Metric cell grids — TARGETS from cto-performance (not measured). */
export const CELL = 80;
export const AMBIENT_R = 240; // threeBlocksM
export const AMBIENT_CAP = 80;

export function cellKey(cx, cy) {
  return ((cx & 0xffff) << 16) | (cy & 0xffff);
}
export function cellOf(x, y) {
  return cellKey(Math.floor(x / CELL), Math.floor(y / CELL));
}

export function buildEdgeGrid(map) {
  const grid = new Map();
  for (let i = 0; i < map.edges.length; i++) {
    const e = map.edges[i];
    const a = map.nodes[e.a], b = map.nodes[e.b];
    const minX = Math.floor(Math.min(a.x, b.x) / CELL);
    const maxX = Math.floor(Math.max(a.x, b.x) / CELL);
    const minY = Math.floor(Math.min(a.y, b.y) / CELL);
    const maxY = Math.floor(Math.max(a.y, b.y) / CELL);
    for (let cx = minX; cx <= maxX; cx++) for (let cy = minY; cy <= maxY; cy++) {
      const k = cellKey(cx, cy);
      let arr = grid.get(k);
      if (!arr) grid.set(k, (arr = []));
      arr.push(i);
    }
  }
  return grid;
}

export function buildPoiGrid(pois) {
  const grid = new Map();
  for (let i = 0; i < pois.length; i++) {
    const k = cellOf(pois[i].x, pois[i].y);
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push(i);
  }
  return grid;
}

export function forCellsInAABB(minX, minY, maxX, maxY, fn) {
  const x0 = Math.floor(minX / CELL), x1 = Math.floor(maxX / CELL);
  const y0 = Math.floor(minY / CELL), y1 = Math.floor(maxY / CELL);
  for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) fn(cellKey(cx, cy));
}

export function edgesInAABB(edgeGrid, minX, minY, maxX, maxY) {
  const seen = new Set(), out = [];
  forCellsInAABB(minX, minY, maxX, maxY, (k) => {
    const arr = edgeGrid.get(k);
    if (!arr) return;
    for (const id of arr) if (!seen.has(id)) { seen.add(id); out.push(id); }
  });
  return out;
}

export function poisInAABB(poiGrid, pois, minX, minY, maxX, maxY) {
  const seen = new Set(), out = [];
  forCellsInAABB(minX, minY, maxX, maxY, (k) => {
    const arr = poiGrid.get(k);
    if (!arr) return;
    for (const id of arr) {
      if (seen.has(id)) continue;
      seen.add(id);
      const p = pois[id];
      if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) out.push(id);
    }
  });
  return out;
}

/** Union of disks around hired drivers; return up to CAP ambient spawn edge ids. */
export function ambientCandidateEdges(edgeGrid, centers, radius = AMBIENT_R, cap = AMBIENT_CAP) {
  const r2 = radius * radius;
  const seen = new Set(), out = [];
  for (const c of centers) {
    const x0 = Math.floor((c.x - radius) / CELL), x1 = Math.floor((c.x + radius) / CELL);
    const y0 = Math.floor((c.y - radius) / CELL), y1 = Math.floor((c.y + radius) / CELL);
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const arr = edgeGrid.get(cellKey(cx, cy));
      if (!arr) continue;
      for (const id of arr) {
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(id);
        if (out.length >= cap * 8) break; // gather then trim
      }
    }
  }
  // fair trim
  if (out.length > cap) {
    const step = out.length / cap;
    const picked = [];
    for (let i = 0; i < cap; i++) picked.push(out[Math.floor(i * step)]);
    return picked;
  }
  return out;
}

export function inDiskUnion(x, y, centers, radius = AMBIENT_R) {
  const r2 = radius * radius;
  for (const c of centers) {
    const dx = c.x - x, dy = c.y - y;
    if (dx * dx + dy * dy <= r2) return true;
  }
  return false;
}
