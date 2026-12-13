import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PrimaryDebounce,
  SEEN_TTL_MS,
  SeenTurns,
  advisorsForPrimary,
  collectAdvisorIds,
} from "../server/advisor/guard";

describe("SeenTurns (loop-guard dedupe)", () => {
  it("ignores a redelivered turn event", () => {
    const seen = new SeenTurns();
    assert.equal(seen.has("alice", "turn-1"), false);
    seen.add("alice", "turn-1");
    assert.equal(seen.has("alice", "turn-1"), true);
    // Different turn still processes.
    assert.equal(seen.has("alice", "turn-2"), false);
  });

  it("keys on agent + turn, not agent alone", () => {
    const seen = new SeenTurns();
    seen.add("alice", "turn-1");
    assert.equal(seen.has("paul", "turn-1"), false);
  });

  it("expires entries after the TTL so daemon memory stays bounded", () => {
    assert.ok(SEEN_TTL_MS > 0);
    const seen = new SeenTurns();
    seen.add("alice", "turn-1");
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + SEEN_TTL_MS + 1;
      assert.equal(seen.has("alice", "turn-1"), false);
    } finally {
      Date.now = realNow;
    }
  });
});

describe("PrimaryDebounce (second trigger aborts first)", () => {
  it("a new trigger aborts the prior run for the same primary", () => {
    const debounce = new PrimaryDebounce();
    const first = debounce.begin("alice");
    let aborted = false;
    first.controller.signal.addEventListener("abort", () => {
      aborted = true;
    });
    assert.equal(debounce.isCurrent("alice", first.generation), true);
    const second = debounce.begin("alice");
    assert.equal(aborted, true);
    assert.equal(debounce.isCurrent("alice", first.generation), false);
    assert.equal(debounce.isCurrent("alice", second.generation), true);
  });

  it("finish only clears the generation that owns the entry", () => {
    const debounce = new PrimaryDebounce();
    const first = debounce.begin("alice");
    const second = debounce.begin("alice");
    // Stale finish is a no-op: the newer run keeps its entry.
    assert.equal(debounce.finish("alice", first.generation), false);
    assert.equal(debounce.isCurrent("alice", second.generation), true);
    assert.equal(debounce.finish("alice", second.generation), true);
    assert.equal(debounce.size, 0);
  });

  it("primaries do not interfere with each other", () => {
    const debounce = new PrimaryDebounce();
    const a = debounce.begin("alice");
    const e = debounce.begin("ellis");
    assert.equal(debounce.isCurrent("alice", a.generation), true);
    assert.equal(debounce.isCurrent("ellis", e.generation), true);
  });
});

describe("mapping lookup (fixed → pairs → pool without code change)", () => {
  const pairs = [
    { primaryId: "alice", advisorIds: ["paul"], enabled: true },
    { primaryId: "ellis", advisorIds: ["paul", "carol"], enabled: true },
    { primaryId: "zed", advisorIds: ["mallory"], enabled: false },
  ];

  it("collects every advisor id from enabled pairs (loop-guard input)", () => {
    const ids = collectAdvisorIds(pairs);
    assert.deepEqual([...ids].sort(), ["carol", "paul"]);
  });

  it("resolves one advisor (fixed) or many (pool) per primary", () => {
    assert.deepEqual(advisorsForPrimary(pairs, "alice"), ["paul"]);
    assert.deepEqual(advisorsForPrimary(pairs, "ellis"), ["paul", "carol"]);
  });

  it("disabled pairs never advise", () => {
    assert.deepEqual(advisorsForPrimary(pairs, "zed"), []);
    assert.deepEqual(advisorsForPrimary(pairs, "unknown"), []);
  });
});
