import { isAgentLaunchCommand as registryIsLaunch } from "./agentRegistry";

export type AgentState = "none" | "launching" | "connected" | "working";

export interface AgentStatusSnapshot {
  state: AgentState;
  /** Tool currently executing (only while state === "working"). */
  tool: string | null;
  sessions: number;
  clients: string[];
  lastActivityAt: number;
  /** Registry name of the agent last launched from the embedded terminal (e.g. "Codex CLI"). */
  agent: string | null;
}

/** A background ping for the renderer: an agent finished a burst, or needs a human. */
export interface AgentNotice {
  kind: "done" | "approval";
  title: string;
  detail: string;
  /** Tab to jump to for approvals. */
  tabId?: string;
  calls?: number;
}

const SESSION_TTL_MS = 15_000;
const ACTIVITY_TTL_MS = 20_000;
const LAUNCH_WINDOW_MS = 30_000;
/** A burst is "done" once no tool call has been in flight for this long. */
export const BURST_SETTLE_MS = 1_500;

/**
 * Tracks the MCP bridge(s) talking to the control server: heartbeating sessions,
 * in-flight tool calls, and a "launching" hint when the embedded terminal starts an agent.
 */
export class AgentStatus {
  private sessions = new Map<string, { beat: number; client: string }>();
  private inflight = new Map<number, string | null>();
  private nextToken = 1;
  private launchingUntil = 0;
  private lastActivityAt = 0;
  private lastEmitted = "";
  private launchedAgent: string | null = null;
  private burstCalls = 0;
  private burstEndedAt = 0;

  constructor(
    private readonly onChange: (snapshot: AgentStatusSnapshot) => void = () => undefined,
    private readonly now: () => number = Date.now,
    private readonly onNotice: (notice: AgentNotice) => void = () => undefined,
  ) {}

  beat(sessionId: string, client = "agent"): void {
    this.sessions.set(sessionId, { beat: this.now(), client });
    this.lastActivityAt = this.now();
    this.launchingUntil = 0;
    this.emit();
  }

  bye(sessionId: string): void {
    this.sessions.delete(sessionId);
    if (this.sessions.size === 0) this.lastActivityAt = 0; // a clean exit means "disconnected" now, not in 20s
    this.emit();
  }

  /** A control request started. Returns a token for end(). */
  begin(sessionId: string | null, tool: string | null): number {
    const token = this.nextToken++;
    this.inflight.set(token, tool);
    this.burstCalls++;
    this.burstEndedAt = 0;
    this.lastActivityAt = this.now();
    const known = sessionId ? this.sessions.get(sessionId) : undefined;
    if (sessionId) this.sessions.set(sessionId, { beat: this.now(), client: known?.client ?? "agent" });
    this.emit();
    return token;
  }

  end(token: number): void {
    this.inflight.delete(token);
    this.lastActivityAt = this.now();
    if (this.inflight.size === 0 && this.burstCalls > 0) this.burstEndedAt = this.now();
    this.emit();
  }

  markLaunching(agentName: string | null = null): void {
    this.launchedAgent = agentName;
    this.launchingUntil = this.now() + LAUNCH_WINDOW_MS;
    this.emit();
  }

  snapshot(): AgentStatusSnapshot {
    const t = this.now();
    for (const [id, s] of this.sessions) if (t - s.beat > SESSION_TTL_MS) this.sessions.delete(id);
    const tools = [...this.inflight.values()].filter((x): x is string => Boolean(x));
    const clients = [...new Set([...this.sessions.values()].map((s) => s.client))];
    let state: AgentState = "none";
    if (this.inflight.size > 0) state = "working";
    else if (this.sessions.size > 0 || t - this.lastActivityAt < ACTIVITY_TTL_MS && this.lastActivityAt > 0) state = "connected";
    else if (t < this.launchingUntil) state = "launching";
    return {
      state,
      tool: state === "working" ? (tools.at(-1) ?? "working") : null,
      sessions: this.sessions.size,
      clients,
      lastActivityAt: this.lastActivityAt,
      agent: this.launchedAgent,
    };
  }

  /** Call periodically so expiry (heartbeat loss, launch timeout) reaches the UI. */
  tick(): void {
    this.settleBurst();
    this.emit();
  }

  /** working -> connected, quiet for BURST_SETTLE_MS, at least one call: tell the human once. */
  private settleBurst(): void {
    if (this.burstCalls === 0 || this.inflight.size > 0 || this.burstEndedAt === 0) return;
    if (this.now() - this.burstEndedAt < BURST_SETTLE_MS) return;
    const calls = this.burstCalls;
    this.burstCalls = 0;
    this.burstEndedAt = 0;
    const who = this.launchedAgent ?? [...this.sessions.values()][0]?.client ?? "Agent";
    this.onNotice({
      kind: "done",
      title: `${who} finished`,
      detail: `${calls} browser ${calls === 1 ? "action" : "actions"} completed`,
      calls,
    });
  }

  private emit(): void {
    const snap = this.snapshot();
    const key = JSON.stringify([snap.state, snap.tool, snap.sessions, snap.clients, snap.agent]);
    if (key === this.lastEmitted) return;
    this.lastEmitted = key;
    this.onChange(snap);
  }
}

/** True for shell lines that start any registered AI agent CLI in the embedded terminal. */
export const isAgentLaunchCommand = registryIsLaunch;

/**
 * Should a human-approval request ping the user? Yes when they are looking at another tab
 * or the browser is in the background: the approval dialog alone would go unseen.
 */
export function shouldNotifyApproval(input: { activeTabId: string | null; pendingTabId: string | null; windowFocused: boolean }): boolean {
  if (!input.windowFocused) return true;
  return input.pendingTabId !== null && input.pendingTabId !== input.activeTabId;
}
