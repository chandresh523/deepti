import { quadToRect, ShotOptions } from "../domain/clip";
import type { BrowserView } from "electron";
import { readChessBoard } from "./chess";
import type { TabManager } from "./tabManager";
import {
  ActionResult, lookupRef, pressKey, scrollPage, typeText,
} from "./tabInteractions";
import { MouseCommand, mouse, takeFrames } from "./tabInput";
import { analyzeDom, profileRendering } from "./tabDiagnostics";
import { dumpHeapSnapshot, runChaosFuzz } from "./tabTools";
import { ACTIVATING_KEYS } from "../domain/riskGate";

async function elementRect(view: BrowserView, backendNodeId: number) {
  const session = view.webContents.debugger;
  await session.sendCommand("DOM.scrollIntoViewIfNeeded", { backendNodeId }).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 150)); // let the scroll commit a frame before measuring
  const box = await session.sendCommand("DOM.getBoxModel", { backendNodeId }) as { model?: { border?: number[] } };
  const rect = quadToRect(box.model?.border ?? []);
  if (!rect) throw new Error("That element has no visible box");
  return rect;
}

/** Agent input and diagnostics, kept out of TabManager (which owns tab lifecycle). */
const isPause = (r: unknown): boolean => typeof r === "object" && r !== null && (r as { status?: unknown }).status === "paused_for_human";

export class AgentActions {
  constructor(private readonly tabs: TabManager) {}

  async typeRef(id: string, ref: string, text: string, submit = false): Promise<ActionResult> {
    const { tab, view } = await this.tabs.ready(id);
    const hit = await lookupRef(tab, view, ref);
    if (!hit) return { status: "selector_not_found", reason: "Unknown ref; call browser_get_agent_view first" };
    const result = await typeText(view, hit.backendNodeId, text, false);
    tab.extractor.markMutation();
    if (!submit || (result.status !== "typed" && result.status !== "clicked")) return result;
    // Enter submits the field's form: judge the form's submit button like a click on it.
    const gated = await this.tabs.gate(id, `${ref} (Enter)`, await this.tabs.targetLabels(id, "focus"), () => pressKey(view, "Enter"));
    return isPause(gated) ? gated as ActionResult : result;
  }

  async pressKey(id: string, key: string): Promise<ActionResult> {
    const { view } = await this.tabs.ready(id);
    if (!ACTIVATING_KEYS.has(key.toLowerCase())) return pressKey(view, key);
    return await this.tabs.gate(id, `key ${key}`, await this.tabs.targetLabels(id, "focus"), () => pressKey(view, key)) as ActionResult;
  }

  /** `ref` (from the agent view) or `clip` limits the capture to one element or region. */
  async screenshot(id: string, frames: number, intervalMs: number, opts: ShotOptions, ref?: string) {
    const { tab, view } = await this.tabs.ready(id);
    let shot = opts;
    if (ref) {
      const hit = await lookupRef(tab, view, ref);
      if (!hit) throw new Error("Unknown ref; call browser_get_agent_view first");
      shot = { ...opts, clip: await elementRect(view, hit.backendNodeId) };
    }
    return takeFrames(view, frames, intervalMs, shot);
  }

  async chessBoard(id: string) { return readChessBoard((await this.tabs.ready(id)).view); }

  async mouse(id: string, cmd: MouseCommand) {
    const { view } = await this.tabs.ready(id);
    // A press is what activates a control; gate it on whatever is under the pointer.
    if (cmd.action !== "click" && cmd.action !== "double_click" && cmd.action !== "down") return mouse(view, cmd);
    return this.tabs.gate(id, `mouse ${Math.round(cmd.x)},${Math.round(cmd.y)}`, await this.tabs.targetLabels(id, "point", cmd.x, cmd.y), () => mouse(view, cmd));
  }

  async scroll(id: string, dy: number): Promise<ActionResult> {
    return scrollPage((await this.tabs.ready(id)).view, dy);
  }

  async runChaosFuzz(id: string) {
    return runChaosFuzz((await this.tabs.ready(id)).view.webContents);
  }

  async analyzeDomComplexity(id: string) {
    return analyzeDom((await this.tabs.ready(id)).view.webContents);
  }

  async profileRendering(id: string, windowMs: number) {
    return profileRendering((await this.tabs.ready(id)).view.webContents, windowMs);
  }

  async dumpHeap(id: string): Promise<{ path: string }> {
    return dumpHeapSnapshot((await this.tabs.ready(id)).view.webContents, id);
  }
}
