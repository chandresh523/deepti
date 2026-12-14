import { api, el, say } from "./state.js";
import { isPremium, isUnlocked, onLicense, openSupport } from "./support.js";

const KEY = "ab-ui-theme";
export const THEMES = [
  { id: "glass", name: "Glass", note: "The default. One seamless sheet of liquid glass over your desktop. Light or dark with your system; the pointer stirs the water.", x: true },
  { id: "manga", name: "Manga", note: "Cream paper, ink panels, red spot colour. Dots swell and ripple." },
  { id: "claw", name: "Claw", note: "Gray ground, black bars, LCD cabinet. A heavy claw on a rail." },
  { id: "dada", name: "Dada", note: "Flat colour sheets, serif and grotesque. Hard-cut square tiles." },
  // collector themes: each has a live scene (ui/scenes/<id>.js) that is only loaded when picked
  { id: "oryzo", name: "Oryzo", note: "Cork on a dark desk. Your pointer leaves heat; a rim of light drifts round the window.", x: true, premium: true },
  { id: "abduction", name: "Abduction", note: "Greyscale haze. You are the UFO; its beam lifts a crowd.", x: true, premium: true },
  { id: "aday", name: "A Day", note: "The sky follows your clock and re-inks the whole browser. Scroll scrubs the hour.", x: true, premium: true },
  { id: "atelier", name: "Atelier", note: "Paper and hairlines. A plan draws itself; click for the elevation.", x: true, premium: true },
  { id: "geode", name: "Geode", note: "Blush glass. Crystals grow where you move; click cracks the rock.", x: true, premium: true },
  { id: "lenticular", name: "Lenticular", note: "Black, white, grey. One lenticular card follows you and flips.", x: true, premium: true },
  { id: "spec", name: "Spec", note: "Inspector view: dashed outlines, W×H chips and pink redlines on whatever you point at.", x: true, premium: true },
  { id: "glyph", name: "Glyph", note: "A sunset film made of characters. The pointer is a pencil spotlight.", x: true, premium: true },
  { id: "atlas", name: "Atlas", note: "Engineering drawing. Orbit a wireframe motor; click to explode it.", x: true, premium: true },
];
const ids = THEMES.map((t) => t.id);
const isCollector = (id) => THEMES.some((t) => t.id === id && t.x);
const html = document.documentElement;
const button = document.querySelector("#themes-btn");
const menu = document.querySelector("#theme-menu");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const saved = localStorage.getItem(KEY);
// A supporter theme is applied only once the licence is confirmed (see onLicense below).
let current = ids.includes(saved) && !THEMES.find((t) => t.id === saved).premium ? saved : "glass";
let engines = null;
let open = false;

/** Cursor physics: manga keeps the halftone engine, claw and dada use the fx engine. */
function route(name) {
  const { dots, fx, scene } = engines;
  const manga = name === "manga", coll = isCollector(name);
  dots.canvas.style.opacity = manga ? "1" : "0";
  fx.canvas.style.opacity = !manga && !coll ? "1" : "0";
  scene.canvas.style.opacity = coll ? "1" : "0";
  if (!coll) scene.api.setTheme(null);
  if (manga) { fx.api.setTheme(null); dots.api.poke(); }
  else if (coll) { dots.api.cursor(null); fx.api.setTheme(null); void scene.api.setTheme(name); }
  else { dots.api.cursor(null); fx.api.setTheme(name); }
  engines.active = manga ? dots.api : coll ? scene.api : fx.api;
}

function applyNow(name) {
  html.dataset.theme = name;
  if (isCollector(name)) html.dataset.fam = "x"; else delete html.dataset.fam;
  if (name !== "aday") delete html.dataset.sky;
  current = name;
  localStorage.setItem(KEY, name);
  if (engines) route(name);
  paintMenu();
  void api.setUiTheme?.(name);
}

export function setTheme(name, origin) {
  if (!ids.includes(name) || name === current) return;
  if (isPremium(name) && !isUnlocked()) { toggleMenu(false); say(`${THEMES.find((t) => t.id === name).name} is coming soon`); return; } // collector themes are not available yet
  const label = THEMES.find((t) => t.id === name).name;
  if (document.startViewTransition && !reduce) {
    const r = (origin ?? button).getBoundingClientRect();
    html.style.setProperty("--wx", `${Math.round(r.left + r.width / 2)}px`);
    html.style.setProperty("--wy", `${Math.round(r.top + r.height / 2)}px`);
    document.startViewTransition(() => applyNow(name));
  } else {
    html.classList.add("theme-fade");
    applyNow(name);
    setTimeout(() => html.classList.remove("theme-fade"), 450);
  }
  say(`${label} theme`);
}

function paintMenu() {
  if (!menu.childElementCount) return;
  for (const node of menu.querySelectorAll(".theme-opt[data-id]")) {
    node.setAttribute("aria-checked", String(node.dataset.id === current));
    const locked = isPremium(node.dataset.id) && !isUnlocked();
    node.classList.toggle("locked", locked);
    node.disabled = locked; // not clickable, not focusable, until the Collector Pack ships
    node.setAttribute("aria-disabled", String(locked));
    const tick = node.querySelector(".tick");
    if (tick) tick.textContent = locked ? "SOON" : isPremium(node.dataset.id) ? "♥" : "●";
  }
}

function buildMenu() {
  menu.append(el("h3", "", "Themes"));
  let grouped = false;
  for (const t of THEMES) {
    if (t.premium && !grouped) { grouped = true; menu.append(el("h3", "group", "Collector Pack · coming soon")); }
    const item = el("button", "theme-opt");
    item.type = "button";
    item.setAttribute("role", "menuitemradio");
    item.dataset.id = t.id;
    const sw = el("span", `sw sw-${t.id}`);
    const copy = el("span");
    copy.append(el("b", "", t.name), el("small", "", t.note));
    item.append(sw, copy, el("span", "tick", t.premium ? "♥" : "●"));
    item.addEventListener("click", () => { setTheme(t.id); toggleMenu(false); });
    menu.append(item);
  }
  const donate = el("button", "theme-donate", "♥ Donate / Unlock Theme Pack");
  donate.type = "button";
  donate.addEventListener("click", () => { toggleMenu(false); void openSupport(); });
  menu.append(donate);
  const cur = el("button", "theme-opt cursor-opt");
  cur.type = "button"; cur.setAttribute("role", "menuitemcheckbox");
  const paintCur = () => { const on = !!window.AbPhys?.cursorOn?.(); cur.setAttribute("aria-checked", String(on)); cur.replaceChildren(el("span", "sw"), (() => { const c = el("span"); c.append(el("b", "", "Custom cursor"), el("small", "", on ? "On: a springy ring follows the pointer" : "Off: the system pointer (default)")); return c; })(), el("span", "tick", on ? "●" : "○")); };
  cur.addEventListener("click", () => { window.AbPhys?.setCursor(!window.AbPhys.cursorOn()); paintCur(); });
  paintCur();
  menu.insertBefore(cur, donate);
  paintMenu();
}

function toggleMenu(force) {
  open = force ?? !open;
  menu.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  void api.setOverlay(open); // native page view paints above the DOM, so hide it while the menu is open
  if (open) menu.querySelector(`.theme-opt[data-id="${current}"]`)?.focus();
  else button.focus({ preventScroll: true });
}

export function initThemes(dots, fx, scene) {
  engines = { dots, fx, scene };
  html.dataset.theme = current;
  if (isCollector(current)) html.dataset.fam = "x";
  route(current);
  buildMenu();
  button.addEventListener("click", () => toggleMenu());
  document.addEventListener("pointerdown", (e) => { if (open && !menu.contains(e.target) && e.target !== button && !button.contains(e.target)) toggleMenu(false); }, true);
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll(".theme-opt")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { items[(i + 1) % items.length].focus(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { items[(i - 1 + items.length) % items.length].focus(); e.preventDefault(); }
  });
  window.addEventListener("keydown", (e) => { if (open && e.key === "Escape") { toggleMenu(false); e.preventDefault(); } });
  window.addEventListener("blur", () => { if (open) toggleMenu(false); });
  void api.setUiTheme?.(current);
  onLicense((s) => {
    paintMenu();
    // Licence confirmed: bring back the saved supporter theme. Licence removed: leave it.
    if (s.unlocked && saved && isPremium(saved) && current !== saved) applyNow(saved);
    else if (!s.unlocked && isPremium(current)) applyNow("glass");
  });
  return () => engines.active;
}
