export type TabState =
  | "ACTIVE"
  | "THROTTLED"
  | "PAUSED"
  | "HIBERNATED"
  | "PAUSED_FOR_HUMAN";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AgentNode {
  ref: string;
  role: string;
  name: string;
  ignored: boolean;
  bbox: Rect | null;
  backendNodeId: number | null;
  properties: Record<string, string | number | boolean>;
  children: string[];
}

export interface ChromeRegion {
  role: string;
  name: string;
  interactiveCount: number;
  samples: string[];
  backendNodeIds: number[];
}

export interface AgentView {
  tabId: string;
  url: string;
  title: string;
  capturedAt: string;
  viewport: Rect;
  nodes: AgentNode[];
  markdown: string;
  estimatedTokens: number;
  chrome?: ChromeRegion[];
  cache: {
    generation: number;
    hit: boolean;
  };
}

/** A request the Privacy Shield cancelled. Kept apart from networkErrors so it never reads as an app failure. */
export interface ShieldBlockedRecord {
  timestamp: number;
  url: string;
  method: string;
  resourceType: string | null;
  blockedByShield: true;
}

export interface TabDescriptor {
  id: string;
  /** Quiet background-verification tab: hidden from the tab strip. */
  background?: boolean;
  /** In-memory dark-room session: nothing from this tab is written to disk. */
  incognito: boolean;
  shield: { total: number; params: number; state: "on" | "off" | "paused" | "bypass" };
  state: TabState;
  url: string;
  title: string;
  memoryBytes: number | null;
  jsHeapUsedBytes: number | null;
  jsHeapTotalBytes: number | null;
  cpuPercent: number | null;
  memoryLimitBytes: number | null;
  cpuLimitPercent: number | null;
  partition: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  favicon: string | null;
  isNewTab: boolean;
  consoleCount: number;
  errorCount: number;
  networkErrorCount: number;
  /** OS process memory of the tab's renderer (same value as memoryBytes). */
  rssBytes: number | null;
  memoryLevel: "ok" | "warn" | "critical";
  memoryNote: string | null;
  rssWarnBytes: number;
  preset: string | null;
  /** What this OS can enforce itself, versus what only the in-browser (CDP) limits enforce. */
  platformCapabilities: { platform: string; osHardMemoryCap: boolean; osCpuAffinity: boolean; notes: string[] };
  osEnforced: { memory: boolean; cpu: boolean; reason: string | null };
}

export interface TabsSnapshot {
  tabs: TabDescriptor[];
  activeId: string | null;
}

export interface PendingApproval {
  tabId: string;
  ref: string;
  label: string;
  url: string;
}

export interface DomComplexity {
  nodeCount: number;
  maxDepth: number;
  heavyShadowCount: number;
  warnings: string[];
}

export interface OomWarning {
  tabId: string;
  jsHeapUsedBytes: number;
  memoryLimitBytes: number;
  thresholdBytes: number;
  percent: number;
}

export interface ConsoleRecord {
  sequence: number;
  timestamp: number;
  level: "debug" | "info" | "warning" | "error" | "exception";
  text: string;
  stackTrace: string[];
  url: string | null;
}

export type ClickResult =
  | { status: "clicked"; confidence: number }
  | { status: "selector_not_found"; reason: string; confidence: number }
  | { status: "paused_for_human"; reason: string; confidence: number };

export interface NetworkErrorRecord {
  requestId: string;
  timestamp: number;
  url: string;
  method: string;
  status: number | null;
  failure: string | null;
  resourceType: string | null;
  /** Secrets are redacted and bodies truncated at capture time (see domain/redact.ts). */
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  postData?: string;
  blockedReason?: string;
  corsError?: string;
}
