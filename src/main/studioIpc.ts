import { dialog, shell, type BrowserWindow } from "electron";
import { openInEditor, scan, type Scan } from "./ideCompanion";
import { editorName, type EditorId } from "../domain/ideCompanion";
import * as fs from "node:fs";
import * as path from "node:path";
import { parsePresetId } from "../domain/governor";
import { redactUrl } from "../domain/redact";
import { buildEditPrompt, buildFixPrompt, planDispatch, type PickedElement, type ProjectRef } from "../domain/vibe";
import { summarizeState } from "../domain/browserState";
import { applyState, captureState } from "./browserState";
import { stateStore } from "./stateStoreInstance";
import { collectBugReport } from "./bugReport";
import {
  AUTO_PREFIX, createCheckpoint, gitInfo, lastAiCheckpoint, listCheckpoints, previewRestore, restoreCheckpoint,
} from "./gitCheckpoints";
import { ProjectManager } from "./projectManager";
import type { TabManager } from "./tabManager";
import { takeScreenshot } from "./tabInput";
import type { TerminalHub } from "./terminalHub";
import { userDir } from "./userDir";
import { isLocalDevUrl, VibePicker } from "./vibePicker";

type Handle = <A extends unknown[]>(channel: string, fn: (manager: TabManager, ...args: A) => unknown) => void;

export interface StudioDeps {
  handle: Handle;
  window: () => BrowserWindow | null;
  send: (channel: string, payload?: unknown) => void;
  terminal: TerminalHub;
  projects: ProjectManager;
}

const KEEP_SHOTS = 10;

/** The tab showing the project's dev server: the active one if it is local, else the first local, never incognito. */
export function projectTabId(manager: Pick<TabManager, "listTabs" | "getActiveId">): string | null {
  const tabs = manager.listTabs().filter((t) => !t.incognito && t.state !== "HIBERNATED" && isLocalDevUrl(t.url));
  const active = manager.getActiveId();
  return tabs.find((t) => t.id === active)?.id ?? tabs[0]?.id ?? null;
}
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
  /** The next shell opens inside the project. `fresh` asks for a new tab: the one in front is busy or elsewhere. */
  handle("project:agent", (_t, dir: unknown) => {
    const d = known(dir);
    current = d;
    terminal.setNextCwd(d);
    return { cwd: d, running: terminal.running, fresh: terminal.running && (terminal.cwd !== d || terminal.agentRunning) };
  });

  // ---- IDE Companion: attach to what is already running in Cursor / VS Code / Neovim --------------------
  let lastScan: Scan | null = null;
  let companion: { root: string; editor: EditorId | null; nvimSocket: string | null } | null = null;
  handle("companion:scan", async () => { lastScan = await scan(); return { ...lastScan, attached: companion }; });
  handle("companion:attach", async (manager, root: unknown, port: unknown, editor: unknown) => {
    const scanNow = lastScan ?? (lastScan = await scan());
    const cand = scanNow.candidates.find((c) => c.root === root);
    if (!cand) throw new Error("That project is no longer running. Scan again");
    const info = projects.open(cand.root); // the person picked it from the scan: it becomes a known project
    current = info.path;
    terminal.setNextCwd(info.path);
    const server = cand.servers.find((s) => s.port === port) ?? cand.servers[0] ?? null;
    if (server) projects.adoptExternal(info.path, server.url, server.pid);
    const chosen = (["cursor", "vscode", "windsurf", "zed", "nvim"] as const).find((e) => e === editor) ?? cand.editor;
    companion = { root: info.path, editor: chosen ?? null, nvimSocket: scanNow.nvimSockets[cand.root] ?? null };
    let tabId: string | null = null;
    if (server) {
      const open = manager.listTabs().find((t) => !t.incognito && !t.background && t.url.startsWith(server.url));
      tabId = open ? open.id : (await manager.createTab(server.url)).id;
      if (open) await manager.activate(open.id);
    }
    return { ...(await overview()), companion, url: server?.url ?? null, tabId, note: `Attached to ${path.basename(info.path)}${companion.editor ? `; source jumps open in ${editorName(companion.editor)}` : ""}` };
  });
  handle("companion:detach", () => { companion = null; return true; });
  /** Click-to-Source in companion mode: open the line in the person's own editor. */
  handle("companion:open", async (_t, rel: unknown, line: unknown, column: unknown) => {
    if (!companion?.editor || !current || companion.root !== current) return { opened: false };
    const relPath = text(rel, 1024);
    const abs = path.resolve(current, relPath);
    if (!abs.startsWith(`${current}${path.sep}`)) throw new Error("That file is outside the project");
    const opened = await openInEditor(companion.editor, abs, Number(line) || 1, Number(column) || 1, companion.nvimSocket, (u) => shell.openExternal(u));
    return { opened, editor: editorName(companion.editor) };
  });

  // ---- Git Time Machine -----------------------------------------------------------------------------
  const here = (): string => {
    if (!current) throw new Error("Open a project first");
    return current;
  };
  const states = stateStore();
  /** Saves the project tab's cookies/storage/URL next to a checkpoint. Best effort: code checkpoints never fail because of it. */
  async function saveBrowserState(manager: TabManager, dir: string, checkpointId: string): Promise<string | null> {
    const tabId = projectTabId(manager);
    if (!tabId) return null;
    try {
      const { view } = await manager.ready(tabId);
      const state = await captureState(view.webContents);
      states.save(dir, checkpointId, state);
      return summarizeState(state);
    } catch {
      return null;
    }
  }
  async function checkpointWithState(manager: TabManager, dir: string, label: string) {
    const cp = await createCheckpoint(dir, label);
    const browserState = await saveBrowserState(manager, dir, cp.id);
    return { ...cp, browserState };
  }
  handle("time:list", async () => {
    if (!current) return { git: null, checkpoints: [] };
    const dir = current;
    const checkpoints = await listCheckpoints(dir);
    states.prune(dir, new Set(checkpoints.map((c) => c.id)));
    return { git: await gitInfo(dir), checkpoints: checkpoints.map((c) => ({ ...c, hasBrowserState: states.has(dir, c.id) })) };
  });
  handle("time:save", async (manager, label: unknown) => checkpointWithState(manager, here(), text(label, 100) || "Checkpoint"));
  handle("time:preview", (_t, id: unknown) => previewRestore(here(), text(id, 40)));
  handle("time:restore", async (manager, id: unknown, confirmed: unknown, withBrowser: unknown) => {
    const dir = here();
    const cpId = text(id, 40);
    const restored = await restoreCheckpoint(dir, cpId, { confirmed: confirmed === true });
    if (withBrowser === false) return restored;
    const state = states.load(dir, cpId);
    const tabId = state ? projectTabId(manager) : null;
    if (!state || !tabId) return { ...restored, browser: null };
    const { view } = await manager.ready(tabId);
    return { ...restored, browser: await applyState(view.webContents, state) };
  });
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
  async function safeguard(manager: TabManager | null, label: string): Promise<{ label: string | null; note: string }> {
    if (!current) return { label: null, note: "No project is open, so no restore point was saved." };
    const info = await gitInfo(current);
    if (!info.isRepo) return { label: null, note: `No restore point: ${info.reason ?? "not a git repository"}.` };
    const cp = manager ? await checkpointWithState(manager, current, `${AUTO_PREFIX}${label}`) : await createCheckpoint(current, `${AUTO_PREFIX}${label}`);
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
    const guard = await safeguard(t, "fix what's broken");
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
  handle("vibe:edit", async (t, instruction: unknown) => {
    const what = text(instruction, 2000).trim();
    if (!what) throw new Error("Say what should change");
    if (!picked) throw new Error("Pick an element first");
    const target = picked;
    const guard = await safeguard(t, what.slice(0, 60));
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
