import { AgentViewExtractor } from "../cdp/agentView";
import type { PlatformCapabilities, PlatformGovernor } from "./platformGovernor";
import { SHARED_PARTITION } from "../domain/incognito";
import { emptyStats } from "../domain/shieldRules";
import { createLogs } from "./tabEvents";
import type { Tab } from "./tabTypes";

/** A fresh, empty tab record with the default limits (512 MB heap budget, no CPU throttle). */
export function newTab(
  id: string,
  platformCaps: PlatformCapabilities,
  session: { incognito: boolean; partition: string } = { incognito: false, partition: SHARED_PARTITION },
): Tab {
  return {
    id, incognito: session.incognito, partition: session.partition, shield: emptyStats(), view: null, state: "ACTIVE", title: "New Tab", favicon: null,
    loading: false, url: "", errorUrl: null, scroll: { x: 0, y: 0 },
    extractor: new AgentViewExtractor(), logs: createLogs(), bugpacks: [],
    memoryLimit: 512 * 1024 * 1024, cpuLimit: 1, heatmap: false,
    platformCaps, osPid: null, osLimits: { memory: false, cpu: false, reason: null },
    telemetry: { memoryBytes: null, jsHeapUsedBytes: null, jsHeapTotalBytes: null, cpuPercent: null },
    refs: new Map(), pending: null, oomEmitted: false, lastServed: null, memoryLevelSeen: "ok",
  };
}

/** OS-level caps follow the renderer process, which changes on cross-site navigation. Never throws. */
export function syncOsLimits(tab: Tab, governor: PlatformGovernor): void {
  const pid = tab.view && !tab.view.webContents.isDestroyed() ? tab.view.webContents.getOSProcessId() : 0;
  if (!pid) return;
  if (tab.osPid !== null && tab.osPid !== pid) governor.release(tab.osPid);
  tab.osPid = pid;
  tab.osLimits = governor.apply(pid, { memoryBytes: tab.memoryLimit, cpuRate: tab.cpuLimit });
}

/** Current scroll offset of a live tab (0,0 if it cannot be read). */
export async function readScroll(contents: Electron.WebContents): Promise<{ x: number; y: number }> {
  try {
    const result = await contents.debugger.sendCommand("Runtime.evaluate", {
      expression: "({ x: window.scrollX, y: window.scrollY })",
      returnByValue: true,
    }) as { result: { value?: { x: number; y: number } } };
    return result.result.value ?? { x: 0, y: 0 };
  } catch {
    return { x: 0, y: 0 };
  }
}

/** Scrolls a freshly restored tab back to where it was once its document has loaded. */
export function restoreScrollOnLoad(contents: Electron.WebContents | undefined, scroll: { x: number; y: number }): void {
  contents?.once("did-finish-load", () => {
    void contents.debugger.sendCommand("Runtime.evaluate", {
      expression: `window.scrollTo(${Number(scroll.x) || 0}, ${Number(scroll.y) || 0})`,
    }).catch(() => undefined);
  });
}
