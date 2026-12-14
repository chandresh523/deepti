import { describe, expect, it } from "vitest";
import { safeName, uniquePath } from "../src/main/downloads";

describe("download file names", () => {
  it("keeps a plain name and strips folders, traversal, hidden dots and control characters", () => {
    expect(safeName("Deepti-0.3.0-arm64.dmg")).toBe("Deepti-0.3.0-arm64.dmg");
    expect(safeName("../../etc/passwd")).toBe("passwd");
    expect(safeName("..\\..\\win\\evil.exe")).toBe("evil.exe");
    expect(safeName(".bashrc")).toBe("bashrc");
    expect(safeName("a\u0000b:c?.txt")).toBe("a_b_c_.txt");
    expect(safeName("")).toBe("download");
    expect(safeName("...")).toBe("download");
  });
  it("shortens very long names but keeps the extension", () => {
    const n = safeName(`${"x".repeat(300)}.dmg`);
    expect(n.length).toBeLessThanOrEqual(124);
    expect(n.endsWith(".dmg")).toBe(true);
  });
  it("never replaces an existing file", () => {
    const taken = new Set(["/d/a.dmg", "/d/a (1).dmg"]);
    expect(uniquePath("/d", "a.dmg", (p) => taken.has(p))).toBe("/d/a (2).dmg");
    expect(uniquePath("/d", "b.dmg", (p) => taken.has(p))).toBe("/d/b.dmg");
  });
});
