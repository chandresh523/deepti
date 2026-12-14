import { parseFixture, type Fixture } from "./netFixtures";
import { redactBody, redactUrl } from "./redact";
import { validateWorkflow, type Workflow, type WorkflowNode } from "./workflow";

/**
 * Repro PR Bundle: one JSON file with everything needed to reproduce a bug: the replayable flow, the
 * API responses frozen as a fixture, the page's storage (never its cookies), a DOM snapshot, console
 * and network failures, and the bug report. `deepti-repro bundle.json` replays it in Chrome on any
 * machine or CI runner and says whether the bug still reproduces.
 */

export const REPRO_VERSION = 1;
export const REPRO_LIMITS = { domChars: 1_500_000, console: 200, network: 200, storageKeys: 500, valueChars: 64 * 1024 } as const;

export interface ReproExpectation {
  /** The step that failed when the bundle was made, if a flow run failed. */
  failedStep?: { id: string; error: string };
  /** Console errors seen (redacted); reproduction matches any of their first lines. */
  consoleErrors: string[];
  /** Failed requests seen, as "METHOD path → status". */
  failedRequests: string[];
}

export interface ReproBundle {
  version: typeof REPRO_VERSION;
  title: string;
  createdAt: number;
  app: { name: string; version: string };
  page: { url: string; viewport: { width: number; height: number }; userAgent: string };
  flow: Workflow;
  fixture: Fixture | null;
  storage: { origin: string; localStorage: Record<string, string>; sessionStorage: Record<string, string> } | null;
  dom: string | null;
  console: Array<{ level: string; text: string }>;
  network: Array<{ method: string; url: string; status: number | null; failure: string | null; postData?: string }>;
  report: string;
  expect: ReproExpectation;
}

const clipMap = (m: Record<string, string> | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(m ?? {}).slice(0, REPRO_LIMITS.storageKeys)) if (typeof v === "string" && v.length <= REPRO_LIMITS.valueChars) out[k] = redactBody(v, REPRO_LIMITS.valueChars) ?? "";
  return out;
};

const pathOf = (u: string): string => { try { return new URL(u).pathname; } catch { return u; } };

/** The flow a bundle replays when none was given: open the page, let it settle, check it is clean. */
export function minimalFlow(url: string, name = "Repro"): Workflow {
  return {
    version: 1, name,
    nodes: [
      { id: "open", kind: "browser", op: "navigate", label: "Open the page", params: { url }, x: 0, y: 0 },
      { id: "settle", kind: "browser", op: "wait_settle", label: "Wait for the page", params: {}, x: 0, y: 120 },
      { id: "check", kind: "browser", op: "assert_clean", label: "Check for errors", params: {}, x: 0, y: 240 },
    ],
    edges: [{ from: "open", to: "settle" }, { from: "settle", to: "check" }],
  };
}

export interface BuildInput {
  title: string;
  app: { name: string; version: string };
  page: ReproBundle["page"];
  flow: Workflow | null;
  fixture: Fixture | null;
  storage: ReproBundle["storage"];
  dom: string | null;
  console: Array<{ level: string; text: string }>;
  network: Array<{ method: string; url: string; status: number | null; failure: string | null; postData?: string }>;
  report: string;
  failedStep?: { id: string; error: string };
  now?: number;
}

export function buildReproBundle(i: BuildInput): ReproBundle {
  const flow = i.flow ?? minimalFlow(i.page.url, i.title);
  const console = i.console.slice(-REPRO_LIMITS.console).map((c) => ({ level: c.level, text: redactBody(c.text, 2000) ?? "" }));
  const network = i.network.slice(-REPRO_LIMITS.network).map((n) => ({
    method: n.method, url: redactUrl(n.url), status: n.status, failure: n.failure, ...(n.postData ? { postData: redactBody(n.postData, 2000) } : {}),
  }));
  return {
    version: REPRO_VERSION,
    title: i.title.slice(0, 120) || "Repro",
    createdAt: i.now ?? Date.now(),
    app: i.app,
    page: { url: redactUrl(i.page.url), viewport: i.page.viewport, userAgent: i.page.userAgent.slice(0, 300) },
    flow,
    fixture: i.fixture,
    storage: i.storage ? { origin: i.storage.origin, localStorage: clipMap(i.storage.localStorage), sessionStorage: clipMap(i.storage.sessionStorage) } : null,
    dom: i.dom ? i.dom.slice(0, REPRO_LIMITS.domChars) : null,
    console, network,
    report: i.report.slice(0, 20_000),
    expect: {
      ...(i.failedStep ? { failedStep: i.failedStep } : {}),
      consoleErrors: [...new Set(console.filter((c) => c.level === "error" || c.level === "exception").map((c) => firstLine(c.text)))].slice(0, 20),
      failedRequests: [...new Set(network.filter((n) => n.failure || (n.status ?? 0) >= 400).map((n) => `${n.method} ${pathOf(n.url)} → ${n.status ?? n.failure}`))].slice(0, 20),
    },
  };
}

export const firstLine = (t: string): string => t.split("\n")[0]!.trim().slice(0, 200);

export function parseReproBundle(raw: unknown): ReproBundle {
  if (!raw || typeof raw !== "object") throw new Error("Not a repro bundle");
  const b = raw as Record<string, unknown>;
  if (b.version !== REPRO_VERSION) throw new Error("Unsupported repro bundle version");
  const v = validateWorkflow(b.flow);
  if (!v.workflow) throw new Error(`The bundle's flow is invalid: ${v.errors[0]}`);
  const page = b.page as ReproBundle["page"] | undefined;
  if (!page || typeof page.url !== "string") throw new Error("The bundle has no page URL");
  const exp = (b.expect ?? {}) as Partial<ReproExpectation>;
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string").slice(0, 50) : []);
  const storage = b.storage as ReproBundle["storage"];
  return {
    version: REPRO_VERSION,
    title: typeof b.title === "string" ? b.title.slice(0, 120) : "Repro",
    createdAt: typeof b.createdAt === "number" ? b.createdAt : 0,
    app: (b.app as ReproBundle["app"]) ?? { name: "Deepti", version: "?" },
    page: { url: page.url, viewport: { width: Number(page.viewport?.width) || 1280, height: Number(page.viewport?.height) || 800 }, userAgent: String(page.userAgent ?? "") },
    flow: v.workflow,
    fixture: b.fixture ? parseFixture(b.fixture) : null,
    storage: storage && typeof storage.origin === "string" ? { origin: storage.origin, localStorage: clipMap(storage.localStorage), sessionStorage: clipMap(storage.sessionStorage) } : null,
    dom: typeof b.dom === "string" ? b.dom.slice(0, REPRO_LIMITS.domChars) : null,
    console: Array.isArray(b.console) ? (b.console as ReproBundle["console"]).slice(0, REPRO_LIMITS.console) : [],
    network: Array.isArray(b.network) ? (b.network as ReproBundle["network"]).slice(0, REPRO_LIMITS.network) : [],
    report: typeof b.report === "string" ? b.report : "",
    expect: {
      ...(exp.failedStep && typeof exp.failedStep.id === "string" ? { failedStep: { id: exp.failedStep.id, error: String(exp.failedStep.error ?? "") } } : {}),
      consoleErrors: strings(exp.consoleErrors), failedRequests: strings(exp.failedRequests),
    },
  };
}

// ---- replay, independent of the browser that runs it ------------------------------------------------

/** What a replay needs from a browser. The CLI implements it with Playwright; tests with fakes. */
export interface ReplayDriver {
  navigate(url: string): Promise<void>;
  click(target: { text?: string; selector?: string }): Promise<void>;
  type(target: { text?: string; selector?: string }, value: string, submit: boolean): Promise<void>;
  settle(): Promise<void>;
  consoleErrors(): string[];
  failedRequests(): string[];
}

export interface ReplayOutcome {
  steps: Array<{ id: string; label: string; ok: boolean; error?: string }>;
  consoleErrors: string[];
  failedRequests: string[];
  reproduced: boolean;
  why: string;
}

/** Steps a replay can run. Agent, shell, HTTP and code steps never run from a bundle. */
const REPLAYABLE = new Set(["browser.navigate", "browser.click", "browser.type", "browser.wait_settle", "browser.assert_clean", "browser.agent_view", "browser.visual_qa"]);

export function orderForReplay(wf: Workflow): WorkflowNode[] {
  const indeg = new Map(wf.nodes.map((n) => [n.id, 0]));
  for (const e of wf.edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const ready = wf.nodes.filter((n) => indeg.get(n.id) === 0);
  const out: WorkflowNode[] = [];
  while (ready.length) {
    const n = ready.shift()!;
    out.push(n);
    for (const e of wf.edges.filter((x) => x.from === n.id)) {
      indeg.set(e.to, indeg.get(e.to)! - 1);
      if (indeg.get(e.to) === 0) ready.push(wf.nodes.find((x) => x.id === e.to)!);
    }
  }
  return out;
}

const target = (p: Record<string, string>) => ({ text: p.text || undefined, selector: p.selector || undefined });

export async function replay(bundle: ReproBundle, d: ReplayDriver, env: Record<string, string | undefined> = {}): Promise<ReplayOutcome> {
  const steps: ReplayOutcome["steps"] = [];
  const sub = (v: string) => v.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/gu, (_m, k: string) => env[k] ?? "");
  let failedAt: { id: string; error: string } | null = null;
  for (const n of orderForReplay(bundle.flow)) {
    const op = `${n.kind}.${n.op}`;
    if (!REPLAYABLE.has(op)) { steps.push({ id: n.id, label: n.label, ok: true, error: "skipped (not replayable outside Deepti)" }); continue; }
    try {
      if (op === "browser.navigate") await d.navigate(sub(n.params.url ?? ""));
      else if (op === "browser.click") await d.click(target(n.params));
      else if (op === "browser.type") await d.type(target(n.params), sub(n.params.value ?? ""), n.params.submit === "true");
      else if (op === "browser.assert_clean") {
        await d.settle();
        const errs = d.consoleErrors().length + d.failedRequests().length;
        if (errs) throw new Error(`${d.consoleErrors().length} console errors and ${d.failedRequests().length} failed requests`);
      } else await d.settle();
      steps.push({ id: n.id, label: n.label, ok: true });
    } catch (error) {
      const message = error instanceof Error ? firstLine(error.message) : String(error);
      steps.push({ id: n.id, label: n.label, ok: false, error: message });
      failedAt = { id: n.id, error: message };
      break;
    }
  }
  const consoleErrors = [...new Set(d.consoleErrors().map(firstLine))];
  const failedRequests = [...new Set(d.failedRequests())];
  const e = bundle.expect;
  const reasons: string[] = [];
  if (e.failedStep && failedAt?.id === e.failedStep.id) reasons.push(`step “${e.failedStep.id}” fails again`);
  const sameConsole = e.consoleErrors.filter((c) => consoleErrors.includes(c));
  if (sameConsole.length) reasons.push(`console: ${sameConsole[0]}`);
  const sameNet = e.failedRequests.filter((r) => failedRequests.includes(r));
  if (sameNet.length) reasons.push(`request ${sameNet[0]}`);
  const nothingExpected = !e.failedStep && !e.consoleErrors.length && !e.failedRequests.length;
  if (nothingExpected && failedAt) reasons.push(`step “${failedAt.id}” failed: ${failedAt.error}`);
  return {
    steps, consoleErrors, failedRequests, reproduced: reasons.length > 0,
    why: reasons.length ? reasons.join("; ") : "none of the recorded failures happened",
  };
}
