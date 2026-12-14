import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser module
import { createSim } from "../ui/graphSim.js";

const nodes = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}` }));
const edges = nodes.slice(1).map((n, i) => ({ from: `n${Math.floor(i / 2)}`, to: n.id, type: "imports" }));

describe("createSim", () => {
  it("is deterministic, finite, and goes to sleep once it has cooled", () => {
    const run = () => { const s = createSim(nodes, edges); let k = 0; while (!s.asleep && k < 2000) { s.tick(); k += 1; } return { s, k }; };
    const a = run(); const b = run();
    expect(a.k).toBeLessThan(2000);
    expect(a.s.nodes.map((p: { x: number }) => p.x)).toEqual(b.s.nodes.map((p: { x: number }) => p.x));
    expect(a.s.nodes.every((p: { x: number; y: number }) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });
  it("pulls linked nodes together and keeps dots from stacking", () => {
    const s = createSim(nodes, edges); s.settle(600);
    const d = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
    const linked = s.links.reduce((m: number, l: { a: number; b: number }) => m + d(s.nodes[l.a], s.nodes[l.b]), 0) / s.links.length;
    let all = 0; let c = 0; let min = Infinity;
    for (let i = 0; i < 60; i += 1) for (let j = i + 1; j < 60; j += 1) { const v = d(s.nodes[i], s.nodes[j]); all += v; c += 1; min = Math.min(min, v); }
    expect(linked).toBeLessThan(all / c);
    expect(min).toBeGreaterThan(4);
  });
  it("pins a dragged node and reheats; keeps old positions and seeds new nodes beside a neighbour", () => {
    const s = createSim(nodes, edges); s.settle(600); expect(s.asleep).toBe(true);
    s.nodes[3].fx = 500; s.nodes[3].fy = 400; s.alphaTarget = 0.3; s.reheat(0.3); s.tick();
    expect(s.nodes[3].x).toBe(500); expect(s.asleep).toBe(false);
    const prev = new Map(s.nodes.map((p: { id: string; x: number; y: number }) => [p.id, { x: p.x, y: p.y }]));
    const t = createSim([...nodes, { id: "new" }], [...edges, { from: "n5", to: "new", type: "imports" }], { prev });
    expect(t.nodes[7].x).toBe(s.nodes[7].x);
    const nw = t.nodes[60]; const n5 = t.nodes[5];
    expect(Math.hypot(nw.x - n5.x, nw.y - n5.y)).toBeLessThan(25);
  });
  it("survives empty, single, dangling, self and duplicate links", () => {
    expect(createSim([], []).nodes.length).toBe(0);
    expect(createSim([], []).bounds().x1).toBeGreaterThan(0);
    const s = createSim([{ id: "a" }, { id: "b" }], [{ from: "a", to: "ghost" }, { from: "a", to: "a" }, { from: "a", to: "b" }, { from: "b", to: "a" }]);
    expect(s.links.length).toBe(1); s.settle(50);
    expect(s.nodes.every((p: { x: number }) => Number.isFinite(p.x))).toBe(true);
  });
});
