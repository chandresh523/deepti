/* GLASS: the whole window is one thick liquid-glass lens over a transparent window (nothing from the desktop is sampled).
   The engine (ui/glass-engine.js) does the water, the rim refraction fringe and the light; this scene feeds it the window sheet and the pointer.
   It drives its own loop: the host only forwards pointer events, so nothing runs while the pane is still. */
(() => {
  const WINDOW_RADIUS = 12; // macOS window corner

  AbScene.register("glass", (env) => {
    const bridge = window.agentBrowser?.glassGeo
      ? { geo: () => window.agentBrowser.glassGeo(), onGeo: (cb) => window.agentBrowser.onGlassGeo(cb) }
      : window.abGlass ? { geo: () => window.abGlass.geo(), onGeo: (cb) => window.abGlass.onGeo(cb) } : null;
    const canvas = document.createElement("canvas");
    canvas.id = "ab-glass"; canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block;opacity:0;transition:opacity .5s ease"; // fades in once the first frame is drawn
    document.body.append(canvas);
    document.documentElement.dataset.glass = "pending";
    let engine = null, loop = null, destroyed = false, size = [window.innerWidth, window.innerHeight, 1], geo = null, observers = [];

    /** One sheet: the window itself. Sections are not separate lenses, so the chrome, rail, panes and status bar read as one seamless pane. */
    const chromeWindow = !!window.agentBrowser?.glassGeo; // false on the New Tab page: a see-through view over the chrome's sheet
    const getRects = () => chromeWindow
      ? [{ x: 0, y: 0, w: innerWidth, h: innerHeight, r: WINDOW_RADIUS }]
      : [{ x: -600, y: -600, w: innerWidth + 1200, h: innerHeight + 1200, r: 0 }]; // overscan: the rim lies outside the view, so no second frame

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
    (async () => {
      let g = null;
      try { g = await bridge?.geo(); } catch { /* no bridge: default geometry */ }
      // Let the page settle before asking for a GL context: creating one in a frame that is about to be navigated away races the GPU channel.
      await new Promise((r) => setTimeout(r, 200)); await new Promise((r) => requestAnimationFrame(r));
      if (destroyed) return;
      engine = localStorage.getItem("ab.glass") === "css" ? { supported: false } : AbGlass.start({ canvas, getRects, page: env.page, tint: chromeWindow ? null : 0, opaque: !!g?.reduceTransparency }); // "css": frosted fallback, no WebGL
      if (!engine.supported) { document.documentElement.dataset.glass = "css"; canvas.remove(); return; } // plain frosted CSS fallback (glass.css)
      document.documentElement.dataset.glass = "gl";
      engine.resize(size[0], size[1], Math.min(2, size[2]));
      loop = AbGlass.loop(engine);
      applyGeo(g);
      loop.wake();
      requestAnimationFrame(() => requestAnimationFrame(() => { canvas.style.opacity = "1"; }));
      bridge?.onGeo((ng) => applyGeo(ng));
      // the sheet is the window: only a resize moves it
      const mark = () => { engine?.dirty(); loop?.wake(); };
      const so = new MutationObserver(() => { scheme(); loop?.wake(); }); // a private tab flips the room dark at once
      so.observe(document.documentElement, { attributes: true, attributeFilter: ["data-incognito"] });
      observers = [so];
      addEventListener("resize", mark);
      observers.push({ disconnect: () => removeEventListener("resize", mark) });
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
