import * as fs from "node:fs";
import * as path from "node:path";
import type { WebContents } from "electron";
import { DOM_READ_SCRIPT, STORAGE_READ_SCRIPT, storageSeedScript, webOrigin } from "../domain/browserState";
import type { Fixture } from "../domain/netFixtures";
import { buildReproBundle, parseReproBundle, type ReproBundle } from "../domain/reproBundle";
import type { Workflow } from "../domain/workflow";
import { collectBugReport } from "./bugReport";
import { networkLab, type FixtureStore } from "./networkMock";
import type { ProjectFiles } from "./projectFiles";
import type { TabManager } from "./tabManager";
import { userDir } from "./userDir";
import { runWorkflow, type RunSummary } from "./workflowEngine";
import { createStepRunner } from "./workflowRunner";
import { slugify, type WorkflowStore } from "./workflowStore";

/** Repro PR Bundles: export from a tab, and open one back in Deepti. */

const REL_DIR = ".agent-browser/repros";

export interface ExportDeps {
  tabs: TabManager;
  files: ProjectFiles | null;
  flows: WorkflowStore;
  fixtures: FixtureStore;
  /** The last background-verification failure of a flow, if any. */
  lastFailure(slug: string): { id: string; error: string } | null;
  appVersion: string;
}

async function evalJson(contents: WebContents, script: string): Promise<unknown> {
  try { return JSON.parse(String(await contents.executeJavaScript(script, true))); } catch { return null; }
}

export async function exportRepro(d: ExportDeps, tabId: string, opts: { title?: string; flow?: string; fixture?: string }): Promise<{ file: string; bundle: ReproBundle; command: string }> {
  const tab = d.tabs.snapshot().tabs.find((t) => t.id === tabId);
  if (!tab) throw new Error("Tab not found");
  if (tab.incognito) throw new Error("Private tabs cannot be exported: they leave nothing on disk");
  const { view } = await d.tabs.ready(tabId);
  const contents = view.webContents;
  const url = contents.getURL();
  if (!webOrigin(url)) throw new Error("Open the page with the bug first");
  let flow: Workflow | null = null;
  if (opts.flow) flow = d.flows.load(slugify(opts.flow));
  let fixture: Fixture | null = null;
  const fixtureName = opts.fixture ?? networkLab.status(tabId).mocking?.name ?? (opts.flow ?? null);
  if (fixtureName) { try { fixture = d.fixtures.load(fixtureName); } catch { if (opts.fixture) throw new Error(`No fixture called “${opts.fixture}”`); } }
  const storage = await evalJson(contents, STORAGE_READ_SCRIPT) as { localStorage?: Record<string, string>; sessionStorage?: Record<string, string> } | null;
  const dom = String(await contents.executeJavaScript(DOM_READ_SCRIPT, true).catch(() => ""));
  const bounds = view.getBounds();
  const report = await collectBugReport(d.tabs, tabId, { profile: false }).then((r) => r.markdown, () => "");
  const title = (opts.title ?? "").trim() || `${tab.title || "Page"} repro`;
  const bundle = buildReproBundle({
    title, app: { name: "Deepti", version: d.appVersion },
    page: { url, viewport: { width: bounds.width || 1280, height: bounds.height || 800 }, userAgent: contents.getUserAgent() },
    flow, fixture,
    storage: storage ? { origin: webOrigin(url)!, localStorage: storage.localStorage ?? {}, sessionStorage: storage.sessionStorage ?? {} } : null,
    dom: dom || null,
    console: d.tabs.getConsole(tabId).map((c) => ({ level: c.level, text: c.text })),
    network: d.tabs.getNetworkErrors(tabId).map((n) => ({ method: n.method, url: n.url, status: n.status, failure: n.failure, postData: n.postData })),
    report,
    failedStep: flow ? d.lastFailure(slugify(flow.name)) ?? undefined : undefined,
  });
  const name = `${new Date().toISOString().slice(0, 19).replace(/\D/gu, "")}-${slugify(title)}.json`;
  const text = `${JSON.stringify(bundle, null, 1)}\n`;
  let file: string;
  if (d.files) {
    d.files.write(`${REL_DIR}/${name}`, text);
    file = path.join(d.files.root, REL_DIR, name);
  } else {
    const dir = path.join(userDir(), "repros");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    file = path.join(dir, name);
    fs.writeFileSync(file, text, { mode: 0o600 });
  }
  return { file, bundle, command: `npm run repro -- "${file}"  (from a Deepti checkout; exit 1 = reproduced)` };
}

/** Replays a bundle in a new tab inside Deepti: fixture mocked, storage seeded, flow run. */
export async function openRepro(tabs: TabManager, file: string, projectDir: string | null): Promise<{ tabId: string; summary: RunSummary; bundle: ReproBundle }> {
  const st = fs.statSync(file);
  if (!st.isFile() || st.size > 50 * 1024 * 1024) throw new Error("That file is not a repro bundle");
  const bundle = parseReproBundle(JSON.parse(fs.readFileSync(file, "utf8")));
  const tabId = (await tabs.createTab("about:blank")).id;
  const { view } = await tabs.ready(tabId);
  const dbg = view.webContents.debugger;
  if (bundle.storage) await dbg.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: storageSeedScript(bundle.storage, `repro-${Date.now()}`) });
  if (bundle.fixture) await networkLab.mock(tabId, view.webContents, bundle.fixture, false);
  const runner = createStepRunner({
    tabs, tabId, projectDir, graph: null, env: process.env, fetch,
    approve: async () => false, dispatch: async () => ({ submitted: false }), agentIds: () => [],
  });
  const summary = await runWorkflow({ ...bundle.flow, nodes: bundle.flow.nodes.filter((n) => n.kind === "browser"), edges: bundle.flow.edges.filter((e) => bundle.flow.nodes.find((n) => n.id === e.from)?.kind === "browser" && bundle.flow.nodes.find((n) => n.id === e.to)?.kind === "browser") }, runner);
  return { tabId, summary, bundle };
}
