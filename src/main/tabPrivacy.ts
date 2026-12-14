import type { Session, WebContents } from "electron";
import {
  IncognitoGroups, incognitoPartition, isIncognitoPartition, SHARED_PARTITION,
} from "../domain/incognito";
import type { PopupDecision } from "../domain/shieldRules";
import type { TabDescriptor } from "../domain/types";
import { incognitoSession, sharedSession, wipeSession } from "./profile";
import type { Shield, ShieldStatus, TabShieldHandle } from "./shield";
import type { Tab } from "./tabTypes";

export interface CreateTabOptions {
  /** Open in an in-memory, zero-disk session. */
  incognito?: boolean;
  /** Join an existing incognito group (links opened from an incognito tab stay in the same dark room). */
  partition?: string;
  /** A quiet tab for background verification: never shown, never in the tab strip, not throttled while hidden. */
  background?: boolean;
}

/** Session choice, Privacy Shield wiring and incognito teardown for tabs. TabManager only delegates here. */
export class TabPrivacy {
  private readonly groups = new IncognitoGroups();

  constructor(private readonly shield: Shield | null, private readonly changed: () => void) {}

  /** Decides a new tab's partition and registers it with its incognito group. */
  assign(id: string, opts: CreateTabOptions): { incognito: boolean; partition: string } {
    if (opts.incognito !== true) return { incognito: false, partition: SHARED_PARTITION };
    const partition = opts.partition && isIncognitoPartition(opts.partition) ? opts.partition : incognitoPartition(id);
    this.groups.join(partition);
    return { incognito: true, partition };
  }

  /** The Electron session for a tab, with the Shield attached. */
  sessionFor(tab: Tab): Session {
    const ses = tab.incognito ? incognitoSession(tab.partition) : sharedSession();
    this.shield?.attach(ses, tab.incognito);
    return ses;
  }

  handle(tab: Tab): TabShieldHandle {
    return { stats: tab.shield, incognito: tab.incognito, changed: this.changed };
  }

  bind(tab: Tab, contents: WebContents): void {
    this.shield?.register(contents, this.handle(tab));
  }

  unbind(contents: WebContents): void {
    this.shield?.unregister(contents);
  }

  wasShieldBlocked(contents: WebContents, url: string | undefined): boolean {
    return this.shield?.wasBlocked(contents.id, url) ?? false;
  }

  /** Tab removed: for incognito, purge every log and wipe the session when its last tab is gone. */
  async release(tab: Tab): Promise<void> {
    if (!tab.incognito) return;
    const logs = tab.logs;
    logs.console.length = 0;
    logs.networkErrors.length = 0;
    logs.shieldBlocked.length = 0;
    logs.requests.clear();
    tab.bugpacks.length = 0;
    tab.refs.clear();
    tab.lastServed = null;
    tab.pending = null;
    tab.title = "";
    tab.url = "";
    tab.errorUrl = null;
    tab.favicon = null;
    if (this.groups.leave(tab.partition)) await wipeSession(incognitoSession(tab.partition));
    if (this.groups.size === 0) this.shield?.endIncognito();
  }

  dispose(): void {
    for (const partition of this.groups.partitions()) void wipeSession(incognitoSession(partition));
    this.shield?.dispose();
  }

  // ---- descriptor + UI operations -------------------------------------------------------------

  private urlOf(tab: Tab): string {
    return tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents.getURL() : tab.url;
  }

  describe(desc: TabDescriptor, tab: Tab): TabDescriptor {
    if (!this.shield) return { ...desc, shield: { ...desc.shield, state: "off" } };
    const badge = this.shield.badge(this.urlOf(tab), this.handle(tab));
    return { ...desc, shield: { total: badge.total, params: tab.shield.params, state: badge.state } };
  }

  status(tab: Tab): ShieldStatus | null {
    return this.shield ? this.shield.status(this.urlOf(tab), this.handle(tab)) : null;
  }

  setEnabled(on: boolean): void {
    this.shield?.setEnabled(on);
  }

  togglePaused(tab: Tab): void {
    this.shield?.togglePaused(this.urlOf(tab), tab.incognito);
  }

  toggleLocal(tab: Tab): void {
    this.shield?.toggleLocal(this.urlOf(tab));
  }

  allow(tab: Tab, host: string): void {
    this.shield?.allowTracker(this.urlOf(tab), host, tab.incognito);
  }

  resetLearned(): void {
    this.shield?.resetLearned();
  }

  /** Popup / new-tab check for a page's window.open (see Shield.shouldBlockPopup). */
  shouldBlockPopup(tab: Tab, contents: WebContents, targetUrl: string, sourceUrl: string, hasFeatures: boolean): PopupDecision {
    return this.shield
      ? this.shield.shouldBlockPopup(targetUrl, sourceUrl, contents.id, tab.incognito, hasFeatures)
      : { block: false, url: targetUrl };
  }
}
