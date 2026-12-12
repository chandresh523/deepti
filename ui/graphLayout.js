/**
 * Deterministic force layout for the knowledge graph. Pure: same input, same picture.
 * Nodes repel, edges pull, and a light gravity keeps islands on screen.
 */
export function layoutGraph(nodes, edges, { width = 800, height = 600, iterations = 240 } = {}) {
  const n = nodes.length;
  const pos = new Map();
  if (!n) return pos;
  const cx = width / 2; const cy = height / 2;
  const r0 = Math.min(width, height) * 0.35;
  const idx = new Map();
  const xs = new Float64Array(n); const ys = new Float64Array(n);
  const vx = new Float64Array(n); const vy = new Float64Array(n);
  nodes.forEach((node, i) => {
    idx.set(node.id, i);
    const a = (i / n) * Math.PI * 2;
    const ring = r0 * (0.4 + 0.6 * ((i * 7919) % 97) / 97); // deterministic jitter so rings do not stack
    xs[i] = cx + Math.cos(a) * ring; ys[i] = cy + Math.sin(a) * ring;
  });
  const links = edges.map((e) => [idx.get(e.from), idx.get(e.to)]).filter(([a, b]) => a !== undefined && b !== undefined && a !== b);
  const k = Math.sqrt((width * height) / Math.max(1, n)) * 0.8;
  for (let step = 0; step < iterations; step += 1) {
    const cool = 1 - step / iterations;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let dx = xs[i] - xs[j]; let dy = ys[i] - ys[j];
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = ((i * 31 + j) % 7) - 3; dy = ((i + j * 17) % 5) - 2; d2 = dx * dx + dy * dy + 0.01; }
        const d = Math.sqrt(d2);
        const f = (k * k) / d2 * 0.6;
        vx[i] += (dx / d) * f; vy[i] += (dy / d) * f; vx[j] -= (dx / d) * f; vy[j] -= (dy / d) * f;
      }
    }
    for (const [a, b] of links) {
      const dx = xs[b] - xs[a]; const dy = ys[b] - ys[a];
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (d - k * 0.7) * 0.04;
      vx[a] += (dx / d) * f; vy[a] += (dy / d) * f; vx[b] -= (dx / d) * f; vy[b] -= (dy / d) * f;
    }
    for (let i = 0; i < n; i += 1) {
      vx[i] += (cx - xs[i]) * 0.012; vy[i] += (cy - ys[i]) * 0.012;
      const speed = Math.hypot(vx[i], vy[i]);
      const cap = 30 * cool + 1;
      if (speed > cap) { vx[i] *= cap / speed; vy[i] *= cap / speed; }
      xs[i] += vx[i]; ys[i] += vy[i]; vx[i] *= 0.6; vy[i] *= 0.6;
    }
  }
  // fit into the box with a margin
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (let i = 0; i < n; i += 1) { minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]); minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]); }
  const m = 40;
  const sx = (width - m * 2) / Math.max(1, maxX - minX); const sy = (height - m * 2) / Math.max(1, maxY - minY);
  const s = Math.min(sx, sy, 2.5);
  nodes.forEach((node, i) => pos.set(node.id, { x: m + (xs[i] - minX) * s + ((width - m * 2) - (maxX - minX) * s) / 2, y: m + (ys[i] - minY) * s + ((height - m * 2) - (maxY - minY) * s) / 2 }));
  return pos;
}

/** Filter chips group node types. */
export const GROUPS = [
  { id: "files", label: "Files", types: ["File", "Symbol"] },
  { id: "routes", label: "Routes", types: ["ApiRoute", "BrowserRoute"] },
  { id: "errors", label: "Errors", types: ["NetworkError", "DomWarning"] },
  { id: "research", label: "Research", types: ["ResearchNote"] },
  { id: "env", label: "Env", types: ["EnvVar"] },
];

export const SHAPES = { File: "rect", Symbol: "dot", ApiRoute: "diamond", BrowserRoute: "pill", NetworkError: "tri", DomWarning: "tri", ResearchNote: "note", EnvVar: "hex" };
