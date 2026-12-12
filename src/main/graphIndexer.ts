import * as fs from "node:fs";
import * as path from "node:path";
import type { ProjectFiles } from "./projectFiles";

/**
 * Static code index for the Knowledge Graph: files, exported symbols, API routes and environment variable
 * NAMES, with the edges between them. It is regex-based on purpose (fast, no parser dependencies) and honest
 * about it: it finds the common shapes, not every possible one. Values of environment variables are never read.
 */

export type NodeType = "File" | "Symbol" | "ApiRoute" | "EnvVar" | "BrowserRoute" | "NetworkError" | "DomWarning" | "ResearchNote";
export type EdgeType = "imports" | "defines" | "exposes_route" | "calls_api" | "uses_env" | "fails_at" | "renders" | "references";

export interface GNode { id: string; type: NodeType; label: string; path?: string; line?: number; meta?: Record<string, string | number> }
export interface GEdge { from: string; to: string; type: EdgeType }
export interface Indexed { nodes: GNode[]; edges: GEdge[]; truncated: boolean; files: number }

const SOURCE = new Set(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "vue", "svelte", "py", "html"]);
const JS_LIKE = new Set(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "vue", "svelte"]);
const RESOLVE_EXT = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".vue", ".svelte", ".json", "/index.ts", "/index.tsx", "/index.js", "/index.jsx", "/index.mjs"];
const MAX_FILE = 512 * 1024;
const MAX_FILES = 2500;
const MAX_SYMBOLS_PER_FILE = 40;
const METHODS = "get|post|put|patch|delete|head|options|all";

export const fileId = (p: string): string => `file:${p}`;
export const symId = (p: string, name: string): string => `sym:${p}#${name}`;
export const routeId = (method: string, p: string): string => `route:${method.toUpperCase()} ${p}`;
export const envId = (name: string): string => `env:${name}`;

const lineOf = (text: string, index: number): number => {
  let n = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) n += 1;
  return n;
};

/** A path pattern like /users/:id or /users/[id] as a regex over concrete paths. */
export function routeMatcher(pattern: string): RegExp {
  const parts = pattern.split("/").map((seg) => (/^(:[\w-]+|\[\.{0,3}[\w-]+\]|\{[\w-]+\})$/u.test(seg) ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")));
  return new RegExp(`^${parts.join("/")}/?$`, "u");
}

function resolveImport(pf: ProjectFiles, from: string, spec: string, all: Set<string>): string | null {
  if (!spec.startsWith(".") && !spec.startsWith("/")) return null; // packages are not part of this project's graph
  const base = spec.startsWith("/") ? spec.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  if (base.startsWith("..")) return null;
  for (const ext of RESOLVE_EXT) if (all.has(base + ext)) return base + ext;
  if (/\.(js|mjs|cjs)$/u.test(base)) { // TypeScript projects import "./x.js" for ./x.ts
    const stem = base.replace(/\.(js|mjs|cjs)$/u, "");
    for (const ext of [".ts", ".tsx", ".mts"]) if (all.has(stem + ext)) return stem + ext;
  }
  return null;
}

function pyImportTarget(from: string, spec: string, all: Set<string>): string | null {
  const dots = /^\.+/u.exec(spec)?.[0].length ?? 0;
  const rest = spec.slice(dots).replace(/\./gu, "/");
  let dir = path.posix.dirname(from);
  for (let i = 1; i < dots; i += 1) dir = path.posix.dirname(dir);
  const base = dots ? path.posix.join(dir, rest) : rest;
  for (const cand of [`${base}.py`, `${base}/__init__.py`]) if (all.has(cand)) return cand;
  return null;
}

/** Next.js: app/**\/route.ts and pages/api/** map to URL paths. */
export function nextRoutePath(file: string): { path: string; methods: string[] | null } | null {
  const app = /^(?:src\/)?app\/(.*?)\/?route\.(?:ts|js|tsx|jsx|mjs)$/u.exec(file);
  if (app) return { path: `/${(app[1] ?? "").split("/").filter((s) => !/^\(.*\)$/u.test(s)).join("/")}`.replace(/\/$/u, "") || "/", methods: null };
  const pages = /^(?:src\/)?pages\/(api\/.*?)(?:\/index)?\.(?:ts|js|tsx|jsx|mjs)$/u.exec(file);
  if (pages) return { path: `/${pages[1]}`, methods: ["ALL"] };
  return null;
}

/** Everything one file contributes that does not depend on the other files. Cached by mtime and size. */
interface Facts { nodes: GNode[]; edges: GEdge[]; imports: string[]; pyImports: string[]; calls: Array<{ path: string; line: number }> }
interface CacheEntry { mtimeMs: number; size: number; facts: Facts }
export type IndexCache = Map<string, CacheEntry>;
const caches = new Map<string, IndexCache>();
const cacheFor = (root: string): IndexCache => { let c = caches.get(root); if (!c) { c = new Map(); if (caches.size > 8) caches.delete(caches.keys().next().value!); caches.set(root, c); } return c; };

export function extractFacts(rel: string, text: string): Facts {
  const ext = path.extname(rel).slice(1).toLowerCase();
  const fid = fileId(rel);
  const f: Facts = { nodes: [{ id: fid, type: "File", label: path.posix.basename(rel), path: rel }], edges: [], imports: [], pyImports: [], calls: [] };
  const addNode = (n: GNode): void => { f.nodes.push(n); };
  const addEdge = (from: string, to: string, type: GEdge["type"]): void => { f.edges.push({ from, to, type }); };
  if (JS_LIKE.has(ext)) {
    for (const m of text.matchAll(/\b(?:import|export)\s+(?:[^'"`;]*?\sfrom\s+)?["']([^"'\n]+)["']|\brequire\(\s*["']([^"'\n]+)["']\s*\)|\bimport\(\s*["']([^"'\n]+)["']\s*\)/gu)) f.imports.push(m[1] ?? m[2] ?? m[3] ?? "");
    let count = 0;
    const sym = (name: string, index: number, kind: string): void => {
      if (count >= MAX_SYMBOLS_PER_FILE) return;
      count += 1;
      const id = symId(rel, name);
      addNode({ id, type: "Symbol", label: name, path: rel, line: lineOf(text, index), meta: { kind } });
      addEdge(fid, id, "defines");
    };
    for (const m of text.matchAll(/\bexport\s+(?:default\s+)?(?:async\s+)?(function\*?|class)\s+([A-Za-z_$][\w$]*)/gu)) sym(m[2]!, m.index!, m[1]!.replace("*", ""));
    for (const m of text.matchAll(/\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*(async\s*)?(\(|[A-Za-z_$][\w$]*\s*=>|function)?/gu)) sym(m[1]!, m.index!, m[3] ? "function" : "const");
    for (const m of text.matchAll(/\bexport\s+(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/gu)) sym(m[1]!, m.index!, "type");
    for (const m of text.matchAll(new RegExp(`\\b(?:app|router|server|api|route)\\.(${METHODS})\\(\\s*["'\`](/[^"'\`\\s]*)["'\`]`, "gu"))) {
      const id = routeId(m[1]!, m[2]!);
      addNode({ id, type: "ApiRoute", label: `${m[1]!.toUpperCase()} ${m[2]}`, path: rel, line: lineOf(text, m.index!), meta: { framework: "express" } });
      addEdge(fid, id, "exposes_route");
    }
    const next = nextRoutePath(rel);
    if (next) {
      const exported = next.methods ?? [...new Set([...text.matchAll(/\bexport\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/gu)].map((m) => m[1]!))];
      for (const method of exported.length ? exported : ["GET"]) {
        const id = routeId(method, next.path);
        addNode({ id, type: "ApiRoute", label: `${method} ${next.path}`, path: rel, line: 1, meta: { framework: "next" } });
        addEdge(fid, id, "exposes_route");
      }
    }
    for (const m of text.matchAll(/\bfetch\(\s*["'`](\/[^"'`$\s?]*)/gu)) f.calls.push({ path: m[1]!, line: lineOf(text, m.index!) });
    for (const m of text.matchAll(/\baxios\.(?:get|post|put|patch|delete)\(\s*["'`](\/[^"'`$\s?]*)/gu)) f.calls.push({ path: m[1]!, line: lineOf(text, m.index!) });
    for (const m of text.matchAll(/\bprocess\.env\.([A-Z_][A-Z0-9_]*)|\bprocess\.env\[\s*["']([A-Z_][A-Z0-9_]*)["']\s*\]|\bimport\.meta\.env\.([A-Z_][A-Z0-9_]*)/gu)) {
      const name = m[1] ?? m[2] ?? m[3]!;
      addNode({ id: envId(name), type: "EnvVar", label: name });
      addEdge(fid, envId(name), "uses_env");
    }
  } else if (ext === "py") {
    for (const m of text.matchAll(/^\s*(?:from\s+(\.*[\w.]*)\s+import\s+|import\s+([\w.]+))/gmu)) f.pyImports.push(m[1] ?? m[2] ?? "");
    let count = 0;
    for (const m of text.matchAll(/^(?:async\s+)?(def|class)\s+([A-Za-z][\w]*)/gmu)) {
      if (count++ >= MAX_SYMBOLS_PER_FILE) break;
      const id = symId(rel, m[2]!);
      addNode({ id, type: "Symbol", label: m[2]!, path: rel, line: lineOf(text, m.index!), meta: { kind: m[1]! } });
      addEdge(fid, id, "defines");
    }
    for (const m of text.matchAll(new RegExp(`^\\s*@\\w+\\.(${METHODS})\\(\\s*["'](/[^"']*)["']`, "gmu"))) {
      const id = routeId(m[1]!, m[2]!);
      addNode({ id, type: "ApiRoute", label: `${m[1]!.toUpperCase()} ${m[2]}`, path: rel, line: lineOf(text, m.index!), meta: { framework: "fastapi" } });
      addEdge(fid, id, "exposes_route");
    }
    for (const m of text.matchAll(/\bos\.environ\[\s*["']([A-Z_][A-Z0-9_]*)["']\s*\]|\bos\.environ\.get\(\s*["']([A-Z_][A-Z0-9_]*)["']|\bos\.getenv\(\s*["']([A-Z_][A-Z0-9_]*)["']/gu)) {
      const name = m[1] ?? m[2] ?? m[3]!;
      addNode({ id: envId(name), type: "EnvVar", label: name });
      addEdge(fid, envId(name), "uses_env");
    }
  }
  return f;
}

export interface IndexOptions { budgetMs?: number; cache?: IndexCache | false }

function pickSources(pf: ProjectFiles): { listed: ReturnType<ProjectFiles["list"]>; sources: string[]; all: Set<string> } {
  const listed = pf.list(12, MAX_FILES + 500);
  const sources = listed.files.filter((f) => SOURCE.has(path.extname(f).slice(1).toLowerCase()) && !/(^|\/)\.env/u.test(f)).slice(0, MAX_FILES);
  return { listed, sources, all: new Set(listed.files) };
}

/** Stitches per-file facts into one graph. Import targets are resolved here, against the current file list, so a cache hit never goes stale. */
function assemble(pf: ProjectFiles, all: Set<string>, facts: Array<[string, Facts]>, truncated: boolean): Indexed {
  const nodes = new Map<string, GNode>();
  const edges = new Map<string, GEdge>();
  const addNode = (n: GNode): void => { if (!nodes.has(n.id)) nodes.set(n.id, n); };
  const addEdge = (e: GEdge): void => { edges.set(`${e.from}>${e.type}>${e.to}`, e); };
  const pendingCalls: Array<{ file: string; path: string }> = [];
  for (const [rel, f] of facts) {
    for (const n of f.nodes) addNode(n);
    for (const e of f.edges) addEdge(e);
    const fid = fileId(rel);
    const link = (target: string | null): void => {
      if (!target || target === rel) return;
      addNode({ id: fileId(target), type: "File", label: path.posix.basename(target), path: target });
      addEdge({ from: fid, to: fileId(target), type: "imports" });
    };
    for (const spec of f.imports) link(resolveImport(pf, rel, spec, all));
    for (const spec of f.pyImports) link(pyImportTarget(rel, spec, all));
    for (const c of f.calls) pendingCalls.push({ file: rel, path: c.path });
  }
  // calls_api: link only to routes this project defines
  const routes = [...nodes.values()].filter((n) => n.type === "ApiRoute").map((n) => ({ id: n.id, pattern: n.label.slice(n.label.indexOf(" ") + 1) }));
  for (const call of pendingCalls) {
    for (const r of routes) if (routeMatcher(r.pattern).test(call.path)) addEdge({ from: fileId(call.file), to: r.id, type: "calls_api" });
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], truncated, files: facts.length };
}

function resolveCache(pf: ProjectFiles, opts: IndexOptions): IndexCache | null {
  return opts.cache === false ? null : opts.cache ?? cacheFor(pf.root);
}

/** Synchronous index (tests, small projects). Unchanged files are served from the mtime/size cache. */
export function indexProject(pf: ProjectFiles, opts: IndexOptions | number = {}): Indexed {
  const o: IndexOptions = typeof opts === "number" ? { budgetMs: opts } : opts;
  const deadline = Date.now() + (o.budgetMs ?? 4000);
  const cache = resolveCache(pf, o);
  const { listed, sources, all } = pickSources(pf);
  let truncated = listed.truncated || sources.length >= MAX_FILES;
  const facts: Array<[string, Facts]> = [];
  const seen = new Set<string>();
  for (const rel of sources) {
    if (Date.now() > deadline) { truncated = true; break; }
    try {
      const abs = path.join(pf.root, rel);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink() || st.size > MAX_FILE) continue;
      seen.add(rel);
      const hit = cache?.get(rel);
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) { facts.push([rel, hit.facts]); continue; }
      const text = fs.readFileSync(abs, "utf8");
      if (text.includes("\0")) continue;
      const f = extractFacts(rel, text);
      cache?.set(rel, { mtimeMs: st.mtimeMs, size: st.size, facts: f });
      facts.push([rel, f]);
    } catch { /* unreadable: skipped */ }
  }
  if (cache && !truncated) for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k);
  return assemble(pf, all, facts, truncated);
}

const READ_BATCH = 16;

/** Same result without blocking the main process: reads in small parallel batches and yields between them. */
export async function indexProjectAsync(pf: ProjectFiles, opts: IndexOptions = {}): Promise<Indexed> {
  const deadline = Date.now() + (opts.budgetMs ?? 6000);
  const cache = resolveCache(pf, opts);
  const { listed, sources, all } = pickSources(pf);
  let truncated = listed.truncated || sources.length >= MAX_FILES;
  const facts: Array<[string, Facts]> = [];
  const seen = new Set<string>();
  for (let i = 0; i < sources.length; i += READ_BATCH) {
    if (Date.now() > deadline) { truncated = true; break; }
    const batch = sources.slice(i, i + READ_BATCH);
    const done = await Promise.all(batch.map(async (rel): Promise<[string, Facts] | null> => {
      try {
        const abs = path.join(pf.root, rel);
        const st = await fs.promises.lstat(abs);
        if (st.isSymbolicLink() || st.size > MAX_FILE) return null;
        seen.add(rel);
        const hit = cache?.get(rel);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return [rel, hit.facts];
        const text = await fs.promises.readFile(abs, "utf8");
        if (text.includes("\0")) return null;
        const f = extractFacts(rel, text);
        cache?.set(rel, { mtimeMs: st.mtimeMs, size: st.size, facts: f });
        return [rel, f];
      } catch { return null; }
    }));
    for (const d of done) if (d) facts.push(d);
    await new Promise<void>((r) => setImmediate(r));
  }
  if (cache && !truncated) for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k);
  return assemble(pf, all, facts, truncated);
}
