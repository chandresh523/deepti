import { describe, expect, it } from "vitest";
import { clampClip, parseShotOptions, quadToRect } from "../src/domain/clip";

describe("screenshot clip math", () => {
  const vp = { width: 800, height: 600 };
  it("clamps a clip to the viewport and rejects empty/NaN ones", () => {
    expect(clampClip({ x: -20, y: 10, width: 100, height: 50 }, vp)).toEqual({ x: 0, y: 10, width: 80, height: 50 });
    expect(clampClip({ x: 700, y: 500, width: 400, height: 400 }, vp)).toEqual({ x: 700, y: 500, width: 100, height: 100 });
    expect(clampClip({ x: 900, y: 0, width: 50, height: 50 }, vp)).toBeNull();
    expect(clampClip({ x: Number.NaN, y: 0, width: 5, height: 5 }, vp)).toBeNull();
  });
  it("turns a CDP quad into a bounding rect", () => {
    expect(quadToRect([10, 20, 110, 20, 110, 70, 10, 70])).toEqual({ x: 10, y: 20, width: 100, height: 50 });
    expect(quadToRect([1, 2, 3])).toBeNull();
  });
  it("parses options with safe defaults", () => {
    expect(parseShotOptions({})).toEqual({ format: "jpeg", quality: 60, clip: null });
    expect(parseShotOptions({ format: "png", quality: 999, clip: "1,2,30,40" })).toEqual({
      format: "png", quality: 60, clip: { x: 1, y: 2, width: 30, height: 40 },
    });
    expect(parseShotOptions({ format: "gif", quality: 35 }).format).toBe("jpeg");
    expect(() => parseShotOptions({ clip: "a,b,c,d" })).toThrow();
  });
});
