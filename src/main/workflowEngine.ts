import { interpolate, topoOrder, validateWorkflow, type Workflow, type WorkflowNode } from "../domain/workflow";

export type NodeStatus = "idle" | "running" | "pass" | "fail" | "skipped";
export interface StepResult { ok: boolean; output: string; error?: string; /** The step could not find its element: self-heal may help. */ healable?: boolean }

export interface EngineDeps {
  /** Runs one step with its parameters already interpolated. Must stop promptly when the signal aborts. */
  run(node: WorkflowNode, params: Record<string, string>, signal: AbortSignal): Promise<StepResult>;
  /** Called when a step with heal=agent failed to find its element. Returns a note, or null if it could not help. */
  heal?(node: WorkflowNode, params: Record<string, string>, error: string): Promise<string | null>;
}

export type RunEvent =
  | { type: "node"; nodeId: string; status: NodeStatus; output?: string; error?: string; ms?: number }
  | { type: "log"; nodeId?: string; text: string }
  | { type: "done"; status: "pass" | "fail" | "cancelled"; error?: string };

export interface RunSummary {
  status: "pass" | "fail" | "cancelled";
  nodes: Record<string, { status: NodeStatus; output: string; error?: string; ms: number }>;
  error?: string;
}

const OUT_MAX = 8000;
const clip = (s: string): string => (s.length > OUT_MAX ? `${s.slice(0, OUT_MAX)}…(+${s.length - OUT_MAX} chars)` : s);

/** Runs steps in dependency order. The first failure stops the run and marks what never ran as skipped. */
export async function runWorkflow(
  input: Workflow,
  deps: EngineDeps,
  opts: { signal?: AbortSignal; onEvent?: (e: RunEvent) => void } = {},
): Promise<RunSummary> {
  const emit = opts.onEvent ?? (() => undefined);
  const signal = opts.signal ?? new AbortController().signal;
  const checked = validateWorkflow(input);
  if (!checked.workflow) {
    const error = checked.errors.join("; ");
    emit({ type: "done", status: "fail", error });
    return { status: "fail", nodes: {}, error };
  }
  const wf = checked.workflow;
  const order = topoOrder(wf);
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const summary: RunSummary = { status: "pass", nodes: {} };
  for (const n of wf.nodes) { summary.nodes[n.id] = { status: "idle", output: "", ms: 0 }; emit({ type: "node", nodeId: n.id, status: "idle" }); }
  const outputs: Record<string, string> = {};
  let stopped: "fail" | "cancelled" | null = null;

  for (const id of order) {
    const node = byId.get(id)!;
    const entry = summary.nodes[id]!;
    if (stopped) { entry.status = "skipped"; emit({ type: "node", nodeId: id, status: "skipped" }); continue; }
    if (signal.aborted) { stopped = "cancelled"; entry.status = "skipped"; emit({ type: "node", nodeId: id, status: "skipped" }); continue; }
    const preds = wf.edges.filter((e) => e.to === id).map((e) => e.from).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    const prev = preds.length ? outputs[preds[preds.length - 1]!] ?? "" : "";
    const params = Object.fromEntries(Object.entries(node.params).map(([k, v]) => [k, interpolate(v, { prev, outputs })]));
    entry.status = "running";
    emit({ type: "node", nodeId: id, status: "running" });
    const started = Date.now();
    let result: StepResult;
    try {
      result = await deps.run(node, params, signal);
    } catch (error) {
      result = { ok: false, output: "", error: error instanceof Error ? error.message : String(error) };
    }
    entry.ms = Date.now() - started;
    if (signal.aborted) {
      stopped = "cancelled";
      entry.status = "fail"; entry.error = "Cancelled";
      emit({ type: "node", nodeId: id, status: "fail", error: "Cancelled", ms: entry.ms });
      continue;
    }
    entry.output = clip(result.output ?? "");
    outputs[id] = entry.output;
    if (result.ok) {
      entry.status = "pass";
      emit({ type: "node", nodeId: id, status: "pass", output: entry.output, ms: entry.ms });
      continue;
    }
    entry.status = "fail";
    entry.error = result.error ?? "Step failed";
    if (result.healable && params.heal === "agent" && deps.heal) {
      const note = await deps.heal(node, params, entry.error).catch(() => null);
      if (note) { entry.error = `${entry.error}. ${note}`; emit({ type: "log", nodeId: id, text: note }); }
    }
    emit({ type: "node", nodeId: id, status: "fail", output: entry.output, error: entry.error, ms: entry.ms });
    stopped = "fail";
    summary.error = `${node.label}: ${entry.error}`;
  }
  summary.status = stopped ?? "pass";
  emit({ type: "done", status: summary.status, ...(summary.error ? { error: summary.error } : {}) });
  return summary;
}
