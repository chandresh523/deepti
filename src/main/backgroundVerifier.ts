import { EventEmitter } from "node:events";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  feedbackMarkdown, isBackgroundSafe, isWatchable, pickFlows, type ComponentRef, type FlowRef, type RouteInfo, type VerificationResult,
} from "../domain/affectedFlows";
import { redactBody, redactUrl } from "../domain/redact";
import type { KnowledgeGraph } from "./knowledgeGraph";
import { networkLab, type FixtureStore } from "./networkMock";
import type { ProjectFiles } from "./projectFiles";
import type { TabManager } from "./tabManager";
import { userDir } from "./userDir";
import { runVisualQa } from "./visualQa";
import { runWorkflow } from "./workflowEngine";
import { createStepRunner } from "./workflowRunner";
import type { WorkflowStore } from "./workflowStore";

/**
 * Continuous background verification: watches the open project, and on every save replays the saved
 * flows that the change can affect in a quiet background tab (API mocked from the flow's fixture when
 * there is one). Failures carry the route, the components in the changed files and the failing payload,
 * for the agent (verify_watch_results) and for App Memory ("what broke recently").
 */

export interface VerifierDeps {
  tabs(): TabManager | null;
  files(): ProjectFiles | null;
  flows(): WorkflowStore;
  fixtures(): FixtureStore;
  graph(pf: ProjectFiles): KnowledgeGraph;
  send(channel: string, payload?: unknown): void;
}

const DEBOUNCE_MS = 900;
const KEEP = 50;

export function historyFile(root: string, home = userDir()): string {
  const hash = crypto.createHash("sha256").update(root).digest("hex").slice(0, 16);
  return path.join(home, "verify", `${hash}.json`);
}

/** Recent background-verification results of a project, newest first. Readable without the app running. */
export function readHistory(root: string, home = userDir()): VerificationResult[] {
  try {
    const raw = JSON.parse(fs.readFileSync(historyFile(root, home), "utf8")) as unknown;
    return Array.isArray(raw) ? (raw as VerificationResult[]).slice(0, KEEP) : [];
  } catch { return []; }
}

function writeHistory(root: string, results: VerificationResult[]): void {
  const file = historyFile(root);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(results.slice(0, KEEP)), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

const routeOf = (label: string, file: string | undefined): RouteInfo | null => {
  const m = /^([A-Z]+)\s+(\S+)$/u.exec(label);
  return m && file ? { method: m[1]!, path: m[2]!, file } : null;
};

export class BackgroundVerifier extends EventEmitter {
  private watcher: fs.FSWatcher | null = null;
  private root: string | null = null;
  private pending = new Set<string>();
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private ctl: AbortController | null = null;
  private results: VerificationResult[] = [];

  constructor(private readonly deps: VerifierDeps) { super(); }

  get enabled(): boolean { return this.watcher !== null; }

  status(): { enabled: boolean; root: string | null; running: boolean; pending: number } {
    return { enabled: this.enabled, root: this.root, running: this.running !== null, pending: this.pending.size };
  }

  recent(limit = 10): VerificationResult[] { return this.results.slice(0, limit); }

  enable(): { enabled: boolean; root: string } {
    const pf = this.deps.files();
    if (!pf) throw new Error("Open a project in Studio first");
    if (this.watcher && this.root === pf.root) return { enabled: true, root: pf.root };
    this.disable();
    this.root = pf.root;
    this.results = readHistory(pf.root);
    this.watcher = fs.watch(pf.root, { recursive: true, persistent: false }, (_event, name) => {
      if (!name) return;
      const rel = String(name).replace(/\\/gu, "/");
      if (!isWatchable(rel)) return;
      this.pending.add(rel);
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, DEBOUNCE_MS);
    });
    this.watcher.on("error", () => this.disable());
    return { enabled: true, root: pf.root };
  }

  disable(): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
    this.ctl?.abort();
  }

  /** Runs now for the given files (or everything pending). Saves that arrive meanwhile queue one follow-up run. */
  async flush(files?: string[]): Promise<VerificationResult[]> {
    for (const f of files ?? []) this.pending.add(f);
    if (this.running) { await this.running; if (!this.pending.size) return this.recent(); }
    const changed = [...this.pending];
    this.pending.clear();
    if (!changed.length) return [];
    let out: VerificationResult[] = [];
    this.running = this.verify(changed).then((r) => { out = r; }).finally(() => { this.running = null; });
    await this.running;
    if (this.pending.size) void this.flush();
    return out;
  }

  private async verify(changed: string[]): Promise<VerificationResult[]> {
    const tabs = this.deps.tabs();
    const pf = this.deps.files();
    if (!tabs || !pf) return [];
    const store = this.deps.flows();
    const graph = this.deps.graph(pf);
    const routes = graph.query({ types: ["ApiRoute"], limit: 400 }).nodes.map((n) => routeOf(n.label, n.path)).filter((r): r is RouteInfo => r !== null);
    const flows: FlowRef[] = [];
    const apiCalls = new Map<string, string[]>();
    const fixtures = this.deps.fixtures();
    for (const entry of store.list()) {
      try {
        flows.push({ slug: entry.slug, workflow: store.load(entry.slug) });
        const fx = fixtures.load(entry.slug);
        apiCalls.set(entry.slug, fx.entries.map((e) => { try { return new URL(e.url).pathname; } catch { return e.url; } }));
      } catch { /* no fixture for this flow */ }
    }
    const picks = pickFlows(changed, flows, routes, apiCalls);
    if (!picks.length) return [];
    this.deps.send("watch:started", { flows: picks.map((p) => p.slug), changed });
    const components: ComponentRef[] = graph.query({ types: ["Symbol"], limit: 400 }).nodes
      .filter((n) => n.path && changed.includes(n.path)).map((n) => ({ name: n.label, file: n.path!, line: n.line }));
    const results: VerificationResult[] = [];
    this.ctl = new AbortController();
    let tabId: string | null = null;
    try {
      tabId = (await tabs.createTab("about:blank", { background: true })).id;
      for (const pick of picks) {
        if (this.ctl.signal.aborted) break;
        const wf = flows.find((f) => f.slug === pick.slug)!.workflow;
        const base: Omit<VerificationResult, "status" | "reason"> = {
          flow: wf.name, slug: pick.slug, changedFiles: changed, at: Date.now(), ms: 0, mocked: false, routes: [], components, failingRequests: [], consoleErrors: [],
        };
        const safe = isBackgroundSafe(wf);
        if (!safe.safe) { results.push({ ...base, status: "skipped", reason: safe.reason! }); continue; }
        results.push(await this.runOne(tabs, tabId, wf, pick.reason, base, fixtures, routes, pf));
      }
    } finally {
      if (tabId) await tabs.close(tabId).catch(() => undefined);
      this.ctl = null;
    }
    this.results = [...results, ...this.results].slice(0, KEEP);
    try { writeHistory(pf.root, this.results); } catch { /* history is a convenience */ }
    for (const r of results) {
      if (r.status === "fail") graph.addRuntime({ url: r.failedStep?.url ?? "", errors: r.failingRequests.map((q) => ({ method: q.method, url: q.url, status: q.status, failure: q.failure })) });
      this.deps.send("watch:result", { ...r, feedback: feedbackMarkdown(r) });
      this.emit("result", r);
    }
    return results;
  }

  private async runOne(
    tabs: TabManager, tabId: string, wf: FlowRef["workflow"], reason: string, base: Omit<VerificationResult, "status" | "reason">,
    fixtures: FixtureStore, routes: RouteInfo[], pf: ProjectFiles,
  ): Promise<VerificationResult> {
    const started = Date.now();
    let mocked = false;
    try {
      const fx = fixtures.load(base.slug);
      await networkLab.mock(tabId, (await tabs.ready(tabId)).view.webContents, fx, false);
      mocked = true;
    } catch { /* no fixture: live network */ }
    tabs.clearLogs(tabId);
    const runner = createStepRunner({
      tabs, tabId, projectDir: pf.root, graph: this.deps.graph(pf), env: {}, fetch,
      approve: async () => false, // nobody is watching: anything that needs a person is declined
      dispatch: async () => { throw new Error("Background runs never message the agent"); },
      agentIds: () => [],
    });
    const summary = await runWorkflow(wf, runner, { signal: this.ctl!.signal });
    await networkLab.unmock(tabId).catch(() => undefined);
    const failedId = Object.entries(summary.nodes).find(([, n]) => n.status === "fail")?.[0];
    const node = wf.nodes.find((n) => n.id === failedId);
    const url = tabs.snapshot().tabs.find((t) => t.id === tabId)?.url;
    const failingRequests = tabs.getNetworkErrors(tabId).filter((e) => e.failure !== null || (e.status ?? 0) >= 400).slice(-10)
      .map((e) => ({ method: e.method, url: redactUrl(e.url), status: e.status, failure: e.failure, ...(e.postData ? { postData: redactBody(e.postData, 600) } : {}) }));
    const consoleErrors = tabs.getConsole(tabId).filter((c) => c.level === "error" || c.level === "exception").slice(-10).map((c) => c.text.slice(0, 400));
    const paths = new Set(failingRequests.map((q) => { try { return new URL(q.url).pathname; } catch { return ""; } }));
    const involved = routes.filter((r) => base.changedFiles.includes(r.file) || [...paths].some((p) => p && new RegExp(`^${r.path.replace(/[.+?^${}()|\\]/gu, "\\$&").replace(/:[A-Za-z_]\w*|\[[^\]]+\]/gu, "[^/]+")}/?$`, "u").test(p)));
    let status: VerificationResult["status"] = summary.status === "pass" ? "pass" : summary.status === "cancelled" ? "skipped" : "fail";
    let failedStep = node ? { id: node.id, label: node.label || node.id, error: summary.nodes[node.id]?.error ?? summary.error ?? "failed", url: url ? redactUrl(url) : undefined } : undefined;
    // Perceptual check of the page the flow ended on. Only errors that are new since this flow's last run fail it.
    let visual: VerificationResult["visual"];
    if (status === "pass") {
      try {
        const report = await runVisualQa((await tabs.ready(tabId)).view.webContents, pf);
        visual = report.issues.filter((i) => i.severity === "error").slice(0, 10)
          .map((i) => ({ kind: i.kind, message: i.message, selector: i.selector, source: i.source ? { path: i.source.path, line: i.source.line } : null }));
        const before = this.results.find((r) => r.slug === base.slug && r.visual);
        const known = new Set((before?.visual ?? []).map((v) => `${v.kind} ${v.selector}`));
        const fresh = before ? visual.filter((v) => !known.has(`${v.kind} ${v.selector}`)) : [];
        if (fresh.length) {
          status = "fail";
          failedStep = { id: "visual-qa", label: "Visual QA", error: fresh.map((v) => v.message).join("; ").slice(0, 600), url: url ? redactUrl(url) : undefined };
        }
      } catch { /* the flow passed; a page we could not measure is not a failure */ }
    }
    return {
      ...base, status, reason: status === "skipped" ? "cancelled" : reason, ms: Date.now() - started, mocked,
      routes: involved.slice(0, 10), failingRequests, consoleErrors, ...(visual ? { visual } : {}),
      ...(failedStep ? { failedStep } : {}),
    };
  }
}
