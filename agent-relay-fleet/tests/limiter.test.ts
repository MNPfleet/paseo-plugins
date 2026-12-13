import assert from "node:assert/strict";
import { test } from "node:test";
import { Limiter } from "../server/limiter";
import { expectArfError } from "./helpers/assert";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("Limiter bounds concurrency and rejects queue overflow", async () => {
  const limiter = new Limiter({ maxConcurrent: 2, maxQueue: 1, ratePerSecond: 1_000 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started: number[] = [];
  const make = () =>
    limiter.run(async () => {
      started.push(Date.now());
      await gate;
    });

  const first = make();
  const second = make();
  const third = make();
  const fourth = make();
  // Attach the rejection handler immediately: the queue-overflow rejection settles on the
  // next microtask, and Node treats a late handler as an unhandled rejection.
  const fourthRejects = expectArfError(fourth, "BACKPRESSURE");
  await sleep(20);

  assert.equal(started.length, 2);
  await fourthRejects;

  release();
  await Promise.all([first, second, third]);

  const stats = limiter.stats();
  assert.equal(stats.peakActive, 2);
  assert.equal(stats.completed, 3);
  assert.equal(stats.rejected, 1);
});

test("Limiter waits for a token instead of exceeding the rate", async () => {
  let now = 0;
  const sleeps: number[] = [];
  const limiter = new Limiter({
    maxConcurrent: 10,
    maxQueue: 10,
    ratePerSecond: 2,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  });

  await limiter.run(async () => undefined);
  await limiter.run(async () => undefined);
  await limiter.run(async () => undefined);

  assert.ok(sleeps.length >= 1);
  assert.ok((sleeps[0] ?? 0) >= 400);
  assert.equal(limiter.stats().completed, 3);
});
