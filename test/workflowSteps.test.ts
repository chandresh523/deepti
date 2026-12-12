import { describe, expect, it } from "vitest";
import { chooseTarget, type TargetNode } from "../src/main/workflowSteps";

const n = (ref: string, role: string, name: string, backendNodeId: number | null = null): TargetNode => ({ ref, role, name, backendNodeId });
const nodes = [n("@button-1", "button", "Buy now", 11), n("@button-2", "button", "Add to cart", 12), n("@link-1", "link", "Buy now", 13), n("@textbox-1", "textbox", "Email", 14), n("n5", "heading", "Buy now", 15)];

describe("chooseTarget", () => {
  it("prefers the recorded ref while it still has the same text", () => {
    expect(chooseTarget(nodes, { ref: "@button-2", text: "Add to cart" })?.ref).toBe("@button-2");
    expect(chooseTarget(nodes, { ref: "@button-2", text: "Email" })?.ref).toBe("@textbox-1"); // the ref moved to something else: fall back to text
  });
  it("falls back to the selector's element, then to a unique text match", () => {
    expect(chooseTarget(nodes, { selectorBackendId: 12 })?.ref).toBe("@button-2");
    expect(chooseTarget(nodes, { text: "email" })?.ref).toBe("@textbox-1");
    expect(chooseTarget(nodes, { text: "add to" })?.ref).toBe("@button-2");
  });
  it("never guesses between equally good matches and ignores non-interactive nodes", () => {
    expect(chooseTarget(nodes, { text: "Buy now" })).toBeNull(); // a button and a link both say it
    expect(chooseTarget([n("n5", "heading", "Buy now")], { text: "Buy now" })).toBeNull();
    expect(chooseTarget(nodes, { text: "zz" })).toBeNull();
    expect(chooseTarget(nodes, { text: "b" })).toBeNull(); // too short for a partial match
    expect(chooseTarget(nodes, {})).toBeNull();
  });
});
