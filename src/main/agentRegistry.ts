import { mcpArgv } from "./agentShims";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/** A CLI coding agent that can be launched in the embedded terminal. */
export interface AgentDef {
  id: string;
  name: string;
  /** Exact line typed into the terminal to start it. */
  command: string;
  /** Executable names that identify a launch (basename of the first word). */
  binaries: string[];
  custom?: boolean;
}

/** Local or bring-your-own-key model endpoints. Metadata only: no secret is ever stored here. */
export interface EndpointDef {
  id: string;
  name: string;
  baseUrl: string;
  kind: "ollama" | "openai-compatible";
  /** Name of the environment variable that holds the key (never the key itself). */
  keyEnv?: string;
}

export const BUILTIN_AGENTS: readonly AgentDef[] = [
  { id: "claude", name: "Claude Code", command: "claude", binaries: ["claude", "claude-code"] },
  { id: "codex", name: "Codex CLI", command: "codex", binaries: ["codex", "codex-cli"] },
  { id: "gemini", name: "Gemini CLI", command: "gemini", binaries: ["gemini", "gemini-cli"] },
  { id: "aider", name: "Aider", command: "aider", binaries: ["aider"] },
  { id: "opencode", name: "OpenCode", command: "opencode", binaries: ["opencode"] },
];

export const BUILTIN_ENDPOINTS: readonly EndpointDef[] = [
  { id: "ollama", name: "Ollama (local)", baseUrl: "http://127.0.0.1:11434", kind: "ollama" },
  { id: "byok", name: "Bring your own key (OpenAI-compatible)", baseUrl: "", kind: "openai-compatible", keyEnv: "OPENAI_API_KEY" },
];

export const AGENTS_FILE = path.join(os.homedir(), ".agent-browser", "agents.json");

const ID = /^[a-z][a-z0-9-]{0,31}$/u;
// A custom command is typed into the user's own shell, so keep it to one plain line.
const COMMAND = /^[^\r\n\x00-\x08\x0b-\x1f\x7f]{1,200}$/u;

export interface AgentRegistry {
  agents: AgentDef[];
  endpoints: EndpointDef[];
}

function parseCustom(raw: unknown): AgentDef[] {
  const list = (raw as { agents?: unknown })?.agents;
  if (!Array.isArray(list)) return [];
  const out: AgentDef[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { id, name, command } = item as Record<string, unknown>;
    if (typeof id !== "string" || !ID.test(id) || typeof command !== "string" || !COMMAND.test(command)) continue;
    if (BUILTIN_AGENTS.some((a) => a.id === id) || out.some((a) => a.id === id)) continue;
    const first = command.trim().split(/\s+/u)[0] ?? "";
    const bin = path.basename(first);
    if (!bin) continue;
    out.push({
      id,
      name: typeof name === "string" && name.trim() ? name.trim().slice(0, 40) : id,
      command: command.trim(),
      binaries: [bin],
      custom: true,
    });
  }
  return out;
}

function parseEndpoints(raw: unknown): EndpointDef[] {
  const list = (raw as { endpoints?: unknown })?.endpoints;
  if (!Array.isArray(list)) return [];
  const out: EndpointDef[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { id, name, baseUrl, kind, keyEnv } = item as Record<string, unknown>;
    if (typeof id !== "string" || !ID.test(id) || typeof baseUrl !== "string") continue;
    if (kind !== "ollama" && kind !== "openai-compatible") continue;
    try {
      const u = new URL(baseUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      if (u.username || u.password) continue; // keys never live in the URL
    } catch { continue; }
    out.push({
      id,
      name: typeof name === "string" && name.trim() ? name.trim().slice(0, 40) : id,
      baseUrl: baseUrl.replace(/\/+$/u, ""),
      kind,
      keyEnv: typeof keyEnv === "string" && /^[A-Z][A-Z0-9_]{0,63}$/u.test(keyEnv) ? keyEnv : undefined,
    });
  }
  return out;
}

/** Built-ins plus whatever the user declared in agents.json (created 0600 on first use). */
export function loadRegistry(file = AGENTS_FILE): AgentRegistry {
  let raw: unknown = {};
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, `${JSON.stringify({ agents: [], endpoints: [] }, null, 2)}\n`, { mode: 0o600 });
    }
    if (process.platform !== "win32") fs.chmodSync(file, 0o600);
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    raw = {};
  }
  return {
    agents: [...BUILTIN_AGENTS, ...parseCustom(raw)],
    endpoints: [...BUILTIN_ENDPOINTS, ...parseEndpoints(raw)],
  };
}

/** Which registered agent does this terminal line start? Handles `npx -y pkg`, absolute paths and env prefixes. */
export function detectAgent(line: string, agents: readonly AgentDef[] = BUILTIN_AGENTS): AgentDef | null {
  let words = line.trim().split(/\s+/u).filter(Boolean);
  while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/u.test(words[0])) words = words.slice(1); // FOO=bar claude
  if (words[0] === "npx" || words[0] === "bunx" || words[0] === "pnpx") {
    words = words.slice(1);
    while (words[0]?.startsWith("-")) words = words.slice(1);
    // "npx @anthropic-ai/claude-code": the package name's last path segment is the binary
    if (words[0]) words[0] = words[0].replace(/@[^/@]+$/u, "");
  }
  const first = words[0];
  if (!first) return null;
  const bin = path.basename(first).replace(/\.(?:cmd|exe|ps1)$/iu, "");
  return agents.find((a) => a.binaries.includes(bin)) ?? null;
}

export function isAgentLaunchCommand(line: string, agents: readonly AgentDef[] = BUILTIN_AGENTS): boolean {
  return detectAgent(line, agents) !== null;
}

export interface McpSetup { id: string; name: string; command: string; note?: string }

/** One-line MCP registration for each supported client, all pointing at dist/mcp/stdio.js. */
export function mcpSetupCommands(script: string): McpSetup[] {
  const quote = (v: string): string => (/^[\w./=-]+$/u.test(v) && v !== script ? v : `"${v.replace(/(["\\$`])/gu, "\\$1")}"`);
  const [command, ...args] = mcpArgv(script);
  const run = [command!, ...args].map(quote).join(" ");
  const cursorConfig = Buffer.from(JSON.stringify({ command, args })).toString("base64");
  return [
    { id: "claude", name: "Claude Code", command: `claude mcp add agent-browser -- ${run}` },
    { id: "codex", name: "Codex CLI", command: `codex mcp add agent-browser -- ${run}` },
    { id: "gemini", name: "Gemini CLI", command: `gemini mcp add --scope user agent-browser ${run}` },
    {
      id: "cursor",
      name: "Cursor",
      command: `cursor://anysphere.cursor-deeplink/mcp/install?name=agent-browser&config=${cursorConfig}`,
      note: "Paste into a browser address bar or run `open` on it; Cursor asks before installing.",
    },
  ];
}

// ---- editing agents.json from the UI --------------------------------------------------------

function readRaw(file: string): { agents: unknown[]; endpoints: unknown[] } {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { agents?: unknown; endpoints?: unknown };
    return {
      agents: Array.isArray(parsed.agents) ? parsed.agents : [],
      endpoints: Array.isArray(parsed.endpoints) ? parsed.endpoints : [],
    };
  } catch {
    return { agents: [], endpoints: [] };
  }
}

/** Atomic write, 0600 from the first byte (never a world-readable window). */
function writeRaw(file: string, data: { agents: unknown[]; endpoints: unknown[] }): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  if (process.platform !== "win32") fs.chmodSync(file, 0o600);
}

export interface EntryInput {
  kind: "agent" | "endpoint";
  id: string;
  name?: string;
  command?: string;
  baseUrl?: string;
  endpointKind?: string;
  keyEnv?: string;
}

/** Validates and saves one entry. Throws a message fit for the form. API keys are never accepted, only env var names. */
export function saveEntry(input: EntryInput, file = AGENTS_FILE): AgentRegistry {
  const id = String(input?.id ?? "").trim().toLowerCase();
  if (!ID.test(id)) throw new Error("ID: 1-32 chars, start with a letter, then letters, digits or dashes");
  const current = readRaw(file);
  if (input.kind === "agent") {
    if (BUILTIN_AGENTS.some((a) => a.id === id)) throw new Error(`"${id}" is a built-in agent; pick another ID`);
    const command = String(input.command ?? "").trim();
    if (!COMMAND.test(command)) throw new Error("Command: one plain line, up to 200 characters");
    if (/\b(?:sk|key|token)[-_][A-Za-z0-9_-]{16,}/iu.test(command)) throw new Error("Command looks like it contains an API key. Put the key in an environment variable instead");
    const agents = current.agents.filter((a) => (a as { id?: unknown })?.id !== id);
    agents.push({ id, name: String(input.name ?? "").trim().slice(0, 40) || id, command });
    writeRaw(file, { ...current, agents });
  } else if (input.kind === "endpoint") {
    const baseUrl = String(input.baseUrl ?? "").trim();
    let url: URL;
    try { url = new URL(baseUrl); } catch { throw new Error("URL: not a valid http(s) address"); }
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("URL must be http or https");
    if (url.username || url.password) throw new Error("URL must not contain a username or password");
    if (url.search || url.hash) throw new Error("URL must not contain a query or fragment (keys do not belong there)");
    const kind = input.endpointKind === "ollama" ? "ollama" : input.endpointKind === "openai-compatible" ? "openai-compatible" : null;
    if (!kind) throw new Error("Kind: ollama or openai-compatible");
    const keyEnv = String(input.keyEnv ?? "").trim();
    if (keyEnv && !/^[A-Z][A-Z0-9_]{0,63}$/u.test(keyEnv)) {
      throw new Error("Key variable: the NAME of an environment variable, like OPENAI_API_KEY, never the key itself");
    }
    if (["ollama", "byok"].includes(id)) throw new Error(`"${id}" is a built-in endpoint; pick another ID`);
    const endpoints = current.endpoints.filter((e) => (e as { id?: unknown })?.id !== id);
    endpoints.push({ id, name: String(input.name ?? "").trim().slice(0, 40) || id, baseUrl, kind, ...(keyEnv ? { keyEnv } : {}) });
    writeRaw(file, { ...current, endpoints });
  } else {
    throw new Error("Unknown entry type");
  }
  return loadRegistry(file);
}

/** Removes a custom entry by id (built-ins cannot be removed). */
export function removeEntry(kind: "agent" | "endpoint", id: string, file = AGENTS_FILE): AgentRegistry {
  const current = readRaw(file);
  const keep = (list: unknown[]) => list.filter((x) => (x as { id?: unknown })?.id !== id);
  writeRaw(file, kind === "agent" ? { ...current, agents: keep(current.agents) } : { ...current, endpoints: keep(current.endpoints) });
  return loadRegistry(file);
}
