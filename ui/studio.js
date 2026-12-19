import { api, el, guarded, say } from "./state.js";
import { fillAgentSelect, loadAgents } from "./agents.js";
import { launchAgentInTerminal, newTerminal, openTerminal } from "./terminal.js";
import { confirmDialog } from "./confirm.js";

const MAX_LOG = 400;
const S = { current: null, recent: [], git: null, runs: new Map(), logs: new Map(), checkpoints: [], agents: [] };
let root = null;
const box = {};
let logFrame = 0;

const btn = (label, onClick, cls = "") => {
  const b = el("button", `sp-btn ${cls}`.trim(), label);
  b.type = "button";
  b.addEventListener("click", () => void onClick());
  return b;
};
const when = (ms) => new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const run = () => S.runs.get(S.current) ?? { running: false, url: null, note: null };
const info = () => S.recent.find((r) => r.path === S.current) ?? null;

// ---- project ----------------------------------------------------------------------------------
function paintProject() {
  const b = box.project;
  b.replaceChildren(el("div", "sp-sub", "PROJECT"));
  if (!S.current) {
    b.append(
      el("p", "sp-text", "No project open. Pick the folder your app lives in. Studio can run it, show it beside this page, start your coding agent inside it and keep restore points."),
      btn("Open Folder…", openFolder, "solid"),
    );
    return;
  }
  const p = info();
  const r = run();
  const head = el("div", "sp-proj-head");
  const dot = el("i", `sp-dot ${r.running ? "on" : r.note ? "bad" : ""}`);
  dot.setAttribute("aria-hidden", "true");
  head.append(dot, el("h3", "", p?.name ?? S.current));
  const path = el("div", "sp-path", S.current);
  path.title = S.current;
  const status = el("div", "sp-state");
  status.setAttribute("role", "status");
  status.textContent = r.running ? (r.url ? "Running" : "Starting… waiting for the server to print its address") : (r.note ?? "Stopped");
  b.append(head, path, status);
  const chips = el("div", "sp-chips");
  chips.append(el("span", "sp-chip", p?.runtime ? `RUNS · ${p.runtime.label}` : "NO DEV COMMAND FOUND"));
  if (r.url) {
    const link = el("span", "sp-chip url", r.url);
    link.title = "The address your dev server printed";
    chips.append(link);
  }
  b.append(chips);
  const row = el("div", "sp-row");
  if (r.running) row.append(btn("■ Stop", stopProject));
  else {
    const start = btn("▶ Start", startProject, "solid");
    start.disabled = !p?.runtime;
    row.append(start);
  }
  const side = btn("Open in Side Browser", openSide);
  side.disabled = !r.url;
  row.append(side, btn("Open Folder…", openFolder));
  b.append(row);
  const agentRow = el("div", "sp-row sp-agent");
  const select = el("select", "term-agent");
  select.setAttribute("aria-label", "Agent to start in this project");
  fillAgentSelect(select, S.agents);
  agentRow.append(select, btn("Start Agent in Project", () => startAgent(select.value), "solid"));
  b.append(agentRow);
  b.append(el("p", "sp-fine", p?.runtime
    ? `Start runs “${p.runtime.label}” in this folder, exactly as if you typed it in a terminal.`
    : "Add a package.json with a dev or start script, a run.sh, an app.py, or an index.html and Studio can run it."));
}

function paintRecent() {
  const b = box.recent;
  b.replaceChildren(el("div", "sp-sub", "RECENT PROJECTS"));
  const others = S.recent.filter((r) => r.path !== S.current);
  if (!others.length) { b.append(el("p", "sp-fine", S.recent.length ? "Only the open project so far." : "Folders you open appear here.")); return; }
  const list = el("ul", "sp-recent");
  for (const r of others) {
    const li = el("li");
    const open = el("button", "sp-recent-open");
    open.type = "button";
    open.title = r.path;
    open.append(el("i", `sp-dot ${S.runs.get(r.path)?.running ? "on" : ""}`), el("b", "", r.name), el("span", "", r.path));
    open.addEventListener("click", () => void select(r.path));
    const forget = el("button", "sp-x", "×");
    forget.type = "button";
    forget.setAttribute("aria-label", `Forget ${r.name}`);
    forget.title = "Remove from recent projects (the folder is not touched)";
    forget.addEventListener("click", () => void guarded(async () => apply(await api.projectForget(r.path))));
    li.append(open, forget);
    list.append(li);
  }
  b.append(list);
}

function paintLogs() {
  logFrame = 0;
  const b = box.logs;
  const lines = S.logs.get(S.current) ?? [];
  const pre = b.querySelector("pre");
  const stick = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 24;
  pre.textContent = lines.length ? lines.join("\n") : "Output from the dev server shows here.";
  if (stick) pre.scrollTop = pre.scrollHeight;
}

function buildLogs() {
  const b = box.logs;
  const head = el("div", "sp-logs-head");
  head.append(el("div", "sp-sub", "DEV SERVER LOG"), btn("Clear", () => { S.logs.set(S.current, []); paintLogs(); }));
  const pre = el("pre", "sp-logs");
  pre.tabIndex = 0;
  pre.setAttribute("role", "log");
  b.append(head, pre);
}

// ---- time machine -----------------------------------------------------------------------------
function paintTime() {
  const b = box.time;
  b.replaceChildren(el("div", "sp-sub", "GIT TIME MACHINE"));
  if (!S.current) { b.append(el("p", "sp-fine", "Open a project to keep restore points of it.")); return; }
  if (!S.git?.isRepo) {
    b.append(el("p", "sp-text", `Restore points need git. ${S.git?.reason ?? ""}`), el("p", "sp-fine", "Run git init in the project folder to turn this on."));
    return;
  }
  b.append(el("p", "sp-fine", "Restore points are saved beside your history, never on your branch, and never touch your commits."));
  const form = el("form", "sp-row");
  const label = el("input", "sp-input");
  label.type = "text"; label.maxLength = 100; label.placeholder = "Name this moment (optional)";
  label.setAttribute("aria-label", "Checkpoint name");
  const save = el("button", "sp-btn solid", "Save Checkpoint");
  save.type = "submit";
  form.append(label, save);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void guarded(async () => {
      const cp = await api.timeSave(label.value.trim() || "Checkpoint");
      say(`Saved: ${cp.label}`);
      label.value = "";
      await refreshTime();
    });
  });
  b.append(form);
  if (!S.checkpoints.length) { b.append(el("p", "sp-fine", "No restore points yet.")); return; }
  const list = el("ul", "sp-cps");
  for (const cp of S.checkpoints) {
    const li = el("li", cp.auto ? "ai" : "");
    const text = el("div", "sp-cp-text");
    const title = el("div", "sp-cp-title");
    title.append(el("span", "", cp.label));
    if (cp.auto) title.append(el("em", "", "AI"));
    text.append(title, el("div", "sp-cp-meta", `${when(cp.createdAt)} · ${cp.summary}`));
    const files = el("ul", "sp-cp-files");
    files.hidden = true;
    li.append(text, btn("Changes", () => void toggleChanges(cp, files)), btn("Restore…", () => restore(cp)), files);
    list.append(li);
  }
  b.append(list);
}

/** The files a checkpoint captured; clicking one opens a diff of it in the Code pane. */
async function toggleChanges(cp, ul) {
  if (!ul.hidden) { ul.hidden = true; return; }
  const r = await guarded(() => api.editorDiffFiles(cp.id));
  if (!r) return;
  ul.replaceChildren();
  if (!r.files.length) ul.append(el("li", "sp-fine", "No file changes in this checkpoint."));
  for (const f of r.files) {
    const li = el("li");
    const b = el("button", "sp-cp-file");
    b.type = "button";
    b.append(el("i", `st-${f.status}`, f.status), el("span", "", f.path));
    b.addEventListener("click", () => window.dispatchEvent(new CustomEvent("ab:diff", { detail: { id: cp.id, file: f.path, label: cp.label } })));
    li.append(b);
    ul.append(li);
  }
  ul.hidden = false;
}

async function refreshTime() {
  const r = await guarded(() => api.timeList());
  if (!r) return;
  S.git = r.git;
  S.checkpoints = r.checkpoints;
  paintTime();
}

async function restore(cp) {
  const preview = await guarded(() => api.timePreview(cp.id));
  if (!preview) return;
  const yes = await confirmDialog({
    tag: "RESTORE", title: "Restore this checkpoint?", confirm: "Restore files",
    body: `“${cp.label}” from ${when(cp.createdAt)}. ${preview.summary}. Your files in the project folder will change. The state you have right now is saved as a new checkpoint first, so you can come back to it.`,
  });
  if (!yes) return;
  const r = await guarded(() => api.timeRestore(cp.id, true));
  if (r) say(`Restored “${cp.label}”${r.browser ? " and the page's cookies, storage and URL" : ""}. Previous state kept as “${r.safety.label}”`);
  await refreshTime();
}

// ---- actions ----------------------------------------------------------------------------------
function paintAll() { paintProject(); paintRecent(); paintLogs(); paintTime(); }

function apply(o) {
  if (!o) return;
  const changed = S.current !== o.current;
  S.current = o.current;
  S.recent = o.recent;
  S.git = o.git;
  for (const r of o.recent) {
    if (r.running) S.runs.set(r.path, { ...S.runs.get(r.path), path: r.path, running: true, url: r.url ?? S.runs.get(r.path)?.url ?? null });
    else if (S.runs.get(r.path)?.running) S.runs.set(r.path, { path: r.path, running: false, url: r.url, note: null });
  }
  if (changed) S.checkpoints = [];
  paintAll();
  if (S.current) {
    if (!S.logs.has(S.current)) void api.projectLogs(S.current).then((l) => { S.logs.set(S.current, l.slice(-MAX_LOG)); paintLogs(); }).catch(() => undefined);
    void refreshTime();
  }
  window.dispatchEvent(new CustomEvent("ab:project", { detail: S.current }));
}

const openFolder = () => guarded(async () => apply(await api.projectOpen()));
const select = (path) => guarded(async () => apply(await api.projectSelect(path)));
const opening = new Set(); // projects started from here that should open in the browser the moment their address appears
const startProject = () => guarded(async () => { opening.add(S.current); S.logs.set(S.current, []); S.runs.set(S.current, await api.projectStart(S.current)); paintProject(); paintLogs(); });
const stopProject = () => guarded(async () => { S.runs.set(S.current, await api.projectStop(S.current)); paintProject(); });
const openSide = () => guarded(async () => { await api.projectOpenSide(S.current); say("Opened in a new tab"); });

async function startAgent(id) {
  await guarded(async () => {
    const { fresh } = await api.projectAgent(S.current);
    if (fresh) await newTerminal(); else await openTerminal();
    await launchAgentInTerminal(id);
  });
}

/** The Studio pane's content, built once and kept alive between workspace switches. */
export function studioRoot() {
  if (root) { void api.projectList().then(apply).catch(() => undefined); return root; }
  root = el("div", "sp-stack");
  for (const name of ["project", "recent", "logs", "time"]) {
    box[name] = el("section", `sp-card sp-sec-${name}`);
    root.append(box[name]);
  }
  buildLogs();
  paintAll();
  void loadAgents().then(({ agents }) => { S.agents = agents; paintProject(); }).catch(() => undefined);
  void api.projectList().then(apply).catch(() => undefined);

  api.onProjectLog((lines) => {
    for (const { path, line } of lines) {
      const list = S.logs.get(path) ?? [];
      list.push(line);
      if (list.length > MAX_LOG) list.splice(0, list.length - MAX_LOG);
      S.logs.set(path, list);
    }
    if (!logFrame) logFrame = requestAnimationFrame(paintLogs);
  });
  api.onProjectState((state) => {
    const had = S.runs.get(state.path)?.url;
    S.runs.set(state.path, state);
    if (state.url && !had && state.path === S.current) say(`Dev server is up at ${state.url}`);
    // wait a moment so a better address (the UI, not the API) can replace the first one the server printed
    if (state.url && opening.delete(state.path)) setTimeout(() => void guarded(async () => { const now = S.runs.get(state.path); if (!now?.running || !now.url) return; await api.projectOpenSide(state.path); say(`Opened ${now.url} in a new tab`); }), 2500);
    else if (!state.running) opening.delete(state.path);
    paintProject();
    paintRecent();
  });
  window.addEventListener("ab:time-changed", () => void refreshTime());
  return root;
}

/** Other modules (the Vibe bar) read which project is open. */
export const currentProject = () => S.current;
