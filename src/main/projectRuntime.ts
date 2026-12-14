import * as fs from "node:fs";
import * as path from "node:path";

/** How a project folder is run, worked out from what is in it. Nothing here executes anything. */
export type RuntimeKind = "node" | "python" | "shell" | "static";

export interface RuntimePlan {
  kind: RuntimeKind;
  /** What the person would type, shown in the UI ("npm run dev"). */
  label: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
}

const exists = (dir: string, name: string): boolean => {
  try { return fs.statSync(path.join(dir, name)).isFile(); } catch { return false; }
};

function readPackageScripts(dir: string): Record<string, unknown> | null {
  try {
    const file = path.join(dir, "package.json");
    if (fs.statSync(file).size > 1_000_000) return null;
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    const scripts = (parsed as { scripts?: unknown } | null)?.scripts;
    return scripts && typeof scripts === "object" && !Array.isArray(scripts) ? (scripts as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

export function detectPackageManager(dir: string): PackageManager {
  if (exists(dir, "pnpm-lock.yaml")) return "pnpm";
  if (exists(dir, "yarn.lock")) return "yarn";
  if (exists(dir, "bun.lockb") || exists(dir, "bun.lock")) return "bun";
  return "npm";
}

function scriptCommand(pm: PackageManager, script: "dev" | "start"): { command: string; args: string[]; label: string } {
  if (pm === "yarn") return { command: "yarn", args: [script], label: `yarn ${script}` };
  if (script === "start" && (pm === "npm" || pm === "pnpm")) return { command: pm, args: ["start"], label: `${pm} start` };
  return { command: pm, args: ["run", script], label: `${pm} run ${script}` };
}

/** Prefers the project's own virtualenv, then python3 / python. */
function pythonFor(dir: string, platform: NodeJS.Platform): string {
  const venv = platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"];
  for (const folder of [".venv", "venv", "env"]) {
    const candidate = path.join(dir, folder, ...venv);
    if (exists(dir, path.relative(dir, candidate))) return candidate;
  }
  return platform === "win32" ? "python" : "python3";
}

/** A static site is served by a tiny built-in server, so no Python or Node tooling has to be installed. */
export const STATIC_SERVER_SCRIPT = `
const http = require("http"), fs = require("fs"), path = require("path");
const root = fs.realpathSync(process.argv[1]);
const types = { ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".map": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".wasm": "application/wasm", ".mp4": "video/mp4", ".webm": "video/webm" };
const inside = (p) => p === root || p.startsWith(root + path.sep);
const fail = (res, code, text) => { res.writeHead(code, { "content-type": "text/plain; charset=utf-8" }); res.end(text); };
const server = http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { return fail(res, 400, "Bad request"); }
  if (rel.includes("\\0")) return fail(res, 400, "Bad request");
  let file = path.join(root, rel);
  if (!inside(file)) return fail(res, 403, "Forbidden");
  fs.stat(file, (e, st) => {
    if (!e && st.isDirectory()) file = path.join(file, "index.html");
    fs.realpath(file, (e2, real) => {
      if (e2) return fail(res, 404, "Not found");
      if (!inside(real)) return fail(res, 403, "Forbidden");
      fs.readFile(real, (e3, buf) => {
        if (e3) return fail(res, 404, "Not found");
        res.writeHead(200, { "content-type": types[path.extname(real).toLowerCase()] || "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff" });
        res.end(req.method === "HEAD" ? undefined : buf);
      });
    });
  });
});
server.listen(0, "127.0.0.1", function () { console.log("Serving " + root + " at http://127.0.0.1:" + this.address().port + "/"); });
// Stop in milliseconds: drop keep-alive connections, close, exit; a short timer guarantees the exit.
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(0), 150).unref();
  if (server.closeAllConnections) server.closeAllConnections();
  server.close(() => process.exit(0));
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
`;

/**
 * Picks how to run a folder: package.json dev/start script, run.sh, a Python entry point, or plain static
 * files. Returns null when there is nothing sensible to run.
 */
export function detectRuntime(dir: string, platform: NodeJS.Platform = process.platform, execPath: string = process.execPath): RuntimePlan | null {
  const scripts = readPackageScripts(dir);
  if (scripts) {
    const pm = detectPackageManager(dir);
    for (const script of ["dev", "start"] as const) {
      if (typeof scripts[script] === "string") return { kind: "node", ...scriptCommand(pm, script) };
    }
  }
  if (platform !== "win32" && exists(dir, "run.sh")) return { kind: "shell", label: "sh run.sh", command: "sh", args: ["run.sh"] };
  const python = pythonFor(dir, platform);
  if (exists(dir, "manage.py")) return { kind: "python", label: "python manage.py runserver", command: python, args: ["manage.py", "runserver"] };
  for (const entry of ["app.py", "main.py", "server.py", "run.py"]) {
    if (exists(dir, entry)) return { kind: "python", label: `python ${entry}`, command: python, args: [entry] };
  }
  if (exists(dir, "index.html")) {
    return { kind: "static", label: "static file server", command: execPath, args: ["-e", STATIC_SERVER_SCRIPT, dir], env: { ELECTRON_RUN_AS_NODE: "1" } };
  }
  return null;
}

// ---- reading what the dev server prints -------------------------------------------------------

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/gu;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

const LOOPBACK_URL = /\bhttps?:\/\/(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|\[::\]):(\d{1,5})(?:\/[^\s"'<>)\]]*)?/iu;
const PORT_PHRASE = [
  /\b(?:listening|running|serving|started|available|ready|up)\b[^\n]{0,60}?\bport\s*[:=]?\s*(\d{2,5})\b/iu,
  /\bport\s+(\d{2,5})\b[^\n]{0,40}?\b(?:listening|running|ready|started)\b/iu,
  /\b(?:listening|running|serving)\s+(?:on|at)\s+(?:\*|localhost|127\.0\.0\.1|0\.0\.0\.0)?:(\d{2,5})\b/iu,
];

const validPort = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= 65535;

/**
 * Finds the address of a local dev server in its output ("Local: http://localhost:5173/", Flask's
 * "Running on http://127.0.0.1:5000", "listening on port 3000"). Only loopback addresses are returned,
 * as a plain http://localhost:<port>/ (or https for https servers).
 */
export function parseLocalUrl(output: string): string | null {
  const text = stripAnsi(output);
  const url = LOOPBACK_URL.exec(text);
  if (url) {
    const port = Number(url[2]);
    if (validPort(port)) {
      const host = url[1]!.toLowerCase();
      const shown = host === "localhost" || host.startsWith("127.") ? host : "localhost";
      return `${url[0]!.toLowerCase().startsWith("https") ? "https" : "http"}://${shown}:${port}/`;
    }
  }
  for (const re of PORT_PHRASE) {
    const m = re.exec(text);
    const port = m ? Number(m[1]) : 0;
    if (validPort(port)) return `http://localhost:${port}/`;
  }
  return null;
}

export interface ScoredUrl { url: string; score: number }
const UI_WORDS = /\b(ui|frontend|front-end|web|website|webapp|app|client|local|preview|dev server|vite|next|storybook)\b/iu;
const API_WORDS = /\b(api|backend|back-end|worker|uvicorn|gunicorn|docs|swagger|openapi|graphql|grpc|metrics|health|admin|redis|database|db|proxy|inspector|debugger)\b/iu;
const WEB_PORTS = new Set([3000, 3001, 4173, 4200, 4321, 5173, 5174, 6006, 8501]);

/**
 * Every local address in a line of output, each scored by how likely it is the page a person wants: a "UI" or "Local:"
 * label and the usual web-app ports score up, "backend", "worker", "uvicorn" and friends score down. The label that counts
 * for an address is the text just before it, so "backend http://…:8000 · UI http://…:5173" scores the two differently.
 */
export function scoreLocalUrls(output: string): ScoredUrl[] {
  const text = stripAnsi(output);
  const out: ScoredUrl[] = [];
  const re = new RegExp(LOOPBACK_URL.source, "giu");
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const url = parseLocalUrl(m[0]);
    const context = text.slice(last, m.index);
    last = m.index + m[0].length;
    if (!url) continue;
    const port = Number(new URL(url).port);
    const label = context.slice(-40);
    let score = 1;
    if (UI_WORDS.test(label)) score += 3;
    if (API_WORDS.test(label)) score -= 3;
    if (WEB_PORTS.has(port)) score += 2;
    out.push({ url, score });
  }
  return out;
}

/** The best-scored address in the output (the first one on a tie), or the port-phrase fallback, or null. */
export function bestLocalUrl(output: string): ScoredUrl | null {
  const found = scoreLocalUrls(output);
  if (found.length) return found.reduce((a, b) => (b.score > a.score ? b : a));
  const fallback = parseLocalUrl(output);
  return fallback ? { url: fallback, score: 0 } : null;
}
