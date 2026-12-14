/**
 * Perceptual UI QA: what a person would notice and the console never reports. Overlapping text and
 * controls, unreadable contrast, content that spills off the page, clipped text, broken images, and
 * clicks that go nowhere. The page script only measures; every judgement is made here, in plain code.
 */

export type IssueKind = "overlap" | "contrast" | "overflow" | "clipped" | "broken-image" | "covered-click" | "dead-click";
export type Severity = "error" | "warning";

export interface Rect { x: number; y: number; w: number; h: number }

export interface QaIssue {
  kind: IssueKind;
  severity: Severity;
  selector: string;
  message: string;
  rect: Rect;
  /** Filled in by the source mapper when a project is open. */
  source?: { path: string; line: number; confidence: string } | null;
}

export interface TextSample { sel: string; rect: Rect; color: string; bgChain: string[]; bgImage: boolean; fontSize: number; fontWeight: number; text: string }
export interface OverlapPair { a: string; b: string; ra: Rect; rb: Rect; fixed: boolean; textA: string; textB: string }
export interface Clickable { sel: string; rect: Rect; label: string; covered: string | null; native: boolean; hasHandler?: boolean }
export interface PageMeasure {
  viewport: { w: number; h: number };
  scrollWidth: number;
  texts: TextSample[];
  overlaps: OverlapPair[];
  offRight: Array<{ sel: string; rect: Rect }>;
  clipped: Array<{ sel: string; rect: Rect; text: string }>;
  brokenImages: Array<{ sel: string; rect: Rect; src: string }>;
  clickables: Clickable[];
}

export const QA_LIMITS = { issues: 60, perKind: 15, minOverlap: 0.25 } as const;

// ---- colour ------------------------------------------------------------------------------------------

export interface Rgba { r: number; g: number; b: number; a: number }

/** Parses the rgb()/rgba() strings getComputedStyle returns (modern "rgb(1 2 3 / 0.5)" too). */
export function parseColor(css: string): Rgba | null {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/iu.exec(css.trim());
  if (!m) return css.trim() === "transparent" ? { r: 0, g: 0, b: 0, a: 0 } : null;
  let a = m[4] === undefined ? 1 : m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  if (!Number.isFinite(a)) a = 1;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: Math.min(1, Math.max(0, a)) };
}

/** Paints `top` over an opaque `bottom`. */
export function blend(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a;
  return { r: top.r * a + bottom.r * (1 - a), g: top.g * a + bottom.g * (1 - a), b: top.b * a + bottom.b * (1 - a), a: 1 };
}

const channel = (c: number): number => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export const luminance = (c: Rgba): number => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);

export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const [l1, l2] = [luminance(fg), luminance(bg)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

/** The colour behind an element: its background chain (nearest first) flattened onto white. */
export function effectiveBackground(chain: string[]): Rgba {
  let bg: Rgba = { r: 255, g: 255, b: 255, a: 1 };
  for (const css of [...chain].reverse()) {
    const c = parseColor(css);
    if (c && c.a > 0) bg = blend(c, bg);
  }
  return bg;
}

/** WCAG 2.x AA: 4.5:1 for body text, 3:1 for large text (24px, or 18.66px bold). */
export function requiredRatio(fontSize: number, fontWeight: number): number {
  return fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700) ? 3 : 4.5;
}

// ---- geometry ----------------------------------------------------------------------------------------

export function overlapRatio(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const smaller = Math.min(a.w * a.h, b.w * b.h);
  return smaller > 0 ? (w * h) / smaller : 0;
}

const quote = (s: string, n = 40): string => `“${s.replace(/\s+/gu, " ").trim().slice(0, n)}${s.length > n ? "…" : ""}”`;

// ---- judgement ---------------------------------------------------------------------------------------

export function analyze(m: PageMeasure): QaIssue[] {
  const out: QaIssue[] = [];
  for (const t of m.texts) {
    if (t.bgImage || !t.text.trim()) continue; // text over an image or gradient cannot be judged from colours
    const fgRaw = parseColor(t.color);
    if (!fgRaw || fgRaw.a === 0) continue;
    const bg = effectiveBackground(t.bgChain);
    const ratio = contrastRatio(blend(fgRaw, bg), bg);
    const need = requiredRatio(t.fontSize, t.fontWeight);
    if (ratio < need) {
      out.push({
        kind: "contrast", severity: ratio < need * 0.67 ? "error" : "warning", selector: t.sel, rect: t.rect,
        message: `Text ${quote(t.text)} has contrast ${ratio.toFixed(2)}:1; needs ${need}:1 (WCAG AA)`,
      });
    }
  }
  for (const p of m.overlaps) {
    if (p.fixed) continue; // sticky headers and floating buttons overlap content by design
    const r = overlapRatio(p.ra, p.rb);
    if (r < QA_LIMITS.minOverlap) continue;
    out.push({
      kind: "overlap", severity: r > 0.6 ? "error" : "warning", selector: p.a, rect: p.ra,
      message: `${quote(p.textA || p.a)} overlaps ${quote(p.textB || p.b)} by ${Math.round(r * 100)}% (${p.b})`,
    });
  }
  if (m.scrollWidth > m.viewport.w + 1) {
    const first = m.offRight[0];
    out.push({
      kind: "overflow", severity: "error", selector: first?.sel ?? "html", rect: first?.rect ?? { x: 0, y: 0, w: m.scrollWidth, h: 0 },
      message: `The page scrolls sideways: content is ${m.scrollWidth - m.viewport.w}px wider than the ${m.viewport.w}px viewport${first ? `, starting with ${first.sel}` : ""}`,
    });
    for (const o of m.offRight.slice(1, 5)) out.push({ kind: "overflow", severity: "warning", selector: o.sel, rect: o.rect, message: `${o.sel} sticks out past the right edge by ${Math.round(o.rect.x + o.rect.w - m.viewport.w)}px` });
  }
  for (const c of m.clipped) out.push({ kind: "clipped", severity: "warning", selector: c.sel, rect: c.rect, message: `Text ${quote(c.text)} is cut off without an ellipsis` });
  for (const i of m.brokenImages) out.push({ kind: "broken-image", severity: "error", selector: i.sel, rect: i.rect, message: `Image did not load: ${i.src.slice(0, 120)}` });
  for (const c of m.clickables) {
    if (c.covered) {
      out.push({ kind: "covered-click", severity: "error", selector: c.sel, rect: c.rect, message: `${quote(c.label || c.sel)} cannot be clicked: ${c.covered} is on top of it` });
    } else if (!c.native && c.hasHandler === false) {
      out.push({ kind: "dead-click", severity: "warning", selector: c.sel, rect: c.rect, message: `${quote(c.label || c.sel)} looks clickable (pointer cursor or button role) but nothing listens for clicks on it` });
    }
  }
  const perKind = new Map<IssueKind, number>();
  return out
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1))
    .filter((i) => { const n = perKind.get(i.kind) ?? 0; perKind.set(i.kind, n + 1); return n < QA_LIMITS.perKind; })
    .slice(0, QA_LIMITS.issues);
}

export function summarizeIssues(issues: QaIssue[]): string {
  if (!issues.length) return "No visual problems found";
  const counts = new Map<string, number>();
  for (const i of issues) counts.set(i.kind, (counts.get(i.kind) ?? 0) + 1);
  const errors = issues.filter((i) => i.severity === "error").length;
  return `${issues.length} visual issue${issues.length === 1 ? "" : "s"} (${errors} error${errors === 1 ? "" : "s"}): ${[...counts].map(([k, n]) => `${n} ${k}`).join(", ")}`;
}

/** Markdown for the agent: each issue with the file to open. */
export function issuesMarkdown(issues: QaIssue[]): string {
  if (!issues.length) return "No visual problems found.";
  return [summarizeIssues(issues), ...issues.map((i) => `- [${i.severity}] ${i.kind}: ${i.message}\n  element: ${i.selector}${i.source ? `\n  source: ${i.source.path}:${i.source.line} (${i.source.confidence})` : ""}`)].join("\n");
}

/**
 * Runs in the page (read-only). Measures the visible document and returns JSON. Keeps the clickable
 * candidates on window.__deeptiQa so the main process can ask CDP for their event listeners.
 */
export const QA_SCRIPT = `(() => {
  const MAX = 1500;
  const vw = window.innerWidth, vh = window.innerHeight;
  const cssPath = (el) => {
    if (el.id && /^[A-Za-z][\\w-]*$/.test(el.id) && document.querySelectorAll("#" + el.id).length === 1) return "#" + el.id;
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 6; n = n.parentElement) {
      let part = n.localName;
      if (n.id && /^[A-Za-z][\\w-]*$/.test(n.id)) { parts.unshift("#" + n.id); break; }
      const p = n.parentElement;
      if (p) { const same = [...p.children].filter((c) => c.localName === n.localName); if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(n) + 1) + ")"; }
      parts.unshift(part);
    }
    return parts.join(" > ");
  };
  const R = (r) => ({ x: Math.round(r.left), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height) });
  const visible = (el, cs, r) => r.width > 1 && r.height > 1 && cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ").replace(/\\s+/g, " ").trim();
  const texts = [], boxes = [], clickables = [], clipped = [], brokenImages = [], offRight = [];
  const all = document.body ? document.body.getElementsByTagName("*") : [];
  for (let i = 0; i < all.length && texts.length < MAX; i++) {
    const el = all[i];
    if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "svg", "path"].includes(el.tagName)) continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (!visible(el, cs, r)) continue;
    const txt = ownText(el);
    const interactive = el.matches("a[href],button,input:not([type=hidden]),select,textarea,summary,label[for],[role=button],[role=link],[tabindex]:not([tabindex='-1'])") || cs.cursor === "pointer";
    if (r.right > vw + 1 && r.width < vw * 3 && cs.position !== "fixed") {
      const parentOver = el.parentElement && el.parentElement.getBoundingClientRect().right > vw + 1;
      if (!parentOver) offRight.push({ sel: cssPath(el), rect: R(r) });
    }
    if (txt) {
      const chain = []; let bgImage = false;
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.backgroundImage && s.backgroundImage !== "none") { bgImage = true; break; }
        chain.push(s.backgroundColor);
        if (/^rgb\\(/.test(s.backgroundColor) || /,\\s*1\\)$/.test(s.backgroundColor)) break;
      }
      texts.push({ sel: cssPath(el), rect: R(r), color: cs.color, bgChain: chain, bgImage, fontSize: parseFloat(cs.fontSize) || 16, fontWeight: Number(cs.fontWeight) || 400, text: txt.slice(0, 80) });
      if ((cs.overflow === "hidden" || cs.overflowX === "hidden") && cs.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 2) clipped.push({ sel: cssPath(el), rect: R(r), text: txt.slice(0, 80) });
    }
    if (txt || interactive) boxes.push({ el, r, fixed: cs.position === "fixed" || cs.position === "sticky", text: txt.slice(0, 60) });
    if (el.tagName === "IMG" && el.complete && el.naturalWidth === 0 && el.getAttribute("src")) brokenImages.push({ sel: cssPath(el), rect: R(r), src: el.currentSrc || el.getAttribute("src") });
    if (interactive && r.top < vh && r.bottom > 0 && clickables.length < 200) {
      const cx = Math.min(vw - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(vh - 1, Math.max(0, r.top + r.height / 2));
      const hit = document.elementFromPoint(cx, cy);
      const covered = hit && hit !== el && !el.contains(hit) && !hit.contains(el) ? cssPath(hit) : null;
      const native = el.matches("a[href],button,input,select,textarea,summary,label,option");
      clickables.push({ el, sel: cssPath(el), rect: R(r), label: (el.getAttribute("aria-label") || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 60), covered, native });
    }
  }
  const overlaps = [];
  const CELL = 120, grid = new Map();
  boxes.forEach((b, i) => {
    for (let x = Math.floor(b.r.left / CELL); x <= Math.floor(b.r.right / CELL); x++)
      for (let y = Math.floor((b.r.top + window.scrollY) / CELL); y <= Math.floor((b.r.bottom + window.scrollY) / CELL); y++) {
        const k = x + ":" + y; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i);
      }
  });
  const seen = new Set();
  for (const list of grid.values()) {
    if (list.length > 60) continue;
    for (let i = 0; i < list.length && overlaps.length < 300; i++) for (let j = i + 1; j < list.length; j++) {
      const a = boxes[list[i]], b = boxes[list[j]], key = list[i] + "," + list[j];
      if (seen.has(key)) continue; seen.add(key);
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (a.r.right <= b.r.left || b.r.right <= a.r.left || a.r.bottom <= b.r.top || b.r.bottom <= a.r.top) continue;
      overlaps.push({ a: cssPath(a.el), b: cssPath(b.el), ra: R(a.r), rb: R(b.r), fixed: a.fixed || b.fixed, textA: a.text, textB: b.text });
    }
  }
  window.__deeptiQa = clickables.map((c) => c.el);
  return JSON.stringify({
    viewport: { w: vw, h: vh }, scrollWidth: document.documentElement.scrollWidth,
    texts, overlaps, offRight: offRight.slice(0, 20), clipped: clipped.slice(0, 30), brokenImages: brokenImages.slice(0, 30),
    clickables: clickables.map(({ el, ...rest }) => rest),
  });
})()`;
