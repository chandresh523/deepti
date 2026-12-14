export function isOomApproaching(
  jsHeapUsedBytes: number,
  memoryLimitBytes: number,
): boolean {
  if (memoryLimitBytes <= 0 || jsHeapUsedBytes < 0) return false;
  return jsHeapUsedBytes >= memoryLimitBytes * 0.92;
}

const SEARCH_URL = "https://duckduckgo.com/?q=";

/** Schemes a user, page, or agent may navigate a tab to. */
export function isAllowedUrl(input: string): boolean {
  try {
    const { protocol } = new URL(input);
    return protocol === "http:" || protocol === "https:" || protocol === "about:";
  } catch {
    return false;
  }
}

/**
 * Turns omnibox input into a navigable URL. Free text becomes a search.
 * Throws for schemes that could expose local files or run script
 * (file:, javascript:, data:, chrome:, ...).
 */
export function normalizeBrowserUrl(input: string, searchUrl: string = SEARCH_URL): string {
  const trimmed = input.trim();
  if (!trimmed) return "about:blank";
  if (/^about:blank$/iu.test(trimmed)) return "about:blank";
  if (/^https?:\/\//iu.test(trimmed)) {
    if (!isAllowedUrl(trimmed)) throw new Error(`Invalid URL: ${trimmed}`);
    return trimmed;
  }
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//u.test(trimmed)
    || /^(file|javascript|data|vbscript|blob|chrome|view-source):/iu.test(trimmed)) {
    throw new Error(`Blocked URL scheme: ${trimmed.split(":")[0]}`);
  }
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/.*)?$/iu.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?(?:\/.*)?$/u.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^\[[0-9a-f:.]+\](?::\d+)?(?:\/.*)?$/iu.test(trimmed)) {
    return `http://${trimmed}`;
  }
  const looksLikeHost = !/\s/u.test(trimmed)
    && /^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#].*)?$/iu.test(trimmed);
  if (looksLikeHost) return `https://${trimmed}`;
  return `${searchUrl}${encodeURIComponent(trimmed)}`;
}

export function parseCpuRate(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)
    || value < 1 || value > 10) {
    throw new Error("CPU throttle rate must be a number from 1 to 10");
  }
  return value;
}

export function parseMemoryBytes(value: unknown): number {
  const min = 64 * 1024 * 1024;
  const max = 16 * 1024 * 1024 * 1024;
  if (typeof value !== "number" || !Number.isFinite(value)
    || value < min || value > max) {
    throw new Error("Memory limit must be between 64 MB and 16 GB");
  }
  return Math.round(value);
}

export function parseTabId(value: unknown): string {
  if (typeof value !== "string" || !/^tab-\d{1,9}$/u.test(value)) {
    throw new Error("Invalid tab id");
  }
  return value;
}

export const normalizeUrl = normalizeBrowserUrl;

export interface DomComplexityHeuristicInput {
  nodeCount: number;
  maxDepth: number;
  heavyShadowCount: number;
}

export function domComplexityWarnings(
  input: DomComplexityHeuristicInput,
): string[] {
  const warnings: string[] = [];
  if (input.nodeCount > 1500) {
    warnings.push(`DOM node count is high: ${input.nodeCount}`);
  }
  if (input.maxDepth > 32) {
    warnings.push(`DOM nesting is excessive: ${input.maxDepth} levels`);
  }
  if (input.heavyShadowCount > 20) {
    warnings.push(
      `Heavy shadows or filters found: ${input.heavyShadowCount}`,
    );
  }
  return warnings;
}

const MB = 1024 * 1024;

export const PRESETS = {
  "strict-mobile": { label: "Strict Mobile", memoryBytes: 256 * MB, cpuRate: 4 },
  balanced: { label: "Balanced", memoryBytes: 512 * MB, cpuRate: 1 },
  "heavy-sandbox": { label: "Heavy Sandbox", memoryBytes: 2048 * MB, cpuRate: 1 },
} as const;
export type PresetId = keyof typeof PRESETS;

export function parsePresetId(value: unknown): PresetId {
  if (typeof value !== "string" || !Object.hasOwn(PRESETS, value)) {
    throw new Error(`Unknown preset. Use one of: ${Object.keys(PRESETS).join(", ")}`);
  }
  return value as PresetId;
}

export function matchPreset(memoryBytes: number, cpuRate: number): PresetId | null {
  const hit = (Object.entries(PRESETS) as Array<[PresetId, (typeof PRESETS)[PresetId]]>)
    .find(([, p]) => p.memoryBytes === memoryBytes && p.cpuRate === cpuRate);
  return hit ? hit[0] : null;
}

/** A healthy renderer already costs ~150 MB of OS memory before any JS heap. */
export const RSS_BASELINE_BYTES = 160 * MB;
export const rssWarnBytes = (heapBudgetBytes: number): number => RSS_BASELINE_BYTES + heapBudgetBytes * 2;

export interface MemoryPressure {
  level: "ok" | "warn" | "critical";
  heapPercent: number;
  rssPercent: number | null;
  /** OS memory outside the JS heap (images, canvas, GPU buffers, detached DOM). */
  nonHeapBytes: number | null;
  note: string | null;
}

/**
 * Combines V8 heap (the pause trigger) with OS process memory (warning only:
 * RSS includes renderer baseline overhead, so it never freezes a tab by itself).
 */
export function assessMemory(input: {
  heapUsed: number | null;
  heapTotal: number | null;
  rss: number | null;
  heapBudget: number;
}): MemoryPressure {
  const { heapUsed, heapTotal, rss, heapBudget } = input;
  const heapPercent = heapUsed && heapBudget ? Math.round((heapUsed / heapBudget) * 100) : 0;
  const warnAt = rssWarnBytes(heapBudget);
  const rssPercent = rss ? Math.round((rss / warnAt) * 100) : null;
  const nonHeapBytes = rss && heapTotal ? Math.max(0, rss - heapTotal) : null;
  const mb = (n: number) => `${Math.round(n / MB)} MB`;
  if (heapUsed !== null && isOomApproaching(heapUsed, heapBudget)) {
    return { level: "critical", heapPercent, rssPercent, nonHeapBytes, note: `JS heap at ${heapPercent}% of its ${mb(heapBudget)} budget` };
  }
  if (rss && rss >= warnAt) {
    const outside = nonHeapBytes !== null ? `; ${mb(nonHeapBytes)} is outside the JS heap (images, canvas, GPU, detached DOM)` : "";
    return { level: "warn", heapPercent, rssPercent, nonHeapBytes, note: `OS process memory ${mb(rss)} exceeds the ${mb(warnAt)} expected for a ${mb(heapBudget)} budget${outside}` };
  }
  if (heapPercent >= 75) {
    return { level: "warn", heapPercent, rssPercent, nonHeapBytes, note: `JS heap at ${heapPercent}% of its ${mb(heapBudget)} budget` };
  }
  return { level: "ok", heapPercent, rssPercent, nonHeapBytes, note: null };
}
