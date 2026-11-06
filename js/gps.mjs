/** GPS renderer: CSS pixel geometry, capped backing DPR, aspect-preserving city fit. */
export function fitCity(bounds, width, height, padding = 12, top = 0, bottom = 0) {
  const dw = Math.max(1, bounds.maxX - bounds.minX), dh = Math.max(1, bounds.maxY - bounds.minY);
  const aw = Math.max(1, width - padding * 2), ah = Math.max(1, height - padding * 2 - top - bottom);
  const scale = Math.min(aw / dw, ah / dh);
  return { scale,
    ox: padding + (aw - dw * scale) / 2 - bounds.minX * scale,
    oy: top + padding + (ah - dh * scale) / 2 - bounds.minY * scale,
  };
}
export function sizeGpsCanvas(canvas, pixelRatio = 1) {
  const { width, height } = canvas.getBoundingClientRect();
  const dpr = Math.max(1, Math.min(2, Number.isFinite(pixelRatio) ? pixelRatio : 1));
  const w = Math.max(1, width), h = Math.max(1, height);
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
  return { w, h, dpr };
}
export const isMajorRoad = (e) => /^(motorway|trunk|primary|secondary|tertiary)(_link)?$/.test(e.hw);
export function drawCityRoads(g, map, fit, congestionAt, expanded) {
  const { scale: s, ox, oy } = fit;
  const segment = (e) => {
    const a = map.nodes[e.a], b = map.nodes[e.b];
    g.moveTo(a.x * s + ox, a.y * s + oy); g.lineTo(b.x * s + ox, b.y * s + oy);
  };
  // Every road edge, not disconnected sampled specks. Major roads over local grid.
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const major of [false, true]) {
    g.strokeStyle = major ? '#a4aab8' : '#596275';
    g.lineWidth = major ? (expanded ? 1.3 : 0.7) : (expanded ? 0.55 : 0.3);
    g.beginPath();
    for (const e of map.edges) if (isMajorRoad(e) === major) segment(e);
    g.stroke();
  }
  // Overlay real simulated states, never clear roads. At city scale local-grid
  // overlays would drown out the arterial shape; main map still shows local traffic.
  for (const state of [1, 2]) {
    g.strokeStyle = state === 2 ? '#ff435c' : '#ffd23f';
    g.lineWidth = expanded ? 1.8 : 1;
    g.beginPath();
    for (let i = 0; i < map.edges.length; i++) {
      if (isMajorRoad(map.edges[i]) && congestionAt(i) === state) segment(map.edges[i]);
    }
    g.stroke();
  }
}
