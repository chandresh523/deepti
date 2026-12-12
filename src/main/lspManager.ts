import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LspConnection } from "./lspClient";
import { languageFor, type ProjectFiles } from "./projectFiles";

export type ServerId = "ts" | "python" | "css";

export interface ServerSpec { id: ServerId; name: string; bins: string[]; args: string[]; ids: string[] }

export const SPECS: ServerSpec[] = [
  { id: "ts", name: "TypeScript", bins: ["typescript-language-server"], args: ["--stdio"], ids: ["typescript", "javascript"] },
  { id: "python", name: "Python (Pyright)", bins: ["pyright-langserver"], args: ["--stdio"], ids: ["python"] },
  { id: "css", name: "CSS", bins: ["vscode-css-language-server", "vscode-css-languageserver"], args: ["--stdio"], ids: ["css", "scss", "less"] },
];

export interface ServerStatus {
  id: ServerId; name: string;
  state: "idle" | "unavailable" | "untrusted" | "starting" | "ready" | "failed";
  detail: string;
}

export interface Diagnostic { range: { start: { line: number; character: number }; end: { line: number; character: number } }; severity?: number; message: string; source?: string; code?: string | number }

export function lspLanguageId(rel: string): string {
  const ext = path.extname(rel).slice(1).toLowerCase();
  if (ext === "tsx") return "typescriptreact";
  if (ext === "jsx") return "javascriptreact";
  return languageFor(rel);
}

const serverFor = (rel: string, specs: ServerSpec[]): ServerSpec | undefined => {
  const lang = languageFor(rel);
  return specs.find((s) => s.ids.includes(lang));
};

export interface FoundBinary { path: string; local: boolean }

/** Looks on PATH first. A project's own node_modules/.bin is project code, so it is used only when the person has trusted it. */
export function findBinary(names: string[], root: string | null, allowLocal: boolean, pathEnv: string | undefined = process.env.PATH, platform: NodeJS.Platform = process.platform): FoundBinary | null {
  const exts = platform === "win32" ? [".cmd", ".exe", ""] : [""];
  const executable = (file: string): boolean => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; } };
  for (const dir of (pathEnv ?? "").split(path.delimiter).filter(Boolean)) {
    for (const name of names) for (const ext of exts) { const f = path.join(dir, name + ext); if (executable(f)) return { path: f, local: false }; }
  }
  if (allowLocal && root) {
    for (const name of names) for (const ext of exts) {
      const f = path.join(root, "node_modules", ".bin", name + ext);
      if (executable(f)) return { path: f, local: true };
    }
  }
  return null;
}

export function hasLocalBinary(names: string[], root: string): boolean {
  return findBinary(names, root, true, "")?.local === true;
}

interface Live { spec: ServerSpec; child: ChildProcess; conn: LspConnection; docs: Map<string, number> }

export interface LspOptions {
  specs?: ServerSpec[];
  pathEnv?: string;
  spawnImpl?: typeof nodeSpawn;
  onDiagnostics: (rel: string, serverId: ServerId, list: Diagnostic[]) => void;
  onStatus: (statuses: ServerStatus[]) => void;
}

export class LspManager {
  private files: ProjectFiles | null = null;
  private allowLocal = false;
  private readonly live = new Map<ServerId, Live>();
  private readonly starting = new Map<ServerId, Promise<Live | null>>();
  private readonly status = new Map<ServerId, ServerStatus>();
  private readonly specs: ServerSpec[];
  private generation = 0;

  constructor(private readonly opts: LspOptions) {
    this.specs = opts.specs ?? SPECS;
    this.resetStatus();
  }

  private resetStatus(): void {
    this.status.clear();
    for (const s of this.specs) this.status.set(s.id, { id: s.id, name: s.name, state: "idle", detail: "Starts when you open a matching file" });
  }

  statuses(): ServerStatus[] { return [...this.status.values()]; }

  private set(id: ServerId, state: ServerStatus["state"], detail: string): void {
    const spec = this.specs.find((s) => s.id === id)!;
    this.status.set(id, { id, name: spec.name, state, detail });
    this.opts.onStatus(this.statuses());
  }

  /** Switching projects (or closing) stops every server that was started for the previous one. */
  async setProject(files: ProjectFiles | null): Promise<void> {
    if (this.files?.root === files?.root) return;
    this.generation += 1;
    await this.stopAll();
    this.files = files;
    this.allowLocal = false;
    this.resetStatus();
    this.opts.onStatus(this.statuses());
  }

  /** The person trusts this project's own node_modules/.bin language servers for this session. */
  async trustLocal(): Promise<void> {
    this.allowLocal = true;
    for (const s of this.specs) if (this.status.get(s.id)?.state === "untrusted") this.set(s.id, "idle", "Starts when you open a matching file");
  }

  private async start(spec: ServerSpec): Promise<Live | null> {
    const files = this.files;
    if (!files) return null;
    const generation = this.generation;
    const found = findBinary(spec.bins, files.root, this.allowLocal, this.opts.pathEnv ?? process.env.PATH);
    if (!found) {
      const local = hasLocalBinary(spec.bins, files.root);
      if (local) this.set(spec.id, "untrusted", `${spec.bins[0]} is in this project's node_modules. Trust it to use it, or install it globally.`);
      else this.set(spec.id, "unavailable", `${spec.bins[0]} is not installed. Using the editor's built-in language support.`);
      return null;
    }
    this.set(spec.id, "starting", `Starting ${spec.bins[0]}…`);
    const spawn = this.opts.spawnImpl ?? nodeSpawn;
    let child: ChildProcess;
    try {
      child = spawn(found.path, spec.args, { cwd: files.root, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: process.platform === "win32" });
    } catch (error) {
      this.set(spec.id, "failed", `Could not start: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    if (!child.stdin || !child.stdout) { child.kill(); this.set(spec.id, "failed", "Could not open the server's pipes"); return null; }
    child.stderr?.resume();
    const conn = new LspConnection({ stdin: child.stdin, stdout: child.stdout });
    const live: Live = { spec, child, conn, docs: new Map() };
    child.once("error", (e) => { if (this.live.get(spec.id) === live) this.set(spec.id, "failed", `Could not start: ${e.message}`); });
    conn.on("close", () => {
      if (this.live.get(spec.id) === live) { this.live.delete(spec.id); this.set(spec.id, "failed", "The server stopped. Using built-in language support."); }
    });
    conn.on("notification", (n: { method: string; params: unknown }) => {
      if (n.method !== "textDocument/publishDiagnostics") return;
      const p = n.params as { uri?: unknown; diagnostics?: unknown } | null;
      if (!p || typeof p.uri !== "string" || !Array.isArray(p.diagnostics)) return;
      const rel = this.relFromUri(p.uri);
      if (rel) this.opts.onDiagnostics(rel, spec.id, p.diagnostics.slice(0, 500) as Diagnostic[]);
    });
    try {
      await conn.request("initialize", {
        processId: process.pid, rootUri: pathToFileURL(files.root).href, clientInfo: { name: "agent-browser" },
        workspaceFolders: [{ uri: pathToFileURL(files.root).href, name: path.basename(files.root) }],
        capabilities: {
          workspace: { configuration: true, workspaceFolders: true },
          textDocument: {
            synchronization: { dynamicRegistration: false, didSave: false },
            completion: { completionItem: { snippetSupport: false, documentationFormat: ["markdown", "plaintext"] } },
            hover: { contentFormat: ["markdown", "plaintext"] },
            definition: { linkSupport: false },
            publishDiagnostics: { relatedInformation: false },
          },
        },
      }, 20000);
      conn.notify("initialized", {});
    } catch (error) {
      child.kill();
      this.set(spec.id, "failed", `${spec.bins[0]} did not start: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
    if (generation !== this.generation) { void conn.stop(); child.kill(); return null; } // the project changed while it started
    this.live.set(spec.id, live);
    this.set(spec.id, "ready", `${spec.name} language server is running`);
    return live;
  }

  private ensure(spec: ServerSpec): Promise<Live | null> {
    const existing = this.live.get(spec.id);
    if (existing) return Promise.resolve(existing);
    let pending = this.starting.get(spec.id);
    if (!pending) {
      pending = this.start(spec).finally(() => this.starting.delete(spec.id));
      this.starting.set(spec.id, pending);
    }
    return pending;
  }

  private uriFor(rel: string): { uri: string; spec: ServerSpec } | null {
    if (!this.files) return null;
    const spec = serverFor(rel, this.specs);
    if (!spec) return null;
    return { uri: pathToFileURL(this.files.resolve(rel)).href, spec };
  }

  private relFromUri(uri: string): string | null {
    if (!this.files || !uri.startsWith("file:")) return null;
    try {
      const abs = fs.realpathSync(fileURLToPath(uri));
      const rel = this.files.relative(abs);
      return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : null;
    } catch { return null; }
  }

  /** Tells the server about a document. Resolves false when no server handles it (the editor keeps its built-in support). */
  async open(rel: string, version: number, text: string): Promise<boolean> {
    const target = this.uriFor(rel);
    if (!target) return false;
    const live = await this.ensure(target.spec);
    if (!live) return false;
    if (live.docs.has(target.uri)) this.change(rel, version, text);
    else {
      live.docs.set(target.uri, version);
      live.conn.notify("textDocument/didOpen", { textDocument: { uri: target.uri, languageId: lspLanguageId(rel), version, text } });
    }
    return true;
  }

  change(rel: string, version: number, text: string): void {
    const target = this.uriFor(rel);
    const live = target && this.live.get(target.spec.id);
    if (!target || !live || !live.docs.has(target.uri)) return;
    live.docs.set(target.uri, version);
    live.conn.notify("textDocument/didChange", { textDocument: { uri: target.uri, version }, contentChanges: [{ text }] });
  }

  close(rel: string): void {
    const target = this.uriFor(rel);
    const live = target && this.live.get(target.spec.id);
    if (!target || !live || !live.docs.delete(target.uri)) return;
    live.conn.notify("textDocument/didClose", { textDocument: { uri: target.uri } });
    this.opts.onDiagnostics(rel, live.spec.id, []);
  }

  async request(kind: "completion" | "hover" | "definition", rel: string, line: number, character: number): Promise<unknown> {
    const target = this.uriFor(rel);
    const live = target && this.live.get(target.spec.id);
    if (!target || !live || !live.docs.has(target.uri)) return null;
    const textDocument = { uri: target.uri };
    const position = { line: Math.max(0, Math.floor(line)), character: Math.max(0, Math.floor(character)) };
    const method = kind === "completion" ? "textDocument/completion" : kind === "hover" ? "textDocument/hover" : "textDocument/definition";
    try {
      const raw = await live.conn.request(method, { textDocument, position });
      return kind === "completion" ? normaliseCompletion(raw) : kind === "hover" ? normaliseHover(raw) : this.normaliseDefinition(raw);
    } catch { return null; }
  }

  private normaliseDefinition(raw: unknown): Array<{ path: string; line: number; character: number; endLine: number; endCharacter: number }> {
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    const out = [];
    for (const item of list.slice(0, 20)) {
      const loc = item as { uri?: unknown; targetUri?: unknown; range?: PosRange; targetSelectionRange?: PosRange; targetRange?: PosRange };
      const uri = typeof loc.targetUri === "string" ? loc.targetUri : typeof loc.uri === "string" ? loc.uri : null;
      const range = loc.targetSelectionRange ?? loc.range ?? loc.targetRange;
      const rel = uri ? this.relFromUri(uri) : null;
      if (!rel || !range) continue; // definitions outside the project (the TypeScript lib files, other disks) are not opened
      out.push({ path: rel, line: range.start.line, character: range.start.character, endLine: range.end.line, endCharacter: range.end.character });
    }
    return out;
  }

  async stopAll(): Promise<void> {
    const all = [...this.live.values()];
    this.live.clear();
    await Promise.all(all.map(async (l) => {
      await l.conn.stop();
      const killer = setTimeout(() => l.child.kill("SIGKILL"), 1500);
      killer.unref?.();
      l.child.kill("SIGTERM");
    }));
  }

  /** App is quitting: no time to be polite. */
  dispose(): void {
    for (const l of this.live.values()) { try { l.child.kill("SIGKILL"); } catch { /* gone */ } }
    this.live.clear();
  }
}

interface PosRange { start: { line: number; character: number }; end: { line: number; character: number } }
const clip = (s: unknown, n: number): string => (typeof s === "string" ? s.slice(0, n) : "");
const markup = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && typeof (v as { value?: unknown }).value === "string") {
    const m = v as { value: string; language?: string };
    return m.language ? `\`\`\`${m.language}\n${m.value}\n\`\`\`` : m.value;
  }
  return "";
};

export function normaliseHover(raw: unknown): { contents: string; range?: PosRange } | null {
  const h = raw as { contents?: unknown; range?: PosRange } | null;
  if (!h || h.contents === undefined) return null;
  const text = (Array.isArray(h.contents) ? h.contents.map(markup).filter(Boolean).join("\n\n") : markup(h.contents)).slice(0, 8000);
  return text ? { contents: text, ...(h.range ? { range: h.range } : {}) } : null;
}

export function normaliseCompletion(raw: unknown): { items: Array<Record<string, unknown>>; incomplete: boolean } {
  const list = Array.isArray(raw) ? raw : (raw as { items?: unknown[] } | null)?.items ?? [];
  const incomplete = !Array.isArray(raw) && Boolean((raw as { isIncomplete?: boolean } | null)?.isIncomplete);
  const items = list.slice(0, 300).flatMap((i) => {
    const it = i as { label?: unknown; kind?: unknown; detail?: unknown; documentation?: unknown; insertText?: unknown; sortText?: unknown; filterText?: unknown; insertTextFormat?: unknown; textEdit?: { range?: PosRange; newText?: unknown; replace?: PosRange } };
    const label = typeof it.label === "string" ? it.label : typeof (it.label as { label?: unknown })?.label === "string" ? (it.label as { label: string }).label : "";
    if (!label) return [];
    const edit = it.textEdit && typeof it.textEdit.newText === "string" ? { range: it.textEdit.range ?? it.textEdit.replace, newText: it.textEdit.newText.slice(0, 4000) } : undefined;
    return [{
      label: label.slice(0, 200), kind: typeof it.kind === "number" ? it.kind : 1, detail: clip(it.detail, 300), documentation: markup(it.documentation).slice(0, 2000),
      insertText: clip(it.insertText, 4000) || undefined, sortText: clip(it.sortText, 100) || undefined, filterText: clip(it.filterText, 200) || undefined,
      insertTextFormat: it.insertTextFormat === 2 ? 2 : 1, ...(edit?.range ? { textEdit: edit } : {}),
    }];
  });
  return { items, incomplete };
}
