import type { Rect } from "./types";

export interface HeavyElement { selector: string; bbox: Rect; reasons: string[]; score: number }
export interface LargeSubtree { selector: string; bbox: Rect; display: string; descendants: number }
export interface DomReport {
  nodeCount: number;
  maxDepth: number;
  deepest: { selector: string; depth: number } | null;
  heavyShadowCount: number;
  heavyElements: HeavyElement[];
  largeSubtrees: LargeSubtree[];
  coordinateSpace: "page";
}

export interface ShiftOffender { selector: string; value: number; count: number; rect: Rect | null }
export interface RepaintHotspot { selector: string; bbox: Rect | null; paints: number; paintsPerSec: number }
export interface RenderingProfile {
  windowMs: number;
  layout: { layoutsPerSec: number; styleRecalcsPerSec: number; layoutMs: number; styleRecalcMs: number };
  repaint: { totalPaints: number; hotspots: RepaintHotspot[] };
  layoutShifts: { cls: number; topOffenders: ShiftOffender[] };
  advice: string[];
}

export function domComplexityWarnings(r: Pick<DomReport, "nodeCount" | "maxDepth" | "heavyShadowCount">): string[] {
  const warnings: string[] = [];
  if (r.nodeCount > 1500) warnings.push(`DOM node count is high: ${r.nodeCount}`);
  if (r.maxDepth > 32) warnings.push(`DOM nesting is excessive: ${r.maxDepth} levels`);
  if (r.heavyShadowCount > 20) warnings.push(`Heavy shadows or filters found: ${r.heavyShadowCount}`);
  return warnings;
}

/** Turns measurements into short, actionable fixes naming the exact selector. */
export function renderingAdvice(p: Omit<RenderingProfile, "advice">): string[] {
  const advice: string[] = [];
  const fast = p.repaint.hotspots.filter((x) => x.paintsPerSec >= 10);
  for (const h of fast.filter((x) => !x.selector.startsWith("(")).slice(0, 3)) {
    advice.push(`${h.selector} repaints ${h.paintsPerSec}/s: animate transform/opacity only, add will-change: transform, or stop updating it every frame.`);
  }
  const root = fast.find((x) => x.selector.startsWith("("));
  if (root) {
    advice.push(`The page itself repaints ${root.paintsPerSec}/s: something non-composited changes every frame (animated background/colour/box-shadow, or a canvas). Move animated elements onto their own layer with will-change: transform.`);
  }
  if (p.layoutShifts.cls > 0.1) {
    const worst = p.layoutShifts.topOffenders[0];
    advice.push(`CLS ${p.layoutShifts.cls.toFixed(3)} exceeds 0.1${worst ? `; worst shifter ${worst.selector}` : ""}: reserve its space with width/height or aspect-ratio and avoid inserting content above existing content.`);
  }
  if (p.layout.layoutsPerSec > 30) {
    advice.push(`${p.layout.layoutsPerSec} layouts/s (${p.layout.layoutMs}ms total): batch DOM reads before writes to avoid layout thrashing.`);
  }
  if (p.layout.styleRecalcsPerSec > 60) {
    advice.push(`${p.layout.styleRecalcsPerSec} style recalcs/s: look for class/style toggling in a loop or broad selectors invalidated by a changing ancestor.`);
  }
  return advice;
}

export function domAdvice(r: DomReport): string[] {
  const out = domComplexityWarnings(r);
  for (const h of r.heavyElements.slice(0, 3)) out.push(`${h.selector}: ${h.reasons.join("; ")}`);
  for (const s of r.largeSubtrees.slice(0, 2)) out.push(`${s.selector} is a ${s.display} container with ${s.descendants} descendants: virtualise or paginate the list.`);
  return out;
}
