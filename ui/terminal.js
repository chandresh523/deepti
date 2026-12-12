import { api, guarded, say } from "./state.js";
import { fillAgentSelect, loadAgents, rememberAgent } from "./agents.js";

const $ = (s) => document.querySelector(s);
const dock = $("#terminal-dock");
const host = $("#term-host");
const toggle = $("#term-toggle");
let term = null;
let fit = null;

function ensure() {
  if (term) return;
  term = new window.Terminal({
    fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
    fontSize: 13,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: false,
    theme: {
      background: "#0d0d0d", foreground: "#f1e8d0", cursor: "#d7261e", cursorAccent: "#0d0d0d",
      selectionBackground: "#4b4b4e",
      black: "#0d0d0d", red: "#d7261e", green: "#b9b19a", yellow: "#e7dcc0",
      blue: "#9a9a9e", magenta: "#e8584f", cyan: "#c9c9cc", white: "#f1e8d0",
      brightBlack: "#6b6b6e", brightRed: "#ff5a4d", brightGreen: "#f1e8d0", brightYellow: "#faf5e6",
      brightBlue: "#c9c9cc", brightMagenta: "#ff8a80", brightCyan: "#faf5e6", brightWhite: "#ffffff",
    },
  });
  fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(host);
  term.onData((data) => void api.termWrite(data));
  term.onResize(({ cols, rows }) => void api.termResize(cols, rows));
  api.onTermData((chunk) => term.write(chunk));
  api.onTermExit(async (code) => {
    if (await api.termRunning()) return; // an old shell ending while a new one (another project) is already running
    term.write(`\r\n\x1b[31m[shell exited${code === null ? "" : ` (${code})`} — press Restart]\x1b[0m\r\n`);
  });
  new ResizeObserver(() => { if (!dock.hidden) fit.fit(); }).observe(host);
}

async function startShell() {
  fit.fit();
  if (!(await api.termRunning())) await api.termStart(term.cols, term.rows);
}

export async function openTerminal() {
  dock.hidden = false;
  toggle.setAttribute("aria-pressed", "true");
  ensure();
  await new Promise((r) => requestAnimationFrame(r));
  await startShell();
  term.focus();
}

/** Clears the screen of the terminal view (a shell for another project is about to start). */
export function resetTerminal() {
  if (term) term.reset();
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
  await api.termKill();
  ensure();
  term.reset();
  await new Promise((r) => setTimeout(r, 150));
  await startShell();
  term.focus();
});
const agentSelect = $("#term-agent");
void loadAgents().then(({ agents }) => fillAgentSelect(agentSelect, agents)).catch(() => undefined);

/** Open the dock, then type the chosen agent's registered command into the shell. */
export async function launchAgentInTerminal(id) {
  rememberAgent(id);
  await openTerminal();
  const r = await guarded(() => api.launchAgent(id));
  if (r) say(`Started ${r.launched} in the embedded terminal`);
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
