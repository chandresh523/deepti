/** The step catalog for the Flows editor. Mirrors OPS in src/domain/workflow.ts, which is what actually validates. */
export const KINDS = { browser: "Browser", agent: "Agent", code: "Code", shell: "Shell", http: "HTTP", graph: "Graph" };

const F = (key, label, opts = {}) => ({ key, label, ...opts });

export const OPS = {
  "browser.navigate": { label: "Go to URL", fields: [F("url", "URL", { ph: "http://localhost:3000" })] },
  "browser.click": { label: "Click", fields: [F("text", "Visible text", { ph: "Sign in" }), F("selector", "CSS selector", { ph: "button.submit" }), F("ref", "@ref (optional)", { ph: "@button-3" }), F("heal", "If not found", { choices: [["", "Fail"], ["agent", "Ask the agent to find it"]] })] },
  "browser.type": { label: "Type", fields: [F("text", "Field label", { ph: "Email" }), F("selector", "CSS selector", { ph: "#email" }), F("value", "Text to type", { area: true }), F("submit", "Press Enter after", { choices: [["", "No"], ["true", "Yes"]] }), F("ref", "@ref (optional)"), F("heal", "If not found", { choices: [["", "Fail"], ["agent", "Ask the agent to find it"]] })] },
  "browser.wait_settle": { label: "Wait for page", fields: [] },
  "browser.assert_clean": { label: "Assert clean", fields: [], hint: "Fails on new console errors, failed requests or layout shift since the run began." },
  "browser.visual_qa": { label: "Visual QA", fields: [F("maxErrors", "Errors allowed", { ph: "0" })], hint: "Fails on overlapping elements, unreadable contrast, sideways scroll, broken images or blocked clicks, each mapped to its source file." },
  "browser.agent_view": { label: "Read page (Agent View)", fields: [] },
  "agent.dispatch": { label: "Send to agent", fields: [F("agent", "Agent id (optional)", { ph: "claude" }), F("prompt", "Prompt", { area: true, ph: "Fix this: {{prev.output}}" })], hint: "Use {{prev.output}}, {{nodes.<id>.output}} or @bugpack." },
  "agent.self_heal": { label: "Self-heal with agent", fields: [F("target", "What to find", { ph: "the Buy button" })] },
  "code.create_checkpoint": { label: "Save checkpoint", fields: [F("label", "Name", { ph: "Before the flow" })] },
  "code.verify_edit": { label: "Verify edit", fields: [] },
  "shell.run": { label: "Run command", fields: [F("command", "Command", { area: true, ph: "npm test" })], hint: "Runs in the project folder. You approve it each time." },
  "http.request": { label: "HTTP request", fields: [F("method", "Method", { choices: ["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => [m, m]) }), F("url", "URL", { ph: "https://hooks.example.com/${WEBHOOK_PATH}" }), F("header", "Header", { ph: "Authorization: Bearer ${API_TOKEN}" }), F("body", "Body", { area: true })], hint: "Put secrets in ${ENV_VAR}. They are read when the step runs and never saved. You approve each request." },
  "graph.query": { label: "Query graph", fields: [F("q", "Search", { ph: "login" }), F("nodeId", "Or node (file, route, symbol)"), F("hops", "Hops", { choices: [["1", "1"], ["2", "2"]] })] },
};

export const opKey = (n) => `${n.kind}.${n.op}`;
export const opLabel = (n) => OPS[opKey(n)]?.label ?? opKey(n);

/** One-line summary of a step's parameters for cards and the list view. */
export function summary(n) {
  const p = n.params ?? {};
  return (p.url || p.text || p.selector || p.command || p.prompt || p.label || p.q || p.nodeId || p.target || p.value || "").toString().replace(/\s+/gu, " ").slice(0, 70);
}

let counter = 0;
export function newId(nodes) {
  const ids = new Set(nodes.map((n) => n.id));
  do { counter += 1; } while (ids.has(`s${counter}`));
  return `s${counter}`;
}

export function resetIds() { counter = 0; }

/** Steps in run order, or null when the flow has a loop. Mirrors topoOrder in the main process. */
export function order(wf) {
  const indeg = new Map(wf.nodes.map((n) => [n.id, 0]));
  for (const e of wf.edges) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  const out = [];
  const ready = wf.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  while (ready.length) {
    const id = ready.shift();
    out.push(id);
    for (const e of wf.edges) if (e.from === id) {
      indeg.set(e.to, indeg.get(e.to) - 1);
      if (indeg.get(e.to) === 0) { ready.push(e.to); ready.sort((a, b) => wf.nodes.findIndex((n) => n.id === a) - wf.nodes.findIndex((n) => n.id === b)); }
    }
  }
  return out.length === wf.nodes.length ? out : null;
}
