import { api, el, guarded, say } from "./state.js";
import { confirmDialog } from "./confirm.js";
import { KINDS, OPS, newId, opKey, opLabel, order, summary } from "./flowOps.js";
import { renderCanvas, renderList } from "./flowsCanvas.js";
import { recState, startRecording, stopRecording, takeRecorded } from "./recorder.js";

/**
 * The Flows workspace: build a workflow as a graph of steps, run it against the side browser, or record one by
 * using the page. Anything that leaves the browser (shell, HTTP) asks you here first.
 */
const blank = () => ({ version: 1, name: "New flow", nodes: [], edges: [] });
const S = { wf: blank(), slug: null, dirty: false, view: "canvas", selected: null, linkFrom: null, status: new Map(), logs: [], running: false, saved: [], scope: "user", banner: "" };
let root = null; let ui = null; let pollTimer = 0; let wired = false;

const mark = () => { S.dirty = true; paintTop(); };
const node = (id) => S.wf.nodes.find((n) => n.id === id);
const button = (text, cls, fn, title) => { const b = el("button", cls, text); b.type = "button"; if (title) b.title = title; b.addEventListener("click", fn); return b; };

function paintTop() {
  ui.name.value = S.wf.name;
  ui.save.disabled = S.running || !S.wf.nodes.length; ui.run.hidden = S.running; ui.stop.hidden = !S.running; ui.run.disabled = !S.wf.nodes.length || recState().recording;
  ui.rec.textContent = recState().recording ? `■ Stop recording (${recState().count})` : "● Record"; ui.rec.classList.toggle("on", recState().recording);
  ui.rec.disabled = S.running;
  ui.dirty.textContent = S.dirty ? "unsaved" : S.slug ? "saved" : "";
  ui.banner.textContent = S.banner; ui.banner.hidden = !S.banner;
  for (const [v, b] of ui.views) b.setAttribute("aria-pressed", String(S.view === v));
  const cycle = S.wf.nodes.length && !order(S.wf);
  ui.warn.textContent = cycle ? "These steps loop back on themselves. Remove a connection before running." : "";
  ui.warn.hidden = !cycle;
  if (cycle) ui.run.disabled = true;
}

function paint() {
  paintTop();
  const ctx = {
    wf: S.wf, status: S.status, selected: S.selected, linkFrom: S.linkFrom, locked: S.running, reveal: S.reveal,
    onSelect: (id) => { S.selected = id; paint(); },
    onMoved: () => mark(),
    onDelete: (id) => removeNode(id),
    onConnect: (from, to) => { if (S.running || from === to) return; if (!S.wf.edges.some((e) => e.from === from && e.to === to)) toggleEdge(from, to); paint(); },
    onEdgeDelete: (from, to) => { if (S.running) return; toggleEdge(from, to); paint(); },
    onLink: (id) => {
      if (S.running) return;
      if (!S.linkFrom) { S.linkFrom = id; S.selected = id; say("Now click the step that should run next"); paint(); return; }
      const from = S.linkFrom; S.linkFrom = null;
      if (from !== id) toggleEdge(from, id);
      paint();
    },
  };
  S.reveal = false;
  ui.empty.hidden = S.wf.nodes.length > 0;
  if (S.view === "canvas") renderCanvas(ui.body, ctx); else renderList(ui.body, ctx, S.view === "timeline");
  paintInspector();
  paintLogs();
}

/** Refresh card text in place. Rebuilding the cards on blur would swallow the click that caused the blur. */
function patchCards() {
  for (const card of ui.body.querySelectorAll(".fl-node")) {
    const n = node(card.dataset.id);
    if (!n) continue;
    card.querySelector(".fl-n-title").textContent = n.label || opLabel(n);
    card.querySelector(".fl-n-sum").textContent = summary(n) || opLabel(n);
  }
}

function toggleEdge(from, to) {
  const i = S.wf.edges.findIndex((e) => e.from === from && e.to === to);
  if (i >= 0) S.wf.edges.splice(i, 1);
  else {
    S.wf.edges.push({ from, to });
    if (!order(S.wf)) { S.wf.edges.pop(); say("That would make the steps loop, so it was not connected"); return; }
  }
  mark();
}

function removeNode(id) {
  if (S.running) return;
  S.wf.nodes = S.wf.nodes.filter((n) => n.id !== id);
  S.wf.edges = S.wf.edges.filter((e) => e.from !== id && e.to !== id);
  if (S.selected === id) S.selected = null;
  mark(); paint();
}

function addStep(key) {
  const [kind, op] = key.split(".");
  const last = S.wf.nodes[S.wf.nodes.length - 1];
  const n = { id: newId(S.wf.nodes), kind, op, label: OPS[key].label, params: {}, x: last ? Math.min(last.x + 220, 760) : 40, y: last ? (last.x + 220 > 760 ? last.y + 100 : last.y) : 40 };
  if (S.wf.nodes.length >= 60) { say("A flow can have up to 60 steps"); return; }
  S.wf.nodes.push(n);
  if (last) S.wf.edges.push({ from: last.id, to: n.id });
  S.selected = n.id; S.reveal = true; mark(); paint();
}

function paintInspector() {
  const n = S.selected ? node(S.selected) : null;
  ui.inspector.replaceChildren();
  if (!n) { ui.inspector.append(el("p", "ed-fine", "Select a step to edit it. Drag cards to arrange them, drag the dot on a card's right edge onto another card to connect them, hover a connection and press ✕ to remove it. Drag the board to pan, pinch or ⌘-scroll to zoom.")); return; }
  const def = OPS[opKey(n)];
  const lock = S.running;
  const head = el("div", "fl-i-head"); head.append(el("b", "", opLabel(n)), el("em", "", n.kind), el("i", "", n.id));
  ui.inspector.append(head);
  const field = (label, control) => { const w = el("label", "fl-field"); w.append(el("span", "", label), control); ui.inspector.append(w); };
  const title = el("input", "ed-input"); title.value = n.label; title.maxLength = 80; title.disabled = lock;
  title.addEventListener("input", () => { n.label = title.value; mark(); });
  title.addEventListener("change", patchCards);
  field("Name", title);
  for (const f of def?.fields ?? []) {
    let c;
    if (f.choices) {
      c = el("select", "ed-input");
      for (const [v, l] of f.choices) { const o = el("option", "", l); o.value = v; c.append(o); }
      c.value = n.params[f.key] ?? f.choices[0][0];
      c.addEventListener("change", () => { if (c.value) n.params[f.key] = c.value; else delete n.params[f.key]; mark(); paint(); });
    } else {
      c = el(f.area ? "textarea" : "input", "ed-input"); c.value = n.params[f.key] ?? ""; c.maxLength = 4000; if (f.ph) c.placeholder = f.ph; if (f.area) c.rows = 3;
      c.addEventListener("input", () => { if (c.value) n.params[f.key] = c.value; else delete n.params[f.key]; mark(); });
      c.addEventListener("change", patchCards);
    }
    c.disabled = lock; c.spellcheck = false;
    field(f.label, c);
  }
  if (def?.hint) ui.inspector.append(el("p", "ed-fine", def.hint));
  const st = S.status.get(n.id);
  if (st?.error) ui.inspector.append(el("p", "fl-err", st.error));
  if (st?.output) { const pre = el("pre", "fl-out", st.output.slice(0, 2000)); ui.inspector.append(pre); }
  const before = S.wf.edges.filter((e) => e.to === n.id); const after = S.wf.edges.filter((e) => e.from === n.id);
  if (before.length || after.length) {
    const conn = el("div", "fl-conn");
    for (const e of [...before, ...after]) {
      const other = node(e.from === n.id ? e.to : e.from);
      const row = el("div", "fl-conn-row");
      row.append(el("span", "", `${e.to === n.id ? "after" : "then"} ${other?.label ?? "?"}`), button("✕", "fl-x", () => { toggleEdge(e.from, e.to); paint(); }, "Remove this connection"));
      row.lastChild.disabled = lock; row.lastChild.setAttribute("aria-label", "Remove this connection");
      conn.append(row);
    }
    ui.inspector.append(conn);
  }
  const del = button("Delete step", "ed-btn fl-del", () => removeNode(n.id)); del.disabled = lock;
  ui.inspector.append(del);
}

function paintLogs() {
  ui.logs.replaceChildren(...S.logs.slice(-60).map((l) => el("div", "fl-log", l)));
  ui.logs.hidden = !S.logs.length;
  ui.logs.scrollTop = ui.logs.scrollHeight;
}

// ---- running ---------------------------------------------------------------------------------------------
let runId = null;
async function run() {
  S.status = new Map(S.wf.nodes.map((n) => [n.id, { status: "idle" }])); S.logs = []; S.running = true; S.banner = ""; runId = null;
  const r = await guarded(() => api.flowRun(S.wf));
  if (!r) { S.running = false; paint(); return; }
  runId ??= r.runId; paint();
}

/** Events can arrive before the run call has answered, so the first one claims the run. */
function mine(id) { if (!S.running) return false; if (runId === null) runId = id; return id === runId; }

function onFlowEvent(e) {
  if (!mine(e.runId)) return;
  if (e.type === "node") {
    S.status.set(e.nodeId, { status: e.status, output: e.output, error: e.error, ms: e.ms });
    if (e.status === "fail") S.logs.push(`✕ ${node(e.nodeId)?.label ?? e.nodeId}: ${e.error ?? "failed"}`);
    else if (e.status === "pass") S.logs.push(`✓ ${node(e.nodeId)?.label ?? e.nodeId}${e.ms != null ? ` (${e.ms} ms)` : ""}`);
  } else if (e.type === "log") S.logs.push(e.text);
  else if (e.type === "done") {
    S.running = false; runId = null;
    S.banner = e.status === "pass" ? "Flow passed" : e.status === "cancelled" ? "Flow stopped" : `Flow failed${e.error ? `: ${e.error}` : ""}`;
    S.logs.push(S.banner);
  }
  paint();
}

async function onApproval(a) {
  if (!mine(a.runId)) return;
  const yes = await confirmDialog({
    tag: a.kind === "shell" ? "SHELL" : "NETWORK", title: a.title,
    body: a.kind === "shell" ? `This flow wants to run, in your project folder:\n\n${a.detail}` : `This flow wants to send:\n\n${a.detail}\n\nSecrets are read from your environment when it runs and are never saved in the flow.`,
    confirm: a.kind === "shell" ? "Run command" : "Send request", cancel: "Don't",
  });
  await api.flowApprove(a.runId, a.approvalId, yes);
}

// ---- recording ---------------------------------------------------------------------------------------------
function adoptRecorded() {
  const r = takeRecorded();
  if (!r) return;
  S.wf = r.workflow; S.slug = null; S.dirty = true; S.selected = null; S.status = new Map();
  S.banner = `Recorded ${r.steps} steps${r.skippedSensitive ? `. Left out ${r.skippedSensitive} sensitive field${r.skippedSensitive > 1 ? "s" : ""}, so type those yourself or add them as steps` : ""}. Edit it, then save.`;
}

export async function toggleRecord() {
  if (!recState().recording) {
    if (await startRecording(ui?.heal.checked === true)) { S.banner = "Recording the active tab. Use the page, then press Stop. Passwords and codes are never recorded."; if (root?.isConnected) paint(); }
    return;
  }
  const name = S.wf.nodes.length ? "Recorded flow" : S.wf.name === "New flow" ? "Recorded flow" : S.wf.name;
  await stopRecording(name);
  window.dispatchEvent(new CustomEvent("ab:set-workspace", { detail: "flows" }));
  if (root?.isConnected) { adoptRecorded(); paint(); }
}

// ---- files ------------------------------------------------------------------------------------------------
async function refreshList() {
  const r = await guarded(() => api.flowList());
  if (!r) return;
  S.saved = r.flows; S.scope = r.scope;
  ui.open.replaceChildren(new Option(`Open a flow (${r.flows.length}, ${r.scope === "project" ? "in this project" : "private"})`, ""), ...r.flows.map((f) => new Option(`${f.name} · ${f.steps} steps`, f.slug)));
  ui.open.value = S.slug && r.flows.some((f) => f.slug === S.slug) ? S.slug : "";
}

async function save() {
  S.wf.name = ui.name.value.trim() || "New flow";
  const r = await guarded(() => api.flowSave(S.wf, S.slug ?? undefined));
  if (!r) return;
  S.slug = r.slug; S.dirty = false; S.banner = `Saved ${S.scope === "project" ? "in .agent-browser/workflows/" : "to your private flows folder"}`;
  await refreshList(); paint();
}

async function openFlow(slug) {
  if (!slug) return;
  if (S.dirty && !(await confirmDialog({ tag: "UNSAVED", title: "Leave this flow?", body: "It has changes that are not saved.", confirm: "Discard changes" }))) { ui.open.value = S.slug ?? ""; return; }
  const wf = await guarded(() => api.flowLoad(slug));
  if (!wf) return;
  S.wf = wf; S.slug = slug; S.dirty = false; S.selected = null; S.status = new Map(); S.logs = []; S.banner = "";
  paint();
}

async function newFlow() {
  if (S.dirty && !(await confirmDialog({ tag: "UNSAVED", title: "Start a new flow?", body: "The current one has changes that are not saved.", confirm: "Discard changes" }))) return;
  S.wf = blank(); S.slug = null; S.dirty = false; S.selected = null; S.status = new Map(); S.logs = []; S.banner = "";
  await refreshList(); paint();
}

async function remove() {
  if (!S.slug) return;
  if (!(await confirmDialog({ tag: "DELETE", title: `Delete “${S.wf.name}”?`, body: "The saved file is removed. This cannot be undone.", confirm: "Delete flow" }))) return;
  if (await guarded(() => api.flowRemove(S.slug))) { S.slug = null; S.dirty = true; await refreshList(); paint(); }
}

function build() {
  root = el("div", "fl");
  const top = el("div", "fl-top");
  const name = el("input", "ed-input fl-name"); name.maxLength = 80; name.setAttribute("aria-label", "Flow name");
  name.addEventListener("input", () => { S.wf.name = name.value; S.dirty = true; ui.dirty.textContent = "unsaved"; });
  const open = el("select", "ed-input fl-open"); open.setAttribute("aria-label", "Open a saved flow"); open.addEventListener("change", () => void openFlow(open.value));
  const runB = button("▶ Run flow", "ed-btn fl-run", () => void run());
  const stopB = button("■ Stop", "ed-btn fl-stop", () => void api.flowStop());
  const saveB = button("Save", "ed-btn", () => void save());
  const recB = button("● Record", "ed-btn fl-rec", () => void toggleRecord(), "Watch what you do in the active tab and turn it into a flow");
  const heal = el("input"); heal.type = "checkbox"; const healL = el("label", "fl-heal"); healL.title = "If a recorded click or field can't be found when replaying, ask your agent to find it"; healL.append(heal, el("span", "", "Self-heal with agent"));
  const views = new Map();
  const seg = el("div", "fl-seg");
  for (const [v, l] of [["canvas", "Canvas"], ["list", "List"], ["timeline", "Timeline"]]) { const b = button(l, "", () => { S.view = v; paint(); }); b.setAttribute("aria-pressed", "false"); views.set(v, b); seg.append(b); }
  const dirty = el("span", "fl-dirty");
  top.append(name, open, button("New", "ed-btn", () => void newFlow()), saveB, button("Delete", "ed-btn", () => void remove()), dirty, el("span", "fl-spacer"), healL, recB, seg, runB, stopB);
  const banner = el("div", "fl-banner"); banner.setAttribute("role", "status");
  const warn = el("div", "fl-banner fl-warn");
  const palette = el("div", "fl-palette");
  for (const [kind, label] of Object.entries(KINDS)) {
    const grp = el("div", "fl-grp"); grp.append(el("span", "fl-grp-t", label));
    for (const key of Object.keys(OPS).filter((k) => k.startsWith(`${kind}.`))) grp.append(button(`+ ${OPS[key].label}`, "fl-add", () => addStep(key)));
    palette.append(grp);
  }
  const body = el("div", "fl-body"); const empty = el("div", "fl-empty");
  empty.append(el("h3", "", "No steps yet"), el("p", "", "Add steps from the palette, or press Record and use the page. Each step runs after the one it's connected to."));
  const canvas = el("div", "fl-canvas"); canvas.append(body, empty);
  const inspector = el("div", "fl-inspector"); const logs = el("div", "fl-logs"); logs.setAttribute("role", "log");
  root.append(top, banner, warn, palette, canvas, inspector, logs);
  ui = { name, open, run: runB, stop: stopB, save: saveB, rec: recB, heal, views, dirty, banner, warn, body, empty, inspector, logs };
  // the canvas keeps scrolling inside itself, not the page
  canvas.addEventListener("click", (e) => { if (e.target === canvas || e.target === body || e.target.classList.contains("fl-stage")) { S.selected = null; S.linkFrom = null; paint(); } });
}

/** Add a recorded workflow handed over from the Studio bar. */
export function flowsRoot() {
  if (!root) build();
  if (!wired) {
    wired = true;
    api.onFlowEvent(onFlowEvent); api.onFlowApproval((a) => void onApproval(a));
    window.addEventListener("ab:project", () => { void refreshList(); });
    window.addEventListener("ab:recording", () => { if (root.isConnected) paintTop(); });
    window.addEventListener("keydown", (e) => { if (e.key === "Escape" && S.linkFrom) { S.linkFrom = null; if (root.isConnected) paint(); } });
  }
  void refreshList(); adoptRecorded(); paint();
  return root;
}

export function flowsCommands() {
  return [
    ["Flows: Record what I do in this tab", "", () => void toggleRecord()],
    ["Flows: Run this flow", "", () => { if (S.wf.nodes.length) void run(); else say("Open or build a flow first"); }],
    ["Flows: Rewind the page to the selected step", "", () => void rewindToSelected()],
  ];
}

/** Puts the browser back to how it was right after the selected step in this flow's last run. */
async function rewindToSelected() {
  const node = S.wf.nodes.find((n) => n.id === S.selected);
  if (!node) { say("Select a step in the flow first"); return; }
  const r = await guarded(() => api.flowRewind(S.wf.name, node.id));
  if (r) say(`Rewound to “${node.label || node.id}”: ${r.cookiesSet} cookies, ${r.storageKeys} storage keys${r.failed.length ? ` (${r.failed.length} could not be set)` : ""}`);
}
