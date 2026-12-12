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
export class AgentActions {
  constructor(private readonly tabs: TabManager) {}

  async typeRef(id: string, ref: string, text: string, submit = false): Promise<ActionResult> {
    const { tab, view } = await this.tabs.ready(id);
    const hit = await lookupRef(tab, view, ref);
    if (!hit) return { status: "selector_not_found", reason: "Unknown ref; call browser_get_agent_view first" };
    const result = await typeText(view, hit.backendNodeId, text, submit);
    tab.extractor.markMutation();
    return result;
  }

  async pressKey(id: string, key: string): Promise<ActionResult> {
    return pressKey((await this.tabs.ready(id)).view, key);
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

  async mouse(id: string, cmd: MouseCommand) { return mouse((await this.tabs.ready(id)).view, cmd); }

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
