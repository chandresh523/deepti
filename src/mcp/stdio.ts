import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as readline from "node:readline";
import { resolveBridgeConfig } from "../domain/control";
import { asciiBoard, bestMove, BoardInfo, parseMove, piecesToFen, squareCenter } from "./chess";
import { handleRequest, JsonRpcRequest, response } from "./protocol";

const SESSION_ID = randomBytes(8).toString("hex");
const toolContext = new AsyncLocalStorage<string>();
const bridge = resolveBridgeConfig();
const controlBase = bridge.baseUrl;

function readToken(): string {
  try {
    return fs.readFileSync(bridge.tokenPath, "utf8").trim();
  } catch {
    throw new Error(`Deepti is not running (no control token at ${bridge.tokenPath})`);
  }
}

async function requestControl(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<unknown> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${readToken()}`,
    "x-agent-session": SESSION_ID,
  };
  const tool = toolContext.getStore();
  if (tool) headers["x-agent-tool"] = tool;
  if (body !== undefined) headers["content-type"] = "application/json";
  let result: Response;
  try {
    result = await fetch(`${controlBase}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error(`Deepti is not reachable at ${controlBase}`);
  }
  const json = await result.json().catch(() => ({})) as { error?: string };
  if (!result.ok) {
    throw new Error(json.error ?? `Browser control returned ${result.status}`);
  }
  return json;
}

async function resolveTab(params: Record<string, unknown>): Promise<string> {
  if (typeof params.tabId === "string") return params.tabId;
  const snapshot = await requestControl("GET", "/tabs") as {
    tabs: Array<{ id: string }>;
    activeId: string | null;
  };
  const id = snapshot.activeId ?? snapshot.tabs[0]?.id;
  if (!id) throw new Error("No browser tabs are open");
  return id;
}

function limited(result: unknown, limit: unknown, max: number): unknown {
  const records = (result as { records: unknown[] }).records;
  const n = typeof limit === "number" ? Math.min(max, Math.max(1, limit)) : 100;
  return { records: records.slice(-n) };
}

async function callToolInner(
  name: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (name === "browser_list_tabs") return requestControl("GET", "/tabs");
  if (name === "browser_create_tab") {
    return requestControl("POST", "/tabs", { url: params.url ?? "", incognito: params.incognito === true });
  }
  if (name === "app_memory") return requestControl("GET", "/app-memory");
  if (name === "verify_watch") {
    const body = params.enable === undefined && params.runNow === undefined ? undefined : { enable: params.enable, runNow: params.runNow, files: params.files };
    return body ? requestControl("POST", "/verify/watch", body) : requestControl("GET", "/verify/watch");
  }
  const id = encodeURIComponent(await resolveTab(params));
  const base = `/tabs/${id}`;

  switch (name) {
    case "browser_navigate_tab":
      return requestControl("POST", `${base}/navigate`, { url: params.url });
    case "browser_get_agent_view":
      return requestControl("GET", `${base}/agent-view?diff=${params.diff === true ? 1 : 0}&compactChrome=${params.compactChrome === true ? 1 : 0}`);
    case "browser_inspect_console":
      return limited(await requestControl("GET", `${base}/console`), params.limit, 500);
    case "browser_get_network_errors":
    case "browser_intercept_network_error":
      return limited(
        await requestControl("GET", `${base}/network-errors`),
        params.limit,
        300,
      );
    case "browser_type":
      return requestControl("POST", `${base}/type`, {
        ref: params.ref, text: params.text, submit: params.submit === true,
      });
    case "browser_press_key":
      return requestControl("POST", `${base}/key`, { key: params.key });
    case "chess_read_board": {
      const board = await requestControl("GET", `${base}/chess-board`) as BoardInfo & { site: string };
      const turn = params.turn === "b" || params.turn === "w" ? params.turn : board.orientation === "white" ? "w" : "b";
      return {
        site: board.site, youPlay: board.orientation, sideToMove: turn,
        fen: piecesToFen(board.pieces, turn), board: asciiBoard(board.pieces),
        note: "Castling rights are inferred from piece positions and en passant is not tracked.",
      };
    }
    case "chess_best_move": {
      let fen = typeof params.fen === "string" ? params.fen : "";
      if (!fen) {
        const board = await requestControl("GET", `${base}/chess-board`) as BoardInfo;
        const turn = params.turn === "b" || params.turn === "w" ? params.turn : board.orientation === "white" ? "w" : "b";
        fen = piecesToFen(board.pieces, turn);
      }
      const result = await bestMove(fen, Number(params.movetimeMs ?? 1000), Number(params.level ?? 20));
      return { fen, ...result };
    }
    case "chess_play_move": {
      const move = parseMove(String(params.move ?? ""));
      const board = await requestControl("GET", `${base}/chess-board`) as BoardInfo;
      const from = squareCenter(board, move.from);
      const to = squareCenter(board, move.to);
      await requestControl("POST", `${base}/mouse`, { action: "click", ...from });
      await new Promise((r) => setTimeout(r, 120));
      await requestControl("POST", `${base}/mouse`, { action: "click", ...to });
      return {
        status: "clicked", move: params.move,
        note: move.promotion ? "Promotion: a piece chooser may be showing; take a screenshot and click the piece." : "Take a screenshot to confirm the move registered.",
      };
    }
    case "browser_run_script":
      return requestControl("POST", `${base}/script`, { script: params.script, timeoutMs: params.timeoutMs });
    case "browser_script_output":
      return requestControl("GET", `${base}/script-output`);
    case "browser_stop_script":
      return requestControl("POST", `${base}/script-stop`);
    case "browser_export_bugpack":
      return requestControl("GET", `${base}/bugpack-report?format=${params.format === "json" ? "json" : "markdown"}&profile=${params.includeProfile === false ? 0 : 1}`);
    case "browser_profile_rendering":
      return requestControl("GET", `${base}/rendering-profile?durationMs=${Number(params.durationMs ?? 2000)}`);
    case "browser_screenshot":
    {
      const q = new URLSearchParams({ frames: String(Number(params.frames ?? 1)), intervalMs: String(Number(params.intervalMs ?? 250)) });
      if (params.format === "png" || params.format === "jpeg") q.set("format", params.format);
      if (typeof params.quality === "number") q.set("quality", String(params.quality));
      if (typeof params.ref === "string") q.set("ref", params.ref);
      const c = params.clip as { x?: number; y?: number; width?: number; height?: number } | undefined;
      if (c) q.set("clip", [c.x, c.y, c.width, c.height].join(","));
      return requestControl("GET", `${base}/screenshot?${q}`);
    }
    case "browser_mouse": {
      const { tabId: _tab, ...rest } = params;
      return requestControl("POST", `${base}/mouse`, rest);
    }
    case "browser_scroll":
      return requestControl("POST", `${base}/scroll`, { dy: params.dy });
    case "browser_find_elements": {
      const view = await requestControl("GET", `${base}/agent-view?track=0`) as {
        nodes: Array<{ ref: string; role: string; name: string }>;
      };
      const q = String(params.query ?? "").toLowerCase();
      const role = typeof params.role === "string" ? params.role.toLowerCase() : null;
      const max = typeof params.limit === "number" ? Math.min(50, Math.max(1, params.limit)) : 15;
      const matches = view.nodes
        .filter((n) => n.ref.startsWith("@") && (!role || n.role === role)
          && `${n.name} ${n.role}`.toLowerCase().includes(q))
        .slice(0, max)
        .map((n) => ({ ref: n.ref, role: n.role, name: n.name }));
      return { matches, total: matches.length };
    }
    case "browser_click_selector":
      return requestControl("POST", `${base}/click`, { ref: params.ref });
    case "browser_get_latest_bugpack":
      return requestControl("GET", `${base}/bugpack`);
    case "browser_set_cpu_throttle":
      return requestControl("POST", `${base}/cpu`, { rate: params.rate });
    case "browser_set_memory_limit":
      return requestControl("POST", `${base}/memory`, {
        bytes: typeof params.megabytes === "number"
          ? params.megabytes * 1024 * 1024
          : params.megabytes,
      });
    case "browser_set_preset":
      return requestControl("POST", `${base}/preset`, { preset: params.preset });
    case "browser_hibernate_tab":
      return requestControl("POST", `${base}/hibernate`);
    case "browser_restore_tab":
      await requestControl("POST", `${base}/restore`);
      return requestControl("POST", `${base}/activate`);
    case "browser_resume_tab":
      return requestControl("POST", `${base}/resume`);
    case "browser_close_tab":
      return requestControl("POST", `${base}/close`);
    case "browser_history":
      if (!["back", "forward", "reload"].includes(String(params.direction))) {
        throw new Error("direction must be back, forward, or reload");
      }
      return requestControl("POST", `${base}/${String(params.direction)}`);
    case "browser_run_chaos_fuzzer":
      return requestControl("POST", `${base}/chaos`);
    case "graph_query":
      return requestControl("POST", "/graph/query", { q: params.q, nodeId: params.nodeId, hops: params.hops, types: params.types, limit: params.limit });
    case "graph_add_research_note":
      return requestControl("POST", "/graph/note", { title: params.title, summary: params.summary, url: params.url, links: params.links, tags: params.tags });
    case "browser_request_handoff":
      return requestControl("POST", `${base}/handoff`, { reason: params.reason, waitMs: params.waitMs });
    case "browser_export_repro":
      return requestControl("POST", `${base}/repro`, { title: params.title, flow: params.flow, fixture: params.fixture });
    case "browser_visual_qa":
      return requestControl("GET", `${base}/visual-qa`);
    case "browser_network_record":
      return requestControl("POST", `${base}/net-record`, { action: params.action, name: params.name });
    case "browser_network_mock":
      return requestControl("POST", `${base}/net-mock`, { fixture: params.fixture ?? null, strict: params.strict === true });
    case "browser_network_status": {
      const [status, list] = await Promise.all([requestControl("GET", `${base}/net-status`), requestControl("GET", "/net-fixtures").catch(() => ({ fixtures: [] }))]);
      return { ...(status as object), ...(list as object) };
    }
    case "flow_rewind":
      return requestControl("POST", `${base}/rewind`, { flow: params.flow, step: params.step });
    case "browser_verify_edit":
      return requestControl("POST", `${base}/verify`, {
        reload: params.reload, quietMs: params.quietMs, maxWaitMs: params.maxWaitMs,
      });
    case "browser_analyze_dom_complexity":
      return requestControl("GET", `${base}/dom-complexity`);
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

const callTool = (name: string, args: Record<string, unknown>) =>
  toolContext.run(name, () => callToolInner(name, args));

/** Tells the browser this bridge is alive (powers the AGENT CONNECTED indicator). */
async function announce(path: "hello" | "heartbeat" | "bye", client?: string): Promise<void> {
  await requestControl("POST", `/agent/${path}`, client ? { client } : {}).catch(() => undefined);
}
let heartbeat: NodeJS.Timeout | null = null;
function startHeartbeat(client: string): void {
  void announce("hello", client);
  if (!heartbeat) heartbeat = setInterval(() => void announce("heartbeat", client), 5000);
}

const reader = readline.createInterface({ input: process.stdin, terminal: false });

reader.on("line", async (line) => {
  if (!line.trim()) return;
  try {
    const request = JSON.parse(line) as JsonRpcRequest;
    if (request.method === "initialize") {
      const info = (request.params as { clientInfo?: { name?: unknown } } | undefined)?.clientInfo;
      startHeartbeat(typeof info?.name === "string" ? info.name : "agent");
    }
    const reply = await handleRequest(request, callTool);
    if (reply) process.stdout.write(`${JSON.stringify(reply)}\n`);
  } catch (error) {
    process.stdout.write(`${JSON.stringify(response(null, undefined, {
      code: -32700,
      message: error instanceof Error ? error.message : "Parse error",
    }))}\n`);
  }
});

reader.on("close", () => {
  if (heartbeat) clearInterval(heartbeat);
  void Promise.race([announce("bye"), new Promise((r) => setTimeout(r, 500))]).finally(() => process.exit(0));
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (heartbeat) clearInterval(heartbeat);
    void Promise.race([announce("bye"), new Promise((r) => setTimeout(r, 500))]).finally(() => process.exit(0));
  });
}
