import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { indexProject, indexProjectAsync, nextRoutePath, routeMatcher } from "../src/main/graphIndexer";
import { graphFile, KnowledgeGraph } from "../src/main/knowledgeGraph";
import { ProjectFiles } from "../src/main/projectFiles";

let base: string; let root: string;
const put = (rel: string, text: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-graph-")));
  root = path.join(base, "app"); fs.mkdirSync(root);
  put("server/index.js", `const express = require("express");\nconst { db } = require("./db");\nconst app = express();\napp.get("/api/users/:id", (q, r) => r.json({}));\napp.post('/api/login', login);\nconst key = process.env.STRIPE_SECRET_KEY;\nconst port = process.env["PORT"];\n`);
  put("server/db.js", `export const db = {};\nexport function connect() {}\nconst url = process.env.DATABASE_URL;\n`);
  put("src/App.tsx", `import { connect } from "../server/db.js";\nimport React from "react";\nimport "./style.css";\nexport default function App() {\n  fetch("/api/users/42");\n  return null;\n}\nexport class Store {}\nexport const useThing = () => 1;\nexport interface Props {}\nconst k = import.meta.env.VITE_PUBLIC_URL;\n`);
  put("src/style.css", "body{}");
  put("api/main.py", `import os\nfrom .util import helper\nfrom fastapi import FastAPI\napp = FastAPI()\n@app.get("/items/{item_id}")\ndef read_item(item_id): return os.environ["PY_SECRET"]\nclass Model: pass\nx = os.getenv("PY_OTHER")\n`);
  put("api/util.py", "def helper(): pass\n");
  put("app/api/orders/route.ts", `export async function GET() {}\nexport async function POST() {}\n`);
  put("pages/api/hello.ts", `export default function handler() {}\n`);
  put(".env", "STRIPE_SECRET_KEY=sk_live_SHOULD_NEVER_APPEAR\nOTHER=1\n");
  put("index.html", "<h1>hi</h1>");
  put("node_modules/p/i.js", `process.env.IGNORED = 1`);
});
afterEach(() => { fs.rmSync(base, { recursive: true, force: true }); });

const has = (idx: ReturnType<typeof indexProject>, from: string, type: string, to: string) => idx.edges.some((e) => e.from === from && e.type === type && e.to === to);

describe("graphIndexer", () => {
  it("finds files, imports (relative only, incl. .js→.ts), and symbols with lines", () => {
    const idx = indexProject(new ProjectFiles(root));
    expect(has(idx, "file:src/App.tsx", "imports", "file:server/db.js")).toBe(true);
    expect(has(idx, "file:server/index.js", "imports", "file:server/db.js")).toBe(true);
    expect(idx.edges.some((e) => e.type === "imports" && e.to.includes("react"))).toBe(false);
    const syms = idx.nodes.filter((n) => n.type === "Symbol" && n.path === "src/App.tsx").map((n) => [n.label, n.line, n.meta?.kind]);
    expect(syms).toEqual(expect.arrayContaining([["App", 4, "function"], ["Store", 8, "class"], ["useThing", 9, "function"], ["Props", 10, "type"]]));
    expect(has(idx, "file:src/App.tsx", "defines", "sym:src/App.tsx#App")).toBe(true);
    expect(has(idx, "file:api/main.py", "imports", "file:api/util.py")).toBe(true);
    expect(idx.nodes.some((n) => n.id === "sym:api/main.py#read_item")).toBe(true);
  });

  it("finds Express, FastAPI and Next routes and links fetch() calls to them", () => {
    const idx = indexProject(new ProjectFiles(root));
    const labels = idx.nodes.filter((n) => n.type === "ApiRoute").map((n) => n.label).sort();
    expect(labels).toEqual(["ALL /api/hello", "GET /api/orders", "GET /api/users/:id", "GET /items/{item_id}", "POST /api/login", "POST /api/orders"]);
    expect(has(idx, "file:server/index.js", "exposes_route", "route:GET /api/users/:id")).toBe(true);
    expect(has(idx, "file:src/App.tsx", "calls_api", "route:GET /api/users/:id")).toBe(true);
    expect(has(idx, "file:api/main.py", "exposes_route", "route:GET /items/{item_id}")).toBe(true);
  });

  it("records environment variable NAMES only, never values, and never reads .env files", () => {
    const idx = indexProject(new ProjectFiles(root));
    const envs = idx.nodes.filter((n) => n.type === "EnvVar").map((n) => n.label).sort();
    expect(envs).toEqual(["DATABASE_URL", "PORT", "PY_OTHER", "PY_SECRET", "STRIPE_SECRET_KEY", "VITE_PUBLIC_URL"]);
    expect(has(idx, "file:server/index.js", "uses_env", "env:STRIPE_SECRET_KEY")).toBe(true);
    expect(JSON.stringify(idx)).not.toMatch(/sk_live_SHOULD_NEVER_APPEAR/u);
    expect(idx.nodes.some((n) => n.path === ".env")).toBe(false);
  });

  it("skips node_modules, never follows symlinks, and stays inside the project", () => {
    fs.writeFileSync(path.join(base, "outside.js"), `process.env.OUTSIDE_LEAK`);
    fs.symlinkSync(path.join(base, "outside.js"), path.join(root, "linked.js"));
    const idx = indexProject(new ProjectFiles(root));
    expect(idx.nodes.some((n) => n.label === "IGNORED" || n.label === "OUTSIDE_LEAK" || (n.path ?? "").includes("node_modules") || n.path === "linked.js")).toBe(false);
  });

  it("matches route patterns and Next route files", () => {
    expect(routeMatcher("/u/:id").test("/u/7")).toBe(true);
    expect(routeMatcher("/u/[id]").test("/u/7/")).toBe(true);
    expect(routeMatcher("/u/:id").test("/u/7/x")).toBe(false);
    expect(routeMatcher("/a.b").test("/aXb")).toBe(false);
    expect(nextRoutePath("src/app/(shop)/cart/route.ts")).toEqual({ path: "/cart", methods: null });
    expect(nextRoutePath("pages/api/x/index.ts")?.path).toBe("/api/x");
    expect(nextRoutePath("src/App.tsx")).toBeNull();
  });
});

describe("incremental and async indexing", () => {
  const key = (i: ReturnType<typeof indexProject>) => JSON.stringify([i.nodes.map((n) => n.id).sort(), i.edges.map((e) => `${e.from}>${e.type}>${e.to}`).sort()]);
  it("the async index matches the sync one", async () => {
    const pf = new ProjectFiles(root);
    expect(key(await indexProjectAsync(pf, { cache: false }))).toBe(key(indexProject(pf, { cache: false })));
  });
  it("re-indexing sees edits, new files and deletions while reusing unchanged files", async () => {
    const pf = new ProjectFiles(root);
    const first = await indexProjectAsync(pf);
    expect(first.nodes.some((n) => n.id === "env:LATER_VAR")).toBe(false);
    fs.appendFileSync(path.join(root, "server/db.js"), "const x = process.env.LATER_VAR;\n");
    fs.utimesSync(path.join(root, "server/db.js"), new Date(), new Date(Date.now() + 5000));
    put("server/new.js", `import { db } from "./db.js";\nexport const n = 1;\n`);
    fs.rmSync(path.join(root, "api/util.py"));
    const second = await indexProjectAsync(pf);
    expect(second.nodes.some((n) => n.id === "env:LATER_VAR")).toBe(true);
    expect(has(second, "file:server/new.js", "imports", "file:server/db.js")).toBe(true);
    expect(second.nodes.some((n) => n.id === "file:api/util.py")).toBe(false);
    expect(has(second, "file:api/main.py", "imports", "file:api/util.py")).toBe(false);
  });
  it("an unchanged importer links to a file created later (resolution is never cached)", async () => {
    const pf = new ProjectFiles(root);
    put("src/lazy.ts", `import "./later";\nexport const l = 1;\n`);
    expect(has(await indexProjectAsync(pf), "file:src/lazy.ts", "imports", "file:src/later.ts")).toBe(false);
    put("src/later.ts", "export const z = 1;\n");
    expect(has(await indexProjectAsync(pf), "file:src/lazy.ts", "imports", "file:src/later.ts")).toBe(true);
  });
});

describe("KnowledgeGraph", () => {
  const build = (file: string | null = null) => { const g = new KnowledgeGraph(root, file); g.setStatic(indexProject(new ProjectFiles(root))); return g; };

  it("answers searches, type filters and 1-2 hop subgraphs", () => {
    const g = build();
    expect(g.query({ q: "login" }).nodes.map((n) => n.id)).toContain("route:POST /api/login");
    expect(g.query({ types: ["EnvVar"] }).nodes.every((n) => n.type === "EnvVar")).toBe(true);
    const one = g.query({ nodeId: "src/App.tsx", hops: 1 });
    expect(one.focus).toBe("file:src/App.tsx");
    const ids1 = new Set(one.nodes.map((n) => n.id));
    expect(ids1.has("sym:src/App.tsx#App")).toBe(true);
    expect(ids1.has("file:server/db.js")).toBe(true);
    expect(ids1.has("env:DATABASE_URL")).toBe(false); // two hops away
    const two = new Set(g.query({ nodeId: "src/App.tsx", hops: 2 }).nodes.map((n) => n.id));
    expect(two.has("env:DATABASE_URL")).toBe(true);
    expect(g.query({ nodeId: "no/such/file" }).nodes).toEqual([]);
    expect(g.query({ nodeId: "src/App.tsx", hops: 99 }).nodes.length).toBe(two.size);
  });

  it("links runtime failures to routes, pages to files, and DOM warnings to pages", () => {
    const g = build();
    g.addRuntime({
      url: "http://localhost:3000/?token=abc123",
      errors: [{ method: "GET", url: "http://localhost:3000/api/users/9", status: 500, failure: null }, { method: "GET", url: "http://localhost:3000/missing.js", status: 404, failure: null }],
      domWarnings: ["DOM node count is high: 4000"],
    });
    const sub = g.query({ nodeId: "route:GET /api/users/:id", hops: 1 });
    expect(sub.nodes.some((n) => n.type === "NetworkError" && n.label.includes("500"))).toBe(true);
    expect(sub.edges.some((e) => e.type === "fails_at" && e.to === "route:GET /api/users/:id")).toBe(true);
    const page = g.query({ nodeId: "page:localhost:3000/", hops: 1 });
    expect(page.edges.some((e) => e.type === "renders" && e.to === "file:index.html")).toBe(true);
    expect(page.edges.filter((e) => e.type === "fails_at").length).toBe(2); // the 404 (no route) + the DOM warning
    expect(JSON.stringify(g.query({ q: "" }))).not.toContain("abc123");
  });

  it("saves research notes (secrets masked, bad input refused) and links them to code", () => {
    const g = build();
    const note = g.addNote({ title: "Stripe idempotency", summary: "Use header Idempotency-Key. api_key=abcd1234efgh5678 was in the page", url: "https://docs.example.com/x?api_key=zzz", links: ["server/index.js", "POST /api/login", "nonexistent", "login"], tags: ["stripe", "docs"] });
    expect(note.meta?.summary).not.toContain("abcd1234efgh5678");
    expect(note.meta?.url).not.toContain("zzz");
    expect(note.meta?.source).toBe("web (untrusted)");
    const around = g.query({ nodeId: note.id, hops: 1 });
    expect(around.edges.filter((e) => e.from === note.id).every((e) => e.type === "references")).toBe(true);
    expect(around.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(["file:server/index.js", "route:POST /api/login"]));
    expect(() => g.addNote({ title: "", summary: "x" })).toThrow();
    expect(() => g.addNote({ title: "t", summary: "" })).toThrow();
  });

  it("keeps runtime nodes and notes across re-indexing, drops edges to vanished code", () => {
    const g = build();
    g.addNote({ title: "About db", summary: "s", links: ["server/db.js"] });
    g.addRuntime({ url: "http://localhost:3000/", errors: [{ method: "POST", url: "http://localhost:3000/api/login", status: 500, failure: null }] });
    fs.rmSync(path.join(root, "server/index.js"));
    g.setStatic(indexProject(new ProjectFiles(root)));
    expect(g.get("route:POST /api/login")).toBeNull();
    expect(g.stats().byType.ResearchNote).toBe(1);
    expect(g.query({ q: "login" }).edges.every((e) => g.get(e.from) && g.get(e.to))).toBe(true);
  });

  it("caps runtime nodes", () => {
    const g = build();
    for (let i = 0; i < 80; i++) g.addRuntime({ url: `http://localhost:3000/p${i}` });
    expect(g.stats().byType.BrowserRoute).toBeLessThanOrEqual(60);
  });

  it("persists privately (0600) and reloads, but only for the same project root", () => {
    const home = path.join(base, "home");
    const file = graphFile(root, home);
    const g = build(file);
    g.addNote({ title: "Persisted", summary: "kept" });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
    expect(new KnowledgeGraph(root, file).stats().byType.ResearchNote).toBe(1);
    expect(new KnowledgeGraph(path.join(base, "other"), file).stats().nodes).toBe(0);
    fs.writeFileSync(file, "{not json");
    expect(new KnowledgeGraph(root, file).stats().nodes).toBe(0);
    expect(graphFile(root, home)).not.toBe(graphFile(path.join(base, "other"), home));
  });
});
