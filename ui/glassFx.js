/** Glass-only micro-interactions. Pointer-tracking sheen on glass controls: writes --mx/--my on the hovered control (one listener, rAF-throttled).
 *  Does nothing in other themes. */
const SEL = ".ghost, .tab, .rail button, .agent-button, .themes-btn, .mode-seg button, #new-tab, #new-incognito, .vibe-btn, .set-btn";
let queued = null;

function paint() {
  const { el, x, y } = queued; queued = null;
  const r = el.getBoundingClientRect();
  el.style.setProperty("--mx", `${x - r.left}px`);
  el.style.setProperty("--my", `${y - r.top}px`);
}

export function initGlassFx() {
  document.addEventListener("pointermove", (e) => {
    if (document.documentElement.dataset.theme !== "glass") return;
    const el = e.target instanceof Element ? e.target.closest(SEL) : null;
    if (!el) return;
    const had = queued !== null;
    queued = { el, x: e.clientX, y: e.clientY };
    if (!had) requestAnimationFrame(paint);
  }, { passive: true });
}

/** Opt-in interface tick (Settings > Appearance > Interface sounds): <40ms low-passed sine at ~12% volume, on primary actions. */
let audio = null;
export function tick() {
  if (!window.AbPrefs?.sounds) return;
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime; const o = audio.createOscillator(); const g = audio.createGain(); const f = audio.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = 1800; o.frequency.value = 880;
    g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
    o.connect(f).connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.04);
  } catch { /* audio unavailable: stay silent */ }
}
document.addEventListener("click", (e) => { if (e.target instanceof Element && e.target.closest(".fl-run, .solid, [data-approve]")) tick(); }, true);
