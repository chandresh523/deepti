import { api } from "./state.js";
import { openTerminal } from "./terminal.js";
import { openPanel } from "./panel.js";

const MUTE_KEY = "ab-chime-muted";
const $ = (s) => document.querySelector(s);
const pill = $("#agent-pill");
const muteBtn = $("#st-mute");
let muted = localStorage.getItem(MUTE_KEY) === "1";
let hideTimer = 0;
let audio = null;

function renderMute() {
  muteBtn.textContent = muted ? "♪ CHIME OFF" : "♪ CHIME ON";
  muteBtn.setAttribute("aria-pressed", String(!muted));
}
muteBtn.addEventListener("click", () => {
  muted = !muted;
  localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  renderMute();
  if (!muted) chime("done");
});
renderMute();

/** Two short sine blips; a falling pair for "finished", a rising insistent pair for "needs you". */
export function chime(kind) {
  if (muted) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const notes = kind === "approval" ? [660, 880] : [880, 587];
    const t0 = audio.currentTime;
    notes.forEach((freq, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const at = t0 + i * 0.13;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.22);
      osc.connect(gain).connect(audio.destination);
      osc.start(at);
      osc.stop(at + 0.25);
    });
  } catch { /* no audio device: the pill still shows */ }
}

/** The native page view paints above the DOM, so the pill must live entirely inside the status bar strip. */
function fitToStatusBar() {
  const bar = document.querySelector(".statusbar");
  if (!bar) return;
  const h = bar.getBoundingClientRect().height;
  pill.style.height = `${Math.max(18, h - 4)}px`;
  pill.style.bottom = "2px";
}
window.addEventListener("resize", () => { if (!pill.hidden) fitToStatusBar(); });

export function hidePill() {
  clearTimeout(hideTimer);
  pill.hidden = true;
  pill.classList.remove("in");
}

async function jump(notice) {
  hidePill();
  if (notice.kind === "approval") {
    if (notice.tabId) await api.activateTab(notice.tabId).catch(() => undefined);
    // Re-delivers the pending approval so the dialog opens on the right tab.
    window.dispatchEvent(new CustomEvent("ab:review-approval"));
  } else {
    await openTerminal();
  }
}

export function showNotice(notice) {
  clearTimeout(hideTimer);
  pill.className = `agent-pill ${notice.kind}`;
  pill.replaceChildren();
  const dot = document.createElement("i");
  const text = document.createElement("span");
  const title = document.createElement("b");
  title.textContent = notice.title;
  text.append(title, document.createTextNode(` ${notice.detail}`));
  const go = document.createElement("button");
  go.textContent = notice.kind === "approval" ? "Review →" : "Jump to Terminal →";
  go.addEventListener("click", () => void jump(notice));
  const x = document.createElement("button");
  x.className = "x";
  x.setAttribute("aria-label", "Dismiss");
  x.textContent = "×";
  x.addEventListener("click", hidePill);
  pill.append(dot, text, go, x);
  pill.hidden = false;
  fitToStatusBar();
  requestAnimationFrame(() => pill.classList.add("in"));
  chime(notice.kind);
  // An approval keeps waiting for the human; a completion fades on its own.
  if (notice.kind === "done") hideTimer = window.setTimeout(hidePill, 9000);
}

api.onAgentNotify(showNotice);
api.onAgentNotifyClick((n) => void jump(n));
