import type { ConsoleRecord, NetworkErrorRecord } from "./types";
import { truncate } from "./redact";

export interface BugpackInput {
  generatedAt: string;
  tab: { id: string; url: string; title: string };
  network: NetworkErrorRecord[];
  console: ConsoleRecord[];
  warnings: string[];
  agentView: { url: string; title: string; estimatedTokens: number; markdown: string } | null;
  memory: { jsHeapUsedBytes: number | null; rssBytes: number | null; memoryLimitBytes: number | null; note: string | null };
}

const MAX_NETWORK = 15;
const MAX_CONSOLE = 20;
const MB = (n: number | null) => (n ? `${Math.round(n / 1048576)} MB` : "—");

interface Grouped { level: string; text: string; where: string; count: number }

/** Errors/warnings/exceptions only, repeated messages collapsed to one line with a count. */
export function groupConsole(records: ConsoleRecord[]): Grouped[] {
  const map = new Map<string, Grouped>();
  for (const r of records) {
    if (r.level !== "error" && r.level !== "exception" && r.level !== "warning") continue;
    const text = truncate(r.text.replace(/\s+/gu, " ").trim(), 240);
    const key = `${r.level}|${text}`;
    const hit = map.get(key);
    if (hit) hit.count++;
    else map.set(key, { level: r.level, text, where: r.stackTrace[0] ?? "", count: 1 });
  }
  return [...map.values()].slice(-MAX_CONSOLE);
}

function networkLine(n: NetworkErrorRecord): string[] {
  const kind = n.status !== null ? String(n.status) : "FAILED";
  const why = [n.failure, n.blockedReason ? `blocked: ${n.blockedReason}` : "", n.corsError ? `CORS: ${n.corsError}` : ""].filter(Boolean).join(" · ");
  const lines = [`- ${kind} ${n.method} ${n.url}${n.resourceType ? ` (${n.resourceType})` : ""}${why ? ` — ${why}` : ""}`];
  const fmt = (h?: Record<string, string>) => Object.entries(h ?? {}).map(([k, v]) => `${k}=${v}`).join(", ");
  if (n.requestHeaders && Object.keys(n.requestHeaders).length) lines.push(`  - request headers: ${truncate(fmt(n.requestHeaders), 400)}`);
  if (n.responseHeaders && Object.keys(n.responseHeaders).length) lines.push(`  - response headers: ${truncate(fmt(n.responseHeaders), 400)}`);
  if (n.postData) lines.push(`  - request body: ${n.postData}`);
  return lines;
}

export function buildBugpackReport(input: BugpackInput) {
  const network = input.network.slice(-MAX_NETWORK);
  const consoleGroups = groupConsole(input.console);
  return {
    schema: "agent-browser.bugpack.report",
    schemaVersion: 2,
    generatedAt: input.generatedAt,
    tab: input.tab,
    summary: {
      failedRequests: input.network.length,
      consoleProblems: consoleGroups.length,
      warnings: input.warnings.length,
    },
    network,
    console: consoleGroups,
    warnings: input.warnings,
    agentView: input.agentView,
    memory: input.memory,
  };
}

/** One clean, paste-ready markdown report (secrets already redacted at capture time). */
export function formatBugpackMarkdown(input: BugpackInput): string {
  const r = buildBugpackReport(input);
  const lines = [
    `# Bugpack — ${input.tab.title || "Untitled"}`,
    `${input.tab.url} · ${input.tab.id} · ${input.generatedAt}`,
    "",
    `**${r.summary.failedRequests}** failed requests · **${r.summary.consoleProblems}** distinct console problems · **${r.summary.warnings}** DOM/layout warnings`,
    "",
    `## Failed network requests (${r.network.length} of ${r.summary.failedRequests}, newest last)`,
  ];
  if (r.network.length === 0) lines.push("None.");
  for (const n of r.network) lines.push(...networkLine(n));
  lines.push("", `## Console errors & warnings (${r.console.length})`);
  if (r.console.length === 0) lines.push("None.");
  for (const c of r.console) lines.push(`- [${c.level}]${c.count > 1 ? ` ×${c.count}` : ""} ${c.text}${c.where ? ` (${c.where})` : ""}`);
  lines.push("", "## DOM / layout warnings");
  if (r.warnings.length === 0) lines.push("None.");
  for (const w of r.warnings) lines.push(`- ${w}`);
  lines.push("", "## Memory", `- JS heap ${MB(input.memory.jsHeapUsedBytes)} of ${MB(input.memory.memoryLimitBytes)} budget · OS process ${MB(input.memory.rssBytes)}${input.memory.note ? ` · ⚠ ${input.memory.note}` : ""}`);
  if (input.agentView) {
    lines.push("", "## Page state (compact agent view)", `~${input.agentView.estimatedTokens} tokens · ${input.agentView.url}`, "", truncate(input.agentView.markdown, 1800));
  }
  return lines.join("\n");
}
