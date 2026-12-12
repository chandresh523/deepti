/*
 * Cursor physics for the two non-manga themes. Classic script (also loaded by the new-tab page).
 *   claw: a heavy gantry on a rail. X is compressed and lags, the cable swings like a pendulum,
 *         dust is pulled toward the claw, a click closes the prongs and throws a stepped (12 fps) ring.
 *   dada: no inertia at all. The cursor lights one hard square tile, the trail steps through the
 *         palette and vanishes in cuts, a click drops a diagonal D-A staircase of tiles.
 * Same contract as AbDots: start({canvas, external}) -> { setTheme, cursor, burst, stop }.
 */
(() => {
  const TAU = Math.PI * 2;
  const PAL = { purple: "#8458f2", yellow: "#e0e027", green: "#3db600", blue: "#0082df", red: "#fb4947", pink: "#ff5aff", ink: "#2b2b2b" };
  const TILE = 48;

  function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }

  function start({ canvas, external = false, page = false, showClaw = true }) {
    const ctx = canvas.getContext("2d", { alpha: false });
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bg = document.createElement("canvas");
    let theme = null, w = 0, h = 0, dpr = 1, raf = 0, lastT = 0, dust = [];
    const cur = { x: 0, y: 0, inside: false };
    // claw state
    const claw = { x: 0, vx: 0, a: 0, av: 0, y: 70, yv: 0, held: false, open: 0.55, grab: -1, rings: [] };
    // dada state
    const trail = [];   // {c, r, t}
    const stairs = [];  // {c, r, t0, i}
    let lastCell = "";

    // Dark room (incognito, chrome only): claw -> blackout charcoal, dada -> obsidian. Accents and physics are untouched.
    const night = () => !page && document.documentElement.dataset.incognito === "true";
    function paintGround() {
      bg.width = Math.round(w * dpr); bg.height = Math.round(h * dpr);
      const b = bg.getContext("2d");
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (theme === "claw") {
        const g = b.createLinearGradient(0, 0, w, h);
        (night()
          ? [[0, "#0e0e10"], [0.18, "#131316"], [0.3, "#0d0d0f"], [0.55, "#111114"], [0.7, "#0c0c0e"], [0.85, "#101013"], [1, "#0e0e10"]]
          : [[0, "#c7c7c7"], [0.18, "#cecece"], [0.3, "#c4c4c4"], [0.55, "#cbcbcb"], [0.7, "#c1c1c1"], [0.85, "#c9c9c9"], [1, "#c7c7c7"]]
        ).forEach(([p, c]) => g.addColorStop(p, c));
        b.fillStyle = g; b.fillRect(0, 0, w, h);
      } else {
        b.fillStyle = page ? "#dadada" : night() ? "#121212" : PAL.purple; b.fillRect(0, 0, w, h);
        b.fillStyle = page ? "rgba(0,0,0,0.07)" : night() ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.16)";
        for (let x = 0; x < w; x += TILE) b.fillRect(x, 0, 1, h);
        for (let y = 0; y < h; y += TILE) b.fillRect(0, y, w, 1);
      }
    }

    function seedDust() {
      const r = rng(7), n = Math.round((w * h) / 5200);
      dust = [];
      for (let i = 0; i < n; i++) dust.push({ x: r() * w, y: r() * h, s: r() < 0.9 ? 1 + Math.floor(r() * 2) : 3 + Math.floor(r() * 2), a: 0.1 + r() * 0.35 });
    }

    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      if (theme) { paintGround(); if (theme === "claw") seedDust(); draw(performance.now()); }
    }

    // ---- claw ---------------------------------------------------------------------------------
    // idle: compressed travel on the rail. held: the rail lets go and the claw follows the pointer across the whole width.
    const clawTarget = () => (cur.inside ? (claw.held ? cur.x : w * 0.5 + (cur.x - w * 0.5) * 0.27) : claw.x);
    function stepClaw(s, now) {
      const tx = clawTarget(), px = claw.x;
      claw.x += (tx - claw.x) * (claw.held ? 0.085 : 0.045) * s;
      const ax = claw.x - px - claw.vx;          // acceleration of the pivot
      claw.vx = claw.x - px;
      claw.av += (-0.06 * Math.sin(claw.a) + ax * 0.004) * s;
      claw.av *= Math.pow(0.8, s);
      claw.a += claw.av * s;
      const ty = clawRestY();
      if (claw.held) {
        // held + dragged: the cable pays out and follows the pointer, stiffly, keeping its velocity for the release
        const py = claw.y;
        claw.y += (Math.max(62, Math.min(h - 40, cur.y)) - claw.y) * 0.065 * s;
        claw.yv = (claw.y - py) / Math.max(0.5, s);
        claw.open += (0.05 - claw.open) * 0.25 * s;
      } else {
        // released: underdamped spring back to rest, so it overshoots and bobs
        claw.yv += ((ty - claw.y) * 0.013 - claw.yv * 0.082) * s;
        claw.y += claw.yv * s;
        if (claw.grab < 0) claw.open += (0.55 - claw.open) * 0.12 * s;
      }
      if (!claw.held && claw.grab >= 0) {
        const t = (now - claw.grab) / 700;
        claw.open = t < 0.2 ? 0.55 - (t / 0.2) * 0.5 : t < 1 ? 0.05 + ((t - 0.2) / 0.8) * 0.5 : (claw.grab = -1, 0.55);
      }
      for (let i = claw.rings.length - 1; i >= 0; i--) if (now - claw.rings[i].born > 900) claw.rings.splice(i, 1);
    }
    function clawRestY() { return cur.inside ? 62 + Math.min(1, Math.max(0, cur.y / Math.max(1, h))) * 40 : 72; }
    function clawHead() { return { x: claw.x - Math.sin(claw.a) * claw.y, y: Math.cos(claw.a) * claw.y }; }
    function clawBusy() {
      return claw.held || claw.grab >= 0 || claw.rings.length || Math.abs(claw.yv) > 0.01 || Math.abs(claw.y - clawRestY()) > 0.3 || Math.abs(claw.x - clawTarget()) > 0.3 || Math.abs(claw.av) > 0.0005 || Math.abs(claw.a) > 0.002;
    }
    function drawClaw(now) {
      const hd = clawHead();
      // dust: pulled toward the head, thrown out by the stepped ring
      const R = 130, R2 = R * R;
      const K = night() ? "#efefef" : "#161616", L2 = night() ? "#161616" : "#efefef"; // on charcoal the claw is drawn in light ink
      ctx.fillStyle = K;
      for (const d of dust) {
        let x = d.x, y = d.y, a = d.a, s = d.s;
        const dx = hd.x - x, dy = hd.y - y, q = dx * dx + dy * dy;
        if (showClaw && q < R2) { const f = (1 - Math.sqrt(q) / R) ** 2; x += dx * f * 0.22; y += dy * f * 0.22; a = Math.min(0.85, a + f * 0.5); s += f > 0.5 ? 1 : 0; }
        if (showClaw) for (const r of claw.rings) {
          const t = Math.floor(((now - r.born) / 900) * 8) / 8, rad = t * 190;
          const ex = x - r.x, ey = y - r.y, e = Math.sqrt(ex * ex + ey * ey) || 1;
          if (Math.abs(e - rad) < 22) { x += (ex / e) * 14 * (1 - t); y += (ey / e) * 14 * (1 - t); a = Math.min(0.9, a + 0.4); s += 1; }
        }
        ctx.globalAlpha = a; ctx.fillRect(Math.round(x), Math.round(y), s, s);
      }
      ctx.globalAlpha = 1;
      if (!showClaw) return;
      // cable + claw
      ctx.save();
      ctx.translate(claw.x, 0); ctx.rotate(claw.a);
      const L = claw.y;
      ctx.strokeStyle = K; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(0, 0);
      const amp = 2.4 * Math.max(0.3, Math.min(1, 1 - (L - 110) / 420)); // the coil straightens as it stretches
      for (let y = 4; y < L; y += 4) ctx.lineTo(((y / 4) & 1 ? amp : -amp), y);
      ctx.lineTo(0, L); ctx.stroke();
      ctx.fillStyle = K; ctx.fillRect(-9, L, 18, 11);
      ctx.fillStyle = L2; ctx.fillRect(-9, L, 18, 2); ctx.fillRect(-9, L + 5, 4, 2);
      ctx.fillStyle = "#d8304e"; ctx.fillRect(3, L + 5, 5, 3);
      for (const s of [-1, 1]) {
        const o = claw.open, ex = s * (7 + Math.sin(o) * 20), ey = L + 11 + Math.cos(o) * 20;
        ctx.lineCap = "round"; ctx.lineJoin = "round";
        ctx.strokeStyle = K; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(s * 6, L + 10); ctx.lineTo(ex, ey); ctx.lineTo(ex - s * Math.max(3, 11 * (1 - o)), ey + 6); ctx.stroke();
        ctx.strokeStyle = L2; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(s * 6 - s * 0.5, L + 11); ctx.lineTo(ex - s * 0.5, ey); ctx.stroke();
      }
      ctx.restore();
    }

    // ---- dada ---------------------------------------------------------------------------------
    const CYCLE = [PAL.yellow, PAL.blue, PAL.red];
    function tile(c, r, fill, glyph) {
      const x = c * TILE, y = r * TILE;
      ctx.fillStyle = fill; ctx.fillRect(x + 1, y + 1, TILE - 1, TILE - 1);
      if (glyph) {
        ctx.fillStyle = PAL.ink;
        ctx.font = (glyph === "D" ? "italic 400 " : "400 ") + Math.round(TILE * 0.78) + "px 'Nimbus Roman No9 L','Times New Roman',Times,serif";
        ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
        ctx.fillText(glyph, x + TILE / 2, y + TILE * 0.76);
      }
    }
    function drawDada(now) {
      for (let i = trail.length - 1; i >= 0; i--) {
        const k = trail[i], age = Math.floor((now - k.t) / 110);
        if (age >= CYCLE.length + 1) { trail.splice(i, 1); continue; }
        if (age > 0) tile(k.c, k.r, CYCLE[age - 1], null);
      }
      for (let i = stairs.length - 1; i >= 0; i--) {
        const s = stairs[i], t = now - s.t0;
        if (t > 1300) { stairs.splice(i, 1); continue; }
        const shown = Math.floor(t / 70), gone = t > 700 ? Math.floor((t - 700) / 70) : -1;
        for (let n = 0; n < 7; n++) {
          if (n > shown || n <= gone) continue;
          tile(s.c + n, s.r + n, n % 2 ? PAL.yellow : "#fff", n % 2 ? "A" : "D");
        }
      }
      if (cur.inside) { const c = Math.floor(cur.x / TILE), r = Math.floor(cur.y / TILE); tile(c, r, PAL.yellow, (c + r) & 1 ? "A" : "D"); }
    }

    // ---- loop ---------------------------------------------------------------------------------
    function draw(now) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(bg, 0, 0, w, h);
      if (theme === "claw") drawClaw(now); else if (theme === "dada") drawDada(now);
    }
    function frame(now) {
      raf = 0;
      const s = Math.min(2.5, (now - (lastT || now - 16.7)) / 16.7); lastT = now;
      if (theme === "claw") stepClaw(s, now);
      draw(now);
      const busy = theme === "claw" ? clawBusy() : trail.length || stairs.length;
      if (!document.hidden && busy) schedule(); else lastT = 0;
    }
    function schedule() { if (!raf && theme && !reduce) raf = requestAnimationFrame(frame); }
    function redrawOnce() { if (theme) { if (reduce || !raf) draw(performance.now()); } }

    const api = {
      setTheme(name) {
        theme = name === "claw" || name === "dada" ? name : null;
        if (raf) cancelAnimationFrame(raf);
        raf = 0; lastT = 0; trail.length = 0; stairs.length = 0; claw.rings.length = 0; lastCell = "";
        if (!theme) return;
        if (!claw.x) claw.x = w / 2;
        paintGround(); if (theme === "claw") seedDust();
        draw(performance.now()); schedule();
      },
      cursor(x, y) {
        if (x == null) { cur.inside = false; lastCell = ""; }
        else {
          cur.inside = true; cur.x = x; cur.y = y;
          if (theme === "dada") {
            const key = `${Math.floor(x / TILE)},${Math.floor(y / TILE)}`;
            if (key !== lastCell) {
              if (lastCell) { const [c, r] = lastCell.split(",").map(Number); trail.push({ c, r, t: performance.now() }); if (trail.length > 24) trail.shift(); }
              lastCell = key;
            }
          }
        }
        if (theme === "claw") schedule(); else if (theme === "dada") { schedule(); redrawOnce(); }
      },
      burst(x, y) {
        if (theme === "claw") { claw.held = showClaw; claw.av += Math.max(-0.008, Math.min(0.008, (x - claw.x) * 0.00005)); claw.grab = performance.now(); claw.rings.push({ x: clawHead().x, y: clawHead().y + 20, born: performance.now() }); }
        else if (theme === "dada" && !reduce) stairs.push({ c: Math.floor(x / TILE), r: Math.floor(y / TILE), t0: performance.now() });
        schedule();
      },
      release() { claw.held = false; schedule(); },
      poke: () => schedule(),
      get theme() { return theme; },
    };
    const onMove = (e) => api.cursor(e.clientX, e.clientY);
    const onLeave = () => api.cursor(null);
    const onDown = (e) => api.burst(e.clientX, e.clientY);
    const onUp = () => api.release();
    const onVisible = () => { if (!document.hidden) schedule(); };
    if (!external) {
      window.addEventListener("pointermove", onMove, { passive: true, capture: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
      window.addEventListener("blur", onLeave);
      window.addEventListener("pointerdown", onDown, { passive: true, capture: true });
      window.addEventListener("pointerup", onUp, { passive: true, capture: true });
      window.addEventListener("pointercancel", onUp, { passive: true, capture: true });
    }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("resize", resize);
    const mood = new MutationObserver(() => resize());
    mood.observe(document.documentElement, { attributes: true, attributeFilter: ["data-incognito"] });
    api.stop = () => {
      mood.disconnect();
      if (raf) cancelAnimationFrame(raf);
      raf = 0; theme = null;
      window.removeEventListener("pointermove", onMove, true);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("resize", resize);
    };
    resize();
    return api;
  }

  function mount() {
    const canvas = document.createElement("canvas");
    canvas.id = "ab-fx";
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;left:0;top:0;z-index:-1;pointer-events:none;display:block;opacity:0;transition:opacity 380ms ease";
    document.body.prepend(canvas);
    return canvas;
  }

  window.AbFx = { start, mount };
})();
