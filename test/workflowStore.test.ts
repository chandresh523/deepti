import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ProjectFiles } from "../src/main/projectFiles";
import { slugify, WorkflowStore } from "../src/main/workflowStore";

let base: string; let root: string; let home: string;
const flow = (name: string) => ({ version: 1, name, nodes: [{ id: "a", kind: "browser", op: "wait_settle", label: "w", params: {}, x: 1, y: 2 }], edges: [] });
beforeEach(() => { base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-wf-"))); root = path.join(base, "p"); home = path.join(base, "home"); fs.mkdirSync(root); });
afterEach(() => { fs.rmSync(base, { recursive: true, force: true }); });

describe("WorkflowStore", () => {
  it("saves into the project's .agent-browser/workflows, lists, loads and removes", () => {
    const s = new WorkflowStore(new ProjectFiles(root), home);
    const { slug } = s.save(flow("Checkout Flow!"));
    expect(slug).toBe("checkout-flow");
    expect(fs.existsSync(path.join(root, ".agent-browser/workflows/checkout-flow.json"))).toBe(true);
    expect(s.list()).toEqual([{ name: "Checkout Flow!", slug: "checkout-flow", scope: "project", steps: 1 }]);
    expect(s.load("checkout-flow").name).toBe("Checkout Flow!");
    s.remove("checkout-flow");
    expect(s.list()).toEqual([]);
  });

  it("falls back to a private folder when no project is open", () => {
    const s = new WorkflowStore(null, home);
    s.save(flow("Solo"));
    expect(fs.statSync(path.join(home, "solo.json")).mode & 0o777).toBe(0o600);
    expect(s.list()[0]).toMatchObject({ scope: "user", slug: "solo" });
  });

  it("refuses path tricks in names and keeps files inside the project, even through a symlinked folder", () => {
    const s = new WorkflowStore(new ProjectFiles(root), home);
    for (const bad of ["../x", "a/b", "", "A", ".hidden", "x".repeat(80)]) expect(() => s.load(bad), bad).toThrow();
    expect(slugify("../../etc/passwd")).toBe("etc-passwd");
    const outside = path.join(base, "outside"); fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(root, ".agent-browser"));
    expect(() => s.save(flow("Escape"))).toThrow();
    expect(fs.readdirSync(outside)).toEqual([]);
    expect(s.list()).toEqual([]);
  });

  it("rejects invalid, oversized or secret-bearing workflows and ignores damaged files", () => {
    const s = new WorkflowStore(new ProjectFiles(root), home);
    expect(() => s.save({ nodes: [], edges: [] })).toThrow();
    const leaky = flow("Leaky"); leaky.nodes = [{ id: "a", kind: "http", op: "request", label: "h", params: { url: "https://x.test", header: "Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789" }, x: 0, y: 0 }] as never;
    expect(() => s.save(leaky)).toThrow(/secret/u);
    fs.mkdirSync(path.join(root, ".agent-browser/workflows"), { recursive: true });
    fs.writeFileSync(path.join(root, ".agent-browser/workflows/broken.json"), "{nope");
    fs.writeFileSync(path.join(root, ".agent-browser/workflows/cyclic.json"), JSON.stringify({ ...flow("Cyc"), nodes: [flow("x").nodes[0], { ...flow("x").nodes[0], id: "b" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }] }));
    expect(s.list()).toEqual([]);
    expect(() => s.load("broken")).toThrow(/JSON/u);
    expect(() => s.load("cyclic")).toThrow(/not valid/u);
  });

  it("renaming a flow removes the old file", () => {
    const s = new WorkflowStore(new ProjectFiles(root), home);
    s.save(flow("First"));
    s.save(flow("Second"), "first");
    expect(s.list().map((e) => e.slug)).toEqual(["second"]);
  });
});
