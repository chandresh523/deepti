import type { BrowserView } from "electron";
import { redactUrl } from "../domain/redact";
import { looksLikeSecret, type Workflow, type WorkflowNode } from "../domain/workflow";
import type { Tab } from "./tabTypes";

/**
 * "Record → Agentize": watches the page you drive in the side browser and turns it into an editable workflow.
 * Passwords, one-time codes, card numbers and anything that looks like a credential are never recorded.
 */

export type MacroEvent =
  | { t: "nav"; url: string }
  | { t: "click"; selector: string; text: string; tag: string; ref?: string | null }
  | { t: "input"; selector: string; value: string; inputType: string; name: string; id: string; autocomplete: string; label: string };

const SENSITIVE = /pass(word|wd|phrase)?|pwd|otp|one[-_ ]?time|2fa|mfa|totp|verification[-_ ]?code|security[-_ ]?code|cvv|cvc|card[-_ ]?(number|no)|cc[-_ ]?(num|number)|ssn|social[-_ ]?security|secret|token|api[-_ ]?key|pin\b/iu;
const SENSITIVE_AUTOCOMPLETE = /^(current-password|new-password|one-time-code|cc-.*)$/iu;
const NOT_TEXT = new Set(["checkbox", "radio", "button", "submit", "reset", "file", "hidden", "image", "range", "color"]);

/** True when a field must never have its value recorded. */
export function isSensitiveField(e: Pick<Extract<MacroEvent, { t: "input" }>, "inputType" | "name" | "id" | "autocomplete" | "label" | "value">): boolean {
  if (e.inputType.toLowerCase() === "password") return true;
  if (SENSITIVE_AUTOCOMPLETE.test(e.autocomplete.trim())) return true;
  if (SENSITIVE.test(`${e.name} ${e.id} ${e.label}`)) return true;
  return looksLikeSecret(e.value) || /^\d{13,19}$/u.test(e.value.replace(/[\s-]/gu, ""));
}

interface Step { op: "navigate" | "click" | "type" | "wait_settle"; params: Record<string, string>; label: string; at: number }

const clip = (s: unknown, n: number): string => (typeof s === "string" ? s.replace(/\s+/gu, " ").trim().slice(0, n) : "");

export class MacroRecorder {
  private steps: Step[] = [];
  skippedSensitive = 0;

  get count(): number { return this.steps.length; }

  ingest(raw: MacroEvent, now = Date.now()): void {
    if (raw.t === "nav") {
      let url: string;
      try { const u = new URL(raw.url); if (u.protocol !== "http:" && u.protocol !== "https:") return; url = redactUrl(raw.url); } catch { return; }
      const last = this.steps[this.steps.length - 1];
      if (last?.op === "navigate" && last.params.url === url) return;
      if (last && (last.op === "click" || last.op === "type") && now - last.at < 2500) { // the page moved because of that click
        this.steps.push({ op: "wait_settle", params: {}, label: "Wait for the page", at: now });
        return;
      }
      this.steps.push({ op: "navigate", params: { url }, label: `Go to ${clip(url.replace(/^https?:\/\//u, ""), 40)}`, at: now });
      return;
    }
    if (raw.t === "click") {
      const selector = clip(raw.selector, 400);
      if (!selector) return;
      const text = clip(raw.text, 60);
      const params: Record<string, string> = { selector };
      if (text) params.text = text;
      if (raw.ref) params.ref = clip(raw.ref, 20);
      this.steps.push({ op: "click", params, label: `Click ${text ? `“${text}”` : clip(raw.tag, 20) || "element"}`, at: now });
      return;
    }
    if (raw.t === "input") {
      const e = { ...raw, inputType: clip(raw.inputType, 20), name: clip(raw.name, 80), id: clip(raw.id, 80), autocomplete: clip(raw.autocomplete, 40), label: clip(raw.label, 120), value: String(raw.value ?? "").slice(0, 500) };
      if (NOT_TEXT.has(e.inputType.toLowerCase())) return;
      if (isSensitiveField(e)) { this.skippedSensitive += 1; return; }
      const selector = clip(raw.selector, 400);
      if (!selector) return;
      const last = this.steps[this.steps.length - 1];
      if (last?.op === "type" && last.params.selector === selector) { last.params.value = e.value; last.at = now; return; }
      this.steps.push({ op: "type", params: { selector, value: e.value, ...(e.label ? { text: e.label } : {}) }, label: `Type into ${e.label ? `“${clip(e.label, 30)}”` : "field"}`, at: now });
    }
  }

  toWorkflow(name: string, opts: { selfHeal?: boolean } = {}): Workflow {
    const nodes: WorkflowNode[] = [];
    const place = (i: number) => ({ x: 40 + (i % 4) * 230, y: 40 + Math.floor(i / 4) * 140 });
    const steps = this.steps.flatMap((s) => (s.op === "navigate" ? [s, { op: "wait_settle" as const, params: {}, label: "Wait for the page", at: s.at }] : [s]));
    steps.forEach((s, i) => {
      const heal: Record<string, string> = opts.selfHeal && (s.op === "click" || s.op === "type") ? { heal: "agent" } : {};
      nodes.push({ id: `s${i + 1}`, kind: "browser", op: s.op, label: s.label.slice(0, 80), params: { ...s.params, ...heal }, ...place(i) });
    });
    return { version: 1, name: clip(name, 80) || "Recorded flow", nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i]!.id, to: n.id })) };
  }
}

// ---- capturing from the page ---------------------------------------------------------------------------

const WORLD = "agent-browser-macro";
const POLL_MS = 180;

export const MACRO_SCRIPT = `(() => {
  const KEY = Symbol.for("agent-browser.macro");
  if (globalThis[KEY]) globalThis[KEY].stop();
  const doc = document;
  const queue = [];
  const esc = (s) => (globalThis.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, "\\\\$&"));
  const part = (el) => {
    const name = el.localName;
    if (el.id && doc.querySelectorAll("#" + esc(el.id)).length === 1) return { text: "#" + esc(el.id), unique: true };
    const testid = el.getAttribute && (el.getAttribute("data-testid") || el.getAttribute("data-test"));
    if (testid) { const q = name + "[data-testid=" + JSON.stringify(testid) + "]"; if (doc.querySelectorAll(q).length === 1) return { text: q, unique: true }; }
    const classes = [...el.classList].filter((c) => c.length < 40 && !/^\\d|[0-9a-f]{6,}/i.test(c)).slice(0, 2).map((c) => "." + esc(c)).join("");
    let text = name + classes;
    const parent = el.parentElement;
    if (parent) { const same = [...parent.children].filter((c) => c.localName === name); if (same.length > 1) text += ":nth-of-type(" + (same.indexOf(el) + 1) + ")"; }
    return { text, unique: false };
  };
  const selector = (el) => {
    const parts = [];
    for (let cur = el, d = 0; cur && cur.nodeType === 1 && d < 6; cur = cur.parentElement, d += 1) {
      const p = part(cur); parts.unshift(p.text);
      if (p.unique || cur === doc.body) break;
      try { if (doc.querySelectorAll(parts.join(" > ")).length === 1) break; } catch (e) {}
    }
    return parts.join(" > ");
  };
  const label = (el) => {
    const aria = el.getAttribute("aria-label"); if (aria) return aria;
    if (el.labels && el.labels[0]) return el.labels[0].innerText;
    return el.getAttribute("placeholder") || "";
  };
  const onClick = (e) => {
    if (!e.isTrusted) return;
    const el = e.target && e.target.closest ? e.target.closest("a,button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],label,[onclick]") || e.target : null;
    if (!el || el.nodeType !== 1) return;
    globalThis.__abMacroEl = el;
    queue.push({ t: "click", selector: selector(el), text: (el.innerText || el.value || el.getAttribute("aria-label") || "").slice(0, 80), tag: el.localName });
  };
  const onChange = (e) => {
    if (!e.isTrusted) return;
    const el = e.target;
    if (!el || !/^(input|textarea)$/.test(el.localName)) return;
    queue.push({ t: "input", selector: selector(el), value: String(el.value || "").slice(0, 500), inputType: el.type || "text", name: el.name || "", id: el.id || "", autocomplete: el.autocomplete || "", label: label(el) });
  };
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("change", onChange, true);
  globalThis[KEY] = { drain() { const out = queue.splice(0); return JSON.stringify(out); }, stop() { doc.removeEventListener("click", onClick, true); doc.removeEventListener("change", onChange, true); } };
  return true;
})()`;
const DRAIN = `(() => { const k = globalThis[Symbol.for("agent-browser.macro")]; return k ? k.drain() : null; })()`;
const STOP = `(() => { const k = globalThis[Symbol.for("agent-browser.macro")]; if (k) k.stop(); delete globalThis[Symbol.for("agent-browser.macro")]; })()`;

type Cdp = { sendCommand(method: string, params?: object): Promise<unknown> };

/** Validates what the page-side recorder produced. The page is untrusted: shapes and sizes are checked here. */
export function parseMacroEvents(raw: unknown): MacroEvent[] {
  if (typeof raw !== "string" || raw.length > 200_000) return [];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const out: MacroEvent[] = [];
  for (const item of data.slice(0, 200)) {
    const o = (item ?? {}) as Record<string, unknown>;
    if (o.t === "click") out.push({ t: "click", selector: clip(o.selector, 400), text: clip(o.text, 80), tag: clip(o.tag, 20) });
    else if (o.t === "input") out.push({ t: "input", selector: clip(o.selector, 400), value: typeof o.value === "string" ? o.value.slice(0, 500) : "", inputType: clip(o.inputType, 20), name: clip(o.name, 80), id: clip(o.id, 80), autocomplete: clip(o.autocomplete, 40), label: clip(o.label, 120) });
  }
  return out;
}

export class MacroSession {
  readonly recorder = new MacroRecorder();
  private timer: NodeJS.Timeout | null = null;
  private context: number | null = null;
  private lastUrl = "";
  private busy = false;

  constructor(private readonly tab: Tab, private readonly view: BrowserView, private readonly lookupRef: (backendNodeId: number) => string | null) {}

  get tabId(): string { return this.tab.id; }

  async start(): Promise<void> {
    this.lastUrl = this.view.webContents.getURL();
    this.recorder.ingest({ t: "nav", url: this.lastUrl });
    await this.inject();
    this.timer = setInterval(() => void this.tick(), POLL_MS);
  }

  private get cdp(): Cdp { return this.view.webContents.debugger as unknown as Cdp; }

  private async inject(): Promise<void> {
    const tree = await this.cdp.sendCommand("Page.getFrameTree") as { frameTree: { frame: { id: string } } };
    const world = await this.cdp.sendCommand("Page.createIsolatedWorld", { frameId: tree.frameTree.frame.id, worldName: WORLD, grantUniveralAccess: false }) as { executionContextId: number };
    this.context = world.executionContextId;
    await this.cdp.sendCommand("Runtime.evaluate", { expression: MACRO_SCRIPT, contextId: this.context, returnByValue: true });
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const url = this.view.webContents.getURL();
      let drained: MacroEvent[] = [];
      try {
        if (this.context !== null) {
          const out = await this.cdp.sendCommand("Runtime.evaluate", { expression: DRAIN, contextId: this.context, returnByValue: true }) as { result?: { value?: unknown } };
          if (out.result?.value === null) throw new Error("recorder gone");
          drained = parseMacroEvents(out.result?.value);
        }
      } catch { this.context = null; }
      for (const e of drained) this.recorder.ingest(e);
      const lastClick = drained.filter((e) => e.t === "click").length;
      if (lastClick && this.context !== null) await this.attachRef().catch(() => undefined);
      if (url !== this.lastUrl) { this.lastUrl = url; this.recorder.ingest({ t: "nav", url }); }
      if (this.context === null && !this.view.webContents.isLoading()) await this.inject().catch(() => undefined);
    } finally { this.busy = false; }
  }

  /** Best effort: remember the @ref of the last click when the page has a fresh agent snapshot. */
  private async attachRef(): Promise<void> {
    const el = await this.cdp.sendCommand("Runtime.evaluate", { expression: "globalThis.__abMacroEl", contextId: this.context }) as { result?: { objectId?: string } };
    if (!el.result?.objectId) return;
    const node = await this.cdp.sendCommand("DOM.describeNode", { objectId: el.result.objectId }) as { node?: { backendNodeId?: number } };
    const ref = node.node?.backendNodeId ? this.lookupRef(node.node.backendNodeId) : null;
    if (ref) (this.recorder as unknown as { steps: Step[] }).steps.slice().reverse().find((s) => s.op === "click")!.params.ref = ref;
  }

  async stop(): Promise<MacroRecorder> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.tick().catch(() => undefined);
    if (this.context !== null) await this.cdp.sendCommand("Runtime.evaluate", { expression: STOP, contextId: this.context }).catch(() => undefined);
    return this.recorder;
  }
}
