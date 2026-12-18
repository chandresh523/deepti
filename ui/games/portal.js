// New Tab game portal: the hero panel advertises the active theme's game and expands into a full-viewport arena.
import { createArena } from "./engine.js";
import { createLeaderboard } from "./leaderboard.js";
import kage from "./manga.js";
import gantry from "./claw.js";
import dada from "./dada.js";
import oryzo from "./oryzo.js";
import abduction from "./abduction.js";
import aday from "./aday.js";
import atelier from "./atelier.js";
import geode from "./geode.js";
import lenticular from "./lenticular.js";
import spec from "./spec.js";
import glyph from "./glyph.js";
import atlas from "./atlas.js";

const GAMES = { manga: kage, claw: gantry, dada, oryzo, abduction, aday, atelier, geode, lenticular, spec, glyph, atlas };
const WORDS = { "kage-slash": ["KAGE", "SLASH"], "gantry-drop": ["GANTRY", "DROP"], "dada-rush": ["DADA", "RUSH"],
  "thermal-drift": ["THERMAL", "DRIFT"], "beam-sweep": ["BEAM", "SWEEP"], "coastline-run": ["COASTLINE", "RUN"], "section-cut": ["SECTION", "CUT"], "facet-crack": ["FACET", "CRACK"],
  "moire-flip": ["MOIRÉ", "FLIP"], "redline-snap": ["REDLINE", "SNAP"], "ascii-surge": ["ASCII", "SURGE"], "rotor-torque": ["ROTOR", "TORQUE"] };
const $ = (s, r = document) => r.querySelector(s);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const api = window.abGames ?? null;

let theme = document.documentElement.dataset.theme || "glass";
let arena = null;
let expanded = false;
const game = () => GAMES[theme] ?? kage;

const hero = $("#portal");
const face = $(".face", hero);
const arenaEl = $(".arena", hero);
const canvas = $("#g-canvas");
const preview = $("#g-preview");
const overlay = $(".g-overlay", hero);
const scoreEl = $("#g-score");
const statusEl = $("#g-status");
const modeBtn = $("#g-mode");
const muteBtn = $("#g-mute");
const ranksBtn = $("#g-ranks");
const lb = createLeaderboard({
  root: $("#g-drawer"), api, gameId: () => game().id, getMode: () => (arena?.mode ?? "human"),
});


function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
function button(label, fn, cls = "") { const b = el("button", cls, label); b.type = "button"; b.addEventListener("click", fn); return b; }

// ---- portal face (collapsed) -----------------------------------------------------------------------------
function paintFace() {
  const g = game(), [a, b] = WORDS[g.id];
  $("#g-title b").textContent = a; $("#g-title span").textContent = b;
  $("#g-sfx").textContent = g.sfx;
  $("#g-sub").textContent = g.sub;
  hero.setAttribute("aria-label", `Play ${g.title}`);
  hero.dataset.game = g.id;
}
let previewRaf = 0, previewAt = 0;
function previewLoop(now) {
  previewRaf = 0;
  if (expanded || document.hidden) return;
  if (now - previewAt > 66) {                                   // ~15 fps is plenty for a thumbnail
    previewAt = now;
    const r = preview.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    const w = Math.max(60, Math.round(r.width)), h = Math.max(40, Math.round(r.height));
    if (preview.width !== Math.round(w * d)) { preview.width = Math.round(w * d); preview.height = Math.round(h * d); }
    const c = preview.getContext("2d");
    c.setTransform(d, 0, 0, d, 0, 0);
    game().preview?.(c, w, h, now / 1000, theme);
  }
  // a thumbnail needs ~15 fps, so wake at that rate instead of every display frame
  previewRaf = setTimeout(() => { previewRaf = inView ? requestAnimationFrame(previewLoop) : 0; }, 50);
}
let inView = true;
const startPreview = () => { if (!previewRaf && inView && !document.hidden) previewRaf = requestAnimationFrame(previewLoop); };
new IntersectionObserver((entries) => { inView = entries.some((e) => e.isIntersecting); if (inView) startPreview(); }).observe(preview);

// ---- arena (expanded) --------------------------------------------------------------------------------------
function ui() {
  return {
    theme: () => theme,
    drawerOpen: () => lb.isOpen,
    score(n, status) { scoreEl.textContent = String(n); statusEl.textContent = status; },
    setState(state, data = {}) {
      hero.dataset.state = state;
      modeBtn.textContent = `MODE: ${arena?.mode === "agent" ? "AI AGENT" : "HUMAN"}`;
      modeBtn.disabled = state === "playing";
      muteBtn.textContent = arena?.muted ? "SOUND OFF" : "SOUND ON";
      overlay.replaceChildren();
      overlay.hidden = state === "playing";
      if (state === "playing") { canvas.focus({ preventScroll: true }); return; }
      const g = game(), box = el("div", "g-card");
      if (state === "ready" || state === "starting") {
        box.append(el("h2", "", g.title), el("p", "", g.help),
          button(state === "starting" ? "STARTING…" : "START ▸", () => arena.start(), "go"),
          el("p", "hint", `Press SPACE to start · ${arena?.mode === "agent" ? "AI AGENT run: ranked on the agent board" : "HUMAN run"}`));
      } else if (state === "paused") {
        box.append(el("h2", "", "PAUSED"), button("RESUME ▸", () => arena.togglePause(), "go"));
      } else if (state === "over") {
        box.append(el("h2", "", "GAME OVER"), el("p", "big", String(data.score)));
        const line = data.ranked ? `RANK #${data.rank} · ${data.board === "worldwide" ? "WORLDWIDE" : "LOCAL"} · ${arena.mode === "agent" ? "AI AGENT" : "HUMAN"}` : (data.error ?? "Submitting…");
        box.append(el("p", "hint", line), button("PLAY AGAIN ▸", () => arena.start(), "go"), button("RANKINGS", openRanks));
      }
      overlay.append(box);
      if (state === "over" && lb.isOpen) void lb.refresh();
    },
  };
}

function openRanks() { void lb.open(); }

function buildArena() {
  arena?.close();
  arena = createArena({ canvas, game: game(), api, ui: ui() });
}

function swap(fn) {
  if (document.startViewTransition && !reduce) {
    const vt = document.startViewTransition(fn);
    // a transition that a newer one replaces rejects these; they must not surface as page errors
    vt.ready.catch(() => {}); vt.updateCallbackDone.catch(() => {});
  } else fn();
}

function expand() {
  if (expanded) return;
  expanded = true;
  buildArena();
  swap(() => {
    hero.classList.add("expanded"); hero.removeAttribute("role"); hero.removeAttribute("tabindex");
    face.hidden = true; arenaEl.hidden = false;
    arena.open();
  });
}

function collapse(animate = true) {
  if (!expanded) return;
  expanded = false;
  lb.close();
  arena?.close();
  const done = () => {
    hero.classList.remove("expanded"); hero.setAttribute("role", "button"); hero.tabIndex = 0;
    face.hidden = false; arenaEl.hidden = true;
    // focus only once the hero is focusable again (its tabindex is restored above), or the focus is lost to the body
    hero.focus({ preventScroll: true });
  };
  if (animate) swap(done); else done();
  startPreview();
}

// The game opens only from the game itself (its title words, the PRESS TO PLAY line, or the live preview): not from the empty panel around them.
const hitsText = (node, x, y) => {
  const r = document.createRange(); r.selectNodeContents(node);
  return [...r.getClientRects()].some((q) => x >= q.left && x <= q.right && y >= q.top && y <= q.bottom);
};
const onGame = (e) => !!e.target.closest("#g-preview") || ["#g-title b", "#g-title span", ".cta"].some((s) => { const n = $(s, hero); return n && hitsText(n, e.clientX, e.clientY); });
hero.addEventListener("click", (e) => { if (!expanded && !e.target.closest("a") && onGame(e)) expand(); });
hero.addEventListener("pointermove", (e) => { hero.classList.toggle("on-game", !expanded && onGame(e)); });
hero.addEventListener("pointerleave", () => hero.classList.remove("on-game"));
hero.addEventListener("keydown", (e) => { if (!expanded && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); expand(); } });
// stopPropagation: the button lives inside the hero, whose click handler would re-expand it the moment we collapse.
$("#g-exit").addEventListener("click", (e) => { e.stopPropagation(); collapse(); });
window.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !expanded) return;
  e.preventDefault();
  if (lb.isOpen) lb.close(); else collapse();
}, true);
lb.onClose(() => lb.close());
ranksBtn.addEventListener("click", () => (lb.isOpen ? lb.close() : openRanks()));
modeBtn.addEventListener("click", () => arena.setMode(arena.mode === "agent" ? "human" : "agent"));
muteBtn.addEventListener("click", () => { arena.toggleMute(); muteBtn.textContent = arena.muted ? "SOUND OFF" : "SOUND ON"; });
document.addEventListener("visibilitychange", () => { if (!document.hidden) startPreview(); });

// The browser chrome calls this when the UI theme changes (see newtab.html).
window.__abPortal = {
  theme(name) {
    if (name === theme) return;
    theme = name;
    if (expanded) collapse(false);
    paintFace();
  },
  get expanded() { return expanded; },
};
paintFace();
startPreview();
