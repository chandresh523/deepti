import { shieldTotal, type ShieldStats } from "../domain/shieldRules";
import type { BrowserView } from "electron";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentViewExtractor } from "../cdp/agentView";
import { assessMemory, matchPreset, rssWarnBytes } from "../domain/governor";
import type { AgentView, PendingApproval, TabDescriptor, TabState } from "../domain/types";
import type { TabLogs } from "./tabEvents";

export const NEW_TAB_URL = pathToFileURL(
  path.join(__dirname, "../../ui/newtab.html"),
).href;

/** Kept for callers that only have a label; the word lists live in domain/riskGate.ts. */
export function isDestructiveLabel(label: string): boolean {
  return isRiskyLabel(label);
}

export interface Telemetry {
  memoryBytes: number | null;
  jsHeapUsedBytes: number | null;
  jsHeapTotalBytes: number | null;
  cpuPercent: number | null;
}

import type { OsApplyResult, PlatformCapabilities } from "./platformGovernor";
import { isRiskyLabel } from "../domain/riskGate";

export interface Tab {
  id: string;
  incognito: boolean;
  /** Background verification tab (see CreateTabOptions.background). */
  background?: boolean;
  /** Session partition: "persist:agent-browser", or "incognito-<group>" (in-memory). */
  partition: string;
  shield: ShieldStats;
  view: BrowserView | null;
  state: TabState;
  title: string;
  favicon: string | null;
  loading: boolean;
  url: string;
  errorUrl: string | null;
  scroll: { x: number; y: number };
  extractor: AgentViewExtractor;
  logs: TabLogs;
  bugpacks: unknown[];
  memoryLimit: number;
  cpuLimit: number;
  heatmap: boolean;
  platformCaps: PlatformCapabilities;
  osPid: number | null;
  osLimits: OsApplyResult;
  telemetry: Telemetry;
  refs: Map<string, number>;
  /** backendNodeId for a ref click; resume for any other gated action (coordinates, keys, submit). */
  pending: (PendingApproval & { backendNodeId: number; resume?: () => Promise<unknown> }) | null;
  oomEmitted: boolean;
  /** Last agent view returned to the agent; baseline for `diff` requests. */
  lastServed: AgentView | null;
  memoryLevelSeen: "ok" | "warn" | "critical";
}

export function describeTab(tab: Tab): TabDescriptor {
  const contents = tab.view?.webContents;
  const rawUrl = tab.errorUrl ?? contents?.getURL() ?? tab.url;
  const isNewTab = rawUrl === NEW_TAB_URL;
  const t = tab.state === "HIBERNATED" ? null : tab.telemetry;
  const pressure = assessMemory({
    heapUsed: t?.jsHeapUsedBytes ?? null, heapTotal: t?.jsHeapTotalBytes ?? null,
    rss: t?.memoryBytes ?? null, heapBudget: tab.memoryLimit,
  });
  return {
    rssBytes: t?.memoryBytes ?? null,
    memoryLevel: pressure.level,
    memoryNote: pressure.note,
    rssWarnBytes: rssWarnBytes(tab.memoryLimit),
    preset: matchPreset(tab.memoryLimit, tab.cpuLimit),
    platformCapabilities: tab.platformCaps,
    osEnforced: { memory: tab.osLimits.memory, cpu: tab.osLimits.cpu, reason: tab.osLimits.reason },
    id: tab.id,
    incognito: tab.incognito,
    shield: { total: shieldTotal(tab.shield), params: tab.shield.params, state: "on" },
    state: tab.state,
    url: isNewTab || rawUrl.startsWith("data:") ? "" : rawUrl,
    title: isNewTab ? "New Tab" : tab.title || contents?.getTitle() || rawUrl,
    memoryBytes: t?.memoryBytes ?? null,
    jsHeapUsedBytes: t?.jsHeapUsedBytes ?? null,
    jsHeapTotalBytes: t?.jsHeapTotalBytes ?? null,
    cpuPercent: t?.cpuPercent ?? null,
    memoryLimitBytes: tab.memoryLimit,
    cpuLimitPercent: tab.cpuLimit,
    partition: tab.partition,
    background: tab.background === true,
    loading: tab.loading,
    canGoBack: contents?.navigationHistory.canGoBack() ?? false,
    canGoForward: contents?.navigationHistory.canGoForward() ?? false,
    favicon: tab.favicon,
    isNewTab,
    consoleCount: tab.logs.console.length,
    errorCount: tab.logs.console.filter(
      (r) => r.level === "error" || r.level === "exception",
    ).length,
    networkErrorCount: tab.logs.networkErrors.length,
  };
}

export { errorPage } from "./errorPages";
