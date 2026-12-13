import { ArfError } from "./errors";

export interface LimiterOptions {
  maxConcurrent: number;
  maxQueue: number;
  ratePerSecond: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface LimiterStats {
  active: number;
  queued: number;
  peakActive: number;
  completed: number;
  rejected: number;
  maxConcurrent: number;
  maxQueue: number;
  ratePerSecond: number;
}

interface Waiter {
  resolve: () => void;
  reject: (error: unknown) => void;
}

/**
 * Bounded concurrency plus a token bucket. Overflow is rejected immediately with BACKPRESSURE
 * rather than growing an unbounded queue.
 */
export class Limiter {
  private readonly maxConcurrent: number;
  private readonly maxQueue: number;
  private readonly ratePerSecond: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  private active = 0;
  private peakActive = 0;
  private completed = 0;
  private rejected = 0;
  private readonly waiters: Waiter[] = [];
  private tokens: number;
  private lastRefill: number;

  constructor(options: LimiterOptions) {
    this.maxConcurrent = options.maxConcurrent;
    this.maxQueue = options.maxQueue;
    this.ratePerSecond = options.ratePerSecond;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.tokens = Math.max(1, options.ratePerSecond);
    this.lastRefill = this.now();
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquireSlot();
    try {
      await this.takeToken();
      const result = await task();
      this.completed += 1;
      return result;
    } finally {
      this.releaseSlot();
    }
  }

  stats(): LimiterStats {
    return {
      active: this.active,
      queued: this.waiters.length,
      peakActive: this.peakActive,
      completed: this.completed,
      rejected: this.rejected,
      maxConcurrent: this.maxConcurrent,
      maxQueue: this.maxQueue,
      ratePerSecond: this.ratePerSecond,
    };
  }

  private acquireSlot(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      this.peakActive = Math.max(this.peakActive, this.active);
      return Promise.resolve();
    }
    if (this.waiters.length >= this.maxQueue) {
      this.rejected += 1;
      return Promise.reject(
        new ArfError("BACKPRESSURE", "The relay queue is full; retry shortly", {
          details: { active: this.active, queued: this.waiters.length },
        }),
      );
    }
    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  private releaseSlot(): void {
    const next = this.waiters.shift();
    if (next) {
      next.resolve();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }

  private async takeToken(): Promise<void> {
    for (;;) {
      const now = this.now();
      const elapsed = Math.max(0, now - this.lastRefill);
      this.lastRefill = now;
      this.tokens = Math.min(
        Math.max(1, this.ratePerSecond),
        this.tokens + (elapsed / 1000) * this.ratePerSecond,
      );
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = Math.max(1, Math.ceil(((1 - this.tokens) / this.ratePerSecond) * 1000));
      await this.sleep(waitMs);
    }
  }
}
