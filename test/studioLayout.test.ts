import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_RATIO, MIN_BROWSER, MIN_STUDIO, RAIL, SPLITTER, clampRatio, ratioFromPointer, splitStage, viewportFor,
} from "../ui/studioGeometry.js";
import { EMPTY_RECT, normalizeRect } from "../src/domain/viewport";
import { ViewLayout } from "../src/main/viewLayout";

describe("splitStage", () => {
  it("gives the page everything beside the rail in Browser workspace", () => {
    const s = splitStage({ stageWidth: 1440, workspace: "browser" });
    expect(s).toMatchObject({ studio: 0, splitter: 0, browser: 1440 - RAIL, browserX: RAIL, split: false });
  });

  it("splits the rest between studio, splitter and page with nothing lost", () => {
    for (const dock of ["right", "left"]) for (const ratio of [0.2, 0.46, 0.5, 0.8]) for (const w of [900, 1100, 1440, 2560]) {
      const s = splitStage({ stageWidth: w, workspace: "studio", ratio, dock });
      expect(s.rail + s.studio + s.splitter + s.browser).toBe(w);
      expect(s.browser).toBeGreaterThanOrEqual(Math.min(MIN_BROWSER, w - RAIL - SPLITTER));
    }
  });

  it("puts the page on the right by default and on the left when swapped, with the splitter between", () => {
    const right = splitStage({ stageWidth: 1440, workspace: "studio", ratio: 0.5, dock: "right" });
    expect(right.studioX).toBe(RAIL);
    expect(right.splitterX).toBe(RAIL + right.studio);
    expect(right.browserX).toBe(RAIL + right.studio + SPLITTER);
    const left = splitStage({ stageWidth: 1440, workspace: "studio", ratio: 0.5, dock: "left" });
    expect(left.browserX).toBe(RAIL);
    expect(left.splitterX).toBe(RAIL + left.browser);
    expect(left.studioX).toBe(RAIL + left.browser + SPLITTER);
  });

  it("keeps both panes usable at the minimum window width", () => {
    const s = splitStage({ stageWidth: 900, workspace: "studio", ratio: 0.9 });
    expect(s.browser).toBeGreaterThanOrEqual(MIN_BROWSER);
    expect(s.studio).toBeGreaterThan(0);
    const t = splitStage({ stageWidth: 900, workspace: "studio", ratio: 0.05 });
    expect(t.studio).toBeGreaterThanOrEqual(Math.min(MIN_STUDIO, 900 - RAIL - SPLITTER - MIN_BROWSER) - 1);
  });

  it("leaves room for the agent panel and survives nonsense input", () => {
    const s = splitStage({ stageWidth: 1440, workspace: "studio", agentWidth: 380 });
    expect(s.rail + s.studio + s.splitter + s.browser + 380).toBe(1440);
    expect(() => splitStage({ stageWidth: NaN, workspace: "studio", ratio: NaN })).not.toThrow();
    const z = splitStage({ stageWidth: 0, workspace: "studio" });
    expect(z.browser).toBeGreaterThanOrEqual(0);
    expect(z.studio).toBeGreaterThanOrEqual(0);
  });
});

describe("ratio", () => {
  it("clamps into what both panes can afford", () => {
    expect(clampRatio(0, 1000)).toBeCloseTo(MIN_STUDIO / 1000);
    expect(clampRatio(1, 1000)).toBeCloseTo(1 - MIN_BROWSER / 1000);
    expect(clampRatio(NaN, 1000)).toBe(DEFAULT_RATIO);
  });

  it("a drag lands the splitter under the pointer, either dock side", () => {
    const stageWidth = 1440;
    const r = ratioFromPointer({ pointerX: 700, stageWidth });
    const s = splitStage({ stageWidth, workspace: "studio", ratio: r });
    expect(Math.abs(s.splitterX + SPLITTER / 2 - 700)).toBeLessThanOrEqual(2);
    const rl = ratioFromPointer({ pointerX: 700, stageWidth, dock: "left" });
    const sl = splitStage({ stageWidth, workspace: "studio", ratio: rl, dock: "left" });
    expect(Math.abs(sl.splitterX + SPLITTER / 2 - 700)).toBeLessThanOrEqual(2);
  });
});

describe("native page view rectangle (setViewportRect)", () => {
  const chrome = { stageLeft: 0, stageTop: 96, toolbarHeight: 0, terminalHeight: 0, stageHeight: 700 };

  it("is the browser pane: x follows the dock side and width follows the ratio", () => {
    const a = viewportFor(splitStage({ stageWidth: 1440, workspace: "studio", ratio: 0.4, dock: "right" }), chrome);
    const b = viewportFor(splitStage({ stageWidth: 1440, workspace: "studio", ratio: 0.4, dock: "left" }), chrome);
    expect(a.x).toBeGreaterThan(b.x);
    expect(a.width).toBe(b.width);
    expect(b.x).toBe(RAIL);
    expect(a.y).toBe(96);
    expect(a.height).toBe(700);
  });

  it("returns to the full window in Browser workspace", () => {
    const r = viewportFor(splitStage({ stageWidth: 1440, workspace: "browser" }), chrome);
    expect(r).toEqual({ x: RAIL, y: 96, width: 1440 - RAIL, height: 700 });
  });

  it("subtracts the terminal dock from the height", () => {
    const r = viewportFor(splitStage({ stageWidth: 1000, workspace: "studio" }), { ...chrome, terminalHeight: 220 });
    expect(r.height).toBe(480);
  });

  it("normalizeRect makes whatever the renderer sends safe, and clamps to the window", () => {
    expect(normalizeRect({ x: 10.6, y: 3.2, width: 400.4, height: 300.5 })).toEqual({ x: 11, y: 3, width: 400, height: 301 });
    expect(normalizeRect({ x: -50, y: -1, width: -5, height: NaN })).toEqual({ x: 0, y: 0, width: 0, height: 0 });
    expect(normalizeRect({ x: "5", y: null, width: {}, height: undefined } as never)).toEqual(EMPTY_RECT);
    expect(normalizeRect(null as never)).toEqual(EMPTY_RECT);
    expect(normalizeRect({ x: 800, y: 100, width: 600, height: 900 }, { width: 1000, height: 500 })).toEqual({ x: 800, y: 100, width: 200, height: 400 });
  });

  it("ViewLayout applies the slot to the native view and drops it under an overlay", () => {
    const window = { getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }) };
    const layout = new ViewLayout(window as never);
    const view = { setBounds: vi.fn() };
    const slot = viewportFor(splitStage({ stageWidth: 1440, workspace: "studio", ratio: 0.4, dock: "right" }), chrome);
    layout.setSlot(slot);
    layout.apply(view as never);
    expect(view.setBounds).toHaveBeenLastCalledWith(slot);
    layout.setOverlay(true);
    layout.apply(view as never);
    const hidden = view.setBounds.mock.calls.at(-1)?.[0];
    expect(hidden).not.toEqual(slot);
  });
});
