/**
 * A tiny TTL cache for host reads, built for one job: stop N surfaces and N
 * clients from asking the same question of the daemon on the same tick.
 *
 * Three properties matter and each is deliberate:
 *
 * - **Failures are never cached.** A cached failure would keep serving a
 *   degraded answer for the whole TTL, which is exactly the "one blip looks
 *   like a fact" bug this cache sits next to. Recovery is immediate.
 * - **In-flight loads are coalesced.** Two callers arriving while a load is
 *   running share that promise instead of issuing a second request.
 * - **Freshness is bounded by the TTL the caller chooses**, not by this module.
 */

/** Wall-clock is injected so expiry is testable without sleeping. */
export type Clock = () => number;

export interface TtlCache<T> {
  /** Cached value if still fresh, otherwise a fresh load (coalesced). */
  get(key: string, load: () => Promise<T>): Promise<T>;
  /** Drop one key, or everything when called with no argument. */
  invalidate(key?: string): void;
  /** Live entry count; used by tests and diagnostics. */
  readonly size: number;
}

interface Entry<T> {
  value: T;
  expiresAt: number;
}

export function createTtlCache<T>(ttlMs: number, clock: Clock = Date.now): TtlCache<T> {
  const entries = new Map<string, Entry<T>>();
  const loading = new Map<string, Promise<T>>();

  return {
    async get(key, load) {
      const now = clock();
      const hit = entries.get(key);
      if (hit && hit.expiresAt > now) return hit.value;

      const inFlight = loading.get(key);
      if (inFlight) return inFlight;

      const pending = load()
        .then((value) => {
          entries.set(key, { value, expiresAt: clock() + ttlMs });
          return value;
        })
        .finally(() => {
          loading.delete(key);
        });
      loading.set(key, pending);
      return pending;
    },
    invalidate(key) {
      if (key === undefined) entries.clear();
      else entries.delete(key);
    },
    get size() {
      return entries.size;
    },
  };
}

/**
 * A TTL of 0 disables caching without disabling coalescing, which is the safe
 * way to turn the behaviour off while keeping one code path.
 */
export const DIRECTORY_TTL_MS = 5_000;

/**
 * Deliberately short. Agent state carries the live signals -- running, needs
 * permission, errored -- and the inbox polls every 10s, so a cache window that
 * outlasts the poll interval buys nothing for a single client and costs
 * freshness on exactly the indicators a user acts on.
 */
export const AGENT_STATE_TTL_MS = 5_000;

/**
 * Longer, because message content is slow-changing: the newest prompt and reply
 * do not move within seconds, and this is the read that walks the timeline
 * (two projections, up to five pages). It also covers one full 10s poll interval
 * for a single client, which the shorter window provably did not.
 */
export const EXCHANGE_TTL_MS = 15_000;