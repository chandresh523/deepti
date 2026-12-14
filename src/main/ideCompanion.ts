import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  devServers, editorUrl, nvimRemoteKeys, parseEditorStorage, parseLsofCwd, parseLsofListen, rankCandidates, serverUrl,
  type Candidate, type DevServer, type EditorId, type EditorWindow,
} from "../domain/ideCompanion";

/** Finds what the person already has running (editor windows, dev servers) and opens files back in their editor. */

const run = (cmd: string, args: string[]): Promise<string> => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 5_000, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" }, (_e, stdout) => resolve(stdout ?? ""));
});

export function gitRoot(dir: string): string | null {
  let d = dir;
  for (let i = 0; i < 40; i += 1) {
    try { if (fs.existsSync(path.join(d, ".git"))) return d; } catch { return null; }
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

const EDITOR_DIRS: Array<[EditorId, string]> = [["cursor", "Cursor"], ["vscode", "Code"], ["windsurf", "Windsurf"]];

function editorStorageFiles(home = os.homedir(), platform = process.platform): Array<[EditorId, string]> {
  const base = platform === "darwin" ? path.join(home, "Library", "Application Support") : platform === "win32" ? process.env.APPDATA ?? "" : path.join(home, ".config");
  return EDITOR_DIRS.map(([id, dir]) => [id, path.join(base, dir, "User", "globalStorage", "storage.json")]);
}

async function pidsOf(name: string): Promise<number[]> {
  return (await run("pgrep", ["-x", name])).split("\n").map(Number).filter((n) => n > 0);
}

async function cwdOf(pids: number[]): Promise<Map<number, string>> {
  if (!pids.length) return new Map();
  return parseLsofCwd(await run("lsof", ["-a", "-p", pids.join(","), "-d", "cwd", "-Fpn"]));
}

/** Neovim's default server socket for a pid ($XDG_RUNTIME_DIR or $TMPDIR/nvim.<user>/…/nvim.<pid>.0). */
function nvimSocket(pid: number): string | null {
  const roots = [process.env.XDG_RUNTIME_DIR, path.join(os.tmpdir(), `nvim.${os.userInfo().username}`)].filter((r): r is string => Boolean(r));
  for (const root of roots) {
    try {
      for (const entry of fs.readdirSync(root, { recursive: true }) as string[]) {
        if (path.basename(entry) === `nvim.${pid}.0`) return path.join(root, entry);
      }
    } catch { /* no such folder */ }
  }
  return null;
}

export interface Scan { candidates: Candidate[]; nvimSockets: Record<string, string>; scannedAt: number }

export async function scan(): Promise<Scan> {
  const listening = devServers(parseLsofListen(await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"])));
  const cwds = await cwdOf([...new Set(listening.map((l) => l.pid))]);
  const servers: DevServer[] = listening.map((l) => {
    const cwd = cwds.get(l.pid) ?? null;
    return { pid: l.pid, command: l.command, port: l.port, url: serverUrl(l.port), cwd, root: cwd ? gitRoot(cwd) ?? cwd : null };
  });
  const windows: EditorWindow[] = [];
  for (const [id, file] of editorStorageFiles()) {
    try { windows.push(...parseEditorStorage(fs.readFileSync(file, "utf8"), id)); } catch { /* editor not installed */ }
  }
  const nvimSockets: Record<string, string> = {};
  const nvimPids = await pidsOf("nvim");
  for (const [pid, cwd] of await cwdOf(nvimPids)) {
    const root = gitRoot(cwd) ?? cwd;
    windows.push({ editor: "nvim", folder: root });
    const socket = nvimSocket(pid);
    if (socket) nvimSockets[root] = socket;
  }
  const home = os.homedir();
  const candidates = rankCandidates(servers, windows).filter((c) => c.root !== home && c.root !== "/" && fs.existsSync(c.root));
  return { candidates: candidates.slice(0, 12), nvimSockets, scannedAt: Date.now() };
}

/** Opens file:line in the attached editor. False when that editor cannot be reached (caller falls back to Deepti's editor). */
export async function openInEditor(editor: EditorId, absPath: string, line: number, column: number, nvimSocket: string | null, openExternal: (url: string) => Promise<void>): Promise<boolean> {
  if (editor === "nvim") {
    if (!nvimSocket) return false;
    return new Promise((resolve) => {
      const child = spawn("nvim", ["--server", nvimSocket, "--remote-send", nvimRemoteKeys(absPath, line)], { stdio: "ignore" });
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    });
  }
  const url = editorUrl(editor, absPath, line, column);
  if (!url) return false;
  await openExternal(url);
  return true;
}
