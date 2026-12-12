import { describe, expect, it } from "vitest";
import { redactBody, redactHeaders, redactUrl, truncate } from "../src/domain/redact";
import { buildBugpackReport, formatBugpackMarkdown, groupConsole, BugpackInput } from "../src/domain/bugpack";
import type { ConsoleRecord, NetworkErrorRecord } from "../src/domain/types";

describe("redaction", () => {
  it("masks credential headers but keeps useful ones, truncating long values", () => {
    const out = redactHeaders({
      Authorization: "Bearer abc", Cookie: "sid=1", "X-Api-Key": "k", "x-custom-token": "t",
      "Content-Type": "application/json", Accept: "x".repeat(500),
    });
    expect(out.authorization).toBe("[redacted]");
    expect(out.cookie).toBe("[redacted]");
    expect(out["x-api-key"]).toBe("[redacted]");
    expect(out["x-custom-token"]).toBe("[redacted]");
    expect(out["content-type"]).toBe("application/json");
    expect(out.accept.length).toBeLessThan(160);
  });
  it("masks token-like query params and credentials in URLs", () => {
    const u = redactUrl("https://user:pw@api.test/v1/x?q=cats&access_token=SECRET&sig=abc&page=2");
    expect(u).not.toContain("SECRET");
    expect(u).not.toContain("user:pw");
    expect(u).not.toContain("sig=abc");
    expect(u).toContain("q=cats");
    expect(u).toContain("page=2");
    expect(redactUrl("data:text/html,<h1>x</h1>")).toBe("data:…");
    expect(redactUrl("not a url ?token=zzz")).not.toContain("zzz");
  });
  it("masks secrets in bodies and truncates", () => {
    const body = redactBody('{"user":"a","password":"hunter2","note":"ok"} Bearer abc.def password=zzz', 400) ?? "";
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("abc.def");
    expect(body).not.toContain("zzz");
    expect(body).toContain('"user":"a"');
    expect(redactBody(undefined)).toBeUndefined();
    expect(truncate("x".repeat(50), 10)).toContain("(+40 chars)");
  });
});

const net = (over: Partial<NetworkErrorRecord>): NetworkErrorRecord => ({
  requestId: "1", timestamp: 1, url: "https://x.test/a", method: "GET", status: 404, failure: null, resourceType: "XHR", ...over,
});
const con = (level: ConsoleRecord["level"], text: string): ConsoleRecord => ({
  sequence: 0, timestamp: 1, level, text, stackTrace: ["https://x.test/app.js:10"], url: "https://x.test/",
});
const input = (over: Partial<BugpackInput> = {}): BugpackInput => ({
  generatedAt: "2026-12-11T00:00:00.000Z",
  tab: { id: "tab-2", url: "https://x.test/", title: "X" },
  network: [net({}), net({ status: null, failure: "net::ERR_FAILED", corsError: "MissingAllowOriginHeader", method: "POST", requestHeaders: { "content-type": "application/json" }, postData: '{"a":1}' })],
  console: [con("error", "TypeError: boom"), con("error", "TypeError: boom"), con("debug", "noise"), con("warning", "deprecated")],
  warnings: ["#glow: 3 layered box-shadows"],
  agentView: { url: "https://x.test/", title: "X", estimatedTokens: 120, markdown: "## Actions\n- @button-1 button: \"Go\"" },
  memory: { jsHeapUsedBytes: 40 * 1048576, rssBytes: 300 * 1048576, memoryLimitBytes: 512 * 1048576, note: null },
  ...over,
});

describe("bugpack report", () => {
  it("collapses repeated console problems and drops debug noise", () => {
    const g = groupConsole(input().console);
    expect(g).toHaveLength(2);
    expect(g[0]).toMatchObject({ level: "error", count: 2 });
  });
  it("renders one markdown report with every section", () => {
    const md = formatBugpackMarkdown(input());
    for (const heading of ["# Bugpack — X", "## Failed network requests", "## Console errors & warnings", "## DOM / layout warnings", "## Memory", "## Page state (compact agent view)"]) {
      expect(md).toContain(heading);
    }
    expect(md).toContain("- 404 GET https://x.test/a (XHR)");
    expect(md).toContain("FAILED POST");
    expect(md).toContain("CORS: MissingAllowOriginHeader");
    expect(md).toContain('request body: {"a":1}');
    expect(md).toContain("×2 TypeError: boom");
    expect(md).toContain("#glow: 3 layered box-shadows");
    expect(md).toContain("JS heap 40 MB of 512 MB budget · OS process 300 MB");
  });
  it("says None for empty sections and keeps JSON in step", () => {
    const empty = input({ network: [], console: [], warnings: [], agentView: null });
    const md = formatBugpackMarkdown(empty);
    expect(md.match(/None\./gu)).toHaveLength(3);
    expect(md).not.toContain("Page state");
    const json = buildBugpackReport(input());
    expect(json).toMatchObject({ schema: "agent-browser.bugpack.report", summary: { failedRequests: 2, consoleProblems: 2, warnings: 1 } });
  });
  it("caps the number of listed requests", () => {
    const many = Array.from({ length: 40 }, (_, i) => net({ requestId: String(i), url: `https://x.test/${i}` }));
    const r = buildBugpackReport(input({ network: many }));
    expect(r.network).toHaveLength(15);
    expect(r.summary.failedRequests).toBe(40);
    expect(r.network.at(-1)?.url).toContain("/39");
  });
});
