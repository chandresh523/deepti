import type { BrowserView, BrowserWindow } from "electron";
import { EMPTY_RECT, normalizeRect, type Rect } from "../domain/viewport";

/**
 * Where the native page view sits. The chrome UI measures its page slot (which moves when the Studio
 * split, the terminal or the agent panel change) and reports it; while a modal is open the page is
 * folded away because native views paint above the DOM.
 */
export class ViewLayout {
  private slot: Rect = { x: 0, y: 84, width: 800, height: 600 };
  private overlay = false;

  constructor(private readonly window: BrowserWindow) {}

  setSlot(rect: unknown): void {
    this.slot = normalizeRect(rect, this.window.getContentBounds());
  }

  setOverlay(open: boolean): void {
    this.overlay = open === true;
  }

  /** The page slot regardless of any open modal. */
  get rect(): Rect {
    return this.slot;
  }

  bounds(): Rect {
    return this.overlay ? EMPTY_RECT : this.slot;
  }

  apply(view: BrowserView | null | undefined): void {
    view?.setBounds(this.bounds());
  }
}
