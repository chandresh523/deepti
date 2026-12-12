import { api } from "./state.js";

/**
 * Connects Monaco to the language servers the main process runs. When no server is installed, nothing here
 * registers and Monaco's built-in TS/JS/CSS/HTML/JSON support carries on unchanged.
 */
const SERVED = { ts: ["typescript", "javascript"], python: ["python"], css: ["css", "scss", "less"] };
const SEVERITY = (m, n) => ({ 1: m.MarkerSeverity.Error, 2: m.MarkerSeverity.Warning, 3: m.MarkerSeverity.Info, 4: m.MarkerSeverity.Hint }[n] ?? m.MarkerSeverity.Error);
const toPath = (uri) => uri.path.replace(/^\//u, "");

export function createLsp(monaco, onStatus) {
  const providers = new Map(); // server id -> disposables
  const versions = new Map(); // path -> version
  const timers = new Map();
  let statuses = [];

  const range = (r) => new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
  const pos = (p) => [p.lineNumber - 1, p.column - 1];

  function builtins(id, on) {
    const ns = monaco.languages.typescript ?? monaco.typescript;
    const css = monaco.languages.css ?? monaco.css;
    const off = { completionItems: false, hovers: false, definitions: false, diagnostics: false, documentSymbols: false, references: false, rename: false, documentHighlights: false, documentRangeFormattingEdits: false, signatureHelp: false, onTypeFormattingEdits: false, codeActions: false, inlayHints: false, selectionRanges: false, colors: false, foldingRanges: false, links: false, documentFormattingEdits: false };
    try {
      if (id === "ts" && ns) for (const d of [ns.typescriptDefaults, ns.javascriptDefaults]) d.setModeConfiguration(on ? { ...off, completionItems: true, hovers: true, definitions: true, diagnostics: true, documentSymbols: true, references: true, rename: true, documentHighlights: true, signatureHelp: true, codeActions: true, inlayHints: true } : { ...off, documentSymbols: true, documentHighlights: true });
      if (id === "css" && css) for (const d of [css.cssDefaults, css.scssDefaults, css.lessDefaults]) d.setModeConfiguration(on ? { ...off, completionItems: true, hovers: true, definitions: true, diagnostics: true, documentSymbols: true, references: true, rename: true, documentHighlights: true, colors: true, foldingRanges: true, selectionRanges: true, documentFormattingEdits: true, documentRangeFormattingEdits: true } : { ...off, documentSymbols: true, colors: true, foldingRanges: true });
    } catch { /* built-ins stay as they are */ }
  }

  function register(id) {
    const langs = SERVED[id];
    const live = [];
    for (const lang of langs) {
      live.push(monaco.languages.registerCompletionItemProvider(lang, {
        triggerCharacters: [".", "\"", "'", "/", "<", ":", "-", "@"],
        async provideCompletionItems(model, position) {
          const r = await api.lspRequest("completion", toPath(model.uri), ...pos(position)).catch(() => null);
          if (!r) return { suggestions: [] };
          const word = model.getWordUntilPosition(position);
          const fallback = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
          return {
            incomplete: r.incomplete,
            suggestions: r.items.map((i) => ({
              label: i.label, kind: i.kind - 1 in monaco.languages.CompletionItemKind ? i.kind - 1 : monaco.languages.CompletionItemKind.Text, detail: i.detail,
              documentation: i.documentation ? { value: i.documentation } : undefined, sortText: i.sortText, filterText: i.filterText,
              insertText: i.textEdit?.newText ?? i.insertText ?? i.label, range: i.textEdit?.range ? range(i.textEdit.range) : fallback,
              insertTextRules: i.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            })),
          };
        },
      }));
      live.push(monaco.languages.registerHoverProvider(lang, {
        async provideHover(model, position) {
          const r = await api.lspRequest("hover", toPath(model.uri), ...pos(position)).catch(() => null);
          return r ? { contents: [{ value: r.contents }], range: r.range ? range(r.range) : undefined } : null;
        },
      }));
      live.push(monaco.languages.registerDefinitionProvider(lang, {
        async provideDefinition(model, position) {
          const r = await api.lspRequest("definition", toPath(model.uri), ...pos(position)).catch(() => null);
          return (r ?? []).map((d) => ({ uri: monaco.Uri.file(`/${d.path}`), range: new monaco.Range(d.line + 1, d.character + 1, d.endLine + 1, d.endCharacter + 1) }));
        },
      }));
    }
    providers.set(id, live);
    builtins(id, false);
  }

  function unregister(id) {
    for (const d of providers.get(id) ?? []) d.dispose();
    providers.delete(id);
    builtins(id, true);
    for (const model of monaco.editor.getModels()) monaco.editor.setModelMarkers(model, `lsp-${id}`, []);
  }

  function applyStatus(list) {
    statuses = list;
    for (const s of list) {
      if (s.state === "ready" && !providers.has(s.id)) register(s.id);
      else if (s.state !== "ready" && providers.has(s.id)) unregister(s.id);
    }
    onStatus(list);
  }

  api.onLspStatus(applyStatus);
  api.onLspDiagnostics(({ path, server, diagnostics }) => {
    const model = monaco.editor.getModel(monaco.Uri.file(`/${path}`));
    if (!model) return;
    monaco.editor.setModelMarkers(model, `lsp-${server}`, diagnostics.map((d) => ({
      severity: SEVERITY(monaco, d.severity), message: d.message, source: d.source, code: d.code === undefined ? undefined : String(d.code),
      startLineNumber: d.range.start.line + 1, startColumn: d.range.start.character + 1, endLineNumber: d.range.end.line + 1, endColumn: d.range.end.character + 1,
    })));
  });

  return {
    statuses: () => statuses,
    refresh: () => api.lspStatus().then(applyStatus).catch(() => undefined),
    trust: () => api.lspTrustLocal().then(applyStatus).catch(() => undefined),
    async open(path, model) {
      versions.set(path, 1);
      const ok = await api.lspOpen(path, 1, model.getValue()).catch(() => false);
      if (ok) await this.refresh();
      else if (!statuses.length) await this.refresh();
    },
    change(path, model) {
      clearTimeout(timers.get(path));
      timers.set(path, setTimeout(() => {
        const v = (versions.get(path) ?? 1) + 1;
        versions.set(path, v);
        api.lspChange(path, v, model.getValue()).catch(() => undefined);
      }, 200));
    },
    close(path) {
      clearTimeout(timers.get(path));
      versions.delete(path);
      api.lspClose(path).catch(() => undefined);
    },
  };
}
