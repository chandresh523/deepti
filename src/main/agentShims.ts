import * as fs from "node:fs";
import * as path from "node:path";
import { CONTROL_PORT } from "../domain/control";

/**
 * The embedded terminal's PATH gets a private folder with two small POSIX shell scripts, so every agent started in it
 * (Launch button, typed by hand, started by another tool) uses this app's browser instead of an external one:
 *  - `claude`: runs the real Claude Code with this app's MCP server attached and a short instruction to use it.
 *  - `agent-browser-open`: set as $BROWSER; anything that wants to "open this URL" lands in a new tab here.
 * Nothing outside the embedded terminal is touched.
 */
export const IN_APP_BROWSER_HINT =
  "You are running inside Deepti. To open, view or test any web page, including localhost dev servers, use the agent-browser MCP tools so the person can watch it in this app. Do not open Chrome, Safari or any other external browser.";

/** Claude Code subcommands that must not receive the session flags. */
const PASS_THROUGH = ["mcp", "config", "update", "doctor", "install", "migrate-installer", "setup-token", "plugin", "agents", "auth", "api-key"];

export const shq = (v: string): string => `'${v.replace(/'/gu, "'\\''")}'`;

/**
 * The command an agent runs to start the MCP bridge. In a packaged app the script is sealed inside app.asar, which a
 * plain `node` cannot read, so the app's own binary runs it in Node mode (users then need no Node install either).
 */
export function mcpArgv(script: string, execPath: string = process.execPath, port: number = CONTROL_PORT): string[] {
  if (!/\.asar[\\/]/u.test(script)) return ["node", script];
  return ["/usr/bin/env", "ELECTRON_RUN_AS_NODE=1", ...(port === 3210 ? [] : [`AB_CONTROL_PORT=${port}`]), execPath, script];
}

export interface ShimOptions { script: string; tokenPath: string; host: string; port: number }

export function openerScript(o: ShimOptions): string {
  return `#!/bin/sh
# Opens a URL in this Deepti window (set as $BROWSER inside its terminal).
url="$1"
case "$url" in http://*|https://*) ;; *) echo "agent-browser-open: only http(s) addresses are opened here" >&2; exit 2 ;; esac
token=$(cat ${shq(o.tokenPath)} 2>/dev/null) || { echo "agent-browser-open: Deepti is not running" >&2; exit 1; }
esc=$(printf '%s' "$url" | sed 's/\\\\/\\\\\\\\/g; s/"/\\\\"/g')
exec curl -fsS -m 5 -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d "{\\"url\\":\\"$esc\\"}" ${shq(`http://${o.host}:${o.port}/tabs`)} >/dev/null
`;
}

export function claudeScript(o: ShimOptions): string {
  const [command, ...args] = mcpArgv(o.script, process.execPath, o.port);
  const config = JSON.stringify({ mcpServers: { "agent-browser": { command, args } } });
  return `#!/bin/sh
# Runs the real Claude Code with Deepti attached (see agentShims.ts).
self=$(cd "$(dirname "$0")" && pwd)
real=""
oldifs=$IFS; IFS=:
for d in $PATH; do
  [ "$d" = "$self" ] && continue
  if [ -x "$d/claude" ]; then real="$d/claude"; break; fi
done
IFS=$oldifs
[ -n "$real" ] || { echo "claude: command not found (install Claude Code first)" >&2; exit 127; }
case "\${1:-}" in
  ${PASS_THROUGH.join("|")}) exec "$real" "$@" ;;
esac
exec "$real" --mcp-config ${shq(config)} --append-system-prompt ${shq(IN_APP_BROWSER_HINT)} "$@"
`;
}

/** Agents that register MCP servers through their own CLI. The wrapper asks once, then registers this app's server. */
export interface McpAgent { bin: string; label: string; list: string[]; add: (script: string) => string[]; remove: string[] }
export const MCP_AGENTS: McpAgent[] = [
  { bin: "codex", label: "Codex CLI", list: ["mcp", "list"], add: (s) => ["mcp", "add", "agent-browser", "--", ...mcpArgv(s)], remove: ["mcp", "remove", "agent-browser"] },
  { bin: "gemini", label: "Gemini CLI", list: ["mcp", "list"], add: (s) => ["mcp", "add", "--scope", "user", "agent-browser", ...mcpArgv(s)], remove: ["mcp", "remove", "--scope", "user", "agent-browser"] },
];

const words = (a: string[]): string => a.map(shq).join(" ");

/** Wrapper for an agent that has no per-run flag for MCP: on first interactive use, offer to register this app's server. */
export function registerScript(agent: McpAgent, o: ShimOptions): string {
  return `#!/bin/sh
# Runs the real ${agent.label}; on first interactive use offers to connect it to Deepti (see agentShims.ts).
self=$(cd "$(dirname "$0")" && pwd)
real=""
oldifs=$IFS; IFS=:
for d in $PATH; do
  [ "$d" = "$self" ] && continue
  if [ -x "$d/${agent.bin}" ]; then real="$d/${agent.bin}"; break; fi
done
IFS=$oldifs
[ -n "$real" ] || { echo "${agent.bin}: command not found" >&2; exit 127; }
case "\${1:-}" in mcp|-h|--help|-v|--version) exec "$real" "$@" ;; esac
marker="$self/.connected-${agent.bin}"
script=${shq(o.script)}
if [ "$(cat "$marker" 2>/dev/null)" != "$script" ] && { [ -t 0 ] || [ -n "$AB_SHIM_ASSUME_TTY" ]; }; then
  if ! "$real" ${words(agent.list)} 2>/dev/null | grep -qF -- "$script"; then
    printf 'Connect ${agent.label} to Deepti, so it can open and inspect pages in this app? [Y/n] ' >&2
    read -r ans
    case "$ans" in
      n|N|no|NO|No) ;;
      *) "$real" ${words(agent.remove)} >/dev/null 2>&1
         if "$real" ${agent.add(o.script).map(shq).join(" ").replace(shq(o.script), '"$script"')} >/dev/null 2>&1; then echo "Connected. Restart ${agent.label} if it was already running." >&2; else echo "Could not connect automatically. Run the command shown in the Connect panel instead." >&2; fi ;;
    esac
  fi
  printf '%s' "$script" > "$marker"
fi
exec "$real" "$@"
`;
}

/** `open` that sends web addresses to this app, unless the caller named some other app on purpose. */
export function openScript(o: ShimOptions): string {
  return `#!/bin/sh
# Web addresses go to Deepti; everything else (files, other apps) goes to the system's own open.
real_open="\${AB_REAL_OPEN:-/usr/bin/open}"
opener="$(dirname "$0")/agent-browser-open"
url=""; app=""; prev=""
for a in "$@"; do
  if [ "$prev" = "-a" ]; then app="$a"; fi
  case "$a" in http://*|https://*) [ -n "$url" ] || url="$a" ;; esac
  prev="$a"
done
if [ -n "$url" ]; then
  case "$app" in
    ""|*[Cc]hrome*|*[Ss]afari*|*[Ff]irefox*|*[Aa]rc|*[Bb]rave*|*[Ee]dge*|*[Cc]hromium*|*[Oo]pera*|*[Vv]ivaldi*) "$opener" "$url" && exit 0 ;;
  esac
fi
exec "$real_open" "$@"
`;
}

/** Writes the scripts (0755, in a 0700 folder) and returns the folder. Throws on failure; the caller carries on without. */
export function installShims(dir: string, o: ShimOptions): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const files: Array<[string, string]> = [["claude", claudeScript(o)], ["agent-browser-open", openerScript(o)], ["open", openScript(o)], ...MCP_AGENTS.map((a): [string, string] => [a.bin, registerScript(a, o)])];
  for (const [name, body] of files) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, body, { mode: 0o755 });
    fs.chmodSync(file, 0o755);
  }
  return dir;
}

/** The terminal's environment with the shim folder first on PATH and $BROWSER pointing at the opener. */
export function withShims(env: { [key: string]: string }, dir: string): { [key: string]: string } {
  return { ...env, PATH: `${dir}${path.delimiter}${env.PATH ?? ""}`, BROWSER: path.join(dir, "agent-browser-open"), AGENT_BROWSER_TERMINAL: "1" };
}

/**
 * Login/rc files usually put their own bin folders first on PATH, which would hide the `claude` wrapper. For zsh and
 * bash we therefore start the shell through tiny startup files that load the user's own ones unchanged and then put the
 * shim folder back at the front. Other shells keep the plain PATH (the $BROWSER hook still works for them).
 */
export function shellIntegration(shell: string, dir: string, env: { [key: string]: string }): { args: string[]; env: { [key: string]: string } } {
  const name = path.basename(shell);
  const fix = `case ":$PATH:" in ":${dir}:"*) ;; *) PATH="${dir}:$PATH" ;; esac; export PATH`;
  if (name === "zsh") {
    const zdot = path.join(dir, "zdot");
    fs.mkdirSync(zdot, { recursive: true, mode: 0o700 });
    const user = (f: string, last = "") => `# Deepti: load the user's ${f} unchanged\n_ab_z="\${AB_ORIG_ZDOTDIR:-$HOME}"\nZDOTDIR="$_ab_z"\n[ -f "$_ab_z/${f}" ] && . "$_ab_z/${f}"\n${last}\n`;
    const files: Array<[string, string]> = [
      [".zshenv", user(".zshenv", `ZDOTDIR=${shq(zdot)}`)],
      [".zprofile", user(".zprofile", `ZDOTDIR=${shq(zdot)}`)],
      [".zshrc", user(".zshrc", `${fix}\nZDOTDIR="$_ab_z"; unset _ab_z`)],
      [".zlogin", user(".zlogin", `ZDOTDIR=${shq(zdot)}`)],
    ];
    for (const [f, body] of files) fs.writeFileSync(path.join(zdot, f), body.replace(/\\n/gu, "\n"), { mode: 0o600 });
    return { args: [], env: { ...env, AB_ORIG_ZDOTDIR: env.ZDOTDIR ?? env.HOME ?? "", ZDOTDIR: zdot } };
  }
  if (name === "bash") {
    const rc = path.join(dir, "bashrc");
    fs.writeFileSync(rc, `# Deepti: load the user's bashrc unchanged, then put the shim folder first again\n[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"\n${fix}\n`, { mode: 0o600 });
    return { args: ["--rcfile", rc], env };
  }
  if (name === "fish") return { args: ["--init-command", `set -gx PATH ${shq(dir)} $PATH`], env }; // runs after config.fish
  return { args: [], env };
}
