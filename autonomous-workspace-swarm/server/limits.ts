import { ErrorCode, SwarmError, isAbortError } from "./errors";

/**
 * Resource bounds. Every long-running or externally driven operation in the
 * swarm goes through one of these so 50 concurrent calls cannot grow files,
 * sockets, timers or memory without bound.
 */

export class TokenBucket {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Takes `cost` tokens from `key`'s bucket. Returns the retry delay in ms when refused. */
  take(key: string, cost = 1): { ok: true } | { ok: false; retryAfterMs: number } {
    const now = this.now();
    const bucket = this.buckets.get(key) ?? { tokens: this.capacity, updatedAt: now };
    const elapsed = Math.max(0, now - bucket.updatedAt);
    const tokens = Math.min(this.capacity, bucket.tokens + elapsed * this.refillPerMs);
    if (tokens < cost) {
      this.buckets.set(key, { tokens, updatedAt: now });
      return { ok: false, retryAfterMs: Math.ceil((cost - tokens) / this.refillPerMs) };
    }
    this.buckets.set(key, { tokens: tokens - cost, updatedAt: now });
    if (this.buckets.size > 10_000) this.prune(now);
    return { ok: true };
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.updatedAt > 3_600_000) this.buckets.delete(key);
    }
  }
}

/** Counting semaphore with abort support. */
export class Semaphore {
  private active = 0;
  private readonly waiters: Array<{ resolve: () => void; reject: (error: unknown) => void; signal?: AbortSignal; onAbort?: () => void }> = [];

  constructor(private readonly limit: number) {}

  get inUse(): number {
    return this.active;
  }

  get waiting(): number {
    return this.waiters.length;
  }

  async acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) throw new SwarmError(ErrorCode.ABORTED, "operation aborted");
    if (this.active < this.limit) {
      this.active += 1;
      return () => this.release();
    }
    return new Promise<() => void>((resolve, reject) => {
      const waiter: (typeof this.waiters)[number] = { resolve: () => {}, reject, signal };
      waiter.resolve = () => {
        if (waiter.onAbort && signal) signal.removeEventListener("abort", waiter.onAbort);
        this.active += 1;
        resolve(() => this.release());
      };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(new SwarmError(ErrorCode.ABORTED, "operation aborted"));
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    if (next) next.resolve();
  }

  async withPermit<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

/**
 * Races a promise against a timeout and an abort signal. Removes its listeners
 * in every path, so thousands of calls do not accumulate event handlers.
 */
export async function withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal, label = "operation"): Promise<T> {
  if (signal?.aborted) {
    // Still settle the input promise to avoid unhandled rejections.
    promise.catch(() => undefined);
    throw new SwarmError(ErrorCode.ABORTED, `${label} aborted`);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SwarmError(ErrorCode.TIMEOUT, `${label} timed out after ${ms}ms`, { retryable: true })), ms);
    if (signal) {
      onAbort = () => reject(new SwarmError(ErrorCode.ABORTED, `${label} aborted`));
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
  try {
    return await Promise.race([promise, guard]);
  } catch (error) {
    if (isAbortError(error)) throw new SwarmError(ErrorCode.ABORTED, `${label} aborted`);
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener("abort", onAbort);
    promise.catch(() => undefined);
  }
}

/** Runs tasks with bounded concurrency, preserving result order. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return results;
}

/** A bounded FIFO. Producers get an explicit backpressure error, never OOM. */
export class BoundedQueue<T> {
  private readonly items: T[] = [];

  constructor(private readonly maxSize: number) {}

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    if (this.items.length >= this.maxSize) {
      throw new SwarmError(ErrorCode.BACKPRESSURE, `queue is full (${this.maxSize}); retry later`, { retryable: true });
    }
    this.items.push(item);
  }

  shift(): T | undefined {
    return this.items.shift();
  }

  drain(): T[] {
    const out = [...this.items];
    this.items.length = 0;
    return out;
  }

  peek(): readonly T[] {
    return this.items;
  }
}
