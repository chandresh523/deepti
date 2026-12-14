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

// ---- Continuous background verification ------------------------------------------------------------
let lastFails = [];
api.onWatchStarted?.((p) => say(`Checking ${p.flows.length} flow${p.flows.length === 1 ? "" : "s"} after your save…`, 2500));
api.onWatchResult?.((r) => {
  if (r.status === "fail") {
    lastFails = [r, ...lastFails].slice(0, 5);
    say(`✗ Flow “${r.flow}” broke${r.failedStep ? ` at “${r.failedStep.label}”` : ""}. ⌘K → Verify: Show what broke`, 9000);
  } else if (r.status === "pass") say(`✓ Flow “${r.flow}” still passes (${(r.ms / 1000).toFixed(1)} s${r.mocked ? ", mocked API" : ""})`, 3000);
});

export const verifyCommands = [
  ["Repro: Export a bug bundle for this tab", "", async () => {
    const r = await guarded(() => api.reproExport({}));
    if (r) { say(`Saved ${r.file}. Replay: ${r.command}`, 15000); try { await navigator.clipboard.writeText(r.file); } catch { /* clipboard is a convenience */ } }
  }],
  ["Repro: Open a bug bundle", "", async () => {
    const r = await guarded(() => api.reproOpen());
    if (r) say(`Replayed “${r.title}”: ${r.status === "pass" ? "no failure this time" : "it fails again"}`, 9000);
  }],
  ["Visual QA: Check this page", "", async () => {
    const r = await guarded(() => api.qaRun());
    if (!r) return;
    const top = r.issues[0];
    say(top ? `${r.summary}. First: ${top.message}${top.source ? ` (${top.source.path}:${top.source.line})` : ""}` : r.summary, top ? 15000 : 4000);
    if (r.issues.length) console.table(r.issues.map((i) => ({ kind: i.kind, severity: i.severity, message: i.message, element: i.selector, source: i.source ? `${i.source.path}:${i.source.line}` : "" })));
  }],
  ["Verify: Re-check flows on every save", "", async () => {
    const s = await guarded(() => api.watchEnable(true));
    if (s) say("Watching the project: affected flows re-run in a hidden tab after each save");
  }],
  ["Verify: Stop watching saves", "", async () => { if (await guarded(() => api.watchEnable(false))) say("Stopped watching saves"); }],
  ["Verify: Show what broke", "", async () => {
    const s = await guarded(() => api.watchStatus());
    const fail = (s?.recent ?? []).find((r) => r.status === "fail") ?? lastFails[0];
    if (!fail) { say("Nothing broke in the recent background runs"); return; }
    const where = fail.failedStep ? `step “${fail.failedStep.label}”: ${fail.failedStep.error}` : "the flow failed";
    say(`“${fail.flow}” ${where}${fail.failingRequests[0] ? ` · ${fail.failingRequests[0].method} ${fail.failingRequests[0].url} → ${fail.failingRequests[0].status ?? fail.failingRequests[0].failure}` : ""}`, 15000);
  }],
];

// ---- IDE Companion: attach to the project already running in Cursor / VS Code / Neovim -------------------
export const companionCommands = [
  ["Companion: Attach to the project open in my editor", "", async () => {
    const s = await guarded(() => api.companionScan());
    if (!s) return;
    const best = s.candidates[0];
    if (!best) { say("No editor window or local dev server found. Open your project in Cursor, VS Code or Neovim and start its dev server"); return; }
    const r = await guarded(() => api.companionAttach(best.root));
    if (!r) return;
    const others = s.candidates.slice(1, 4).map((c) => c.root.split("/").pop()).join(", ");
    say(`${r.note}${r.url ? ` · ${r.url}` : " · no dev server running yet"}${others ? ` · also found: ${others}` : ""}`, 9000);
  }],
  ["Companion: Open source in Deepti's editor again", "", async () => { if (await guarded(() => api.companionDetach())) say("Source jumps open in Deepti's editor"); }],
];
