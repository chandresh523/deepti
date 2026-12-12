export interface ClipRect { x: number; y: number; width: number; height: number }

/** Intersects a requested clip with the viewport; null if nothing is left. */
export function clampClip(clip: ClipRect, viewport: { width: number; height: number }): ClipRect | null {
  const values = [clip.x, clip.y, clip.width, clip.height];
  if (!values.every(Number.isFinite)) return null;
  const x = Math.max(0, Math.floor(clip.x));
  const y = Math.max(0, Math.floor(clip.y));
  const right = Math.min(viewport.width, Math.ceil(clip.x + clip.width));
  const bottom = Math.min(viewport.height, Math.ceil(clip.y + clip.height));
  const width = right - x;
  const height = bottom - y;
  return width >= 1 && height >= 1 ? { x, y, width, height } : null;
}

/** Bounding rect of a CDP quad (8 numbers: x1,y1 ... x4,y4). */
export function quadToRect(quad: number[]): ClipRect | null {
  if (quad.length < 8 || !quad.every(Number.isFinite)) return null;
  const xs = [quad[0], quad[2], quad[4], quad[6]];
  const ys = [quad[1], quad[3], quad[5], quad[7]];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

export interface ShotOptions {
  format: "jpeg" | "png";
  quality: number;
  clip: ClipRect | null;
}

export function parseShotOptions(input: {
  format?: unknown; quality?: unknown; clip?: unknown;
}): ShotOptions {
  const format = input.format === "png" ? "png" : "jpeg";
  const q = Number(input.quality);
  const quality = Number.isFinite(q) && q >= 1 && q <= 100 ? Math.round(q) : 60;
  let clip: ClipRect | null = null;
  if (typeof input.clip === "string" && input.clip) {
    const [x, y, width, height] = input.clip.split(",").map(Number);
    clip = { x, y, width, height };
  } else if (input.clip && typeof input.clip === "object") {
    const c = input.clip as Record<string, unknown>;
    clip = { x: Number(c.x), y: Number(c.y), width: Number(c.width), height: Number(c.height) };
  }
  if (clip && ![clip.x, clip.y, clip.width, clip.height].every(Number.isFinite)) {
    throw new Error("clip must be {x, y, width, height} in page pixels");
  }
  return { format, quality, clip };
}
