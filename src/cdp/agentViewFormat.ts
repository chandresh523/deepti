import type { AgentNode, AgentView, ChromeRegion } from "../domain/types";

export const INTERACTIVE_ROLES = new Set([
  "button", "checkbox", "combobox", "link", "menuitem", "radio", "slider",
  "switch", "tab", "textbox", "searchbox", "spinbutton", "dialog",
]);
export const isInteractiveRole = (role: string): boolean => INTERACTIVE_ROLES.has(role);

const SHOWN_ACTIONS = 150;
const SHOWN_DIFF = 60;

export function renderMarkdown(
  nodes: AgentNode[],
  url: string,
  title: string,
  chrome: ChromeRegion[] = [],
): string {
  const hidden = new Set(chrome.flatMap((r) => r.backendNodeIds));
  const visible = nodes.filter((n) => !(n.backendNodeId && hidden.has(n.backendNodeId)));
  const interactive = visible.filter((n) => isInteractiveRole(n.role));
  const lines = [
    `# ${title || "Untitled"}`,
    `URL: ${url}`,
    `Viewport: ${nodes.length} accessible nodes`,
    "",
    "## Actions",
  ];
  for (const [index, node] of interactive.slice(0, SHOWN_ACTIONS).entries()) {
    const name = node.name.replace(/\n/g, " ").trim() || "(unnamed)";
    const ref = node.ref.startsWith("@") ? node.ref : `@${node.role}-${index + 1}`;
    const box = node.bbox
      ? ` @ [${Math.round(node.bbox.x)},${Math.round(node.bbox.y)},${Math.round(node.bbox.width)},${Math.round(node.bbox.height)}]`
      : "";
    lines.push(`- ${ref} ${node.role}: "${name}"${box}`);
  }
  if (interactive.length > SHOWN_ACTIONS) {
    lines.push(`- … ${interactive.length - SHOWN_ACTIONS} more actions. Use browser_find_elements to search by text.`);
  }
  const structural = visible.filter((n) => !isInteractiveRole(n.role)).slice(0, 30);
  if (structural.length > 0) {
    lines.push("", "## Content");
    for (const node of structural) {
      const name = node.name.replace(/\n/g, " ").trim();
      if (name) lines.push(`- ${node.role}: ${name}`);
    }
  }
  if (chrome.length > 0) {
    lines.push("", "## Page chrome (collapsed; pass compactChrome:false or use browser_find_elements for items)");
    for (const r of chrome) {
      const label = r.name ? ` "${r.name}"` : "";
      lines.push(`- ${r.role}${label}: ${r.interactiveCount} controls, e.g. ${r.samples.join(", ") || "none"}`);
    }
  }
  return lines.join("\n");
}

const identity = (n: AgentNode): string => (n.backendNodeId ? `b${n.backendNodeId}` : `${n.role}|${n.name}`);
const fingerprint = (n: AgentNode): string => JSON.stringify([n.role, n.name, n.properties]);
const brief = (n: AgentNode) => ({ ref: n.ref, role: n.role, name: n.name.slice(0, 80) });

export interface ViewDiff {
  added: ReturnType<typeof brief>[];
  removed: ReturnType<typeof brief>[];
  changed: Array<{ ref: string; role: string; from: string; to: string }>;
  unchanged: number;
  refsRenumbered: number;
}

export function diffViews(prev: AgentView, next: AgentView): ViewDiff {
  const before = new Map(prev.nodes.map((n) => [identity(n), n]));
  const after = new Map(next.nodes.map((n) => [identity(n), n]));
  const diff: ViewDiff = { added: [], removed: [], changed: [], unchanged: 0, refsRenumbered: 0 };
  for (const [key, node] of after) {
    const old = before.get(key);
    if (!old) diff.added.push(brief(node));
    else if (fingerprint(old) !== fingerprint(node)) {
      diff.changed.push({ ref: node.ref, role: node.role, from: old.name.slice(0, 60), to: node.name.slice(0, 60) });
    } else {
      diff.unchanged++;
      if (old.ref !== node.ref && node.ref.startsWith("@")) diff.refsRenumbered++;
    }
  }
  for (const [key, node] of before) if (!after.has(key)) diff.removed.push(brief(node));
  return diff;
}

function renderDiff(diff: ViewDiff, next: AgentView, ageMs: number): string {
  const lines = [
    `# ${next.title || "Untitled"} — changes`,
    `URL: ${next.url}`,
    `Diff vs your previous view (${Math.round(ageMs / 1000)}s ago): +${diff.added.length} added, -${diff.removed.length} removed, ~${diff.changed.length} changed, ${diff.unchanged} unchanged.`,
  ];
  if (diff.refsRenumbered > 0) {
    lines.push(`Note: ${diff.refsRenumbered} refs were renumbered. Always use the refs shown below / in the latest view.`);
  }
  const section = (title: string, items: string[]) => {
    if (!items.length) return;
    lines.push("", `## ${title}`, ...items.slice(0, SHOWN_DIFF));
    if (items.length > SHOWN_DIFF) lines.push(`- … ${items.length - SHOWN_DIFF} more`);
  };
  section("Added", diff.added.map((n) => `- ${n.ref} ${n.role}: "${n.name}"`));
  section("Changed", diff.changed.map((c) => `- ${c.ref} ${c.role}: "${c.from}" → "${c.to}"`));
  section("Removed", diff.removed.map((n) => `- ${n.ref} ${n.role}: "${n.name}"`));
  return lines.join("\n");
}

export interface AgentViewOptions { diff?: boolean; compactChrome?: boolean; track?: boolean }

export interface AgentViewResponse extends Omit<AgentView, "nodes" | "chrome"> {
  nodes?: AgentNode[];
  diff?: ViewDiff;
  diffBaseline?: { capturedAt: string } | { reason: string };
}

/** Shapes the response for the caller and returns the baseline to remember (null = leave unchanged). */
export function shapeAgentView(
  snapshot: AgentView,
  previous: AgentView | null,
  opts: AgentViewOptions,
): { response: AgentViewResponse; baseline: AgentView | null } {
  const { chrome, ...rest } = snapshot;
  const markdown = opts.compactChrome ? renderMarkdown(snapshot.nodes, snapshot.url, snapshot.title, chrome ?? []) : snapshot.markdown;
  const withMarkdown = { ...rest, markdown, estimatedTokens: Math.ceil(markdown.length / 4) };
  const baseline = opts.track === false ? null : snapshot;
  if (!opts.diff) return { response: withMarkdown, baseline };
  if (!previous || previous.url !== snapshot.url) {
    return {
      response: { ...withMarkdown, diffBaseline: { reason: previous ? "navigated; full view returned" : "no previous view; full view returned" } },
      baseline,
    };
  }
  const diff = diffViews(previous, snapshot);
  const text = renderDiff(diff, snapshot, Date.parse(snapshot.capturedAt) - Date.parse(previous.capturedAt));
  const { nodes: _nodes, ...slim } = withMarkdown;
  return {
    response: { ...slim, markdown: text, estimatedTokens: Math.ceil(text.length / 4), diff, diffBaseline: { capturedAt: previous.capturedAt } },
    baseline,
  };
}
