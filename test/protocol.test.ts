import { describe, expect, it, vi } from "vitest";
import { handleRequest, isNotification, tools } from "../src/mcp/protocol";

describe("MCP protocol", () => {
  it("never replies to notifications", async () => {
    const call = vi.fn();
    expect(isNotification({ jsonrpc: "2.0", method: "notifications/initialized" })).toBe(true);
    expect(await handleRequest({ jsonrpc: "2.0", method: "notifications/initialized" }, call)).toBeNull();
    expect(await handleRequest({ jsonrpc: "2.0", id: 1, method: "notifications/cancelled" }, call)).toBeNull();
  });

  it("lists tools without touching the browser", async () => {
    const call = vi.fn();
    const reply = await handleRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, call);
    expect((reply?.result as { tools: unknown[] }).tools).toHaveLength(tools.length);
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects unknown tools and reports tool failures as isError", async () => {
    const unknown = await handleRequest(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "nope" } },
      vi.fn(),
    );
    expect(unknown?.error?.code).toBe(-32602);
    const failed = await handleRequest(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "browser_list_tabs" } },
      async () => { throw new Error("not running"); },
    );
    expect((failed?.result as { isError: boolean }).isError).toBe(true);
  });

  it("returns screenshots as image content, not JSON text", async () => {
    const reply = await handleRequest(
      { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "browser_screenshot", arguments: {} } },
      vi.fn().mockResolvedValue({ image: "QUJD", mimeType: "image/jpeg", width: 10, height: 20 }),
    );
    const content = (reply?.result as { content: Array<{ type: string; data?: string; text?: string }> }).content;
    expect(content[0]).toMatchObject({ type: "image", data: "QUJD", mimeType: "image/jpeg" });
    expect(content[1].text).not.toContain("QUJD");
  });
});
