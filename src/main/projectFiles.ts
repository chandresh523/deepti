import * as fs from "node:fs";
import * as path from "node:path";

/**
 * File access for the Code workspace, confined to one project folder.
 *
 * Every path arrives as a project-relative string from the renderer and is resolved with realpath, so `..`,
 * absolute paths, symlinks that point outside the folder, and `.git` internals (hooks run code) are refused.
 */

export class ProjectFileError extends Error {
  constructor(message: string, readonly code: "outside" | "forbidden" | "missing" | "toolarge" | "conflict" | "invalid" = "invalid") { super(message); }
}

export const SKIP_DIRS = new Set([
  ".git", "node_modules", "dist", "build", "out", ".next", ".nuxt", ".svelte-kit", ".turbo", ".parcel-cache", ".cache", "coverage",
  ".venv", "venv", "env", "__pycache__", ".pytest_cache", ".mypy_cache", "target", ".gradle", ".idea", "vendor", "Pods", ".terraform",
  "site-packages", ".ruff_cache", ".tox", ".eggs", ".claude-flow",
]);

/** A directory the file index should not descend into: a known cache/dependency folder, an egg-info, or any Python virtualenv whatever it is called (it holds a pyvenv.cfg). */
export const isSkippedDir = (name: string, full: string): boolean =>
  SKIP_DIRS.has(name) || name.endsWith(".egg-info") || fs.existsSync(path.join(full, "pyvenv.cfg"));
const SKIP_FILES = new Set([".DS_Store", "Thumbs.db"]);
export const MAX_READ = 2 * 1024 * 1024;
export const MAX_WRITE = 8 * 1024 * 1024;
const MAX_SEARCH_FILE = 1024 * 1024;
const MAX_LINE = 2000;

export interface TreeResult { files: string[]; truncated: boolean }
export interface ReadResult { path: string; content: string; size: number; mtimeMs: number; binary: boolean; tooLarge: boolean; language: string }
export interface SearchHit { path: string; line: number; column: number; text: string }
export interface SearchResult { hits: SearchHit[]; truncated: boolean; files: number }

const LANGUAGES: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", css: "css", scss: "scss", less: "less", html: "html", htm: "html", vue: "html", svelte: "html", md: "markdown",
  py: "python", rb: "ruby", go: "go", rs: "rust", java: "java", kt: "kotlin", c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", cs: "csharp",
  php: "php", sh: "shell", bash: "shell", zsh: "shell", yml: "yaml", yaml: "yaml", toml: "ini", ini: "ini", xml: "xml", svg: "xml", sql: "sql", swift: "swift",
};
export const languageFor = (file: string): string => LANGUAGES[path.extname(file).slice(1).toLowerCase()] ?? "plaintext";

/** `a/b/../c` style strings from the UI: relative, forward slashes, no NUL, nothing that starts at the filesystem root. */
function cleanRelative(rel: unknown): string {
  if (typeof rel !== "string" || rel.length === 0 || rel.length > 1024) throw new ProjectFileError("Invalid path");
  if (rel.includes("\0")) throw new ProjectFileError("Invalid path");
  const normalised = rel.replace(/\\/gu, "/");
  if (path.posix.isAbsolute(normalised) || /^[a-z]:/iu.test(normalised)) throw new ProjectFileError("Path must be inside the project", "outside");
  return normalised;
}

export class ProjectFiles {
  readonly root: string;

  constructor(root: string) {
    try { this.root = fs.realpathSync(root); } catch { throw new ProjectFileError("Project folder does not exist", "missing"); }
  }

  private contained(real: string): boolean {
    return real === this.root || real.startsWith(this.root + path.sep);
  }

  private forbidden(rel: string): boolean {
    return rel.split("/").some((part) => part === ".git");
  }

  /**
   * Absolute path for a project-relative one. The deepest existing ancestor is realpath-resolved and must stay
   * inside the project, which also covers files that do not exist yet.
   */
  resolve(rel: unknown): string {
    const clean = cleanRelative(rel);
    const joined = path.resolve(this.root, clean);
    if (!this.contained(joined)) throw new ProjectFileError("Path escapes the project folder", "outside");
    const relative = path.relative(this.root, joined).split(path.sep).join("/");
    if (this.forbidden(relative)) throw new ProjectFileError("The .git folder is not available here", "forbidden");
    let probe = joined;
    for (;;) {
      try {
        const real = fs.realpathSync(probe);
        if (!this.contained(real)) throw new ProjectFileError("Path escapes the project folder", "outside");
        const rest = path.relative(probe, joined);
        const full = rest ? path.join(real, rest) : real;
        if (this.forbidden(path.relative(this.root, full).split(path.sep).join("/"))) throw new ProjectFileError("The .git folder is not available here", "forbidden");
        return full;
      } catch (error) {
        if (error instanceof ProjectFileError) throw error;
        const parent = path.dirname(probe);
        if (parent === probe || !this.contained(parent)) throw new ProjectFileError("Path escapes the project folder", "outside");
        probe = parent;
      }
    }
  }

  relative(absolute: string): string {
    return path.relative(this.root, absolute).split(path.sep).join("/");
  }

  // ---- tree ---------------------------------------------------------------------------------------
  list(maxDepth = 8, maxEntries = 6000): TreeResult {
    const files: string[] = [];
    let truncated = false;
    const walk = (dir: string, depth: number): void => {
      if (truncated) return;
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (files.length >= maxEntries) { truncated = true; return; }
        if (entry.isSymbolicLink()) continue; // never follow links out of (or around inside) the project
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const skipped = isSkippedDir(entry.name, full);
          if (skipped || depth >= maxDepth) { if (depth >= maxDepth && !skipped) truncated = true; continue; }
          walk(full, depth + 1);
        } else if (entry.isFile() && !SKIP_FILES.has(entry.name)) files.push(this.relative(full));
      }
    };
    walk(this.root, 0);
    return { files, truncated };
  }

  // ---- read / write -------------------------------------------------------------------------------
  stat(rel: unknown): { mtimeMs: number; size: number } | null {
    try {
      const s = fs.statSync(this.resolve(rel));
      return s.isFile() ? { mtimeMs: s.mtimeMs, size: s.size } : null;
    } catch (error) {
      if (error instanceof ProjectFileError) throw error;
      return null;
    }
  }

  read(rel: unknown): ReadResult {
    const abs = this.resolve(rel);
    let st: fs.Stats;
    try { st = fs.statSync(abs); } catch { throw new ProjectFileError("File not found", "missing"); }
    if (!st.isFile()) throw new ProjectFileError("Not a file", "invalid");
    const relative = this.relative(abs);
    const base = { path: relative, size: st.size, mtimeMs: st.mtimeMs, language: languageFor(relative) };
    if (st.size > MAX_READ) return { ...base, content: "", binary: false, tooLarge: true };
    const buffer = fs.readFileSync(abs);
    if (buffer.subarray(0, 8000).includes(0)) return { ...base, content: "", binary: true, tooLarge: false };
    return { ...base, content: buffer.toString("utf8"), binary: false, tooLarge: false };
  }

  /** Writes atomically. `expectedMtimeMs` guards against overwriting something an agent changed meanwhile. */
  write(rel: unknown, content: unknown, expectedMtimeMs?: unknown): { mtimeMs: number; size: number } {
    if (typeof content !== "string") throw new ProjectFileError("Content must be text");
    if (Buffer.byteLength(content) > MAX_WRITE) throw new ProjectFileError("File is too large to save here", "toolarge");
    const abs = this.resolve(rel);
    let mode = 0o644;
    try {
      const st = fs.statSync(abs);
      if (!st.isFile()) throw new ProjectFileError("Not a file", "invalid");
      mode = st.mode & 0o777;
      if (typeof expectedMtimeMs === "number" && Math.abs(st.mtimeMs - expectedMtimeMs) > 1) throw new ProjectFileError("The file changed on disk since you opened it", "conflict");
    } catch (error) {
      if (error instanceof ProjectFileError) throw error;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const real = fs.realpathSync(path.dirname(abs));
    if (!this.contained(real)) throw new ProjectFileError("Path escapes the project folder", "outside");
    const tmp = path.join(real, `.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`);
    try {
      fs.writeFileSync(tmp, content, { mode });
      fs.renameSync(tmp, path.join(real, path.basename(abs)));
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    const st = fs.statSync(abs);
    return { mtimeMs: st.mtimeMs, size: st.size };
  }

  // ---- search -------------------------------------------------------------------------------------
  search(query: unknown, opts: { caseSensitive?: boolean; maxResults?: number; budgetMs?: number } = {}): SearchResult {
    if (typeof query !== "string" || query.length === 0 || query.length > 300) throw new ProjectFileError("Enter something to search for");
    const max = Math.min(1000, Math.max(1, opts.maxResults ?? 300));
    const deadline = Date.now() + (opts.budgetMs ?? 3000);
    // Literal search only: a user-supplied regular expression could hang the main process (catastrophic backtracking).
    let matcher: (line: string) => number;
    if (opts.caseSensitive) matcher = (line) => line.indexOf(query);
    else {
      const needle = query.toLowerCase();
      matcher = (line) => line.toLowerCase().indexOf(needle);
    }
    const hits: SearchHit[] = [];
    let scanned = 0;
    let truncated = false;
    const { files, truncated: listTruncated } = this.list(12, 20000);
    truncated = listTruncated;
    for (const rel of files) {
      if (Date.now() > deadline || hits.length >= max) { truncated = true; break; }
      let buffer: Buffer;
      try {
        const abs = path.join(this.root, rel);
        if (fs.statSync(abs).size > MAX_SEARCH_FILE) continue;
        buffer = fs.readFileSync(abs);
      } catch { continue; }
      if (buffer.subarray(0, 8000).includes(0)) continue;
      scanned += 1;
      const text = buffer.toString("utf8");
      // One pass over the whole file rules out most files before any per-line work (case-folding every line was the slow part).
      if (!(opts.caseSensitive ? text.includes(query) : text.toLowerCase().includes(query.toLowerCase()))) continue;
      const lines = text.split(/\r?\n/u);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        if (line.length > MAX_LINE * 5) continue;
        const col = matcher(line);
        if (col >= 0) {
          hits.push({ path: rel, line: i + 1, column: col + 1, text: line.trim().slice(0, 200) });
          if (hits.length >= max) break;
        }
      }
    }
    return { hits, truncated, files: scanned };
  }
}
