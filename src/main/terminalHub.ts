import { TerminalSession } from "./terminal";

export const MAX_TERMINALS = 6;

/**
 * The terminal tabs: one TerminalSession (one shell) per tab id chosen by the chrome window. The members without an id
 * act on the tab in front, which is what Studio and Vibe mean by "the terminal".
 */
export class TerminalHub {
  private readonly sessions = new Map<number, TerminalSession>();
  private activeId = 1;
  private nextDir: string | null = null;

  constructor(
    private readonly onData: (id: number, chunk: string) => void,
    private readonly onExit: (id: number, code: number | null) => void,
    private readonly onCommand: (session: TerminalSession, line: string) => void = () => undefined,
  ) {}

  /** The session for a tab, made on first use. */
  private session(id: number): TerminalSession {
    let s = this.sessions.get(id);
    if (s) return s;
    if (!Number.isInteger(id) || id < 1) throw new Error("Bad terminal id");
    if (this.sessions.size >= MAX_TERMINALS) throw new Error(`Up to ${MAX_TERMINALS} terminals can be open at once`);
    const made: TerminalSession = new TerminalSession(
      (chunk) => this.onData(id, chunk),
      (code) => this.onExit(id, code),
      (line) => this.onCommand(made, line),
    );
    this.sessions.set(id, made);
    return made;
  }

  start(id: number, cols: number, rows: number): void {
    const s = this.session(id);
    if (s.running) return;
    s.setNextCwd(this.nextDir);
    s.start(cols, rows);
  }

  select(id: number): void { this.activeId = id; }
  writeTo(id: number, data: string): void { this.sessions.get(id)?.write(data); }
  resize(id: number, cols: number, rows: number): void { this.sessions.get(id)?.resize(cols, rows); }
  runningIn(id: number): boolean { return this.sessions.get(id)?.running ?? false; }

  close(id: number): void {
    this.sessions.get(id)?.kill();
    this.sessions.delete(id);
  }

  killAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  private get active(): TerminalSession | undefined { return this.sessions.get(this.activeId); }
  get running(): boolean { return this.active?.running ?? false; }
  get cwd(): string | null { return this.active?.cwd ?? null; }
  get agentRunning(): boolean { return this.active?.agentRunning ?? false; }
  write(data: string): void { this.active?.write(data); }
  markAgent(): void { this.active?.markAgent(); }
  setNextCwd(dir: string | null): void { this.nextDir = dir; }
}
