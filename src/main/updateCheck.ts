/** Tells the person a newer Deepti exists. It only reads the public "latest release"; it never downloads or installs. */
export const LATEST_API = "https://api.github.com/repos/chandresh523/deepti/releases/latest";
export const RELEASES_PAGE = "https://github.com/chandresh523/deepti/releases/latest";

const parts = (v: string): number[] | null => /^v?(\d+)\.(\d+)\.(\d+)$/u.exec(v)?.slice(1).map(Number) ?? null;

export function isNewer(latest: string, current: string): boolean {
  const a = parts(latest);
  const b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

/** The newer version's number, or null when up to date, offline or the answer makes no sense. */
export async function newerVersion(current: string, get: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await get(LATEST_API, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const tag = (await res.json() as { tag_name?: unknown }).tag_name;
    return typeof tag === "string" && isNewer(tag, current) ? tag.replace(/^v/u, "") : null;
  } catch {
    return null;
  }
}
