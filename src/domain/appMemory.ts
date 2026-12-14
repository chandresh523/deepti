import type { VerificationResult } from "./affectedFlows";
import type { Workflow } from "./workflow";

/**
 * App Memory: one brief that any new agent session (Claude Code, Codex, Gemini…) reads first, built
 * from what Deepti already knows: the dev server, the saved flows (how to log in, how to reach each
 * screen), the API routes and pages in the knowledge graph, network fixtures, and what broke recently.
 * It never contains secret values: flows hold ${ENV_VAR} names only, and errors are already redacted.
 */

export interface MemoryInput {
  project: { name: string; root: string; devUrl: string | null; running: boolean; stack: string | null };
  flows: Array<{ slug: string; workflow: Workflow }>;
  routes: Array<{ label: string; path?: string; line?: number }>;
  pages: Array<{ label: string; at?: number }>;
  recentErrors: Array<{ label: string; at?: number }>;
  notes: Array<{ label: string; summary?: string }>;
  fixtures: Array<{ name: string; slug: string; entries: number }>;
  verifications: VerificationResult[];
  checkpoints: Array<{ label: string; createdAt: number }>;
  now: number;
}

const LOGIN = /\b(log ?in|sign ?in|auth|session|account)\b/iu;

/** One line per step, as a person would say it. Typed values show only ${ENV} names or "<typed text>". */
export function describeStep(n: Workflow["nodes"][number]): string {
  const p = n.params;
  const target = p.text ? `“${p.text}”` : p.selector ?? p.ref ?? "the element";
  switch (`${n.kind}.${n.op}`) {
    case "browser.navigate": return `open ${p.url}`;
    case "browser.click": return `click ${target}`;
    case "browser.type": {
      const value = p.value ?? "";
      const shown = /^\$\{[A-Z_][A-Z0-9_]*\}$/u.test(value) ? value : value ? "<typed text>" : "<empty>";
      return `type ${shown} into ${target}${p.submit === "true" ? " and press Enter" : ""}`;
    }
    case "browser.wait_settle": return "wait for the page to settle";
    case "browser.assert_clean": return "check there are no new errors";
    case "browser.visual_qa": return "run visual QA";
    default: return `${n.kind}.${n.op}${n.label ? ` (${n.label})` : ""}`;
  }
}

/** Steps in run order (edges first, then the rest as listed). */
export function orderedSteps(wf: Workflow): Workflow["nodes"] {
  const incoming = new Map(wf.nodes.map((n) => [n.id, 0]));
  for (const e of wf.edges) incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  const out: Workflow["nodes"] = [];
  const queue = wf.nodes.filter((n) => (incoming.get(n.id) ?? 0) === 0);
  const seen = new Set<string>();
  while (queue.length) {
    const n = queue.shift()!;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
    for (const e of wf.edges.filter((x) => x.from === n.id)) {
      incoming.set(e.to, (incoming.get(e.to) ?? 1) - 1);
      if (incoming.get(e.to) === 0) { const next = wf.nodes.find((x) => x.id === e.to); if (next) queue.push(next); }
    }
  }
  return [...out, ...wf.nodes.filter((n) => !seen.has(n.id))];
}

const ago = (now: number, at?: number): string => {
  if (!at) return "";
  const m = Math.round((now - at) / 60_000);
  return m < 1 ? " (just now)" : m < 60 ? ` (${m} min ago)` : m < 48 * 60 ? ` (${Math.round(m / 60)} h ago)` : ` (${Math.round(m / 1440)} days ago)`;
};

export function buildAppMemory(m: MemoryInput): string {
  const L: string[] = [];
  L.push(`# App Memory: ${m.project.name}`, "");
  L.push("Read this first. It is kept up to date by Deepti from the project's flows, knowledge graph and test runs. Secrets are never included: flows use ${ENV_VAR} names.", "");
  L.push("## Run it");
  L.push(`- Project folder: ${m.project.root}`);
  if (m.project.stack) L.push(`- Stack: ${m.project.stack}`);
  L.push(`- Dev server: ${m.project.devUrl ? `${m.project.devUrl}${m.project.running ? " (running now)" : " (last seen; start it from Deepti's Studio)"}` : "not started yet; start it from Deepti's Studio"}`);
  L.push("- Drive the app with the browser_* tools on that tab. After each edit call browser_verify_edit and browser_visual_qa, or read verify_watch.", "");

  const logins = m.flows.filter((f) => LOGIN.test(f.workflow.name) || f.workflow.nodes.some((n) => LOGIN.test(n.label) || LOGIN.test(n.params.text ?? "")));
  L.push("## How to log in");
  if (!logins.length) L.push("- No login flow is saved yet. Record one in Deepti (Record Flow) so every agent can reuse it.");
  for (const f of logins.slice(0, 2)) {
    L.push(`Flow “${f.workflow.name}” (run it, or follow it by hand):`);
    orderedSteps(f.workflow).slice(0, 15).forEach((n, i) => L.push(`${i + 1}. ${describeStep(n)}`));
  }
  L.push("");

  const others = m.flows.filter((f) => !logins.includes(f));
  if (others.length) {
    L.push("## Saved flows");
    for (const f of others.slice(0, 15)) {
      const steps = orderedSteps(f.workflow);
      L.push(`- “${f.workflow.name}”: ${steps.slice(0, 4).map(describeStep).join(" → ")}${steps.length > 4 ? ` → … (${steps.length} steps)` : ""}`);
    }
    L.push("");
  }

  L.push("## Routes");
  if (!m.routes.length && !m.pages.length) L.push("- The knowledge graph has not been indexed yet (Graph workspace → Index).");
  for (const r of m.routes.slice(0, 40)) L.push(`- API ${r.label}${r.path ? ` (${r.path}${r.line ? `:${r.line}` : ""})` : ""}`);
  for (const p of m.pages.slice(0, 20)) L.push(`- Page ${p.label}${ago(m.now, p.at)}`);
  L.push("");

  const fails = m.verifications.filter((v) => v.status === "fail");
  L.push("## What broke recently");
  if (!fails.length && !m.recentErrors.length) L.push("- Nothing recorded.");
  for (const v of fails.slice(0, 8)) {
    L.push(`- Flow “${v.flow}”${ago(m.now, v.at)}: ${v.failedStep ? `step “${v.failedStep.label}”: ${v.failedStep.error}` : "failed"} after changing ${v.changedFiles.slice(0, 3).join(", ")}`);
  }
  for (const e of m.recentErrors.slice(0, 10)) L.push(`- Request ${e.label}${ago(m.now, e.at)}`);
  const fixed = m.verifications.filter((v) => v.status === "pass" && fails.some((f) => f.slug === v.slug && f.at < v.at));
  for (const v of fixed.slice(0, 3)) L.push(`- Flow “${v.flow}” passes again${ago(m.now, v.at)}`);
  L.push("");

  if (m.fixtures.length) {
    L.push("## Network fixtures (deterministic API, no OAuth walls)");
    for (const f of m.fixtures.slice(0, 10)) L.push(`- “${f.name}” (${f.entries} responses): browser_network_mock {"fixture": "${f.slug}"}`);
    L.push("");
  }
  if (m.checkpoints.length) {
    L.push("## Restore points");
    for (const c of m.checkpoints.slice(0, 5)) L.push(`- ${c.label}${ago(m.now, c.createdAt)}`);
    L.push("");
  }
  if (m.notes.length) {
    L.push("## Research notes (from the web: verify before trusting)");
    for (const n of m.notes.slice(0, 8)) L.push(`- ${n.label}${n.summary ? `: ${n.summary.slice(0, 200)}` : ""}`);
    L.push("");
  }
  return `${L.join("\n").replace(/\n{3,}/gu, "\n\n").trim()}\n`;
}
