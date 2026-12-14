import { active, api, el, guarded, mb, say, state } from "./state.js";
import { toggleTerminal } from "./terminal.js";
import { initPageTheme, togglePageTheme } from "./pageTheme.js";
import { initThemes, setTheme, THEMES } from "./themes.js";
import { onSettled, onSnapshot, openPanel, refresh, togglePanel } from "./panel.js";
import { initShield, paintShield } from "./shield.js";
import { initDownloads } from "./downloads.js";
import { initPrefs } from "./prefs.js";
import { initGlassFx } from "./glassFx.js";
import { initSettings, openSettings } from "./settings.js";
import "./notify.js";
import { initViewport } from "./viewport.js";
import { initWorkspace, workspaceCommands } from "./workspace.js";
import { initVibe, vibeCommands } from "./vibe.js";
import { companionCommands, networkCommands, verifyCommands } from "./studioCommands.js";

const $ = (selector) => document.querySelector(selector);
const tabsEl = $("#tabs");
const urlEl = $("#url");
const omnibox = $("#omnibox");
const meter = $("#meter");
const track = $("#meter-track");
const frozen = $("#frozen");
const stState = $("#st-state");
const tabEls = new Map();
let lastActive = null;

// ---- viewport slot -> native page view (ui/viewport.js) ----------------------
initViewport();

// ---- meter -----------------------------------------------------------------
for (let i = 0; i < 24; i++) track.append(document.createElement("s"));

function paintMeter(tab) {
  const used = tab?.jsHeapUsedBytes ?? 0;
  const limit = tab?.memoryLimitBytes ?? 0;
  const ratio = limit ? used / limit : 0;
  const lit = Math.round(Math.min(1, ratio) * 24);
  [...track.children].forEach((seg, i) => {
    seg.className = i < lit ? `on${ratio > 0.92 ? " hot" : ratio > 0.7 ? " mid" : ""}` : "";
  });
  const frozen = tab?.state === "HIBERNATED";
  $("#meter-ram").textContent = frozen ? "frozen" : used ? `JS ${mb(used)} / ${mb(limit)}` : "—";
  $("#meter-state").textContent = !frozen && tab?.rssBytes ? `OS ${mb(tab.rssBytes)}` : tab ? tab.state.replace(/_/gu, " ").toLowerCase() : "idle";
  const cpu = tab?.cpuPercent != null && !frozen ? ` · CPU ${Math.round(tab.cpuPercent)}%` : "";
  meter.title = tab ? `JS heap ${mb(used)} of ${mb(limit)} budget (pauses at 92%) · OS process ${tab.rssBytes ? mb(tab.rssBytes) : "—"}${cpu} · ${tab.state.toLowerCase()}${tab.memoryNote ? ` · ⚠ ${tab.memoryNote}` : ""}` : "Memory governor";
  meter.classList.toggle("warn", ratio > 0.92);
  meter.classList.toggle("caution", tab?.memoryLevel === "warn");
}

// ---- tabs ------------------------------------------------------------------
function buildTab(id) {
  const node = el("div", "tab");
  node.setAttribute("role", "tab");
  node.tabIndex = 0;
  const dot = el("span", "tab-dot");
  const fav = el("img", "tab-fav");
  fav.alt = ""; fav.hidden = true;
  const incog = el("span", "tab-incog", "INCOGNITO");
  incog.hidden = true;
  const title = el("span", "tab-title");
  const close = el("button", "tab-close");
  close.setAttribute("aria-label", "Close tab");
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("class", "ic");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#i-stop");
  icon.append(use);
  close.append(icon);
  close.addEventListener("click", (e) => { e.stopPropagation(); void guarded(() => api.closeTab(id)); });
  node.append(dot, fav, incog, title, close);
  node.addEventListener("click", () => void guarded(() => api.activateTab(id)));
  node.addEventListener("auxclick", (e) => { if (e.button === 1) void guarded(() => api.closeTab(id)); });
  node.addEventListener("keydown", (e) => { if (e.key === "Enter") void guarded(() => api.activateTab(id)); });
  return { node, dot, fav, title, incog };
}

function renderTabs() {
  const ids = new Set(state.tabs.map((t) => t.id));
  for (const [id, parts] of tabEls) {
    if (!ids.has(id)) { parts.node.remove(); tabEls.delete(id); }
  }
  state.tabs.forEach((tab, index) => {
    let parts = tabEls.get(tab.id);
    if (!parts) { parts = buildTab(tab.id); tabEls.set(tab.id, parts); }
    parts.node.classList.toggle("active", tab.id === state.activeId);
    parts.node.setAttribute("aria-selected", String(tab.id === state.activeId));
    parts.dot.className = `tab-dot ${tab.loading ? "loading" : tab.state.toLowerCase()}`;
    parts.title.textContent = tab.title;
    parts.incog.hidden = !tab.incognito;
    parts.node.classList.toggle("incognito", Boolean(tab.incognito));
    parts.node.title = tab.url || tab.title;
    if (tab.favicon && parts.fav.src !== tab.favicon) parts.fav.src = tab.favicon;
    parts.fav.hidden = !tab.favicon;
    if (tabsEl.children[index] !== parts.node) tabsEl.insertBefore(parts.node, tabsEl.children[index] ?? null);
  });
}

function renderToolbar(tab) {
  $("#back").disabled = !tab?.canGoBack;
  $("#forward").disabled = !tab?.canGoForward;
  $("#reload-icon").setAttribute("href", tab?.loading ? "#i-stop" : "#i-reload");
  omnibox.classList.toggle("loading", Boolean(tab?.loading));
  omnibox.querySelector(".secure").classList.toggle("https", Boolean(tab?.url.startsWith("https:")));
  $("#paint-heatmap").setAttribute("aria-pressed", String(Boolean(tab && state.heatmap.has(tab.id))));
  frozen.hidden = tab?.state !== "HIBERNATED";
  for (const id of ["#freeze-tab", "#chaos-test", "#devtools", "#paint-heatmap"]) {
    $(id).disabled = !tab || tab.state === "HIBERNATED";
  }
  stState.textContent = tab ? tab.state.replace(/_/gu, " ") : "READY";
  stState.classList.toggle("warn", tab?.state === "PAUSED" || tab?.state === "PAUSED_FOR_HUMAN");
  if (document.activeElement !== urlEl || lastActive !== tab?.id) {
    urlEl.value = tab?.url ?? "";
  }
  if (tab?.id !== lastActive) {
    if (tab?.isNewTab && !tab.url) setTimeout(() => urlEl.focus(), 60);
    lastActive = tab?.id ?? null;
  }
}

function applySnapshot(snapshot) {
  state.tabs = snapshot.tabs.filter((t) => !t.background); // quiet verification tabs stay out of the strip
  state.activeId = snapshot.activeId;
  const tab = active();
  renderTabs();
  renderToolbar(tab);
  paintMeter(tab);
  // Dark-room palette: every theme keeps its own accents and just changes its ground.
  document.documentElement.dataset.incognito = String(Boolean(tab?.incognito));
  $("#st-incog").hidden = !tab?.incognito;
  paintShield(tab);
  onSnapshot();
}

api.onTabsChanged(applySnapshot);
api.onSettled(onSettled);

// ---- actions ---------------------------------------------------------------
omnibox.addEventListener("submit", async (event) => {
  event.preventDefault();
  const tab = active();
  if (!tab) return;
  urlEl.blur();
  await guarded(() => api.navigate(tab.id, urlEl.value));
});
urlEl.addEventListener("focus", () => urlEl.select());

$("#new-tab").addEventListener("click", () => guarded(() => api.createTab("")));
$("#new-incognito").addEventListener("click", () => guarded(() => api.createTab("", true)));
initShield();
initDownloads();
initPrefs().then(initSettings);
initGlassFx();
$("#back").addEventListener("click", () => active() && guarded(() => api.goBack(state.activeId)));
$("#forward").addEventListener("click", () => active() && guarded(() => api.goForward(state.activeId)));
$("#reload").addEventListener("click", () => {
  const tab = active();
  if (tab) guarded(() => (tab.loading ? api.stop(tab.id) : api.reload(tab.id)));
});
$("#freeze-tab").addEventListener("click", () => active() && guarded(() => api.hibernate(state.activeId)));
$("#wake-tab").addEventListener("click", () => active() && guarded(() => api.restore(state.activeId)));
$("#devtools").addEventListener("click", () => active() && guarded(() => api.devtools(state.activeId)));
$("#meter").addEventListener("click", () => openPanel("limits"));

$("#paint-heatmap").addEventListener("click", async () => {
  const tab = active();
  if (!tab) return;
  const enable = !state.heatmap.has(tab.id);
  const ok = await guarded(() => api.repaintHeatmap(tab.id, enable).then(() => true));
  if (!ok) return;
  if (enable) state.heatmap.add(tab.id); else state.heatmap.delete(tab.id);
  renderToolbar(tab);
  say(enable ? "Paint heatmap on: flashing regions are repaints" : "Paint heatmap off");
});

$("#chaos-test").addEventListener("click", async () => {
  const tab = active();
  if (!tab) return;
  const r = await guarded(() => api.chaosFuzz(tab.id));
  if (r) say(`Red-team fuzz: ${r.fieldsTested} fields tested, ${r.errorsTriggered} errors triggered`);
});

// ---- OOM governor ----------------------------------------------------------
const banner = $("#oom-banner");
let oomTab = null;
api.onOom((warning) => {
  oomTab = warning.tabId;
  $("#oom-copy").textContent = `${mb(warning.jsHeapUsedBytes)} of ${mb(warning.memoryLimitBytes)} used (${warning.percent}%) — tab ${warning.tabId} paused`;
  banner.hidden = false;
});
$("#oom-resume").addEventListener("click", async () => {
  if (oomTab) await guarded(() => api.resume(oomTab));
  banner.hidden = true;
});
$("#oom-dump-heap").addEventListener("click", async () => {
  if (!oomTab) return;
  const r = await guarded(() => api.dumpHeap(oomTab));
  if (r) say(`Heap snapshot → ${r.path}`);
});

// ---- modals: native page view is hidden while one is open -------------------
async function openModal(dialog) {
  await api.setOverlay(true);
  dialog.showModal();
}
function onModalClose(dialog, handler) {
  dialog.addEventListener("close", async () => {
    await api.setOverlay(false);
    handler(dialog.returnValue);
  });
}

const approval = $("#approval-dialog");
let approvalTab = null;
function askApproval(pending) {
  if (!pending || approval.open) return;
  approvalTab = pending.tabId;
  $("#approval-copy").textContent = `An agent tried to activate "${pending.label}" (${pending.ref}) on ${pending.url}. Nothing happens unless you approve.`;
  approval.returnValue = "";
  void openModal(approval);
}
onModalClose(approval, async (value) => {
  const result = await guarded(() => api.resolveApproval(approvalTab, value === "approve"));
  say(value === "approve" ? `Approved once → ${result?.status ?? "done"}` : "Denied; agent action discarded");
});
api.onApproval(askApproval);
api.pendingApproval().then(askApproval);
window.addEventListener("ab:review-approval", () => void api.pendingApproval().then(askApproval));

// ---- take the wheel: the agent handed a tab to the person ------------------------
let handoffTab = null;
function showHandoff(h) {
  handoffTab = h?.tabId ?? null;
  $("#handoff").hidden = !h;
  $("#handoff-why").textContent = h ? h.reason : "";
  if (h && h.tabId !== state.activeId) void api.activateTab(h.tabId);
}
$("#handoff-done").addEventListener("click", () => { if (handoffTab) void guarded(() => api.handoffFinish(handoffTab, true)).then(() => say("Handed back to the agent")); });
$("#handoff-cancel").addEventListener("click", () => { if (handoffTab) void guarded(() => api.handoffFinish(handoffTab, false)); });
api.onHandoff(showHandoff);
api.handoffGet().then(showHandoff);

// ---- agent page scripts (always human-approved) -------------------------------
const scriptDialog = $("#script-dialog");
let scriptRequest = null;
api.onScriptApproval((a) => {
  scriptRequest = a;
  $("#script-origin").textContent = a.origin;
  $("#script-code").textContent = a.script;
  scriptDialog.returnValue = "";
  if (!scriptDialog.open) void openModal(scriptDialog);
});
api.onScriptClosed(() => { if (scriptDialog.open) scriptDialog.close(""); });
onModalClose(scriptDialog, async (value) => {
  if (!scriptRequest) return;
  const request = scriptRequest;
  scriptRequest = null;
  const ran = await api.resolveScript(request.id, value === "approve");
  if (ran) say(value === "approve" ? "Script approved once" : "Script denied");
});

// ---- help --------------------------------------------------------------------
const help = $("#help-dialog");
$("#help").addEventListener("click", () => void openModal(help));
onModalClose(help, () => undefined);

// ---- command palette -------------------------------------------------------
const palette = $("#palette");
const paletteInput = $("#palette-input");
const paletteList = $("#palette-list");
const id = () => state.activeId;
const COMMANDS = [
  ["What is the Agent?", "", () => openModal(help)],
  ["New tab", "⌘T", () => api.createTab("")],
  ["New incognito tab", "⇧⌘N", () => api.createTab("", true)],
  ["Close tab", "⌘W", () => api.closeTab(id())],
  ["Reload", "⌘R", () => api.reload(id())],
  ["Freeze tab", "⇧⌘F", () => api.hibernate(id())],
  ["Toggle terminal", "⌃`", () => toggleTerminal()],
  ["Toggle page theme", "⇧⌘M", () => void togglePageTheme()],
  ...THEMES.map((t) => [`Theme: ${t.name}`, "", () => setTheme(t.id)]),
  ["Toggle agent panel", "⇧⌘A", () => togglePanel()],
  ["Agent view", "", () => openPanel("view")],
  ["Console inspector", "⇧⌘C", () => openPanel("console")],
  ["Network failures", "", () => openPanel("network")],
  ["DOM complexity", "", () => openPanel("dom")],
  ["Latest bugpack", "", () => openPanel("bugpack")],
  ["Resource limits", "", () => openPanel("limits")],
  ["Run red-team fuzz", "", () => $("#chaos-test").click()],
  ["Toggle paint heatmap", "", () => $("#paint-heatmap").click()],
  ["Toggle developer tools", "⌥⌘I", () => api.devtools(id())],
  ...workspaceCommands,
  ...vibeCommands,
  ...networkCommands,
  ...verifyCommands,
  ...companionCommands,
];
let matches = COMMANDS;
let cursor = 0;
function paintPalette() {
  paletteList.replaceChildren(...matches.map(([name, keys], i) => {
    const li = el("li", i === cursor ? "on" : "", name);
    li.append(el("kbd", "", keys));
    li.addEventListener("click", () => runPalette(i));
    return li;
  }));
}
function runPalette(i) {
  const command = matches[i];
  palette.close();
  if (command) void guarded(async () => command[2]());
}
paletteInput.addEventListener("input", () => {
  const q = paletteInput.value.toLowerCase();
  matches = COMMANDS.filter(([name]) => name.toLowerCase().includes(q));
  cursor = 0;
  paintPalette();
});
paletteInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { cursor = Math.min(matches.length - 1, cursor + 1); paintPalette(); e.preventDefault(); }
  if (e.key === "ArrowUp") { cursor = Math.max(0, cursor - 1); paintPalette(); e.preventDefault(); }
  if (e.key === "Enter") runPalette(cursor);
});
onModalClose(palette, () => undefined);

api.onCommand((command) => {
  if (command === "focus-url") { urlEl.focus(); urlEl.select(); }
  else if (command === "toggle-panel") togglePanel();
  else if (command === "panel-console") openPanel("console");
  else if (command === "toggle-terminal") toggleTerminal();
  else if (command === "toggle-page-theme") void togglePageTheme();
  else if (command === "settings") void openSettings();
  else if (command === "palette") {
    paletteInput.value = ""; matches = COMMANDS; cursor = 0; paintPalette();
    void openModal(palette).then(() => paletteInput.focus());
  }
});

api.onMemoryWarning((w) => say(`Memory warning (${w.tabId}): ${w.note}`, 9000));

api.onBridge((message) => {
  const bridge = $("#st-bridge");
  bridge.classList.toggle("off", Boolean(message));
  if (message) bridge.textContent = message;
  if (message) say(message, 9000);
});

api.snapshot().then(applySnapshot);
setInterval(() => { if (!document.hidden) void refresh(); }, 4000);

const chip = $("#st-bridge");
chip.addEventListener("click", () => openPanel("connect"));
function renderAgent(s) {
  if (chip.classList.contains("off")) return; // a bridge error message is showing
  chip.classList.remove("live", "working", "launching");
  const who = s.clients.length === 1 ? s.clients[0].toUpperCase() : "AGENT";
  if (s.state === "working") {
    chip.classList.add("live", "working");
    chip.textContent = `◉ ${who} · ${(s.tool ?? "working").replace(/^browser_/u, "")}`;
  } else if (s.state === "connected") {
    chip.classList.add("live");
    chip.textContent = `● ${who} CONNECTED`;
  } else if (s.state === "launching") {
    chip.classList.add("launching");
    chip.textContent = "◌ STARTING AGENT…";
  } else {
    chip.textContent = "○ NO AGENT · click to connect";
  }
}
api.onAgentStatus(renderAgent);
const pollAgent = async () => renderAgent(await api.agentStatus());
setInterval(() => void pollAgent().catch(() => undefined), 5000);
void pollAgent().catch(() => undefined);

initPageTheme();
initWorkspace();
initVibe();

// ---- living dot background (tabs and toolbar included) -----------------------------
// Window-drag regions swallow mouse events, so main streams the cursor position instead.
const dotsCanvas = window.AbDots.mount();
const dots = window.AbDots.start({ canvas: dotsCanvas, external: true });
const fxCanvas = window.AbFx.mount();
const fx = window.AbFx.start({ canvas: fxCanvas, external: true, showClaw: false });
window.__dots = dots;
window.__fx = fx;
const sceneCanvas = window.AbScene.mount();
const scene = window.AbScene.start({ canvas: sceneCanvas, external: true });
window.__scene = scene;
const activeEngine = initThemes({ api: dots, canvas: dotsCanvas }, { api: fx, canvas: fxCanvas }, { api: scene, canvas: sceneCanvas });
api.onCursor((p) => {
  const engine = activeEngine();
  if (p) engine.cursor(p.x, p.y); else engine.cursor(null);
});
window.addEventListener("pointerdown", (e) => activeEngine().burst(e.clientX, e.clientY), { passive: true });
