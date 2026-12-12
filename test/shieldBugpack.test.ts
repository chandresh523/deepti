import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getVersion: () => "0" }, BrowserView: class {} }));

import { captureCdpEvents, createLogs } from "../src/main/tabEvents";
import { createBugpack } from "../src/main/tabInteractions";
import { newTab } from "../src/main/tabLimits";

type Handler = (event: unknown, method: string, params: unknown) => void;
const caps = { platform: "darwin", osHardMemoryCap: false, osCpuAffinity: false, notes: [] } as never;

function harness(shieldBlocked: (url: string | undefined) => boolean) {
  let handler: Handler = () => undefined;
  const contents = { debugger: { on: (_: string, h: Handler) => { handler = h; } }, getURL: () => "https://app.example/" };
  const logs = createLogs();
  captureCdpEvents(contents as never, logs, () => undefined, () => undefined, shieldBlocked);
  const request = (requestId: string, url: string) => handler({}, "Network.requestWillBeSent", { requestId, request: { url, method: "GET" } });
  const fail = (requestId: string, errorText: string) => handler({}, "Network.loadingFailed", { requestId, timestamp: 1, errorText, type: "Script" });
  return { logs, request, fail, status: (requestId: string, url: string, status: number) => handler({}, "Network.responseReceived", { requestId, type: "XHR", response: { url, status } }) };
}

describe("Shield-blocked requests stay out of the app's failures", () => {
  it("files a Shield block under blockedByShield, not networkErrors", () => {
    const h = harness((u) => u === "https://ads.tracker.net/a.js");
    h.request("1", "https://ads.tracker.net/a.js");
    h.fail("1", "net::ERR_BLOCKED_BY_CLIENT");
    expect(h.logs.networkErrors).toEqual([]);
    expect(h.logs.shieldBlocked).toHaveLength(1);
    expect(h.logs.shieldBlocked[0]).toMatchObject({ url: "https://ads.tracker.net/a.js", blockedByShield: true, method: "GET" });
  });
  it("real failures are still reported", () => {
    const h = harness(() => false);
    h.request("1", "https://api.app.example/data");
    h.fail("1", "net::ERR_CONNECTION_REFUSED");
    h.request("2", "https://api.app.example/x");
    h.status("2", "https://api.app.example/x", 500);
    expect(h.logs.networkErrors.map((e) => [e.status, e.failure])).toEqual([[null, "net::ERR_CONNECTION_REFUSED"], [500, null]]);
    expect(h.logs.shieldBlocked).toEqual([]);
  });
  it("a 'blocked by client' failure Shield did NOT cause (extension, policy) is still the app's problem", () => {
    const h = harness(() => false);
    h.request("1", "https://api.app.example/data");
    h.fail("1", "net::ERR_BLOCKED_BY_CLIENT");
    expect(h.logs.networkErrors).toHaveLength(1);
  });
  it("a Shield-blocked URL that then fails for another reason is not hidden", () => {
    const h = harness(() => true);
    h.request("1", "https://ads.tracker.net/a.js");
    h.fail("1", "net::ERR_NAME_NOT_RESOLVED");
    expect(h.logs.networkErrors).toHaveLength(1);
  });
  it("works without a Shield (default callback)", () => {
    let handler: Handler = () => undefined;
    const contents = { debugger: { on: (_: string, h: Handler) => { handler = h; } }, getURL: () => "x" };
    const logs = createLogs();
    captureCdpEvents(contents as never, logs, () => undefined, () => undefined);
    handler({}, "Network.loadingFailed", { requestId: "9", timestamp: 1, errorText: "net::ERR_BLOCKED_BY_CLIENT" });
    expect(logs.networkErrors).toHaveLength(1);
  });
  it("Bugpacks only carry real failures", () => {
    const h = harness((u) => u?.includes("tracker") ?? false);
    h.request("1", "https://ads.tracker.net/a.js"); h.fail("1", "net::ERR_BLOCKED_BY_CLIENT");
    h.request("2", "https://api.app.example/data"); h.fail("2", "net::ERR_CONNECTION_REFUSED");
    const tab = newTab("tab-1", caps);
    tab.logs = h.logs;
    const view = { webContents: { getURL: () => "https://app.example/", getTitle: () => "App", getOSProcessId: () => 1 } };
    createBugpack(tab, view as never, "Buy", "clicked");
    const pack = tab.bugpacks[0] as { networkErrors: { url: string }[] };
    expect(pack.networkErrors.map((e) => e.url)).toEqual(["https://api.app.example/data"]);
    expect(JSON.stringify(pack)).not.toContain("tracker.net");
  });
});
