import type { WebContents } from "electron";
import { isAllowedUrl } from "../domain/governor";
import { resetStats, type PopupDecision } from "../domain/shieldRules";
import { captureCdpEvents } from "./tabEvents";
import { forgetPageTheme, syncPageTheme } from "./pageTheme";
import { getUiThemeName, syncUiTheme } from "./uiTheme";
import { errorPage, NEW_TAB_URL, Tab } from "./tabTypes";

// Match Wikipedia's page background to the browser's cream "paper" theme.
const WIKIPEDIA_PAPER_CSS = `
html, body, .mw-page-container, .vector-header-container, .vector-sticky-header,
.mw-body, #content, .vector-page-toolbar, .vector-menu-dropdown .vector-menu-content,
.vector-main-menu, .vector-toc, .vector-pinnable-header { background-color: #f1e8d0 !important; }
.infobox, .sidebar, .navbox, .wikitable, .toccolours, table.vertical-navbox { background-color: #e7dcc0 !important; }
`;

export interface TabHost {
  notify(): void;
  settled(id: string): void;
  openTab(url: string): unknown;
  /** Did the Privacy Shield cancel this URL for this page? (keeps it out of the app's network errors) */
  shieldBlocked?(url: string | undefined): boolean;
  /** Privacy Shield's verdict on a popup / new tab this page wants to open (and the URL to open when allowed). */
  shieldPopup?(url: string, sourceUrl: string, hasFeatures: boolean): PopupDecision;
}

export function bindTabEvents(
tab: Tab,
contents: WebContents,
host: TabHost,
): void {
  captureCdpEvents(
    contents,
    tab.logs,
    () => tab.extractor.markMutation(),
    () => host.notify(),
    host.shieldBlocked,
  );
  // Shield counters describe the page you are on: start over when a new document begins loading.
  contents.on("did-start-navigation", (_e, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) { resetStats(tab.shield); tab.logs.shieldBlocked.length = 0; host.notify(); }
  });
  const mutated = () => { tab.extractor.markMutation(); host.notify(); };
  contents.on("page-title-updated", (_e, title) => {
    tab.title = title;
    host.notify();
  });
  contents.on("page-favicon-updated", (_e, favicons) => {
    tab.favicon = favicons.find((f) => f.startsWith("https:")) ?? null;
    host.notify();
  });
  contents.on("did-start-loading", () => { tab.loading = true; host.notify(); });
  contents.on("did-stop-loading", () => {
    tab.loading = false;
    host.settled(tab.id);
    mutated();
  });
  contents.on("did-navigate", () => {
    forgetPageTheme(contents);
    tab.pending = null;
    tab.favicon = null;
    mutated();
  });
  contents.on("did-navigate-in-page", mutated);
  contents.on("dom-ready", () => {
    void syncPageTheme(contents);
    void syncUiTheme(contents);
    if (/^https?:\/\/[^/]*\.wikipedia\.org\//.test(contents.getURL())) {
      void contents.insertCSS(WIKIPEDIA_PAPER_CSS).catch(() => undefined);
    }
    void contents.debugger.sendCommand("DOM.getDocument", { depth: 0 })
      .catch(() => undefined);
    mutated();
  });
  contents.on("will-navigate", (event, url) => {
    if (url !== NEW_TAB_URL && !isAllowedUrl(url)) event.preventDefault();
  });
  attachPopupHandling(contents, host);
  contents.on("did-fail-load", (_e, code, description, failedUrl, isMain) => {
    if (!isMain || code === -3) return;
    tab.errorUrl = failedUrl;
    tab.title = "Can't reach this page";
    contents.loadURL(errorPage(failedUrl, description, getUiThemeName())).catch(() => undefined);
  });
  contents.on("render-process-gone", (_e, details) => {
    tab.state = "PAUSED";
    tab.title = `Crashed (${details.reason})`;
    host.notify();
  });
}

/**
 * Real popups (window.open with features, e.g. "Sign in with Google") must be
 * actual child windows that share this tab's session and keep window.opener,
 * otherwise OAuth/2FA flows cannot post their result back. Plain target=_blank
 * links still become tabs.
 */
function attachPopupHandling(contents: WebContents, host: TabHost, opener: WebContents = contents): void {
  contents.setWindowOpenHandler(({ url, disposition, features }) => {
    if (!isAllowedUrl(url)) return { action: "deny" };
    // Ads and popunders die here, before a window or tab exists. Sign-in popups pass.
    const verdict = host.shieldPopup?.(url, opener.getURL(), features.length > 0) ?? { block: false, url };
    if (verdict.block) return { action: "deny" };
    const isPopup = disposition === "new-window" || features.length > 0;
    if (!isPopup) {
      if (url !== "about:blank") void host.openTab(verdict.url);
      return { action: "deny" };
    }
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        width: 520,
        height: 720,
        autoHideMenuBar: true,
        title: "Sign in",
        backgroundColor: "#f1e8d0",
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      },
    };
  });
  contents.on("did-create-window", (child) => {
    // A popup opened as about:blank and then steered to an ad host is checked on every hop it takes.
    const guard = (event: { preventDefault(): void }, target: string) => {
      if (!isAllowedUrl(target)) { event.preventDefault(); return; }
      if (host.shieldPopup?.(target, opener.getURL(), true).block) { event.preventDefault(); if (!child.isDestroyed()) child.close(); }
    };
    child.webContents.on("will-navigate", guard);
    child.webContents.on("will-redirect", guard);
    attachPopupHandling(child.webContents, host, opener);
  });
}
