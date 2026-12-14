import * as path from "node:path";
import { app, BrowserView, BrowserWindow, WebContents } from "electron";
import { EventEmitter } from "node:events";
import { AgentViewExtractor } from "../cdp/agentView";
import { AgentViewOptions, AgentViewResponse, shapeAgentView } from "../cdp/agentViewFormat";
import {
  isAllowedUrl, isOomApproaching, normalizeBrowserUrl, parseCpuRate, parseMemoryBytes, PresetId, PRESETS,
} from "../domain/governor";
import type {
  AgentView, ClickResult, ConsoleRecord, DomComplexity, NetworkErrorRecord,
  OomWarning, PendingApproval, TabDescriptor, TabsSnapshot, TabState,
} from "../domain/types";
import { bindTabEvents } from "./tabBindings";
import { isPageThemeOn, setPageThemeEnabled, syncPageTheme } from "./pageTheme";
import { getUiThemeName, setUiThemeName, syncUiTheme } from "./uiTheme";
import { createPlatformGovernor, PlatformGovernor } from "./platformGovernor";
import { newTab, readScroll, restoreScrollOnLoad, syncOsLimits } from "./tabLimits";
import { AgentActions } from "./agentActions";
import type { Shield, ShieldStatus } from "./shield";
import { ViewLayout } from "./viewLayout";
import { CreateTabOptions, TabPrivacy } from "./tabPrivacy";
import { createLogs } from "./tabEvents";
import { createBugpack, lookupRef, performClick, pollTab } from "./tabInteractions";
import {
  describeTab, isDestructiveLabel, NEW_TAB_URL, Tab,
} from "./tabTypes";
import { setPaintHeatmap } from "./tabTools";
import { networkLab } from "./networkMock";
import { parseTargetLabels, riskyTarget, targetLabelScript } from "../domain/riskGate";
import { clampWait, handoffReason, HUMAN_NEEDED_SCRIPT, parseHumanNeeded, type HandoffResult } from "../domain/handoff";

export class TabManager extends EventEmitter {
  readonly window: BrowserWindow;
  readonly actions = new AgentActions(this);
  private tabs = new Map<string, Tab>();
  private activeId: string | null = null;
  private sequence = 0;
  /** Where a typed search goes (the person's chosen engine). */
  private searchUrl: string | undefined;

  setSearchUrl(url: string): void { this.searchUrl = url; }
  private readonly viewLayout: ViewLayout;
  private readonly governor: PlatformGovernor = createPlatformGovernor();
  private pollTimer: NodeJS.Timeout;
  private notifyTimer: NodeJS.Timeout | null = null;
  private readonly privacy: TabPrivacy;

  constructor(window: BrowserWindow, shield: Shield | null = null) {
    super();
    this.privacy = new TabPrivacy(shield, () => this.notify());
    this.window = window;
    this.viewLayout = new ViewLayout(window);
    this.window.setMaxListeners(100); // each BrowserView registers a "closed" listener
    this.window.on("resize", () => this.layout());
    this.pollTimer = setInterval(() => void this.pollAll(), 1500);
  }

  dispose(): void {
    clearInterval(this.pollTimer);
    this.governor.dispose();
    this.privacy.dispose();
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
  }

  // ---- snapshot / notification ------------------------------------------

  snapshot(): TabsSnapshot {
    return {
      tabs: [...this.tabs.keys()].map((id) => this.describe(id)),
      activeId: this.activeId,
    };
  }

  listTabs(): TabDescriptor[] {
    return this.snapshot().tabs;
  }

  getActiveId(): string | null {
    return this.activeId;
  }

  private lastSig = "";
  private notify(): void {
    if (this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      const snap = this.snapshot(); const sig = JSON.stringify(snap);
      if (sig !== this.lastSig) { this.lastSig = sig; this.emit("change", snap); } // the 1.5 s poll rarely changes anything
    }, 40);
  }

  private describe(id: string): TabDescriptor {
    const tab = this.tab(id);
    return this.privacy.describe(describeTab(tab), tab);
  }

  private tab(id: string): Tab {
    const tab = this.tabs.get(id);
    if (!tab) throw new Error("Tab not found");
    return tab;
  }

  /** Wakes a hibernated tab, then returns its live view (used by AgentActions). */
  async ready(id: string): Promise<{ tab: Tab; view: BrowserView }> {
    await this.wake(id);
    return this.live(id);
  }

  private live(id: string): { tab: Tab; view: BrowserView } {
    const tab = this.tab(id);
    if (!tab.view) throw new Error("Tab is hibernated");
    return { tab, view: tab.view };
  }

  private async wake(id: string): Promise<void> {
    if (this.tab(id).state === "HIBERNATED") await this.restore(id);
  }

  // ---- lifecycle ---------------------------------------------------------

  async createTab(url = "", opts: CreateTabOptions = {}): Promise<TabDescriptor> {
    const id = `tab-${++this.sequence}`;
    const tab = newTab(id, this.governor.capabilities, this.privacy.assign(id, opts));
    if (opts.background === true) tab.background = true;
    this.tabs.set(id, tab);
    const target = normalizeBrowserUrl(url, this.searchUrl);
    await this.mountView(tab, target === "about:blank" ? NEW_TAB_URL : target);
    if (tab.background) this.notify();
    else this.show(id);
    return this.describe(id);
  }

  private async mountView(tab: Tab, url: string): Promise<void> {
    const view = new BrowserView({
      webPreferences: {
        session: this.privacy.sessionFor(tab),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        devTools: true,
        preload: path.join(__dirname, "gamePreload.js"),
        // never attached to the window, so it must not be throttled like a hidden tab
        backgroundThrottling: tab.background !== true,
      },
    });
    tab.view = view;
    this.paintGround(view, url);
    view.webContents.on("did-start-navigation", (details) => { if (details.isMainFrame) this.paintGround(view, details.url); });
    this.privacy.bind(tab, view.webContents);
    bindTabEvents(tab, view.webContents, {
      notify: () => this.notify(),
      settled: (id) => this.emit("settled", id),
      // links opened from an incognito tab stay in the same in-memory session
      openTab: (url) => this.createTab(url, tab.incognito ? { incognito: true, partition: tab.partition } : {}),
      shieldBlocked: (url) => this.privacy.wasShieldBlocked(view.webContents, url),
      shieldPopup: (target, source, features) => this.privacy.shouldBlockPopup(tab, view.webContents, target, source, features),
    });
    view.webContents.loadURL(url).catch(() => undefined);
    await this.attachDebugger(tab, view.webContents).catch((error) => {
      console.error("CDP attachment failed:", error);
    });
  }

  private show(id: string): void {
    const tab = this.tab(id);
    this.activeId = id;
    this.window.setBrowserView(tab.view);
    this.layout();
    this.notify();
  }

  async activate(id: string): Promise<boolean> {
    if (!this.tabs.has(id) || this.tabs.get(id)!.background) return false;
    await this.wake(id);
    this.show(id);
    return true;
  }

  async close(id: string): Promise<void> {
    const tab = this.tab(id);
    const ids = [...this.tabs.values()].filter((t) => !t.background || t.id === id).map((t) => t.id);
    const index = ids.indexOf(id);
    if (tab.osPid !== null) { this.governor.release(tab.osPid); tab.osPid = null; }
    await networkLab.forget(id);
    this.handoffs.get(id)?.done("cancelled");
    if (tab.view) {
      if (tab.view.webContents.debugger.isAttached()) {
        tab.view.webContents.debugger.detach();
      }
      this.window.removeBrowserView(tab.view);
      this.privacy.unbind(tab.view.webContents);
      tab.view.webContents.close();
    }
    this.tabs.delete(id);
    await this.privacy.release(tab);
    if (this.activeId !== id) {
      this.notify();
      return;
    }
    const next = ids[index + 1] ?? ids[index - 1];
    this.activeId = null;
    if (next) await this.activate(next);
    else await this.createTab();
  }

  async hibernate(id: string): Promise<void> {
    const { tab, view } = this.live(id);
    const contents = view.webContents;
    tab.url = contents.getURL();
    await networkLab.forget(id); // a hibernated tab has no CDP session to mock through
    if (contents.debugger.isAttached()) {
      tab.scroll = await readScroll(contents);
      contents.debugger.detach();
    }
    if (tab.osPid !== null) { this.governor.release(tab.osPid); tab.osPid = null; }
    this.window.removeBrowserView(view);
    this.privacy.unbind(contents);
    contents.close();
    tab.view = null;
    tab.state = "HIBERNATED";
    tab.loading = false;
    tab.pending = null;
    this.notify();
  }

  async restore(id: string): Promise<void> {
    const tab = this.tab(id);
    if (tab.view) {
      if (tab.state === "HIBERNATED") tab.state = "ACTIVE";
      return;
    }
    await this.mountView(tab, tab.url || NEW_TAB_URL);
    restoreScrollOnLoad((tab as Tab).view?.webContents, tab.scroll);
    await this.applyLimits(tab).catch(() => undefined);
    tab.state = tab.cpuLimit > 1 ? "THROTTLED" : "ACTIVE";
    if (this.activeId === id) this.show(id);
    this.notify();
  }

  // ---- navigation --------------------------------------------------------

  async navigate(id: string, url: string): Promise<TabDescriptor> {
    await this.wake(id);
    const { tab, view } = this.live(id);
    const target = normalizeBrowserUrl(url, this.searchUrl);
    tab.errorUrl = null;
    await view.webContents.loadURL(
      target === "about:blank" ? NEW_TAB_URL : target,
    ).catch((error: Error) => {
      if (!/ERR_ABORTED|\(-3\)/u.test(error.message)) throw error;
    });
    return this.describe(id);
  }

  async goBack(id: string): Promise<boolean> {
    const { view } = this.live(id);
    if (!view.webContents.navigationHistory.canGoBack()) return false;
    view.webContents.navigationHistory.goBack();
    return true;
  }

  async goForward(id: string): Promise<boolean> {
    const { view } = this.live(id);
    if (!view.webContents.navigationHistory.canGoForward()) return false;
    view.webContents.navigationHistory.goForward();
    return true;
  }

  async reload(id: string): Promise<void> {
    const { tab, view } = this.live(id);
    if (tab.errorUrl) {
      const retry = tab.errorUrl;
      tab.errorUrl = null;
      view.webContents.loadURL(retry).catch(() => undefined);
    } else {
      view.webContents.reload();
    }
  }

  stop(id: string): void {
    this.live(id).view.webContents.stop();
  }

  zoom(id: string, direction: -1 | 0 | 1): void {
    const contents = this.live(id).view.webContents;
    if (direction === 0) contents.setZoomLevel(0);
    else contents.setZoomLevel(
      Math.max(-4, Math.min(5, contents.getZoomLevel() + direction * 0.5)),
    );
  }

  toggleDevTools(id: string): void {
    const contents = this.live(id).view.webContents;
    if (contents.isDevToolsOpened()) contents.closeDevTools();
    else contents.openDevTools({ mode: "detach" });
  }

  // ---- agent surface -----------------------------------------------------

  async agentView(id: string, opts: AgentViewOptions = {}): Promise<AgentViewResponse> {
    await this.wake(id);
    const { tab, view } = this.live(id);
    const snapshot = await tab.extractor.extract(id, view.webContents);
    tab.refs = new Map();
    for (const node of snapshot.nodes) {
      if (node.ref.startsWith("@") && node.backendNodeId) {
        tab.refs.set(node.ref, node.backendNodeId);
      }
    }
    // refs above come from the full snapshot even in diff mode, so unchanged nodes stay clickable
    const { response, baseline } = shapeAgentView(snapshot, tab.lastServed, opts);
    if (baseline) tab.lastServed = baseline;
    return response;
  }

  getConsole(id: string): ConsoleRecord[] {
    return this.tab(id).logs.console;
  }

  getNetworkErrors(id: string): NetworkErrorRecord[] {
    return this.tab(id).logs.networkErrors;
  }

  clearLogs(id: string): void {
    const { logs } = this.tab(id);
    logs.console.length = 0;
    logs.networkErrors.length = 0;
    logs.shieldBlocked.length = 0;
    this.notify();
  }

  getLatestBugpack(id: string): unknown | null { return this.tab(id).bugpacks.at(-1) ?? null; }

  getBugpacks(id: string): unknown[] { return [...this.tab(id).bugpacks]; }
  getPending(): PendingApproval | null {
    for (const tab of this.tabs.values()) {
      if (tab.pending) {
        const { backendNodeId: _unused, ...pending } = tab.pending;
        return pending;
      }
    }
    return null;
  }

  async clickRef(id: string, ref: string): Promise<ClickResult> {
    await this.wake(id);
    const { tab, view } = this.live(id);
    const hit = await lookupRef(tab, view, ref);
    if (!hit) {
      return { status: "selector_not_found", reason: "The agent reference is not in the current snapshot", confidence: 0 };
    }
    const { backendNodeId, node } = hit;
    if (isDestructiveLabel(node.name)) {
      tab.state = "PAUSED_FOR_HUMAN";
      tab.pending = {
        tabId: id, ref, label: node.name, url: view.webContents.getURL(),
        backendNodeId,
      };
      createBugpack(tab, view, node.name, "blocked");
      this.emit("approval", this.getPending());
      this.notify();
      return {
        status: "paused_for_human",
        reason: "Destructive action requires human approval",
        confidence: 0.91,
      };
    }
    return performClick(tab, view, backendNodeId, node.name);
  }

  /**
   * Gate for agent input that is not a ref click: asks the page which control the action would activate
   * (labels), and if one is risky pauses for the same human-only approval as clickRef. `run` is kept and
   * performed only if the person approves in the app's own UI.
   */
  async gate<T>(id: string, ref: string, labels: string[], run: () => Promise<T>): Promise<T | ClickResult> {
    const { tab, view } = this.live(id);
    const risky = riskyTarget(labels);
    if (!risky) return run();
    tab.state = "PAUSED_FOR_HUMAN";
    tab.pending = { tabId: id, ref, label: risky, url: view.webContents.getURL(), backendNodeId: -1, resume: run };
    createBugpack(tab, view, risky, "blocked");
    this.emit("approval", this.getPending());
    this.notify();
    return { status: "paused_for_human", reason: `“${risky}” needs your approval in Deepti before it runs`, confidence: 0.9 };
  }

  // ---- Take the wheel: hand the live tab to the person, then back ------------------------------------
  private handoffs = new Map<string, { reason: string; since: number; done: (status: HandoffResult["status"]) => void }>();

  inHandoff(id: string): boolean { return this.handoffs.has(id); }

  getHandoff(): { tabId: string; reason: string; since: number } | null {
    for (const [tabId, h] of this.handoffs) return { tabId, reason: h.reason, since: h.since };
    return null;
  }

  async humanNeeded(id: string): Promise<string | null> {
    const { view } = this.live(id);
    try {
      const res = await view.webContents.debugger.sendCommand("Runtime.evaluate", { expression: HUMAN_NEEDED_SCRIPT, returnByValue: true }) as { result?: { value?: unknown } };
      return parseHumanNeeded(res.result?.value);
    } catch { return null; }
  }

  /**
   * Shows the tab, tells the person why, and waits until they hand it back (or cancel, or time runs out).
   * The agent's own input is refused meanwhile so it never fights the person for the page.
   */
  async requestHandoff(id: string, reason: unknown, waitMs: unknown): Promise<HandoffResult> {
    await this.wake(id);
    if (this.handoffs.has(id)) throw new Error("This tab is already handed to the person");
    if (this.tab(id).background) throw new Error("Background tabs cannot be handed over");
    const why = handoffReason(reason, await this.humanNeeded(id));
    const started = Date.now();
    const status = await new Promise<HandoffResult["status"]>((resolve) => {
      const timer = setTimeout(() => finish("timeout"), clampWait(waitMs));
      const finish = (s: HandoffResult["status"]) => { clearTimeout(timer); this.handoffs.delete(id); this.emit("handoff", this.getHandoff()); this.notify(); resolve(s); };
      this.handoffs.set(id, { reason: why, since: started, done: finish });
      if (this.activeId !== id) this.show(id);
      this.emit("handoff", this.getHandoff());
      this.notify();
    });
    const { view } = this.live(id);
    return {
      status, waitedMs: Date.now() - started, url: view.webContents.getURL(), title: view.webContents.getTitle(),
      stillNeeded: status === "resumed" ? await this.humanNeeded(id) : null,
    };
  }

  /** Human-only (chrome IPC): the person hands the tab back, or cancels. */
  finishHandoff(id: string, resumed: boolean): boolean {
    const h = this.handoffs.get(id);
    if (!h) return false;
    h.done(resumed ? "resumed" : "cancelled");
    return true;
  }

  /** Labels of the control a click at (x, y) or a key on the focused element would activate. */
  async targetLabels(id: string, mode: "point" | "focus", x = 0, y = 0): Promise<string[]> {
    const { view } = this.live(id);
    try {
      const res = await view.webContents.debugger.sendCommand("Runtime.evaluate", { expression: targetLabelScript(mode, x, y), returnByValue: true }) as { result?: { value?: unknown } };
      return parseTargetLabels(res.result?.value);
    } catch {
      return [];
    }
  }

  private eachView(fn: (contents: WebContents) => void): void {
    for (const tab of this.tabs.values()) if (tab.view && !tab.view.webContents.isDestroyed()) fn(tab.view.webContents);
  }

  /** Every live page and the page slot's rectangle: the Glass theme lines its wallpaper copy up with the real desktop. */
  glassTargets(): { contents: WebContents[]; slot: { x: number; y: number; w: number; h: number } } {
    const contents: WebContents[] = [];
    this.eachView((c) => contents.push(c));
    const r = this.viewLayout.rect;
    return { contents, slot: { x: r.x, y: r.y, w: r.width, h: r.height } };
  }

  /**
   * Glass: only the New Tab page is see-through, so the transparent window
   * shows through. Every website gets an opaque ground: any area it does not paint itself (a video player, a letterbox)
   * must not show the desktop.
   */
  private paintGround(view: BrowserView, url?: string): void {
    try {
      const target = url ?? view.webContents.getURL();
      const seeThrough = getUiThemeName() === "glass" && (target.startsWith(NEW_TAB_URL) || target === "");
      view.setBackgroundColor(seeThrough ? "#00000000" : "#ffffffff");
    } catch { /* view already gone */ }
  }

  setUiTheme(name: unknown): string {
    const applied = setUiThemeName(name);
    for (const tab of this.tabs.values()) if (tab.view) this.paintGround(tab.view);
    this.eachView((c) => { void syncUiTheme(c); void syncPageTheme(c); });
    return applied;
  }

  setPageTheme(on: boolean): boolean {
    setPageThemeEnabled(on);
    for (const tab of this.tabs.values()) if (tab.view) this.paintGround(tab.view);
    this.eachView((c) => void syncPageTheme(c));
    return isPageThemeOn();
  }

  /** Human-only path: invoked from the chrome UI, never exposed over HTTP. */
  async resolveApproval(id: string, approved: boolean): Promise<ClickResult | null> {
    const tab = this.tab(id);
    const pending = tab.pending;
    if (!pending || !tab.view) return null;
    tab.pending = null;
    tab.state = tab.cpuLimit > 1 ? "THROTTLED" : "ACTIVE";
    this.notify();
    if (!approved) return null;
    if (pending.resume) { await pending.resume(); return { status: "clicked", confidence: 1 }; }
    return performClick(tab, tab.view, pending.backendNodeId, pending.label);
  }

  // ---- diagnostics -------------------------------------------------------

  async setRepaintHeatmap(id: string, enabled: boolean): Promise<void> {
    const { tab, view } = this.live(id);
    await setPaintHeatmap(view.webContents, enabled);
    tab.heatmap = enabled;
    this.notify();
  }

  async setMemoryLimit(id: string, bytes: number): Promise<void> {
    const tab = this.tab(id);
    tab.memoryLimit = parseMemoryBytes(bytes);
    tab.oomEmitted = false;
    syncOsLimits(tab, this.governor);
    this.notify();
  }

  async applyPreset(id: string, preset: PresetId): Promise<TabDescriptor> {
    const p = PRESETS[preset];
    await this.setMemoryLimit(id, p.memoryBytes);
    await this.setCpuLimit(id, p.cpuRate);
    return this.describe(id);
  }

  async setCpuLimit(id: string, rate: number): Promise<void> {
    const tab = this.tab(id);
    tab.cpuLimit = parseCpuRate(rate);
    if (tab.view) {
      await this.applyLimits(tab);
      if (tab.state === "ACTIVE" || tab.state === "THROTTLED") {
        tab.state = tab.cpuLimit > 1 ? "THROTTLED" : "ACTIVE";
      }
    }
    syncOsLimits(tab, this.governor);
    this.notify();
  }

  async resume(id: string): Promise<void> {
    const { tab, view } = this.live(id);
    // A pending pause may not have hit JS yet; resuming then is a no-op, not a failure.
    await view.webContents.debugger.sendCommand("Debugger.resume").catch((error: Error) => {
      if (!/only perform operation while paused/iu.test(error.message)) throw error;
    });
    await view.webContents.debugger.sendCommand("Debugger.disable").catch(() => undefined);
    tab.oomEmitted = false;
    tab.state = tab.cpuLimit > 1 ? "THROTTLED" : "ACTIVE";
    this.notify();
  }

  private async applyLimits(tab: Tab): Promise<void> {
    const session = tab.view?.webContents.debugger;
    if (!session) return;
    if (!session.isAttached()) session.attach("1.3");
    await session.sendCommand("Emulation.setCPUThrottlingRate", {
      rate: tab.cpuLimit,
    });
  }

  /** Privacy Shield / incognito operations on one tab (status, pause, local override, allow-list). */
  privacyOp<T>(id: string, op: (privacy: TabPrivacy, tab: Tab) => T): T {
    return op(this.privacy, this.tab(id));
  }

  shieldStatus(id: string): ShieldStatus | null {
    return this.privacyOp(id, (p, tab) => p.status(tab));
  }

  // ---- layout ------------------------------------------------------------

  setViewportRect(rect: unknown): void { this.viewLayout.setSlot(rect); this.layout(); }

  /** Native views paint above DOM; hide the page while a modal is open. */
  setOverlay(open: boolean): void { this.viewLayout.setOverlay(open); this.layout(); }

  private layout(): void {
    this.viewLayout.apply(this.activeId ? this.tabs.get(this.activeId)?.view : null);
  }

  // ---- internals ---------------------------------------------------------
  private async attachDebugger(tab: Tab, contents: WebContents): Promise<void> {
    const session = contents.debugger;
    if (!session.isAttached()) session.attach("1.3");
    await Promise.all([
      session.sendCommand("Page.enable"),
      session.sendCommand("Runtime.enable"),
      session.sendCommand("Accessibility.enable"),
      session.sendCommand("Network.enable"),
      session.sendCommand("DOM.enable"),
      session.sendCommand("Performance.enable"),
    ]);
    await session.sendCommand("DOM.getDocument", { depth: 0 });
    if (tab.cpuLimit > 1) await this.applyLimits(tab);
  }

  private async pollAll(): Promise<void> {
    const metrics = app.getAppMetrics(); await Promise.all([...this.tabs.values()].map(async (tab) => {
      const pid = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents.getOSProcessId() : 0;
      if (pid && pid !== tab.osPid) syncOsLimits(tab, this.governor);
      const warning = await pollTab(tab, metrics).catch(() => null);
      if (warning) this.emit("oom", warning);
      const { memoryLevel: level, memoryNote } = describeTab(tab);
      if (level !== "ok" && tab.memoryLevelSeen === "ok") this.emit("memory-warning", { tabId: tab.id, note: memoryNote });
      tab.memoryLevelSeen = level;
    }));
    this.notify();
  }
}
