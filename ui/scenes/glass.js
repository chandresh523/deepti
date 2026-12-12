/* GLASS: thick liquid glass over the device's own wallpaper, in the chrome and on the New Tab page.
   The engine (ui/glass-engine.js) does the water + refraction; this scene feeds it the wallpaper, the window's place on the desktop
   (so the panes look truly see-through), the DOM shapes that should be glass, and the pointer. It drives its own loop: the host
   only forwards pointer events, so nothing runs while the pane is still. */
(() => {
  /** Elements that become glass. Anything inside an already-registered bigger shape is skipped (it would only repeat the same lens). */
  const SELECTORS = [
    ".chrome", ".rail", ".statusbar", ".agent-panel:not([hidden])", ".theme-menu:not([hidden])", ".shield-pop:not([hidden])", "dialog[open]",
    ".vibe-bar:not([hidden])", ".studio-pane:not([hidden])", ".terminal-dock:not([hidden])", ".panel", ".search form", ".links a", ".pane", ".workspace > section",
  ];

  AbScene.register("glass", (env) => {
    const bridge = window.agentBrowser?.glassWallpaper
      ? { wall: () => window.agentBrowser.glassWallpaper(), geo: () => window.agentBrowser.glassGeo(), onGeo: (cb) => window.agentBrowser.onGlassGeo(cb) }
      : window.abGlass ? { wall: () => window.abGlass.wallpaper(), geo: () => window.abGlass.geo(), onGeo: (cb) => window.abGlass.onGeo(cb) } : null;
    const canvas = document.createElement("canvas");
    canvas.id = "ab-glass"; canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block;opacity:0;transition:opacity .5s ease"; // fades in once the first frame is drawn: the gradient ground in glass.css shows meanwhile, so nothing pops
    document.body.append(canvas);
    document.documentElement.dataset.glass = "pending";
    let engine = null, loop = null, destroyed = false, size = [window.innerWidth, window.innerHeight, 1], geo = null, observers = [];

    const radiusOf = (cs, w, h) => {
      const v = parseFloat(cs.borderTopLeftRadius);
      return cs.borderTopLeftRadius.includes("%") ? Math.min(w, h) / 2 : Number.isFinite(v) ? Math.min(v, w / 2, h / 2) : 0;
    };
    function getRects() {
      const out = [];
      for (const sel of SELECTORS) {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width < 24 || r.height < 18 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") continue;
          out.push({ x: r.left, y: r.top, w: r.width, h: r.height, r: radiusOf(cs, r.width, r.height) });
        }
      }
      out.sort((a, b) => b.w * b.h - a.w * a.h);
      const kept = [];
      for (const r of out) if (!kept.some((k) => r.x >= k.x - 1 && r.y >= k.y - 1 && r.x + r.w <= k.x + k.w + 1 && r.y + r.h <= k.y + k.h + 1)) kept.push(r);
      return kept.slice(0, 24);
    }

    function applyGeo(g) {
      if (!g || !engine) return;
      geo = g;
      const o = env.page ? { x: g.win.x + (g.view?.x ?? 0), y: g.win.y + (g.view?.y ?? 0) } : { x: g.win.x, y: g.win.y };
      engine.setGeo(o, g.display);
      scheme();
      loop?.wake();
    }
    // light/dark is the device's (nativeTheme via main); matchMedia only until the first geometry arrives
    const isDark = () => env.night() || document.documentElement.dataset.incognito === "true" || (geo ? !!geo.dark : matchMedia("(prefers-color-scheme: dark)").matches);
    function scheme() { const d = isDark(); document.documentElement.dataset.scheme = d ? "dark" : "light"; engine?.setScheme(d); }
    async function loadWallpaper() {
      try {
        const w = await bridge?.wall();
        if (!w || destroyed) return null;
        const bin = atob(w.jpeg), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      } catch { return null; }
    }

    (async () => {
      let g = null;
      try { g = await bridge?.geo(); } catch { /* no bridge: aurora */ }
      // Let the page settle before asking for a GL context: creating one in a frame that is about to be navigated away races the GPU channel.
      await new Promise((r) => setTimeout(r, 200)); await new Promise((r) => requestAnimationFrame(r));
      if (destroyed) return;
      engine = localStorage.getItem("ab.glass") === "css" ? { supported: false } : AbGlass.start({ canvas, getRects, page: env.page, opaque: !!g?.reduceTransparency }); // "css": frosted fallback, no WebGL
      if (!engine.supported) { document.documentElement.dataset.glass = "css"; canvas.remove(); return; } // plain frosted CSS fallback (glass.css)
      document.documentElement.dataset.glass = "gl";
      engine.resize(size[0], size[1], Math.min(2, size[2]));
      loop = AbGlass.loop(engine);
      applyGeo(g);
      const img = await loadWallpaper();
      if (destroyed) return;
      engine.setWallpaper(img); // null -> generated aurora
      loop.wake();
      requestAnimationFrame(() => requestAnimationFrame(() => { canvas.style.opacity = "1"; }));
      bridge?.onGeo((ng) => applyGeo(ng));
      // shapes move with layout: any size/visibility change re-reads the rects
      const mark = () => { engine?.dirty(); loop?.wake(); };
      const ro = new ResizeObserver(mark), mo = new MutationObserver(mark);
      for (const sel of SELECTORS) for (const el of document.querySelectorAll(sel)) ro.observe(el);
      mo.observe(document.body, { attributes: true, subtree: true, childList: true, attributeFilter: ["hidden", "open", "class", "aria-expanded", "data-workspace", "data-mode"] });
      const so = new MutationObserver(() => { scheme(); loop?.wake(); }); // a private tab flips the room dark at once
      so.observe(document.documentElement, { attributes: true, attributeFilter: ["data-incognito"] });
      observers = [ro, mo, so];
      addEventListener("scroll", mark, { capture: true, passive: true });
      observers.push({ disconnect: () => removeEventListener("scroll", mark, true) });
    })();

    return {
      ambient: false, busy: () => false, fps: 60,
      resize(w, h, dpr) { size = [w, h, dpr]; if (engine) { engine.resize(w, h, Math.min(2, dpr)); loop?.wake(); } },
      draw() {}, // the engine owns its loop
      cursor(x, y) { if (!engine) return; engine.pointer(x == null ? null : x, y); loop?.wake(); },
      down(x, y) { if (!engine) return; engine.splash(x, y); loop?.wake(); },
      up() {},
      mood() { if (engine) { scheme(); loop?.wake(); } },
      destroy() {
        destroyed = true; loop?.stop(); for (const o of observers) o.disconnect(); engine?.destroy(); canvas.remove();
        delete document.documentElement.dataset.glass; delete document.documentElement.dataset.scheme;
      },
    };
  });
})();
