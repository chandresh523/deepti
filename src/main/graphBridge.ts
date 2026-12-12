/** Lets the control server reach the knowledge graph without importing the IPC layer. Set by flowIpc.ts. */
export interface GraphBridge {
  query?(opts: { q?: unknown; nodeId?: unknown; hops?: unknown; types?: unknown; limit?: unknown }): Promise<unknown>;
  note?(input: { title?: unknown; summary?: unknown; url?: unknown; links?: unknown; tags?: unknown }): Promise<unknown>;
}
export const graphBridge: GraphBridge = {};
