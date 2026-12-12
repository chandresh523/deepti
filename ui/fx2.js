/*
 * Scene host for the nine collector themes. Classic script (the chrome and the new-tab page both load it).
 * A scene is its own file, loaded the first time its theme is picked, so unused themes cost nothing:
 *   AbScene.register("atlas", (env) => ({ resize(w, h, dpr), draw(now, dt), cursor(x, y|null), down(x, y), up(), ambient, busy(), fps, destroy() }))
 * env = { ctx, page, reduce, night(), size, focal, util, token(name) }.
 * The host owns the rAF loop. It sleeps when the tab is hidden or the scene has settled (ambient: false, busy() false),
 * caps the frame rate per scene, caps DPR (1.5 in the chrome, 2 on the new tab) and draws one still frame under reduced motion.
 */
(() => {
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);
  function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
  function hash(x, y) { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  /** smooth value noise in [0,1] */
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
    return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), xf), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), xf), yf);
  }
  function hex(c, a = 1) { const n = parseInt(c.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
  const rgbOf = (c) => (c[0] === "#" ? [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)] : c.match(/[\d.]+/g).slice(0, 3).map(Number));
  /** blend two colours (#rrggbb or rgb(...)) -> rgb(...) */
  function mix(a, b, t) { const A = rgbOf(a), B = rgbOf(b); return `rgb(${Math.round(lerp(A[0], B[0], t))},${Math.round(lerp(A[1], B[1], t))},${Math.round(lerp(A[2], B[2], t))})`; }
  const util = { TAU, clamp, lerp, smooth, rng, hash, noise, hex, mix };

  const registry = new Map();
  const loading = new Map();
  const BASE = document.currentScript ? new URL("./scenes/", document.currentScript.src).href : "./scenes/";

  function load(id) {
    if (registry.has(id)) return Promise.resolve();
    if (!loading.has(id)) {
      loading.set(id, new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = `${BASE}${id}.js`;
        s.onload = () => resolve();
        s.onerror = () => { loading.delete(id); reject(new Error(`scene ${id} failed to load`)); };
        document.head.append(s);
      }));
    }
    return loading.get(id);
  }

  function start({ canvas, external = false, page = false }) {
    const ctx = canvas.getContext("2d");
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const root = document.documentElement;
    let scene = null, id = null, w = 0, h = 0, dpr = 1, raf = 0, last = 0, lastDraw = 0, epoch = 0;
    const env = {
      ctx, page, reduce, util,
      night: () => root.dataset.incognito === "true",
      get size() { return { w, h }; },
      /** the strip a scene should compose for: the chrome strip in the browser, the whole page on the new tab */
      get focal() { return { y0: 0, y1: page ? h : Math.min(h, 118) }; },
      token: (name) => getComputedStyle(root).getPropertyValue(name).trim(),
    };

    function resize() {
      dpr = Math.min(page ? 2 : 1.5, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      if (scene) { scene.resize?.(w, h, dpr); paint(performance.now(), 0); }
    }
    function paint(now, dt) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
      scene.draw(now, dt);
    }
    function frame(now) {
      raf = 0;
      if (!scene) return;
      const gap = 1000 / (scene.fps || 60);
      if (now - lastDraw < gap - 2) { raf = requestAnimationFrame(frame); return; }
      const dt = Math.min(64, now - (last || now - 16.7)); last = now; lastDraw = now;
      paint(now, dt);
      if (!document.hidden && (scene.ambient || scene.busy?.())) schedule(); else last = 0;
    }
    function schedule() { if (!raf && scene && !reduce && !document.hidden) raf = requestAnimationFrame(frame); }
    function still() { if (scene && (reduce || !raf)) paint(performance.now(), 0); }

    const api = {
      async setTheme(name) {
        const mine = ++epoch;
        if (raf) cancelAnimationFrame(raf);
        raf = 0; last = 0;
        if (scene) { scene.destroy?.(); scene = null; id = null; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); }
        if (!name) return;
        try { await load(name); } catch { return; }
        if (mine !== epoch || !registry.has(name)) return;
        scene = registry.get(name)(env); id = name;
        scene.resize?.(w, h, dpr);
        paint(performance.now(), 0); schedule();
      },
      cursor(x, y) { if (!scene) return; if (x == null) scene.cursor?.(null); else scene.cursor?.(x, y); schedule(); still(); },
      burst(x, y) { if (!scene) return; scene.down?.(x, y); schedule(); still(); },
      release() { scene?.up?.(); schedule(); },
      poke: () => schedule(),
      get theme() { return id; },
    };
    const onMove = (e) => api.cursor(e.clientX, e.clientY);
    const onLeave = () => api.cursor(null);
    const onDown = (e) => api.burst(e.clientX, e.clientY);
    const onUp = () => api.release();
    const onWheel = (e) => scene?.wheel?.(e.deltaY, e.clientX, e.clientY);
    const onVisible = () => { if (!document.hidden) schedule(); };
    if (!external) {
      window.addEventListener("pointermove", onMove, { passive: true, capture: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
      window.addEventListener("blur", onLeave);
      window.addEventListener("pointerdown", onDown, { passive: true, capture: true });
      window.addEventListener("pointerup", onUp, { passive: true, capture: true });
      window.addEventListener("pointercancel", onUp, { passive: true, capture: true });
    }
    window.addEventListener("wheel", onWheel, { passive: true });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("resize", resize);
    const mood = new MutationObserver(() => { if (scene) { scene.mood?.(); paint(performance.now(), 0); schedule(); } });
    mood.observe(root, { attributes: true, attributeFilter: ["data-incognito"] });
    api.stop = () => {
      mood.disconnect(); epoch++;
      if (raf) cancelAnimationFrame(raf);
      raf = 0; scene?.destroy?.(); scene = null;
      window.removeEventListener("pointermove", onMove, true);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener("wheel", onWheel);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("resize", resize);
    };
    resize();
    return api;
  }

  function mount() {
    const canvas = document.createElement("canvas");
    canvas.id = "ab-scene";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block;opacity:0;transition:opacity 380ms ease";
    document.body.prepend(canvas);
    return canvas;
  }

  window.AbScene = { start, mount, register: (name, factory) => registry.set(name, factory), util, ids: ["oryzo", "abduction", "aday", "atelier", "geode", "lenticular", "spec", "glyph", "atlas", "glass"] };
})();
