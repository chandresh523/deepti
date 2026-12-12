import { active, api, guarded, say } from "./state.js";
import { confirmDialog } from "./confirm.js";
import { openTerminal } from "./terminal.js";
import { syncViewport } from "./viewport.js";
import { recState } from "./recorder.js";
import { toggleRecord } from "./flows.js";

const $ = (s) => document.querySelector(s);
const html = document.documentElement;
const KEY = "ab.mode";
const bar = $("#vibe-bar");
const seg = $("#mode-seg");
const fix = $("#vibe-fix");
const pick = $("#vibe-pick");
const form = $("#vibe-edit");
const target = $("#vibe-target");
const instruction = $("#vibe-instruction");
let mode = localStorage.getItem(KEY) === "vibe" ? "vibe" : "eng";
let picking = false;
let pickForSource = false;
let pickedSelector = "";

export const currentMode = () => mode;

export function setMode(next) {
  if (next !== "eng" && next !== "vibe") return;
  mode = next;
  localStorage.setItem(KEY, next);
  html.dataset.mode = next;
  bar.hidden = next !== "vibe";
  for (const b of seg.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.mode === next));
  if (next !== "vibe") cancelPick();
  syncViewport();
  paintPreset(active());
}

/** The agent's terminal must be there before anything is sent to it. Opens it and says what to do when it is not running. */
async function agentReady() {
  if (await api.termRunning()) return true;
  await openTerminal();
  say("Start your agent in the terminal (pick one and press Launch), then try again", 8000);
  return false;
}

function busy(button, on) {
  button.disabled = on;
  button.setAttribute("aria-busy", String(on));
}

const sent = (r) => {
  window.dispatchEvent(new Event("ab:time-changed"));
  say(`${r.note} · Sent to your agent${r.submitted ? "" : ". It is waiting in the terminal: press Enter there to run it"}`, 9000);
  if (!r.submitted) window.dispatchEvent(new Event("ab:open-terminal"));
};

async function fixIt() {
  if (!(await agentReady())) return;
  busy(fix, true);
  say("Collecting errors and a screenshot…", 6000);
  const r = await guarded(() => api.vibeFix());
  busy(fix, false);
  if (r) sent(r);
}

function cancelPick() {
  if (!picking && form.hidden) return;
  picking = false;
  pickForSource = false;
  pick.setAttribute("aria-pressed", "false");
  form.hidden = true;
  instruction.value = "";
  void api.vibePickCancel().catch(() => undefined);
  syncViewport();
}

async function togglePick() {
  if (picking) { cancelPick(); say("Click to Edit off"); return; }
  if (!(await agentReady())) return;
  form.hidden = true;
  const r = await guarded(() => api.vibePickStart());
  if (!r) return;
  picking = true;
  pick.setAttribute("aria-pressed", "true");
  say("Hover the page and click what you want to change · Esc cancels", 9000);
}

function shortSelector(s) {
  return s.length > 70 ? `…${s.slice(-69)}` : s;
}

async function save() {
  const stamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const cp = await guarded(() => api.timeSave(`Checkpoint ${stamp}`));
  if (cp) { say(`Saved restore point: ${cp.label}`); window.dispatchEvent(new Event("ab:time-changed")); }
}

async function undo() {
  const found = await guarded(() => api.timeUndoInfo());
  if (found === undefined) return;
  if (!found) { say("Nothing to undo yet: no AI change has been recorded for this project"); return; }
  const when = new Date(found.checkpoint.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const yes = await confirmDialog({
    tag: "UNDO", title: "Undo the last AI change?", confirm: "Undo change",
    body: `This puts the project folder back to how it was just before the agent's last edit (“${found.checkpoint.label}”, ${when}). ${found.preview.summary}. The state you have right now is saved first, so you can bring it back from the Time Machine.`,
  });
  if (!yes) return;
  const r = await guarded(() => api.timeUndo(true));
  if (r) { say("Undone. Your previous state is kept in the Time Machine"); window.dispatchEvent(new Event("ab:time-changed")); }
}

function paintPreset(tab) {
  const mobile = tab?.preset === "strict-mobile";
  $("#vibe-mobile").setAttribute("aria-pressed", String(mobile));
  $("#vibe-desktop").setAttribute("aria-pressed", String(!mobile));
}

async function viewport(kind) {
  const tab = await guarded(() => api.vibeViewport(kind));
  if (tab) { paintPreset(tab); say(kind === "mobile" ? "Mobile limits on (256 MB, throttled CPU)" : "Desktop limits on"); }
}

/** Click-to-Source from either mode: pick an element and land on the line that produced it. */
async function pickSource() {
  if (picking) { cancelPick(); return; }
  form.hidden = true;
  const r = await guarded(() => api.vibePickStart());
  if (!r) return;
  picking = true;
  pickForSource = true;
  pick.setAttribute("aria-pressed", "true");
  say("Click the element whose source you want · Esc cancels", 9000);
}

const receipt = $("#vibe-receipt");
async function verify() {
  const button = $("#vibe-verify");
  busy(button, true);
  receipt.hidden = false;
  receipt.className = "vibe-receipt wait";
  receipt.textContent = "Checking…";
  const r = await guarded(() => api.verifyRun(true));
  busy(button, false);
  if (!r) { receipt.hidden = true; return; }
  receipt.className = `vibe-receipt ${r.verdict === "PASS" ? "pass" : "fail"}`;
  receipt.textContent = r.summary;
  receipt.title = [...r.reasons, ...r.notes].join("\n") || "Nothing new went wrong.";
  say(r.summary, 9000);
}

export const vibeCommands = [
  ["Code: Pick Element → Open in Editor", "", () => pickSource()],
  ["Verify: reload and check this page", "", () => verify()],
  ["Mode: ENG (full cockpit)", "", () => setMode("eng")],
  ["Mode: VIBE (just the page and the Studio bar)", "", () => setMode("vibe")],
  ["Vibe: Fix What's Broken", "", () => { setMode("vibe"); return fixIt(); }],
  ["Vibe: Click to Edit", "", () => { setMode("vibe"); return togglePick(); }],
  ["Vibe: Save Checkpoint", "", () => save()],
  ["Vibe: Undo Last AI Change", "", () => undo()],
];

export function initVibe() {
  seg.addEventListener("click", (e) => { const m = e.target.closest("button")?.dataset.mode; if (m) setMode(m); });
  fix.addEventListener("click", () => void fixIt());
  $("#vibe-verify").addEventListener("click", () => void verify());
  const rec = $("#vibe-record");
  rec.addEventListener("click", () => void toggleRecord());
  window.addEventListener("ab:recording", () => {
    const on = recState().recording;
    rec.setAttribute("aria-pressed", String(on));
    $("#vibe-record-label").textContent = on ? `Stop · ${recState().count} steps` : "Record Flow";
  });
  $("#vibe-open-src").addEventListener("click", () => window.dispatchEvent(new CustomEvent("ab:open-source", { detail: { selector: pickedSelector } })));
  pick.addEventListener("click", () => void togglePick());
  $("#vibe-save").addEventListener("click", () => void save());
  $("#vibe-undo").addEventListener("click", () => void undo());
  $("#vibe-agent").addEventListener("click", () => void openTerminal());
  $("#vibe-mobile").addEventListener("click", () => void viewport("mobile"));
  $("#vibe-desktop").addEventListener("click", () => void viewport("desktop"));
  $("#vibe-edit-cancel").addEventListener("click", () => { cancelPick(); say("Cancelled"); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = instruction.value.trim();
    if (!text) { instruction.focus(); return; }
    busy(form.querySelector("button[type=submit]"), true);
    const r = await guarded(() => api.vibeEdit(text));
    busy(form.querySelector("button[type=submit]"), false);
    if (r) { picking = false; pick.setAttribute("aria-pressed", "false"); form.hidden = true; instruction.value = ""; syncViewport(); sent(r); }
  });
  form.addEventListener("keydown", (e) => { if (e.key === "Escape") { cancelPick(); say("Cancelled"); } });
  api.onVibePicked((p) => {
    picking = false;
    pickedSelector = p.selector;
    if (pickForSource) {
      pickForSource = false;
      pick.setAttribute("aria-pressed", "false");
      void api.vibePickCancel().catch(() => undefined);
      window.dispatchEvent(new CustomEvent("ab:open-source", { detail: { selector: p.selector } }));
      return;
    }
    pick.setAttribute("aria-pressed", "false");
    target.textContent = `${p.ref ? `${p.ref} · ` : ""}${shortSelector(p.selector)}`;
    target.title = p.selector;
    form.hidden = false;
    syncViewport();
    instruction.focus();
  });
  api.onVibePickEnded((why) => {
    picking = false;
    pickForSource = false;
    pick.setAttribute("aria-pressed", "false");
    say(why === "cancelled" ? "Click to Edit cancelled" : why === "timeout" ? "Click to Edit timed out" : why === "navigated" ? "The page changed. Click to Edit stopped" : `Click to Edit: ${why}`);
  });
  api.onTabsChanged((snap) => paintPreset(snap.tabs.find((t) => t.id === snap.activeId)));
  setMode(mode);
}
