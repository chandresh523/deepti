import { el, say } from "./state.js";
import { DEFAULT_RATIO, clampRatio, ratioFromPointer, splitStage } from "./studioGeometry.js";
import { syncViewport } from "./viewport.js";
import { studioRoot } from "./studio.js";
import { editorCommands, editorRoot } from "./editor.js";
import { graphRoot } from "./graph.js";
import { flowsCommands, flowsRoot } from "./flows.js";

const $ = (s) => document.querySelector(s);
const KEY = { ws: "ab.workspace", ratio: "ab.studio.ratio", dock: "ab.studio.dock" };
const stage = $("#stage");
const rail = $("#rail");
const pane = $("#studio-pane");
const splitter = $("#splitter");
const body = $("#sp-body");
const agentPanel = $("#agent-panel");

const WORKSPACES = {
  browser: { title: "Browser" },
  studio: { eyebrow: "PROJECT · TIME MACHINE", title: "Studio" },
  code: { eyebrow: "CODE · MONACO", title: "Code" },
  graph: { eyebrow: "GRAPH · PROJECT MAP", title: "Graph" },
  flows: { eyebrow: "FLOWS · RECORD & REPLAY", title: "Flows" },
};

let workspace = WORKSPACES[localStorage.getItem(KEY.ws)] ? localStorage.getItem(KEY.ws) : "browser";
let dock = localStorage.getItem(KEY.dock) === "left" ? "left" : "right";
let ratio = clampRatio(Number(localStorage.getItem(KEY.ratio)) || DEFAULT_RATIO, 2000);
let lastSplit = workspace === "browser" ? "studio" : workspace;
let maximized = false; // the studio pane fills the whole stage; the browser steps aside until it is shrunk back

const agentWidth = () => (agentPanel.hidden ? 0 : agentPanel.offsetWidth);

function placeholder(def) {
  const card = el("div", "sp-card sp-soon");
  const status = el("div", "sp-status");
  status.append(el("b", "", "NOT BUILT YET"), el("span", "", `PLANNED · ${def.wave}`));
  const list = el("ul", "sp-list");
  for (const item of def.items) list.append(el("li", "", item));
  card.append(status, el("h3", "", def.title), el("p", "", def.text), el("div", "sp-sub", "WHAT WILL LIVE HERE"), list,
    el("p", "sp-fine", "This slot is reserved. The browser and Studio keep working beside it."));
  return card;
}

function fillBody() {
  const def = WORKSPACES[workspace];
  $("#sp-eyebrow").textContent = def.eyebrow ?? "";
  $("#sp-title").textContent = def.title;
  body.replaceChildren(workspace === "studio" ? studioRoot() : workspace === "code" ? editorRoot() : workspace === "graph" ? graphRoot() : workspace === "flows" ? flowsRoot() : placeholder(def));
}

function layout() {
  const split = workspace !== "browser";
  stage.dataset.workspace = workspace;
  stage.dataset.dock = dock;
  pane.hidden = !split;
  if (!split) maximized = false;
  stage.classList.toggle("studio-max", split && maximized);
  const mx = $("#sp-max");
  mx.setAttribute("aria-pressed", String(maximized)); mx.title = mx.ariaLabel = maximized ? "Shrink back" : "Expand to full screen";
  mx.querySelector("use").setAttribute("href", maximized ? "#i-shrink" : "#i-expand");
  splitter.hidden = !split;
  for (const b of rail.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.ws === workspace));
  if (split) {
    const g = splitStage({ stageWidth: stage.clientWidth, workspace: "studio", ratio, dock, agentWidth: agentWidth() });
    pane.style.width = `${g.studio}px`;
    splitter.setAttribute("aria-valuenow", String(Math.round(g.ratio * 100)));
    splitter.setAttribute("aria-valuemin", "20");
    splitter.setAttribute("aria-valuemax", "80");
  } else pane.style.width = "";
  $("#sp-full").title = "Full browser";
  syncViewport();
}

export function setWorkspace(name) {
  if (!WORKSPACES[name]) return;
  workspace = name;
  if (name !== "browser") lastSplit = name;
  localStorage.setItem(KEY.ws, name);
  if (name !== "browser") fillBody();
  layout();
  window.dispatchEvent(new CustomEvent("ab:workspace", { detail: name }));
}

export function swapSides() {
  dock = dock === "right" ? "left" : "right";
  localStorage.setItem(KEY.dock, dock);
  layout();
  say(dock === "right" ? "Studio on the left, browser on the right" : "Browser on the left, studio on the right");
}

export function toggleMaximized(next = !maximized) {
  if (workspace === "browser") return;
  maximized = next;
  layout();
  say(maximized ? "Full screen. Press Escape to shrink back" : "Back to the split view");
}

export function toggleFullBrowser() {
  setWorkspace(workspace === "browser" ? lastSplit : "browser");
}

function setRatio(next, persist) {
  const total = Math.max(1, stage.clientWidth - 56 - agentWidth() - 10);
  ratio = clampRatio(next, total);
  layout();
  if (persist) localStorage.setItem(KEY.ratio, String(ratio));
}

function wireSplitter() {
  splitter.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    stage.classList.add("resizing");
    const left = stage.getBoundingClientRect().left;
    const move = (e) => setRatio(ratioFromPointer({ pointerX: e.clientX - left, stageWidth: stage.clientWidth, dock, agentWidth: agentWidth() }), false);
    const up = () => {
      splitter.removeEventListener("pointermove", move);
      splitter.removeEventListener("pointerup", up);
      splitter.removeEventListener("pointercancel", up);
      stage.classList.remove("resizing");
      localStorage.setItem(KEY.ratio, String(ratio));
      syncViewport();
    };
    splitter.addEventListener("pointermove", move);
    splitter.addEventListener("pointerup", up);
    splitter.addEventListener("pointercancel", up);
  });
  splitter.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.08 : 0.02;
    const grow = (dock === "right" ? 1 : -1);
    if (e.key === "ArrowRight") setRatio(ratio + step * grow, true);
    else if (e.key === "ArrowLeft") setRatio(ratio - step * grow, true);
    else if (e.key === "Home") setRatio(0, true);
    else if (e.key === "End") setRatio(1, true);
    else if (e.key === "Enter") setRatio(DEFAULT_RATIO, true);
    else return;
    e.preventDefault();
  });
  splitter.addEventListener("dblclick", () => setRatio(DEFAULT_RATIO, true));
}

export const workspaceCommands = [
  ["Workspace: Browser", "", () => setWorkspace("browser")],
  ["Workspace: Studio", "", () => setWorkspace("studio")],
  ["Workspace: Code", "", () => setWorkspace("code")],
  ...editorCommands,
  ...flowsCommands(),
  ["Workspace: Graph", "", () => setWorkspace("graph")],
  ["Workspace: Workflows", "", () => setWorkspace("flows")],
  ["Studio: swap sides", "", () => { if (workspace !== "browser") swapSides(); else setWorkspace(lastSplit); }],
  ["Toggle full browser", "", () => toggleFullBrowser()],
  ["Studio: expand or shrink full screen", "", () => toggleMaximized()],
];

export function initWorkspace() {
  rail.addEventListener("click", (e) => {
    const name = e.target.closest("button")?.dataset.ws;
    if (name) setWorkspace(name);
  });
  $("#sp-swap").addEventListener("click", swapSides);
  $("#sp-max").addEventListener("click", () => toggleMaximized());
  window.addEventListener("keydown", (e) => { if (e.key === "Escape" && maximized && !document.querySelector("dialog[open]") && !e.defaultPrevented) toggleMaximized(false); });
  $("#sp-full").addEventListener("click", toggleFullBrowser);
  wireSplitter();
  window.addEventListener("ab:set-workspace", (e) => { if (e.detail !== workspace) setWorkspace(e.detail); });
  const resize = new ResizeObserver(() => { if (workspace !== "browser") layout(); });
  resize.observe(stage);
  resize.observe(agentPanel);
  if (workspace !== "browser") fillBody();
  layout();
}
