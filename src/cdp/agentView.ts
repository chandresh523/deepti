import type { WebContents } from "electron";
import type { AgentNode, AgentView, ChromeRegion, Rect } from "../domain/types";
import { isInteractiveRole, renderMarkdown } from "./agentViewFormat";

interface CdpCommandResult {
  [key: string]: unknown;
}

interface CdpAxNode {
  nodeId: string;
  ignored: boolean;
  role?: { value?: unknown };
  name?: { value?: unknown };
  description?: { value?: unknown };
  backendDOMNodeId?: number;
  properties?: Array<{
    name: string;
    value?: { value?: unknown };
  }>;
  childIds?: string[];
}

export class AgentViewExtractor {
  private generation = 0;
  private cached: AgentView | null = null;
  private cachedUrl = "";
  private cacheTtlMs = 350;
  private inFlight: Promise<AgentView> | null = null;

  markMutation(): void {
    this.generation++;
  }

  async extract(
    tabId: string,
    webContents: WebContents,
  ): Promise<AgentView> {
    const url = webContents.getURL();
    const now = Date.now();

    if (
      this.cached &&
      this.cachedUrl === url &&
      now - Date.parse(this.cached.capturedAt) < this.cacheTtlMs &&
      this.cached.cache.generation === this.generation
    ) {
      return { ...this.cached, cache: { generation: this.generation, hit: true } };
    }

    if (this.inFlight) return this.inFlight;

    this.inFlight = this.extractUncached(tabId, webContents, url)
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }

  private async extractUncached(
    tabId: string,
    webContents: WebContents,
    url: string,
  ): Promise<AgentView> {
    const debuggerSession = webContents.debugger;
    if (!debuggerSession.isAttached()) {
      await debuggerSession.attach("1.3");
    }

    await debuggerSession.sendCommand("Accessibility.enable");
    const [axResult, layoutResult] = await Promise.all([
      debuggerSession.sendCommand(
        "Accessibility.getFullAXTree",
        {},
      ) as Promise<CdpCommandResult>,
      debuggerSession.sendCommand(
        "Page.getLayoutMetrics",
        {},
      ) as Promise<CdpCommandResult>,
    ]);

    const axNodes = (axResult.nodes ?? []) as CdpAxNode[];
    const cssViewport = layoutResult.cssVisualViewport as
      | { clientWidth: number; clientHeight: number }
      | undefined;
    const viewport: Rect = {
      x: 0,
      y: 0,
      width: cssViewport?.clientWidth ?? 0,
      height: cssViewport?.clientHeight ?? 0,
    };

    const chrome = this.findChrome(axNodes);
    const rawNodes = axNodes
      .filter((node) => !node.ignored)
      .filter((node) => this.isUsefulNode(node));

    const interactive = rawNodes.filter((node) =>
      this.isInteractiveRole(this.stringValue(node.role)),
    );
    const bboxByBackend = await this.readInteractiveBoxes(
      debuggerSession,
      interactive,
    );

    const interactiveIndex = new Map<string, number>();
    const nodes: AgentNode[] = rawNodes.slice(0, 2500).map((node) => {
      const role = this.stringValue(node.role);
      const name = this.stringValue(node.name);
      const backendNodeId = node.backendDOMNodeId ?? null;
      const interactiveIndexValue = this.isInteractiveRole(role)
        ? (interactiveIndex.get(role) ?? 0) + 1
        : 0;
      if (this.isInteractiveRole(role)) {
        interactiveIndex.set(role, interactiveIndexValue);
      }
      const properties = Object.create(null) as Record<
        string,
        string | number | boolean
      >;
      for (const property of node.properties ?? []) {
        properties[property.name] =
          this.scalarValue(property.value?.value);
      }

      return {
        ref: this.isInteractiveRole(role)
          ? `@${role}-${interactiveIndexValue}`
          : node.nodeId,
        role,
        name,
        ignored: node.ignored,
        bbox: backendNodeId ? bboxByBackend.get(backendNodeId) ?? null : null,
        backendNodeId,
        properties,
        children: node.childIds ?? [],
      };
    });

    const markdown = this.renderMarkdown(nodes, url, webContents.getTitle());
    const view: AgentView = {
      tabId,
      url,
      title: webContents.getTitle(),
      capturedAt: new Date().toISOString(),
      viewport,
      nodes,
      markdown,
      estimatedTokens: this.estimateTokens(markdown),
      chrome,
      cache: {
        generation: this.generation,
        hit: false,
      },
    };

    this.cached = view;
    this.cachedUrl = url;
    return view;
  }

  private isUsefulNode(node: CdpAxNode): boolean {
    const role = this.stringValue(node.role);
    if (this.isInteractiveRole(role)) return true;
    if (role === "heading" || role === "main" || role === "navigation") {
      return true;
    }
    if (role === "status" || role === "alert" || role === "dialog") {
      return true;
    }
    const name = this.stringValue(node.name).trim();
    return name.length > 0 && name.length <= 160;
  }

  private isInteractiveRole(role: string): boolean {
    return isInteractiveRole(role);
  }

  /** Header/nav/footer landmarks (from the unfiltered tree) so markdown can collapse them. */
  private findChrome(axNodes: CdpAxNode[]): ChromeRegion[] {
    const byId = new Map(axNodes.map((n) => [n.nodeId, n]));
    const regions: ChromeRegion[] = [];
    for (const node of axNodes) {
      const role = this.stringValue(node.role);
      if (node.ignored || !["navigation", "banner", "contentinfo"].includes(role)) continue;
      const ids: number[] = [];
      const samples: string[] = [];
      let interactiveCount = 0;
      const stack = [...(node.childIds ?? [])];
      while (stack.length) {
        const child = byId.get(stack.pop() as string);
        if (!child) continue;
        stack.push(...(child.childIds ?? []));
        if (child.ignored || !child.backendDOMNodeId) continue;
        ids.push(child.backendDOMNodeId);
        if (this.isInteractiveRole(this.stringValue(child.role))) {
          interactiveCount++;
          const label = this.stringValue(child.name).trim();
          if (label && samples.length < 4) samples.push(label.slice(0, 30));
        }
      }
      if (interactiveCount >= 3) {
        regions.push({ role, name: this.stringValue(node.name).slice(0, 40), interactiveCount, samples, backendNodeIds: ids });
      }
    }
    return regions;
  }

  private async readInteractiveBoxes(
    debuggerSession: Electron.Debugger,
    nodes: CdpAxNode[],
  ): Promise<Map<number, Rect>> {
    const boxes = new Map<number, Rect>();
    const limited = nodes.slice(0, 120);

    await Promise.all(
      limited.map(async (node) => {
        if (!node.backendDOMNodeId) return;
        try {
          const result = await debuggerSession.sendCommand(
            "DOM.getBoxModel",
            { backendNodeId: node.backendDOMNodeId },
          ) as CdpCommandResult;
          const model = result.model as
            | { border?: number[] }
            | undefined;
          if (!model?.border) return;
          const points = model.border;
          const xs = [points[0], points[2], points[4], points[6]];
          const ys = [points[1], points[3], points[5], points[7]];
          boxes.set(node.backendDOMNodeId, {
            x: Math.min(...xs),
            y: Math.min(...ys),
            width: Math.max(...xs) - Math.min(...xs),
            height: Math.max(...ys) - Math.min(...ys),
          });
        } catch {
          return;
        }
      }),
    );

    return boxes;
  }

  private stringValue(value: { value?: unknown } | undefined): string {
    if (typeof value?.value === "string") return value.value;
    return "";
  }

  private scalarValue(
    value: unknown,
  ): string | number | boolean {
    if (typeof value === "string") return value;
    if (typeof value === "number") return value;
    if (typeof value === "boolean") return value;
    return String(value ?? "");
  }

  private renderMarkdown(nodes: AgentNode[], url: string, title: string): string {
    return renderMarkdown(nodes, url, title);
  }

  private estimateTokens(markdown: string): number {
    return Math.ceil(markdown.length / 4);
  }
}
