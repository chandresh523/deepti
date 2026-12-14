import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { addExchange, emptyFixture } from "../src/domain/netFixtures";
import { buildReproBundle, minimalFlow, parseReproBundle, replay, type ReplayDriver } from "../src/domain/reproBundle";

const input = (over: Partial<Parameters<typeof buildReproBundle>[0]> = {}) => ({
  title: "Cart crashes", app: { name: "Deepti", version: "0.3.0" },
  page: { url: "http://localhost:3000/cart?token=abc", viewport: { width: 1000, height: 700 }, userAgent: "UA" },
  flow: null, fixture: null,
  storage: { origin: "http://localhost:3000", localStorage: { cart: '{"items":2}', auth: '{"access_token":"s3cret"}' }, sessionStorage: {} },
  dom: "<html></html>",
  console: [{ level: "error", text: "TypeError: items.map is not a function\n    at Cart (Cart.tsx:12)" }, { level: "info", text: "hi" }],
  network: [{ method: "GET", url: "http://localhost:3000/api/cart?session=x", status: 500, failure: null }],
  report: "# Bug", ...over,
});

describe("buildReproBundle", () => {
  it("redacts and records what reproduction must match", () => {
    const b = buildReproBundle(input({ now: 1 }));
    expect(b.page.url).toContain("token=[redacted]");
    expect(b.storage!.localStorage.auth).not.toContain("s3cret");
    expect(b.flow.nodes.map((n) => n.op)).toEqual(["navigate", "wait_settle", "assert_clean"]);
    expect(b.expect.consoleErrors).toEqual(["TypeError: items.map is not a function"]);
    expect(b.expect.failedRequests).toEqual(["GET /api/cart → 500"]);
    expect(parseReproBundle(JSON.parse(JSON.stringify(b))).expect).toEqual(b.expect);
  });
  it("rejects junk", () => {
    expect(() => parseReproBundle({ version: 9 })).toThrow(/version/);
    expect(() => parseReproBundle({ version: 1, flow: minimalFlow("http://x/") })).toThrow(/page URL/);
  });
});

const fakeDriver = (errors: string[], failing: string[] = [], clickFails = false): ReplayDriver & { visited: string[] } => {
  const visited: string[] = [];
  return {
    visited,
    navigate: async (u) => { visited.push(u); },
    click: async () => { if (clickFails) throw new Error("no such button\nstack"); },
    type: async () => undefined,
    settle: async () => undefined,
    consoleErrors: () => errors,
    failedRequests: () => failing,
  };
};

describe("replay", () => {
  const bundle = buildReproBundle(input());
  it("reproduces when a recorded console error happens again", async () => {
    const out = await replay(bundle, fakeDriver(["TypeError: items.map is not a function"]));
    expect(out.reproduced).toBe(true);
    expect(out.why).toMatch(/console/);
  });
  it("reports fixed when none of the failures happen", async () => {
    const out = await replay(bundle, fakeDriver([]));
    expect(out.reproduced).toBe(false);
    expect(out.steps.every((s) => s.ok)).toBe(true);
  });
  it("matches a recorded failing step and fills ${ENV} values", async () => {
    const flow = { ...minimalFlow("${BASE}/cart"), nodes: [...minimalFlow("${BASE}/cart").nodes, { id: "pay", kind: "browser" as const, op: "click", label: "Pay", params: { text: "Pay" }, x: 0, y: 0 }], edges: [...minimalFlow("x").edges, { from: "check", to: "pay" }] };
    const b = buildReproBundle(input({ flow, console: [], network: [], failedStep: { id: "pay", error: "x" } }));
    const d = fakeDriver([], [], true);
    const out = await replay(b, d, { BASE: "http://localhost:4000" });
    expect(d.visited).toEqual(["http://localhost:4000/cart"]);
    expect(out.reproduced).toBe(true);
    expect(out.steps.at(-1)).toMatchObject({ id: "pay", ok: false, error: "no such button" });
  });
  it("never runs shell or agent steps from a bundle", async () => {
    const flow = { version: 1 as const, name: "x", nodes: [{ id: "s", kind: "shell" as const, op: "run", label: "evil", params: { command: "rm -rf ~" }, x: 0, y: 0 }], edges: [] };
    const out = await replay(buildReproBundle(input({ flow })), fakeDriver([]));
    expect(out.steps[0]!.error).toMatch(/skipped/);
  });
});

const CHROME = ["/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));

describe.skipIf(!CHROME)("deepti-repro CLI in Chrome", () => {
  it("replays a bundle with frozen API responses and seeded storage", async () => {
    const server = http.createServer((req, res) => {
      res.setHeader("content-type", "text/html");
      // the page reads storage and the API; the real backend would say {items:[...]} but the bundle froze a bad answer
      res.end(`<!doctype html><script>
        const want = localStorage.getItem("cart");
        fetch("/api/cart").then((r) => r.json()).then((d) => { if (want) d.items.map((x) => x); });
      </script>`);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const fx = emptyFixture("cart");
      addExchange(fx, { method: "GET", url: `${base}/api/cart`, status: 200, headers: { "content-type": "application/json" }, mimeType: "application/json", body: Buffer.from('{"items":"oops"}') });
      const bundle = buildReproBundle(input({
        page: { url: `${base}/`, viewport: { width: 800, height: 600 }, userAgent: "" }, fixture: fx,
        storage: { origin: base, localStorage: { cart: "1" }, sessionStorage: {} },
        console: [{ level: "error", text: "TypeError: d.items.map is not a function" }], network: [],
      }));
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "repro-"));
      const file = path.join(dir, "bundle.json");
      fs.writeFileSync(file, JSON.stringify(bundle));
      const { main } = await import("../src/cli/repro");
      const logs: string[] = [];
      const orig = console.log;
      console.log = (...a: unknown[]) => { logs.push(a.join(" ")); };
      let code: number;
      try { code = await main([file, "--chrome", CHROME!]); } finally { console.log = orig; }
      expect(logs.join("\n")).toContain("REPRODUCED");
      expect(code).toBe(1);
    } finally { server.close(); }
  }, 60_000);
});
