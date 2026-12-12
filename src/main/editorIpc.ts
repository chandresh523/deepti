import * as path from "node:path";
import { getCheckpointDiff } from "./gitCheckpoints";
import { LspManager, hasLocalBinary, SPECS } from "./lspManager";
import type { ProjectManager } from "./projectManager";
import { ProjectFiles } from "./projectFiles";
import type { TabManager } from "./tabManager";
import { infoFromSelector, resolveSource } from "./sourceResolver";
import { parseProbe, probeScript } from "./sourceProbe";
import { verifierFor } from "./verifier";
import { isLocalDevUrl } from "./vibePicker";

type Handle = <A extends unknown[]>(channel: string, fn: (manager: TabManager, ...args: A) => unknown) => void;

export interface EditorDeps {
  handle: Handle;
  send: (channel: string, payload?: unknown) => void;
  projects: ProjectManager;
  current: () => string | null;
}

const str = (v: unknown, max: number): string => {
  if (typeof v !== "string" || v.length > max) throw new Error("Invalid request");
  return v;
};
const int = (v: unknown, min = 0, max = 1_000_000): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("Invalid request");
  return Math.min(max, Math.max(min, Math.floor(v)));
};

/** IPC for the Code workspace. Everything is confined to the project folder the person opened (see ProjectFiles). */
export function registerEditorIpc(deps: EditorDeps): { dispose(): void; files(): ProjectFiles | null } {
  const { handle, send, projects } = deps;
  let files: ProjectFiles | null = null;
  const lsp = new LspManager({
    onDiagnostics: (rel, server, diagnostics) => send("lsp:diagnostics", { path: rel, server, diagnostics }),
    onStatus: (statuses) => send("lsp:status", statuses),
  });

  /** The open project's files, or an error. A project that was forgotten stops being accessible immediately. */
  async function project(): Promise<ProjectFiles> {
    const dir = deps.current();
    if (!dir || !projects.isKnown(dir)) throw new Error("Open a project first");
    const next = new ProjectFiles(dir);
    if (!files || files.root !== next.root) { files = next; await lsp.setProject(next); }
    return files as ProjectFiles;
  }

  handle("editor:files", async () => {
    const dir = deps.current();
    if (!dir || !projects.isKnown(dir)) return null; // polled by the Code pane: no project is a normal state, not an error
    const pf = await project();
    return { name: path.basename(pf.root), ...pf.list() };
  });
  handle("editor:read", async (_t, rel: unknown) => (await project()).read(rel));
  handle("editor:stat", async (_t, rel: unknown) => (await project()).stat(rel));
  handle("editor:write", async (_t, rel: unknown, content: unknown, mtime: unknown) =>
    (await project()).write(rel, content, typeof mtime === "number" ? mtime : undefined));
  handle("editor:search", async (_t, query: unknown, caseSensitive: unknown) =>
    (await project()).search(query, { caseSensitive: caseSensitive === true }));
  handle("editor:diff-files", async (_t, id: unknown) => { await project(); return getCheckpointDiff(deps.current()!, str(id, 40)); });
  handle("editor:diff-file", async (_t, id: unknown, file: unknown) => { await project(); return getCheckpointDiff(deps.current()!, str(id, 40), str(file, 1024)); });

  // ---- language servers ------------------------------------------------------------------------------
  handle("lsp:status", async () => { await project().catch(() => undefined); return lsp.statuses(); });
  handle("lsp:open", async (_t, rel: unknown, version: unknown, text: unknown) => {
    await project();
    return lsp.open(str(rel, 1024), int(version), str(text, 8 * 1024 * 1024));
  });
  handle("lsp:change", async (_t, rel: unknown, version: unknown, text: unknown) => {
    await project();
    lsp.change(str(rel, 1024), int(version), str(text, 8 * 1024 * 1024));
  });
  handle("lsp:close", async (_t, rel: unknown) => { await project(); lsp.close(str(rel, 1024)); });
  handle("lsp:request", async (_t, kind: unknown, rel: unknown, line: unknown, character: unknown) => {
    await project();
    if (kind !== "completion" && kind !== "hover" && kind !== "definition") throw new Error("Invalid request");
    return lsp.request(kind, str(rel, 1024), int(line), int(character));
  });
  handle("lsp:trust-local", async () => {
    const pf = await project();
    if (!SPECS.some((s) => hasLocalBinary(s.bins, pf.root))) return lsp.statuses();
    await lsp.trustLocal();
    return lsp.statuses();
  });

  // ---- click-to-source -------------------------------------------------------------------------------
  handle("source:locate", async (t, selector: unknown) => {
    const pf = await project();
    const sel = str(selector, 600).trim();
    if (!sel || sel.startsWith("(")) throw new Error("That finding does not point at one element");
    const id = t.snapshot().activeId;
    const tab = t.snapshot().tabs.find((x) => x.id === id);
    if (!id || !tab || !isLocalDevUrl(tab.url)) throw new Error("Open your project's local page (localhost) in the browser first");
    let probed: ReturnType<typeof parseProbe> = null;
    try {
      const { view } = await t.ready(id);
      const out = await view.webContents.debugger.sendCommand("Runtime.evaluate", { expression: probeScript(sel), returnByValue: true }) as { result?: { value?: unknown } };
      probed = parseProbe(out.result?.value);
    } catch { /* fall back to the selector alone */ }
    const info = probed?.info ?? infoFromSelector(sel);
    const location = resolveSource(pf, probed?.hints, info);
    return { location, found: probed !== null, selector: sel };
  });

  // ---- closed-loop verification (Studio bar) ---------------------------------------------------------
  handle("verify:run", async (t, reload: unknown) => {
    const id = t.snapshot().activeId;
    if (!id) throw new Error("No tab to check");
    return verifierFor(t).verify(id, { reload: reload !== false });
  });

  return {
    files: () => files,
    dispose: () => lsp.dispose(),
  };
}
