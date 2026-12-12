import { describe, expect, it, vi } from "vitest";
import { validateScript, MAX_SCRIPT_CHARS } from "../src/domain/scripts";
import { ScriptRunner, ScriptApproval } from "../src/main/scriptRunner";
import { wrapScript } from "../src/main/scriptPrelude";

function harness(url = "https://game.test/play") {
  const calls: string[] = [];
  let currentUrl = url;
  const sendCommand = vi.fn(async (_m: string, params: { expression: string }) => {
    calls.push(params.expression);
    if (params.expression.includes("__abBot.log.slice")) return { result: { value: ["hi"] } };
    return { result: { value: 42 } };
  });
  const view = { webContents: { getURL: () => currentUrl, debugger: { sendCommand } } };
  const tabs = { ready: async () => ({ view, tab: {} }) } as never;
  const shown: Array<ScriptApproval | null> = [];
  const runner = new ScriptRunner(tabs, (a) => shown.push(a));
  return { runner, shown, calls, navigate: (u: string) => { currentUrl = u; }, sendCommand };
}

describe("validateScript", () => {
  it("accepts a normal script and clamps the timeout", () => {
    expect(validateScript("return 1", 50)).toEqual({ script: "return 1", timeoutMs: 100 });
    expect(validateScript("return 1", undefined).timeoutMs).toBe(3000);
    expect(validateScript("return 1", 99999).timeoutMs).toBe(10000);
  });
  it("rejects empty, oversized and non-string scripts", () => {
    expect(() => validateScript("   ", 1000)).toThrow();
    expect(() => validateScript("x".repeat(MAX_SCRIPT_CHARS + 1), 1000)).toThrow();
    expect(() => validateScript({ toString: () => "x" }, 1000)).toThrow();
    expect(() => validateScript("ok", "5" as unknown as number)).toThrow();
  });
});

describe("ScriptRunner", () => {
  it("is disabled by default and never prompts or executes", async () => {
    const h = harness();
    const result = await h.runner.run("tab-1", "return 1");
    expect(result.status).toBe("disabled");
    expect(h.shown).toHaveLength(0);
    expect(h.sendCommand).not.toHaveBeenCalled();
  });

  it("runs straight away when approval is not required", async () => {
    const h = harness();
    h.runner.requireApproval = false;
    h.runner.setEnabled(true);
    const result = await h.runner.run("tab-1", "return 41 + 1");
    expect(result).toMatchObject({ status: "ran", value: "42" });
    expect(h.shown).toHaveLength(0);
  });

  it("runs only after the human approves, then returns value and logs", async () => {
    const h = harness();
    h.runner.setEnabled(true);
    const pending = h.runner.run("tab-1", "return 41 + 1");
    await vi.waitFor(() => expect(h.runner.pendingApproval()).not.toBeNull());
    expect(h.sendCommand).not.toHaveBeenCalled();
    const approval = h.runner.pendingApproval() as ScriptApproval;
    expect(approval).toMatchObject({ origin: "https://game.test", script: "return 41 + 1" });
    expect(h.runner.resolve("wrong-id", true)).toBe(false);
    expect(h.runner.resolve(approval.id, true)).toBe(true);
    const result = await pending;
    expect(result).toMatchObject({ status: "ran", value: "42", logs: ["hi"] });
    expect(h.calls[0]).toContain("return 41 + 1");
    expect(h.shown.at(-1)).toBeNull();
  });

  it("does not execute when denied", async () => {
    const h = harness();
    h.runner.setEnabled(true);
    const pending = h.runner.run("tab-1", "evil()");
    await vi.waitFor(() => expect(h.runner.pendingApproval()).not.toBeNull());
    h.runner.resolve((h.runner.pendingApproval() as ScriptApproval).id, false);
    expect((await pending).status).toBe("denied");
    expect(h.sendCommand).not.toHaveBeenCalled();
  });

  it("denies a waiting script if the feature is switched off", async () => {
    const h = harness();
    h.runner.setEnabled(true);
    const pending = h.runner.run("tab-1", "return 1");
    await vi.waitFor(() => expect(h.runner.pendingApproval()).not.toBeNull());
    h.runner.setEnabled(false);
    expect((await pending).status).toBe("denied");
  });

  it("refuses a second script while one awaits approval", async () => {
    const h = harness();
    h.runner.setEnabled(true);
    const first = h.runner.run("tab-1", "return 1");
    await vi.waitFor(() => expect(h.runner.pendingApproval()).not.toBeNull());
    expect((await h.runner.run("tab-1", "return 2")).status).toBe("busy");
    h.runner.resolve((h.runner.pendingApproval() as ScriptApproval).id, false);
    await first;
  });

  it("will not run if the page navigated while the user was deciding", async () => {
    const h = harness();
    h.runner.setEnabled(true);
    const pending = h.runner.run("tab-1", "return 1");
    await vi.waitFor(() => expect(h.runner.pendingApproval()).not.toBeNull());
    h.navigate("https://other.test/");
    h.runner.resolve((h.runner.pendingApproval() as ScriptApproval).id, true);
    expect((await pending).status).toBe("page_changed");
    expect(h.sendCommand).not.toHaveBeenCalled();
  });

  it("only runs on http(s) pages", async () => {
    const h = harness("file:///etc/hosts");
    h.runner.setEnabled(true);
    expect((await h.runner.run("tab-1", "return 1")).status).toBe("unsupported_page");
  });

  it("wraps scripts with cancellable helpers", () => {
    const wrapped = wrapScript("abEvery(() => 1, 10);");
    expect(wrapped).toContain("const abEvery");
    expect(wrapped).toContain("abEvery(() => 1, 10);");
  });
});
