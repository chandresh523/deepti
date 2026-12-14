/**
 * "Take the wheel": an agent hands the live tab to the person for a moment (2FA, CAPTCHA, a tricky
 * sign-in) and gets it back with the session intact. Pure parts: limits, detection of screens that
 * need a person, and the result shape.
 */

/** maxMs stays under the MCP bridge's 300 s fetch header timeout. */
export const HANDOFF_LIMITS = { minMs: 5_000, defaultMs: 120_000, maxMs: 280_000, reasonChars: 200 } as const;

export function clampWait(ms: unknown): number {
  const n = typeof ms === "number" && Number.isFinite(ms) ? ms : HANDOFF_LIMITS.defaultMs;
  return Math.min(HANDOFF_LIMITS.maxMs, Math.max(HANDOFF_LIMITS.minMs, Math.round(n)));
}

export interface HandoffResult {
  status: "resumed" | "cancelled" | "timeout";
  waitedMs: number;
  url: string;
  title: string;
  /** What the page asks for now, if a person is still needed. */
  stillNeeded: string | null;
}

/** Runs in the page: why a person might be needed here (or null). JSON string or "null". */
export const HUMAN_NEEDED_SCRIPT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none"; };
  const frames = [...document.querySelectorAll("iframe")].map((f) => f.src || "").join(" ");
  if (/recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha/i.test(frames) || document.querySelector(".g-recaptcha,.h-captcha,.cf-turnstile,[data-sitekey]")) return JSON.stringify("captcha");
  const otp = [...document.querySelectorAll("input")].find((i) => vis(i) && (i.autocomplete === "one-time-code" || /otp|2fa|mfa|totp|one.?time|verification.?code|auth.?code/i.test((i.name || "") + " " + (i.id || "") + " " + (i.getAttribute("aria-label") || "") + " " + (i.placeholder || ""))));
  if (otp) return JSON.stringify("one-time code");
  const pw = [...document.querySelectorAll("input[type=password]")].find(vis);
  if (pw) return JSON.stringify("password");
  if (/passkey|security key|webauthn/i.test(document.body ? document.body.innerText.slice(0, 5000) : "")) return JSON.stringify("passkey");
  return "null";
})()`;

export function parseHumanNeeded(raw: unknown): string | null {
  try {
    const v = JSON.parse(String(raw)) as unknown;
    return typeof v === "string" && ["captcha", "one-time code", "password", "passkey"].includes(v) ? v : null;
  } catch { return null; }
}

export function handoffReason(given: unknown, detected: string | null): string {
  const text = typeof given === "string" ? given.replace(/\s+/gu, " ").trim().slice(0, HANDOFF_LIMITS.reasonChars) : "";
  if (text) return text;
  return detected ? `This page needs a ${detected}` : "The agent needs you for a moment";
}
