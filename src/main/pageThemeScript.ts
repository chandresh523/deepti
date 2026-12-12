/**
 * Runs inside the page. Recolours text, backgrounds and borders into the
 * cream / ink / charcoal palette (saturated colours become the red accent)
 * while leaving images, video, canvas and SVG untouched. Fully reversible.
 */
export function pageThemeScript(name: string, palette?: { ink: number[]; light: number[]; accent: number[]; text: number[]; ground: string; dark: boolean; glass?: boolean } | null): string {
  return `(() => {
  if (window.__abTheme) { window.__abTheme.on(); return; }
  const NAME = ${JSON.stringify(name)};
  const T = {
    manga: { ink: [13, 13, 13], light: [241, 232, 208], accent: [215, 38, 30], ground: "rgb(241, 232, 208)" },
    claw: { ink: [22, 22, 22], light: [226, 226, 226], accent: [216, 48, 78], text: [179, 32, 63], ground: "rgb(199, 199, 199)" },
    dada: { ink: [10, 10, 10], light: [246, 246, 246], accent: [132, 88, 242], text: [91, 52, 196], ground: "rgb(218, 218, 218)" },
  }[NAME] || ${JSON.stringify(palette ?? null)};
  const INK = T.ink, CREAM = T.light, RED = T.accent;
  // Collector palettes: dark themes put a light page onto ink; a page that is already dark keeps its orientation.
  function pageIsDark() {
    for (const el of [document.body, document.documentElement]) {
      const m = el && /^rgba?\\(([^)]+)\\)$/.exec(getComputedStyle(el).backgroundColor);
      if (!m) continue;
      const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number);
      if (p.length > 3 && p[3] === 0) continue;
      return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255 < 0.45;
    }
    // Both canvases are transparent (the Glass CSS clears them first): judge by the text instead, light text means a dark page.
    const t = document.body && /^rgba?\\(([^)]+)\\)$/.exec(getComputedStyle(document.body).color);
    if (t) { const q = t[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return (0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]) / 255 > 0.6; }
    return false;
  }
  let FLIP = false;
  const DADA_HUES = [[251, 73, 71], [61, 182, 0], [0, 130, 223], [132, 88, 242]];
  function lum01(p) { return (0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]) / 255; }
  function hue(r, g, b) {
    const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    if (!d) return 0;
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60; return h < 0 ? h + 360 : h;
  }
  const PROPS = ["color", "background-color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color"];
  const SKIP = new Set(["IMG","VIDEO","CANVAS","PICTURE","SVG","IFRAME","SCRIPT","STYLE","NOSCRIPT","OBJECT","EMBED","SOURCE","LINK","META","HEAD","TITLE","TRACK","AUDIO"]);
  const touched = new Map();
  const queue = new Set();
  let timer = 0, active = false, observer = null;

  function mapColor(prop, r, g, b, a, el) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sat = mx ? (mx - mn) / mx : 0;
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    let out;
    if (FLIP && prop === "background-color" && a < 1 && lum < 0.2) return "rgba(" + r + ", " + g + ", " + b + ", " + a + ")"; // scrims and shadows stay dark
    // A dark page already has its own dark-blue surfaces and tinted callouts: keep those neutral rather than flooding them with the accent hue.
    const darkSurface = prop === "background-color" && window.__abDarkPage && !FLIP && (lum < 0.45 || a < 0.5);
    if (sat > 0.45 && !darkSurface && !(prop === "color" && lum > 0.85)) {
      if (NAME === "dada" && prop !== "color") { const h = hue(r, g, b); out = h >= 75 && h < 165 ? DADA_HUES[1] : h >= 165 && h < 260 ? DADA_HUES[2] : h >= 260 && h < 330 ? DADA_HUES[3] : DADA_HUES[0]; }
      else out = prop === "color" && T.text ? T.text : RED;
    }
    else if (prop === "color" && el.tagName === "A" && lum <= 0.85) out = NAME === "manga" ? RED : (T.text || RED);
    else { const L = FLIP ? 1 - lum : lum; out = INK.map((c, i) => Math.round(c + (CREAM[i] - c) * L)); }
    return a < 1 ? "rgba(" + out.join(", ") + ", " + a + ")" : "rgb(" + out.join(", ") + ")";
  }

  // A big opaque wrapper (body, #app, main shell) would hide the dot background behind it.
  function isWrapper(el, cs) {
    if (window.__abDarkPage || el === document.documentElement) return false;
    if (cs.position === "fixed" || cs.position === "sticky") return false;
    if (el === document.body) return true;
    const r = el.getBoundingClientRect();
    return r.width >= window.innerWidth * 0.9 && r.height >= window.innerHeight * 0.5;
  }

  // Glass: panels become see-through (the WebGL lens behind the page, see glassPageScript, draws the glass); small controls get a light fill.
  // Big panels are marked data-ab-glass so the engine knows where to put a lens. Saturated colours (brand buttons) stay solid.
  function glassBg(el, cs, p, mapped) {
    const mx = Math.max(p[0], p[1], p[2]), mn = Math.min(p[0], p[1], p[2]);
    if (mx && (mx - mn) / mx > 0.45 && !(window.__abDarkPage && lum01(p) < 0.45)) return mapped; // brand colours stay solid; dark-blue page surfaces go glassy
    if (isWrapper(el, cs)) return "rgba(0, 0, 0, 0)";
    const dk = T.dark || window.__abDarkPage, r = el.getBoundingClientRect();
    if (r.width >= 80 && r.height >= 32 && r.width * r.height >= 2400) {
      el.setAttribute("data-ab-glass", r.width >= window.innerWidth * 0.9 ? "bar" : "panel");
      return dk ? "rgba(14, 18, 30, 0.1)" : "rgba(255, 255, 255, 0.06)";
    }
    return dk ? "rgba(255, 255, 255, 0.1)" : "rgba(255, 255, 255, 0.3)";
  }

  function paint(el) {
    if (!el || el.nodeType !== 1 || SKIP.has(el.tagName) || el.namespaceURI !== "http://www.w3.org/1999/xhtml") return;
    const cs = getComputedStyle(el);
    let rec = touched.get(el);
    for (const prop of PROPS) {
      const m = /^rgba?\\(([^)]+)\\)$/.exec(cs.getPropertyValue(prop));
      if (!m) continue;
      const parts = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number);
      const a = parts.length > 3 ? parts[3] : 1;
      if (a === 0 || parts.slice(0, 3).some(Number.isNaN)) continue;
      // Text colour inherits: a child of a repainted parent already shows the mapped value, so mapping it again would double-flip it.
      if (T.dark !== undefined && prop === "color" && el.parentElement && cs.getPropertyValue(prop) === getComputedStyle(el.parentElement).getPropertyValue(prop)) continue;
      let next = mapColor(prop, parts[0], parts[1], parts[2], a, el);
      if (T.glass && prop === "background-color") next = glassBg(el, cs, parts, next);
      else {
        if (NAME !== "manga" && prop === "background-color" && a === 1 && lum01(parts) > 0.965 && !isWrapper(el, cs)) next = T.ground;
        if (prop === "background-color" && a === 1 && isWrapper(el, cs)) next = "rgba(0, 0, 0, 0)";
      }
      if (rec && rec[prop] && rec[prop].set === cs.getPropertyValue(prop)) continue;
      if (!rec) { rec = {}; touched.set(el, rec); }
      if (!rec[prop]) rec[prop] = { value: el.style.getPropertyValue(prop), priority: el.style.getPropertyPriority(prop) };
      el.style.setProperty(prop, next, "important");
      rec[prop].set = el.style.getPropertyValue(prop) ? cs.getPropertyValue(prop) : "";
    }
  }

  function flush() {
    timer = 0;
    if (!active) return;
    const start = performance.now();
    for (const el of queue) {
      queue.delete(el);
      paint(el);
      if (performance.now() - start > 8) break;
    }
    if (observer) observer.takeRecords();
    if (queue.size) timer = setTimeout(flush, 16);
  }

  function enqueue(root) {
    if (root.nodeType !== 1) return;
    queue.add(root);
    for (const el of root.querySelectorAll("*")) queue.add(el);
    if (!timer) timer = setTimeout(flush, 0);
  }

  function paintCanvasBackground() {
    for (const el of [document.documentElement, document.body]) {
      if (!el) continue;
      if (getComputedStyle(el).backgroundColor === "rgba(0, 0, 0, 0)") continue;
      if (el !== document.body || !window.__abDarkPage) return;
    }
    const root = document.documentElement;
    if (!touched.has(root)) touched.set(root, {});
    const rec = touched.get(root);
    if (!rec["background-color"]) rec["background-color"] = { value: root.style.getPropertyValue("background-color"), priority: root.style.getPropertyPriority("background-color") };
    root.style.setProperty("background-color", T.ground, "important");
    rec["background-color"].set = getComputedStyle(root).getPropertyValue("background-color"); // so the observer does not map our own ground again
  }

  function on() {
    if (active) return;
    active = true;
    if (T.dark !== undefined) { window.__abDarkPage = pageIsDark(); FLIP = !!T.dark && !window.__abDarkPage; }
    enqueue(document.documentElement);
    observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "childList") r.addedNodes.forEach(enqueue);
        else if (r.target.nodeType === 1) { queue.add(r.target); if (!timer) timer = setTimeout(flush, 16); }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
    setTimeout(paintCanvasBackground, 50);
  }

  function off() {
    if (window.__abDots) window.__abDots.off();
    active = false;
    if (observer) { observer.disconnect(); observer = null; }
    clearTimeout(timer); timer = 0; queue.clear();
    for (const [el, rec] of touched) {
      for (const prop of Object.keys(rec)) {
        if (rec[prop].value) el.style.setProperty(prop, rec[prop].value, rec[prop].priority);
        else el.style.removeProperty(prop);
      }
    }
    touched.clear();
    if (T.glass) for (const el of document.querySelectorAll("[data-ab-glass]")) el.removeAttribute("data-ab-glass");
  }

  function pause() {
    if (window.__abDots) window.__abDots.off();
    active = false;
    if (observer) { observer.disconnect(); observer = null; }
    clearTimeout(timer); timer = 0; queue.clear();
  }

  window.__abTheme = { name: NAME, dispose: () => { off(); if (window.__abDots && window.__abDots.dispose) window.__abDots.dispose(); delete window.__abTheme; }, on: () => { if (window.__abDots) window.__abDots.on(); on(); }, off, pause, resume: () => { if (window.__abDots) window.__abDots.on(); on(); } };
  on();
})()`;
}

export const PAGE_THEME_OFF_SCRIPT = "window.__abTheme && window.__abTheme.off()";
