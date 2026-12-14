import { spawn } from "node:child_process";
import { redactBody } from "../domain/redact";
import type { BrowserState } from "../domain/browserState";
import type { WorkflowNode } from "../domain/workflow";
import { captureState } from "./browserState";
import { collectBugReport } from "./bugReport";
import { createCheckpoint } from "./gitCheckpoints";
import type { KnowledgeGraph } from "./knowledgeGraph";
import type { TabManager } from "./tabManager";
import { verifierFor } from "./verifier";
import { runVisualQa } from "./visualQa";
import { issuesMarkdown } from "../domain/visualQa";
import { ProjectFiles } from "./projectFiles";
import type { EngineDeps, StepResult } from "./workflowEngine";
import { chooseTarget, describeHttp, runHttp, type TargetNode } from "./workflowSteps";

export interface Approval { kind: "shell" | "http"; title: string; detail: string; envNames: string[] }

export interface RunnerContext {
  tabs: TabManager;
  tabId: string;
  projectDir: string | null;
  graph: KnowledgeGraph | null;
  /** Asks the person, in the app's own UI. Never answered by anything an agent can reach. */
  approve(request: Approval): Promise<boolean>;
  /** Pastes a prompt into the running agent's terminal. */
  dispatch(prompt: string): Promise<{ submitted: boolean }>;
  agentIds(): string[];
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  /** Saves the tab's state after each browser step (rewind points) and next to flow checkpoints. Absent for incognito tabs. */
  states?: { step(nodeId: string, state: BrowserState): void; checkpoint(checkpointId: string, state: BrowserState): void };
}

const STATEFUL = new Set(["browser.navigate", "browser.click", "browser.type", "browser.wait_settle"]);

async function tabState(c: RunnerContext): Promise<BrowserState | null> {
  try { return await captureState((await c.tabs.ready(c.tabId)).view.webContents, { dom: false }); } catch { return null; }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const fail = (error: string, extra: Partial<StepResult> = {}): StepResult => ({ ok: false, output: "", error, ...extra });
const ok = (output: string): StepResult => ({ ok: true, output });

async function settle(c: RunnerContext, signal: AbortSignal, maxMs = 10_000): Promise<boolean> {
  const loading = () => c.tabs.snapshot().tabs.find((t) => t.id === c.tabId)?.loading ?? false;
  const start = Date.now();
  await sleep(150);
  while (Date.now() - start < maxMs && !signal.aborted) {
    if (!loading()) { await sleep(350); if (!loading()) return true; }
    await sleep(100);
  }
  return !loading();
}

async function selectorBackendId(c: RunnerContext, selector: string): Promise<number | null> {
  try {
    const { view } = await c.tabs.ready(c.tabId);
    const dbg = view.webContents.debugger;
    const found = await dbg.sendCommand("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` }) as { result?: { objectId?: string } };
    if (!found.result?.objectId) return null;
    const node = await dbg.sendCommand("DOM.describeNode", { objectId: found.result.objectId }) as { node?: { backendNodeId?: number } };
    return node.node?.backendNodeId ?? null;
  } catch { return null; }
}

async function findTarget(c: RunnerContext, p: Record<string, string>): Promise<TargetNode | null> {
  const view = await c.tabs.agentView(c.tabId, { compactChrome: false, track: false });
  const nodes = (view.nodes ?? []).map((n) => ({ ref: n.ref, role: n.role, name: n.name, backendNodeId: n.backendNodeId }));
  return chooseTarget(nodes, { ref: p.ref, text: p.text, selectorBackendId: p.selector ? await selectorBackendId(c, p.selector) : null });
}

function runShell(command: string, cwd: string, signal: AbortSignal): Promise<StepResult> {
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", command], { cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let out = "";
    const take = (d: Buffer) => { out = (out + d.toString("utf8")).slice(-20_000); };
    child.stdout.on("data", take); child.stderr.on("data", take);
    const stop = () => { try { if (child.pid) process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ } };
    const timer = setTimeout(stop, 120_000);
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", (e) => { clearTimeout(timer); resolve(fail(e.message)); });
    child.on("close", (code) => {
      clearTimeout(timer);
      const text = redactBody(out.trim(), 4000) ?? "";
      resolve(code === 0 ? ok(text) : { ok: false, output: text, error: `Command exited with code ${code}` });
    });
  });
}

/** Turns workflow steps into real browser, agent, code, shell, HTTP and graph actions. */
export function createStepRunner(c: RunnerContext): EngineDeps & { runStep: EngineDeps["run"] } {
  const verifier = verifierFor(c.tabs);
  void verifier.mark(c.tabId).catch(() => undefined); // assert_clean judges what happens after the run starts

  const selfHealPrompt = async (p: Record<string, string>, why: string): Promise<string> => {
    const view = await c.tabs.agentView(c.tabId, { compactChrome: true, track: false });
    return `A recorded browser step could not find its element (${why}).\nWanted: ${p.text ? `“${p.text}”` : p.selector ?? "unknown"} (selector ${p.selector ?? "n/a"}).\n`
      + `Here is the page as it is now. Find the element that now plays that role, and tell me its @ref and a stable selector:\n\n${view.markdown.slice(0, 6000)}`;
  };

  const runner: EngineDeps & { runStep: EngineDeps["run"] } = {
    async run(node: WorkflowNode, p: Record<string, string>, signal: AbortSignal): Promise<StepResult> {
      const result = await runner.runStep(node, p, signal);
      if (result.ok && c.states && STATEFUL.has(`${node.kind}.${node.op}`)) {
        const state = await tabState(c);
        if (state) c.states.step(node.id, state);
      }
      return result;
    },
    async runStep(node: WorkflowNode, p: Record<string, string>, signal: AbortSignal): Promise<StepResult> {
      const key = `${node.kind}.${node.op}`;
      try {
        switch (key) {
          case "browser.navigate": {
            if (!/^https?:\/\//iu.test(p.url ?? "")) return fail("Only http and https URLs can be opened");
            await c.tabs.navigate(c.tabId, p.url!);
            await settle(c, signal);
            return ok(p.url!);
          }
          case "browser.wait_settle": return (await settle(c, signal)) ? ok("settled") : fail("The page did not settle");
          case "browser.agent_view": return ok((await c.tabs.agentView(c.tabId, { compactChrome: true, track: false })).markdown.slice(0, 8000));
          case "browser.click": case "browser.type": {
            const target = await findTarget(c, p);
            if (!target) return fail(`Could not find ${p.text ? `“${p.text}”` : p.selector ?? "the element"} on the page`, { healable: true });
            if (node.op === "click") {
              const r = await c.tabs.clickRef(c.tabId, target.ref);
              if (r.status === "clicked") return ok(`Clicked ${target.name || target.ref}`);
              if (r.status === "paused_for_human") return fail("This click needs your approval in the browser. Approve or deny it there, then run the flow again");
              return fail(r.reason ?? `Click ${r.status}`, { healable: r.status === "selector_not_found" });
            }
            const r = await c.tabs.actions.typeRef(c.tabId, target.ref, p.value ?? "", p.submit === "true");
            return r.status === "typed" || r.status === "clicked" ? ok(`Typed into ${target.name || target.ref}`) : fail(r.reason ?? `Type ${r.status}`, { healable: r.status === "selector_not_found" });
          }
          case "browser.assert_clean": {
            const r = await verifier.verify(c.tabId, { reload: false, clsWindowMs: 800 });
            return r.verdict === "PASS" ? ok(r.summary) : fail(r.summary, { output: r.reasons.join("\n") });
          }
          case "browser.visual_qa": {
            const { view } = await c.tabs.ready(c.tabId);
            const report = await runVisualQa(view.webContents, c.projectDir ? new ProjectFiles(c.projectDir) : null);
            const errors = report.issues.filter((i) => i.severity === "error").length;
            const allowed = Math.max(0, Number(p.maxErrors ?? "0") || 0);
            const text = issuesMarkdown(report.issues).slice(0, 8000);
            return errors <= allowed ? ok(text) : fail(`${errors} visual error${errors === 1 ? "" : "s"} (allowed ${allowed})`, { output: text });
          }
          case "code.verify_edit": {
            const r = await verifier.verify(c.tabId, { reload: true });
            return r.verdict === "PASS" ? ok(r.summary) : fail(r.summary, { output: r.reasons.join("\n") });
          }
          case "code.create_checkpoint": {
            if (!c.projectDir) return fail("Open a project first");
            const cp = await createCheckpoint(c.projectDir, p.label || "Flow checkpoint");
            const state = c.states ? await tabState(c) : null;
            if (state) c.states?.checkpoint(cp.id, state);
            return ok(`Saved restore point: ${cp.label}${state ? " (with browser state)" : ""}`);
          }
          case "agent.dispatch": {
            if (p.agent && !c.agentIds().includes(p.agent)) return fail(`No agent called “${p.agent}” is registered`);
            let prompt = p.prompt ?? "";
            if (prompt.includes("@bugpack")) prompt = prompt.replace(/@bugpack/gu, (await collectBugReport(c.tabs, c.tabId)).markdown.slice(0, 6000));
            if (!prompt.trim()) return fail("The prompt is empty");
            const r = await c.dispatch(prompt);
            return ok(r.submitted ? "Sent to the agent" : "Pasted into the agent's terminal (press Enter there to run it)");
          }
          case "agent.self_heal": {
            const r = await c.dispatch(await selfHealPrompt({ text: p.target ?? "" }, "asked for by the flow"));
            return ok(r.submitted ? "Asked the agent to find it" : "Pasted into the agent's terminal");
          }
          case "shell.run": {
            if (!c.projectDir) return fail("Open a project first: shell steps run in the project folder");
            if (!p.command?.trim()) return fail("There is no command to run");
            if (!(await c.approve({ kind: "shell", title: "Run this command?", detail: p.command, envNames: [] }))) return fail("You declined to run this command");
            return runShell(p.command, c.projectDir, signal);
          }
          case "http.request": {
            const d = describeHttp(p);
            const detail = `${d.method} ${d.url}${d.envNames.length ? `\nUses environment variables: ${d.envNames.join(", ")}` : ""}`;
            if (!(await c.approve({ kind: "http", title: "Send this request?", detail, envNames: d.envNames }))) return fail("You declined to send this request");
            return runHttp(p, { fetch: c.fetch, env: c.env }, signal);
          }
          case "graph.query": {
            if (!c.graph) return fail("Open a project to use its knowledge graph");
            const sub = c.graph.query({ q: p.q, nodeId: p.nodeId, hops: p.hops ? Number(p.hops) : 1, limit: 40 });
            return ok(sub.nodes.map((n) => `${n.type}: ${n.label}${n.path ? ` (${n.path}${n.line ? `:${n.line}` : ""})` : ""}`).join("\n") || "No matches");
          }
          default: return fail(`Unknown step ${key}`);
        }
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    },
    async heal(_node, p, error) {
      try {
        const r = await c.dispatch(await selfHealPrompt(p, error));
        return r.submitted ? "Asked your agent to find the new element" : "Pasted a self-heal request into the agent's terminal";
      } catch { return null; }
    },
  };
  return runner;
}
