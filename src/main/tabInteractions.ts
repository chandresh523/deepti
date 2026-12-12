import { app, BrowserView } from "electron";
import { createHash } from "node:crypto";
import { isOomApproaching } from "../domain/governor";
import type { AgentNode, ClickResult, OomWarning } from "../domain/types";
import type { Tab } from "./tabTypes";

export function createBugpack(
  tab: Tab,
  view: BrowserView,
  label: string,
  status: "clicked" | "blocked",
): void {
  const body = {
    schema: "agent-browser.bugpack",
    schemaVersion: 1,
    bugpackId: `bugpack-${Date.now()}-${tab.id}`,
    createdAt: new Date().toISOString(),
    tabId: tab.id,
    url: view.webContents.getURL(),
    title: view.webContents.getTitle(),
    interaction: { kind: "click", label, status },
    console: tab.logs.console.slice(-100),
    networkErrors: tab.logs.networkErrors.slice(-100),
    heap: {
      rendererPid: view.webContents.getOSProcessId(),
      jsHeapUsedBytes: tab.telemetry.jsHeapUsedBytes,
    },
  };
  const canonicalSha256 = createHash("sha256")
    .update(JSON.stringify(body)).digest("hex");
  tab.bugpacks.push({ ...body, canonicalSha256, signature: null });
  if (tab.bugpacks.length > 20) tab.bugpacks.shift();
}

export async function performClick(
  tab: Tab,
  view: BrowserView,
  backendNodeId: number,
  label: string,
): Promise<ClickResult> {
  const session = view.webContents.debugger;
  try {
    const resolved = await session.sendCommand("DOM.resolveNode", {
      backendNodeId,
    }) as { object: { objectId: string } };
    await session.sendCommand("Runtime.callFunctionOn", {
      objectId: resolved.object.objectId,
      functionDeclaration:
        "function () { this.scrollIntoView({block:'center'}); if (typeof this.click === 'function') { this.click(); return true; } return false; }",
      returnByValue: true,
    });
    tab.extractor.markMutation();
  } catch {
    return {
      status: "selector_not_found",
      reason: "The target could not be resolved",
      confidence: 0,
    };
  }
  createBugpack(tab, view, label, "clicked");
  return { status: "clicked", confidence: 0.99 };
}

/** Samples process + heap metrics. Returns a warning when the budget trips. */
export async function pollTab(tab: Tab, metrics?: Electron.ProcessMetric[]): Promise<OomWarning | null> {
  const view = tab.view;
  if (!view || tab.state === "PAUSED" || tab.state === "PAUSED_FOR_HUMAN") {
    return null;
  }
  const t = tab.telemetry;
  try {
    const pid = view.webContents.getOSProcessId();
    const metric = (metrics ?? app.getAppMetrics()).find((m) => m.pid === pid);
    if (metric) {
      t.memoryBytes = metric.memory.workingSetSize * 1024;
      t.cpuPercent = metric.cpu.percentCPUUsage;
    }
  } catch {
    // keep last value
  }
  try {
    const result = await view.webContents.debugger.sendCommand(
      "Performance.getMetrics",
    ) as { metrics?: Array<{ name: string; value: number }> };
    const values = new Map((result.metrics ?? []).map((m) => [m.name, m.value]));
    t.jsHeapUsedBytes = values.get("JSHeapUsedSize") ?? t.jsHeapUsedBytes;
    t.jsHeapTotalBytes = values.get("JSHeapTotalSize") ?? t.jsHeapTotalBytes;
  } catch {
    return null;
  }
  const used = t.jsHeapUsedBytes;
  if (!used || tab.oomEmitted || !isOomApproaching(used, tab.memoryLimit)) {
    return null;
  }
  const session = view.webContents.debugger;
  await session.sendCommand("Debugger.enable");
  await session.sendCommand("Debugger.pause");
  tab.state = "PAUSED";
  tab.oomEmitted = true;
  return {
    tabId: tab.id,
    jsHeapUsedBytes: used,
    memoryLimitBytes: tab.memoryLimit,
    thresholdBytes: tab.memoryLimit * 0.92,
    percent: Math.round((used / tab.memoryLimit) * 100),
  };
}

export type ActionResult = { status: string; reason?: string };

export async function lookupRef(
  tab: Tab,
  view: BrowserView,
  ref: string,
): Promise<{ backendNodeId: number; node: AgentNode } | null> {
  const snapshot = await tab.extractor.extract(tab.id, view.webContents);
  const backendNodeId = tab.refs.get(ref)
    ?? snapshot.nodes.find((n) => n.ref === ref)?.backendNodeId
    ?? null;
  const node = backendNodeId
    ? snapshot.nodes.find((n) => n.backendNodeId === backendNodeId)
    : undefined;
  return backendNodeId && node ? { backendNodeId, node } : null;
}

const KEYS: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: "Enter", vk: 13, text: "\r" },
  Tab: { code: "Tab", vk: 9 },
  Escape: { code: "Escape", vk: 27 },
  Backspace: { code: "Backspace", vk: 8 },
  Delete: { code: "Delete", vk: 46 },
  ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowDown: { code: "ArrowDown", vk: 40 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 },
  ArrowRight: { code: "ArrowRight", vk: 39 },
  PageDown: { code: "PageDown", vk: 34 },
  PageUp: { code: "PageUp", vk: 33 },
  Home: { code: "Home", vk: 36 },
  End: { code: "End", vk: 35 },
  " ": { code: "Space", vk: 32, text: " " },
};

export const SUPPORTED_KEYS = Object.keys(KEYS);

export async function pressKey(view: BrowserView, key: string): Promise<ActionResult> {
  const spec = KEYS[key];
  if (!spec) return { status: "unsupported_key", reason: `Use one of: ${SUPPORTED_KEYS.join(", ")}` };
  const session = view.webContents.debugger;
  const base = { key, code: spec.code, windowsVirtualKeyCode: spec.vk };
  await session.sendCommand("Input.dispatchKeyEvent", { type: spec.text ? "keyDown" : "rawKeyDown", ...base, text: spec.text });
  await session.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  return { status: "pressed" };
}

/** Types into a field. Password fields are refused: credentials stay human-only. */
export async function typeText(
  view: BrowserView,
  backendNodeId: number,
  text: string,
  submit: boolean,
): Promise<ActionResult> {
  const session = view.webContents.debugger;
  const resolved = await session.sendCommand("DOM.resolveNode", { backendNodeId }) as {
    object: { objectId: string };
  };
  const probe = await session.sendCommand("Runtime.callFunctionOn", {
    objectId: resolved.object.objectId,
    functionDeclaration:
      "function () { if (this.type === 'password' || /pass(word|code)|otp|one-time/i.test((this.autocomplete||'')+(this.name||''))) return 'sensitive'; this.scrollIntoView({block:'center'}); this.focus(); if (typeof this.select === 'function') this.select(); return 'ok'; }",
    returnByValue: true,
  }) as { result: { value?: string } };
  if (probe.result.value === "sensitive") {
    return { status: "blocked_sensitive_field", reason: "Passwords and one-time codes must be typed by the human." };
  }
  await session.sendCommand("Input.insertText", { text });
  if (submit) await pressKey(view, "Enter");
  return { status: "typed" };
}

export async function scrollPage(view: BrowserView, dy: number): Promise<ActionResult> {
  const amount = Math.max(-5000, Math.min(5000, Math.round(dy)));
  await view.webContents.debugger.sendCommand("Runtime.evaluate", {
    expression: `window.scrollBy({ top: ${amount}, behavior: "instant" })`,
  });
  return { status: "scrolled" };
}
