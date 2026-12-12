import { describe, expect, it } from "vitest";
import { AgentViewExtractor } from "../src/cdp/agentView";

describe("AgentViewExtractor", () => {
  it("estimates token count from compact markdown", () => {
    const extractor = new AgentViewExtractor();
    const estimate = (
      extractor as unknown as {
        estimateTokens(markdown: string): number;
      }
    ).estimateTokens("A compact accessibility snapshot.");

    expect(estimate).toBeGreaterThan(0);
    expect(estimate).toBeLessThan(20);
  });

  it("marks mutations as a cache generation change", () => {
    const extractor = new AgentViewExtractor();
    const before = (
      extractor as unknown as { generation: number }
    ).generation;
    extractor.markMutation();
    const after = (
      extractor as unknown as { generation: number }
    ).generation;

    expect(after).toBe(before + 1);
  });

  it("renders semantic interactive refs", () => {
    const extractor = new AgentViewExtractor();
    const markdown = (
      extractor as unknown as {
        renderMarkdown(
          nodes: Array<{
            ref: string;
            role: string;
            name: string;
            ignored: boolean;
            bbox: null;
            backendNodeId: number;
            properties: Record<string, never>;
            children: string[];
          }>,
          url: string,
          title: string,
        ): string;
      }
    ).renderMarkdown(
      [{
        ref: "@button-1",
        role: "button",
        name: "Submit",
        ignored: false,
        bbox: null,
        backendNodeId: 14,
        properties: {},
        children: [],
      }],
      "http://localhost:3000",
      "Local app",
    );

    expect(markdown).toContain("@button-1");
  });
});
