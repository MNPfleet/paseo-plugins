/** Injectable clock so lease/ordering logic is deterministic in tests. */
export interface Clock {
  /** Milliseconds since epoch. */
  now(): number;
  /** ISO-8601 timestamp for persisted records. */
  iso(): string;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  iso: () => new Date().toISOString(),
};

/** A manually advanced clock for tests. */
export class ManualClock implements Clock {
  private current: number;

  constructor(startIso = "2026-01-01T00:00:00.000Z") {
    this.current = Date.parse(startIso);
  }

  now(): number {
    return this.current;
  }

  iso(): string {
    return new Date(this.current).toISOString();
  }

  advance(ms: number): void {
    this.current += ms;
  }

  set(iso: string): void {
    this.current = Date.parse(iso);
  }
}
