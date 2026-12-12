import { describe, expect, it } from "vitest";

import { COLLECTOR_THEMES, isCollector, pagePalette, pageSkin, tokensCss } from "../src/main/collectorThemes";
import { getUiThemeName, setUiThemeName } from "../src/main/uiTheme";

describe("collector themes", () => {
  it("registers the ten themes", () => {
    expect([...COLLECTOR_THEMES].sort()).toEqual(["aday", "abduction", "atelier", "atlas", "geode", "glass", "glyph", "lenticular", "oryzo", "spec"].sort());
    expect(isCollector("oryzo")).toBe(true);
    expect(isCollector("manga")).toBe(false);
  });
  it("ships a palette block for every theme", () => {
    const css = tokensCss();
    for (const id of COLLECTOR_THEMES) expect(css).toContain(`data-theme="${id}"`);
  });
  it("skins web pages lightly without recolouring them", () => {
    for (const id of COLLECTOR_THEMES) expect(typeof pageSkin(id)).toBe("string");
  });
  it("gives every theme a page palette and a background (CSS texture, or the animated canvas for the grid themes)", () => {
    const canvasDrawn = ["atelier", "lenticular", "spec", "atlas", "glass"]; // pageFxScript draws their pattern, so the skin sets no CSS texture
    for (const id of COLLECTOR_THEMES) {
      expect(pagePalette(id)).not.toBeNull();
      const css = pageSkin(id) ?? "";
      if (canvasDrawn.includes(id)) expect(css).not.toContain("background-attachment: fixed");
      else expect(css).toContain("background-image");
    }
    expect(pagePalette("manga")).toBeNull();
    expect(pagePalette("aday", 12)?.dark).toBe(false);
    expect(pagePalette("aday", 23)?.dark).toBe(true);
  });
  it("accepts collector names as the UI theme and refuses unknown ones", () => {
    expect(setUiThemeName("glyph")).toBe("glyph");
    expect(setUiThemeName("nope")).toBe("glyph");
    expect(getUiThemeName()).toBe("glyph");
    setUiThemeName("manga");
  });
});
