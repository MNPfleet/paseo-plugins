import type { AdvisorSuggestion } from "../../shared/advisor";
import { fitsDataCap } from "./invite";

/**
 * In-memory suggestion store (daemon memory only, cleared on restart —
 * same limit as the original prompt-suggestions plugin) plus timeline
 * publish. Client polls via `advisor.get-latest`; the timeline row is the
 * auditable record.
 */

const MAX_PER_PRIMARY = 8;
/** Cap distinct primaries: a long-lived daemon must not grow this forever. */
const MAX_PRIMARIES = 200;

export class SuggestionStore {
  private byPrimary = new Map<string, AdvisorSuggestion[]>();

  set(primaryId: string, suggestions: AdvisorSuggestion[]): void {
    this.byPrimary.set(primaryId, suggestions.slice(0, MAX_PER_PRIMARY));
    this.evict();
  }

  get(primaryId: string): AdvisorSuggestion[] {
    return this.byPrimary.get(primaryId) ?? [];
  }

  /**
   * Replace the entry from the same advisor, else append. Used by the
   * live-upgrade path so a freed advisor's real advice replaces its own
   * snapshot row content in the polled store (the timeline row is replaced
   * by re-appending with the same row id).
   */
  upsert(primaryId: string, suggestion: AdvisorSuggestion): void {
    const list = this.byPrimary.get(primaryId) ?? [];
    const at = list.findIndex((s) => s.advisorId === suggestion.advisorId);
    if (at === -1) list.push(suggestion);
    else list[at] = suggestion;
    this.byPrimary.set(primaryId, list.slice(0, MAX_PER_PRIMARY));
    this.evict();
  }

  clear(primaryId: string): void {
    this.byPrimary.delete(primaryId);
  }

  get size(): number {
    return this.byPrimary.size;
  }

  /** Drop oldest-inserted primaries past the cap (Map preserves insertion). */
  private evict(): void {
    while (this.byPrimary.size > MAX_PRIMARIES) {
      const oldest = this.byPrimary.keys().next();
      if (oldest.done) return;
      this.byPrimary.delete(oldest.value);
    }
  }
}

/** Stable row id so a re-append for the same turn replaces the row. */
export function suggestionRowId(
  advisorId: string,
  primaryId: string,
  turnId: string | null,
): string {
  return `advisor-${advisorId}-${primaryId}-${turnId ?? "latest"}`;
}

export interface TimelinePublisher {
  append(item: {
    type: "plugin";
    id: string;
    kind: string;
    version: number;
    data: unknown;
  }): Promise<unknown>;
}

/**
 * Append one advisor row per suggestion. Drops (with a log) anything that
 * would exceed the 64 KiB cap instead of failing the whole publish.
 * Never throws — publishing must never fail the primary's turn.
 */
export async function publishSuggestions(
  publisher: TimelinePublisher,
  primaryId: string,
  turnId: string | null,
  suggestions: AdvisorSuggestion[],
): Promise<number> {
  let published = 0;
  for (const s of suggestions) {
    if (!fitsDataCap(s)) {
      console.error(
        `[advisor] suggestion from ${s.advisorId} exceeds 64 KiB, dropped`,
      );
      continue;
    }
    try {
      await publisher.append({
        type: "plugin",
        id: suggestionRowId(s.advisorId, primaryId, turnId),
        kind: "advisor-suggestion",
        version: 1,
        data: s,
      });
      published++;
    } catch (err) {
      console.error(`[advisor] timeline append failed for ${s.advisorId}:`, err);
    }
  }
  return published;
}
