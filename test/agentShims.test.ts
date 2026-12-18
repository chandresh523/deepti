import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { installShims, IN_APP_BROWSER_HINT, withShims, mcpArgv } from "../src/main/agentShims";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ab-shims-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
const real = path.join(root, "realbin"); fs.mkdirSync(real);
fs.writeFileSync(path.join(real, "claude"), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 });
const tokenPath = path.join(root, "token"); fs.writeFileSync(tokenPath, "secret-token");
const script = path.join(root, "it's here", "stdio.js");
const shims = installShims(path.join(root, "shims"), { script, tokenPath, host: "127.0.0.1", port: 1 });
const env = (extra: Record<string, string> = {}) => withShims({ PATH: `${real}:/usr/bin:/bin`, ...extra }, shims);
const run = (cmd: string, args: string[], e = env()) => spawnSync(path.join(shims, cmd), args, { env: e, encoding: "utf8" });

describe("terminal shims", () => {
  it("are private, executable, and put first on PATH with $BROWSER set", () => {
    expect(fs.statSync(shims).mode & 0o777).toBe(0o700);
    expect(fs.statSync(path.join(shims, "claude")).mode & 0o111).not.toBe(0);
    const e = env(); expect(e.PATH.startsWith(shims)).toBe(true); expect(e.BROWSER).toBe(path.join(shims, "agent-browser-open"));
  });
  it("claude: runs the real binary with this app's MCP server and the instruction, keeping the user's args", () => {
    const out = run("claude", ["how does it look?"]).stdout.split("\n");
    expect(out[0]).toBe("--mcp-config");
    expect(JSON.parse(out[1]!).mcpServers["agent-browser"]).toEqual({ command: "node", args: [script] }); // quote in the path survives
    expect(out).toContain("--append-system-prompt"); expect(out).toContain(IN_APP_BROWSER_HINT);
    expect(out).toContain("how does it look?");
  });
  it("claude: leaves subcommands alone and never calls itself", () => {
    expect(run("claude", ["mcp", "list"]).stdout).toBe("mcp\nlist\n");
    const none = spawnSync(path.join(shims, "claude"), [], { env: withShims({ PATH: "/usr/bin:/bin" }, shims), encoding: "utf8" });
    expect(none.status).toBe(127);
  });
  it("opener: posts the address to the control API with the token, and refuses anything but http(s)", async () => {
    let seen: { auth?: string; body?: string; url?: string } = {};
    const server = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { seen = { auth: req.headers.authorization, body: b, url: req.url }; res.statusCode = 201; res.end("{}"); }); });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;
    const dir = installShims(path.join(root, "shims2"), { script, tokenPath, host: "127.0.0.1", port });
    const r = await new Promise<{ status: number | null }>((res) => { const p = require("node:child_process").spawn(path.join(dir, "agent-browser-open"), ['http://localhost:5173/a"b'], { env: { PATH: "/usr/bin:/bin" } }); p.on("close", (status: number) => res({ status })); });
    server.close();
    expect(r.status).toBe(0);
    expect(seen.auth).toBe("Bearer secret-token"); expect(seen.url).toBe("/tabs");
    expect(JSON.parse(seen.body!).url).toBe('http://localhost:5173/a"b');
    expect(run("agent-browser-open", ["file:///etc/passwd"]).status).toBe(2);
    expect(run("agent-browser-open", ["javascript:alert(1)"]).status).toBe(2);
  });
});

import { shellIntegration } from "../src/main/agentShims";
describe("shell integration", () => {
  const home = path.join(root, "home"); fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, ".zshrc"), `export PATH="${real}:$PATH"\n`); // the user's rc puts its own bin first, like ~/.local/bin does
  fs.writeFileSync(path.join(home, ".bashrc"), `export PATH="${real}:$PATH"\n`);
  const which = (shell: string, args: string[], e: { [k: string]: string }) => spawnSync(shell, [...args, "-i", "-c", "command -v claude"], { env: e, encoding: "utf8" }).stdout.trim();
  it("zsh: the wrapper still wins after the user's own .zshrc ran", () => {
    const i = shellIntegration("/bin/zsh", shims, env({ HOME: home }));
    expect(which("/bin/zsh", i.args, i.env)).toBe(path.join(shims, "claude"));
  });
  it("bash: the wrapper still wins after the user's own .bashrc ran", () => {
    const i = shellIntegration("/bin/bash", shims, env({ HOME: home }));
    expect(which("/bin/bash", i.args, i.env)).toBe(path.join(shims, "claude"));
  });
  it("leaves other shells untouched", () => { expect(shellIntegration("/usr/bin/nu", shims, { A: "1" })).toEqual({ args: [], env: { A: "1" } }); });
});

describe("other agents and open", () => {
  const bin = path.join(root, "fakebin"); fs.mkdirSync(bin);
  const log = path.join(root, "calls.log");
  // a fake `codex`: remembers MCP registrations in a file, like the real CLIs keep them in their config
  fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh
echo "$@" >> ${log}
db=${path.join(root, "codex.db")}
case "$1 $2" in
  "mcp list") cat "$db" 2>/dev/null ;;
  "mcp add") shift 2; echo "$@" >> "$db" ;;
  "mcp remove") rm -f "$db" ;;
esac
`, { mode: 0o755 });
  const sh = installShims(path.join(root, "shims3"), { script: "/app/it's/stdio.js", tokenPath, host: "127.0.0.1", port: 1 });
  const e = { PATH: `${sh}:${bin}:/usr/bin:/bin`, AB_SHIM_ASSUME_TTY: "1" };
  const codex = (args: string[], input = "") => spawnSync(path.join(sh, "codex"), args, { env: e, encoding: "utf8", input });
  it("asks once, registers this app's server on yes, then stays out of the way", () => {
    let r = codex(["hello"], "y\n");
    expect(r.stderr).toContain("Connect Codex CLI to Deepti"); expect(r.stderr).toContain("Connected");
    expect(fs.readFileSync(path.join(root, "codex.db"), "utf8")).toContain("agent-browser -- node /app/it's/stdio.js");
    fs.writeFileSync(log, ""); r = codex(["hello"]);
    expect(r.stderr).toBe(""); expect(fs.readFileSync(log, "utf8").trim()).toBe("hello"); // no prompt, no registration calls
  });
  it("respects a no, and never prompts for subcommands or without a terminal", () => {
    fs.rmSync(path.join(sh, ".connected-codex"), { force: true }); fs.rmSync(path.join(root, "codex.db"), { force: true });
    const no = codex(["hello"], "n\n"); expect(fs.existsSync(path.join(root, "codex.db"))).toBe(false); expect(no.stderr).not.toContain("Connected");
    fs.rmSync(path.join(sh, ".connected-codex"), { force: true });
    expect(codex(["mcp", "list"]).stderr).toBe("");
    const silent = spawnSync(path.join(sh, "codex"), ["x"], { env: { PATH: e.PATH }, encoding: "utf8", input: "" }); // stdin is not a terminal
    expect(silent.stderr).toBe("");
  });
  it("open: web addresses go to the app, other apps and files go to the system open", () => {
    const fakeOpen = path.join(root, "realopen"); fs.writeFileSync(fakeOpen, `#!/bin/sh\necho "SYSTEM-OPEN $@"\n`, { mode: 0o755 });
    const fakeOpener = path.join(sh, "agent-browser-open"); fs.writeFileSync(fakeOpener, `#!/bin/sh\necho "IN-APP $1"\n`, { mode: 0o755 });
    const open = (args: string[]) => spawnSync(path.join(sh, "open"), args, { env: { ...e, AB_REAL_OPEN: fakeOpen }, encoding: "utf8" }).stdout.trim();
    expect(open(["http://localhost:5173/"])).toBe("IN-APP http://localhost:5173/");
    expect(open(["-a", "Google Chrome", "http://localhost:5173/"])).toBe("IN-APP http://localhost:5173/");
    expect(open(["-a", "Safari", "https://example.com"])).toBe("IN-APP https://example.com");
    expect(open(["-a", "Visual Studio Code", "http://localhost:1/"])).toBe("SYSTEM-OPEN -a Visual Studio Code http://localhost:1/");
    expect(open(["/tmp/report.pdf"])).toBe("SYSTEM-OPEN /tmp/report.pdf");
  });
  it("fish: the wrapper wins after config.fish ran", () => {
    const home = path.join(root, "fishhome"); fs.mkdirSync(path.join(home, ".config", "fish"), { recursive: true });
    fs.writeFileSync(path.join(home, ".config", "fish", "config.fish"), `set -gx PATH ${real} $PATH\n`);
    const fish = "/opt/homebrew/bin/fish"; if (!fs.existsSync(fish)) return;
    const i = shellIntegration(fish, shims, { ...env({ HOME: home }), XDG_CONFIG_HOME: path.join(home, ".config") });
    const out = spawnSync(fish, [...i.args, "-i", "-c", "command -v claude"], { env: i.env, encoding: "utf8" }).stdout.trim();
    expect(out).toBe(path.join(shims, "claude"));
  });
});

describe("mcpArgv", () => {
  it("uses node for a checkout and the app's own binary for a packaged script", () => {
    expect(mcpArgv("/repo/dist/mcp/stdio.js", "/bin/app", 3210)).toEqual(["node", "/repo/dist/mcp/stdio.js"]);
    const packed = "/A/Deepti.app/Contents/Resources/app.asar/dist/mcp/stdio.js";
    expect(mcpArgv(packed, "/A/Deepti", 3210)).toEqual(["/usr/bin/env", "ELECTRON_RUN_AS_NODE=1", "/A/Deepti", packed]);
    expect(mcpArgv(packed, "/A/Deepti", 3310)).toContain("AB_CONTROL_PORT=3310");
  });
});
