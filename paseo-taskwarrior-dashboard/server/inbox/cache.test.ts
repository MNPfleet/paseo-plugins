import test from "node:test";
import assert from "node:assert/strict";
import { createTtlCache } from "./cache.ts";

/** Fake clock so expiry is tested without sleeping. */
function clockAt(start = 1_000) {
  let now = start;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("a fresh entry is served without reloading", async () => {
  const clock = clockAt();
  const cache = createTtlCache<string>(5_000, clock.now);
  let loads = 0;
  const load = async () => {
    loads += 1;
    return "value";
  };
  assert.equal(await cache.get("k", load), "value");
  assert.equal(await cache.get("k", load), "value");
  assert.equal(await cache.get("k", load), "value");
  assert.equal(loads, 1);
});

test("an entry reloads once the TTL expires", async () => {
  const clock = clockAt();
  const cache = createTtlCache<string>(5_000, clock.now);
  let loads = 0;
  const load = async () => {
    loads += 1;
    return `v${loads}`;
  };
  assert.equal(await cache.get("k", load), "v1");
  clock.advance(4_999);
  assert.equal(await cache.get("k", load), "v1", "still inside the TTL");
  clock.advance(2);
  assert.equal(await cache.get("k", load), "v2", "TTL elapsed");
  assert.equal(loads, 2);
});

test("failures are never cached, so recovery is immediate", async () => {
  // The bug this cache could easily have introduced: one blip cached for the
  // whole TTL, serving a degraded answer long after the host recovered.
  const clock = clockAt();
  const cache = createTtlCache<string>(60_000, clock.now);
  let attempt = 0;
  const flaky = async () => {
    attempt += 1;
    if (attempt === 1) throw new Error("host down");
    return "recovered";
  };
  await assert.rejects(() => cache.get("k", flaky), /host down/);
  assert.equal(await cache.get("k", flaky), "recovered");
  assert.equal(attempt, 2, "second call must retry, not replay the failure");
  assert.equal(cache.size, 1, "only the successful value is cached");
});

test("concurrent loads are coalesced into one request", async () => {
  const cache = createTtlCache<string>(5_000);
  let loads = 0;
  let release!: (v: string) => void;
  const slow = () => {
    loads += 1;
    return new Promise<string>((resolve) => {
      release = resolve;
    });
  };
  const all = Promise.all([cache.get("k", slow), cache.get("k", slow), cache.get("k", slow)]);
  release("shared");
  assert.deepEqual(await all, ["shared", "shared", "shared"]);
  assert.equal(loads, 1);
});

test("a rejected in-flight load does not poison later callers", async () => {
  const cache = createTtlCache<string>(5_000);
  let attempt = 0;
  const flaky = async () => {
    attempt += 1;
    if (attempt === 1) throw new Error("boom");
    return "ok";
  };
  const [a, b] = await Promise.allSettled([cache.get("k", flaky), cache.get("k", flaky)]);
  assert.equal(a!.status, "rejected");
  assert.equal(b!.status, "rejected");
  assert.equal(await cache.get("k", flaky), "ok");
});

test("keys are independent and invalidate drops one or all", async () => {
  const cache = createTtlCache<string>(5_000);
  let loads = 0;
  const load = async () => {
    loads += 1;
    return `v${loads}`;
  };
  await cache.get("a", load);
  await cache.get("b", load);
  assert.equal(loads, 2);
  cache.invalidate("a");
  await cache.get("a", load);
  assert.equal(loads, 3);
  cache.invalidate();
  assert.equal(cache.size, 0);
  await cache.get("b", load);
  assert.equal(loads, 4);
});

test("TTL 0 disables caching but keeps coalescing", async () => {
  // One code path, switchable: a caller that wants no caching at all still gets
  // the in-flight dedupe rather than a different, less-tested implementation.
  const clock = clockAt();
  const cache = createTtlCache<string>(0, clock.now);
  let loads = 0;
  const load = async () => {
    loads += 1;
    return "v";
  };
  const [, second] = await Promise.all([cache.get("k", load), cache.get("k", load)]);
  assert.equal(second, "v");
  assert.equal(loads, 1, "still coalesced");
  await cache.get("k", load);
  assert.equal(loads, 2, "but nothing is reused afterwards");
});