import { api, guarded, say } from "./state.js";

/** One recording at a time, shared by the Flows pane, the Studio bar and the command palette. */
const st = { recording: false, count: 0, skipped: 0, banner: "", pending: null };
let timer = 0;
const emit = () => window.dispatchEvent(new CustomEvent("ab:recording", { detail: { recording: st.recording, count: st.count } }));

export const recState = () => st;

export async function startRecording(selfHeal = false) {
  if (st.recording) return true;
  const r = await guarded(() => api.macroStart(selfHeal === true));
  if (!r) return false;
  st.recording = true; st.count = 0; st.pending = null;
  say("Recording this tab. Passwords and codes are never recorded");
  timer = setInterval(async () => { const s = await api.macroStatus().catch(() => null); if (s) { st.count = s.steps; emit(); } }, 600);
  emit();
  return true;
}

/** Stops and keeps the result for the Flows pane to pick up with takeRecorded(). */
export async function stopRecording(name = "Recorded flow") {
  if (!st.recording) return null;
  clearInterval(timer);
  const r = await guarded(() => api.macroStop(name));
  st.recording = false;
  st.pending = r ?? null;
  emit();
  return r ?? null;
}

export const takeRecorded = () => { const p = st.pending; st.pending = null; return p; };

/** Window teardown or a tab closing under us: the main process ends the session, so drop the indicator too. */
export function resetRecording() { clearInterval(timer); st.recording = false; emit(); }
