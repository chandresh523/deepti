import { envNames, resolveEnv, scrub } from "../domain/workflow";
import { redactBody } from "../domain/redact";
import type { StepResult } from "./workflowEngine";

const MAX_BODY = 20_000;
const BLOCKED_HEADERS = /^(host|content-length|connection|transfer-encoding|upgrade)$/iu;

export interface HttpDeps { fetch: typeof fetch; env: Record<string, string | undefined>; timeoutMs?: number }

/** What an HTTP step will send, with ${ENV} names left unexpanded. This is what the person approves. */
export function describeHttp(params: Record<string, string>): { method: string; url: string; envNames: string[] } {
  const method = (params.method || "GET").toUpperCase();
  const all = [params.url ?? "", params.header ?? "", params.body ?? ""].join("\n");
  return { method, url: params.url ?? "", envNames: envNames(all) };
}

/**
 * An HTTP step. `${NAME}` placeholders are filled from the environment here, at run time, so credentials never
 * live in the workflow file; whatever is returned or thrown is scrubbed of the substituted values.
 */
export async function runHttp(params: Record<string, string>, deps: HttpDeps, signal?: AbortSignal): Promise<StepResult> {
  const method = (params.method || "GET").toUpperCase();
  if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/u.test(method)) return { ok: false, output: "", error: `Unsupported method ${method}` };
  const all = [params.url ?? "", params.header ?? "", params.body ?? ""].join("\n");
  const names = envNames(all);
  const url = resolveEnv(params.url ?? "", deps.env);
  const header = resolveEnv(params.header ?? "", deps.env);
  const body = resolveEnv(params.body ?? "", deps.env);
  const missing = [...new Set([...url.missing, ...header.missing, ...body.missing])];
  if (missing.length) return { ok: false, output: "", error: `Environment variable${missing.length > 1 ? "s" : ""} not set: ${missing.join(", ")}` };
  const safe = (s: string): string => scrub(s, deps.env, names);
  let target: URL;
  try { target = new URL(url.text); } catch { return { ok: false, output: "", error: "That is not a valid URL" }; }
  if (target.protocol !== "https:" && target.protocol !== "http:") return { ok: false, output: "", error: "Only http and https URLs are allowed" };
  const headers: Record<string, string> = {};
  const sep = header.text.indexOf(":");
  if (header.text.trim() && sep > 0) {
    const name = header.text.slice(0, sep).trim();
    if (/^[\w-]+$/u.test(name) && !BLOCKED_HEADERS.test(name)) headers[name] = header.text.slice(sep + 1).trim();
  }
  const timeout = AbortSignal.timeout(deps.timeoutMs ?? 20_000);
  try {
    const res = await deps.fetch(target, {
      method, headers, redirect: "manual", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(body.text && method !== "GET" && method !== "HEAD" ? { body: body.text } : {}),
    });
    const text = (await res.text()).slice(0, MAX_BODY);
    const shown = safe(redactBody(text, MAX_BODY) ?? "");
    return res.status >= 400
      ? { ok: false, output: shown, error: `HTTP ${res.status}` }
      : { ok: true, output: shown };
  } catch (error) {
    return { ok: false, output: "", error: safe(error instanceof Error ? error.message : String(error)) };
  }
}

// ---- finding the element a recorded step meant ---------------------------------------------------------

export interface TargetNode { ref: string; role: string; name: string; backendNodeId: number | null }

const INTERACTIVE = /^(button|link|textbox|searchbox|combobox|checkbox|radio|menuitem|tab|switch|option|spinbutton)$/u;
const norm = (s: string): string => s.toLowerCase().replace(/\s+/gu, " ").trim();

/**
 * Picks the node a step refers to from the current agent view. Order: the recorded @ref if it still carries the
 * same text; then the visible text; then the CSS selector's element. Returns null when nothing matches, and
 * never guesses between several equally good text matches.
 */
export function chooseTarget(
  nodes: readonly TargetNode[],
  want: { ref?: string; text?: string; selectorBackendId?: number | null },
): TargetNode | null {
  const live = nodes.filter((n) => n.ref.startsWith("@") && INTERACTIVE.test(n.role));
  const text = norm(want.text ?? "");
  if (want.ref) {
    const byRef = live.find((n) => n.ref === want.ref);
    if (byRef && (!text || norm(byRef.name).includes(text) || text.includes(norm(byRef.name)))) return byRef;
  }
  if (want.selectorBackendId) {
    const bySelector = live.find((n) => n.backendNodeId === want.selectorBackendId);
    if (bySelector) return bySelector;
  }
  if (text) {
    const exact = live.filter((n) => norm(n.name) === text);
    if (exact.length === 1) return exact[0]!;
    if (exact.length > 1) return null;
    const partial = live.filter((n) => norm(n.name).includes(text) && text.length >= 3);
    if (partial.length === 1) return partial[0]!;
  }
  return null;
}
