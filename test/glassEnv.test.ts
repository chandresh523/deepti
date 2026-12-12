import { describe, expect, it } from "vitest";

import { fileFromWallpaperConfig, isWallpaperFile, pickWallpaperPath } from "../src/main/glassEnv";
import { pagePalette, pageSkin } from "../src/main/collectorThemes";

const file = (size = 1000) => () => ({ isFile: () => true, size }) as never;
const notFile = () => ({ isFile: () => false, size: 1 }) as never;

describe("glass wallpaper discovery", () => {
  it("accepts only absolute image files of sane size", () => {
    expect(isWallpaperFile("/Users/a/Pictures/w.heic", file())).toBe(true);
    expect(isWallpaperFile("relative/w.jpg", file())).toBe(false);
    expect(isWallpaperFile("/Users/a/w.sh", file())).toBe(false);
    expect(isWallpaperFile("/Users/a/w.png", notFile)).toBe(false);
    expect(isWallpaperFile("/Users/a/w.png", file(300 * 1024 * 1024))).toBe(false);
  });
  it("picks the path for the display's index, falling back to the first", () => {
    expect(pickWallpaperPath("/a/one.jpg, /b/two.png", 1)).toBe("/b/two.png");
    expect(pickWallpaperPath("/a/one.jpg", 3)).toBe("/a/one.jpg");
    expect(pickWallpaperPath("", 0)).toBeNull();
  });
  it("reads the picture out of the wallpaper store configuration", () => {
    expect(fileFromWallpaperConfig('{"type":"imageFile","url":{"relative":"file:///Users/a/My%20Pics/w.heic"}}')).toBe("/Users/a/My Pics/w.heic");
    expect(fileFromWallpaperConfig('{"type":"dynamic"}')).toBeNull();
  });
});

describe("glass page skin", () => {
  it("follows the system scheme", () => {
    expect(pagePalette("glass", 12, false)?.dark).toBe(false);
    expect(pagePalette("glass", 12, true)?.dark).toBe(true);
    expect(pagePalette("glass", 12, true)?.glass).toBe(true);
  });
  it("leaves the page background to the wallpaper", () => {
    expect(pageSkin("glass", 12, false)).not.toMatch(/background-image/u);
  });
});
