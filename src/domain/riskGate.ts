/**
 * Risky-action gate. The approval rule applies to what an action would trigger, not to which tool the
 * agent used: a ref click, a click at coordinates, Enter or Space on a focused control, and typing with
 * submit all resolve to the control they activate, and that control's label is judged here.
 */

/** Word stems, so "Delete", "Deleting" and "Remove all" all count. */
const PREFIX = ["delet", "remov", "purg", "destroy", "terminat", "revok", "billing", "transfer", "reset", "unsubscrib", "withdraw", "publish", "merg", "deactivat"];
/** Whole words only, so "Posts", "Payments", "Dropdown" or "Order history" (navigation) stay free. */
const WORD = ["send", "pay", "post", "buy", "purchase", "donate", "tweet", "checkout", "subscribe", "drop"];
const PHRASE = ["deploy production", "cancel subscription", "place order", "order now", "submit order", "submit payment", "confirm payment", "confirm purchase", "pay now", "buy now", "close account"];

const PREFIX_RE = new RegExp(`\\b(?:${PREFIX.join("|")})\\w*`, "iu");
const WORD_RE = new RegExp(`\\b(${WORD.join("|")})\\b`, "iu");

/** The risky word or phrase in a control's label, or null. */
export function riskyWord(label: string): string | null {
  const text = label.toLowerCase().replace(/\s+/gu, " ").trim();
  if (!text) return null;
  const phrase = PHRASE.find((p) => text.includes(p));
  if (phrase) return phrase;
  return PREFIX_RE.exec(text)?.[0] ?? WORD_RE.exec(text)?.[1] ?? null;
}

export const isRiskyLabel = (label: string): boolean => riskyWord(label) !== null;

/** Keys that activate the focused control or submit its form. */
export const ACTIVATING_KEYS = new Set(["enter", "return", "space", " ", "numpadenter"]);

/**
 * Runs in the page: the label of the control an action would activate. mode "point" for a click at
 * (x, y), "focus" for a key press on the focused element. For a field inside a form, the form's submit
 * button counts too (Enter submits it). Returns JSON: { labels: string[] }.
 */
export const targetLabelScript = (mode: "point" | "focus", x = 0, y = 0): string => `(() => {
  const clickable = "button,a[href],input[type=submit],input[type=button],input[type=image],[role=button],[role=link],[role=menuitem],summary,label,[onclick]";
  const label = (el) => !el ? "" : String(el.getAttribute && (el.getAttribute("aria-label") || el.getAttribute("title")) || el.value && /^(submit|button|image)$/i.test(el.type || "") && el.value || el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 120);
  const labels = [];
  let el = ${mode === "point" ? `document.elementFromPoint(${Number(x)}, ${Number(y)})` : "document.activeElement"};
  if (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (el) {
    const control = el.closest ? el.closest(clickable) || el : el;
    labels.push(label(control));
    const form = control.form || (control.closest && control.closest("form"));
    const isField = /^(INPUT|TEXTAREA|SELECT)$/.test(control.tagName || "") && !/^(submit|button|image)$/i.test(control.type || "");
    if (form && (${mode === "focus"} || isField)) {
      const submit = form.querySelector("button[type=submit],input[type=submit],button:not([type])");
      if (submit) labels.push(label(submit));
      if (form.getAttribute("aria-label")) labels.push(form.getAttribute("aria-label"));
    }
  }
  return JSON.stringify({ labels: labels.filter(Boolean) });
})()`;

export function parseTargetLabels(raw: unknown): string[] {
  try {
    const v = JSON.parse(String(raw)) as { labels?: unknown };
    return Array.isArray(v.labels) ? v.labels.filter((l): l is string => typeof l === "string").map((l) => l.slice(0, 120)).slice(0, 4) : [];
  } catch { return []; }
}

/** The first risky label among those an action would activate. */
export function riskyTarget(labels: string[]): string | null {
  return labels.find((l) => isRiskyLabel(l)) ?? null;
}
