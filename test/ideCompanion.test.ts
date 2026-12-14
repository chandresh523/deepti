import { describe, expect, it } from "vitest";
import { devServers, editorUrl, nvimRemoteKeys, parseEditorStorage, parseLsofCwd, parseLsofListen, rankCandidates } from "../src/domain/ideCompanion";

const LSOF = ["p101", "cnode", "n127.0.0.1:5173", "n[::1]:5173", "p202", "cpostgres", "n127.0.0.1:5432", "p303", "cpython3.12", "n*:8000",
  "p404", "cElectron", "n127.0.0.1:3210", "p505", "cnode", "n10.0.0.5:4000", "p606", "cControlCe", "n*:7000"].join("\n");

describe("dev server discovery", () => {
  it("parses lsof and keeps local dev servers only", () => {
    const all = parseLsofListen(LSOF);
    expect(all).toHaveLength(6); // 5173 on IPv4 and IPv6 is one server
    expect(devServers(all).map((p) => `${p.command}:${p.port}`)).toEqual(["node:5173", "python3.12:8000"]);
  });
  it("parses cwd output", () => {
    expect(parseLsofCwd("p101\nfcwd\nn/Users/a/shop\np303\nn/Users/a/api")).toEqual(new Map([[101, "/Users/a/shop"], [303, "/Users/a/api"]]));
  });
});

describe("editor windows", () => {
  it("reads VS Code / Cursor storage.json", () => {
    const json = JSON.stringify({ windowsState: { lastActiveWindow: { folder: "file:///Users/a/my%20shop" }, openedWindows: [{ folder: "file:///Users/a/api" }, { folder: "vscode-remote://ssh/x" }, { folder: "file:///Users/a/my%20shop" }] } });
    expect(parseEditorStorage(json, "cursor")).toEqual([{ editor: "cursor", folder: "/Users/a/my shop" }, { editor: "cursor", folder: "/Users/a/api" }]);
    expect(parseEditorStorage("not json", "vscode")).toEqual([]);
  });
});

describe("rankCandidates", () => {
  it("puts the editor's project with a running server first", () => {
    const servers = [
      { pid: 1, command: "node", port: 5173, url: "http://localhost:5173", cwd: "/w/shop/web", root: "/w/shop" },
      { pid: 2, command: "python", port: 8000, url: "http://localhost:8000", cwd: "/w/other", root: "/w/other" },
    ];
    const ranked = rankCandidates(servers, [{ editor: "cursor", folder: "/w/shop" }, { editor: "vscode", folder: "/w/notes" }]);
    expect(ranked.map((c) => c.root)).toEqual(["/w/shop", "/w/other", "/w/notes"]);
    expect(ranked[0]).toMatchObject({ editor: "cursor", why: "open in Cursor with node on :5173" });
    expect(ranked[2]!.why).toMatch(/no dev server/);
  });
});

describe("opening files in the editor", () => {
  it("builds editor links with encoded paths", () => {
    expect(editorUrl("cursor", "/w/my shop/src/App.tsx", 12, 3)).toBe("cursor://file/w/my%20shop/src/App.tsx:12:3");
    expect(editorUrl("vscode", "/a.ts", 0)).toBe("vscode://file/a.ts:1:1");
    expect(editorUrl("nvim", "/a.ts", 1)).toBeNull();
  });
  it("escapes paths for Neovim's :e", () => {
    expect(nvimRemoteKeys("/w/my shop/a|b.ts", 7)).toBe(String.raw`<C-\><C-N>:e +7 /w/my\ shop/a\|b.ts<CR>`);
  });
});
