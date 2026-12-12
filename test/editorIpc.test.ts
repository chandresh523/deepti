import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { languageFor, ProjectFileError, ProjectFiles } from "../src/main/projectFiles";

let base: string;
let root: string;
let outside: string;
const put = (rel: string, text = "x") => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const code = (fn: () => unknown): string | undefined => { try { fn(); } catch (e) { return e instanceof ProjectFileError ? e.code : `other:${String(e)}`; } return undefined; };

beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-files-")));
  root = path.join(base, "project"); outside = path.join(base, "outside");
  fs.mkdirSync(root); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.txt"), "TOP SECRET");
});
afterEach(() => { fs.rmSync(base, { recursive: true, force: true }); });

describe("path containment", () => {
  it("rejects .., absolute paths, drive letters, NUL and non-strings", () => {
    const pf = new ProjectFiles(root);
    for (const bad of ["../outside/secret.txt", "a/../../outside/secret.txt", "..", "/etc/passwd", "C:\\Windows\\win.ini", "a\0b", "", 42, null, "x".repeat(2000)]) {
      expect(code(() => pf.read(bad)), String(bad)).toBeDefined();
      expect(code(() => pf.write(bad, "x")), String(bad)).toBeDefined();
    }
    expect(code(() => pf.read("../outside/secret.txt"))).toBe("outside");
    expect(code(() => pf.read("/etc/passwd"))).toBe("outside");
    expect(fs.readFileSync(path.join(outside, "secret.txt"), "utf8")).toBe("TOP SECRET");
  });

  it("rejects a symlinked file that points outside, for reads and writes, and leaves the target untouched", () => {
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link.txt"));
    const pf = new ProjectFiles(root);
    expect(code(() => pf.read("link.txt"))).toBe("outside");
    expect(code(() => pf.write("link.txt", "pwned"))).toBe("outside");
    expect(fs.readFileSync(path.join(outside, "secret.txt"), "utf8")).toBe("TOP SECRET");
  });

  it("rejects a symlinked directory that points outside, including for files that do not exist yet", () => {
    fs.symlinkSync(outside, path.join(root, "escape"));
    const pf = new ProjectFiles(root);
    expect(code(() => pf.read("escape/secret.txt"))).toBe("outside");
    expect(code(() => pf.write("escape/new.txt", "pwned"))).toBe("outside");
    expect(code(() => pf.write("escape/deeper/new.txt", "pwned"))).toBe("outside");
    expect(fs.existsSync(path.join(outside, "new.txt"))).toBe(false);
    expect(fs.existsSync(path.join(outside, "deeper"))).toBe(false);
  });

  it("allows symlinks that stay inside the project", () => {
    put("real/a.txt", "hello");
    fs.symlinkSync(path.join(root, "real"), path.join(root, "alias"));
    const pf = new ProjectFiles(root);
    expect(pf.read("alias/a.txt").content).toBe("hello");
    expect(pf.read("alias/a.txt").path).toBe("real/a.txt");
  });

  it("never exposes .git, even by symlink or odd spelling", () => {
    put(".git/config", "[core]"); put(".git/hooks/pre-commit", "#!/bin/sh");
    const pf = new ProjectFiles(root);
    for (const p of [".git/config", ".git/hooks/pre-commit", "sub/../.git/config", ".git"]) {
      expect(code(() => pf.read(p)), p).toBe("forbidden");
      expect(code(() => pf.write(p, "x")), p).toBe("forbidden");
    }
    fs.symlinkSync(path.join(root, ".git"), path.join(root, "g"));
    expect(code(() => pf.write("g/hooks/post-commit", "#!/bin/sh\ntouch /tmp/pwned"))).toBe("forbidden");
    expect(fs.existsSync(path.join(root, ".git/hooks/post-commit"))).toBe(false);
  });

  it("refuses a project root that does not exist", () => {
    expect(code(() => new ProjectFiles(path.join(base, "nope")))).toBe("missing");
  });
});

describe("file tree", () => {
  it("skips .git, node_modules, build output and symlinks, and sorts", () => {
    put("src/b.ts"); put("src/a.ts"); put("README.md"); put("node_modules/x/index.js"); put(".git/HEAD"); put("dist/out.js"); put("build/o.js");
    put(".venv/lib/x.py"); put("__pycache__/m.pyc"); put(".DS_Store"); put("deep/.next/cache.js");
    fs.symlinkSync(outside, path.join(root, "linkdir")); fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "linkfile"));
    const { files, truncated } = new ProjectFiles(root).list();
    expect(files).toEqual(["README.md", "src/a.ts", "src/b.ts"]);
    expect(truncated).toBe(false);
  });

  it("caps depth and entry count and says so", () => {
    for (let i = 0; i < 30; i++) put(`f${String(i).padStart(2, "0")}.txt`);
    put("a/b/c/d/e.txt");
    const pf = new ProjectFiles(root);
    const capped = pf.list(8, 10);
    expect(capped.files).toHaveLength(10);
    expect(capped.truncated).toBe(true);
    const shallow = pf.list(2, 1000);
    expect(shallow.files).not.toContain("a/b/c/d/e.txt");
    expect(shallow.truncated).toBe(true);
  });
});

describe("read and write", () => {
  it("reads text with language and mtime, flags binary and oversize files", () => {
    put("a.ts", "const a = 1;\n");
    fs.writeFileSync(path.join(root, "img.png"), Buffer.from([0x89, 0x50, 0, 1, 2]));
    fs.writeFileSync(path.join(root, "big.txt"), Buffer.alloc(2 * 1024 * 1024 + 10, 97));
    const pf = new ProjectFiles(root);
    expect(pf.read("a.ts")).toMatchObject({ path: "a.ts", content: "const a = 1;\n", binary: false, tooLarge: false, language: "typescript" });
    expect(pf.read("img.png")).toMatchObject({ binary: true, content: "" });
    expect(pf.read("big.txt")).toMatchObject({ tooLarge: true, content: "" });
    expect(code(() => pf.read("missing.txt"))).toBe("missing");
    expect(code(() => pf.read("."))).toBeDefined();
  });

  it("writes atomically, creates folders, keeps the file mode, leaves no temp files", () => {
    put("run.sh", "old"); fs.chmodSync(path.join(root, "run.sh"), 0o755);
    const pf = new ProjectFiles(root);
    const r = pf.write("run.sh", "new\n");
    expect(fs.readFileSync(path.join(root, "run.sh"), "utf8")).toBe("new\n");
    expect(fs.statSync(path.join(root, "run.sh")).mode & 0o777).toBe(0o755);
    expect(r.size).toBe(4);
    pf.write("brand/new/dir/file.txt", "hi");
    expect(fs.readFileSync(path.join(root, "brand/new/dir/file.txt"), "utf8")).toBe("hi");
    expect(fs.readdirSync(root).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("detects a change on disk since the file was opened", () => {
    put("a.txt", "one");
    const pf = new ProjectFiles(root);
    const opened = pf.read("a.txt").mtimeMs;
    fs.writeFileSync(path.join(root, "a.txt"), "agent edit");
    fs.utimesSync(path.join(root, "a.txt"), new Date(), new Date(Date.now() + 5000));
    expect(code(() => pf.write("a.txt", "mine", opened))).toBe("conflict");
    expect(fs.readFileSync(path.join(root, "a.txt"), "utf8")).toBe("agent edit");
    const fresh = pf.read("a.txt").mtimeMs;
    pf.write("a.txt", "mine", fresh);
    expect(fs.readFileSync(path.join(root, "a.txt"), "utf8")).toBe("mine");
  });

  it("rejects non-text content and oversize writes", () => {
    const pf = new ProjectFiles(root);
    expect(code(() => pf.write("a.txt", 5 as never))).toBe("invalid");
    expect(code(() => pf.write("a.txt", "x".repeat(8 * 1024 * 1024 + 1)))).toBe("toolarge");
  });

  it("maps file names to Monaco languages", () => {
    expect([languageFor("a.tsx"), languageFor("b.py"), languageFor("c.css"), languageFor("d.unknown"), languageFor("e.vue")]).toEqual(["typescript", "python", "css", "plaintext", "html"]);
  });
});

describe("search", () => {
  beforeEach(() => {
    put("src/app.ts", "const Hello = 1;\nlet hello = 2;\n"); put("src/b.md", "say HELLO\n"); put("node_modules/p/i.js", "hello"); put("bin.dat", "hello\0binary");
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "leak.txt"));
  });

  it("finds literal matches case-insensitively with line and column, skipping ignored, binary and linked files", () => {
    const r = new ProjectFiles(root).search("hello");
    expect(r.hits.map((h) => `${h.path}:${h.line}:${h.column}`).sort()).toEqual(["src/app.ts:1:7", "src/app.ts:2:5", "src/b.md:1:5"]);
    expect(r.hits.some((h) => h.path.includes("node_modules") || h.path === "bin.dat" || h.path === "leak.txt")).toBe(false);
  });

  it("supports case-sensitive search and caps results; a regex is treated as plain text", () => {
    const pf = new ProjectFiles(root);
    expect(pf.search("hello", { caseSensitive: true }).hits).toHaveLength(1);
    expect(pf.search("(a+)+$").hits).toEqual([]);
    expect(code(() => pf.search(""))).toBe("invalid");
    put("many.txt", "hello\n".repeat(50));
    const capped = pf.search("hello", { maxResults: 5 });
    expect(capped.hits).toHaveLength(5);
    expect(capped.truncated).toBe(true);
  });
});
