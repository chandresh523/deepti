import { api, el, guarded, say } from "./state.js";
import { GROUPS } from "./graphLayout.js";
import { createSim } from "./graphSim.js";

/**
 * The Graph workspace: your project's knowledge graph as an explorer. Files, symbols, routes and env names from the
 * code, plus pages, failed requests and research notes from the browser. Double-click a file or symbol to open it.
 */
const W = 900; const H = 640;
const SVG = "http://www.w3.org/2000/svg";
const S = { groups: new Set(GROUPS.map((g) => g.id)), q: "", data: null, selected: null, hover: null, view: { x: 0, y: 0, w: W, h: H }, goal: null, fitW: W, touched: false, lod: new Set(), lodFrame: 0, sig: "", sim: null, els: null, pos: new Map() };
let root = null; let ui = null; let raf = 0; let poll = 0; let vraf = 0;
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const svg = (tag, attrs = {}, text) => {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
};

/** Build the SVG once per data change; the live loop then only moves things. */
function build_scene() {
  const { nodes, edges } = S.data;
  S.sim = createSim(nodes, edges, { width: W, height: H, prev: S.pos });
  const sim = S.sim;
  const edgeLayer = svg("g", { class: "ge-layer" }); const nodeLayer = svg("g"); const labelLayer = svg("g", { class: "gl-layer" });
  ui.svg.replaceChildren(edgeLayer, nodeLayer, labelLayer);
  const els = { lines: [], g: [], label: [], byId: new Map() };
  for (const l of sim.links) {
    const line = svg("line", { class: `ge e-${l.type}` });
    edgeLayer.append(line); els.lines.push(line);
  }
  nodes.forEach((n, i) => {
    const p = sim.nodes[i];
    const g = svg("g", { class: `gn t-${n.type}`, tabindex: 0, role: "button", "aria-label": `${n.type}: ${n.label}` });
    g.append(svg("circle", { class: "gn-hit", r: p.r + 3 }), svg("circle", { class: "gn-dot", r: p.r }), svg("title", {}, `${n.type}: ${n.label}${n.path ? `\n${n.path}${n.line ? `:${n.line}` : ""}` : ""}`));
    const label = svg("text", { class: "gl", "text-anchor": "middle", y: p.r + 11 }, n.label.length > 26 ? `${n.label.slice(0, 25)}…` : n.label);
    wireNode(g, n, p);
    nodeLayer.append(g); labelLayer.append(label);
    els.g.push(g); els.label.push(label); els.byId.set(n.id, i);
  });
  S.els = els;
  if (reduced()) sim.settle(400); else sim.settle(70);
  fit();
  draw(); applyFocus(); wake();
}

/** Dots and names keep one screen size at every zoom; only the space between them scales (semantic zoom). */
function scale() { return S.view.w / S.fitW; }
function drawNodes() {
  const { sim, els } = S;
  if (!sim || !els) return;
  const k = scale().toFixed(4);
  sim.nodes.forEach((p, i) => { const t = `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)}) scale(${k})`; els.g[i].setAttribute("transform", t); els.label[i].setAttribute("transform", t); });
}
function draw() {
  const { sim, els } = S;
  if (!sim || !els) return;
  sim.links.forEach((l, i) => { const a = sim.nodes[l.a]; const b = sim.nodes[l.b]; const e = els.lines[i]; e.setAttribute("x1", a.x); e.setAttribute("y1", a.y); e.setAttribute("x2", b.x); e.setAttribute("y2", b.y); });
  drawNodes();
  S.lodFrame += 1; if (S.lodFrame % 10 === 1) lod();
}

/** Pick which names fit: most-connected first, skipping any that would overlap one already shown or sit off-screen. */
function lod() {
  const { sim, els } = S;
  if (!sim || !els || !ui.svg.isConnected) return;
  const rect = ui.svg.getBoundingClientRect(); const m = ui.svg.getScreenCTM();
  if (!rect.width || !m) return;
  const next = new Set(); const boxes = [];
  const order = sim.nodes.map((p, i) => i).sort((x, y) => sim.nodes[y].deg - sim.nodes[x].deg);
  for (const i of order) {
    if (boxes.length >= 45) break;
    const p = sim.nodes[i];
    const sx = p.x * m.a + m.e - rect.left; const sy = p.y * m.d + m.f - rect.top;
    if (sx < 0 || sy < 0 || sx > rect.width || sy > rect.height) continue;
    const w = Math.min(26, els.label[i].textContent.length) * 5.5 + 8; const x0 = sx - w / 2; const y0 = sy + p.r + 1; const y1 = y0 + 14;
    if (boxes.some((b) => x0 < b[2] && x0 + w > b[0] && y0 < b[3] && y1 > b[1])) continue;
    boxes.push([x0, y0, x0 + w, y1]); next.add(i);
  }
  let changed = next.size !== S.lod.size; if (!changed) for (const i of next) if (!S.lod.has(i)) { changed = true; break; }
  if (changed) { S.lod = next; applyFocus(); }
}

function frame() {
  raf = 0;
  if (!root?.isConnected || !S.sim) return;
  if (document.hidden) { wake(); return; }
  S.sim.tick(); draw();
  if (!S.sim.asleep) raf = requestAnimationFrame(frame);
}
function wake() { if (!raf && S.sim && !S.sim.asleep && root?.isConnected) raf = requestAnimationFrame(frame); }

/** Dim everything but the hovered (or selected) node and its neighbours, and name only the nodes that matter. */
function applyFocus() {
  const { sim, els } = S;
  if (!sim || !els) return;
  const focus = S.hover ?? S.selected;
  const fi = focus ? els.byId.get(focus) : undefined;
  const near = new Set(fi === undefined ? [] : [fi]);
  if (fi !== undefined) for (const l of sim.links) { if (l.a === fi) near.add(l.b); else if (l.b === fi) near.add(l.a); }
  sim.nodes.forEach((p, i) => {
    const hot = near.has(i);
    els.g[i].classList.toggle("dim", fi !== undefined && !hot);
    els.g[i].classList.toggle("sel", focus !== null && sim.nodes[i].id === S.selected);
    els.label[i].classList.toggle("on", (hot && fi !== undefined) || (fi === undefined && S.lod.has(i)) || (fi !== undefined && hot));
    els.label[i].classList.toggle("dim", fi !== undefined && !hot);
  });
  sim.links.forEach((l, i) => { const on = fi !== undefined && (l.a === fi || l.b === fi); els.lines[i].classList.toggle("hot", on); els.lines[i].classList.toggle("dim", fi !== undefined && !on); });
}

function toWorld(ev) {
  const m = ui.svg.getScreenCTM();
  if (!m) return { x: 0, y: 0 };
  const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
  return { x: pt.x, y: pt.y };
}

function wireNode(g, n, p) {
  let drag = null;
  g.addEventListener("pointerenter", () => { if (!drag) { S.hover = n.id; applyFocus(); } });
  g.addEventListener("pointerleave", () => { if (S.hover === n.id) { S.hover = null; applyFocus(); } });
  g.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    drag = { sx: e.clientX, sy: e.clientY, moved: false };
    g.setPointerCapture(e.pointerId);
  });
  g.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
    drag.moved = true;
    const w = toWorld(e);
    p.fx = w.x; p.fy = w.y; S.sim.alphaTarget = 0.3; S.sim.reheat(0.3); wake(); g.classList.add("drag");
  });
  const end = (e) => {
    if (!drag) return;
    const moved = drag.moved; drag = null;
    try { g.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    p.fx = null; p.fy = null; S.sim.alphaTarget = 0; g.classList.remove("drag");
    if (moved) { g.dataset.dragged = "1"; setTimeout(() => delete g.dataset.dragged, 0); }
  };
  g.addEventListener("pointerup", end); g.addEventListener("pointercancel", end);
  g.addEventListener("click", (ev) => { ev.stopPropagation(); if (g.dataset.dragged) return; void select(n.id); });
  g.addEventListener("dblclick", (ev) => { ev.stopPropagation(); open(n); });
  g.addEventListener("keydown", (ev) => { if (ev.key === "Enter") void select(n.id); else if (ev.key.toLowerCase() === "o") open(n); });
}

/** Zoom/pan to show every node with a margin. */
function fit(animate = false) {
  if (animate) S.touched = false;
  const b = S.sim?.bounds(); if (!b) return;
  const m = 40; const bw = Math.max(80, b.x1 - b.x0 + m * 2); const bh = Math.max(60, b.y1 - b.y0 + m * 2);
  const rect = ui.svg.getBoundingClientRect(); const ratio = rect.width && rect.height ? rect.height / rect.width : H / W;
  let w = bw; let h = w * ratio; if (h < bh) { h = bh; w = h / ratio; }
  S.fitW = w;
  const to = { x: (b.x0 + b.x1) / 2 - w / 2, y: (b.y0 + b.y1) / 2 - h / 2, w, h };
  if (animate && !reduced()) { S.goal = to; glide(); } else { S.view = to; S.goal = null; applyView(); }
}

/** Ease the view toward S.goal; rapid wheel ticks keep moving the goal so zooming feels continuous. */
function glide() {
  if (vraf) return;
  const step = () => {
    vraf = 0;
    const g = S.goal; if (!g) return;
    const v = S.view; const k = 0.28;
    const next = { x: v.x + (g.x - v.x) * k, y: v.y + (g.y - v.y) * k, w: v.w + (g.w - v.w) * k, h: v.h + (g.h - v.h) * k };
    const done = Math.abs(g.w - next.w) < g.w * 0.0015 && Math.abs(g.x - next.x) < g.w * 0.0015 && Math.abs(g.y - next.y) < g.w * 0.0015;
    S.view = done ? { ...g } : next; if (done) S.goal = null;
    applyView(); labelState();
    if (!done) vraf = requestAnimationFrame(step);
  };
  vraf = requestAnimationFrame(step);
}

/** Zoom by `factor` (>1 zooms out) keeping the point under (fx, fy) — fractions of the stage — fixed. */
function zoomBy(factor, fx = 0.5, fy = 0.5) {
  const rect = ui.svg.getBoundingClientRect(); if (!rect.width || !rect.height) return;
  const map = (v) => { const sc = Math.min(rect.width / v.w, rect.height / v.h); return { sc, ox: (rect.width - v.w * sc) / 2, oy: (rect.height - v.h * sc) / 2 }; };
  S.touched = true;
  const base = S.goal ?? S.view; const px = fx * rect.width; const py = fy * rect.height;
  const m1 = map(base); const wx = base.x + (px - m1.ox) / m1.sc; const wy = base.y + (py - m1.oy) / m1.sc; // the world point under the cursor
  const w = Math.min(S.fitW * 3, Math.max(S.fitW / 14, base.w * factor)); const h = w * (base.h / base.w);
  const m2 = map({ w, h });
  S.goal = { x: wx - (px - m2.ox) / m2.sc, y: wy - (py - m2.oy) / m2.sc, w, h };
  if (reduced()) { S.view = S.goal; S.goal = null; applyView(); labelState(); } else glide();
}

/** Re-pick the names that fit after the view changed. */
function labelState() { lod(); }

function applyView() { const v = S.view; ui.svg.setAttribute("viewBox", `${v.x} ${v.y} ${v.w} ${v.h}`); drawNodes(); }

function open(n) {
  if (!n.path) { say(n.type === "EnvVar" ? "Environment variable names are shown, never their values" : "Nothing to open for this node"); return; }
  window.dispatchEvent(new CustomEvent("ab:open-file", { detail: { path: n.path, line: n.line ?? 1, column: 1 } }));
}

async function select(id) {
  S.selected = id;
  applyFocus();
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
  if (refresh !== undefined) { const stats = await guarded(() => api.graphIndex(refresh)); if (!stats) { ui.status.textContent = "Open a project in Studio to see its graph."; S.data = null; S.sim = null; S.els = null; S.sig = ""; ui.svg.replaceChildren(); return; } }
  const types = GROUPS.filter((g) => S.groups.has(g.id)).flatMap((g) => g.types);
  const r = await guarded(() => api.graphQuery({ q: S.q, types, limit: 250 }));
  if (!r) return;
  S.data = r;
  const sig = `${r.nodes.map((n) => n.id).join("|")}#${r.edges.length}`;
  const changed = sig !== S.sig;
  if (changed) { S.sig = sig; S.pos = new Map((S.sim?.nodes ?? []).map((p) => [p.id, { x: p.x, y: p.y }])); }
  if (S.selected && !r.nodes.some((n) => n.id === S.selected)) S.selected = null;
  const st = r.stats;
  const parts = Object.entries(st.byType).map(([t, c]) => `${c} ${t}`).join(" · ");
  ui.status.textContent = `${st.nodes} nodes · ${st.edges} links${r.truncated ? " · showing the most connected" : ""}${st.truncated ? " · large project, partly indexed" : ""}${parts ? `\n${parts}` : ""}`;
  ui.empty.hidden = r.nodes.length > 0;
  if (changed) { const first = !S.els; build_scene(); if (!first) S.sim.reheat(0.5); wake(); } else applyFocus();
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
  const zoom = el("div", "gr-zoom");
  for (const [label, title, fn] of [["+", "Zoom in (+)", () => zoomBy(1 / 1.5)], ["−", "Zoom out (−)", () => zoomBy(1.5)], ["⤢", "Fit everything (0 or double-click)", () => fit(true)]]) {
    const b = el("button", "gr-zbtn", label); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.addEventListener("click", fn); zoom.append(b);
  }
  stage.append(ui.svg, ui.empty, zoom);
  new ResizeObserver(() => { if (!S.touched && S.sim) { fit(); lod(); } else if (S.sim) lod(); }).observe(stage);
  root.append(bar, chips, ui.status, stage, ui.detail);
  ui.svg.addEventListener("click", () => { if (S.selected) { S.selected = null; ui.detail.replaceChildren(); applyFocus(); } });
  ui.svg.addEventListener("dblclick", (e) => { if (e.target === ui.svg) fit(true); });
  ui.svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = ui.svg.getBoundingClientRect();
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1; // lines/pages -> pixels
    const dy = Math.max(-120, Math.min(120, e.deltaY * unit));
    zoomBy(Math.exp(dy * (e.ctrlKey ? 0.011 : 0.0018)), (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
  }, { passive: false });
  const keys = (e) => {
    if (e.target.closest?.("input, textarea")) return;
    if (e.key === "+" || e.key === "=") zoomBy(1 / 1.4); else if (e.key === "-" || e.key === "_") zoomBy(1.4); else if (e.key === "0") fit(true); else return;
    e.preventDefault();
  };
  ui.svg.addEventListener("keydown", keys);
  ui.svg.addEventListener("pointerdown", (e) => {
    if (e.target !== ui.svg || e.button !== 0) return;
    S.goal = null; S.touched = true; const start = { x: e.clientX, y: e.clientY, v: { ...S.view } };
    ui.svg.setPointerCapture(e.pointerId); ui.svg.classList.add("pan");
    const move = (m) => { const rect = ui.svg.getBoundingClientRect(); S.view = { ...start.v, x: start.v.x - ((m.clientX - start.x) / rect.width) * start.v.w, y: start.v.y - ((m.clientY - start.y) / rect.height) * start.v.h }; applyView(); };
    const up = () => { ui.svg.classList.remove("pan"); ui.svg.removeEventListener("pointermove", move); ui.svg.removeEventListener("pointerup", up); };
    ui.svg.addEventListener("pointermove", move); ui.svg.addEventListener("pointerup", up);
  });
}

/** The pane's content, built once and kept alive. */
export function graphRoot() {
  if (!root) { build(); window.addEventListener("ab:project", () => { S.sig = ""; if (root.isConnected) void load(true); }); }
  void load(true);
  clearInterval(poll);
  // live: pick up new files, routes and errors while the pane is open, and keep the physics running
  poll = setInterval(() => { if (!root.isConnected) { clearInterval(poll); return; } if (!document.hidden) void load(); }, 5000);
  wake();
  return root;
}
