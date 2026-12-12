// Pure layout maths for the Studio split. No DOM here, so it is unit-tested and the same numbers drive the CSS
// grid and the native page view (whose rectangle must match the viewport slot to the pixel).

export const RAIL = 56;
export const SPLITTER = 10;
export const MIN_STUDIO = 340;
export const MIN_BROWSER = 360;
export const DEFAULT_RATIO = 0.46;

const finite = (n, fallback) => (Number.isFinite(n) ? n : fallback);

/** Share of the split given to the studio pane, kept inside what both panes can afford. */
export function clampRatio(ratio, available) {
  const total = Math.max(1, finite(available, 1));
  const lo = Math.min(0.5, MIN_STUDIO / total);
  const hi = Math.max(0.5, 1 - MIN_BROWSER / total);
  return Math.min(hi, Math.max(lo, finite(ratio, DEFAULT_RATIO)));
}

/**
 * Splits the stage. `stageWidth` is the whole stage (rail included); `dock` is the side the live browser sits on.
 * In "browser" workspace the page takes everything beside the rail.
 */
export function splitStage({ stageWidth, workspace, ratio = DEFAULT_RATIO, dock = "right", agentWidth = 0 }) {
  const width = Math.max(0, Math.round(finite(stageWidth, 0)));
  const rail = Math.min(RAIL, width);
  const body = Math.max(0, width - rail - Math.max(0, Math.round(agentWidth)));
  if (workspace === "browser") {
    return { rail, studio: 0, splitter: 0, browser: body, browserX: rail, studioX: rail, ratio: 1, split: false };
  }
  const available = Math.max(0, body - SPLITTER);
  const r = clampRatio(ratio, available);
  let studio = Math.round(available * r);
  let browser = available - studio;
  if (available < MIN_STUDIO + MIN_BROWSER) { // narrow window: favour the page, studio gets what is left
    browser = Math.min(available, Math.max(MIN_BROWSER, Math.round(available * (1 - r))));
    studio = available - browser;
  }
  const browserFirst = dock === "left";
  const first = browserFirst ? browser : studio;
  return {
    rail, studio, browser, splitter: SPLITTER, split: true, ratio: studio / Math.max(1, available),
    studioX: rail + (browserFirst ? browser + SPLITTER : 0),
    browserX: rail + (browserFirst ? 0 : first + SPLITTER),
    splitterX: rail + first,
  };
}

/** A drag (or arrow key) moved the splitter to `pointerX` (stage coordinates): the ratio that puts it there. */
export function ratioFromPointer({ pointerX, stageWidth, dock = "right", agentWidth = 0 }) {
  const body = Math.max(1, stageWidth - RAIL - agentWidth - SPLITTER);
  const fromLeft = pointerX - RAIL - SPLITTER / 2;
  const studio = dock === "left" ? body - fromLeft : fromLeft;
  return clampRatio(studio / body, body);
}

/** The rectangle for the native page view: the viewport slot inside the browser pane, in window coordinates. */
export function viewportFor(split, { stageLeft = 0, stageTop = 0, toolbarHeight = 0, terminalHeight = 0, stageHeight = 0 }) {
  return {
    x: stageLeft + split.browserX,
    y: stageTop + toolbarHeight,
    width: split.browser,
    height: Math.max(0, stageHeight - toolbarHeight - terminalHeight),
  };
}
