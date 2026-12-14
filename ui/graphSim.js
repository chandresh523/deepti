/**
 * A small live force simulation for the knowledge graph (Obsidian-style): nodes repel, links pull like springs,
 * a soft gravity keeps islands together, and the whole thing cools ("alpha") until it sleeps. Dragging a node pins it
 * and reheats the simulation. Pure and deterministic (no Math.random), so it is unit-testable.
 */
const GOLDEN = 2.399963;

export function createSim(nodes, edges, { width = 900, height = 640, prev = null } = {}) {
  const cx = width / 2; const cy = height / 2;
  const index = new Map();
  const sn = nodes.map((n, i) => { index.set(n.id, i); return { id: n.id, deg: 0, x: NaN, y: NaN, vx: 0, vy: 0, fx: null, fy: null, r: 4 }; });
  const links = []; const seen = new Set();
  for (const e of edges) {
    const a = index.get(e.from); const b = index.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) continue;
    seen.add(key); links.push({ a, b, type: e.type }); sn[a].deg += 1; sn[b].deg += 1;
  }
  for (const n of sn) n.r = Math.min(14, 3.4 + Math.sqrt(n.deg) * 1.7);
  const adj = sn.map(() => []);
  for (const l of links) { adj[l.a].push(l.b); adj[l.b].push(l.a); }

  // seed: keep positions we already had, then sit new nodes beside a placed neighbour, then a spiral for the rest
  sn.forEach((n) => { const p = prev?.get(n.id); if (p) { n.x = p.x; n.y = p.y; } });
  sn.forEach((n, i) => {
    if (Number.isFinite(n.x)) return;
    const near = adj[i].find((j) => Number.isFinite(sn[j].x));
    if (near !== undefined) { const a = i * GOLDEN; n.x = sn[near].x + Math.cos(a) * 18; n.y = sn[near].y + Math.sin(a) * 18; }
  });
  sn.forEach((n, i) => { if (!Number.isFinite(n.x)) { const a = i * GOLDEN; const rad = 16 * Math.sqrt(i + 0.5); n.x = cx + Math.cos(a) * rad; n.y = cy + Math.sin(a) * rad; } });

  const sim = {
    nodes: sn, links, alpha: prev && prev.size ? 0.5 : 1, alphaTarget: 0, byId: index,
    get asleep() { return this.alpha < 0.004 && this.alphaTarget === 0; },
    reheat(a = 0.6) { this.alpha = Math.max(this.alpha, a); },
    tick() {
      const n = sn.length;
      this.alpha += (this.alphaTarget - this.alpha) * 0.0228;
      const al = this.alpha;
      for (let i = 0; i < n; i += 1) {
        const a = sn[i];
        for (let j = i + 1; j < n; j += 1) {
          const b = sn[j];
          let dx = a.x - b.x; let dy = a.y - b.y;
          let d2 = dx * dx + dy * dy;
          if (d2 > 90000) continue;
          if (d2 < 0.01) { dx = ((i * 31 + j) % 7) - 3 || 1; dy = ((i + j * 17) % 5) - 2; d2 = dx * dx + dy * dy; }
          const d = Math.sqrt(d2);
          let f = (2400 * al) / (d2 + 40);
          const gap = a.r + b.r + 4;
          if (d < gap) f += (gap - d) * 0.08; // soft collision so dots never sit on top of each other
          const fx = (dx / d) * f; const fy = (dy / d) * f;
          a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
        }
      }
      for (const l of links) {
        const a = sn[l.a]; const b = sn[l.b];
        const dx = b.x - a.x; const dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const rest = 30 + (a.r + b.r) * 1.6;
        const k = ((d - rest) / d) * al * 0.45;
        const wa = b.deg / (a.deg + b.deg); // the lighter node moves more
        a.vx += dx * k * wa; a.vy += dy * k * wa; b.vx -= dx * k * (1 - wa); b.vy -= dy * k * (1 - wa);
      }
      for (const p of sn) {
        p.vx += (cx - p.x) * 0.09 * al; p.vy += (cy - p.y) * 0.09 * al;
        if (p.fx !== null) { p.x = p.fx; p.y = p.fy; p.vx = 0; p.vy = 0; continue; }
        p.vx *= 0.6; p.vy *= 0.6;
        p.x += p.vx; p.y += p.vy;
      }
    },
    settle(ticks = 120) { for (let i = 0; i < ticks && !this.asleep; i += 1) this.tick(); },
    bounds() {
      let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
      for (const p of sn) { x0 = Math.min(x0, p.x - p.r); y0 = Math.min(y0, p.y - p.r); x1 = Math.max(x1, p.x + p.r); y1 = Math.max(y1, p.y + p.r); }
      return sn.length ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: width, y1: height };
    },
  };
  return sim;
}
