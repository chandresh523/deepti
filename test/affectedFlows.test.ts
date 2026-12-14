import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { feedbackMarkdown, isBackgroundSafe, isWatchable, pickFlows, routeMatches, tokens, type VerificationResult } from "../src/domain/affectedFlows";
import type { Workflow } from "../src/domain/workflow";
import { historyFile, readHistory } from "../src/main/backgroundVerifier";

const flow = (name: string, url: string, extra: Workflow["nodes"] = []): Workflow => ({
  version: 1, name, edges: [],
  nodes: [{ id: "n1", kind: "browser", op: "navigate", label: "Open page", params: { url }, x: 0, y: 0 } as Workflow["nodes"][number], ...extra],
});
const flows = [
  { slug: "checkout", workflow: flow("Checkout", "http://localhost:3000/checkout") },
  { slug: "login", workflow: flow("Login", "http://localhost:3000/login") },
  { slug: "profile", workflow: flow("Profile", "http://localhost:3000/users/42") },
];

describe("isWatchable", () => {
  it("watches sources and skips build output, deps and secrets", () => {
    expect(isWatchable("src/pages/Checkout.tsx")).toBe(true);
    expect(isWatchable("styles/site.css")).toBe(true);
    for (const p of ["node_modules/x/index.js", ".git/HEAD", "dist/app.js", ".next/server.js", ".env", ".env.local", "src/logo.png", ".agent-browser/fixtures/x.json"]) {
      expect(isWatchable(p)).toBe(false);
    }
  });
});

describe("tokens", () => {
  it("splits camelCase and paths and drops noise", () => {
    expect([...tokens("src/components/CheckoutForm.tsx")]).toEqual(["checkout", "form"]);
    expect([...tokens("/users/42/settings")]).toEqual(expect.arrayContaining(["users", "user", "settings"]));
  });
});

describe("routeMatches", () => {
  it("understands :param and [param] patterns", () => {
    expect(routeMatches("/users/:id", "/users/42")).toBe(true);
    expect(routeMatches("/users/[id]", "/users/42")).toBe(true);
    expect(routeMatches("/users/:id", "/users/42/edit")).toBe(false);
    expect(routeMatches("/api/items", "/api/items/")).toBe(true);
  });
});

describe("pickFlows", () => {
  it("runs every flow for a shared file", () => {
    expect(pickFlows(["src/app/layout.tsx"], flows).map((p) => p.slug).sort()).toEqual(["checkout", "login", "profile"]);
    expect(pickFlows(["src/globals.css"], flows)).toHaveLength(3);
  });
  it("matches a file to flows by name", () => {
    const picks = pickFlows(["src/pages/CheckoutForm.tsx"], flows);
    expect(picks.map((p) => p.slug)).toEqual(["checkout"]);
    expect(picks[0]!.reason).toMatch(/checkout/);
  });
  it("prefers an API route the flow calls, via its fixture", () => {
    const routes = [{ method: "GET", path: "/api/me", file: "server/account.ts" }];
    const picks = pickFlows(["server/account.ts"], flows, routes, new Map([["profile", ["/api/me"]]]));
    expect(picks).toEqual([{ slug: "profile", reason: expect.stringContaining("GET /api/me") }]);
  });
  it("ignores unrelated and unwatchable files", () => {
    expect(pickFlows(["README.png", "node_modules/a.js"], flows)).toEqual([]);
    expect(pickFlows(["src/billing/invoice.ts"], flows)).toEqual([]);
  });
});

describe("isBackgroundSafe", () => {
  it("refuses flows that need a person", () => {
    expect(isBackgroundSafe(flow("ok", "http://localhost/")).safe).toBe(true);
    const shell = flow("x", "http://localhost/", [{ id: "s", kind: "shell", op: "run", label: "deploy", params: { command: "rm -rf /" } } as Workflow["nodes"][number]]);
    expect(isBackgroundSafe(shell)).toEqual({ safe: false, reason: expect.stringContaining("shell.run") });
  });
});

it("writes agent feedback with step, routes, components and payload", () => {
  const r: VerificationResult = {
    flow: "Checkout", slug: "checkout", status: "fail", reason: "r", changedFiles: ["src/pages/CheckoutForm.tsx"], at: 0, ms: 10, mocked: true,
    failedStep: { id: "n2", label: "Pay", error: "Could not find “Pay”", url: "http://localhost:3000/checkout" },
    routes: [{ method: "POST", path: "/api/orders", file: "server/orders.ts" }],
    components: [{ name: "CheckoutForm", file: "src/pages/CheckoutForm.tsx", line: 12 }],
    failingRequests: [{ method: "POST", url: "http://localhost:3000/api/orders", status: 422, failure: null, postData: '{"qty":0}' }],
    consoleErrors: ["TypeError: x is undefined"],
  };
  const md = feedbackMarkdown(r);
  for (const s of ["FAILED", "Pay", "POST /api/orders (server/orders.ts)", "CheckoutForm (src/pages/CheckoutForm.tsx:12)", '{"qty":0}', "→ 422", "TypeError", "mocked"]) expect(md).toContain(s);
});

it("reads verification history privately per project", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "vh-"));
  expect(readHistory("/p", home)).toEqual([]);
  const file = historyFile("/p", home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify([{ flow: "a" }]));
  expect(readHistory("/p", home)).toEqual([{ flow: "a" }]);
  expect(historyFile("/q", home)).not.toBe(file);
});
