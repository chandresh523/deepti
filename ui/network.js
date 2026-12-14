import { active, api, guarded, say } from "./state.js";

/** Freeze & Mock Network from the command palette. Fixtures are named after the page and time. */
const fixtureName = () => {
  let host = "page";
  try { const u = new URL(active()?.url ?? ""); host = `${u.hostname}-${u.port || u.protocol.replace(":", "")}`; } catch { /* keep "page" */ }
  const t = new Date();
  return `${host} ${t.toISOString().slice(0, 10)} ${String(t.getHours()).padStart(2, "0")}${String(t.getMinutes()).padStart(2, "0")}`;
};

async function newest() {
  const list = await guarded(() => api.netList());
  if (!list?.length) { say("No fixtures yet. Record one first"); return null; }
  return [...list].sort((a, b) => b.createdAt - a.createdAt)[0];
}

async function mock(strict) {
  const fx = await newest();
  if (!fx) return;
  const r = await guarded(() => api.netMock(fx.slug, strict));
  if (r) say(`Mocking API calls from “${fx.name}”${strict ? " (strict: anything else fails)" : ""}`);
}

export const networkCommands = [
  ["Network: Record API calls into a fixture", "", async () => {
    const r = await guarded(() => api.netRecordStart(fixtureName()));
    if (r) say("Recording XHR/fetch responses. Use “Network: Stop recording” when done");
  }],
  ["Network: Stop recording and save the fixture", "", async () => {
    const r = await guarded(() => api.netRecordStop());
    if (r) say(`Saved fixture “${r.slug}” with ${r.entries} responses${r.skipped.length ? `, ${r.skipped.length} skipped` : ""}`);
  }],
  ["Network: Mock with the newest fixture", "", () => mock(false)],
  ["Network: Mock strictly (unrecorded calls fail)", "", () => mock(true)],
  ["Network: Stop mocking", "", async () => { if (await guarded(() => api.netMock(null))) say("Live network again"); }],
  ["Network: Status", "", async () => {
    const s = await guarded(() => api.netStatus());
    if (!s) return;
    if (s.recording) say(`Recording “${s.recording.name}”: ${s.recording.entries} responses so far`);
    else if (s.mocking) say(`Mocking “${s.mocking.name}”: ${s.mocking.hits} served, ${s.mocking.misses.length} not in the fixture`);
    else say("Live network: not recording or mocking");
  }],
];
