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

export function renderCanvas(host, ctx) {
  const { wf, status, selected, linkFrom } = ctx;
  const maxX = Math.max(600, ...wf.nodes.map((n) => n.x + NW + 60)); const maxY = Math.max(300, ...wf.nodes.map((n) => n.y + NH + 60));
  const stage = el("div", "fl-stage"); stage.style.width = `${maxX}px`; stage.style.height = `${maxY}px`;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "fl-edges"); svg.setAttribute("width", maxX); svg.setAttribute("height", maxY); svg.setAttribute("aria-hidden", "true");
  const defs = document.createElementNS(SVG, "defs");
  defs.innerHTML = '<marker id="fl-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="fl-arrowhead"/></marker>';
  svg.append(defs);
  const byId = new Map(wf.nodes.map((n) => [n.id, n]));
  for (const e of wf.edges) {
    const a = byId.get(e.from); const b = byId.get(e.to);
    if (!a || !b) continue;
    const p = document.createElementNS(SVG, "path");
    const live = status.get(e.from)?.status === "pass" && status.get(e.to)?.status === "running";
    p.setAttribute("d", edgePath(a, b)); p.setAttribute("class", `fl-edge${live ? " live" : ""}${selected && (e.from === selected || e.to === selected) ? " hot" : ""}`); p.setAttribute("marker-end", "url(#fl-arrow)");
    svg.append(p);
  }
  stage.append(svg);
  for (const n of wf.nodes) {
    const st = status.get(n.id)?.status ?? "idle";
    const card = el("div", `fl-node k-${n.kind} s-${st}${n.id === selected ? " sel" : ""}${n.id === linkFrom ? " linking" : ""}`);
    card.style.left = `${n.x}px`; card.style.top = `${n.y}px`; card.style.width = `${NW}px`; card.style.height = `${NH}px`;
    card.tabIndex = 0; card.setAttribute("role", "button"); card.dataset.id = n.id;
    card.setAttribute("aria-label", `${n.label || opLabel(n)}, ${word(st)}`);
    const head = el("div", "fl-n-head");
    head.append(el("span", "fl-kind", n.kind), el("span", "fl-state", `${ICON[st]} ${word(st)}`));
    card.append(head, el("div", "fl-n-title", n.label || opLabel(n)), el("div", "fl-n-sum", summary(n) || opLabel(n)));
    const port = el("button", "fl-port"); port.type = "button"; port.title = "Connect to another step"; port.setAttribute("aria-label", "Connect this step to another"); port.textContent = "→";
    port.addEventListener("pointerdown", (e) => e.stopPropagation());
    port.addEventListener("click", (e) => { e.stopPropagation(); ctx.onLink(n.id); });
    card.append(port);
    card.addEventListener("click", () => (linkFrom ? ctx.onLink(n.id) : ctx.onSelect(n.id)));
    card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ctx.onSelect(n.id); } else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); ctx.onDelete(n.id); } });
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || ctx.locked) return;
      const start = { x: e.clientX, y: e.clientY, nx: n.x, ny: n.y }; let moved = false;
      const move = (m) => {
        const dx = m.clientX - start.x; const dy = m.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true; n.x = Math.max(0, Math.round((start.nx + dx) / 8) * 8); n.y = Math.max(0, Math.round((start.ny + dy) / 8) * 8);
        card.style.left = `${n.x}px`; card.style.top = `${n.y}px`;
        svg.querySelectorAll(".fl-edge").forEach((p, i) => { const ed = wf.edges[i]; const a = byId.get(ed.from); const b = byId.get(ed.to); if (a && b) p.setAttribute("d", edgePath(a, b)); });
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); if (moved) ctx.onMoved(); };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    });
    stage.append(card);
  }
  host.replaceChildren(stage);
}

export function renderList(host, ctx, timeline) {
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
