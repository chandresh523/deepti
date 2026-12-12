import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectFiles } from "../src/main/projectFiles";
import { infoFromSelector, mapToProject, resolveFromHints, resolveFromMatch, resolveSource } from "../src/main/sourceResolver";

let base: string; let root: string; let pf: ProjectFiles;
const put = (rel: string, text: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-src-")));
  root = path.join(base, "app"); fs.mkdirSync(root);
  put("src/App.jsx", "export function App() {\n  return (\n    <main>\n      <button className=\"buy primary\" id=\"buy-now\">Buy now</button>\n    </main>\n  );\n}\n");
  put("src/Card.vue", "<template>\n  <div class=\"card featured\">\n    <h2>Special offer today</h2>\n  </div>\n</template>\n");
  put("index.html", "<!doctype html>\n<body>\n<nav class=\"top-nav\"><a href=\"/\" class=\"logo\">Home</a></nav>\n</body>\n");
  fs.writeFileSync(path.join(base, "outside.jsx"), "<b id=\"leak\">x</b>");
  pf = new ProjectFiles(root);
});
afterEach(() => { fs.rmSync(base, { recursive: true, force: true }); });

describe("mapToProject", () => {
  it("maps absolute, relative, URL-style and bundler-style names to files that exist in the project", () => {
    expect(mapToProject(pf, path.join(root, "src/App.jsx"))).toBe("src/App.jsx");
    expect(mapToProject(pf, "src/App.jsx")).toBe("src/App.jsx");
    expect(mapToProject(pf, "/src/App.jsx?t=1712345")).toBe("src/App.jsx");
    expect(mapToProject(pf, "webpack://my-app/./src/App.jsx")).toBe("src/App.jsx");
    expect(mapToProject(pf, "webpack-internal:///(app-pages-browser)/./src/App.jsx")).toBe("src/App.jsx");
    expect(mapToProject(pf, `/@fs${path.join(root, "src/Card.vue")}`)).toBe("src/Card.vue");
    expect(mapToProject(pf, "/Users/someone-else/build/src/App.jsx")).toBe("src/App.jsx");
  });

  it("never maps outside the project, or to things that do not exist, or junk", () => {
    expect(mapToProject(pf, path.join(base, "outside.jsx"))).toBeNull();
    expect(mapToProject(pf, "../outside.jsx")).toBeNull();
    expect(mapToProject(pf, "/etc/passwd")).toBeNull();
    expect(mapToProject(pf, "src/Missing.jsx")).toBeNull();
    expect(mapToProject(pf, "src")).toBeNull();
    expect(mapToProject(pf, "a\0b")).toBeNull();
    expect(mapToProject(pf, 42)).toBeNull();
    expect(mapToProject(pf, "x".repeat(5000))).toBeNull();
  });
});

describe("resolveFromHints", () => {
  it("resolves React _debugSource to the exact file, line and column", () => {
    expect(resolveFromHints(pf, { react: { fileName: path.join(root, "src/App.jsx"), lineNumber: 4, columnNumber: 7 } }))
      .toEqual({ path: "src/App.jsx", line: 4, column: 7, via: "react", confidence: "exact" });
  });

  it("resolves a Vue __file to the file, and inspector data attributes to file and line", () => {
    expect(resolveFromHints(pf, { vue: "/src/Card.vue" })).toEqual({ path: "src/Card.vue", line: 1, column: 1, via: "vue", confidence: "file" });
    expect(resolveFromHints(pf, { attr: { file: "src/Card.vue", line: "3" } })).toMatchObject({ path: "src/Card.vue", line: 3, via: "attribute", confidence: "exact" });
  });

  it("prefers React over Vue over nothing, ignores hints that point outside, and survives garbage", () => {
    expect(resolveFromHints(pf, { react: { fileName: "/nowhere/else.jsx", lineNumber: 1 }, vue: "src/Card.vue" })?.via).toBe("vue");
    expect(resolveFromHints(pf, { react: { fileName: path.join(base, "outside.jsx"), lineNumber: 1 } })).toBeNull();
    expect(resolveFromHints(pf, { react: { fileName: path.join(root, "src/App.jsx"), lineNumber: -5, columnNumber: "x" } })).toMatchObject({ line: 1, column: 1 });
    expect(resolveFromHints(pf, { react: 5 as never, vue: {} as never, attr: [] as never })).toBeNull();
    expect(resolveFromHints(pf, null)).toBeNull();
  });
});

describe("selector and text matching", () => {
  it("parses the last compound of a selector", () => {
    expect(infoFromSelector("main > button.buy.primary:nth-of-type(2)")).toEqual({ tag: "button", id: "", classes: ["buy", "primary"], text: "" });
    expect(infoFromSelector("#hero")).toEqual({ tag: "", id: "hero", classes: [], text: "" });
    expect(infoFromSelector("div#app .card[data-x='1']")).toMatchObject({ classes: ["card"] });
    expect(infoFromSelector("")).toEqual({ tag: "", id: "", classes: [], text: "" });
  });

  it("finds the line by id first", () => {
    expect(resolveFromMatch(pf, { tag: "button", id: "buy-now", classes: [], text: "" })).toMatchObject({ path: "src/App.jsx", line: 4, via: "match", confidence: "exact" });
  });

  it("finds the line by classes plus text, across file types", () => {
    expect(resolveFromMatch(pf, { tag: "button", id: "", classes: ["buy", "primary"], text: "Buy now" })).toMatchObject({ path: "src/App.jsx", line: 4 });
    expect(resolveFromMatch(pf, { tag: "h2", id: "", classes: [], text: "Special offer today" })).toMatchObject({ path: "src/Card.vue", line: 3, confidence: "guess" });
    expect(resolveFromMatch(pf, { tag: "a", id: "", classes: ["logo"], text: "Home" })).toMatchObject({ path: "index.html", line: 3 });
  });

  it("returns nothing for weak or unknown matches, and never reads outside the project", () => {
    expect(resolveFromMatch(pf, { tag: "div", id: "", classes: [], text: "" })).toBeNull();
    expect(resolveFromMatch(pf, { tag: "div", id: "no-such-id", classes: ["nope"], text: "zzz" })).toBeNull();
    expect(resolveFromMatch(pf, { tag: "b", id: "leak", classes: [], text: "" })).toBeNull();
  });

  it("resolveSource prefers hints, then falls back to matching", () => {
    const info = { tag: "button", id: "buy-now", classes: [], text: "" };
    expect(resolveSource(pf, { vue: "src/Card.vue" }, info)?.path).toBe("src/Card.vue");
    expect(resolveSource(pf, null, info)?.path).toBe("src/App.jsx");
    expect(resolveSource(pf, { react: { fileName: "/gone.jsx" } }, info)?.via).toBe("match");
  });
});

describe("page probe", () => {
  it("reads a React fiber's _debugSource through owners, from the element's ancestors", async () => {
    const { probeScript, parseProbe } = await import("../src/main/sourceProbe");
    const owner = { _debugSource: { fileName: "/work/app/src/App.jsx", lineNumber: 4, columnNumber: 7 } };
    const fiber = { return: { return: null }, _debugOwner: owner };
    const parent: Record<string, unknown> = { localName: "main", id: "", classList: [], childNodes: [], textContent: "", parentElement: null, ["__reactFiber$abc"]: fiber };
    const el = { localName: "button", id: "buy-now", classList: ["buy", "primary"], childNodes: [{ nodeType: 3, textContent: " Buy  now " }], parentElement: parent, getAttribute: () => null };
    const script = probeScript("#buy-now");
    const run = new Function("document", `return ${script};`);
    const raw = run({ querySelector: (s: string) => (s === "#buy-now" ? el : null) }) as string;
    const parsed = parseProbe(raw)!;
    expect(parsed.info).toEqual({ tag: "button", id: "buy-now", classes: ["buy", "primary"], text: "Buy now" });
    expect(parsed.hints.react).toEqual({ fileName: "/work/app/src/App.jsx", lineNumber: 4, columnNumber: 7 });
    expect(resolveFromHints(pf, parsed.hints)).toMatchObject({ path: "src/App.jsx", line: 4, column: 7, via: "react" });
  });

  it("reads Vue, inspector attributes and Svelte metadata, and reports nothing for a missing element", async () => {
    const { probeScript, parseProbe } = await import("../src/main/sourceProbe");
    const mk = (extra: Record<string, unknown>, attrs: Record<string, string> = {}) => ({ localName: "div", id: "", classList: [], childNodes: [], textContent: "x", parentElement: null, getAttribute: (n: string) => attrs[n] ?? null, ...extra });
    const run = (el: unknown) => parseProbe((new Function("document", `return ${probeScript("div")};`))({ querySelector: () => el }) as string);
    expect(run(mk({ __vueParentComponent: { type: { __file: "/x/src/Card.vue" } } }))?.hints.vue).toBe("/x/src/Card.vue");
    expect(run(mk({}, { "data-v-inspector": "src/Card.vue:3:5" }))?.hints.attr).toEqual({ file: "src/Card.vue", line: "3" });
    expect(run(mk({ __svelte_meta: { loc: { file: "src/Card.vue", line: 2 } } }))?.hints.attr).toEqual({ file: "src/Card.vue", line: "3" });
    expect(run(null)).toBeNull();
    expect(new Function("document", `return ${probeScript('a"]);alert(1);//')};`)({ querySelector: () => { throw new Error("bad selector"); } })).toBe("null");
  });

  it("rejects malformed or hostile replies", async () => {
    const { parseProbe } = await import("../src/main/sourceProbe");
    for (const bad of [undefined, 5, "{", "null", "[]", JSON.stringify({ info: 4 }), "x".repeat(30000)]) expect(parseProbe(bad)).toBeNull();
    const odd = parseProbe(JSON.stringify({ info: { tag: 5, classes: [1, "a"], text: {} }, hints: { react: { fileName: 9 }, vue: 3, attr: { file: {} } } }))!;
    expect(odd.info).toEqual({ tag: "", id: "", classes: ["a"], text: "" });
    expect(odd.hints).toEqual({});
  });
});
