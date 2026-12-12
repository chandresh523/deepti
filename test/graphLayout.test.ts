import { describe, expect, it } from "vitest";
// @ts-expect-error plain browser module
import { GROUPS, layoutGraph } from "../ui/graphLayout.js";
// @ts-expect-error plain browser module
import { order } from "../ui/flowOps.js";

const nodes = Array.from({ length: 40 }, (_, i) => ({ id: `n${i}` }));
const edges = nodes.slice(1).map((n, i) => ({ from: `n${Math.floor(i / 2)}`, to: n.id }));

describe("layoutGraph", () => {
  it("is deterministic and keeps every node finite and inside the box", () => {
    const a = layoutGraph(nodes, edges, { width: 600, height: 400 });
    const b = layoutGraph(nodes, edges, { width: 600, height: 400 });
    expect([...a.entries()]).toEqual([...b.entries()]);
    for (const { x, y } of a.values()) { expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true); expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(600); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(400); }
  });
  it("pulls linked nodes closer than unlinked ones, and survives empty, single and dangling input", () => {
    const pos = layoutGraph(nodes, edges);
    const d = (p: string, q: string) => Math.hypot(pos.get(p).x - pos.get(q).x, pos.get(p).y - pos.get(q).y);
    const linked = edges.reduce((s, e) => s + d(e.from, e.to), 0) / edges.length;
    const all: number[] = []; for (let i = 0; i < 40; i++) for (let j = i + 1; j < 40; j++) all.push(d(`n${i}`, `n${j}`));
    expect(linked).toBeLessThan(all.reduce((s, v) => s + v, 0) / all.length);
    expect(layoutGraph([], []).size).toBe(0);
    expect(layoutGraph([{ id: "a" }], []).get("a")).toBeDefined();
    expect(layoutGraph([{ id: "a" }, { id: "b" }], [{ from: "a", to: "ghost" }, { from: "a", to: "a" }]).size).toBe(2);
  });
  it("groups every node type exactly once", () => {
    const types = GROUPS.flatMap((g: { types: string[] }) => g.types);
    expect(new Set(types).size).toBe(types.length);
    expect(types.sort()).toEqual(["ApiRoute", "BrowserRoute", "DomWarning", "EnvVar", "File", "NetworkError", "ResearchNote", "Symbol"]);
  });
});

describe("flow ordering in the editor", () => {
  it("matches run order and reports loops", () => {
    const wf = { nodes: [{ id: "a" }, { id: "b" }, { id: "c" }], edges: [{ from: "c", to: "a" }, { from: "a", to: "b" }] };
    expect(order(wf)).toEqual(["c", "a", "b"]);
    expect(order({ nodes: wf.nodes, edges: [...wf.edges, { from: "b", to: "c" }] })).toBeNull();
  });
});
