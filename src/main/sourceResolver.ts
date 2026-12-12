import * as fs from "node:fs";
import * as path from "node:path";
import { ProjectFileError, type ProjectFiles } from "./projectFiles";

/**
 * Click-to-Source: from an element on the live page to a file and line in the open project.
 * Framework hints (React's _debugSource, Vue's __file, inspector data attributes) are tried first; otherwise the
 * element's id, classes and text are looked up in the project's markup files. Hints come from the page, so they are
 * only ever mapped to files that really exist inside the project folder.
 */

export interface SourceHints {
  react?: { fileName?: unknown; lineNumber?: unknown; columnNumber?: unknown } | null;
  vue?: unknown;
  attr?: { file?: unknown; line?: unknown } | null;
}

export interface ElementInfo { tag: string; id: string; classes: string[]; text: string }

export interface SourceLocation {
  path: string; line: number; column: number;
  via: "react" | "vue" | "attribute" | "match";
  /** exact: the framework said so. file: the right file, line is a guess. guess: best textual match. */
  confidence: "exact" | "file" | "guess";
}

const MARKUP = new Set(["html", "htm", "jsx", "tsx", "js", "ts", "mjs", "vue", "svelte", "astro", "php", "erb", "hbs", "ejs", "njk", "liquid", "pug", "mdx", "md"]);
const MAX_FILE = 512 * 1024;
const MAX_FILES = 2500;

const positive = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.floor(v) : fallback);

/** Turns whatever a dev server or bundler calls a file into a project-relative path that exists, or null. */
export function mapToProject(pf: ProjectFiles, raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048 || raw.includes("\0")) return null;
  let name = raw.replace(/^webpack-internal:\/\/\/(?:\([\w-]+\)\/)?/u, "").replace(/^webpack:\/\/[^/]*\//u, "").replace(/^file:\/\//u, "");
  name = name.replace(/[?#].*$/u, "");
  try { name = decodeURIComponent(name); } catch { /* keep as is */ }
  name = name.replace(/^\/@fs\//u, "/").replace(/^\.\//u, "").replace(/\\/gu, "/");
  const exists = (rel: string): string | null => {
    try { const abs = pf.resolve(rel); return fs.statSync(abs).isFile() ? pf.relative(abs) : null; } catch (e) { if (e instanceof ProjectFileError || e) return null; return null; }
  };
  if (path.isAbsolute(name)) {
    const inside = path.relative(pf.root, name);
    if (!inside.startsWith("..") && !path.isAbsolute(inside)) { const hit = exists(inside.split(path.sep).join("/")); if (hit) return hit; }
  }
  // a URL path or a path from another machine: keep dropping leading folders until the rest exists in the project
  const parts = name.split("/").filter((p) => p && p !== "." && p !== "..");
  for (let i = 0; i < parts.length; i += 1) {
    const hit = exists(parts.slice(i).join("/"));
    if (hit) return hit;
  }
  return null;
}

export function resolveFromHints(pf: ProjectFiles, hints: SourceHints | null | undefined): SourceLocation | null {
  if (!hints) return null;
  const react = hints.react;
  if (react && typeof react.fileName === "string") {
    const rel = mapToProject(pf, react.fileName);
    if (rel) return { path: rel, line: positive(react.lineNumber, 1), column: positive(react.columnNumber, 1), via: "react", confidence: react.lineNumber ? "exact" : "file" };
  }
  const attr = hints.attr;
  if (attr && typeof attr.file === "string") {
    const rel = mapToProject(pf, attr.file);
    if (rel) return { path: rel, line: positive(Number(attr.line), 1), column: 1, via: "attribute", confidence: attr.line ? "exact" : "file" };
  }
  if (typeof hints.vue === "string") {
    const rel = mapToProject(pf, hints.vue);
    if (rel) return { path: rel, line: 1, column: 1, via: "vue", confidence: "file" };
  }
  return null;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** `main > button.buy.primary:nth-of-type(2)` → tag, id, classes of the last compound. */
export function infoFromSelector(selector: string): ElementInfo {
  const last = selector.split(/\s*[>+~]\s*|\s+/u).filter(Boolean).pop() ?? "";
  const clean = last.replace(/:[a-z-]+(\([^)]*\))?/giu, "").replace(/\[[^\]]*\]/gu, "");
  const tag = /^[a-z][a-z0-9-]*/iu.exec(clean)?.[0]?.toLowerCase() ?? "";
  const id = /#([\w-]+)/u.exec(clean)?.[1] ?? "";
  const classes = [...clean.matchAll(/\.([\w-]+)/gu)].map((m) => m[1]!);
  return { tag, id, classes, text: "" };
}

function scoreLine(line: string, info: ElementInfo): number {
  let score = 0;
  if (info.id && new RegExp(`\\bid\\s*[=:]\\s*["'{\`]\\s*${escapeRe(info.id)}["'}\`\\s]`, "u").test(line)) score += 12;
  if (info.classes.length > 0) {
    const attr = /\b(?:class|className)\s*[=:]\s*(?:\{?\s*)?["'`{]([^"'`}]*)/u.exec(line)?.[1] ?? "";
    for (const c of info.classes) if (new RegExp(`(^|[\\s"'\`{])${escapeRe(c)}($|[\\s"'\`}])`, "u").test(attr)) score += 3;
  }
  const text = info.text.replace(/\s+/gu, " ").trim().slice(0, 60);
  if (text.length >= 3 && line.includes(text)) score += 6;
  if (info.tag && new RegExp(`<${escapeRe(info.tag)}[\\s>/]`, "iu").test(line)) score += 2;
  return score;
}

/** Looks for the element's id, classes and text in the project's markup files. */
export function resolveFromMatch(pf: ProjectFiles, info: ElementInfo, budgetMs = 2500): SourceLocation | null {
  if (!info.id && info.classes.length === 0 && info.text.trim().length < 3) return null;
  const deadline = Date.now() + budgetMs;
  let best: { path: string; line: number; col: number; score: number } | null = null;
  const files = pf.list(12, MAX_FILES).files.filter((f) => MARKUP.has(path.extname(f).slice(1).toLowerCase()));
  for (const rel of files) {
    if (Date.now() > deadline) break;
    let text: string;
    try {
      const abs = path.join(pf.root, rel);
      if (fs.statSync(abs).size > MAX_FILE) continue;
      text = fs.readFileSync(abs, "utf8");
    } catch { continue; }
    const lines = text.split(/\r?\n/u);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (line.length > 2000) continue;
      const score = scoreLine(line, info);
      if (score > (best?.score ?? 0)) best = { path: rel, line: i + 1, col: Math.max(1, line.search(/\S/u) + 1), score };
    }
  }
  if (!best || best.score < 5) return null;
  return { path: best.path, line: best.line, column: best.col, via: "match", confidence: best.score >= 12 ? "exact" : "guess" };
}

export function resolveSource(pf: ProjectFiles, hints: SourceHints | null | undefined, info: ElementInfo): SourceLocation | null {
  return resolveFromHints(pf, hints) ?? resolveFromMatch(pf, info);
}
