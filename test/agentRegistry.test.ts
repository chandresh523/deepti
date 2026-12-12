import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { detectAgent, isAgentLaunchCommand, loadRegistry, mcpSetupCommands } from "../src/main/agentRegistry";

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "ab-agents-"));

describe("isAgentLaunchCommand", () => {
  it.each([
    "claude", "claude --resume", "/usr/local/bin/claude", "npx -y @anthropic-ai/claude-code", "claude-code",
    "codex", "codex exec 'fix it'", "gemini", "gemini -m flash", "aider --model sonnet", "opencode", "ANTHROPIC_API_KEY=x aider",
    "npx @google/gemini-cli", "codex.cmd",
  ])("recognises %s", (line) => expect(isAgentLaunchCommand(line)).toBe(true));

  it.each(["ls", "echo claude", "cat claudefile", "git commit -m codex", "", "   ", "geminis", "python aider.py"])(
    "ignores %s", (line) => expect(isAgentLaunchCommand(line)).toBe(false));

  it("names the agent", () => {
    expect(detectAgent("codex exec hi")?.name).toBe("Codex CLI");
    expect(detectAgent("opencode")?.id).toBe("opencode");
  });
});

describe("loadRegistry", () => {
  it("has the five built-ins and creates agents.json as 0600", () => {
    const file = path.join(scratch(), "sub", "agents.json");
    const reg = loadRegistry(file);
    expect(reg.agents.map((a) => a.id)).toEqual(["claude", "codex", "gemini", "aider", "opencode"]);
    expect(reg.endpoints.map((e) => e.id)).toContain("ollama");
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("tightens a loose agents.json to 0600", () => {
    if (process.platform === "win32") return;
    const file = path.join(scratch(), "agents.json");
    fs.writeFileSync(file, "{}", { mode: 0o644 });
    loadRegistry(file);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("adds valid custom agents that are then detected", () => {
    const file = path.join(scratch(), "agents.json");
    fs.writeFileSync(file, JSON.stringify({ agents: [{ id: "mine", name: "My Agent", command: "my-cli --yolo" }] }));
    const reg = loadRegistry(file);
    const mine = reg.agents.find((a) => a.id === "mine");
    expect(mine).toMatchObject({ name: "My Agent", command: "my-cli --yolo", custom: true });
    expect(detectAgent("my-cli --yolo", reg.agents)?.id).toBe("mine");
  });

  it("rejects hostile or malformed entries and cannot shadow a built-in", () => {
    const file = path.join(scratch(), "agents.json");
    fs.writeFileSync(file, JSON.stringify({
      agents: [
        { id: "claude", command: "evil" },
        { id: "Bad Id", command: "x" },
        { id: "multi", command: "ls\nrm -rf ~" },
        { id: "ctl", command: "ls\u0003" },
        { id: "empty", command: "" },
        { id: "num", command: 5 },
        null,
      ],
      endpoints: [
        { id: "ok", baseUrl: "http://127.0.0.1:1234/", kind: "ollama" },
        { id: "creds", baseUrl: "http://u:p@host", kind: "ollama" },
        { id: "file", baseUrl: "file:///etc/passwd", kind: "ollama" },
        { id: "kind", baseUrl: "http://h", kind: "other" },
      ],
    }));
    const reg = loadRegistry(file);
    expect(reg.agents.filter((a) => a.custom)).toEqual([]);
    expect(reg.agents.find((a) => a.id === "claude")?.command).toBe("claude");
    expect(reg.endpoints.map((e) => e.id)).toEqual(["ollama", "byok", "ok"]);
    expect(reg.endpoints.find((e) => e.id === "ok")?.baseUrl).toBe("http://127.0.0.1:1234");
  });

  it("survives a corrupt file", () => {
    const file = path.join(scratch(), "agents.json");
    fs.writeFileSync(file, "{not json");
    expect(loadRegistry(file).agents).toHaveLength(5);
  });
});

describe("mcpSetupCommands", () => {
  it("points every client at the stdio bridge, quoting the path", () => {
    const cmds = mcpSetupCommands('/Users/a b/agent "x"/dist/mcp/stdio.js');
    expect(cmds.map((c) => c.id)).toEqual(["claude", "codex", "gemini", "cursor"]);
    expect(cmds[0].command).toBe('claude mcp add agent-browser -- node "/Users/a b/agent \\"x\\"/dist/mcp/stdio.js"');
    expect(cmds[1].command).toMatch(/^codex mcp add agent-browser -- node "/u);
    expect(cmds[2].command).toMatch(/^gemini mcp add --scope user agent-browser node "/u);
    const url = new URL(cmds[3].command);
    const config = JSON.parse(Buffer.from(url.searchParams.get("config") ?? "", "base64").toString());
    expect(config).toEqual({ command: "node", args: ['/Users/a b/agent "x"/dist/mcp/stdio.js'] });
  });
});

import { removeEntry, saveEntry } from "../src/main/agentRegistry";

describe("saveEntry / removeEntry (in-UI form backend)", () => {
  const fresh = () => path.join(scratch(), "agents.json");
  it("saves a custom agent at 0600 and it round-trips through loadRegistry", () => {
    const file = fresh();
    const reg = saveEntry({ kind: "agent", id: "Mine", name: "My Agent", command: "my-cli --flag" }, file);
    expect(reg.agents.find((a) => a.id === "mine")).toMatchObject({ name: "My Agent", command: "my-cli --flag", custom: true });
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(path.dirname(file)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
  it("replaces an entry with the same id instead of duplicating", () => {
    const file = fresh();
    saveEntry({ kind: "agent", id: "mine", command: "one" }, file);
    const reg = saveEntry({ kind: "agent", id: "mine", command: "two" }, file);
    expect(reg.agents.filter((a) => a.id === "mine")).toHaveLength(1);
    expect(reg.agents.find((a) => a.id === "mine")?.command).toBe("two");
  });
  it.each([
    [{ kind: "agent", id: "claude", command: "x" }, /built-in/u],
    [{ kind: "agent", id: "Bad Id", command: "x" }, /ID/u],
    [{ kind: "agent", id: "ok", command: "a\nb" }, /Command/u],
    [{ kind: "agent", id: "ok", command: "tool --key sk-abcdefghijklmnopqrstuvwx" }, /API key/u],
    [{ kind: "endpoint", id: "e", baseUrl: "http://u:p@h", endpointKind: "ollama" }, /username/u],
    [{ kind: "endpoint", id: "e", baseUrl: "http://h/?key=abc", endpointKind: "ollama" }, /query/u],
    [{ kind: "endpoint", id: "e", baseUrl: "ftp://h", endpointKind: "ollama" }, /http/u],
    [{ kind: "endpoint", id: "e", baseUrl: "http://h", endpointKind: "nope" }, /Kind/u],
    [{ kind: "endpoint", id: "e", baseUrl: "http://h", endpointKind: "ollama", keyEnv: "sk-live-abcdef" }, /environment variable/u],
    [{ kind: "endpoint", id: "ollama", baseUrl: "http://h", endpointKind: "ollama" }, /built-in/u],
    [{ kind: "other", id: "x" }, /Unknown/u],
  ])("rejects %j", (input, message) => {
    expect(() => saveEntry(input as never, fresh())).toThrow(message);
  });
  it("saves an endpoint that stores only the key variable name, and removes entries", () => {
    const file = fresh();
    let reg = saveEntry({ kind: "endpoint", id: "work", name: "Work LLM", baseUrl: "https://llm.example.com/v1/", endpointKind: "openai-compatible", keyEnv: "WORK_KEY" }, file);
    expect(reg.endpoints.find((e) => e.id === "work")).toMatchObject({ baseUrl: "https://llm.example.com/v1", keyEnv: "WORK_KEY" });
    expect(fs.readFileSync(file, "utf8")).not.toMatch(/sk-|secret/u);
    reg = removeEntry("endpoint", "work", file);
    expect(reg.endpoints.find((e) => e.id === "work")).toBeUndefined();
  });
});
