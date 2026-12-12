import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeMessage, LspConnection, MessageParser } from "../src/main/lspClient";
import { findBinary, LspManager, normaliseCompletion, normaliseHover, type Diagnostic, type ServerSpec } from "../src/main/lspManager";
import { ProjectFiles } from "../src/main/projectFiles";

const fake = path.resolve(__dirname, "fixtures/fakeLsp.cjs");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 8000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error("timed out"); await sleep(20); } };

describe("Content-Length framing", () => {
  it("encodes with a byte length, not a character length", () => {
    const out = encodeMessage({ a: "ünï☃" }).toString("utf8");
    const body = JSON.stringify({ a: "ünï☃" });
    expect(out).toBe(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
    expect(Buffer.byteLength(body)).toBeGreaterThan(body.length);
  });

  it("parses several messages in one chunk and one message across many chunks", () => {
    const parser = new MessageParser();
    const a = encodeMessage({ id: 1, text: "ünï☃" }); const b = encodeMessage({ id: 2 });
    expect(parser.push(Buffer.concat([a, b]))).toEqual([{ id: 1, text: "ünï☃" }, { id: 2 }]);
    const whole = encodeMessage({ id: 3, text: "split ☃ me" });
    const got: unknown[] = [];
    for (let i = 0; i < whole.length; i += 3) got.push(...parser.push(whole.subarray(i, i + 3)));
    expect(got).toEqual([{ id: 3, text: "split ☃ me" }]);
  });

  it("ignores extra headers, survives bad headers and invalid JSON, and keeps going", () => {
    const parser = new MessageParser();
    const body = Buffer.from('{"ok":1}');
    const withType = Buffer.concat([Buffer.from(`Content-Type: application/vscode-jsonrpc; charset=utf-8\r\nContent-Length: ${body.length}\r\n\r\n`), body]);
    expect(parser.push(withType)).toEqual([{ ok: 1 }]);
    expect(parser.push(Buffer.from("Nonsense: 1\r\n\r\n"))).toEqual([]);
    const bad = Buffer.from("{nope");
    expect(parser.push(Buffer.concat([Buffer.from(`Content-Length: ${bad.length}\r\n\r\n`), bad, encodeMessage({ after: true })]))).toEqual([{ after: true }]);
    expect(parser.problems).toBeGreaterThanOrEqual(2);
    expect(parser.push(Buffer.from("Content-Length: 99999999999\r\n\r\n"))).toEqual([]);
  });

  it("drops junk that never forms a header instead of growing forever", () => {
    const parser = new MessageParser();
    expect(parser.push(Buffer.alloc(20000, 65))).toEqual([]);
    expect(parser.push(encodeMessage({ fine: 1 }))).toEqual([{ fine: 1 }]);
  });
});

describe("LspConnection", () => {
  it("matches responses to requests, answers server requests, emits notifications, and rejects on close or timeout", async () => {
    const stdin = new PassThrough(); const stdout = new PassThrough();
    const conn = new LspConnection({ stdin, stdout });
    const seen: unknown[] = []; stdin.on("data", (d: Buffer) => seen.push(...new MessageParser().push(d)));
    const notes: unknown[] = []; conn.on("notification", (n) => notes.push(n));
    const first = conn.request("a", { x: 1 }); const second = conn.request("b", {});
    await sleep(20);
    stdout.write(encodeMessage({ jsonrpc: "2.0", id: 2, result: "two" }));
    stdout.write(encodeMessage({ jsonrpc: "2.0", id: 1, error: { code: -1, message: "boom" } }));
    expect(await second).toBe("two");
    await expect(first).rejects.toThrow("boom");
    stdout.write(encodeMessage({ jsonrpc: "2.0", method: "textDocument/publishDiagnostics", params: { uri: "u" } }));
    stdout.write(encodeMessage({ jsonrpc: "2.0", id: "s1", method: "workspace/configuration", params: { items: [{}, {}, {}] } }));
    stdout.write(encodeMessage({ jsonrpc: "2.0", id: "s2", method: "weird/unknown", params: {} }));
    await sleep(30);
    expect(notes).toEqual([{ method: "textDocument/publishDiagnostics", params: { uri: "u" } }]);
    const replies = seen.filter((m) => (m as { id?: unknown }).id === "s1" || (m as { id?: unknown }).id === "s2") as Array<{ id: string; result?: unknown; error?: { code: number } }>;
    expect(replies.find((r) => r.id === "s1")?.result).toEqual([null, null, null]);
    expect(replies.find((r) => r.id === "s2")?.error?.code).toBe(-32601);
    const slow = conn.request("never", {}, 50);
    await expect(slow).rejects.toThrow("timed out");
    const inflight = conn.request("pending", {});
    stdout.end();
    await expect(inflight).rejects.toThrow(/closed/u);
    await expect(conn.request("after", {})).rejects.toThrow(/not running/u);
  });
});

describe("findBinary", () => {
  let dir: string;
  beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-lsp-"))); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });
  const exe = (file: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 }); };

  it("finds a binary on PATH, ignores non-executables, and returns null when absent", () => {
    exe(path.join(dir, "bin", "tool-ls"));
    fs.writeFileSync(path.join(dir, "bin", "plain"), "x", { mode: 0o644 });
    expect(findBinary(["tool-ls"], null, false, path.join(dir, "bin"))?.path).toBe(path.join(dir, "bin", "tool-ls"));
    expect(findBinary(["plain"], null, false, path.join(dir, "bin"))).toBeNull();
    expect(findBinary(["tool-ls"], null, false, "")).toBeNull();
    expect(findBinary(["tool-ls"], null, false, path.join(dir, "empty"))).toBeNull();
  });

  it("uses a project's own node_modules/.bin only when trusted", () => {
    const proj = path.join(dir, "proj");
    exe(path.join(proj, "node_modules", ".bin", "tool-ls"));
    expect(findBinary(["tool-ls"], proj, false, "")).toBeNull();
    expect(findBinary(["tool-ls"], proj, true, "")).toMatchObject({ local: true });
  });
});

describe("LspManager", () => {
  let dir: string; let bin: string; let files: ProjectFiles;
  const spec: ServerSpec = { id: "ts", name: "Fake", bins: ["fake-lsp"], args: [], ids: ["typescript"] };
  const diagnostics: Array<{ rel: string; list: Diagnostic[] }> = []; const statuses: string[] = [];
  const make = (pathEnv: string) => new LspManager({ specs: [spec], pathEnv, onDiagnostics: (rel, _s, list) => diagnostics.push({ rel, list }), onStatus: (s) => statuses.push(s[0]!.state) });

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-lspm-")));
    bin = path.join(dir, "bin"); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "fake-lsp"), `#!/usr/bin/env node\nrequire(${JSON.stringify(fake)});\n`, { mode: 0o755 });
    fs.mkdirSync(path.join(dir, "proj", "src"), { recursive: true });
    fs.writeFileSync(path.join(dir, "proj", "src", "a.ts"), "const a = 1;\n");
    files = new ProjectFiles(path.join(dir, "proj"));
    diagnostics.length = 0; statuses.length = 0;
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it("falls back gracefully when the server binary is missing", async () => {
    const m = make(path.join(dir, "nowhere"));
    await m.setProject(files);
    expect(await m.open("src/a.ts", 1, "const a = 1;")).toBe(false);
    expect(m.statuses()[0]).toMatchObject({ state: "unavailable" });
    expect(m.statuses()[0]!.detail).toMatch(/built-in/u);
    expect(await m.request("hover", "src/a.ts", 0, 1)).toBeNull();
    expect(await m.open("README.md", 1, "x")).toBe(false); // no server handles markdown
    await m.stopAll();
  });

  it("offers (but does not run) a project-local server until trusted", async () => {
    fs.mkdirSync(path.join(dir, "proj", "node_modules", ".bin"), { recursive: true });
    fs.writeFileSync(path.join(dir, "proj", "node_modules", ".bin", "fake-lsp"), `#!/usr/bin/env node\nrequire(${JSON.stringify(fake)});\n`, { mode: 0o755 });
    const m = make("");
    await m.setProject(files);
    expect(await m.open("src/a.ts", 1, "x")).toBe(false);
    expect(m.statuses()[0]!.state).toBe("untrusted");
    await m.trustLocal();
    expect(await m.open("src/a.ts", 1, "const a = 1;\n")).toBe(true);
    expect(m.statuses()[0]!.state).toBe("ready");
    await m.stopAll();
  });

  it("runs a real server: diagnostics, hover, completion, definition, change, close, and a clean shutdown", async () => {
    const m = make(bin);
    await m.setProject(files);
    expect(await m.open("src/a.ts", 1, "const a = 1;\n")).toBe(true);
    await until(() => diagnostics.length > 0);
    expect(diagnostics[0]).toMatchObject({ rel: "src/a.ts" });
    expect(diagnostics[0]!.list[0]).toMatchObject({ message: "fake problem ünï", severity: 1 });
    expect(statuses).toContain("ready");
    m.change("src/a.ts", 2, "const a = 22;\n");
    const hover = await m.request("hover", "src/a.ts", 4, 2) as { contents: string };
    expect(hover.contents).toBe("hover L4 cfg=true len=14");
    const completion = await m.request("completion", "src/a.ts", 0, 0) as { items: Array<{ label: string }> };
    expect(completion.items.map((i) => i.label)).toEqual(["alpha", "beta"]);
    const def = await m.request("definition", "src/a.ts", 0, 0) as Array<{ path: string; line: number }>;
    expect(def).toEqual([{ path: "src/a.ts", line: 2, character: 1, endLine: 2, endCharacter: 4 }]);
    m.close("src/a.ts");
    expect(diagnostics.at(-1)).toEqual({ rel: "src/a.ts", list: [] });
    const pid = (m as unknown as { live: Map<string, { child: { pid: number } }> }).live.get("ts")!.child.pid;
    await m.setProject(null);
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } });
    expect(m.statuses()[0]!.state).toBe("idle");
  });

  it("reports a server that crashes on start as failed and keeps the editor usable", async () => {
    fs.writeFileSync(path.join(bin, "fake-lsp"), "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    const m = make(bin);
    await m.setProject(files);
    expect(await m.open("src/a.ts", 1, "x")).toBe(false);
    expect(m.statuses()[0]!.state).toBe("failed");
    await m.stopAll();
  });

  it("cannot be pointed outside the project", async () => {
    const m = make(bin);
    await m.setProject(files);
    await expect(m.open("../outside.ts", 1, "x")).rejects.toThrow();
    await m.stopAll();
  });
});

describe("normalisers", () => {
  it("hover accepts strings, MarkedString arrays and MarkupContent, and drops empties", () => {
    expect(normaliseHover({ contents: "plain" })).toEqual({ contents: "plain" });
    expect(normaliseHover({ contents: [{ language: "ts", value: "const a: 1" }, "doc"] })?.contents).toBe("```ts\nconst a: 1\n```\n\ndoc");
    expect(normaliseHover({ contents: { kind: "markdown", value: "**x**" } })?.contents).toBe("**x**");
    expect(normaliseHover({ contents: "" })).toBeNull();
    expect(normaliseHover(null)).toBeNull();
  });

  it("completion accepts arrays and lists, bounds sizes, and skips items without labels", () => {
    expect(normaliseCompletion([{ label: "a" }, {}, { label: "b", textEdit: { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "bb" } }]).items).toHaveLength(2);
    const big = normaliseCompletion({ isIncomplete: true, items: Array.from({ length: 1000 }, (_, i) => ({ label: `i${i}` })) });
    expect(big.items).toHaveLength(300);
    expect(big.incomplete).toBe(true);
  });
});
