import { el } from "./state.js";
import { opLabel, summary, order } from "./flowOps.js";

/** Draws a workflow three ways: a canvas of draggable cards, a numbered list, or a timeline with durations. */
const NW = 188; const NH = 64;
const SVG = "http://www.w3.org/2000/svg";
const ICON = { idle: "○", running: "◐", pass: "✓", fail: "✕", skipped: "–" };

const word = (s) => ({ idle: "waiting", running: "running", pass: "passed", fail: "failed", skipped: "skipped" }[s] ?? s);

function edgePath(a, b) {
  const x1 = a.x + NW; const y1 = a.y + NH / 2; const x2 = b.x; const y2 = b.y + NH / 2;
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  return x2 >= x1 + 20 ? `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}` : `M${x1} ${y1} C${x1 + 60} ${y1} ${x2 - 60} ${y2 - 80} ${(x1 + x2) / 2} ${(y1 + y2) / 2} S${x2 - 60} ${y2} ${x2} ${y2}`;
}

/* ---- n8n-style board: pan, zoom, ports you drag between, live run state ---- */
let view = null; let lastWf = null; let touched = false; let watching = null; let applyFn = null; // survives re-paints; refit when a different workflow is opened
const clampK = (k) => Math.min(2, Math.max(0.3, k));

function fitView(host, wf) {
  const w = host.clientWidth || 800; const h = host.clientHeight || 400;
  if (!wf.nodes.length) return { x: 24, y: 24, k: 1 };
  const x0 = Math.min(...wf.nodes.map((n) => n.x)); const y0 = Math.min(...wf.nodes.map((n) => n.y));
  const x1 = Math.max(...wf.nodes.map((n) => n.x + NW)); const y1 = Math.max(...wf.nodes.map((n) => n.y + NH));
  const k = clampK(Math.min((w - 80) / (x1 - x0), (h - 80) / (y1 - y0), 1.2));
  return { x: (w - (x1 - x0) * k) / 2 - x0 * k, y: (h - (y1 - y0) * k) / 2 - y0 * k, k };
}

export function renderCanvas(host, ctx) {
  const { wf, status, selected, linkFrom } = ctx;
  host.parentElement?.classList.add("pz");
  if (!view || lastWf !== wf) { view = fitView(host, wf); lastWf = wf; touched = false; }
  if (watching !== host) { watching = host; new ResizeObserver(() => { if (!touched && host.isConnected && host.clientWidth) { view = fitView(host, lastWf); applyFn?.(); } }).observe(host); }
  const stage = el("div", "fl-stage");
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "fl-edges"); svg.setAttribute("width", "4000"); svg.setAttribute("height", "4000"); svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = '<defs><marker id="fl-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="fl-arrowhead"/></marker></defs>';
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const edgeEls = [];
  const mid = (a, b) => ({ x: (a.x + NW + b.x) / 2, y: (a.y + b.y) / 2 + NH / 2 });
  for (const e of wf.edges) {
    const a = byId.get(e.from); const b = byId.get(e.to);
    if (!a || !b) continue;
    const g = document.createElementNS(SVG, "g"); g.setAttribute("class", "fl-eg");
    const vis = document.createElementNS(SVG, "path"); const hit = document.createElementNS(SVG, "path");
    const live = status.get(e.from)?.status === "pass" && status.get(e.to)?.status === "running";
    const done = status.get(e.from)?.status === "pass" && status.get(e.to)?.status === "pass";
    vis.setAttribute("class", `fl-edge${live ? " live" : ""}${done ? " done" : ""}${selected && (e.from === selected || e.to === selected) ? " hot" : ""}`);
    vis.setAttribute("marker-end", "url(#fl-arrow)"); hit.setAttribute("class", "fl-edge-hit");
    const m = mid(a, b); const x = document.createElementNS(SVG, "g"); x.setAttribute("class", "fl-ex");
    x.innerHTML = `<circle r="9"/><path d="M-3 -3L3 3M3 -3L-3 3"/>`; x.setAttribute("transform", `translate(${m.x} ${m.y})`);
    x.addEventListener("click", (ev) => { ev.stopPropagation(); if (!ctx.locked) ctx.onEdgeDelete?.(e.from, e.to); });
    g.append(vis, hit, x); svg.append(g); edgeEls.push({ e, vis, hit, x });
  }
  const route = () => { for (const { e, vis, hit, x } of edgeEls) { const a = byId.get(e.from); const b = byId.get(e.to); const d = edgePath(a, b); vis.setAttribute("d", d); hit.setAttribute("d", d); const m = mid(a, b); x.setAttribute("transform", `translate(${m.x} ${m.y})`); } };
  route();
  const rubber = document.createElementNS(SVG, "path"); rubber.setAttribute("class", "fl-edge rubber"); rubber.setAttribute("hidden", ""); svg.append(rubber);
  stage.append(svg);

  const apply = () => {
    stage.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    host.style.backgroundSize = `${24 * view.k}px ${24 * view.k}px`; host.style.backgroundPosition = `${view.x}px ${view.y}px`;
    zoomOut.textContent = `${Math.round(view.k * 100)}%`;
  };
  const toStage = (cx, cy) => { const r = host.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k }; };

  for (const n of wf.nodes) {
    const st = status.get(n.id)?.status ?? "idle"; const ms = status.get(n.id)?.ms;
    const card = el("div", `fl-node k-${n.kind} s-${st}${n.id === selected ? " sel" : ""}${n.id === linkFrom ? " linking" : ""}`);
    card.style.left = `${n.x}px`; card.style.top = `${n.y}px`; card.style.width = `${NW}px`; card.style.height = `${NH}px`;
    card.tabIndex = 0; card.setAttribute("role", "button"); card.dataset.id = n.id;
    card.setAttribute("aria-label", `${n.label || opLabel(n)}, ${word(st)}`);
    const out = status.get(n.id)?.output; if (out) card.title = String(out).slice(0, 240);
    const head = el("div", "fl-n-head");
    head.append(el("span", "fl-kind", n.kind), el("span", "fl-state", `${ICON[st]} ${word(st)}${ms != null && st !== "idle" ? ` · ${ms} ms` : ""}`));
    card.append(head, el("div", "fl-n-title", n.label || opLabel(n)), el("div", "fl-n-sum", summary(n) || opLabel(n)));
    card.append(el("span", "fl-pin"));
    const port = el("button", "fl-port"); port.type = "button"; port.title = "Drag to the step that should run next"; port.setAttribute("aria-label", "Connect this step to another");
    port.addEventListener("click", (e) => { e.stopPropagation(); ctx.onLink(n.id); });
    port.addEventListener("pointerdown", (e) => {
      e.stopPropagation(); if (e.button !== 0 || ctx.locked) return; e.preventDefault();
      const sx = n.x + NW; const sy = n.y + NH / 2; let moved = false;
      const move = (m) => {
        const p = toStage(m.clientX, m.clientY); if (Math.hypot(p.x - sx, p.y - sy) > 6) moved = true;
        rubber.removeAttribute("hidden"); const dx = Math.max(40, Math.abs(p.x - sx) / 2);
        rubber.setAttribute("d", `M${sx} ${sy} C${sx + dx} ${sy} ${p.x - dx} ${p.y} ${p.x} ${p.y}`);
        for (const c of stage.querySelectorAll(".fl-node")) c.classList.toggle("drop", c.dataset.id !== n.id && c === document.elementFromPoint(m.clientX, m.clientY)?.closest(".fl-node"));
      };
      const up = (u) => {
        window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); rubber.setAttribute("hidden", "");
        for (const c of stage.querySelectorAll(".drop")) c.classList.remove("drop");
        if (!moved) return;
        const to = document.elementFromPoint(u.clientX, u.clientY)?.closest(".fl-node")?.dataset.id;
        if (to && to !== n.id) ctx.onConnect?.(n.id, to);
      };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    });
    card.append(port);
    card.addEventListener("click", () => (linkFrom ? ctx.onLink(n.id) : ctx.onSelect(n.id)));
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ctx.onSelect(n.id); } else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); ctx.onDelete(n.id); } });
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || ctx.locked) return; e.stopPropagation();
      const start = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y }; let moved = false;
      const move = (m) => {
        const dx = (m.clientX - start.x) / view.k; const dy = (m.clientY - start.y) / view.k;
        if (!moved && Math.hypot(dx, dy) * view.k < 4) return;
        moved = true; n.x = Math.round((start.nx + dx) / 8) * 8; n.y = Math.round((start.ny + dy) / 8) * 8;
        card.style.left = `${n.x}px`; card.style.top = `${n.y}px`; route();
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); if (moved) { touched = true; ctx.onMoved(); } };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    });
    stage.append(card);
  }

  // controls: zoom in / out readout / fit (not part of the panned layer)
  const bar = el("div", "fl-zoom");
  const mk = (t, title, fn) => { const b = el("button", "fl-zbtn", t); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.addEventListener("click", (e) => { e.stopPropagation(); fn(); }); b.addEventListener("pointerdown", (e) => e.stopPropagation()); return b; };
  const zoomAt = (f) => { touched = true; const w = host.clientWidth / 2; const h = host.clientHeight / 2; const k = clampK(view.k * f); view = { x: w - (w - view.x) * (k / view.k), y: h - (h - view.y) * (k / view.k), k }; apply(); };
  const zoomOut = mk("100%", "Reset to 100%", () => { view = { ...view, k: 1 }; apply(); });
  bar.append(mk("−", "Zoom out", () => zoomAt(1 / 1.2)), zoomOut, mk("+", "Zoom in", () => zoomAt(1.2)), mk("Fit", "Fit all steps in view", () => { touched = false; view = fitView(host, wf); apply(); }));
  host.replaceChildren(stage, bar);
  applyFn = apply;
  apply();
  if (ctx.reveal && selected) { // a step was just added: bring it into view
    const n = byId.get(selected); const w = host.clientWidth; const h = host.clientHeight;
    if (n && w) {
      const l = n.x * view.k + view.x; const t = n.y * view.k + view.y; const r = l + NW * view.k; const bt = t + NH * view.k;
      let dx = 0; let dy = 0;
      if (r > w - 24) dx = w - 24 - r; else if (l < 24) dx = 24 - l;
      if (bt > h - 24) dy = h - 24 - bt; else if (t < 24) dy = 24 - t;
      if (dx || dy) { view = { ...view, x: view.x + dx, y: view.y + dy }; apply(); }
    }
  }

  // pan on the empty board; wheel pans, pinch (ctrl+wheel) zooms around the pointer
  host.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest(".fl-node, .fl-zoom, .fl-ex")) return;
    const s0 = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; let moved = false; host.classList.add("panning");
    const move = (m) => { if (Math.hypot(m.clientX - s0.x, m.clientY - s0.y) > 3) { moved = true; touched = true; } view = { ...view, x: s0.vx + m.clientX - s0.x, y: s0.vy + m.clientY - s0.y }; apply(); };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); host.classList.remove("panning"); if (!moved) ctx.onSelect(null); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  host.onwheel = (e) => {
    e.preventDefault();
    touched = true;
    if (e.ctrlKey || e.metaKey) { const r = host.getBoundingClientRect(); const px = e.clientX - r.left; const py = e.clientY - r.top; const k = clampK(view.k * Math.exp(-e.deltaY * 0.01)); view = { x: px - (px - view.x) * (k / view.k), y: py - (py - view.y) * (k / view.k), k }; }
    else view = { ...view, x: view.x - e.deltaX, y: view.y - e.deltaY };
    apply();
  };
}

export function renderList(host, ctx, timeline) {
  host.parentElement?.classList.remove("pz"); host.onpointerdown = null; host.onwheel = null; host.style.backgroundSize = host.style.backgroundPosition = "";
  const { wf, status, selected } = ctx;
  const ids = order(wf) ?? wf.nodes.map((n) => n.id);
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  const total = Math.max(1, ...ids.map((id) => status.get(id)?.ms ?? 0));
  const ol = el("ol", timeline ? "fl-timeline" : "fl-list");
  ids.forEach((id, i) => {
    const n = byId.get(id); const st = status.get(id); const s = st?.status ?? "idle";
    const li = el("li", `fl-row s-${s}${id === selected ? " sel" : ""}`);
    const b = el("button", "fl-row-btn"); b.type = "button";
    b.append(el("span", "fl-num", String(i + 1)), el("span", "fl-row-icon", ICON[s]), el("span", "fl-row-title", n.label || opLabel(n)), el("span", "fl-row-sum", summary(n)));
    if (timeline) { const bar = el("span", "fl-bar"); const fill = el("i"); fill.style.width = `${Math.max(2, ((st?.ms ?? 0) / total) * 100)}%`; bar.append(fill); b.append(bar, el("span", "fl-ms", st?.ms != null ? `${st.ms} ms` : "")); }
    b.addEventListener("click", () => ctx.onSelect(id));
    li.append(b);
    if (st?.error) li.append(el("div", "fl-row-err", st.error));
    else if (st?.output && s !== "idle") li.append(el("div", "fl-row-out", st.output.slice(0, 200)));
    ol.append(li);
  });
  host.replaceChildren(ol);
}
