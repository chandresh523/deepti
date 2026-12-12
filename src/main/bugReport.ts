import { BugpackInput, buildBugpackReport, formatBugpackMarkdown } from "../domain/bugpack";
import { redactUrl } from "../domain/redact";
import type { TabManager } from "./tabManager";

/** Gathers everything an agent needs to fix a bug into one report (markdown or JSON). */
export async function collectBugReport(tabs: TabManager, id: string, opts: { profile?: boolean } = {}) {
  const descriptor = tabs.snapshot().tabs.find((t) => t.id === id);
  if (!descriptor) throw new Error("Unknown tab");
  const warnings: string[] = [];
  const dom = await tabs.actions.analyzeDomComplexity(id).catch(() => null);
  if (dom) warnings.push(...dom.advice);
  if (opts.profile !== false) {
    const profile = await tabs.actions.profileRendering(id, 600).catch(() => null);
    if (profile) warnings.push(...profile.advice.filter((a) => !a.startsWith("No repaints")));
  }
  const view = await tabs.agentView(id, { compactChrome: true, track: false }).catch(() => null);
  const input: BugpackInput = {
    generatedAt: new Date().toISOString(),
    tab: { id, url: redactUrl(descriptor.url), title: descriptor.title },
    network: tabs.getNetworkErrors(id),
    console: tabs.getConsole(id),
    warnings,
    agentView: view
      ? { url: redactUrl(view.url), title: view.title, estimatedTokens: view.estimatedTokens, markdown: view.markdown }
      : null,
    memory: {
      jsHeapUsedBytes: descriptor.jsHeapUsedBytes, rssBytes: descriptor.rssBytes,
      memoryLimitBytes: descriptor.memoryLimitBytes, note: descriptor.memoryNote,
    },
  };
  return { markdown: formatBugpackMarkdown(input), report: buildBugpackReport(input) };
}
