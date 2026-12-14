/**
 * IDE Companion Mode: instead of asking people to move into Deepti's editor, find the project and dev
 * server they already have running from Cursor, VS Code or Neovim, attach to them, and send
 * Click-to-Source jumps back to that editor. Pure parsing and ranking; the commands run in main.
 */

export type EditorId = "cursor" | "vscode" | "windsurf" | "zed" | "nvim";

export interface ListeningProcess { pid: number; command: string; port: number; host: string }
export interface DevServer { pid: number; command: string; port: number; url: string; cwd: string | null; root: string | null }
export interface EditorWindow { editor: EditorId; folder: string }
export interface Candidate { root: string; editor: EditorId | null; servers: DevServer[]; score: number; why: string }

const DEV_COMMANDS = /^(node|bun|deno|python\d?(\.\d+)?|ruby|php|java|go|cargo|uvicorn|gunicorn|flask|rails|vite|next-server|nuxt|astro|esbuild|webpack|parcel|turbo|pnpm|npm|yarn|hugo|jekyll|caddy|http-server|serve)$/iu;
const SKIP_PORTS = new Set([22, 53, 80, 443, 3210, 5432, 3306, 6379, 27017, 9229, 11434]);

/** Parses `lsof -nP -iTCP -sTCP:LISTEN -Fpcn` (fields: p<pid>, c<command>, n<host:port>). */
export function parseLsofListen(out: string): ListeningProcess[] {
  const found = new Map<string, ListeningProcess>();
  let pid = 0;
  let command = "";
  for (const line of out.split("\n")) {
    const tag = line[0];
    const val = line.slice(1).trim();
    if (tag === "p") pid = Number(val);
    else if (tag === "c") command = val;
    else if (tag === "n") {
      const m = /^(.*):(\d+)$/u.exec(val);
      if (!m || !pid) continue;
      const host = m[1]!.replace(/^\[|\]$/gu, "");
      const port = Number(m[2]);
      found.set(`${pid}:${port}`, { pid, command, port, host });
    }
  }
  return [...found.values()];
}

/** Parses `lsof -a -p <pids> -d cwd -Fpn` into pid → cwd. */
export function parseLsofCwd(out: string): Map<number, string> {
  const map = new Map<number, string>();
  let pid = 0;
  for (const line of out.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1));
    else if (line[0] === "n" && pid) map.set(pid, line.slice(1));
  }
  return map;
}

export function isLocalHost(host: string): boolean {
  return ["127.0.0.1", "localhost", "::1", "*", "0.0.0.0", "::"].includes(host);
}

/** Listening processes that look like a dev server a person would open in a browser. */
export function devServers(list: ListeningProcess[]): ListeningProcess[] {
  return list.filter((p) => isLocalHost(p.host) && p.port >= 1024 && !SKIP_PORTS.has(p.port) && DEV_COMMANDS.test(p.command.split("/").pop() ?? ""));
}

/** VS Code / Cursor / Windsurf keep their open windows in storage.json (globalStorage). */
export function parseEditorStorage(json: string, editor: EditorId): EditorWindow[] {
  let data: unknown;
  try { data = JSON.parse(json); } catch { return []; }
  const ws = (data as { windowsState?: { lastActiveWindow?: { folder?: string }; openedWindows?: Array<{ folder?: string }> } }).windowsState;
  const folders = [ws?.lastActiveWindow?.folder, ...(ws?.openedWindows ?? []).map((w) => w.folder)];
  const out: EditorWindow[] = [];
  for (const f of folders) {
    if (typeof f !== "string" || !f.startsWith("file://")) continue;
    try {
      const p = decodeURIComponent(new URL(f).pathname);
      if (!out.some((o) => o.folder === p)) out.push({ editor, folder: p });
    } catch { /* not a local folder */ }
  }
  return out;
}

const inside = (child: string, parent: string): boolean => child === parent || child.startsWith(parent.endsWith("/") ? parent : `${parent}/`);

/**
 * One candidate per project folder: dev servers grouped by their git root, matched with the editor
 * windows showing that folder. A folder open in an editor with a running server ranks first.
 */
export function rankCandidates(servers: DevServer[], windows: EditorWindow[]): Candidate[] {
  const byRoot = new Map<string, Candidate>();
  for (const s of servers) {
    const root = s.root ?? s.cwd;
    if (!root) continue;
    const c = byRoot.get(root) ?? { root, editor: null, servers: [], score: 0, why: "" };
    c.servers.push(s);
    byRoot.set(root, c);
  }
  for (const w of windows) {
    const hit = [...byRoot.values()].find((c) => inside(c.root, w.folder) || inside(w.folder, c.root));
    if (hit) { hit.editor ??= w.editor; continue; }
    if (!byRoot.has(w.folder)) byRoot.set(w.folder, { root: w.folder, editor: w.editor, servers: [], score: 0, why: "" });
  }
  const ordered = windows.map((w) => w.folder);
  for (const c of byRoot.values()) {
    const rank = ordered.findIndex((f) => inside(c.root, f) || inside(f, c.root));
    c.score = (c.servers.length ? 10 : 0) + (c.editor ? 5 : 0) + (rank === 0 ? 2 : 0);
    c.servers.sort((a, b) => a.port - b.port);
    c.why = c.servers.length && c.editor ? `open in ${editorName(c.editor)} with ${c.servers[0]!.command} on :${c.servers[0]!.port}`
      : c.servers.length ? `${c.servers[0]!.command} serving :${c.servers[0]!.port}` : `open in ${editorName(c.editor!)} (no dev server running)`;
  }
  return [...byRoot.values()].sort((a, b) => b.score - a.score || a.root.localeCompare(b.root));
}

export function editorName(e: EditorId): string {
  return { cursor: "Cursor", vscode: "VS Code", windsurf: "Windsurf", zed: "Zed", nvim: "Neovim" }[e];
}

/** A link that opens file:line in the person's editor (handled by the OS). Neovim has no URL scheme. */
export function editorUrl(editor: EditorId, absPath: string, line: number, column = 1): string | null {
  const p = absPath.split("/").map(encodeURIComponent).join("/");
  const at = `${p}:${Math.max(1, Math.floor(line))}:${Math.max(1, Math.floor(column))}`;
  switch (editor) {
    case "cursor": return `cursor://file${at}`;
    case "vscode": return `vscode://file${at}`;
    case "windsurf": return `windsurf://file${at}`;
    case "zed": return `zed://file${at}`;
    default: return null;
  }
}

/** Neovim: `nvim --server <socket> --remote-send` keys that open file at line, quoted for Vim. */
export function nvimRemoteKeys(absPath: string, line: number): string {
  const escaped = absPath.replace(/([ \\|"%#])/gu, "\\$1");
  return `<C-\\><C-N>:e +${Math.max(1, Math.floor(line))} ${escaped}<CR>`;
}

/** The address a browser should open for a dev server. */
export function serverUrl(port: number): string {
  return `http://localhost:${port}`;
}
