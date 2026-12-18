// Deepti site, v3: everything that isn't the WebGL world.
// Looks, menus, dropdowns, the theme portals, the cursor and its physics, kinetic type, the receipt, sound.
// scene.js reads the shared state on window.Deepti and talks back through "deepti:*" events.

const root = document.documentElement;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const R = window.RELEASE;
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const fine = matchMedia("(pointer: fine)");
const D = (window.Deepti ||= {});
D.still = () => reduce.matches || root.classList.contains("still");
D.pointer = { x: innerWidth * 0.62, y: innerHeight * 0.45, down: false, inside: false, vx: 0, vy: 0, moved: false };
D.s = 0; D.vel = 0; D.sceneLabel = "";
let diveReady = false; // set once the dive's words are split; measureAll may run before then
let inited = false;    // set at the end of this file: the look can be applied during start-up, measured only once everything exists
const emit = (name, detail) => window.dispatchEvent(new CustomEvent("deepti:" + name, { detail }));
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const store = { get(k) { try { return localStorage.getItem("deepti." + k); } catch { return null; } }, set(k, v) { try { localStorage.setItem("deepti." + k, v); } catch {} } };

/* ---------- release details ---------- */
const mb = (b) => Math.round(b / 1048576) + " MB";
$$("[data-dmg]").forEach((a) => { a.href = R.base + R[a.dataset.dmg].file; });
$$("[data-sums]").forEach((a) => { a.href = R.base + "SHA256SUMS"; });
$$("[data-ver]").forEach((e) => { e.textContent = R.version; });
$$("[data-size]").forEach((e) => { e.textContent = mb(R[e.dataset.size].bytes); });
$$("[data-sha]").forEach((e) => { e.textContent = R[e.dataset.sha].sha; });
if (R.repo) { const s = $("#src"), r = $("#rel"); s.href = R.repo; r.href = R.repo + "/releases"; s.hidden = r.hidden = false; }

/* ---------- toast ---------- */
const toastEl = $("#toast"); let toastT;
function toast(msg, ms = 2200) { toastEl.textContent = msg; toastEl.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove("on"), ms); }

/* a build that isn't there gets a plain message, not a 404 page (a preview copy of the site carries no .dmg files) */
const sameOrigin = (u) => { try { return new URL(u, location.href).origin === location.origin; } catch { return false; } };
async function startDownload(u) {
  if (sameOrigin(u)) {
    let ok = false;
    try { ok = (await fetch(u, { method: "HEAD", cache: "no-store" })).ok; } catch {}
    if (!ok) { toast("This copy of the site doesn't have the .dmg files yet.", 3600); return; }
  }
  location.href = u;
}
$$("[data-dmg]").forEach((a) => a.addEventListener("click", (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !sameOrigin(a.href)) return;
  e.preventDefault(); startDownload(a.href);
}));

/* ---------- sound: off until you turn it on; synthesised, nothing is downloaded ---------- */
const Sound = (() => {
  let ctx = null, on = false, master;
  const ensure = () => {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    ctx = new AC(); master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination); return ctx;
  };
  const env = (g, t, a, d, peak) => { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); };
  const tone = (f, d = 0.08, peak = 0.05, type = "sine", f2 = null, delay = 0) => {
    if (!on || !ctx) return; const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
    env(g, t, 0.004, d, peak); o.connect(g).connect(master); o.start(t); o.stop(t + d + 0.05);
  };
  const noise = (d = 0.05, f = 2400, q = 4, peak = 0.06, delay = 0, f2 = null) => {
    if (!on || !ctx) return; const t = ctx.currentTime + delay;
    const len = Math.ceil(ctx.sampleRate * (d + 0.05)), buf = ctx.createBuffer(1, len, ctx.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; bp.type = "bandpass"; bp.frequency.setValueAtTime(f, t); bp.Q.value = q;
    if (f2) bp.frequency.exponentialRampToValueAtTime(f2, t + d);
    env(g, t, 0.006, d, peak); src.connect(bp).connect(g).connect(master); src.start(t); src.stop(t + d + 0.05);
  };
  return {
    get on() { return on; },
    set(v) { on = v && !!ensure(); if (on) ctx.resume?.(); return on; },
    tick: () => tone(2400, 0.03, 0.018),
    tap: () => { tone(220, 0.09, 0.09, "sine", 110); noise(0.03, 3000, 2, 0.03); },
    whoosh: () => noise(0.55, 300, 0.8, 0.09, 0, 3200),
    open: () => { tone(520, 0.12, 0.04, "triangle", 780); },
    close: () => { tone(700, 0.1, 0.035, "triangle", 420); },
    print: () => noise(0.05, 2600 + Math.random() * 600, 6, 0.05),
    stamp: (good) => { tone(good ? 90 : 70, 0.2, 0.14, "sine", 45); noise(0.06, 1200, 1.5, 0.08); good ? (tone(660, 0.25, 0.05, "sine", null, 0.12), tone(990, 0.35, 0.045, "sine", null, 0.24)) : (tone(392, 0.25, 0.05, "square", null, 0.1), tone(370, 0.35, 0.04, "square", null, 0.24)); },
  };
})();
D.sound = Sound;

/* ---------- reading preferences: kept in this browser, never sent anywhere ---------- */
function pref(key, btn, onChange) {
  const set = (on, quiet) => {
    root.classList.toggle(key, on); btn.setAttribute("aria-pressed", String(on)); store.set(key, on ? "1" : "0");
    if (!quiet) onChange?.(on);
  };
  set(store.get(key) === "1", true);
  btn.addEventListener("click", () => set(btn.getAttribute("aria-pressed") !== "true"));
  return { set, get: () => btn.getAttribute("aria-pressed") === "true" };
}
const prefStill = pref("still", $("#still"), (on) => { emit("still", on); if (on) finishReceipt(); refreshMotion(); toast(on ? "Animations stopped" : "Animations on"); });
const prefLarger = pref("larger", $("#larger"), (on) => { toast(on ? "Larger text" : "Normal text"); measureAll(); });
const soundBtn = $("#sound");
function setSound(v) { const on = Sound.set(v); soundBtn.setAttribute("aria-pressed", String(on)); store.set("sound", on ? "1" : "0"); if (on) Sound.open(); toast(on ? "Sound on" : "Sound off"); }
soundBtn.addEventListener("click", () => setSound(!Sound.on));

/* the reader's place: a change that can move the page (a look, the dive joining or leaving the layout) runs inside one task,
   and the element at the middle of the window is put back where it was, so no frame is drawn at the wrong scroll */
function anchorEl() {
  const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  if (!e || e === root || e === document.body) return null;
  if (e.closest(".dive-pin, #dive")) return document.getElementById("dive");
  return e.closest("section, footer") || e;
}
function holdPlace(change) {
  const el = anchorEl(), before = el ? el.getBoundingClientRect().top : 0;
  change();
  if (el && el.isConnected) { const d = el.getBoundingClientRect().top - before; if (Math.abs(d) > 0.5) scrollBy(0, d); }
}
/* the faces each look draws with, and the four dive words: loaded before a look is shown, so no fallback face flashes in */
const LOOK_FONTS = {
  night: ['700 40px "D Bricolage"', '400 14px "D Martian"'],
  glass: ['400 16px "D Inter"', '800 40px "D Inter"', '400 14px "D Geist Mono"'],
  manga: ['400 16px "D Zen Kaku"', '700 16px "D Zen Kaku"', '900 40px "D Zen Kaku"', '400 14px "D JetBrains Mono"'],
  claw: ['400 16px "D Inter Tight"', '800 40px "D Inter Tight"', '400 14px "D DM Mono"'],
  dada: ['400 40px "D Instrument Serif"', 'italic 400 40px "D Instrument Serif"', '400 16px "D Inter"', '400 14px "D DM Mono"'],
};
const lookFonts = new Map();
function looksFonts(id) {
  if (!lookFonts.has(id)) lookFonts.set(id, Promise.all((LOOK_FONTS[id] || []).map((f) => document.fonts.load(f).catch(() => {}))));
  return lookFonts.get(id);
}

/* ---------- looks ---------- */
const LOOKS = [
  { id: "night", name: "Night", note: "This site's own. The blue night of the icon, drawn in light." },
  { id: "glass", name: "Glass", note: "From the app. Liquid glass; your pointer stirs the water." },
  { id: "manga", name: "Manga", note: "From the app. Cream paper, ink panels, one red. Dots swell and ripple." },
  { id: "claw", name: "Claw", note: "From the app. Grey ground, black bars, an LCD cabinet and a claw on a rail." },
  { id: "dada", name: "Dada", note: "From the app. Flat colour sheets, serif and grotesque, hard cuts." },
];
const META = { night: "#05070A", glass: "#dde2ec", manga: "#f1e8d0", claw: "#161616", dada: "#8458f2" };
D.look = root.dataset.look || "night";

/* the logo, the favicon and the touch icon follow the active look; each icon is decoded before it is swapped in, so a switch never flashes */
const iconUrl = (id, small) => `icons/deepti-${id}${small ? "-64" : ""}.png`;
const iconCache = new Map();
function iconReady(url) {
  if (!iconCache.has(url)) { const im = new Image(); im.src = url; iconCache.set(url, im.decode ? im.decode().catch(() => {}) : Promise.resolve()); }
  return iconCache.get(url);
}
const brandMark = $("#brand-mark"), favEl = $("#fav"), touchEl = $("#touch");
let markId = D.look;
function setMark(id) {
  markId = id;
  Promise.all([iconReady(iconUrl(id, true)), iconReady(iconUrl(id))]).then(() => {
    if (markId !== id) return; // a newer look won while this one decoded
    brandMark.src = iconUrl(id, true); favEl.href = iconUrl(id, true); touchEl.href = iconUrl(id);
  });
}
function applyLook(id, persist = true) {
  holdPlace(() => {
    root.dataset.look = id; D.look = id; if (persist) store.set("look", id);
    $('meta[name="theme-color"]').setAttribute("content", META[id]);
    setMark(id);
    $$("#portals .portal").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.id === D.home)));
    $$("#look-grid button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.id === id)));
    if (inited) measureAll();
  });
  emit("look", id);
}
/* D.home is the look the reader chose (menu, or Night); the worlds section borrows the page for a while and hands it back */
D.home = D.look; D.lookBusy = false;
function setLook(id, origin, borrowed = false) {
  if (id === D.look || !LOOKS.some((l) => l.id === id)) return;
  const name = LOOKS.find((l) => l.id === id).name;
  if (!borrowed) D.home = id;
  Sound.whoosh();
  // the new look's faces are loaded first, so the swap is one step and nothing shows in a fallback face
  const swap = () => applyLook(id, !borrowed);
  if (document.startViewTransition && !D.still()) {
    const r = origin?.getBoundingClientRect?.();
    const x = r ? r.left + r.width / 2 : D.pointer.x, y = r ? r.top + r.height / 2 : D.pointer.y;
    root.style.setProperty("--wx", Math.round(x) + "px"); root.style.setProperty("--wy", Math.round(y) + "px");
    D.lookBusy = true; root.style.setProperty("--wipe", borrowed ? ".6s" : ".9s");
    const vt = document.startViewTransition(() => looksFonts(id).then(swap));
    // a transition that a newer look replaces rejects these; nothing is wrong, so they must not surface as page errors
    vt.ready.catch(() => {}); vt.updateCallbackDone.catch(() => {});
    const free = () => { D.lookBusy = false; };
    vt.finished.then(free, free); setTimeout(free, borrowed ? 900 : 1400);
  } else {
    D.lookBusy = true; root.classList.add("look-fade");
    looksFonts(id).then(() => { swap(); setTimeout(() => { root.classList.remove("look-fade"); D.lookBusy = false; }, 450); });
  }
  if (!borrowed) toast(name + " theme");
}
D.setLook = setLook;

/* ---------- a listbox dropdown (theme picker, agent picker) ---------- */
function listbox({ btn, list, items, render, onPick, selected }) {
  let open = false, active = 0, sel = selected;
  list.innerHTML = "";
  items.forEach((it, i) => {
    const li = document.createElement("li");
    li.setAttribute("role", "option"); li.id = list.id + "-" + it.id; li.dataset.id = it.id; li.style.setProperty("--i", i);
    li.innerHTML = render(it);
    li.addEventListener("click", () => { pick(it.id); close(true); });
    li.addEventListener("pointermove", () => setActive(i));
    list.append(li);
  });
  const opts = () => $$('[role="option"]', list);
  function setActive(i) {
    active = (i + items.length) % items.length;
    opts().forEach((o, j) => o.classList.toggle("active", j === active));
    list.setAttribute("aria-activedescendant", opts()[active].id);
    opts()[active].scrollIntoView({ block: "nearest" });
  }
  function select(id, quiet) { sel = id; opts().forEach((o) => o.setAttribute("aria-selected", String(o.dataset.id === id))); if (!quiet) onPick(id); }
  function pick(id) { select(id); }
  function openIt() {
    if (open) return; closeAll(); open = true; list.hidden = false; btn.setAttribute("aria-expanded", "true");
    list.classList.remove("opening"); void list.offsetWidth; list.classList.add("opening");
    setActive(Math.max(0, items.findIndex((i) => i.id === sel))); list.focus({ preventScroll: true }); Sound.open();
  }
  function close(focusBtn) { if (!open) return; open = false; list.hidden = true; btn.setAttribute("aria-expanded", "false"); if (focusBtn) btn.focus({ preventScroll: true }); Sound.close(); }
  btn.addEventListener("click", () => (open ? close() : openIt()));
  btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); openIt(); } });
  list.addEventListener("keydown", (e) => {
    const k = e.key;
    if (k === "ArrowDown") { e.preventDefault(); setActive(active + 1); Sound.tick(); }
    else if (k === "ArrowUp") { e.preventDefault(); setActive(active - 1); Sound.tick(); }
    else if (k === "Home") { e.preventDefault(); setActive(0); }
    else if (k === "End") { e.preventDefault(); setActive(items.length - 1); }
    else if (k === "Enter" || k === " ") { e.preventDefault(); pick(items[active].id); close(true); }
    else if (k === "Escape") { e.preventDefault(); close(true); }
    else if (k === "Tab") close();
  });
  list.addEventListener("focusout", (e) => { if (!list.contains(e.relatedTarget) && e.relatedTarget !== btn) close(); });
  select(sel, true);
  const api = { close, select, get open() { return open; } };
  openers.push(api);
  return api;
}
const openers = [];
function closeAll(except) { openers.forEach((o) => o !== except && o.close()); }
document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".dd, .split-dl")) closeAll(); });

applyLook(D.look);

/* the worlds section: scrolling dives into Glass, Manga, Claw and Dada in turn. Each dive ends with the page opening from the disc.
   Reduced motion and Stop animations get a plain row of themes you can pick. */
const WORLDS = ["glass", "manga", "claw", "dada"], SKEW = { glass: 0, manga: -8, claw: 0, dada: 0 };
const diveEl = $("#dive"), stageEl = $(".dive-stage");
const names = $$(".w-name").map((el) => ({ el, id: el.dataset.id, fit: 1, w: 0, h: 0, ox: 0, oy: 0, op: "", tf: "", live: false, shown: false, chars: split(el).map((c, i) => ({ c, i, f: 0, cx: 0, cy: 0, on: false, tf: "", col: "" })) }));
diveReady = true;
/* a style is written only when its value changes: the dive runs every frame and most values hold still */
const put = (o, k, el, prop, v) => { if (o[k] !== v) { o[k] = v; el.style[prop] = v; } };
function setLive(N, v) { if (N.live !== v) { N.live = v; N.el.classList.toggle("live", v); } }
/* the untransformed centres of the letters, and the largest scale at which each word sits inside the window. Measured on resize, font load and look change; never per frame */
function measureDive() {
  if (!diveReady) return;
  for (const N of names) {
    N.w = N.el.offsetWidth; N.h = N.el.offsetHeight; N.ox = N.el.offsetLeft; N.oy = N.el.offsetTop;
    N.fit = Math.min(3.4, (innerWidth * 0.9) / (N.el.querySelector(".w").offsetWidth || 1));
    for (const L of N.chars) { L.cx = L.c.offsetLeft + L.c.offsetWidth / 2; L.cy = L.c.offsetTop + L.c.offsetHeight / 2; }
  }
}
/* the world the page is borrowing: an index into WORLDS, or -1 for the reader's own look. Hysteresis keeps a pause at a boundary from flipping the look */
let held = -1;
function syncWorlds(vh, r) {
  const off = root.classList.contains("worlds-off"), shouldOff = D.home !== "night";
  let moved = false;
  if (!off && shouldOff && (r.bottom < 0 || r.top > vh)) { holdPlace(() => { root.classList.add("worlds-off"); measureAll(); }); moved = true; }
  else if (off && !shouldOff) { holdPlace(() => { root.classList.remove("worlds-off"); measureAll(); }); moved = true; }
  if (moved) r = diveEl.getBoundingClientRect();
  if (root.classList.contains("worlds-off") && D.look !== D.home && !D.lookBusy) setLook(D.home, null, true);
  return r;
}
function diveFrame(vh, dt) {
  let r = { top: RD.dt, bottom: RD.db, height: RD.dh }; // read at the top of the frame
  r = syncWorlds(vh, r); if (root.classList.contains("worlds-off")) return;
  const span = Math.max(1, r.height - vh), P = D.pointer;
  const pinned = r.top <= 0 && r.bottom >= vh * 0.98;
  const t = clamp(-r.top / span) * WORLDS.length, idx = Math.min(WORLDS.length - 1, Math.floor(t)), f = pinned ? t - idx : 0;
  const near = r.top < vh && r.bottom > 0;
  if (near) {
    const sr = { left: RD.sl, top: RD.st }; // the stage is never transformed, so its box reads the same before and after the writes
    names.forEach((N, i) => {
      const on = pinned && i === idx;
      if (!on) { if (N.shown) { N.shown = false; put(N, "op", N.el, "opacity", "0"); setLive(N, false); } return; }
      N.shown = true; setLive(N, D.look === N.id && f > 0.3);
      const enter = f < 0.14 ? f / 0.14 : 1, grow = f < 0.14 ? 0 : (f - 0.14) / 0.86;
      const op = enter * (f > 0.92 ? 1 - (f - 0.92) / 0.08 : 1);
      const sc = f < 0.14 ? 0.86 + 0.14 * (1 - Math.pow(1 - enter, 3)) : 1 + Math.pow(grow, 2.6) * Math.max(0.2, N.fit - 1);
      const ty = (1 - enter) * 40, sk = Math.tan(SKEW[N.id] * Math.PI / 180);
      put(N, "op", N.el, "opacity", op.toFixed(3));
      put(N, "tf", N.el, "transform", `translateY(${ty.toFixed(1)}px) scale(${sc.toFixed(3)}) skewX(${SKEW[N.id]}deg)`);
      // each letter's place on screen with the word's own transform applied (skew, then scale, then drop), from its untransformed centre
      const ox = N.w / 2, oy = N.h * 0.55, bx = sr.left + N.ox + ox, by = sr.top + N.oy + oy;
      for (const L of N.chars) {
        const qx0 = L.cx - ox, qy0 = L.cy - oy;
        const cx = bx + (qx0 + sk * qy0) * sc, cy = by + qy0 * sc + ty;
        const d = Math.hypot(P.x - cx, (P.y - cy) * 1.1), tf = P.inside && P.moved ? Math.exp(-(d * d) / (190 * 190)) : 0;
        L.f += (tf - L.f) * Math.min(1, dt * 9);
        // the letters lean toward the pointer
        put(L, "tf", L.c, "transform", `translateY(${(-L.f * 0.1).toFixed(3)}em) rotate(${((P.x < cx ? 1 : -1) * L.f * 7).toFixed(2)}deg) scale(${(1 + L.f * 0.16).toFixed(3)})`);
        if (L.on) { if (L.f < 0.35) L.on = false; } else if (L.f > 0.5) L.on = true;
        put(L, "col", L.c, "color", L.on ? (N.id === "dada" ? DADA_SWAP[L.i % DADA_SWAP.length] : "var(--accent)") : "");
      }
    });
  }
  // the page follows: it opens into a world once you are most of the way in, and goes back to the previous one only after that world has left
  if (!pinned) held = -1; else if (f > 0.36) held = idx; else if (f < 0.24) held = idx - 1;
  const want = held >= 0 ? WORLDS[held] : D.home;
  if (want !== D.look && !D.lookBusy) setLook(want, null, true);
}
/* click the word of the world you have fallen into to keep the whole page in it */
$(".dive-stage").addEventListener("click", (e) => {
  // only a letter of the live word counts: the scaled box around it, the note and the empty stage do nothing
  const g = e.target.closest(".w-name.live .ch"); if (!g) return;
  const w = g.closest(".w-name");
  D.home = w.dataset.id; store.set("look", w.dataset.id); Sound.stamp(true);
  toast(w.textContent.trim() + " for the whole page. Change it any time in the menu.", 3200);
});
const portals = $("#portals");
portals.addEventListener("click", (e) => { const b = e.target.closest(".portal"); if (b) setLook(b.dataset.id, b); });

/* the theme grid inside the menu */
const grid = $("#look-grid");
grid.innerHTML = LOOKS.map((l) => `<button type="button" role="radio" data-id="${l.id}" aria-checked="${l.id === D.look}"><i class="sw" data-sw="${l.id}"></i>${l.name}</button>`).join("");
grid.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setLook(b.dataset.id, b); });
grid.addEventListener("keydown", (e) => {
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
  e.preventDefault(); const bs = $$("button", grid), i = bs.indexOf(document.activeElement), d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
  const n = bs[(i + d + bs.length) % bs.length]; n.focus(); setLook(n.dataset.id, n);
});

/* ---------- the download split button: a real menu ---------- */
(() => {
  const wrap = $(".split-dl"), btn = $(".caret-btn", wrap), menu = $("#dl-menu"), items = () => $$('[role="menuitem"]', menu);
  let open = false;
  const close = (focus) => { if (!open) return; open = false; menu.hidden = true; btn.setAttribute("aria-expanded", "false"); if (focus) btn.focus(); Sound.close(); };
  const openIt = (first = true) => {
    closeAll(api); open = true; menu.hidden = false; btn.setAttribute("aria-expanded", "true");
    $$("li", menu).forEach((li, i) => li.style.setProperty("--i", i));
    menu.classList.remove("opening"); void menu.offsetWidth; menu.classList.add("opening");
    (first ? items()[0] : items().at(-1)).focus(); Sound.open();
  };
  const api = { close, get open() { return open; } };
  openers.push(api);
  btn.addEventListener("click", () => (open ? close() : openIt()));
  btn.addEventListener("keydown", (e) => { if (e.key === "ArrowDown") { e.preventDefault(); openIt(true); } if (e.key === "ArrowUp") { e.preventDefault(); openIt(false); } });
  menu.addEventListener("keydown", (e) => {
    const list = items(), i = list.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); list[(i + 1) % list.length].focus(); Sound.tick(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); Sound.tick(); }
    else if (e.key === "Home") { e.preventDefault(); list[0].focus(); }
    else if (e.key === "End") { e.preventDefault(); list.at(-1).focus(); }
    else if (e.key === "Escape") { e.preventDefault(); close(true); }
    else if (e.key === "Tab") close();
  });
  menu.addEventListener("click", (e) => { if (e.target.closest('[role="menuitem"]')) setTimeout(() => close(), 0); });
})();

/* ---------- copy ---------- */
async function copy(text, done = "Copied") {
  try { await navigator.clipboard.writeText(text); toast(done); Sound.tap(); return true; }
  catch { toast("Your browser blocked copying. Select the text instead."); return false; }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-copy]"); if (!b) return;
  copy(R.std.sha, "SHA-256 of Deepti copied").then((ok) => {
    if (!ok || !b.closest(".hash")) return; b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 1800);
  });
});

/* ---------- connect your agent ---------- */
const AGENTS = [
  { id: "claude", name: "Claude Code", where: "Command shape, from your own terminal",
    note: "In Deepti's built-in terminal it's already connected: run <code>claude</code> and go. From your own terminal, copy the line from the Agent panel (Shift-Command-A).",
    cmd: 'claude mcp add agent-browser -- node "…/dist/mcp/stdio.js"' },
  { id: "codex", name: "Codex CLI", where: "Command shape, from your own terminal",
    note: "In Deepti's built-in terminal, run <code>codex</code>. Deepti asks once, then connects it. From your own terminal, copy the line from the Agent panel.",
    cmd: 'codex mcp add agent-browser -- node "…/dist/mcp/stdio.js"' },
  { id: "gemini", name: "Gemini CLI", where: "Command shape, from your own terminal",
    note: "In Deepti's built-in terminal, run <code>gemini</code>. Deepti asks once, then connects it. From your own terminal, copy the line from the Agent panel.",
    cmd: 'gemini mcp add --scope user agent-browser node "…/dist/mcp/stdio.js"' },
  { id: "cursor", name: "Cursor", where: "Install link, shape only",
    note: "The Agent panel has an install link for Cursor. Paste it into a browser's address bar or run <code>open</code> on it; Cursor asks before installing.",
    cmd: "cursor://anysphere.cursor-deeplink/mcp/install?name=agent-browser&config=…" },
];
(() => {
  const cmdEl = $("#agent-cmd");
  const show = (id) => {
    const a = AGENTS.find((x) => x.id === id);
    $("#agent-btn .agent-name").textContent = a.name;
    $("#agent-note").innerHTML = a.note;
    $("#agent-where").textContent = a.where;
    cmdEl.innerHTML = '<span class="c"># shape only; the Agent panel has the full path</span>\n';
    cmdEl.append(a.cmd);
    if (!D.still()) cmdEl.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,.8,.2,1)" });
    D.agent = a;
  };
  listbox({
    btn: $("#agent-btn"), list: $("#agent-list"), items: AGENTS, selected: "claude",
    render: (a) => `<span><b>${a.name}</b><small>${a.id === "cursor" ? "An install link" : "One line for your terminal"}</small></span>`,
    onPick: show,
  });
  show("claude");
})();

/* ---------- questions: animated open and close ---------- */
$$(".qs details").forEach((d) => {
  const sum = $("summary", d), body = $(".a", d);
  sum.addEventListener("click", (e) => {
    if (D.still()) return;
    e.preventDefault();
    if (d.dataset.busy) return; d.dataset.busy = "1";
    Sound.tap();
    if (!d.open) {
      d.open = true; const h = body.scrollHeight;
      body.animate([{ height: "0px", opacity: 0 }, { height: h + "px", opacity: 1 }], { duration: 480, easing: "cubic-bezier(.2,.8,.2,1)" }).onfinish = () => delete d.dataset.busy;
    } else {
      const h = body.scrollHeight;
      body.animate([{ height: h + "px", opacity: 1 }, { height: "0px", opacity: 0 }], { duration: 360, easing: "cubic-bezier(.4,0,.2,1)" }).onfinish = () => { d.open = false; delete d.dataset.busy; };
    }
  });
});

/* ---------- split text into letters (kinetic type, flipping headings, rolling menu links) ---------- */
function split(el, { words = true } = {}) {
  if (el.dataset.split) return $$(".ch", el);
  el.dataset.split = "1";
  const chars = [];
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        const parts = words ? n.textContent.split(/(\s+)/) : [n.textContent];
        for (const part of parts) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { frag.append(part); continue; }
          const w = document.createElement("span"); w.className = "w";
          for (const c0 of part) { const c = /\s/.test(c0) ? "\u00a0" : c0; const s = document.createElement("span"); s.className = "ch"; s.textContent = c; s.dataset.c = c; s.style.setProperty("--i", chars.length); chars.push(s); w.append(s); }
          frag.append(w);
        }
        n.replaceWith(frag);
      } else if (n.nodeType === 1) walk(n);
    }
  };
  walk(el);
  if (!el.getAttribute("aria-label") && el.tagName !== "SPAN") el.setAttribute("aria-label", el.textContent.replace(/\s+/g, " ").trim());
  $$(".w", el).forEach((w) => w.setAttribute("aria-hidden", "true"));
  return chars;
}
$$(".menu-nav a").forEach((a, r) => { a.style.setProperty("--r", r); a.setAttribute("aria-label", a.textContent.trim()); split($("span", a), { words: false }); });

/* kinetic type: each letter leans toward the pointer; variable fonts gain weight and width */
const KIN = {
  night: { axes: (f) => `"opsz" 96, "wght" ${720 + 80 * f}, "wdth" ${78 + 16 * f}`, lift: 6, rot: 0, scale: 0.02 },
  glass: { axes: (f) => `"wght" ${640 + 240 * f}`, lift: 4, rot: 0, scale: 0.04 },
  claw: { axes: (f) => `"wght" ${760 + 140 * f}`, lift: 0, rot: 0, scale: 0.03 },
  manga: { axes: null, lift: 16, rot: 8, scale: 0.12 },
  dada: { axes: null, lift: 0, rot: 0, scale: 0.2, swap: true },
};
const DADA_SWAP = ["#e0e027", "#3db600", "#0082df", "#ff5aff", "#fb4947", "#ffffff"];
const kinetics = $$(".kinetic").map((el) => ({ el, giant: el.classList.contains("giant"), top: 0, bottom: 0, chars: split(el).map((c, i) => ({ c, i, f: 0, v: 0, x: 0, y: 0, w: 0, on: false, dirty: false })) }));
function measureKinetic() {
  for (const k of kinetics) for (const L of k.chars) {
    L.c.style.width = ""; L.c.style.fontVariationSettings = ""; L.c.style.transform = ""; L.c.style.color = "";
  }
  for (const k of kinetics) for (const L of k.chars) {
    const r = L.c.getBoundingClientRect(); L.x = r.left + r.width / 2 + scrollX; L.y = r.top + r.height / 2 + scrollY; L.w = r.width;
  }
  for (const k of kinetics) for (const L of k.chars) if (L.w) L.c.style.width = L.w + "px";
}

/* flipping headings: letters stand up on X as a station arrives and turn away on Y as it leaves */
const flips = $$(".flip").map((el) => ({ el, sec: el.closest("section"), top: 0, bottom: 0, chars: split(el), last: [] }));

/* body copy in the stations: each letter arrives as you scroll, so the sentence completes as the station does */
const reveals = $$(".stop:not(.first) .panel > :is(p, .out)").map((el) => { el.classList.add("rv"); return { el, chars: split(el), p: -1, top: 0, bottom: 0 }; });
function clearReveals() { for (const R0 of reveals) { R0.p = -1; for (const c of R0.chars) { c.style.opacity = ""; c.style.transform = ""; } } }

/* ---------- the cursor ---------- */
const cur = $("#cursor"), ring = $(".c-ring", cur), dot = $(".c-dot", cur), clabel = $(".c-label", cur);
const C = { x: D.pointer.x, y: D.pointer.y, vx: 0, vy: 0, w: 38, h: 38, vw: 0, vh: 0, r: 999, dx: D.pointer.x, dy: D.pointer.y, press: 0, pv: 0 };
let target = null, targetKind = "", lastLabel = "";
const MORPH = '.pill, .menu-btn, .dd-btn, .chip, .round, [role="option"], [role="menuitem"], .look-grid button, .sections a, .brand, summary, .hash button, .code-top button, .cap button, .menu-nav a';
function kindOf(el) {
  if (!el || !(el instanceof Element)) return ["", null];
  const drag = el.closest("[data-cursor=drag]"); if (drag) return ["drag", drag];
  const stay = el.closest("[data-cursor=stay]"); if (stay) return ["stay", stay];
  const m = el.closest(MORPH); if (m) return ["morph", m];
  const a = el.closest("a"); if (a) return ["link", a];
  if (el.closest("input, textarea")) return ["native", null];
  const tx = el.closest("p, h1, h2, h3, dd, pre, figcaption, .out, .next li, .steps li, .ed li");
  if (tx) return ["text", tx];
  return ["", null];
}
function refreshMotion() {
  const on = fine.matches && !D.still();
  root.classList.toggle("has-cursor", on);
  root.classList.toggle("worlds-flat", D.still());
  hsSetup();
  if (D.still()) { clearReveals(); for (const k of kinetics) for (const L of k.chars) { L.c.style.fontVariationSettings = ""; L.c.style.transform = ""; L.c.style.color = ""; } for (const f of flips) for (const c of f.chars) { c.style.transform = ""; c.style.opacity = ""; } }
}
addEventListener("pointermove", (e) => {
  const p = D.pointer;
  p.vx = e.clientX - p.x; p.vy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; p.inside = true; p.moved = true; p.type = e.pointerType;
  const [k, el] = kindOf(e.target);
  if (el !== target) { if (k === "morph" && el) Sound.tick(); target = el; }
  targetKind = k;
}, { passive: true });
/* the pointer's target is re-read from the page as it scrolls under a still pointer, and cleared when the pointer leaves */
function clearTarget() { target = null; targetKind = ""; D.sceneLabel = ""; }
document.addEventListener("pointerleave", () => { D.pointer.inside = false; clearTarget(); });
document.documentElement.addEventListener("mouseleave", () => { D.pointer.inside = false; clearTarget(); });
document.addEventListener("pointerenter", () => { D.pointer.inside = true; });
addEventListener("blur", clearTarget);
let kindY = -1, kindAt = 0;
function refreshTarget(now) {
  const P = D.pointer;
  if (!P.inside || !P.moved) { if (targetKind) clearTarget(); return; }
  if (drag || (scrollY === kindY && now - kindAt < 120)) return;
  kindY = scrollY; kindAt = now;
  const [k, el] = kindOf(document.elementFromPoint(P.x, P.y));
  if (el !== target && k === "morph" && el) Sound.tick();
  target = el; targetKind = k;
}
addEventListener("pointerdown", (e) => {
  D.pointer.down = true; C.pv -= 9;
  if (e.button === 0) emit("click", { x: e.clientX, y: e.clientY, onUi: !!e.target.closest("a, button, [role], summary, input, .ed, .code, .slip") });
});
addEventListener("pointerup", () => { D.pointer.down = false; });

/* magnetic things: buttons lean toward the pointer, their labels lean further */
const magnets = $$("[data-magnet]").map((el) => ({ el, inner: el.querySelector("span, svg"), x: 0, y: 0, vx: 0, vy: 0, cx: 0, cy: 0, w: 0, h: 0 }));

/* tilt cards with a sheen that follows the light */
$$("[data-tilt]").forEach((card) => {
  card.addEventListener("pointermove", (e) => {
    if (D.still() || e.pointerType !== "mouse") return;
    const r = card.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    card.classList.add("tilting");
    card.style.setProperty("--rx", ((0.5 - py) * 9).toFixed(2) + "deg"); card.style.setProperty("--ry", ((px - 0.5) * 11).toFixed(2) + "deg");
    card.style.setProperty("--mx", (px * 100).toFixed(1) + "%"); card.style.setProperty("--my", (py * 100).toFixed(1) + "%"); card.style.setProperty("--sheen", "1");
  });
  card.addEventListener("pointerleave", () => { card.classList.remove("tilting"); card.style.setProperty("--rx", "0deg"); card.style.setProperty("--ry", "0deg"); card.style.setProperty("--sheen", ".6"); });
});

/* dragging 3D things (feature objects, the mark): the scene does the physics */
let drag = null;
addEventListener("pointerdown", (e) => {
  const el = e.target.closest("[data-cursor=drag]"); if (!el) return;
  drag = { id: el.dataset.obj || "ring", x: e.clientX, y: e.clientY };
  el.setPointerCapture?.(e.pointerId);
  emit("drag", { id: drag.id, phase: "start", dx: 0, dy: 0 });
});
addEventListener("pointermove", (e) => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; emit("drag", { id: drag.id, phase: "move", dx, dy }); });
const endDrag = () => { if (!drag) return; emit("drag", { id: drag.id, phase: "end", dx: 0, dy: 0 }); drag = null; };
addEventListener("pointerup", endDrag); addEventListener("pointercancel", endDrag);

/* ---------- the horizontal feature track ---------- */
const hs = $("#window"), track = $("#hs-track"), view = $("#hs-view"), feats = $$(".feat", track);
const docTop = (el) => el.getBoundingClientRect().top + scrollY;
let hsDist = 0, hsIdx = 0;
let featX = []; // each feature's offset along the track, measured once per layout (not per frame)
function hsSetup() {
  const on = fine.matches && innerWidth > 860 && !D.still();
  root.classList.toggle("hs-on", on);
  track.style.transform = "";
  hsDist = on ? Math.max(0, track.scrollWidth - innerWidth) : 0;
  hs.style.setProperty("--hs-dist", hsDist + "px");
  featX = feats.map((f) => f.offsetLeft - feats[0].offsetLeft);
}
function hsGo(i) {
  i = clamp(i, 0, feats.length - 1);
  if (root.classList.contains("hs-on")) {
    const off = feats[i].offsetLeft - feats[0].offsetLeft, p = clamp(off / Math.max(1, hsDist));
    scrollTo({ top: docTop(hs) + p * hsDist + 2, behavior: D.still() ? "auto" : "smooth" });
  } else view.scrollTo({ left: feats[i].offsetLeft - feats[0].offsetLeft, behavior: D.still() ? "auto" : "smooth" });
}
$("#hs-prev").addEventListener("click", () => hsGo(hsIdx - 1));
$("#hs-next").addEventListener("click", () => hsGo(hsIdx + 1));
hs.addEventListener("keydown", (e) => { if (e.key === "ArrowRight") { e.preventDefault(); hsGo(hsIdx + 1); } if (e.key === "ArrowLeft") { e.preventDefault(); hsGo(hsIdx - 1); } });
view.addEventListener("scroll", () => { if (!root.classList.contains("hs-on")) setHs(Math.round(view.scrollLeft / Math.max(1, feats[1].offsetLeft - feats[0].offsetLeft))); }, { passive: true });
function setHs(i) { i = clamp(i, 0, feats.length - 1); if (i !== hsIdx) { hsIdx = i; $("#hs-now").textContent = i + 1; } }

/* ---------- the menu ---------- */
const menu = $("#menu"), menuBtn = $("#menu-btn");
let menuOpen = false, lastFocus = null;
function openMenu() {
  if (menuOpen) return; menuOpen = true; lastFocus = document.activeElement; closeAll();
  const r = menuBtn.getBoundingClientRect();
  menu.style.setProperty("--ox", r.left + r.width / 2 + "px"); menu.style.setProperty("--oy", r.top + r.height / 2 + "px");
  menu.hidden = false; void menu.offsetWidth; menu.classList.add("open");
  menuBtn.setAttribute("aria-expanded", "true"); root.classList.add("menu-open"); root.classList.remove("hide-top");
  emit("menu", true); Sound.whoosh();
  setTimeout(() => $(".menu-nav a", menu).focus({ preventScroll: true }), D.still() ? 0 : 320);
}
function closeMenu(focus = true) {
  if (!menuOpen) return; menuOpen = false;
  menu.classList.remove("open"); menuBtn.setAttribute("aria-expanded", "false"); root.classList.remove("menu-open");
  emit("menu", false); Sound.close();
  const done = () => { if (!menuOpen) menu.hidden = true; };
  D.still() ? done() : setTimeout(done, 800);
  if (focus) (lastFocus || menuBtn).focus({ preventScroll: true });
}
menuBtn.addEventListener("click", () => (menuOpen ? closeMenu() : openMenu()));
menu.addEventListener("click", (e) => { const a = e.target.closest(".menu-nav a, .menu-side .pill"); if (a) closeMenu(false); });
menu.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); closeMenu(); return; }
  if (e.key !== "Tab") return;
  const f = $$("a, button", menu).filter((x) => !x.hidden && x.offsetParent !== null), first = f[0], last = [...f, menuBtn].at(-1);
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); menuBtn.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
menuBtn.addEventListener("keydown", (e) => { if (menuOpen && e.key === "Tab" && !e.shiftKey) { e.preventDefault(); $("a", menu).focus(); } if (menuOpen && e.key === "Escape") closeMenu(); });

function jump(hash) {
  const el = $(hash); if (!el) return;
  el.scrollIntoView({ behavior: D.still() ? "auto" : "smooth", block: "start" });
  try { history.replaceState(null, "", hash); } catch {}
}
document.addEventListener("click", (e) => {
  const a = e.target.closest('a[href^="#"]'); if (!a || a.getAttribute("href").length < 2) return;
  const el = $(a.getAttribute("href")); if (!el) return;
  e.preventDefault(); jump(a.getAttribute("href"));
});

/* ---------- the receipt: it prints once when station 4 arrives ---------- */
const stage = $("#stage"), slip = $(".slip", stage);
let timers = [];
const lines = $$(".ln, .verdict-wrap", slip);
D.receipt = lines.map((el) => ({ text: el.textContent.trim(), kind: el.classList.contains("verdict-wrap") ? ($(".bad", el) ? "bad" : "good") : el.classList.contains("cut") ? "cut" : el.classList.contains("tool") ? "tool" : el.classList.contains("meta") ? "meta" : el.classList.contains("note") ? "note" : el.classList.contains("row") ? "row" : "why", cells: el.classList.contains("row") ? $$("span", el).map((s) => s.textContent) : null }));
const verdict = (v) => emit("verdict", v);
function finishReceipt() { timers.forEach(clearTimeout); timers = []; stage.classList.remove("anim"); stage.style.minHeight = ""; $$(".on", stage).forEach((e) => e.classList.remove("on")); emit("print", { n: lines.length, of: lines.length }); verdict("PASS"); }
function play() {
  timers.forEach(clearTimeout); timers = [];
  if (D.still()) { finishReceipt(); return; }
  stage.style.minHeight = stage.offsetHeight + "px";
  stage.classList.add("anim"); $$(".on", stage).forEach((e) => e.classList.remove("on"));
  emit("print", { n: 0, of: lines.length, restart: true });
  verdict("REGRESSION");
  const at = (ms, fn) => timers.push(setTimeout(fn, ms));
  let t = 350;
  lines.forEach((el, i) => {
    at(t, () => {
      el.classList.add("on"); emit("print", { n: i + 1, of: lines.length });
      if (el.classList.contains("verdict-wrap")) Sound.stamp(!!$(".good", el)); else if (!el.classList.contains("cut")) Sound.print();
    });
    t += el.classList.contains("verdict-wrap") ? 650 : el.classList.contains("note") ? 1100 : el.classList.contains("cut") ? 80 : 180;
  });
  at(t + 300, finishReceipt);
}
$("#replay").addEventListener("click", () => { if (root.classList.contains("still")) prefStill.set(false); play(); });
let played = false;
new IntersectionObserver(([e]) => { if (e.isIntersecting && !played) { played = true; play(); } }, { threshold: 0.35 }).observe($("#s4 .panel"));

/* ---------- header, current section ---------- */
const journey = $("#journey");
function journeyS() {
  const r = journey.getBoundingClientRect(), span = r.height - innerHeight;
  return clamp((-r.top / Math.max(1, span)) * 4, 0, 4);
}
D.journeyS = journeyS;
let lastY = scrollY;
const navLinks = $$(".sections a");
const sectionsFor = [["#loop", "#journey"], ["#window", "#window"], ["#download", "#download"], ["#questions", "#questions"]];
const sectionIO = new IntersectionObserver((ents) => {
  for (const e of ents) if (e.isIntersecting) {
    const id = "#" + e.target.id; const hit = sectionsFor.find((s) => s[1] === id);
    navLinks.forEach((a) => a.setAttribute("aria-current", String(!!hit && a.getAttribute("href") === hit[0])));
  }
}, { rootMargin: "-45% 0px -50% 0px" });
[journey, $("#window"), $("#download"), $("#questions")].forEach((el) => sectionIO.observe(el));

/* ---------- the boot: real progress from fonts and the world ---------- */
let pFonts = 0, pScene = 0, booted = false;
const bootPct = $("#boot-pct"), boot = $("#boot");
function bootProgress() {
  const p = clamp(0.1 + pFonts * 0.3 + pScene * 0.6);
  boot.style.setProperty("--p", p.toFixed(3)); bootPct.textContent = Math.round(p * 100) + "%";
  if (p >= 0.999 && !booted) { booted = true; try { sessionStorage.setItem("deepti.seen", "1"); } catch {} setTimeout(() => { root.classList.add("booted"); emit("intro"); }, 260); }
}
const fontsFor = (id) => {
  const cs = getComputedStyle(root);
  return ["--f-d", "--f-b", "--f-m"].map((v) => cs.getPropertyValue(v).split(",")[0].trim());
};
(async () => {
  const fams = [...new Set(fontsFor(D.look))];
  let done = 0;
  await Promise.all(fams.map((f) => document.fonts.load(`700 40px ${f}`).catch(() => {}).then(() => { done++; pFonts = done / fams.length; bootProgress(); })));
  measureAll();
})();
addEventListener("deepti:progress", (e) => { pScene = clamp(e.detail); bootProgress(); });
addEventListener("deepti:nowebgl", () => { pScene = 1; root.classList.add("booted"); bootProgress(); });
setTimeout(() => { if (!booted) { pScene = 1; pFonts = 1; bootProgress(); } }, 3000);
if (D.still()) { root.classList.add("booted"); }
bootProgress();

/* ---------- measuring ---------- */
function measureAll() { measureKinetic(); measureDive(); hsSetup(); root.classList.toggle("wide", innerWidth > 860); }
let rT; addEventListener("resize", () => { clearTimeout(rT); rT = setTimeout(measureAll, 120); });
document.fonts.addEventListener?.("loadingdone", () => measureAll());
fine.addEventListener?.("change", refreshMotion); reduce.addEventListener?.("change", refreshMotion);

/* ---------- the frame loop: springs for the cursor, magnets, letters and headings ---------- */
let sPrev = journeyS();
/* every measurement the frame needs is taken here, before any style is written, so the writes that follow never force a layout.
   Scene and things register their own reads with D.onRead. */
const RD = { jt: 0, jb: 0, jh: 1, ht: 0, dt: 0, db: 0, dh: 1, sl: 0, st: 0, tl: 0, tt: 0, tw: 0, th: 0, tradius: 0, tfs: 16, rects: [] };
const cls = (el, name, on) => { if (el.classList.contains(name) !== on) el.classList.toggle(name, on); };
function readFrame(now) {
  const jr = journey.getBoundingClientRect(); RD.jt = jr.top; RD.jb = jr.bottom; RD.jh = jr.height;
  RD.ht = hs.getBoundingClientRect().top;
  const dr = diveEl.getBoundingClientRect(); RD.dt = dr.top; RD.db = dr.bottom; RD.dh = dr.height;
  const sr = stageEl.getBoundingClientRect(); RD.sl = sr.left; RD.st = sr.top;
  for (const K of kinetics) { const r = K.el.getBoundingClientRect(); K.top = r.top; K.bottom = r.bottom; }
  for (const Rv of reveals) { const r = Rv.el.getBoundingClientRect(); Rv.top = r.top; Rv.bottom = r.bottom; }
  for (const F of flips) { const r = F.sec.getBoundingClientRect(); F.top = r.top; F.bottom = r.bottom; }
  if (!D.still() && fine.matches && D.pointer.inside) for (const m of magnets) { const r = m.el.getBoundingClientRect(); m.cx = r.left + r.width / 2; m.cy = r.top + r.height / 2; m.w = r.width; m.h = r.height; }
  if (root.classList.contains("has-cursor")) {
    refreshTarget(now);
    if (target && target.isConnected && (targetKind === "morph" || targetKind === "link" || targetKind === "text")) {
      const r = target.getBoundingClientRect();
      RD.tl = r.left; RD.tt = r.top; RD.tw = r.width; RD.th = r.height; RD.tb = r.bottom; RD.tr = r.right;
      if (targetKind === "morph") RD.tradius = parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0;
      if (targetKind === "text") RD.tfs = parseFloat(getComputedStyle(target).fontSize) || 18;
      if (targetKind === "link") RD.rects = [...target.getClientRects()].map((q) => ({ l: q.left, t: q.top, r: q.right, b: q.bottom, w: q.width }));
    }
  }
  for (const fn of D.reads) fn(now);
}
function frame(now, dt) {
  const still = D.still(), P = D.pointer, y = scrollY, vh = innerHeight;

  // header: hide while reading down, show on the way up
  const dy = y - lastY; lastY = y;
  cls(root, "scrolled", y > 20);
  if (!menuOpen && !document.querySelector(".top:focus-within")) {
    if (y > 320 && dy > 3) cls(root, "hide-top", true);
    else if (dy < -3 || y < 120) cls(root, "hide-top", false);
  }

  // journey progress and its velocity
  const s = clamp((-RD.jt / Math.max(1, RD.jh - vh)) * 4, 0, 4); D.s = s; D.vel += ((s - sPrev) / Math.max(dt, 1e-3) - D.vel) * Math.min(1, dt * 6); sPrev = s;
  cls(root, "past-journey", RD.jb < vh * 0.92);

  // features track
  if (root.classList.contains("hs-on")) {
    const p = clamp(-RD.ht / Math.max(1, hsDist));
    track.style.transform = `translate3d(${(-p * hsDist).toFixed(1)}px,0,0)`;
    const off = p * hsDist; let best = 0, bd = 1e9;
    featX.forEach((x, i) => { const d = Math.abs(x - off); if (d < bd) { bd = d; best = i; } });
    setHs(best);
  }

  // the cursor
  if (root.classList.contains("has-cursor")) {
    let tx = P.x, ty = P.y, tw = 38, th = 38, tr = 999, label = "", stretch = true, hover = false;
    if (target && !target.isConnected) target = null;
    if (targetKind === "morph" && target) {
      const pad = 7; tx = RD.tl + RD.tw / 2; ty = RD.tt + RD.th / 2; tw = RD.tw + pad * 2; th = RD.th + pad * 2;
      tr = Math.min(RD.tradius, 999) + pad; stretch = false; hover = true;
      // let the ring lean a little toward the pointer inside the thing
      tx += (P.x - tx) * 0.12; ty += (P.y - ty) * 0.12;
    } else if (targetKind === "link" && target && RD.rects.length) {
      let r = RD.rects[0];
      for (const q of RD.rects) if (P.y >= q.t - 4 && P.y <= q.b + 4) r = q;
      tx = r.l + r.w / 2; ty = r.b + 1; tw = r.w + 6; th = 3; tr = 3; stretch = false; hover = true;
    } else if (targetKind === "text" && target) {
      tw = 2.5; th = RD.tfs * 1.25; tr = 2;
    } else if (targetKind === "drag") {
      tw = th = 86; label = "Drag to spin"; hover = true;
    } else if (targetKind === "stay" && target) {
      tw = th = 86; label = "Stay in " + target.textContent.trim(); hover = true;
    } else if (D.sceneLabel && P.inside && !targetKind) { tw = th = 26; label = D.sceneLabel; }
    if (targetKind === "native") { cur.classList.add("hidden"); } else cur.classList.remove("hidden");
    if (!P.inside) cur.classList.add("hidden");
    // springs: position, size, radius (semi-implicit Euler, stiff and slightly underdamped)
    const k = 320, c = 2 * Math.sqrt(k) * 0.72, kS = 260, cS = 2 * Math.sqrt(kS) * 0.75;
    C.vx += ((tx - C.x) * k - C.vx * c) * dt; C.vy += ((ty - C.y) * k - C.vy * c) * dt; C.x += C.vx * dt; C.y += C.vy * dt;
    C.vw += ((tw - C.w) * kS - C.vw * cS) * dt; C.vh += ((th - C.h) * kS - C.vh * cS) * dt; C.w = Math.max(2, C.w + C.vw * dt); C.h = Math.max(2, C.h + C.vh * dt);
    C.r += (Math.min(tr, Math.max(C.w, C.h)) - C.r) * Math.min(1, dt * 18);
    C.pv += (-C.press * 400 - C.pv * 26) * dt; C.press += C.pv * dt; // press bounce
    const sp = Math.hypot(C.vx, C.vy), ang = Math.atan2(C.vy, C.vx), st = stretch ? Math.min(sp / 2600, 0.45) : 0;
    const sc = Math.max(0.6, 1 + C.press * 0.5);
    ring.style.width = C.w.toFixed(1) + "px"; ring.style.height = C.h.toFixed(1) + "px"; ring.style.borderRadius = C.r.toFixed(1) + "px";
    ring.style.transform = `translate3d(${(C.x - C.w / 2).toFixed(1)}px,${(C.y - C.h / 2).toFixed(1)}px,0) rotate(${ang}rad) scale(${(1 + st) * sc},${(1 - st * 0.55) * sc}) rotate(${-ang}rad)`;
    ring.style.transformOrigin = "50% 50%";
    C.dx += (P.x - C.dx) * Math.min(1, dt * 40); C.dy += (P.y - C.dy) * Math.min(1, dt * 40);
    dot.style.transform = `translate3d(${C.dx.toFixed(1)}px,${C.dy.toFixed(1)}px,0) scale(${P.down ? 1.9 : hover ? 0.6 : 1})`;
    clabel.style.translate = C.dx.toFixed(1) + "px " + C.dy.toFixed(1) + "px"; // translate, not left/top: no layout per frame
    if (label !== lastLabel) { lastLabel = label; if (label) clabel.textContent = label; cls(cur, "labelled", !!label); }
    cls(cur, "hover", hover); cls(cur, "text", targetKind === "text");
  }

  // magnets
  for (const m of magnets) {
    let tx = 0, ty = 0;
    if (!still && fine.matches && P.inside) {
      const cx = m.cx - m.x, cy = m.cy - m.y;
      const dx = P.x - cx, dy = P.y - cy, reach = Math.max(m.w, m.h) * 0.5 + 46;
      if (Math.abs(dx) < m.w / 2 + 46 && Math.abs(dy) < m.h / 2 + 40) { const f = 1 - Math.min(1, Math.hypot(dx, dy) / (reach * 1.4)); tx = dx * 0.32 * (0.4 + f); ty = dy * 0.4 * (0.4 + f); }
    }
    const k = 190, c = 2 * Math.sqrt(k) * 0.5;
    m.vx += ((tx - m.x) * k - m.vx * c) * dt; m.vy += ((ty - m.y) * k - m.vy * c) * dt; m.x += m.vx * dt; m.y += m.vy * dt;
    if (Math.abs(m.x) + Math.abs(m.y) + Math.abs(m.vx) + Math.abs(m.vy) > 0.02) {
      m.el.style.translate = `${m.x.toFixed(2)}px ${m.y.toFixed(2)}px`;
      if (m.inner) m.inner.style.translate = `${(m.x * 0.35).toFixed(2)}px ${(m.y * 0.35).toFixed(2)}px`;
    } else if (m.el.style.translate) { m.el.style.translate = ""; if (m.inner) m.inner.style.translate = ""; }
  }

  // kinetic type
  if (!still) {
    const kin = KIN[D.look] || KIN.night, px = P.x + scrollX, py = P.y + y;
    for (const K of kinetics) {
      if (K.bottom < -50 || K.top > vh + 50) continue;
      const R0 = K.giant ? 300 : 190;
      for (const L of K.chars) {
        const d = Math.hypot(px - L.x, (py - L.y) * 1.25), tf = P.inside && P.moved ? Math.exp(-(d * d) / (R0 * R0)) : 0;
        const k = 140, c = 2 * Math.sqrt(k) * 0.45; L.v += ((tf - L.f) * k - L.v * c) * dt; L.f += L.v * dt;
        const f = L.f; if (Math.abs(f) < 0.002 && Math.abs(L.v) < 0.002 && !L.dirty) continue;
        L.dirty = Math.abs(f) > 0.002;
        if (kin.axes) L.c.style.fontVariationSettings = kin.axes(clamp(f, -0.2, 1.2));
        const side = Math.sign(px - L.x) || 1, big = K.giant ? 1.8 : 1;
        L.c.style.transform = `translateY(${(-kin.lift * f * big).toFixed(2)}px) rotate(${(-side * kin.rot * f).toFixed(2)}deg) scale(${(1 + kin.scale * f).toFixed(4)})`;
        if (kin.swap) { if (L.on) { if (f < 0.35) L.on = false; } else if (f > 0.5) L.on = true; put(L, "col", L.c, "color", L.on ? DADA_SWAP[L.i % DADA_SWAP.length] : ""); }
      }
    }
  }

  if (!still) diveFrame(vh, dt); else { syncWorlds(vh, diveEl.getBoundingClientRect()); if (D.look !== D.home && !D.lookBusy) setLook(D.home, null, true); }

  // letter-by-letter copy: progress follows the paragraph's place in the window
  if (!still) for (const Rv of reveals) {
    const p = Math.round(clamp((vh * 0.9 - Rv.top) / (vh * 0.36)) * 200) / 200;
    if (p === Rv.p) continue; Rv.p = p;
    const n = Rv.chars.length;
    for (let i = 0; i < n; i++) {
      const q = clamp(p * 1.7 - (i / n) * 0.7), c = Rv.chars[i];
      c.style.opacity = (0.08 + 0.92 * q).toFixed(3); c.style.transform = q >= 1 ? "" : `translateY(${((1 - q) * 0.5).toFixed(3)}em)`;
    }
  }

  // flipping station headings
  if (!still) for (const F of flips) {
    if (F.bottom < -vh || F.top > vh * 1.5) continue;
    const enter = clamp((vh * 0.92 - F.top) / (vh * 0.55)), leave = clamp((vh * 0.18 - F.bottom + vh * 0.5) / (vh * 0.45));
    F.chars.forEach((c, i) => {
      const n = F.chars.length, pe = clamp(enter * 1.5 - (i / n) * 0.5), e = 1 - Math.pow(1 - pe, 3);
      const pl = clamp(leave * 1.5 - ((n - 1 - i) / n) * 0.5), l = pl * pl;
      put(F.last[i] ||= {}, "tf", c, "transform", `translateY(${((1 - e) * 0.45).toFixed(3)}em) rotateX(${((1 - e) * -100).toFixed(1)}deg) rotateY(${(l * 85).toFixed(1)}deg) translateZ(${(l * -40).toFixed(1)}px)`);
      put(F.last[i], "op", c, "opacity", (e * (1 - l * 0.9)).toFixed(3));
    });
  }
}

/* ---------- one loop for the whole page: the interface first, then the WebGL scenes that subscribed ---------- */
const subs = [];
D.onFrame = (fn) => { subs.push(fn); };
D.reads = []; D.onRead = (fn) => { D.reads.push(fn); }; // a subscriber's measurements, taken in the read phase before any writes
const TEST = /[?&]test\b/.test(location.search);
let clock = performance.now(), lastTick = clock;
function tick(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastTick) / 1000)); lastTick = now;
  if (inited) { readFrame(now); frame(now, dt); }
  for (const fn of subs) { if (fn.dead) continue; try { fn(now, dt); } catch (e) { fn.dead = true; console.error(e); } }
  if (!TEST) requestAnimationFrame(tick);
}
// tests drive the clock by hand: ?test stops the animation frames and window.__step(n, ms) advances them
if (TEST) window.__step = (n = 1, ms = 1000 / 60) => { for (let i = 0; i < n; i++) { clock += ms; tick(clock); } };

/* ---------- start ---------- */
refreshMotion();
measureAll();
inited = true;
if (!TEST) requestAnimationFrame(tick);
emit("ui-ready");
// the other looks' faces are fetched once the page is idle, so a look switch (or a borrowed look in the dive) never waits on a download
setTimeout(() => { for (const l of LOOKS) if (l.id !== D.look) { looksFonts(l.id); iconReady(iconUrl(l.id, true)); iconReady(iconUrl(l.id)); } }, 2500);

/* support popover: opens from "Buy me a treat", closes on Escape, the x or a click outside the card; focus stays inside while open */
{
  const sup = $("#support"), card = $(".support-card", sup), copy = $("#upi-copy");
  let from = null;
  const focusables = () => $$("a[href],button", card).filter((n) => !n.hidden && n.offsetParent !== null);
  const closeSupport = () => {
    if (sup.hidden) return;
    sup.classList.remove("on"); root.classList.remove("support-open");
    setTimeout(() => { sup.hidden = true; }, D.still() ? 0 : 250);
    from?.focus({ preventScroll: true });
  };
  const openSupport = (trigger) => {
    from = trigger; sup.hidden = false; root.classList.add("support-open");
    if (matchMedia("(pointer: coarse)").matches) $("#upi-app").hidden = false;
    requestAnimationFrame(() => { sup.classList.add("on"); card.focus({ preventScroll: true }); });
  };
  $$("[data-support-open]").forEach((b) => b.addEventListener("click", () => openSupport(b)));
  $$("[data-support-close]").forEach((b) => b.addEventListener("click", closeSupport));
  sup.addEventListener("click", (e) => { if (e.target === sup) closeSupport(); });
  document.addEventListener("keydown", (e) => {
    if (sup.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); closeSupport(); return; }
    if (e.key !== "Tab") return;
    const f = focusables(); if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === card)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  copy.addEventListener("click", async () => {
    const id = "chandreshbisht523@okicici";
    try { await navigator.clipboard.writeText(id); } catch {
      const t = document.createElement("textarea"); t.value = id; t.style.cssText = "position:fixed;opacity:0"; document.body.append(t); t.select(); try { document.execCommand("copy"); } catch {} t.remove();
    }
    copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy UPI ID"; }, 1600);
  });
}
