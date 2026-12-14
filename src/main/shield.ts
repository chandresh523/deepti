import * as fs from "node:fs";
import * as path from "node:path";
import { ipcMain, webContents as allContents } from "electron";
import type { Session, WebContents } from "electron";
import { ElectronBlocker, parseFilters, Request } from "@ghostery/adblocker-electron";
import {
  clampReferrer, isAuthPopup, isBypassedPage, looksLikeTrackingCookie, localKey, planRequest, recordBlock, shieldTotal,
  siteOf, stripTrackingParams, takeHeader,
  type Headers, type PopupDecision, type ShieldReason, type ShieldSnapshot, type ShieldStats,
} from "../domain/shieldRules";
import { LearnedTrackers, ShieldSettings } from "./shieldHeuristics";
import { CleanupPusher } from "./shieldCleanup";

const DAY = 86_400_000;
const STALE_AFTER = 7 * DAY;
const COSMETIC = "@ghostery/adblocker/inject-cosmetic-filters";
const MUTATION = "@ghostery/adblocker/is-mutation-observer-enabled";

export type EngineState = "loading" | "ready" | "offline" | "off";

export interface ShieldStatus {
  enabled: boolean;
  engine: EngineState;
  incognito: boolean;
  site: string;
  /** The page is a local dev server (Shield bypasses these unless switched on). */
  local: boolean;
  localOn: boolean;
  bypassed: boolean;
  paused: boolean;
  stats: { filters: number; learned: number; popups: number; params: number; cookies: number; referrers: number; total: number };
  top: { host: string; n: number; reason: ShieldReason; allowed: boolean }[];
  learnedTrackers: number;
}

export interface TabShieldHandle {
  stats: ShieldStats;
  incognito: boolean;
  /** Called (cheaply, may be called often) when counters change. */
  changed(): void;
}

export interface ShieldOptions {
  /** Directory for shield.json, shield-learned.json, shield-engine.bin, shield-filters.txt. */
  dir: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const privatePath = (file: string) => { fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); return file; };

/** Writes the engine cache atomically at 0600 (it is public list data, but there is no reason to widen access). */
async function writeCache(file: string, data: Uint8Array): Promise<void> {
  privatePath(file);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, data, { mode: 0o600 });
  await fs.promises.rename(tmp, file);
}

/**
 * Privacy Shield: filter lists + cosmetic filtering + scriptlets (via @ghostery/adblocker), Privacy Badger-style
 * learning, tracking-parameter stripping, Referer clamping and third-party cookie blocking.
 *
 * Electron allows ONE listener per webRequest event per session, and ElectronBlocker.enableBlockingInSession
 * would both overwrite ours and register global ipc handlers once per session (which throws on the second
 * session). So we own the listeners and call the blocker's public handlers from them.
 */
/** youtube.com and its nocookie embed host. */
export function isYouTube(url: string): boolean {
  try { const h = new URL(url).hostname; return h === "youtube.com" || h.endsWith(".youtube.com") || h === "youtube-nocookie.com" || h.endsWith(".youtube-nocookie.com"); } catch { return false; }
}

/** Runs in YouTube pages while the Shield is on: presses Skip, and fast-forwards ads that cannot be skipped. Touches nothing else. */
const YT_AD_ASSIST = `(() => { if (window.__abYtAds) return; window.__abYtAds = true;
  const tick = () => { const p = document.querySelector('#movie_player'); if (!p || !p.classList.contains('ad-showing')) return;
    const skip = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern'); if (skip) skip.click();
    const v = p.querySelector('video'); if (v && isFinite(v.duration) && v.duration > 0) { v.muted = true; v.currentTime = v.duration; }
    document.querySelectorAll('.ytp-ad-overlay-close-button').forEach((b) => b.click()); };
  new MutationObserver(tick).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] }); setInterval(tick, 700); })()`;

export class Shield {
  readonly settings: ShieldSettings;
  readonly learned: LearnedTrackers;
  state: EngineState = "loading";
  private blocker: ElectronBlocker | null = null;
  private readonly sessions = new Map<Session, boolean>();
  private readonly tabs = new Map<number, TabShieldHandle>();
  private readonly blockedUrls = new Map<number, Map<string, number>>();
  /** Tracker allow-lists for incognito pages. Memory only, so an incognito hostname never reaches shield-learned.json. */
  private readonly incognitoAllow = new Map<string, Set<string>>();
  private readonly cleanup = new CleanupPusher((id) => allContents.fromId(id));
  private readonly detach = new Map<number, () => void>();
  private ipcReady = false;
  private readonly cacheFile: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly snapshots: { normal: ShieldSnapshot; incognito: ShieldSnapshot };

  constructor(private readonly opts: ShieldOptions) {
    this.env = opts.env ?? process.env;
    this.now = opts.now ?? Date.now;
    this.fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(25_000) }));
    this.cacheFile = path.join(opts.dir, "shield-engine.bin");
    this.settings = new ShieldSettings(path.join(opts.dir, "shield.json"));
    this.learned = new LearnedTrackers(path.join(opts.dir, "shield-learned.json"), { now: this.now });
    const settings = this.settings;
    const view = (incognito: boolean): ShieldSnapshot => ({
      get enabled() { return settings.enabled; },
      paused: { has: (site: string) => settings.isPaused(site, incognito) },
      localOverrides: { has: (key: string) => settings.localOverrides.has(key) },
    });
    this.snapshots = { normal: view(false), incognito: view(true) };
  }

  // ---- engine ----------------------------------------------------------------------------------

  /** Loads the cached engine immediately, fetching only when there is no cache (or refreshing a stale one in the background). */
  async init(): Promise<void> {
    if (this.env.AGENT_BROWSER_SHIELD_LISTS === "off") {
      this.blocker = ElectronBlocker.empty();
      this.addUserFilters(this.blocker);
      this.state = "off";
      return;
    }
    try {
      this.blocker = await this.loadEngine(false);
      this.addUserFilters(this.blocker);
      this.state = "ready";
      // A stale list refreshes well after startup so launch is not competing with a download.
      if (this.cacheAge() > STALE_AFTER) { const t = setTimeout(() => void this.refresh(), 30_000); t.unref?.(); }
    } catch (error) {
      this.state = "offline";
      console.error("shield: filter lists unavailable, heuristics and parameter stripping still active:", error instanceof Error ? error.message : error);
      const retry = setTimeout(() => void this.init(), 10 * 60_000);
      retry.unref?.();
    }
  }

  private cacheAge(): number {
    try { return this.now() - fs.statSync(this.cacheFile).mtimeMs; } catch { return Infinity; }
  }

  private loadEngine(forceFetch: boolean): Promise<ElectronBlocker> {
    privatePath(this.cacheFile);
    return ElectronBlocker.fromPrebuiltFull(this.fetchImpl, {
      path: this.cacheFile,
      read: (file: string) => (forceFetch ? Promise.reject(new Error("refresh")) : fs.promises.readFile(file)),
      write: writeCache,
    });
  }

  private async refresh(): Promise<void> {
    try {
      const fresh = await this.loadEngine(true);
      this.addUserFilters(fresh);
      this.blocker = fresh;
    } catch { /* keep serving the cached engine; try again next launch */ }
  }

  /** Optional hand-written rules in shield-filters.txt (uBlock syntax), applied on top of the lists. */
  private addUserFilters(blocker: ElectronBlocker): void {
    try {
      const text = fs.readFileSync(path.join(this.opts.dir, "shield-filters.txt"), "utf8");
      const { networkFilters, cosmeticFilters } = parseFilters(text);
      blocker.update({ newNetworkFilters: networkFilters, newCosmeticFilters: cosmeticFilters });
    } catch { /* no file, or unreadable: nothing to add */ }
  }

  // ---- sessions & tabs --------------------------------------------------------------------------

  /** Idempotent. Call for the shared profile and for every incognito session. */
  attach(ses: Session, incognito: boolean): void {
    if (this.sessions.has(ses)) return;
    this.sessions.set(ses, incognito);
    const filter = { urls: ["<all_urls>"] };
    ses.webRequest.onBeforeRequest(filter, (d, cb) => this.beforeRequest(d, cb, incognito));
    ses.webRequest.onBeforeSendHeaders(filter, (d, cb) => this.beforeSendHeaders(d, cb, incognito));
    ses.webRequest.onHeadersReceived(filter, (d, cb) => this.headersReceived(d, cb, incognito));
    try {
      ses.registerPreloadScript({ type: "frame", filePath: require.resolve("@ghostery/adblocker-electron-preload") });
    } catch (error) {
      console.error("shield: cosmetic filtering unavailable:", error instanceof Error ? error.message : error);
    }
    this.registerIpc();
  }

  register(contents: WebContents, handle: TabShieldHandle): void {
    this.tabs.set(contents.id, handle);
    const id = contents.id;
    // Broken-image / floating-ad cleanup follows the page: forget on a new document, replay once frames are ready.
    const fresh = (_e: unknown, _url: string, inPlace: boolean, main: boolean) => { if (main && !inPlace) this.cleanup.forget(id); };
    const replay = () => this.cleanup.replay(id);
    const assist = () => {
      try {
        const url = contents.getURL();
        if (isYouTube(url) && planRequest(url, url, this.snap(handle.incognito)).active) void contents.mainFrame.executeJavaScript(YT_AD_ASSIST, true).catch(() => undefined);
      } catch { /* page gone */ }
    };
    contents.on("did-start-navigation", fresh);
    const ready = () => { replay(); assist(); };
    contents.on("dom-ready", ready);
    contents.on("did-frame-finish-load", replay);
    this.detach.set(id, () => {
      contents.removeListener("did-start-navigation", fresh);
      contents.removeListener("dom-ready", ready);
      contents.removeListener("did-frame-finish-load", replay);
    });
  }

  unregister(contents: WebContents): void {
    this.detach.get(contents.id)?.();
    this.detach.delete(contents.id);
    this.tabs.delete(contents.id);
    this.blockedUrls.delete(contents.id);
    this.cleanup.forget(contents.id);
  }

  /** Forget in-memory incognito state once the last incognito tab is gone. */
  endIncognito(): void {
    this.settings.incognitoPaused.clear();
    this.incognitoAllow.clear();
  }

  private isAllowed(site: string, tracker: string, incognito: boolean): boolean {
    return this.learned.isAllowed(site, tracker) || (incognito && this.incognitoAllow.get(site)?.has(tracker) === true);
  }

  /** Learned tracker, not essential, and not allowed on this site (incognito allow-lists included). */
  private learnedBlocks(tracker: string, site: string, incognito: boolean): boolean {
    return this.learned.isBlocked(tracker, site) && !(incognito && this.incognitoAllow.get(site)?.has(tracker));
  }

  /** True if Shield (not the app, not the network) cancelled this URL a moment ago. */
  wasBlocked(contentsId: number, url: string | undefined): boolean {
    if (!url) return false;
    const at = this.blockedUrls.get(contentsId)?.get(url);
    return at !== undefined && this.now() - at < 120_000;
  }

  private markBlocked(contentsId: number | undefined, url: string): void {
    if (contentsId === undefined) return;
    let map = this.blockedUrls.get(contentsId);
    if (!map) { map = new Map(); this.blockedUrls.set(contentsId, map); }
    map.set(url, this.now());
    if (map.size > 600) map.delete(map.keys().next().value as string);
  }

  private registerIpc(): void {
    if (this.ipcReady) return;
    this.ipcReady = true;
    // Same channels the blocker's preload script talks to; handled once, gated by session and Shield state.
    ipcMain.handle(COSMETIC, async (event, url: unknown, msg: unknown) => {
      const blocker = this.blocker;
      if (!blocker || typeof url !== "string" || !this.sessions.has(event.sender.session)) return undefined;
      const incognito = this.sessions.get(event.sender.session) === true;
      if (!planRequest(url, event.sender.getURL(), this.snap(incognito)).active) return undefined;
      // YouTube: keep the network and CSS rules, but never run the lists' page-injected scriptlets. They rewrite the player's
      // data to hide ads and, with current YouTube, stop the video from loading (or crash the page). The ad assist below covers ads instead.
      if (isYouTube(event.sender.getURL()) || isYouTube(url)) {
        const quiet = new Proxy(event.sender, { get: (t, k) => (k === "executeJavaScript" ? () => Promise.resolve() : (typeof t[k as keyof typeof t] === "function" ? (t[k as keyof typeof t] as (...a: unknown[]) => unknown).bind(t) : t[k as keyof typeof t])) });
        return blocker.onInjectCosmeticFilters({ ...event, sender: quiet } as never, url, msg as never);
      }
      return blocker.onInjectCosmeticFilters(event, url, msg as never);
    });
    ipcMain.handle(MUTATION, async (event) => this.sessions.has(event.sender.session) && (this.blocker?.config.enableMutationObserver ?? false));
  }

  private snap(incognito: boolean): ShieldSnapshot {
    return incognito ? this.snapshots.incognito : this.snapshots.normal;
  }

  // ---- request pipeline --------------------------------------------------------------------------

  private firstParty(d: { url: string; resourceType: string; webContentsId?: number; frame?: unknown }): string {
    if (d.resourceType === "mainFrame") return d.url;
    try {
      const top = (d.frame as { top?: { url?: string } | null } | undefined)?.top?.url;
      if (top) return top;
    } catch { /* frame already gone */ }
    return (d.webContentsId !== undefined ? allContents.fromId(d.webContentsId)?.getURL() : "") || d.url;
  }

  private beforeRequest(
    d: Electron.OnBeforeRequestListenerDetails,
    cb: (r: Electron.CallbackResponse) => void,
    incognito: boolean,
  ): void {
    try {
      const fp = this.firstParty(d);
      const plan = planRequest(d.url, fp, this.snap(incognito));
      if (!plan.active) return cb({});
      const handle = d.webContentsId !== undefined ? this.tabs.get(d.webContentsId) : undefined;
      if (d.resourceType === "mainFrame") {
        if (d.method !== "GET") return cb({});
        const { url, removed } = stripTrackingParams(d.url);
        if (removed.length === 0) return cb({});
        if (handle) { handle.stats.params += removed.length; handle.changed(); }
        return cb({ redirectURL: url });
      }
      const site = siteOf(fp);
      if (plan.thirdParty) {
        const tracker = siteOf(d.url);
        if (this.learnedBlocks(tracker, site, incognito)) {
          if (handle) { recordBlock(handle.stats, "learned", d.url); handle.changed(); }
          this.markBlocked(d.webContentsId, d.url);
          this.collapse(d);
          return cb({ cancel: true });
        }
        if (!incognito) this.learned.observe(tracker, site, false);
      }
      if (!this.blocker) return cb({});
      const yt = isYouTube(fp);
      this.blocker.onBeforeRequest(d, (res0) => {
        // YouTube: honour plain blocks only. Redirect-to-stub rules from the lists take the page (and the video) down.
        const res = yt ? (res0.cancel ? { cancel: true } : {}) : res0;
        if (res.cancel || res.redirectURL) {
          if (handle) { recordBlock(handle.stats, "filter", d.url); handle.changed(); }
          if (res.cancel) { this.markBlocked(d.webContentsId, d.url); this.collapse(d); }
        }
        cb(res);
      });
    } catch (error) {
      console.error("shield: request check failed, letting it through:", error instanceof Error ? error.message : error);
      cb({});
    }
  }

  /** A cancelled image / iframe leaves a hole in the page: ask the page to tidy it up. */
  private collapse(d: { url: string; resourceType: string; webContentsId?: number }): void {
    if (d.webContentsId !== undefined && (d.resourceType === "image" || d.resourceType === "subFrame")) this.cleanup.push(d.webContentsId, d.url);
  }

  private beforeSendHeaders(
    d: Electron.OnBeforeSendHeadersListenerDetails,
    cb: (r: Electron.BeforeSendResponse) => void,
    incognito: boolean,
  ): void {
    try {
      const plan = planRequest(d.url, this.firstParty(d), this.snap(incognito));
      if (!plan.active) return cb({});
      const headers: Headers = { ...(d.requestHeaders as Headers) };
      const handle = d.webContentsId !== undefined ? this.tabs.get(d.webContentsId) : undefined;
      let changed = false;
      if (plan.thirdParty && takeHeader(headers, "Cookie") !== undefined) {
        changed = true;
        if (handle) handle.stats.cookies += 1;
      }
      const refKey = Object.keys(headers).find((k) => k.toLowerCase() === "referer");
      if (refKey) {
        const current = headers[refKey] as string;
        const next = clampReferrer(current, d.url);
        if (next !== current) {
          changed = true;
          if (next === null || next === undefined) delete headers[refKey]; else headers[refKey] = next;
          if (handle) handle.stats.referrers += 1;
        }
      }
      if (changed) handle?.changed();
      cb(changed ? { requestHeaders: headers as Record<string, string> } : {});
    } catch {
      cb({});
    }
  }

  private headersReceived(
    d: Electron.OnHeadersReceivedListenerDetails,
    cb: (r: Electron.HeadersReceivedResponse) => void,
    incognito: boolean,
  ): void {
    try {
      const fp = this.firstParty(d);
      const plan = planRequest(d.url, fp, this.snap(incognito));
      if (!plan.active) return cb({});
      const handle = d.webContentsId !== undefined ? this.tabs.get(d.webContentsId) : undefined;
      const finish = (res: Electron.HeadersReceivedResponse) => {
        if (!plan.thirdParty) return cb(res);
        const headers: Headers = { ...((res.responseHeaders ?? d.responseHeaders) as Headers) };
        const taken = takeHeader(headers, "Set-Cookie");
        if (taken === undefined) return cb(res);
        const cookies = Array.isArray(taken) ? taken : [taken];
        if (handle) { handle.stats.cookies += cookies.length; handle.changed(); }
        if (!incognito) this.learned.observe(siteOf(d.url), siteOf(fp), cookies.some(looksLikeTrackingCookie));
        cb({ ...res, responseHeaders: headers as Record<string, string[]> });
      };
      if (this.blocker) this.blocker.onHeadersReceived(d, finish);
      else finish({});
    } catch {
      cb({});
    }
  }

  // ---- UI-facing state ---------------------------------------------------------------------------

  status(url: string, handle: TabShieldHandle): ShieldStatus {
    const incognito = handle.incognito;
    const site = siteOf(url);
    const local = localKey(url);
    const s = handle.stats;
    return {
      enabled: this.settings.enabled,
      engine: this.state,
      incognito,
      site,
      local: local !== null,
      localOn: local !== null && this.settings.localOverrides.has(local),
      bypassed: isBypassedPage(url, this.snap(incognito).localOverrides),
      paused: this.settings.isPaused(site, incognito),
      stats: { filters: s.filters, learned: s.learned, popups: s.popups, params: s.params, cookies: s.cookies, referrers: s.referrers, total: shieldTotal(s) },
      top: [...s.hosts].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([host, v]) => ({
        host, n: v.n, reason: v.reason, allowed: this.isAllowed(site, siteOf(`https://${host}/`), incognito),
      })),
      learnedTrackers: this.learned.learned().length,
    };
  }

  /** Counts shown on the toolbar button; cheap, no allocation of the full status. */
  badge(url: string, handle: TabShieldHandle): { total: number; state: "on" | "off" | "paused" | "bypass" } {
    const total = shieldTotal(handle.stats);
    if (!this.settings.enabled) return { total, state: "off" };
    if (isBypassedPage(url, this.snap(handle.incognito).localOverrides)) return { total, state: "bypass" };
    return { total, state: this.settings.isPaused(siteOf(url), handle.incognito) ? "paused" : "on" };
  }

  setEnabled(on: boolean): void { this.settings.setEnabled(on); }
  togglePaused(url: string, incognito: boolean): boolean { return this.settings.togglePaused(siteOf(url), incognito); }
  toggleLocal(url: string): boolean | null {
    const key = localKey(url);
    return key === null ? null : this.settings.toggleLocal(key);
  }
  /** "Allow here" for a learned tracker. Incognito choices stay in memory: the allow-list file never sees an incognito hostname. */
  allowTracker(url: string, host: string, incognito = false): void {
    const site = siteOf(url);
    const tracker = siteOf(`https://${host}/`);
    if (!site || !tracker) return;
    if (!incognito) { this.learned.allowOn(site, tracker); return; }
    const set = this.incognitoAllow.get(site) ?? new Set<string>();
    if (set.size < 200) set.add(tracker);
    this.incognitoAllow.set(site, set);
  }

  /** Forget every learned tracker and allow-list entry (also on disk, immediately). */
  resetLearned(): void {
    this.learned.clear();
    this.learned.flush();
    this.incognitoAllow.clear();
  }

  // ---- popups --------------------------------------------------------------------------------------

  private matchesList(targetUrl: string, sourceUrl: string): boolean {
    if (!this.blocker) return false;
    // The engine has no popup option of its own: an untyped request matches third-party rules the way a popup should.
    for (const type of ["popup", "mainFrame"]) {
      try {
        if (this.blocker.match(Request.fromRawDetails({ url: targetUrl, sourceUrl, type: type as never })).match) return true;
      } catch { /* odd URL: fall through to "not a match" */ }
    }
    return false;
  }

  /**
   * Should this window.open / target=_blank be refused? Same-site targets and real sign-in popups always pass;
   * cross-site targets are refused when a filter list or the learned-tracker list says so. Allowed targets come
   * back with tracking parameters already removed.
   */
  shouldBlockPopup(targetUrl: string, sourceUrl: string, contentsId: number, incognito: boolean, hasFeatures = false): PopupDecision {
    const allow: PopupDecision = { block: false, url: targetUrl };
    try {
      const plan = planRequest(targetUrl, sourceUrl, this.snap(incognito));
      if (!plan.active) return allow;
      const handle = this.tabs.get(contentsId);
      const cleaned = stripTrackingParams(targetUrl);
      if (cleaned.removed.length && handle) { handle.stats.params += cleaned.removed.length; handle.changed(); }
      const pass: PopupDecision = { block: false, url: cleaned.url };
      if (!plan.thirdParty || isAuthPopup(targetUrl, hasFeatures)) return pass;
      let reason: ShieldReason | null = null;
      if (this.learnedBlocks(siteOf(targetUrl), siteOf(sourceUrl), incognito)) reason = "learned";
      else if (this.matchesList(targetUrl, sourceUrl)) reason = "filter";
      if (!reason) return pass;
      if (handle) { recordBlock(handle.stats, "popup", targetUrl); handle.changed(); }
      return { block: true, url: targetUrl, reason };
    } catch (error) {
      console.error("shield: popup check failed, letting it through:", error instanceof Error ? error.message : error);
      return allow;
    }
  }

  dispose(): void { this.learned.flush(); }
}

