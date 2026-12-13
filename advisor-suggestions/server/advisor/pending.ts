/**
 * Pending live upgrades: when an advisor is busy, the primary gets a
 * snapshot row immediately AND the request is queued here. When the
 * advisor's turn ends, the queued prompt runs live and re-appends with the
 * same row id, replacing the snapshot card in place.
 */

export interface PendingUpgrade {
  advisorId: string;
  advisorTitle: string;
  primaryId: string;
  primaryTitle: string;
  prompt: string;
  lastQuestion: string;
  /** Same key the snapshot row was published with — re-append replaces it. */
  rowKey: string | null;
  liveTimeoutMs: number;
  createdAt: number;
}

export class PendingUpgrades {
  private byAdvisor = new Map<string, PendingUpgrade[]>();

  constructor(
    private maxAgeMs = 10 * 60 * 1000,
    private maxPerAdvisor = 5,
  ) {}

  add(upgrade: PendingUpgrade): void {
    const queue = this.byAdvisor.get(upgrade.advisorId) ?? [];
    queue.push(upgrade);
    while (queue.length > this.maxPerAdvisor) queue.shift();
    this.byAdvisor.set(upgrade.advisorId, queue);
  }

  /** Take (and remove) all fresh upgrades for an advisor; expired ones drop. */
  take(advisorId: string, nowMs = Date.now()): PendingUpgrade[] {
    const queue = this.byAdvisor.get(advisorId);
    if (!queue || queue.length === 0) return [];
    this.byAdvisor.delete(advisorId);
    return queue.filter((u) => nowMs - u.createdAt <= this.maxAgeMs);
  }

  get size(): number {
    let n = 0;
    for (const queue of this.byAdvisor.values()) n += queue.length;
    return n;
  }
}
