import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APPROVAL_TIMEOUT_MS, validateScript } from "../domain/scripts";
import { truncate } from "../domain/redact";
import { OUTPUT_SCRIPT, STOP_SCRIPT, wrapScript } from "./scriptPrelude";
import type { TabManager } from "./tabManager";

export interface ScriptApproval { id: string; tabId: string; origin: string; url: string; script: string }
export interface ScriptResult {
  status: "ran" | "error" | "denied" | "disabled" | "busy" | "approval_timeout" | "page_changed" | "unsupported_page";
  value?: string;
  error?: string;
  logs?: string[];
  reason?: string;
}

const SETTING_FILE = path.join(os.homedir(), ".agent-browser", "page-scripts.json");

/** The user's checkbox, remembered across launches (0600, never holds secrets). */
export function loadScriptsSetting(file = SETTING_FILE): boolean {
  try { return (JSON.parse(fs.readFileSync(file, "utf8")) as { enabled?: unknown }).enabled === true; } catch { return false; }
}
export function saveScriptsSetting(enabled: boolean, file = SETTING_FILE): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, `${JSON.stringify({ enabled })}\n`, { mode: 0o600 });
    if (process.platform !== "win32") fs.chmodSync(file, 0o600);
  } catch { /* setting just won't persist */ }
}

/**
 * Lets an agent run JavaScript inside a page - only if the user turned the
 * feature on. With requireApproval (default) the user also approves each script
 * after reading it; the app currently turns that off, so a ticked box means
 * scripts run straight away. Only the chrome UI can flip the box (IPC); nothing
 * on the HTTP control plane can enable it or approve anything.
 */
export class ScriptRunner {
  enabled = false;
  requireApproval = true;
  private pending: { approval: ScriptApproval; settle: (approved: boolean, timedOut?: boolean) => void } | null = null;

  constructor(
    private readonly tabs: TabManager,
    private readonly notify: (approval: ScriptApproval | null) => void,
  ) {}

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.pending?.settle(false);
  }

  pendingApproval(): ScriptApproval | null {
    return this.pending?.approval ?? null;
  }

  /** Human-only (called from the trusted chrome window over IPC). */
  resolve(id: string, approved: boolean): boolean {
    if (!this.pending || this.pending.approval.id !== id) return false;
    this.pending.settle(approved === true);
    return true;
  }

  async run(tabId: string, scriptInput: unknown, timeoutInput?: unknown): Promise<ScriptResult> {
    if (!this.enabled) {
      return { status: "disabled", reason: "Page scripts are off. Ask the user to enable 'Allow agents to run page scripts' in the Agent panel (Connect tab)" };
    }
    const { script, timeoutMs } = validateScript(scriptInput, timeoutInput);
    const { view } = await this.tabs.ready(tabId);
    const url = view.webContents.getURL();
    if (!/^https?:\/\//u.test(url)) return { status: "unsupported_page", reason: "Scripts can only run on http(s) pages" };
    if (!this.requireApproval) {
      if (view.webContents.getURL() !== url) return { status: "page_changed", reason: "The page navigated" };
      return this.execute(view.webContents.debugger, wrapScript(script), timeoutMs);
    }
    if (this.pending) return { status: "busy", reason: "Another script is waiting for the user's approval" };

    const approval: ScriptApproval = { id: randomBytes(8).toString("hex"), tabId, origin: new URL(url).origin, url, script };
    let timedOut = false;
    const approved = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => this.pending?.settle(false, true), APPROVAL_TIMEOUT_MS);
      this.pending = {
        approval,
        settle: (ok, expired = false) => {
          clearTimeout(timer);
          timedOut = expired;
          this.pending = null;
          this.notify(null);
          resolve(ok);
        },
      };
      this.notify(approval);
    });
    if (!approved || !this.enabled) {
      return timedOut ? { status: "approval_timeout", reason: "The user did not respond in time" } : { status: "denied", reason: "The user denied this script" };
    }
    if (view.webContents.getURL() !== url) return { status: "page_changed", reason: "The page navigated while waiting for approval" };
    return this.execute(view.webContents.debugger, wrapScript(script), timeoutMs);
  }

  private async execute(session: Electron.Debugger, expression: string, timeoutMs: number): Promise<ScriptResult> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const evaluation = session.sendCommand("Runtime.evaluate", {
        expression, awaitPromise: true, returnByValue: true, timeout: timeoutMs,
      }) as Promise<{ result: { value?: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } }>;
      const out = await Promise.race([
        evaluation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms (it may still be running; call browser_stop_script)`)), timeoutMs + 500);
        }),
      ]);
      const logs = await this.readLogs(session);
      if (out.exceptionDetails) {
        return { status: "error", error: truncate(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text, 600), logs };
      }
      return { status: "ran", value: truncate(JSON.stringify(out.result.value ?? null), 4000), logs };
    } catch (error) {
      return { status: "error", error: error instanceof Error ? error.message : String(error) };
    } finally {
      clearTimeout(timer);
    }
  }

  private async readLogs(session: Electron.Debugger): Promise<string[]> {
    const out = await session.sendCommand("Runtime.evaluate", { expression: OUTPUT_SCRIPT, returnByValue: true }) as { result: { value?: string[] } };
    return (out.result.value ?? []).slice(-20);
  }

  async output(tabId: string): Promise<{ logs: string[] }> {
    const { view } = await this.tabs.ready(tabId);
    return { logs: await this.readLogs(view.webContents.debugger) };
  }

  async stop(tabId: string): Promise<{ status: string }> {
    const { view } = await this.tabs.ready(tabId);
    const out = await view.webContents.debugger.sendCommand("Runtime.evaluate", { expression: STOP_SCRIPT, returnByValue: true }) as { result: { value?: string } };
    return { status: out.result.value ?? "stopped" };
  }
}
