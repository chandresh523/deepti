import { api, guarded, say } from "./state.js";
import { fillAgentSelect, loadAgents, rememberAgent } from "./agents.js";

const $ = (s) => document.querySelector(s);
const dock = $("#terminal-dock");
const host = $("#term-host");
const toggle = $("#term-toggle");
const tabBar = $("#term-tabs");
const MAX_TABS = 6;
const tabs = new Map(); // id -> { term, fit, pane, name }
let active = 0;
let nextId = 1;

/** Resolve a CSS colour expression (var(), color-mix()…) to [r,g,b,a] through a throwaway element. */
const probe = document.createElement("i"); probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none"; document.body.append(probe);
function rgba(expr) {
  probe.style.color = ""; probe.style.color = expr;
  const m = getComputedStyle(probe).color.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
  return [m[0], m[1], m[2], m[3] ?? 1];
}
const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const css = ([r, g, b, a], alpha = a) => `rgba(${r}, ${g}, ${b}, ${alpha})`;

/** The terminal follows the active theme: glass is see-through with ink text, every other theme gets its darker
 *  colour as the ground and its lighter colour as the text. xterm's contrast guard keeps ANSI colours readable on either. */
function termTheme() {
  const ink = rgba("var(--ink)"); const paper = rgba("var(--paper)"); const red = rgba("var(--red)");
  const glass = document.documentElement.dataset.theme === "glass";
  const darkSurface = glass ? lum(ink) > 0.5 : true;
  const [bgC, fgC] = lum(ink) < lum(paper) ? [ink, paper] : [paper, ink];
  const fg = glass ? ink : fgC; const bg = glass ? [0, 0, 0, 0] : bgC;
  const ansi = darkSurface
    ? { black: "#2a2a2e", red: "#ff6b60", green: "#8fd48f", yellow: "#e6c971", blue: "#7fb0ff", magenta: "#d79bff", cyan: "#6fd6d6", white: "#e8e8ea", brightBlack: "#7d7d84", brightRed: "#ff8a80", brightGreen: "#a9e8a9", brightYellow: "#f3dc94", brightBlue: "#a3c6ff", brightMagenta: "#e6b8ff", brightCyan: "#94eaea", brightWhite: "#ffffff" }
    : { black: "#1d1d20", red: "#c0271d", green: "#1f7a2e", yellow: "#8a6500", blue: "#1f4fc4", magenta: "#8a2bb5", cyan: "#0b7285", white: "#55555c", brightBlack: "#6b6b72", brightRed: "#d63c31", brightGreen: "#2a9040", brightYellow: "#a37800", brightBlue: "#3a63d6", brightMagenta: "#a23fd0", brightCyan: "#1590a6", brightWhite: "#222226" };
  return { background: css(bg), foreground: css(fg), cursor: css(red), cursorAccent: css(bg[3] ? bg : darkSurface ? [13, 13, 13, 1] : [255, 255, 255, 1]), selectionBackground: css(fg, 0.28), ...ansi };
}
function restyle() {
  if (!tabs.size) return;
  const t = termTheme();
  for (const tab of tabs.values()) tab.term.options.theme = t;
  dock.style.setProperty("--term-ground", t.background);
}
// follow the theme live (theme picker, light/dark flip, incognito)
new MutationObserver(restyle).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-scheme", "data-incognito", "data-glass", "class", "style"] });
const front = () => tabs.get(active);
const refit = () => { if (!dock.hidden) front()?.fit.fit(); };
new ResizeObserver(refit).observe(host);
window.addEventListener("ab-prefs", () => {
  const n = window.AbPrefs?.settings?.terminal.fontSize;
  if (!n) return;
  for (const tab of tabs.values()) if (tab.term.options.fontSize !== n) tab.term.options.fontSize = n;
  refit();
});
api.onTermData(({ id, chunk }) => tabs.get(id)?.term.write(chunk));
api.onTermExit(async ({ id, code }) => {
  if (!tabs.has(id) || await api.termRunning(id)) return; // closed, or a new shell is already running in this tab
  tabs.get(id)?.term.write(`\r\n\x1b[31m[shell exited${code === null ? "" : ` (${code})`} — press Restart]\x1b[0m\r\n`);
});

function paintTabs() {
  tabBar.replaceChildren();
  for (const [id, tab] of tabs) {
    const wrap = document.createElement("span");
    wrap.className = "term-tab";
    const pick = document.createElement("button");
    pick.type = "button"; pick.className = "term-pick"; pick.textContent = tab.name;
    pick.setAttribute("aria-pressed", String(id === active));
    pick.addEventListener("click", () => { select(id); front().term.focus(); });
    const close = document.createElement("button");
    close.type = "button"; close.className = "term-x"; close.textContent = "×";
    close.setAttribute("aria-label", `Close ${tab.name}`);
    close.addEventListener("click", () => void closeTab(id));
    wrap.append(pick, close);
    tabBar.append(wrap);
  }
  const add = document.createElement("button");
  add.type = "button"; add.id = "term-new"; add.textContent = "+";
  add.title = "New terminal: run another agent beside this one";
  add.setAttribute("aria-label", "New terminal");
  add.disabled = tabs.size >= MAX_TABS;
  add.addEventListener("click", () => void newTerminal());
  tabBar.append(add);
}

function select(id) {
  active = id;
  void api.termSelect(id);
  for (const [key, tab] of tabs) tab.pane.hidden = key !== id;
  paintTabs();
  refit();
}

function create() {
  const id = nextId++;
  const pane = document.createElement("div");
  pane.className = "term-pane";
  host.append(pane);
  const term = new window.Terminal({
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: window.AbPrefs?.settings?.terminal.fontSize ?? 13,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: false,
    allowTransparency: true,
    minimumContrastRatio: 4.5,
    theme: termTheme(),
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(pane);
  term.onData((data) => void api.termWrite(id, data));
  term.onResize(({ cols, rows }) => void api.termResize(id, cols, rows));
  tabs.set(id, { term, fit, pane, name: `Shell ${id}` });
  select(id);
  restyle();
}

async function startShell() {
  const { term, fit } = front();
  fit.fit();
  if (!(await api.termRunning(active))) await api.termStart(active, term.cols, term.rows);
}

export async function openTerminal() {
  dock.hidden = false;
  toggle.setAttribute("aria-pressed", "true");
  if (!tabs.size) create();
  await new Promise((r) => requestAnimationFrame(r));
  refit();
  await startShell();
  front().term.focus();
}

/** Another shell in its own tab; the ones already open keep running. */
export async function newTerminal() {
  if (tabs.size >= MAX_TABS) { say(`Up to ${MAX_TABS} terminals can be open at once`); return openTerminal(); }
  if (tabs.size) create();
  return openTerminal();
}

async function closeTab(id) {
  const tab = tabs.get(id);
  if (!tab) return;
  const order = [...tabs.keys()];
  const at = order.indexOf(id);
  tabs.delete(id);
  await api.termClose(id);
  tab.term.dispose();
  tab.pane.remove();
  if (!tabs.size) { active = 0; paintTabs(); closeTerminal(); return; }
  if (id === active) select(order[at + 1] ?? order[at - 1]); else paintTabs();
  front().term.focus();
}

export function closeTerminal() {
  dock.hidden = true;
  toggle.setAttribute("aria-pressed", "false");
}

export function toggleTerminal() {
  if (dock.hidden) void openTerminal(); else closeTerminal();
}

toggle.addEventListener("click", toggleTerminal);
$("#term-close").addEventListener("click", closeTerminal);
$("#term-restart").addEventListener("click", async () => {
  if (!front()) return openTerminal();
  await api.termClose(active);
  void api.termSelect(active);
  front().term.reset();
  await new Promise((r) => setTimeout(r, 150));
  await startShell();
  front().term.focus();
});
const agentSelect = $("#term-agent");
void loadAgents().then(({ agents }) => fillAgentSelect(agentSelect, agents)).catch(() => undefined);

/** Open the dock, then type the chosen agent's registered command into the shell. */
export async function launchAgentInTerminal(id) {
  rememberAgent(id);
  await openTerminal();
  if (await api.termBusy()) await newTerminal(); // an agent is already working in front: give this one its own tab
  const r = await guarded(() => api.launchAgent(id));
  if (!r) return;
  front().name = `${r.launched} ${active}`;
  paintTabs();
  say(`Started ${r.launched} in the embedded terminal`);
}
$("#term-launch").addEventListener("click", () => void launchAgentInTerminal(agentSelect.value));
window.addEventListener("ab:open-terminal", () => void openTerminal());

// drag the grip to resize the dock
const grip = $("#term-grip");
grip.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  grip.setPointerCapture(event.pointerId);
  const startY = event.clientY;
  const startH = dock.getBoundingClientRect().height;
  const move = (e) => {
    const max = window.innerHeight - 220;
    dock.style.height = `${Math.max(120, Math.min(max, startH + (startY - e.clientY)))}px`;
  };
  const up = () => { grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); };
  grip.addEventListener("pointermove", move);
  grip.addEventListener("pointerup", up);
});
