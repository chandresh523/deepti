import { describe, expect, it } from "vitest";
import { AgentNotice, AgentStatus, AgentStatusSnapshot, BURST_SETTLE_MS, isAgentLaunchCommand, shouldNotifyApproval } from "../src/main/agentStatus";

function make() {
  let t = 1_000_000;
  const events: AgentStatusSnapshot[] = [];
  const notices: AgentNotice[] = [];
  const status = new AgentStatus((s) => events.push(s), () => t, (n) => notices.push(n));
  return { status, events, notices, advance: (ms: number) => { t += ms; } };
}

describe("AgentStatus", () => {
  it("starts with no agent", () => {
    expect(make().status.snapshot().state).toBe("none");
  });
  it("is connected from the MCP hello, before any tool call", () => {
    const { status } = make();
    status.beat("s1", "claude-code");
    expect(status.snapshot()).toMatchObject({ state: "connected", sessions: 1, clients: ["claude-code"] });
  });
  it("shows the active tool while a call is in flight, then settles back to connected", () => {
    const { status } = make();
    status.beat("s1", "claude-code");
    const token = status.begin("s1", "browser_click_selector");
    expect(status.snapshot()).toMatchObject({ state: "working", tool: "browser_click_selector" });
    status.end(token);
    expect(status.snapshot()).toMatchObject({ state: "connected", tool: null });
  });
  it("shows launching after the terminal starts an agent, and clears it on first heartbeat", () => {
    const { status, advance } = make();
    status.markLaunching();
    expect(status.snapshot().state).toBe("launching");
    status.beat("s1");
    expect(status.snapshot().state).toBe("connected");
    const other = make();
    other.status.markLaunching();
    other.advance(31_000);
    expect(other.status.snapshot().state).toBe("none");
    advance(0);
  });
  it("drops sessions that stop heartbeating and ones that say bye", () => {
    const { status, advance } = make();
    status.beat("s1");
    advance(21_000);
    expect(status.snapshot().state).toBe("none");
    status.beat("s2");
    status.bye("s2");
    expect(status.snapshot()).toMatchObject({ sessions: 0, state: "none" });
  });
  it("only emits when something visible changes", () => {
    const { status, events } = make();
    status.beat("s1", "c");
    status.beat("s1", "c");
    status.tick();
    expect(events).toHaveLength(1);
    const t = status.begin("s1", "browser_type");
    status.end(t);
    expect(events.map((e) => e.state)).toEqual(["connected", "working", "connected"]);
  });
});

describe("isAgentLaunchCommand", () => {
  it("recognises claude launches but not look-alikes", () => {
    for (const ok of ["claude", "claude --resume", "  claude ", "~/.local/bin/claude -p hi", "npx -y @anthropic-ai/claude-code", "npx claude"]) {
      expect(isAgentLaunchCommand(ok), ok).toBe(true);
    }
    for (const no of ["echo claude", "claudette", "ls claude", "cd claude-dir", ""]) {
      expect(isAgentLaunchCommand(no), no).toBe(false);
    }
  });
});

describe("AgentStatus burst notifications", () => {
  it("pings once, after the settle delay, when a burst of calls finishes", () => {
    const { status, notices, advance } = make();
    status.beat("s1", "codex");
    const a = status.begin("s1", "browser_navigate");
    status.end(a);
    const b = status.begin("s1", "browser_click_selector");
    advance(300);
    status.end(b);
    advance(BURST_SETTLE_MS - 1);
    status.tick();
    expect(notices).toHaveLength(0);
    advance(2);
    status.tick();
    expect(notices).toEqual([expect.objectContaining({ kind: "done", calls: 2, detail: "2 browser actions completed" })]);
    advance(10_000);
    status.tick();
    expect(notices).toHaveLength(1);
  });

  it("a follow-up call inside the settle window extends the same burst", () => {
    const { status, notices, advance } = make();
    status.beat("s1");
    status.end(status.begin("s1", "browser_navigate"));
    advance(1000);
    status.end(status.begin("s1", "browser_view"));
    advance(1000);
    status.tick();
    expect(notices).toHaveLength(0);
    advance(600);
    status.tick();
    expect(notices).toEqual([expect.objectContaining({ calls: 2 })]);
  });

  it("does not ping while a call is still in flight, or with zero calls", () => {
    const { status, notices, advance } = make();
    status.beat("s1");
    advance(60_000);
    status.tick();
    const t = status.begin("s1", "browser_view");
    advance(60_000);
    status.tick();
    expect(notices).toHaveLength(0);
    status.end(t);
    advance(BURST_SETTLE_MS);
    status.tick();
    expect(notices).toHaveLength(1);
    expect(notices[0].detail).toBe("1 browser action completed");
  });

  it("names the agent launched from the terminal, and exposes it in the snapshot", () => {
    const { status, notices, advance } = make();
    status.markLaunching("Codex CLI");
    status.beat("s1", "codex");
    expect(status.snapshot().agent).toBe("Codex CLI");
    status.end(status.begin("s1", "browser_view"));
    advance(BURST_SETTLE_MS);
    status.tick();
    expect(notices[0].title).toBe("Codex CLI finished");
  });

  it("falls back to the MCP client name", () => {
    const { status, notices, advance } = make();
    status.beat("s1", "gemini-cli");
    status.end(status.begin("s1", "browser_view"));
    advance(BURST_SETTLE_MS);
    status.tick();
    expect(notices[0].title).toBe("gemini-cli finished");
  });
});

describe("shouldNotifyApproval", () => {
  it("pings when the approval is on a different tab than the one in view", () => {
    expect(shouldNotifyApproval({ activeTabId: "a", pendingTabId: "b", windowFocused: true })).toBe(true);
  });
  it("stays quiet when the user is already on that tab in the focused window", () => {
    expect(shouldNotifyApproval({ activeTabId: "a", pendingTabId: "a", windowFocused: true })).toBe(false);
  });
  it("always pings when the window is in the background", () => {
    expect(shouldNotifyApproval({ activeTabId: "a", pendingTabId: "a", windowFocused: false })).toBe(true);
  });
});

describe("isAgentLaunchCommand (multi-agent)", () => {
  it("covers every built-in agent", () => {
    for (const cmd of ["claude", "codex", "gemini", "aider", "opencode"]) expect(isAgentLaunchCommand(cmd)).toBe(true);
    expect(isAgentLaunchCommand("ls -la")).toBe(false);
  });
});

describe("AgentStatus dedupe includes the launched agent", () => {
  it("re-emits when the agent changes even though the state stays launching", () => {
    const { status, events } = make();
    status.markLaunching("Claude Code");
    status.markLaunching("Claude Code");
    expect(events).toHaveLength(1);
    status.markLaunching("Codex CLI");
    expect(events).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ state: "launching", agent: "Codex CLI" });
  });
  it("re-emits when the agent changes while connected", () => {
    const { status, events } = make();
    status.beat("s1", "claude-code");
    status.markLaunching("Gemini CLI");
    status.beat("s1", "claude-code");
    status.markLaunching("Aider");
    expect(events.map((e) => e.agent)).toContain("Aider");
  });
});
