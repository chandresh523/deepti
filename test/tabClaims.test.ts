import { describe, expect, it } from "vitest";
import { LEASE_MS, TabClaims } from "../src/domain/tabClaims";

describe("TabClaims", () => {
  it("gives a lone agent whatever tab the person is looking at", () => {
    const c = new TabClaims();
    expect(c.resolve("a", "tab-1", ["tab-1", "tab-2"])).toBe("tab-1");
    expect(c.resolve("a", "tab-2", ["tab-1", "tab-2"])).toBe("tab-2");
  });
  it("keeps a second agent off the first one's tab, and each sticks to its own", () => {
    const c = new TabClaims();
    c.resolve("a", "tab-1", ["tab-1"]);
    expect(c.resolve("b", "tab-1", ["tab-1"])).toBeNull();
    c.claim("b", "tab-2");
    expect(c.resolve("a", "tab-2", ["tab-1", "tab-2"])).toBe("tab-1");
    expect(c.resolve("b", "tab-1", ["tab-1", "tab-2"])).toBe("tab-2");
  });
  it("frees a tab when its agent leaves, goes quiet, or the tab closes", () => {
    let now = 0;
    const c = new TabClaims(() => now);
    c.claim("a", "tab-1");
    c.release("a");
    expect(c.resolve("b", "tab-1", ["tab-1"])).toBe("tab-1");
    now += LEASE_MS + 1;
    expect(c.resolve("a", "tab-1", ["tab-1"])).toBe("tab-1");
    expect(c.resolve("a", "tab-2", ["tab-2"])).toBe("tab-2");
  });
});
