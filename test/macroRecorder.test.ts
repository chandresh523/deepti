import { describe, expect, it } from "vitest";
import { isSensitiveField, MacroRecorder, MACRO_SCRIPT, parseMacroEvents, type MacroEvent } from "../src/main/macroRecorder";
import { validateWorkflow } from "../src/domain/workflow";

const input = (o: Partial<Extract<MacroEvent, { t: "input" }>>): MacroEvent => ({ t: "input", selector: "#f", value: "x", inputType: "text", name: "", id: "", autocomplete: "", label: "", ...o });
const click = (selector: string, text = ""): MacroEvent => ({ t: "click", selector, text, tag: "button" });

describe("MacroRecorder", () => {
  it("records navigations, clicks (selector + text) and plain text inputs, and exports valid workflow JSON", () => {
    const r = new MacroRecorder();
    r.ingest({ t: "nav", url: "http://localhost:3000/login" }, 0);
    r.ingest(input({ selector: "#email", value: "me@example.com", name: "email", label: "Email" }), 10);
    r.ingest(click("button.submit", "Sign in"), 20);
    r.ingest({ t: "nav", url: "http://localhost:3000/home" }, 500);
    const wf = r.toWorkflow("Login flow");
    expect(validateWorkflow(wf).ok).toBe(true);
    expect(wf.nodes.map((n) => `${n.op}`)).toEqual(["navigate", "wait_settle", "type", "click", "wait_settle"]);
    expect(wf.nodes[2]?.params).toMatchObject({ selector: "#email", value: "me@example.com", text: "Email" });
    expect(wf.nodes[3]?.params).toMatchObject({ selector: "button.submit", text: "Sign in" });
    expect(wf.edges).toHaveLength(wf.nodes.length - 1);
    expect(wf.name).toBe("Login flow");
    expect(JSON.parse(JSON.stringify(wf))).toEqual(wf);
  });

  it("refuses password, one-time-code, card and credential-looking fields", () => {
    const r = new MacroRecorder();
    r.ingest({ t: "nav", url: "http://localhost:3000/" });
    const refused = [
      input({ inputType: "password", value: "hunter2" }), input({ name: "user_password", value: "x" }), input({ autocomplete: "one-time-code", value: "123456" }),
      input({ label: "Enter your OTP", value: "55" }), input({ id: "cvv", value: "123" }), input({ autocomplete: "cc-number", value: "4242" }),
      input({ value: "4242 4242 4242 4242" }), input({ value: "sk-abcdefghijklmnopqrstuvwx" }), input({ name: "api_key", value: "v" }), input({ label: "2FA code", value: "9" }),
    ];
    for (const e of refused) r.ingest(e);
    expect(r.skippedSensitive).toBe(refused.length);
    expect(r.toWorkflow("x").nodes.some((n) => n.op === "type")).toBe(false);
    expect(JSON.stringify(r.toWorkflow("x"))).not.toMatch(/hunter2|123456|4242|sk-abc/u);
    expect(isSensitiveField({ inputType: "text", name: "email", id: "", autocomplete: "email", label: "Email", value: "a@b.c" })).toBe(false);
  });

  it("ignores checkboxes/hidden/file inputs, coalesces repeated edits, dedupes navigations, and drops non-web URLs", () => {
    const r = new MacroRecorder();
    r.ingest({ t: "nav", url: "http://localhost:3000/" });
    r.ingest({ t: "nav", url: "http://localhost:3000/" });
    r.ingest({ t: "nav", url: "javascript:alert(1)" }); r.ingest({ t: "nav", url: "file:///etc/passwd" }); r.ingest({ t: "nav", url: "not a url" });
    r.ingest(input({ inputType: "checkbox" })); r.ingest(input({ inputType: "hidden", value: "csrf" })); r.ingest(input({ inputType: "file" }));
    r.ingest(input({ selector: "#q", value: "a" })); r.ingest(input({ selector: "#q", value: "ab" }));
    r.ingest(click("", "empty selector"));
    const wf = r.toWorkflow("x");
    expect(wf.nodes.map((n) => n.op)).toEqual(["navigate", "wait_settle", "type"]);
    expect(wf.nodes[2]?.params.value).toBe("ab");
  });

  it("redacts secrets in recorded URLs and can mark steps for agent self-heal", () => {
    const r = new MacroRecorder();
    r.ingest({ t: "nav", url: "http://localhost:3000/cb?token=abc123&page=2" });
    r.ingest(click("#go", "Go"));
    const wf = r.toWorkflow("x", { selfHeal: true });
    expect(wf.nodes[0]?.params.url).not.toContain("abc123");
    expect(wf.nodes.find((n) => n.op === "click")?.params.heal).toBe("agent");
    expect(wf.nodes.find((n) => n.op === "navigate")?.params.heal).toBeUndefined();
  });

  it("caps field lengths and always exports something valid", () => {
    const r = new MacroRecorder();
    r.ingest({ t: "nav", url: "http://localhost:3000/" });
    r.ingest(click("#" + "a".repeat(900), "t".repeat(500)));
    r.ingest(input({ selector: "#long", value: "v".repeat(3000) }));
    const wf = r.toWorkflow("n".repeat(200));
    expect(validateWorkflow(wf).ok).toBe(true);
    expect(wf.name.length).toBeLessThanOrEqual(80);
    expect(new MacroRecorder().toWorkflow("empty").nodes).toEqual([]);
  });

  it("validates what the page reports (the page is untrusted)", () => {
    expect(parseMacroEvents("nope")).toEqual([]);
    expect(parseMacroEvents(JSON.stringify({ t: "click" }))).toEqual([]);
    const ev = parseMacroEvents(JSON.stringify([{ t: "click", selector: 5, text: { x: 1 }, tag: "a" }, { t: "evil" }, null, { t: "input", value: 7 }]));
    expect(ev).toHaveLength(2);
    expect(parseMacroEvents("x".repeat(300000))).toEqual([]);
  });

  it("the page script only trusts real user events", () => {
    expect(MACRO_SCRIPT).toContain("isTrusted");
    expect(MACRO_SCRIPT).not.toMatch(/\.value\s*=/u);
  });
});
