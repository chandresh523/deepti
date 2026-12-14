import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { IPty } from "node-pty";
import { CONTROL_HOST, CONTROL_PORT, TOKEN_PATH } from "../domain/control";
import { installShims, shellIntegration, withShims } from "./agentShims";
import { userDir } from "./userDir";

const PROJECT_DIR = path.resolve(__dirname, "../..");

/** Interactive shell for this OS: $SHELL or zsh on macOS/Linux, %COMSPEC% or PowerShell on Windows. */
export function defaultShell(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  if (platform === "win32") return env.COMSPEC || "powershell.exe";
  return env.SHELL || "/bin/zsh";
}

const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "tcsh", "csh", "nu", "pwsh", "powershell", "powershell.exe", "cmd", "cmd.exe"]);

/** The project folder, unless it is not a real directory (e.g. inside app.asar): then the home folder. */
function workingDirectory(): string {
  try {
    // Electron's patched fs reports app.asar as a directory, but the OS cannot chdir into it (the shell would exit 1).
    if (!/\.asar(\/|$)/u.test(PROJECT_DIR) && fs.statSync(PROJECT_DIR).isDirectory()) return PROJECT_DIR;
  } catch { /* fall through */ }
  return os.homedir();
}

/** Set from Settings: when false the terminal starts as a plain shell, with no agent wrappers. */
let agentIntegration: () => boolean = () => true;
export function setAgentIntegration(get: () => boolean): void { agentIntegration = get; }

let shellArgs: string[] = [];
function cleanEnv(): { [key: string]: string } {
  shellArgs = [];
  const env: { [key: string]: string } = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  if (process.platform === "win32" || !agentIntegration()) return env;
  try {
    // Agents started here use this app's browser: a `claude` wrapper and $BROWSER (see agentShims.ts). Never fatal.
    const dir = installShims(path.join(userDir(), "shims"), { script: path.join(__dirname, "../mcp/stdio.js"), tokenPath: TOKEN_PATH, host: CONTROL_HOST, port: CONTROL_PORT });
    const withPath = withShims(env, dir);
    const integrated = shellIntegration(defaultShell(), dir, withPath);
    shellArgs = integrated.args;
    return integrated.env;
  } catch {
    return env;
  }
}

/**
 * One embedded interactive shell on a real pseudo-terminal (node-pty: forkpty on macOS/Linux,
 * ConPTY on Windows). Reachable only from the trusted chrome window over IPC; never exposed on
 * the HTTP control server, so an agent or web page cannot open a shell.
 */
export class TerminalSession {
  private pty: IPty | null = null;
  private lineBuffer = "";
  private dir: string | null = null;
  private nextDir: string | null = null;
  private agentTyped = false;

  constructor(
    private readonly onData: (chunk: string) => void,
    private readonly onExit: (code: number | null) => void,
    private readonly onCommand: (line: string) => void = () => undefined,
  ) {}

  get running(): boolean {
    return this.pty !== null;
  }

  /** Folder the running shell started in. */
  get cwd(): string | null {
    return this.pty ? this.dir : null;
  }

  /** The next shell to start opens in this folder (a project the person picked). Cleared by kill(). */
  setNextCwd(dir: string | null): void {
    this.nextDir = dir;
  }

  /** The person launched a coding agent in this shell (typed its command or pressed Launch). */
  markAgent(): void {
    if (this.pty) this.agentTyped = true;
  }

  /**
   * True only while a coding agent is actually in the foreground: one was launched here AND the shell is not
   * what is reading the keyboard any more. Used to decide whether pasted text may be submitted with Enter;
   * in a bare shell, Enter would run it as commands.
   */
  get agentRunning(): boolean {
    if (!this.pty || !this.agentTyped) return false;
    let name = "";
    try { name = path.basename(this.pty.process ?? "").toLowerCase(); } catch { return false; }
    return name !== "" && !SHELLS.has(name);
  }

  start(cols: number, rows: number): void {
    if (this.pty) return;
    const c = Math.min(500, Math.max(10, Math.floor(cols) || 80));
    const r = Math.min(200, Math.max(2, Math.floor(rows) || 24));
    let spawned: IPty;
    try {
      // Loaded lazily so a broken native build reports in the terminal instead of crashing startup.
      const nodePty = require("node-pty") as typeof import("node-pty");
      const env = cleanEnv(); // also sets shellArgs
      spawned = nodePty.spawn(defaultShell(), shellArgs, {
        name: "xterm-256color",
        cols: c,
        rows: r,
        cwd: this.nextDir ?? workingDirectory(),
        env,
      });
    } catch (error) {
      this.onData(`\r\n[terminal failed to start: ${error instanceof Error ? error.message : String(error)}]\r\n`);
      this.onExit(null);
      return;
    }
    this.dir = this.nextDir ?? workingDirectory();
    this.agentTyped = false;
    spawned.onData((chunk) => this.onData(chunk));
    spawned.onExit(({ exitCode }) => {
      if (this.pty === spawned) { this.pty = null; this.agentTyped = false; }
      this.onExit(exitCode);
    });
    this.pty = spawned;
  }

  write(data: string): void {
    if (!this.pty || data.length > 65536) return;
    this.trackCommand(data);
    this.pty.write(data);
  }

  /** Rough line tracker so the UI can tell when the user launches an agent. */
  private trackCommand(data: string): void {
    if (data.startsWith("\x1b")) return;
    for (const ch of data) {
      if (ch === "\r" || ch === "\n") {
        if (this.lineBuffer.trim()) this.onCommand(this.lineBuffer.trim());
        this.lineBuffer = "";
      } else if (ch === "\x7f") this.lineBuffer = this.lineBuffer.slice(0, -1);
      else if (ch >= " " && this.lineBuffer.length < 200) this.lineBuffer += ch;
    }
  }

  resize(cols: number, rows: number): void {
    const c = Math.floor(cols);
    const r = Math.floor(rows);
    if (this.pty && c >= 2 && r >= 1 && c <= 500 && r <= 200) {
      try { this.pty.resize(c, r); } catch { /* shell already exited */ }
    }
  }

  kill(): void {
    const p = this.pty;
    this.pty = null;
    this.agentTyped = false;
    this.nextDir = null;
    try { p?.kill(); } catch { /* already gone */ }
  }
}
