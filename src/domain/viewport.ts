export interface Rect { x: number; y: number; width: number; height: number }

const whole = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);

/**
 * Cleans a rectangle the chrome UI reports for the page view: whole, non-negative pixels, and (when the
 * window size is known) never reaching past the window edge. Anything that is not a number becomes 0.
 */
export function normalizeRect(input: unknown, bounds?: { width: number; height: number }): Rect {
  const r = (input && typeof input === "object" ? input : {}) as Partial<Record<keyof Rect, unknown>>;
  let x = whole(r.x);
  let y = whole(r.y);
  let width = whole(r.width);
  let height = whole(r.height);
  if (bounds) {
    const maxW = Math.max(0, Math.round(bounds.width));
    const maxH = Math.max(0, Math.round(bounds.height));
    x = Math.min(x, maxW);
    y = Math.min(y, maxH);
    width = Math.min(width, maxW - x);
    height = Math.min(height, maxH - y);
  }
  return { x, y, width, height };
}

export const EMPTY_RECT: Rect = { x: 0, y: 0, width: 0, height: 0 };
