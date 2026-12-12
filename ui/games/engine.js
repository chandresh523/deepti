// Shared arcade wrapper: fixed-step loop, seeded PRNG, input tracking, ranked-run plumbing.
// Pure helpers (mulberry32, fnvStep, runChecksum) are identical to src/domain/runRules.ts; a test pins them together.

export const FNV_START = 2166136261;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function fnvStep(hash, value) {
  let h = (hash ^ (value & 0xff)) >>> 0;
  h = Math.imul(h, 16777619) >>> 0;
  h = (h ^ ((value >>> 8) & 0xff)) >>> 0;
  return Math.imul(h, 16777619) >>> 0;
}

export async function runChecksum(p) {
  const text = `${p.id}|${p.gameId}|${p.mode}|${p.score}|${p.durationMs}|${p.inputs}|${p.inputDigest >>> 0}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Run id lives in the signed token's payload; the server recomputes the same checksum from it. */
export function tokenId(token) {
  try {
    const body = String(token).split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(body + "=".repeat((4 - (body.length % 4)) % 4))).id;
  } catch { return null; }
}

const WHY = {
  no_inputs: "Press a key or click at least once to rank",
  impossible_score_rate: "That score looked impossible, so it was not ranked",
  impossible_score_per_input: "That score looked impossible, so it was not ranked",
  seed_expired: "This run took too long to submit",
  seed_already_used: "This run was already submitted",
  run_too_short: "Survive 3 seconds to rank",
  checksum_mismatch: "Run data did not verify",
  slow_down: "Too many runs. Try again in a minute",
};
const STEP = 1 / 60;
const MUTE_KEY = "ab-game-mute";
const KEYS = new Map([
  ["Space", "action"], ["ArrowUp", "up"], ["KeyW", "up"], ["ArrowDown", "down"], ["KeyS", "down"],
  ["ArrowLeft", "left"], ["KeyA", "left"], ["ArrowRight", "right"], ["KeyD", "right"],
  ["KeyX", "alt"], ["KeyZ", "alt"], ["Enter", "action"],
]);
const CODES = { action: 1, up: 2, down: 3, left: 4, right: 5, alt: 6, pointer: 7 };

/**
 * createArena wires one game module into a <canvas>. `ui` supplies DOM hooks (overlay/HUD updates), `api` is
 * window.abGames (absent when the page is opened outside the browser: the game still plays, just unranked).
 */
export function createArena({ canvas, game, api, ui }) {
  const ctx = canvas.getContext("2d");
  let w = 0, h = 0, dpr = 1;
  let state = "ready"; // ready | playing | paused | over
  let mode = "human";
  let live = null;     // the running game instance
  let raf = 0, last = 0, acc = 0;
  let run = null;      // { token, board, id, seed } for a ranked run, or null when unranked
  let started = 0, pausedAt = 0, pausedTotal = 0;
  let inputs = 0, digest = FNV_START, frames = 0;
  let muted = localStorage.getItem(MUTE_KEY) === "1";
  let audio = null;

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    w = Math.max(320, Math.round(r.width)); h = Math.max(240, Math.round(r.height));
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    live?.resize?.(w, h);
  }

  function sfx(kind) {
    if (muted) return;
    try {
      audio ??= new AudioContext();
      const f = { jump: 520, hit: 110, good: 760, slash: 300, over: 90, chain: 980 }[kind] ?? 400;
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = kind === "hit" || kind === "over" ? "sawtooth" : "square";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.05, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.14);
      o.connect(g).connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.15);
    } catch { /* no audio device */ }
  }

  function track(name, t) {
    inputs++;
    digest = fnvStep(digest, ((Math.round(t / 16) & 0xfff) << 3) | (CODES[name] ?? 0));
  }

  function onKey(e, down) {
    if (state === "ready" || state === "over") {
      if (down && !e.repeat && (e.code === "Space" || e.code === "Enter") && !ui.drawerOpen()) { e.preventDefault(); start(); }
      return;
    }
    if (e.code === "KeyP" && down && !e.repeat) { togglePause(); return; }
    const name = KEYS.get(e.code);
    if (!name || state !== "playing") return;
    e.preventDefault();
    if (down && !e.repeat) track(name, performance.now() - started - pausedTotal);
    live.key?.(name, down);
  }

  function onPointer(e) {
    if (state !== "playing") return;
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    if (e.type === "pointerdown") track("pointer", performance.now() - started - pausedTotal);
    live.pointer?.(e.type === "pointerdown" ? "down" : e.type === "pointerup" ? "up" : "move", x, y, e.button);
  }

  async function start() {
    if (state === "playing") return;
    ui.setState("starting");
    run = null;
    try {
      if (api) {
        const r = await api.start(game.id, mode);
        run = { token: r.token, board: r.board, id: tokenId(r.token), seed: r.seed >>> 0 };
      }
    } catch { run = null; }
    const seed = run?.seed ?? ((Math.random() * 2 ** 32) >>> 0);
    live = game.create({ rng: mulberry32(seed), w, h, sfx, theme: ui.theme() });
    live.resize?.(w, h);
    inputs = 0; digest = FNV_START; frames = 0; acc = 0; pausedTotal = 0;
    started = performance.now(); last = started;
    state = "playing";
    ui.setState("playing", { ranked: Boolean(run), mode });
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  function togglePause() {
    if (state === "playing") { state = "paused"; pausedAt = performance.now(); ui.setState("paused"); }
    else if (state === "paused") { pausedTotal += performance.now() - pausedAt; last = performance.now(); state = "playing"; ui.setState("playing", { ranked: Boolean(run), mode }); raf = requestAnimationFrame(loop); }
  }

  function loop(now) {
    if (state !== "playing") return;
    acc += Math.min(0.1, (now - last) / 1000);
    last = now;
    while (acc >= STEP && !live.over) { live.update(STEP); acc -= STEP; frames++; }
    live.draw(ctx, now, dpr);
    ui.score(live.score, live.status?.() ?? "");
    if (live.over) { void finish(now); return; }
    raf = requestAnimationFrame(loop);
  }

  async function finish(now) {
    state = "over";
    sfx("over");
    const durationMs = Math.round(now - started - pausedTotal);
    const result = { score: live.score, durationMs, ranked: false, rank: null, board: run?.board ?? null, error: null };
    ui.setState("over", result);
    if (!run || !api) { result.error = api ? "Unranked run" : "Open in the browser app to rank"; ui.setState("over", result); return; }
    if (durationMs < 3000) { result.error = "Survive 3 seconds to rank"; ui.setState("over", result); return; }
    try {
      const body = { token: run.token, score: live.score, durationMs, inputs, inputDigest: digest >>> 0 };
      body.checksum = await runChecksum({ id: run.id, gameId: game.id, mode, ...body });
      body.board = run.board;
      const r = await api.submit(body);
      result.ranked = true; result.rank = r.rank; result.board = r.board;
    } catch (e) {
      const code = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, "");
      result.error = WHY[code] ?? code;
    }
    ui.setState("over", result);
  }

  let idleRaf = 0;
  function drawIdle() {
    if (state !== "ready") return;
    if (game.preview) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); game.preview(ctx, w, h, performance.now() / 1000, ui.theme()); }
    idleRaf = requestAnimationFrame(drawIdle);
  }

  const onDown = (e) => onKey(e, true), onUp = (e) => onKey(e, false);
  const ptr = (e) => onPointer(e);
  return {
    open() {
      resize();
      window.addEventListener("keydown", onDown, true); window.addEventListener("keyup", onUp, true);
      canvas.addEventListener("pointerdown", ptr); canvas.addEventListener("pointermove", ptr); canvas.addEventListener("pointerup", ptr);
      window.addEventListener("resize", resize);
      state = "ready"; ui.setState("ready", { mode });
      cancelAnimationFrame(idleRaf); idleRaf = requestAnimationFrame(drawIdle);
    },
    close() {
      cancelAnimationFrame(raf); cancelAnimationFrame(idleRaf); state = "ready";
      window.removeEventListener("keydown", onDown, true); window.removeEventListener("keyup", onUp, true);
      canvas.removeEventListener("pointerdown", ptr); canvas.removeEventListener("pointermove", ptr); canvas.removeEventListener("pointerup", ptr);
      window.removeEventListener("resize", resize);
    },
    resize, start, togglePause,
    setMode(m) { if (state === "playing") return; mode = m === "agent" ? "agent" : "human"; ui.setState(state, { mode }); },
    get mode() { return mode; },
    get muted() { return muted; },
    toggleMute() { muted = !muted; localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); return muted; },
    get state() { return state; },
  };
}
