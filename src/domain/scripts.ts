export const MAX_SCRIPT_CHARS = 20_000;
export const DEFAULT_SCRIPT_TIMEOUT_MS = 3000;
export const APPROVAL_TIMEOUT_MS = 60_000;

export function validateScript(script: unknown, timeoutMs: unknown): { script: string; timeoutMs: number } {
  if (typeof script !== "string" || !script.trim()) throw new Error("script must be a non-empty string");
  if (script.length > MAX_SCRIPT_CHARS) throw new Error(`script is too long (max ${MAX_SCRIPT_CHARS} characters)`);
  if (timeoutMs !== undefined && (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs))) {
    throw new Error("timeoutMs must be a number");
  }
  const t = timeoutMs === undefined ? DEFAULT_SCRIPT_TIMEOUT_MS : Math.round(timeoutMs as number);
  return { script, timeoutMs: Math.min(10_000, Math.max(100, t)) };
}
