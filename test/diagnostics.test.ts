import { describe, expect, it } from "vitest";
import { domAdvice, renderingAdvice } from "../src/domain/diagnostics";

const profile = (over: Record<string, unknown> = {}) => ({
  windowMs: 2000,
  layout: { layoutsPerSec: 2, styleRecalcsPerSec: 4, layoutMs: 3, styleRecalcMs: 2 },
  repaint: { totalPaints: 0, hotspots: [] as Array<{ selector: string; bbox: null; paints: number; paintsPerSec: number }> },
  layoutShifts: { cls: 0, topOffenders: [] as Array<{ selector: string; value: number; count: number; rect: null }> },
  ...over,
});

describe("rendering advice", () => {
  it("is empty for a calm page", () => {
    expect(renderingAdvice(profile())).toEqual([]);
  });
  it("names the repaint hotspot and CLS offender selectors", () => {
    const advice = renderingAdvice(profile({
      repaint: { totalPaints: 120, hotspots: [{ selector: "#spinner", bbox: null, paints: 120, paintsPerSec: 60 }] },
      layoutShifts: { cls: 0.31, topOffenders: [{ selector: "main > div.hero", value: 0.3, count: 2, rect: null }] },
      layout: { layoutsPerSec: 90, styleRecalcsPerSec: 120, layoutMs: 400, styleRecalcMs: 90 },
    }));
    expect(advice.join("\n")).toContain("#spinner repaints 60/s");
    expect(advice.join("\n")).toContain("main > div.hero");
    expect(advice.some((a) => a.includes("layout thrashing"))).toBe(true);
    expect(advice.some((a) => a.includes("style recalcs"))).toBe(true);
  });
  it("explains whole-page repaints separately from named hotspots", () => {
    const advice = renderingAdvice(profile({ repaint: { totalPaints: 90, hotspots: [
      { selector: "(page / root layer)", bbox: null, paints: 60, paintsPerSec: 30 },
      { selector: "#spinner", bbox: null, paints: 30, paintsPerSec: 15 },
    ] } }));
    expect(advice[0]).toContain("#spinner repaints 15/s");
    expect(advice.some((a) => a.startsWith("The page itself repaints 30/s"))).toBe(true);
    expect(advice.some((a) => a.startsWith("(page"))).toBe(false);
  });
  it("ignores slow repaints", () => {
    expect(renderingAdvice(profile({ repaint: { totalPaints: 4, hotspots: [{ selector: "#a", bbox: null, paints: 4, paintsPerSec: 2 }] } }))).toEqual([]);
  });
});

describe("dom advice", () => {
  it("lists heavy elements and big subtrees with selectors", () => {
    const advice = domAdvice({
      nodeCount: 4000, maxDepth: 40, deepest: null, heavyShadowCount: 30, coordinateSpace: "page",
      heavyElements: [{ selector: "#glow", bbox: { x: 0, y: 0, width: 1, height: 1 }, reasons: ["3 layered box-shadows"], score: 6 }],
      largeSubtrees: [{ selector: "ul.feed", bbox: { x: 0, y: 0, width: 1, height: 1 }, display: "flex", descendants: 900 }],
    });
    expect(advice.join("\n")).toContain("DOM node count is high: 4000");
    expect(advice.join("\n")).toContain("#glow: 3 layered box-shadows");
    expect(advice.join("\n")).toContain("ul.feed is a flex container with 900 descendants");
  });
});
