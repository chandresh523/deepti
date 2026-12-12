import { describe, expect, it } from "vitest";
import { findCycle, interpolate, looksLikeSecret, resolveEnv, scrub, topoOrder, validateWorkflow, type Workflow } from "../src/domain/workflow";
import { describeHttp, runHttp } from "../src/main/workflowSteps";
import { runWorkflow, type EngineDeps, type RunEvent } from "../src/main/workflowEngine";

const node = (id: string, kind = "browser", op = "wait_settle", params: Record<string, string> = {}) => ({ id, kind, op, label: id, params, x: 0, y: 0 });
const wf = (ids: string[], edges: Array<[string, string]>): Workflow => ({
  version: 1, name: "t", nodes: ids.map((i) => node(i)) as Workflow["nodes"], edges: edges.map(([from, to]) => ({ from, to })),
});

describe("validateWorkflow", () => {
  it("accepts a clean flow and fills defaults", () => {
    const v = validateWorkflow({ name: "  Checkout  ", nodes: [node("a", "browser", "navigate", { url: "http://localhost:3000" }), node("b")], edges: [{ from: "a", to: "b" }] });
    expect(v.ok).toBe(true);
    expect(v.workflow?.name).toBe("Checkout");
    expect(v.workflow?.nodes[0]?.params).toEqual({ url: "http://localhost:3000" });
  });

  it("rejects cycles cleanly, naming the loop", () => {
    const v = validateWorkflow(wf(["a", "b", "c"], [["a", "b"], ["b", "c"], ["c", "a"]]));
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toMatch(/loop: a → b → c → a/u);
    expect(findCycle(wf(["a", "b"], [["a", "b"]]))).toBeNull();
  });

  it("rejects bad ids, duplicates, unknown ops, dangling and self edges, and oversize flows", () => {
    const v = validateWorkflow({ nodes: [node("A B"), node("x"), node("x"), node("y", "shell", "format_disk")], edges: [{ from: "x", to: "ghost" }, { from: "x", to: "x" }] });
    expect(v.ok).toBe(false);
    expect(v.errors.length).toBeGreaterThanOrEqual(5);
    expect(validateWorkflow(null).ok).toBe(false);
    expect(validateWorkflow({ nodes: [], edges: [] }).ok).toBe(false);
    expect(validateWorkflow({ nodes: Array.from({ length: 61 }, (_, i) => node(`n${i}`)), edges: [] }).ok).toBe(false);
    expect(validateWorkflow({ nodes: [node("__proto__")], edges: [] }).ok).toBe(false);
    expect(validateWorkflow({ nodes: [{ ...node("a"), kind: "constructor", op: "x" }], edges: [] }).ok).toBe(false);
  });

  it("drops params an op does not take and refuses literal secrets", () => {
    const v = validateWorkflow({ nodes: [node("a", "http", "request", { url: "https://x.test", header: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456", evil: "1" })], edges: [] });
    expect(v.ok).toBe(false);
    expect(v.errors[0]).toMatch(/secret.*\$\{ENV_VAR\}/u);
    const ok = validateWorkflow({ nodes: [node("a", "http", "request", { url: "https://x.test", header: "Authorization: Bearer ${API_TOKEN}", evil: "1" })], edges: [] });
    expect(ok.ok).toBe(true);
    expect(ok.workflow?.nodes[0]?.params.evil).toBeUndefined();
  });

  it("recognises common credential shapes but not ordinary text", () => {
    for (const s of ["sk-abcdefghijklmnopqrstuvwx", "ghp_abcdefghijklmnopqrstuvwxyz1234", "AKIAABCDEFGHIJKLMNOP", "api_key=abcdef0123456789abcd"]) expect(looksLikeSecret(s), s).toBe(true);
    for (const s of ["Authorization: Bearer ${TOKEN}", "click the Buy button", "https://example.com/a?b=c", "token=${T}"]) expect(looksLikeSecret(s), s).toBe(false);
  });
});

describe("ordering and interpolation", () => {
  it("orders topologically, stably, and throws on loops", () => {
    expect(topoOrder(wf(["a", "b", "c", "d"], [["a", "c"], ["b", "c"], ["c", "d"]]))).toEqual(["a", "b", "c", "d"]);
    expect(topoOrder(wf(["a", "b", "c"], [["c", "a"], ["a", "b"]]))).toEqual(["c", "a", "b"]);
    expect(() => topoOrder(wf(["a", "b"], [["a", "b"], ["b", "a"]]))).toThrow(/loop/u);
  });

  it("fills {{prev.output}} and {{nodes.id.output}}; unknown references are empty, never evaluated", () => {
    const ctx = { prev: "P", outputs: { one: "1", "two-x": "2" } };
    expect(interpolate("a {{prev.output}} b {{ nodes.one.output }} c {{nodes.two-x.output}}", ctx)).toBe("a P b 1 c 2");
    expect(interpolate("{{nodes.ghost.output}}|{{nodes.__proto__.output}}|{{constructor}}|{{prev.output.x}}", ctx)).toBe("||{{constructor}}|{{prev.output.x}}");
  });

  it("resolves ${ENV} only for NAME-shaped tokens, reports missing, and scrubs values", () => {
    const env = { TOKEN: "s3cr3t-value", EMPTY: "" };
    const r = resolveEnv("Bearer ${TOKEN} ${MISSING} ${lower} $TOKEN ${EMPTY}", env);
    expect(r.text).toBe("Bearer s3cr3t-value  ${lower} $TOKEN ");
    expect(r.names.sort()).toEqual(["EMPTY", "MISSING", "TOKEN"]);
    expect(r.missing.sort()).toEqual(["EMPTY", "MISSING"]);
    expect(scrub("echoed s3cr3t-value back", env, r.names)).toBe("echoed ${TOKEN} back");
  });
});

describe("runWorkflow", () => {
  const deps = (fn: EngineDeps["run"]): EngineDeps => ({ run: fn });

  it("runs in dependency order, passing outputs along, and streams status", async () => {
    const seen: string[] = []; const events: RunEvent[] = [];
    const flow: Workflow = { version: 1, name: "t", nodes: [node("a", "shell", "run", { command: "echo A" }), node("b", "shell", "run", { command: "use {{prev.output}} and {{nodes.a.output}}" })] as Workflow["nodes"], edges: [{ from: "a", to: "b" }] };
    const r = await runWorkflow(flow, deps(async (n, p) => { seen.push(`${n.id}:${p.command}`); return { ok: true, output: n.id === "a" ? "hello" : "done" }; }), { onEvent: (e) => events.push(e) });
    expect(r.status).toBe("pass");
    expect(seen).toEqual(["a:echo A", "b:use hello and hello"]);
    const a = events.filter((e) => e.type === "node" && e.nodeId === "a").map((e) => (e as { status: string }).status);
    expect(a).toEqual(["idle", "running", "pass"]);
    expect(events.at(-1)).toEqual({ type: "done", status: "pass" });
  });

  it("stops at the first failure and marks the rest skipped", async () => {
    const r = await runWorkflow(wf(["a", "b", "c"], [["a", "b"], ["b", "c"]]), deps(async (n) => (n.id === "b" ? { ok: false, output: "", error: "boom" } : { ok: true, output: "x" })));
    expect(r.status).toBe("fail");
    expect(r.nodes.a?.status).toBe("pass");
    expect(r.nodes.b).toMatchObject({ status: "fail", error: "boom" });
    expect(r.nodes.c?.status).toBe("skipped");
    expect(r.error).toBe("b: boom");
  });

  it("turns a thrown error into a failed step", async () => {
    const r = await runWorkflow(wf(["a"], []), deps(async () => { throw new Error("kaput"); }));
    expect(r.nodes.a).toMatchObject({ status: "fail", error: "kaput" });
  });

  it("cancels mid-run: the running step is aborted, later steps never start", async () => {
    const ctl = new AbortController(); const started: string[] = [];
    const run = runWorkflow(wf(["a", "b", "c"], [["a", "b"], ["b", "c"]]), deps((n, _p, signal) => {
      started.push(n.id);
      return new Promise((resolve) => { if (n.id === "b") signal.addEventListener("abort", () => resolve({ ok: true, output: "late" })); else resolve({ ok: true, output: "x" }); });
    }), { signal: ctl.signal });
    await new Promise((r) => setTimeout(r, 30));
    ctl.abort();
    const r = await run;
    expect(r.status).toBe("cancelled");
    expect(started).toEqual(["a", "b"]);
    expect(r.nodes.b).toMatchObject({ status: "fail", error: "Cancelled" });
    expect(r.nodes.c?.status).toBe("skipped");
  });

  it("refuses an invalid flow instead of running part of it", async () => {
    let ran = 0;
    const r = await runWorkflow(wf(["a", "b"], [["a", "b"], ["b", "a"]]), deps(async () => { ran++; return { ok: true, output: "" }; }));
    expect(r.status).toBe("fail");
    expect(r.error).toMatch(/loop/u);
    expect(ran).toBe(0);
  });

  it("asks for self-heal only when the step opted in and the failure is healable", async () => {
    const heals: string[] = [];
    const d: EngineDeps = { run: async () => ({ ok: false, output: "", error: "not found", healable: true }), heal: async (n) => { heals.push(n.id); return "Asked the agent to find it"; } };
    const flow = (heal: string): Workflow => ({ version: 1, name: "t", nodes: [node("a", "browser", "click", heal ? { selector: "#x", heal } : { selector: "#x" })] as Workflow["nodes"], edges: [] });
    const withHeal = await runWorkflow(flow("agent"), d);
    expect(withHeal.nodes.a?.error).toMatch(/Asked the agent/u);
    await runWorkflow(flow(""), d);
    expect(heals).toEqual(["a"]);
  });
});

describe("HTTP step", () => {
  const okFetch = (body: string, status = 200, seen?: { url?: string; init?: RequestInit }) =>
    (async (url: URL | string, init?: RequestInit) => { if (seen) { seen.url = String(url); seen.init = init; } return new Response(body, { status }); }) as unknown as typeof fetch;

  it("reads secrets from the environment at run time and never returns them", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const env = { API_TOKEN: "tok_live_1234567890abcdef" };
    const r = await runHttp({ method: "post", url: "https://api.example.test/v1?x=1", header: "Authorization: Bearer ${API_TOKEN}", body: '{"t":"${API_TOKEN}"}' }, { fetch: okFetch("you sent tok_live_1234567890abcdef", 200, seen), env });
    expect((seen.init?.headers as Record<string, string>).Authorization).toBe("Bearer tok_live_1234567890abcdef");
    expect(seen.init?.body).toBe('{"t":"tok_live_1234567890abcdef"}');
    expect(r.ok).toBe(true);
    expect(r.output).not.toContain("tok_live_1234567890abcdef");
    expect(r.output).toContain("${API_TOKEN}");
  });

  it("fails clearly when a variable is missing, without calling out", async () => {
    let called = false;
    const r = await runHttp({ url: "https://x.test/${NOPE}" }, { fetch: (async () => { called = true; return new Response(""); }) as unknown as typeof fetch, env: {} });
    expect(r).toMatchObject({ ok: false, error: "Environment variable not set: NOPE" });
    expect(called).toBe(false);
  });

  it("scrubs secrets out of errors, flags HTTP failures, and refuses odd schemes and methods", async () => {
    const env = { K: "supersecretvalue99" };
    const boom = (async () => { throw new Error("connect failed for https://x.test/?k=supersecretvalue99"); }) as unknown as typeof fetch;
    expect((await runHttp({ url: "https://x.test/?k=${K}" }, { fetch: boom, env })).error).not.toContain("supersecretvalue99");
    expect(await runHttp({ url: "https://x.test" }, { fetch: okFetch("nope", 503), env })).toMatchObject({ ok: false, error: "HTTP 503" });
    expect((await runHttp({ url: "file:///etc/passwd" }, { fetch: okFetch(""), env })).ok).toBe(false);
    expect((await runHttp({ url: "https://x.test", method: "TRACE" }, { fetch: okFetch(""), env })).ok).toBe(false);
    expect((await runHttp({ url: "nonsense" }, { fetch: okFetch(""), env })).ok).toBe(false);
  });

  it("describes a step for approval without expanding any secret", () => {
    expect(describeHttp({ method: "post", url: "https://h.test/${P}", header: "X: ${A}", body: "${B}${A}" })).toEqual({ method: "POST", url: "https://h.test/${P}", envNames: ["P", "A", "B"] });
  });
});
