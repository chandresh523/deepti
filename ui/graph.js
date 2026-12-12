import { api, el, guarded, say } from "./state.js";
import { GROUPS, SHAPES, layoutGraph } from "./graphLayout.js";

/**
 * The Graph workspace: your project's knowledge graph as an explorer. Files, symbols, routes and env names from the
 * code, plus pages, failed requests and research notes from the browser. Double-click a file or symbol to open it.
 */
const W = 900; const H = 640;
const SVG = "http://www.w3.org/2000/svg";
const S = { groups: new Set(GROUPS.map((g) => g.id)), q: "", data: null, pos: new Map(), selected: null, view: { x: 0, y: 0, w: W, h: H }, sig: "" };
let root = null; let ui = null; let timer = 0;

const svg = (tag, attrs = {}, text) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
};

function shape(type, n) {
  const kind = SHAPES[type] ?? "dot";
  const g = svg("g", { class: `gn t-${type}` });
  if (kind === "rect") g.append(svg("rect", { x: -26, y: -11, width: 52, height: 22 }));
  else if (kind === "diamond") g.append(svg("polygon", { points: "0,-15 20,0 0,15 -20,0" }));
  else if (kind === "pill") g.append(svg("rect", { x: -26, y: -10, width: 52, height: 20, rx: 10 }));
  else if (kind === "tri") g.append(svg("polygon", { points: "0,-14 15,11 -15,11" }));
  else if (kind === "note") g.append(svg("circle", { r: 13 }));
  else if (kind === "hex") g.append(svg("polygon", { points: "-14,0 -7,-12 7,-12 14,0 7,12 -7,12" }));
  else g.append(svg("circle", { r: 7 }));
  return g;
}

function paint() {
  const { nodes, edges } = S.data;
  ui.svg.replaceChildren();
  const edgeLayer = svg("g", { class: "ge-layer" });
  const nodeLayer = svg("g");
  ui.svg.append(edgeLayer, nodeLayer);
  const hot = new Set(S.selected ? [S.selected] : []);
  for (const e of edges) if (e.from === S.selected) hot.add(e.to); else if (e.to === S.selected) hot.add(e.from);
  for (const e of edges) {
    const a = S.pos.get(e.from); const b = S.pos.get(e.to);
    if (!a || !b) continue;
    edgeLayer.append(svg("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `ge e-${e.type}${S.selected && (e.from === S.selected || e.to === S.selected) ? " hot" : ""}` }));
  }
  for (const n of nodes) {
    const p = S.pos.get(n.id);
    if (!p) continue;
    const g = shape(n.type, n);
    g.setAttribute("transform", `translate(${p.x} ${p.y})`);
    if (n.id === S.selected) g.classList.add("sel");
    if (S.selected && !hot.has(n.id)) g.classList.add("dim");
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    g.setAttribute("aria-label", `${n.type}: ${n.label}`);
    const label = svg("text", { y: n.type === "File" || n.type === "BrowserRoute" ? 24 : 26, "text-anchor": "middle" }, n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label);
    g.append(label, svg("title", {}, `${n.type}: ${n.label}${n.path ? `\n${n.path}${n.line ? `:${n.line}` : ""}` : ""}`));
    g.addEventListener("click", (ev) => { ev.stopPropagation(); void select(n.id); });
    g.addEventListener("dblclick", (ev) => { ev.stopPropagation(); open(n); });
    g.addEventListener("keydown", (ev) => { if (ev.key === "Enter") void select(n.id); else if (ev.key.toLowerCase() === "o") open(n); });
    nodeLayer.append(g);
  }
  applyView();
}

function applyView() { const v = S.view; ui.svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`); }

function open(n) {
  if (!n.path) { say(n.type === "EnvVar" ? "Environment variable names are shown, never their values" : "Nothing to open for this node"); return; }
  window.dispatchEvent(new CustomEvent("ab:open-file", { detail: { path: n.path, line: n.line ?? 1, column: 1 } }));
}

async function select(id) {
  S.selected = id;
  paint();
  const r = await guarded(() => api.graphNode(id, 1));
  if (!r || S.selected !== id) return;
  const { node, nodes, edges } = r;
  ui.detail.replaceChildren();
  if (!node) return;
  const head = el("div", "gr-head");
  head.append(el("b", "", node.label), el("em", "", node.type));
  ui.detail.append(head);
  if (node.path) ui.detail.append(el("div", "gr-path", `${node.path}${node.line ? `:${node.line}` : ""}`));
  if (node.type === "ResearchNote") {
    ui.detail.append(el("p", "gr-note", String(node.meta?.summary ?? "")), el("div", "gr-path", `${node.meta?.url || "no link"} · from the web, untrusted`));
  } else if (node.meta && node.type !== "File" && node.type !== "Symbol" && node.type !== "ApiRoute") {
    ui.detail.append(el("div", "gr-path", Object.entries(node.meta).filter(([k]) => k !== "at").map(([k, v]) => `${k}: ${v}`).join(" · ")));
  }
  const row = el("div", "gr-actions");
  if (node.path) { const b = el("button", "ed-btn", "Open in editor"); b.type = "button"; b.addEventListener("click", () => open(node)); row.append(b); }
  ui.detail.append(row);
  const byId = new Map(nodes.map((x) => [x.id, x]));
  const list = el("ul", "gr-links");
  for (const e of edges) {
    const other = e.from === id ? byId.get(e.to) : e.to === id ? byId.get(e.from) : null;
    if (!other) continue;
    const li = el("li");
    const b = el("button", "gr-link");
    b.type = "button";
    b.append(el("i", "", e.from === id ? `${e.type} →` : `← ${e.type}`), el("span", "", `${other.label}`), el("em", "", other.type));
    b.addEventListener("click", () => void select(other.id));
    li.append(b);
    list.append(li);
  }
  ui.detail.append(list.children.length ? list : el("p", "ed-fine", "No connections."));
}

async function load(refresh) {
  ui.status.textContent = refresh ? "Indexing…" : "Loading…";
  if (refresh !== undefined) { const stats = await guarded(() => api.graphIndex(refresh)); if (!stats) { ui.status.textContent = "Open a project in Studio to see its graph."; S.data = null; ui.svg.replaceChildren(); return; } }
  const types = GROUPS.filter((g) => S.groups.has(g.id)).flatMap((g) => g.types);
  const r = await guarded(() => api.graphQuery({ q: S.q, types, limit: 250 }));
  if (!r) return;
  S.data = r;
  const sig = `${r.nodes.map((n) => n.id).join("|")}#${r.edges.length}`;
  if (sig !== S.sig) { S.sig = sig; S.pos = layoutGraph(r.nodes, r.edges, { width: W, height: H }); S.view = { x: 0, y: 0, w: W, h: H }; }
  if (S.selected && !r.nodes.some((n) => n.id === S.selected)) S.selected = null;
  const st = r.stats;
  const parts = Object.entries(st.byType).map(([t, c]) => `${c} ${t}`).join(" · ");
  ui.status.textContent = `${st.nodes} nodes · ${st.edges} links${r.truncated ? " · showing the most connected" : ""}${st.truncated ? " · large project, partly indexed" : ""}${parts ? `\n${parts}` : ""}`;
  ui.empty.hidden = r.nodes.length > 0;
  paint();
}

function build() {
  root = el("div", "gr");
  ui = { svg: svg("svg", { class: "gr-svg", role: "img", "aria-label": "Project knowledge graph", preserveAspectRatio: "xMidYMid meet" }), status: el("p", "gr-status", ""), detail: el("div", "gr-detail"), empty: el("div", "gr-empty") };
  const bar = el("div", "gr-bar");
  const q = el("input", "ed-input"); q.type = "search"; q.placeholder = "Search files, routes, errors…"; q.setAttribute("aria-label", "Search the graph"); q.maxLength = 200;
  let t = 0;
  q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { S.q = q.value; void load(); }, 200); });
  const refresh = el("button", "ed-btn", "Re-index"); refresh.type = "button"; refresh.title = "Scan the project again and pick up what the browser has seen";
  refresh.addEventListener("click", () => void load(true));
  bar.append(q, refresh);
  const chips = el("div", "gr-chips");
  for (const g of GROUPS) {
    const b = el("button", "gr-chip", g.label); b.type = "button"; b.setAttribute("aria-pressed", "true");
    b.addEventListener("click", () => { if (S.groups.has(g.id)) S.groups.delete(g.id); else S.groups.add(g.id); b.setAttribute("aria-pressed", String(S.groups.has(g.id))); void load(); });
    chips.append(b);
  }
  ui.empty.append(el("h3", "", "Nothing to show"), el("p", "", "Open a project in Studio, then press Re-index. Try loosening the filters or the search."));
  ui.empty.hidden = true;
  const stage = el("div", "gr-stage");
  stage.append(ui.svg, ui.empty);
  root.append(bar, chips, ui.status, stage, ui.detail);
  ui.svg.addEventListener("click", () => { if (S.selected) { S.selected = null; ui.detail.replaceChildren(); paint(); } });
  ui.svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const f = e.deltaY > 0 ? 1.12 : 1 / 1.12;
    const rect = ui.svg.getBoundingClientRect();
    const v = S.view; const w = Math.min(W * 4, Math.max(W / 6, v.w * f)); const h = w * (H / W);
    const mx = v.x + ((e.clientX - rect.left) / rect.width) * v.w; const my = v.y + ((e.clientY - rect.top) / rect.height) * v.h;
    S.view = { x: mx - ((mx - v.x) / v.w) * w, y: my - ((my - v.y) / v.h) * h, w, h };
    applyView();
  }, { passive: false });
  ui.svg.addEventListener("pointerdown", (e) => {
    if (e.target !== ui.svg) return;
    const start = { x: e.clientX, y: e.clientY, v: { ...S.view } };
    ui.svg.setPointerCapture(e.pointerId);
    const move = (m) => { const rect = ui.svg.getBoundingClientRect(); S.view = { ...start.v, x: start.v.x - ((m.clientX - start.x) / rect.width) * start.v.w, y: start.v.y - ((m.clientY - start.y) / rect.height) * start.v.h }; applyView(); };
    const up = () => { ui.svg.removeEventListener("pointermove", move); ui.svg.removeEventListener("pointerup", up); };
    ui.svg.addEventListener("pointermove", move); ui.svg.addEventListener("pointerup", up);
  });
}

/** The pane's content, built once and kept alive. */
export function graphRoot() {
  if (!root) { build(); window.addEventListener("ab:project", () => { S.sig = ""; if (root.isConnected) void load(true); }); }
  void load(true);
  clearInterval(timer);
  return root;
}
