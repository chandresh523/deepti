/**
 * Which browser tab each connected agent is working on, so agents running side by side do not drive the same page.
 * An agent on its own always gets the tab the person is looking at. Claims only bite once a second agent is active,
 * and lapse after LEASE_MS without a call.
 */
export const LEASE_MS = 5 * 60_000;

export class TabClaims {
  private readonly claims = new Map<string, { tabId: string; at: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  claim(session: string, tabId: string): void {
    this.claims.set(session, { tabId, at: this.now() });
  }

  release(session: string): void {
    this.claims.delete(session);
  }

  /** The tab this agent should act on, or null when every candidate belongs to another agent (open a new one). */
  resolve(session: string, activeId: string | null, tabIds: readonly string[]): string | null {
    for (const [key, c] of this.claims) {
      if (this.now() - c.at > LEASE_MS || !tabIds.includes(c.tabId)) this.claims.delete(key);
    }
    const others = new Set([...this.claims].filter(([key]) => key !== session).map(([, c]) => c.tabId));
    const mine = this.claims.get(session)?.tabId;
    const active = activeId ?? tabIds[0] ?? null;
    const pick = others.size && mine ? mine : active && !others.has(active) ? active : null;
    if (pick) this.claim(session, pick);
    return pick;
  }
}
