import { describe, expect, it } from "vitest";
import { diffViews, renderMarkdown, shapeAgentView } from "../src/cdp/agentViewFormat";
import type { AgentNode, AgentView } from "../src/domain/types";

const node = (ref: string, role: string, name: string, backendNodeId: number, properties = {}): AgentNode => ({
  ref, role, name, ignored: false, bbox: null, backendNodeId, properties, children: [],
});
const view = (nodes: AgentNode[], url = "https://x.test/", extra: Partial<AgentView> = {}): AgentView => ({
  tabId: "tab-1", url, title: "T", capturedAt: new Date().toISOString(), viewport: { x: 0, y: 0, width: 1, height: 1 },
  nodes, markdown: "FULL", estimatedTokens: 1, cache: { generation: 0, hit: false }, ...extra,
});

describe("agent view diff", () => {
  const a = node("@button-1", "button", "Save", 1);
  const b = node("@link-1", "link", "Home", 2);
  const c = node("@textbox-1", "textbox", "Search", 3, { value: "" });

  it("reports added, removed and changed nodes by identity, not by ref", () => {
    const before = view([a, b, c]);
    // a new button is inserted first: every later @button ref shifts, but nothing else changed
    const inserted = node("@button-1", "button", "New", 9);
    const after = view([inserted, { ...a, ref: "@button-2" }, b, { ...c, properties: { value: "hi" } }]);
    const d = diffViews(before, after);
    expect(d.added.map((n) => n.name)).toEqual(["New"]);
    expect(d.removed).toEqual([]);
    expect(d.changed.map((x) => x.ref)).toEqual(["@textbox-1"]);
    expect(d.refsRenumbered).toBe(1);
    expect(d.unchanged).toBe(2);
  });

  it("returns a small markdown diff and keeps the baseline", () => {
    const before = view([a, b]);
    const after = view([a], "https://x.test/", { capturedAt: new Date(Date.now() + 5000).toISOString() });
    const { response, baseline } = shapeAgentView(after, before, { diff: true });
    expect(response.nodes).toBeUndefined();
    expect(response.markdown).toContain("-1 removed");
    expect(response.markdown).toContain("Home");
    expect(baseline).toBe(after);
  });

  it("falls back to the full view with no baseline or after navigation", () => {
    const fresh = shapeAgentView(view([a]), null, { diff: true });
    expect(fresh.response.nodes).toHaveLength(1);
    expect(fresh.response.diffBaseline).toHaveProperty("reason");
    const moved = shapeAgentView(view([a], "https://y.test/"), view([a]), { diff: true });
    expect(moved.response.diffBaseline).toHaveProperty("reason");
  });

  it("does not move the baseline when track is false", () => {
    expect(shapeAgentView(view([a]), view([b]), { track: false }).baseline).toBeNull();
  });
});

describe("compactChrome", () => {
  const nav = [1, 2, 3, 4].map((i) => node(`@link-${i}`, "link", `Item ${i}`, 10 + i));
  const body = node("@button-1", "button", "Post", 99);
  const chrome = [{ role: "navigation", name: "Primary", interactiveCount: 4, samples: ["Item 1", "Item 2"], backendNodeIds: [11, 12, 13, 14] }];

  it("collapses landmark links in markdown but keeps nodes for search and clicks", () => {
    const v = view([...nav, body], "https://x.test/", { chrome });
    const { response } = shapeAgentView(v, null, { compactChrome: true });
    expect(response.markdown).toContain("Page chrome (collapsed");
    expect(response.markdown).toContain("navigation \"Primary\": 4 controls");
    expect(response.markdown).not.toContain("@link-3");
    expect(response.markdown).toContain("@button-1");
    expect(response.nodes).toHaveLength(5);
    expect(renderMarkdown(v.nodes, v.url, v.title)).toContain("@link-3");
  });
});
