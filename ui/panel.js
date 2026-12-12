import { active, api, el, guarded, mb, say, state } from "./state.js";
import { fillAgentSelect, loadAgents } from "./agents.js";
import { buildAgentForm } from "./agentForm.js";
import { launchAgentInTerminal } from "./terminal.js";

const panel = document.querySelector("#agent-panel");
const panes = document.querySelector("#panes");
const title = document.querySelector("#panel-title");
const toggle = document.querySelector("#agent-toggle");
const stTokens = document.querySelector("#st-tokens");

const NAMES = {
  connect: "Connect", view: "View", console: "Console", network: "Network",
  dom: "DOM", bugpack: "Bugpack", limits: "Limits",
};
let current = "connect";
let showRaw = false;
let lastView = null;
const seen = { console: -1, network: -1 };
const pane = {};

for (const name of Object.keys(NAMES)) {
  pane[name] = el("section", "pane");
  pane[name].hidden = name !== current;
  panes.append(pane[name]);
}

function setHeader() {
  title.textContent = NAMES[current];
  for (const button of document.querySelectorAll("#panel-tabs button")) {
    button.classList.toggle("on", button.dataset.pane === current);
  }
  for (const name of Object.keys(pane)) pane[name].hidden = name !== current;
}

export function openPanel(name = current) {
  panel.hidden = false;
  toggle.setAttribute("aria-pressed", "true");
  current = name;
  setHeader();
  void refresh();
}

export function togglePanel() {
  if (panel.hidden) openPanel();
  else closePanel();
}

function closePanel() {
  panel.hidden = true;
  toggle.setAttribute("aria-pressed", "false");
}

document.querySelector("#close-panel").addEventListener("click", closePanel);
toggle.addEventListener("click", togglePanel);
document.querySelector("#panel-tabs").addEventListener("click", (event) => {
  const name = event.target.closest("button")?.dataset.pane;
  if (name) openPanel(name);
});

const renderers = {
  connect: renderConnect, view: renderView, console: renderConsole, network: renderNetwork,
  dom: renderDom, bugpack: renderBugpack, limits: renderLimits,
};

export async function refresh() {
  if (panel.hidden) return;
  const tab = active();
  if (!tab) return;
  await guarded(() => renderers[current](pane[current], tab));
}

/** Called on every snapshot push: update badges, re-render live panes cheaply. */
export function onSnapshot() {
  const tab = active();
  const bc = document.querySelector("#b-console");
  const bn = document.querySelector("#b-network");
  bc.textContent = tab?.consoleCount ? String(tab.consoleCount) : "";
  bc.classList.toggle("err", Boolean(tab?.errorCount));
  bn.textContent = tab?.networkErrorCount ? String(tab.networkErrorCount) : "";
  bn.classList.toggle("err", Boolean(tab?.networkErrorCount));
  if (panel.hidden || !tab) return;
  if (current === "console" && tab.consoleCount !== seen.console) void refresh();
  if (current === "network" && tab.networkErrorCount !== seen.network) void refresh();
  if (current === "limits") void refresh();
}

export function onSettled(id) {
  if (id === state.activeId && current === "view") void refresh();
}

function button(label, handler, className) {
  const b = el("button", className, label);
  b.addEventListener("click", handler);
  return b;
}

async function renderView(root, tab) {
  const view = await api.agentView(tab.id);
  lastView = view;
  stTokens.textContent = `${view.estimatedTokens} tokens · ${view.cache.hit ? "cache hit" : "fresh"}`;
  root.replaceChildren();
  const intro = el("div", "intro");
  intro.append(
    el("b", "", "AGENT"),
    document.createTextNode("AI assistants (e.g. Claude Code) plug into this browser and read the page as the list below — no screenshots. Each @ref is something they can click. You can click them too."),
  );
  root.append(intro);
  const bar = el("div", "row");
  bar.append(
    button("Refresh", () => refresh()),
    button(showRaw ? "Structured" : "Markdown", () => { showRaw = !showRaw; void refresh(); }),
    el("span", "meta", `${view.nodes.length} nodes · ${view.estimatedTokens} tok`),
  );
  root.append(bar);
  if (showRaw) {
    root.append(el("pre", "raw", view.markdown));
    return;
  }
  const refs = view.nodes.filter((n) => n.ref.startsWith("@"));
  if (refs.length === 0) {
    root.append(el("div", "empty", "No interactive elements on this page."));
    return;
  }
  const list = el("ul", "refs");
  const danger = /delete|remove|purge|destroy|drop|terminate|revoke|billing|transfer|reset/iu;
  for (const node of refs) {
    const li = el("li", `ref${danger.test(node.name) ? " destructive" : ""}`);
    li.append(
      el("code", "", node.ref),
      el("span", "", node.name || `(${node.role})`),
      button("Click", async () => {
        const r = await guarded(() => api.clickRef(tab.id, node.ref));
        if (r) say(`${node.ref} → ${r.status}${r.reason ? ` · ${r.reason}` : ""}`);
        setTimeout(refresh, 350);
      }),
    );
    list.append(li);
  }
  root.append(list);
}

function logRow(kind, label, text, sub) {
  const row = el("div", `log ${kind}`);
  row.append(el("b", "", label), el("span", "", text));
  if (sub) row.append(el("small", "", sub));
  return row;
}

async function renderConsole(root, tab) {
  const records = await api.consoleRecords(tab.id);
  seen.console = records.length;
  root.replaceChildren();
  root.append(Object.assign(el("div", "row"), {}));
  root.firstChild.append(
    button("Clear", async () => { await api.clearLogs(tab.id); void refresh(); }),
    el("span", "meta", `${records.length} records`),
  );
  if (records.length === 0) root.append(el("div", "empty", "No console output."));
  for (const r of [...records].reverse()) {
    root.append(logRow(r.level, r.level, r.text, r.stackTrace[0]));
  }
}

async function renderNetwork(root, tab) {
  const records = await api.networkErrors(tab.id);
  seen.network = records.length;
  root.replaceChildren();
  const bar = el("div", "row");
  bar.append(
    button("Clear", async () => { await api.clearLogs(tab.id); void refresh(); }),
    el("span", "meta", `${records.length} failures`),
  );
  root.append(bar);
  if (records.length === 0) root.append(el("div", "empty", "No failed requests."));
  for (const r of [...records].reverse()) {
    root.append(logRow("fail", String(r.status ?? "FAIL"), `${r.method} ${r.url}`, r.failure ?? r.resourceType ?? ""));
  }
}

function stat(label, value, limit) {
  const box = el("div", "stat");
  const top = el("div", "top");
  top.append(el("span", "", label), el("b", "", `${value} / ${limit}`));
  const bar = el("div", "bar");
  const fill = el("i", value > limit ? "hot" : "");
  fill.style.width = `${Math.min(100, (value / limit) * 100)}%`;
  bar.append(fill);
  box.append(top, bar);
  return box;
}

function section(title, hint) {
  const box = el("div", "diag");
  box.append(el("h3", "", title));
  if (hint) box.append(el("p", "hint", hint));
  return box;
}

function findingRow(selector, tag, detail) {
  const li = el("li", "finding");
  const top = el("div", "finding-top");
  top.append(el("code", "", selector));
  if (selector && !selector.startsWith("(")) {
    const go = el("button", "src-link", "Source ↗");
    go.type = "button";
    go.title = "Open this element's source in the Code editor";
    go.addEventListener("click", () => window.dispatchEvent(new CustomEvent("ab:open-source", { detail: { selector } })));
    top.append(go);
  }
  if (tag) top.append(el("em", "", tag));
  li.append(top);
  if (detail) li.append(el("span", "", detail));
  return li;
}

function adviceList(items) {
  const ul = el("ul", "advice");
  for (const a of items) ul.append(el("li", "", a));
  return ul;
}

function metric(label, value, hot) {
  const m = el("div", `metric${hot ? " hot" : ""}`);
  m.append(el("b", "", String(value)), el("span", "", label));
  return m;
}

/** Last profile per tab, so a live refresh of the pane does not throw the numbers away. */
const profiles = new Map();

function renderProfile(p) {
  const box = section("Render profile", `Sampled ${(p.windowMs / 1000).toFixed(1)}s`);
  const grid = el("div", "metrics");
  grid.append(
    metric("layouts / s", p.layout.layoutsPerSec, p.layout.layoutsPerSec > 30),
    metric("style recalcs / s", p.layout.styleRecalcsPerSec, p.layout.styleRecalcsPerSec > 60),
    metric("CLS", p.layoutShifts.cls.toFixed(3), p.layoutShifts.cls > 0.1),
    metric("paints", p.repaint.totalPaints, false),
  );
  box.append(grid);
  if (p.repaint.hotspots.length) {
    const ul = el("ul", "findings");
    for (const h of p.repaint.hotspots.slice(0, 6)) ul.append(findingRow(h.selector, `${h.paintsPerSec}/s`, `${h.paints} paints in the window`));
    box.append(el("h4", "", "Repaint hotspots"), ul);
  }
  if (p.layoutShifts.topOffenders.length) {
    const ul = el("ul", "findings");
    for (const o of p.layoutShifts.topOffenders.slice(0, 4)) ul.append(findingRow(o.selector, o.value.toFixed(3), `${o.count} shift${o.count === 1 ? "" : "s"}`));
    box.append(el("h4", "", "Layout shift offenders"), ul);
  }
  box.append(p.advice.length ? adviceList(p.advice) : el("p", "ok", "Nothing to fix in this window."));
  return box;
}

async function renderDom(root, tab) {
  if (root.contains(document.activeElement) && document.activeElement.tagName === "BUTTON") return;
  const r = await api.analyzeDomComplexity(tab.id);
  root.replaceChildren();
  const bar = el("div", "row");
  const profileBtn = button("Profile Render (2s)", async () => {
    profileBtn.disabled = true;
    profileBtn.textContent = "Profiling… interact with the page";
    const p = await guarded(() => api.profileRendering(tab.id, 2000));
    if (p) profiles.set(tab.id, p);
    void refresh();
  }, "solid");
  bar.append(button("Analyze", () => refresh()), profileBtn);
  root.append(bar);
  root.append(
    stat("DOM nodes", r.nodeCount, 1500),
    stat("Max nesting depth", r.maxDepth, 32),
    stat("Shadows & filters", r.heavyShadowCount, 20),
  );
  if (r.warnings.length === 0 && r.heavyElements.length === 0 && r.largeSubtrees.length === 0) {
    root.append(el("p", "ok", "Within all performance thresholds."));
  } else if (r.warnings.length) {
    const ul = el("ul", "warn-list");
    for (const w of r.warnings) ul.append(el("li", "", w));
    root.append(ul);
  }
  if (r.heavyElements.length) {
    const box = section("Heavy elements", "Costly to paint or composite");
    const ul = el("ul", "findings");
    for (const h of r.heavyElements.slice(0, 8)) ul.append(findingRow(h.selector, `score ${h.score}`, h.reasons.join(" · ")));
    box.append(ul);
    root.append(box);
  }
  if (r.largeSubtrees.length) {
    const box = section("Large subtrees", "Containers holding a lot of DOM");
    const ul = el("ul", "findings");
    for (const s of r.largeSubtrees.slice(0, 6)) ul.append(findingRow(s.selector, s.display, `${s.descendants} descendants`));
    box.append(ul);
    root.append(box);
  }
  if (r.advice.length) {
    const box = section("What to fix");
    box.append(adviceList(r.advice));
    root.append(box);
  }
  const p = profiles.get(tab.id);
  if (p) root.append(renderProfile(p));
}

async function renderBugpack(root, tab) {
  const pack = await api.latestBugpack(tab.id);
  root.replaceChildren();
  const bar = el("div", "row");
  bar.append(
    button("Refresh", () => refresh()),
    button("Copy report", async () => {
      const md = await guarded(() => api.bugReport(tab.id));
      if (md) { await api.copy(md); say("Bug report copied (markdown, secrets redacted)"); }
    }, "solid"),
    button("Save report .md", async () => {
      const r = await guarded(() => api.exportReport(tab.id));
      if (r?.saved) say(`Report saved to ${r.path}`);
    }),
    button("Export JSON", async () => {
      const r = await guarded(() => api.exportBugpack(tab.id));
      if (r?.saved) say(`Bugpack saved to ${r.path}`);
    }),
  );
  root.append(bar);
  if (!pack) {
    root.append(el("div", "empty", "No bugpack yet. One is sealed after every agent click."));
    return;
  }
  root.append(
    el("div", "meta", `${pack.interaction.status.toUpperCase()} · "${pack.interaction.label}"`),
    el("div", "meta", `sha256 ${pack.canonicalSha256.slice(0, 24)}…`),
    el("pre", "raw", JSON.stringify(pack, null, 2)),
  );
}

async function renderLimits(root, tab) {
  if (root.contains(document.activeElement)) return;
  root.replaceChildren();
  const memory = el("div", "field");
  memory.append(el("label", "", "MEMORY BUDGET (JS HEAP)"));
  const select = el("select");
  const presets = new Set([256, 512, 1024, 2048, 4096]);
  presets.add(Math.round(tab.memoryLimitBytes / 1048576));
  for (const m of [...presets].sort((a, b) => a - b)) {
    const o = el("option", "", m >= 1024 ? `${m / 1024} GB` : `${m} MB`);
    o.value = String(m * 1048576);
    select.append(o);
  }
  select.value = String(tab.memoryLimitBytes);
  select.addEventListener("change", () => guarded(() => api.setMemoryLimit(tab.id, Number(select.value))));
  memory.append(select, el("p", "hint", `The tab is paused when the JS heap reaches 92% of this budget.`));

  const presetField = el("div", "field");
  presetField.append(el("label", "", "WORKSPACE PRESET"));
  const presetRow = el("div", "row");
  for (const [id, label, hint] of [
    ["strict-mobile", "Strict Mobile", "256 MB · 4× CPU"],
    ["balanced", "Balanced", "512 MB · 1×"],
    ["heavy-sandbox", "Heavy Sandbox", "2 GB · 1×"],
  ]) {
    const b = button(label, () => guarded(() => api.applyPreset(tab.id, id)));
    b.title = hint;
    b.setAttribute("aria-pressed", String(tab.preset === id));
    presetRow.append(b);
  }
  presetField.append(presetRow, el("p", "hint", tab.preset ? "Preset active." : "Custom limits (no preset matches)."));

  const usage = el("div", "field");
  usage.append(el("label", "", "MEMORY NOW"));
  const heapPct = tab.memoryLimitBytes ? Math.round(((tab.jsHeapUsedBytes ?? 0) / tab.memoryLimitBytes) * 100) : 0;
  usage.append(
    el("p", "hint", `JS heap (V8): ${mb(tab.jsHeapUsedBytes)} of ${mb(tab.memoryLimitBytes)} budget · ${heapPct}%`),
    el("p", "hint", `OS process (renderer RSS): ${mb(tab.rssBytes)} · warns above ${mb(tab.rssWarnBytes)}`),
    el("p", `hint${tab.memoryLevel === "ok" ? "" : " warn"}`, tab.memoryNote ? `⚠ ${tab.memoryNote}` : "No memory warnings."),
    el("p", "hint", "OS figure covers this tab's main renderer process; cross-origin iframes (ads, embeds) run in separate processes and are not included."),
  );

  const cpu = el("div", "field");
  const label = el("label", "", `CPU THROTTLE · ${tab.cpuLimitPercent}×`);
  const range = el("input");
  range.type = "range"; range.min = "1"; range.max = "10"; range.step = "1";
  range.value = String(tab.cpuLimitPercent);
  range.addEventListener("input", () => { label.textContent = `CPU THROTTLE · ${range.value}×`; });
  range.addEventListener("change", () => guarded(() => api.setCpuLimit(tab.id, Number(range.value))));
  cpu.append(label, range, el("p", "hint", "1× desktop · 4× mid phone · 6× budget phone."));

  const actions = el("div", "row");
  actions.append(
    button("Freeze tab", () => guarded(() => api.hibernate(tab.id))),
    button("Dump heap", async () => {
      const r = await guarded(() => api.dumpHeap(tab.id));
      if (r) say(`Heap snapshot → ${r.path}`);
    }),
  );
  if (tab.state === "PAUSED") {
    actions.append(button("Resume tab", () => guarded(() => api.resume(tab.id)), "solid"));
  }
  const caps = tab.platformCapabilities;
  const enforce = el("div", "field");
  enforce.append(el("label", "", "WHO ENFORCES THESE LIMITS"));
  const row = (name, os, cdp) => el("p", `hint${os ? "" : ""}`, `${name}: ${os ? "OS-enforced (Windows Job Object)" : "CDP-enforced in the browser"}${cdp}`);
  enforce.append(
    row("Memory", tab.osEnforced.memory, tab.osEnforced.memory ? " + CDP heap budget" : " (JS heap budget, pauses the tab at 92%)"),
    row("CPU", tab.osEnforced.cpu, tab.osEnforced.cpu ? " + CDP throttle" : " (CDP throttle, slows script execution)"),
    el("p", `hint${tab.osEnforced.reason ? " warn" : ""}`, tab.osEnforced.reason ?? caps.notes[0] ?? ""),
  );
  root.append(presetField, memory, usage, cpu, enforce, actions, el("p", "hint", `Partition ${tab.partition} · state ${tab.state}`));
}

export function currentPane() { return current; }
export function lastAgentView() { return lastView; }


function cmdBlock(text) {
  const wrap = el("div", "cmd");
  const copy = el("button", "", "Copy");
  copy.addEventListener("click", async () => {
    await api.copy(text);
    copy.textContent = "Copied!";
    setTimeout(() => { copy.textContent = "Copy"; }, 1200);
  });
  wrap.append(el("code", "", text), copy);
  return wrap;
}

export function agentStatus(info) {
  const a = info.agent;
  const name = a?.agent ?? null;
  if (!a || a.state === "none") return { on: false, text: "No agent connected yet. Pick one below and press Launch." };
  if (a.state === "launching") return { on: false, text: `Starting ${name ?? "agent"}… waiting for it to connect` };
  const who = name ?? (a.clients.length ? a.clients.join(", ") : "");
  const tag = who ? ` (${who})` : "";
  return a.state === "working"
    ? { on: true, text: `Agent working${tag} · ${a.tool}` }
    : { on: true, text: `Agent connected${tag}` };
}

async function renderConnect(root) {
  const [info, reg] = await Promise.all([api.connectInfo(), loadAgents()]);
  if (root.contains(document.activeElement)) return;
  root.replaceChildren();
  const status = agentStatus(info);
  const live = el("div", `live${status.on ? " on" : ""}`);
  live.append(el("i"), el("span", "", status.text));
  const intro = el("div", "intro");
  intro.append(
    el("b", "", "NOTE"),
    document.createTextNode("Run any coding agent in the terminal at the bottom of this window (⌃`). It then drives the tabs above while you watch. Claude Code, Codex, Gemini CLI, Aider, OpenCode and your own commands all work."),
  );
  const steps = el("ol", "steps");
  const s1 = el("li");
  s1.append(document.createTextNode("Keep this browser open. Open the page you want the AI to work on (or let it open one)."));
  const s2 = el("li");
  const select = el("select", "agent-select");
  fillAgentSelect(select, reg.agents);
  select.setAttribute("aria-label", "Agent");
  const launchRow = el("div", "cmd launch-row");
  const launchBtn = el("button", "solid", "▶ Launch");
  launchBtn.addEventListener("click", () => void launchAgentInTerminal(select.value));
  launchRow.append(select, launchBtn);
  s2.append(
    document.createTextNode("Pick an agent and launch it in the terminal built into this browser. It opens inside this project:"),
    launchRow,
    el("p", "hint", `Custom agents and endpoints live in ${reg.file} (private to you). Bring-your-own-key agents read their key from your environment, never from this app.`),
    buildAgentForm(reg, () => void refresh()),
  );
  const s3 = el("li");
  s3.append(document.createTextNode("Or connect an agent running anywhere else, once (one line each):"));
  for (const m of reg.mcp) {
    s3.append(el("p", "hint mcp-label", m.name), cmdBlock(m.command));
    if (m.note) s3.append(el("p", "hint", m.note));
  }
  s3.append(
    el("p", "hint", "Agent inside WSL2 or a container? Set AGENT_BROWSER_URL and AGENT_BROWSER_TOKEN_PATH (and AGENT_BROWSER_ALLOWED_HOSTS on this machine) to reach this browser."),
  );
  const s4 = el("li");
  s4.append(
    document.createTextNode("Type your task, for example:"),
    cmdBlock("Open localhost:3000 in the browser and list the console errors."),
    cmdBlock("Go to example.com, find the sign-in link and click it, then summarise the page."),
  );
  const s5 = el("li", "", "Watch it work: tabs appear, View lists what it reads, Console/Network fill up. If it tries to Delete or pay for something, a red box stops it and asks you. You get a ping when it finishes or needs you.");
  steps.append(s1, s2, s3, s4, s5);
  const scripts = await api.scriptsState();
  const toggle = el("label", "toggle-row");
  const box = el("input");
  box.type = "checkbox";
  box.checked = scripts.enabled;
  box.addEventListener("change", async () => {
    box.checked = await api.setScriptsEnabled(box.checked);
    say(box.checked ? "Agents may run page scripts (no per-script approval)" : "Agent page scripts off");
  });
  toggle.append(box, el("span", "", "Allow agents to run page scripts (for fast game bots). Stays on across launches while ticked; scripts run without a prompt."));
  root.append(live, intro, steps, toggle);
}
