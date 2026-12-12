import { api, el, guarded } from "./state.js";

/** Read-only side-by-side / inline diff of one file in a checkpoint, rendered by Monaco's diff editor. */
export function createDiffView(monaco, host, onClose) {
  const bar = el("div", "ed-diff-bar");
  const title = el("span", "ed-diff-title");
  const mode = el("button", "ed-btn", "Inline");
  const close = el("button", "ed-btn", "Close diff");
  mode.type = "button"; close.type = "button";
  bar.append(title, mode, close);
  const area = el("div", "ed-diff-area");
  const note = el("p", "ed-fine ed-diff-note");
  host.append(bar, area, note);
  let editor = null;
  let models = [];
  let sideBySide = true;

  const dispose = () => { editor?.setModel(null); for (const m of models) m.dispose(); models = []; };
  mode.addEventListener("click", () => {
    sideBySide = !sideBySide;
    mode.textContent = sideBySide ? "Inline" : "Side by side";
    editor?.updateOptions({ renderSideBySide: sideBySide });
  });
  close.addEventListener("click", () => { dispose(); onClose(); });

  return {
    layout: () => editor?.layout(),
    async show(id, file, label) {
      const d = await guarded(() => api.editorDiffFile(id, file));
      if (!d) return false;
      editor ??= monaco.editor.createDiffEditor(area, {
        readOnly: true, originalEditable: false, renderSideBySide: sideBySide, automaticLayout: true, minimap: { enabled: false },
        scrollBeyondLastLine: false, renderOverviewRuler: false, fontSize: 12, ignoreTrimWhitespace: false,
      });
      dispose();
      const lang = monaco.editor.getModels().find((m) => m.uri.path === `/${file}`)?.getLanguageId()
        ?? monaco.languages.getLanguages().find((l) => (l.extensions ?? []).some((e) => file.toLowerCase().endsWith(e)))?.id ?? "plaintext";
      const tag = `${id}/${Date.now()}`;
      models = [
        monaco.editor.createModel(d.original, lang, monaco.Uri.parse(`inmemory://diff/${tag}/before/${file}`)),
        monaco.editor.createModel(d.modified, lang, monaco.Uri.parse(`inmemory://diff/${tag}/after/${file}`)),
      ];
      editor.setModel({ original: models[0], modified: models[1] });
      const verb = { A: "added", M: "changed", D: "deleted" }[d.status] ?? "changed";
      title.textContent = `${file} · ${verb}${label ? ` · ${label}` : ""}`;
      note.textContent = d.binary ? "Binary file: no text diff." : d.tooLarge ? "File is too large to diff here." : "";
      note.hidden = !note.textContent;
      return true;
    },
  };
}
