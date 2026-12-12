/* INTERACTION KIT, shared by the chrome and the New Tab page. One rAF loop (it sleeps when nothing moves) drives:
     - cursor state (detached, never shown): the system pointer is used in every theme. Magnets and wheel glide below remain.
     - magnetic controls: buttons lean toward the pointer (individual `translate`, so it never fights a theme's transforms).
     - wheel inertia for mouse wheels on scrollable chrome panes and the New Tab page. Trackpads, Monaco, xterm and text fields keep native scrolling.
     - the scroll-velocity signal: [data-sv] elements get --sv (-1..1), window.AbPhys.sv for scenes.
   Each theme is a row of parameters, not code. Reduced motion or a coarse pointer turns the whole kit off. */
(() => {
  // k/d: cursor spring (stiffness, velocity kept). mag/pull: magnet reach in px and fraction of the offset. rate/gain: wheel glide (0..1 of the gap per frame, px per notch). snap: grid the cursor and wheel step to.
  const P = {
    manga:      { k: 0.24, d: 0.7, mag: 56, pull: 0.2, rate: 0.16, gain: 1.1 },
    claw:       { k: 0.5, d: 0.55, mag: 0, pull: 0, rate: 0.28, gain: 1 },
    dada:       { k: 1, d: 0, mag: 0, pull: 0, rate: 1, gain: 1, snap: 16 },
    oryzo:      { k: 0.085, d: 0.8, mag: 84, pull: 0.3, rate: 0.075, gain: 1.35 },
    abduction:  { k: 0.06, d: 0.86, mag: 96, pull: 0.34, rate: 0.055, gain: 1.3 },
    aday:       { k: 0.11, d: 0.8, mag: 70, pull: 0.22, rate: 0.1, gain: 1.15 },
    atelier:    { k: 0.34, d: 0.62, mag: 0, pull: 0, rate: 0.2, gain: 1 },
    geode:      { k: 0.18, d: 0.74, mag: 72, pull: 0.3, rate: 0.12, gain: 1.2, tilt: 1 },
    lenticular: { k: 0.2, d: 0.7, mag: 40, pull: 0.14, rate: 0.14, gain: 1.1, tilt: 1 },
    spec:       { k: 0.42, d: 0.55, mag: 0, pull: 0, rate: 0.26, gain: 1 },
    glyph:      { k: 0.5, d: 0.5, mag: 0, pull: 0, rate: 1, gain: 1, snap: 8 },
    atlas:      { k: 0.3, d: 0.64, mag: 52, pull: 0.12, rate: 0.2, gain: 1 },
    glass:      { k: 0.14, d: 0.78, mag: 64, pull: 0.26, rate: 0.12, gain: 1.15, tilt: 1 },
  };
  const MAG = ".ghost, .agent-button, .themes-btn, .rail button, .search button, .links a, .theme-opt";
  const LINK = "a, button, [role=button], summary, select, label[for], .tab, .theme-opt, .ref, .links a";
  const TEXT = "input, textarea, [contenteditable=true], .monaco-editor, .xterm";
  const NATIVE = ".xterm, .monaco-editor, textarea, input, select, [data-native-scroll]";
  const root = document.documentElement;
  const fine = matchMedia("(pointer: fine)");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let p = P.manga, theme = "manga", enabled = false;
  let cursor = null, ring = null, dot = null, tag = null;
  let mx = -99, my = -99, rx = -99, ry = -99, vx = 0, vy = 0, state = "", seen = false, over = null, raf = 0;
  const mags = new Map();       // element -> { x, y, vx, vy }
  let magList = [], magAt = 0;
  const wheels = new Map();     // scroller -> { target, pos }
  let sv = 0, lastTop = new WeakMap(), svEls = [], svAt = 0;
  const api = { sv: 0, cursorOn: () => localStorage.getItem("ab.cursor") === "1", setCursor(v) { localStorage.setItem("ab.cursor", v ? "1" : "0"); if (!cursor) return; if (v) document.body.appendChild(cursor); else cursor.remove(); } };
  window.AbPhys = api;

  function build() {
    cursor = document.createElement("div");
    cursor.id = "ab-cursor"; cursor.setAttribute("aria-hidden", "true");
    cursor.innerHTML = '<i class="c-ring"></i><i class="c-dot"></i><b class="c-tag"></b>';
    ring = cursor.children[0]; dot = cursor.children[1]; tag = cursor.children[2];
    // The custom pointer follower is an opt-in (Themes menu → Custom cursor). Off, the node stays detached and the system pointer is used; the state code below needs it to exist.
    if (localStorage.getItem("ab.cursor") === "1") document.body.appendChild(cursor);
  }
  const on = () => enabled && !reduce.matches && fine.matches;
  function wake() { if (!raf) raf = requestAnimationFrame(frame); }

  function classify(el) {
    const t = el && el.closest ? el.closest(TEXT) : null;
    if (t) return "text";
    return el && el.closest && el.closest(LINK) ? "link" : "";
  }
  function setState(next, el) {
    if (next !== state) { state = next; cursor.dataset.state = next; }
    if (theme === "spec") tag.textContent = next === "link" && el ? labelOf(el) : "";
  }
  function labelOf(el) {
    const t = el.closest(LINK) || el, r = t.getBoundingClientRect();
    return `${t.tagName.toLowerCase()} ${Math.round(r.width)}×${Math.round(r.height)}`;
  }

  function onMove(e) {
    if (e.pointerType && e.pointerType !== "mouse") return;
    mx = e.clientX; my = e.clientY;
    if (!on()) return;
    if (!seen) { seen = true; rx = mx; ry = my; cursor.classList.add("on"); }
    const t = e.target;
    if (t !== over) {
      over = t;
      setState(classify(t), t);
      const c = t.closest && t.closest(".omnibox, .ghost, .tab, .search form, .search button, .agent-button, .links a");
      if (c !== hover) { if (hover) { hover.style.removeProperty("--px"); hover.style.removeProperty("--py"); } hover = c; }
    }
    if (hover) { const r = hover.getBoundingClientRect(); hover.style.setProperty("--px", ((mx - r.left) / r.width).toFixed(3)); hover.style.setProperty("--py", ((my - r.top) / r.height).toFixed(3)); }
    wake();
  }
  let hover = null;
  const onDown = () => { if (on()) { cursor.classList.add("down"); } };
  const onUp = () => cursor && cursor.classList.remove("down");
  const onLeave = (e) => { if (!e.relatedTarget && cursor) { cursor.classList.remove("on"); seen = false; } };

  function refreshMags(now) {
    if (now - magAt < 500) return;
    magAt = now;
    magList = [...document.querySelectorAll(MAG)].filter((el) => !el.disabled).map((el) => ({ el, r: el.getBoundingClientRect() })).filter((m) => m.r.width > 0 && m.r.bottom > 0 && m.r.top < innerHeight);
  }

  function frame(now) {
    raf = 0;
    let busy = false;
    if (on() && seen) {
      // cursor spring
      const tx = p.snap ? Math.round(mx / p.snap) * p.snap + p.snap / 2 : mx, ty = p.snap ? Math.round(my / p.snap) * p.snap + p.snap / 2 : my;
      vx = (vx + (tx - rx) * p.k) * p.d; vy = (vy + (ty - ry) * p.k) * p.d;
      if (p.k >= 1) { rx = tx; ry = ty; vx = vy = 0; } else { rx += vx; ry += vy; }
      ring.style.transform = `translate3d(${rx.toFixed(1)}px, ${ry.toFixed(1)}px, 0)`;
      dot.style.transform = `translate3d(${mx.toFixed(1)}px, ${my.toFixed(1)}px, 0)`;
      if (p.tilt) cursor.style.setProperty("--rot", `${Math.max(-40, Math.min(40, vx * 2.4)).toFixed(1)}deg`);
      if (theme === "atlas" || theme === "atelier") { const s = `${Math.round(mx)}, ${Math.round(my)}`; if (tag.textContent !== s) tag.textContent = s; tag.style.transform = `translate3d(${(rx + 16).toFixed(1)}px, ${(ry + 14).toFixed(1)}px, 0)`; }
      else if (theme === "spec") tag.style.transform = `translate3d(${(rx + 14).toFixed(1)}px, ${(ry + 12).toFixed(1)}px, 0)`;
      busy = Math.abs(tx - rx) > 0.15 || Math.abs(ty - ry) > 0.15 || Math.abs(vx) > 0.05 || Math.abs(vy) > 0.05;
      // magnets
      if (p.mag) {
        refreshMags(now);
        for (const m of magList) {
          const cx = m.r.left + m.r.width / 2, cy = m.r.top + m.r.height / 2, dx = mx - cx, dy = my - cy, d = Math.hypot(dx, dy), reach = p.mag + Math.max(m.r.width, m.r.height) / 2;
          if (d < reach && !mags.has(m.el)) mags.set(m.el, { x: 0, y: 0, vx: 0, vy: 0 });
          const s = mags.get(m.el);
          if (s) { const f = d < reach ? p.pull * (1 - d / reach) : 0; s.tx = dx * f; s.ty = dy * f; }
        }
      }
    }
    for (const [el, s] of mags) {
      s.vx = (s.vx + ((s.tx || 0) - s.x) * 0.22) * 0.66; s.vy = (s.vy + ((s.ty || 0) - s.y) * 0.22) * 0.66; s.x += s.vx; s.y += s.vy;
      if (Math.abs(s.x) < 0.04 && Math.abs(s.y) < 0.04 && !s.tx && !s.ty) { el.style.translate = ""; mags.delete(el); } else { el.style.translate = `${s.x.toFixed(2)}px ${s.y.toFixed(2)}px`; busy = true; }
    }
    // wheel inertia
    for (const [el, w] of wheels) {
      const gap = w.target - w.pos;
      w.pos += Math.abs(gap) < 0.4 ? gap : gap * p.rate;
      el.scrollTop = w.pos;
      if (Math.abs(gap) < 0.4) wheels.delete(el); else busy = true;
    }
    // scroll velocity (from real scrolling of any container)
    sv *= 0.86;
    if (Math.abs(sv) < 0.004) sv = 0; else busy = true;
    api.sv = sv;
    if (busy || svEls.length) {
      if (now - svAt > 24 || sv === 0) { svAt = now; const v = sv.toFixed(3); for (const el of svEls) el.style.setProperty("--sv", v); }
    }
    if (busy) wake();
  }

  function scrollerOf(el) {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      if (n.matches && n.matches(NATIVE)) return null;
      const oy = getComputedStyle(n).overflowY;
      if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
    }
    const se = document.scrollingElement;
    return se && se.scrollHeight > se.clientHeight + 1 && getComputedStyle(document.body).overflowY !== "hidden" ? se : null;
  }
  const isMouseWheel = (e) => e.deltaMode === 1 || (e.wheelDeltaY && Math.abs(e.wheelDeltaY) % 120 === 0 && !e.deltaX);
  function onWheel(e) {
    if (!enabled || reduce.matches || p.rate >= 1 && !p.snap || e.ctrlKey || e.metaKey || e.defaultPrevented || !isMouseWheel(e)) return;
    const el = scrollerOf(e.target);
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    let w = wheels.get(el);
    if (!w) { w = { pos: el.scrollTop, target: el.scrollTop }; wheels.set(el, w); }
    const step = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    w.target = Math.max(0, Math.min(max, w.target + (p.snap ? Math.sign(step) * p.snap * 3 : step * p.gain)));
    e.preventDefault();
    wake();
  }
  function onScroll(e) {
    const el = e.target === document ? document.scrollingElement : e.target;
    if (!el || el.scrollTop === undefined) return;
    const prev = lastTop.get(el) ?? el.scrollTop, dy = el.scrollTop - prev;
    lastTop.set(el, el.scrollTop);
    if (dy) { sv = Math.max(-1, Math.min(1, sv + dy / 60)); wake(); }
  }

  function collectSv() { svEls = [...document.querySelectorAll("[data-sv]")]; }
  function setTheme(id) {
    theme = id; p = P[id] || P.manga;
    if (cursor) { cursor.dataset.theme = id; tag.textContent = ""; }
    for (const el of mags.keys()) el.style.translate = "";
    mags.clear(); magAt = 0;
  }
  function sync() {
    const want = fine.matches && !reduce.matches;
    if (want === enabled) return;
    enabled = want;
    if (!cursor) build();
    cursor.hidden = !enabled;
    root.toggleAttribute("data-phys", enabled);
    if (!enabled) { for (const el of mags.keys()) el.style.translate = ""; mags.clear(); wheels.clear(); }
  }

  function init() {
    if (!document.body) { addEventListener("DOMContentLoaded", init, { once: true }); return; }
    sync();
    setTheme(root.dataset.theme || "manga");
    new MutationObserver(() => setTheme(root.dataset.theme || "manga")).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    fine.addEventListener("change", sync); reduce.addEventListener("change", sync);
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("pointerdown", onDown, { passive: true });
    addEventListener("pointerup", onUp, { passive: true });
    addEventListener("pointercancel", onUp, { passive: true });
    document.addEventListener("pointerleave", onLeave, { passive: true });
    addEventListener("wheel", onWheel, { passive: false });
    addEventListener("scroll", onScroll, { capture: true, passive: true });
    addEventListener("resize", () => { magAt = 0; });
    collectSv();
    new MutationObserver(collectSv).observe(document.body, { childList: true, subtree: true });
  }
  api.setTheme = setTheme;
  init();
})();
