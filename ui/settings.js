import { active, api, el, guarded, say } from "./state.js";
import { ACCENTS, accentFor, contrast, patch, prefs, onPrefs } from "./prefs.js";
import { THEMES, setTheme } from "./themes.js";
import { isPremium, isUnlocked } from "./support.js";
import { togglePageTheme } from "./pageTheme.js";

const dialog = document.querySelector("#settings-dialog");
const nav = dialog.querySelector(".set-nav");
const pane = dialog.querySelector(".set-pane");
let section = "general";
let confirming = "";

const SECTIONS = [
  ["general", "General"], ["appearance", "Appearance"], ["privacy", "Privacy & security"], ["downloads", "Downloads"],
  ["editor", "Editor"], ["terminal", "Terminal & agents"], ["about", "Data & about"],
];

const S = () => prefs.settings;
const DOTS = { glass: "#7fb2ff", manga: "#d7261e", claw: "#444", dada: "#e8b800", oryzo: "#b98a5a", abduction: "#999", aday: "#f29b5c", atelier: "#8a8a8a", geode: "#e6a1b8", lenticular: "#222", spec: "#ff4fa3", glyph: "#f08a4b", atlas: "#2f6fb5" };

// ---- small controls ---------------------------------------------------------------------------------------------------

function row(label, hint, control) {
  const r = el("div", "set-row");
  const text = el("div", "set-text");
  text.append(el("b", "", label));
  if (hint) text.append(el("span", "", hint));
  r.append(text, control);
  return r;
}

function toggle(on, onChange, label) {
  const b = el("button", "set-toggle");
  b.type = "button"; b.setAttribute("role", "switch"); b.setAttribute("aria-checked", String(on)); b.setAttribute("aria-label", label);
  b.append(el("i"));
  b.addEventListener("click", () => { const next = b.getAttribute("aria-checked") !== "true"; b.setAttribute("aria-checked", String(next)); onChange(next); });
  return b;
}

function select(options, value, onChange, label) {
  const s = el("select", "set-select");
  s.setAttribute("aria-label", label);
  for (const [v, name] of options) { const o = el("option", "", name); o.value = String(v); s.append(o); }
  s.value = String(value);
  s.addEventListener("change", () => onChange(s.value));
  return s;
}

function stepper(value, min, max, onChange, label, unit = "") {
  const w = el("div", "set-step");
  const out = el("output", "", `${value}${unit}`);
  const mk = (txt, d, aria) => { const b = el("button", "", txt); b.type = "button"; b.setAttribute("aria-label", `${aria} ${label}`); b.addEventListener("click", () => { const n = Math.min(max, Math.max(min, Number(out.dataset.v ?? value) + d)); out.dataset.v = String(n); out.textContent = `${n}${unit}`; onChange(n); }); return b; };
  out.dataset.v = String(value);
  w.append(mk("−", -1, "Decrease"), out, mk("+", 1, "Increase"));
  return w;
}

function button(text, onClick, cls = "") {
  const b = el("button", `set-btn ${cls}`.trim(), text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

const group = (title) => el("h3", "set-group", title);

// ---- sections ---------------------------------------------------------------------------------------------------------

function general(c) {
  const s = S();
  c.append(group("Startup"));
  c.append(row("When Deepti starts", "Private tabs are never saved or restored.", select([["newtab", "Open a New Tab"], ["restore", "Continue where I left off"]], s.startup, (v) => patch({ startup: v }), "Startup behaviour")));
  c.append(group("Search"));
  const engines = (prefs.info?.engines ?? [["duckduckgo", "DuckDuckGo"]].map(([id, name]) => ({ id, name })));
  c.append(row("Search engine", "Used when you type something that is not an address.", select(engines.map((e) => [e.id, e.name]), s.searchEngine, (v) => patch({ searchEngine: v }), "Search engine")));
}

function accentRow() {
  const s = S();
  const current = s.appearance.accent;
  const wrap = el("div", "set-accent");
  const swatch = (id, name, color) => {
    const b = el("button", "set-sw");
    b.type = "button"; b.title = name; b.setAttribute("aria-label", `Accent: ${name}`); b.setAttribute("aria-pressed", String(current === id));
    if (color) b.style.setProperty("--c", color); else b.dataset.kind = id;
    b.addEventListener("click", () => void patch({ appearance: { accent: id } }));
    return b;
  };
  wrap.append(swatch("theme", "Theme default", null));
  for (const [name, hex] of ACCENTS) wrap.append(swatch(hex, name, hex));
  if (prefs.info?.systemAccent) wrap.append(swatch("system", "Match macOS", prefs.info.systemAccent));
  const custom = el("input", "set-color");
  custom.type = "color"; custom.setAttribute("aria-label", "Custom accent colour");
  custom.value = /^#[0-9a-f]{6}$/iu.test(current) ? current : "#2563eb";
  custom.addEventListener("change", () => void patch({ appearance: { accent: custom.value } }));
  wrap.append(custom);
  return wrap;
}

const MATERIALS = [
  ["under-window", "Standard", "The default frost"], ["popover", "Popover", "Soft and bright"],
  ["menu", "Menu", "Crisp, a little darker"], ["sheet", "Sheet", "Gentle blur"], ["header", "Header", "Clear, thin"],
  ["window", "Window", "Plain window material"], ["hud", "Smoked", "Dark, heavy blur"], ["fullscreen-ui", "Deep", "Dark and rich"],
];

function materialTiles(s) {
  const grid = el("div", "set-themes set-materials");
  for (const [id, name, hint] of MATERIALS) {
    const b = el("button", "set-theme"); b.type = "button"; b.setAttribute("aria-pressed", String(s.appearance.blurMaterial === id));
    b.append(el("span", "set-dot set-mat"), el("b", "", name), el("small", "", hint));
    b.addEventListener("click", () => { for (const x of grid.children) x.setAttribute("aria-pressed", "false"); b.setAttribute("aria-pressed", "true"); void patch({ appearance: { blurMaterial: id } }); });
    grid.append(b);
  }
  return grid;
}

function appearance(c) {
  const s = S();
  c.append(group("Theme"));
  const themes = el("div", "set-themes");
  const cur = document.documentElement.dataset.theme || "glass";
  for (const t of THEMES) {
    const locked = isPremium(t.id) && !isUnlocked();
    const b = el("button", "set-theme");
    b.type = "button"; b.disabled = locked; b.setAttribute("aria-pressed", String(t.id === cur));
    b.append(Object.assign(el("span", "set-dot"), { style: `--c:${DOTS[t.id] ?? "#888"}` }), el("b", "", t.name), el("small", "", locked ? "SOON" : ""));
    b.addEventListener("click", () => { setTheme(t.id); setTimeout(render, 500); });
    themes.append(b);
  }
  c.append(themes);
  c.append(group("Colour"));
  c.append(row("Accent colour", "Applies to every theme. Text on it switches between black and white automatically.", accentRow()));
  const ac = accentFor(s);
  if (ac) {
    const dark = matchMedia("(prefers-color-scheme: dark)").matches;
    const bg = dark ? "#16161a" : "#f4f4f6";
    const ratio = contrast(ac, bg);
    if (ratio < 3) c.append(el("p", "set-note", `This accent is hard to see against the ${dark ? "dark" : "light"} background (contrast ${ratio.toFixed(1)}:1). Try a stronger colour.`));
  }
  if (cur === "glass" || document.documentElement.dataset.glass) {
    const slider = el("input", "set-slider");
    slider.type = "range"; slider.min = "0"; slider.max = "100"; slider.value = String(s.appearance.glassFrost); slider.setAttribute("aria-label", "Glass frost");
    const out = el("output", "", `${s.appearance.glassFrost}%`);
    slider.addEventListener("input", () => { // live preview: no disk write until the thumb is released
      out.textContent = `${slider.value}%`;
      document.documentElement.style.setProperty("--frost", String(Number(slider.value) / 100));
      window.AbPrefs = { ...(window.AbPrefs ?? {}), glassFrost: Number(slider.value) };
    });
    slider.addEventListener("change", () => void patch({ appearance: { glassFrost: Number(slider.value) } }));
    const w = el("div", "set-slide"); w.append(el("small", "", "Clear"), slider, el("small", "", "Frosted"), out);
    c.append(row("Glass frost", "0% is the system blur alone; 100% lays an almost solid sheet over it. 50% is the default.", w));
  }
  c.append(group("Window blur"));
  c.append(el("p", "set-note", "The macOS material behind the window. Saved, and applied the moment you pick it. Try a few over your wallpaper."));
  c.append(materialTiles(s));
  c.append(group("Behaviour"));
  const pageOn = document.querySelector("#theme-toggle")?.getAttribute("aria-pressed") === "true";
  c.append(row("Re-skin websites", cur === "glass" ? "Not used in Glass: websites always show exactly as their authors made them. Pick another theme to restyle pages." : "Off by default: sites look the way their authors made them. Turning this on restyles pages to match the theme and can break some sites.", (() => { const t = toggle(pageOn && cur !== "glass", () => void togglePageTheme(), "Re-skin websites"); t.disabled = cur === "glass"; return t; })()));
  c.append(row("Cursor physics", "The halftone and ripple effects that follow the pointer.", toggle(!!window.AbPhys?.cursorOn?.(), (v) => { window.AbPhys?.setCursor?.(v); }, "Cursor physics")));
  c.append(row("Reduce motion", "Stops animations and transitions in the window.", toggle(s.appearance.reduceMotion, (v) => void patch({ appearance: { reduceMotion: v } }), "Reduce motion")));
  c.append(row("Frosted window", "Blurs the desktop behind the window with the system's own vibrancy (macOS). Looks best with Glass.", toggle(s.appearance.frostedWindow, (v) => void patch({ appearance: { frostedWindow: v } }), "Frosted window")));
  c.append(row("Interface sounds", "A soft tick when a flow step or approval completes. Off by default.", toggle(s.appearance.sounds, (v) => void patch({ appearance: { sounds: v } }), "Interface sounds")));
}

async function privacy(c) {
  c.append(group("Privacy Shield"));
  const tab = active();
  let enabled = true;
  try { if (tab) enabled = (await api.shieldStatus(tab.id)).enabled; } catch { /* no tab */ }
  const sh = toggle(enabled, (v) => void guarded(async () => { if (active()) await api.shieldSetEnabled(active().id, v); }), "Privacy Shield");
  sh.disabled = !tab;
  c.append(row("Block trackers and ads", "Also strips tracking parameters from links. Per-site choices are in the Shield button.", sh));
  c.append(group("Browsing data"));
  const boxes = el("div", "set-checks");
  const kinds = { cookies: true, cache: true };
  for (const [k, label] of [["cookies", "Cookies and site data"], ["cache", "Cached files"]]) {
    const l = el("label", "set-check"); const i = el("input"); i.type = "checkbox"; i.checked = true;
    i.addEventListener("change", () => { kinds[k] = i.checked; });
    l.append(i, el("span", "", label)); boxes.append(l);
  }
  const clear = button("Clear…", () => {
    const chosen = Object.keys(kinds).filter((k) => kinds[k]);
    if (!chosen.length) return;
    if (confirming !== "clear") { confirming = "clear"; clear.textContent = "Click again to clear"; clear.classList.add("danger"); setTimeout(() => { if (confirming === "clear") { confirming = ""; clear.textContent = "Clear…"; clear.classList.remove("danger"); } }, 4000); return; }
    confirming = ""; clear.textContent = "Clear…"; clear.classList.remove("danger");
    void guarded(async () => { await api.settingsClearData(chosen); say("Browsing data cleared. You are signed out of sites."); });
  });
  const w = el("div", "set-stack"); w.append(boxes, clear);
  c.append(row("Clear browsing data", "Signs you out of websites. Private tabs keep nothing on disk, so there is nothing to clear for them.", w));
  c.append(row("Where your data lives", "Everything stays on this Mac. Deepti has no account and sends no analytics.", button("Open data folder", () => void guarded(() => api.settingsOpenDataFolder()))));
}

function downloads(c) {
  const s = S();
  c.append(group("Downloads"));
  const where = el("div", "set-stack");
  where.append(el("code", "set-path", s.downloads.dir || `${prefs.info?.defaultDownloads ?? "Downloads"} (default)`));
  const btns = el("div", "set-inline");
  btns.append(button("Choose folder…", () => void guarded(async () => { await api.settingsChooseDownloadDir(); })), ...(s.downloads.dir ? [button("Use default", () => void patch({ downloads: { dir: "" } }))] : []));
  where.append(btns);
  c.append(row("Save files to", "", where));
  c.append(row("Ask where to save each file", "Shows the system save dialog for every download.", toggle(s.downloads.ask, (v) => void patch({ downloads: { ask: v } }), "Ask where to save")));
  c.append(row("Recent downloads", "", button("Open downloads list", () => { dialog.close(); document.querySelector("#dl-btn")?.click(); })));
}

function editor(c) {
  const e = S().editor;
  c.append(group("Code editor"));
  c.append(row("Font size", "", stepper(e.fontSize, 9, 32, (n) => void patch({ editor: { fontSize: n } }), "editor font size", " px")));
  c.append(row("Tab size", "", select([[2, "2 spaces"], [4, "4 spaces"], [8, "8 spaces"]], e.tabSize, (v) => void patch({ editor: { tabSize: Number(v) } }), "Tab size")));
  c.append(row("Wrap long lines", "", toggle(e.wordWrap, (v) => void patch({ editor: { wordWrap: v } }), "Wrap long lines")));
  c.append(row("Show minimap", "", toggle(e.minimap, (v) => void patch({ editor: { minimap: v } }), "Show minimap")));
  c.append(row("Line numbers", "", toggle(e.lineNumbers, (v) => void patch({ editor: { lineNumbers: v } }), "Line numbers")));
}

function terminal(c) {
  const t = S().terminal;
  c.append(group("Terminal"));
  c.append(row("Font size", "", stepper(t.fontSize, 9, 28, (n) => void patch({ terminal: { fontSize: n } }), "terminal font size", " px")));
  c.append(row("Use Deepti for agents", "Claude Code, Codex and Gemini started in the terminal open and inspect pages here instead of in Chrome. Applies to terminals you open next.", toggle(t.agentIntegration, (v) => void patch({ terminal: { agentIntegration: v } }), "Use Deepti for agents")));
  c.append(group("Agent connection"));
  c.append(row("Control address", "Local only (127.0.0.1). Agents need the private token file to use it.", el("code", "set-path", prefs.info?.controlAddress ?? "")));
  c.append(row("Token file", "Readable only by you.", el("code", "set-path", prefs.info?.tokenPath ?? "")));
  c.append(row("Connect another agent", "Opens the Agent panel with the one-line command for each tool.", button("Open Agent panel", () => { dialog.close(); document.querySelector("#agent-toggle")?.click(); })));
  c.append(group("Performance"));
  c.append(row("Memory limits", "See usage and change the memory budget for the current tab.", button("Open memory limits", () => { dialog.close(); document.querySelector("#meter")?.click(); })));
}

function about(c) {
  const i = prefs.info ?? {};
  c.append(group("Deepti"));
  c.append(row("Version", `Electron ${i.electron ?? "?"} · Chromium ${i.chrome ?? "?"} · ${i.platform ?? ""}`, el("code", "set-path", i.version ?? "")));
  c.append(row("Supporter pack", "Unlock the Collector themes and support development.", button("Support & licence…", () => { dialog.close(); window.dispatchEvent(new CustomEvent("ab:open-support")); })));
  c.append(group("Keyboard shortcuts"));
  const list = el("dl", "set-keys");
  for (const [k, d] of [["⌘ ,", "Settings"], ["⌘ T", "New tab"], ["⌃ `", "Terminal"], ["⇧ ⌘ A", "Agent panel"], ["⇧ ⌘ F", "Freeze tab"], ["⌥ ⌘ I", "Developer tools"], ["⇧ ⌘ M", "Re-skin websites"]]) { list.append(el("dt", "", k), el("dd", "", d)); }
  c.append(list);
  c.append(group("Reset"));
  const reset = button("Reset all settings…", () => {
    if (confirming !== "reset") { confirming = "reset"; reset.textContent = "Click again to reset everything"; reset.classList.add("danger"); setTimeout(() => { if (confirming === "reset") { confirming = ""; reset.textContent = "Reset all settings…"; reset.classList.remove("danger"); } }, 4000); return; }
    confirming = ""; reset.textContent = "Reset all settings…"; reset.classList.remove("danger");
    void guarded(async () => { await api.settingsReset(); say("Settings reset to defaults"); render(); });
  });
  c.append(row("Reset to defaults", "Does not touch bookmarks, projects, history or your licence.", reset));
}

const BUILD = { general, appearance, privacy, downloads, editor, terminal, about };

function render() {
  nav.replaceChildren();
  for (const [id, name] of SECTIONS) {
    const b = el("button", "", name);
    b.type = "button"; b.setAttribute("aria-current", String(id === section));
    b.addEventListener("click", () => { section = id; render(); });
    nav.append(b);
  }
  const content = el("div", "set-content");
  content.setAttribute("role", "region"); content.setAttribute("aria-label", SECTIONS.find(([id]) => id === section)[1]);
  content.append(el("h2", "", SECTIONS.find(([id]) => id === section)[1]));
  pane.replaceChildren(content);
  if (!S()) { content.append(el("p", "set-note", "Settings are not available yet.")); return; }
  void Promise.resolve(BUILD[section](content));
}

export async function openSettings(to) {
  if (to) section = to;
  confirming = "";
  render();
  await api.setOverlay(true); // the native page view paints above the DOM
  if (!dialog.open) dialog.showModal();
  pane.scrollTop = 0;
}

export function initSettings() {
  dialog.addEventListener("close", () => void api.setOverlay(false));
  dialog.querySelector(".set-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  document.querySelector("#settings-btn")?.addEventListener("click", () => void openSettings());
  window.addEventListener("ab:open-settings", (e) => void openSettings(e.detail));
  onPrefs(() => { if (dialog.open) render(); });
}
