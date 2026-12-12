/**
 * Loads Monaco from ui/vendor/monaco (copied from the monaco-editor package by `npm run vendor`). Nothing comes
 * from a CDN, so the editor works offline. It is loaded on first use, because it is large.
 */
let loading = null;

const WORKERS = { json: "json", css: "css", scss: "css", less: "css", html: "html", handlebars: "html", razor: "html", typescript: "ts", javascript: "ts" };

function addScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.append(s);
  });
}

function addStyle(href) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.append(link);
}

export function loadMonaco() {
  if (loading) return loading;
  loading = (async () => {
    window.MonacoEnvironment = {
      getWorkerUrl: (_id, label) => `./vendor/monaco/workers/${WORKERS[label] ?? "editor"}.worker.js`,
    };
    addStyle("./vendor/monaco/vs/editor/editor.main.css");
    await addScript("./vendor/monaco/vs/loader.js");
    const amd = window.require;
    amd.config({ paths: { vs: "./vendor/monaco/vs" } });
    await new Promise((resolve, reject) => amd(["vs/editor/editor.main"], resolve, reject));
    return window.monaco;
  })().catch((error) => { loading = null; throw error; });
  return loading;
}
