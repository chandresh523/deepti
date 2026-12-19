import { TabClaims } from "../domain/tabClaims";
import { verifierFor } from "./verifier";
import { graphBridge } from "./graphBridge";
import { fixtureBridge, networkLab } from "./networkMock";
import { isLocalDevUrl } from "./vibePicker";
import { flowBridge } from "./flowBridge";
import { collectBugReport } from "./bugReport";
import { tools } from "../mcp/tools";
import type { AgentStatus } from "./agentStatus";
import type { ScriptRunner } from "./scriptRunner";
import { parseShotOptions } from "../domain/clip";
import type { MouseCommand } from "./tabInput";
import { randomBytes, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import { parseCpuRate, parseMemoryBytes, parsePresetId, parseTabId } from "../domain/governor";
import { allowedHosts, CONTROL_HOST, CONTROL_PORT, TOKEN_DIR, TOKEN_PATH } from "../domain/control";
import type { TabManager } from "./tabManager";

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 100_000) {
        reject(new Error("Request body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        const parsed = JSON.parse(body);
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
  });
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

const TOOL_NAMES = new Set(tools.map((t) => t.name));

function tokenMatches(header: string | undefined, token: string): boolean {
  const supplied = Buffer.from((header ?? "").replace(/^Bearer /u, ""));
  const expected = Buffer.from(token);
  return supplied.length === expected.length
    && timingSafeEqual(supplied, expected);
}

/**
 * Loopback control surface for the MCP bridge.
 * Defences: exact Host match (DNS rebinding), no CORS, any request with an
 * Origin header is refused (so web pages cannot reach it), and a per-launch
 * bearer token stored in a 0600 file.
 * Approval of destructive actions is intentionally NOT exposed here.
 */
export function startControlServer(
  tabs: TabManager,
  onStatus: (message: string | null) => void,
  status: AgentStatus,
  scripts: ScriptRunner,
): { close(): void } {
  const token = randomBytes(32).toString("hex");
  const claims = new TabClaims();
  const hosts = allowedHosts();
  let bound = false;

  const server = http.createServer(async (req, res) => {
    if (!hosts.has(String(req.headers.host ?? "").toLowerCase())) {
      return send(res, 403, { error: "Loopback-only endpoint" });
    }
    if (req.headers.origin !== undefined) {
      return send(res, 403, { error: "Browser-origin requests are refused" });
    }
    if (!tokenMatches(req.headers.authorization, token)) {
      return send(res, 401, { error: "Missing or invalid token" });
    }
    const sessionHeader = String(req.headers["x-agent-session"] ?? "");
    const session = /^[a-f0-9]{8,32}$/u.test(sessionHeader) ? sessionHeader : null;
    const toolHeader = String(req.headers["x-agent-tool"] ?? "");
    const tool = TOOL_NAMES.has(toolHeader) ? toolHeader : null;
    if (req.url !== "/health" && !req.url?.startsWith("/agent/")) {
      const token = status.begin(session, tool);
      res.on("close", () => status.end(token));
    }
    try {
      const url = new URL(req.url ?? "/", `http://${CONTROL_HOST}`);
      if (req.method === "POST" && url.pathname.startsWith("/agent/")) {
        if (!session) return send(res, 400, { error: "x-agent-session required" });
        if (url.pathname === "/agent/bye") { claims.release(session); status.bye(session); }
        else if (url.pathname === "/agent/tab") {
          const snap = tabs.snapshot();
          let id = claims.resolve(session, snap.activeId, snap.tabs.filter((t) => !t.background).map((t) => t.id));
          if (!id) { id = (await tabs.createTab("")).id; claims.claim(session, id); }
          return send(res, 200, { id });
        }
        else if (url.pathname === "/agent/hello" || url.pathname === "/agent/heartbeat") {
          const body = await readJson(req).catch(() => ({} as Record<string, unknown>));
          const client = typeof body.client === "string" ? body.client.replace(/[^\w .-]/gu, "").slice(0, 40) : "";
          status.beat(session, client || undefined);
        } else return send(res, 404, { error: "Not found" });
        return send(res, 200, { status: "ok" });
      }
      const result = await route(tabs, scripts, req.method ?? "GET", url.pathname, req);
      if (result === undefined) return send(res, 404, { error: "Not found" });
      // Acting on a tab (or opening one) claims it, so another agent is steered elsewhere.
      const used = /^\/tabs\/([^/]+)\//u.exec(url.pathname)?.[1] ?? (req.method === "POST" && url.pathname === "/tabs" ? (result.body as { id?: string }).id : undefined);
      if (session && used && (result.status ?? 200) < 400) claims.claim(session, decodeURIComponent(used));
      send(res, result.status ?? 200, result.body);
    } catch (error) {
      send(res, 400, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error("Control server error:", error.message);
    onStatus(error.code === "EADDRINUSE"
      ? `MCP bridge offline: port ${CONTROL_PORT} is in use`
      : `MCP bridge offline: ${error.message}`);
  });
  // The token is published only after a successful bind, so a failed second
  // instance can never overwrite (or delete) the live instance's token.
  server.listen(CONTROL_PORT, CONTROL_HOST, () => {
    fs.mkdirSync(TOKEN_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(TOKEN_PATH, token, { mode: 0o600 });
    fs.chmodSync(TOKEN_PATH, 0o600);
    bound = true;
    onStatus(null);
  });
  return {
    close() {
      server.close();
      if (bound) fs.rmSync(TOKEN_PATH, { force: true });
    },
  };
}

type Result = { status?: number; body: unknown } | undefined;

/** Agent actions that drive the page. Refused while the person has the wheel. */
const AGENT_INPUT = new Set(["click", "type", "key", "mouse", "scroll", "navigate", "back", "forward", "reload", "script", "chaos", "rewind", "net-mock", "net-record", "handoff"]);

async function route(
  tabs: TabManager,
  scripts: ScriptRunner,
  method: string,
  pathname: string,
  req: http.IncomingMessage,
): Promise<Result> {
  if (method === "GET" && pathname === "/health") return { body: { status: "ok" } };
  if (method === "GET" && pathname === "/tabs") return { body: tabs.snapshot() };
  if (method === "POST" && pathname === "/tabs") {
    const body = await readJson(req);
    const url = typeof body.url === "string" ? body.url : "";
    return { status: 201, body: await tabs.createTab(url, { incognito: body.incognito === true }) };
  }
  if (method === "POST" && (pathname === "/graph/query" || pathname === "/graph/note")) {
    const body = await readJson(req);
    const fn = pathname === "/graph/query" ? graphBridge.query : graphBridge.note;
    if (!fn) throw new Error("The knowledge graph is not ready yet");
    return { body: await fn(body) };
  }
  if (method === "GET" && pathname === "/app-memory") {
    if (!flowBridge.memory) throw new Error("Open a project in Deepti's Studio first");
    return { body: await flowBridge.memory() };
  }
  if (pathname === "/verify/watch") {
    const v = flowBridge.verifier;
    if (!v) throw new Error("Open a project in Studio first");
    if (method === "POST") {
      const body = await readJson(req);
      if (body.enable === false) v.disable(); else if (body.enable === true) v.enable();
      if (body.runNow === true) await v.flush(Array.isArray(body.files) ? body.files.filter((f): f is string => typeof f === "string").slice(0, 50) : undefined);
    }
    const { feedbackMarkdown } = await import("../domain/affectedFlows");
    const recent = v.recent(10);
    return { body: { ...v.status(), recent: recent.map((r) => ({ ...r, feedback: feedbackMarkdown(r) })) } };
  }
  if (method === "GET" && pathname === "/net-fixtures") {
    if (!fixtureBridge.store) throw new Error("Fixtures are not ready yet");
    return { body: { fixtures: fixtureBridge.store().list() } };
  }
  const match = /^\/tabs\/([^/]+)\/([a-z-]+)$/u.exec(pathname);
  if (!match) return undefined;
  const id = parseTabId(match[1]);
  const action = match[2];
  const key = `${method} ${action}`;
  const ok = { body: { status: "ok" } };
  if (method === "POST" && AGENT_INPUT.has(action) && tabs.inHandoff(id)) {
    return { status: 409, body: { error: "The person has the wheel on this tab. Wait for browser_request_handoff to return" } };
  }

  switch (key) {
    case "GET agent-view": {
      const q = new URL(req.url ?? "", "http://x").searchParams;
      return { body: await tabs.agentView(id, {
        diff: q.get("diff") === "1", compactChrome: q.get("compactChrome") === "1", track: q.get("track") !== "0",
      }) };
    }
    case "GET chess-board": return { body: await tabs.actions.chessBoard(id) };
    case "GET screenshot": {
      const q = new URL(req.url ?? "", "http://x").searchParams;
      const ref = q.get("ref") ?? undefined;
      if (ref !== undefined && !/^@[^ ]+-[1-9]\d*$/u.test(ref)) throw new Error("Invalid ref");
      const opts = parseShotOptions({ format: q.get("format"), quality: q.get("quality"), clip: q.get("clip") });
      return { body: await tabs.actions.screenshot(id, Number(q.get("frames") ?? 1), Number(q.get("intervalMs") ?? 250), opts, ref) };
    }
    case "GET console": return { body: { records: tabs.getConsole(id) } };
    case "GET network-errors": return { body: { records: tabs.getNetworkErrors(id) } };
    case "GET bugpack": return { body: { bugpack: tabs.getLatestBugpack(id) } };
    case "POST script": {
      const body = await readJson(req);
      return { body: await scripts.run(id, body.script, body.timeoutMs) };
    }
    case "GET script-output": return { body: await scripts.output(id) };
    case "POST script-stop": return { body: await scripts.stop(id) };
    case "GET bugpack-report": {
      const q = new URL(req.url ?? "", "http://x").searchParams;
      const out = await collectBugReport(tabs, id, { profile: q.get("profile") !== "0" });
      return { body: q.get("format") === "json" ? out.report : { markdown: out.markdown } };
    }
    case "GET rendering-profile": {
      const q = new URL(req.url ?? "", "http://x").searchParams;
      return { body: await tabs.actions.profileRendering(id, Number(q.get("durationMs") ?? 2000)) };
    }
    case "GET dom-complexity": return { body: await tabs.actions.analyzeDomComplexity(id) };
    case "POST verify": {
      const body = await readJson(req);
      return { body: await verifierFor(tabs).verify(id, { reload: body.reload !== false, quietMs: body.quietMs as number | undefined, maxWaitMs: body.maxWaitMs as number | undefined }) };
    }
    case "GET visual-qa": {
      const tab = tabs.snapshot().tabs.find((t) => t.id === id);
      const { runVisualQa } = await import("./visualQa");
      const { issuesMarkdown } = await import("../domain/visualQa");
      const report = await runVisualQa((await tabs.ready(id)).view.webContents, tab && !tab.incognito && isLocalDevUrl(tab.url) ? flowBridge.files?.() ?? null : null);
      return { body: { ...report, markdown: issuesMarkdown(report.issues) } };
    }
    case "POST repro": {
      const body = await readJson(req);
      if (!flowBridge.exportRepro) throw new Error("Not ready yet");
      const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.slice(0, 120) : undefined);
      const r = await flowBridge.exportRepro(tabs, id, { title: str(body.title), flow: str(body.flow), fixture: str(body.fixture) });
      return { body: { file: r.file, command: r.command, expect: r.bundle.expect, flowSteps: r.bundle.flow.nodes.length, fixture: r.bundle.fixture?.name ?? null } };
    }
    case "POST handoff": {
      const body = await readJson(req);
      return { body: await tabs.requestHandoff(id, body.reason, body.waitMs) };
    }
    case "GET human-needed": return { body: { needed: await tabs.humanNeeded(id) } };
    case "GET net-status": return { body: networkLab.status(id) };
    case "POST net-record": {
      const body = await readJson(req);
      const contents = await devTab(tabs, id);
      if (body.action === "start") return { body: networkLab.startRecording(id, contents, typeof body.name === "string" ? body.name.slice(0, 80) : "") };
      if (body.action === "stop") {
        if (!fixtureBridge.store) throw new Error("Fixtures are not ready yet");
        return { body: await networkLab.stopRecording(id, fixtureBridge.store()) };
      }
      throw new Error("action must be start or stop");
    }
    case "POST net-mock": {
      const body = await readJson(req);
      const contents = await devTab(tabs, id);
      if (body.fixture === null || body.fixture === undefined || body.fixture === "") { await networkLab.unmock(id); return { body: networkLab.status(id) }; }
      if (typeof body.fixture !== "string" || !fixtureBridge.store) throw new Error("fixture must be a fixture name");
      return { body: await networkLab.mock(id, contents, fixtureBridge.store().load(body.fixture.slice(0, 80)), body.strict === true) };
    }
    case "POST rewind": {
      const body = await readJson(req);
      const contents = await devTab(tabs, id);
      if (typeof body.flow !== "string" || typeof body.step !== "string") throw new Error("flow and step are required");
      if (!flowBridge.rewind) throw new Error("Flows are not ready yet");
      return { body: await flowBridge.rewind(contents, body.flow.slice(0, 120), body.step.slice(0, 40)) };
    }
    case "POST navigate": {
      const body = await readJson(req);
      if (typeof body.url !== "string") throw new Error("url must be a string");
      return { body: await tabs.navigate(id, body.url) };
    }
    case "POST preset": {
      const body = await readJson(req);
      return { body: await tabs.applyPreset(id, parsePresetId(body.preset)) };
    }
    case "POST cpu": {
      const body = await readJson(req);
      await tabs.setCpuLimit(id, parseCpuRate(body.rate));
      return ok;
    }
    case "POST memory": {
      const body = await readJson(req);
      await tabs.setMemoryLimit(id, parseMemoryBytes(body.bytes));
      return ok;
    }
    case "POST hibernate": await tabs.hibernate(id); return ok;
    case "POST restore": await tabs.restore(id); return ok;
    case "POST activate": await tabs.activate(id); return ok;
    case "POST close": await tabs.close(id); return ok;
    case "POST resume": await tabs.resume(id); return ok;
    case "POST reload": await tabs.reload(id); return ok;
    case "POST back": return { body: { moved: await tabs.goBack(id) } };
    case "POST forward": return { body: { moved: await tabs.goForward(id) } };
    case "POST heap": return { body: await tabs.actions.dumpHeap(id) };
    case "POST chaos": return { body: await tabs.actions.runChaosFuzz(id) };
    case "POST repaint": {
      const body = await readJson(req);
      await tabs.setRepaintHeatmap(id, body.enabled === true);
      return ok;
    }
    case "POST type": {
      const body = await readJson(req);
      if (typeof body.ref !== "string" || typeof body.text !== "string" || body.text.length > 5000) {
        throw new Error("ref and text (max 5000 chars) are required");
      }
      return { body: await tabs.actions.typeRef(id, body.ref, body.text, body.submit === true) };
    }
    case "POST key": {
      const body = await readJson(req);
      if (typeof body.key !== "string") throw new Error("key must be a string");
      return { body: await tabs.actions.pressKey(id, body.key) };
    }
    case "POST mouse": {
      const b = await readJson(req);
      const actions = ["click", "double_click", "move", "down", "up", "drag"];
      if (typeof b.action !== "string" || !actions.includes(b.action)
        || typeof b.x !== "number" || typeof b.y !== "number") {
        throw new Error("action (click|double_click|move|down|up|drag), x and y are required");
      }
      return { body: await tabs.actions.mouse(id, {
        action: b.action as MouseCommand["action"], x: b.x, y: b.y,
        toX: typeof b.toX === "number" ? b.toX : undefined,
        toY: typeof b.toY === "number" ? b.toY : undefined,
        steps: typeof b.steps === "number" ? b.steps : undefined,
        holdMs: typeof b.holdMs === "number" ? b.holdMs : undefined,
        button: b.button === "right" ? "right" : "left",
      }) };
    }
    case "POST scroll": {
      const body = await readJson(req);
      if (typeof body.dy !== "number" || !Number.isFinite(body.dy)) throw new Error("dy must be a number");
      return { body: await tabs.actions.scroll(id, body.dy) };
    }
    case "POST click": {
      const body = await readJson(req);
      if (typeof body.ref !== "string") throw new Error("ref must be a string");
      return { body: await tabs.clickRef(id, body.ref) };
    }
    default: return undefined;
  }
}

/**
 * Agent-reachable network and state tools only work on the project's own local dev page, never on the
 * person's other signed-in sites and never in private tabs.
 */
async function devTab(tabs: TabManager, id: string): Promise<import("electron").WebContents> {
  const tab = tabs.snapshot().tabs.find((t) => t.id === id);
  if (!tab) throw new Error("Tab not found");
  if (tab.incognito) throw new Error("Not available in private tabs");
  if (!isLocalDevUrl(tab.url)) throw new Error("Only available on your local dev page (localhost)");
  return (await tabs.ready(id)).view.webContents;
}
