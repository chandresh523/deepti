import * as fs from "node:fs";
import * as path from "node:path";
import type { WebContents } from "electron";
import {
  addExchange, emptyFixture, Fixture, FixtureReplayer, fulfillHeaders, parseFixture,
} from "../domain/netFixtures";
import type { ProjectFiles } from "./projectFiles";
import { slugify } from "./workflowStore";

/**
 * Freeze & Mock Network over the tab's own CDP session. Recording reads XHR/fetch responses as they
 * finish (Network.getResponseBody); mocking pauses XHR/fetch requests (Fetch domain) and fulfils them
 * from the fixture. Documents, scripts and styles always come from the real dev server, so code edits
 * still show up while the data stays frozen.
 */

const API_TYPES = new Set(["XHR", "Fetch"]);
const REL_DIR = ".agent-browser/fixtures";

export interface FixtureEntryInfo { name: string; slug: string; entries: number; createdAt: number; scope: "project" | "user" }

/** Fixtures live in `<project>/.agent-browser/fixtures/` (shareable, already scrubbed) or a private user folder. */
export class FixtureStore {
  constructor(private readonly project: ProjectFiles | null, private readonly userDirectory: string) {}

  private file(slug: string): string {
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/u.test(slug)) throw new Error("Invalid fixture name");
    return this.project ? this.project.resolve(`${REL_DIR}/${slug}.json`) : path.join(this.userDirectory, `${slug}.json`);
  }

  save(fx: Fixture): string {
    const slug = slugify(fx.name);
    const text = `${JSON.stringify(fx, null, 1)}\n`;
    if (this.project) this.project.write(`${REL_DIR}/${slug}.json`, text);
    else {
      fs.mkdirSync(this.userDirectory, { recursive: true, mode: 0o700 });
      fs.writeFileSync(this.file(slug), text, { mode: 0o600 });
      fs.chmodSync(this.file(slug), 0o600);
    }
    return slug;
  }

  load(nameOrSlug: string): Fixture {
    const file = this.file(slugify(nameOrSlug));
    let st: fs.Stats;
    try { st = fs.lstatSync(file); } catch { throw new Error(`No fixture called “${nameOrSlug}”. Record one first`); }
    if (!st.isFile() || st.size > 40 * 1024 * 1024) throw new Error("That fixture file cannot be read");
    return parseFixture(JSON.parse(fs.readFileSync(file, "utf8")));
  }

  list(): FixtureEntryInfo[] {
    let dir: string;
    try { dir = this.project ? this.project.resolve(REL_DIR) : this.userDirectory; } catch { return []; }
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).slice(0, 200); } catch { return []; }
    const out: FixtureEntryInfo[] = [];
    for (const f of names) {
      try {
        const fx = this.load(f.slice(0, -5));
        out.push({ name: fx.name, slug: f.slice(0, -5), entries: fx.entries.length, createdAt: fx.createdAt, scope: this.project ? "project" : "user" });
      } catch { /* unreadable fixtures are not listed */ }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
}

interface Pending { method: string; url: string; postData: string | null; status?: number; headers?: Record<string, unknown>; mimeType?: string }
type Listener = (event: unknown, method: string, params: Record<string, unknown>) => void;

class Recording {
  readonly fixture: Fixture;
  private readonly pending = new Map<string, Pending>();
  private readonly listener: Listener;
  private readonly inflight = new Set<Promise<void>>();

  constructor(private readonly contents: WebContents, name: string) {
    this.fixture = emptyFixture(name);
    this.listener = (_e, method, params) => this.onMessage(method, params);
    contents.debugger.on("message", this.listener);
  }

  private onMessage(method: string, p: Record<string, unknown>): void {
    const id = String(p.requestId ?? "");
    if (method === "Network.requestWillBeSent") {
      if (!API_TYPES.has(String(p.type ?? ""))) return;
      const req = p.request as { method: string; url: string; postData?: string };
      this.pending.set(id, { method: req.method, url: req.url, postData: req.postData ?? null });
    } else if (method === "Network.responseReceived") {
      const entry = this.pending.get(id);
      const res = p.response as { status: number; headers: Record<string, unknown>; mimeType: string } | undefined;
      if (entry && res) Object.assign(entry, { status: res.status, headers: res.headers, mimeType: res.mimeType });
    } else if (method === "Network.loadingFinished") {
      const entry = this.pending.get(id);
      if (!entry || entry.status === undefined) return;
      this.pending.delete(id);
      const job = this.contents.debugger.sendCommand("Network.getResponseBody", { requestId: id })
        .then((r: { body: string; base64Encoded: boolean }) => {
          addExchange(this.fixture, {
            method: entry.method, url: entry.url, postData: entry.postData, status: entry.status!, headers: entry.headers ?? {},
            mimeType: entry.mimeType ?? "", body: Buffer.from(r.body, r.base64Encoded ? "base64" : "utf8"),
          });
        }, () => { this.fixture.skipped.push(`${entry.method} ${entry.url.slice(0, 200)}: body not available`); })
        .finally(() => { this.inflight.delete(job); });
      this.inflight.add(job);
    } else if (method === "Network.loadingFailed") {
      this.pending.delete(id);
    }
  }

  async stop(): Promise<Fixture> {
    this.contents.debugger.removeListener("message", this.listener);
    await Promise.allSettled([...this.inflight]);
    return this.fixture;
  }
}

class Mocking {
  readonly replayer: FixtureReplayer;
  private readonly listener: Listener;

  constructor(private readonly contents: WebContents, readonly fixture: Fixture, readonly strict: boolean) {
    this.replayer = new FixtureReplayer(fixture);
    this.listener = (_e, method, params) => { if (method === "Fetch.requestPaused") void this.onPaused(params); };
  }

  async start(): Promise<void> {
    this.contents.debugger.on("message", this.listener);
    await this.contents.debugger.sendCommand("Fetch.enable", {
      patterns: [...API_TYPES].map((resourceType) => ({ urlPattern: "*", resourceType, requestStage: "Request" })),
    });
  }

  private async onPaused(p: Record<string, unknown>): Promise<void> {
    const dbg = this.contents.debugger;
    const requestId = String(p.requestId);
    const req = p.request as { method: string; url: string; postData?: string };
    try {
      const hit = this.replayer.match(req.method, req.url, req.postData ?? null);
      if (hit) {
        await dbg.sendCommand("Fetch.fulfillRequest", { requestId, responseCode: hit.status, responseHeaders: fulfillHeaders(hit), body: hit.body });
      } else if (this.strict) {
        await dbg.sendCommand("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" });
      } else {
        await dbg.sendCommand("Fetch.continueRequest", { requestId });
      }
    } catch {
      await dbg.sendCommand("Fetch.continueRequest", { requestId }).catch(() => undefined);
    }
  }

  async stop(): Promise<void> {
    this.contents.debugger.removeListener("message", this.listener);
    if (this.contents.debugger.isAttached()) await this.contents.debugger.sendCommand("Fetch.disable").catch(() => undefined);
  }
}

export interface NetStatus {
  recording: { name: string; entries: number } | null;
  mocking: { name: string; strict: boolean; hits: number; misses: string[] } | null;
}

/** One recorder and one mocker per tab. */
export class NetworkLab {
  private readonly recordings = new Map<string, Recording>();
  private readonly mocks = new Map<string, Mocking>();

  status(tabId: string): NetStatus {
    const r = this.recordings.get(tabId);
    const m = this.mocks.get(tabId);
    return {
      recording: r ? { name: r.fixture.name, entries: r.fixture.entries.length } : null,
      mocking: m ? { name: m.fixture.name, strict: m.strict, hits: m.replayer.hits, misses: m.replayer.misses.slice(-50) } : null,
    };
  }

  startRecording(tabId: string, contents: WebContents, name: string): NetStatus {
    if (this.recordings.has(tabId)) throw new Error("This tab is already recording");
    if (this.mocks.has(tabId)) throw new Error("Turn mocking off before recording: a recording of mocked traffic would be a copy of the fixture");
    if (!name.trim()) throw new Error("Name the fixture");
    this.recordings.set(tabId, new Recording(contents, name.trim()));
    return this.status(tabId);
  }

  async stopRecording(tabId: string, store: FixtureStore): Promise<{ slug: string; entries: number; skipped: string[] }> {
    const r = this.recordings.get(tabId);
    if (!r) throw new Error("This tab is not recording");
    this.recordings.delete(tabId);
    const fx = await r.stop();
    if (!fx.entries.length) throw new Error("Nothing was recorded: no XHR/fetch responses finished while recording");
    return { slug: store.save(fx), entries: fx.entries.length, skipped: fx.skipped.slice(0, 20) };
  }

  async mock(tabId: string, contents: WebContents, fixture: Fixture, strict: boolean): Promise<NetStatus> {
    if (this.recordings.has(tabId)) throw new Error("Stop recording before mocking");
    await this.unmock(tabId);
    const m = new Mocking(contents, fixture, strict);
    await m.start();
    this.mocks.set(tabId, m);
    return this.status(tabId);
  }

  async unmock(tabId: string): Promise<void> {
    const m = this.mocks.get(tabId);
    this.mocks.delete(tabId);
    await m?.stop();
  }

  /** Called when a tab closes. */
  async forget(tabId: string): Promise<void> {
    await this.recordings.get(tabId)?.stop().catch(() => undefined);
    this.recordings.delete(tabId);
    await this.unmock(tabId).catch(() => undefined);
  }
}

export const networkLab = new NetworkLab();

/** Set by flowIpc, which knows the open project. */
export const fixtureBridge: { store?: () => FixtureStore } = {};
