import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { ProjectFiles, isSkippedDir } from "../src/main/projectFiles";

describe("file index skips dependency and environment folders", () => {
  it("skips caches, egg-info and agent state by name", () => {
    for (const n of ["node_modules", ".git", "site-packages", "__pycache__", "foo.egg-info", ".claude-flow"]) expect(isSkippedDir(n, "/nonexistent/" + n)).toBe(true);
    expect(isSkippedDir("src", "/nonexistent/src")).toBe(false);
  });
  it("skips a virtualenv whatever it is called, but keeps real code", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pf-"));
    fs.mkdirSync(path.join(root, "venv-models", "lib"), { recursive: true });
    fs.writeFileSync(path.join(root, "venv-models", "pyvenv.cfg"), "home = /usr/bin");
    fs.writeFileSync(path.join(root, "venv-models", "lib", "dep.py"), "x = 1");
    fs.mkdirSync(path.join(root, "backend"));
    fs.writeFileSync(path.join(root, "backend", "app.py"), "def main(): pass");
    const { files } = new ProjectFiles(root).list(12, 500);
    expect(files).toEqual(["backend/app.py"]);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
