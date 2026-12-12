import type { ConsoleRecord, NetworkErrorRecord } from "../domain/types";
import type { TabManager } from "./tabManager";

/**
 * Closed-loop verification: after an edit (by an agent or by Click-to-Edit), reload the page, wait for it to settle,
 * and report whether anything got worse. The verdict is a pure function of what was measured, so the same
 * observations always give the same receipt.
 */

export const THRESHOLDS = { cls: 0.1, domNodes: 1500, domDepth: 32, maxReasons: 8 } as const;

export interface DomMetrics { nodeCount: number; maxDepth: number }

export interface Observation {
  settled: boolean;
  /** document.readyState was not "complete" or the page is still loading after the wait. */
  loadError: string | null;
  consoleErrors: string[];
  networkFailures: Array<{ method: string; url: string; status: number | null; failure: string | null }>;
  /** Cumulative layout shift over the sampling window, or null when it could not be measured. */
  cls: number | null;
  dom: DomMetrics | null;
}

export interface Baseline { dom: DomMetrics | null; cls: number | null }

export interface Receipt {
  verdict: "PASS" | "REGRESSION";
  reasons: string[];
  checks: {
    settled: boolean;
    consoleErrors: number;
    networkFailures: number;
    cls: number | null;
    domNodes: number | null;
    domDepth: number | null;
  };
  notes: string[];
  summary: string;
}

const short = (s: string, n = 160): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const KNOWN_NOISE = [/\/favicon\.ico(?:$|\?)/u];

/** Console records that count as breakage: errors and uncaught exceptions. Warnings and logs never fail an edit. */
export const isConsoleFailure = (r: Pick<ConsoleRecord, "level">): boolean => r.level === "error" || r.level === "exception";

/** Failed requests that count: transport failures and HTTP 4xx/5xx, minus requests the Privacy Shield blocked on purpose. */
export function isNetworkFailure(r: NetworkErrorRecord & { blockedByShield?: boolean }): boolean {
  if (r.blockedByShield) return false;
  if (KNOWN_NOISE.some((re) => re.test(r.url))) return false;
  return r.failure !== null || (r.status !== null && r.status >= 400);
}

/** Pure verdict. A page that is already heavy is not blamed for an unrelated edit: size limits only fail when the edit made them worse. */
export function evaluate(obs: Observation, baseline: Baseline | null): Receipt {
  const reasons: string[] = [];
  const notes: string[] = [];
  if (!obs.settled) reasons.push("The page did not settle (still loading or changing) before the wait ran out.");
  if (obs.loadError) reasons.push(obs.loadError);
  const errors = [...new Set(obs.consoleErrors)];
  for (const e of errors.slice(0, 4)) reasons.push(`Console error: ${short(e)}`);
  if (errors.length > 4) reasons.push(`…and ${errors.length - 4} more distinct console errors.`);
  const net = obs.networkFailures;
  for (const f of net.slice(0, 4)) reasons.push(`Request failed: ${f.method} ${short(f.url, 120)} → ${f.status ?? f.failure ?? "failed"}`);
  if (net.length > 4) reasons.push(`…and ${net.length - 4} more failed requests.`);
  if (obs.cls === null) notes.push("Layout shift (CLS) could not be measured.");
  else if (obs.cls > THRESHOLDS.cls && obs.cls > (baseline?.cls ?? 0) + 0.02) reasons.push(`Layout shift is ${obs.cls.toFixed(3)} (limit ${THRESHOLDS.cls}${baseline?.cls ? `, was ${baseline.cls.toFixed(3)}` : ""}).`);
  if (obs.dom) {
    const before = baseline?.dom;
    if (obs.dom.nodeCount > THRESHOLDS.domNodes && (!before || obs.dom.nodeCount > before.nodeCount * 1.1)) reasons.push(`DOM has ${obs.dom.nodeCount} nodes (limit ${THRESHOLDS.domNodes}${before ? `, was ${before.nodeCount}` : ""}).`);
    if (obs.dom.maxDepth > THRESHOLDS.domDepth && (!before || obs.dom.maxDepth > before.maxDepth)) reasons.push(`DOM nesting is ${obs.dom.maxDepth} levels deep (limit ${THRESHOLDS.domDepth}${before ? `, was ${before.maxDepth}` : ""}).`);
  } else notes.push("DOM size could not be measured.");
  const verdict = reasons.length === 0 ? "PASS" : "REGRESSION";
  const shown = reasons.slice(0, THRESHOLDS.maxReasons);
  return {
    verdict, reasons: shown, notes,
    checks: {
      settled: obs.settled, consoleErrors: errors.length, networkFailures: net.length, cls: obs.cls,
      domNodes: obs.dom?.nodeCount ?? null, domDepth: obs.dom?.maxDepth ?? null,
    },
    summary: verdict === "PASS"
      ? `PASS: settled, no new console errors, no failed requests${obs.cls === null ? "" : `, CLS ${obs.cls.toFixed(3)}`}.`
      : `REGRESSION: ${shown[0]}${reasons.length > 1 ? ` (+${reasons.length - 1} more)` : ""}`,
  };
}

// ---- measuring ---------------------------------------------------------------------------------------

export interface LogView { console: ConsoleRecord[]; networkErrors: NetworkErrorRecord[] }

export interface VerifyDeps {
  logs(id: string): LogView;
  loading(id: string): boolean;
  reload(id: string): Promise<void>;
  readyState(id: string): Promise<string>;
  dom(id: string): Promise<DomMetrics | null>;
  cls(id: string, windowMs: number): Promise<number | null>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

export interface VerifyOptions {
  /** Reload first (default). Without it, everything logged since the last mark (or ever) is judged. */
  reload?: boolean;
  /** How long the page must stay quiet to count as settled. */
  quietMs?: number;
  /** Longest total wait for the page to settle. */
  maxWaitMs?: number;
  clsWindowMs?: number;
}

export function clampOptions(o: VerifyOptions | undefined): Required<VerifyOptions> {
  const n = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : d);
  return { reload: o?.reload !== false, quietMs: n(o?.quietMs, 100, 5000, 600), maxWaitMs: n(o?.maxWaitMs, 1000, 30000, 10000), clsWindowMs: n(o?.clsWindowMs, 0, 4000, 1200) };
}

/** Records that existed at mark time. Anything not in here is "new", whatever the log's ring buffer has since dropped. */
interface Mark { console: WeakSet<object>; network: WeakSet<object>; baseline: Baseline }

export class Verifier {
  private readonly marks = new Map<string, Mark>();

  constructor(private readonly deps: VerifyDeps) {}

  /** Remembers what is already broken (or heavy) so the next verification judges only what changed. */
  async mark(id: string): Promise<void> {
    const logs = this.deps.logs(id);
    this.marks.set(id, {
      console: new WeakSet(logs.console), network: new WeakSet(logs.networkErrors),
      baseline: { dom: await this.deps.dom(id).catch(() => null), cls: null },
    });
  }

  forget(id: string): void { this.marks.delete(id); }

  async verify(id: string, options?: VerifyOptions): Promise<Receipt> {
    const o = clampOptions(options);
    if (o.reload) {
      await this.mark(id);
      await this.deps.reload(id);
    }
    const mark = this.marks.get(id) ?? null;
    const settled = await this.waitSettled(id, o);
    const logs = this.deps.logs(id);
    const state = await this.deps.readyState(id).catch(() => "unknown");
    const cls = o.clsWindowMs > 0 ? await this.deps.cls(id, o.clsWindowMs).catch(() => null) : null;
    const dom = await this.deps.dom(id).catch(() => null);
    const isNew = (set: WeakSet<object> | undefined, r: object): boolean => !set?.has(r);
    const observation: Observation = {
      settled,
      loadError: settled && state !== "complete" && state !== "unknown" ? `The page finished loading in state "${state}", not "complete".` : null,
      consoleErrors: logs.console.filter((r) => isNew(mark?.console, r) && isConsoleFailure(r)).map((r) => r.text),
      networkFailures: logs.networkErrors.filter((r) => isNew(mark?.network, r) && isNetworkFailure(r)).map((r) => ({ method: r.method, url: r.url, status: r.status, failure: r.failure })),
      cls, dom,
    };
    const receipt = evaluate(observation, mark?.baseline ?? null);
    if (o.reload) this.marks.delete(id);
    return receipt;
  }

  /** Settled = not loading, document complete, and no new log entries for `quietMs`. */
  private async waitSettled(id: string, o: Required<VerifyOptions>): Promise<boolean> {
    const start = this.deps.now();
    let lastActivity = start;
    let seen = this.logSignature(id);
    await this.deps.sleep(50); // let a reload that was just requested begin
    for (;;) {
      const now = this.deps.now();
      const size = this.logSignature(id);
      if (size !== seen || this.deps.loading(id)) { seen = size; lastActivity = now; }
      else if (now - lastActivity >= o.quietMs && (await this.deps.readyState(id).catch(() => "complete")) === "complete") return true;
      if (now - start >= o.maxWaitMs) return false;
      await this.deps.sleep(Math.min(100, o.quietMs));
    }
  }

  /** Changes whenever a record is added, even when the log is a ring buffer that is already full. */
  private logSignature(id: string): string {
    const l = this.deps.logs(id);
    const last = (list: object[]): number => { const r = list[list.length - 1]; return r ? this.identity(r) : 0; };
    return `${l.console.length}:${last(l.console)}:${l.networkErrors.length}:${last(l.networkErrors)}`;
  }

  private readonly ids = new WeakMap<object, number>();
  private nextIdentity = 1;
  private identity(r: object): number {
    let n = this.ids.get(r);
    if (!n) { n = this.nextIdentity++; this.ids.set(r, n); }
    return n;
  }
}

/** Production wiring: the tab's own logs, a real reload, and the existing DOM and rendering diagnostics. */
export function createVerifier(tabs: TabManager): Verifier {
  return new Verifier({
    logs: (id) => ({ console: tabs.getConsole(id), networkErrors: tabs.getNetworkErrors(id) }),
    loading: (id) => tabs.snapshot().tabs.find((t) => t.id === id)?.loading ?? false,
    reload: (id) => tabs.reload(id),
    readyState: async (id) => {
      const { view } = await tabs.ready(id);
      const out = await view.webContents.debugger.sendCommand("Runtime.evaluate", { expression: "document.readyState", returnByValue: true }) as { result?: { value?: unknown } };
      return typeof out.result?.value === "string" ? out.result.value : "unknown";
    },
    dom: async (id) => { const r = await tabs.actions.analyzeDomComplexity(id); return { nodeCount: r.nodeCount, maxDepth: r.maxDepth }; },
    cls: async (id, windowMs) => (await tabs.actions.profileRendering(id, windowMs)).layoutShifts.cls,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => Date.now(),
  });
}

const cache = new WeakMap<TabManager, Verifier>();
/** One verifier per TabManager, so marks survive between calls from the Studio bar and the MCP bridge. */
export function verifierFor(tabs: TabManager): Verifier {
  let v = cache.get(tabs);
  if (!v) { v = createVerifier(tabs); cache.set(tabs, v); }
  return v;
}
