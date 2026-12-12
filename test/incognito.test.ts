import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, BrowserView: class {} }));

import { IncognitoGroups, incognitoPartition, isIncognitoPartition, SHARED_PARTITION } from "../src/domain/incognito";
import { newTab } from "../src/main/tabLimits";

const caps = { platform: "darwin", osHardMemoryCap: false, osCpuAffinity: false, notes: [] } as never;

describe("incognito partitions", () => {
  it("are never persistent: no persist: prefix, so Electron keeps them in memory", () => {
    for (const id of ["tab-1", "tab-27", "tab-9999"]) {
      const p = incognitoPartition(id);
      expect(p).toBe(`incognito-${id}`);
      expect(p.startsWith("persist:")).toBe(false);
      expect(isIncognitoPartition(p)).toBe(true);
    }
  });
  it("the shared profile is persistent and is not incognito", () => {
    expect(SHARED_PARTITION.startsWith("persist:")).toBe(true);
    expect(isIncognitoPartition(SHARED_PARTITION)).toBe(false);
    expect(isIncognitoPartition("persist:incognito-tab-1")).toBe(false);
    expect(isIncognitoPartition("")).toBe(false);
  });
});

describe("incognito tab state", () => {
  it("a normal tab uses the persistent profile", () => {
    const tab = newTab("tab-1", caps);
    expect(tab.incognito).toBe(false);
    expect(tab.partition).toBe("persist:agent-browser");
  });
  it("an incognito tab carries a non-persistent partition and starts with empty logs", () => {
    const tab = newTab("tab-2", caps, { incognito: true, partition: incognitoPartition("tab-2") });
    expect(tab.incognito).toBe(true);
    expect(tab.partition.startsWith("persist:")).toBe(false);
    expect(tab.logs).toMatchObject({ console: [], networkErrors: [], shieldBlocked: [] });
    expect(tab.shield).toMatchObject({ filters: 0, learned: 0, params: 0 });
  });
  it("tabs do not share logs or shield counters", () => {
    const a = newTab("tab-3", caps), b = newTab("tab-4", caps);
    a.shield.filters = 5;
    a.logs.console.push({ sequence: 0, timestamp: 1, level: "info", text: "x", stackTrace: [], url: null });
    expect(b.shield.filters).toBe(0);
    expect(b.logs.console).toEqual([]);
  });
});

describe("IncognitoGroups", () => {
  it("wipes a partition only when its last tab closes", () => {
    const g = new IncognitoGroups();
    g.join("incognito-tab-2");
    g.join("incognito-tab-2"); // a link opened from the first tab joins the same dark room
    g.join("incognito-tab-7");
    expect(g.size).toBe(2);
    expect(g.leave("incognito-tab-2")).toBe(false);
    expect(g.leave("incognito-tab-2")).toBe(true);
    expect(g.partitions()).toEqual(["incognito-tab-7"]);
    expect(g.leave("incognito-tab-7")).toBe(true);
    expect(g.size).toBe(0);
  });
  it("leaving an unknown partition reports it as empty (safe to wipe)", () => {
    expect(new IncognitoGroups().leave("incognito-x")).toBe(true);
  });
});
