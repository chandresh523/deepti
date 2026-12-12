import type { WebContents } from "electron";
import { redactBody, redactHeaders, redactUrl } from "../domain/redact";
import { isClientBlock } from "../domain/shieldRules";
import type { ConsoleRecord, NetworkErrorRecord, ShieldBlockedRecord } from "../domain/types";

export interface TabLogs {
  console: ConsoleRecord[];
  networkErrors: NetworkErrorRecord[];
  /** Requests the Privacy Shield blocked on purpose (blockedByShield). Never counted as app failures. */
  shieldBlocked: ShieldBlockedRecord[];
  requests: Map<string, { url: string; method: string; headers?: Record<string, unknown>; postData?: string }>;
}

export function createLogs(): TabLogs {
  return { console: [], networkErrors: [], shieldBlocked: [], requests: new Map() };
}

function push<T>(list: T[], item: T, max: number): void {
  list.push(item);
  if (list.length > max) list.splice(0, list.length - max);
}

interface RemoteObject {
  value?: unknown;
  description?: string;
  type?: string;
}

function stringifyArg(arg: RemoteObject): string {
  if (arg.value !== undefined) {
    return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value);
  }
  return arg.description ?? arg.type ?? "";
}

/**
 * Subscribes to CDP events for console output, unhandled exceptions, and
 * failed network requests. Request URL/method are tracked from
 * Network.requestWillBeSent so failures name the real resource.
 */
export function captureCdpEvents(
  contents: WebContents,
  logs: TabLogs,
  onMutation: () => void,
  onChange: () => void,
  /** True when the Privacy Shield cancelled this URL itself; those are not application failures. */
  wasShieldBlocked: (url: string | undefined) => boolean = () => false,
): void {
  contents.debugger.on("message", (_event, method, params) => {
    switch (method) {
      case "DOM.childNodeInserted":
      case "DOM.childNodeRemoved":
      case "DOM.characterDataModified":
      case "DOM.attributeModified":
        onMutation();
        return;
      case "Network.requestWillBeSent": {
        const p = params as {
          requestId: string;
          request: { url: string; method: string; headers?: Record<string, unknown>; postData?: string };
        };
        logs.requests.set(p.requestId, p.request);
        if (logs.requests.size > 400) {
          const oldest = logs.requests.keys().next().value;
          if (oldest) logs.requests.delete(oldest);
        }
        return;
      }
      case "Runtime.consoleAPICalled": {
        const p = params as {
          type: string;
          timestamp?: number;
          args?: RemoteObject[];
          stackTrace?: { callFrames?: Array<{ url: string; lineNumber: number }> };
        };
        if (String(p.args?.[0]?.value ?? "").includes("Electron Security Warning")) return;
        const level = p.type === "error" ? "error"
          : p.type === "warning" ? "warning"
          : p.type === "info" ? "info" : "debug";
        push(logs.console, {
          sequence: logs.console.length,
          timestamp: Math.round(p.timestamp ?? Date.now()),
          level,
          text: (p.args ?? []).map(stringifyArg).join(" "),
          stackTrace: (p.stackTrace?.callFrames ?? [])
            .map((f) => `${f.url}:${f.lineNumber + 1}`),
          url: contents.getURL(),
        }, 500);
        onChange();
        return;
      }
      case "Runtime.exceptionThrown": {
        const p = params as {
          timestamp: number;
          exceptionDetails: {
            text: string;
            url?: string;
            lineNumber?: number;
            exception?: RemoteObject;
          };
        };
        const d = p.exceptionDetails;
        push(logs.console, {
          sequence: logs.console.length,
          timestamp: Math.round(p.timestamp),
          level: "exception",
          text: d.exception?.description ?? d.text,
          stackTrace: d.url ? [`${d.url}:${(d.lineNumber ?? 0) + 1}`] : [],
          url: contents.getURL(),
        }, 500);
        onChange();
        return;
      }
      case "Network.loadingFailed": {
        const p = params as {
          requestId: string;
          timestamp: number;
          errorText: string;
          canceled?: boolean;
          type?: string;
          blockedReason?: string;
          corsErrorStatus?: { corsError?: string };
        };
        if (p.canceled) return;
        const req = logs.requests.get(p.requestId);
        if (isClientBlock(p.errorText) && wasShieldBlocked(req?.url)) {
          push(logs.shieldBlocked, {
            timestamp: Date.now(),
            url: redactUrl(req?.url ?? ""),
            method: req?.method ?? "UNKNOWN",
            resourceType: p.type ?? null,
            blockedByShield: true,
          }, 300);
          return;
        }
        push(logs.networkErrors, {
          requestId: p.requestId,
          timestamp: Date.now(),
          url: redactUrl(req?.url ?? contents.getURL()),
          method: req?.method ?? "UNKNOWN",
          status: null,
          failure: p.errorText,
          resourceType: p.type ?? null,
          requestHeaders: redactHeaders(req?.headers),
          postData: redactBody(req?.postData),
          blockedReason: p.blockedReason,
          corsError: p.corsErrorStatus?.corsError,
        }, 300);
        onChange();
        return;
      }
      case "Network.responseReceived": {
        const p = params as {
          requestId: string;
          type?: string;
          response: { url: string; status: number; headers?: Record<string, unknown> };
        };
        if (p.response.status < 400) return;
        const req = logs.requests.get(p.requestId);
        push(logs.networkErrors, {
          requestId: p.requestId,
          timestamp: Date.now(),
          url: redactUrl(p.response.url),
          method: req?.method ?? "UNKNOWN",
          status: p.response.status,
          failure: null,
          resourceType: p.type ?? null,
          requestHeaders: redactHeaders(req?.headers),
          responseHeaders: redactHeaders(p.response.headers),
          postData: redactBody(req?.postData),
        }, 300);
        onChange();
        return;
      }
      default:
    }
  });
}
