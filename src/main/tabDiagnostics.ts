import type { WebContents } from "electron";
import { runInGlassWorld } from "./glassBridge";
import {
  DomReport, domComplexityWarnings, domAdvice, RenderingProfile, renderingAdvice, RepaintHotspot,
} from "../domain/diagnostics";
import { quadToRect } from "../domain/clip";
import type { DomComplexity } from "../domain/types";
import { DOM_REPORT_SCRIPT, layoutShiftScript, SELECTOR_FOR_THIS } from "./diagScripts";

/** DOM complexity with exact selectors + bounding boxes for the heavy spots. */
export async function analyzeDom(contents: WebContents): Promise<DomComplexity & DomReport & { advice: string[] }> {
  const report = await contents.executeJavaScript(DOM_REPORT_SCRIPT) as DomReport;
  return { ...report, warnings: domComplexityWarnings(report), advice: domAdvice(report) };
}

const metricMap = async (contents: WebContents) => {
  const out = await contents.debugger.sendCommand("Performance.getMetrics") as { metrics: Array<{ name: string; value: number }> };
  return new Map(out.metrics.map((m) => [m.name, m.value]));
};

/** Samples layout/style work, compositor repaints and layout shifts for `windowMs`. */
export async function profileRendering(contents: WebContents, windowMs = 2000): Promise<RenderingProfile> {
  const ms = Math.min(8000, Math.max(500, Math.round(windowMs)));
  const session = contents.debugger;
  // The manga page theme rewrites inline colours; pause it so it doesn't pollute the measurement.
  await contents.executeJavaScript("window.__abTheme && window.__abTheme.pause && window.__abTheme.pause()").catch(() => undefined);
  await runInGlassWorld(contents, "window.__abGlassPage && window.__abGlassPage.off()");
  const paints = new Map<string, { count: number; nodeId: number; clip: number[] | null }>();
  let traceDone: () => void = () => undefined;
  const traceEnded = new Promise<void>((resolve) => { traceDone = resolve; });
  const onMessage = (_e: Electron.Event, method: string, params: Record<string, unknown>) => {
    if (method === "Tracing.tracingComplete") traceDone();
    if (method !== "Tracing.dataCollected") return;
    for (const ev of (params.value ?? []) as Array<{ name?: string; args?: { data?: { nodeId?: number; clip?: number[] } } }>) {
      if (ev.name !== "Paint" || !ev.args?.data) continue;
      const { nodeId = 0, clip = null } = ev.args.data;
      const key = nodeId ? `n${nodeId}` : `c${(clip ?? []).join(",")}`;
      const cur = paints.get(key) ?? { count: 0, nodeId, clip };
      cur.count++;
      paints.set(key, cur);
    }
  };
  session.on("message", onMessage);
  try {
    await session.sendCommand("Performance.enable");
    await session.sendCommand("DOM.enable").catch(() => undefined);
    const before = await metricMap(contents);
    await session.sendCommand("Tracing.start", { categories: "devtools.timeline", transferMode: "ReportEvents" });
    const shiftPromise = session.sendCommand("Runtime.evaluate", {
      expression: layoutShiftScript(ms), awaitPromise: true, returnByValue: true,
    }) as Promise<{ result: { value?: { cls: number; offenders: RenderingProfile["layoutShifts"]["topOffenders"] } } }>;
    const shifts = (await shiftPromise).result.value ?? { cls: 0, offenders: [] };
    const after = await metricMap(contents);
    await session.sendCommand("Tracing.end");
    await Promise.race([traceEnded, new Promise((r) => setTimeout(r, 3000))]);
    const sec = ms / 1000;
    const delta = (name: string) => (after.get(name) ?? 0) - (before.get(name) ?? 0);

    const hotspots: RepaintHotspot[] = [];
    const ranked = [...paints.values()].sort((a, b) => b.count - a.count).slice(0, 8);
    for (const entry of ranked) {
      let selector = "(page / root layer)";
      let bbox = entry.clip ? quadToRect(entry.clip) : null;
      if (entry.nodeId) {
        try {
          const node = await session.sendCommand("DOM.resolveNode", { backendNodeId: entry.nodeId }) as { object: { objectId: string } };
          const info = await session.sendCommand("Runtime.callFunctionOn", {
            objectId: node.object.objectId, functionDeclaration: SELECTOR_FOR_THIS, returnByValue: true,
          }) as { result: { value?: { selector: string | null; bbox: typeof bbox } } };
          selector = info.result.value?.selector ?? selector;
          bbox = info.result.value?.bbox ?? bbox;
        } catch { /* node gone */ }
      }
      hotspots.push({ selector, bbox, paints: entry.count, paintsPerSec: Math.round((entry.count / sec) * 10) / 10 });
    }
    const profile: Omit<RenderingProfile, "advice"> = {
      windowMs: ms,
      layout: {
        layoutsPerSec: Math.round((delta("LayoutCount") / sec) * 10) / 10,
        styleRecalcsPerSec: Math.round((delta("RecalcStyleCount") / sec) * 10) / 10,
        layoutMs: Math.round(delta("LayoutDuration") * 1000),
        styleRecalcMs: Math.round(delta("RecalcStyleDuration") * 1000),
      },
      repaint: { totalPaints: [...paints.values()].reduce((a, b) => a + b.count, 0), hotspots },
      layoutShifts: { cls: Math.round(shifts.cls * 1000) / 1000, topOffenders: shifts.offenders },
    };
    const advice = renderingAdvice(profile);
    if (profile.repaint.totalPaints === 0) advice.push("No repaints in the sampling window: the page was idle. Interact with it (or trigger the animation) while profiling.");
    return { ...profile, advice };
  } finally {
    session.off("message", onMessage);
    await contents.executeJavaScript("window.__abTheme && window.__abTheme.resume && window.__abTheme.resume()").catch(() => undefined);
    await runInGlassWorld(contents, "window.__abGlassPage && window.__abGlassPage.on()");
  }
}
