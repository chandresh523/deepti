import { describe, expect, it } from "vitest";
import { buildAppMemory, describeStep, orderedSteps, type MemoryInput } from "../src/domain/appMemory";
import type { Workflow } from "../src/domain/workflow";

const node = (id: string, kind: string, op: string, params: Record<string, string>, label = "") => ({ id, kind, op, params, label, x: 0, y: 0 }) as Workflow["nodes"][number];
const login: Workflow = {
  version: 1, name: "Log in",
  nodes: [
    node("c", "browser", "click", { text: "Sign in" }),
    node("a", "browser", "navigate", { url: "http://localhost:3000/login" }),
    node("b", "browser", "type", { text: "Email", value: "${TEST_EMAIL}" }),
    node("p", "browser", "type", { text: "Password", value: "hunter2", submit: "true" }),
  ],
  edges: [{ from: "a", to: "b" }, { from: "b", to: "p" }, { from: "p", to: "c" }],
};
const base: MemoryInput = {
  project: { name: "shop", root: "/w/shop", devUrl: "http://localhost:3000", running: true, stack: "node (npm run dev)" },
  flows: [{ slug: "log-in", workflow: login }, { slug: "checkout", workflow: { version: 1, name: "Checkout", nodes: [node("n", "browser", "navigate", { url: "http://localhost:3000/cart" })], edges: [] } }],
  routes: [{ label: "POST /api/orders", path: "server/orders.ts", line: 12 }],
  pages: [{ label: "localhost:3000/cart", at: 1_000 }],
  recentErrors: [{ label: "POST /api/orders → 500", at: 1_000 }],
  notes: [], fixtures: [{ name: "Checkout", slug: "checkout", entries: 3 }],
  verifications: [{
    flow: "Checkout", slug: "checkout", status: "fail", reason: "", changedFiles: ["src/Cart.tsx"], at: 1_000, ms: 1, mocked: false,
    failedStep: { id: "n", label: "Pay", error: "Could not find “Pay”" }, routes: [], components: [], failingRequests: [], consoleErrors: [],
  }],
  checkpoints: [{ label: "Before AI: fix cart", createdAt: 1_000 }],
  now: 1_000 + 5 * 60_000,
};

describe("App Memory", () => {
  it("orders steps along the edges", () => {
    expect(orderedSteps(login).map((n) => n.id)).toEqual(["a", "b", "p", "c"]);
  });

  it("never shows a typed literal, only env names", () => {
    expect(describeStep(login.nodes[2]!)).toBe("type ${TEST_EMAIL} into “Email”");
    expect(describeStep(login.nodes[3]!)).toBe("type <typed text> into “Password” and press Enter");
  });

  it("builds a brief with login steps, routes, breakages and fixtures", () => {
    const md = buildAppMemory(base);
    expect(md).not.toContain("hunter2");
    for (const s of [
      "# App Memory: shop", "http://localhost:3000 (running now)", "## How to log in", "1. open http://localhost:3000/login",
      "“Checkout”: open http://localhost:3000/cart", "API POST /api/orders (server/orders.ts:12)",
      "Flow “Checkout” (5 min ago): step “Pay”", "Request POST /api/orders → 500", 'browser_network_mock {"fixture": "checkout"}',
      "Before AI: fix cart",
    ]) expect(md).toContain(s);
  });

  it("says what to do when nothing is known yet", () => {
    const md = buildAppMemory({ ...base, project: { ...base.project, devUrl: null, running: false }, flows: [], routes: [], pages: [], recentErrors: [], verifications: [], fixtures: [], checkpoints: [] });
    expect(md).toContain("No login flow is saved yet");
    expect(md).toContain("not been indexed");
    expect(md).toContain("Nothing recorded");
  });
});
