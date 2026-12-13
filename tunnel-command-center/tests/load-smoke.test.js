// tests/load-smoke.test.js — 50-concurrent load smoke against REAL production
// backpressure code (shared/safety.ts). No in-file reimplementation.
//
// Each of the 50 concurrent tasks must acquire the real single-flight
// backpressure permit via `checkBackpressure(MAX)`, do async work, and release
// it via `releaseCall()`. We assert: exactly one production module is used,
// permits are never exceeded, all 50 eventually complete, and the in-flight
// counter returns to zero (no leak).
import { describe, it } from "node:test";
import assert from "node:assert";

import {
  checkBackpressure,
  releaseCall,
  getInFlightCalls,
} from "../shared/safety.ts";

const CONCURRENCY = 50;
const MAX = 10;

async function acquire(max) {
  // Poll the real limiter until it grants a permit, bounded so a bug can't hang.
  for (let i = 0; i < 5000; i++) {
    const r = checkBackpressure(max);
    if (r.allowed) return r;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("could not acquire backpressure permit within bound");
}

describe("50-concurrent load smoke (production backpressure)", () => {
  it("never exceeds max concurrent and completes all 50", async () => {
    assert.equal(getInFlightCalls(), 0, "clean slate");

    let peak = 0;
    const tasks = Array.from({ length: CONCURRENCY }, async (_, i) => {
      await acquire(MAX);
      const now = getInFlightCalls();
      if (now > peak) peak = now;
      assert.ok(now <= MAX, `in-flight ${now} exceeded max ${MAX}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      releaseCall();
      return i;
    });

    const done = await Promise.all(tasks);
    assert.equal(done.length, 50);
    assert.ok(peak <= MAX, `peak ${peak} must be <= ${MAX}`);
    assert.ok(peak >= 2, `expected real concurrency, peak was ${peak}`);
    assert.equal(getInFlightCalls(), 0, "all permits released");
  });

  it("rejects when at capacity and recovers after release (real limiter)", () => {
    assert.equal(getInFlightCalls(), 0);
    for (let i = 0; i < MAX; i++) {
      assert.equal(checkBackpressure(MAX).allowed, true);
    }
    const rejected = checkBackpressure(MAX);
    assert.equal(rejected.allowed, false);
    assert.equal(rejected.maxConcurrent, MAX);
    assert.ok(rejected.retryAfterMs > 0);
    releaseCall();
    assert.equal(checkBackpressure(MAX).allowed, true);
  });
});
