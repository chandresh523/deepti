import { BrowserWindow, type BrowserView } from "electron";
import { clampClip, ShotOptions } from "../domain/clip";

export interface MouseCommand {
  action: "click" | "double_click" | "move" | "down" | "up" | "drag";
  x: number;
  y: number;
  toX?: number;
  toY?: number;
  steps?: number;
  holdMs?: number;
  button?: "left" | "right";
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Shot {
  image: string; mimeType: string; width: number; height: number;
  origin?: { x: number; y: number }; note: string;
}

/**
 * Screenshot at 1x CSS pixels (Retina captures are downscaled), so image pixels
 * equal the coordinates browser_mouse expects. With `clip`, only that region
 * is captured; `origin` is its top-left in page coordinates.
 */
export async function takeScreenshot(view: BrowserView, opts: ShotOptions = { format: "jpeg", quality: 60, clip: null }): Promise<Shot> {
  const own = view.getBounds();
  if (own.width >= 2 && own.height >= 2) return capture(view, opts, own);
  // A tab behind the front one (another agent's) has no size and is not painted: show it for the length of the capture.
  const win = BrowserWindow.getAllWindows()[0];
  const front = win?.getBrowserView();
  const size = front?.getBounds();
  if (!win || !front || front === view || !size || size.width < 2 || size.height < 2) throw new Error("The tab is hidden (a dialog is open?); close it and retry");
  win.addBrowserView(view);
  view.setBounds(size);
  win.setTopBrowserView(view);
  try {
    await sleep(300);
    return await capture(view, opts, size);
  } finally {
    win.removeBrowserView(view);
    win.setTopBrowserView(front);
  }
}

async function capture(view: BrowserView, opts: ShotOptions, bounds: { width: number; height: number }): Promise<Shot> {
  const clip = opts.clip ? clampClip(opts.clip, bounds) : null;
  if (opts.clip && !clip) throw new Error("clip is outside the visible page; scroll to it or take a full screenshot");
  const region = clip ?? { x: 0, y: 0, width: bounds.width, height: bounds.height };
  const grab = () => Promise.race([
    view.webContents.capturePage(clip ?? undefined),
    new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error("Screenshot timed out: the page is paused or not responding")), 8000).unref();
    }),
  ]);
  let shot = await grab();
  // A page that has only just appeared has no frame yet and captures as an empty image.
  for (let i = 0; i < 4 && shot.isEmpty(); i++) { await sleep(300); shot = await grab(); }
  const fitted = shot.getSize().width === region.width && shot.getSize().height === region.height
    ? shot : shot.resize({ width: region.width, height: region.height });
  const png = opts.format === "png";
  return {
    image: (png ? fitted.toPNG() : fitted.toJPEG(opts.quality)).toString("base64"),
    mimeType: png ? "image/png" : "image/jpeg",
    width: region.width,
    height: region.height,
    ...(clip ? { origin: { x: clip.x, y: clip.y } } : {}),
    note: clip
      ? `Region screenshot: image (0,0) is page (${clip.x},${clip.y}). Add those offsets before using browser_mouse.`
      : "Image pixels equal the coordinates browser_mouse expects: (0,0) is the top-left of the page.",
  };
}

function inside(view: BrowserView, x: number, y: number): boolean {
  const { width, height } = view.getBounds();
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x < width && y < height;
}

export async function mouse(view: BrowserView, cmd: MouseCommand): Promise<{ status: string; reason?: string }> {
  const points = [[cmd.x, cmd.y], ...(cmd.action === "drag" ? [[cmd.toX ?? NaN, cmd.toY ?? NaN]] : [])];
  if (!points.every(([x, y]) => inside(view, x, y))) {
    return { status: "out_of_bounds", reason: "Coordinates must be inside the page; take a screenshot to check its size." };
  }
  const session = view.webContents.debugger;
  const button = cmd.button === "right" ? "right" : "left";
  const held = button === "right" ? 2 : 1;
  const send = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
    session.sendCommand("Input.dispatchMouseEvent", { type, x, y, button, ...extra });
  view.webContents.focus();
  await send("mouseMoved", cmd.x, cmd.y, { button: "none" });
  switch (cmd.action) {
    case "move":
      break;
    case "down":
      await send("mousePressed", cmd.x, cmd.y, { buttons: held, clickCount: 1 });
      break;
    case "up":
      await send("mouseReleased", cmd.x, cmd.y, { clickCount: 1 });
      break;
    case "click":
    case "double_click": {
      const count = cmd.action === "double_click" ? 2 : 1;
      for (let i = 1; i <= count; i++) {
        await send("mousePressed", cmd.x, cmd.y, { buttons: held, clickCount: i });
        await send("mouseReleased", cmd.x, cmd.y, { clickCount: i });
      }
      break;
    }
    case "drag": {
      const steps = Math.min(60, Math.max(2, Math.round(cmd.steps ?? 12)));
      const toX = cmd.toX as number;
      const toY = cmd.toY as number;
      await send("mousePressed", cmd.x, cmd.y, { buttons: held, clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        await send("mouseMoved", cmd.x + ((toX - cmd.x) * i) / steps, cmd.y + ((toY - cmd.y) * i) / steps, { buttons: held });
        await sleep(16);
      }
      // Hold at the end point (e.g. charging a shot's power) before releasing.
      await sleep(Math.min(5000, Math.max(0, cmd.holdMs ?? 0)));
      await send("mouseReleased", toX, toY, { clickCount: 1 });
      break;
    }
    default:
      return { status: "unsupported_action" };
  }
  return { status: cmd.action };
}

/**
 * Near-live viewing: a short filmstrip of frames taken `intervalMs` apart, so the
 * model can see motion (it cannot consume a video stream, only images per call).
 */
export async function takeFrames(view: BrowserView, frames: number, intervalMs: number, opts?: ShotOptions) {
  const count = Math.min(8, Math.max(1, Math.round(frames) || 1));
  const gap = Math.min(1000, Math.max(80, Math.round(intervalMs) || 250));
  const shots = [];
  for (let i = 0; i < count; i++) {
    if (i) await sleep(gap);
    shots.push({ ...(await takeScreenshot(view, opts)), at: `+${i * gap}ms` });
  }
  const { image, mimeType, width, height, note, origin } = shots[0];
  return count === 1
    ? { image, mimeType, width, height, origin, note }
    : { frames: shots.map((f) => ({ image: f.image, mimeType: f.mimeType, at: f.at })), width, height, note };
}
