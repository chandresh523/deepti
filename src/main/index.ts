import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  systemPreferences,
  IpcMainInvokeEvent,
  nativeTheme,
  nativeImage,
  Notification,
  screen,
  shell,
} from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseCpuRate, parseMemoryBytes, parsePresetId, parseTabId } from "../domain/governor";
import { startControlServer } from "./controlServer";
import { buildMenu } from "./menu";
import { TabManager } from "./tabManager";
import { collectBugReport } from "./bugReport";
import { ScriptRunner, loadScriptsSetting, saveScriptsSetting } from "./scriptRunner";
import { AgentNotice, AgentStatus, shouldNotifyApproval } from "./agentStatus";
import { AGENTS_FILE, detectAgent, EntryInput, loadRegistry, mcpSetupCommands, removeEntry, saveEntry } from "./agentRegistry";
import { TerminalHub } from "./terminalHub";
import { adoptShellPath } from "./shellPath";
import { newerVersion, RELEASES_PAGE } from "./updateCheck";
import { LeaderboardService } from "./leaderboard";
import { registerGameIpc } from "./gameIpc";
import { registerGlassBridge } from "./glassBridge";
import { allowedTheme, LicenseManager, readEdition } from "./licensing";
import { Shield } from "./shield";
import { downloads } from "./downloads";
import { SettingsStore } from "./settingsStore";
import { chooseDownloadDir, clearBrowsingData, openDataFolder, settingsInfo, systemAccent } from "./settingsIpc";
import { searchUrlFor, type BlurMaterial } from "../domain/settings";
import { sessionFrom } from "../domain/session";
import { loadSession, saveSession } from "./sessionFile";
import { setAgentIntegration } from "./terminal";
import { userDir } from "./userDir";
import { ProjectManager } from "./projectManager";
import { registerStudioIpc } from "./studioIpc";
import { registerEditorIpc } from "./editorIpc";
import { registerFlowIpc } from "./flowIpc";
import { registerFontScheme } from "./fontProtocol";

registerFontScheme(); // privileged schemes must be declared before the app is ready
let window: BrowserWindow | null = null;
let tabs: TabManager | null = null;
let scripts: ScriptRunner;
let control: { close(): void } | null = null;
let ipcRegistered = false;
// Privacy Shield: filter lists, learned trackers, param stripping. Lists load in the background (cached, works offline).
const shield = new Shield({ dir: userDir() });
const settings = new SettingsStore();
downloads.prefs = () => settings.get().downloads;
setAgentIntegration(() => settings.get().terminal.agentIntegration);
const projects = new ProjectManager({ file: path.join(userDir(), "projects.json") });
let studio: { dispose(): void } | null = null;
let editor: { dispose(): void } | null = null;
let flows: { dispose(): void } | null = null;
void shield.init();
// Development keys (ABTP-DEV-...) work only in unpackaged builds, or when AGENT_BROWSER_DEV_LICENSE=1.
const edition = readEdition((JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8")) as { edition?: unknown }).edition);
const license = new LicenseManager(undefined, { allowDev: !app.isPackaged || process.env.AGENT_BROWSER_DEV_LICENSE === "1", edition });
let registry = loadRegistry();
const agentStatus = new AgentStatus((snapshot) => send("agent:status", snapshot), Date.now, (notice) => ping(notice));
setInterval(() => agentStatus.tick(), 500).unref();

/** Background ping: always to the chrome (it draws the pill); also a native notification when the app is not focused. */
function ping(notice: AgentNotice): void {
  send("agent:notify", notice);
  if (window && !window.isDestroyed() && !window.isFocused() && Notification.isSupported()) {
    const n = new Notification({ title: notice.title, body: notice.detail, silent: true });
    n.on("click", () => { window?.show(); window?.focus(); send("agent:notify-click", notice); });
    n.show();
  }
}

function approvalPing(tabId: string | null, title: string, detail: string): void {
  const activeTabId = tabs?.snapshot().activeId ?? null;
  const windowFocused = Boolean(window && !window.isDestroyed() && window.isFocused());
  if (!shouldNotifyApproval({ activeTabId, pendingTabId: tabId, windowFocused })) return;
  ping({ kind: "approval", title, detail, ...(tabId ? { tabId } : {}) });
}

/** Streams the cursor (window coordinates) to the chrome: drag regions don't deliver mouse events. */
let lastCursor = "";
setInterval(() => {
  if (process.env.AB_E2E || !window || window.isDestroyed() || !window.isVisible() || window.isMinimized()) return;
  const p = screen.getCursorScreenPoint();
  const b = window.getContentBounds();
  const x = p.x - b.x;
  const y = p.y - b.y;
  const near = x >= -60 && y >= -60 && x <= b.width + 60 && y <= b.height + 60;
  const key = near ? `${x},${y}` : "out";
  if (key === lastCursor) return;
  lastCursor = key;
  send("ui:cursor", near ? { x, y } : null);
}, 16).unref();
const terminal = new TerminalHub(
  (id, chunk) => send("term:data", { id, chunk }),
  (id, code) => send("term:exit", { id, code }),
  (session, line) => {
    const agent = detectAgent(line, registry.agents);
    if (agent) { agentStatus.markLaunching(agent.name); session.markAgent(); }
  },
);

let glassNudge: () => void = () => undefined;

function send(channel: string, payload?: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

/** IPC handlers only answer the trusted chrome window. */
function handle<A extends unknown[]>(
  channel: string,
  fn: (manager: TabManager, ...args: A) => unknown,
): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (!window || event.sender !== window.webContents || !tabs) {
      throw new Error("Untrusted sender");
    }
    return fn(tabs, ...(args as A));
  });
}

async function createWindow(): Promise<void> {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: "Browser",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 14 },
    transparent: true, // Glass is a lens over the real desktop; the other themes paint an opaque html ground
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());

  tabs = new TabManager(window, shield);
  tabs.on("change", (snapshot) => send("tabs:changed", snapshot));
  downloads.on("change", (rows) => send("downloads:changed", rows));
  // Native macOS blur behind the whole window (Glass). Off = the old clear window. Opaque themes paint over it, so it costs them nothing visible.
  const applyVibrancy = (on: boolean, material: BlurMaterial = "under-window"): void => {
     try { if (process.platform === "darwin") window?.setVibrancy(on ? material : null); } catch { /* unsupported: stay clear */ } };
  applyVibrancy(settings.get().appearance.frostedWindow, settings.get().appearance.blurMaterial);
  tabs.setSearchUrl(searchUrlFor(settings.get().searchEngine));
  settings.on("change", (next) => { tabs?.setSearchUrl(searchUrlFor(next.searchEngine)); applyVibrancy(next.appearance.frostedWindow, next.appearance.blurMaterial); send("settings:changed", next); });
  systemPreferences.on?.("accent-color-changed" as never, () => send("settings:system-accent", systemAccent()));
  // remember the open tabs (never private ones) so "continue where I left off" works
  let saveTimer: NodeJS.Timeout | null = null;
  tabs.on("change", (snapshot: { tabs: Array<{ id: string; url: string; incognito: boolean; isNewTab: boolean }>; activeId: string | null }) => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveSession(sessionFrom(snapshot.tabs, snapshot.tabs.find((t) => t.id === snapshot.activeId)?.url ?? null)), 1500);
  });
  tabs.on("oom", (warning) => send("tabs:oom", warning));
  tabs.on("memory-warning", (w) => send("tabs:memory-warning", w));
  tabs.on("approval", (pending) => {
    send("tabs:approval", pending);
    const p = pending as { tabId?: string; label?: string } | null;
    if (p) approvalPing(p.tabId ?? null, "Approval needed", p.label ? `Agent wants to click "${p.label}"` : "An agent action needs your approval");
  });
  tabs.on("handoff", (h) => {
    send("tabs:handoff", h);
    const x = h as { tabId?: string; reason?: string } | null;
    if (x) {
      window?.show(); window?.focus();
      approvalPing(x.tabId ?? null, "Your turn", x.reason ?? "The agent needs you for a moment");
    }
  });
  tabs.on("settled", (id) => send("tabs:settled", id));

  if (!ipcRegistered) {
    registerIpc();
    registerGameIpc(new LeaderboardService());
    glassNudge = registerGlassBridge({ window: () => window, tabs: () => tabs });
    const studioIpc = registerStudioIpc({ handle, window: () => window, send, terminal, projects });
    studio = studioIpc;
    editor = registerEditorIpc({ handle, send, projects, current: studioIpc.current });
    flows = registerFlowIpc({ handle, send, projects, current: studioIpc.current, dispatch: studioIpc.dispatch, agentIds: () => registry.agents.map((a) => a.id), tabs: () => tabs });
    ipcRegistered = true;
  }
  buildMenu(tabs, (command) => send("ui:command", command));
  scripts = new ScriptRunner(tabs, (approval) => {
    send(approval ? "script:approval" : "script:closed", approval);
    if (approval) approvalPing(approval.tabId, "Script approval needed", `An agent wants to run a script on ${approval.origin}`);
  });
  scripts.requireApproval = process.env.AB_REQUIRE_SCRIPT_APPROVAL === "1";
  if (!scripts.requireApproval) scripts.setEnabled(loadScriptsSetting());
  control = startControlServer(
    tabs,
    (message) => send("ui:bridge", message),
    agentStatus,
    scripts,
  );

  await window.loadFile(path.join(__dirname, "../../ui/index.html"));
  const resume = settings.get().startup === "restore" ? loadSession() : { urls: [], active: 0 };
  if (resume.urls.length) {
    for (const url of resume.urls) await tabs.createTab(url).catch(() => undefined);
    const ids = tabs.listTabs().map((t) => t.id);
    const target = ids[resume.active];
    if (target) await tabs.activate(target).catch(() => undefined);
  } else await tabs.createTab("");

  window.on("closed", () => {
    terminal.killAll();
    void projects.stopAll();
    tabs?.dispose();
    control?.close();
    tabs = null;
    window = null;
  });
}

function registerIpc(): void {
  const id = parseTabId;
  handle("tabs:snapshot", (t) => t.snapshot());
  handle("settings:get", () => settings.get());
  handle("settings:patch", (_t, change: unknown) => settings.patch(change));
  handle("settings:reset", () => settings.reset());
  handle("settings:info", () => settingsInfo());
  handle("settings:choose-download-dir", () => chooseDownloadDir(window, settings));
  handle("settings:open-data-folder", () => openDataFolder());
  handle("settings:clear-data", (_t, kinds: unknown) => clearBrowsingData(kinds));
  handle("downloads:list", () => downloads.list());
  handle("downloads:cancel", (_t, id: unknown) => { if (typeof id === "string") downloads.cancel(id); });
  handle("downloads:reveal", (_t, id: unknown) => { if (typeof id === "string") downloads.reveal(id); });
  handle("downloads:clear", () => downloads.clearFinished());
  handle("tabs:create", (t, url?: unknown, incognito?: unknown) =>
    t.createTab(typeof url === "string" ? url : "", { incognito: incognito === true }));
  // Privacy Shield. Toggles reload the page so the new rules apply from the first request.
  const shieldOp = async (t: TabManager, tab: unknown, op: Parameters<TabManager["privacyOp"]>[1]) => {
    const tabId = id(tab);
    t.privacyOp(tabId, op);
    await t.reload(tabId).catch(() => undefined);
    return t.shieldStatus(tabId);
  };
  handle("shield:status", (t, tab: unknown) => t.shieldStatus(id(tab)));
  handle("shield:set-enabled", async (t, tab: unknown, on: unknown) => shieldOp(t, tab, (p) => p.setEnabled(on === true)));
  handle("shield:toggle-site", (t, tab: unknown) => shieldOp(t, tab, (p, x) => p.togglePaused(x)));
  handle("shield:toggle-local", (t, tab: unknown) => shieldOp(t, tab, (p, x) => p.toggleLocal(x)));
  handle("shield:reset-learned", (t, tab: unknown) => shieldOp(t, tab, (p) => p.resetLearned()));
  handle("shield:allow", (t, tab: unknown, host: unknown) => {
    if (typeof host !== "string" || !/^[a-z0-9.-]{1,253}$/iu.test(host)) throw new Error("Invalid host");
    return shieldOp(t, tab, (p, x) => p.allow(x, host));
  });
  handle("tabs:activate", (t, tab: unknown) => t.activate(id(tab)));
  handle("tabs:close", (t, tab: unknown) => t.close(id(tab)));
  handle("tabs:navigate", (t, tab: unknown, url: unknown) => {
    if (typeof url !== "string") throw new Error("url must be a string");
    return t.navigate(id(tab), url);
  });
  handle("tabs:back", (t, tab: unknown) => t.goBack(id(tab)));
  handle("tabs:forward", (t, tab: unknown) => t.goForward(id(tab)));
  handle("tabs:reload", (t, tab: unknown) => t.reload(id(tab)));
  handle("tabs:stop", (t, tab: unknown) => t.stop(id(tab)));
  handle("tabs:devtools", (t, tab: unknown) => t.toggleDevTools(id(tab)));
  handle("tabs:agent-view", (t, tab: unknown) => t.agentView(id(tab)));
  handle("tabs:console", (t, tab: unknown) => t.getConsole(id(tab)));
  handle("tabs:network-errors", (t, tab: unknown) => t.getNetworkErrors(id(tab)));
  handle("tabs:clear-logs", (t, tab: unknown) => t.clearLogs(id(tab)));
  handle("tabs:click", (t, tab: unknown, ref: unknown) => {
    if (typeof ref !== "string") throw new Error("ref must be a string");
    return t.clickRef(id(tab), ref);
  });
  handle("tabs:approval-pending", (t) => t.getPending());
  handle("tabs:handoff-get", (t) => t.getHandoff());
  handle("tabs:handoff-finish", (t, tab: unknown, resumed: unknown) => t.finishHandoff(id(tab), resumed === true));
  handle("tabs:approve", (t, tab: unknown, approved: unknown) =>
    t.resolveApproval(id(tab), approved === true));
  handle("tabs:bugpack", (t, tab: unknown) => t.getLatestBugpack(id(tab)));
  handle("tabs:export-bugpack", async (t, tab: unknown) => {
    const bugpack = t.getLatestBugpack(id(tab));
    if (!bugpack || !window) return { saved: false, reason: "No bugpack yet" };
    const result = await dialog.showSaveDialog(window, {
      defaultPath: `${(bugpack as { bugpackId: string }).bugpackId}.json`,
      filters: [{ name: "Bugpack", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };
    fs.writeFileSync(result.filePath, JSON.stringify(bugpack, null, 2));
    return { saved: true, path: result.filePath };
  });
  handle("tabs:bug-report", async (t, tab: unknown) => (await collectBugReport(t, id(tab))).markdown);
  handle("tabs:export-report", async (t, tab: unknown) => {
    if (!window) return { saved: false };
    const result = await dialog.showSaveDialog(window, {
      defaultPath: `bugpack-${id(tab)}-${Date.now()}.md`,
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };
    fs.writeFileSync(result.filePath, (await collectBugReport(t, id(tab))).markdown, { mode: 0o600 });
    return { saved: true, path: result.filePath };
  });
  handle("tabs:set-memory-limit", (t, tab: unknown, bytes: unknown) =>
    t.setMemoryLimit(id(tab), parseMemoryBytes(bytes)));
  handle("tabs:set-cpu-limit", (t, tab: unknown, rate: unknown) =>
    t.setCpuLimit(id(tab), parseCpuRate(rate)));
  handle("tabs:hibernate", (t, tab: unknown) => t.hibernate(id(tab)));
  handle("tabs:restore", (t, tab: unknown) => t.activate(id(tab)));
  handle("tabs:repaint-heatmap", (t, tab: unknown, enabled: unknown) =>
    t.setRepaintHeatmap(id(tab), enabled === true));
  handle("tabs:analyze-dom", (t, tab: unknown) => t.actions.analyzeDomComplexity(id(tab)));
  handle("tabs:resume", (t, tab: unknown) => t.resume(id(tab)));
  handle("tabs:dump-heap", async (t, tab: unknown) => {
    const result = await t.actions.dumpHeap(id(tab));
    shell.showItemInFolder(result.path);
    return result;
  });
  handle("tabs:profile-rendering", (t, tab: unknown, ms: unknown) => {
    const n = typeof ms === "number" && Number.isFinite(ms) ? ms : 2000;
    return t.actions.profileRendering(id(tab), Math.min(10000, Math.max(200, Math.round(n))));
  });
  handle("tabs:chaos", (t, tab: unknown) => t.actions.runChaosFuzz(id(tab)));
  handle("ui:viewport", (t, rect: unknown) => {
    t.setViewportRect(rect as { x: number; y: number; width: number; height: number });
    glassNudge();
  });
  handle("ui:connect-info", () => {
    const script = path.join(__dirname, "../mcp/stdio.js");
    return {
      projectDir: path.resolve(__dirname, "../.."),
      script,
      agent: agentStatus.snapshot(),
    };
  });
  const agentsPayload = () => ({
    agents: registry.agents, endpoints: registry.endpoints, file: AGENTS_FILE, platform: process.platform,
    mcp: mcpSetupCommands(path.join(__dirname, "../mcp/stdio.js")),
  });
  handle("agents:list", () => {
    registry = loadRegistry(); // pick up edits to agents.json without a restart
    return agentsPayload();
  });
  handle("agents:save", (_t, input: unknown) => {
    try { registry = saveEntry(input as EntryInput); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
    return agentsPayload();
  });
  handle("agents:remove", (_t, kind: unknown, entryId: unknown) => {
    if ((kind !== "agent" && kind !== "endpoint") || typeof entryId !== "string") throw new Error("Bad request");
    registry = removeEntry(kind, entryId);
    return agentsPayload();
  });
  handle("agents:launch", (_t, agentId: unknown) => {
    const agent = registry.agents.find((a) => a.id === agentId);
    if (!agent) throw new Error("Unknown agent");
    if (!terminal.running) throw new Error("Open the terminal first");
    terminal.markAgent();
    terminal.write(`${agent.command}\r`);
    return { launched: agent.name };
  });
  handle("script:resolve", (_t, scriptId: unknown, approved: unknown) =>
    typeof scriptId === "string" && scripts.resolve(scriptId, approved === true));
  handle("ui:scripts-enabled", (_t, on: unknown) => { scripts.setEnabled(on === true); if (!scripts.requireApproval) saveScriptsSetting(scripts.enabled); return scripts.enabled; });
  handle("ui:scripts-state", () => ({ enabled: scripts.enabled, pending: scripts.pendingApproval() }));
  handle("ui:agent-status", () => agentStatus.snapshot());
  handle("ui:copy", (_t, text: unknown) => {
    if (typeof text === "string") clipboard.writeText(text.slice(0, 60000));
  });
  handle("term:start", (_t, tab: unknown, cols: unknown, rows: unknown) =>
    terminal.start(Number(tab), Number(cols), Number(rows)));
  handle("term:write", (_t, tab: unknown, data: unknown) => {
    if (typeof data === "string") terminal.writeTo(Number(tab), data);
  });
  handle("term:resize", (_t, tab: unknown, cols: unknown, rows: unknown) =>
    terminal.resize(Number(tab), Number(cols), Number(rows)));
  handle("term:running", (_t, tab: unknown) => (tab === undefined ? terminal.running : terminal.runningIn(Number(tab))));
  handle("term:busy", () => terminal.agentRunning);
  handle("term:select", (_t, tab: unknown) => terminal.select(Number(tab)));
  handle("term:close", (_t, tab: unknown) => terminal.close(Number(tab)));
  handle("tabs:preset", (t, tab: unknown, preset: unknown) => t.applyPreset(id(tab), parsePresetId(preset)));
  handle("ui:page-theme", (t, on: unknown) => t.setPageTheme(on === true));
  handle("ui:overlay", (t, open: unknown) => t.setOverlay(open === true));
  handle("ui:theme", (t, name: unknown) => {
    const theme = allowedTheme(name, license.unlocked, license.locked);
    setDockIcon(theme);
    return t.setUiTheme(theme);
  });
  handle("license:status", () => license.status());
  // Validation failures are normal user input, so they come back as data instead of an IPC exception.
  handle("license:activate", (_t, key: unknown) => {
    try { return license.activate(key); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  });
  handle("license:clear", () => license.clear());
  // Support link: the URL is fixed here, never taken from the renderer, so the renderer cannot open an arbitrary address.
  handle("update:check", () => (app.isPackaged ? newerVersion(app.getVersion()) : null));
  handle("update:open", async (t) => { await t.createTab(RELEASES_PAGE); });
  handle("support:open", async (t) => { await t.createTab("https://github.com/sponsors/chandresh523"); });
  handle("license:donate", () => {
    const url = license.donateUrl();
    if (!url) throw new Error("No donate link is configured yet (set AGENT_BROWSER_DONATE_URL or donateUrl in license.json)");
    return shell.openExternal(url);
  });
}

/** The dock icon follows the UI theme (macOS only). Themes without their own logo variant keep the default Night mark. */
const DOCK_ICON_THEMES = new Set(["glass", "manga", "claw", "dada"]);
function setDockIcon(theme: unknown): void {
  if (process.platform !== "darwin" || !app.dock) return;
  const id = typeof theme === "string" && DOCK_ICON_THEMES.has(theme) ? theme : "night";
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, "../../ui/assets/dock", `deepti-${id}.png`));
    if (!img.isEmpty()) app.dock.setIcon(img);
  } catch { /* the bundled icon stays */ }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  // A packaged app starts with the bare system PATH; a checkout run from a terminal already has the right one.
  app.whenReady().then(async () => { if (app.isPackaged) await adoptShellPath(); await createWindow(); });
}

app.on("before-quit", () => {
  terminal.killAll();
  editor?.dispose();
  flows?.dispose();
  (studio ?? projects).dispose();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) void createWindow();
});
