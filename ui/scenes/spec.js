/* SPEC (kerago.co): the browser in "Spec view". Point at any control and it gets the site's inspector treatment:
   a 1px dashed blue outline, the padding drawn as pink redline bands, and a mono chip with its W x H. Click selects it
   (solid outline, eight handles). Behind it, a dotted field bends away from the pointer like a point cloud, and on the
   new tab a small node tree selects the section under your cursor. Blue is the only accent; pink only ever means spacing. */
AbScene.register("spec", (env) => {
  const { ctx, util, page } = env;
  const { TAU, clamp, hex } = util;
  const root = document.documentElement;
  const GAP = page ? 26 : 22, REACH = page ? 130 : 96;
  let w = 0, h = 0, cols = 0, rows = 0;
  const cur = { x: 0, y: 0, in: false };
  const waves = [];
  const NODES = ["html", "body", "main", "section.hero", "canvas#scene", "nav", "footer"];

  // ---- DOM inspector overlay ----
  const box = document.createElement("div"), pad = document.createElement("div"), chip = document.createElement("div"), sel = document.createElement("div");
  const base = "position:fixed;z-index:2147483000;pointer-events:none;box-sizing:border-box;display:none;";
  box.style.cssText = `${base}outline:1px dashed var(--red);outline-offset:0;`;
  pad.style.cssText = `${base}border-style:solid;border-color:color-mix(in srgb,var(--redline,#ff2d55) 22%,transparent);`;
  chip.style.cssText = `${base}padding:2px 6px;background:var(--red);color:var(--on-red);font:500 10px/1.3 var(--f-mono);letter-spacing:.02em;white-space:nowrap;border-radius:3px;`;
  sel.style.cssText = `${base}outline:1px solid var(--red);`;
  for (const [x, y] of [[0, 0], [50, 0], [100, 0], [0, 50], [100, 50], [0, 100], [50, 100], [100, 100]]) {
    const hdl = document.createElement("i"); hdl.style.cssText = `position:absolute;left:${x}%;top:${y}%;width:6px;height:6px;margin:-3px 0 0 -3px;background:var(--surface);border:1px solid var(--red);`; sel.append(hdl);
  }
  document.body.append(pad, box, sel, chip);
  let selected = null;
  const skip = (el) => !el || el === document.documentElement || el === document.body || el.id === "ab-scene" || el.closest?.("dialog:not([open])");
  const label = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : el.classList.length ? `.${el.classList[0]}` : ""}`;
  function place(el, onlyChip) {
    const r = el.getBoundingClientRect();
    if (!onlyChip) {
      box.style.display = "block"; Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      const cs = getComputedStyle(el), p = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(parseFloat);
      if (p.some((v) => v > 0)) { pad.style.display = "block"; Object.assign(pad.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderWidth: p.map((v) => `${Math.min(v, r.height / 2)}px`).join(" ") }); } else pad.style.display = "none";
    }
    chip.textContent = `${label(el)}  ${Math.round(r.width)} × ${Math.round(r.height)}`; chip.style.display = "block";
    const cw = chip.offsetWidth; chip.style.left = `${clamp(r.left, 2, innerWidth - cw - 2)}px`; chip.style.top = `${r.top > 22 ? r.top - 20 : r.bottom + 4}px`;
  }
  let hov = null, queued = 0;
  const modal = () => !!document.querySelector("dialog[open]");
  const hideAll = () => { box.style.display = pad.style.display = chip.style.display = sel.style.display = "none"; };
  const hideHover = () => { hov = null; box.style.display = pad.style.display = "none"; if (!selected) chip.style.display = "none"; };
  function clearSel() { selected = null; sel.style.display = "none"; if (!hov) chip.style.display = "none"; }
  function placeSel() { const r = selected.getBoundingClientRect(); sel.style.display = "block"; Object.assign(sel.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` }); }
  /** Follows the page: scrolling or resizing moves the boxes with their elements; a removed element drops its box; an open modal hides all of it. */
  function reposition() {
    queued = 0;
    if (modal()) { hideAll(); return; }
    if (selected && !selected.isConnected) clearSel();
    if (selected) placeSel();
    if (hov && !hov.isConnected) hideHover(); else if (hov) place(hov);
  }
  const queue = () => { if (!queued) queued = requestAnimationFrame(reposition); };
  const onOver = (e) => { if (modal()) { hideAll(); return; } if (skip(e.target)) { hideHover(); return; } hov = e.target; place(e.target); };
  const onDown = (e) => {
    if (modal()) return;
    if (skip(e.target)) { clearSel(); return; } // clicking empty document or the backdrop deselects
    selected = e.target; placeSel();
  };
  const onKey = (e) => { if (e.key === "Escape") clearSel(); };
  const onLeaveDoc = () => { box.style.display = pad.style.display = "none"; if (!selected) chip.style.display = "none"; };
  document.addEventListener("pointerover", onOver, true); document.addEventListener("pointerdown", onDown, true); document.documentElement.addEventListener("pointerleave", onLeaveDoc);
  document.addEventListener("keydown", onKey, true); addEventListener("scroll", queue, { capture: true, passive: true }); addEventListener("resize", queue);

  function resize(W, H) { w = W; h = H; cols = Math.ceil(W / GAP) + 1; rows = Math.ceil((page ? H : env.focal.y1 + 40) / GAP) + 1; }
  return {
    ambient: false, fps: 60, resize,
    busy: () => cur.in || waves.length > 0,
    cursor(x, y) { if (x == null) { cur.in = false; return; } cur.x = x; cur.y = y; cur.in = true; },
    down(x, y) { waves.push({ x, y, born: performance.now() }); },
    destroy() {
      document.removeEventListener("pointerover", onOver, true); document.removeEventListener("pointerdown", onDown, true); document.documentElement.removeEventListener("pointerleave", onLeaveDoc);
      document.removeEventListener("keydown", onKey, true); removeEventListener("scroll", queue, true); removeEventListener("resize", queue); if (queued) cancelAnimationFrame(queued);
      for (const n of [box, pad, chip, sel]) n.remove();
    },
    draw(now) {
      const night = env.night(), accent = night ? "#6b8cff" : "#2457ff", line = night ? "rgba(244,244,245,.16)" : "rgba(0,0,0,.2)";
      ctx.fillStyle = night ? "#161719" : "#edeeef"; ctx.fillRect(0, 0, w, h);
      // dotted field
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        let x = i * GAP, y = j * GAP, a = 0, s = 1;
        if (cur.in) { const dx = x - cur.x, dy = y - cur.y, d = Math.hypot(dx, dy); if (d < REACH) { const f = (1 - d / REACH) ** 2; x += (dx / (d || 1)) * f * 18; y += (dy / (d || 1)) * f * 18; a = f; s = 1 + f * 1.6; } }
        for (const wv of waves) { const t = (now - wv.born) / 800, d = Math.hypot(x - wv.x, y - wv.y), r = t * 260; if (t < 1 && Math.abs(d - r) < 20) { const f = (1 - Math.abs(d - r) / 20) * (1 - t); x += ((x - wv.x) / (d || 1)) * f * 10; y += ((y - wv.y) / (d || 1)) * f * 10; a = Math.max(a, f); s = Math.max(s, 1 + f * 1.8); } }
        ctx.fillStyle = a > 0.02 ? hex(accent, 0.25 + a * 0.75) : line; ctx.fillRect(x - s / 2, y - s / 2, s, s);
      }
      for (let n = waves.length - 1; n >= 0; n--) if (now - waves[n].born > 800) waves.splice(n, 1);
      if (cur.in) {
        const bloom = ctx.createRadialGradient(cur.x, cur.y, 0, cur.x, cur.y, REACH); bloom.addColorStop(0, hex(accent, night ? 0.22 : 0.1)); bloom.addColorStop(1, hex(accent, 0)); ctx.fillStyle = bloom; ctx.fillRect(cur.x - REACH, cur.y - REACH, REACH * 2, REACH * 2);
        ctx.strokeStyle = hex(accent, 0.55); ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(0, Math.round(cur.y) + 0.5); ctx.lineTo(w, Math.round(cur.y) + 0.5); ctx.moveTo(Math.round(cur.x) + 0.5, 0); ctx.lineTo(Math.round(cur.x) + 0.5, h); ctx.stroke(); ctx.setLineDash([]);
      }
      // rulers
      ctx.fillStyle = line; const rh = page ? h : env.focal.y1;
      for (let x = 0; x < w; x += 10) ctx.fillRect(x, rh - (x % 100 === 0 ? 8 : x % 50 === 0 ? 5 : 3), 1, x % 100 === 0 ? 8 : x % 50 === 0 ? 5 : 3);
      if (page) {
        for (let y = 0; y < h; y += 10) ctx.fillRect(0, y, y % 100 === 0 ? 8 : y % 50 === 0 ? 5 : 3, 1);
        // the node tree: the entry under the pointer is "selected"
        const pick = cur.in ? clamp(Math.floor((cur.y / h) * NODES.length), 0, NODES.length - 1) : 4;
        ctx.font = `500 11px ${env.token("--f-mono") || "monospace"}`; ctx.textBaseline = "middle";
        NODES.forEach((n, i) => {
          const x = 28 + (i > 2 ? 18 : i * 9), y = h * 0.22 + i * 30, on = i === pick, tw = ctx.measureText(n).width + 16;
          ctx.strokeStyle = on ? accent : line; ctx.fillStyle = on ? accent : night ? "#202124" : "#fff";
          ctx.beginPath(); ctx.roundRect(x, y - 11, tw, 22, 4); ctx.fill(); ctx.stroke();
          ctx.fillStyle = on ? "#fff" : night ? "#d0d2d6" : "#3c4046"; ctx.fillText(n, x + 8, y + 0.5);
          if (i) { ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(x - 6, y - 30 + 11); ctx.lineTo(x - 6, y); ctx.lineTo(x, y); ctx.stroke(); }
        });
      }
      void TAU;
    },
  };
});
