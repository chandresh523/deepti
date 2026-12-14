import { api, el, guarded, say } from "./state.js";
import { confirmDialog } from "./confirm.js";
import { createDiffView } from "./editorDiff.js";
import { createQuickOpen, createSearch } from "./editorFind.js";
import { createLsp } from "./editorLsp.js";
import { loadMonaco } from "./monacoLoader.js";
import { syncMonacoTheme } from "./monacoTheme.js";

/**
 * The Code workspace: a Monaco editor for the open project, with an explorer, tabs, Quick Open, project search,
 * a Problems drawer, checkpoint diffs and language servers. Files only ever go through the main process, which
 * keeps every path inside the project folder.
 */
const S = { files: [], name: "", truncated: false, tabs: new Map(), order: [], current: null, open: new Set([""]), project: null };
let monaco = null;
let editor = null;
let lsp = null;
let diff = null;
let quick = null;
let search = null;
let ui = null;
let root = null;
let booting = null;
let treeKey = "";
const uriOf = (path) => monaco.Uri.file(`/${path}`);

// ---- building the shell ---------------------------------------------------------------------------
function btn(label, title, fn) {
  const b = el("button", "ed-btn", label);
  b.type = "button"; b.title = title; b.setAttribute("aria-label", title);
  b.addEventListener("click", fn);
  return b;
}

function build() {
  root = el("div", "ed");
  const bar = el("div", "ed-bar");
  ui = {
    name: el("b", "ed-name", "Code"), lsp: el("span", "ed-chip", ""), problems: el("button", "ed-chip ed-prob", "0 problems"),
    side: el("aside", "ed-side"), tree: el("div", "ed-tree"), tabs: el("div", "ed-tabs"), host: el("div", "ed-host"),
    drawer: el("div", "ed-drawer"), status: el("div", "ed-status"), empty: el("div", "ed-empty"), diffHost: el("div", "ed-diff"),
  };
  ui.problems.type = "button";
  ui.problems.addEventListener("click", () => { ui.drawer.hidden = !ui.drawer.hidden; paintProblems(); });
  bar.append(btn("☰", "Show or hide files", () => { root.classList.toggle("side-off"); relayout(); }), ui.name, ui.lsp, ui.problems,
    btn("Search", "Search in project (⌘⇧F)", showSearch), btn("Open…", "Go to file (⌘P)", () => quick?.show()));
  search = createSearch(openFile);
  const files = el("div", "ed-files");
  const switcher = el("div", "ed-modes");
  const filesBtn = btn("Files", "Show files", () => setSide("files"));
  const findBtn = btn("Find", "Show search", showSearch);
  switcher.append(filesBtn, findBtn);
  files.append(ui.tree);
  ui.side.append(switcher, files, search.root);
  ui.side.dataset.mode = "files";
  ui.empty.append(el("h3", "", "Open a file"), el("p", "", "Pick one from the list, or press ⌘P to jump to a file by name."),
    el("p", "ed-fine", "Changes the agent makes show up here as they happen. Click an element in the page with the picker, then choose Open in editor, to land on its source."));
  const main = el("div", "ed-main");
  ui.host.append(ui.empty);
  ui.drawer.hidden = true;
  main.append(ui.tabs, ui.host, ui.diffHost);
  ui.diffHost.hidden = true;
  const body = el("div", "ed-body");
  body.append(ui.side, main);
  root.append(bar, body, ui.drawer, ui.status);
  let wasNarrow = null;
  new ResizeObserver(() => {
    const narrow = root.clientWidth < 560;
    root.classList.toggle("narrow", narrow);
    if (narrow && wasNarrow !== true) root.classList.add("side-off"); // the file list opens on demand in a narrow pane
    if (!narrow && wasNarrow === true) root.classList.remove("side-off");
    wasNarrow = narrow;
    relayout();
  }).observe(root);
  root.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
    else if (mod && e.key.toLowerCase() === "p") { e.preventDefault(); quick?.show(); }
    else if (mod && e.shiftKey && e.key.toLowerCase() === "f") { e.preventDefault(); showSearch(); }
  });
  quick = createQuickOpen(root, () => S.files, openFile);
  paintStatus();
  return root;
}

function setSide(mode) {
  ui.side.dataset.mode = mode;
  root.classList.remove("side-off");
  relayout();
}
function showSearch() { setSide("search"); search.focus(); }
function relayout() { editor?.layout(); diff?.layout(); }

// ---- booting monaco ------------------------------------------------------------------------------
function boot() {
  initRoot();
  booting ??= (async () => {
    monaco = await loadMonaco();
    syncMonacoTheme(monaco);
    editor = monaco.editor.create(ui.host, {
      model: null, automaticLayout: true, minimap: { enabled: false }, fontSize: 13, fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--mono") || "monospace",
      scrollBeyondLastLine: false, renderWhitespace: "selection", smoothScrolling: true, padding: { top: 8 }, tabSize: 2, bracketPairColorization: { enabled: true },
    });
    const applyPrefs = () => {
      const e = window.AbPrefs?.settings?.editor;
      if (!e) return;
      editor.updateOptions({ fontSize: e.fontSize, tabSize: e.tabSize, wordWrap: e.wordWrap ? "on" : "off", minimap: { enabled: e.minimap }, lineNumbers: e.lineNumbers ? "on" : "off" });
    };
    applyPrefs(); window.addEventListener("ab-prefs", applyPrefs); // Settings: font size, tabs, wrap, minimap, line numbers
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void save());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => quick?.show());
    editor.onDidChangeCursorPosition(paintStatus);
    // go-to-definition (and peek) lands in our own tabs instead of Monaco's missing-model error
    monaco.editor.registerEditorOpener({
      openCodeEditor(_src, resource, selection) {
        if (resource.scheme !== "file") return false;
        const at = selection && "startLineNumber" in selection ? selection : null;
        void openFile(resource.path.replace(/^\//u, ""), at?.startLineNumber ?? selection?.lineNumber, at?.startColumn ?? selection?.column);
        return true;
      },
    });
    monaco.editor.onDidChangeMarkers(() => { paintProblems(); paintStatus(); });
    lsp = createLsp(monaco, paintLsp);
    diff = createDiffView(monaco, ui.diffHost, () => { ui.diffHost.hidden = true; ui.host.hidden = false; relayout(); });
    return monaco;
  })();
  return booting;
}

// ---- tabs and files ------------------------------------------------------------------------------
function paintTabs() {
  ui.tabs.replaceChildren();
  for (const path of S.order) {
    const t = S.tabs.get(path);
    const tab = el("div", `ed-tab${path === S.current ? " on" : ""}${t.dirty ? " dirty" : ""}${t.stale ? " stale" : ""}`);
    tab.setAttribute("role", "tab");
    tab.title = t.stale ? `${path} — changed on disk while you had unsaved edits` : path;
    const name = el("button", "ed-tab-name", path.slice(path.lastIndexOf("/") + 1));
    name.type = "button";
    name.addEventListener("click", () => activate(path));
    const dot = el("span", "ed-dot", t.dirty ? "●" : "");
    const x = el("button", "ed-x", "×");
    x.type = "button"; x.setAttribute("aria-label", `Close ${path}`);
    x.addEventListener("click", () => void closeTab(path));
    tab.append(name, dot, x);
    ui.tabs.append(tab);
  }
  ui.tabs.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function paintStatus() {
  if (!ui) return;
  const t = S.tabs.get(S.current);
  const pos = editor?.getPosition();
  ui.status.textContent = t ? `${S.current}   Ln ${pos?.lineNumber ?? 1}, Col ${pos?.column ?? 1}   ${t.language}${t.dirty ? "   unsaved" : ""}` : (S.project ? "Ready" : "No project open");
}

function paintLsp(list) {
  const ready = list.filter((s) => s.state === "ready");
  const untrusted = list.find((s) => s.state === "untrusted");
  ui.lsp.replaceChildren();
  ui.lsp.textContent = ready.length ? `LSP · ${ready.map((s) => s.name).join(", ")}` : "Built-in TS/JS · Install typescript-language-server for full LSP";
  ui.lsp.classList.toggle("ed-lsp-hint", !ready.length);
  ui.lsp.title = list.map((s) => `${s.name}: ${s.detail}`).join("\n");
  if (untrusted) {
    const trust = btn("Trust project servers", untrusted.detail, () => void lsp.trust());
    ui.lsp.append(" ", trust);
  }
}

function paintProblems() {
  if (!monaco) return;
  const marks = monaco.editor.getModelMarkers({}).filter((m) => m.resource.scheme === "file");
  const errors = marks.filter((m) => m.severity === monaco.MarkerSeverity.Error).length;
  ui.problems.textContent = `${marks.length} problem${marks.length === 1 ? "" : "s"}${errors ? ` · ${errors} error${errors === 1 ? "" : "s"}` : ""}`;
  ui.problems.classList.toggle("bad", errors > 0);
  if (ui.drawer.hidden) return;
  ui.drawer.replaceChildren();
  if (!marks.length) ui.drawer.append(el("p", "ed-fine", "No problems in open files."));
  for (const m of marks.slice(0, 200)) {
    const row = el("button", `ed-prob-row sev${m.severity}`);
    row.type = "button";
    const file = m.resource.path.replace(/^\//u, "");
    row.append(el("b", "", file), el("i", "", `${m.startLineNumber}:${m.startColumn}`), el("span", "", m.message));
    row.addEventListener("click", () => void openFile(file, m.startLineNumber, m.startColumn));
    ui.drawer.append(row);
  }
}

export async function openFile(path, line, column) {
  if (!monaco) await boot();
  ui.diffHost.hidden = true; ui.host.hidden = false;
  let t = S.tabs.get(path);
  if (!t) {
    const r = await guarded(() => api.editorRead(path));
    if (!r) return;
    if (r.binary || r.tooLarge) { say(r.binary ? `${path} is a binary file` : `${path} is too large to edit here`); return; }
    const model = monaco.editor.createModel(r.content, r.language, uriOf(r.path));
    t = { model, language: r.language, mtime: r.mtimeMs, saved: model.getAlternativeVersionId(), dirty: false, stale: false, view: null };
    model.onDidChangeContent(() => {
      t.dirty = model.getAlternativeVersionId() !== t.saved;
      paintTabs(); paintStatus(); lsp?.change(r.path, model);
    });
    S.tabs.set(r.path, t);
    S.order.push(r.path);
    path = r.path;
    void lsp.open(path, model);
  }
  activate(path);
  if (line) { const p = { lineNumber: line, column: column ?? 1 }; editor.setPosition(p); editor.revealPositionInCenter(p); }
  editor.focus();
}

function activate(path) {
  const prev = S.tabs.get(S.current);
  if (prev) prev.view = editor.saveViewState();
  S.current = path;
  const t = S.tabs.get(path);
  ui.diffHost.hidden = true; ui.host.hidden = false;
  ui.empty.hidden = true;
  editor.setModel(t.model);
  if (t.view) editor.restoreViewState(t.view);
  paintTabs(); paintStatus(); paintTree();
}

async function closeTab(path) {
  const t = S.tabs.get(path);
  if (!t) return;
  if (t.dirty && !(await confirmDialog({ tag: "UNSAVED", title: "Close without saving?", body: `${path} has changes that are not saved.`, confirm: "Discard changes" }))) return;
  lsp.close(path);
  S.tabs.delete(path);
  S.order = S.order.filter((p) => p !== path);
  t.model.dispose();
  if (S.current === path) {
    S.current = null;
    const next = S.order[S.order.length - 1];
    if (next) activate(next);
    else { editor.setModel(null); ui.empty.hidden = false; }
  }
  paintTabs(); paintStatus(); paintTree();
}

async function save() {
  const t = S.tabs.get(S.current);
  if (!t || !t.dirty) return;
  const path = S.current;
  const value = t.model.getValue();
  const version = t.model.getAlternativeVersionId();
  let r;
  try {
    r = await api.editorWrite(path, value, t.mtime);
  } catch (error) {
    const text = String(error?.message ?? error);
    if (!/changed on disk/u.test(text)) { say(text.replace(/^Error invoking remote method '[^']+': (Error: )?/u, "")); return; }
    const yes = await confirmDialog({ tag: "CONFLICT", title: "Overwrite the newer file?", body: `${path} changed on disk after you opened it, probably from an agent. Saving replaces that version with yours.`, confirm: "Overwrite" });
    if (!yes) return;
    r = await guarded(() => api.editorWrite(path, value));
    if (!r) return;
  }
  t.mtime = r.mtimeMs; t.saved = version; t.dirty = t.model.getAlternativeVersionId() !== version; t.stale = false;
  paintTabs(); paintStatus();
  say(`Saved ${path}`);
}

// ---- explorer ------------------------------------------------------------------------------------
function tree() {
  const top = { dirs: new Map(), files: [] };
  for (const f of S.files) {
    let node = top;
    const parts = f.split("/");
    for (const d of parts.slice(0, -1)) {
      if (!node.dirs.has(d)) node.dirs.set(d, { dirs: new Map(), files: [] });
      node = node.dirs.get(d);
    }
    node.files.push(f);
  }
  return top;
}

function paintTree() {
  if (!ui) return;
  ui.tree.replaceChildren();
  if (!S.project) { ui.tree.append(el("p", "ed-fine", "Open a project in Studio to edit its files.")); return; }
  const walk = (node, prefix, depth, into) => {
    for (const [name, child] of [...node.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
      const key = `${prefix}${name}`;
      const open = S.open.has(key);
      const row = el("button", "ed-row dir");
      row.type = "button"; row.style.paddingLeft = `${8 + depth * 12}px`;
      row.append(el("i", "", open ? "▾" : "▸"), el("span", "", name));
      row.addEventListener("click", () => { if (open) S.open.delete(key); else S.open.add(key); paintTree(); });
      into.append(row);
      if (open) walk(child, `${key}/`, depth + 1, into);
    }
    for (const f of node.files) {
      const row = el("button", `ed-row${f === S.current ? " on" : ""}`);
      row.type = "button"; row.style.paddingLeft = `${20 + depth * 12}px`;
      row.append(el("span", "", f.slice(f.lastIndexOf("/") + 1)));
      row.title = f;
      row.addEventListener("click", () => void openFile(f));
      into.append(row);
    }
  };
  walk(tree(), "", 0, ui.tree);
  if (S.truncated) ui.tree.append(el("p", "ed-fine", "Large project: showing the first part of the file list."));
}

function revealInTree(path) {
  const parts = path.split("/").slice(0, -1);
  parts.forEach((_, i) => S.open.add(parts.slice(0, i + 1).join("/")));
}

async function refreshFiles(force) {
  const r = await api.editorFiles().catch(() => null);
  if (!r) {
    if (S.project || force) { S.project = null; S.files = []; for (const p of [...S.order]) { lsp?.close(p); S.tabs.get(p)?.model.dispose(); } S.tabs.clear(); S.order = []; S.current = null; editor?.setModel(null); ui.empty.hidden = false; ui.name.textContent = "Code"; paintTabs(); paintTree(); paintStatus(); }
    return;
  }
  const key = `${r.name}\n${r.files.join("\n")}`;
  const switched = S.project !== r.name;
  if (switched && S.project) { for (const p of [...S.order]) { lsp?.close(p); S.tabs.get(p)?.model.dispose(); } S.tabs.clear(); S.order = []; S.current = null; editor?.setModel(null); ui.empty.hidden = false; paintTabs(); }
  S.project = r.name; S.files = r.files; S.truncated = r.truncated;
  ui.name.textContent = r.name;
  if (key !== treeKey) { treeKey = key; paintTree(); }
  if (switched) void lsp?.refresh();
}

/** Picks up what an agent (or you, elsewhere) changed on disk. Unsaved edits are never overwritten. */
async function syncDisk() {
  for (const path of [...S.order]) {
    const t = S.tabs.get(path);
    const st = await api.editorStat(path).catch(() => undefined);
    if (!st || Math.abs(st.mtimeMs - t.mtime) <= 1) continue;
    if (t.dirty) { if (!t.stale) { t.stale = true; paintTabs(); say(`${path} changed on disk. Your unsaved edits are kept.`); } continue; }
    const r = await api.editorRead(path).catch(() => null);
    if (!r || r.binary || r.tooLarge) continue;
    t.mtime = r.mtimeMs;
    if (r.content !== t.model.getValue()) {
      t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text: r.content }], () => null);
      t.saved = t.model.getAlternativeVersionId(); t.dirty = false;
      paintTabs();
      if (path === S.current) say(`${path} updated from disk`);
    }
  }
}

let timer = 0;
function visible() { return root?.isConnected && root.offsetParent !== null; }
function tick() {
  if (document.hidden || !visible()) return;
  void refreshFiles().then(syncDisk);
}

/** The element to place in the workspace pane. Built once and kept, so open tabs survive switching workspaces. */
function initRoot() {
  if (root) return;
  build();
  window.addEventListener("ab:project", () => { treeKey = ""; void refreshFiles(true); });
  timer = window.setInterval(tick, 3000);
}

export function editorRoot() {
  initRoot();
  void boot().then(() => { relayout(); return refreshFiles(); }).catch((e) => say(`Editor failed to load: ${e.message}`));
  return root;
}

export function stopEditorTimers() { clearInterval(timer); }

// ---- entry points from the rest of the app ----------------------------------------------------------
window.addEventListener("ab:open-file", (e) => {
  const { path, line, column } = e.detail ?? {};
  window.dispatchEvent(new CustomEvent("ab:set-workspace", { detail: "code" }));
  if (typeof path === "string") void boot().then(() => { revealInTree(path); return openFile(path, line, column); });
});

window.addEventListener("ab:diff", (e) => {
  const { id, file, label } = e.detail ?? {};
  window.dispatchEvent(new CustomEvent("ab:set-workspace", { detail: "code" }));
  void boot().then(async () => {
    await refreshFiles();
    ui.diffHost.hidden = false; ui.host.hidden = true;
    if (!(await diff.show(id, file, label))) { ui.diffHost.hidden = true; ui.host.hidden = false; }
    relayout();
  });
});

/** Jump from a selector (picked element, or a finding in the DOM / render panes) to its source line. */
window.addEventListener("ab:open-source", (e) => {
  const selector = e.detail?.selector;
  if (typeof selector !== "string") return;
  void guarded(async () => {
    const r = await api.sourceLocate(selector);
    if (!r.location) { say(r.found ? "Could not find where that element comes from in your project" : "That element is not on the page any more"); return; }
    const { path, line, column, confidence, via } = r.location;
    const ext = await api.companionOpen(path, line, column).catch(() => ({ opened: false }));
    if (!ext.opened) window.dispatchEvent(new CustomEvent("ab:open-file", { detail: { path, line, column } }));
    const where = ext.opened ? ` in ${ext.editor}` : "";
    say(confidence === "exact" ? `Opened ${path}:${line}${where}` : `Best match: ${path}:${line}${where} (${via === "match" ? "matched by text and classes" : "file known, line approximate"})`);
  });
});

export const editorCommands = [
  ["Code: quick open file", "⌘P", () => { window.dispatchEvent(new CustomEvent("ab:set-workspace", { detail: "code" })); void boot().then(() => quick?.show()); }],
  ["Code: search in project", "⌘⇧F", () => { window.dispatchEvent(new CustomEvent("ab:set-workspace", { detail: "code" })); setTimeout(showSearch, 50); }],
  ["Code: save file", "⌘S", () => void save()],
];
