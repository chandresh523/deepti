import * as fs from "node:fs";
import * as path from "node:path";
import { validateWorkflow, type Workflow } from "../domain/workflow";
import type { ProjectFiles } from "./projectFiles";

/** Workflows live in `<project>/.agent-browser/workflows/` (shareable with the repo), or a private folder when no project is open. */
export interface FlowEntry { name: string; slug: string; scope: "project" | "user"; steps: number }

export const slugify = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "").slice(0, 60) || "flow";
const REL_DIR = ".agent-browser/workflows";

export class WorkflowStore {
  constructor(private readonly project: ProjectFiles | null, private readonly userDirectory: string) {}

  get scope(): "project" | "user" { return this.project ? "project" : "user"; }

  private dir(): string | null {
    if (this.project) { try { return this.project.resolve(REL_DIR); } catch { return null; } }
    return this.userDirectory;
  }

  private file(slug: string): string {
    if (!/^[a-z0-9][a-z0-9-]{0,59}$/u.test(slug)) throw new Error("Invalid workflow name");
    if (this.project) return this.project.resolve(`${REL_DIR}/${slug}.json`);
    return path.join(this.userDirectory, `${slug}.json`);
  }

  list(): FlowEntry[] {
    const dir = this.dir();
    if (!dir) return [];
    let names: string[];
    try { names = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { return []; }
    const out: FlowEntry[] = [];
    for (const f of names.slice(0, 200)) {
      const slug = f.slice(0, -5);
      try {
        const wf = this.load(slug);
        out.push({ name: wf.name, slug, scope: this.scope, steps: wf.nodes.length });
      } catch { /* an unreadable or invalid file is simply not listed */ }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  load(slug: string): Workflow {
    const file = this.file(slug);
    let st: fs.Stats;
    try { st = fs.lstatSync(file); } catch { throw new Error("That workflow does not exist"); }
    if (!st.isFile() || st.size > 512 * 1024) throw new Error("That workflow file cannot be read");
    let raw: unknown;
    try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw new Error("That workflow file is not valid JSON"); }
    const v = validateWorkflow(raw);
    if (!v.workflow) throw new Error(`That workflow is not valid: ${v.errors[0]}`);
    return v.workflow;
  }

  save(input: unknown, replaceSlug?: string): { slug: string; workflow: Workflow } {
    const v = validateWorkflow(input);
    if (!v.workflow) throw new Error(v.errors.join("; "));
    const slug = slugify(v.workflow.name);
    const text = `${JSON.stringify(v.workflow, null, 2)}\n`;
    if (this.project) this.project.write(`${REL_DIR}/${slug}.json`, text);
    else {
      fs.mkdirSync(this.userDirectory, { recursive: true, mode: 0o700 });
      const target = this.file(slug);
      fs.writeFileSync(target, text, { mode: 0o600 });
      fs.chmodSync(target, 0o600);
    }
    if (replaceSlug && replaceSlug !== slug) { try { this.remove(replaceSlug); } catch { /* the old name was already gone */ } }
    return { slug, workflow: v.workflow };
  }

  remove(slug: string): void {
    const file = this.file(slug);
    const st = fs.lstatSync(file);
    if (!st.isFile()) throw new Error("Not a workflow file");
    fs.rmSync(file);
  }
}
