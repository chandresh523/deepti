import { describe, expect, it } from "vitest";

import { pagePalette, pageSkin } from "../src/main/collectorThemes";

describe("glass page skin", () => {
  it("follows the system scheme", () => {
    expect(pagePalette("glass", 12, false)?.dark).toBe(false);
    expect(pagePalette("glass", 12, true)?.dark).toBe(true);
    expect(pagePalette("glass", 12, true)?.glass).toBe(true);
  });
  it("leaves the page background to the glass canvas", () => {
    expect(pageSkin("glass", 12, false)).not.toMatch(/background-image/u);
  });
});
