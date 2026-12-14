import type { Workflow } from "./workflow";

/**
 * Continuous background verification: which saved flows a set of changed files can break, whether a
 * flow is safe to replay with nobody watching, and the feedback the agent gets when one fails.
 */

const SKIP = /(^|\/)(node_modules|\.git|\.agent-browser|dist|build|out|\.next|\.nuxt|\.svelte-kit|coverage|\.turbo|\.cache|\.vercel|vendor|__pycache__|\.venv|venv)(\/|$)/u;
const WATCHED_EXT = /\.(m?[jt]sx?|c[jt]s|vue|svelte|astro|html?|css|scss|sass|less|py|json|ya?ml|md|mdx|graphql|gql|env)$/iu;
const SHARED = /(^|\/)(_?app|layout|root|main|index|globals?|styles?|theme|tailwind\.config|vite\.config|next\.config|router|routes)\.[a-z]+$/iu;
const NOISE = new Set(["index", "page", "route", "routes", "component", "components", "src", "app", "lib", "api", "pages", "views", "view", "test", "spec", "ts", "tsx", "js", "jsx", "vue", "svelte", "css", "server", "client", "utils", "util"]);

/** Steps a background run may take on its own: reading and driving the page, never shell, HTTP, agent dispatch or writes. */
const SAFE_OPS = new Set([
  "browser.navigate", "browser.click", "browser.type", "browser.wait_settle", "browser.agent_view", "browser.assert_clean", "browser.visual_qa",
  "code.verify_edit", "graph.query",
]);

export const MAX_FLOWS_PER_SAVE = 5;

export function isWatchable(rel: string): boolean {
  const p = rel.replace(/\\/gu, "/");
  return !SKIP.test(p) && WATCHED_EXT.test(p) && !/(^|\/)\.env(\.|$)/u.test(p);
}

/** A flow is replayed in the background only if every step is in SAFE_OPS. */
export function isBackgroundSafe(wf: Workflow): { safe: boolean; reason?: string } {
  for (const n of wf.nodes) {
    const op = `${n.kind}.${n.op}`;
    if (!SAFE_OPS.has(op)) return { safe: false, reason: `step “${n.label || n.id}” (${op}) needs you present` };
  }
  return { safe: true };
}

/** Words in a path or URL that can name a feature: "src/pages/CheckoutForm.tsx" → checkout, form. */
export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  const spaced = text.replace(/\.[a-z0-9]+$/iu, "").replace(/([a-z0-9])([A-Z])/gu, "$1 $2");
  for (const t of spaced.toLowerCase().split(/[^a-z0-9]+/u)) {
    if (t.length < 3 || NOISE.has(t) || /^\d+$/u.test(t)) continue;
    out.add(t);
    if (t.endsWith("s") && t.length > 4) out.add(t.slice(0, -1));
  }
  return out;
}

export function flowPaths(wf: Workflow): string[] {
  const out: string[] = [];
  for (const n of wf.nodes) {
    const url = n.params.url;
    if (n.kind === "browser" && n.op === "navigate" && url) {
      try { out.push(new URL(url).pathname); } catch { /* interpolated or relative: no path */ }
    }
  }
  return out;
}

export interface RouteInfo { method: string; path: string; file: string }
export interface FlowRef { slug: string; workflow: Workflow }
export interface Pick { slug: string; reason: string }

/** Matches an Express/Next-style route pattern (":id", "[id]") against a concrete path. */
export function routeMatches(pattern: string, concrete: string): boolean {
  const esc = pattern.replace(/[.+?^${}()|\\]/gu, "\\$&").replace(/\\?\[\.\.\.[^\]]+\\?\]/gu, ".+").replace(/\\?\[[^\]]+\\?\]|:[A-Za-z_]\w*/gu, "[^/]+").replace(/\*/gu, ".*");
  try { return new RegExp(`^${esc}/?$`, "u").test(concrete); } catch { return false; }
}

/**
 * Picks flows a change can affect, most relevant first. Reasons, strongest first: a shared file (layout,
 * global styles, router, config) affects every flow; an API route file whose route a flow's page calls;
 * a file whose name shares a word with a URL path the flow visits.
 */
export function pickFlows(changed: string[], flows: FlowRef[], routes: RouteInfo[] = [], apiCalls: Map<string, string[]> = new Map()): Pick[] {
  const files = changed.filter(isWatchable);
  if (!files.length || !flows.length) return [];
  const scored = new Map<string, { score: number; reason: string }>();
  const bump = (slug: string, score: number, reason: string) => {
    const cur = scored.get(slug);
    if (!cur || score > cur.score) scored.set(slug, { score, reason });
  };
  for (const file of files) {
    const shared = SHARED.test(file) || /(^|\/)[^/]+\.(css|scss|sass|less)$/iu.test(file) && !file.includes("/components/");
    const fileTokens = tokens(file);
    const fileRoutes = routes.filter((r) => r.file === file);
    for (const f of flows) {
      if (shared) { bump(f.slug, 1, `${file} is shared by every page`); continue; }
      const paths = flowPaths(f.workflow);
      const calls = apiCalls.get(f.slug) ?? [];
      const route = fileRoutes.find((r) => [...paths, ...calls].some((p) => routeMatches(r.path, p)));
      if (route) { bump(f.slug, 3, `${file} serves ${route.method} ${route.path}, which this flow uses`); continue; }
      const pathTokens = new Set(paths.flatMap((p) => [...tokens(p)]));
      for (const n of f.workflow.nodes) for (const t of tokens(n.label)) pathTokens.add(t);
      const common = [...fileTokens].filter((t) => pathTokens.has(t));
      if (common.length) bump(f.slug, 2, `${file} and this flow both mention “${common[0]}”`);
    }
  }
  return [...scored.entries()]
    .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]))
    .slice(0, MAX_FLOWS_PER_SAVE)
    .map(([slug, v]) => ({ slug, reason: v.reason }));
}

export interface FailedRequest { method: string; url: string; status: number | null; failure: string | null; postData?: string }
export interface ComponentRef { name: string; file: string; line?: number }

export interface VerificationResult {
  flow: string;
  slug: string;
  status: "pass" | "fail" | "skipped";
  reason: string;
  changedFiles: string[];
  at: number;
  ms: number;
  mocked: boolean;
  failedStep?: { id: string; label: string; error: string; url?: string };
  routes: RouteInfo[];
  components: ComponentRef[];
  failingRequests: FailedRequest[];
  consoleErrors: string[];
  /** Visual QA errors on the page the flow ended on. */
  visual?: Array<{ kind: string; message: string; selector: string; source?: { path: string; line: number } | null }>;
}

/** The note the agent reads: what broke, where, and the exact payload, in a few lines. */
export function feedbackMarkdown(r: VerificationResult): string {
  if (r.status !== "fail") return `Flow “${r.flow}”: ${r.status.toUpperCase()} (${r.reason}).`;
  const lines = [`## Flow “${r.flow}” FAILED after you changed ${r.changedFiles.slice(0, 5).join(", ")}${r.mocked ? " (API mocked from its fixture)" : ""}`];
  if (r.failedStep) lines.push(`Step “${r.failedStep.label}” failed${r.failedStep.url ? ` on ${r.failedStep.url}` : ""}: ${r.failedStep.error}`);
  if (r.routes.length) lines.push(`Routes involved: ${r.routes.slice(0, 5).map((x) => `${x.method} ${x.path} (${x.file})`).join("; ")}`);
  if (r.components.length) lines.push(`Components in the changed files: ${r.components.slice(0, 8).map((c) => `${c.name} (${c.file}${c.line ? `:${c.line}` : ""})`).join(", ")}`);
  for (const q of r.failingRequests.slice(0, 5)) {
    lines.push(`- ${q.method} ${q.url} → ${q.status ?? q.failure ?? "failed"}${q.postData ? `\n  payload: ${q.postData}` : ""}`);
  }
  for (const c of r.consoleErrors.slice(0, 5)) lines.push(`- console: ${c}`);
  for (const v of (r.visual ?? []).slice(0, 5)) lines.push(`- visual ${v.kind}: ${v.message}${v.source ? ` (${v.source.path}:${v.source.line})` : ""}`);
  return lines.join("\n");
}
