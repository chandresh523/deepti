/** Incognito naming rules, kept free of Electron so they can be unit-tested. */

/**
 * A partition WITHOUT the `persist:` prefix is held in memory only: cookies, storage and cache never touch
 * disk. The group id is the id of the tab that started the incognito session; tabs opened from an incognito
 * tab join the same group so logins carry over within one dark room, and the group is wiped when its last
 * tab closes.
 */
export function incognitoPartition(groupId: string): string {
  return `incognito-${groupId}`;
}

export function isIncognitoPartition(partition: string): boolean {
  return partition.startsWith("incognito-") && !partition.startsWith("persist:");
}

export const SHARED_PARTITION = "persist:agent-browser";

/** Counts open tabs per incognito partition; reports when the last one closes. */
export class IncognitoGroups {
  private refs = new Map<string, number>();

  join(partition: string): void {
    this.refs.set(partition, (this.refs.get(partition) ?? 0) + 1);
  }

  /** Returns true when that was the last tab in the partition (so it should be wiped). */
  leave(partition: string): boolean {
    const left = (this.refs.get(partition) ?? 1) - 1;
    if (left > 0) { this.refs.set(partition, left); return false; }
    this.refs.delete(partition);
    return true;
  }

  get size(): number {
    return this.refs.size;
  }

  partitions(): string[] {
    return [...this.refs.keys()];
  }
}
