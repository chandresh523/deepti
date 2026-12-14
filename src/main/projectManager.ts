import { execFile, spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { bestLocalUrl, detectRuntime, stripAnsi, type RuntimePlan } from "./projectRuntime";

const MAX_RECENT = 12;
const MAX_LOG_LINES = 1500;
const MAX_LINE = 2000;
const KILL_AFTER_MS = 4000;

export interface RecentProject { path: string; openedAt: number }

export interface ProjectInfo {
  path: string;
  name: string;
  runtime: { kind: RuntimePlan["kind"]; label: string } | null;
  running: boolean;
  url: string | null;
  pid: number | null;
}

export interface RunState {
  path: string;
  running: boolean;
  url: string | null;
  pid: number | null;
  exitCode: number | null;
  /** Why it is not running, when it stopped by itself. */
  note: string | null;
}

interface Running {
  child: ChildProcess;
  url: string | null;
  urlScore: number;
  lines: string[];
  partial: { out: string; err: string };
  stopping: boolean;
  killTimer: NodeJS.Timeout | null;
}

type Spawn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface ProjectManagerOptions {
  /** projects.json (recent projects), kept private to the user (0600). */
  file: string;
  spawnImpl?: Spawn;
  platform?: NodeJS.Platform;
}

function writePrivate(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* filesystems without modes */ }
}

const realDirectory = (dir: unknown): string => {
  if (typeof dir !== "string" || !path.isAbsolute(dir)) throw new Error("Pick a folder");
  let real: string;
  try { real = fs.realpathSync(dir); } catch { throw new Error("That folder does not exist"); }
  if (!fs.statSync(real).isDirectory()) throw new Error("That is not a folder");
  return real;
};

/**
 * Recent projects and their dev servers. Each server is a managed child process in its own process group, so
 * stopping it (or quitting the app) takes the whole tree down, not just the npm wrapper.
 *
 * Events: "log" ({ path, line }), "state" (RunState).
 */
export class ProjectManager extends EventEmitter {
  private recents: RecentProject[] = [];
  private readonly running = new Map<string, Running>();
  private readonly last = new Map<string, RunState>();
  private readonly spawnFn: Spawn;
  private readonly platform: NodeJS.Platform;

  constructor(private readonly opts: ProjectManagerOptions) {
    super();
    this.spawnFn = opts.spawnImpl ?? spawn;
    this.platform = opts.platform ?? process.platform;
    this.load();
  }

  // ---- recent projects ----------------------------------------------------------------------------

  private load(): void {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.opts.file, "utf8"));
      const list = (parsed as { recent?: unknown } | null)?.recent;
      if (!Array.isArray(list)) return;
      this.recents = list
        .filter((r): r is RecentProject => !!r && typeof (r as RecentProject).path === "string" && path.isAbsolute((r as RecentProject).path) && Number.isFinite((r as RecentProject).openedAt))
        .map((r) => ({ path: r.path, openedAt: r.openedAt }))
        .slice(0, MAX_RECENT);
    } catch { /* first run, or unreadable: start empty */ }
  }

  private save(): void {
    writePrivate(this.opts.file, JSON.stringify({ version: 1, recent: this.recents }, null, 2));
  }

  /** Recent projects that still exist, newest first. */
  recent(): RecentProject[] {
    return this.recents.filter((r) => { try { return fs.statSync(r.path).isDirectory(); } catch { return false; } });
  }

  /** Only folders the person picked (and that are still in the list) may be run or used as an agent's working folder. */
  isKnown(dir: unknown): boolean {
    try { return this.recents.some((r) => r.path === realDirectory(dir)); } catch { return false; }
  }

  /** Remembers a folder as the most recent project. */
  open(dir: unknown): ProjectInfo {
    const real = realDirectory(dir);
    this.recents = [{ path: real, openedAt: Date.now() }, ...this.recents.filter((r) => r.path !== real)].slice(0, MAX_RECENT);
    this.save();
    return this.info(real);
  }

  forget(dir: string): void {
    this.recents = this.recents.filter((r) => r.path !== dir);
    this.save();
  }

  info(dir: string): ProjectInfo {
    const plan = detectRuntime(dir, this.platform);
    const run = this.running.get(dir);
    return {
      path: dir, name: path.basename(dir),
      runtime: plan ? { kind: plan.kind, label: plan.label } : null,
      running: Boolean(run), url: run?.url ?? this.last.get(dir)?.url ?? null, pid: run?.child.pid ?? null,
    };
  }

  /** IDE Companion: the dev server is already running outside Deepti (started from the person's editor or terminal). */
  adoptExternal(dir: string, url: string, pid: number | null): RunState {
    const real = realDirectory(dir);
    const state: RunState = { path: real, running: false, url, pid, exitCode: null, note: "Running outside Deepti (your editor or terminal)" };
    this.last.set(real, state);
    this.emit("state", state);
    return state;
  }

  state(dir: string): RunState {
    const run = this.running.get(dir);
    if (run) return { path: dir, running: true, url: run.url, pid: run.child.pid ?? null, exitCode: null, note: null };
    return this.last.get(dir) ?? { path: dir, running: false, url: null, pid: null, exitCode: null, note: null };
  }

  logs(dir: string): string[] {
    return [...(this.running.get(dir)?.lines ?? this.finishedLogs.get(dir) ?? [])];
  }

  private readonly finishedLogs = new Map<string, string[]>();

  // ---- running --------------------------------------------------------------------------------------

  start(dir: unknown): RunState {
    const real = realDirectory(dir);
    if (!this.isKnown(real)) throw new Error("Open the folder as a project first");
    if (this.running.has(real)) throw new Error("This project is already running");
    const plan = detectRuntime(real, this.platform);
    if (!plan) throw new Error("Could not tell how to run this folder. Add a package.json dev/start script, a run.sh, an app.py, or an index.html.");

    const win = this.platform === "win32";
    const child = this.spawnFn(plan.command, plan.args, {
      cwd: real,
      env: { ...process.env, ...plan.env, BROWSER: "none", FORCE_COLOR: "0", NO_COLOR: "1", PYTHONUNBUFFERED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: !win,
      shell: win,
      windowsHide: true,
    });
    const run: Running = { child, url: null, urlScore: -Infinity, lines: [], partial: { out: "", err: "" }, stopping: false, killTimer: null };
    this.running.set(real, run);
    this.finishedLogs.delete(real);
    this.push(real, run, `$ ${plan.label}`);

    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => this.feed(real, run, "out", chunk));
    child.stderr?.on("data", (chunk: string) => this.feed(real, run, "err", chunk));
    child.once("error", (error) => {
      this.push(real, run, `[could not start: ${error.message}]`);
      this.finish(real, run, null, `Could not start: ${error.message}`);
    });
    const ended = (code: number | null, signal: NodeJS.Signals | null) =>
      this.finish(real, run, code, run.stopping ? null : signal ? `Stopped by ${signal}` : code ? `Exited with code ${code}` : "Exited");
    // "close" (all output read) is the normal end; "exit" backs it up if a grandchild keeps the pipes open.
    child.once("close", ended);
    child.once("exit", (code, signal) => { const t = setTimeout(() => ended(code, signal), 250); t.unref?.(); });
    this.announce(real);
    return this.state(real);
  }

  private feed(dir: string, run: Running, stream: "out" | "err", chunk: string): void {
    const buffered = run.partial[stream] + chunk;
    const parts = buffered.split(/\r?\n|\r/u);
    run.partial[stream] = (parts.pop() ?? "").slice(-MAX_LINE);
    for (const raw of parts) this.push(dir, run, raw);
    // Servers often print their address without a trailing newline (prompts, progress): look at the tail too.
    this.detect(dir, run, run.partial[stream]);
  }

  private push(dir: string, run: Running, raw: string): void {
    const line = stripAnsi(raw).slice(0, MAX_LINE);
    if (!line.trim()) return;
    run.lines.push(line);
    if (run.lines.length > MAX_LOG_LINES) run.lines.splice(0, run.lines.length - MAX_LOG_LINES);
    this.emit("log", { path: dir, line });
    this.detect(dir, run, line);
  }

  private detect(dir: string, run: Running, text: string): void {
    const found = bestLocalUrl(text);
    if (!found || (run.url && found.score <= run.urlScore)) return; // keep the first address unless a better one shows up
    const changed = found.url !== run.url;
    run.url = found.url; run.urlScore = found.score;
    if (changed) this.announce(dir);
  }

  private announce(dir: string): void {
    this.emit("state", this.state(dir));
  }

  private finish(dir: string, run: Running, code: number | null, note: string | null): void {
    if (this.running.get(dir) !== run) return;
    if (run.killTimer) clearTimeout(run.killTimer);
    for (const rest of [run.partial.out, run.partial.err]) if (rest) this.push(dir, run, rest);
    this.running.delete(dir);
    this.finishedLogs.set(dir, run.lines);
    this.last.set(dir, { path: dir, running: false, url: run.url, pid: null, exitCode: code, note });
    this.announce(dir);
    this.emit(`finished:${dir}`);
  }

  /** Stops the dev server and everything it started. Resolves once it is gone (or has been force-killed). */
  stop(dir: string): Promise<void> {
    const run = this.running.get(dir);
    if (!run) return Promise.resolve();
    run.stopping = true;
    return new Promise((resolve) => {
      this.once(`finished:${dir}`, () => resolve()); // after the project is marked stopped
      this.signal(run, "SIGTERM");
      run.killTimer = setTimeout(() => this.signal(run, "SIGKILL"), KILL_AFTER_MS);
      run.killTimer.unref?.();
    });
  }

  private signal(run: Running, sig: NodeJS.Signals): void {
    const pid = run.child.pid;
    if (!pid) return;
    if (this.platform === "win32") {
      execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => undefined);
      return;
    }
    try { process.kill(-pid, sig); } catch {
      try { run.child.kill(sig); } catch { /* already gone */ }
    }
  }

  /** The window is gone: stop every dev server and wait for them. */
  async stopAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map((dir) => this.stop(dir)));
  }

  /** App is quitting: take every dev server down with it, even if a polite stop is ignored. */
  dispose(): void {
    for (const run of this.running.values()) {
      run.stopping = true;
      this.signal(run, "SIGTERM");
    }
    if (this.running.size > 0) {
      const survivors = [...this.running.values()];
      process.once("exit", () => { for (const run of survivors) this.signal(run, "SIGKILL"); });
    }
  }
}
