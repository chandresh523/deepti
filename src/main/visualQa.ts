import type { WebContents } from "electron";
import { analyze, QA_SCRIPT, type PageMeasure, type QaIssue } from "../domain/visualQa";
import type { ProjectFiles } from "./projectFiles";
import { parseProbe, probeScript } from "./sourceProbe";
import { resolveSource } from "./sourceResolver";

/**
 * Perceptual UI QA over a tab's own CDP session: measure the page, ask Chrome which suspicious
 * "clickable" elements really have click listeners (on them, an ancestor, the document or window, so
 * framework event delegation counts), judge, then map each issue to the component's source file.
 */

const CLICK_EVENTS = new Set(["click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend", "keydown"]);
const MAX_LISTENER_CHECKS = 25;
const MAX_SOURCE_LOOKUPS = 20;

type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

async function hasClickListener(send: Send, index: number): Promise<boolean | undefined> {
  const objectIds: string[] = [];
  try {
    const chain = await send("Runtime.evaluate", {
      expression: `(() => { const out = []; for (let n = window.__deeptiQa && window.__deeptiQa[${index}]; n; n = n.parentNode) out.push(n); out.push(window); return out; })()`,
      objectGroup: "deepti-qa",
    }) as { result?: { objectId?: string } };
    if (!chain.result?.objectId) return undefined;
    const props = await send("Runtime.getProperties", { objectId: chain.result.objectId, ownProperties: true }) as { result: Array<{ name: string; value?: { objectId?: string } }> };
    for (const p of props.result) if (/^\d+$/u.test(p.name) && p.value?.objectId) objectIds.push(p.value.objectId);
    for (const objectId of objectIds.slice(0, 40)) {
      const res = await send("DOMDebugger.getEventListeners", { objectId }) as { listeners: Array<{ type: string }> };
      if (res.listeners.some((l) => CLICK_EVENTS.has(l.type))) return true;
    }
    return false;
  } catch {
    return undefined; // unknown: never report a dead click we could not check
  }
}

export interface QaReport { url: string; issues: QaIssue[]; measuredAt: number }

export async function runVisualQa(contents: WebContents, pf: ProjectFiles | null): Promise<QaReport> {
  const dbg = contents.debugger;
  if (!dbg.isAttached()) throw new Error("The tab has no debugger session");
  const send: Send = (method, params) => dbg.sendCommand(method, params);
  const res = await send("Runtime.evaluate", { expression: QA_SCRIPT, returnByValue: true }) as { result?: { value?: unknown } };
  if (typeof res.result?.value !== "string") throw new Error("Could not measure the page");
  const measure = JSON.parse(res.result.value) as PageMeasure;
  let checks = 0;
  for (let i = 0; i < measure.clickables.length; i += 1) {
    const c = measure.clickables[i]!;
    if (c.native || c.covered || checks >= MAX_LISTENER_CHECKS) continue;
    checks += 1;
    c.hasHandler = await hasClickListener(send, i);
  }
  await send("Runtime.releaseObjectGroup", { objectGroup: "deepti-qa" }).catch(() => undefined);
  await send("Runtime.evaluate", { expression: "delete window.__deeptiQa" }).catch(() => undefined);
  const issues = analyze(measure);
  if (pf) {
    for (const issue of issues.slice(0, MAX_SOURCE_LOOKUPS)) {
      try {
        const probe = await send("Runtime.evaluate", { expression: probeScript(issue.selector), returnByValue: true }) as { result?: { value?: unknown } };
        const parsed = parseProbe(probe.result?.value);
        const loc = parsed ? resolveSource(pf, parsed.hints, parsed.info) : null;
        issue.source = loc ? { path: loc.path, line: loc.line, confidence: loc.confidence } : null;
      } catch { issue.source = null; }
    }
  }
  return { url: contents.getURL(), issues, measuredAt: Date.now() };
}
