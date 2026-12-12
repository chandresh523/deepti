import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

import { FONT_FACES, FONTS_DIR, fontFaceCss, resolveFont } from "../src/main/fontAssets";

describe("bundled fonts", () => {
  it("every declared face exists on disk and in the chrome stylesheet", () => {
    const chrome = fs.readFileSync(path.join(__dirname, "../ui/tx/fonts.css"), "utf8");
    for (const [family, faces] of Object.entries(FONT_FACES)) {
      expect(chrome).toContain(`"AB ${family}"`);
      for (const f of faces) {
        expect(fs.existsSync(path.join(FONTS_DIR, f.file))).toBe(true);
        expect(chrome).toContain(f.file);
      }
    }
  });
  it("ships an OFL licence for every family file group", () => {
    expect(fs.readdirSync(path.join(FONTS_DIR, "licenses")).length).toBeGreaterThanOrEqual(18);
  });
  it("resolves only exact bundled woff2 names over ab-font://f/", () => {
    expect(resolveFont("ab-font://f/jost.woff2")).toBe(path.join(FONTS_DIR, "jost.woff2"));
    for (const bad of [
      "ab-font://f/../../package.json", "ab-font://f/%2e%2e%2fpackage.json", "ab-font://f/..%2f..%2fpackage.json", "ab-font://f/licenses/figtree-OFL.txt",
      "ab-font://f/jost.woff2?x=1", "ab-font://f/jost.woff2#a", "ab-font://other/jost.woff2", "ab-font://f/nope.woff2", "ab-font://f/jost.woff", "ab-font://f/", "file:///etc/passwd", "https://f/jost.woff2", "ab-font://f/%00jost.woff2", "ab-font://f/Jost.woff2",
    ]) expect(resolveFont(bad)).toBeNull();
  });
  it("emits one @font-face per face with the ab-font scheme", () => {
    const css = fontFaceCss(["Poppins", "Jost", "Nope"]);
    expect(css.match(/@font-face/gu)?.length).toBe(4);
    expect(css).toContain("ab-font://f/poppins-300.woff2");
    expect(css).not.toContain("file:");
  });
});
