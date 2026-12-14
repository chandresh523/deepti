export interface SavedSession { urls: string[]; active: number }

interface TabLike { url: string; incognito: boolean; isNewTab: boolean }

const MAX_TABS = 30;
const restorable = (url: string): boolean => /^https?:\/\//iu.test(url) && url.length < 4096;

/** What is worth reopening: normal web tabs only. Private tabs are never written to disk, and empty New Tab pages are not worth restoring. */
export function sessionFrom(tabs: TabLike[], activeUrl: string | null): SavedSession {
  const kept = tabs.filter((t) => !t.incognito && !t.isNewTab && restorable(t.url)).slice(0, MAX_TABS);
  const urls = kept.map((t) => t.url);
  const at = activeUrl === null ? -1 : urls.indexOf(activeUrl);
  return { urls, active: at >= 0 ? at : Math.max(0, urls.length - 1) };
}

/** Anything read back from disk is untrusted: keep only well-formed http(s) addresses. */
export function parseSession(raw: unknown): SavedSession {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const urls = Array.isArray(r.urls) ? r.urls.filter((u): u is string => typeof u === "string" && restorable(u)).slice(0, MAX_TABS) : [];
  const active = typeof r.active === "number" && Number.isInteger(r.active) && r.active >= 0 && r.active < urls.length ? r.active : 0;
  return { urls, active };
}
