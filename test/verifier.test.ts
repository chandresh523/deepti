import { describe, expect, it } from "vitest";
import type { ConsoleRecord, NetworkErrorRecord } from "../src/domain/types";
import { clampOptions, evaluate, isConsoleFailure, isNetworkFailure, Verifier, type DomMetrics, type Observation, type VerifyDeps } from "../src/main/verifier";

const clean: Observation = { settled: true, loadError: null, consoleErrors: [], networkFailures: [], cls: 0.01, dom: { nodeCount: 400, maxDepth: 12 } };
const con = (level: ConsoleRecord["level"], text: string): ConsoleRecord => ({ sequence: 0, timestamp: 1, level, text, stackTrace: [], url: "http://localhost:3000/" });
const net = (o: Partial<NetworkErrorRecord & { blockedByShield?: boolean }>): NetworkErrorRecord => ({
  requestId: "r", timestamp: 1, url: "http://localhost:3000/api", method: "GET", status: null, failure: null, resourceType: "XHR", ...o,
} as NetworkErrorRecord);

describe("evaluate", () => {
  it("passes a clean page", () => {
    const r = evaluate(clean, null);
    expect(r.verdict).toBe("PASS");
    expect(r.reasons).toEqual([]);
    expect(r.summary).toMatch(/^PASS/u);
    expect(r.checks).toMatchObject({ settled: true, consoleErrors: 0, networkFailures: 0, cls: 0.01, domNodes: 400 });
  });

  it("is deterministic: the same observation always gives the same receipt", () => {
    const obs = { ...clean, consoleErrors: ["TypeError: x is undefined", "TypeError: x is undefined"], cls: 0.4 };
    expect(JSON.stringify(evaluate(obs, null))).toBe(JSON.stringify(evaluate(structuredClone(obs), null)));
  });

  it("fails on new console errors (deduplicated) and says what they were", () => {
    const r = evaluate({ ...clean, consoleErrors: ["Boom", "Boom", "Other"] }, null);
    expect(r.verdict).toBe("REGRESSION");
    expect(r.reasons).toEqual(["Console error: Boom", "Console error: Other"]);
    expect(r.checks.consoleErrors).toBe(2);
    expect(r.summary).toBe("REGRESSION: Console error: Boom (+1 more)");
  });

  it("fails on failed requests with their status or failure", () => {
    const r = evaluate({ ...clean, networkFailures: [{ method: "POST", url: "http://localhost:3000/api/save", status: 500, failure: null }, { method: "GET", url: "http://localhost:3000/a.js", status: null, failure: "net::ERR_CONNECTION_REFUSED" }] }, null);
    expect(r.verdict).toBe("REGRESSION");
    expect(r.reasons[0]).toBe("Request failed: POST http://localhost:3000/api/save → 500");
    expect(r.reasons[1]).toContain("net::ERR_CONNECTION_REFUSED");
  });

  it("fails when the page never settles or loads incompletely", () => {
    expect(evaluate({ ...clean, settled: false }, null).reasons[0]).toMatch(/did not settle/u);
    expect(evaluate({ ...clean, loadError: 'The page finished loading in state "interactive", not "complete".' }, null).verdict).toBe("REGRESSION");
  });

  it("applies the CLS limit, but only when the edit made it worse", () => {
    expect(evaluate({ ...clean, cls: 0.25 }, null).verdict).toBe("REGRESSION");
    expect(evaluate({ ...clean, cls: 0.1 }, null).verdict).toBe("PASS");
    expect(evaluate({ ...clean, cls: 0.25 }, { dom: null, cls: 0.24 }).verdict).toBe("PASS");
    expect(evaluate({ ...clean, cls: 0.3 }, { dom: null, cls: 0.1 }).verdict).toBe("REGRESSION");
    const unmeasured = evaluate({ ...clean, cls: null }, null);
    expect(unmeasured.verdict).toBe("PASS");
    expect(unmeasured.notes[0]).toMatch(/CLS/u);
  });

  it("does not blame an edit for a page that was already heavy, but does when the edit made it heavier", () => {
    const heavy: DomMetrics = { nodeCount: 3000, maxDepth: 40 };
    expect(evaluate({ ...clean, dom: heavy }, { dom: heavy, cls: null }).verdict).toBe("PASS");
    expect(evaluate({ ...clean, dom: { nodeCount: 3500, maxDepth: 40 } }, { dom: heavy, cls: null }).reasons[0]).toMatch(/3500 nodes/u);
    expect(evaluate({ ...clean, dom: { nodeCount: 3000, maxDepth: 45 } }, { dom: heavy, cls: null }).reasons[0]).toMatch(/45 levels/u);
    expect(evaluate({ ...clean, dom: heavy }, null).verdict).toBe("REGRESSION");
    expect(evaluate({ ...clean, dom: null }, null).notes[0]).toMatch(/DOM/u);
  });

  it("caps how many reasons it reports", () => {
    const r = evaluate({ ...clean, settled: false, consoleErrors: ["a", "b", "c", "d", "e", "f"], cls: 0.9, networkFailures: Array.from({ length: 9 }, (_, i) => ({ method: "GET", url: `http://x/${i}`, status: 404, failure: null })), dom: { nodeCount: 9000, maxDepth: 90 } }, null);
    expect(r.reasons.length).toBeLessThanOrEqual(8);
  });
});

describe("classifying records", () => {
  it("counts errors and exceptions, not warnings or logs", () => {
    expect(["error", "exception"].every((l) => isConsoleFailure({ level: l as ConsoleRecord["level"] }))).toBe(true);
    expect(["warning", "info", "debug"].some((l) => isConsoleFailure({ level: l as ConsoleRecord["level"] }))).toBe(false);
  });

  it("ignores Shield-blocked requests and favicon noise, counts real failures", () => {
    expect(isNetworkFailure(net({ failure: "net::ERR_BLOCKED_BY_CLIENT", blockedByShield: true } as never))).toBe(false);
    expect(isNetworkFailure(net({ status: 404, url: "http://localhost:3000/favicon.ico" }))).toBe(false);
    expect(isNetworkFailure(net({ status: 404 }))).toBe(true);
    expect(isNetworkFailure(net({ status: 500 }))).toBe(true);
    expect(isNetworkFailure(net({ failure: "net::ERR_FAILED" }))).toBe(true);
    expect(isNetworkFailure(net({ status: 304 }))).toBe(false);
  });

  it("clamps options", () => {
    expect(clampOptions(undefined)).toEqual({ reload: true, quietMs: 600, maxWaitMs: 10000, clsWindowMs: 1200 });
    expect(clampOptions({ reload: false, quietMs: 1, maxWaitMs: 1e9, clsWindowMs: -5 })).toEqual({ reload: false, quietMs: 100, maxWaitMs: 30000, clsWindowMs: 0 });
    expect(clampOptions({ quietMs: "x" as never }).quietMs).toBe(600);
  });
});

// A fake clock and page so the settle loop is exact and instant.
function fakePage() {
  let t = 0;
  const logs = { console: [con("error", "old failure")], networkErrors: [] as NetworkErrorRecord[] };
  const s = { loadingUntil: 0, ready: "complete", reloads: 0, dom: { nodeCount: 300, maxDepth: 10 } as DomMetrics | null, cls: 0.0 as number | null, onReload: () => undefined as void };
  const deps: VerifyDeps = {
    logs: () => logs,
    loading: () => t < s.loadingUntil,
    reload: async () => { s.reloads += 1; s.loadingUntil = t + 300; s.onReload(); },
    readyState: async () => s.ready,
    dom: async () => s.dom,
    cls: async () => s.cls,
    sleep: async (ms) => { t += ms; },
    now: () => t,
  };
  return { logs, s, deps, clock: () => t };
}

describe("Verifier", () => {
  it("passes when a reload produces nothing new, ignoring what was already broken", async () => {
    const p = fakePage();
    const r = await new Verifier(p.deps).verify("t1");
    expect(p.s.reloads).toBe(1);
    expect(r.verdict).toBe("PASS");
    expect(r.checks.consoleErrors).toBe(0);
  });

  it("reports a regression when the reload logs a new error and a failed request", async () => {
    const p = fakePage();
    p.s.onReload = () => { p.logs.console.push(con("error", "ReferenceError: foo is not defined")); p.logs.networkErrors.push(net({ status: 500 })); };
    const r = await new Verifier(p.deps).verify("t1");
    expect(r.verdict).toBe("REGRESSION");
    expect(r.reasons).toContain("Console error: ReferenceError: foo is not defined");
    expect(r.reasons.some((x) => x.startsWith("Request failed"))).toBe(true);
    expect(r.checks.consoleErrors).toBe(1);
  });

  it("ignores warnings and Shield-blocked requests that arrive during the reload", async () => {
    const p = fakePage();
    p.s.onReload = () => { p.logs.console.push(con("warning", "deprecated")); p.logs.networkErrors.push(net({ failure: "net::ERR_BLOCKED_BY_CLIENT", blockedByShield: true } as never)); };
    expect((await new Verifier(p.deps).verify("t1")).verdict).toBe("PASS");
  });

  it("without a reload, judges what was logged since the last mark", async () => {
    const p = fakePage();
    const v = new Verifier(p.deps);
    await v.mark("t1");
    p.logs.console.push(con("exception", "Uncaught TypeError"));
    const r = await v.verify("t1", { reload: false });
    expect(p.s.reloads).toBe(0);
    expect(r.verdict).toBe("REGRESSION");
    expect(r.reasons[0]).toBe("Console error: Uncaught TypeError");
  });

  it("still sees new errors after a full ring buffer drops old records", async () => {
    const p = fakePage();
    p.logs.console.length = 0;
    for (let i = 0; i < 500; i++) p.logs.console.push(con("info", `m${i}`));
    p.s.onReload = () => { p.logs.console.shift(); p.logs.console.push(con("error", "late failure")); };
    const r = await new Verifier(p.deps).verify("t1");
    expect(r.reasons[0]).toBe("Console error: late failure");
  });

  it("waits through a slow load and late errors, and fails if it never settles", async () => {
    const p = fakePage();
    p.s.onReload = () => { p.s.loadingUntil = p.clock() + 2000; };
    expect((await new Verifier(p.deps).verify("t1", { quietMs: 300 })).verdict).toBe("PASS");
    expect(p.clock()).toBeGreaterThanOrEqual(2000);

    const stuck = fakePage();
    stuck.s.onReload = () => { stuck.s.loadingUntil = Number.POSITIVE_INFINITY; };
    const r = await new Verifier(stuck.deps).verify("t1", { maxWaitMs: 2000 });
    expect(r.verdict).toBe("REGRESSION");
    expect(r.reasons[0]).toMatch(/did not settle/u);
    expect(stuck.clock()).toBeLessThan(5000);
  });

  it("uses the pre-edit DOM as the baseline and survives measurement failures", async () => {
    const heavy = fakePage();
    heavy.s.dom = { nodeCount: 4000, maxDepth: 20 };
    expect((await new Verifier(heavy.deps).verify("t1")).verdict).toBe("PASS"); // same size before and after
    const grows = fakePage();
    grows.s.dom = { nodeCount: 2000, maxDepth: 10 };
    grows.s.onReload = () => { grows.s.dom = { nodeCount: 2600, maxDepth: 10 }; };
    expect((await new Verifier(grows.deps).verify("t1")).reasons[0]).toMatch(/2600 nodes.*was 2000/u);
    const broken = fakePage();
    broken.deps.dom = async () => { throw new Error("no debugger"); };
    broken.deps.cls = async () => { throw new Error("no tracing"); };
    const r = await new Verifier(broken.deps).verify("t1");
    expect(r.verdict).toBe("PASS");
    expect(r.notes.length).toBe(2);
  });
});
