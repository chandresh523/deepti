import { tools } from "./tools";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

/** JSON-RPC notifications carry no id and must never receive a response. */
export function isNotification(request: JsonRpcRequest): boolean {
  return request.id === undefined || request.method.startsWith("notifications/");
}

export { tools };

export function response(
  id: string | number | null,
  result?: unknown,
  error?: JsonRpcResponse["error"],
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, ...(error ? { error } : { result }) };
}

export type ToolCaller = (
  name: string,
  params: Record<string, unknown>,
) => Promise<unknown>;

/** Returns null when the request is a notification (no reply allowed). */
export async function handleRequest(
  request: JsonRpcRequest,
  callTool: ToolCaller,
): Promise<JsonRpcResponse | null> {
  if (isNotification(request)) return null;
  const id = request.id ?? null;
  try {
    switch (request.method) {
      case "initialize":
        return response(id, {
          protocolVersion: "2025-03-26",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "agent-browser", version: "0.3.0" },
          instructions: "Deepti is the user's own browser and project Studio. When you start work on a project, call app_memory first: it says how to run the app, how to log in, which routes exist and what broke recently. After you edit code, check with browser_verify_edit and browser_visual_qa (or read verify_watch).",
        });
      case "tools/list":
        return response(id, { tools });
      case "tools/call": {
        const params = request.params ?? {};
        const name = typeof params.name === "string" ? params.name : "";
        if (!tools.some((tool) => tool.name === name)) {
          return response(id, undefined, {
            code: -32602,
            message: `Unknown tool: ${name}`,
          });
        }
        const args = params.arguments && typeof params.arguments === "object"
          ? params.arguments as Record<string, unknown>
          : {};
        try {
          const result = await callTool(name, args);
          const shot = result as { image?: unknown; mimeType?: unknown };
          if (shot && typeof shot.image === "string" && typeof shot.mimeType === "string") {
            const { image, mimeType, ...meta } = result as Record<string, unknown> & { image: string; mimeType: string };
            return response(id, {
              content: [
                { type: "image", data: image, mimeType },
                { type: "text", text: JSON.stringify(meta) },
              ],
            });
          }
          const strip = result as { frames?: Array<{ image: string; mimeType: string; at: string }> };
          if (Array.isArray(strip?.frames)) {
            const { frames, ...meta } = result as Record<string, unknown> & { frames: Array<{ image: string; mimeType: string; at: string }> };
            return response(id, {
              content: [
                ...frames.flatMap((f) => [
                  { type: "text", text: `frame ${f.at}` },
                  { type: "image", data: f.image, mimeType: f.mimeType },
                ]),
                { type: "text", text: JSON.stringify(meta) },
              ],
            });
          }
          return response(id, {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          });
        } catch (error) {
          return response(id, {
            isError: true,
            content: [{
              type: "text",
              text: error instanceof Error ? error.message : String(error),
            }],
          });
        }
      }
      case "ping":
        return response(id, {});
      default:
        return response(id, undefined, {
          code: -32601,
          message: `Method not found: ${request.method}`,
        });
    }
  } catch (error) {
    return response(id, undefined, {
      code: -32603,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
