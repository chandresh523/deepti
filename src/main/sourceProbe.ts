import type { ElementInfo, SourceHints } from "./sourceResolver";

/**
 * Runs in the page (main world, read-only) to find where an element came from: React's fiber `_debugSource`, Vue's
 * `__file`, Svelte's `__svelte_meta`, or an inspector-style data attribute. Everything it returns is page-controlled,
 * so the caller validates the shape and only ever maps it to files that exist inside the open project.
 */
export const probeScript = (selector: string): string => `(() => {
  try {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return JSON.stringify(null);
    const info = {
      tag: el.localName || "", id: typeof el.id === "string" ? el.id : "",
      classes: [...(el.classList || [])].slice(0, 12),
      text: (el.childNodes && [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(" ") || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 120),
    };
    const hints = {};
    const up = (start, fn) => { for (let n = start, i = 0; n && i < 12; n = n.parentElement, i += 1) { const out = fn(n); if (out) return out; } return null; };
    hints.react = up(el, (n) => {
      const key = Object.keys(n).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (!key) return null;
      for (let f = n[key], i = 0; f && i < 40; f = f._debugOwner || f.return, i += 1) {
        const s = f._debugSource;
        if (s && typeof s.fileName === "string") return { fileName: s.fileName, lineNumber: s.lineNumber, columnNumber: s.columnNumber };
      }
      return null;
    });
    hints.vue = up(el, (n) => {
      const file = (n.__vueParentComponent && n.__vueParentComponent.type && n.__vueParentComponent.type.__file)
        || (n.__vue__ && n.__vue__.$options && n.__vue__.$options.__file);
      return typeof file === "string" ? file : null;
    });
    hints.attr = up(el, (n) => {
      const g = (name) => (n.getAttribute ? n.getAttribute(name) : null);
      const inspector = g("data-v-inspector") || g("data-inspector-relative-path") && (g("data-inspector-relative-path") + ":" + (g("data-inspector-line") || ""));
      if (inspector) { const m = /^(.*?):(\\d+)(?::\\d+)?$/.exec(inspector); return m ? { file: m[1], line: m[2] } : { file: inspector, line: null }; }
      const file = g("data-source-file") || g("data-source");
      if (file) { const m = /^(.*?):(\\d+)(?::\\d+)?$/.exec(file); return m ? { file: m[1], line: m[2] } : { file, line: g("data-source-line") }; }
      const svelte = n.__svelte_meta && n.__svelte_meta.loc;
      if (svelte && typeof svelte.file === "string") return { file: svelte.file, line: String((svelte.line || 0) + 1) };
      return null;
    });
    return JSON.stringify({ info, hints });
  } catch (e) { return JSON.stringify(null); }
})()`;

const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Validates the probe's reply. Anything unexpected becomes "no hint" rather than an error. */
export function parseProbe(raw: unknown): { info: ElementInfo; hints: SourceHints } | null {
  if (typeof raw !== "string" || raw.length > 20_000) return null;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return null; }
  if (!data || typeof data !== "object") return null;
  const d = data as { info?: Record<string, unknown>; hints?: Record<string, unknown> };
  if (!d.info || typeof d.info !== "object") return null;
  const info: ElementInfo = {
    tag: text(d.info.tag, 40).toLowerCase(), id: text(d.info.id, 200),
    classes: Array.isArray(d.info.classes) ? d.info.classes.filter((c): c is string => typeof c === "string").slice(0, 12).map((c) => c.slice(0, 80)) : [],
    text: text(d.info.text, 120),
  };
  const h = d.hints ?? {};
  const hints: SourceHints = {};
  const r = h.react as Record<string, unknown> | null | undefined;
  if (r && typeof r === "object" && typeof r.fileName === "string") hints.react = { fileName: r.fileName.slice(0, 2048), lineNumber: num(r.lineNumber), columnNumber: num(r.columnNumber) };
  if (typeof h.vue === "string") hints.vue = h.vue.slice(0, 2048);
  const a = h.attr as Record<string, unknown> | null | undefined;
  if (a && typeof a === "object" && typeof a.file === "string") hints.attr = { file: a.file.slice(0, 2048), line: typeof a.line === "string" || typeof a.line === "number" ? a.line : null };
  return { info, hints };
}
