/**
 * Workflows: a small DAG of steps (browser, agent, code, shell, http, graph).
 * Everything here is pure: validation, ordering, and variable interpolation. Running lives in workflowEngine.ts.
 */

export type NodeKind = "browser" | "agent" | "code" | "shell" | "http" | "graph";

/** What each op accepts. The UI builds its palette from the same list (ui/flowOps.js mirrors it). */
export const OPS: Record<NodeKind, Record<string, string[]>> = {
  browser: {
    navigate: ["url"], click: ["ref", "selector", "text", "heal"], type: ["ref", "selector", "text", "value", "submit", "heal"],
    wait_settle: [], assert_clean: [], agent_view: [], visual_qa: ["maxErrors"],
  },
  agent: { dispatch: ["agent", "prompt"], self_heal: ["target", "agent"] },
  code: { create_checkpoint: ["label"], verify_edit: [] },
  shell: { run: ["command"] },
  http: { request: ["method", "url", "header", "body"] },
  graph: { query: ["q", "nodeId", "hops"] },
};

export interface WorkflowNode {
  id: string; kind: NodeKind; op: string; label: string;
  params: Record<string, string>;
  x: number; y: number;
}
export interface WorkflowEdge { from: string; to: string }
export interface Workflow { version: 1; name: string; nodes: WorkflowNode[]; edges: WorkflowEdge[] }

export const LIMITS = { nodes: 60, edges: 120, param: 4000, name: 80, label: 80 } as const;
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/u;

const SECRET_LOOKING = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/u, /\bsk-[A-Za-z0-9_-]{16,}/u, /\bgh[pousr]_[A-Za-z0-9]{20,}/u, /\bxox[abprs]-[A-Za-z0-9-]{10,}/u,
  /\bAKIA[0-9A-Z]{16}\b/u, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/u,
  /(?:api[_-]?key|secret|token|password|passwd)["']?\s*[:=]\s*["']?(?!\$\{)[A-Za-z0-9/+_-]{16,}/iu,
];

/** A literal credential in a workflow file would be committed or shared with it. They must come from ${ENV_VAR}. */
export function looksLikeSecret(text: string): boolean {
  const withoutEnv = text.replace(/\$\{[A-Z_][A-Z0-9_]*\}/gu, "");
  return SECRET_LOOKING.some((re) => re.test(withoutEnv));
}

export interface Validation { ok: boolean; errors: string[]; workflow: Workflow | null }

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** Cleans untrusted JSON into a Workflow, or says why it cannot be one. */
export function validateWorkflow(raw: unknown): Validation {
  const errors: string[] = [];
  const fail = (m: string): Validation => ({ ok: false, errors: [m, ...errors], workflow: null });
  if (!raw || typeof raw !== "object") return fail("A workflow must be an object");
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.nodes) || !Array.isArray(o.edges ?? [])) return fail("A workflow needs nodes and edges lists");
  if (o.nodes.length === 0) return fail("A workflow needs at least one step");
  if (o.nodes.length > LIMITS.nodes) return fail(`A workflow can have at most ${LIMITS.nodes} steps`);
  const edgesIn = (o.edges ?? []) as unknown[];
  if (edgesIn.length > LIMITS.edges) return fail(`A workflow can have at most ${LIMITS.edges} connections`);
  const nodes: WorkflowNode[] = [];
  const seen = new Set<string>();
  for (const n of o.nodes) {
    const r = (n ?? {}) as Record<string, unknown>;
    const id = str(r.id, 40);
    if (!ID.test(id)) { errors.push(`Invalid step id "${id}"`); continue; }
    if (seen.has(id)) { errors.push(`Duplicate step id "${id}"`); continue; }
    const kind = str(r.kind, 20) as NodeKind;
    const op = str(r.op, 30);
    if (!Object.hasOwn(OPS, kind) || !Object.hasOwn(OPS[kind], op)) { errors.push(`Step "${id}": unknown step type ${kind}.${op}`); continue; }
    const params: Record<string, string> = {};
    const given = (r.params && typeof r.params === "object" ? r.params : {}) as Record<string, unknown>;
    for (const key of OPS[kind][op]!) {
      const v = given[key];
      if (v === undefined || v === null || v === "") continue;
      const text = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
      if (text.length > LIMITS.param) { errors.push(`Step "${id}": ${key} is too long`); continue; }
      if (looksLikeSecret(text)) errors.push(`Step "${id}": ${key} looks like a secret. Use \${ENV_VAR} so it is read at run time and never saved`);
      params[key] = text;
    }
    const x = typeof r.x === "number" && Number.isFinite(r.x) ? Math.round(Math.min(5000, Math.max(0, r.x))) : 40;
    const y = typeof r.y === "number" && Number.isFinite(r.y) ? Math.round(Math.min(5000, Math.max(0, r.y))) : 40;
    seen.add(id);
    nodes.push({ id, kind, op, label: str(r.label, LIMITS.label) || `${kind}.${op}`, params, x, y });
  }
  const edges: WorkflowEdge[] = [];
  const edgeKeys = new Set<string>();
  for (const e of edgesIn) {
    const r = (e ?? {}) as Record<string, unknown>;
    const from = str(r.from, 40); const to = str(r.to, 40);
    if (!seen.has(from) || !seen.has(to)) { errors.push(`Connection ${from} → ${to} points at a missing step`); continue; }
    if (from === to) { errors.push(`Step "${from}" cannot connect to itself`); continue; }
    if (edgeKeys.has(`${from}>${to}`)) continue;
    edgeKeys.add(`${from}>${to}`);
    edges.push({ from, to });
  }
  const workflow: Workflow = { version: 1, name: str(o.name, LIMITS.name).trim() || "Untitled flow", nodes, edges };
  const cycle = findCycle(workflow);
  if (cycle) errors.push(`Steps form a loop: ${cycle.join(" → ")}`);
  return { ok: errors.length === 0, errors, workflow: errors.length === 0 ? workflow : null };
}

/** The ids along a cycle, or null for an acyclic graph. */
export function findCycle(w: Pick<Workflow, "nodes" | "edges">): string[] | null {
  const next = new Map<string, string[]>();
  for (const n of w.nodes) next.set(n.id, []);
  for (const e of w.edges) next.get(e.from)?.push(e.to);
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 1); stack.push(id);
    for (const to of next.get(id) ?? []) {
      if (state.get(to) === 1) return [...stack.slice(stack.indexOf(to)), to];
      if (!state.has(to)) { const c = visit(to); if (c) return c; }
    }
    stack.pop(); state.set(id, 2);
    return null;
  };
  for (const n of w.nodes) if (!state.has(n.id)) { const c = visit(n.id); if (c) return c; }
  return null;
}

/** Kahn's algorithm. Ties keep the order steps were added in, so a run is the same every time. */
export function topoOrder(w: Pick<Workflow, "nodes" | "edges">): string[] {
  const indeg = new Map<string, number>(w.nodes.map((n) => [n.id, 0]));
  for (const e of w.edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const order: string[] = [];
  const ready = w.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const e of w.edges) if (e.from === id) {
      const d = (indeg.get(e.to) ?? 0) - 1;
      indeg.set(e.to, d);
      if (d === 0) { ready.push(e.to); ready.sort((a, b) => w.nodes.findIndex((n) => n.id === a) - w.nodes.findIndex((n) => n.id === b)); }
    }
  }
  if (order.length !== w.nodes.length) throw new Error("Workflow has a loop");
  return order;
}

export interface InterpolationContext { prev: string; outputs: Record<string, string> }

/** `{{prev.output}}` and `{{nodes.<id>.output}}`. Unknown references become empty text, never code. */
export function interpolate(template: string, ctx: InterpolationContext): string {
  return template.replace(/\{\{\s*(prev\.output|nodes\.([a-z0-9_-]{1,32})\.output)\s*\}\}/gu, (_m, whole: string, id?: string) =>
    whole === "prev.output" ? ctx.prev : (id && Object.hasOwn(ctx.outputs, id) ? ctx.outputs[id]! : ""));
}

export interface EnvResolution { text: string; names: string[]; missing: string[]; values: string[] }

/**
 * `${NAME}` is replaced from the environment when a step runs. Only NAME-shaped tokens are touched.
 * `values` are the secrets that were substituted, so output can be scrubbed before it is shown or saved.
 */
export function resolveEnv(template: string, env: Record<string, string | undefined>): EnvResolution {
  const names: string[] = []; const missing: string[] = []; const values: string[] = [];
  const text = template.replace(/\$\{([A-Z_][A-Z0-9_]{0,63})\}/gu, (_m, name: string) => {
    names.push(name);
    const v = env[name];
    if (v === undefined || v === "") { missing.push(name); return ""; }
    values.push(v);
    return v;
  });
  return { text, names: [...new Set(names)], missing: [...new Set(missing)], values: [...new Set(values)] };
}

/** Replaces every substituted secret value with its `${NAME}` placeholder. */
export function scrub(text: string, env: Record<string, string | undefined>, names: string[]): string {
  let out = text;
  for (const name of names) {
    const v = env[name];
    if (v && v.length >= 4) out = out.split(v).join(`\${${name}}`);
  }
  return out;
}

export const envNames = (text: string): string[] => [...new Set([...text.matchAll(/\$\{([A-Z_][A-Z0-9_]{0,63})\}/gu)].map((m) => m[1]!))];
