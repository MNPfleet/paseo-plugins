import type { AdvisorPair } from "../../shared/advisor";

/**
 * Loop-guard + per-primary debounce state (improvement over spec §3.4).
 *
 * Spec gaps closed here:
 * 1. The module-level `Set<advisorTurnIds>` grows without bound over daemon
 *    uptime → `SeenTurns` evicts entries older than SEEN_TTL_MS and caps size.
 * 2. A plain `Map<primaryId, AbortController>` can abort/delete the WRONG
 *    generation when two triggers interleave → every in-flight run carries a
 *    monotonically increasing generation; stale generations never publish and
 *    `finish()` only clears the entry it owns.
 * 3. Advisor-as-primary chains (Alice→Paul→Carol when Paul is a primary in
 *    another pair) → `collectAdvisorIds` feeds the detector, and the advisor
 *    role always wins: an advisor can never be a primary.
 */

export const SEEN_TTL_MS = 5 * 60 * 1000;
const SEEN_MAX = 2000;

/** Bounded set of already-processed (agentId, turnId) pairs. */
export class SeenTurns {
  private entries = new Map<string, number>();

  private key(agentId: string, turnId: string | null): string {
    return `${agentId}\u0000${turnId ?? "-"}`;
  }

  has(agentId: string, turnId: string | null): boolean {
    const at = this.entries.get(this.key(agentId, turnId));
    if (at === undefined) return false;
    if (Date.now() - at > SEEN_TTL_MS) {
      this.entries.delete(this.key(agentId, turnId));
      return false;
    }
    return true;
  }

  add(agentId: string, turnId: string | null): void {
    this.entries.set(this.key(agentId, turnId), Date.now());
    if (this.entries.size > SEEN_MAX) {
      const oldest = [...this.entries.entries()].sort(
        (a, b) => a[1] - b[1],
      )[0];
      if (oldest) this.entries.delete(oldest[0]);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

export interface InFlight {
  generation: number;
  controller: AbortController;
  startedAt: number;
}

/**
 * Per-primary debounce: a new trigger aborts the prior pending run for the
 * same primary; `finish` is a no-op for superseded generations so a slow
 * first run can neither publish over nor delete a newer run's entry.
 */
export class PrimaryDebounce {
  private pending = new Map<string, InFlight>();
  private seq = 0;

  /** Abort any prior run for this primary and register a new generation. */
  begin(primaryId: string): InFlight {
    const prior = this.pending.get(primaryId);
    if (prior) {
      try {
        prior.controller.abort();
      } catch {
        /* ignore */
      }
    }
    const next: InFlight = {
      generation: ++this.seq,
      controller: new AbortController(),
      startedAt: Date.now(),
    };
    this.pending.set(primaryId, next);
    return next;
  }

  /** Clear only if this generation still owns the entry. Returns ownership. */
  finish(primaryId: string, generation: number): boolean {
    const cur = this.pending.get(primaryId);
    if (cur && cur.generation === generation) {
      this.pending.delete(primaryId);
      return true;
    }
    return false;
  }

  /** True when this generation is still the current one (may publish). */
  isCurrent(primaryId: string, generation: number): boolean {
    return this.pending.get(primaryId)?.generation === generation;
  }

  get size(): number {
    return this.pending.size;
  }
}

/** Every advisor ID from enabled pairs. Advisor role wins over primary role. */
export function collectAdvisorIds(pairs: readonly AdvisorPair[]): Set<string> {
  const ids = new Set<string>();
  for (const pair of pairs) {
    if (!pair.enabled) continue;
    for (const id of pair.advisorIds) ids.add(id);
  }
  return ids;
}

/** Advisor IDs configured for one primary (enabled pairs, exact match v1). */
export function advisorsForPrimary(
  pairs: readonly AdvisorPair[],
  primaryId: string,
): string[] {
  const out: string[] = [];
  for (const pair of pairs) {
    if (!pair.enabled) continue;
    if (pair.primaryId === primaryId) out.push(...pair.advisorIds);
  }
  return [...new Set(out)];
}
