import { EventEmitter } from "node:events";
import type { Readable, Writable } from "node:stream";

/** Minimal JSON-RPC over stdio with `Content-Length` framing, as used by the Language Server Protocol. */

const MAX_MESSAGE = 64 * 1024 * 1024;
const HEADER_END = Buffer.from("\r\n\r\n");

export function encodeMessage(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii"), body]);
}

/** Splits a byte stream into JSON messages. Lengths are in bytes, so multi-byte characters and split chunks are handled. */
export class MessageParser {
  private buffer: Buffer = Buffer.alloc(0);
  private expected: number | null = null;
  /** Messages that were framed correctly but were not valid JSON, or headers that could not be understood. */
  problems = 0;

  push(chunk: Buffer): unknown[] {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    const out: unknown[] = [];
    for (;;) {
      if (this.expected === null) {
        const end = this.buffer.indexOf(HEADER_END);
        if (end < 0) {
          if (this.buffer.length > 8192) { this.buffer = Buffer.alloc(0); this.problems += 1; } // junk without a header end
          break;
        }
        const header = this.buffer.subarray(0, end).toString("ascii");
        const match = /^content-length:\s*(\d+)\s*$/imu.exec(header);
        this.buffer = this.buffer.subarray(end + HEADER_END.length);
        const length = match ? Number(match[1]) : NaN;
        if (!Number.isSafeInteger(length) || length > MAX_MESSAGE) { this.problems += 1; continue; }
        this.expected = length;
      }
      if (this.buffer.length < this.expected) break;
      const body = this.buffer.subarray(0, this.expected);
      this.buffer = this.buffer.subarray(this.expected);
      this.expected = null;
      try { out.push(JSON.parse(body.toString("utf8"))); } catch { this.problems += 1; }
    }
    return out;
  }
}

export class LspError extends Error {
  constructor(message: string, readonly code?: number) { super(message); }
}

interface Pending { resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }
interface Wire { stdin: Writable; stdout: Readable }

/**
 * One language-server connection. Emits "notification" ({method, params}) and "close".
 * Requests the server sends us (configuration, capability registration, progress) get harmless answers.
 */
export class LspConnection extends EventEmitter {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly parser = new MessageParser();
  private closed = false;

  constructor(private readonly wire: Wire) {
    super();
    wire.stdout.on("data", (chunk: Buffer) => { for (const message of this.parser.push(chunk)) this.handle(message); });
    wire.stdout.on("close", () => this.shutdown(new LspError("The language server closed")));
    wire.stdout.on("error", () => this.shutdown(new LspError("The language server connection failed")));
    wire.stdin.on("error", () => undefined); // EPIPE after the server died; the close handler reports it
  }

  get isClosed(): boolean { return this.closed; }

  request<T = unknown>(method: string, params: unknown, timeoutMs = 8000): Promise<T> {
    if (this.closed) return Promise.reject(new LspError("The language server is not running"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new LspError(`${method} timed out`)); }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (!this.closed) this.send({ jsonrpc: "2.0", method, params });
  }

  private send(message: unknown): void {
    try { this.wire.stdin.write(encodeMessage(message)); } catch { /* reported through close */ }
  }

  private handle(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const m = raw as { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { message?: unknown; code?: unknown } };
    if (typeof m.method === "string") {
      if (m.id === undefined || m.id === null) { this.emit("notification", { method: m.method, params: m.params }); return; }
      this.send({ jsonrpc: "2.0", id: m.id, ...this.answer(m.method, m.params) });
      return;
    }
    if (typeof m.id === "number") {
      const entry = this.pending.get(m.id);
      if (!entry) return;
      this.pending.delete(m.id);
      clearTimeout(entry.timer);
      if (m.error) entry.reject(new LspError(typeof m.error.message === "string" ? m.error.message : "Language server error", typeof m.error.code === "number" ? m.error.code : undefined));
      else entry.resolve(m.result);
    }
  }

  private answer(method: string, params: unknown): { result: unknown } | { error: { code: number; message: string } } {
    switch (method) {
      case "workspace/configuration": return { result: ((params as { items?: unknown[] })?.items ?? []).map(() => null) };
      case "workspace/workspaceFolders": return { result: [] };
      case "client/registerCapability":
      case "client/unregisterCapability":
      case "window/workDoneProgress/create":
      case "window/showMessageRequest":
      case "workspace/diagnostic/refresh":
      case "workspace/semanticTokens/refresh": return { result: null };
      default: return { error: { code: -32601, message: `Method not supported: ${method}` } };
    }
  }

  private shutdown(reason: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(reason); }
    this.pending.clear();
    this.emit("close");
  }

  /** Politely asks the server to stop. Resolves once it has been told; the caller kills the process if it lingers. */
  async stop(): Promise<void> {
    if (this.closed) return;
    try { await this.request("shutdown", null, 1500); this.notify("exit", null); } catch { /* it will be killed */ }
    this.shutdown(new LspError("The language server was stopped"));
  }
}
