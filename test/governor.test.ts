import { describe, expect, it } from "vitest";
import {
  assessMemory,
  domComplexityWarnings,
  isAllowedUrl,
  isOomApproaching,
  matchPreset,
  normalizeBrowserUrl,
  parseCpuRate,
  parseMemoryBytes,
  parsePresetId,
  parseTabId,
  PRESETS,
  rssWarnBytes,
} from "../src/domain/governor";

describe("browser URL normalization", () => {
  it("uses HTTP for localhost development servers", () => {
    expect(normalizeBrowserUrl("localhost:3000")).toBe("http://localhost:3000");
    expect(normalizeBrowserUrl("127.0.0.1:3000/app")).toBe(
      "http://127.0.0.1:3000/app",
    );
  });

  it("preserves explicit protocols", () => {
    expect(normalizeBrowserUrl("https://example.com")).toBe(
      "https://example.com",
    );
  });

  it("adds HTTPS to normal hosts", () => {
    expect(normalizeBrowserUrl("example.com")).toBe("https://example.com");
  });

  it("handles blank, IP, and IPv6 values", () => {
    expect(normalizeBrowserUrl("")).toBe("about:blank");
    expect(normalizeBrowserUrl("192.168.1.20:8080")).toBe(
      "http://192.168.1.20:8080",
    );
    expect(normalizeBrowserUrl("[::1]:3000")).toBe("http://[::1]:3000");
  });
});

describe("hardware resource governor", () => {
  it("pauses at exactly 92 percent of the tab limit", () => {
    const limit = 512 * 1024 * 1024;
    expect(isOomApproaching(limit * 0.92, limit)).toBe(true);
  });

  it("does not pause below 92 percent", () => {
    const limit = 512 * 1024 * 1024;
    expect(isOomApproaching(limit * 0.919, limit)).toBe(false);
  });

  it("rejects invalid limits", () => {
    expect(isOomApproaching(100, 0)).toBe(false);
  });
});

describe("DOM complexity heuristics", () => {
  it("warns for node count, nesting depth, and heavy effects", () => {
    const warnings = domComplexityWarnings({
      nodeCount: 1501,
      maxDepth: 33,
      heavyShadowCount: 21,
    });

    expect(warnings).toHaveLength(3);
  });

  it("returns no warnings below thresholds", () => {
    expect(domComplexityWarnings({
      nodeCount: 1500,
      maxDepth: 32,
      heavyShadowCount: 20,
    })).toEqual([]);
  });
});

describe("URL safety and search", () => {
  it("blocks local-file and script schemes", () => {
    for (const bad of [
      "file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi",
      "chrome://settings", "view-source:https://a.com", "ftp://x.com",
    ]) {
      expect(() => normalizeBrowserUrl(bad)).toThrow();
    }
  });

  it("turns free text into a search", () => {
    expect(normalizeBrowserUrl("how to center a div")).toContain("duckduckgo.com/?q=how%20to%20center%20a%20div");
    expect(normalizeBrowserUrl("react")).toContain("duckduckgo.com");
  });

  it("allowlists only http, https, about", () => {
    expect(isAllowedUrl("https://a.com")).toBe(true);
    expect(isAllowedUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedUrl("not a url")).toBe(false);
  });
});

describe("argument validation", () => {
  it("bounds cpu rate, memory and tab ids", () => {
    expect(parseCpuRate(4)).toBe(4);
    expect(() => parseCpuRate(0)).toThrow();
    expect(() => parseCpuRate("4")).toThrow();
    expect(() => parseCpuRate(NaN)).toThrow();
    expect(parseMemoryBytes(512 * 1048576)).toBe(512 * 1048576);
    expect(() => parseMemoryBytes(1)).toThrow();
    expect(parseTabId("tab-12")).toBe("tab-12");
    expect(() => parseTabId("../etc")).toThrow();
  });
});

const MB = 1024 * 1024;

describe("workspace presets", () => {
  it("defines the three presets with the documented budgets", () => {
    expect(PRESETS["strict-mobile"]).toMatchObject({ memoryBytes: 256 * MB, cpuRate: 4 });
    expect(PRESETS.balanced).toMatchObject({ memoryBytes: 512 * MB, cpuRate: 1 });
    expect(PRESETS["heavy-sandbox"]).toMatchObject({ memoryBytes: 2048 * MB, cpuRate: 1 });
  });
  it("only accepts allowlisted preset ids (including prototype keys)", () => {
    expect(parsePresetId("balanced")).toBe("balanced");
    for (const bad of ["nope", "", "__proto__", "toString", 3, null]) expect(() => parsePresetId(bad)).toThrow();
  });
  it("every preset passes the governor's own limit validators", () => {
    for (const p of Object.values(PRESETS)) {
      expect(parseMemoryBytes(p.memoryBytes)).toBe(p.memoryBytes);
      expect(parseCpuRate(p.cpuRate)).toBe(p.cpuRate);
    }
  });
  it("recognises the active preset and reports custom limits as null", () => {
    expect(matchPreset(256 * MB, 4)).toBe("strict-mobile");
    expect(matchPreset(512 * MB, 1)).toBe("balanced");
    expect(matchPreset(512 * MB, 2)).toBeNull();
    expect(matchPreset(300 * MB, 1)).toBeNull();
  });
});

describe("memory assessment (V8 heap + OS process)", () => {
  const budget = 512 * MB;
  it("is ok for a healthy tab", () => {
    expect(assessMemory({ heapUsed: 40 * MB, heapTotal: 60 * MB, rss: 300 * MB, heapBudget: budget }).level).toBe("ok");
  });
  it("is critical (the pause trigger) only from the JS heap", () => {
    const m = assessMemory({ heapUsed: 480 * MB, heapTotal: 500 * MB, rss: 700 * MB, heapBudget: budget });
    expect(m.level).toBe("critical");
    expect(m.note).toContain("JS heap");
  });
  it("warns, without pausing, when non-JS memory bloats the process", () => {
    const warnAt = rssWarnBytes(budget);
    const m = assessMemory({ heapUsed: 40 * MB, heapTotal: 60 * MB, rss: warnAt + 10 * MB, heapBudget: budget });
    expect(m.level).toBe("warn");
    expect(m.note).toContain("outside the JS heap");
    expect(m.nonHeapBytes).toBe(warnAt + 10 * MB - 60 * MB);
    expect(isOomApproaching(40 * MB, budget)).toBe(false);
  });
  it("warns at 75% heap and tolerates missing telemetry", () => {
    expect(assessMemory({ heapUsed: 400 * MB, heapTotal: 420 * MB, rss: null, heapBudget: budget }).level).toBe("warn");
    expect(assessMemory({ heapUsed: null, heapTotal: null, rss: null, heapBudget: budget })).toMatchObject({ level: "ok", rssPercent: null });
  });
  it("scales the RSS warning with the budget (strict preset warns sooner)", () => {
    expect(rssWarnBytes(256 * MB)).toBeLessThan(rssWarnBytes(2048 * MB));
  });
});
