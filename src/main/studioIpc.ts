import { dialog, type BrowserWindow } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import { parsePresetId } from "../domain/governor";
import { redactUrl } from "../domain/redact";
import { buildEditPrompt, buildFixPrompt, planDispatch, type PickedElement, type ProjectRef } from "../domain/vibe";
import { collectBugReport } from "./bugReport";
import {
  AUTO_PREFIX, createCheckpoint, gitInfo, lastAiCheckpoint, listCheckpoints, previewRestore, restoreCheckpoint,
} from "./gitCheckpoints";
import { ProjectManager } from "./projectManager";
import type { TabManager } from "./tabManager";
import { takeScreenshot } from "./tabInput";
import type { TerminalSession } from "./terminal";
import { userDir } from "./userDir";
import { isLocalDevUrl, VibePicker } from "./vibePicker";

type Handle = <A extends unknown[]>(channel: string, fn: (manager: TabManager, ...args: A) => unknown) => void;

export interface StudioDeps {
  handle: Handle;
  window: () => BrowserWindow | null;
  send: (channel: string, payload?: unknown) => void;
  terminal: TerminalSession;
  projects: ProjectManager;
}

const KEEP_SHOTS = 10;
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** Saves a 1x PNG for the agent to look at. Private (0600) and trimmed to the latest few. */
function saveShot(base64: string): string {
  const dir = path.join(userDir(), "vibe");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `page-${Date.now()}.png`);
  fs.writeFileSync(file, Buffer.from(base64, "base64"), { mode: 0o600 });
  const old = fs.readdirSync(dir).filter((f) => /^page-\d+\.png$/u.test(f)).sort().slice(0, -KEEP_SHOTS);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return file;
}

/** IPC for the Studio: project launcher, Git Time Machine and Vibe Mode. All of it is chrome-only (never on the HTTP control server). */
export function registerStudioIpc(deps: StudioDeps): { dispose(): void; current(): string | null; dispatch(prompt: string): Promise<{ submitted: boolean }> } {
  const { handle, terminal, projects, send } = deps;
  const picker = new VibePicker();
  let current: string | null = null;
  let picked: { tabId: string; url: string; element: PickedElement } | null = null;

  // ---- dev-server output → chrome (batched so a chatty server cannot flood IPC) -----------------------
  let batch: Array<{ path: string; line: string }> = [];
  let timer: NodeJS.Timeout | null = null;
  projects.on("log", (entry: { path: string; line: string }) => {
    batch.push(entry);
    timer ??= setTimeout(() => { timer = null; const lines = batch; batch = []; send("project:log", lines); }, 80);
  });
  projects.on("state", (state: unknown) => send("project:state", state));

  const known = (dir: unknown): string => {
    if (typeof dir !== "string" || !projects.isKnown(dir)) throw new Error("Open that folder as a project first");
    return fs.realpathSync(dir);
  };
  const projectRef = (): ProjectRef | null => (current ? { name: path.basename(current), path: current } : null);
  const overview = async () => ({
    current,
    recent: projects.recent().map((r) => ({ ...projects.info(r.path), openedAt: r.openedAt })),
    git: current ? await gitInfo(current) : null,
  });

  handle("project:list", () => overview());
  handle("project:open", async () => {
    const win = deps.window();
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, { title: "Open a project folder", properties: ["openDirectory"] });
    const dir = result.filePaths[0];
    if (result.canceled || !dir) return null;
    const info = projects.open(dir);
    current = info.path;
    return overview();
  });
  handle("project:select", (_t, dir: unknown) => { current = known(dir); projects.open(current); return overview(); });
  handle("project:forget", (_t, dir: unknown) => {
    const d = known(dir);
    projects.forget(d);
    if (current === d) current = null;
    return overview();
  });
  handle("project:start", (_t, dir: unknown) => { current = known(dir); return projects.start(current); });
  handle("project:stop", async (_t, dir: unknown) => { await projects.stop(known(dir)); return projects.state(known(dir)); });
  handle("project:state", (_t, dir: unknown) => projects.state(known(dir)));
  handle("project:logs", (_t, dir: unknown) => projects.logs(known(dir)));
  handle("project:open-side", async (t, dir: unknown) => {
    const d = known(dir);
    const url = projects.state(d).url;
    if (!url) throw new Error("This project's server has not printed a local address yet");
    return t.createTab(url);
  });
  /** Next terminal opens inside the project; any shell already running elsewhere is closed first. */
  handle("project:agent", (_t, dir: unknown) => {
    const d = known(dir);
    current = d;
    if (terminal.running && terminal.cwd !== d) terminal.kill();
    terminal.setNextCwd(d);
    return { cwd: d, running: terminal.running };
  });

  // ---- Git Time Machine -----------------------------------------------------------------------------
  const here = (): string => {
    if (!current) throw new Error("Open a project first");
    return current;
  };
  handle("time:list", async () => (current ? { git: await gitInfo(current), checkpoints: await listCheckpoints(current) } : { git: null, checkpoints: [] }));
  handle("time:save", async (_t, label: unknown) => createCheckpoint(here(), text(label, 100) || "Checkpoint"));
  handle("time:preview", (_t, id: unknown) => previewRestore(here(), text(id, 40)));
  handle("time:restore", async (_t, id: unknown, confirmed: unknown) => restoreCheckpoint(here(), text(id, 40), { confirmed: confirmed === true }));
  handle("time:undo-info", async () => {
    const cp = current ? await lastAiCheckpoint(current).catch(() => null) : null;
    return cp ? { checkpoint: cp, preview: await previewRestore(here(), cp.id) } : null;
  });
  handle("time:undo", async (_t, confirmed: unknown) => {
    const cp = await lastAiCheckpoint(here());
    if (!cp) throw new Error("There is no AI change to undo yet");
    return restoreCheckpoint(here(), cp.id, { confirmed: confirmed === true, consume: true });
  });

  // ---- Vibe Mode ------------------------------------------------------------------------------------
  /** A restore point before the agent edits anything. Returns the note to show, or throws if it could not be made. */
  async function safeguard(label: string): Promise<{ label: string | null; note: string }> {
    if (!current) return { label: null, note: "No project is open, so no restore point was saved." };
    const info = await gitInfo(current);
    if (!info.isRepo) return { label: null, note: `No restore point: ${info.reason ?? "not a git repository"}.` };
    const cp = await createCheckpoint(current, `${AUTO_PREFIX}${label}`);
    return { label: cp.label, note: `Restore point saved: ${cp.label}` };
  }

  async function dispatch(prompt: string): Promise<{ submitted: boolean }> {
    if (!terminal.running) throw new Error("Start your agent first: open the terminal with Agent ▸ and launch one");
    const plan = planDispatch(prompt, terminal.agentRunning);
    terminal.write(plan.paste);
    if (plan.submit) setTimeout(() => terminal.write("\r"), 250).unref();
    return { submitted: plan.submit };
  }

  handle("vibe:fix", async (t) => {
    const id = t.snapshot().activeId;
    const tab = t.snapshot().tabs.find((x) => x.id === id);
    if (!id || !tab || tab.isNewTab) throw new Error("Open the page you want fixed first");
    const guard = await safeguard("fix what's broken");
    const report = (await collectBugReport(t, id)).markdown;
    let screenshotPath: string | null = null;
    if (!tab.incognito) { // incognito leaves nothing on disk
      try { screenshotPath = saveShot((await takeScreenshot((await t.ready(id)).view, { format: "png", quality: 100, clip: null })).image); } catch { /* the report still helps */ }
    }
    const prompt = buildFixPrompt({ url: redactUrl(tab.url), title: tab.title, report, screenshotPath, project: projectRef(), checkpoint: guard.label });
    const sent = await dispatch(prompt);
    return { ...sent, note: guard.note, screenshot: screenshotPath !== null };
  });

  handle("vibe:pick-start", async (t) => {
    const id = t.snapshot().activeId;
    const tab = t.snapshot().tabs.find((x) => x.id === id);
    if (!id || !tab || !isLocalDevUrl(tab.url)) throw new Error("Click-to-Edit works on your local dev page (localhost). Start your project and open it first.");
    picked = null;
    const { tab: live, view } = await t.ready(id);
    const lookup = async (nodeId: number): Promise<string | null> => {
      await t.agentView(id, { compactChrome: true, track: false }).catch(() => undefined);
      for (const [ref, backend] of live.refs) if (backend === nodeId) return ref;
      return null;
    };
    void picker.pick(live, view, lookup).then((result) => {
      if (result.status === "picked") {
        picked = { tabId: id, url: redactUrl(tab.url), element: result.element };
        send("vibe:picked", {
          ref: result.element.ref, selector: result.element.selector, rect: result.element.rect, text: result.element.text ?? "",
        });
      } else send("vibe:pick-ended", result.status);
    }).catch((error: unknown) => send("vibe:pick-ended", error instanceof Error ? error.message : "failed"));
    return { started: true };
  });
  handle("vibe:pick-cancel", () => { picker.cancel(); picked = null; return true; });
  handle("vibe:edit", async (_t, instruction: unknown) => {
    const what = text(instruction, 2000).trim();
    if (!what) throw new Error("Say what should change");
    if (!picked) throw new Error("Pick an element first");
    const target = picked;
    const guard = await safeguard(what.slice(0, 60));
    const prompt = buildEditPrompt({ instruction: what, url: target.url, element: target.element, project: projectRef(), checkpoint: guard.label });
    const sent = await dispatch(prompt);
    picked = null;
    return { ...sent, note: guard.note };
  });
  handle("vibe:viewport", (t, mode: unknown) => {
    const id = t.snapshot().activeId;
    if (!id) throw new Error("No tab");
    return t.applyPreset(id, parsePresetId(mode === "mobile" ? "strict-mobile" : "balanced"));
  });

  return {
    current: () => current,
    dispatch,
    dispose() {
      picker.cancel();
      if (timer) clearTimeout(timer);
      projects.dispose();
    },
  };
}
