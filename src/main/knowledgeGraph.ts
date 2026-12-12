import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { redactBody, redactUrl } from "../domain/redact";
import { fileId, routeMatcher, type EdgeType, type GEdge, type GNode, type Indexed, type NodeType } from "./graphIndexer";
import { userDir } from "./userDir";

/**
 * The project's knowledge graph: the static code index plus what the browser has seen (pages, failed requests,
 * DOM warnings) and notes saved from research. Local JSON, no database. Runtime and note nodes are the only
 * things kept between runs of the indexer; the code part is rebuilt from the files.
 */

const STATIC: ReadonlySet<NodeType> = new Set(["File", "Symbol", "ApiRoute", "EnvVar"]);
const CAPS: Partial<Record<NodeType, number>> = { BrowserRoute: 60, NetworkError: 120, DomWarning: 60, ResearchNote: 200 };

export interface QueryOptions { q?: string; types?: string[]; nodeId?: string; hops?: number; limit?: number }
export interface Subgraph { nodes: GNode[]; edges: GEdge[]; truncated: boolean; focus?: string }

export const graphFile = (root: string, home = userDir()): string =>
  path.join(home, "graphs", `${createHash("sha256").update(root).digest("hex").slice(0, 16)}.json`);

const short = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const hash = (s: string): string => createHash("sha1").update(s).digest("hex").slice(0, 10);
const clean = (s: unknown, n: number): string => (typeof s === "string" ? s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, "").trim().slice(0, n) : "");

export class KnowledgeGraph {
  private nodes = new Map<string, GNode>();
  private edges = new Map<string, GEdge>();
  indexedAt: number | null = null;
  truncated = false;

  constructor(readonly root: string, private readonly file: string | null) { this.load(); }

  private addEdge(from: string, to: string, type: EdgeType): void {
    if (this.nodes.has(from) && this.nodes.has(to)) this.edges.set(`${from}>${type}>${to}`, { from, to, type });
  }

  /** Replaces the code part of the graph. Runtime nodes stay; edges whose ends vanished are dropped. */
  setStatic(indexed: Indexed): void {
    for (const [id, n] of this.nodes) if (STATIC.has(n.type)) this.nodes.delete(id);
    for (const n of indexed.nodes) this.nodes.set(n.id, n);
    this.edges.clear();
    for (const e of indexed.edges) this.edges.set(`${e.from}>${e.type}>${e.to}`, e);
    this.indexedAt = Date.now();
    this.truncated = indexed.truncated;
    this.relinkRuntime();
    this.save();
  }

  private cap(type: NodeType): void {
    const limit = CAPS[type];
    if (!limit) return;
    const mine = [...this.nodes.values()].filter((n) => n.type === type).sort((a, b) => Number(a.meta?.at ?? 0) - Number(b.meta?.at ?? 0));
    for (const n of mine.slice(0, Math.max(0, mine.length - limit))) this.nodes.delete(n.id);
    for (const [k, e] of this.edges) if (!this.nodes.has(e.from) || !this.nodes.has(e.to)) this.edges.delete(k);
  }

  private routeFor(pathname: string, method?: string): GNode | null {
    const routes = [...this.nodes.values()].filter((n) => n.type === "ApiRoute");
    const hit = (m?: string) => routes.find((r) => {
      const [rm, rp] = [r.label.slice(0, r.label.indexOf(" ")), r.label.slice(r.label.indexOf(" ") + 1)];
      return routeMatcher(rp).test(pathname) && (!m || rm === m.toUpperCase() || rm === "ALL");
    });
    return hit(method) ?? hit() ?? null;
  }

  private pageFiles(pathname: string): GNode[] {
    const files = [...this.nodes.values()].filter((n) => n.type === "File" && n.path);
    const clean = pathname.replace(/\/$/u, "") || "/";
    if (clean === "/") return files.filter((f) => /^(?:public\/|src\/)?index\.html$/u.test(f.path!) || /^(?:src\/)?(?:app\/page|pages\/index)\.[a-z]+$/u.test(f.path!));
    const seg = clean.slice(1);
    return files.filter((f) => new RegExp(`(?:^|/)(?:${seg.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\.(?:html|vue|svelte|tsx|jsx|js|ts)|${seg.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}/(?:page|index)\\.[a-z]+)$`, "u").test(f.path!));
  }

  /** Records what a page showed: the route, its failed requests, and DOM warnings. Only call with non-incognito pages. */
  addRuntime(input: { url: string; errors?: Array<{ method: string; url: string; status: number | null; failure: string | null }>; domWarnings?: string[] }): void {
    let u: URL;
    try { u = new URL(input.url); } catch { return; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return;
    const now = Date.now();
    const pageId = `page:${u.host}${u.pathname}`;
    this.nodes.set(pageId, { id: pageId, type: "BrowserRoute", label: short(`${u.host}${u.pathname}`, 80), meta: { at: now, url: redactUrl(`${u.origin}${u.pathname}`) } });
    for (const f of this.pageFiles(u.pathname)) this.addEdge(pageId, f.id, "renders");
    for (const e of (input.errors ?? []).slice(0, 40)) {
      let eu: URL | null = null;
      try { eu = new URL(e.url); } catch { /* keep the page as the place it failed */ }
      const what = e.status ?? e.failure ?? "failed";
      const id = `err:${hash(`${e.method} ${eu ? eu.host + eu.pathname : e.url} ${what}`)}`;
      this.nodes.set(id, { id, type: "NetworkError", label: short(`${e.method} ${eu ? eu.pathname : e.url} → ${what}`, 90), meta: { at: now, status: e.status ?? 0 } });
      const route = eu ? this.routeFor(eu.pathname, e.method) : null;
      this.addEdge(id, route?.id ?? pageId, "fails_at");
    }
    for (const w of (input.domWarnings ?? []).slice(0, 20)) {
      const id = `dom:${hash(`${pageId} ${w}`)}`;
      this.nodes.set(id, { id, type: "DomWarning", label: short(clean(w, 200), 90), meta: { at: now } });
      this.addEdge(id, pageId, "fails_at");
    }
    for (const t of ["BrowserRoute", "NetworkError", "DomWarning"] as const) this.cap(t);
    this.save();
  }

  /** Rebuilds renders/fails_at after a re-index (routes and files may have moved). */
  private relinkRuntime(): void {
    for (const [k, e] of this.edges) if (!this.nodes.has(e.from) || !this.nodes.has(e.to)) this.edges.delete(k);
  }

  addNote(input: { title: unknown; summary: unknown; url?: unknown; links?: unknown; tags?: unknown }): GNode {
    const title = clean(input.title, 120);
    const summary = redactBody(clean(input.summary, 2000), 1500) ?? "";
    if (!title || !summary) throw new Error("A research note needs a title and a summary");
    const url = typeof input.url === "string" && /^https?:\/\//iu.test(input.url) ? redactUrl(input.url) : "";
    const tags = (Array.isArray(input.tags) ? input.tags : []).map((t) => clean(t, 24)).filter(Boolean).slice(0, 6).join(",");
    const id = `note:${hash(`${title}|${url}`)}`;
    const node: GNode = { id, type: "ResearchNote", label: short(title, 90), meta: { at: Date.now(), summary, url, tags, source: "web (untrusted)" } };
    this.nodes.set(id, node);
    const links = Array.isArray(input.links) ? input.links.slice(0, 20) : [];
    for (const raw of links) {
      const link = clean(raw, 300);
      if (!link) continue;
      const target = this.nodes.get(link) ?? this.nodes.get(fileId(link))
        ?? [...this.nodes.values()].find((n) => (n.type === "ApiRoute" && n.label === link) || (n.type === "Symbol" && n.label === link));
      if (target && target.id !== id) this.addEdge(id, target.id, "references");
    }
    this.cap("ResearchNote");
    this.save();
    return node;
  }

  stats(): { nodes: number; edges: number; byType: Record<string, number>; indexedAt: number | null; truncated: boolean } {
    const byType: Record<string, number> = {};
    for (const n of this.nodes.values()) byType[n.type] = (byType[n.type] ?? 0) + 1;
    return { nodes: this.nodes.size, edges: this.edges.size, byType, indexedAt: this.indexedAt, truncated: this.truncated };
  }

  get(id: string): GNode | null { return this.nodes.get(id) ?? null; }

  /** Everything within `hops` (1 or 2) of a node, ignoring edge direction. */
  neighborhood(id: string, hops: number, limit = 120): Subgraph {
    const start = this.nodes.get(id);
    if (!start) return { nodes: [], edges: [], truncated: false };
    const depth = Math.min(2, Math.max(1, Math.floor(hops) || 1));
    const seen = new Map<string, number>([[id, 0]]);
    let frontier = [id];
    let truncated = false;
    for (let d = 1; d <= depth; d += 1) {
      const next: string[] = [];
      for (const e of this.edges.values()) {
        for (const [a, b] of [[e.from, e.to], [e.to, e.from]] as const) {
          if (frontier.includes(a) && !seen.has(b)) {
            if (seen.size >= limit) { truncated = true; continue; }
            seen.set(b, d); next.push(b);
          }
        }
      }
      frontier = next;
    }
    return {
      nodes: [...seen.keys()].map((k) => this.nodes.get(k)!).filter(Boolean),
      edges: [...this.edges.values()].filter((e) => seen.has(e.from) && seen.has(e.to)),
      truncated, focus: id,
    };
  }

  query(opts: QueryOptions = {}): Subgraph {
    const limit = Math.min(400, Math.max(1, Math.floor(opts.limit ?? 120)));
    if (opts.nodeId) {
      const direct = this.nodes.has(opts.nodeId) ? opts.nodeId : this.resolveName(opts.nodeId);
      return direct ? this.neighborhood(direct, opts.hops ?? 1, limit) : { nodes: [], edges: [], truncated: false };
    }
    const q = (opts.q ?? "").toLowerCase().trim();
    const types = opts.types?.length ? new Set(opts.types) : null;
    let found = [...this.nodes.values()].filter((n) => (!types || types.has(n.type)) && (!q || `${n.label} ${n.path ?? ""} ${n.id}`.toLowerCase().includes(q)));
    const degree = new Map<string, number>();
    for (const e of this.edges.values()) { degree.set(e.from, (degree.get(e.from) ?? 0) + 1); degree.set(e.to, (degree.get(e.to) ?? 0) + 1); }
    found = found.sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0) || a.id.localeCompare(b.id));
    const truncated = found.length > limit;
    found = found.slice(0, limit);
    const ids = new Set(found.map((n) => n.id));
    return { nodes: found, edges: [...this.edges.values()].filter((e) => ids.has(e.from) && ids.has(e.to)), truncated };
  }

  /** A file path, a route like "GET /api/x", a symbol or a label: the unique node it names. */
  private resolveName(name: string): string | null {
    const candidates = [fileId(name), ...[...this.nodes.values()].filter((n) => n.label === name || n.path === name).map((n) => n.id)];
    return candidates.find((id) => this.nodes.has(id)) ?? null;
  }

  // ---- persistence (0600; the folder is private too) ----------------------------------------------
  save(): void {
    if (!this.file) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, root: this.root, indexedAt: this.indexedAt, nodes: [...this.nodes.values()], edges: [...this.edges.values()] }), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
      fs.chmodSync(this.file, 0o600);
    } catch { /* a read-only home must not break the editor */ }
  }

  private load(): void {
    if (!this.file) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as { root?: string; indexedAt?: number; nodes?: GNode[]; edges?: GEdge[] };
      if (raw.root !== this.root || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return;
      for (const n of raw.nodes) if (n && typeof n.id === "string" && typeof n.type === "string") this.nodes.set(n.id, n);
      for (const e of raw.edges) if (e && this.nodes.has(e.from) && this.nodes.has(e.to)) this.edges.set(`${e.from}>${e.type}>${e.to}`, e);
      this.indexedAt = typeof raw.indexedAt === "number" ? raw.indexedAt : null;
    } catch { /* a missing or damaged file just means a fresh graph */ }
  }
}
